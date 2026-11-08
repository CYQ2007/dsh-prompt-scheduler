/**
 * Host 侧冒烟测试（不依赖 DSH 运行时）：
 * 用假 ctx 捕获 webServer 路由 handler 和 tools 注册的工具定义，
 * 再用假 req/res 流走一遍 /config /presets /phase /create /list /delete 以及协议层错误。
 *
 * 主实例用插件 config 强制覆盖 peakWindows / peakHolidays，保证断言与机器上的
 * cost-meter 账本无关；另有一个不覆盖的实例验证账本/builtin 数据源路径。
 *
 * 运行：node test/host-smoke.mjs
 */

import assert from 'node:assert/strict'
import { Readable } from 'node:stream'

import { apply, inject } from '../index.js'
import {
  DEFAULT_PEAK_EFFECTIVE_AT,
  DEFAULT_PEAK_HOLIDAYS,
  DEFAULT_PEAK_WINDOWS,
  WEEKEND_OFFPEAK_EFFECTIVE_AT,
  nextOffPeakStart,
  phaseAt,
} from '../lib/peak.js'
import { formatInZone } from '../lib/time.js'

const ROUTE_PREFIX = '/__dsh-prompt-scheduler'
const CSRF_HEADERS = { 'x-dsh-prompt-scheduler': '1' }
const PHASE_LABEL = { peak: '峰时', offpeak: '谷时', base: '平价' }

/** 主实例的峰谷配置（与 OVERRIDE_CONFIG 一致，供独立断言相位用）。 */
const OVERRIDE_PEAK_CFG = {
  windows: DEFAULT_PEAK_WINDOWS,
  holidays: DEFAULT_PEAK_HOLIDAYS,
  effectiveAtMs: Date.parse(DEFAULT_PEAK_EFFECTIVE_AT),
  weekendEffectiveAtMs: Date.parse(WEEKEND_OFFPEAK_EFFECTIVE_AT),
  peakEnabled: true,
}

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

// ---------------------------------------------------------------------------
// 假 schedule 服务（内存实现，签名与 @deepseek-ai/dsh-schedule 的 v1 子集一致）
// ---------------------------------------------------------------------------

function createFakeSchedule() {
  const records = []
  const calls = { create: [], delete: [] }
  const failDeleteIds = new Set()
  let counter = 0

  return {
    records,
    calls,
    failDeleteIds,
    /** 直接塞一条历史遗留记录（模拟旧数据/极端并发），绕过插件的"单条"检查。 */
    seed(sessionId, overrides = {}) {
      const id = overrides.id || `seed-${++counter}`
      const record = {
        id,
        kind: 'at',
        title: overrides.title || '历史任务',
        prompt: overrides.prompt || '历史提示词',
        scheduledAt: overrides.scheduledAt || '2026-12-01T00:00:00',
        sessionId,
        status: overrides.status || 'active',
      }
      records.push(record)
      return record
    },
    async create(sessionId, request) {
      calls.create.push({ sessionId, request })
      if (!request || typeof request !== 'object') {
        throw Object.assign(new Error('缺少 request'), { code: 'invalid_rule' })
      }
      const at = request.at
      const scheduledAt =
        typeof at === 'string'
          ? at
          : at && typeof at === 'object'
            ? `${at.date}T${at.time}`
            : null
      if (!scheduledAt) throw Object.assign(new Error('缺少 at'), { code: 'invalid_rule' })
      const id = `sched-${++counter}`
      const record = {
        id,
        kind: 'at',
        title: request.title,
        prompt: request.prompt,
        scheduledAt,
        sessionId,
        status: 'active',
      }
      records.push(record)
      return { id, kind: 'at', title: record.title, prompt: record.prompt, scheduledAt }
    },
    async catalog() {
      return records.map((record) => ({ ...record }))
    },
    async list({ sessionId }) {
      return records
        .filter((record) => record.sessionId === sessionId && record.status === 'active')
        .map((record) => ({ ...record }))
    },
    async delete({ sessionId, id }) {
      calls.delete.push({ sessionId, id })
      if (failDeleteIds.has(id)) {
        throw Object.assign(new Error(`模拟删除失败：${id}`), { code: 'delete_failed' })
      }
      const index = records.findIndex((record) => record.id === id && record.sessionId === sessionId)
      if (index < 0) return { id, deleted: false, code: 'schedule_not_found' }
      const [removed] = records.splice(index, 1)
      return { id: removed.id, deleted: true }
    },
  }
}

/** 某会话当前的 active 记录（测试断言用）。 */
function activeFor(fakeSchedule, sessionId) {
  return fakeSchedule.records.filter(
    (record) => record.sessionId === sessionId && record.status === 'active',
  )
}

// ---------------------------------------------------------------------------
// 假 Cordis ctx / webServer / tools
// ---------------------------------------------------------------------------

function createFakeCtx({ schedule }) {
  const disposers = []
  const state = { route: null, tool: null, routeDisposed: false, toolDisposed: false }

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
      if (name === 'schedule') return schedule
      if (name === 'webServer') return webServer
      if (name === 'tools') return tools
      return undefined
    },
    inject(dependencies, callback) {
      if (!Array.isArray(dependencies)) throw new Error('ctx.inject 的依赖必须是数组')
      // 模拟「服务已就绪」：同步执行回调并收集它返回的清理函数。
      const cleanup = callback(ctx)
      if (typeof cleanup === 'function') disposers.push(cleanup)
      return () => {}
    },
  }

  return { ctx, state, disposers }
}

