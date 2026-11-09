/**
 * lib/deadline.js — 每个会话的「定时发送」截止时间（deadline）存储。
 *
 * 第 6 轮语义：定时的是**按下发送这个动作**，不是一条消息快照。
 * Host 只登记一个时间点，不保存内容、不投递；到点由浏览器端用**当时输入框里的内容**发送。
 *
 * 文件：$DSH_HOME/storages/prompt-scheduler/timer.json
 *   { "version": 1, "timers": { "<sessionId>": { "fireAtMs": 0, "createdAtMs": 0 } } }
 *
 * 规则：
 * - 单条 / 会话（同一个 session 再次 set 就是覆盖，没有「已有一条」的概念）；
 * - 写：先写同目录临时文件再 rename（原子）；同步 fs 在 node 单线程下天然串行；
 * - 读不到（首次运行）→ 静默空状态；读坏 / 版本不认识 → 空状态 + warn，插件继续工作。
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const TIMER_VERSION = 1

/** timer.json 的默认路径：$DSH_HOME/storages/prompt-scheduler/timer.json。 */
export function defaultTimerPath(env = process.env) {
  const home =
    env && typeof env.DSH_HOME === 'string' && env.DSH_HOME.trim()
      ? env.DSH_HOME.trim()
      : path.join(os.homedir(), '.dsh')
  return path.join(home, 'storages', 'prompt-scheduler', 'timer.json')
}

/** 空状态。 */
export function emptyState() {
  return { version: TIMER_VERSION, timers: {} }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function normalizeEntry(raw) {
  if (!isPlainObject(raw)) return null
  if (!Number.isFinite(raw.fireAtMs)) return null
  return {
    fireAtMs: raw.fireAtMs,
    createdAtMs: Number.isFinite(raw.createdAtMs) ? raw.createdAtMs : 0,
  }
}

/**
 * 解析 timer.json 文本；损坏 / 版本不认识返回 null（调用方用空状态继续）。
 * @param {string} text
 * @returns {{version:number, timers:Record<string,{fireAtMs:number,createdAtMs:number}>}|null}
 */
export function parseState(text) {
  let raw
  try {
    raw = JSON.parse(text)
  } catch {
    return null
  }
  if (!isPlainObject(raw) || raw.version !== TIMER_VERSION) return null

  const state = emptyState()
  if (isPlainObject(raw.timers)) {
    for (const [sessionId, entryRaw] of Object.entries(raw.timers)) {
      if (typeof sessionId !== 'string' || !sessionId) continue
      const entry = normalizeEntry(entryRaw)
      if (entry) state.timers[sessionId] = entry
    }
  }
  return state
}

/**
 * 内存状态 + 原子落盘（同步；文件很小）。
 * @param {{ filePath?: string, fs?: typeof fs, logger?: { warn: Function }, now?: () => number }} [options]
 */
export function createTimerStore(options = {}) {
  const filePath =
    typeof options.filePath === 'string' && options.filePath ? options.filePath : defaultTimerPath()
  const fsImpl = options.fs ?? fs
  const logger = options.logger ?? console
  const now = typeof options.now === 'function' ? options.now : () => Date.now()
  let state = emptyState()
  let tmpCounter = 0

  const warn = (message, error) => {
    try {
      logger.warn?.(`[prompt-scheduler] ${message}`, error)
    } catch {
      /* ignore */
    }
  }

  function load() {
    let text
    try {
      text = fsImpl.readFileSync(filePath, 'utf8')
    } catch (error) {
      if (!error || error.code !== 'ENOENT') {
        warn(`读取 timer.json 失败，使用空状态：${filePath}`, error)
      }
      state = emptyState()
      return state
    }
    const parsed = parseState(text)
    if (!parsed) {
      warn(`timer.json 损坏/版本不认识，使用空状态：${filePath}`)
      state = emptyState()
      return state
    }
    state = parsed
    return state
  }

  function save() {
    const text = JSON.stringify(state, null, 2)
    const dir = path.dirname(filePath)
    const tmp = `${filePath}.${process.pid}.${++tmpCounter}.tmp`
    try {
      fsImpl.mkdirSync(dir, { recursive: true })
      fsImpl.writeFileSync(tmp, text, 'utf8')
      fsImpl.renameSync(tmp, filePath)
      return true
    } catch (error) {
      warn(`写入 timer.json 失败：${filePath}`, error)
      try {
        fsImpl.unlinkSync?.(tmp)
      } catch {
        /* ignore */
      }
      return false
    }
  }

  return {
    filePath,
    get state() {
      return state
    },
    load,
    save,
    /** @returns {{fireAtMs:number, createdAtMs:number}|null} */
    readTimer(sessionId) {
      if (typeof sessionId !== 'string' || !sessionId) return null
      const entry = state.timers[sessionId]
      return entry ? { fireAtMs: entry.fireAtMs, createdAtMs: entry.createdAtMs } : null
    },
    /** 覆盖写入该会话的 deadline；返回写入的条目（sessionId/时间非法返回 null）。 */
    writeTimer(sessionId, fireAtMs) {
      if (typeof sessionId !== 'string' || !sessionId) return null
      if (!Number.isFinite(fireAtMs)) return null
      const entry = { fireAtMs, createdAtMs: now() }
      state.timers[sessionId] = entry
      save()
      return { fireAtMs: entry.fireAtMs, createdAtMs: entry.createdAtMs }
    },
    /** @returns {boolean} 是否真的删掉了一条 */
    clearTimer(sessionId) {
      if (typeof sessionId !== 'string' || !sessionId || !state.timers[sessionId]) return false
      delete state.timers[sessionId]
      save()
      return true
    },
    /** 全部 deadline 的副本（诊断/客户端全量用）。 */
    readAll() {
      const out = {}
      for (const [sessionId, entry] of Object.entries(state.timers)) out[sessionId] = { ...entry }
      return out
    },
    reset() {
      state = emptyState()
    },
  }
}
