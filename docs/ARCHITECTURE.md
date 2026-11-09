# 架构（ARCHITECTURE）

这份文档解释插件为什么这样写、数据怎么流、改动时该动哪一层。用户文档见 [README.md](../README.md)。

## 一句话

提示词始终在输入框里；浏览器端只负责把「这条内容 + 什么时候发」交给 Host。Host 自己计时，到点通过
**普通的 prompt 投放路径**把这条消息作为用户消息送进同一个会话，开一轮正常对话。

## 分层

```
┌──────────────────────── 浏览器（client.js） ─────────────────────────┐
│ conversation.input.right  发送按钮旁的小时钟（28×28，宿主工具行样式）  │
│   └─ 捕获：sessionId、composer 草稿（useInput 选择器）、按钮矩形       │
│ shell.overlay             贴着按钮的小卡片（无蒙版、不抢焦点）          │
│   ├─ 未设定：谷时 / 自定义 + 「设定定时」                             │
│   └─ 已设定：目标时间 + 内容预览 + 「替换定时 / 取消定时」              │
│ 手动发送护栏（document 捕获阶段）：已设定时拦截点击发送/回车 → 小确认   │
│ 数据来源：只调本插件 Host 路由（fetch 同源 + 自定义 CSRF 头）          │
└───────────────────────────────┬─────────────────────────────────────┘
                                │ POST /__dsh-prompt-scheduler/{presets,phase,status,create,cancel}
┌───────────────────────────────▼─────────────────────────────────────┐
│ Host（index.js + lib/*.js）                                          │
│  ├─ lib/peak.js       峰谷规则：cost-meter 账本（可选）→ 内置官方规则   │
│  ├─ lib/time.js       展示时区工具（Intl 墙钟 ↔ 时刻）                 │
│  ├─ lib/tasks.js      单条任务落盘（原子写，$DSH_HOME/storages/…）     │
│  ├─ lib/scheduler.js  内存计时器、投递、重试、错过补发                  │
│  ├─ HTTP 路由         单条限制、replace、错误码                        │
│  └─ agent 工具        prompt_schedule（status / create / cancel）      │
└───────────────────────────────┬─────────────────────────────────────┘
                                │ 到点：sessionController.prompt({mode:'queue', content:[{type:'text',…}]})
┌───────────────────────────────▼─────────────────────────────────────┐
│ dsh 普通会话通道：admit 用户消息 → 唤醒 agent → 正常一轮              │
│ （不经过提醒/自动化任务引擎，没有任何 [SCHEDULE REMINDER] framing）     │
└─────────────────────────────────────────────────────────────────────┘
```

## 关键设计决定

### 1. 到点必须「像手动发送」，所以不用提醒引擎

dsh 自带的提醒引擎会投递一条带 `[SCHEDULE REMINDER]` 外框的消息，并在自动化任务页留记录。用户要的是
「这条消息就当我按时按了发送」：正常的用户消息、正常的回合、不产生自动化任务记录。因此 Host 自己持有
计时器，到点调用 `sessionController.prompt({ mode: 'queue', content: [{ type: 'text', text }] })`——
这正是 Web 端发送按钮最终走的同一个入口。

代价：插件需要自己负责持久化、重启续计时、补发窗口与失败重试（见 `lib/scheduler.js`）。

### 2. 单条模型（一人一条）

下一条提示词依赖上一条的回复，所以不存在"提前写好几条排队"的合理场景；多条同时到点只会互相干扰。
UI 只有两种形态：**未设定** 与 **已设定**（替换/取消）；Host 端是硬约束：已有任务时 `/create` 返回
`already_scheduled`，替换走 `replace: true`。

### 3. 小窗口而不是模态

需求是「点一下出现一个小窗口、不抢焦点、没有灰色蒙版」：卡片定位在按钮上方（空间不够时在下方），
尺寸 320px 以内，只用 `--dsw-*` 变量与 0.5px 边框；不自动聚焦任何控件，点击外部/按 Esc 关闭，
输入框里的草稿永远不清空（设定只是登记，不是消费草稿）。

### 4. 手动发送护栏

已设定时，用户若又按发送/回车，会先弹一个确认（避免同一条发两次）。实现方式：

- 从本插件自己的按钮向上找到 composer 容器，再在其中定位发送按钮；
- 在 document 捕获阶段拦 `click`（发送按钮）与 `keydown`（Enter，无修饰键、非输入法组合中）；
- 确认后先 `POST /cancel` 清掉任务，再用一个 400ms 的 bypass 标记重放这次点击（等价于正常发送）。

失败即放行：找不到 composer/发送按钮时不做任何拦截，宁可少拦也不卡住发送。

### 5. 峰谷判定只有一处

所有"什么时间算谷价"的判断在 `lib/peak.js`；浏览器端不复制规则，只展示 Host 给出的
`phaseNow / nextOffPeak / phase`。规则数据优先读 cost-meter 账本（用户在那边改窗口会自动跟随），
读不到就用内置的 DeepSeek 官方常数——因此**不装 cost-meter 也能独立工作**，它只是一个可选增强。

窗口是 UTC 小时半开区间，周末/节假日按北京日历优先判谷。「谷时」模式找的是下一个非峰时时刻；
如果 `now + 60s` 会跨进峰时，就顺延到峰段结束（13:59 → 18:00），这条不变量有专门测试。

### 6. 落盘与恢复

单条任务存在 `$DSH_HOME/storages/prompt-scheduler/tasks.json`（version 1，key = sessionId）。写入用
同目录 `.tmp` + rename 原子替换；插件激活时读盘并为每条任务装计时器；已到点且在宽限（默认 24h）内的
任务在 2 秒后补发，超期记 `missed` 不发送。卸载时清掉全部计时器。

## HTTP 契约（摘要）

完整字段见 [README.md](../README.md) 的「内部 HTTP 接口」。要点：

- 前缀路由 `/__dsh-prompt-scheduler`，只接受 `POST`；要求头 `x-dsh-prompt-scheduler: 1`（跨源请求会触发
  预检，而路由不应答预检 → 天然 CSRF 门）。
- 业务失败 `HTTP 200 + {ok:false, code, message}`，协议错误才用 4xx／405。
- 错误码：`invalid_session` / `invalid_prompt` / `invalid_time` / `not_future` /
  `already_scheduled` / `session_unavailable` / `unknown_subpath`。

## 可测性

- `lib/time.js`、`lib/peak.js`、`lib/tasks.js` 的解析是纯函数，`node:test` 直接测。
- `lib/scheduler.js` 的时钟、计时器、UUID 可注入；`test/host-smoke.mjs` 用假 `sessionController`
  + 假时钟驱动完整链路（create → 触发 → prompt 参数 → 状态/落盘），不需要真实 dsh。
- 真机验收（按钮位置、小窗口、手动发送护栏、真实投递）由维护者在发布前手工跑，见
  [RELEASING.md](RELEASING.md)。

## 已知边界

- 一次性任务（`fireAtMs`）；重复规则未实现。
- 计时依赖宿主进程的 `setTimeout`：宿主休眠/退出期间到点的任务靠下次激活的补发窗口兜底。
- 单条限制与写盘都是单进程语义（多实例共享同一 `tasks.json` 时后写者赢；dsh 正常只加载一份）。
- 投递是"先 prompt 再清任务"：消息已排队后立刻取消，agent 可能仍会收到该消息。
- 不查调休补班表：北京周六/周日一律谷价（与 cost-meter 口径一致）。
