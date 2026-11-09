/**
 * Host 侧冒烟测试（v4 架构：插件自持计时器 + 落盘 + sessionController.prompt 投递）。
 *
 * 不依赖 DSH 运行时：
 * - 假 webServer / tools / ctx（含 ctx.effect / ctx.emit）
 * - 假 sessionController（记录 prompt 调用参数，可模拟失败）
 * - 可注入的时钟与计时器（lib/scheduler.js 的 runtime 钩子）
 * - 每个场景用独立的 $DSH_HOME 沙箱目录，验证 tasks.json 的落盘 / 重载 / 损坏兜底
 *
 * 运行：node test/host-smoke.mjs（沙箱里不要用 node --test 的 runner）
 */

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'

import { apply, inject } from '../index.js'
import { DEFAULT_PEAK_HOLIDAYS, DEFAULT_PEAK_WINDOWS } from '../lib/peak.js'
import { configureSchedulerRuntime, resetSchedulerRuntime } from '../lib/scheduler.js'
import { formatInZone } from '../lib/time.js'

const ROUTE_PREFIX = '/__dsh-prompt-scheduler'
const CSRF_HEADERS = { 'x-dsh-prompt-scheduler': '1' }
const PHASE_LABEL = { peak: '峰时', offpeak: '谷时', base: '平价' }
const OVERRIDE_CONFIG = {
  timeZone: 'Asia/Shanghai',
  promptPrefix: '【定时】',
  peakWindows: DEFAULT_PEAK_WINDOWS,
  peakHolidays: DEFAULT_PEAK_HOLIDAYS,
}

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url))
const TMP_ROOT = path.join(TEST_DIR, '.tmp-smoke')
const ORIGINAL_DSH_HOME = process.env.DSH_HOME

let passCount = 0
const failures = []

function check(label, condition, detail) {
  if (condition) {
    passCount += 1
    console.log(`PASS ${label}`)
    return
  }
  failures.push(label)
  console.error(`FAIL ${label}${detail === undefined ? '' : ` :: ${JSON.stringify(detail)}`}`)
}

function checkEqual(label, actual, expected) {
  try {
    assert.deepEqual(actual, expected)
    passCount += 1
    console.log(`PASS ${label}`)
  } catch {
    failures.push(label)
    console.error(`FAIL ${label}\n  actual:   ${JSON.stringify(actual)}\n  expected: ${JSON.stringify(expected)}`)
  }
}

const isDate = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
const isTime = (value) => typeof value === 'string' && /^\d{2}:\d{2}:\d{2}$/.test(value)

// ---------------------------------------------------------------------------
// 可注入的假时钟 / 计时器 / UUID
// ---------------------------------------------------------------------------

/** 北京 2026-11-04 20:00:00（谷时，下一次峰时是次日 09:00 北京）。 */
let fakeNowMs = Date.parse('2026-11-04T12:00:00Z')
const fakeTimers = new Map()
let fakeTimerHandle = 1
let fakeUuid = 0

configureSchedulerRuntime({
  now: () => fakeNowMs,
  setTimeout: (fn, ms) => {
    const handle = fakeTimerHandle
    fakeTimerHandle += 1
    fakeTimers.set(handle, { fn, dueAt: fakeNowMs + Math.max(0, Number(ms) || 0) })
    return handle
  },
  clearTimeout: (handle) => {
    fakeTimers.delete(handle)
  },
  randomUUID: () => {
    fakeUuid += 1
    return `uuid-${fakeUuid}`
  },
})

async function flush() {
  await new Promise((resolve) => setImmediate(resolve))
  await new Promise((resolve) => setImmediate(resolve))
  await new Promise((resolve) => setImmediate(resolve))
}

/** 推进假时钟并触发到期的计时器（按到期顺序）。 */
async function advanceBy(ms) {
  const target = fakeNowMs + ms
  for (;;) {
    const due = [...fakeTimers.entries()]
      .filter(([, timer]) => timer.dueAt <= target)
      .sort((a, b) => a[1].dueAt - b[1].dueAt)
    if (due.length === 0) break
    const [handle, timer] = due[0]
    fakeTimers.delete(handle)
    if (timer.dueAt > fakeNowMs) fakeNowMs = timer.dueAt
    try {
      timer.fn()
    } catch (error) {
      console.error('计时器回调抛错', error)
    }
    await flush()
  }
  fakeNowMs = target
  await flush()
}

function pendingTimers() {
  return [...fakeTimers.values()].map((timer) => ({ dueAt: timer.dueAt, inMs: timer.dueAt - fakeNowMs }))
}

function clearFakeTimers() {
  fakeTimers.clear()
}

// ---------------------------------------------------------------------------
// 假 sessionController / ctx / req / res
// ---------------------------------------------------------------------------

function createFakeSessionController(options = {}) {
  let failuresLeft = Number(options.failures) || 0
  const calls = []
  const signals = []
  return {
    calls,
    signals,
    failNext(count = 1) {
      failuresLeft = count
    },
    succeed() {
      failuresLeft = 0
    },
    /**
     * 第二个参数 signal 是 dsh `sessionController.prompt(request, signal)` 的必需参数
     * （内部会 signal.throwIfAborted()），这里直接断言它的形状，缺了就抛错。
     */
    async prompt(request, signal) {
      calls.push(request)
      signals.push(signal)
      assert.ok(signal, 'sessionController.prompt 缺少第二个参数 signal')
      assert.equal(typeof signal.throwIfAborted, 'function', 'signal 必须是 AbortSignal')
      assert.equal(typeof signal.addEventListener, 'function', 'signal 必须是 AbortSignal')
      assert.equal(typeof signal.aborted, 'boolean', 'signal 必须是 AbortSignal')

      // 测试用钩子：在 prompt 执行期间同步做点事（例如 emit 一条同名会话的 user/message，
      // 验证「自己的投递」不会被安全网误判成手动发送）。
      if (typeof options.onPrompt === 'function') options.onPrompt(request, signal)

      if (options.hang) {
        // 模拟宿主卡住：只有被 abort 时才结束（验证 stop()/超时能取消）。
        return new Promise((_resolve, reject) => {
          if (signal.aborted) {
            reject(new Error('aborted'))
            return
          }
          signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
        })
      }
      if (failuresLeft > 0) {
        failuresLeft -= 1
        throw new Error('sessionController 模拟失败')
      }
      return { accepted: true }
    },
  }
}