// ---------------------------------------------------------------------------
// 假 req / res
// ---------------------------------------------------------------------------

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

const isDate = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
const isTime = (value) => typeof value === 'string' && /^\d{2}:\d{2}:\d{2}$/.test(value)

/** nextOffPeak / nextPeak 对象形状。 */
function isTargetAt(value) {
  return (
    Boolean(value) &&
    Number.isFinite(value.atMs) &&
    typeof value.at === 'string' &&
    isDate(value.date) &&
    isTime(value.time) &&
    Number.isFinite(value.minutesUntil)
  )
}

// ---------------------------------------------------------------------------
// 主实例（插件 config 覆盖峰谷窗口 -> 结果与 cost-meter 账本无关）
// ---------------------------------------------------------------------------

const OVERRIDE_CONFIG = {
  timeZone: 'Asia/Shanghai',
  promptPrefix: '【谷时任务】',
  peakWindows: DEFAULT_PEAK_WINDOWS,
  peakHolidays: DEFAULT_PEAK_HOLIDAYS,
}

const schedule = createFakeSchedule()
const { ctx, state, disposers } = createFakeCtx({ schedule })
apply(ctx, OVERRIDE_CONFIG)

check('apply 注册了 webServer 路由（kind=prefix）', state.route?.kind === 'prefix', state.route?.kind)
checkEqual('路由 path', state.route?.path, ROUTE_PREFIX)
check('路由 handler 是函数', typeof state.route?.handler === 'function')
check('apply 注册了工具 prompt_schedule', state.tool?.name === 'prompt_schedule', state.tool?.name)
check('export inject 为空数组', Array.isArray(inject) && inject.length === 0, inject)

const handler = state.route?.handler

// --- /presets（/config 同体） ---------------------------------------------
const presets = await callRoute(handler, '/presets', {})
console.log('[smoke] /presets.phaseNow =', JSON.stringify(presets.body?.phaseNow))
console.log('[smoke] /presets.nextOffPeak =', JSON.stringify(presets.body?.nextOffPeak))
check('/presets 返回 200 且 ok:true', presets.status === 200 && presets.body?.ok === true, presets.body)
checkEqual('/presets Content-Type', presets.headers?.['Content-Type'], 'application/json; charset=utf-8')
checkEqual('/presets Cache-Control', presets.headers?.['Cache-Control'], 'no-store')
checkEqual('/presets source', presets.body?.source, 'plugin-config')
checkEqual('/presets timeZone', presets.body?.timeZone, 'Asia/Shanghai')
check('/presets nowMs 是 number', typeof presets.body?.nowMs === 'number')
const expectedNowLocal = formatInZone(presets.body.nowMs, 'Asia/Shanghai')
checkEqual('/presets nowLocal 与 nowMs 在展示时区一致', presets.body?.nowLocal, expectedNowLocal)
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
    typeof phaseNow.label === 'string' &&
    typeof phaseNow.weekend === 'boolean' &&
    typeof phaseNow.holiday === 'boolean' &&
    Number.isFinite(phaseNow.endsAtMs) &&
    isDate(phaseNow.endsAtLocal?.date) &&
    isTime(phaseNow.endsAtLocal?.time) &&
    Number.isFinite(phaseNow.minutesUntil),
  phaseNow,
)
checkEqual('/presets phaseNow.label 与相位匹配', phaseNow?.label, PHASE_LABEL[phaseNow?.phase])
check('/presets nextOffPeak 结构', isTargetAt(presets.body?.nextOffPeak), presets.body?.nextOffPeak)
checkEqual('/presets nextOffPeak.at 是 ISO', new Date(presets.body?.nextOffPeak?.atMs).toISOString(), presets.body?.nextOffPeak?.at)
// nextOffPeak 必须与 when:'offpeak' 用同一个函数，且目标不能是峰时
checkEqual(
  '/presets nextOffPeak 与 nextOffPeakStart 一致（同一函数）',
  presets.body?.nextOffPeak?.atMs,
  nextOffPeakStart(presets.body.nowMs, OVERRIDE_PEAK_CFG),
)
check(
  '/presets nextOffPeak 目标不是峰时',
  phaseAt(presets.body?.nextOffPeak?.atMs, OVERRIDE_PEAK_CFG).phase !== 'peak',
  presets.body?.nextOffPeak,
)
if (phaseNow?.phase === 'peak') {
  // 契约：当前已在峰时 -> nextPeak = null
  checkEqual('/presets 当前峰时 -> nextPeak 为 null', presets.body?.nextPeak, null)
  checkEqual('/presets 峰时下 phaseNow.endsAtMs = 下一个谷时', phaseNow?.endsAtMs, presets.body?.nextOffPeak?.atMs)
} else {
  check(
    '/presets 当前非峰时 -> nextPeak 指向峰时',
    isTargetAt(presets.body?.nextPeak) &&
      phaseAt(presets.body.nextPeak.atMs, OVERRIDE_PEAK_CFG).phase === 'peak',
    presets.body?.nextPeak,
  )
  checkEqual('/presets 谷时下 phaseNow.endsAtMs = 下一个峰时', phaseNow?.endsAtMs, presets.body?.nextPeak?.atMs)
}

