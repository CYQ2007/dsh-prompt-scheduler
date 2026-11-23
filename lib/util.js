/**
 * lib/util.js — 与本插件业务无关的小工具。
 *
 * 统一返回形状 `{ok:false, code, message}`：HTTP 路由与 agent 工具共用同一套失败表达，
 * 客户端只需要认 `ok` 和 `code`。
 */

/** 构造失败结果（永远不抛错）。 */
export function fail(code, message) {
  return { ok: false, code: String(code || 'error'), message: String(message || '') }
}

/** 从任意抛出物里取一段可读文本。 */
export function errorMessage(error) {
  if (error instanceof Error) return error.message
  if (error && typeof error === 'object' && typeof error.message === 'string') return error.message
  return String(error ?? '未知错误')
}

/** 给 Error 挂上 HTTP 状态码（供 handleRoute 映射 400/413）。 */
export function withStatus(error, status) {
  error.status = status
  return error
}

/** 只取"非空字符串并 trim"，其余一律空串。 */
export function textValue(value) {
  return typeof value === 'string' ? value.trim() : ''
}

/** 'YYYY-MM-DD' 且日期真实存在（不接受 2026-02-30）。 */
export function normalizeDateString(value) {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed)
  if (!match) return ''
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const check = new Date(Date.UTC(year, month - 1, day))
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return ''
  }
  return trimmed
}

/** 清理阶段的"尽力调用"：吞掉同步异常与 rejected promise。 */
export function safeCall(fn) {
  if (typeof fn !== 'function') return
  try {
    const result = fn()
    if (result && typeof result.then === 'function') result.then(undefined, () => {})
  } catch {
    // 清理阶段吞掉异常，避免影响插件卸载。
  }
}

/**
 * Host 侧日志。console 在某些宿主里可能被替换或不可用，所以每次调用都包一层。
 * 只提供 warn：这个插件没有需要"播报"的正常流程。
 */
export function createLogger() {
  return {
    warn: (...args) => {
      try {
        console.warn('[prompt-scheduler]', ...args)
      } catch {
        /* ignore */
      }
    },
  }
}
