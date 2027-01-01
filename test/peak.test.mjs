/**
 * lib/peak.js 单元测试（node:test，直接 `node test/peak.test.mjs` 跑；
 * 沙箱里不要用 `node --test` 的 runner，它会 spawn 子进程被 EPERM 拦掉）。
 *
 * 规则与 dsh-cost-meter 完全一致：
 *   峰时 = UTC 窗口 [start,end) 命中，且不在北京周末、不在法定节假日、已过 effectiveAt。
 *   谷时 = 非峰时的补集；effectiveAt 之前 = base（平价）。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  DEFAULT_PEAK_EFFECTIVE_AT,
  DEFAULT_PEAK_HOLIDAYS,
  DEFAULT_PEAK_WINDOWS,
  WEEKEND_OFFPEAK_EFFECTIVE_AT,
  builtinPeak,
  formatInZone,
  labelOfPhase,
  nextOffPeakStart,
  nextTransition,
  normalizeConfig,
  phaseAt,
  readCostMeterPeak,
  resolvePeakConfig,
  windowTexts,
} from '../lib/peak.js'
import { systemTimeZone } from '../lib/time.js'

/** 默认配置（= cost-meter 当前默认值）。 */
const CFG = builtinPeak()

const ms = (iso) => Date.parse(iso)

// 证明日期选择正确：2026-11-03 周二；11-07 周六；11-08 周日；11-09 周一。
const WEEKDAY_UTC = (iso) => new Date(iso + 'T00:00:00Z').getUTCDay()

test('日历基准日选择正确（避免测试写错星期）', () => {
  assert.equal(WEEKDAY_UTC('2026-11-03'), 2) // 周二
  assert.equal(WEEKDAY_UTC('2026-11-07'), 6) // 周六
  assert.equal(WEEKDAY_UTC('2026-11-08'), 0) // 周日
  assert.equal(WEEKDAY_UTC('2026-11-09'), 1) // 周一
  assert.equal(WEEKDAY_UTC('2026-10-01'), 4) // 国庆，周四
})

// ---------------------------------------------------------------------------
// 窗口边界（半开区间）
// ---------------------------------------------------------------------------

test('峰时窗口：UTC 小时半开区间 [start, end)', () => {
  const phase = (iso) => phaseAt(ms(iso), CFG)

  assert.equal(phase('2026-11-03T00:59:00Z').phase, 'offpeak')
  assert.deepEqual(phase('2026-11-03T01:00:00Z'), {
    phase: 'peak',
    weekend: false,
    holiday: false,
    reason: 'window',
  })
  assert.equal(phase('2026-11-03T03:59:59Z').phase, 'peak')
  assert.equal(phase('2026-11-03T04:00:00Z').phase, 'offpeak') // end 独占
  assert.equal(phase('2026-11-03T05:59:00Z').phase, 'offpeak')
  assert.equal(phase('2026-11-03T06:00:00Z').phase, 'peak')
  assert.equal(phase('2026-11-03T09:59:59Z').phase, 'peak')
  assert.equal(phase('2026-11-03T10:00:00Z').phase, 'offpeak')

  // 北京时间对照：09:00–12:00 / 14:00–18:00
  assert.equal(formatInZone(ms('2026-11-03T01:00:00Z'), 'Asia/Shanghai').time, '09:00:00')
  assert.equal(formatInZone(ms('2026-11-03T04:00:00Z'), 'Asia/Shanghai').time, '12:00:00')
  assert.equal(formatInZone(ms('2026-11-03T14:00:00Z'), 'Asia/Shanghai').time, '22:00:00')
  assert.equal(phase('2026-11-03T14:00:00Z').phase, 'offpeak')
})

test('峰时窗口：支持 end <= start 的跨午夜窗口', () => {
  const cfg = { ...builtinPeak(), windows: [{ start: 23, end: 2 }], holidays: [] }
  assert.equal(phaseAt(ms('2026-11-03T23:30:00Z'), cfg).phase, 'peak')
  assert.equal(phaseAt(ms('2026-11-04T00:00:00Z'), cfg).phase, 'peak')
  assert.equal(phaseAt(ms('2026-11-04T01:59:59Z'), cfg).phase, 'peak')
  assert.equal(phaseAt(ms('2026-11-04T02:00:00Z'), cfg).phase, 'offpeak')
  assert.equal(phaseAt(ms('2026-11-03T22:59:00Z'), cfg).phase, 'offpeak')
  assert.equal(phaseAt(ms('2026-11-03T12:00:00Z'), cfg).phase, 'offpeak')
})

