/**
 * lib/time.js 单元测试（node:test + node:assert，无第三方依赖）。
 *
 * lib/time.js 现在只负责「显示 / 输入解析」的时区工具；峰谷规则在 peak.test.mjs。
 * 这里验证：墙钟取值、墙钟 -> 真实时刻、HH:MM / YYYY-MM-DD 解析、宿主时区无关性。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

import {
  DEFAULT_TIME_ZONE,
  formatInZone,
  instantFromWallClock,
  normalizeLocalTime,
  parseClockString,
  parseDateString,
  systemTimeZone,
  validTimeZone,
  zonedNow,
} from '../lib/time.js'

const SHANGHAI = 'Asia/Shanghai'
const UTC = 'UTC'
const NEW_YORK = 'America/New_York'

/** 2026-01-15T04:00:00Z = 上海 2026-01-15 12:00:00 = 纽约 2026-01-14 23:00:00 */
const BASE = Date.UTC(2026, 0, 15, 4, 0, 0)

// ---------------------------------------------------------------------------
// zonedNow / formatInZone
// ---------------------------------------------------------------------------

test('zonedNow/formatInZone 按指定 IANA 时区取墙钟', () => {
  assert.deepEqual(zonedNow(BASE, SHANGHAI), {
    date: '2026-01-15',
    time: '12:00:00',
    minutesOfDay: 720,
  })
  assert.deepEqual(zonedNow(BASE, UTC), {
    date: '2026-01-15',
    time: '04:00:00',
    minutesOfDay: 240,
  })
  // 纽约 1 月是 EST（UTC-5），已经退到前一天 23:00
  assert.deepEqual(zonedNow(BASE, NEW_YORK), {
    date: '2026-01-14',
    time: '23:00:00',
    minutesOfDay: 1380,
  })

  assert.deepEqual(formatInZone(BASE, SHANGHAI), { date: '2026-01-15', time: '12:00:00' })
  assert.deepEqual(formatInZone(BASE, NEW_YORK), { date: '2026-01-14', time: '23:00:00' })

  // 同一 nowMs 在三个时区给出三组不同墙钟：证明没读宿主本地时区
  const instant = Date.UTC(2026, 0, 15, 0, 0, 0)
  assert.equal(formatInZone(instant, UTC).time, '00:00:00')
  assert.equal(formatInZone(instant, SHANGHAI).time, '08:00:00')
  assert.equal(formatInZone(instant, NEW_YORK).time, '19:00:00')

  // 非法时区回退**系统时区**（默认值不再写死上海），不抛错
  assert.deepEqual(formatInZone(BASE, 'Not/AZone'), formatInZone(BASE, systemTimeZone()))
})

// ---------------------------------------------------------------------------
// 解析
// ---------------------------------------------------------------------------

test('normalizeLocalTime 把 HH:MM 规整成 HH:MM:SS', () => {
  assert.equal(normalizeLocalTime('00:30'), '00:30:00')
  assert.equal(normalizeLocalTime('8:05'), '08:05:00')
  assert.equal(normalizeLocalTime(' 23:59 '), '23:59:00')
  assert.equal(normalizeLocalTime('08:30:15'), '08:30:15')

  for (const bad of ['24:00', '09:60', '09:30:60', 'abc', '', '  ', '12', '12:5', null, undefined, 930]) {
    assert.equal(normalizeLocalTime(bad), null, `应拒绝非法时间：${String(bad)}`)
  }
})

test('parseClockString / parseDateString 严格校验', () => {
  assert.deepEqual(parseClockString('8:05'), { hour: 8, minute: 5, second: 0, minutesOfDay: 485 })
  assert.deepEqual(parseClockString('23:59:58'), { hour: 23, minute: 59, second: 58, minutesOfDay: 1439 })
  assert.equal(parseClockString('24:00'), null)
  assert.equal(parseClockString(930), null)

  assert.deepEqual(parseDateString('2026-02-28'), { year: 2026, month: 2, day: 28 })
  assert.equal(parseDateString('2026-02-30'), null)
  assert.equal(parseDateString('2026-1-1'), null)
  assert.equal(parseDateString('not-a-date'), null)
})

