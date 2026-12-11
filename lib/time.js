/**
 * lib/time.js — 纯函数时区工具（无外部依赖，可被 node:test 直接单测）。
 *
 * 峰谷规则本身在 lib/peak.js；这里只保留与「显示 / 输入解析」有关的工具：
 * - 取某时刻在指定 IANA 时区的墙钟（Intl，绝不读宿主本地时区）
 * - 墙钟 -> 真实时刻（把「墙钟当 UTC」域算完后按该时区偏移折回）
 * - 'HH:MM'/'HH:MM:SS' 与 'YYYY-MM-DD' 解析
 *
 * 说明：峰谷判定对齐 cost-meter（dsh-cost-meter），用固定 UTC+8 北京日历
 * 与 UTC 小时窗口，不依赖「显示时区」；显示时区只影响 UI 文案。
 */

export const DEFAULT_TIME_ZONE = 'Asia/Shanghai'

const MS_PER_SECOND = 1000
const MS_PER_MINUTE = 60 * MS_PER_SECOND

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/
const TIME_PATTERN = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/

// ---------------------------------------------------------------------------
// Intl 墙钟
// ---------------------------------------------------------------------------

function pad2(value) {
  return String(value).padStart(2, '0')
}

function pad4(value) {
  return String(value).padStart(4, '0')
}

const formatterCache = new Map()

function getFormatter(timeZone) {
  const cached = formatterCache.get(timeZone)
  if (cached) return cached
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
  if (formatterCache.size >= 32) formatterCache.clear()
  formatterCache.set(timeZone, formatter)
  return formatter
}

/**
 * 校验 IANA 时区并返回 trim 后的值；非法返回 null。
 * @param {unknown} value
 * @returns {string|null}
 */
export function validTimeZone(value) {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null
  try {
    getFormatter(trimmed)
    return trimmed
  } catch {
    return null
  }
}

/** 系统时区（Host 环境）；取不到就回退内置默认值。 */
export function systemTimeZone() {
  try {
    const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone
    return validTimeZone(zone) ?? DEFAULT_TIME_ZONE
  } catch {
    return DEFAULT_TIME_ZONE
  }
}

/** 非法/缺失时区退回**系统时区**（用户预期：定时显示跟随系统），绝不抛错。 */
function safeTimeZone(timeZone) {
  return validTimeZone(timeZone) ?? systemTimeZone()
}

function wallParts(instantMs, timeZone) {
  const instant = Number.isFinite(instantMs) ? instantMs : Date.now()
  const parts = getFormatter(timeZone).formatToParts(new Date(instant))
  const result = { year: 1970, month: 1, day: 1, hour: 0, minute: 0, second: 0 }
  for (const part of parts) {
    switch (part.type) {
      case 'year': result.year = Number(part.value); break
      case 'month': result.month = Number(part.value); break
      case 'day': result.day = Number(part.value); break
      case 'hour': result.hour = Number(part.value) % 24; break
      case 'minute': result.minute = Number(part.value); break
      case 'second': result.second = Number(part.value); break
      default: break
    }
  }
  return result
}

function formatDate(parts) {
  return `${pad4(parts.year)}-${pad2(parts.month)}-${pad2(parts.day)}`
}

function formatTime(parts) {
  return `${pad2(parts.hour)}:${pad2(parts.minute)}:${pad2(parts.second)}`
}

// ---------------------------------------------------------------------------
// 墙钟 <-> 真实时刻
//
// 「墙钟当 UTC」域：把 {y,m,d,h,mi,s} 交给 Date.UTC() 得到伪 UTC 毫秒。
// 日历算术全在这个域做，最后用该时区当时的 UTC 偏移折回真实时刻，
// 因此不依赖宿主时区，也能穿过夏令时切换。
// ---------------------------------------------------------------------------

function wallPartsToPseudoUtcMs(parts) {
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second)
}

