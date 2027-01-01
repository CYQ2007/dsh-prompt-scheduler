// 客户端（浏览器半边）测试 —— 走 client.js 的真实入口 `window.__ModuleLoader__.load(...)`，
// 在 jsdom 里用真的 React 渲染真组件。这是 REVIEW P2 的基座：之前这半边零测试，
// 而两次真机 bug（React #130、卡片"开关吃掉一次点击"）都出在这里。
//
// 不断言像素/样式，只断言"行为"：
//   - 两个槽位的组件都能渲染，不抛错（含"已定时"那个曾崩过的视图）；
//   - 点按钮开卡片、再点收起；
//   - 到点按发送 → 回报 sent + 清 deadline；
//   - 输入框为空 → 回报 skipped-empty，不发；
//   - 过期超过 5 分钟 → 回报 skipped-overdue，不发。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { JSDOM } from 'jsdom'
import React from 'react'
import { createRoot } from 'react-dom/client'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SOURCE = readFileSync(join(ROOT, 'client.js'), 'utf8')

// 失控保护：2026-11-23 这个 harness 的第一版因为"清掉又被读到"的死循环，把 16 GB 机器吃到
// 触发 dsh 与 WorkBuddy 的 OOM 崩溃。桩被调用超过这个次数就直接判死，绝不等到内存耗尽。
const MAX_FETCHES = 120
const OPEN_WINDOWS = []
function closeAll() {
  while (OPEN_WINDOWS.length > 0) {
    const dom = OPEN_WINDOWS.pop()
    try {
      dom.window.close() // 清掉引擎的 setTimeout / 轮询，进程才能退出
    } catch {
      /* already closed */
    }
  }
}

const COMPOSER_HTML = `<!doctype html><html><head></head><body>
  <div data-composer-card data-rect="40,700,900,120">
    <div contenteditable="true" data-rect="60,730,760,70"></div>
    <button aria-label="Send" data-rect="830,760,40,40"></button>
  </div>
</body></html>`

/** 起一个独立的 jsdom + client.js 实例（模块状态是每次加载独立的）。 */
function boot(handlers, services = null) {
  // 不开 pretendToBeVisual：它会起一个永不停止的 rAF 循环，测试进程退不出去。
  const dom = new JSDOM(COMPOSER_HTML, {
    url: 'http://127.0.0.1:4321/',
    // 需要 window.eval 以 window 为全局执行 client.js（它顶层就调用 window.__ModuleLoader__）。
    runScripts: 'outside-only',
  })
  OPEN_WINDOWS.push(dom)
  const { window } = dom
  // jsdom 默认 visibilityState 是 'prerender'（等于"文档隐藏"），引擎会跳过轮询。
  Object.defineProperty(window.document, 'hidden', { value: false, configurable: true })
  Object.defineProperty(window.document, 'visibilityState', {
    value: 'visible',
    configurable: true,
  })

  // jsdom 不做布局：所有 getBoundingClientRect 都是 0，而客户端用"有尺寸 = 可见"做判断。
  window.Element.prototype.getBoundingClientRect = function () {
    const raw = this.getAttribute?.('data-rect')
    if (!raw) return { x: 0, y: 0, left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 }
    const [left, top, width, height] = raw.split(',').map(Number)
    return { x: left, y: top, left, top, width, height, right: left + width, bottom: top + height }
  }
  window.innerWidth = 1200
  window.innerHeight = 900
  window.HTMLElement.prototype.scrollIntoView = function () {}
  // 不开 pretendToBeVisual 就没有 rAF；client.js 用它做定位节流，给一个等价实现即可。
  window.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 16)
  window.cancelAnimationFrame = (id) => clearTimeout(id)
  // 语言固定成中文，断言才稳定（真实环境里两种文案都支持）。
  Object.defineProperty(window.navigator, 'language', { value: 'zh-CN', configurable: true })
  Object.defineProperty(window.navigator, 'languages', { value: ['zh-CN'], configurable: true })
  window.localStorage.clear()

  const calls = []
  window.fetch = (url, init) => {
    if (calls.length >= MAX_FETCHES) {
      process.stderr.write(
        `\n[client-dom] 失控：Host 桩已被调用 ${calls.length} 次（上限 ${MAX_FETCHES}），判定死循环，立即退出\n`,
      )
      process.exit(3)
    }
    const path = String(url).replace(/^.*\/__dsh-prompt-scheduler/, '')
    if (process.env.CLIENT_DOM_DEBUG && calls.length % 10 === 0) {
      process.stderr.write(`[client-dom] fetch#${calls.length} ${path}\n`)
    }
    const body = init?.body ? JSON.parse(init.body) : null
    calls.push({ path, body })
    const payload = handlers(path, body, calls) ?? { ok: true }
    // callHost 读的是 res.text()，不是 res.json()；少给一个就会静默失败。
    return Promise.resolve({
      ok: true,
      status: 200,
      text: () => Promise.resolve(JSON.stringify(payload)),
      json: () => Promise.resolve(payload),
    })
  }

  let module = null
  window.__ModuleLoader__ = {
    load(entry) {
      module = entry.factory((name) => {
        if (name === 'react') return React
        throw new Error(`client.js required an unexpected module: ${name}`)
      })
    },
  }
  window.eval(SOURCE)

  // react-dom 通过全局 document/window 找容器环境。
  // navigator 在 Node 22 上是只读 getter，必须用 defineProperty 覆盖。
  globalThis.window = window
  globalThis.document = window.document
  Object.defineProperty(globalThis, 'navigator', {
    value: window.navigator,
    configurable: true,
    writable: true,
  })
  globalThis.HTMLElement = window.HTMLElement
  globalThis.IS_REACT_ACT_ENVIRONMENT = true

  const registered = new Map()
  const ctx = {
    get: (name) => (name === 'slots' ? slots : services ? services[name] : undefined),
    effect(fn) {
      fn()
      return { dispose() {} }
    },
    inject(_names, cb) {
      cb(ctx)
    },
  }
  const slots = {
    inject(_name, fn) {
      fn()
      return { dispose() {} }
    },
    register(options, component) {
      registered.set(options.name, component)
      return { dispose() {} }
    },
  }

  module.apply(ctx)
  return { window, module, calls, registered, ctx }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function mount(window, Component, props) {
  const host = window.document.createElement('div')
  window.document.body.appendChild(host)
  const reactRoot = createRoot(host)
  await React.act(async () => {
    reactRoot.render(React.createElement(Component, props))
  })
  return { host, reactRoot }
}