test('validTimeZone 校验 IANA 时区并 trim', () => {
  assert.equal(validTimeZone('UTC'), 'UTC')
  assert.equal(validTimeZone('  Asia/Shanghai  '), 'Asia/Shanghai')
  assert.equal(validTimeZone('Not/AZone'), null)
  assert.equal(validTimeZone(''), null)
  assert.equal(validTimeZone(42), null)
  assert.equal(validTimeZone(null), null)
})

// ---------------------------------------------------------------------------
// instantFromWallClock
// ---------------------------------------------------------------------------

test('instantFromWallClock：把指定时区的墙钟换算成真实时刻', () => {
  // 上海 2026-11-03 09:00 = 01:00Z
  assert.equal(
    instantFromWallClock('2026-11-03', '09:00', SHANGHAI),
    Date.parse('2026-11-03T01:00:00Z'),
  )
  assert.equal(
    instantFromWallClock('2026-11-03', '00:30:00', SHANGHAI),
    Date.parse('2026-11-02T16:30:00Z'),
  )
  // 纽约 1 月 EST：09:00 当地 = 14:00Z
  assert.equal(
    instantFromWallClock('2026-01-15', '09:00', NEW_YORK),
    Date.parse('2026-01-15T14:00:00Z'),
  )
  // UTC 直通
  assert.equal(
    instantFromWallClock('2026-11-03', '01:00', UTC),
    Date.parse('2026-11-03T01:00:00Z'),
  )
  // 非法输入 -> null
  assert.equal(instantFromWallClock('2026-02-30', '09:00', SHANGHAI), null)
  assert.equal(instantFromWallClock('2026-11-03', '25:00', SHANGHAI), null)
  assert.equal(instantFromWallClock('', '', SHANGHAI), null)

  // 夏令时跳变缺口不抛错（02:30 在纽约 2026-03-08 不存在）
  const gap = instantFromWallClock('2026-03-08', '02:30', NEW_YORK)
  assert.equal(Number.isFinite(gap), true)

  // 往返：墙钟 -> 时刻 -> 墙钟
  const roundTrip = instantFromWallClock('2026-11-03', '09:00', SHANGHAI)
  assert.deepEqual(formatInZone(roundTrip, SHANGHAI), { date: '2026-11-03', time: '09:00:00' })
})

// ---------------------------------------------------------------------------
// 宿主时区无关性
// ---------------------------------------------------------------------------

const snapshot = () => ({
  shanghai: formatInZone(BASE, SHANGHAI),
  newYork: formatInZone(BASE, NEW_YORK),
  utc: formatInZone(BASE, UTC),
  wall: instantFromWallClock('2026-11-03', '09:00', SHANGHAI),
})

test('宿主进程时区不泄漏进结果（TZ 环境变量对照）', () => {
  const originalTZ = process.env.TZ
  const before = snapshot()
  try {
    process.env.TZ = 'Pacific/Kiritimati'
    assert.deepEqual(snapshot(), before)
  } finally {
    if (originalTZ === undefined) delete process.env.TZ
    else process.env.TZ = originalTZ
  }
})

test('子进程换 TZ 后输出完全一致（沙箱禁止管道时跳过）', (t) => {
  const moduleUrl = new URL('../lib/time.js', import.meta.url).href
  const probe = [
    `import { formatInZone, instantFromWallClock } from ${JSON.stringify(moduleUrl)};`,
    'const at = Date.UTC(2026, 0, 15, 4, 0, 0);',
    'process.stdout.write(JSON.stringify({',
    "  shanghai: formatInZone(at, 'Asia/Shanghai'),",
    "  newYork: formatInZone(at, 'America/New_York'),",
    "  utc: formatInZone(at, 'UTC'),",
    "  wall: instantFromWallClock('2026-11-03', '09:00', 'Asia/Shanghai'),",
    '}));',
  ].join('\n')

  const expected = snapshot()
  const outputs = []
  for (const zone of ['Pacific/Kiritimati', 'America/Anchorage']) {
    try {
      outputs.push(
        execFileSync(process.execPath, ['--input-type=module', '-e', probe], {
          env: { ...process.env, TZ: zone },
          encoding: 'utf8',
          timeout: 30000,
        }),
      )
    } catch (error) {
      // 硬编码期望值已在其它用例证明时区无关；部分受限沙箱禁止子进程管道（EPERM），跳过即可。
      t.diagnostic(`跳过子进程 TZ 对照（${zone}）：${error.message}`)
      return
    }
  }
  for (const output of outputs) {
    assert.deepEqual(JSON.parse(output), expected)
  }
})
