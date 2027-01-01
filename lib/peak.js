/**
 * lib/peak.js — DeepSeek 官方「峰时 / 谷时」时段（与 dsh-cost-meter 完全一致）。
 *
 * 规则来源：本机 cost-meter 插件（dsh-cost-meter/lib/pricing.js 顶部注释与常数）：
 *   - 峰时 = 命中 peakWindows（UTC 小时，半开区间 [start,end)，支持 end<=start 跨午夜）
 *            且不在北京周末、且不在法定节假日、且已过 peakEffectiveAt；
 *   - 北京时间周六/周日（自 2026-08-22T16:00Z 起）全天谷价；调休上班的周末仍算谷；
 *   - peakHolidays 里的北京日历日全天谷价；
 *   - 谷时是「非峰时」的补集，没有固定窗口；
 *   - effectiveAt 之前是 base（无峰谷，按基础价）。
 *
 * 数据来源优先级：cost-meter 账本里的 config > 插件 config 强制覆盖 > builtin 常数。
 * 账本读取按 `mtimeMs + size` 缓存，文件没变就不重新 parse 600 KB 的 JSON。
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import {
  DEFAULT_TIME_ZONE,
  formatInZone,
  parseDateString,
  systemTimeZone,
  validTimeZone,
} from './time.js'

export { formatInZone }

// ---------------------------------------------------------------------------
// Builtin fallback（照抄 dsh-cost-meter 当前默认常数）
// ---------------------------------------------------------------------------

/** 峰时段窗口（UTC 小时，半开区间 [start, end)）。 */
export const DEFAULT_PEAK_WINDOWS = [
  { start: 1, end: 4 },
  { start: 6, end: 10 },
]

/** 2026 年安排中，峰谷规则生效后剩余的中国公众假期（北京日历日）。 */
export const PEAK_HOLIDAYS_2026 = [
  '2026-09-25', '2026-09-26', '2026-09-27',
  '2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04',
  '2026-10-05', '2026-10-06', '2026-10-07',
]

/** 国办发明电〔2026〕10号 公布的 2027 年公众假期（北京日历日）。 */
export const PEAK_HOLIDAYS_2027 = [
  '2027-01-01', '2027-01-02', '2027-01-03',
  '2027-02-05', '2027-02-06', '2027-02-07', '2027-02-08', '2027-02-09',
  '2027-02-10', '2027-02-11', '2027-02-12', '2027-02-13',
  '2027-04-03', '2027-04-04', '2027-04-05',
  '2027-05-01', '2027-05-02', '2027-05-03', '2027-05-04', '2027-05-05',
  '2027-06-09', '2027-09-15',
  '2027-10-01', '2027-10-02', '2027-10-03', '2027-10-04',
  '2027-10-05', '2027-10-06', '2027-10-07',
]

/** 内置兜底节假日：照抄 dsh-cost-meter 当前 DEFAULT_PEAK_HOLIDAYS。 */
export const DEFAULT_PEAK_HOLIDAYS = [...PEAK_HOLIDAYS_2026, ...PEAK_HOLIDAYS_2027]

/** 峰谷计价生效时刻（UTC）。两档方案已即时生效：置为过去时刻，门控恒通过。 */
export const DEFAULT_PEAK_EFFECTIVE_AT = '2026-08-01T00:00:00Z'

/** 周末全谷价生效时刻（UTC）：2026-08-23（周日）00:00 北京时间。 */
export const WEEKEND_OFFPEAK_EFFECTIVE_AT = '2026-08-22T16:00:00Z'

const BUILTIN_EFFECTIVE_AT_MS = Date.parse(DEFAULT_PEAK_EFFECTIVE_AT)
const WEEKEND_EFFECTIVE_AT_MS = Date.parse(WEEKEND_OFFPEAK_EFFECTIVE_AT)

const MS_PER_HOUR = 3600000
const MS_PER_DAY = 86400000
const BEIJING_OFFSET_MS = 8 * MS_PER_HOUR

const PHASE_LABELS = { peak: '峰时', offpeak: '谷时', base: '平价' }

/** 相位 -> 中文标签（峰时 / 谷时 / 平价）。 */
export function labelOfPhase(phase) {
  return PHASE_LABELS[phase] ?? PHASE_LABELS.base
}

