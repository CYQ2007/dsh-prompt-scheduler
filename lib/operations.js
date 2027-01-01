/**
 * lib/operations.js — 业务操作层：读写 deadline、记录事件。HTTP 路由与 agent 工具共用这一层，
 * 因此"HTTP 与工具行为一致"是结构保证，不靠两边各自抄一遍。
 *
 * 约定：Host 只存一个时间点，绝不发送、绝不碰消息内容。
 */
import { phaseAt, resolvePeakConfig } from './peak.js'
import { formatInZone, systemTimeZone } from './time.js'
import { describeSelector, resolveFireAtMs } from './presets.js'
import { fail, textValue } from './util.js'
import os from 'node:os'
import path from 'node:path'
import { readFileSync } from 'node:fs'
import { defaultEventsPath } from './events.js'
import { defaultTimerPath } from './deadline.js'
import { normalizeConfig } from './peak.js'
import { clearStoredConfig, readStoredConfig, validateConfigPatch, writeStoredConfig } from './storage-config.js'

/** 客户端回报的「到点结局」白名单：只有这些值会被记录。 */
export const REPORT_OUTCOMES = new Set([
  'sent',
  'press-failed',
  'skipped-empty',
  'skipped-overdue',
  'claimed-elsewhere',
  'skipped-inactive',
])

/**
 * timer 对外的展示视图：
 * { fireAtMs, fireAtLocal, phase, createdAtMs, overdueMs }
 * overdueMs = now - fireAtMs（未来为负）。Host 不清、不触发。
 */
export function buildTimerView(sessionId, cfg, store, nowMs) {
  const entry = store.readTimer(sessionId)
  if (!entry) return null
  return {
    fireAtMs: entry.fireAtMs,
    fireAtLocal: formatInZone(entry.fireAtMs, cfg.timeZone),
    phase: phaseAt(entry.fireAtMs, resolvePeakConfig(cfg)).phase,
    createdAtMs: entry.createdAtMs,
    overdueMs: nowMs - entry.fireAtMs,
  }
}

/**
 * 其他会话还挂着的定时（全部，按到点时间升序）。
 *
 * 浏览器端负责到点执行并把结局回报给 Host；它必须能看到所有还挂着的 deadline，
 * 不能因为当前会话之外只拿了前 5 条就漏掉更晚的会话。以前的 5 条上限只是给卡片提示用的，
 * 现在这份列表是跨会话调度器的输入。
 */
function otherTimersView(sessionId, cfg, store, nowMs) {
  const all = store.readAll ? store.readAll() : {}
  return Object.keys(all)
    .filter((key) => key !== sessionId)
    .map((key) => {
      const entry = all[key]
      let view = null
      try {
        view = buildTimerView(key, cfg, store, nowMs)
      } catch {
        view = null
      }
      return view ? Object.assign({ sessionId: key }, view) : null
    })
    .filter(Boolean)
    .sort((a, b) => a.fireAtMs - b.fireAtMs)
}

/** 读该会话的 deadline（没有就是 null）。 */
export function timerRead(body, cfg, store) {
  const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
  const sessionId = textValue(input.sessionId)
  if (!sessionId) return fail('invalid_session', 'sessionId 必须是非空字符串')
  const nowMs = Date.now()
  return {
    ok: true,
    timer: buildTimerView(sessionId, cfg, store, nowMs),
    nowMs,
    otherTimers: otherTimersView(sessionId, cfg, store, nowMs),
  }
}

/**
 * 写该会话的 deadline（直接覆盖，没有「已有一条要 replace」的概念）。
 * 请求：{ sessionId, when?:'offpeak'|'now', date?, time?, at?, fireAtMs? }
 */
export function timerSet(body, cfg, store, events, source) {
  const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
  const sessionId = textValue(input.sessionId)
  if (!sessionId) return fail('invalid_session', 'sessionId 必须是非空字符串')

  const nowMs = Date.now()
  const resolved = resolveFireAtMs(input, nowMs, cfg)
  if (!resolved.ok) {
    events?.record('set-failed', { sessionId, source, code: resolved.code, message: resolved.message })
    return resolved
  }
  if (!(resolved.fireAtMs > nowMs)) {
    events?.record('set-failed', { sessionId, source, code: 'not_future', fireAtMs: resolved.fireAtMs })
    return fail('not_future', '定时时间必须在将来')
  }

  const written = store.writeTimer(sessionId, resolved.fireAtMs)
  if (!written) {
    events?.record('set-failed', { sessionId, source, code: 'write_failed', fireAtMs: resolved.fireAtMs })
    return fail('write_failed', '写入 timer 失败')
  }
  const view = buildTimerView(sessionId, cfg, store, nowMs)
  events?.record('set', {
    sessionId,
    source,
    fireAtMs: resolved.fireAtMs,
    by: describeSelector(input),
    phase: view?.phase,
    leadSeconds: Math.round((resolved.fireAtMs - nowMs) / 1000),
  })
  return { ok: true, timer: view }
}

/**
 * 清掉该会话的 deadline；没有则 cleared:false。
 * 请求可带 reason（如 'manual-send'：用户提前自己发了，定时作废），只进事件日志，不影响行为。
 */
export function timerClear(body, store, events, source) {
  const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
  const sessionId = textValue(input.sessionId)
  if (!sessionId) return fail('invalid_session', 'sessionId 必须是非空字符串')
  const reason = textValue(input.reason)
  const cleared = store.clearTimer(sessionId)
  events?.record('clear', { sessionId, source, cleared, reason })
  return { ok: true, cleared, ...(reason ? { reason } : {}) }
}

