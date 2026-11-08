/**
 * prompt-scheduler — Host 侧入口。
 *
 * 职责：
 * - 注册 webServer 路由 /__dsh-prompt-scheduler（供浏览器端 client.js 调用）
 * - 注册 agent 工具 prompt_schedule（便于模型自检/自用）
 * - 一切定时投递都委托给 Host 服务 ctx.get('schedule')（@deepseek-ai/dsh-schedule），
 *   本插件没有计时器、不做持久化：DSH 不在运行时不会有任何投递。
 * - 峰谷判定委托给 lib/peak.js（与 dsh-cost-meter 同款规则，数据读 cost-meter 账本）。
 *
 * 生命周期：所有注册都通过 ctx.inject 回调返回的清理函数回收，插件卸载后无残留。
 */

import {
  formatInZone,
  instantFromWallClock,
  normalizeLocalTime,
} from './lib/time.js'
import {
  labelOfPhase,
  nextOffPeakStart,
  nextTransition,
  normalizeConfig,
  phaseAt,
  resolvePeakConfig,
  windowTexts,
} from './lib/peak.js'

/**
 * 无硬依赖：apply 时只做注册，真正的可选服务（webServer / tools / schedule）
 * 都在用到的那一刻才通过 ctx.get(name) 解析，缺失时优雅降级。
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

// ---------------------------------------------------------------------------
// 对外入口
// ---------------------------------------------------------------------------

/**
 * @param {any} ctx Cordis 插件上下文
 * @param {unknown} config cordis.patch.yml 里该插件的 config（普通对象）
 */
export function apply(ctx, config) {
  const cfg = normalizeConfig(config)
  registerRoute(ctx, cfg)
  registerTool(ctx, cfg)
}

// ---------------------------------------------------------------------------
// webServer 路由
// ---------------------------------------------------------------------------