const configRes = await callRoute(handler, '/config', {})
check('/config 返回 200 且 ok:true', configRes.status === 200 && configRes.body?.ok === true)
checkEqual('/config 与 /presets 同体（稳定字段）', [
  configRes.body?.source,
  configRes.body?.timeZone,
  configRes.body?.peakWindowsUtc,
  configRes.body?.peakWindowsLocal,
  configRes.body?.peakHolidays,
  configRes.body?.offPeakNote,
  configRes.body?.phaseNow?.phase,
  configRes.body?.phaseNow?.label,
], [
  presets.body?.source,
  presets.body?.timeZone,
  presets.body?.peakWindowsUtc,
  presets.body?.peakWindowsLocal,
  presets.body?.peakHolidays,
  presets.body?.offPeakNote,
  presets.body?.phaseNow?.phase,
  presets.body?.phaseNow?.label,
])
check(
  '/config 也有 nowMs/nowLocal/nextPeak',
  typeof configRes.body?.nowMs === 'number' &&
    isDate(configRes.body?.nowLocal?.date) &&
    (configRes.body?.nextPeak === null || isTargetAt(configRes.body?.nextPeak)),
)

// 查询串与尾斜杠都要能命中
const queryRes = await callRoute(handler, '/presets', {}, { url: `${ROUTE_PREFIX}/presets?cache=0` })
check('/presets 带查询串仍命中', queryRes.body?.ok === true, queryRes.body)
const slashRes = await callRoute(handler, '/config/', {})
check('/config 尾斜杠仍命中', slashRes.body?.ok === true, slashRes.body)

// --- /phase ---------------------------------------------------------------
const peakPhase = await callRoute(handler, '/phase', { date: '2026-11-03', time: '10:00' })
console.log('[smoke] /phase(2026-11-03 10:00) =', JSON.stringify(peakPhase.body))
checkEqual('/phase 峰时 200/ok', [peakPhase.status, peakPhase.body?.ok], [200, true])
checkEqual('/phase 峰时 date/time', [peakPhase.body?.date, peakPhase.body?.time], ['2026-11-03', '10:00:00'])
checkEqual('/phase 峰时 at', peakPhase.body?.at, '2026-11-03T02:00:00.000Z')
checkEqual('/phase 峰时 phase/label', [peakPhase.body?.phase, peakPhase.body?.label], ['peak', '峰时'])
checkEqual('/phase 峰时 nextOffPeak.atMs', peakPhase.body?.nextOffPeak?.atMs, Date.parse('2026-11-03T04:00:00Z'))
check('/phase minutesUntil 是 number', typeof peakPhase.body?.minutesUntil === 'number')

const holidayPhase = await callRoute(handler, '/phase', { date: '2026-10-02', time: '10:00' })
console.log('[smoke] /phase(2026-10-02 10:00 国庆) =', JSON.stringify(holidayPhase.body))
checkEqual(
  '/phase 节假日全天谷',
  [holidayPhase.body?.phase, holidayPhase.body?.holiday, holidayPhase.body?.label],
  ['offpeak', true, '谷时'],
)
checkEqual(
  '/phase 节假日下 nextOffPeak = 目标+60s',
  holidayPhase.body?.nextOffPeak?.atMs,
  Date.parse('2026-10-02T02:01:00Z'),
)

const sundayPhase = await callRoute(handler, '/phase', { date: '2026-10-04', time: '10:00' })
checkEqual('/phase 周末+节假日都标记', [sundayPhase.body?.weekend, sundayPhase.body?.holiday], [true, true])

const isoPhase = await callRoute(handler, '/phase', { at: '2026-11-03T02:00:00Z' })
checkEqual('/phase at RFC3339 与 date+time 等价', isoPhase.body?.phase, 'peak')
checkEqual('/phase at 回显', isoPhase.body?.at, '2026-11-03T02:00:00.000Z')

const nowPhase = await callRoute(handler, '/phase', {})
check(
  '/phase 空请求 = 现在',
  ['peak', 'offpeak', 'base'].includes(nowPhase.body?.phase) &&
    nowPhase.body?.label === PHASE_LABEL[nowPhase.body?.phase],
  nowPhase.body,
)

const badDatePhase = await callRoute(handler, '/phase', { date: '2026-02-30', time: '10:00' })
checkEqual(
  '/phase 非法日期 -> invalid_time',
  [badDatePhase.body?.ok, badDatePhase.body?.code, badDatePhase.body?.message],
  [false, 'invalid_time', '请输入有效的日期和时间'],
)
const badTimePhase = await callRoute(handler, '/phase', { date: '2026-11-03', time: '25:00' })
checkEqual('/phase 非法时间 -> invalid_time', badTimePhase.body?.code, 'invalid_time')
const badAtPhase = await callRoute(handler, '/phase', { at: 'not-a-date' })
checkEqual('/phase 非法 at -> invalid_time', badAtPhase.body?.code, 'invalid_time')
const missingDatePhase = await callRoute(handler, '/phase', { time: '10:00' })
checkEqual('/phase 缺日期 -> invalid_time', missingDatePhase.body?.code, 'invalid_time')

