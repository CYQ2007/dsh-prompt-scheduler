/**
 * prompt-scheduler — Host 侧入口（第 6 轮：只登记 deadline，不投递）。
 *
 * 语义：定时的是「按下发送」这个动作，不是一条消息快照。
 * - Host 只存每个会话的一个截止时间（deadline），不保存内容、不投递、不碰 sessionController；
 * - 到点由浏览器端用**当时输入框里的内容**执行发送（composer 在页面里，Host 点不了）；
 * - 因此 DSH 页面必须开着，deadline 才可能被兑现。
 *
 * Host 负责：/presets（峰谷配置与相位）、/phase（查相位）、/timer（读 deadline）、
 * /timer/set（写 deadline）、/timer/clear（清 deadline），以及 agent 工具 send_timer。
 */

import {
  labelOfPhase,
  nextOffPeakStart,
  nextTransition,
  normalizeConfig,
  phaseAt,
  resolvePeakConfig,
  windowTexts,
} from './lib/peak.js'
import { formatInZone, instantFromWallClock, normalizeLocalTime } from './lib/time.js'
import { createTimerStore, defaultTimerPath } from './lib/deadline.js'
import { createEventLog } from './lib/events.js'

/**
 * 无硬依赖：webServer / tools 都在用到的那一刻按需解析，缺失时优雅降级。
 * 不依赖 sessionController / schedule / reminder —— 本插件只写一个时间点。
 */
export const inject = []

const ROUTE_PREFIX = '/__dsh-prompt-scheduler'
const CSRF_HEADER = 'x-dsh-prompt-scheduler'
const CSRF_VALUE = '1'
const MAX_BODY_BYTES = 256 * 1024
const TOOL_NAME = 'send_timer'
const MS_PER_MINUTE = 60000

// ---------------------------------------------------------------------------
// 对外入口
// ---------------------------------------------------------------------------

/**
 * @param {any} ctx Cordis 插件上下文
 * @param {unknown} config cordis.patch.yml 里该插件的 config（普通对象）
 */
export function apply(ctx, config) {
  const rawConfig = config && typeof config === 'object' && !Array.isArray(config) ? config : {}
  const cfg = normalizeConfig(rawConfig)
  const logger = createLogger()
  const store = createTimerStore({ filePath: defaultTimerPath(), logger })
  // 事件日志是旁路：写失败只 warn，从不让它影响定时与发送。
  const events = createEventLog({ logger })
  // 激活时只读盘（没有计时器、没有投递）。
  try {
    store.load()
  } catch (error) {
    logger.warn?.('读取 timer.json 失败（继续以空状态运行）', error)
  }

  registerRoute(ctx, cfg, store, events)
  registerTool(ctx, cfg, store, events)
}

function createLogger() {
  return {
    warn: (...args) => {
      try {
        console.warn('[prompt-scheduler]', ...args)
      } catch {
        /* ignore */
      }
    },
  }
}

// ---------------------------------------------------------------------------
// webServer 路由
// ---------------------------------------------------------------------------

function registerRoute(ctx, cfg, store, events) {
  /** @param {any} webScoped 已拿到 webServer 的派生上下文 */
  const onWebServerReady = (webScoped) => {
    const server = webScoped.get('webServer')
    if (!server || typeof server.register !== 'function') return undefined
    // (kind, path) 重复注册会抛错，因此这里只注册一次。
    const dispose = server.register({
      kind: 'prefix',
      path: ROUTE_PREFIX,
      handler: (req, res) => handleRoute(req, res, cfg, store, events),
    })
    return () => safeCall(dispose)
  }

  if (typeof ctx.inject === 'function') {
    // inject 回调返回的清理函数会随作用域一起释放。
    try {
      ctx.inject(['webServer'], onWebServerReady)
      return
    } catch {
      // 极端情况下（测试上下文 / 已销毁的 ctx）落回同步路径。
    }
  }
  try {
    onWebServerReady(ctx)
  } catch {
    // 路由注册失败不应让插件整体加载失败。
  }
}

/**
 * 路由总入口。任何异常都收敛成 JSON，不向 webServer 抛。
 * @param {any} req node IncomingMessage
 * @param {any} res node ServerResponse
 * @param {{timeZone:string, peakWindows?:Array<{start:number,end:number}>, peakHolidays?:string[]}} cfg
 * @param {ReturnType<typeof createTimerStore>} store
 * @param {ReturnType<typeof createEventLog>} events
 */
