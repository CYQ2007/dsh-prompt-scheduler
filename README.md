# 定时按发送（dsh-prompt-scheduler）

[![CI](https://github.com/CYQ2007/dsh-prompt-scheduler/actions/workflows/ci.yml/badge.svg)](https://github.com/CYQ2007/dsh-prompt-scheduler/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![npm](https://img.shields.io/npm/v/dsh-prompt-scheduler?label=npm)](https://www.npmjs.com/package/dsh-prompt-scheduler)

**给输入框的发送按钮装一个定时器**：到点由插件替你按下发送，发出去的是**那一刻输入框里的内容**。

English: [README.en.md](README.en.md)

![发送按钮旁的时钟按钮，上方浮出已设定时的小卡片](docs/preview.svg)

## 它做什么

- **定时的是"按发送"这个动作**，不是一条消息快照。到点前你随时可以改内容、改段落、整段删掉重写。
- 两个模式：**谷时**（自动选下一个 DeepSeek 谷价时段）和**自定义**（任意日期时间）。
- 到点后就是一次**普通发送**：消息进入会话、正常开始一轮对话，没有额外外壳、不走提醒/自动化任务。
- 到点前如果你自己把消息发了，定时**自动作废**（否则它会把那时输入框里的字发出去）。

## 它不做什么

- **不保存、不预览、不改写**你的文字——插件里没有"已定时的消息"这个东西。
- 不往会话里插系统消息，不创建自动化任务记录。
- 不需要登录任何第三方服务；不联网（除你选的峰谷数据源外）。

## 安装

需要一个装好 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（dsh）的 profile：

```powershell
dsh plugin --profile <profile> add dsh-prompt-scheduler
```

装好后**重启 dsh**（Host 侧注册路由），并在插件管理里确认该 bundle 处于启用状态。

## 使用（三步）

1. 在输入框里写好内容（可以先不发）。
2. 点发送按钮**左边那个时钟按钮**，或在输入框里输入 `/timer`（`/timer-off` 取消）。
3. 选「谷时」或「自定义」时间 → 设定。按钮上出现小圆点表示已定时；再点开可以「改时间 / 取消定时」。

到点自动按发送，页面需要保持打开。

## 边界（这些是设计，不是缺陷）

| 情况 | 行为 |
|---|---|
| 到点时**输入框为空** | 不发送，定时自动取消 |
| 到点时**已过期超过 5 分钟** | 不补发，直接取消（避免把过期内容发出去） |
| 到点前**你自己手动发了** | 定时立即取消 |
| **页面关闭 / 电脑睡眠** | 定时不会触发（发送动作发生在浏览器里） |
| 同一会话**再次设定** | 覆盖上一条（没有"定时列表"） |
| 多个标签页设了同一时刻 | 只有先到的那一个按发送 |
| 模型请求正在跑 | 发送会排队，等这一轮结束后发出 |

## 为什么会有这个小工具

DeepSeek API 有峰谷价差。想把"现在写好的东西"留到谷价时段再发，又不想复制粘贴等时间——于是让插件替你按那个按钮。

峰谷规则（默认内置，和 cost-meter 口径一致）：

- **峰时** = UTC `01:00–04:00`、`06:00–10:00`（北京 `09:00–12:00`、`14:00–18:00`）
- 其余时段、周末、中国法定节假日 = **谷价**
- 「谷时」保证目标时刻不在峰时：若当前 + 60 秒会跨进峰时，就顺延到峰段结束（例如 13:59 → 18:00）
- 数据源优先级：本插件 config > 本机 `cost-meter` 账本（可选）> 内置官方常数

## 配置

默认只需要时区，其他都有内置值。写在 profile 的 `cordis.patch.yml`：

```yaml
- id: prompt-scheduler
  config:
    timeZone: Asia/Shanghai
```

可选字段：`peakWindows`（UTC 峰时窗口）、`peakHolidays`（节假日）、`peakEffectiveAt`（峰谷生效时刻）。

## 到点没发出去？先看事件日志

插件把每个决策点写进一个文件，不用点界面就能查：

```
$DSH_HOME\storages\prompt-scheduler\events.log      # 一行一个 JSON，超过 256 KiB 滚成 .1
```

```json
{"kind":"set","fireAtMs":1794909600000,"by":"when:offpeak","phase":"offpeak"}
{"kind":"report","outcome":"sent","method":"button","latencyMs":138}
{"kind":"clear","source":"http","cleared":true}
```

`outcome` 的含义：`sent`（发出去了，`method` 是点按钮还是派发 Enter）/ `press-failed`（两种方式都没打中，
5 秒后重试）/ `skipped-empty`（到点输入框空）/ `skipped-overdue`（过期太久）/ `claimed-elsewhere`（另一个标签页发的）。

也可以在对话里直接问 agent：工具 `send_timer` 的 `action:"log"` 就是读这个文件。
浏览器 Console 里 `__psxPromptSchedulerDebug()` 会打印当前状态（`firing` / `open` / `overlayInDom` / `timer`）。

## 开发者

### 内部 HTTP 接口（Host ⇄ 浏览器端）

前缀 `/__dsh-prompt-scheduler`，只接受 `POST`，必须带 `x-dsh-prompt-scheduler: 1`。
业务失败返回 `HTTP 200 + {ok:false, code, message}`，协议错误才用 4xx。

| 子路径 | 请求 | 成功返回 |
|---|---|---|
| `/presets`（`/config` 同体） | `{}` | 峰谷快照（相位、下次谷时/峰时、规则来源） |
| `/phase` | `{date, time}` 或 `{at}` | 指定时刻的相位 |
| `/timer` | `{sessionId}` | `{ok, timer: null \| {fireAtMs, fireAtLocal, phase, createdAtMs, overdueMs}}` |
| `/timer/set` | `{sessionId, when?: 'offpeak'\|'now', date?, time?, at?, fireAtMs?}` | `{ok, timer}` |
| `/timer/clear` | `{sessionId, reason?}` | `{ok, cleared, reason?}` |
| `/timer/report` | `{sessionId, outcome, fireAtMs?, latencyMs?, method?, detail?}` | `{ok, recorded}` |
| `/events` | `{limit?, sessionId?}` | `{ok, count, events, filePath}` |

### agent 工具 `send_timer`

```json
{ "action": "set", "when": "offpeak" }
{ "action": "set", "date": "2026-11-20", "time": "18:00" }
{ "action": "status" }
{ "action": "clear" }
{ "action": "log", "limit": 20 }
```

只登记"到点由浏览器端按发送"的时刻，不保存内容、不投递。`set` 不传 `sessionId` 时用调用它的会话。

### 目录结构

```
index.js              Host 入口：峰谷路由 + /timer 三路由 + /timer/report + /events + 工具 send_timer
lib/peak.js           峰谷规则（cost-meter 账本可选 / 内置官方规则）
lib/time.js           展示时区工具
lib/deadline.js       deadline 落盘（timer.json，原子写）
lib/events.js         事件日志（events.log，单代滚动）
client.js             浏览器端：时钟按钮 + 小卡片 + 到点按发送 + 结局回报 + 多标签页协调
cordis.patch.yml      bundle patch + 默认 config
locale/{zh,en}.json   插件管理页标题/描述/详情页
docs/DETAIL*.md       插件详情页（一行图 + 预览 SVG）
test/                 单测（time / peak / host-smoke）
```

### 自检

```powershell
npm run check           # 语法 + client 静态检查（元素当组件这类只会在运行时炸的写法）
npm run check:manifest  # 包清单 / locale / 详情页 / files 白名单
npm test                # 7 + 22 + 125 条断言
npm run pack:dry        # 看会进包的文件
```

### 兼容版本

已声明并在真机验证：dsh `0.2.1-rc.5`、`0.2.2-rc.1` ～ `0.2.2-rc.5`。
依赖的扩展点只有四个：槽位 `conversation.input.right` / `shell.overlay`、composer 的
`[data-composer-card]` 与发送按钮的可访问名称、客户端命令 `ctx.commandUi`、Host 的
`webServer.register` 与 `tools.register`。核对方法见 [docs/UPSTREAM.md](docs/UPSTREAM.md)。

### 路线图

- 重复定时（每天 / 工作日低谷自动发）——需要重新设计，避免和"定时的是动作"语义打架。
- 发布到插件市场（等仓库公开后提交）。

## 许可证

MIT © 2026 CYQ2007，见 [LICENSE](LICENSE)。贡献方式见 [CONTRIBUTING.md](CONTRIBUTING.md)。

> 长期项目文档：[规划与里程碑](docs/PLAN.md) · [决策记录](docs/DECISIONS.md) · [当前进展](docs/PROGRESS.md) ·
> [架构](docs/ARCHITECTURE.md) · [上游跟进](docs/UPSTREAM.md) · [发布检查单](docs/RELEASING.md)
