# 架构（ARCHITECTURE）

> **English summary.** Layering and data flow: the Host computes peak/off-peak facts and stores one
> deadline; the browser half owns the composer and presses send, because only the page can do a real
> UI action. The four extension points used are `conversation.input.right`, `shell.overlay`, the
> composer's `[data-composer-card]` + send button labels, and the client `commandUi` service.

这份文档解释插件为什么这样写、数据怎么流、改动时该动哪一层。用户文档见 [README.md](../README.md)。

## 一句话

**定时的对象是「按下发送」这个动作。** 插件只登记一个截止时间；到点由浏览器端在 composer 上发起一次
发送（点击发送按钮 / 退化合成 Enter），因此发出去的是那一刻输入框里的内容。插件从不保存、不预览、
不清空、不替换用户的提示词。

## 分层

```
┌──────────────────────── 浏览器（client.js） ─────────────────────────┐
│ conversation.input.right  发送按钮旁的小时钟                          │
│ shell.overlay             贴着按钮的小卡片（无蒙版、不抢焦点）          │
│   ├─ 未设定：谷时 / 自定义 + 「设定」                                 │
│   └─ 已设定：将于 HH:MM 自动按发送 + 「改时间 / 取消定时」              │
│ 计时引擎：轮询 /timer（无定时 60s / 有定时或跨会话定时 15s）+ 本地 setTimeout│
│ 跨会话：/timer 返回 otherTimers → 到点切过去用真实按钮发送 → 切回（或记事件）│
│   ├─ 到点精度靠 setTimeout；轮询只负责对账，且并发请求单飞合并           │
│   ├─ pressSend：按 aria-label 找发送按钮并 click；找不到再用编辑框发 Enter│
│   ├─ 输入框为空 → 取消定时，不发                                       │
│   ├─ 过期超过 5 分钟 → 取消定时，不补发                                │
│   ├─ 用户手动发送（composer phase='sending'）→ 立刻取消定时            │
│   └─ 多标签页：localStorage 抢占标记，先到者按一次发送                  │
│ 数据来源：只调本插件 Host 路由（fetch 同源 + 自定义 CSRF 头）          │
└───────────────────────────────┬─────────────────────────────────────┘
                                │ POST /__dsh-prompt-scheduler/{snapshot,timer,timer/set,timer/clear,timer/report,events}
┌───────────────────────────────▼─────────────────────────────────────┐
│ Host（index.js 只做装配 + lib/*.js 分层）—— 只算峰谷、只存截止时间，绝不发送 │
│  ├─ lib/storage-config.js  GUI 配置（config.json，原子写）   │
│  ├─ lib/routes.js     路由层：子路径 → 业务操作 → JSON（任何异常收敛成 JSON） │
│  ├─ lib/http.js       传输层：前缀、CSRF 头、请求体上限、响应写出             │
│  ├─ lib/operations.js 业务层：deadline 读写 + 事件记录（HTTP 与工具共用）    │
│  ├─ lib/presets.js    计算层：峰谷快照 / 任意时刻相位 / 时间选择解析          │
│  ├─ lib/tool.js       agent 工具 send_timer（status / set / clear / log）   │
│  ├─ lib/peak.js       峰谷规则：cost-meter 账本（可选）→ 内置官方规则        │
│  ├─ lib/time.js       展示时区工具（Intl 墙钟 ↔ 时刻，formatter 有缓存）     │
│  ├─ lib/deadline.js   截止时间落盘（原子写，$DSH_HOME/storages/…）          │
│  ├─ lib/events.js     事件日志（JSONL，单代滚动）                            │
│  └─ lib/util.js       失败表达 {ok:false,code,message} / 清理 / 日志         │
└───────────────────────────────┬─────────────────────────────────────┘
                                │ 页面里真正按下发送：普通用户消息 + 正常一轮
┌───────────────────────────────▼─────────────────────────────────────┐
│ dsh 普通会话通道（与手动点击发送完全同一条路径）                       │
└─────────────────────────────────────────────────────────────────────┘
```

## 按钮位置：留在宿主槽位里

dsh 的 composer 右侧顺序（源码级事实）是：

```
trailing
 ├── standardControls
 │    ├── renderSlot('conversation.input.right')   ← 插件槽位（时钟按钮在这里）
 │    └── renderSlot('conversation.input.model')   ← 模型选择
 ├── renderSlot('conversation.input.activity')
 └── 语音 / 发送·停止按钮
```

