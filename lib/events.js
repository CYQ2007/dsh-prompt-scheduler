/**
 * lib/events.js — 事件日志（events.log），让"到点到底发没发、为什么没发"能自证。
 *
 * 为什么需要它：定时发送的核心动作发生在浏览器端（点 composer 的发送按钮），Host 看不到。
 * 出了问题时只能靠文件 mtime + 会话日志反推，既慢又容易误判。现在客户端把每个决策点回传，
 * Host 记一行 JSON，诊断变成"读文件/查日志"而不是"再点一遍 UI"。
 *
 * 文件：$DSH_HOME/storages/prompt-scheduler/events.log（一行一个 JSON）
 *   { "ms": 0, "at": "ISO", "kind": "set|clear|report|...", ...字段 }
 *
 * 规则：
 * - 只追加，不做多代备份：超过上限就把整份滚成 events.log.1（覆盖旧的那一代）；
 * - 写/读失败只 warn，绝不影响定时与发送（日志是旁路，不是主链路）；
 * - 字段只接受字符串/数字/布尔，字符串截断到 300 字符，避免把大对象写进日志。
 */

import fs from 'node:fs'
import path from 'node:path'

import { defaultTimerPath } from './deadline.js'

/** 单份日志上限：256 KiB 足够放下上千条事件。 */
export const DEFAULT_MAX_BYTES = 256 * 1024
export const DEFAULT_READ_LIMIT = 50
export const MAX_READ_LIMIT = 200
const MAX_FIELD_CHARS = 300

/** events.log 的默认路径：与 timer.json 同目录。 */
export function defaultEventsPath(env = process.env) {
  return path.join(path.dirname(defaultTimerPath(env)), 'events.log')
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

/** 只保留可 JSON 化的标量字段，并截断过长的字符串。 */
function normalizeFields(fields) {
  const out = {}
  if (!isPlainObject(fields)) return out
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined || value === null) continue
    if (typeof value === 'string') {
      out[key] = value.length > MAX_FIELD_CHARS ? `${value.slice(0, MAX_FIELD_CHARS)}…` : value
      continue
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
      out[key] = value
      continue
    }
    if (typeof value === 'boolean') out[key] = value
  }
  return out
}

/**
 * 事件日志句柄。
 * @param {{filePath?: string, fs?: typeof fs, logger?: {warn?: Function}, now?: () => number, maxBytes?: number}} [options]
 */
export function createEventLog(options = {}) {
  const filePath =
    typeof options.filePath === 'string' && options.filePath ? options.filePath : defaultEventsPath()
  const fsImpl = options.fs ?? fs
  const logger = options.logger ?? console
  const now = typeof options.now === 'function' ? options.now : () => Date.now()
  const maxBytes =
    Number.isFinite(options.maxBytes) && options.maxBytes > 0 ? Math.floor(options.maxBytes) : DEFAULT_MAX_BYTES

  const warn = (message, error) => {
    try {
      logger.warn?.(`[prompt-scheduler] ${message}`, error)
    } catch {
      /* ignore */
    }
  }

  /** 写之前先看大小：装不下就把整份滚成 .1（只保留一代）。 */
  function rotateIfNeeded(nextBytes) {
    try {
      const stat = fsImpl.statSync(filePath)
      if (stat.size + nextBytes <= maxBytes) return
      fsImpl.renameSync(filePath, `${filePath}.1`)
    } catch (error) {
      if (error && error.code !== 'ENOENT') warn(`滚动 events.log 失败：${filePath}`, error)
    }
  }

  /**
   * 追加一条事件。返回是否写入成功；失败只 warn。
   * @param {string} kind 事件类型（set / clear / report / ...）
   * @param {Record<string, unknown>} [fields] 标量字段
   */
  function record(kind, fields) {
    const name = typeof kind === 'string' ? kind.trim() : ''
    if (!name) return false
    const ms = now()
    const payload = { ms, at: new Date(ms).toISOString(), kind: name, ...normalizeFields(fields) }
    let line
    try {
      line = `${JSON.stringify(payload)}\n`
    } catch (error) {
      warn('events 事件无法序列化，已丢弃', error)
      return false
    }
    try {
      fsImpl.mkdirSync(path.dirname(filePath), { recursive: true })
      rotateIfNeeded(Buffer.byteLength(line, 'utf8'))
      fsImpl.appendFileSync(filePath, line, 'utf8')
      return true
    } catch (error) {
      warn(`写 events.log 失败：${filePath}`, error)
      return false
    }
  }

  /**
   * 读最近的事件（按时间升序返回，最新的在最后）。
   * @param {{limit?: number, sessionId?: string}} [options]
   * @returns {Array<Record<string, unknown>>}
   */
  function read(readOptions = {}) {
    const rawLimit = Number.isFinite(readOptions.limit) ? Math.floor(readOptions.limit) : DEFAULT_READ_LIMIT
    const limit = Math.min(Math.max(rawLimit, 1), MAX_READ_LIMIT)
    const sessionId = typeof readOptions.sessionId === 'string' ? readOptions.sessionId.trim() : ''
    let text
    try {
      text = fsImpl.readFileSync(filePath, 'utf8')
    } catch (error) {
      if (!error || error.code !== 'ENOENT') warn(`读 events.log 失败：${filePath}`, error)
      return []
    }
    const out = []
    for (const line of text.split('\n')) {
      const trimmed = line.trim()
      if (!trimmed) continue
      let event
      try {
        event = JSON.parse(trimmed)
      } catch {
        continue
      }
      if (!isPlainObject(event)) continue
      if (sessionId && event.sessionId !== sessionId) continue
      out.push(event)
    }
    return out.slice(-limit)
  }

  /** 清空日志（诊断/测试用）。 */
  function clear() {
    try {
      fsImpl.writeFileSync(filePath, '', 'utf8')
      return true
    } catch (error) {
      if (!error || error.code !== 'ENOENT') warn(`清空 events.log 失败：${filePath}`, error)
      return false
    }
  }

  return { filePath, record, read, clear }
}