// --- /create（主路径 date + time） ----------------------------------------
const createRes = await callRoute(handler, '/create', {
  sessionId: 'sess-a',
  prompt: '晚上跑单元测试\n第二行',
  date: '2026-12-31',
  time: '00:30',
})
console.log('[smoke] /create 返回 =', JSON.stringify(createRes.body))
check('/create 返回 200 且 ok:true', createRes.status === 200 && createRes.body?.ok === true, createRes.body)
checkEqual('/create record.kind', createRes.body?.record?.kind, 'at')
checkEqual('/create 标题取 prompt 首行', createRes.body?.record?.title, '晚上跑单元测试')
checkEqual(
  '/create prompt 叠加 promptPrefix',
  createRes.body?.record?.prompt,
  '【谷时任务】\n晚上跑单元测试\n第二行',
)
check('/create record.id 非空', typeof createRes.body?.record?.id === 'string' && createRes.body.record.id.length > 0)
checkEqual('/create 目标相位（谷时）', createRes.body?.record?.phase, 'offpeak')
const createCall = schedule.calls.create.at(-1)
checkEqual('/create 传给 schedule 的 sessionId', createCall.sessionId, 'sess-a')
checkEqual('/create time 归一化为 HH:MM:SS', createCall.request.at, {
  date: '2026-12-31',
  time: '00:30:00',
  time_zone: 'Asia/Shanghai',
})

// --- 单条限制：同一会话已有 active -> already_scheduled（不建任何东西） ---
const createCallsBeforeDuplicate = schedule.calls.create.length
const duplicateCreate = await callRoute(handler, '/create', {
  sessionId: 'sess-a',
  prompt: '第二条任务',
  date: '2026-12-31',
  time: '05:00',
})
console.log('[smoke] /create 重复创建返回 =', JSON.stringify(duplicateCreate.body))
checkEqual(
  '/create 已有 active -> already_scheduled',
  [duplicateCreate.body?.ok, duplicateCreate.body?.code, duplicateCreate.body?.message],
  [false, 'already_scheduled', '本会话已有一条定时消息，先取消或替换它。'],
)
checkEqual('/create 已有 active 时不建任务', activeFor(schedule, 'sess-a').length, 1)
checkEqual(
  '/create 已有 active 时 schedule.create 未被调用',
  schedule.calls.create.length,
  createCallsBeforeDuplicate,
)

// --- replace:true：先删旧的再建新的 ---
const replaceFirst = await callRoute(handler, '/create', {
  sessionId: 'sess-replace',
  prompt: '旧任务',
  date: '2026-12-31',
  time: '01:00',
})
check('/replace 首条创建 ok:true', replaceFirst.body?.ok === true, replaceFirst.body)
const replacedOldId = replaceFirst.body?.record?.id
const replaceSecond = await callRoute(handler, '/create', {
  sessionId: 'sess-replace',
  prompt: '新任务',
  replace: true,
  date: '2026-12-31',
  time: '02:00',
})
console.log('[smoke] /create replace:true 返回 =', JSON.stringify(replaceSecond.body))
check('/create replace:true ok:true', replaceSecond.body?.ok === true, replaceSecond.body)
checkEqual('/create replace:true 新任务内容', replaceSecond.body?.record?.prompt, '【谷时任务】\n新任务')
checkEqual('/create replace:true 该会话只剩 1 条', activeFor(schedule, 'sess-replace').length, 1)
check(
  '/create replace:true 旧 id 已被删',
  !schedule.records.some((record) => record.id === replacedOldId),
  replacedOldId,
)
check(
  '/create replace:true 新 id 在 catalog',
  schedule.records.some((record) => record.id === replaceSecond.body?.record?.id),
)

// --- replace:true 能清掉历史遗留的 2 条 active ---
const legacyA = schedule.seed('sess-legacy', { title: '历史 A', prompt: '历史 A' })
const legacyB = schedule.seed('sess-legacy', { title: '历史 B', prompt: '历史 B' })
checkEqual('seed 后 sess-legacy 有 2 条 active', activeFor(schedule, 'sess-legacy').length, 2)
const legacyReplace = await callRoute(handler, '/create', {
  sessionId: 'sess-legacy',
  prompt: '替换后的新任务',
  replace: true,
  date: '2026-12-31',
  time: '03:00',
})
check('/create replace:true 清多条历史任务 ok:true', legacyReplace.body?.ok === true, legacyReplace.body)
checkEqual('sess-legacy 只剩 1 条', activeFor(schedule, 'sess-legacy').length, 1)
check(
  '历史遗留的两条 id 都不在 catalog',
  !schedule.records.some((record) => record.id === legacyA.id || record.id === legacyB.id),
  [legacyA.id, legacyB.id],
)

// --- replace:true 删除失败：继续尝试其余、不 create、报首个失败 ---
const brokenKeep = schedule.seed('sess-broken', { title: '删不掉', prompt: 'A' })
const brokenOther = schedule.seed('sess-broken', { title: '能删掉', prompt: 'B' })
schedule.failDeleteIds.add(brokenKeep.id)
const createCallsBeforeBroken = schedule.calls.create.length
const brokenReplace = await callRoute(handler, '/create', {
  sessionId: 'sess-broken',
  prompt: '新任务',
  replace: true,
  date: '2026-12-31',
  time: '04:00',
})
console.log('[smoke] /create replace 删除失败返回 =', JSON.stringify(brokenReplace.body))
checkEqual(
  '/create replace 删除失败 -> replace_failed',
  [brokenReplace.body?.ok, brokenReplace.body?.code],
  [false, 'replace_failed'],
)
check(
  '/replace 删除失败 message 带首个失败原因',
  String(brokenReplace.body?.message).includes('模拟删除失败'),
  brokenReplace.body?.message,
)
check(
  '/replace 删除失败时仍尝试删除其余 active',
  schedule.calls.delete.some((call) => call.id === brokenOther.id),
  schedule.calls.delete,
)
checkEqual(
  '/replace 删除失败时不会 create',
  schedule.calls.create.length,
  createCallsBeforeBroken,
)
checkEqual('sess-broken 只剩删不掉的那条', activeFor(schedule, 'sess-broken').length, 1)
schedule.failDeleteIds.delete(brokenKeep.id)