/**
 * 浏览器端到点后回报结局（这是"发没发、为什么没发"的唯一直接证据）。
 * 请求：{ sessionId, outcome, fireAtMs?, latencyMs?, detail?, method? }
 * 不做副作用、不碰 timer.json —— 只写一行事件日志。
 */
export function timerReport(body, events) {
  const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
  const sessionId = textValue(input.sessionId)
  if (!sessionId) return fail('invalid_session', 'sessionId 必须是非空字符串')
  const outcome = textValue(input.outcome)
  if (!REPORT_OUTCOMES.has(outcome)) {
    return fail('invalid_outcome', `outcome 必须是 ${[...REPORT_OUTCOMES].join(' / ')}，收到：${outcome || '(空)'}`)
  }
  const fireAtMs = Number.isFinite(input.fireAtMs) ? input.fireAtMs : undefined
  const latencyMs = Number.isFinite(input.latencyMs) ? input.latencyMs : undefined
  const recorded = events?.record('report', {
    sessionId,
    outcome,
    fireAtMs,
    latencyMs,
    method: textValue(input.method),
    detail: textValue(input.detail),
  })
  return { ok: true, recorded: recorded !== false, outcome }
}

/** 读最近的事件（给工具与人工排查用）。请求：{ limit?, sessionId? } */
export function eventsRead(body, events) {
  const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
  const limit = Number.isFinite(input.limit) ? input.limit : 50
  const sessionId = textValue(input.sessionId)
  const list = events?.read({ limit, sessionId }) ?? []
  return { ok: true, count: list.length, events: list, filePath: events?.filePath ?? '' }
}

/**
 * 只读诊断信息：给 dsh 设置页的「定时发送」小节用。
 * 返回插件版本、DSH_HOME、日志/定时文件路径，以及配置文件模板路径。
 * 不读消息内容、不返回事件正文（事件由 /events 提供，支持 limit）。
 */
export function diagnosticsRead(env = process.env, runtime) {
  const home =
    env && typeof env.DSH_HOME === 'string' && env.DSH_HOME.trim()
      ? env.DSH_HOME.trim()
      : path.join(os.homedir(), '.dsh')
  let version = 'unknown'
  try {
    version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
  } catch {
    version = 'unknown'
  }
  return {
    ok: true,
    version,
    dshHome: home,
    logPath: defaultEventsPath(env),
    timerPath: defaultTimerPath(env),
    configPattern: path.join(home, 'profiles', '<profile>', 'cordis.patch.yml'),
    tool: runtime && runtime.diagnostics ? runtime.diagnostics.tool : null,
  }
}

/** 当前生效配置（只暴露可编辑的两项 + 默认值，供设置页显示）。 */
export function configRead(runtime) {
  const stored = readStoredConfig({ filePath: runtime.configPath })
  const effective = resolvePeakConfig(runtime.cfg)
  const defaults = resolvePeakConfig(runtime.base)
  return {
    ok: true,
    config: {
      timeZone: runtime.cfg.timeZone,
      peakHolidays: effective.holidays,
    },
    overrides: {
      timeZone: typeof stored.timeZone === 'string' ? stored.timeZone : null,
      // 空数组是旧版设置页留下的无效覆盖，等同「没有覆盖」。
      peakHolidays: Array.isArray(stored.peakHolidays) && stored.peakHolidays.length > 0
        ? stored.peakHolidays
        : null,
    },
    systemTimeZone: systemTimeZone(),
    defaults: {
      timeZone: runtime.base.timeZone,
      peakHolidays: defaults.holidays,
    },
    configPath: runtime.configPath,
    editable: ['timeZone', 'peakHolidays'],
  }
}

/** 保存 GUI 配置：校验 → 写 config.json → 立即生效（不改 cordis.patch.yml）。 */
export function configSet(body, runtime) {
  const check = validateConfigPatch(body)
  if (!check.ok) return fail(check.code, check.message)
  const stored = readStoredConfig({ filePath: runtime.configPath })
  const nextStored = Object.assign({}, stored, check.patch)
  if (Array.isArray(check.patch.peakHolidays)) {
    const baseHolidays = resolvePeakConfig(runtime.base).holidays
    const submitted = [...new Set(check.patch.peakHolidays)].sort()
    const base = [...new Set(baseHolidays)].sort()
    const sameAsBase = submitted.length === base.length && submitted.every((day, index) => day === base[index])
    // 清空，或原样保存当前生效列表：都不写覆盖，继续跟随 cost-meter / 内置。
    if (submitted.length === 0 || sameAsBase) delete nextStored.peakHolidays
    else nextStored.peakHolidays = check.patch.peakHolidays
  }
  writeStoredConfig(nextStored, { filePath: runtime.configPath })
  replaceRuntimeConfig(runtime, normalizeConfig(Object.assign({}, runtime.base, nextStored)))
  return configRead(runtime)
}

/** 恢复默认：删掉 config.json，回到 cordis.patch.yml + 内置默认。 */
export function configReset(runtime) {
  clearStoredConfig({ filePath: runtime.configPath })
  replaceRuntimeConfig(runtime, normalizeConfig(runtime.base))
  return configRead(runtime)
}

/** 原地替换运行配置（保持 registerRoute/registerTool 持有的 cfg 引用有效，并清掉已移除的覆盖键）。 */
function replaceRuntimeConfig(runtime, next) {
  for (const key of Object.keys(runtime.cfg)) delete runtime.cfg[key]
  Object.assign(runtime.cfg, next)
}