async function handleRoute(req, res, cfg, store, events) {
  try {
    if (String(req?.method ?? '').toUpperCase() !== 'POST') {
      return sendJson(res, 405, fail('method_not_allowed', '仅支持 POST 请求'))
    }
    if (!hasCsrfHeader(req)) {
      return sendJson(res, 403, fail('forbidden', `缺少请求头 ${CSRF_HEADER}: ${CSRF_VALUE}`))
    }

    let body
    try {
      body = await readJsonBody(req)
    } catch (error) {
      const tooLarge = error && error.status === 413
      return sendJson(
        res,
        tooLarge ? 413 : 400,
        fail(tooLarge ? 'payload_too_large' : 'invalid_json', errorMessage(error)),
      )
    }

    const subPath = readSubPath(req?.url)
    switch (subPath) {
      case '/config':
      case '/presets':
        // 两个子路径同体：/config 语义更直白，/presets 是 UI 首屏用的别名。
        return sendJson(res, 200, buildPresetsPayload(cfg, Date.now()))
      case '/phase':
        return sendJson(res, 200, phaseLookup(body, cfg, Date.now()))
      case '/timer':
        return sendJson(res, 200, timerRead(body, cfg, store))
      case '/timer/set':
        return sendJson(res, 200, timerSet(body, cfg, store, events, 'http'))
      case '/timer/clear':
        return sendJson(res, 200, timerClear(body, store, events, 'http'))
      case '/timer/report':
        return sendJson(res, 200, timerReport(body, events))
      case '/events':
        return sendJson(res, 200, eventsRead(body, events))
      default:
        return sendJson(res, 404, fail('unknown_subpath', `未知子路径：${subPath}`))
    }
  } catch (error) {
    return sendJson(res, 500, fail('internal_error', errorMessage(error)))
  }
}

/**
 * 读取并解析 JSON 请求体，上限 256 KiB。
 * 解析失败 / 超限都以带 status 的 Error 拒绝，由 handleRoute 映射成 400/413。
 */
function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    if (!req || typeof req.on !== 'function') {
      resolve({})
      return
    }
    const chunks = []
    let size = 0
    let settled = false
    const settle = (fn, value) => {
      if (settled) return
      settled = true
      fn(value)
    }

    req.on('data', (chunk) => {
      if (settled) return
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += buffer.length
      if (size > MAX_BODY_BYTES) {
        // 超限：丢掉已累积的块，并把剩余数据 drain 掉再拒绝。
        // 不 drain 的话发送端可能一直等到超时，响应也送不回去。
        chunks.length = 0
        try {
          req.resume()
        } catch {
          /* socket already gone */
        }
        settle(reject, withStatus(new Error('请求体超过 256 KiB 上限'), 413))
        return
      }
      chunks.push(buffer)
    })
    req.on('end', () => {
      if (settled) return
      const text = Buffer.concat(chunks).toString('utf8').trim()
      if (!text) {
        settle(resolve, {})
        return
      }
      try {
        settle(resolve, JSON.parse(text))
      } catch {
        settle(reject, withStatus(new Error('请求体不是合法 JSON'), 400))
      }
    })
    req.on('error', (error) => settle(reject, error))
  })
}

/** 只接受 x-dsh-prompt-scheduler: 1（node 已把头部名小写化，这里再兼容一手大小写）。 */
function hasCsrfHeader(req) {
  const headers = req?.headers ?? {}
  const raw = headers[CSRF_HEADER] ?? headers['X-DSH-Prompt-Scheduler']
  const values = Array.isArray(raw) ? raw : [raw]
  return values.some((value) => String(value ?? '').trim() === CSRF_VALUE)
}

/** 从 req.url 提取本插件前缀之后的子路径，去掉查询串与尾部斜杠。 */
function readSubPath(reqUrl) {
  const raw = typeof reqUrl === 'string' && reqUrl ? reqUrl : '/'
  let pathname
  try {
    pathname = new URL(raw, 'http://dsh.local').pathname
  } catch {
    pathname = raw.split('?')[0]
  }
  let subPath = pathname
  if (subPath.startsWith(ROUTE_PREFIX)) subPath = subPath.slice(ROUTE_PREFIX.length)
  if (!subPath.startsWith('/')) subPath = `/${subPath}`
  if (subPath.length > 1) subPath = subPath.replace(/\/+$/, '')
  return subPath || '/'
}