// --- 空会话普通 create 正常 ---
const emptySessionCreate = await callRoute(handler, '/create', {
  sessionId: 'sess-empty',
  prompt: '空会话任务',
  date: '2026-12-31',
  time: '06:00',
})
check('/create 空会话正常 ok:true', emptySessionCreate.body?.ok === true, emptySessionCreate.body)

// --- 只有 inactive 记录时不算「已有定时消息」，正常创建 ---
schedule.seed('sess-inactive', { title: '已投递', prompt: '已投递', status: 'inactive' })
const inactiveCreate = await callRoute(handler, '/create', {
  sessionId: 'sess-inactive',
  prompt: '投递后的新任务',
  date: '2026-12-31',
  time: '07:00',
})
check('/create 只有 inactive 记录时正常 ok:true', inactiveCreate.body?.ok === true, inactiveCreate.body)
checkEqual(
  'inactive 记录保持原样（未被删/未阻塞）',
  schedule.records.filter((record) => record.sessionId === 'sess-inactive' && record.status === 'inactive').length,
  1,
)

// 目标落在峰时窗口 -> record.phase = 'peak'
const peakCreate = await callRoute(handler, '/create', {
  sessionId: 'sess-peak',
  prompt: '峰时任务',
  date: '2026-12-31',
  time: '10:00',
})
checkEqual('/create 峰时目标 record.phase', peakCreate.body?.record?.phase, 'peak')

// 标题兜底：显式 title 会被 trim + 截断到 120 字符
const longTitleRes = await callRoute(handler, '/create', {
  sessionId: 'sess-title',
  prompt: '带超长标题的任务',
  title: `  ${'x'.repeat(200)}  `,
  date: '2026-12-31',
  time: '01:00',
})
checkEqual('/create 标题截断到 120 字符', longTitleRes.body?.record?.title?.length, 120)

// 标题兜底：缺省时跳过 prompt 前导空行，取首个非空行
const derivedTitleRes = await callRoute(handler, '/create', {
  sessionId: 'sess-derived',
  prompt: '\n  \n第一行有效\n第二行',
  date: '2026-12-31',
  time: '02:00',
})
checkEqual('/create 标题取首个非空行', derivedTitleRes.body?.record?.title, '第一行有效')

// --- /create when:'offpeak' / 'now' ---------------------------------------
const whenOffPeak = await callRoute(handler, '/create', {
  sessionId: 'sess-when',
  prompt: '自动选谷时',
  when: 'offpeak',
  date: '2026-02-30', // when 存在时应被忽略
  time: '99:99',
})
console.log('[smoke] /create when=offpeak 返回 =', JSON.stringify(whenOffPeak.body))
check('/create when=offpeak ok:true', whenOffPeak.body?.ok === true, whenOffPeak.body)
checkEqual('/create when=offpeak record.phase', whenOffPeak.body?.record?.phase, 'offpeak')
const whenCall = schedule.calls.create.at(-1)
checkEqual('/create when=offpeak 用展示时区', whenCall.request.at?.time_zone, 'Asia/Shanghai')
check('/create when=offpeak 日期格式', isDate(whenCall.request.at?.date), whenCall.request.at)
check('/create when=offpeak 时间格式', isTime(whenCall.request.at?.time), whenCall.request.at)

const whenNow = await callRoute(handler, '/create', { sessionId: 'sess-when-now', prompt: '尽快跑', when: 'now' })
check('/create when=now ok:true', whenNow.body?.ok === true, whenNow.body)
check(
  '/create when=now 目标相位合法',
  ['peak', 'offpeak', 'base'].includes(whenNow.body?.record?.phase),
  whenNow.body?.record?.phase,
)

// --- /create（容错路径：RFC3339 字符串 at） --------------------------------
const isoRes = await callRoute(handler, '/create', {
  sessionId: 'sess-iso',
  prompt: 'ISO 直传测试',
  at: '2026-12-31T01:00:00+08:00',
})
check('/create ISO at 返回 ok:true', isoRes.body?.ok === true, isoRes.body)
checkEqual('ISO at 原样直传 schedule', schedule.calls.create.at(-1).request.at, '2026-12-31T01:00:00+08:00')
checkEqual('/create ISO at 目标相位', isoRes.body?.record?.phase, 'offpeak')

// --- /create 校验失败 ------------------------------------------------------
const badPrompt = await callRoute(handler, '/create', {
  sessionId: 'sess-a',
  prompt: '   ',
  date: '2026-12-31',
  time: '00:30',
})
checkEqual('/create 空 prompt -> invalid_prompt', badPrompt.body?.code, 'invalid_prompt')

const badSession = await callRoute(handler, '/create', {
  prompt: 'x',
  date: '2026-12-31',
  time: '00:30',
})
checkEqual('/create 缺 sessionId -> invalid_session', badSession.body?.code, 'invalid_session')

const badDate = await callRoute(handler, '/create', {
  sessionId: 'sess-a',
  prompt: 'x',
  date: '2026-02-30',
  time: '00:30',
})
checkEqual('/create 假日期 2026-02-30 -> invalid_time', badDate.body?.code, 'invalid_time')

const badTime = await callRoute(handler, '/create', {
  sessionId: 'sess-a',
  prompt: 'x',
  date: '2026-12-31',
  time: '25:00',
})
checkEqual('/create 非法 time -> invalid_time', badTime.body?.code, 'invalid_time')

