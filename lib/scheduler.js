/**
 * lib/scheduler.js — 插件自己的内存计时器与投递器。
 *
 * 到点后不再走 DSH 的提醒/自动化任务引擎，而是把提示词当**普通用户消息**投递进会话：
 *   sessionController.prompt(request, signal)
 * 第二个参数 signal 是**必需的**（dsh 内部会调 signal.throwIfAborted()）；
 * 每次投递新建一个 AbortController，并用 60s 上界防止宿主卡死时永远挂着。
 * 它会自己 resume 会话并唤醒 agent，所以对 agent 来说这就是一次正常输入。
 *
 * 时钟 / 计时器 / UUID 都可替换（测试注入用）：
 *   configureSchedulerRuntime({ now, setTimeout, clearTimeout, randomUUID })
 * 生产环境用全局 Date.now / setTimeout / randomUUID。
 *
 * 生命周期：apply 里用 ctx.effect 调 start()/stop()；stop() 之后不再投递、不再写盘，
 * 并会 abort 正在进行的投递。
 */

import { randomUUID } from 'node:crypto'

/** 投递失败的最多尝试次数与重试间隔（总尝试 3 次：首次 + 5s + 15s）。 */
const MAX_ATTEMPTS = 3
const RETRY_DELAYS_MS = [5000, 15000, 30000]
/** 单次投递调用的上界（超时视为一次失败，进入重试）。 */
const DELIVERY_TIMEOUT_MS = 60000
/** 激活时补发错过任务的延迟。 */
const CATCH_UP_DELAY_MS = 2000

function createDefaultRuntime() {
  return {
    now: () => Date.now(),
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (handle) => clearTimeout(handle),
    randomUUID: () => randomUUID(),
  }
}

let runtime = createDefaultRuntime()

/** 当前运行时钩子（测试可读）。 */
export function schedulerRuntime() {
  return runtime
}

/** 测试用：替换时钟 / 计时器 / UUID（生产不调用）。 */
export function configureSchedulerRuntime(overrides = {}) {
  runtime = { ...runtime, ...(overrides && typeof overrides === 'object' ? overrides : {}) }
  return runtime
}

/** 测试用：恢复默认运行时。 */
export function resetSchedulerRuntime() {
  runtime = createDefaultRuntime()
  return runtime
}

function errorMessage(error) {
  if (error instanceof Error) return error.message
  if (error && typeof error === 'object' && typeof error.message === 'string') return error.message
  return String(error ?? '未知错误')
}

function fail(code, message) {
  return { ok: false, code: String(code || 'error'), message: String(message || '') }
}

/**
 * @param {{
 *   ctx: any,
 *   config?: { promptPrefix?: string, missedGraceHours?: number, catchUpMissed?: boolean },
 *   store: ReturnType<import('./tasks.js').createTaskStore>,
 *   logger?: { warn: Function },
 * }} options
 */