// ---------------------------------------------------------------------------
// 峰谷快照（/presets、/phase 共用）
// ---------------------------------------------------------------------------

const alignSecond = (ms) => Math.floor(ms / 1000) * 1000
const minutesBetween = (fromMs, toMs) => Math.round((toMs - fromMs) / MS_PER_MINUTE)

/** 目标时刻 -> 统一的时间对象（给 nextOffPeak / nextPeak 用）。 */
function targetPayload(atMs, timeZone, nowMs) {
  if (!Number.isFinite(atMs)) return null
  const local = formatInZone(atMs, timeZone)
  return {
    atMs,
    at: new Date(atMs).toISOString(),
    date: local.date,
    time: local.time,
    minutesUntil: Math.max(0, minutesBetween(nowMs, atMs)),
  }
}

/**
 * 一次性算出当前相位、下一切换点、下一次进入谷时/峰时的时刻。
 * 说明：
 * - nextOffPeak 与 `when:'offpeak'` 用同一个 nextOffPeakStart：当前谷时且 60s 后仍谷时 →
 *   now+60s；若这 60 秒会跨进峰时 → 真正的下一个谷时起点（避免把 timer 排进峰时）。
 * - nextPeak：当前不在峰时 → 下一次进入峰时；当前已在峰时 → null。
 */
function buildPeakSnapshot(pluginCfg, nowMs) {
  const peak = resolvePeakConfig(pluginCfg)
  const timeZone = pluginCfg.timeZone
  const phase = phaseAt(nowMs, peak)
  const transitions = nextTransition(nowMs, peak)

  const nextOffPeakAt = nextOffPeakStart(nowMs, peak)
  const nextPeakAt = phase.phase === 'peak' ? null : transitions.nextPeak?.atMs ?? null

  // 当前相位结束 = 最近的一个「相位真的改变」的时刻。
  const candidates = [transitions.nextOffPeak?.atMs, transitions.nextPeak?.atMs].filter((value) =>
    Number.isFinite(value),
  )
  const endsAtMs = candidates.length > 0 ? Math.min(...candidates) : null

  return {
    peak,
    phase,
    phaseNow: {
      phase: phase.phase,
      weekend: phase.weekend,
      holiday: phase.holiday,
      label: labelOfPhase(phase.phase),
      endsAtMs,
      endsAtLocal: Number.isFinite(endsAtMs) ? formatInZone(endsAtMs, timeZone) : null,
      minutesUntil: Number.isFinite(endsAtMs) ? Math.max(0, minutesBetween(nowMs, endsAtMs)) : null,
    },
    nextOffPeak: targetPayload(nextOffPeakAt, timeZone, nowMs),
    nextPeak: targetPayload(nextPeakAt, timeZone, nowMs),
  }
}

function buildOffPeakNote(peak, timeZone, phase, windowsLocal) {
  if (!peak.peakEnabled) return '峰谷计价未启用，所有时段按平价计费。'
  if (phase.phase === 'base') return '峰谷计价尚未生效，当前按平价计费。'
  const label = timeZone === 'Asia/Shanghai' ? '北京时间' : timeZone
  const texts = windowsLocal.map((window) => `${window.start}–${window.end}`).join('、')
  if (!texts) return '当前未配置峰时窗口：所有时段均为谷价。'
  return `峰时：${label} ${texts}；其余时段、周末与法定节假日全天为谷价。`
}

// ---------------------------------------------------------------------------
// /config 与 /presets（字段保持不变）
// ---------------------------------------------------------------------------

function buildPresetsPayload(pluginCfg, nowMs) {
  const timeZone = pluginCfg.timeZone
  const snapshot = buildPeakSnapshot(pluginCfg, nowMs)
  const windowsLocal = windowTexts(snapshot.peak, timeZone, nowMs)
  const local = formatInZone(nowMs, timeZone)

  return {
    ok: true,
    source: snapshot.peak.source,
    timeZone,
    nowMs,
    nowLocal: local,
    peakEnabled: snapshot.peak.peakEnabled,
    peakWindowsUtc: snapshot.peak.windows.map((window) => ({
      start: window.start,
      end: window.end,
    })),
    peakWindowsLocal: windowsLocal,
    peakHolidays: [...snapshot.peak.holidays],
    phaseNow: snapshot.phaseNow,
    nextOffPeak: snapshot.nextOffPeak,
    nextPeak: snapshot.nextPeak,
    offPeakNote: buildOffPeakNote(snapshot.peak, timeZone, snapshot.phase, windowsLocal),
  }
}

