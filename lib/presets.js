/**
 * lib/presets.js — 峰谷相关的计算与对外快照（纯计算，不碰存储、不碰 HTTP）。
 *
 * 三个出口：
 * - buildPresetsPayload：卡片首屏要的全部峰谷信息（现在相位、下次谷时/峰时、窗口文案）；
 * - phaseLookup：查任意时刻的相位（自定义时间时用）；
 * - resolveFireAtMs：把 UI/工具给的"时间选择"解析成绝对毫秒时间戳。
 */
import {
  labelOfPhase,
  nextOffPeakStart,
  nextTransition,
  phaseAt,
  resolvePeakConfig,
  windowTexts,
} from './peak.js'
import { formatInZone, instantFromWallClock, normalizeLocalTime } from './time.js'
import { fail, normalizeDateString, textValue } from './util.js'

const MS_PER_MINUTE = 60000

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

/** 峰谷快照本体（`/snapshot` 空请求时返回）。字段是对外契约，不要随意改名。 */
export function buildPresetsPayload(pluginCfg, nowMs) {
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

/**
 * 读接口（v0.6.0 起合并了旧的 `/presets` 与 `/phase`）：
 * - 空请求 → 当前时刻的峰谷快照；
 * - 带 `date`+`time`（展示时区）或 `at`（RFC3339）→ 同一份快照，外加 `target` 描述该时刻的相位。
 *
 * 合并的理由：两者本来共用同一套峰谷计算，分成两个路径只会让客户端多一条分支、
 * 文档多一行、测试多一处；语义上它们就是"同一份快照，可选地看某个时刻"。
 */
export function buildSnapshot(body, pluginCfg, nowMs) {
  const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
  const hasTarget = ['date', 'time', 'at'].some(
    (key) => typeof input[key] === 'string' && input[key].trim() !== '',
  )
  const snapshot = buildPresetsPayload(pluginCfg, nowMs)
  if (!hasTarget) return snapshot
  const target = phaseLookup(input, pluginCfg, nowMs)
  if (!target.ok) return target
  return { ...snapshot, target }
}

/**
 * 查某个时刻的相位。请求：{ date?, time?, at? }（都不给则用现在）。
 * date/time 按展示时区解释；at 为带偏移的 RFC3339。
 * 只由 buildSnapshot 调用；不再单独暴露路由。
 */
export function phaseLookup(body, pluginCfg, nowMs) {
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

/**
 * 解析目标时刻（HTTP /timer/set 与工具 set 共用）：
 * fireAtMs（数字）> when:'offpeak'（下一个真谷时）/ when:'now'（now+60s）>
 * at（RFC3339 容错）> date + time（展示时区）。
 * @returns {{ok:true, fireAtMs:number} | {ok:false, code:string, message:string}}
 */
export function resolveFireAtMs(input, nowMs, cfg) {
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

/** 记下 set 用的是哪种时间选择方式，方便回看"当初排的是什么"。 */
export function describeSelector(input) {
  if (Number.isFinite(input?.fireAtMs) || typeof input?.fireAtMs === 'string') return 'fireAtMs'
  const when = textValue(input?.when)
  if (when === 'offpeak' || when === 'now') return `when:${when}`
  if (textValue(input?.at)) return 'at'
  return 'wallclock'
}