// ---------------------------------------------------------------------------
// UTC / 北京 / 其它展示时区
// ---------------------------------------------------------------------------

test('UTC 窗口与北京展示时区一致（同一绝对时刻）', () => {
  // 19:00Z = 北京次日 03:00 -> 落在 01–04 UTC 窗口内
  const at = ms('2026-11-03T02:00:00Z')
  assert.equal(phaseAt(at, CFG).phase, 'peak')
  assert.equal(formatInZone(at, 'Asia/Shanghai').time, '10:00:00')
  assert.equal(formatInZone(at, 'UTC').time, '02:00:00')
  assert.equal(formatInZone(at, 'America/New_York').time, '21:00:00') // 11 月为 EST(UTC-5)

  // 展示时区只影响文本，不影响相位
  assert.equal(phaseAt(at, CFG).phase, phaseAt(at, { ...CFG, windows: DEFAULT_PEAK_WINDOWS }).phase)

  assert.deepEqual(windowTexts(CFG, 'Asia/Shanghai', at), [
    { start: '09:00', end: '12:00' },
    { start: '14:00', end: '18:00' },
  ])
  assert.deepEqual(windowTexts(CFG, 'UTC', at), [
    { start: '01:00', end: '04:00' },
    { start: '06:00', end: '10:00' },
  ])
  // 纽约 11 月 EST：01:00Z -> 前一天 20:00；按该时区当前偏移换算
  assert.deepEqual(windowTexts(CFG, 'America/New_York', at), [
    { start: '20:00', end: '23:00' },
    { start: '01:00', end: '05:00' },
  ])
})

// ---------------------------------------------------------------------------
// 周末 / 节假日 / 生效时刻
// ---------------------------------------------------------------------------

test('北京周末全天谷（周六、周日即使落在峰时窗口内）', () => {
  // 2026-11-07 周六 10:00 北京 = 02:00Z（落在 01–04 窗口内，但周末优先）
  assert.deepEqual(phaseAt(ms('2026-11-07T02:00:00Z'), CFG), {
    phase: 'offpeak',
    weekend: true,
    holiday: false,
    reason: 'weekend',
  })
  // 2026-11-08 周日 15:00 北京 = 07:00Z（落在 06–10 窗口内）
  const sunday = phaseAt(ms('2026-11-08T07:00:00Z'), CFG)
  assert.equal(sunday.phase, 'offpeak')
  assert.equal(sunday.weekend, true)
  assert.equal(sunday.reason, 'weekend')
  // 周一同一时刻恢复峰时
  assert.equal(phaseAt(ms('2026-11-09T02:00:00Z'), CFG).phase, 'peak')
})

test('调休上班的周末仍算谷（不查补班表）', () => {
  // 2026-11-14 周六 10:00 北京 = 02:00Z：无论是否调休上班，周末一律谷价
  const saturday = phaseAt(ms('2026-11-14T02:00:00Z'), CFG)
  assert.equal(saturday.phase, 'offpeak')
  assert.equal(saturday.weekend, true)
  assert.equal(saturday.reason, 'weekend')
})

test('法定节假日全天谷（北京日历日）', () => {
  // 2026-10-01（周四，国庆）10:00 北京 = 02:00Z：本来在峰时窗口内
  const holiday = phaseAt(ms('2026-10-01T02:00:00Z'), CFG)
  assert.deepEqual(holiday, { phase: 'offpeak', weekend: false, holiday: true, reason: 'holiday' })
  // 同一节日晚上（原本就非窗口）也是谷
  assert.equal(phaseAt(ms('2026-10-01T15:00:00Z'), CFG).holiday, true)
  // 节后 2026-10-08（周四）恢复峰时
  assert.equal(phaseAt(ms('2026-10-08T02:00:00Z'), CFG).phase, 'peak')
  // 2027 元旦（周五）下午 17:30 北京 = 09:30Z，仍处在峰时窗口内，但节假日应全天谷价
  const newYear = phaseAt(ms('2027-01-01T09:30:00Z'), CFG)
  assert.deepEqual(newYear, { phase: 'offpeak', weekend: false, holiday: true, reason: 'holiday' })
  // 2027-01-04（周一）假期结束，09:30Z 恢复峰时
  assert.equal(phaseAt(ms('2027-01-04T09:30:00Z'), CFG).phase, 'peak')
})