// ---------------------------------------------------------------------------
// 配置规整
// ---------------------------------------------------------------------------

/** 峰时窗口数组：全部条目合法才接受（与 cost-meter validPeakSchedule 一致）；否则 null。 */
function normalizePeakWindows(raw) {
  if (!Array.isArray(raw)) return null
  const out = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') return null
    const start = Number(item.start)
    const end = Number(item.end)
    if (!Number.isFinite(start) || !Number.isFinite(end)) return null
    if (start < 0 || start >= 24 || end <= 0 || end > 24 || start === end) return null
    out.push({ start, end })
  }
  return out
}

/** 节假日（北京日历日）：null 表示「显式没有节假日」；非法返回 null。 */
function normalizeHolidays(raw) {
  if (raw === null) return []
  if (!Array.isArray(raw)) return null
  const out = []
  const seen = new Set()
  for (const day of raw) {
    if (typeof day !== 'string' || !parseDateString(day)) return null
    const key = day.trim()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(key)
  }
  return out
}

function parseIsoMs(value) {
  if (typeof value !== 'string' || !value.trim()) return null
  const ms = Date.parse(value.trim())
  return Number.isNaN(ms) ? null : ms
}

/** 内置兜底配置（账本读不到 / 字段非法时使用）。 */
export function builtinPeak() {
  return {
    source: 'builtin',
    windows: DEFAULT_PEAK_WINDOWS.map((window) => ({ ...window })),
    holidays: [...DEFAULT_PEAK_HOLIDAYS],
    effectiveAtMs: BUILTIN_EFFECTIVE_AT_MS,
    weekendEffectiveAtMs: WEEKEND_EFFECTIVE_AT_MS,
    peakEnabled: true,
    peakTimeZone: 'auto',
  }
}

function withDefaults(peakCfg) {
  const source = peakCfg && typeof peakCfg === 'object' ? peakCfg : {}
  return {
    windows: Array.isArray(source.windows) ? source.windows : DEFAULT_PEAK_WINDOWS,
    holidays: Array.isArray(source.holidays) ? source.holidays : DEFAULT_PEAK_HOLIDAYS,
    effectiveAtMs: Number.isFinite(source.effectiveAtMs) ? source.effectiveAtMs : BUILTIN_EFFECTIVE_AT_MS,
    weekendEffectiveAtMs: Number.isFinite(source.weekendEffectiveAtMs)
      ? source.weekendEffectiveAtMs
      : WEEKEND_EFFECTIVE_AT_MS,
    peakEnabled: source.peakEnabled !== false,
  }
}

// ---------------------------------------------------------------------------
// cost-meter 账本读取（带 mtime 缓存）
// ---------------------------------------------------------------------------

/** 账本路径：$DSH_HOME/storages/cost-meter/ledger.json（缺省 ~/.dsh）。 */
export function defaultLedgerPath() {
  const home =
    typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME.trim()
      ? process.env.DSH_HOME.trim()
      : path.join(os.homedir(), '.dsh')
  return path.join(home, 'storages', 'cost-meter', 'ledger.json')
}

// ledgerPath -> { key, value }；key = mtimeMs:size，文件没变就复用解析结果。
const ledgerCache = new Map()

function statCacheKey(stat) {
  const mtime = stat && Number.isFinite(stat.mtimeMs) ? stat.mtimeMs : Number(stat?.mtime ?? 0)
  const size = stat && Number.isFinite(stat.size) ? stat.size : -1
  return `${mtime}:${size}`
}

function parseLedgerPeak(json) {
  const config =
    json && typeof json === 'object' && json.config && typeof json.config === 'object'
      ? json.config
      : {}

  const windows = normalizePeakWindows(config.peakWindows)
  const holidays = normalizeHolidays(config.peakHolidays)
  const effectiveAtMs = parseIsoMs(config.peakEffectiveAt)

  return {
    source: 'cost-meter',
    windows: windows ?? DEFAULT_PEAK_WINDOWS.map((window) => ({ ...window })),
    holidays: holidays ?? [...DEFAULT_PEAK_HOLIDAYS],
    effectiveAtMs: effectiveAtMs ?? BUILTIN_EFFECTIVE_AT_MS,
    weekendEffectiveAtMs: WEEKEND_EFFECTIVE_AT_MS,
    peakEnabled: typeof config.peakEnabled === 'boolean' ? config.peakEnabled : true,
    peakTimeZone: typeof config.peakTimeZone === 'string' && config.peakTimeZone ? config.peakTimeZone : 'auto',
  }
}