// ---------------------------------------------------------------------------
// /phase（保持不变）
// ---------------------------------------------------------------------------

/**
 * 查某个时刻的相位。请求：{ date?, time?, at? }（都不给则用现在）。
 * date/time 按展示时区解释；at 为带偏移的 RFC3339。
 */
function phaseLookup(body, pluginCfg, nowMs) {
  const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
  const timeZone = pluginCfg.timeZone

  const rawAt = typeof input.at === 'string' ? input.at.trim() : ''
  let atMs
  if (rawAt) {
    const parsed = Date.parse(rawAt)
    if (Number.isNaN(parsed)) return fail('invalid_time', '请输入有效的日期和时间')
    atMs = parsed
  } else if (typeof input.date === 'string' || typeof input.time === 'string') {
    const date = typeof input.date === 'string' ? input.date : ''
    const time = typeof input.time === 'string' ? input.time : ''
    const parsed = instantFromWallClock(date, time, timeZone)
    if (!Number.isFinite(parsed)) return fail('invalid_time', '请输入有效的日期和时间')
    atMs = parsed
  } else {
    atMs = nowMs
  }

  const peak = resolvePeakConfig(pluginCfg)
  const phase = phaseAt(atMs, peak)
  // 同一语义：从目标时刻起算「下一次可以开跑的谷时」，60 秒内会进峰时则顺延。
  const nextOffPeakAt = nextOffPeakStart(atMs, peak)
  const local = formatInZone(atMs, timeZone)

  return {
    ok: true,
    at: new Date(atMs).toISOString(),
    date: local.date,
    time: local.time,
    phase: phase.phase,
    weekend: phase.weekend,
    holiday: phase.holiday,
    label: labelOfPhase(phase.phase),
    minutesUntil: minutesBetween(nowMs, atMs),
    nextOffPeak: targetPayload(nextOffPeakAt, timeZone, nowMs),
  }
}

// ---------------------------------------------------------------------------
// /timer 读写（Host 只存 deadline，不投递）
// ---------------------------------------------------------------------------

/**
 * timer 对外的展示视图：
 * { fireAtMs, fireAtLocal, phase, createdAtMs, overdueMs }
 * overdueMs = now - fireAtMs（未来为负）。Host 不清、不触发。
 */
function buildTimerView(sessionId, cfg, store, nowMs) {
  const entry = store.readTimer(sessionId)
  if (!entry) return null
  return {
    fireAtMs: entry.fireAtMs,
    fireAtLocal: formatInZone(entry.fireAtMs, cfg.timeZone),
    phase: phaseAt(entry.fireAtMs, resolvePeakConfig(cfg)).phase,
    createdAtMs: entry.createdAtMs,
    overdueMs: nowMs - entry.fireAtMs,
  }
}

/** GET 语义：读该会话的 deadline（没有就是 null）。 */
function timerRead(body, cfg, store) {
  const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
  const sessionId = textValue(input.sessionId)
  if (!sessionId) return fail('invalid_session', 'sessionId 必须是非空字符串')
  const nowMs = Date.now()
  return { ok: true, timer: buildTimerView(sessionId, cfg, store, nowMs), nowMs }
}

/**
 * 写该会话的 deadline（直接覆盖，没有「已有一条要 replace」的概念）。
 * 请求：{ sessionId, when?:'offpeak'|'now', date?, time?, at?, fireAtMs? }
 */