const inputProps = (draft) => (selector) => selector({ draft, phase: 'plain' })

/** 挂两半：槽位按钮（composer 里）+ overlay（卡片）。 */
async function mountBoth(window, registered, props) {
  const slot = await mount(window, registered.get('conversation.input.right'), props)
  const overlayHost = window.document.createElement('div')
  window.document.body.appendChild(overlayHost)
  const overlayRoot = createRoot(overlayHost)
  await React.act(async () => {
    overlayRoot.render(React.createElement(registered.get('shell.overlay')))
  })
  await sleep(40)
  return { host: slot.host, overlayRoot }
}

const buttonOf = (window) => window.document.querySelector('.psx-btn')

/**
 * 有状态的 Host 桩：/timer/clear 之后 /timer 必须返回 null。
 * 否则客户端"清掉 → 下一轮轮询又读到同一条"会无限循环（第一版就是这样 OOM 的）。
 */
function baseHandlers(timer, otherTimers = []) {
  let current = timer ?? null
  return (path) => {
    if (path === '/timer') return { ok: true, timer: current, otherTimers, nowMs: Date.now() }
    if (path === '/timer/clear') {
      current = null
      return { ok: true, cleared: true }
    }
    if (path === '/timer/set') {
      current = null
      return { ok: true, timer: null }
    }
    if (path === '/timer/report') return { ok: true, recorded: true }
    if (path === '/snapshot') {
      return {
        ok: true,
        timeZone: 'Asia/Shanghai',
        nowLocal: { date: '2026-11-23', time: '20:00:00' },
        phaseNow: { phase: 'offpeak', label: '谷价' },
        nextOffPeak: { date: '2026-11-23', time: '20:01', minutesUntil: 1 },
      }
    }
    return { ok: true }
  }
}

/** 让真实定时器走完，同时把期间的状态更新收进 act()，避免 React 警告刷屏。 */
async function tick(ms) {
  await React.act(async () => {
    await sleep(ms)
  })
}

function reports(calls) {
  return calls.filter((call) => call.path === '/timer/report').map((call) => call.body.outcome)
}

/** 一个按会话的最小 DSH 输入机桩：submit 后先进入 sending，再按配置成功（清空草稿）或失败（保留草稿）。 */
function makeComposerInput(initialDraft, { fail = false, delay = 15 } = {}) {
  let notice = null
  let state = { draft: initialDraft, attachmentIds: [], draftRev: 1, phase: 'plain', occurrences: [], queue: [] }
  const listeners = new Set()
  const emit = () => { for (const fn of [...listeners]) fn() }
  const input = {
    submitted: [],
    setDrafts: [],
    state: {
      getSnapshot: () => state,
      subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    },
    notices: { getSnapshot: () => notice },
    setDraft(value) {
      const snapshot = typeof value === 'string' ? { text: value, references: [] } : value
      input.setDrafts.push(snapshot)
      state = { ...state, draft: snapshot.text, draftRev: state.draftRev + 1 }
      emit()
    },
    submit(mode, source) {
      input.submitted.push([mode, source])
      state = { ...state, phase: 'sending' }
      emit()
      setTimeout(() => {
        if (fail) {
          notice = { level: 'error', text: 'host refused the prompt' }
          state = { ...state, phase: 'plain' }
        } else {
          state = { ...state, phase: 'plain', draft: '', draftRev: state.draftRev + 1 }
        }
        emit()
      }, delay)
    },
  }
  return input
}