/**
 * 读取 cost-meter 账本里的峰谷配置。
 * @param {{ ledgerPath?: string, fs?: { statSync: Function, readFileSync: Function } }} [options]
 *   options.fs 可注入，便于单测缓存失效；默认用 node:fs。
 * @returns {{ source: 'cost-meter'|'builtin', windows: Array<{start:number,end:number}>, holidays: string[], effectiveAtMs: number, weekendEffectiveAtMs: number, peakEnabled: boolean, peakTimeZone: string }}
 */
export function readCostMeterPeak(options = {}) {
  const ledgerPath =
    typeof options.ledgerPath === 'string' && options.ledgerPath
      ? options.ledgerPath
      : defaultLedgerPath()
  const fsImpl = options.fs ?? fs

  try {
    const stat = fsImpl.statSync(ledgerPath)
    const key = statCacheKey(stat)
    const cached = ledgerCache.get(ledgerPath)
    if (cached && cached.key === key) return cached.value

    const text = fsImpl.readFileSync(ledgerPath, 'utf8')
    const value = parseLedgerPeak(JSON.parse(text))
    ledgerCache.set(ledgerPath, { key, value })
    return value
  } catch {
    // 读不到 / 解析失败（含写入中的半截文件）：回退 builtin，不污染已有缓存。
    return builtinPeak()
  }
}

/**
 * 插件 config 规整：timeZone 仅用于展示；peakWindows / peakHolidays 可选强制覆盖。
 * 第 6 轮起插件只登记 deadline，不再有 promptPrefix 之类的投递配置。永不抛错。
 * @param {unknown} raw
 * @returns {{ timeZone: string, peakWindows?: Array<{start:number,end:number}>, peakHolidays?: string[] }}
 */
export function normalizeConfig(raw) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const config = {
    timeZone: validTimeZone(source.timeZone) ?? systemTimeZone(),
  }
  const windows = normalizePeakWindows(source.peakWindows)
  if (windows) config.peakWindows = windows
  // 空列表/空串表示「不覆盖」，跟随 cost-meter 账本或内置默认；显式空节假日由账本自身的 peakHolidays: []/null 表达。
  const holidays = normalizeHolidays(source.peakHolidays)
  if (holidays && holidays.length > 0) config.peakHolidays = holidays
  return config
}

/**
 * 合并数据源：插件 config 覆盖 > cost-meter 账本 > builtin。
 * @param {{peakWindows?: Array<{start:number,end:number}>, peakHolidays?: string[]}} [pluginConfig]
 * @param {Parameters<typeof readCostMeterPeak>[0]} [options]
 * @returns {{ source: 'cost-meter'|'builtin'|'plugin-config', windows: Array<{start:number,end:number}>, holidays: string[], effectiveAtMs: number, weekendEffectiveAtMs: number, peakEnabled: boolean, peakTimeZone: string }}
 */
export function resolvePeakConfig(pluginConfig, options) {
  const base = readCostMeterPeak(options)
  const config = pluginConfig && typeof pluginConfig === 'object' ? pluginConfig : {}
  const hasWindows = Array.isArray(config.peakWindows)
  const hasHolidays = Array.isArray(config.peakHolidays) && config.peakHolidays.length > 0
  if (!hasWindows && !hasHolidays) return base

  return {
    ...base,
    source: 'plugin-config',
    windows: hasWindows
      ? config.peakWindows.map((window) => ({ start: Number(window.start), end: Number(window.end) }))
      : base.windows,
    holidays: hasHolidays ? [...config.peakHolidays] : base.holidays,
  }
}

// ---------------------------------------------------------------------------
// 北京日历 / 窗口判定（与 cost-meter 同款算法）
// ---------------------------------------------------------------------------