function createFakeCtx({ sessionController } = {}) {
  const disposers = []
  const sessionEventEntries = []
  const state = {
    route: null,
    tool: null,
    routeDisposed: false,
    toolDisposed: false,
    events: [],
    sessionEventErrors: [],
  }

  const webServer = {
    register(route) {
      state.route = route
      return () => {
        state.routeDisposed = true
        state.route = null
      }
    },
  }
  const tools = {
    register(definition) {
      state.tool = definition
      return () => {
        state.toolDisposed = true
        state.tool = null
      }
    },
  }

  const ctx = {
    get(name) {
      if (name === 'sessionController') return sessionController
      if (name === 'webServer') return webServer
      if (name === 'tools') return tools
      return undefined
    },
    inject(dependencies, callback) {
      if (!Array.isArray(dependencies)) throw new Error('ctx.inject 的依赖必须是数组')
      const cleanup = callback(ctx)
      if (typeof cleanup === 'function') disposers.push(cleanup)
      return () => {}
    },
    effect(callback) {
      const cleanup = callback()
      if (typeof cleanup === 'function') disposers.push(cleanup)
      return () => {}
    },
    emit(name, payload) {
      state.events.push({ name, payload })
    },
    on(name, handler, options) {
      if (name !== 'session/event' || typeof handler !== 'function') return () => {}
      const entry = { handler, options }
      sessionEventEntries.push(entry)
      return () => {
        const index = sessionEventEntries.indexOf(entry)
        if (index >= 0) sessionEventEntries.splice(index, 1)
      }
    },
  }

  const api = {
    ctx,
    state,
    /** 已注册的 session/event 监听器（含 options）。 */
    get sessionEvents() {
      return sessionEventEntries.map((entry) => ({ handler: entry.handler, options: entry.options }))
    },
    /** 模拟宿主 emit 一条 session/event：handler(session, event)。 */
    emitSessionEvent(session, event) {
      for (const entry of [...sessionEventEntries]) {
        try {
          entry.handler(session, event)
        } catch (error) {
          state.sessionEventErrors.push(error)
          console.error('session/event 监听器抛错', error)
        }
      }
    },
    /** 模拟插件卸载：执行所有清理函数。 */
    disposeAll() {
      for (const cleanup of disposers.splice(0)) {
        try {
          cleanup()
        } catch (error) {
          console.error('清理函数抛错', error)
        }
      }
    },
  }
  return api
}

function makeReq({ body, rawBody, method = 'POST', headers = {}, url = '/' } = {}) {
  const chunks =
    rawBody !== undefined
      ? [Buffer.from(rawBody, 'utf8')]
      : body === undefined
        ? []
        : [Buffer.from(JSON.stringify(body), 'utf8')]
  const req = Readable.from(chunks)
  req.method = method
  req.headers = headers
  req.url = url
  return req
}

function makeRes() {
  return {
    status: 0,
    headers: null,
    body: '',
    headersSent: false,
    writableEnded: false,
    writeHead(status, headers) {
      this.status = status
      this.headers = headers
      this.headersSent = true
      return this
    },
    end(chunk) {
      if (chunk !== undefined && chunk !== null) {
        this.body += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk)
      }
      this.writableEnded = true
    },
  }
}

async function callRoute(handler, subPath, body, options = {}) {
  const { method = 'POST', headers = CSRF_HEADERS, rawBody, url } = options
  const req = makeReq({ body, rawBody, method, headers, url: url ?? `${ROUTE_PREFIX}${subPath}` })
  const res = makeRes()
  await handler(req, res)
  let parsed = null
  try {
    parsed = res.body ? JSON.parse(res.body) : null
  } catch {
    parsed = undefined
  }
  return { status: res.status, headers: res.headers, body: parsed }
}

// ---------------------------------------------------------------------------
// 每个场景独立的 $DSH_HOME 沙箱
// ---------------------------------------------------------------------------

function makeHome(name) {
  const home = path.join(TMP_ROOT, name)
  fs.mkdirSync(home, { recursive: true })
  return home
}

function tasksFileFor(home) {
  return path.join(home, 'storages', 'prompt-scheduler', 'tasks.json')
}

function readTasksFile(home) {
  return JSON.parse(fs.readFileSync(tasksFileFor(home), 'utf8'))
}

function writeTasksFile(home, state) {
  const file = tasksFileFor(home)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(state), 'utf8')
}

function makeTaskRecord(overrides = {}) {
  return {
    id: overrides.id || 'ps-seeded-1',
    sessionId: overrides.sessionId || 'sess-seeded',
    prompt: overrides.prompt || '种子提示词',
    title: overrides.title || '种子任务',
    fireAtMs: overrides.fireAtMs,
    createdAtMs: overrides.createdAtMs ?? fakeNowMs - 3600000,
    source: overrides.source || 'client',
  }
}

