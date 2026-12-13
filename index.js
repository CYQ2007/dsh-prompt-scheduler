/**
 * prompt-scheduler — Host 侧入口（只做装配，业务在 lib/）。
 *
 * 语义：定时的是「按下发送」这个动作，不是一条消息快照。
 * - Host 只存每个会话的一个截止时间（deadline），不保存内容、不投递、不碰 sessionController；
 * - 到点由浏览器端用**当时输入框里的内容**执行发送（composer 在页面里，Host 点不了）；
 * - 因此 DSH 页面必须开着，deadline 才可能被兑现。
 *
 * 分层（见 docs/ARCHITECTURE.md）：
 *   lib/http.js       传输层：前缀、CSRF、请求体、响应
 *   lib/presets.js    计算层：峰谷快照、任意时刻相位、时间选择解析
 *   lib/operations.js 业务层：deadline 读写、事件记录（HTTP 与工具共用）
 *   lib/routes.js     路由层：子路径 → 业务操作 → JSON
 *   lib/tool.js       agent 工具 send_timer
 *   lib/util.js       失败表达、脱敏、清理
 */
import { normalizeConfig } from './lib/peak.js'
import { createTimerStore, defaultTimerPath } from './lib/deadline.js'
import { createEventLog } from './lib/events.js'
import { defaultConfigPath, readStoredConfig } from './lib/storage-config.js'
import { registerRoute } from './lib/routes.js'
import { registerTool } from './lib/tool.js'
import { createLogger } from './lib/util.js'

/**
 * 无硬依赖：webServer / tools 都在用到的那一刻按需解析，缺失时优雅降级。
 * 不依赖 sessionController / schedule / reminder —— 本插件只写一个时间点。
 */
export const inject = []

/**
 * @param {any} ctx Cordis 插件上下文
 * @param {unknown} config cordis.patch.yml 里该插件的 config（普通对象）
 */
export function apply(ctx, config) {
  const rawConfig = config && typeof config === 'object' && !Array.isArray(config) ? config : {}
  // 默认值 < cordis.patch.yml < 设置页写入的 config.json
  const baseConfig = normalizeConfig(rawConfig)
  const cfg = normalizeConfig(Object.assign({}, rawConfig, readStoredConfig()))
  const runtime = { cfg, base: baseConfig, configPath: defaultConfigPath(), diagnostics: { tool: null } }
  const logger = createLogger()
  const store = createTimerStore({ filePath: defaultTimerPath(), logger })
  // 事件日志是旁路：写失败只 warn，从不让它影响定时与发送。
  const events = createEventLog({ logger })
  // 激活时只读盘（没有计时器、没有投递）。
  try {
    store.load()
  } catch (error) {
    logger.warn?.('读取 timer.json 失败（继续以空状态运行）', error)
  }

  registerRoute(ctx, cfg, store, events, runtime)
  registerTool(ctx, cfg, store, events, runtime)
}
