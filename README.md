# 定时按发送（dsh-prompt-scheduler）

[![CI](https://github.com/CYQ2007/dsh-prompt-scheduler/actions/workflows/ci.yml/badge.svg)](https://github.com/CYQ2007/dsh-prompt-scheduler/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![npm](https://img.shields.io/npm/v/dsh-prompt-scheduler?label=npm)](https://www.npmjs.com/package/dsh-prompt-scheduler)

> English: [README.en.md](README.en.md)

> **长期项目文档**：规划与里程碑 [docs/PLAN.md](docs/PLAN.md) · 决策记录 [docs/DECISIONS.md](docs/DECISIONS.md) ·
> 当前进展与恢复指南 [docs/PROGRESS.md](docs/PROGRESS.md) · 架构 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) ·
> 上游跟进 [docs/UPSTREAM.md](docs/UPSTREAM.md) · 发布 [docs/RELEASING.md](docs/RELEASING.md)

**定时的对象是「按下发送」这个动作，不是一条消息。**

在输入框写好内容，点发送按钮旁的小时钟，选个时间；到点插件会替你在输入框里按一次发送——发出去的是
**那一刻输入框里的内容**。没有消息快照、没有"已定时的消息"列表、也不会动你的草稿：你在到点前改内容，
发出去的就是改后的内容。

## 行为

- **只登记时间，不登记内容**：插件不保存、不预览、不替换你的提示词；输入框始终是你自己的。
- **到点按发送**：由页面上的本插件在到点那一刻找到 composer 的发送动作并发起（点击发送按钮；找不到按钮时
  退化为在编辑框里发一次 Enter）。等同你亲手按下发送，走正常的一轮对话。
- **两个入口**：发送按钮旁的小时钟；或者在输入框里打 `/timer`（`/timer-off` 取消），
  也可以点左下角 `+` 菜单——注意我们的条目排在「指令」区**末尾**，空查询时要往下滚才看得到，
  直接打 `/t` 最快。两者的兜底开关：`localStorage.setItem('psx:commands','off')` 后刷新即关闭命令。
- **小窗口**：点时钟按钮弹出贴着按钮的小卡片，**没有灰色蒙版、不抢焦点**；点外部或 Esc 关闭。
- **谷时 / 自定义**：`谷时` = 按 DeepSeek 官方峰谷规则算出的下一个可发送的非峰时时刻；`自定义` = 任意日期时间，
  并标出该时刻是谷价 / 峰价 / 平价。
- **输入框为空时跳过**：到点如果输入框是空的，不会发送，定时自动取消（不会把空消息发出去）。
- **提前手动发送会取消定时**：在到点之前你自己把消息发了，定时立刻作废
  （否则到点它会去按发送，把那时输入框里的内容——可能是刚打了一半的字——发出去）。
- **多标签页不重复**：同一时间点由先到达的标签页按一次发送，其它标签页看到后放弃。
- **视觉跟随 DSH**：只用 `--dsw-*` 主题变量，颜色/圆角/字号跟随宿主主题与深浅色。
- **独立运行**：不依赖任何其他插件；未装 `cost-meter` 时用内置的 DeepSeek 官方规则。

## ⚠️ 限制

1. **必须保持 DSH 页面打开**：按发送这件事发生在页面里，页面关闭就没人去按。
2. 到点若已过期太久（超过 5 分钟）或输入框为空，定时会被取消而不是补发。
3. 只排一条定时：再次设定会直接覆盖上一次（没有"已有任务"的概念）。

## 安装

需要一个已装好 DeepSeek Harness（dsh）的 profile：

- **npm**：`dsh plugin --profile <profile> add dsh-prompt-scheduler`，然后在插件管理里启用该 bundle。
- **插件市场**（收录后）：设置 → 插件管理 → 从市场搜索并安装 `dsh-prompt-scheduler`。
- **本地源码**：`dsh plugin --profile <profile> add <本目录绝对路径>`，然后在插件管理里启用该 bundle。

装好后刷新页面（Ctrl+R）；`client.js` 的改动需要刷新才生效。已在 dsh `0.2.1-rc.5` / `0.2.2-rc.1` 验证。

## 使用

1. 在输入框里写好内容（可以先不发送）。
2. 点发送按钮旁边的时钟按钮（或输入 `/timer`、点左下角 `+` 菜单选「定时发送…」）。
3. 选「谷时」或「自定义」时间，点「设定」。
4. 按钮出现小圆点表示已定时；再点开可以「改时间 / 取消定时」。
5. 到点自动按发送；内容以当时的输入框为准。想换内容就在到点前直接改输入框。

## 峰谷规则（对齐 DeepSeek 官方，可跟随 cost-meter）

- **峰时** = UTC `01:00–04:00` 与 `06:00–10:00`（北京 `09:00–12:00`、`14:00–18:00`），且不在北京周末、
  不在中国法定节假日、已过生效时刻。
- **谷价** = 其余所有时间（峰价的一半）；周末与法定节假日全天谷价；不查调休补班表（与 cost-meter 口径一致）。
- `peakEffectiveAt` 之前（或渠道未启用峰谷计价）为**平价**。
- 数据来源优先级：插件 config > 本机 `cost-meter` 账本（`$DSH_HOME/storages/cost-meter/ledger.json`，可选）> 内置官方常数。
- 「谷时」保证目标时刻非峰时：若 `当前 + 60s` 会跨进峰时，就顺延到峰段结束（例如 13:59 → 18:00）。

## 配置

`cordis.patch.yml` 里本插件的 config（普通对象，非法值一律回退默认，不抛错）：

```yaml
- id: prompt-scheduler
  config:
    # 展示时区（只影响 UI 文案与自定义时间的解释，不影响峰谷判定）
    timeZone: Asia/Shanghai
    # 强制覆盖峰谷窗口/节假日（一般不需要；缺省跟随 cost-meter 账本或内置规则）
    # peakWindows: [{ start: 1, end: 4 }, { start: 6, end: 10 }]   # UTC 小时，半开区间
    # peakHolidays: []
```

## 内部 HTTP 接口（Host ⇄ 浏览器端）

Host 只做两件事：算峰谷、存一个截止时间。**它不会发送任何消息**。

前缀路由 `/__dsh-prompt-scheduler`，只接受 `POST`，必须带 `x-dsh-prompt-scheduler: 1`（CSRF 门）。
业务失败 `HTTP 200 + {ok:false, code, message}`，协议错误才用 4xx。

| 子路径 | 请求 | 成功返回 |
|---|---|---|
| `/presets`（`/config` 同体） | `{}` | `{ok, timeZone, nowMs, nowLocal, source, peakWindowsUtc, peakWindowsLocal, peakHolidays, phaseNow, nextOffPeak, nextPeak, offPeakNote}` |
| `/phase` | `{date, time}` 或 `{at}` | `{ok, at, date, time, phase, weekend, holiday, minutesUntil, nextOffPeak}` |
| `/timer` | `{sessionId}` | `{ok, timer: null \| {fireAtMs, fireAtLocal, phase, createdAtMs, overdueMs}, nowMs}` |
| `/timer/set` | `{sessionId, when?: 'offpeak'\|'now', date?, time?, at?, fireAtMs?}` | `{ok, timer}`（覆盖同一会话） |
| `/timer/clear` | `{sessionId}` | `{ok, cleared: true\|false}` |
| `/timer/report` | `{sessionId, outcome, fireAtMs?, latencyMs?, method?, detail?}` | `{ok, recorded, outcome}`；`outcome` 只能是 `sent`/`press-failed`/`skipped-empty`/`skipped-overdue`/`claimed-elsewhere` |
| `/events` | `{limit?, sessionId?}` | `{ok, count, events: [...], filePath}`（读最近事件，最新在最后） |

错误码：`invalid_session` / `invalid_time` / `not_future` / `invalid_outcome` / `unknown_subpath`。

### 事件日志（events.log）

到点是否真的发出去了发生在浏览器端，Host 看不到，所以浏览器端会在每个决策点回报一行：

```
$DSH_HOME/storages/prompt-scheduler/events.log      # 一行一个 JSON，超 256 KiB 滚成 events.log.1
{"ms":...,"at":"...","kind":"report","sessionId":"...","outcome":"sent","method":"button","latencyMs":180}
```

`kind` 有 `set` / `set-failed` / `clear` / `report`；排查某次定时直接看这个文件（或 `send_timer action:"log"`），
**不用去点界面**。

## agent 工具 `send_timer`

```json
{ "action": "set", "when": "offpeak" }
{ "action": "set", "date": "2026-11-10", "time": "18:00" }
{ "action": "status" }
{ "action": "clear" }
{ "action": "log", "limit": 20 }
```

- 只登记「到点由浏览器端替你按发送」的时刻，不保存内容、不投递；页面必须开着。
- `set` 不传 `sessionId` 时用调用它的会话。
- `log` 读最近的事件（`set`/`clear`/`report`），是排查"发了没、为什么没发"的第一入口。
- 所有失败返回 `{ok:false, code, message}`，不抛错。

## 目录结构

```
index.js             Host 入口：峰谷路由 + /timer 三路由 + /timer/report + /events + agent 工具
lib/deadline.js      截止时间落盘（$DSH_HOME/storages/prompt-scheduler/timer.json，原子写）
lib/events.js        事件日志（$DSH_HOME/storages/prompt-scheduler/events.log，单代滚动）
lib/peak.js          峰谷规则（cost-meter 账本可选 / 内置官方规则）
lib/time.js          展示时区工具（Intl 墙钟 ↔ 时刻）
client.js            浏览器端：时钟按钮 + 小窗口 + 到点按发送 + 结局回报 + 多标签页协调
cordis.patch.yml     插件 bundle patch + 默认 config
locale/{zh,en}.json  插件管理页标题/描述
test/                time / peak / host-smoke（固定 Date.now + 独立 $DSH_HOME）
docs/ARCHITECTURE.md 设计说明
docs/RELEASING.md    发布检查单
```

## 开发与自检

```powershell
npm run check          # node --check 所有发布用 JS
npm run check:manifest # 包清单/元数据自检
npm test               # 时区 + 峰谷 + Host 路由冒烟（不联网）
npm run pack:dry
```

CI 在 Windows 与 Linux、Node 22/24 上跑同一套命令，见 [.github/workflows/ci.yml](.github/workflows/ci.yml)。

## 跟进 dsh 上游

插件依赖的扩展点（槽位、主题变量、Host 路由契约、composer DOM）与升级核对步骤写在
[docs/UPSTREAM.md](docs/UPSTREAM.md)；窄屏/移动端适配的约束也在那里。

## 路线图

- ~~`/` 指令或输入框左下角 `+` 菜单直接设定「定时按发送」~~（0.4.0 已做：`/timer`、`/timer-off`）。
- 多标签页协调从 localStorage 锁升级为更稳的跨窗口方案。
- 发布到 npm 与插件市场。

## 许可证

MIT © 2026 CYQ2007，见 [LICENSE](LICENSE)。贡献方式见 [CONTRIBUTING.md](CONTRIBUTING.md)。
