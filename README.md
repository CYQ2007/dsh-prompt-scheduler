# 定时按发送（dsh-prompt-scheduler）

[![CI](https://github.com/CYQ2007/dsh-prompt-scheduler/actions/workflows/ci.yml/badge.svg)](https://github.com/CYQ2007/dsh-prompt-scheduler/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![npm](https://img.shields.io/npm/v/dsh-prompt-scheduler?label=npm)](https://www.npmjs.com/package/dsh-prompt-scheduler)

**给输入框加一个「定时发送」**：到点由插件替你按下发送，发出去的是**那一刻输入框里的内容**。按钮在输入框右下角那一排、模型选择的左边。

English: [README.en.md](README.en.md)


## 它做什么

- **定时的是"按发送"这个动作**，不是一条消息快照。到点前你随时可以改内容、改段落、整段删掉重写。
- 两个模式：**谷时**（自动选下一个 DeepSeek API 谷价时段）和**自定义**（任意日期时间）。
- 到点后就是一次**普通发送**：消息进入会话、正常开始一轮对话，没有额外外壳、不走提醒/自动化任务。
- 到点前如果你自己把消息发了，定时**自动作废**（否则它会把那时输入框里的字发出去）。

## 它不做什么

- **不保存、不预览、不改写**你的文字——插件里没有"已定时的消息"这个东西。
- 不往会话里插系统消息，不创建自动化任务记录。
- 不需要登录任何第三方服务；不联网（除你选的峰谷数据源外）。

## 安装

需要已安装 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（dsh）。

**在 dsh 里**：左侧 **插件** → 右上 **添加插件** → 填包名 → **安装** → 重启 dsh。

```
dsh-prompt-scheduler
```

**命令行**（`desktop` 换成你的 profile 名）：

```bash
dsh plugin --profile desktop add dsh-prompt-scheduler
```

装完**重启 dsh**；插件列表里「定时按发送」应为**运行中**。

> 从 `0.6.x` 或更早版本升级：Host 与浏览器半边**必须一起升级**（路由口径变过），最稳的做法是整体重装一次。

## 环境要求

- **dsh**：见下方「兼容性」，未验证过的版本不保证可用；
- **页面必须开着**：发送动作发生在浏览器里，关掉页面或电脑休眠时定时不会触发；
- 运行时不依赖 Node、不联网（除可选的峰谷数据源），也不需要任何账号或密钥。

开发调试可以装本地目录：`dsh plugin --profile desktop add link:"<你的仓库目录>"`。
换源、升级、卸载等细节见 [CONTRIBUTING.md](CONTRIBUTING.md#安装与升级细节)。

## 使用（三步）

1. 在输入框里写好内容（可以先不发）。
2. 点输入框右下角那一排里的**时钟按钮**（在模型选择左边），或在输入框里输入 `/timer`（`/timer-off` 取消）。
3. 选「谷时」或「自定义」时间 → 设定。按钮上出现小圆点表示已定时；再点开可以「改时间 / 取消定时」。

到点自动按发送，页面需要保持打开。

## 边界

| 情况 | 行为 |
|---|---|
| 到点时**输入框为空** | 不发送，定时自动取消 |
| 到点时**已过期超过 5 分钟** | 不补发，直接取消（避免把过期内容发出去） |
| 到点前**你自己手动发了** | 定时立即取消 |
| **页面关闭 / 电脑睡眠** | 定时不会触发（发送动作发生在浏览器里） |
| **在别的会话里设的定时** | 到点会**切到那个会话、用真实发送按钮发一次、再切回**（约 0.3–1 秒的视图切换，草稿由 dsh 自己迁移）。当前 dsh 版本没有"不打开会话就发送"的公开入口，所以无法做到完全静默；切不过去时记 `skipped-inactive` |
| **在"还没发过消息的空白会话"上设定时** | 该会话还不算真实会话，到点**不会切换**过去（否则会新建一个空白会话）；会记 `skipped-inactive` 并清掉定时 |
| 同一会话**再次设定** | 覆盖上一条 |
| 多个标签页设了同一时刻 | 只有先到的那一个按发送 |
| 模型请求正在跑 | 发送会排队，等这一轮结束后发出 |

## 为什么会有这个小工具

DeepSeek API 有峰谷价差。想把"现在写好的东西"留到谷价时段再发，又不想复制粘贴等时间——于是让插件替你按那个按钮。

峰谷规则：

- **峰时** = UTC `01:00–04:00`、`06:00–10:00`（北京 `09:00–12:00`、`14:00–18:00`）
- 其余时段、周末、中国法定节假日 = **谷价**
- 「谷时」保证目标时刻不在峰时：若当前 + 60 秒会跨进峰时，就顺延到峰段结束（例如 13:59 → 18:00）
- 数据源优先级：本插件 config > 本机 `cost-meter` 账本（可选）> 内置官方常数

## 配置

**一般不需要改**：默认 `timeZone` 就是 `Asia/Shanghai`，其余都有内置值。

**默认跟随系统时区**：所有时间按你操作系统的时区显示（谷时判断仍按 DeepSeek 的 UTC 规则换算）。

**在 dsh 设置里改**：设置 → **定时发送**，时区是下拉选择（第一项「跟随系统」，另有常用时区），
还能改 `peakHolidays`；保存到 `$DSH_HOME/storages/prompt-scheduler/config.json`，立即生效，
**不动 `cordis.patch.yml`**。复杂字段（`peakWindows`）仍通过下面的文件改。

要改的话，配置文件在 `$DSH_HOME/profiles/<profile>/cordis.patch.yml`（`desktop` 换成你的 profile 名）：

| 系统 | 路径（`$DSH_HOME` 默认值） |
|---|---|
| Windows | `%USERPROFILE%\.dsh\profiles\desktop\cordis.patch.yml` |
| macOS / Linux | `~/.dsh/profiles/desktop/cordis.patch.yml` |

> 如果你设过环境变量 `DSH_HOME`，插件与 dsh 都从那里找，不再用默认目录。

用记事本 / VS Code 打开，在文件末尾加一段（注意缩进是两个空格），保存后**重启 dsh**：

```yaml
- id: prompt-scheduler
  config:
    timeZone: Asia/Shanghai
```

可选字段（只通过文件改）：

| 字段 | 格式 |
|---|---|
| `peakWindows` | `[{ start: 1, end: 4 }, { start: 6, end: 10 }]`，**UTC 小时**（0–24，闭开区间，`start < end`） |
| `peakHolidays` | `["2026-10-01", "2026-10-02"]`，北京日历日 |
配置优先级：**设置页写入的 `config.json` > `cordis.patch.yml` > 内置默认**。
改坏了也不要紧：插件读不到就回退内置规则，不会因此启动失败。

## 到点没发出去？先看事件日志

插件把每个决策点写进一个文件，不用点界面就能查。文件位置是 `$DSH_HOME/storages/prompt-scheduler/events.log`：

**最简单的办法**：用任意编辑器直接打开这个文件（Windows 记事本 / VS Code / macOS 文本编辑都行）。

要看最后 20 条，用各系统自带的命令：

```bash
# macOS / Linux
tail -n 20 ~/.dsh/storages/prompt-scheduler/events.log
```

```powershell
# Windows PowerShell
Get-Content "$env:USERPROFILE\.dsh\storages\prompt-scheduler\events.log" -Tail 20
```

每行一个 JSON，超过 256 KiB 自动滚成 `events.log.1`：

```json
{"kind":"set","fireAtMs":1794909600000,"by":"when:offpeak","phase":"offpeak"}
{"kind":"report","outcome":"sent","method":"button","latencyMs":138}
{"kind":"clear","source":"http","cleared":true}
```

`outcome` 的含义：`sent`（发出去了，`method` 是点按钮、派发 Enter 还是跨会话执行）/ `press-failed`（两种方式都没打中，
5 秒后重试）/ `skipped-empty`（到点输入框空）/ `skipped-overdue`（过期太久）/ `claimed-elsewhere`（另一个标签页发的）/ `skipped-inactive`（目标会话无法寻址——空白会话、已删除、或页面在后台，这条定时没有执行）。

也可以在对话里直接问 agent：工具 `send_timer` 的 `action:"log"` 就是读这个文件。
浏览器 Console 里 `__psxPromptSchedulerDebug()` 会打印当前状态（`firing` / `open` / `overlayInDom` / `timer`）。

## 开发者

### 内部 HTTP 接口（Host ⇄ 浏览器端）

前缀 `/__dsh-prompt-scheduler`，只接受 `POST`，必须带 `x-dsh-prompt-scheduler: 1`。
业务失败返回 `HTTP 200 + {ok:false, code, message}`，协议错误才用 4xx。

| 子路径 | 请求 | 成功返回 |
|---|---|---|
| `/snapshot` | `{}` | 峰谷快照（相位、下次谷时/峰时、规则来源） |
| `/snapshot` | `{date, time}` 或 `{at}` | 同一份快照，另加 `target`（该时刻的相位） |
| `/timer` | `{sessionId}` | `{ok, timer, nowMs, otherTimers: [...]}`：`timer` 是该会话的 deadline（可为 null），`otherTimers` 是**别的会话**还挂着的（最多 5 条，供跨会话执行与提示用） |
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
index.js              Host 入口，只做装配（读配置 → 建 store/events → 注册路由与工具）
lib/routes.js         路由层：6 个在用子路径（+3 个已废弃返回 410）→ 业务操作 → JSON
lib/http.js           传输层：前缀 / CSRF 头 / 256 KiB 上限 / 响应写出
lib/operations.js     业务层：deadline 读写 + 事件记录（HTTP 与 agent 工具共用）
lib/presets.js        计算层：峰谷快照 / 任意时刻相位 / 时间选择解析
lib/tool.js           agent 工具 send_timer（status / set / clear / log）
lib/peak.js           峰谷规则（cost-meter 账本可选 / 内置官方规则）
lib/time.js           展示时区工具（Intl formatter 有缓存）
lib/deadline.js       deadline 落盘（timer.json，原子写）
lib/events.js         事件日志（events.log，单代滚动）
lib/util.js           失败表达 {ok,code,message} / 清理 / 日志
client.js             浏览器端：时钟按钮 + 小卡片 + 到点按发送 + 结局回报 + 多标签页协调
cordis.patch.yml      bundle patch + 默认 config
locale/{zh,en}.json   插件管理页的标题/描述（不含详情页）
test/                 单测（time / peak / host-smoke）+ 客户端 DOM 测试（jsdom）
scripts/              语法检查 / client 静态检查 / i18n 检查 / 包清单检查 / 公开仓库守卫（check-public）
```

### 开发

```bash
npm ci                             # 仅测试依赖
npm run check && npm test          # 语法 / 清单 / 单测 / 客户端测试
```

改代码、提交与发布约定见 [CONTRIBUTING.md](CONTRIBUTING.md)。

### 兼容版本

真机验证过：dsh `0.2.1-rc.5`、`0.2.2-rc.1` ～ `0.2.2-rc.5`。
源码核对通过、**尚未真机运行**：`0.2.3-alpha.1` ～ `0.2.3-alpha.4`（我们依赖的槽位/属性在 alpha 包里都还在）。

每个新 dsh 版本都可以用一条命令验一遍（隔离安装、不碰你的 profile）：

```bash
npm run compat:smoke -- --dsh <版本>
# 已装好 dsh 时复用安装目录，省几分钟
npm run compat:smoke -- --dsh-dir <目录>
```

它会临时装 dsh、起一个 `web` profile、调本插件的 Host 路由、并用无头浏览器确认时钟按钮与设置页小节真的渲染出来。
依赖的扩展点只有四个：槽位 `conversation.input.right` / `shell.overlay`、composer 的
`[data-composer-card]` 与发送按钮的可访问名称、客户端命令 `ctx.commandUi`、Host 的
`webServer.register` 与 `tools.register`。核对方法见 [docs/UPSTREAM.md](docs/UPSTREAM.md)。

### 路线图

- 发布到插件市场（等仓库公开后提交）。

## 许可证

MIT © 2026 CYQ2007，见 [LICENSE](LICENSE)。贡献方式见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 参与贡献

- [CONTRIBUTING.md](CONTRIBUTING.md)（[English](CONTRIBUTING.en.md)）：本地开发、测试纪律、提交规范
- [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)：行为准则（中英双语）
- [SECURITY.md](SECURITY.md)：安全问题报告方式与安全边界

完整文档索引见 [docs/README.md](docs/README.md)。

### 路线图
> [架构](docs/ARCHITECTURE.md) · [上游跟进](docs/UPSTREAM.md) · [发布检查单](docs/RELEASING.md)