/** 北京日历日的日序号（1970-01-01 为 0）。 */
function beijingDayIndex(atMs) {
  return Math.floor((atMs + BEIJING_OFFSET_MS) / MS_PER_DAY)
}

/** 北京星期：0=周日 … 6=周六（1970-01-01 为周四）。 */
function beijingWeekday(atMs) {
  return ((beijingDayIndex(atMs) + 4) % 7 + 7) % 7
}

function isBeijingWeekend(atMs) {
  const weekday = beijingWeekday(atMs)
  return weekday === 0 || weekday === 6
}

/** 北京日历日 'YYYY-MM-DD'。 */
function beijingDateKey(atMs) {
  return new Date(beijingDayIndex(atMs) * MS_PER_DAY).toISOString().slice(0, 10)
}

/** 是否命中峰时窗口：UTC 整点小时落在 [start, end)，end<=start 视为跨午夜。 */
function inPeakWindow(atMs, windows) {
  const hour = new Date(atMs).getUTCHours()
  return windows.some((window) => {
    const start = Number(window?.start)
    const end = Number(window?.end)
    if (!Number.isFinite(start) || !Number.isFinite(end)) return false
    if (start < end) return hour >= start && hour < end
    // 跨午夜窗口（本配置不会出现，兼容处理）。
    return hour >= start || hour < end
  })
}

// ---------------------------------------------------------------------------
// 纯函数 API（契约：phaseAt / nextTransition / nextOffPeakStart）
// ---------------------------------------------------------------------------

/**
 * 某一时刻的峰谷相位。
 * @param {number} atMs 真实 UTC 毫秒
 * @param {{windows?: Array<{start:number,end:number}>, holidays?: string[], effectiveAtMs?: number, weekendEffectiveAtMs?: number, peakEnabled?: boolean}} peakCfg
 * @returns {{ phase: 'peak'|'offpeak'|'base', weekend: boolean, holiday: boolean, reason: string }}
 *   reason: 'window' | 'outside-window' | 'weekend' | 'holiday' | 'before-effective' | 'peak-disabled'
 */
export function phaseAt(atMs, peakCfg) {
  const cfg = withDefaults(peakCfg)
  const at = Number.isFinite(atMs) ? atMs : Date.now()
  const weekend = isBeijingWeekend(at) && at >= cfg.weekendEffectiveAtMs
  const holiday = cfg.holidays.includes(beijingDateKey(at))

  if (!cfg.peakEnabled) return { phase: 'base', weekend, holiday, reason: 'peak-disabled' }
  if (at < cfg.effectiveAtMs) return { phase: 'base', weekend, holiday, reason: 'before-effective' }
  // 周末/节假日全天谷价优先于峰时窗口（调休上班的周末也按周末处理）。
  if (holiday) return { phase: 'offpeak', weekend, holiday: true, reason: 'holiday' }
  if (weekend) return { phase: 'offpeak', weekend: true, holiday, reason: 'weekend' }
  if (inPeakWindow(at, cfg.windows)) return { phase: 'peak', weekend: false, holiday: false, reason: 'window' }
  return { phase: 'offpeak', weekend: false, holiday: false, reason: 'outside-window' }
}

/**
 * 前后相位切换点（只保留相位真的改变的时刻）。
 * 候选集：北京日界（UTC 16:00）+ 每个窗口的 start/end（跨午夜 end 落到次日），
 * 扫描范围 max(12, min(380, 节假日数 + 8)) 天；另加峰值生效 / 周末生效两个边界。
 * @param {number} atMs
 * @param {object} peakCfg 同 phaseAt
 * @returns {{ nextOffPeak: {atMs:number}|null, nextPeak: {atMs:number}|null }}
 */