// --- /list ----------------------------------------------------------------
const expectedSessA = schedule.records.filter((record) => record.sessionId === 'sess-a').length
const listRes = await callRoute(handler, '/list', { sessionId: 'sess-a' })
check('/list 返回 200 且 ok:true', listRes.status === 200 && listRes.body?.ok === true, listRes.body)
checkEqual('/list 只返回该会话的记录', listRes.body?.items?.length, expectedSessA)
checkEqual(
  '/list 字段顺序稳定',
  Object.keys(listRes.body.items[0]),
  ['id', 'kind', 'title', 'prompt', 'scheduledAt', 'sessionId', 'status'],
)
check('/list 附带 phaseNow', typeof listRes.body?.phaseNow?.phase === 'string', listRes.body?.phaseNow)
checkEqual('/list phaseNow.label', listRes.body?.phaseNow?.label, PHASE_LABEL[listRes.body?.phaseNow?.phase])
check('/list 附带 nextOffPeak', isTargetAt(listRes.body?.nextOffPeak), listRes.body?.nextOffPeak)

const listAll = await callRoute(handler, '/list', {})
checkEqual('/list 不带 sessionId 返回全部', listAll.body?.items?.length, schedule.records.length)
check(
  '/list 全部里包含其它会话',
  listAll.body.items.some((item) => item.sessionId === 'sess-iso'),
  listAll.body.items.map((item) => item.sessionId),
)

const listEmpty = await callRoute(handler, '/list', { sessionId: 'sess-nobody' })
checkEqual('/list 无记录会话返回空数组', listEmpty.body?.items, [])

// --- /delete --------------------------------------------------------------
const targetId = listRes.body.items[0].id
const deleteRes = await callRoute(handler, '/delete', { sessionId: 'sess-a', id: targetId })
console.log('[smoke] /delete 返回 =', JSON.stringify(deleteRes.body))
check('/delete 返回 ok:true / deleted:true', deleteRes.body?.ok === true && deleteRes.body?.deleted === true, deleteRes.body)

const deleteAgain = await callRoute(handler, '/delete', { sessionId: 'sess-a', id: targetId })
checkEqual('/delete 重复删除 -> schedule_not_found', deleteAgain.body?.code, 'schedule_not_found')

const deleteWrongSession = await callRoute(handler, '/delete', { sessionId: 'sess-iso', id: targetId })
checkEqual('/delete 会话不匹配 -> schedule_not_found', deleteWrongSession.body?.code, 'schedule_not_found')

// --- 协议层错误 ------------------------------------------------------------
const noCsrf = await callRoute(handler, '/config', {}, { headers: {} })
console.log('[smoke] 缺 CSRF 状态码 =', noCsrf.status, 'body =', JSON.stringify(noCsrf.body))
checkEqual('缺 CSRF 请求头 -> 403', [noCsrf.status, noCsrf.body?.ok, noCsrf.body?.code], [403, false, 'forbidden'])
checkEqual('403 响应仍是 JSON', noCsrf.headers?.['Content-Type'], 'application/json; charset=utf-8')

const getRes = await callRoute(handler, '/config', undefined, { method: 'GET' })
checkEqual('非 POST -> 405', [getRes.status, getRes.body?.code], [405, 'method_not_allowed'])

const badJson = await callRoute(handler, '/create', undefined, { rawBody: '{oops' })
checkEqual('非法 JSON -> 400', [badJson.status, badJson.body?.code], [400, 'invalid_json'])

const hugeBody = await callRoute(handler, '/create', {
  sessionId: 'sess-a',
  prompt: 'y'.repeat(300 * 1024),
})
checkEqual('超过 256 KiB -> 413', [hugeBody.status, hugeBody.body?.code], [413, 'payload_too_large'])

const unknown = await callRoute(handler, '/nope', {})
checkEqual('未知子路径 -> 404', [unknown.status, unknown.body?.code], [404, 'unknown_subpath'])

// --- 工具 prompt_schedule --------------------------------------------------
const tool = state.tool
checkEqual('工具 when 参数枚举', tool.parameters?.properties?.when?.enum, ['offpeak', 'now'])
checkEqual('工具 replace 参数是 boolean', tool.parameters?.properties?.replace?.type, 'boolean')
checkEqual('工具 parameters.required', tool.parameters?.required, ['action'])
checkEqual('工具 parameters 顶层 type', tool.parameters?.type, 'object')

const toolExec = { agent: { session: { id: 'sess-tool' } }, signal: undefined }
const toolCreate = await tool.execute(
  { action: 'create', prompt: '工具创建的任务', when: 'offpeak' },
  toolExec,
)
console.log('[smoke] tool create 返回 =', JSON.stringify(toolCreate))
check('tool create ok:true', toolCreate?.ok === true, toolCreate)
checkEqual('tool create 用 exec.agent.session.id', schedule.calls.create.at(-1).sessionId, 'sess-tool')
checkEqual('tool create when=offpeak 的相位', toolCreate?.record?.phase, 'offpeak')

// 工具：已有 active -> already_scheduled，不建任务
const toolDuplicate = await tool.execute(
  { action: 'create', prompt: '第二条工具任务', when: 'offpeak' },
  toolExec,
)
console.log('[smoke] tool create 重复返回 =', JSON.stringify(toolDuplicate))
checkEqual(
  'tool create 已有 active -> already_scheduled',
  [toolDuplicate?.ok, toolDuplicate?.code, toolDuplicate?.message],
  [false, 'already_scheduled', '本会话已有一条定时消息，先取消或替换它。'],
)
checkEqual('tool create 拒绝时不建任务', activeFor(schedule, 'sess-tool').length, 1)

