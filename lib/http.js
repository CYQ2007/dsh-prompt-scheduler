/**
 * lib/http.js — 本插件 HTTP 路由的传输层：前缀、CSRF 头、请求体读取、子路径解析、响应写出。
 *
 * 只处理"协议"这一层，不认识任何业务字段；业务在 lib/operations.js + lib/routes.js。
 * 安全面：只接受 POST、必须带自定义头（挡跨站简单请求）、请求体上限 256 KiB、只由本机 webServer 调用。
 */
import { withStatus } from './util.js'

export const ROUTE_PREFIX = '/__dsh-prompt-scheduler'
export const CSRF_HEADER = 'x-dsh-prompt-scheduler'
export const CSRF_VALUE = '1'
export const MAX_BODY_BYTES = 256 * 1024

/**
 * 读取并解析 JSON 请求体，上限 256 KiB。
 * 解析失败 / 超限都以带 status 的 Error 拒绝，由 handleRoute 映射成 400/413。
 */
export function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    if (!req || typeof req.on !== 'function') {
      resolve({})
      return
    }
    const chunks = []
    let size = 0
    let settled = false
    const settle = (fn, value) => {
      if (settled) return
      settled = true
      fn(value)
    }

    req.on('data', (chunk) => {
      if (settled) return
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += buffer.length
      if (size > MAX_BODY_BYTES) {
        // 超限：丢掉已累积的块，并把剩余数据 drain 掉再拒绝。
        // 不 drain 的话发送端可能一直等到超时，响应也送不回去。
        chunks.length = 0
        try {
          req.resume()
        } catch {
          /* socket already gone */
        }
        settle(reject, withStatus(new Error('请求体超过 256 KiB 上限'), 413))
        return
      }
      chunks.push(buffer)
    })
    req.on('end', () => {
      if (settled) return
      const text = Buffer.concat(chunks).toString('utf8').trim()
      if (!text) {
        settle(resolve, {})
        return
      }
      try {
        settle(resolve, JSON.parse(text))
      } catch {
        settle(reject, withStatus(new Error('请求体不是合法 JSON'), 400))
      }
    })
    req.on('error', (error) => settle(reject, error))
  })
}

/** 只接受 x-dsh-prompt-scheduler: 1（node 已把头部名小写化，这里再兼容一手大小写）。 */
export function hasCsrfHeader(req) {
  const headers = req?.headers ?? {}
  const raw = headers[CSRF_HEADER] ?? headers['X-DSH-Prompt-Scheduler']
  const values = Array.isArray(raw) ? raw : [raw]
  return values.some((value) => String(value ?? '').trim() === CSRF_VALUE)
}

/** 从 req.url 提取本插件前缀之后的子路径，去掉查询串与尾部斜杠。 */
export function readSubPath(reqUrl) {
  const raw = typeof reqUrl === 'string' && reqUrl ? reqUrl : '/'
  let pathname
  try {
    pathname = new URL(raw, 'http://dsh.local').pathname
  } catch {
    pathname = raw.split('?')[0]
  }
  let subPath = pathname
  if (subPath.startsWith(ROUTE_PREFIX)) subPath = subPath.slice(ROUTE_PREFIX.length)
  if (!subPath.startsWith('/')) subPath = `/${subPath}`
  if (subPath.length > 1) subPath = subPath.replace(/\/+$/, '')
  return subPath || '/'
}

/** 写 JSON 响应；连接已关闭 / 已写过时静默放弃（不让响应阶段抛错）。 */
export function sendJson(res, status, payload) {
  if (!res) return
  try {
    if (res.writableEnded || res.headersSent) return
    const body = Buffer.from(JSON.stringify(payload), 'utf8')
    const headers = {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Length': String(body.length),
    }
    res.writeHead(status, headers)
    res.end(body)
  } catch {
    // 响应阶段不再抛错：连接可能已被对端关闭。
    try {
      res.end?.()
    } catch {
      /* ignore */
    }
  }
}