test('周末全谷价在 WEEKEND_OFFPEAK_EFFECTIVE_AT 之前不生效', () => {
  // 2026-08-15 周六 10:00 北京 = 02:00Z，但新规 2026-08-22T16:00Z 才生效 -> 仍按窗口峰时
  assert.equal(phaseAt(ms('2026-08-15T02:00:00Z'), CFG).phase, 'peak')
  // 新规生效后的周六 -> 谷
  assert.equal(phaseAt(ms('2026-08-29T02:00:00Z'), CFG).phase, 'offpeak')
})

test('effectiveAt 之前是 base（平价），不受窗口影响', () => {
  const before = phaseAt(ms('2026-07-15T02:00:00Z'), CFG)
  assert.equal(before.phase, 'base')
  assert.equal(before.reason, 'before-effective')
  assert.equal(labelOfPhase(before.phase), '平价')
  // 同一窗口内，把生效时刻改到过去 -> 峰时
  const after = phaseAt(ms('2026-07-15T02:00:00Z'), { ...CFG, effectiveAtMs: 0 })
  assert.equal(after.phase, 'peak')
  assert.equal(labelOfPhase(after.phase), '峰时')
})

test('peakEnabled:false -> 恒为 base（平价）', () => {
  const disabled = { ...CFG, peakEnabled: false }
  assert.equal(phaseAt(ms('2026-11-03T02:00:00Z'), disabled).phase, 'base')
  assert.deepEqual(nextTransition(ms('2026-11-03T02:00:00Z'), disabled), {
    nextOffPeak: null,
    nextPeak: null,
  })
})

test('labelOfPhase 中文标签', () => {
  assert.equal(labelOfPhase('peak'), '峰时')
  assert.equal(labelOfPhase('offpeak'), '谷时')
  assert.equal(labelOfPhase('base'), '平价')
  assert.equal(labelOfPhase('nonsense'), '平价')
})

// ---------------------------------------------------------------------------
// nextTransition
// ---------------------------------------------------------------------------

test('nextTransition：峰中 -> 谷界 / 谷中 -> 峰界', () => {
  // 峰中：2026-11-03 周二 10:00 北京 = 02:00Z
  const inPeak = nextTransition(ms('2026-11-03T02:00:00Z'), CFG)
  assert.deepEqual(inPeak, {
    nextOffPeak: { atMs: ms('2026-11-03T04:00:00Z') },
    nextPeak: { atMs: ms('2026-11-03T06:00:00Z') },
  })

  // 谷中：2026-11-03 12:00 北京 = 04:00Z（峰窗口刚结束）
  const inOffPeak = nextTransition(ms('2026-11-03T04:00:30Z'), CFG)
  assert.deepEqual(inOffPeak, {
    nextOffPeak: { atMs: ms('2026-11-03T10:00:00Z') },
    nextPeak: { atMs: ms('2026-11-03T06:00:00Z') },
  })

  // 周五 02:00Z 在峰 -> 下一个切换是当天 04:00Z 的谷，之后 06:00Z 还有第二个峰窗
  const fridayPeak = nextTransition(ms('2026-11-06T02:00:00Z'), CFG)
  assert.deepEqual(fridayPeak.nextOffPeak, { atMs: ms('2026-11-06T04:00:00Z') })
  assert.deepEqual(fridayPeak.nextPeak, { atMs: ms('2026-11-06T06:00:00Z') })

  // 周五窗口全部结束（18:00 北京 = 10:00Z）-> 下一个峰时要跨过整个周末
  const fridayEvening = nextTransition(ms('2026-11-06T10:00:00Z'), CFG)
  assert.deepEqual(fridayEvening.nextPeak, { atMs: ms('2026-11-09T01:00:00Z') }) // 周一 09:00 北京
  assert.deepEqual(fridayEvening.nextOffPeak, { atMs: ms('2026-11-09T04:00:00Z') })
})

test('nextTransition：base 相位下以生效时刻为第一个切换点', () => {
  const cfg = { ...CFG, effectiveAtMs: ms('2026-11-05T00:00:00Z') }
  const next = nextTransition(ms('2026-11-04T12:00:00Z'), cfg)
  assert.equal(phaseAt(ms('2026-11-04T12:00:00Z'), cfg).phase, 'base')
  // 2026-11-05T00:00Z = 北京 08:00，UTC 0 点不在窗口 -> 先进入谷时
  assert.deepEqual(next.nextOffPeak, { atMs: ms('2026-11-05T00:00:00Z') })
  assert.deepEqual(next.nextPeak, { atMs: ms('2026-11-05T01:00:00Z') })
})