export function nextTransition(atMs, peakCfg) {
  const cfg = withDefaults(peakCfg)
  const at = Number.isFinite(atMs) ? atMs : Date.now()
  if (!cfg.peakEnabled) return { nextOffPeak: null, nextPeak: null }

  const span = Math.max(12, Math.min(380, cfg.holidays.length + 8))
  const candidates = new Set()
  const hourAt = (dayOffset, hour) => {
    const date = new Date(at)
    date.setUTCDate(date.getUTCDate() + dayOffset)
    date.setUTCHours(hour, 0, 0, 0)
    return date.getTime()
  }

  for (let day = -span; day <= span; day += 1) {
    candidates.add(hourAt(day, 16)) // 北京日界 = UTC 16:00（北京次日 00:00）
    for (const window of cfg.windows) {
      const start = Number(window?.start)
      const end = Number(window?.end)
      if (!Number.isFinite(start) || !Number.isFinite(end)) continue
      candidates.add(hourAt(day, start))
      candidates.add(hourAt(end <= start ? day + 1 : day, end))
    }
  }
  if (Number.isFinite(cfg.effectiveAtMs)) candidates.add(cfg.effectiveAtMs)
  if (Number.isFinite(cfg.weekendEffectiveAtMs)) candidates.add(cfg.weekendEffectiveAtMs)

  const points = [...candidates].sort((a, b) => a - b)
  let nextOffPeak = null
  let nextPeak = null
  for (const point of points) {
    if (point <= at) continue
    const before = phaseAt(point - 1, cfg).phase
    const after = phaseAt(point, cfg).phase
    if (before === after) continue
    if (after === 'offpeak' && nextOffPeak === null) nextOffPeak = { atMs: point }
    if (after === 'peak' && nextPeak === null) nextPeak = { atMs: point }
    if (nextOffPeak !== null && nextPeak !== null) break
  }
  return { nextOffPeak, nextPeak }
}

/**
 * 下一个「可以开始跑任务」的谷时时刻（epoch ms）。
 *
 * 语义（必须保证目标真的是谷价，而不是 60 秒后跨进峰时）：
 * 1. soon = now+60s 对齐到秒（给提醒引擎留调度余量）；
 * 2. 当前相位与 soon 时刻的相位都不是 peak -> 返回 soon；
 * 3. 否则（当前是峰时，或这 60 秒会跨进峰时）-> 返回 nextTransition().nextOffPeak；
 * 4. base（未生效 / 无峰谷）时退回 soon，保证 when:'offpeak' 不会拿到 null。
 *
 * 返回值非 null 时，其相位一定是 offpeak 或 base，不会是 peak。
 * @param {number} nowMs
 * @param {object} peakCfg
 * @returns {number|null}
 */
export function nextOffPeakStart(nowMs, peakCfg) {
  const at = Number.isFinite(nowMs) ? nowMs : Date.now()
  const soon = Math.floor((at + 60000) / 1000) * 1000
  const nowPhase = phaseAt(at, peakCfg).phase
  const soonPhase = phaseAt(soon, peakCfg).phase

  if (nowPhase !== 'peak' && soonPhase !== 'peak') return soon
  if (nowPhase === 'base') return soon

  const next = nextTransition(at, peakCfg).nextOffPeak
  return next && next.atMs > at ? next.atMs : null
}

/**
 * UTC 小时窗口 -> 展示时区下的 HH:MM 文本（按该时区当前偏移换算）。
 * @param {object} peakCfg
 * @param {string} timeZone 展示时区（非法回退默认）
 * @param {number} [nowMs] 参考时刻（决定 DST 偏移；默认现在）
 * @returns {Array<{start: string, end: string}>}
 */
export function windowTexts(peakCfg, timeZone, nowMs = Date.now()) {
  const cfg = withDefaults(peakCfg)
  const tz = validTimeZone(timeZone) ?? systemTimeZone()
  const reference = new Date(Number.isFinite(nowMs) ? nowMs : Date.now())
  const midnight = Date.UTC(
    reference.getUTCFullYear(),
    reference.getUTCMonth(),
    reference.getUTCDate(),
  )
  return cfg.windows.map((window) => {
    const start = Number(window?.start)
    const end = Number(window?.end)
    const startAt = midnight + (Number.isFinite(start) ? start : 0) * MS_PER_HOUR
    const endHours = Number.isFinite(end) ? (end <= start ? end + 24 : end) : 0
    return {
      start: formatInZone(startAt, tz).time.slice(0, 5),
      end: formatInZone(midnight + endHours * MS_PER_HOUR, tz).time.slice(0, 5),
    }
  })
}