槽位按钮必然在模型选择左边；**我们曾经把它放到 overlay 层锚定发送键，结果与语音按钮重合，已撤回**
（DECISIONS D17 → D18）。结论：**位置交给宿主**，插件只保证卡片从 composer 卡片上方弹出、
不被视口截断。

## 关键设计决定

### 1. 定时的是动作，不是消息

用户的原话是"代替用户做发送这个操作，不管输入的内容"。因此：

- Host 只存 `fireAtMs`，**不存文本**；到点做什么完全由页面决定；
- 到点发送的是当时的 composer 内容，所以用户在到点前改文字是**期望行为**，不是"内容和定时不一致"；
- 不存在"已定时的消息"、"替换消息"、"错过补发一条旧内容"这些概念。

### 2. 为什么必须由浏览器端执行

composer 是页面里的编辑器，按下发送是页面内的交互；Host 没有"按发送"的 API（`sessionController.prompt`
是直接投递消息，不是执行 UI 动作，而且那样就回到"定时消息"的老路）。所以：Host 提供确定性与峰谷计算，
浏览器提供**动作执行**。

代价：**页面必须开着**；页面关闭期间不会按下发送，也不会补发（过期超过 5 分钟直接取消）。

### 3. 存储只为了"重启后还知道几点该按"

`$DSH_HOME/storages/prompt-scheduler/timer.json`（version 1，key = sessionId）保存
`{ fireAtMs, createdAtMs }`。原子写（同目录 tmp + rename），损坏则回退空状态并告警。Host 从不触发，
也从不清理过期条目——过期由客户端看到后决定（太旧取消、空输入取消、否则按发送）。

### 4. 按发送的实现与兜底

- 优先找带"发送 / send / submit / 提交"的可访问名称的按钮（排除本插件自己的控件），取最靠近视口右下角的
  一个点击；
- 找不到按钮时，退化到"最靠下的 contenteditable 上派发一次 Enter"；
- 两者都失败 → 不解锁本次触发，5 秒后的轮询会重试（不会凭空"成功"）。

### 5. 多标签页与重复发送

同一 workspace 打开两个标签页时，两边都会看到同一 deadline。按发送前用 localStorage 抢占标记
（key 含 sessionId 与 fireAtMs），先到者写标记并发送；后到者发现标记已存在则直接清掉自己的定时。

### 6. 峰谷判定只有一处

所有"什么时间算谷价"的判断在 `lib/peak.js`；浏览器端不复制规则，只展示 Host 给的
`phaseNow / nextOffPeak / phase`。规则数据优先读 cost-meter 账本，读不到就用内置的 DeepSeek 官方常数——
所以不装 cost-meter 也能独立工作，它只是一个可选增强。

## HTTP 契约（摘要）

完整字段见 [README.md](../README.md) 的「内部 HTTP 接口」。要点：

- 前缀路由 `/__dsh-prompt-scheduler`，只接受 `POST`；要求头 `x-dsh-prompt-scheduler: 1`（跨源请求触发的
  预检本路由不应答 → 天然 CSRF 门）。
- 业务失败 `HTTP 200 + {ok:false, code, message}`，协议错误才用 4xx/405。
- 错误码：`invalid_session` / `invalid_time` / `not_future` / `unknown_subpath`。

## 可测性

- `lib/time.js`、`lib/peak.js`、`lib/deadline.js` 的解析是纯函数，`node:test` 直接测；
  `lib/deadline.js` 允许注入 fs 与路径。
- `test/host-smoke.mjs` 用固定 `Date.now` + 独立 `$DSH_HOME` 沙箱开跑全部路由，不需要真实 dsh。
- 浏览器端的按键/点击行为无法在 CI 里跑，靠发布前的真机检查单（[RELEASING.md](RELEASING.md)）。

## 已知边界

- 页面关闭 / 系统休眠时不会按下发送；这是"动作型"定时的固有边界，已在 README 声明。
- 按发送依赖 composer 的 DOM（按钮可访问名称 / contenteditable）。dsh 改结构时可能退化为 Enter 兜底或
  失败；失败时不会有任何副作用（定时保持已设定，下轮轮询重试）。
- 多标签页协调是 localStorage 级别的，极端竞态下理论上仍可能双发（窗口极小）。
- 不查调休补班表：北京周六/周日一律谷价（与 cost-meter 口径一致）。