// 工具 replace:true：先删旧的再建
const toolReplace = await tool.execute(
  { action: 'create', prompt: '工具替换任务', when: 'offpeak', replace: true },
  toolExec,
)
console.log('[smoke] tool create replace 返回 =', JSON.stringify(toolReplace))
check('tool create replace:true ok:true', toolReplace?.ok === true, toolReplace)
checkEqual('tool replace 后该会话只剩 1 条', activeFor(schedule, 'sess-tool').length, 1)
check(
  'tool replace 旧 id 已被删',
  !schedule.records.some((record) => record.id === toolCreate?.record?.id),
  toolCreate?.record?.id,
)

// 工具 replace 清历史遗留 2 条 active
const toolLegacyA = schedule.seed('sess-tool-legacy', { title: '工具历史 A' })
const toolLegacyB = schedule.seed('sess-tool-legacy', { title: '工具历史 B' })
const toolLegacyReplace = await tool.execute(
  {
    action: 'create',
    prompt: '工具清历史',
    when: 'offpeak',
    replace: true,
    sessionId: 'sess-tool-legacy',
  },
  toolExec,
)
check('tool create replace:true 清多条历史 ok:true', toolLegacyReplace?.ok === true, toolLegacyReplace)
checkEqual('sess-tool-legacy 只剩 1 条', activeFor(schedule, 'sess-tool-legacy').length, 1)
check(
  '工具历史遗留 id 都不在 catalog',
  !schedule.records.some((record) => record.id === toolLegacyA.id || record.id === toolLegacyB.id),
)

const toolList = await tool.execute({ action: 'list' }, toolExec)
check(
  'tool list 默认只列当前会话',
  toolList?.ok === true && toolList.items.length > 0 && toolList.items.every((item) => item.sessionId === 'sess-tool'),
  toolList,
)
check(
  'tool list 附带 phaseNow/nextOffPeak',
  typeof toolList?.phaseNow?.phase === 'string' && isTargetAt(toolList?.nextOffPeak),
  toolList?.phaseNow,
)

const toolCancel = await tool.execute(
  { action: 'cancel', id: toolReplace?.record?.id ?? toolCreate?.record?.id },
  toolExec,
)
check('tool cancel ok:true / deleted:true', toolCancel?.ok === true && toolCancel?.deleted === true, toolCancel)

checkEqual('tool 未知 action -> invalid_action', (await tool.execute({ action: 'wat' }, toolExec))?.code, 'invalid_action')
checkEqual(
  'tool create 缺 prompt -> invalid_prompt',
  (await tool.execute({ action: 'create', when: 'offpeak' }, toolExec))?.code,
  'invalid_prompt',
)

let toolThrew = false
try {
  await tool.execute(null, null)
} catch {
  toolThrew = true
}
check('tool execute 不抛错（空入参）', toolThrew === false)

const rendered = tool.output.render({}, { ok: true, items: [] })
check(
  'output.render 返回 text 内容块',
  Array.isArray(rendered) && rendered[0]?.type === 'text' && JSON.parse(rendered[0].text).ok === true,
  rendered,
)