function timerSet(body, cfg, store, events, source) {
  const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
  const sessionId = textValue(input.sessionId)
  if (!sessionId) return fail('invalid_session', 'sessionId 必须是非空字符串')

  const nowMs = Date.now()
  const resolved = resolveFireAtMs(input, nowMs, cfg)
  if (!resolved.ok) {
    events?.record('set-failed', { sessionId, source, code: resolved.code, message: resolved.message })
    return resolved
  }
  if (!(resolved.fireAtMs > nowMs)) {
    events?.record('set-failed', { sessionId, source, code: 'not_future', fireAtMs: resolved.fireAtMs })
    return fail('not_future', '定时时间必须在将来')
  }

  const written = store.writeTimer(sessionId, resolved.fireAtMs)
  if (!written) {
    events?.record('set-failed', { sessionId, source, code: 'write_failed', fireAtMs: resolved.fireAtMs })
    return fail('write_failed', '写入 timer 失败')
  }
  const view = buildTimerView(sessionId, cfg, store, nowMs)
  events?.record('set', {
    sessionId,
    source,
    fireAtMs: resolved.fireAtMs,
    by: describeSelector(input),
    phase: view?.phase,
    leadSeconds: Math.round((resolved.fireAtMs - nowMs) / 1000),
  })
  return { ok: true, timer: view }
}

/**
 * 清掉该会话的 deadline；没有则 cleared:false。
 * 请求可带 reason（如 'manual-send'：用户提前自己发了，定时作废），只进事件日志，不影响行为。
 */
function timerClear(body, store, events, source) {
  const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
  const sessionId = textValue(input.sessionId)
  if (!sessionId) return fail('invalid_session', 'sessionId 必须是非空字符串')
  const reason = textValue(input.reason)
  const cleared = store.clearTimer(sessionId)
  events?.record('clear', { sessionId, source, cleared, reason })
  return { ok: true, cleared, ...(reason ? { reason } : {}) }
}

/** 记下 set 用的是哪种时间选择方式，方便回看"当初排的是什么"。 */
function describeSelector(input) {
  if (Number.isFinite(input?.fireAtMs) || typeof input?.fireAtMs === 'string') return 'fireAtMs'
  const when = textValue(input?.when)
  if (when === 'offpeak' || when === 'now') return `when:${when}`
  if (textValue(input?.at)) return 'at'
  return 'wallclock'
}

/** 客户端回报的「到点结局」白名单：只有这些值会被记录。 */
const REPORT_OUTCOMES = new Set([
  'sent',
  'press-failed',
  'skipped-empty',
  'skipped-overdue',
  'claimed-elsewhere',
])

/**
 * 浏览器端到点后回报结局（这是"发没发、为什么没发"的唯一直接证据）。
 * 请求：{ sessionId, outcome, fireAtMs?, latencyMs?, detail?, method? }
 * 不做副作用、不碰 timer.json —— 只写一行事件日志。
 */
function timerReport(body, events) {
  const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
  const sessionId = textValue(input.sessionId)
  if (!sessionId) return fail('invalid_session', 'sessionId 必须是非空字符串')
  const outcome = textValue(input.outcome)
  if (!REPORT_OUTCOMES.has(outcome)) {
    return fail('invalid_outcome', `outcome 必须是 ${[...REPORT_OUTCOMES].join(' / ')}，收到：${outcome || '(空)'}`)
  }
  const fireAtMs = Number.isFinite(input.fireAtMs) ? input.fireAtMs : undefined
  const latencyMs = Number.isFinite(input.latencyMs) ? input.latencyMs : undefined
  const recorded = events?.record('report', {
    sessionId,
    outcome,
    fireAtMs,
    latencyMs,
    method: textValue(input.method),
    detail: textValue(input.detail),
  })
  return { ok: true, recorded: recorded !== false, outcome }
}

/** 读最近的事件（给工具与人工排查用）。请求：{ limit?, sessionId? } */
function eventsRead(body, events) {
  const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
  const limit = Number.isFinite(input.limit) ? input.limit : 50
  const sessionId = textValue(input.sessionId)
  const list = events?.read({ limit, sessionId }) ?? []
  return { ok: true, count: list.length, events: list, filePath: events?.filePath ?? '' }
}

/**
 * 解析目标时刻（与上一版时间语义一致，供 HTTP /timer/set 与工具 set 共用）：
 * fireAtMs（数字）> when:'offpeak'（下一个真谷时）/ when:'now'（now+60s）>
 * at（RFC3339 容错）> date + time（展示时区）。
 * @returns {{ok:true, fireAtMs:number} | {ok:false, code:string, message:string}}
 */