/** DSH 客户端会话/输入机服务的最小桩：每个 sessionId 有自己的输入机与 binding；release 计数可断言。 */
function makeComposerServices(draftsBySession, optionsBySession = {}) {
  const inputs = {}
  for (const [id, draft] of Object.entries(draftsBySession)) inputs[id] = makeComposerInput(draft, optionsBySession[id] ?? {})
  const released = []
  const retained = []
  return {
    inputs,
    released,
    retained,
    services: {
      sessions: {
        retain(id) {
          retained.push(id)
          return { ready: Promise.resolve(), release: () => released.push(id) }
        },
        binding: (id) => ({ ctx: { sid: id }, session: { getSnapshot: () => ({ blank: false, running: false }) } }),
      },
      conversation: { input: { for: (ctx) => inputs[ctx.sid] } },
    },
  }
}

test('两个槽位的组件都能渲染（含"已定时"视图，曾经在这里崩过）', async (t) => {
  t.after(closeAll)
  const armedTimer = {
    fireAtMs: Date.now() + 10 * 60 * 1000,
    fireAtLocal: { date: '2026-11-23', time: '20:10' },
    phase: 'offpeak',
    createdAtMs: Date.now(),
    overdueMs: -600000,
  }
  const { window, registered } = boot(baseHandlers(armedTimer))
  const button = registered.get('conversation.input.right')
  const overlay = registered.get('shell.overlay')
  assert.equal(typeof button, 'function', '按钮组件应已注册')
  assert.equal(typeof overlay, 'function', 'overlay 组件应已注册')

  // 未定时 + 已定时两种状态都要渲染一遍（React #130 只会在 armed 视图触发）。
  await mountBoth(window, registered, { sessionId: 's-armed', useInput: inputProps('hello') })
  await tick(60)
  const label = buttonOf(window)?.getAttribute('aria-label')
  assert.ok(
    label && /已定时|later|自动/i.test(label),
    `已定时视图应渲染出按钮，实际 aria-label=${label}`,
  )
})

test('点按钮打开卡片，再点收起', async (t) => {
  t.after(closeAll)
  const { window, registered } = boot(baseHandlers(null))
  await mountBoth(window, registered, { sessionId: 's-card', useInput: inputProps('hello') })

  const button = buttonOf(window)
  assert.ok(button, '悬浮按钮应渲染出来（紧挨发送键）')

  // 点击不包在 act 里：act 会把 rAF/定时器链路一起排空，在这个 harness 里曾导致无限排空。
  button.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
  await sleep(80)
  assert.ok(window.document.querySelector('.psx-pop'), '点击后卡片应出现在 overlay 里')

  button.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
  await sleep(80)
  // 注意：本插件"只开不关"（关闭靠 Esc / 点外部 / 卡片右上角 ×），所以第二次点击仍是打开。
  assert.ok(window.document.querySelector('.psx-pop'), '第二次点击仍应保持打开（点外部/Esc 才关）')

  window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await sleep(80)
  assert.equal(window.document.querySelector('.psx-pop'), null, 'Esc 应关闭卡片')
})

test('自定义模式：月历选日期、滚轮选时间', async (t) => {
  t.after(closeAll)
  const { window, registered } = boot(baseHandlers(null))
  await mountBoth(window, registered, { sessionId: 's-pick', useInput: inputProps('hello') })

  const click = (node) => node.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
  click(buttonOf(window))
  await sleep(80)
  assert.ok(window.document.querySelector('.psx-pop'), '卡片应打开')

  // 切到「自定义」
  const tabs = window.document.querySelectorAll('.psx-seg > button')
  assert.equal(tabs.length, 2)
  click(tabs[1])
  await sleep(60)
  const fields = () => window.document.querySelectorAll('.psx-field')
  assert.equal(fields().length, 2, '应有两个字段：日期 / 时间')

  // 日期：打开月历、选一天、自动收起
  click(fields()[0])
  await sleep(60)
  const days = window.document.querySelectorAll('.psx-cal-day')
  assert.ok(days.length >= 28, '月历应渲染整月日期，实际 ' + days.length)
  click(days[3])
  await sleep(60)
  assert.equal(window.document.querySelectorAll('.psx-cal-day').length, 0, '选完日期应收起月历')
  assert.match(fields()[0].textContent, /\d{4}\/\d{1,2}\/\d{1,2}/, '字段应显示 YYYY/MM/DD')

  // 时间：两列滚轮 24 / 60，选值后「确定」
  click(fields()[1])
  await sleep(60)
  const wheel = window.document.querySelector('.psx-wheel')
  assert.ok(wheel, '应出现时间滚轮')
  const columns = wheel.querySelectorAll('.psx-wheel-col')
  assert.equal(columns[0].querySelectorAll('.psx-wheel-item').length, 24, '小时列应有 24 项')
  assert.equal(columns[1].querySelectorAll('.psx-wheel-item').length, 60, '分钟列应有 60 项')
  click(columns[0].querySelectorAll('.psx-wheel-item')[7])
  click(columns[1].querySelectorAll('.psx-wheel-item')[5])
  await sleep(40)
  const confirm = wheel.parentElement.querySelector('.psx-wheel-foot .psx-btn-primary')
  assert.ok(confirm, '应有确定按钮')
  click(confirm)
  await sleep(60)
  assert.equal(window.document.querySelector('.psx-wheel'), null, '确定后应收起滚轮')
  assert.match(fields()[1].textContent, /\d{2}:\d{2}/, '字段应显示 HH:MM')
})

