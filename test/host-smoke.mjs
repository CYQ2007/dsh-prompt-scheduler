/**
 * Host 侧冒烟测试（第 6 轮：Host 只登记 deadline，不投递）。
 *
 * 不依赖 DSH 运行时：
 * - 假 webServer / tools / ctx
 * - 固定 Date.now（可重复的时间断言）
 * - 每个场景独立的 $DSH_HOME 沙箱，验证 timer.json 的落盘 / 回读 / 损坏兜底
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

const ROUTE_PREFIX = '/__dsh-prompt-scheduler'
const CSRF_HEADERS = { 'x-dsh-prompt-scheduler': '1' }
const PHASE_LABEL = { peak: '峰时', offpeak: '谷时', base: '平价' }
const OVERRIDE_CONFIG = {
  timeZone: 'Asia/Shanghai',
  peakWindows: DEFAULT_PEAK_WINDOWS,
  peakHolidays: DEFAULT_PEAK_HOLIDAYS,
}

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url))
const TMP_ROOT = path.join(TEST_DIR, '.tmp-smoke')
const ORIGINAL_DSH_HOME = process.env.DSH_HOME
const REAL_DATE_NOW = Date.now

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

/** 暂时冻结 Date.now（Host 的 /timer、/presets、/phase 都以 Date.now 为现在）。 */
async function withNow(iso, fn) {
  const fixed = Date.parse(iso)
  Date.now = () => fixed
  try {
    return await fn(fixed)
  } finally {
    Date.now = REAL_DATE_NOW
  }
}

// ---------------------------------------------------------------------------
// 假 ctx / req / res
// ---------------------------------------------------------------------------