/** 应用一个实例（会切换 process.env.DSH_HOME）。 */
function applyInstance({ home, config = OVERRIDE_CONFIG, sessionController } = {}) {
  process.env.DSH_HOME = home
  const instance = createFakeCtx({ sessionController })
  apply(instance.ctx, config)
  return instance
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

async function main() {
  fs.rmSync(TMP_ROOT, { recursive: true, force: true })
  fs.mkdirSync(TMP_ROOT, { recursive: true })

  // =========================================================================
  // 主实例：注册 + /presets + /phase
  // =========================================================================
  const homeMain = makeHome('main')
  const controller = createFakeSessionController()
  const mainInstance = applyInstance({ home: homeMain, sessionController: controller })
  const { state } = mainInstance
  const handler = state.route?.handler

  check('apply 注册了 webServer 路由（kind=prefix）', state.route?.kind === 'prefix', state.route?.kind)
  checkEqual('路由 path', state.route?.path, ROUTE_PREFIX)
  check('路由 handler 是函数', typeof handler === 'function')
  check('apply 注册了工具 prompt_schedule', state.tool?.name === 'prompt_schedule', state.tool?.name)
  check('export inject 为空数组', Array.isArray(inject) && inject.length === 0, inject)

  // --- /presets（/config 同体） -------------------------------------------
  const presets = await callRoute(handler, '/presets', {})
  console.log('[smoke] /presets.phaseNow =', JSON.stringify(presets.body?.phaseNow))
  check('/presets 返回 200 且 ok:true', presets.status === 200 && presets.body?.ok === true, presets.body)
  checkEqual('/presets Content-Type', presets.headers?.['Content-Type'], 'application/json; charset=utf-8')
  checkEqual('/presets Cache-Control', presets.headers?.['Cache-Control'], 'no-store')
  checkEqual('/presets source', presets.body?.source, 'plugin-config')
  checkEqual('/presets timeZone', presets.body?.timeZone, 'Asia/Shanghai')
  checkEqual('/presets nowMs = 假时钟', presets.body?.nowMs, fakeNowMs)
  checkEqual('/presets nowLocal', presets.body?.nowLocal, { date: '2026-11-04', time: '20:00:00' })
  checkEqual('/presets peakEnabled', presets.body?.peakEnabled, true)
  checkEqual('/presets peakWindowsUtc', presets.body?.peakWindowsUtc, DEFAULT_PEAK_WINDOWS)
  checkEqual('/presets peakWindowsLocal', presets.body?.peakWindowsLocal, [
    { start: '09:00', end: '12:00' },
    { start: '14:00', end: '18:00' },
  ])
  checkEqual('/presets peakHolidays', presets.body?.peakHolidays, DEFAULT_PEAK_HOLIDAYS)
  checkEqual(
    '/presets offPeakNote',
    presets.body?.offPeakNote,
    '峰时：北京时间 09:00–12:00、14:00–18:00；其余时段、周末与法定节假日全天为谷价。',
  )
  const phaseNow = presets.body?.phaseNow
  check(
    '/presets phaseNow 结构完整',
    Boolean(phaseNow) &&
      ['peak', 'offpeak', 'base'].includes(phaseNow.phase) &&
      phaseNow.label === PHASE_LABEL[phaseNow.phase] &&
      typeof phaseNow.weekend === 'boolean' &&
      typeof phaseNow.holiday === 'boolean' &&
      isDate(phaseNow.endsAtLocal?.date) &&
      isTime(phaseNow.endsAtLocal?.time) &&
      Number.isFinite(phaseNow.minutesUntil),
    phaseNow,
  )
  checkEqual('/presets 20:00 北京 = 谷时', [phaseNow?.phase, phaseNow?.label], ['offpeak', '谷时'])
  checkEqual(
    '/presets 谷时结束 = 次日 09:00 北京（进峰）',
    [phaseNow?.endsAtLocal?.date, phaseNow?.endsAtLocal?.time, phaseNow?.minutesUntil],
    ['2026-11-05', '09:00:00', 780],
  )
  checkEqual(
    '/presets nextOffPeak = now+60s',
    [presets.body?.nextOffPeak?.atMs, presets.body?.nextOffPeak?.minutesUntil],
    [Date.parse('2026-11-04T12:01:00Z'), 1],
  )
  checkEqual(
    '/presets nextPeak = 次日 09:00 北京',
    presets.body?.nextPeak?.atMs,
    Date.parse('2026-11-05T01:00:00Z'),
  )

  const configRes = await callRoute(handler, '/config', {})
  check('/config 返回 200 且 ok:true', configRes.status === 200 && configRes.body?.ok === true)
  checkEqual(
    '/config 与 /presets 稳定字段一致',
    [
      configRes.body?.source,
      configRes.body?.timeZone,
      configRes.body?.peakWindowsUtc,
      configRes.body?.peakWindowsLocal,
      configRes.body?.peakHolidays,
      configRes.body?.offPeakNote,
    ],
    [
      presets.body?.source,
      presets.body?.timeZone,
      presets.body?.peakWindowsUtc,
      presets.body?.peakWindowsLocal,
      presets.body?.peakHolidays,
      presets.body?.offPeakNote,
    ],
  )
  const queryRes = await callRoute(handler, '/presets', {}, { url: `${ROUTE_PREFIX}/presets?cache=0` })
  check('/presets 带查询串仍命中', queryRes.body?.ok === true, queryRes.body)
  const slashRes = await callRoute(handler, '/config/', {})
  check('/config 尾斜杠仍命中', slashRes.body?.ok === true, slashRes.body)

  // --- /phase（原有断言保留） --------------------------------------------
  const peakPhase = await callRoute(handler, '/phase', { date: '2026-11-03', time: '10:00' })
  checkEqual('/phase 峰时 date/time', [peakPhase.body?.date, peakPhase.body?.time], ['2026-11-03', '10:00:00'])
  checkEqual('/phase 峰时 at', peakPhase.body?.at, '2026-11-03T02:00:00.000Z')
  checkEqual('/phase 峰时 phase/label', [peakPhase.body?.phase, peakPhase.body?.label], ['peak', '峰时'])
  checkEqual('/phase 峰时 nextOffPeak.atMs', peakPhase.body?.nextOffPeak?.atMs, Date.parse('2026-11-03T04:00:00Z'))
  check('/phase minutesUntil 是 number', typeof peakPhase.body?.minutesUntil === 'number')

  const holidayPhase = await callRoute(handler, '/phase', { date: '2026-10-02', time: '10:00' })
  checkEqual(
    '/phase 节假日全天谷',
    [holidayPhase.body?.phase, holidayPhase.body?.holiday, holidayPhase.body?.label],
    ['offpeak', true, '谷时'],
  )
  const sundayPhase = await callRoute(handler, '/phase', { date: '2026-10-04', time: '10:00' })
  checkEqual('/phase 周末+节假日都标记', [sundayPhase.body?.weekend, sundayPhase.body?.holiday], [true, true])
  const isoPhase = await callRoute(handler, '/phase', { at: '2026-11-03T02:00:00Z' })
  checkEqual('/phase at RFC3339 与 date+time 等价', isoPhase.body?.phase, 'peak')
  const nowPhase = await callRoute(handler, '/phase', {})
  checkEqual('/phase 空请求 = 现在（谷时）', nowPhase.body?.phase, 'offpeak')
  const badDatePhase = await callRoute(handler, '/phase', { date: '2026-02-30', time: '10:00' })
  checkEqual(
    '/phase 非法日期 -> invalid_time',
    [badDatePhase.body?.ok, badDatePhase.body?.code, badDatePhase.body?.message],
    [false, 'invalid_time', '请输入有效的日期和时间'],
  )
  checkEqual('/phase 非法时间 -> invalid_time', (await callRoute(handler, '/phase', { date: '2026-11-03', time: '25:00' })).body?.code, 'invalid_time')
  checkEqual('/phase 非法 at -> invalid_time', (await callRoute(handler, '/phase', { at: 'not-a-date' })).body?.code, 'invalid_time')
  checkEqual('/phase 缺日期 -> invalid_time', (await callRoute(handler, '/phase', { time: '10:00' })).body?.code, 'invalid_time')

  // --- /status 空 ---------------------------------------------------------
  const emptyStatus = await callRoute(handler, '/status', { sessionId: 'sess-a' })
  checkEqual('/status 空会话', [emptyStatus.body?.ok, emptyStatus.body?.task, emptyStatus.body?.last], [true, null, null])
  check('/status 空会话带 phaseNow/nextOffPeak', Boolean(emptyStatus.body?.phaseNow) && Boolean(emptyStatus.body?.nextOffPeak))
  checkEqual('/status 缺 sessionId -> invalid_session', (await callRoute(handler, '/status', {})).body?.code, 'invalid_session')

  // =========================================================================
  // create -> 计时器 -> sessionController.prompt 投递
  // =========================================================================
  const createA = await callRoute(handler, '/create', {
    sessionId: 'sess-a',
    prompt: '晚上跑单元测试\n第二行',
    when: 'now',
  })
  console.log('[smoke] /create 返回 =', JSON.stringify(createA.body))
  check('/create 返回 200 且 ok:true', createA.status === 200 && createA.body?.ok === true, createA.body)
  const taskA = createA.body?.task
  checkEqual('/create task 形状', taskA, {
    id: 'ps-uuid-1',
    sessionId: 'sess-a',
    prompt: '晚上跑单元测试\n第二行',
    title: '晚上跑单元测试',
    fireAtMs: Date.parse('2026-11-04T12:01:00Z'),
    fireAtLocal: { date: '2026-11-04', time: '20:01:00' },
    phase: 'offpeak',
    createdAtMs: Date.parse('2026-11-04T12:00:00Z'),
    source: 'client',
  })
  const persistedA = readTasksFile(homeMain)
  checkEqual('/create 落盘 version', persistedA.version, 1)
  checkEqual('/create 落盘 task.id', persistedA.tasks['sess-a']?.id, 'ps-uuid-1')
  checkEqual('/create 落盘 prompt 是原文（不拼接前缀）', persistedA.tasks['sess-a']?.prompt, '晚上跑单元测试\n第二行')
  checkEqual('/create 之后有 1 个计时器', pendingTimers().length, 1)
  checkEqual('/create 计时器到期时刻 = fireAtMs', pendingTimers()[0]?.dueAt, Date.parse('2026-11-04T12:01:00Z'))

  const statusA = await callRoute(handler, '/status', { sessionId: 'sess-a' })
  checkEqual('/status 有 task', statusA.body?.task?.id, 'ps-uuid-1')
  checkEqual('/status last 仍为 null', statusA.body?.last, null)
  check('/status 带 phaseNow/nextOffPeak', Boolean(statusA.body?.phaseNow) && Boolean(statusA.body?.nextOffPeak))

  // --- 单条限制：已有 task 再 create（非 replace） ------------------------
  const duplicateCreate = await callRoute(handler, '/create', {
    sessionId: 'sess-a',
    prompt: '第二条',
    when: 'now',
  })
  console.log('[smoke] /create 重复返回 =', JSON.stringify(duplicateCreate.body))
  checkEqual(
    '/create 已有 task -> already_scheduled',
    [duplicateCreate.body?.ok, duplicateCreate.body?.code, duplicateCreate.body?.message],
    [false, 'already_scheduled', '本会话已有一条定时消息，先取消或替换它。'],
  )
  checkEqual('/create 拒绝时计时器未变', pendingTimers().length, 1)
  checkEqual('/create 拒绝时 task 未变', (await callRoute(handler, '/status', { sessionId: 'sess-a' })).body?.task?.id, 'ps-uuid-1')

  // --- 到点：prompt 只调一次、参数正确、无 framing ------------------------
  await advanceBy(60_000)
  checkEqual('到点后 sessionController.prompt 只被调用 1 次', controller.calls.length, 1)
  const delivered = controller.calls[0]
  console.log('[smoke] sessionController.prompt 参数 =', JSON.stringify(delivered))
  checkEqual('prompt 调用 sessionId', delivered?.sessionId, 'sess-a')
  checkEqual('prompt 调用 mode', delivered?.mode, 'queue')
  checkEqual(
    'prompt 调用 content（promptPrefix + 原文，无 framing）',
    delivered?.content,
    [{ type: 'text', text: '【定时】\n晚上跑单元测试\n第二行' }],
  )
  check('/prompt 调用 requestId 形如 ps-…', /^ps-/.test(String(delivered?.requestId)), delivered?.requestId)
  // 决定性回归：prompt 必须收到第二个参数 signal（dsh 内部会 signal.throwIfAborted()）
  const deliveredSignal = controller.signals[0]
  console.log('[smoke] prompt signal =', deliveredSignal ? JSON.stringify({ aborted: deliveredSignal.aborted, hasThrowIfAborted: typeof deliveredSignal.throwIfAborted }) : 'undefined')
  check('prompt 调用传了第二个参数 signal（非 undefined）', deliveredSignal !== undefined && deliveredSignal !== null)
  check(
    'signal 是 AbortSignal 形状（throwIfAborted / addEventListener / aborted）',
    typeof deliveredSignal?.throwIfAborted === 'function' &&
      typeof deliveredSignal?.addEventListener === 'function' &&
      typeof deliveredSignal?.aborted === 'boolean',
    deliveredSignal ? { aborted: deliveredSignal.aborted } : 'undefined',
  )
  checkEqual('成功投递时 signal 未被 abort', deliveredSignal?.aborted, false)
  const statusAfterSend = await callRoute(handler, '/status', { sessionId: 'sess-a' })
  checkEqual('/status 投递后 task 清空', statusAfterSend.body?.task, null)
  console.log('[smoke] /status last =', JSON.stringify(statusAfterSend.body?.last))
  checkEqual('/status last.kind = sent', [statusAfterSend.body?.last?.ok, statusAfterSend.body?.last?.kind], [true, 'sent'])
  checkEqual('投递后没有残留计时器', pendingTimers().length, 0)
  const persistedAfterSend = readTasksFile(homeMain)
  checkEqual('投递后落盘 task 已删除', persistedAfterSend.tasks['sess-a'], undefined)
  checkEqual('投递后落盘 last.kind', persistedAfterSend.last['sess-a']?.kind, 'sent')

  // =========================================================================
  // replace：旧计时器清除，只投递新内容
  // =========================================================================
  const replaceOld = await callRoute(handler, '/create', {
    sessionId: 'sess-b',
    prompt: '旧任务内容',
    when: 'now',
  })
  check('/create replace 前的任务建立', replaceOld.body?.ok === true, replaceOld.body)
  const replaceNew = await callRoute(handler, '/create', {
    sessionId: 'sess-b',
    prompt: '新任务内容',
    when: 'now',
    replace: true,
  })
  console.log('[smoke] /create replace 返回 =', JSON.stringify(replaceNew.body))
  check('/create replace:true ok:true', replaceNew.body?.ok === true, replaceNew.body)
  check('replace 后 id 变了', replaceNew.body?.task?.id !== replaceOld.body?.task?.id)
  checkEqual('replace 后只剩 1 个计时器', pendingTimers().length, 1)
  checkEqual('replace 后落盘只有新任务', readTasksFile(homeMain).tasks['sess-b']?.prompt, '新任务内容')
  const callsBeforeReplaceFire = controller.calls.length
  await advanceBy(60_000)
  checkEqual('replace 后只投递了新内容', controller.calls.length - callsBeforeReplaceFire, 1)
  checkEqual('replace 投递的文本', controller.calls.at(-1)?.content?.[0]?.text, '【定时】\n新任务内容')

  // =========================================================================
  // cancel：清计时器、不投递、last.kind='cancelled'
  // =========================================================================
  fakeNowMs = Date.parse('2026-11-04T12:02:00Z')
  const cancelCreate = await callRoute(handler, '/create', {
    sessionId: 'sess-c',
    prompt: '会被取消',
    when: 'now',
  })
  check('/create 待取消任务 ok:true', cancelCreate.body?.ok === true, cancelCreate.body)
  const cancelled = await callRoute(handler, '/cancel', { sessionId: 'sess-c' })
  console.log('[smoke] /cancel 返回 =', JSON.stringify(cancelled.body))
  checkEqual('/cancel 返回 cancelled:true', [cancelled.body?.ok, cancelled.body?.cancelled], [true, true])
  checkEqual('cancel 后计时器清空', pendingTimers().length, 0)
  const callsBeforeCancelAdvance = controller.calls.length
  await advanceBy(120_000)
  checkEqual('cancel 后不投递', controller.calls.length, callsBeforeCancelAdvance)
  const cancelledStatus = await callRoute(handler, '/status', { sessionId: 'sess-c' })
  checkEqual('/status cancel 后 task 清空', cancelledStatus.body?.task, null)
  checkEqual(
    '/status cancel 后 last = cancelled',
    [cancelledStatus.body?.last?.ok, cancelledStatus.body?.last?.kind],
    [true, 'cancelled'],
  )
  const cancelAgain = await callRoute(handler, '/cancel', { sessionId: 'sess-c' })
  checkEqual('/cancel 再次取消 -> cancelled:false，不报错', [cancelAgain.body?.ok, cancelAgain.body?.cancelled], [true, false])
  checkEqual('/cancel 缺 sessionId -> invalid_session', (await callRoute(handler, '/cancel', {})).body?.code, 'invalid_session')

  // =========================================================================
  // 显式 date+time / not_future / 校验错误
  // =========================================================================
  fakeNowMs = Date.parse('2026-11-04T12:03:00Z')
  const explicitCreate = await callRoute(handler, '/create', {
    sessionId: 'sess-d',
    prompt: '显式日期时间',
    date: '2026-12-31',
    time: '10:00',
  })
  check('/create 显式 date+time ok:true', explicitCreate.body?.ok === true, explicitCreate.body)
  checkEqual('/create 显式目标时刻', explicitCreate.body?.task?.fireAtMs, Date.parse('2026-12-31T02:00:00Z'))
  checkEqual('/create 显式目标本地时间', explicitCreate.body?.task?.fireAtLocal, { date: '2026-12-31', time: '10:00:00' })
  checkEqual('/create 显式目标相位', explicitCreate.body?.task?.phase, 'peak')
  await callRoute(handler, '/cancel', { sessionId: 'sess-d' })

  const pastCreate = await callRoute(handler, '/create', {
    sessionId: 'sess-past',
    prompt: '过去的时间',
    date: '2026-01-01',
    time: '00:00',
  })
  checkEqual('/create 过去时间 -> not_future', [pastCreate.body?.ok, pastCreate.body?.code], [false, 'not_future'])
  const pastAt = await callRoute(handler, '/create', {
    sessionId: 'sess-past',
    prompt: '过去的 at',
    at: '2020-01-01T00:00:00Z',
  })
  checkEqual('/create 过去 at -> not_future', pastAt.body?.code, 'not_future')

  const atCreate = await callRoute(handler, '/create', {
    sessionId: 'sess-at',
    prompt: 'at 容错路径',
    at: '2026-12-31T01:00:00+08:00',
  })
  check('/create at 容错路径 ok:true', atCreate.body?.ok === true, atCreate.body)
  checkEqual('/create at 目标时刻', atCreate.body?.task?.fireAtMs, Date.parse('2026-12-30T17:00:00Z'))
  await callRoute(handler, '/cancel', { sessionId: 'sess-at' })

  checkEqual(
    '/create 空 prompt -> invalid_prompt',
    (await callRoute(handler, '/create', { sessionId: 'sess-x', prompt: '   ', when: 'now' })).body?.code,
    'invalid_prompt',
  )
  checkEqual(
    '/create 缺 sessionId -> invalid_session',
    (await callRoute(handler, '/create', { prompt: 'x', when: 'now' })).body?.code,
    'invalid_session',
  )
  checkEqual(
    '/create 假日期 -> invalid_time',
    (await callRoute(handler, '/create', { sessionId: 'sess-x', prompt: 'x', date: '2026-02-30', time: '00:30' })).body?.code,
    'invalid_time',
  )
  checkEqual(
    '/create 非法时间 -> invalid_time',
    (await callRoute(handler, '/create', { sessionId: 'sess-x', prompt: 'x', date: '2026-12-31', time: '25:00' })).body?.code,
    'invalid_time',
  )

  // =========================================================================
  // when:'offpeak' 边界（13:59:30 距进峰 30 秒）
  // =========================================================================
  fakeNowMs = Date.parse('2026-11-04T05:59:30Z')
  const boundaryOffPeak = await callRoute(handler, '/create', {
    sessionId: 'sess-boundary',
    prompt: '距进峰 30 秒',
    when: 'offpeak',
  })
  console.log('[smoke] 冻结 13:59:30 when=offpeak =', JSON.stringify(boundaryOffPeak.body?.task))
  checkEqual(
    '距进峰 30 秒 when:offpeak -> 排到北京 18:00',
    [boundaryOffPeak.body?.task?.fireAtLocal?.date, boundaryOffPeak.body?.task?.fireAtLocal?.time],
    ['2026-11-04', '18:00:00'],
  )
  checkEqual('距进峰 30 秒 when:offpeak -> 目标相位 offpeak', boundaryOffPeak.body?.task?.phase, 'offpeak')
  await callRoute(handler, '/cancel', { sessionId: 'sess-boundary' })

  const boundaryNow = await callRoute(handler, '/create', {
    sessionId: 'sess-boundary-now',
    prompt: '现在发',
    when: 'now',
  })
  checkEqual(
    'when:now 仍保持 now+60s（允许落进峰时）',
    [boundaryNow.body?.task?.fireAtLocal?.time, boundaryNow.body?.task?.phase],
    ['14:00:30', 'peak'],
  )
  await callRoute(handler, '/cancel', { sessionId: 'sess-boundary-now' })
  checkEqual('边界场景后计时器清空', pendingTimers().length, 0)
  fakeNowMs = Date.parse('2026-11-04T12:03:00Z')

  // =========================================================================
  // 工具 prompt_schedule（status/list/create/cancel 共用同一函数）
  // =========================================================================
  const tool = state.tool
  checkEqual('工具 action 枚举', tool.parameters?.properties?.action?.enum, ['status', 'list', 'create', 'cancel'])
  checkEqual('工具 replace 参数是 boolean', tool.parameters?.properties?.replace?.type, 'boolean')
  checkEqual('工具 parameters.required', tool.parameters?.required, ['action'])

  const toolExec = { agent: { session: { id: 'sess-tool' } }, signal: undefined }
  const toolEmptyStatus = await tool.execute({ action: 'status' }, toolExec)
  checkEqual('tool status 空会话', [toolEmptyStatus?.ok, toolEmptyStatus?.task, toolEmptyStatus?.last], [true, null, null])
  check('/tool status 带 phaseNow/nextOffPeak', Boolean(toolEmptyStatus?.phaseNow) && Boolean(toolEmptyStatus?.nextOffPeak))

  const toolCreate = await tool.execute({ action: 'create', prompt: '工具创建的任务', when: 'now' }, toolExec)
  console.log('[smoke] tool create 返回 =', JSON.stringify(toolCreate))
  check('tool create ok:true', toolCreate?.ok === true, toolCreate)
  checkEqual('tool create source=agent', toolCreate?.task?.source, 'agent')
  checkEqual('tool create 用 exec.agent.session.id', toolCreate?.task?.sessionId, 'sess-tool')
  checkEqual('tool create 计时器 1 个', pendingTimers().length, 1)

  const toolDuplicate = await tool.execute({ action: 'create', prompt: '第二条', when: 'now' }, toolExec)
  checkEqual('tool create 已有 task -> already_scheduled', [toolDuplicate?.ok, toolDuplicate?.code], [false, 'already_scheduled'])

  const toolReplace = await tool.execute(
    { action: 'create', prompt: '工具替换任务', when: 'now', replace: true },
    toolExec,
  )
  check('tool create replace:true ok:true', toolReplace?.ok === true, toolReplace)
  check('tool replace 后 id 变了', toolReplace?.task?.id !== toolCreate?.task?.id)
  const toolStatus = await tool.execute({ action: 'list' }, toolExec)
  checkEqual('tool list 是 status 别名', toolStatus?.task?.prompt, '工具替换任务')

  const toolCancel = await tool.execute({ action: 'cancel' }, toolExec)
  checkEqual('tool cancel 返回 cancelled:true', [toolCancel?.ok, toolCancel?.cancelled], [true, true])
  checkEqual('tool cancel 后计时器清空', pendingTimers().length, 0)
  const toolAfterCancel = await tool.execute({ action: 'status' }, toolExec)
  checkEqual('tool status after cancel task=null / last=cancelled', [
    toolAfterCancel?.task,
    toolAfterCancel?.last?.kind,
  ], [null, 'cancelled'])

  checkEqual('tool 未知 action -> invalid_action', (await tool.execute({ action: 'wat' }, toolExec))?.code, 'invalid_action')
  let toolThrew = false
  try {
    await tool.execute(null, null)
  } catch {
    toolThrew = true
  }
  check('tool execute 不抛错（空入参）', toolThrew === false)
  const rendered = tool.output.render({}, { ok: true, task: null })
  check(
    'output.render 返回 text 内容块',
    Array.isArray(rendered) && rendered[0]?.type === 'text' && JSON.parse(rendered[0].text).ok === true,
  )

  // --- 变更事件 -----------------------------------------------------------
  check(
    '状态变化会 emit prompt-scheduler/changed',
    state.events.some((event) => event.name === 'prompt-scheduler/changed' && event.payload?.kind === 'sent') &&
      state.events.some((event) => event.payload?.kind === 'cancelled'),
  )

  // =========================================================================
  // 落盘 / 重载：卸载旧实例 -> 新实例读回任务并继续计时
  // =========================================================================
  fakeNowMs = Date.parse('2026-11-04T12:05:00Z')
  const reloadCreate = await callRoute(handler, '/create', {
    sessionId: 'sess-reload',
    prompt: '重载后投递',
    when: 'now',
  })
  check('/create 重载场景任务建立', reloadCreate.body?.ok === true, reloadCreate.body)
  checkEqual('重载前有 1 个计时器', pendingTimers().length, 1)
  mainInstance.disposeAll()
  checkEqual('卸载后计时器清空', pendingTimers().length, 0)

  const controllerB = createFakeSessionController()
  const instanceB = applyInstance({ home: homeMain, sessionController: controllerB })
  checkEqual('新实例读回落盘任务', instanceB.state.route?.handler ? (await callRoute(instanceB.state.route.handler, '/status', { sessionId: 'sess-reload' })).body?.task?.prompt : null, '重载后投递')
  checkEqual('新实例按盘上 fireAtMs 装计时器', pendingTimers().length, 1)
  await advanceBy(60_000)
  checkEqual('新实例到点投递 1 次', controllerB.calls.length, 1)
  checkEqual('新实例投递文本', controllerB.calls[0]?.content?.[0]?.text, '【定时】\n重载后投递')
  const statusReload = await callRoute(instanceB.state.route.handler, '/status', { sessionId: 'sess-reload' })
  checkEqual('新实例投递后 last=sent', statusReload.body?.last?.kind, 'sent')
  instanceB.disposeAll()

  // =========================================================================
  // 损坏的 tasks.json：空状态 + warn，不崩
  // =========================================================================
  const homeCorrupt = makeHome('corrupt')
  fs.mkdirSync(path.dirname(tasksFileFor(homeCorrupt)), { recursive: true })
  fs.writeFileSync(tasksFileFor(homeCorrupt), '{broken json', 'utf8')
  const corruptController = createFakeSessionController()
  const corruptInstance = applyInstance({ home: homeCorrupt, sessionController: corruptController })
  const corruptStatus = await callRoute(corruptInstance.state.route.handler, '/status', { sessionId: 'sess-x' })
  checkEqual('损坏任务文件 -> 空状态继续', [corruptStatus.body?.ok, corruptStatus.body?.task, corruptStatus.body?.last], [true, null, null])
  checkEqual('损坏任务文件不装计时器', pendingTimers().length, 0)
  corruptInstance.disposeAll()

  // =========================================================================
  // 激活补发 / missed
  // =========================================================================
  fakeNowMs = Date.parse('2026-11-04T13:00:00Z')
  const currentNow = fakeNowMs

  // 1) 宽限内（1 小时前错过）-> 2 秒后补发
  const homeCatchUp = makeHome('catch-up')
  writeTasksFile(homeCatchUp, {
    version: 1,
    tasks: {
      'sess-catchup': makeTaskRecord({
        id: 'ps-seed-catchup',
        sessionId: 'sess-catchup',
        prompt: '错过的任务',
        fireAtMs: currentNow - 3600000,
        createdAtMs: currentNow - 7200000,
      }),
    },
    last: {},
  })
  const catchUpController = createFakeSessionController()
  const catchUpInstance = applyInstance({ home: homeCatchUp, sessionController: catchUpController })
  checkEqual('宽限内错过任务 -> 2 秒后补发的计时器', pendingTimers(), [
    { dueAt: currentNow + 2000, inMs: 2000 },
  ])
  await advanceBy(2000)
  checkEqual('补发投递 1 次', catchUpController.calls.length, 1)
  checkEqual('补发内容', catchUpController.calls[0]?.content?.[0]?.text, '【定时】\n错过的任务')
  const catchUpStatus = await callRoute(catchUpInstance.state.route.handler, '/status', { sessionId: 'sess-catchup' })
  checkEqual('补发后 task=null / last=sent', [catchUpStatus.body?.task, catchUpStatus.body?.last?.kind], [null, 'sent'])
  catchUpInstance.disposeAll()

  // 2) 超过宽限（25 小时前）-> missed，不投递
  const homeMissed = makeHome('missed')
  writeTasksFile(homeMissed, {
    version: 1,
    tasks: {
      'sess-missed': makeTaskRecord({
        id: 'ps-seed-missed',
        sessionId: 'sess-missed',
        prompt: '太久以前的任务',
        fireAtMs: currentNow - 25 * 3600000,
      }),
    },
    last: {},
  })
  const missedController = createFakeSessionController()
  const missedInstance = applyInstance({ home: homeMissed, sessionController: missedController })
  checkEqual('超过宽限 -> 不装计时器', pendingTimers().length, 0)
  const missedStatus = await callRoute(missedInstance.state.route.handler, '/status', { sessionId: 'sess-missed' })
  checkEqual(
    '超过宽限 -> task 删除 / last=missed',
    [missedStatus.body?.task, missedStatus.body?.last?.ok, missedStatus.body?.last?.kind],
    [null, false, 'missed'],
  )
  checkEqual('超过宽限 -> 没有投递', missedController.calls.length, 0)
  missedInstance.disposeAll()

  // 3) catchUpMissed:false -> 一律 missed
  const homeNoCatchUp = makeHome('no-catchup')
  writeTasksFile(homeNoCatchUp, {
    version: 1,
    tasks: {
      'sess-nocatchup': makeTaskRecord({
        id: 'ps-seed-nocatchup',
        sessionId: 'sess-nocatchup',
        prompt: '关闭补发',
        fireAtMs: currentNow - 3600000,
      }),
    },
    last: {},
  })
  const noCatchUpController = createFakeSessionController()
  const noCatchUpInstance = applyInstance({
    home: homeNoCatchUp,
    sessionController: noCatchUpController,
    config: { ...OVERRIDE_CONFIG, catchUpMissed: false },
  })
  checkEqual('catchUpMissed:false -> 不装计时器', pendingTimers().length, 0)
  const noCatchUpStatus = await callRoute(noCatchUpInstance.state.route.handler, '/status', { sessionId: 'sess-nocatchup' })
  checkEqual('catchUpMissed:false -> last=missed', noCatchUpStatus.body?.last?.kind, 'missed')
  checkEqual('catchUpMissed:false -> 不投递', noCatchUpController.calls.length, 0)
  noCatchUpInstance.disposeAll()

  // =========================================================================
  // 投递失败：总尝试 3 次（5s / 15s 间隔）后 failed
  // =========================================================================
  const homeFail = makeHome('delivery-fail')
  const failController = createFakeSessionController()
  failController.failNext(3)
  const failInstance = applyInstance({ home: homeFail, sessionController: failController })
  fakeNowMs = Date.parse('2026-11-04T12:05:00Z')
  const failCreate = await callRoute(failInstance.state.route.handler, '/create', {
    sessionId: 'sess-fail',
    prompt: '会失败的任务',
    when: 'now',
  })
  check('/create 失败场景任务建立', failCreate.body?.ok === true, failCreate.body)
  await advanceBy(60_000) // 第 1 次尝试
  checkEqual('投递失败第 1 次', failController.calls.length, 1)
  checkEqual('第 1 次失败后 5s 重试', pendingTimers(), [{ dueAt: fakeNowMs + 5000, inMs: 5000 }])
  await advanceBy(5000) // 第 2 次
  checkEqual('投递失败第 2 次', failController.calls.length, 2)
  checkEqual('第 2 次失败后 15s 重试', pendingTimers(), [{ dueAt: fakeNowMs + 15000, inMs: 15000 }])
  await advanceBy(15000) // 第 3 次
  checkEqual('总尝试 3 次', failController.calls.length, 3)
  checkEqual('每次重试都新建独立 signal', new Set(failController.signals).size, 3)
  checkEqual(
    '重试期间 signal 都是有效 AbortSignal',
    failController.signals.every(
      (signal) => signal && typeof signal.throwIfAborted === 'function' && typeof signal.addEventListener === 'function',
    ),
    true,
  )
  checkEqual('最终失败后无计时器', pendingTimers().length, 0)
  const failStatus = await callRoute(failInstance.state.route.handler, '/status', { sessionId: 'sess-fail' })
  checkEqual(
    '最终 failed 且带错误信息',
    [failStatus.body?.task, failStatus.body?.last?.ok, failStatus.body?.last?.kind, String(failStatus.body?.last?.error).includes('模拟失败')],
    [null, false, 'failed', true],
  )
  failInstance.disposeAll()

  // sessionController 缺失 -> 同样按失败重试
  const homeNoController = makeHome('no-controller')
  const noControllerInstance = applyInstance({ home: homeNoController, sessionController: undefined })
  fakeNowMs = Date.parse('2026-11-04T12:10:00Z')
  const noControllerCreate = await callRoute(noControllerInstance.state.route.handler, '/create', {
    sessionId: 'sess-nocontroller',
    prompt: '没有 sessionController',
    when: 'now',
  })
  check('/create 无 sessionController 仍可建任务', noControllerCreate.body?.ok === true, noControllerCreate.body)
  await advanceBy(60_000 + 5000 + 15000)
  const noControllerStatus = await callRoute(noControllerInstance.state.route.handler, '/status', { sessionId: 'sess-nocontroller' })
  checkEqual(
    'sessionController 缺失 -> failed（error 说明服务不可用）',
    [noControllerStatus.body?.last?.kind, String(noControllerStatus.body?.last?.error).includes('sessionController')],
    ['failed', true],
  )
  noControllerInstance.disposeAll()

  // =========================================================================
  // 卸载 / stop 时 abort 进行中的投递
  // =========================================================================
  const homeHang = makeHome('abort-inflight')
  const hangController = createFakeSessionController({ hang: true })
  const hangInstance = applyInstance({ home: homeHang, sessionController: hangController })
  fakeNowMs = Date.parse('2026-11-04T14:00:00Z')
  const hangCreate = await callRoute(hangInstance.state.route.handler, '/create', {
    sessionId: 'sess-hang',
    prompt: '会挂住的投递',
    when: 'now',
  })
  check('/create 挂起场景任务建立', hangCreate.body?.ok === true, hangCreate.body)
  await advanceBy(60_000) // 触发投递，prompt 挂住
  checkEqual('挂起投递已调用 1 次', hangController.calls.length, 1)
  checkEqual('挂起时 signal 尚未 abort', hangController.signals[0]?.aborted, false)
  hangInstance.disposeAll() // stop() -> abort inflight
  await flush()
  checkEqual('卸载时 abort 进行中的投递', hangController.signals[0]?.aborted, true)

  // =========================================================================
  // 安全网：手动发送时自动取消待发送任务（session/event: user/message）
  // =========================================================================
  fakeNowMs = Date.parse('2026-11-04T15:00:00Z')
  const homeManual = makeHome('manual-send')
  const manualControllerOptions = {}
  const manualController = createFakeSessionController(manualControllerOptions)
  const manualInstance = applyInstance({ home: homeManual, sessionController: manualController })
  const manualHandler = manualInstance.state.route?.handler

  checkEqual('注册了 1 个全局 session/event 监听', manualInstance.sessionEvents.length, 1)
  checkEqual('session/event 监听是 global', manualInstance.sessionEvents[0]?.options?.global, true)

  // 1) 其它 session 的 user/message 不影响本 session 的任务
  const isolateCreate = await callRoute(manualHandler, '/create', {
    sessionId: 'sess-isolate',
    prompt: '别的会话待发送',
    when: 'now',
  })
  check('/create 隔离场景任务建立', isolateCreate.body?.ok === true, isolateCreate.body)
  checkEqual('隔离场景有 1 个计时器', pendingTimers().length, 1)
  manualInstance.emitSessionEvent({ header: { id: 'sess-other' } }, { type: 'user/message' })
  checkEqual(
    '其它 session 的事件不取消任务',
    (await callRoute(manualHandler, '/status', { sessionId: 'sess-isolate' })).body?.task?.id,
    isolateCreate.body?.task?.id,
  )
  checkEqual('其它 session 的事件不动计时器', pendingTimers().length, 1)
  await callRoute(manualHandler, '/cancel', { sessionId: 'sess-isolate' })

  // 2) 本 session 手动发送 -> 取消任务、清计时器、last=cancelled、之后不再投递
  const manualCreate = await callRoute(manualHandler, '/create', {
    sessionId: 'sess-manual',
    prompt: '手动发送后不该再发',
    when: 'now',
  })
  check('/create 手动场景任务建立', manualCreate.body?.ok === true, manualCreate.body)
  const callsBeforeManual = manualController.calls.length
  manualInstance.emitSessionEvent({ header: { id: 'sess-manual' } }, { type: 'user/message' })
  const manualStatus = await callRoute(manualHandler, '/status', { sessionId: 'sess-manual' })
  console.log('[smoke] 手动发送后 /status =', JSON.stringify({ task: manualStatus.body?.task, last: manualStatus.body?.last }))
  checkEqual('手动发送 -> 任务被取消', [manualStatus.body?.task, manualStatus.body?.last?.kind], [null, 'cancelled'])
  checkEqual('手动发送 -> last.ok = true', manualStatus.body?.last?.ok, true)
  checkEqual('手动发送 -> last.atMs = 当前时刻', manualStatus.body?.last?.atMs, fakeNowMs)
  checkEqual('手动发送 -> 计时器清空', pendingTimers().length, 0)
  checkEqual(
    '手动发送 -> 发出 auto-cancelled 事件',
    manualInstance.state.events.some(
      (event) => event.name === 'prompt-scheduler/changed' && event.payload?.kind === 'auto-cancelled',
    ),
    true,
  )
  await advanceBy(120_000)
  checkEqual('手动发送后不再投递', manualController.calls.length, callsBeforeManual)

  // 3) 我们自己的投递产生的 user/message 不能被误判（prompt 执行期间同步 emit）
  manualControllerOptions.onPrompt = (request) => {
    if (request?.sessionId === 'sess-self') {
      manualInstance.emitSessionEvent({ header: { id: 'sess-self' } }, { type: 'user/message' })
    }
  }
  const selfCreate = await callRoute(manualHandler, '/create', {
    sessionId: 'sess-self',
    prompt: '自己的投递',
    when: 'now',
  })
  check('/create 自身投递场景任务建立', selfCreate.body?.ok === true, selfCreate.body)
  const callsBeforeSelf = manualController.calls.length
  await advanceBy(60_000)
  checkEqual('自身投递正常调用 prompt', manualController.calls.length, callsBeforeSelf + 1)
  const selfStatus = await callRoute(manualHandler, '/status', { sessionId: 'sess-self' })
  checkEqual('自身投递不会被安全网取消', [selfStatus.body?.task, selfStatus.body?.last?.kind], [null, 'sent'])
  manualControllerOptions.onPrompt = null

  // 4) 只处理 user/message；畸形事件/异常 session 不崩、不影响事件流
  const ignoreCreate = await callRoute(manualHandler, '/create', {
    sessionId: 'sess-ignore',
    prompt: '事件类型不对',
    when: 'now',
  })
  check('/create 忽略场景任务建立', ignoreCreate.body?.ok === true, ignoreCreate.body)
  manualInstance.emitSessionEvent({ header: { id: 'sess-ignore' } }, { type: 'assistant/message' })
  checkEqual(
    '非 user/message 事件不取消任务',
    (await callRoute(manualHandler, '/status', { sessionId: 'sess-ignore' })).body?.task?.id,
    ignoreCreate.body?.task?.id,
  )
  manualInstance.emitSessionEvent(null, null)
  manualInstance.emitSessionEvent({}, { type: 'user/message' })
  const explodingSession = {
    get header() {
      throw new Error('boom: header')
    },
    get id() {
      throw new Error('boom: id')
    },
  }
  manualInstance.emitSessionEvent(explodingSession, { type: 'user/message' })
  checkEqual('监听器内部异常被吞掉（事件流不受影响）', manualInstance.state.sessionEventErrors.length, 0)
  await callRoute(manualHandler, '/cancel', { sessionId: 'sess-ignore' })

  // 5) autoCancelOnManualSend:false -> 事件不取消任务，到点正常投递
  const homeNoAuto = makeHome('no-auto-cancel')
  const noAutoController = createFakeSessionController()
  const noAutoInstance = applyInstance({
    home: homeNoAuto,
    sessionController: noAutoController,
    config: { ...OVERRIDE_CONFIG, autoCancelOnManualSend: false },
  })
  const noAutoCreate = await callRoute(noAutoInstance.state.route.handler, '/create', {
    sessionId: 'sess-noauto',
    prompt: '关闭兜底',
    when: 'now',
  })
  check('/create 关闭兜底场景任务建立', noAutoCreate.body?.ok === true, noAutoCreate.body)
  noAutoInstance.emitSessionEvent({ header: { id: 'sess-noauto' } }, { type: 'user/message' })
  const noAutoStatus = await callRoute(noAutoInstance.state.route.handler, '/status', { sessionId: 'sess-noauto' })
  check('autoCancelOnManualSend:false -> 任务仍在', Boolean(noAutoStatus.body?.task), noAutoStatus.body?.task)
  const noAutoCallsBefore = noAutoController.calls.length
  await advanceBy(60_000)
  checkEqual('autoCancelOnManualSend:false -> 到点正常投递', noAutoController.calls.length, noAutoCallsBefore + 1)
  checkEqual(
    'autoCancelOnManualSend:false -> last=sent',
    (await callRoute(noAutoInstance.state.route.handler, '/status', { sessionId: 'sess-noauto' })).body?.last?.kind,
    'sent',
  )
  noAutoInstance.disposeAll()
  manualInstance.disposeAll()

  // 无覆盖配置：没有 cost-meter 账本时回退 builtin
  const homePlain = makeHome('plain')
  const plainInstance = applyInstance({
    home: homePlain,
    config: { timeZone: 'Asia/Shanghai' },
    sessionController: createFakeSessionController(),
  })
  const plainPresets = await callRoute(plainInstance.state.route.handler, '/presets', {})
  checkEqual('/presets(无覆盖，无账本) source = builtin', plainPresets.body?.source, 'builtin')
  checkEqual('/presets(无覆盖) peakWindowsUtc = builtin', plainPresets.body?.peakWindowsUtc, DEFAULT_PEAK_WINDOWS)
  plainInstance.disposeAll()

  // =========================================================================
  // 协议层错误
  // =========================================================================
  const noCsrf = await callRoute(handler, '/presets', {}, { headers: {} })
  checkEqual('缺 CSRF 请求头 -> 403', [noCsrf.status, noCsrf.body?.ok, noCsrf.body?.code], [403, false, 'forbidden'])
  checkEqual('403 响应仍是 JSON', noCsrf.headers?.['Content-Type'], 'application/json; charset=utf-8')
  const getRes = await callRoute(handler, '/status', undefined, { method: 'GET' })
  checkEqual('非 POST -> 405', [getRes.status, getRes.body?.code], [405, 'method_not_allowed'])
  const badJson = await callRoute(handler, '/create', undefined, { rawBody: '{oops' })
  checkEqual('非法 JSON -> 400', [badJson.status, badJson.body?.code], [400, 'invalid_json'])
  const hugeBody = await callRoute(handler, '/create', {
    sessionId: 'sess-x',
    prompt: 'y'.repeat(300 * 1024),
  })
  checkEqual('超过 256 KiB -> 413', [hugeBody.status, hugeBody.body?.code], [413, 'payload_too_large'])
  const unknown = await callRoute(handler, '/nope', {})
  checkEqual('未知子路径 -> 404', [unknown.status, unknown.body?.code], [404, 'unknown_subpath'])
  const removedList = await callRoute(handler, '/list', {})
  checkEqual('/list 已删除 -> 404', [removedList.status, removedList.body?.code], [404, 'unknown_subpath'])
  const removedDelete = await callRoute(handler, '/delete', {})
  checkEqual('/delete 已删除 -> 404', [removedDelete.status, removedDelete.body?.code], [404, 'unknown_subpath'])
}

try {
  await main()
} finally {
  // 清理：停掉可能还挂着的计时器 / 还原 runtime 与 DSH_HOME / 删除临时目录
  try {
    for (const handle of [...fakeTimers.keys()]) fakeTimers.delete(handle)
    resetSchedulerRuntime()
  } catch {
    /* ignore */
  }
  if (ORIGINAL_DSH_HOME === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = ORIGINAL_DSH_HOME
  fs.rmSync(TMP_ROOT, { recursive: true, force: true })
}

// ---------------------------------------------------------------------------
// 汇总
// ---------------------------------------------------------------------------

console.log(`\n[smoke] 断言通过 ${passCount} 条，失败 ${failures.length} 条`)
if (failures.length > 0) {
  console.error('[smoke] FAILED:', failures)
  process.exitCode = 1
} else {
  console.log('[smoke] ALL PASS')
}