test('整卡可拖拽，松手/失焦后停止跟随', async (t) => {
  t.after(closeAll)
  const { window, registered } = boot(baseHandlers(null))
  await mountBoth(window, registered, { sessionId: 's-drag', useInput: inputProps('hello') })
  buttonOf(window).dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
  await sleep(80)

  const pop = window.document.querySelector('.psx-pop')
  const card = window.document.querySelector('.psx-card')
  assert.ok(pop && card, '卡片应打开')

  const Pointer = window.PointerEvent || window.MouseEvent
  const pointer = (type, init) => new Pointer(type, Object.assign({ bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse' }, init))
  const start = pop.style.transform
  card.dispatchEvent(pointer('pointerdown', { button: 0, buttons: 1, clientX: 300, clientY: 300 }))
  window.dispatchEvent(pointer('pointermove', { buttons: 1, clientX: 340, clientY: 330 }))
  await sleep(30)
  const moving = pop.style.transform
  assert.notEqual(moving, start, '拖动后应有位移')

  // 松手后不再跟随
  window.dispatchEvent(pointer('pointerup', { button: 0, buttons: 0, clientX: 340, clientY: 330 }))
  const settled = pop.style.transform
  window.dispatchEvent(pointer('pointermove', { buttons: 0, clientX: 600, clientY: 600 }))
  await sleep(30)
  assert.equal(pop.style.transform, settled, '松手后不应继续跟随')

  // 窗口失焦也要结束拖拽（防止卡在"拖拽中"）
  card.dispatchEvent(pointer('pointerdown', { button: 0, buttons: 1, clientX: 320, clientY: 320 }))
  window.dispatchEvent(new window.Event('blur'))
  const afterBlur = pop.style.transform
  window.dispatchEvent(pointer('pointermove', { buttons: 1, clientX: 420, clientY: 420 }))
  await sleep(30)
  assert.equal(pop.style.transform, afterBlur, '失焦后不应继续跟随')
})

test('旧版没有会话输入机时，卡片诚实提示只能尝试发送/可能切换会话', async (t) => {
  t.after(closeAll)
  const future = Date.now() + 30 * 60 * 1000
  const { window, registered, calls } = boot(
    baseHandlers(null, [
      { sessionId: 'sess-elsewhere', fireAtMs: future, fireAtLocal: { date: '2026-12-01', time: '23:30' }, phase: 'offpeak', createdAtMs: Date.now(), overdueMs: -1800000 },
    ]),
  )
  await mountBoth(window, registered, { sessionId: 'sess-current', useInput: inputProps('hello') })
  buttonOf(window).dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
  await sleep(120)

  const warning = window.document.querySelector('.psx-other')
  assert.ok(warning, '应显示"其他会话还有定时"的提示')
  assert.match(warning.textContent, /其他会话|Other sessions/)
  assert.match(warning.textContent, /旧版|只能尝试|can only try|may switch/, '没有新接口时应如实说明旧版行为，不能承诺静默并行发送')
})

test('别的会话的定时到点：拿不到会话切换能力时记 skipped-inactive（不静默消失）', async (t) => {
  t.after(closeAll)
  const due = Date.now() - 1000
  const { window, registered, calls } = boot(
    baseHandlers(null, [
      { sessionId: 'sess-elsewhere', fireAtMs: due, fireAtLocal: { date: '2026-12-01', time: '23:00' }, phase: 'offpeak', createdAtMs: due - 60000, overdueMs: 1000 },
    ]),
  )
  // 测试环境没有 uiWorkspace（真实环境有），因此应走"无法切换"分支并留下明确事件。
  await mountBoth(window, registered, { sessionId: 'sess-current', useInput: inputProps('hello') })
  await sleep(400)
  const reported = calls.filter((call) => call.path === '/timer/report')
  assert.ok(reported.length >= 1, '应至少上报一条结局')
  const inactive = reported.find((call) => call.body.outcome === 'skipped-inactive')
  assert.ok(inactive, '缺少切换能力时应记 skipped-inactive，实际：' + JSON.stringify(reported.map((r) => r.body.outcome)))
  assert.equal(inactive.body.sessionId, 'sess-elsewhere', '事件应记在目标会话名下')
})

test('到点按发送：点中发送按钮并回报 sent + 清 deadline', async (t) => {
  t.after(closeAll)
  const fireAtMs = Date.now() + 150
  const { window, registered, calls } = boot(
    baseHandlers({
      fireAtMs,
      fireAtLocal: { date: '2026-11-23', time: '20:00' },
      phase: 'offpeak',
      createdAtMs: Date.now(),
      overdueMs: -150,
    }),
  )
  const sendButton = window.document.querySelector('button[aria-label="Send"]')
  let presses = 0
  sendButton.addEventListener('click', () => {
    presses += 1
  })

  await mount(window, registered.get('conversation.input.right'), {
    sessionId: 's-fire',
    useInput: inputProps('到点要发的内容'),
  })
  await tick(420)

  assert.equal(presses, 1, '到点应恰好按一次发送按钮')
  assert.deepEqual(reports(calls), ['sent'], '应回报一次 sent')
  const sent = calls.find((call) => call.path === '/timer/report' && call.body.outcome === 'sent')
  assert.equal(sent.body.method, 'button', '应记录是通过按钮发出的')
  assert.ok(
    calls.some((call) => call.path === '/timer/clear'),
    '发出后应清掉 Host 上的 deadline',
  )
})

test('输入框为空：不发送，回报 skipped-empty', async (t) => {
  t.after(closeAll)
  const fireAtMs = Date.now() + 120
  const { window, registered, calls } = boot(
    baseHandlers({
      fireAtMs,
      fireAtLocal: { date: '2026-11-23', time: '20:00' },
      phase: 'offpeak',
      createdAtMs: Date.now(),
      overdueMs: -120,
    }),
  )
  const sendButton = window.document.querySelector('button[aria-label="Send"]')
  let presses = 0
  sendButton.addEventListener('click', () => {
    presses += 1
  })

  await mount(window, registered.get('conversation.input.right'), {
    sessionId: 's-empty',
    useInput: inputProps('   '),
  })
  await tick(380)

  assert.equal(presses, 0, '空输入不应按下发送')
  assert.deepEqual(reports(calls), ['skipped-empty'])
  assert.ok(calls.some((call) => call.path === '/timer/clear'), '空输入应清掉定时')
})

test('过期超过 5 分钟：不补发，回报 skipped-overdue', async (t) => {
  t.after(closeAll)
  const fireAtMs = Date.now() - 6 * 60 * 1000
  const { window, registered, calls } = boot(
    baseHandlers({
      fireAtMs,
      fireAtLocal: { date: '2026-11-23', time: '19:54' },
      phase: 'offpeak',
      createdAtMs: fireAtMs,
      overdueMs: 6 * 60 * 1000,
    }),
  )
  const sendButton = window.document.querySelector('button[aria-label="Send"]')
  let presses = 0
  sendButton.addEventListener('click', () => {
    presses += 1
  })

  await mount(window, registered.get('conversation.input.right'), {
    sessionId: 's-overdue',
    useInput: inputProps('过期内容'),
  })
  await tick(220)

  assert.equal(presses, 0, '过期定时不应补发')
  assert.deepEqual(reports(calls), ['skipped-overdue'])
})

test('跨会话定时到点：走目标会话自己的输入机提交，不清当前输入框，并清掉目标持久化草稿', async (t) => {
  t.after(closeAll)
  const due = Date.now() - 300
  const target = 'sess-elsewhere'
  const timer = {
    sessionId: target,
    fireAtMs: due,
    fireAtLocal: { date: '2026-12-19', time: '13:00' },
    phase: 'offpeak',
    createdAtMs: due - 60000,
    overdueMs: 300,
  }
  const seedDraft = { text: '别的会话里早就写好的草稿', references: [] }
  const harness = makeComposerServices({ [target]: seedDraft.text })
  const { window, registered, calls } = boot(baseHandlers(null, [timer]), harness.services)
  window.localStorage.setItem(
    `dsh.conversation.${target}`,
    JSON.stringify({ draft: seedDraft, view: 'chat', viewRequest: null }),
  )
  const currentButton = window.document.querySelector('button[aria-label="Send"]')
  let currentClicks = 0
  currentButton.addEventListener('click', () => { currentClicks += 1 })

  await mountBoth(window, registered, { sessionId: 'sess-current', useInput: inputProps('当前会话的草稿不能被碰') })
  await tick(500)

  assert.deepEqual(harness.inputs[target].submitted, [['queue', 'click']], '应由目标会话的输入机按发送（queue/click）')
  assert.equal(currentClicks, 0, '不应点当前会话的发送按钮')
  const sent = calls.find((call) => call.path === '/timer/report' && call.body.outcome === 'sent')
  assert.ok(sent, '应回报 sent，实际：' + JSON.stringify(reports(calls)))
  assert.equal(sent.body.sessionId, target)
  assert.equal(sent.body.method, 'composer-input')
  assert.ok(calls.some((call) => call.path === '/timer/clear' && call.body.sessionId === target && call.body.reason === 'fired-input'), '应清掉目标会话的 deadline')
  const stored = JSON.parse(window.localStorage.getItem(`dsh.conversation.${target}`))
  assert.deepEqual(stored.draft, { text: '', references: [] }, '目标会话的持久化草稿必须清空，否则下次打开会复活')
  assert.equal(stored.view, 'chat', '清草稿不应破坏该会话的其它显示偏好')
  assert.deepEqual(harness.released, [target], '提交后应释放临时 retain')
  assert.deepEqual(harness.retained, [target])
})

test('两个别的会话同一时刻到点：各自提交一次，互不串话，不切换当前会话', async (t) => {
  t.after(closeAll)
  const due = Date.now() - 200
  const mk = (id, text) => ({ sessionId: id, fireAtMs: due, fireAtLocal: { date: '2026-12-19', time: '13:00' }, phase: 'offpeak', createdAtMs: due - 60000, overdueMs: 200, text })
  const a = mk('sess-a', '草稿甲'); const b = mk('sess-b', '草稿乙')
  const harness = makeComposerServices({ 'sess-a': '草稿甲', 'sess-b': '草稿乙' })
  const { window, registered, calls } = boot(baseHandlers(null, [a, b]), harness.services)
  for (const id of ['sess-a', 'sess-b']) {
    window.localStorage.setItem(`dsh.conversation.${id}`, JSON.stringify({ draft: { text: id === 'sess-a' ? '草稿甲' : '草稿乙', references: [] }, view: null, viewRequest: null }))
  }
  await mountBoth(window, registered, { sessionId: 'sess-current', useInput: inputProps('当前会话仍在写') })
  await tick(600)

  assert.deepEqual(harness.inputs['sess-a'].submitted, [['queue', 'click']])
  assert.deepEqual(harness.inputs['sess-b'].submitted, [['queue', 'click']])
  const sent = calls.filter((call) => call.path === '/timer/report' && call.body.outcome === 'sent')
  assert.deepEqual(sent.map((call) => call.body.sessionId).sort(), ['sess-a', 'sess-b'], '两个会话都应回报 sent 且各一次')
  for (const id of ['sess-a', 'sess-b']) {
    const stored = JSON.parse(window.localStorage.getItem(`dsh.conversation.${id}`))
    assert.equal(stored.draft.text, '', `${id} 的草稿已清`)
    assert.ok(calls.some((call) => call.path === '/timer/clear' && call.body.sessionId === id), `${id} 的 deadline 已清`)
  }
  assert.deepEqual(harness.released.sort(), ['sess-a', 'sess-b'], '两个临时 retain 都应释放')
  assert.equal(window.document.querySelector('.psx-btn').isConnected, true, '当前会话按钮仍在，不切视图')
  window.document.querySelector('.psx-btn').dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
  await tick(150)
  const hint = window.document.querySelector('.psx-other')
  assert.ok(hint, '有新接口时应显示其他会话定时提示')
  assert.match(hint.textContent, /也会|sent too/, '有新接口时应提示其他会话也会到点发送')
})

test('当前会话的发送键点不到时，回退到同一个输入机提交，不误报 press-failed', async (t) => {
  t.after(closeAll)
  const fireAtMs = Date.now() + 120
  const timer = { fireAtMs, fireAtLocal: { date: '2026-12-19', time: '13:00' }, phase: 'offpeak', createdAtMs: Date.now(), overdueMs: -120 }
  const harness = makeComposerServices({ 'sess-active': '到点的活动会话草稿' })
  const { window, registered, calls } = boot(baseHandlers(timer), harness.services)
  // 模拟输入区未挂载/面板切走：DOM 里找不到可点的发送键，也没有 contenteditable。
  window.document.querySelector('[data-composer-card] button').remove()
  window.document.querySelector('[data-composer-card] [contenteditable]').remove()
  window.localStorage.setItem('dsh.conversation.sess-active', JSON.stringify({ draft: { text: '到点的活动会话草稿', references: [] }, view: null, viewRequest: null }))

  await mount(window, registered.get('conversation.input.right'), { sessionId: 'sess-active', useInput: inputProps('到点的活动会话草稿') })
  await tick(500)

  assert.deepEqual(harness.inputs['sess-active'].submitted, [['queue', 'click']], '发送键缺失时应走输入机')
  const outcomes = reports(calls)
  assert.deepEqual(outcomes, ['sent'], '不应先把这次发送误报为 press-failed：' + JSON.stringify(outcomes))
  const sent = calls.find((call) => call.path === '/timer/report' && call.body.outcome === 'sent')
  assert.equal(sent.body.method, 'composer-input')
  assert.ok(calls.some((call) => call.path === '/timer/clear' && call.body.sessionId === 'sess-active'), '成功提交后应清 deadline')
})

test('目标输入机提交失败：回报 press-failed，保留草稿与 deadline，不假装发送成功', async (t) => {
  t.after(closeAll)
  const due = Date.now() - 200
  const timer = { sessionId: 'sess-refused', fireAtMs: due, fireAtLocal: { date: '2026-12-19', time: '13:00' }, phase: 'offpeak', createdAtMs: due - 60000, overdueMs: 200 }
  const draft = { text: 'Host 会拒绝的草稿', references: [] }
  const harness = makeComposerServices({ 'sess-refused': draft.text }, { 'sess-refused': { fail: true } })
  const { window, registered, calls } = boot(baseHandlers(null, [timer]), harness.services)
  window.localStorage.setItem('dsh.conversation.sess-refused', JSON.stringify({ draft, view: null, viewRequest: null }))
  await mountBoth(window, registered, { sessionId: 'sess-current', useInput: inputProps('当前草稿') })
  await tick(500)

  const pressFailed = calls.find((call) => call.path === '/timer/report' && call.body.outcome === 'press-failed')
  assert.ok(pressFailed, '失败应回报 press-failed，实际：' + JSON.stringify(reports(calls)))
  assert.equal(pressFailed.body.sessionId, 'sess-refused')
  assert.equal(calls.some((call) => call.path === '/timer/report' && call.body.outcome === 'sent'), false)
  const stored = JSON.parse(window.localStorage.getItem('dsh.conversation.sess-refused'))
  assert.equal(stored.draft.text, draft.text, '失败时不能清掉用户草稿')
  assert.equal(calls.some((call) => call.path === '/timer/clear'), false, '失败时不应清 deadline（5 分钟宽限内可重试）')
  assert.deepEqual(harness.released, ['sess-refused'])
})

// ── 新建对话页切工作区：DSH 的 moveDraft 会清空源草稿并覆盖目标草稿。
//    插件要把两边都恢复成切换前的草稿，这样不同工作区的新对话可以各自定时。
const conversationJson = (draft) => JSON.stringify({ draft, view: null, viewRequest: null })
const storedDraft = (window, id) => JSON.parse(window.localStorage.getItem(`dsh.conversation.${id}`))?.draft
const plainJson = (value) => value === undefined ? undefined : JSON.parse(JSON.stringify(value))

test('新建对话页切工作区：两边的草稿都保留，不互相搬移/覆盖', async (t) => {
  t.after(closeAll)
  const harness = makeComposerServices({ 'sess-a': 'draft-A', 'sess-b': 'draft-B' })
  const { window, registered } = boot(baseHandlers(null), harness.services)
  const draftA = { text: 'draft-A', references: [] }
  const draftB = { text: 'draft-B', references: [] }
  window.localStorage.setItem('dsh.conversation.sess-a', conversationJson(draftA))
  window.localStorage.setItem('dsh.conversation.sess-b', conversationJson(draftB))
  await mountBoth(window, registered, { sessionId: 'sess-a', useInput: inputProps('draft-A') })
  // 模拟 DSH moveDraft 落盘的顺序：先清空源会话，再把同一份草稿写进目标会话。
  window.localStorage.setItem('dsh.conversation.sess-a', conversationJson({ text: '', references: [] }))
  window.localStorage.setItem('dsh.conversation.sess-b', conversationJson(draftA))
  assert.deepEqual(storedDraft(window, 'sess-a'), draftA, '源会话的草稿应恢复')
  assert.deepEqual(storedDraft(window, 'sess-b'), draftB, '目标会话原有草稿不应被覆盖')
  await tick(120)
  assert.deepEqual(plainJson(harness.inputs['sess-a'].setDrafts.at(-1)), draftA, '应把草稿写回源会话的输入机')
  assert.deepEqual(plainJson(harness.inputs['sess-b'].setDrafts.at(-1)), draftB, '应把草稿写回目标会话的输入机')
  assert.ok(harness.released.includes('sess-a') && harness.released.includes('sess-b'), '临时 retain 应释放')
})

test('切到没有草稿的工作区：不把草稿携带过去，源会话保留自己的草稿', async (t) => {
  t.after(closeAll)
  const harness = makeComposerServices({ 'sess-a': 'draft-A', 'sess-b': '' })
  const { window, registered } = boot(baseHandlers(null), harness.services)
  const draftA = { text: 'draft-A', references: [] }
  window.localStorage.setItem('dsh.conversation.sess-a', conversationJson(draftA))
  await mountBoth(window, registered, { sessionId: 'sess-a', useInput: inputProps('draft-A') })
  window.localStorage.setItem('dsh.conversation.sess-a', conversationJson({ text: '', references: [] }))
  window.localStorage.setItem('dsh.conversation.sess-b', conversationJson(draftA))
  assert.deepEqual(storedDraft(window, 'sess-a'), draftA, '源会话草稿应恢复')
  assert.deepEqual(storedDraft(window, 'sess-b'), { text: '', references: [] }, '空目标应恢复为空')
  await tick(120)
  assert.deepEqual(plainJson(harness.inputs['sess-b'].setDrafts.at(-1)), { text: '', references: [] }, '目标输入机应清回空稿')
})

test('切工作区保护保留引用/引号/命令等完整 DraftSnapshot', async (t) => {
  t.after(closeAll)
  const harness = makeComposerServices({ 'sess-a': '', 'sess-b': '' })
  const { window, registered } = boot(baseHandlers(null), harness.services)
  const draftA = {
    text: '/goal abc',
    references: [{ offset: 6, length: 3, source: 'file', ref: 'r1', label: 'a.txt', clipboardText: 'abc', appearance: { kind: 'file' } }],
    command: { token: '/goal ' },
    quotes: [{ offset: 0, length: 0, text: 'quoted', summary: 'q' }],
  }
  const draftB = { text: 'draft-B', references: [], quotes: [] }
  window.localStorage.setItem('dsh.conversation.sess-a', conversationJson(draftA))
  window.localStorage.setItem('dsh.conversation.sess-b', conversationJson(draftB))
  await mountBoth(window, registered, { sessionId: 'sess-a', useInput: inputProps('/goal abc') })
  window.localStorage.setItem('dsh.conversation.sess-a', conversationJson({ text: '', references: [] }))
  window.localStorage.setItem('dsh.conversation.sess-b', conversationJson(draftA))
  assert.deepEqual(storedDraft(window, 'sess-a'), draftA, '结构化草稿应原样恢复')
  assert.deepEqual(storedDraft(window, 'sess-b'), draftB, '目标原有草稿应原样保留')
  await tick(120)
  assert.deepEqual(plainJson(harness.inputs['sess-a'].setDrafts.at(-1)), draftA, '输入机应收到完整快照')
})

test('普通编辑草稿不会被草稿搬移保护误判/回滚', async (t) => {
  t.after(closeAll)
  const harness = makeComposerServices({ 'sess-a': 'draft-A' })
  const { window, registered } = boot(baseHandlers(null), harness.services)
  window.localStorage.setItem('dsh.conversation.sess-a', conversationJson({ text: 'draft-A', references: [] }))
  await mountBoth(window, registered, { sessionId: 'sess-a', useInput: inputProps('draft-A') })
  window.localStorage.setItem('dsh.conversation.sess-a', conversationJson({ text: 'draft-A more', references: [] }))
  await tick(80)
  assert.equal(storedDraft(window, 'sess-a').text, 'draft-A more', '正常编辑应保留')
  assert.deepEqual(harness.inputs['sess-a'].setDrafts, [], '正常编辑不应触发草稿回写')
})

test('源草稿带附件时保守跳过搬运保护（不破坏浏览器端附件绑定）', async (t) => {
  t.after(closeAll)
  const harness = makeComposerServices({ 'sess-a': 'draft-A', 'sess-b': 'draft-B' })
  const { window, registered } = boot(baseHandlers(null), harness.services)
  const draftA = { text: 'draft-A', references: [] }
  const draftB = { text: 'draft-B', references: [] }
  window.localStorage.setItem('dsh.conversation.sess-a', conversationJson(draftA))
  window.localStorage.setItem('dsh.conversation.sess-b', conversationJson(draftB))
  const withAttachment = (draft) => (selector) => selector({ draft, phase: 'plain', attachmentIds: ['att-1'] })
  await mountBoth(window, registered, { sessionId: 'sess-a', useInput: withAttachment('draft-A') })
  window.localStorage.setItem('dsh.conversation.sess-a', conversationJson({ text: '', references: [] }))
  window.localStorage.setItem('dsh.conversation.sess-b', conversationJson(draftA))
  assert.equal(storedDraft(window, 'sess-a').text, '', '带附件时交给 DSH 原行为')
  assert.equal(storedDraft(window, 'sess-b').text, 'draft-A')
  assert.deepEqual(harness.inputs['sess-a'].setDrafts, [], '不应回写源输入机')
})
