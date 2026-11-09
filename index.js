/**
 * prompt-scheduler — Host 侧入口（v4：插件自己计时并投递普通用户消息）。
 *
 * 到点后不再走 DSH 的提醒 / 自动化任务引擎，而是由插件自己把提示词作为
 * **普通用户消息**投递进会话（sessionController.prompt，mode:'queue'），
 * 因此 agent 看到的是一次正常输入，没有 [SCHEDULE REMINDER] 之类的 framing。
 *
 * 组成：
 * - lib/tasks.js：落盘状态（$DSH_HOME/storages/prompt-scheduler/tasks.json，原子写）
 * - lib/scheduler.js：内存计时器 + 投递 + 重试 + 错过补发
 * - lib/peak.js：峰谷规则（可选增强；读不到 cost-meter 账本就回退内置规则）
 *
 * 不依赖其它插件：sessionController 只在投递时按需解析（缺失走失败重试），
 * 不使用 ctx.schedule，也不使用 reminder 引擎。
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
import { createScheduler } from './lib/scheduler.js'
import { createTaskStore, defaultTasksPath } from './lib/tasks.js'

/**
 * 无硬依赖：webServer / tools / sessionController 都在用到的那一刻按需解析，
 * 缺失时优雅降级（sessionController 缺失会让投递失败并按策略重试）。
 */
export const inject = []

const ROUTE_PREFIX = '/__dsh-prompt-scheduler'
const CSRF_HEADER = 'x-dsh-prompt-scheduler'
const CSRF_VALUE = '1'
const MAX_BODY_BYTES = 256 * 1024
const MAX_TITLE_LENGTH = 120
const FALLBACK_TITLE = '定时提示词'
const TOOL_NAME = 'prompt_schedule'
const MS_PER_MINUTE = 60000
const DEFAULT_MISSED_GRACE_HOURS = 24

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
  const schedulerConfig = {
    promptPrefix: cfg.promptPrefix,
    missedGraceHours: normalizeMissedGraceHours(rawConfig.missedGraceHours),
    catchUpMissed: rawConfig.catchUpMissed !== false,
    autoCancelOnManualSend: rawConfig.autoCancelOnManualSend !== false,
  }

  const store = createTaskStore({ filePath: defaultTasksPath(), logger })
  const scheduler = createScheduler({ ctx, config: schedulerConfig, store, logger })

  const startScheduler = () => {
    try {
      const result = scheduler.start()
      if (result && (result.catchUp > 0 || result.missed > 0)) {
        logger.warn?.(`错过的定时任务：补发 ${result.catchUp} 条、记为 missed ${result.missed} 条`)
      }
    } catch (error) {
      logger.warn?.('启动定时任务失败（继续以空状态运行）', error)
    }
  }

  if (typeof ctx.effect === 'function') {
    ctx.effect(() => {
      startScheduler()
      return () => {
        // 卸载 / 停用：清掉全部计时器，之后不再投递。
        try {
          scheduler.stop()
        } catch {
          /* ignore */
        }
      }
    })
  } else {
    // 极端上下文（没有 effect）：仍然启动，但只能随进程退出。
    startScheduler()
  }

  registerRoute(ctx, cfg, scheduler)
  registerTool(ctx, cfg, scheduler)
  registerSessionEventHook(ctx, scheduler)
}

// ---------------------------------------------------------------------------
// session/event 安全网：手动发送时自动取消待发送任务
// ---------------------------------------------------------------------------

/**
 * 监听全局 `session/event`（Cordis 事件：handler(session, event)，`{ global: true }`）。
 *
 * 背景：浏览器端的「发送前确认」只是尽力而为；用户在会话里**手动发送**同一条内容时，
 * Host 侧必须兜底取消待发送任务，保证永远不会重复投递。
 *
 * - 只处理 `user/message`，其它事件忽略；
 * - 排除我们自己的投递（scheduler 里维护 `delivering` 集合）；
 * - 回调里全部 try/catch，异常绝不能影响会话事件流。
 */
