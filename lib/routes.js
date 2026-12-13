/**
 * lib/routes.js — webServer 前缀路由的注册与分发。
 *
 * 这一层只做协议映射：方法/CSRF → 请求体 → 子路径 → 业务操作 → JSON 响应。
 * 任何异常都收敛成 JSON，绝不向 webServer 抛。
 */
import {
  CSRF_HEADER,
  CSRF_VALUE,
  ROUTE_PREFIX,
  hasCsrfHeader,
  readJsonBody,
  readSubPath,
  sendJson,
} from './http.js'
import { configRead, configReset, configSet, diagnosticsRead } from './operations.js'
import { buildSnapshot } from './presets.js'
import { eventsRead, timerClear, timerRead, timerReport, timerSet } from './operations.js'
import { errorMessage, fail, safeCall } from './util.js'

/**
 * 注册前缀路由。webServer 用 `ctx.inject(['webServer'], ...)` 惰性获取；
 * 拿不到就安静地不注册（Host-only 环境或测试上下文）。
 */
export function registerRoute(ctx, cfg, store, events, runtime) {
  /** @param {any} webScoped 已拿到 webServer 的派生上下文 */
  const onWebServerReady = (webScoped) => {
    const server = webScoped.get('webServer')
    if (!server || typeof server.register !== 'function') return undefined
    // (kind, path) 重复注册会抛错，因此这里只注册一次。
    const dispose = server.register({
      kind: 'prefix',
      path: ROUTE_PREFIX,
      handler: (req, res) => handleRoute(req, res, cfg, store, events, runtime),
    })
    return () => safeCall(dispose)
  }

  if (typeof ctx.inject === 'function') {
    // inject 回调返回的清理函数会随作用域一起释放。
    try {
      ctx.inject(['webServer'], onWebServerReady)
      return
    } catch {
      // 极端情况下（测试上下文 / 已销毁的 ctx）落回同步路径。
    }
  }
  try {
    onWebServerReady(ctx)
  } catch {
    // 路由注册失败不应让插件整体加载失败。
  }
}

/**
 * 路由总入口。任何异常都收敛成 JSON，不向 webServer 抛。
 * @param {any} req node IncomingMessage
 * @param {any} res node ServerResponse
 * @param {{timeZone:string, peakWindows?:Array<{start:number,end:number}>, peakHolidays?:string[]}} cfg
 * @param {ReturnType<typeof createTimerStore>} store
 * @param {ReturnType<typeof createEventLog>} events
 */
async function handleRoute(req, res, cfg, store, events, runtime) {
  try {
    if (String(req?.method ?? '').toUpperCase() !== 'POST') {
      return sendJson(res, 405, fail('method_not_allowed', '仅支持 POST 请求'))
    }
    if (!hasCsrfHeader(req)) {
      return sendJson(res, 403, fail('forbidden', `缺少请求头 ${CSRF_HEADER}: ${CSRF_VALUE}`))
    }

    let body
    try {
      body = await readJsonBody(req)
    } catch (error) {
      const tooLarge = error && error.status === 413
      return sendJson(
        res,
        tooLarge ? 413 : 400,
        fail(tooLarge ? 'payload_too_large' : 'invalid_json', errorMessage(error)),
      )
    }

    const nowMs = Date.now()
    const subPath = readSubPath(req?.url)
    switch (subPath) {
      case '/snapshot':
        // v0.6.0：/presets 与 /phase 合并到这里（带 date/time/at 时多一个 target）。
        return sendJson(res, 200, buildSnapshot(body, cfg, nowMs))
      case '/timer':
        return sendJson(res, 200, timerRead(body, cfg, store))
      case '/timer/set':
        return sendJson(res, 200, timerSet(body, cfg, store, events, 'http'))
      case '/timer/clear':
        return sendJson(res, 200, timerClear(body, store, events, 'http'))
      case '/timer/report':
        return sendJson(res, 200, timerReport(body, events))
      case '/events':
        return sendJson(res, 200, eventsRead(body, events))
      case '/diagnostics':
        return sendJson(res, 200, diagnosticsRead(process.env, runtime))
      case '/settings/config':
        return sendJson(res, 200, configRead(runtime))
      case '/settings/config/set':
        return sendJson(res, 200, configSet(body, runtime))
      case '/settings/config/reset':
        return sendJson(res, 200, configReset(runtime))
      case '/presets':
      case '/phase':
      case '/config':
        // 旧路径明确报错，不静默兜底：静默兼容会让"以为已经删掉"变成永久的双份维护。
        return sendJson(
          res,
          410,
          fail('gone', `${subPath} 已在 0.6.0 合并进 /snapshot（带 date/time 或 at 取 target）`),
        )
      default:
        return sendJson(res, 404, fail('unknown_subpath', `未知子路径：${subPath}`))
    }
  } catch (error) {
    return sendJson(res, 500, fail('internal_error', errorMessage(error)))
  }
}
