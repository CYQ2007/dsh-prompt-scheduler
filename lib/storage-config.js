/**
 * lib/storage-config.js — 插件自己的配置存储（GUI 可写的那份）。
 *
 * 为什么不直接改 cordis.patch.yml：
 * 那个文件里混着**所有插件**的配置，任何手写/重排都可能把别的插件弄坏，也会丢掉注释。
 * 所以 GUI 的配置写到这里，优先级高于 patch 文件；Host 启动时合并：
 *   默认值 < cordis.patch.yml < 本文件
 *
 * 只有一小部分字段允许从 GUI 修改（见 ALLOWED_FIELDS），复杂结构（peakWindows）仍走文件。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** GUI 允许写的字段。 */
export const ALLOWED_FIELDS = ['timeZone', 'peakHolidays']

/** config.json 的默认路径：$DSH_HOME/storages/prompt-scheduler/config.json */
export function defaultConfigPath(env = process.env) {
  const home =
    env && typeof env.DSH_HOME === 'string' && env.DSH_HOME.trim()
      ? env.DSH_HOME.trim()
      : path.join(os.homedir(), '.dsh')
  return path.join(home, 'storages', 'prompt-scheduler', 'config.json')
}

/** 读存储配置；文件不存在/坏掉都返回 {}（永不抛错，绝不阻止插件启动）。 */
export function readStoredConfig(options = {}) {
  const filePath = options.filePath || defaultConfigPath()
  const fsImpl = options.fs || fs
  try {
    const parsed = JSON.parse(fsImpl.readFileSync(filePath, 'utf8'))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out = {}
    for (const key of ALLOWED_FIELDS) if (parsed[key] !== undefined) out[key] = parsed[key]
    return out
  } catch {
    return {}
  }
}

/** 原子写（先 tmp 再 rename）：中途断电不会留下半个 JSON。 */
export function writeStoredConfig(patch, options = {}) {
  const filePath = options.filePath || defaultConfigPath()
  const fsImpl = options.fs || fs
  fsImpl.mkdirSync(path.dirname(filePath), { recursive: true })
  const tmp = `${filePath}.tmp`
  fsImpl.writeFileSync(tmp, `${JSON.stringify(patch, null, 2)}\n`, 'utf8')
  fsImpl.renameSync(tmp, filePath)
  return filePath
}

/** 删掉存储配置（恢复默认）；不存在也算成功。 */
export function clearStoredConfig(options = {}) {
  const filePath = options.filePath || defaultConfigPath()
  const fsImpl = options.fs || fs
  try {
    fsImpl.unlinkSync(filePath)
  } catch (error) {
    if (!error || error.code !== 'ENOENT') throw error
  }
  return filePath
}

/**
 * 校验 GUI 提交的配置补丁。
 * @returns {{ok:true, patch:object} | {ok:false, code:string, message:string}}
 */
export function validateConfigPatch(body) {
  const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
  for (const key of Object.keys(input)) {
    if (!ALLOWED_FIELDS.includes(key)) {
      return { ok: false, code: 'unknown_field', message: `不支持在界面里修改的字段：${key}` }
    }
  }
  const patch = {}
  if (input.timeZone !== undefined) {
    const zone = String(input.timeZone).trim()
    if (!zone) return { ok: false, code: 'invalid_timezone', message: '时区不能为空' }
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: zone }).format(new Date())
    } catch {
      return { ok: false, code: 'invalid_timezone', message: '不是合法的 IANA 时区，例如 Asia/Shanghai' }
    }
    patch.timeZone = zone
  }
  if (input.peakHolidays !== undefined) {
    const list = Array.isArray(input.peakHolidays)
      ? input.peakHolidays
      : String(input.peakHolidays).split(/[\s,，]+/)
    const holidays = list.map((day) => String(day).trim()).filter(Boolean)
    for (const day of holidays) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(`${day}T00:00:00Z`))) {
        return { ok: false, code: 'invalid_holiday', message: `日期格式应为 YYYY-MM-DD：${day}` }
      }
    }
    patch.peakHolidays = holidays
  }
  if (Object.keys(patch).length === 0) {
    return { ok: false, code: 'no_fields', message: '没有可保存的字段' }
  }
  return { ok: true, patch }
}