function registerSessionEventHook(ctx, scheduler) {
  if (!scheduler || typeof scheduler.handleManualSend !== 'function') return
  if (typeof ctx?.on !== 'function') return

  const handler = (session, event) => {
    try {
      const type = event && typeof event === 'object' ? event.type : undefined
      if (type !== 'user/message') return
      const sessionId = readEventSessionId(session)
      if (!sessionId) return
      scheduler.handleManualSend(sessionId)
    } catch {
      // 安全网失败不能影响会话事件流。
    }
  }

  const register = () => {
    const off = ctx.on('session/event', handler, { global: true })
    return () => safeCall(off)
  }

  try {
    if (typeof ctx.effect === 'function') {
      ctx.effect(register)
    } else {
      // 没有 effect 的极端上下文：注册后只能随上下文/进程退出（别立刻调 cleanup）。
      register()
    }
  } catch {
    // 事件通道不可用：安全网失效，但不影响插件其余部分。
  }
}

/** session/event 回调的第一个参数：优先 session.header.id，兼容 session.id / 字符串。 */
function readEventSessionId(session) {
  if (typeof session === 'string') return session
  if (!session || typeof session !== 'object') return ''
  const header = session.header
  if (header && typeof header === 'object' && typeof header.id === 'string') return header.id
  if (typeof session.id === 'string') return session.id
  return ''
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

function normalizeMissedGraceHours(value) {
  const hours = Number(value)
  if (!Number.isFinite(hours) || hours < 0) return DEFAULT_MISSED_GRACE_HOURS
  return hours
}

// ---------------------------------------------------------------------------
// webServer 路由
// ---------------------------------------------------------------------------

function registerRoute(ctx, cfg, scheduler) {
  /** @param {any} webScoped 已拿到 webServer 的派生上下文 */
  const onWebServerReady = (webScoped) => {
    const server = webScoped.get('webServer')
    if (!server || typeof server.register !== 'function') return undefined
    // (kind, path) 重复注册会抛错，因此这里只注册一次。
    const dispose = server.register({
      kind: 'prefix',
      path: ROUTE_PREFIX,
      handler: (req, res) => handleRoute(req, res, cfg, scheduler),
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
 * @param {{timeZone:string, promptPrefix:string, peakWindows?:Array<{start:number,end:number}>, peakHolidays?:string[]}} cfg
 * @param {any} scheduler lib/scheduler.js 的实例
 */
async function handleRoute(req, res, cfg, scheduler) {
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
        return sendJson(res, 200, buildPresetsPayload(cfg, scheduler.now()))
      case '/phase':
        return sendJson(res, 200, phaseLookup(body, cfg, scheduler.now()))
      case '/status':
        return sendJson(res, 200, statusPayload(body, cfg, scheduler))
      case '/create':
        return sendJson(res, 200, createTaskForSession(body, cfg, scheduler, 'client'))
      case '/cancel':
        return sendJson(res, 200, cancelPayload(body, scheduler))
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
        // 不再缓存后续数据，等 'end' 或直接拒绝；连接由 node 自身回收。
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
// 峰谷快照（/presets、/status、/phase 共用）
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
 *   now+60s；若这 60 秒会跨进峰时 → 真正的下一个谷时起点（避免把任务排进峰时）。
 * - nextPeak：当前不在峰时 → 下一次进入峰时；当前已在峰时 → null（契约）。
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
// /config 与 /presets（字段与上一版保持完全一致）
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
// /phase（保留不变）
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
// 任务视图（/status、/create、工具共用）
// ---------------------------------------------------------------------------

/** 原始 task -> 对外视图（fireAtLocal / phase 是展示用的派生字段）。 */
function buildTaskView(task, cfg) {
  if (!task) return null
  return {
    id: task.id,
    sessionId: task.sessionId,
    prompt: task.prompt,
    title: task.title,
    fireAtMs: task.fireAtMs,
    fireAtLocal: formatInZone(task.fireAtMs, cfg.timeZone),
    phase: phaseAt(task.fireAtMs, resolvePeakConfig(cfg)).phase,
    createdAtMs: task.createdAtMs,
    source: task.source,
  }
}

function buildLastView(last, cfg) {
  if (!last) return null
  return {
    atMs: last.atMs,
    atLocal: formatInZone(last.atMs, cfg.timeZone),
    ok: last.ok === true,
    kind: last.kind,
    error: last.error ?? null,
  }
}

// ---------------------------------------------------------------------------
// /status
// ---------------------------------------------------------------------------

function statusPayload(body, cfg, scheduler) {
  const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
  const sessionId = textValue(input.sessionId)
  if (!sessionId) return fail('invalid_session', 'sessionId 必须是非空字符串')
  return buildStatusPayload(sessionId, cfg, scheduler)
}

function buildStatusPayload(sessionId, cfg, scheduler) {
  const nowMs = scheduler.now()
  const snapshot = buildPeakSnapshot(cfg, nowMs)
  return {
    ok: true,
    task: buildTaskView(scheduler.getTask(sessionId), cfg),
    last: buildLastView(scheduler.getLast(sessionId), cfg),
    phaseNow: snapshot.phaseNow,
    nextOffPeak: snapshot.nextOffPeak,
  }
}

// ---------------------------------------------------------------------------
// /create（HTTP 与工具共用同一函数）
// ---------------------------------------------------------------------------

/**
 * 解析目标时刻（与上一版时间语义一致）：
 * when:'offpeak' -> nextOffPeakStart；when:'now' -> now+60s；
 * at（RFC3339）容错直传；否则 date + time（展示时区）。
 * @returns {{ok:true, fireAtMs:number} | {ok:false, code:string, message:string}}
 */
function resolveFireAtMs(input, nowMs, cfg) {
  const timeZone = cfg.timeZone
  const when = textValue(input.when)
  const isoAt = typeof input.at === 'string' ? input.at.trim() : ''

  if (when === 'offpeak' || when === 'now') {
    const peak = resolvePeakConfig(cfg)
    const target =
      when === 'offpeak'
        ? nextOffPeakStart(nowMs, peak) ?? alignSecond(nowMs + MS_PER_MINUTE)
        : alignSecond(nowMs + MS_PER_MINUTE)
    if (!Number.isFinite(target)) return fail('peak_unavailable', '无法计算目标时间')
    return { ok: true, fireAtMs: target }
  }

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

/**
 * 创建（或 replace）某会话的定时任务。HTTP 与工具共用。
 * @param {any} input { sessionId, prompt, title?, when?, date?, time?, at?, replace? }
 * @param {'client'|'agent'} source
 */
function createTaskForSession(input, cfg, scheduler, source) {
  const raw = input && typeof input === 'object' && !Array.isArray(input) ? input : {}

  const sessionId = textValue(raw.sessionId)
  if (!sessionId) return fail('invalid_session', 'sessionId 必须是非空字符串')

  const rawPrompt = typeof raw.prompt === 'string' ? raw.prompt : ''
  if (!rawPrompt.trim()) return fail('invalid_prompt', 'prompt 不能为空')

  const title = deriveTitle(raw.title, rawPrompt)
  const nowMs = scheduler.now()
  const resolved = resolveFireAtMs(raw, nowMs, cfg)
  if (!resolved.ok) return resolved
  if (!(resolved.fireAtMs > nowMs)) return fail('not_future', '定时时间必须在将来')

  // 单条限制与 replace 在 scheduler 里统一处理（HTTP 与工具完全同一条路径）。
  const result = scheduler.createTask({
    sessionId,
    prompt: rawPrompt,
    title,
    fireAtMs: resolved.fireAtMs,
    source,
    replace: raw.replace === true,
  })
  if (!result.ok) return result
  return { ok: true, task: buildTaskView(result.task, cfg) }
}

// ---------------------------------------------------------------------------
// /cancel
// ---------------------------------------------------------------------------

function cancelPayload(body, scheduler) {
  const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
  const sessionId = textValue(input.sessionId)
  if (!sessionId) return fail('invalid_session', 'sessionId 必须是非空字符串')
  return scheduler.cancelTask(sessionId)
}

// ---------------------------------------------------------------------------
// agent 工具 prompt_schedule
// ---------------------------------------------------------------------------

function registerTool(ctx, cfg, scheduler) {
  const onToolsReady = (toolsScoped) => {
    const tools = toolsScoped.get('tools')
    if (!tools || typeof tools.register !== 'function') return undefined
    const dispose = tools.register(buildToolDefinition(ctx, cfg, scheduler))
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
 * @param {{timeZone:string, promptPrefix:string}} cfg
 * @param {any} scheduler
 */
function buildToolDefinition(ctx, cfg, scheduler) {
  return {
    name: TOOL_NAME,
    description:
      '管理本会话的定时提示词（一次性提醒）。到点后插件会以**普通用户消息**把提示词投递回会话并开启新一轮对话' +
      '（走 sessionController，不走自动化/提醒引擎，没有 [SCHEDULE REMINDER] 之类的 framing）。' +
      '同一会话同一时间只允许一条定时消息：已有 active 时 create 返回 already_scheduled，换时间/换内容请传 replace:true。' +
      'action=create 新建；action=status（list 是别名）查看当前任务、上次投递结果与当前峰谷相位；action=cancel 取消。' +
      'create 优先传 when:"offpeak" 让服务端自动选下一个谷时（不用自己算时区/峰谷），也可显式传 date+time' +
      `（按展示时区 ${cfg.timeZone} 解释）或 when:"now"（尽快）。` +
      '不传 sessionId 时默认当前会话。所有失败都返回 {ok:false, code, message}，不抛错。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: {
          type: 'string',
          enum: ['status', 'list', 'create', 'cancel'],
          description: 'status/list 查看、create 新建、cancel 取消',
        },
        prompt: { type: 'string', description: 'create 用：到点要投递回会话的提示词' },
        title: { type: 'string', description: 'create 用：标题，缺省取 prompt 首行' },
        when: {
          type: 'string',
          enum: ['offpeak', 'now'],
          description:
            'create 用：offpeak=自动选下一个谷时（推荐，省算力费）；now=尽快。给了 when 则忽略 date/time',
        },
        date: { type: 'string', description: 'create 用：展示时区下的日期 YYYY-MM-DD' },
        time: { type: 'string', description: 'create 用：展示时区下的时间 HH:MM 或 HH:MM:SS' },
        replace: {
          type: 'boolean',
          description:
            'create 用：true=先清掉该会话已有的定时消息再建（换时间/换内容）；缺省 false，已有定时消息时返回 already_scheduled',
        },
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
        return runTool(args, exec, cfg, scheduler)
      } catch (error) {
        // 工具不允许把异常抛回模型。
        return fail('tool_failed', errorMessage(error))
      }
    },
  }
}

function runTool(args, exec, cfg, scheduler) {
  const input = args && typeof args === 'object' && !Array.isArray(args) ? args : {}
  const action = textValue(input.action)
  const execSessionId = readExecSessionId(exec)
  const sessionId = textValue(input.sessionId) || execSessionId

  if (action === 'status' || action === 'list') {
    if (!sessionId) return fail('invalid_session', 'sessionId 必须是非空字符串')
    return buildStatusPayload(sessionId, cfg, scheduler)
  }
  if (action === 'create') {
    return createTaskForSession({ ...input, sessionId }, cfg, scheduler, 'agent')
  }
  if (action === 'cancel') {
    if (!sessionId) return fail('invalid_session', 'sessionId 必须是非空字符串')
    return scheduler.cancelTask(sessionId)
  }
  return fail(
    'invalid_action',
    `action 必须是 status / list / create / cancel，收到：${action || '(空)'}`,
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

/** 标题兜底：客户端传来的优先；否则取 prompt 首行；最长 120 字符；再兜底默认标题。 */
function deriveTitle(rawTitle, prompt) {
  let title = typeof rawTitle === 'string' ? rawTitle.trim() : ''
  if (!title) {
    title = String(prompt)
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? ''
  }
  // 按码点截断，避免把代理对（emoji）切成半个字符。
  title = Array.from(title).slice(0, MAX_TITLE_LENGTH).join('').trim()
  return title || FALLBACK_TITLE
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