// ---------------------------------------------------------------------------
// nextOffPeakStart
// ---------------------------------------------------------------------------

test('nextOffPeakStart：当前谷时/平价 -> now+60s（对齐到秒）', () => {
  const now = ms('2026-11-03T12:00:30.500Z')
  assert.equal(nextOffPeakStart(now, CFG), ms('2026-11-03T12:01:30.000Z'))
  // 对齐到秒：毫秒被抹掉
  assert.equal(nextOffPeakStart(now, CFG) % 1000, 0)
  // base（生效前）也算非峰时 -> now+60s
  assert.equal(
    nextOffPeakStart(ms('2026-07-15T02:00:00Z'), CFG),
    ms('2026-07-15T02:01:00.000Z'),
  )
})

test('nextOffPeakStart：当前峰时 -> 下一个峰->谷边界', () => {
  assert.equal(nextOffPeakStart(ms('2026-11-03T02:00:00Z'), CFG), ms('2026-11-03T04:00:00Z'))
  // 边界瞬间已在谷时（04:00 是 end 独占）-> now+60s
  assert.equal(
    nextOffPeakStart(ms('2026-11-03T04:00:00Z'), CFG),
    ms('2026-11-03T04:01:00.000Z'),
  )
})

test('nextOffPeakStart：目标恒为谷价（now+60s 会跨进峰时时顺延）', () => {
  // 北京 2026-11-04 13:59:30 = 05:59:30Z；14:00 进峰时。
  // 若直接 now+60s 会得到 14:00:30（峰时）——必须顺延到真正的下一个谷时（北京 18:00 = 10:00Z）。
  const almostPeak = ms('2026-11-04T05:59:30Z')
  assert.equal(phaseAt(almostPeak, CFG).phase, 'offpeak')
  const target = nextOffPeakStart(almostPeak, CFG)
  assert.equal(target, ms('2026-11-04T10:00:00Z'))
  assert.notEqual(target, ms('2026-11-04T06:00:30Z')) // 不是 14:00:30
  assert.equal(phaseAt(target, CFG).phase, 'offpeak')

  // 北京 13:58:30 = 05:58:30Z：now+60s 仍是谷时 -> 返回 soon（13:59:30）
  const safe = nextOffPeakStart(ms('2026-11-04T05:58:30Z'), CFG)
  assert.equal(safe, ms('2026-11-04T05:59:30Z'))
  assert.equal(phaseAt(safe, CFG).phase, 'offpeak')

  // 北京 13:59:00 = 05:59:00Z：soon = 14:00:00 整正好踩峰时起点 -> 顺延到 18:00
  assert.equal(phaseAt(ms('2026-11-04T06:00:00Z'), CFG).phase, 'peak') // 半开区间起点算峰时
  assert.equal(nextOffPeakStart(ms('2026-11-04T05:59:00Z'), CFG), ms('2026-11-04T10:00:00Z'))

  // 峰时中 -> 该峰窗口结束点（北京 12:00 = 04:00Z / 18:00 = 10:00Z）
  assert.equal(nextOffPeakStart(ms('2026-11-04T02:00:00Z'), CFG), ms('2026-11-04T04:00:00Z'))
  assert.equal(nextOffPeakStart(ms('2026-11-04T06:30:00Z'), CFG), ms('2026-11-04T10:00:00Z'))

  // base（生效前 / 无峰谷）：不返回 null，退回 soon（契约要求 when:'offpeak' 可用）
  assert.equal(
    nextOffPeakStart(ms('2026-07-15T02:00:00Z'), CFG),
    ms('2026-07-15T02:01:00.000Z'),
  )
  // base 且 soon 正好跨过生效时刻（会变成峰时）也仍退回 soon，不返回 null
  const baseCfg = { ...CFG, effectiveAtMs: ms('2026-11-03T01:00:00Z') }
  assert.equal(
    nextOffPeakStart(ms('2026-11-03T00:59:30Z'), baseCfg),
    ms('2026-11-03T01:00:30.000Z'),
  )

  // 返回值要么是谷时，要么是 base，绝不能是峰时
  for (const nowIso of [
    '2026-11-04T02:00:00Z', // 峰中
    '2026-11-04T05:58:30Z', // 距进峰 90s
    '2026-11-04T05:59:30Z', // 距进峰 30s
    '2026-11-04T05:59:59Z', // 距进峰 1s
    '2026-11-04T10:00:00Z', // 谷中
  ]) {
    const result = nextOffPeakStart(ms(nowIso), CFG)
    assert.equal(Number.isFinite(result), true, `应返回时刻：${nowIso}`)
    assert.notEqual(phaseAt(result, CFG).phase, 'peak', `目标不得是峰时：${nowIso}`)
  }
})