function resolveFireAtMs(input, nowMs, cfg) {
  const timeZone = cfg.timeZone
  const rawFireAt = input.fireAtMs
  if (rawFireAt !== undefined && rawFireAt !== null) {
    const ms = typeof rawFireAt === 'number' ? rawFireAt : Number(rawFireAt)
    if (!Number.isFinite(ms)) return fail('invalid_time', 'fireAtMs 必须是毫秒时间戳')
    return { ok: true, fireAtMs: ms }
  }

  const when = textValue(input.when)
  if (when === 'offpeak') {
    const peak = resolvePeakConfig(cfg)
    const target = nextOffPeakStart(nowMs, peak) ?? alignSecond(nowMs + MS_PER_MINUTE)
    if (!Number.isFinite(target)) return fail('peak_unavailable', '无法计算目标时间')
    return { ok: true, fireAtMs: target }
  }
  if (when === 'now') {
    return { ok: true, fireAtMs: alignSecond(nowMs + MS_PER_MINUTE) }
  }

  const isoAt = typeof input.at === 'string' ? input.at.trim() : ''
  if (isoAt) {
    const parsed = Date.parse(isoAt)
    if (Number.isNaN(parsed)) {
      return fail('invalid_time', 'at 必须是带时区偏移的 RFC3339 字符串，或改用 date+time')
    }
    return { ok: true, fireAtMs: parsed }
  }

  const date = normalizeDateString(input.date)
  if (!date) return fail('invalid_time', 'date 必须是合法的 YYYY-MM-DD')
  const time = normalizeLocalTime(input.time)
  if (!time) return fail('invalid_time', 'time 必须是合法的 HH:MM 或 HH:MM:SS')
  const fireAtMs = instantFromWallClock(date, time, timeZone)
  if (!Number.isFinite(fireAtMs)) return fail('invalid_time', '时间非法')
  return { ok: true, fireAtMs }
}

// ---------------------------------------------------------------------------
// agent 工具 send_timer
// ---------------------------------------------------------------------------

function registerTool(ctx, cfg, store, events) {
  const onToolsReady = (toolsScoped) => {
    const tools = toolsScoped.get('tools')
    if (!tools || typeof tools.register !== 'function') return undefined
    const dispose = tools.register(buildToolDefinition(ctx, cfg, store, events))
    return () => safeCall(dispose)
  }

  if (typeof ctx.inject === 'function') {
    try {
      ctx.inject(['tools'], onToolsReady)
      return
    } catch {
      // 同 registerRoute：无 inject 的上下文落回同步路径。
    }
  }
  try {
    onToolsReady(ctx)
  } catch {
    // 工具注册失败不应让插件整体加载失败。
  }
}

/**
 * @param {any} ctx
 * @param {{timeZone:string, peakWindows?:Array<{start:number,end:number}>, peakHolidays?:string[]}} cfg
 * @param {ReturnType<typeof createTimerStore>} store
 * @param {ReturnType<typeof createEventLog>} events
 */
function buildToolDefinition(ctx, cfg, store, events) {
  return {
    name: TOOL_NAME,
    description:
      '登记/查看/清除「到点由浏览器端替你按下发送」的时刻（send_timer）。' +
      '它只保存一个 deadline，不保存消息内容、不投递、不走自动化/提醒引擎：' +
      '到点时浏览器端会用**当时输入框里的内容**发送，所以 DSH 页面必须开着，deadline 才可能被兑现；' +
      '到点前内容随时可改，没有「已定时的消息」「预览」「替换」这些概念。' +
      `时间按展示时区 ${cfg.timeZone} 解释。action=set 可传 when:"offpeak"（自动选下一个谷时）或 when:"now"（约 1 分钟后），` +
      '也可显式传 date+time 或毫秒时间戳 fireAtMs；同一会话再次 set 直接覆盖旧 deadline。' +
      'action=status 返回当前 deadline 与 nowMs；action=clear 清除。' +
      'action=log 读最近的事件日志（set/clear/report：到点是发出去了、按发送失败、输入框为空还是过期被取消），' +
      '排查"发了没/为什么没发"先用它，不要靠点界面。' +
      '不传 sessionId 时默认当前会话。所有失败都返回 {ok:false, code, message}，不抛错。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: {
          type: 'string',
          enum: ['status', 'set', 'clear', 'log'],
          description: 'status 查看、set 登记/覆盖、clear 清除、log 读最近事件',
        },
        when: {
          type: 'string',
          enum: ['offpeak', 'now'],
          description:
            'set 用：offpeak=自动选下一个谷时（推荐，省算力费）；now=约 1 分钟后。给了 when 则忽略 date/time/fireAtMs',
        },
        date: { type: 'string', description: 'set 用：展示时区下的日期 YYYY-MM-DD' },
        time: { type: 'string', description: 'set 用：展示时区下的时间 HH:MM 或 HH:MM:SS' },
        fireAtMs: { type: 'number', description: 'set 用：直接指定毫秒时间戳（必须 > now）' },
        limit: { type: 'number', description: 'log 用：最多返回多少条事件（默认 50，上限 200）' },
        sessionId: {
          type: 'string',
          description: '可选：目标会话 id，缺省用当前会话',
        },
      },
      required: ['action'],
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value ?? null, null, 2) }],
    },
    async execute(args, exec) {
      try {
        return runTool(args, exec, cfg, store, events)
      } catch (error) {
        // 工具不允许把异常抛回模型。
        return fail('tool_failed', errorMessage(error))
      }
    },
  }
}

