# 定时提示词（dsh-prompt-scheduler）

[![CI](https://github.com/CYQ2007/dsh-prompt-scheduler/actions/workflows/ci.yml/badge.svg)](https://github.com/CYQ2007/dsh-prompt-scheduler/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![npm](https://img.shields.io/npm/v/dsh-prompt-scheduler?label=npm)](https://www.npmjs.com/package/dsh-prompt-scheduler)

> English: [README.en.md](README.en.md)

在输入框写好一条消息，点发送按钮右边的小时钟，选个时间；到点 DSH 会把这条消息**像你自己按了发送一样**发出去并开一轮正常对话——这样模型调用可以落在 DeepSeek 的谷价时段（峰价的一半）。

## 功能

- **不改工作流**：提示词还是正常写在输入框里，按钮只决定「什么时候发」。
- **一个小窗口**：点按钮弹出**贴着按钮的小卡片**，没有灰色蒙版、不抢焦点，输入框里的内容原样保留（不会被清空）。
- **两种时间**：`谷时`（按官方峰谷规则算下一次真正的谷价时刻）或 `自定义`（任意日期时间，标出谷价/峰价/平价）。
- **到点是普通消息**：插件自己计时，到点把消息作为**普通用户消息**投递并唤醒 agent；不走 DSH 的提醒/自动化任务引擎，消息上没有 `[SCHEDULE REMINDER]` 之类的外壳。
- **同一会话只排一条**：下一条提示词本来就依赖上一条的回复，所以不排队、不堆多条。
- **手动发送有护栏**：已设定定时后，若你又按了发送/回车，会先弹一个小确认（避免同一条发两次）。
- **agent 工具**：`prompt_schedule` 让模型自己也能排定时任务。
- **视觉跟随 DSH**：只用 `--dsw-*` 主题变量，颜色/圆角/字号跟随宿主主题与深浅色。
- **独立运行**：不依赖任何其他插件；未装 `cost-meter` 时用内置的 DeepSeek 官方规则。

## ⚠️ 限制

1. **需要保持 DSH 运行**：插件没有系统计划任务/常驻进程，DSH 关闭期间不会发送。
2. **错过会在下次启动补发**（默认 24 小时内，可配置），这时可能已错过谷价时段。
3. 只支持一次性提醒，暂不支持重复规则。

## 安装

需要一个已装好 DeepSeek Harness（dsh）的 profile：

- **插件市场 / npm（发布后）**：设置 → 插件管理 → 从市场安装 `dsh-prompt-scheduler`。
- **本地源码**：`dsh plugin --profile <profile> add <本目录绝对路径>`，然后在插件管理里启用该 bundle。

安装后 DSH 会热加载；界面没变化就刷新页面（Ctrl+R）或重启 DSH。已在 dsh `0.2.1-rc.5` / `0.2.2-rc.1` 上验证。

## 使用

1. 在会话输入框里正常写好提示词（**不要发送**）。
2. 点输入框工具行右侧、发送按钮旁边的**时钟按钮**。
3. 小窗口里选「谷时」（显示下一次谷价时刻；如果 1 分钟后进峰时，会自动顺延到峰段结束）或「自定义」日期时间，点「设定定时」。
4. 输入框内容**保留不动**，按钮出现小圆点表示已有一条待发送消息。再点按钮可以查看/改时间（替换）/取消。
5. 到点后消息自动出现在对话里并开始执行，等同于你亲手发送。
6. 若想提前手动发送：直接按发送/回车 → 弹确认 → 「立即发送并取消定时」或「保留定时」。

## 峰谷规则（对齐 DeepSeek 官方，可跟随 cost-meter）

- **峰时** = UTC `01:00–04:00` 与 `06:00–10:00`（北京 `09:00–12:00`、`14:00–18:00`），且不在北京周末、不在中国法定节假日、已过生效时刻。
- **谷价** = 其余所有时间（峰价的一半）；周末与法定节假日全天谷价；不查调休补班表（与 cost-meter 口径一致）。
- `peakEffectiveAt` 之前（或渠道未启用峰谷计价）为**平价**。
- 数据来源优先级：插件 config 覆盖 > 本机 `cost-meter` 账本（`$DSH_HOME/storages/cost-meter/ledger.json`，可选）> 内置官方常数。**没装 cost-meter 也能独立工作**。
- 「谷时」保证目标时刻非峰时：若 `当前 + 60s` 会跨进峰时，就顺延到该峰段结束（例如 13:59 点「谷时」→ 排到 18:00）。

## 配置

`cordis.patch.yml` 里本插件的 config（普通对象，非法值一律回退默认，不抛错）：

```yaml
- id: prompt-scheduler
  config:
    # 展示时区（只影响 UI 文案与自定义时间的解释，不影响峰谷判定）
    timeZone: Asia/Shanghai
    # 投递文本前缀；空 = 不拼接
    promptPrefix: ''
    # 错过补发：true（默认）在下次启动时补发宽限期内的任务；false 一律记 missed
    catchUpMissed: true
    # 补发宽限（小时，默认 24）
    missedGraceHours: 24
    # 手动发送安全网（默认 true）：会话里已有用户消息在跑时自动取消待发送任务，
    # 保证浏览器端确认框失效时也不会重复投递
    autoCancelOnManualSend: true
    # 强制覆盖峰谷窗口/节假日（一般不需要，缺省跟随 cost-meter 账本或内置规则）
    # peakWindows: [{ start: 1, end: 4 }, { start: 6, end: 10 }]   # UTC 小时，半开区间
    # peakHolidays: []
```

## 内部 HTTP 接口（Host ⇄ 浏览器端）

前缀路由 `/__dsh-prompt-scheduler`，只接受 `POST`，必须带 `x-dsh-prompt-scheduler: 1`（CSRF 门）。
业务失败返回 `HTTP 200 + {ok:false, code, message}`，协议错误才用 4xx。

| 子路径 | 请求 | 成功返回 |
|---|---|---|
| `/presets` | `{}` | `{ok, timeZone, nowMs, nowLocal, source, peakWindowsUtc, peakWindowsLocal, peakHolidays, phaseNow, nextOffPeak, nextPeak, offPeakNote}` |
| `/phase` | `{date, time}` 或 `{at}` | `{ok, at, date, time, phase, weekend, holiday, minutesUntil, nextOffPeak}` |
| `/status` | `{sessionId}` | `{ok, task: null \| {id, sessionId, prompt, title, fireAtMs, fireAtLocal, phase, createdAtMs, source}, last: null \| {atMs, atLocal, ok, kind, error}, phaseNow, nextOffPeak}` |
| `/create` | `{sessionId, prompt, title?, when?: 'offpeak'\|'now', date?, time?, at?, replace?: true}` | `{ok, task}`；已有任务且非 replace → `{ok:false, code:'already_scheduled'}` |
| `/cancel` | `{sessionId}` | `{ok, cancelled: true\|false}` |

错误码：`invalid_session` / `invalid_prompt` / `invalid_time` / `not_future` / `already_scheduled` /
`session_unavailable` / `unknown_subpath`。

## agent 工具 `prompt_schedule`

```json
{ "action": "create", "prompt": "跑一遍单元测试并总结失败项", "when": "offpeak" }
{ "action": "create", "prompt": "明早看日志", "date": "2026-11-10", "time": "09:00" }
{ "action": "status" }
{ "action": "cancel" }
```

- `create` 不传 `sessionId` 时用调用它的会话；同一会话已有任务时要显式 `replace: true`。
- 到点同样以普通用户消息投递并开新一轮（不走自动化任务）。
- 所有失败都返回 `{ok:false, code, message}`，不抛错。

## 目录结构

```
index.js             Host 入口：HTTP 路由 + agent 工具 + 生命周期
lib/scheduler.js     计时器、投递（sessionController.prompt）、重试、补发
lib/tasks.js         单条任务状态落盘（$DSH_HOME/storages/prompt-scheduler/tasks.json）
lib/peak.js          峰谷规则（cost-meter 账本可选 / 内置官方规则）
lib/time.js          展示时区工具（Intl 墙钟 ↔ 时刻）
client.js            浏览器端：时钟按钮 + 小窗口 + 手动发送护栏
cordis.patch.yml     插件 bundle patch + 默认 config
locale/{zh,en}.json  插件管理页标题/描述
test/                time / peak / host-smoke（假 sessionController + 假时钟）
docs/ARCHITECTURE.md 设计说明
docs/RELEASING.md    发布检查单
```

## 开发与自检

```powershell
npm run check          # node --check 所有发布用 JS
npm run check:manifest # 包清单/元数据自检
npm test               # 时区 + 峰谷 + Host 路由/计时投递冒烟（不联网）
npm run pack:dry
```

CI 在 Windows 与 Linux、Node 22/24 上跑同一套命令，见 [.github/workflows/ci.yml](.github/workflows/ci.yml)。

## 路线图

- `/` 指令或输入框左下角 `+` 菜单直接调用定时发送（计划中）。
- 重复规则（每天/每周）、多语言文案完善、真实「到点发送」的集成测试。

## 许可证

MIT © 2026 CYQ2007，见 [LICENSE](LICENSE)。贡献方式见 [CONTRIBUTING.md](CONTRIBUTING.md)。