export function createScheduler(options = {}) {
  const ctx = options.ctx
  const store = options.store
  if (!store) throw new Error('createScheduler 需要 store')
  const logger = options.logger ?? console
  const config = options.config && typeof options.config === 'object' ? options.config : {}

  const promptPrefix = typeof config.promptPrefix === 'string' ? config.promptPrefix : ''
  const missedGraceHours = Number.isFinite(config.missedGraceHours) ? config.missedGraceHours : 24
  const missedGraceMs = Math.max(0, missedGraceHours) * 3600000
  const catchUpMissed = config.catchUpMissed !== false
  /** 手动发送时自动取消待发送任务的兜底（默认开启）。 */
  const autoCancelOnManualSend = config.autoCancelOnManualSend !== false

  /** Map<sessionId, { handle, fireAtMs }> */
  const timers = new Map()
  /** 正在进行的投递用的 AbortController 集合（stop 时统一 abort）。 */
  const inflight = new Set()
  /** 正在投递的 sessionId 集合：用来把手动发送事件与我们自己的投递区分开。 */
  const delivering = new Set()
  let stopped = false

  const now = () => runtime.now()
  const warn = (message, error) => {
    try {
      logger.warn?.(`[prompt-scheduler] ${message}`, error)
    } catch {
      /* ignore */
    }
  }

  function getSessionController() {
    try {
      const controller = ctx?.get?.('sessionController')
      return controller && typeof controller.prompt === 'function' ? controller : undefined
    } catch {
      return undefined
    }
  }

  function emitChanged(sessionId, kind) {
    try {
      if (typeof ctx?.emit === 'function') {
        ctx.emit('prompt-scheduler/changed', { sessionId, kind })
      }
    } catch {
      /* 自定义事件是增强项，失败不影响主流程 */
    }
  }

  function clearTimer(sessionId) {
    const entry = timers.get(sessionId)
    if (!entry) return
    try {
      runtime.clearTimeout(entry.handle)
    } catch {
      /* ignore */
    }
    timers.delete(sessionId)
  }

  function armTimer(sessionId, task, fireAtMs) {
    clearTimer(sessionId)
    if (stopped) return
    const delay = Math.max(0, fireAtMs - now())
    const handle = runtime.setTimeout(() => {
      timers.delete(sessionId)
      // 计时器回调里的异常一律吞在插件内部（不能变成 unhandled rejection）。
      void fire(sessionId, task.id).catch((error) => warn('定时投递异常', error))
    }, delay)
    timers.set(sessionId, { handle, fireAtMs })
  }

  /** 内容 = promptPrefix（非空）+ 用户原文；不做任何 framing。 */
  function deliveryText(prompt) {
    return promptPrefix ? `${promptPrefix}\n${prompt}` : prompt
  }

  async function fire(sessionId, taskId) {
    if (stopped) return
    const task = store.getTask(sessionId)
    if (!task || task.id !== taskId) return
    await deliver(sessionId, task, 0)
  }

  async function deliver(sessionId, task, attempt) {
    if (stopped) return

    let error = null
    const sessionController = getSessionController()
    if (!sessionController) {
      error = new Error('sessionController 服务不可用')
    } else {
      // 每次投递新建 AbortController：第二个参数 signal 是 sessionController.prompt
      // 的必需参数（内部会 signal.throwIfAborted()），同时给单次调用 60s 上界。
      const abort = new AbortController()
      inflight.add(abort)
      delivering.add(sessionId)
      let timeoutHandle = null
      const timeoutPromise = new Promise((_resolve, reject) => {
        timeoutHandle = setTimeout(() => {
          try {
            abort.abort()
          } catch {
            /* ignore */
          }
          reject(new Error(`投递超时（${DELIVERY_TIMEOUT_MS}ms）`))
        }, DELIVERY_TIMEOUT_MS)
        // 不要因为等超时把进程挂住。
        if (timeoutHandle && typeof timeoutHandle.unref === 'function') timeoutHandle.unref()
      })
      try {
        const result = await Promise.race([
          sessionController.prompt(
            {
              requestId: `ps-${runtime.randomUUID()}`,
              sessionId,
              mode: 'queue',
              content: [{ type: 'text', text: deliveryText(task.prompt) }],
            },
            abort.signal,
          ),
          timeoutPromise,
        ])
        if (result && result.accepted === false) {
          error = new Error('sessionController 拒绝了这次投递')
        }
      } catch (caught) {
        error = caught
      } finally {
        clearTimeout(timeoutHandle)
        inflight.delete(abort)
        delivering.delete(sessionId)
      }
    }

    // 投递期间可能被 cancel/replace，或插件已停用：不再收尾、不再写盘。
    if (stopped) return
    const current = store.getTask(sessionId)
    if (!current || current.id !== task.id) return

    if (!error) {
      store.deleteTask(sessionId)
      store.setLast(sessionId, { atMs: now(), ok: true, kind: 'sent', error: null })
      emitChanged(sessionId, 'sent')
      return
    }

    if (attempt + 1 < MAX_ATTEMPTS) {
      const delay = RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)]
      const handle = runtime.setTimeout(() => {
        timers.delete(sessionId)
        void deliver(sessionId, task, attempt + 1).catch((error) => warn('重试投递异常', error))
      }, delay)
      timers.set(sessionId, { handle, fireAtMs: now() + delay })
      return
    }

    // 多次尝试仍失败：删除任务并记录 failed。
    store.deleteTask(sessionId)
    store.setLast(sessionId, {
      atMs: now(),
      ok: false,
      kind: 'failed',
      error: errorMessage(error),
    })
    emitChanged(sessionId, 'failed')
  }

  /**
   * 激活：读盘 -> 装计时器；错过的任务按宽限补发或记 missed。
   * @returns {{tasks:number, missed:number, catchUp:number}}
   */
  function start() {
    stopped = false
    store.load()
    const nowMs = now()
    let catchUp = 0
    let missed = 0
    for (const task of Object.values(store.state.tasks)) {
      if (!task || typeof task !== 'object') continue
      if (task.fireAtMs <= nowMs) {
        const overdueMs = nowMs - task.fireAtMs
        if (catchUpMissed && overdueMs <= missedGraceMs) {
          // 错过的任务：2 秒后补发（仍走普通用户消息投递）。
          armTimer(task.sessionId, task, nowMs + CATCH_UP_DELAY_MS)
          catchUp += 1
        } else {
          clearTimer(task.sessionId)
          store.deleteTask(task.sessionId)
          store.setLast(task.sessionId, { atMs: nowMs, ok: false, kind: 'missed', error: null })
          emitChanged(task.sessionId, 'missed')
          missed += 1
        }
        continue
      }
      armTimer(task.sessionId, task, task.fireAtMs)
    }
    return { tasks: Object.keys(store.state.tasks).length, missed, catchUp }
  }

  /** 卸载 / 停用：清掉全部计时器、abort 进行中的投递，之后不再投递。 */
  function stop() {
    stopped = true
    for (const abort of [...inflight]) {
      try {
        abort.abort()
      } catch {
        /* ignore */
      }
    }
    inflight.clear()
    for (const sessionId of [...timers.keys()]) clearTimer(sessionId)
  }

  /**
   * 新建（或 replace 覆盖）某会话的定时任务。
   * @param {{ sessionId: string, prompt: string, title?: string, fireAtMs: number, source?: 'client'|'agent', replace?: boolean }} input
   * @returns {{ok:true, task:object} | {ok:false, code:string, message:string}}
   */
  function createTask(input) {
    const source = input && typeof input === 'object' ? input : {}
    const sessionId = typeof source.sessionId === 'string' ? source.sessionId.trim() : ''
    if (!sessionId) return fail('invalid_session', 'sessionId 必须是非空字符串')
    const prompt = typeof source.prompt === 'string' ? source.prompt : ''
    if (!prompt.trim()) return fail('invalid_prompt', 'prompt 不能为空')
    const fireAtMs = Number(source.fireAtMs)
    if (!Number.isFinite(fireAtMs)) return fail('invalid_time', '定时时间非法')
    if (fireAtMs <= now()) return fail('not_future', '定时时间必须在将来')

    const existing = store.getTask(sessionId)
    if (existing && source.replace !== true) {
      return fail('already_scheduled', '本会话已有一条定时消息，先取消或替换它。')
    }
    if (existing) clearTimer(sessionId)

    const task = {
      id: `ps-${runtime.randomUUID()}`,
      sessionId,
      prompt,
      title: typeof source.title === 'string' ? source.title : '',
      fireAtMs,
      createdAtMs: now(),
      source: source.source === 'agent' ? 'agent' : 'client',
    }
    store.setTask(task)
    if (!stopped) armTimer(sessionId, task, fireAtMs)
    emitChanged(sessionId, 'created')
    return { ok: true, task }
  }

  /**
   * 取消某会话的定时任务。
   * @returns {{ok:true, cancelled:boolean}}
   */
  function cancelTask(sessionId) {
    const existing = store.getTask(sessionId)
    if (!existing) return { ok: true, cancelled: false }
    clearTimer(sessionId)
    store.deleteTask(sessionId)
    store.setLast(sessionId, { atMs: now(), ok: true, kind: 'cancelled', error: null })
    emitChanged(sessionId, 'cancelled')
    return { ok: true, cancelled: true }
  }

  /**
   * 安全网：用户在会话里**手动发送**消息时，自动取消该会话的待发送任务。
   *
   * 由 index.js 的 `session/event` 监听器调用（事件 shape：`user/message`）。
   * - 返回 false 表示没有取消（功能关闭 / 没有任务 / 正在是我们自己的投递）；
   * - 写盘是同步的，事件回调里不会阻塞会话事件流；
   * - 这里不抛错（调用方还会再兜一层 try/catch）。
   * @param {string} sessionId
   * @returns {boolean} 是否取消了任务
   */
  function handleManualSend(sessionId) {
    if (!autoCancelOnManualSend) return false
    const id = typeof sessionId === 'string' ? sessionId.trim() : ''
    if (!id) return false
    // 我们自己的投递也会产生 user/message 事件；投递成功后本来就会删任务，不能误判成手动发送。
    if (delivering.has(id)) return false
    const existing = store.getTask(id)
    if (!existing) return false
    clearTimer(id)
    store.deleteTask(id)
    store.setLast(id, { atMs: now(), ok: true, kind: 'cancelled', error: null })
    emitChanged(id, 'auto-cancelled')
    return true
  }

  return {
    start,
    stop,
    createTask,
    cancelTask,
    handleManualSend,
    getTask: (sessionId) => store.getTask(sessionId),
    getLast: (sessionId) => store.getLast(sessionId),
    /** Map<sessionId,{handle,fireAtMs}>（测试/诊断用） */
    timers,
    store,
    now,
    isStopped: () => stopped,
  }
}