/** 某真实时刻在指定时区的 UTC 偏移（分钟，东八区 = +480）。 */
function utcOffsetMinutes(instantMs, timeZone) {
  const parts = wallParts(instantMs, timeZone)
  const truncated = Math.floor(instantMs / MS_PER_SECOND) * MS_PER_SECOND
  return Math.round((wallPartsToPseudoUtcMs(parts) - truncated) / MS_PER_MINUTE)
}

/** 伪 UTC 毫秒 -> 真实时刻；迭代两轮让偏移收敛（处理夏令时）。 */
function pseudoUtcMsToInstant(pseudoMs, timeZone) {
  let instant = pseudoMs
  for (let round = 0; round < 2; round += 1) {
    const next = pseudoMs - utcOffsetMinutes(instant, timeZone) * MS_PER_MINUTE
    if (next === instant) break
    instant = next
  }
  return instant
}

// ---------------------------------------------------------------------------
// 解析
// ---------------------------------------------------------------------------

/** 解析 'HH:MM' / 'HH:MM:SS'（容忍 1 位小时），非法返回 null。 */
export function parseClockString(value) {
  if (typeof value !== 'string') return null
  const match = TIME_PATTERN.exec(value.trim())
  if (!match) return null
  const hour = Number(match[1])
  const minute = Number(match[2])
  const second = match[3] === undefined ? 0 : Number(match[3])
  if (hour > 23 || minute > 59 || second > 59) return null
  return { hour, minute, second, minutesOfDay: hour * 60 + minute }
}

/** 解析 'YYYY-MM-DD'，并校验日期真实存在（2026-02-30 -> null）。 */
export function parseDateString(value) {
  if (typeof value !== 'string') return null
  const match = DATE_PATTERN.exec(value.trim())
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const check = new Date(Date.UTC(year, month - 1, day))
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null
  }
  return { year, month, day }
}

/** 'HH:MM' -> 'HH:MM:SS'（已是 'HH:MM:SS' 则规整）；非法返回 null。 */
export function normalizeLocalTime(time) {
  const clock = parseClockString(time)
  if (!clock) return null
  return `${pad2(clock.hour)}:${pad2(clock.minute)}:${pad2(clock.second)}`
}

// ---------------------------------------------------------------------------
// 导出 API
// ---------------------------------------------------------------------------

/**
 * 某真实时刻在指定时区的墙钟。
 * @param {number} nowMs 真实 UTC 毫秒
 * @param {string} timeZone IANA 时区
 * @returns {{ date: string, time: string, minutesOfDay: number }}
 */
export function zonedNow(nowMs, timeZone) {
  const parts = wallParts(nowMs, safeTimeZone(timeZone))
  return {
    date: formatDate(parts),
    time: formatTime(parts),
    minutesOfDay: parts.hour * 60 + parts.minute,
  }
}

/**
 * 某真实时刻在指定时区的墙钟（只要日期 + 时间）。
 * @param {number} atMs
 * @param {string} timeZone IANA 时区（非法回退默认）
 * @returns {{ date: string, time: string }}
 */
export function formatInZone(atMs, timeZone) {
  const parts = wallParts(atMs, safeTimeZone(timeZone))
  return { date: formatDate(parts), time: formatTime(parts) }
}

/**
 * 把「指定时区下的墙钟」换算成真实时刻（epoch ms）。
 * @param {string} dateStr 'YYYY-MM-DD'
 * @param {string} timeStr 'HH:MM' 或 'HH:MM:SS'
 * @param {string} timeZone IANA 时区（非法回退默认）
 * @returns {number|null} 非法输入返回 null
 */
export function instantFromWallClock(dateStr, timeStr, timeZone) {
  const date = parseDateString(dateStr)
  const clock = parseClockString(timeStr)
  if (!date || !clock) return null
  const pseudoMs = Date.UTC(
    date.year,
    date.month - 1,
    date.day,
    clock.hour,
    clock.minute,
    clock.second,
  )
  return pseudoUtcMsToInstant(pseudoMs, safeTimeZone(timeZone))
}