// ---------------------------------------------------------------------------
// 账本读取 / 缓存 / 覆盖
// ---------------------------------------------------------------------------

function failingFs() {
  return {
    statSync() {
      throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
    },
    readFileSync() {
      throw new Error('should not be called')
    },
  }
}

test('readCostMeterPeak：读不到账本 -> 回退 builtin', () => {
  const peak = readCostMeterPeak({ ledgerPath: 'no-such-ledger', fs: failingFs() })
  assert.equal(peak.source, 'builtin')
  assert.deepEqual(peak.windows, DEFAULT_PEAK_WINDOWS)
  assert.deepEqual(peak.holidays, DEFAULT_PEAK_HOLIDAYS)
  assert.equal(peak.effectiveAtMs, ms(DEFAULT_PEAK_EFFECTIVE_AT))
  assert.equal(peak.weekendEffectiveAtMs, ms(WEEKEND_OFFPEAK_EFFECTIVE_AT))
  assert.equal(peak.peakEnabled, true)
})

test('readCostMeterPeak：读取账本 config，null 节假日 = 显式无节假日', () => {
  const ledger = {
    version: 3,
    config: {
      peakEnabled: false,
      peakEffectiveAt: '2026-01-01T00:00:00Z',
      peakWindows: [{ start: 0, end: 1 }],
      peakHolidays: null,
      peakTimeZone: 'UTC',
    },
    days: {},
  }
  const fsImpl = {
    statSync: () => ({ mtimeMs: 1, size: 1 }),
    readFileSync: () => JSON.stringify(ledger),
  }
  const peak = readCostMeterPeak({ ledgerPath: 'ledger-explicit-null', fs: fsImpl })
  assert.deepEqual(peak, {
    source: 'cost-meter',
    windows: [{ start: 0, end: 1 }],
    holidays: [],
    effectiveAtMs: ms('2026-01-01T00:00:00Z'),
    weekendEffectiveAtMs: ms(WEEKEND_OFFPEAK_EFFECTIVE_AT),
    peakEnabled: false,
    peakTimeZone: 'UTC',
  })
})

test('readCostMeterPeak：字段非法 -> 对应字段回退 builtin', () => {
  const fsImpl = {
    statSync: () => ({ mtimeMs: 2, size: 2 }),
    readFileSync: () =>
      JSON.stringify({
        config: {
          peakWindows: [{ start: 1, end: 1 }], // start===end 非法
          peakHolidays: ['2026-13-40'],
          peakEffectiveAt: 'not-a-date',
        },
      }),
  }
  const peak = readCostMeterPeak({ ledgerPath: 'ledger-invalid', fs: fsImpl })
  assert.equal(peak.source, 'cost-meter')
  assert.deepEqual(peak.windows, DEFAULT_PEAK_WINDOWS)
  assert.deepEqual(peak.holidays, DEFAULT_PEAK_HOLIDAYS)
  assert.equal(peak.effectiveAtMs, ms(DEFAULT_PEAK_EFFECTIVE_AT))
})

test('readCostMeterPeak：按 mtimeMs+size 缓存，mtime 变了才重新 parse', () => {
  let mtimeMs = 1000
  let content = JSON.stringify({ config: { peakWindows: [{ start: 0, end: 1 }] } })
  let reads = 0
  const fsImpl = {
    statSync: () => ({ mtimeMs, size: content.length }),
    readFileSync: () => {
      reads += 1
      return content
    },
  }
  const ledgerPath = 'fake-ledger-cache'

  const first = readCostMeterPeak({ ledgerPath, fs: fsImpl })
  assert.deepEqual(first.windows, [{ start: 0, end: 1 }])
  assert.equal(reads, 1)

  // 同一 mtime -> 命中缓存，不再 readFile
  readCostMeterPeak({ ledgerPath, fs: fsImpl })
  readCostMeterPeak({ ledgerPath, fs: fsImpl })
  assert.equal(reads, 1)

  // mtime 变化 -> 缓存失效，重新 parse
  mtimeMs = 2000
  content = JSON.stringify({ config: { peakWindows: [{ start: 2, end: 3 }] } })
  const second = readCostMeterPeak({ ledgerPath, fs: fsImpl })
  assert.deepEqual(second.windows, [{ start: 2, end: 3 }])
  assert.equal(reads, 2)

  // 新 mtime 的缓存再次命中
  readCostMeterPeak({ ledgerPath, fs: fsImpl })
  assert.equal(reads, 2)
})

