/**
 * lib/tasks.js — 待发送任务的落盘存储。
 *
 * 文件：$DSH_HOME/storages/prompt-scheduler/tasks.json（version 1，单条/会话，key = sessionId）。
 *
 * 规则：
 * - 读不到文件（首次运行）→ 静默空状态；读坏 / JSON 损坏 / 版本不认识 → 空状态 + warn，
 *   插件继续工作，绝不崩。
 * - 写：先写同目录临时文件再 rename 覆盖（原子）。同步 fs API 在 node 单线程下天然串行，
 *   两次写不可能交错（这就是契约要求的「写队列/链」在同步实现下的等价物）。
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const TASKS_VERSION = 1

const LAST_KINDS = new Set(['sent', 'cancelled', 'missed', 'failed'])

/** tasks.json 的默认路径：$DSH_HOME/storages/prompt-scheduler/tasks.json。 */
export function defaultTasksPath(env = process.env) {
  const home =
    env && typeof env.DSH_HOME === 'string' && env.DSH_HOME.trim()
      ? env.DSH_HOME.trim()
      : path.join(os.homedir(), '.dsh')
  return path.join(home, 'storages', 'prompt-scheduler', 'tasks.json')
}

/** 空状态。 */
export function emptyState() {
  return { version: TASKS_VERSION, tasks: {}, last: {} }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function normalizeTask(raw, sessionId) {
  if (!isPlainObject(raw)) return null
  if (typeof sessionId !== 'string' || !sessionId) return null
  if (typeof raw.id !== 'string' || !raw.id) return null
  if (typeof raw.prompt !== 'string') return null
  if (!Number.isFinite(raw.fireAtMs)) return null
  return {
    id: raw.id,
    sessionId,
    prompt: raw.prompt,
    title: typeof raw.title === 'string' ? raw.title : '',
    fireAtMs: raw.fireAtMs,
    createdAtMs: Number.isFinite(raw.createdAtMs) ? raw.createdAtMs : 0,
    source: raw.source === 'agent' ? 'agent' : 'client',
  }
}

function normalizeLast(raw) {
  if (!isPlainObject(raw)) return null
  if (!Number.isFinite(raw.atMs)) return null
  if (!LAST_KINDS.has(raw.kind)) return null
  return {
    atMs: raw.atMs,
    ok: raw.ok === true,
    kind: raw.kind,
    error: typeof raw.error === 'string' ? raw.error : null,
  }
}

/**
 * 解析 tasks.json 文本；结构不认识 / 损坏返回 null（调用方用空状态继续）。
 * @param {string} text
 * @returns {{version:number, tasks:Record<string,object>, last:Record<string,object>}|null}
 */
export function parseState(text) {
  let raw
  try {
    raw = JSON.parse(text)
  } catch {
    return null
  }
  if (!isPlainObject(raw) || raw.version !== TASKS_VERSION) return null

  const state = emptyState()
  if (isPlainObject(raw.tasks)) {
    for (const [sessionId, taskRaw] of Object.entries(raw.tasks)) {
      const task = normalizeTask(taskRaw, sessionId)
      if (task) state.tasks[sessionId] = task
    }
  }
  if (isPlainObject(raw.last)) {
    for (const [sessionId, lastRaw] of Object.entries(raw.last)) {
      const last = normalizeLast(lastRaw)
      if (last) state.last[sessionId] = last
    }
  }
  return state
}

/**
 * 内存状态 + 原子落盘。所有方法都是同步的（文件很小；单线程下天然串行）。
 * @param {{ filePath?: string, fs?: typeof fs, logger?: { warn: Function } }} [options]
 */
export function createTaskStore(options = {}) {
  const filePath =
    typeof options.filePath === 'string' && options.filePath ? options.filePath : defaultTasksPath()
  const fsImpl = options.fs ?? fs
  const logger = options.logger ?? console
  let state = emptyState()
  let tmpCounter = 0

  const warn = (message, error) => {
    try {
      logger.warn?.(`[prompt-scheduler] ${message}`, error)
    } catch {
      /* 日志失败也不影响插件 */
    }
  }

  function load() {
    let text
    try {
      text = fsImpl.readFileSync(filePath, 'utf8')
    } catch (error) {
      // 首次运行没有文件是正常的；其它错误（权限等）记 warn 后用空状态。
      if (!error || error.code !== 'ENOENT') {
        warn(`读取任务文件失败，使用空状态：${filePath}`, error)
      }
      state = emptyState()
      return state
    }
    const parsed = parseState(text)
    if (!parsed) {
      warn(`任务文件损坏/版本不认识，使用空状态：${filePath}`)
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
      warn(`写入任务文件失败：${filePath}`, error)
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
    getTask(sessionId) {
      return state.tasks[sessionId] ?? null
    },
    getLast(sessionId) {
      return state.last[sessionId] ?? null
    },
    /** 覆盖写入某个会话的任务（replace 也就是覆盖）并落盘。 */
    setTask(task) {
      if (!task || typeof task !== 'object' || typeof task.sessionId !== 'string') return false
      state.tasks[task.sessionId] = task
      return save()
    },
    deleteTask(sessionId) {
      if (!state.tasks[sessionId]) return false
      delete state.tasks[sessionId]
      return save()
    },
    setLast(sessionId, last) {
      state.last[sessionId] = last
      return save()
    },
    reset() {
      state = emptyState()
    },
  }
}