function runTool(args, exec, cfg, store, events) {
  const input = args && typeof args === 'object' && !Array.isArray(args) ? args : {}
  const action = textValue(input.action)
  const execSessionId = readExecSessionId(exec)
  const sessionId = textValue(input.sessionId) || execSessionId

  if (action === 'status') {
    if (!sessionId) return fail('invalid_session', 'sessionId 必须是非空字符串')
    const nowMs = Date.now()
    return { ok: true, timer: buildTimerView(sessionId, cfg, store, nowMs), nowMs }
  }
  if (action === 'set') {
    return timerSet({ ...input, sessionId }, cfg, store, events, 'tool')
  }
  if (action === 'clear') {
    if (!sessionId) return fail('invalid_session', 'sessionId 必须是非空字符串')
    const cleared = store.clearTimer(sessionId)
    events?.record('clear', { sessionId, source: 'tool', cleared })
    return { ok: true, cleared }
  }
  if (action === 'log') {
    // 不传 sessionId 时看该会话；显式传空串则看全部会话。
    const scoped = textValue(input.sessionId)
    return eventsRead({ limit: input.limit, sessionId: scoped || sessionId }, events)
  }
  return fail(
    'invalid_action',
    `action 必须是 status / set / clear / log，收到：${action || '(空)'}`,
  )
}

/** exec.agent.session.id 优先，回退 exec.agent.id。 */
function readExecSessionId(exec) {
  const agent = exec && typeof exec === 'object' ? exec.agent : undefined
  if (!agent || typeof agent !== 'object') return ''
  const sessionId =
    agent.session && typeof agent.session === 'object' ? agent.session.id ?? agent.id : agent.id
  return textValue(sessionId)
}

// ---------------------------------------------------------------------------
// 共用小工具
// ---------------------------------------------------------------------------

function fail(code, message) {
  return { ok: false, code: String(code || 'error'), message: String(message || '') }
}

function errorMessage(error) {
  if (error instanceof Error) return error.message
  if (error && typeof error === 'object' && typeof error.message === 'string') return error.message
  return String(error ?? '未知错误')
}

function withStatus(error, status) {
  error.status = status
  return error
}

function textValue(value) {
  return typeof value === 'string' ? value.trim() : ''
}

/** 'YYYY-MM-DD' 且日期真实存在。 */
function normalizeDateString(value) {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed)
  if (!match) return ''
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const check = new Date(Date.UTC(year, month - 1, day))
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return ''
  }
  return trimmed
}

function safeCall(fn) {
  if (typeof fn !== 'function') return
  try {
    const result = fn()
    if (result && typeof result.then === 'function') result.then(undefined, () => {})
  } catch {
    // 清理阶段吞掉异常，避免影响插件卸载。
  }
}

function sendJson(res, status, payload) {
  if (!res) return
  try {
    if (res.writableEnded || res.headersSent) return
    const body = Buffer.from(JSON.stringify(payload), 'utf8')
    const headers = {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Length': String(body.length),
    }
    res.writeHead(status, headers)
    res.end(body)
  } catch {
    // 响应阶段不再抛错：连接可能已被对端关闭。
    try {
      res.end?.()
    } catch {
      /* ignore */
    }
  }
}