// --- 时间边界（冻结 Date.now）：距进峰 30 秒时 when:'offpeak' 必须排到真正的谷时 ---
// 北京 2026-11-04 13:59:30 = 05:59:30Z，30 秒后（14:00）进入峰时。
const realDateNow = Date.now
try {
  Date.now = () => Date.parse('2026-11-04T05:59:30Z')

  const boundaryPresets = await callRoute(handler, '/presets', {})
  console.log('[smoke] 冻结 13:59:30 的 phaseNow =', JSON.stringify(boundaryPresets.body?.phaseNow))
  console.log('[smoke] 冻结 13:59:30 的 nextOffPeak =', JSON.stringify(boundaryPresets.body?.nextOffPeak))
  checkEqual('冻结 13:59:30 -> phaseNow 是谷时', boundaryPresets.body?.phaseNow?.phase, 'offpeak')
  checkEqual(
    '冻结 13:59:30 -> phaseNow.endsAtMs = 14:00（进峰）',
    boundaryPresets.body?.phaseNow?.endsAtMs,
    Date.parse('2026-11-04T06:00:00Z'),
  )
  checkEqual(
    '冻结 13:59:30 -> nextOffPeak 是真正的下一个谷时（北京 18:00）',
    boundaryPresets.body?.nextOffPeak?.atMs,
    Date.parse('2026-11-04T10:00:00Z'),
  )
  check(
    '冻结 13:59:30 -> nextOffPeak 不是 14:00:30',
    boundaryPresets.body?.nextOffPeak?.atMs !== Date.parse('2026-11-04T06:00:30Z'),
    boundaryPresets.body?.nextOffPeak?.atMs,
  )
  checkEqual(
    '冻结 13:59:30 -> nextPeak 是 14:00 峰时起点',
    boundaryPresets.body?.nextPeak?.atMs,
    Date.parse('2026-11-04T06:00:00Z'),
  )

  const boundaryCreate = await callRoute(handler, '/create', {
    sessionId: 'sess-boundary',
    prompt: '距进峰 30 秒',
    when: 'offpeak',
  })
  console.log('[smoke] 冻结 13:59:30 when=offpeak =', JSON.stringify(boundaryCreate.body?.record))
  checkEqual('距进峰 30 秒 when:offpeak -> 目标相位 offpeak', boundaryCreate.body?.record?.phase, 'offpeak')
  const boundaryAt = schedule.calls.create.at(-1).request.at
  checkEqual('距进峰 30 秒 when:offpeak -> 排到北京 18:00', [boundaryAt?.date, boundaryAt?.time], ['2026-11-04', '18:00:00'])

  // when:'now' 语义不变：就是 now+60s，允许落进峰时（独立会话，避开单条限制）
  const boundaryNow = await callRoute(handler, '/create', {
    sessionId: 'sess-boundary-now',
    prompt: '现在发',
    when: 'now',
  })
  checkEqual('when:now 仍保持 now+60s（允许落进峰时）', boundaryNow.body?.record?.phase, 'peak')
  checkEqual('when:now 目标是北京 14:00:30', schedule.calls.create.at(-1).request.at?.time, '14:00:30')

  // /phase：13:59:30 的 nextOffPeak 也必须是 18:00，不是 14:00:30
  const boundaryPhase = await callRoute(handler, '/phase', { date: '2026-11-04', time: '13:59:30' })
  checkEqual(
    '/phase 13:59:30 -> nextOffPeak = 北京 18:00',
    boundaryPhase.body?.nextOffPeak?.atMs,
    Date.parse('2026-11-04T10:00:00Z'),
  )
  // 边界点本身（14:00:00 整）算峰时
  const exactPeak = await callRoute(handler, '/phase', { date: '2026-11-04', time: '14:00:00' })
  checkEqual('边界点 14:00:00 整算峰时', [exactPeak.body?.phase, exactPeak.body?.label], ['peak', '峰时'])

  // 距进峰 90 秒（13:58:30）：now+60s 仍是谷时 -> 返回 soon（13:59:30）
  Date.now = () => Date.parse('2026-11-04T05:58:30Z')
  const safePresets = await callRoute(handler, '/presets', {})
  checkEqual(
    '冻结 13:58:30 -> nextOffPeak = 13:59:30（now+60s 仍谷时）',
    safePresets.body?.nextOffPeak?.atMs,
    Date.parse('2026-11-04T05:59:30Z'),
  )

  // 当前峰时（北京 14:30 = 06:30Z）：nextPeak 必须是 null，nextOffPeak 是 18:00
  Date.now = () => Date.parse('2026-11-04T06:30:00Z')
  const peakPresets = await callRoute(handler, '/presets', {})
  checkEqual('冻结 14:30（峰时）-> phaseNow.phase', peakPresets.body?.phaseNow?.phase, 'peak')
  checkEqual('冻结 14:30（峰时）-> phaseNow.endsAtMs = 18:00', peakPresets.body?.phaseNow?.endsAtMs, Date.parse('2026-11-04T10:00:00Z'))
  checkEqual('冻结 14:30（峰时）-> nextPeak 为 null', peakPresets.body?.nextPeak, null)
  checkEqual('冻结 14:30（峰时）-> nextOffPeak = 18:00', peakPresets.body?.nextOffPeak?.atMs, Date.parse('2026-11-04T10:00:00Z'))
} finally {
  Date.now = realDateNow
}

// --- 数据源：不覆盖时读 cost-meter 账本 / builtin --------------------------
const plainCtx = createFakeCtx({ schedule: createFakeSchedule() })
apply(plainCtx.ctx, {})
const plainPresets = await callRoute(plainCtx.state.route.handler, '/presets', {})
console.log('[smoke] /presets(无覆盖) source =', plainPresets.body?.source, 'windows =', JSON.stringify(plainPresets.body?.peakWindowsUtc))
check(
  '/presets(无覆盖) source 是 cost-meter 或 builtin',
  ['cost-meter', 'builtin'].includes(plainPresets.body?.source),
  plainPresets.body?.source,
)
check(
  '/presets(无覆盖) peakWindowsUtc 是数字窗口',
  Array.isArray(plainPresets.body?.peakWindowsUtc) &&
    plainPresets.body.peakWindowsUtc.every(
      (window) => Number.isFinite(window?.start) && Number.isFinite(window?.end),
    ),
  plainPresets.body?.peakWindowsUtc,
)
checkEqual(
  '/presets(无覆盖) 本地窗口数量与 UTC 一致',
  plainPresets.body?.peakWindowsLocal?.length,
  plainPresets.body?.peakWindowsUtc?.length,
)
check(
  '/presets(无覆盖) offPeakNote 说明峰时',
  typeof plainPresets.body?.offPeakNote === 'string' && plainPresets.body.offPeakNote.includes('峰时'),
  plainPresets.body?.offPeakNote,
)

// --- schedule 缺失时优雅降级 ----------------------------------------------
const noSchedule = createFakeCtx({ schedule: undefined })
apply(noSchedule.ctx, {})
const unavailable = await callRoute(noSchedule.state.route.handler, '/list', {})
checkEqual(
  'schedule 服务缺失 -> schedule_unavailable',
  [unavailable.status, unavailable.body?.ok, unavailable.body?.code],
  [200, false, 'schedule_unavailable'],
)

// --- 卸载清理 --------------------------------------------------------------
for (const dispose of disposers) dispose()
check('插件卸载后路由已注销', state.route === null && state.routeDisposed === true)
check('插件卸载后工具已注销', state.tool === null && state.toolDisposed === true)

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