function registerRoute(ctx, cfg) {
  /** @param {any} webScoped 已拿到 webServer 的派生上下文 */
  const onWebServerReady = (webScoped) => {
    const server = webScoped.get('webServer')
    if (!server || typeof server.register !== 'function') return undefined
    // (kind, path) 重复注册会抛错，因此这里只注册一次。
    const dispose = server.register({
      kind: 'prefix',
      path: ROUTE_PREFIX,
      handler: (req, res) => handleRoute(req, res, ctx, cfg),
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
 * @param {any} ctx 插件上下文（用于按需取 schedule）
 * @param {{timeZone:string, promptPrefix:string, peakWindows?:Array<{start:number,end:number}>, peakHolidays?:string[]}} cfg
 */
async function handleRoute(req, res, ctx, cfg) {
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
        return sendJson(res, 200, buildPresetsPayload(cfg))
      case '/phase':
        return sendJson(res, 200, phaseLookup(body, cfg))
      case '/create':
        return sendJson(res, 200, await createSchedule(body, ctx, cfg))
      case '/list':
        return sendJson(res, 200, await listSchedules(body, ctx, cfg))
      case '/delete':
        return sendJson(res, 200, await deleteSchedule(body, ctx))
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
// 峰谷快照（/presets、/list、/phase 共用）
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
// /config 与 /presets
// ---------------------------------------------------------------------------

function buildPresetsPayload(pluginCfg, nowMs = Date.now()) {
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
// /phase
// ---------------------------------------------------------------------------

/**
 * 查某个时刻的相位。请求：{ date?, time?, at? }（都不给则用现在）。
 * date/time 按展示时区解释；at 为带偏移的 RFC3339。
 */
function phaseLookup(body, pluginCfg, nowMs = Date.now()) {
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
// /create
// ---------------------------------------------------------------------------

async function createSchedule(body, ctx, pluginCfg, signal) {
  const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {}

  const sessionId = textValue(input.sessionId)
  if (!sessionId) return fail('invalid_session', 'sessionId 必须是非空字符串')

  const rawPrompt = typeof input.prompt === 'string' ? input.prompt : ''
  if (!rawPrompt.trim()) return fail('invalid_prompt', 'prompt 不能为空')

  const title = deriveTitle(input.title, rawPrompt)
  const prompt = pluginCfg.promptPrefix ? `${pluginCfg.promptPrefix}\n${rawPrompt}` : rawPrompt

  const timeZone = pluginCfg.timeZone
  const nowMs = Date.now()
  const peak = resolvePeakConfig(pluginCfg)
  const when = textValue(input.when)
  const isoAt = typeof input.at === 'string' ? input.at.trim() : ''

  let at
  let targetAtMs
  if (when === 'offpeak' || when === 'now') {
    // 服务端算时间：
    // - offpeak = 下一个谷时（保证目标不是峰时；若 now+60s 会跨进峰时，顺延到真正的谷时起点）
    // - now = 尽快（now+60s；允许落进峰时，语义就是「现在发」）
    const target =
      when === 'offpeak'
        ? nextOffPeakStart(nowMs, peak) ?? alignSecond(nowMs + MS_PER_MINUTE)
        : alignSecond(nowMs + MS_PER_MINUTE)
    if (!Number.isFinite(target)) return fail('peak_unavailable', '无法计算目标时间')
    const local = formatInZone(target, timeZone)
    at = { date: local.date, time: local.time, time_zone: timeZone }
    targetAtMs = target
  } else if (isoAt) {
    // 容错路径：带偏移的 RFC3339 字符串原样交给 schedule。
    const parsed = Date.parse(isoAt)
    if (Number.isNaN(parsed)) {
      return fail('invalid_time', 'at 必须是带时区偏移的 RFC3339 字符串，或改用 date+time')
    }
    at = isoAt
    targetAtMs = parsed
  } else {
    const date = normalizeDateString(input.date)
    if (!date) return fail('invalid_time', 'date 必须是合法的 YYYY-MM-DD')
    const time = normalizeLocalTime(input.time)
    if (!time) return fail('invalid_time', 'time 必须是合法的 HH:MM 或 HH:MM:SS')
    at = { date, time, time_zone: timeZone }
    targetAtMs = instantFromWallClock(date, time, timeZone)
  }

  const schedule = getSchedule(ctx)
  if (!schedule) return fail('schedule_unavailable', 'schedule 服务不可用')

  // 一个会话同一时间只允许一条 active 定时消息：下一条提示词必须等上一条 agent
  // 回复之后才写得出来，多条排着只会乱。检查 + 创建是两步（schedule 服务自身有
  // 串行队列，但极端并发下仍可能两条同时通过检查）；这个窄窗口接受，客户端是
  // 串行操作的，单请求内顺序严格：先查 -> 必要时先删 -> 再建。
  const replace = input.replace === true
  let active = []
  try {
    active = await listActiveForSession(schedule, sessionId)
  } catch (error) {
    return fail(errorCodeOf(error, 'list_failed'), errorMessage(error))
  }

  if (active.length > 0 && !replace) {
    // 直接拒绝，不建任何东西。
    return fail('already_scheduled', '本会话已有一条定时消息，先取消或替换它。')
  }

  if (active.length > 0) {
    // replace:true：先清掉该会话所有 active（历史遗留的多条也一起清）。
    // 某个删除失败也要继续尝试其余；全部尝试完仍有失败则报错，绝不带着
    // 半删状态去创建新的。
    const failures = []
    for (const item of active) {
      try {
        const result = await schedule.delete({ sessionId, id: item.id })
        if (!result || result.deleted !== true) {
          failures.push(errorMessage(result && result.code ? result.code : 'delete_failed'))
        }
      } catch (error) {
        failures.push(errorMessage(error))
      }
    }
    if (failures.length > 0) {
      return fail('replace_failed', `替换旧定时消息失败：${failures[0]}`)
    }
  }

  try {
    const record = await schedule.create(sessionId, { prompt, title, at }, signal)
    const phase = Number.isFinite(targetAtMs) ? phaseAt(targetAtMs, peak).phase : null
    return { ok: true, record: { ...pickCreatedRecord(record), phase } }
  } catch (error) {
    return fail(errorCodeOf(error, 'create_failed'), errorMessage(error))
  }
}

/**
 * 列出某会话当前的 active 定时任务。
 * 优先用 schedule.list({sessionId})（会话级 API），没有就 catalog 过滤。
 * @returns {Promise<Array<{id: string, status: string|undefined}>>}
 */
async function listActiveForSession(schedule, sessionId) {
  const rows =
    typeof schedule.list === 'function'
      ? await schedule.list({ sessionId })
      : await schedule.catalog()
  return (Array.isArray(rows) ? rows : [])
    .filter((row) => row && typeof row === 'object')
    // list() 可能不带 sessionId 字段；带的话再核一次，避免拿到别的会话。
    .filter((row) => !row.sessionId || row.sessionId === sessionId)
    .filter((row) => row.status !== 'inactive')
    .map((row) => ({ id: textValue(row.id), status: row.status }))
    .filter((row) => row.id)
}

function pickCreatedRecord(record) {
  const source = record && typeof record === 'object' ? record : {}
  return {
    id: textValue(source.id),
    kind: typeof source.kind === 'string' && source.kind ? source.kind : 'at',
    title: typeof source.title === 'string' ? source.title : '',
    prompt: typeof source.prompt === 'string' ? source.prompt : '',
    scheduledAt: scheduledAtValue(source.scheduledAt),
  }
}

/** scheduledAt 统一成字符串（服务端一般给 ISO 字符串；容错数字/Date）。 */
function scheduledAtValue(value) {
  if (typeof value === 'string') return value
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString()
  if (typeof value === 'number' && Number.isFinite(value)) return new Date(value).toISOString()
  return ''
}

// ---------------------------------------------------------------------------
// /list
// ---------------------------------------------------------------------------

async function listSchedules(body, ctx, pluginCfg, nowMs = Date.now()) {
  const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
  const sessionId = textValue(input.sessionId)

  const schedule = getSchedule(ctx)
  if (!schedule) return fail('schedule_unavailable', 'schedule 服务不可用')

  try {
    const catalog = await schedule.catalog()
    const rows = Array.isArray(catalog) ? catalog : []
    const items = rows
      .filter((row) => row && typeof row === 'object')
      // 带 sessionId 时只返回该会话；不带时返回全部。
      .filter((row) => (sessionId ? row.sessionId === sessionId : true))
      .map(pickListItem)
    // 顺手带上当前相位，工具跑一次 list 就知道现在是不是谷价。
    const snapshot = buildPeakSnapshot(pluginCfg, nowMs)
    return {
      ok: true,
      items,
      phaseNow: snapshot.phaseNow,
      nextOffPeak: snapshot.nextOffPeak,
    }
  } catch (error) {
    return fail(errorCodeOf(error, 'list_failed'), errorMessage(error))
  }
}

/** 字段顺序固定：id, kind, title, prompt, scheduledAt, sessionId, status, [lastDelivery]。 */
function pickListItem(row) {
  const item = {
    id: textValue(row.id),
    kind: typeof row.kind === 'string' && row.kind ? row.kind : 'at',
    title: typeof row.title === 'string' ? row.title : '',
    prompt: typeof row.prompt === 'string' ? row.prompt : '',
    scheduledAt: scheduledAtValue(row.scheduledAt),
    sessionId: textValue(row.sessionId),
    status: row.status === 'inactive' ? 'inactive' : 'active',
  }
  const delivery = row.lastDelivery
  if (delivery && typeof delivery === 'object') {
    item.lastDelivery = {
      scheduledAt: delivery.scheduledAt ?? null,
      deliveredAt: delivery.deliveredAt ?? null,
      messageId: delivery.messageId ?? null,
    }
  }
  return item
}

// ---------------------------------------------------------------------------
// /delete
// ---------------------------------------------------------------------------

async function deleteSchedule(body, ctx) {
  const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
  const sessionId = textValue(input.sessionId)
  const id = textValue(input.id)
  if (!sessionId) return fail('invalid_session', 'sessionId 必须是非空字符串')
  if (!id) return fail('invalid_id', 'id 必须是非空字符串')

  const schedule = getSchedule(ctx)
  if (!schedule) return fail('schedule_unavailable', 'schedule 服务不可用')

  try {
    const result = await schedule.delete({ sessionId, id })
    if (result && result.deleted === true) return { ok: true, deleted: true }
    const code = result && typeof result.code === 'string' ? result.code : 'schedule_not_found'
    return fail(code, code === 'schedule_not_found' ? '未找到该定时提醒' : '取消定时提醒失败')
  } catch (error) {
    return fail(errorCodeOf(error, 'delete_failed'), errorMessage(error))
  }
}

// ---------------------------------------------------------------------------
// agent 工具 prompt_schedule
// ---------------------------------------------------------------------------

function registerTool(ctx, cfg) {
  const onToolsReady = (toolsScoped) => {
    const tools = toolsScoped.get('tools')
    if (!tools || typeof tools.register !== 'function') return undefined
    const dispose = tools.register(buildToolDefinition(ctx, cfg))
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
 * @param {{timeZone:string, promptPrefix:string, peakWindows?:Array<{start:number,end:number}>, peakHolidays?:string[]}} cfg
 */
function buildToolDefinition(ctx, cfg) {
  return {
    name: TOOL_NAME,
    description:
      '管理本会话的定时提示词（一次性提醒）：到点后由 DSH 的提醒引擎把提示词投递回会话并自动开跑。' +
      '峰谷按 DeepSeek 官方规则（与 cost-meter 插件一致）：峰时为 UTC 01:00–04:00、06:00–10:00（北京时间 09:00–12:00、14:00–18:00），' +
      '其余时段、北京时间周末与中国法定节假日全天为谷价（谷时半价），规则随 cost-meter 的峰谷配置变化。' +
      'action=create：优先传 when:"offpeak" 让服务端自动选下一个谷时（不用自己算时区/峰谷）；' +
      `也可显式传 date+time（按展示时区 ${cfg.timeZone} 解释），或传 RFC3339 的 at。` +
      '同一会话同一时间只允许一条定时消息：已有 active 时 create 返回 already_scheduled；' +
      '要换时间/换内容请传 replace:true（先删掉该会话所有 active 再建新的）。' +
      '不传 sessionId 时默认当前会话；action=list 列出定时提示词（默认当前会话）并顺带返回当前相位；' +
      'action=cancel 按 id 取消。所有失败都返回 {ok:false, code, message}，不抛错。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'create', 'cancel'],
          description: 'list 列出、create 新建、cancel 取消',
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
            'create 用：true=先删掉该会话已有的定时消息再建（换时间/换内容）；缺省 false，已有定时消息时返回 already_scheduled',
        },
        id: { type: 'string', description: 'cancel 用：定时提醒的 id' },
        sessionId: {
          type: 'string',
          description: '可选：目标会话 id，缺省用当前会话（list 时不传则列出全部会话）',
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
        return await runTool(args, exec, ctx, cfg)
      } catch (error) {
        // 工具不允许把异常抛回模型。
        return fail('tool_failed', errorMessage(error))
      }
    },
  }
}

async function runTool(args, exec, ctx, cfg) {
  const input = args && typeof args === 'object' && !Array.isArray(args) ? args : {}
  const action = textValue(input.action)
  const execSessionId = readExecSessionId(exec)
  const signal = exec && typeof exec === 'object' ? exec.signal : undefined
  const sessionId = textValue(input.sessionId) || execSessionId

  if (action === 'list') {
    return listSchedules({ sessionId }, ctx, cfg)
  }
  if (action === 'create') {
    return createSchedule(
      {
        sessionId,
        prompt: input.prompt,
        title: input.title,
        when: input.when,
        date: input.date,
        time: input.time,
        at: input.at,
        replace: input.replace,
      },
      ctx,
      cfg,
      signal,
    )
  }
  if (action === 'cancel') {
    return deleteSchedule({ sessionId, id: input.id }, ctx)
  }
  return fail(
    'invalid_action',
    `action 必须是 list / create / cancel，收到：${action || '(空)'}`,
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

function getSchedule(ctx) {
  try {
    const schedule = ctx?.get?.('schedule')
    return schedule && typeof schedule.create === 'function' ? schedule : undefined
  } catch {
    return undefined
  }
}

function fail(code, message) {
  return { ok: false, code: String(code || 'error'), message: String(message || '') }
}

function errorCodeOf(error, fallback) {
  const code = error && typeof error === 'object' ? error.code : undefined
  return typeof code === 'string' && code ? code : fallback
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