function createFakeCtx() {
  const disposers = []
  const state = { route: null, tool: null, routeDisposed: false, toolDisposed: false, events: [] }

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
  }

  return {
    ctx,
    state,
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

function timerFileFor(home) {
  return path.join(home, 'storages', 'prompt-scheduler', 'timer.json')
}

function readTimerFile(home) {
  return JSON.parse(fs.readFileSync(timerFileFor(home), 'utf8'))
}

function applyInstance({ home, config = OVERRIDE_CONFIG } = {}) {
  process.env.DSH_HOME = home
  const instance = createFakeCtx()
  apply(instance.ctx, config)
  return instance
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

async function main() {
  fs.rmSync(TMP_ROOT, { recursive: true, force: true })
  fs.mkdirSync(TMP_ROOT, { recursive: true })

  const SYSTEM_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone
const homeMain = makeHome('main')
  const mainInstance = applyInstance({ home: homeMain })
  const { state } = mainInstance
  const handler = state.route?.handler

  check('apply 注册了 webServer 路由（kind=prefix）', state.route?.kind === 'prefix', state.route?.kind)
  checkEqual('路由 path', state.route?.path, ROUTE_PREFIX)
  check('路由 handler 是函数', typeof handler === 'function')
  checkEqual('apply 注册的工具名是 send_timer', state.tool?.name, 'send_timer')
  check('export inject 为空数组', Array.isArray(inject) && inject.length === 0, inject)

  // =========================================================================
  // /presets、/phase（原断言保留；固定 now = 2026-11-04T12:00:00Z = 北京 20:00 谷时）
  // =========================================================================
  await withNow('2026-11-04T12:00:00Z', async (nowMs) => {
    const presets = await callRoute(handler, '/snapshot', {})
    console.log('[smoke] /presets.phaseNow =', JSON.stringify(presets.body?.phaseNow))
    check('/snapshot 返回 200 且 ok:true', presets.status === 200 && presets.body?.ok === true, presets.body)
    checkEqual('/snapshot Content-Type', presets.headers?.['Content-Type'], 'application/json; charset=utf-8')
    checkEqual('/snapshot Cache-Control', presets.headers?.['Cache-Control'], 'no-store')
    checkEqual('/snapshot source', presets.body?.source, 'plugin-config')
    checkEqual('/snapshot timeZone', presets.body?.timeZone, 'Asia/Shanghai')
    checkEqual('/snapshot nowMs = 冻结时间', presets.body?.nowMs, nowMs)
    checkEqual('/snapshot nowLocal', presets.body?.nowLocal, { date: '2026-11-04', time: '20:00:00' })
    checkEqual('/snapshot peakEnabled', presets.body?.peakEnabled, true)
    checkEqual('/snapshot peakWindowsUtc', presets.body?.peakWindowsUtc, DEFAULT_PEAK_WINDOWS)
    checkEqual('/snapshot peakWindowsLocal', presets.body?.peakWindowsLocal, [
      { start: '09:00', end: '12:00' },
      { start: '14:00', end: '18:00' },
    ])
    checkEqual('/snapshot peakHolidays', presets.body?.peakHolidays, DEFAULT_PEAK_HOLIDAYS)
    checkEqual(
      '/snapshot offPeakNote',
      presets.body?.offPeakNote,
      '峰时：北京时间 09:00–12:00、14:00–18:00；其余时段、周末与法定节假日全天为谷价。',
    )
    const phaseNow = presets.body?.phaseNow
    check(
      '/snapshot phaseNow 结构完整',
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
    checkEqual('/snapshot 20:00 北京 = 谷时', [phaseNow?.phase, phaseNow?.label], ['offpeak', '谷时'])
    checkEqual(
      '/snapshot 谷时结束 = 次日 09:00 北京（进峰）',
      [phaseNow?.endsAtLocal?.date, phaseNow?.endsAtLocal?.time, phaseNow?.minutesUntil],
      ['2026-11-05', '09:00:00', 780],
    )
    checkEqual(
      '/snapshot nextOffPeak = now+60s',
      [presets.body?.nextOffPeak?.atMs, presets.body?.nextOffPeak?.minutesUntil],
      [Date.parse('2026-11-04T12:01:00Z'), 1],
    )
    checkEqual(
      '/snapshot nextPeak = 次日 09:00 北京',
      presets.body?.nextPeak?.atMs,
      Date.parse('2026-11-05T01:00:00Z'),
    )

    // v0.6.0：/presets 与 /phase 合并成 /snapshot；旧路径明确 410
    const snapshotRes = await callRoute(handler, '/snapshot', {})
    check(
      '/snapshot 空请求 -> 200 且 ok:true',
      snapshotRes.status === 200 && snapshotRes.body?.ok === true,
    )
    checkEqual(
      '/snapshot 与旧 /presets 稳定字段一致',
      [
        snapshotRes.body?.source,
        snapshotRes.body?.timeZone,
        snapshotRes.body?.peakWindowsUtc,
        snapshotRes.body?.peakWindowsLocal,
        snapshotRes.body?.peakHolidays,
        snapshotRes.body?.offPeakNote,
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
    check('/snapshot 空请求不带 target', snapshotRes.body?.target === undefined)
    check(
      '/snapshot 带查询串仍命中',
      (await callRoute(handler, '/snapshot', {}, { url: `${ROUTE_PREFIX}/snapshot?x=1` })).body?.ok ===
        true,
    )
    check('/snapshot 尾斜杠仍命中', (await callRoute(handler, '/snapshot/', {})).body?.ok === true)

    const peakPhase = await callRoute(handler, '/snapshot', { date: '2026-11-03', time: '10:00' })
    const peakTarget = peakPhase.body?.target
    checkEqual('/snapshot target 峰时 date/time', [peakTarget?.date, peakTarget?.time], ['2026-11-03', '10:00:00'])
    checkEqual('/snapshot target 峰时 at', peakTarget?.at, '2026-11-03T02:00:00.000Z')
    checkEqual('/snapshot target 峰时 phase/label', [peakTarget?.phase, peakTarget?.label], ['peak', '峰时'])
    checkEqual(
      '/snapshot target 峰时 nextOffPeak.atMs',
      peakTarget?.nextOffPeak?.atMs,
      Date.parse('2026-11-03T04:00:00Z'),
    )
    check('/snapshot target minutesUntil 是 number', typeof peakTarget?.minutesUntil === 'number')

    const holidayPhase = (await callRoute(handler, '/snapshot', { date: '2026-10-02', time: '10:00' })).body?.target
    checkEqual(
      '/snapshot target 节假日全天谷',
      [holidayPhase?.phase, holidayPhase?.holiday, holidayPhase?.label],
      ['offpeak', true, '谷时'],
    )
    const sundayPhase = (await callRoute(handler, '/snapshot', { date: '2026-10-04', time: '10:00' })).body?.target
    checkEqual(
      '/snapshot target 周末+节假日都标记',
      [sundayPhase?.weekend, sundayPhase?.holiday],
      [true, true],
    )
    checkEqual(
      '/snapshot at RFC3339 与 date+time 等价',
      (await callRoute(handler, '/snapshot', { at: '2026-11-03T02:00:00Z' })).body?.target?.phase,
      'peak',
    )
    checkEqual(
      '/snapshot 非法日期 -> invalid_time',
      (await callRoute(handler, '/snapshot', { date: '2026-02-30', time: '10:00' })).body?.message,
      '请输入有效的日期和时间',
    )
    checkEqual(
      '/snapshot 非法时间 -> invalid_time',
      (await callRoute(handler, '/snapshot', { date: '2026-11-03', time: '25:00' })).body?.code,
      'invalid_time',
    )
    checkEqual(
      '/snapshot 非法 at -> invalid_time',
      (await callRoute(handler, '/snapshot', { at: 'nope' })).body?.code,
      'invalid_time',
    )

    for (const oldPath of ['/presets', '/phase', '/config']) {
      const gone = await callRoute(handler, oldPath, {})
      checkEqual(`${oldPath} 已合并 -> 410 gone`, [gone.status, gone.body?.code], [410, 'gone'])
    }

    // =======================================================================
    // /timer：空 -> set -> 回读
    // =======================================================================
    const emptyTimer = await callRoute(handler, '/timer', { sessionId: 'sess-a' })
    console.log('[smoke] /timer 空 =', JSON.stringify(emptyTimer.body))
    checkEqual('/timer 空会话', [emptyTimer.body?.ok, emptyTimer.body?.timer], [true, null])
    checkEqual('/timer 返回 nowMs', emptyTimer.body?.nowMs, nowMs)
    checkEqual('/timer 缺 sessionId -> invalid_session', (await callRoute(handler, '/timer', {})).body?.code, 'invalid_session')
    const diag = await callRoute(handler, '/diagnostics', {})
    checkEqual('/diagnostics ok', diag.body?.ok, true)
    checkEqual('/diagnostics 返回日志路径', typeof diag.body?.logPath === 'string' && diag.body.logPath.endsWith('events.log'), true)
    checkEqual('/diagnostics 返回定时文件路径', typeof diag.body?.timerPath === 'string' && diag.body.timerPath.endsWith('timer.json'), true)
    checkEqual('/diagnostics 返回版本', typeof diag.body?.version === 'string' && diag.body.version.length > 0, true)

    // 设置页的配置读写：只写插件自己的 config.json，绝不改 cordis.patch.yml
    const configFile = path.join(homeMain, 'storages', 'prompt-scheduler', 'config.json')
    const readCfg = await callRoute(handler, '/settings/config', {})
    checkEqual('/settings/config 默认时区 = patch 显式值', readCfg.body?.config?.timeZone, 'Asia/Shanghai')
    checkEqual('/settings/config 可编辑字段', readCfg.body?.editable, ['timeZone', 'peakHolidays'])
    const setCfg = await callRoute(handler, '/settings/config/set', { timeZone: 'UTC', peakHolidays: '2026-12-25\n2027-01-01' })
    checkEqual('/settings/config/set 时区生效', setCfg.body?.config?.timeZone, 'UTC')
    checkEqual('/settings/config/set 节假日解析', setCfg.body?.config?.peakHolidays, ['2026-12-25', '2027-01-01'])
    checkEqual('/settings/config/set 落盘', JSON.parse(fs.readFileSync(configFile, 'utf8')).timeZone, 'UTC')
    const clearHolidays = await callRoute(handler, '/settings/config/set', { peakHolidays: '' })
    checkEqual(
      '/settings/config/set 空节假日=清除覆盖',
      [clearHolidays.body?.ok, clearHolidays.body?.overrides?.peakHolidays],
      [true, null],
    )
    checkEqual(
      '/settings/config/set 清空后跟随默认节假日',
      clearHolidays.body?.config?.peakHolidays,
      DEFAULT_PEAK_HOLIDAYS,
    )
    checkEqual(
      '/settings/config/set 清空后 config.json 不含空 peakHolidays',
      JSON.parse(fs.readFileSync(configFile, 'utf8')).peakHolidays,
      undefined,
    )
    checkEqual(
      '/settings/config/set 拒绝非法时区',
      (await callRoute(handler, '/settings/config/set', { timeZone: 'Mars/Base' })).body?.code,
      'invalid_timezone',
    )
    checkEqual(
      '/settings/config/set 拒绝非法日期',
      (await callRoute(handler, '/settings/config/set', { peakHolidays: '2026/12/25' })).body?.code,
      'invalid_holiday',
    )
    checkEqual(
      '/settings/config/set 拒绝未知字段',
      (await callRoute(handler, '/settings/config/set', { peakWindows: [] })).body?.code,
      'unknown_field',
    )
    const systemInstance = applyInstance({ home: makeHome('system'), config: {} })
    const systemCfg = await callRoute(systemInstance.state.route?.handler, '/settings/config', {})
    checkEqual(
      '/settings/config 无配置时 = 系统时区',
      [systemCfg.body?.config?.timeZone, systemCfg.body?.overrides?.timeZone],
      [SYSTEM_ZONE, null],
    )
    const followSystem = await callRoute(handler, '/settings/config/set', { timeZone: '' })
    checkEqual(
      '/settings/config/set 空串=跟随系统',
      [followSystem.body?.ok, followSystem.body?.config?.timeZone, followSystem.body?.overrides?.timeZone],
      [true, SYSTEM_ZONE, ''],
    )
    const resetCfg = await callRoute(handler, '/settings/config/reset', {})
    checkEqual('/settings/config/reset 回到 patch 显式值', resetCfg.body?.config?.timeZone, 'Asia/Shanghai')
    checkEqual('/settings/config/reset 删除文件', fs.existsSync(configFile), false)

    checkEqual('/timer 空会话时 otherTimers 为空数组', Array.isArray(emptyTimer.body?.otherTimers) && emptyTimer.body.otherTimers.length === 0, true)

    // 其他会话的定时：/timer 只返回本会话的 timer，但会把别的会话列进 otherTimers（避免静默消失）
    await callRoute(handler, '/timer/set', { sessionId: 'sess-other', when: 'now' })
    const viewForA = await callRoute(handler, '/timer', { sessionId: 'sess-a' })
    checkEqual('/timer 不串会话', viewForA.body?.timer?.fireAtMs, undefined)
    checkEqual('/timer otherTimers 列出别的会话', viewForA.body?.otherTimers?.[0]?.sessionId, 'sess-other')
    const viewForOther = await callRoute(handler, '/timer', { sessionId: 'sess-other' })
    checkEqual(
      '/timer otherTimers 不含自己',
      (viewForOther.body?.otherTimers ?? []).some((item) => item.sessionId === 'sess-other'),
      false,
    )
    await callRoute(handler, '/timer/clear', { sessionId: 'sess-other' })

    // 跨会话调度器需要看到所有会话的 deadline；不能只给前 5 条，否则第 6 个之后的会话永远不会到点。
    const manyBase = Date.parse('2026-11-04T12:01:00Z')
    const manyIds = ['sess-many-6', 'sess-many-1', 'sess-many-7', 'sess-many-3', 'sess-many-2', 'sess-many-5', 'sess-many-4']
    for (let i = 0; i < manyIds.length; i += 1) {
      await callRoute(handler, '/timer/set', { sessionId: manyIds[i], fireAtMs: manyBase + i * 1000 })
    }
    const viewMany = await callRoute(handler, '/timer', { sessionId: 'sess-a' })
    const otherMany = viewMany.body?.otherTimers ?? []
    checkEqual('/timer otherTimers 返回全部（7/7）而不是前 5 条', otherMany.length, 7)
    checkEqual(
      '/timer otherTimers 按到点时间升序',
      otherMany.map((item) => item.fireAtMs - manyBase),
      [0, 1000, 2000, 3000, 4000, 5000, 6000],
    )
    for (const id of manyIds) await callRoute(handler, '/timer/clear', { sessionId: id })


    const setOffPeak = await callRoute(handler, '/timer/set', { sessionId: 'sess-a', when: 'offpeak' })
    console.log('[smoke] /timer/set when=offpeak =', JSON.stringify(setOffPeak.body))
    check('/timer/set when=offpeak ok:true', setOffPeak.body?.ok === true, setOffPeak.body)
    checkEqual('/timer/set when=offpeak fireAtMs = now+60s', setOffPeak.body?.timer?.fireAtMs, Date.parse('2026-11-04T12:01:00Z'))
    checkEqual('/timer/set when=offpeak fireAtLocal', setOffPeak.body?.timer?.fireAtLocal, { date: '2026-11-04', time: '20:01:00' })
    checkEqual('/timer/set when=offpeak phase', setOffPeak.body?.timer?.phase, 'offpeak')
    checkEqual('/timer/set when=offpeak createdAtMs', setOffPeak.body?.timer?.createdAtMs, nowMs)
    checkEqual('/timer/set when=offpeak overdueMs（未来为负）', setOffPeak.body?.timer?.overdueMs, -60000)

    const persisted = readTimerFile(homeMain)
    checkEqual('/timer.json version', persisted.version, 1)
    checkEqual('/timer.json 落盘 fireAtMs', persisted.timers?.['sess-a']?.fireAtMs, Date.parse('2026-11-04T12:01:00Z'))
    checkEqual('/timer.json 落盘 createdAtMs', persisted.timers?.['sess-a']?.createdAtMs, nowMs)

    const readBack = await callRoute(handler, '/timer', { sessionId: 'sess-a' })
    checkEqual('/timer 回读与 set 返回一致', readBack.body?.timer, setOffPeak.body?.timer)

    // 覆盖同一会话（没有「已有一条」的概念）
    const setDate = await callRoute(handler, '/timer/set', {
      sessionId: 'sess-a',
      date: '2026-12-31',
      time: '10:00',
    })
    console.log('[smoke] /timer/set date+time =', JSON.stringify(setDate.body))
    check('/timer/set date+time ok:true', setDate.body?.ok === true, setDate.body)
    checkEqual('/timer/set date+time fireAtMs', setDate.body?.timer?.fireAtMs, Date.parse('2026-12-31T02:00:00Z'))
    checkEqual('/timer/set date+time fireAtLocal', setDate.body?.timer?.fireAtLocal, { date: '2026-12-31', time: '10:00:00' })
    checkEqual('/timer/set date+time phase', setDate.body?.timer?.phase, 'peak')
    checkEqual('/timer 覆盖后只剩 1 个会话', Object.keys(readTimerFile(homeMain).timers), ['sess-a'])
    checkEqual('/timer 回读 = 覆盖后的值', (await callRoute(handler, '/timer', { sessionId: 'sess-a' })).body?.timer?.fireAtMs, Date.parse('2026-12-31T02:00:00Z'))

    // fireAtMs 直接指定
    const setMs = await callRoute(handler, '/timer/set', { sessionId: 'sess-a', fireAtMs: nowMs + 300000 })
    checkEqual('/timer/set fireAtMs 直接用', setMs.body?.timer?.fireAtMs, nowMs + 300000)
    checkEqual('/timer/set fireAtMs overdueMs', setMs.body?.timer?.overdueMs, -300000)

    // 不同会话互不影响
    const setOther = await callRoute(handler, '/timer/set', { sessionId: 'sess-b', fireAtMs: nowMs + 600000 })
    check('/timer/set 另一个会话 ok:true', setOther.body?.ok === true, setOther.body)
    checkEqual('两个会话都在盘上', Object.keys(readTimerFile(homeMain).timers).sort(), ['sess-a', 'sess-b'])
    checkEqual('/timer sess-a 不受 sess-b 影响', (await callRoute(handler, '/timer', { sessionId: 'sess-a' })).body?.timer?.fireAtMs, nowMs + 300000)
    checkEqual('/timer sess-b 独立', (await callRoute(handler, '/timer', { sessionId: 'sess-b' })).body?.timer?.fireAtMs, nowMs + 600000)

    // 过去 / 非法
    const pastFireAt = await callRoute(handler, '/timer/set', { sessionId: 'sess-x', fireAtMs: nowMs - 1 })
    checkEqual('/timer/set 过去 fireAtMs -> not_future', [pastFireAt.body?.ok, pastFireAt.body?.code], [false, 'not_future'])
    checkEqual('/timer/set 过去 date+time -> not_future', (await callRoute(handler, '/timer/set', { sessionId: 'sess-x', date: '2020-01-01', time: '00:00' })).body?.code, 'not_future')
    checkEqual('/timer/set 过去 at -> not_future', (await callRoute(handler, '/timer/set', { sessionId: 'sess-x', at: '2020-01-01T00:00:00Z' })).body?.code, 'not_future')
    checkEqual('/timer/set 假日期 -> invalid_time', (await callRoute(handler, '/timer/set', { sessionId: 'sess-x', date: '2026-02-30', time: '10:00' })).body?.code, 'invalid_time')
    checkEqual('/timer/set 非法时间 -> invalid_time', (await callRoute(handler, '/timer/set', { sessionId: 'sess-x', date: '2026-12-31', time: '25:00' })).body?.code, 'invalid_time')
    checkEqual('/timer/set 非法 at -> invalid_time', (await callRoute(handler, '/timer/set', { sessionId: 'sess-x', at: 'nope' })).body?.code, 'invalid_time')
    checkEqual('/timer/set 非法 fireAtMs -> invalid_time', (await callRoute(handler, '/timer/set', { sessionId: 'sess-x', fireAtMs: 'abc' })).body?.code, 'invalid_time')
    checkEqual('/timer/set 缺 sessionId -> invalid_session', (await callRoute(handler, '/timer/set', { when: 'now' })).body?.code, 'invalid_session')

    // 清除
    const cleared = await callRoute(handler, '/timer/clear', { sessionId: 'sess-a' })
    checkEqual('/timer/clear -> cleared:true', [cleared.body?.ok, cleared.body?.cleared], [true, true])
    checkEqual('/timer clear 后为 null', (await callRoute(handler, '/timer', { sessionId: 'sess-a' })).body?.timer, null)
    checkEqual('/timer/clear 再清 -> cleared:false', (await callRoute(handler, '/timer/clear', { sessionId: 'sess-a' })).body?.cleared, false)
    await callRoute(handler, '/timer/clear', { sessionId: 'sess-b' })
    checkEqual('/timer/clear 缺 sessionId -> invalid_session', (await callRoute(handler, '/timer/clear', {})).body?.code, 'invalid_session')
    checkEqual('/timer.json 清空后 timers 为空', readTimerFile(homeMain).timers, {})

    // Host 只读不触发：deadline 过期后 /timer 仍返回它（overdueMs 为正），不会被清掉
    await callRoute(handler, '/timer/set', { sessionId: 'sess-overdue', fireAtMs: nowMs + 30000 })
  })

  // 时间推进到 deadline 之后：Host 不清、不触发，只报正数 overdueMs
  await withNow('2026-11-04T12:01:00Z', async (nowMs) => {
    const overdue = await callRoute(handler, '/timer', { sessionId: 'sess-overdue' })
    console.log('[smoke] /timer 过期后 =', JSON.stringify(overdue.body))
    checkEqual('过期 deadline 仍存在（Host 不触发）', overdue.body?.timer?.fireAtMs, Date.parse('2026-11-04T12:00:30Z'))
    checkEqual('过期后 overdueMs 为正', overdue.body?.timer?.overdueMs, 30000)
    checkEqual('过期后 nowMs 更新', overdue.body?.nowMs, nowMs)
    await callRoute(handler, '/timer/clear', { sessionId: 'sess-overdue' })
  })

  // =========================================================================
  // 工具 send_timer（与 HTTP 共用同一逻辑）
  // =========================================================================
  await withNow('2026-11-04T12:00:00Z', async (nowMs) => {
    const tool = state.tool
    checkEqual('工具 action 枚举', tool.parameters?.properties?.action?.enum, ['status', 'set', 'clear', 'log'])
    checkEqual('工具 required', tool.parameters?.required, ['action'])
    check('工具支持 fireAtMs 参数', tool.parameters?.properties?.fireAtMs?.type === 'number')
    checkEqual('工具不再有 prompt/title 参数', [tool.parameters?.properties?.prompt, tool.parameters?.properties?.title], [undefined, undefined])

    const toolExec = { agent: { session: { id: 'sess-tool' } }, signal: undefined }
    const emptyStatus = await tool.execute({ action: 'status' }, toolExec)
    checkEqual('tool status 空会话', [emptyStatus?.ok, emptyStatus?.timer], [true, null])
    checkEqual('tool status 返回 nowMs', emptyStatus?.nowMs, nowMs)

    const toolSet = await tool.execute({ action: 'set', when: 'now' }, toolExec)
    console.log('[smoke] tool send_timer set 返回 =', JSON.stringify(toolSet))
    check('tool set ok:true', toolSet?.ok === true, toolSet)
    checkEqual('tool set 用当前会话', toolSet?.timer?.fireAtMs, nowMs + 60000)
    checkEqual('tool set 之后 HTTP 也能读到', (await callRoute(handler, '/timer', { sessionId: 'sess-tool' })).body?.timer?.fireAtMs, nowMs + 60000)

    // HTTP 写 -> tool status 读（同一份逻辑/同一个盘）
    await callRoute(handler, '/timer/set', { sessionId: 'sess-tool', fireAtMs: nowMs + 180000 })
    const toolStatus = await tool.execute({ action: 'status' }, toolExec)
    checkEqual('HTTP 写 -> tool status 读一致', toolStatus?.timer?.fireAtMs, nowMs + 180000)

    // 覆盖（工具 set 直接覆盖，无「已有一条」限制）
    const toolOverwrite = await tool.execute({ action: 'set', fireAtMs: nowMs + 240000 }, toolExec)
    checkEqual('tool set 覆盖旧 deadline', toolOverwrite?.timer?.fireAtMs, nowMs + 240000)

    const toolClear = await tool.execute({ action: 'clear' }, toolExec)
    checkEqual('tool clear -> cleared:true', [toolClear?.ok, toolClear?.cleared], [true, true])
    checkEqual('tool clear 再清 -> false', (await tool.execute({ action: 'clear' }, toolExec))?.cleared, false)
    checkEqual('tool clear 后 HTTP 读为 null', (await callRoute(handler, '/timer', { sessionId: 'sess-tool' })).body?.timer, null)

    checkEqual('tool 未知 action -> invalid_action', (await tool.execute({ action: 'wat' }, toolExec))?.code, 'invalid_action')
    checkEqual('tool set 过去时间 -> not_future', (await tool.execute({ action: 'set', fireAtMs: nowMs - 1000 }, toolExec))?.code, 'not_future')

    let toolThrew = false
    try {
      await tool.execute(null, null)
    } catch {
      toolThrew = true
    }
    check('tool execute 不抛错（空入参）', toolThrew === false)
    const rendered = tool.output.render({}, { ok: true, timer: null, nowMs })
    check(
      'output.render 返回 text 内容块',
      Array.isArray(rendered) && rendered[0]?.type === 'text' && JSON.parse(rendered[0].text).ok === true,
    )
  })

  // =========================================================================
  // 损坏的 timer.json -> 空状态 + warn，不崩
  // =========================================================================
  const homeCorrupt = makeHome('corrupt')
  fs.mkdirSync(path.dirname(timerFileFor(homeCorrupt)), { recursive: true })
  fs.writeFileSync(timerFileFor(homeCorrupt), '{broken json', 'utf8')
  const corruptInstance = applyInstance({ home: homeCorrupt })
  const corruptTimer = await callRoute(corruptInstance.state.route.handler, '/timer', { sessionId: 'sess-x' })
  checkEqual('损坏 timer.json -> 空状态继续', [corruptTimer.body?.ok, corruptTimer.body?.timer], [true, null])
  // 损坏后仍可正常写入
  const corruptSet = await callRoute(corruptInstance.state.route.handler, '/timer/set', {
    sessionId: 'sess-x',
    fireAtMs: Date.now() + 60000,
  })
  check('损坏后仍可写 deadline', corruptSet.body?.ok === true, corruptSet.body)
  corruptInstance.disposeAll()

  // =========================================================================
  // 旧端点已删除
  // =========================================================================
  for (const [subPath, label] of [
    ['/status', '/status'],
    ['/create', '/create'],
    ['/cancel', '/cancel'],
    ['/list', '/list'],
    ['/delete', '/delete'],
  ]) {
    const removed = await callRoute(handler, subPath, {})
    checkEqual(`${label} 已删除 -> 404`, [removed.status, removed.body?.code], [404, 'unknown_subpath'])
  }

  // =========================================================================
  // 无覆盖配置：没有 cost-meter 账本时回退 builtin
  // =========================================================================
  const homePlain = makeHome('plain')
  const plainInstance = applyInstance({ home: homePlain, config: { timeZone: 'Asia/Shanghai' } })
  const plainPresets = await callRoute(plainInstance.state.route.handler, '/snapshot', {})
  checkEqual('/snapshot(无覆盖，无账本) source = builtin', plainPresets.body?.source, 'builtin')
  checkEqual('/snapshot(无覆盖) peakWindowsUtc = builtin', plainPresets.body?.peakWindowsUtc, DEFAULT_PEAK_WINDOWS)
  plainInstance.disposeAll()

  // =========================================================================
  // 事件日志：set/clear 落盘、客户端到点回报、/events 与工具 log 能读回
  // =========================================================================
  const eventsHome = makeHome('events')
  const eventsInstance = applyInstance({ home: eventsHome })
  const eventsHandler = eventsInstance.state.route.handler
  const eventsFile = path.join(eventsHome, 'storages', 'prompt-scheduler', 'events.log')

  const setForEvents = await callRoute(eventsHandler, '/timer/set', { sessionId: 'sess-ev', when: 'now' })
  check('events: /timer/set 成功', setForEvents.body?.ok === true, setForEvents.body)
  check('events.log 已生成', fs.existsSync(eventsFile))

  const reportOk = await callRoute(eventsHandler, '/timer/report', {
    sessionId: 'sess-ev',
    outcome: 'sent',
    fireAtMs: setForEvents.body?.timer?.fireAtMs,
    latencyMs: 250,
    method: 'button',
  })
  checkEqual('report: sent 被接受', [reportOk.body?.ok, reportOk.body?.recorded], [true, true])

  const reportBad = await callRoute(eventsHandler, '/timer/report', { sessionId: 'sess-ev', outcome: 'wat' })
  checkEqual('report: 非法 outcome -> invalid_outcome', [reportBad.body?.ok, reportBad.body?.code], [false, 'invalid_outcome'])

  const reportNoSession = await callRoute(eventsHandler, '/timer/report', { outcome: 'sent' })
  checkEqual('report: 缺 sessionId -> invalid_session', [reportNoSession.body?.ok, reportNoSession.body?.code], [false, 'invalid_session'])

  const clearForEvents = await callRoute(eventsHandler, '/timer/clear', { sessionId: 'sess-ev' })
  checkEqual('events: /timer/clear 成功', clearForEvents.body?.ok, true)

  // 手动提前发送 -> 客户端带 reason 清除，事件日志要能看出原因
  await callRoute(eventsHandler, '/timer/set', { sessionId: 'sess-manual', when: 'now' })
  const manualClear = await callRoute(eventsHandler, '/timer/clear', { sessionId: 'sess-manual', reason: 'manual-send' })
  checkEqual(
    'events: 手动发送清除返回 reason',
    [manualClear.body?.ok, manualClear.body?.cleared, manualClear.body?.reason],
    [true, true, 'manual-send'],
  )
  const logAfterManual = await callRoute(eventsHandler, '/events', { limit: 30 })
  const manualRow = (logAfterManual.body?.events ?? [])
    .filter((event) => event.kind === 'clear' && event.sessionId === 'sess-manual')
    .pop()
  checkEqual('events: clear 行带 reason', manualRow?.reason, 'manual-send')

  const readLog = await callRoute(eventsHandler, '/events', { limit: 20 })
  const logKinds = (readLog.body?.events ?? []).map((event) => event.kind)
  check('events: 记录里含 set/clear/report', ['set', 'clear', 'report'].every((kind) => logKinds.includes(kind)), logKinds)

  const reportRow = (readLog.body?.events ?? []).find((event) => event.kind === 'report')
  checkEqual(
    'events: report 行字段',
    [reportRow?.outcome, reportRow?.method, reportRow?.latencyMs, reportRow?.sessionId],
    ['sent', 'button', 250, 'sess-ev'],
  )
  check('events: 只接受标量字段（没有对象漏写）', typeof reportRow?.at === 'string' && typeof reportRow?.ms === 'number')

  const toolLog = await eventsInstance.state.tool.execute({ action: 'log', limit: 10 }, {})
  check('工具 log: 返回事件数组', Array.isArray(toolLog.events) && toolLog.events.length > 0, toolLog)
  check('工具 log: 每条都带 kind/ms', (toolLog.events ?? []).every((event) => typeof event.kind === 'string' && typeof event.ms === 'number'))
  eventsInstance.disposeAll()

  // =========================================================================
  // 协议层错误
  // =========================================================================
  const noCsrf = await callRoute(handler, '/snapshot', {}, { headers: {} })
  checkEqual('缺 CSRF 请求头 -> 403', [noCsrf.status, noCsrf.body?.ok, noCsrf.body?.code], [403, false, 'forbidden'])
  checkEqual('403 响应仍是 JSON', noCsrf.headers?.['Content-Type'], 'application/json; charset=utf-8')
  const getRes = await callRoute(handler, '/timer', undefined, { method: 'GET' })
  checkEqual('非 POST -> 405', [getRes.status, getRes.body?.code], [405, 'method_not_allowed'])
  const badJson = await callRoute(handler, '/timer/set', undefined, { rawBody: '{oops' })
  checkEqual('非法 JSON -> 400', [badJson.status, badJson.body?.code], [400, 'invalid_json'])
  const hugeBody = await callRoute(handler, '/timer/set', { sessionId: 'sess-x', date: 'y'.repeat(300 * 1024) })
  checkEqual('超过 256 KiB -> 413', [hugeBody.status, hugeBody.body?.code], [413, 'payload_too_large'])
  const unknown = await callRoute(handler, '/nope', {})
  checkEqual('未知子路径 -> 404', [unknown.status, unknown.body?.code], [404, 'unknown_subpath'])
}

try {
  await main()
} finally {
  Date.now = REAL_DATE_NOW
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