test('resolvePeakConfig：插件 config 覆盖 peakWindows / peakHolidays', () => {
  const options = { ledgerPath: 'no-such-ledger-2', fs: failingFs() }

  const base = resolvePeakConfig({}, options)
  assert.equal(base.source, 'builtin')

  const overrideWindows = resolvePeakConfig(
    { peakWindows: [{ start: 0, end: 1 }, { start: 12, end: 14 }] },
    options,
  )
  assert.equal(overrideWindows.source, 'plugin-config')
  assert.deepEqual(overrideWindows.windows, [
    { start: 0, end: 1 },
    { start: 12, end: 14 },
  ])
  assert.deepEqual(overrideWindows.holidays, DEFAULT_PEAK_HOLIDAYS)

  // 空数组不再是「显式无节假日」覆盖：回退到数据源（内置/cost-meter）
  const emptyOverride = resolvePeakConfig({ peakHolidays: [] }, options)
  assert.equal(emptyOverride.source, 'builtin')
  assert.deepEqual(emptyOverride.holidays, DEFAULT_PEAK_HOLIDAYS)
  assert.deepEqual(emptyOverride.windows, DEFAULT_PEAK_WINDOWS)

  const holidaysOverride = resolvePeakConfig({ peakHolidays: ['2027-01-01'] }, options)
  assert.equal(holidaysOverride.source, 'plugin-config')
  assert.deepEqual(holidaysOverride.holidays, ['2027-01-01'])

  // 旧版设置页留下的 peakHolidays: [] 不能压掉 cost-meter 账本里的正确节假日
  const ledgerFs = {
    statSync: () => ({ mtimeMs: 9, size: 1 }),
    readFileSync: () => JSON.stringify({ config: { peakHolidays: ['2027-01-01'] } }),
  }
  const emptyWithLedger = resolvePeakConfig({ peakHolidays: [] }, { ledgerPath: 'ledger-empty-override', fs: ledgerFs })
  assert.equal(emptyWithLedger.source, 'cost-meter')
  assert.deepEqual(emptyWithLedger.holidays, ['2027-01-01'])

  // 覆盖后的配置直接用于相位判断
  assert.equal(
    phaseAt(ms('2026-11-03T00:30:00Z'), overrideWindows).phase,
    'peak',
  )
})

// ---------------------------------------------------------------------------
// 插件 config 规整
// ---------------------------------------------------------------------------

test('normalizeConfig：timeZone / 覆盖字段校验', () => {
  // 第 6 轮起只保留 timeZone 与 peakWindows/peakHolidays 覆盖（不再有 promptPrefix）
  // 默认时区 = 系统时区（不再写死上海，CI 是 UTC）
  assert.deepEqual(normalizeConfig(undefined), {
    timeZone: systemTimeZone(),
  })
  assert.deepEqual(normalizeConfig({ timeZone: '  UTC  ' }), {
    timeZone: 'UTC',
  })
  // 非法时区回退
  assert.equal(normalizeConfig({ timeZone: 'Not/AZone' }).timeZone, systemTimeZone())
  // 合法覆盖保留；非法覆盖丢弃（回退到账本/builtin）
  assert.deepEqual(normalizeConfig({ peakWindows: [{ start: 0, end: 1 }] }).peakWindows, [
    { start: 0, end: 1 },
  ])
  assert.equal(normalizeConfig({ peakWindows: [{ start: 1, end: 1 }] }).peakWindows, undefined)
  assert.deepEqual(normalizeConfig({ peakHolidays: ['2026-10-01'] }).peakHolidays, ['2026-10-01'])
  assert.equal(normalizeConfig({ peakHolidays: null }).peakHolidays, undefined)
  assert.equal(normalizeConfig({ peakHolidays: [] }).peakHolidays, undefined)
  assert.equal(normalizeConfig({ peakHolidays: ['2026-13-01'] }).peakHolidays, undefined)
  // 未知字段（旧版的 promptPrefix / offPeakWindows）忽略
  assert.deepEqual(
    normalizeConfig({ promptPrefix: '【x】', offPeakWindows: [{ start: '00:30', end: '08:30' }] }),
    { timeZone: systemTimeZone() },
  )
})
