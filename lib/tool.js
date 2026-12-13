/**
 * lib/tool.js — agent 工具 `send_timer` 的定义与注册。
 *
 * 定位（见 DECISIONS D14）：它不是调度器，而是"给当前的发送按钮装一个定时器"——
 * 让 agent 能替用户按下那颗按钮、能查"到点到底发没发"。所有时间语义都复用
 * lib/presets.js 的 resolveFireAtMs，读写复用 lib/operations.js，与 HTTP 路由同一套行为。
 */
import { buildTimerView, eventsRead, timerClear, timerSet } from './operations.js'
import { errorMessage, fail, safeCall, textValue } from './util.js'

const TOOL_NAME = 'send_timer'

/** 注册工具；拿不到 `tools` 服务时安静跳过。 */
export function registerTool(ctx, cfg, store, events, runtime) {
  const onToolsReady = (toolsScoped) => {
    const tools = toolsScoped.get('tools')
    if (!tools || typeof tools.register !== 'function') {
      if (runtime && runtime.diagnostics) runtime.diagnostics.tool = { registered: false, error: 'tools service unavailable' }
      return undefined
    }
    const dispose = tools.register(buildToolDefinition(ctx, cfg, store, events))
    if (runtime && runtime.diagnostics) runtime.diagnostics.tool = { registered: true, error: '' }
    return () => safeCall(dispose)
  }

  if (typeof ctx.inject === 'function') {
    try {
      ctx.inject(['tools'], onToolsReady)
      return
    } catch {
      // 同 registerRoute：无 inject 的上下文落回同步路径。
    }
  }
  try {
    onToolsReady(ctx)
  } catch (error) {
    // 工具注册失败不应让插件整体加载失败，但要能被诊断看到（0.3 改过工具契约）。
    if (runtime && runtime.diagnostics) {
      runtime.diagnostics.tool = { registered: false, error: String((error && error.message) || error) }
    }
  }
}

/**
 * @param {any} ctx
 * @param {{timeZone:string, peakWindows?:Array<{start:number,end:number}>, peakHolidays?:string[]}} cfg
 * @param {ReturnType<typeof createTimerStore>} store
 * @param {ReturnType<typeof createEventLog>} events
 */
function buildToolDefinition(ctx, cfg, store, events) {
  return {
    name: TOOL_NAME,
    description:
      '给**当前会话的发送按钮**装一个定时器（send_timer）：到点由浏览器端替你按下发送。' +
      '它只保存一个 deadline，不保存消息内容、不投递、不走自动化/提醒引擎；' +
      '到点发出的是**当时输入框里的内容**，所以 DSH 页面必须开着，deadline 才可能被兑现；' +
      '到点前内容随时可改，也没有「已定时的消息」「预览」「替换」这些概念。' +
      '若用户要的是"每天/定时重复发送"，那是自动化任务的领域，不用这个工具。' +
      `时间按展示时区 ${cfg.timeZone} 解释。action=set 可传 when:"offpeak"（自动选下一个谷时）或 when:"now"（约 1 分钟后），` +
      '也可显式传 date+time 或毫秒时间戳 fireAtMs；同一会话再次 set 直接覆盖旧 deadline。' +
      'action=status 返回当前 deadline 与 nowMs；action=clear 清除。' +
      'action=log 读最近的事件日志（set/clear/report：到点发没发、按发送失败、输入框为空还是过期被取消），' +
      '排查"发了没/为什么没发"先用它，不要靠点界面。' +
      '不传 sessionId 时默认当前会话。所有失败都返回 {ok:false, code, message}，不抛错。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: {
          type: 'string',
          enum: ['status', 'set', 'clear', 'log'],
          description: 'status 查看、set 登记/覆盖、clear 清除、log 读最近事件',
        },
        when: {
          type: 'string',
          enum: ['offpeak', 'now'],
          description:
            'set 用：offpeak=自动选下一个谷时（推荐，省算力费）；now=约 1 分钟后。给了 when 则忽略 date/time/fireAtMs',
        },
        date: { type: 'string', description: 'set 用：展示时区下的日期 YYYY-MM-DD' },
        time: { type: 'string', description: 'set 用：展示时区下的时间 HH:MM 或 HH:MM:SS' },
        fireAtMs: { type: 'number', description: 'set 用：直接指定毫秒时间戳（必须 > now）' },
        limit: { type: 'number', description: 'log 用：最多返回多少条事件（默认 50，上限 200）' },
        sessionId: {
          type: 'string',
          description: '可选：目标会话 id，缺省用当前会话',
        },
      },
      required: ['action'],
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value ?? null, null, 2) }],
    },
    async execute(args, exec) {
      try {
        return runTool(args, exec, cfg, store, events)
      } catch (error) {
        // 工具不允许把异常抛回模型。
        return fail('tool_failed', errorMessage(error))
      }
    },
  }
}

function runTool(args, exec, cfg, store, events) {
  const input = args && typeof args === 'object' && !Array.isArray(args) ? args : {}
  const action = textValue(input.action)
  const execSessionId = readExecSessionId(exec)
  const sessionId = textValue(input.sessionId) || execSessionId

  if (action === 'status') {
    if (!sessionId) return fail('invalid_session', 'sessionId 必须是非空字符串')
    const nowMs = Date.now()
    return { ok: true, timer: buildTimerView(sessionId, cfg, store, nowMs), nowMs }
  }
  if (action === 'set') {
    return timerSet({ ...input, sessionId }, cfg, store, events, 'tool')
  }
  if (action === 'clear') {
    return timerClear({ sessionId }, store, events, 'tool')
  }
  if (action === 'log') {
    // 默认看**全部会话**的事件：排查"别的会话的定时为什么没发"时，只看当前会话会漏掉关键证据。
    // 显式传 sessionId 才过滤到某个会话。
    const scoped = textValue(input.sessionId)
    return eventsRead({ limit: input.limit, sessionId: scoped || undefined }, events)
  }
  return fail(
    'invalid_action',
    `action 必须是 status / set / clear / log，收到：${action || '(空)'}`,
  )
}

/** exec.agent.session.id 优先，回退 exec.agent.id。 */
function readExecSessionId(exec) {
  const agent = exec && typeof exec === 'object' ? exec.agent : undefined
  if (!agent || typeof agent !== 'object') return ''
  const sessionId =
    agent.session && typeof agent.session === 'object' ? agent.session.id ?? agent.id : agent.id
  return textValue(sessionId)
}
