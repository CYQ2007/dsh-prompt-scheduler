# 定时按发送（dsh-prompt-scheduler）

[![CI](https://github.com/CYQ2007/dsh-prompt-scheduler/actions/workflows/ci.yml/badge.svg)](https://github.com/CYQ2007/dsh-prompt-scheduler/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![npm](https://img.shields.io/npm/v/dsh-prompt-scheduler?label=npm)](https://www.npmjs.com/package/dsh-prompt-scheduler)

**给输入框的发送按钮旁加一个定时**：到点由插件替你按下发送，发出去的是**那一刻输入框里的内容**。

English: [README.en.md](README.en.md)

![发送按钮旁的时钟按钮，上方浮出已设定时的小卡片](docs/preview.svg)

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

前置条件只有一条：**已经装好 DeepSeek Harness（dsh）并能正常打开它的界面**。
不需要额外装 Node，也不需要管理员权限。

### 先搞清一件事：命令在哪里运行

本文档里的 `powershell` 代码块，都在 **Windows 的终端**里运行，**不是在 dsh 的聊天框里**：

- 按 `Win + X` → 选「终端」或「Windows PowerShell」；
- 一次粘一行、回车执行；
- 如果提示 `dsh : 无法将"dsh"项识别为...`，说明这台机器没有 `dsh` 命令行——直接用**方式一**（界面安装），效果一样。

### 方式一：在 dsh 界面里装（推荐，不用敲命令）

1. 打开 dsh，点左侧 **插件**；
2. 右上角 **添加插件**；
3. 输入框里填包名：

   ```
   dsh-prompt-scheduler
   ```

4. 右下角「安装源」保持默认（中国大陆镜像源）；如果刚发了新版本而这里说"已是最新"，把它切到**官方源**再点一次；
5. 点 **安装**，等它跑完；
6. **完全退出 dsh 再打开**（Host 半边只在启动时注册路由）；
7. 回到 **插件** → 找到「定时按发送」→ 确认状态是**运行中**。

同一个对话框还能装另外两种来源（适合开发者）：

| 来源 | 填什么 | 装到的是 |
|---|---|---|
| 本地目录 | `<你克隆仓库的目录>`（例：`D:\code\dsh-prompt-scheduler`） | **你本地这份**，改代码后重启 dsh 即生效 |
| GitHub 仓库 | `https://github.com/CYQ2007/dsh-prompt-scheduler` | **远端仓库最新提交**；本地改了没 push 时别用这条 |

### 方式二：命令行

先确认这台机器有 `dsh` 命令（桌面版通常已经带在 PATH 里）：

```powershell
dsh --version
```

有版本号才继续。`desktop` 是桌面版默认的 profile 名，不确定就按 `dsh plugin --help` 的提示取：

```powershell
# 装最新版
dsh plugin --profile desktop add dsh-prompt-scheduler

# 钉死某个版本（发布记录见 CHANGELOG.md）
dsh plugin --profile desktop add dsh-prompt-scheduler@0.5.7

# 装本地源码（开发/调试用）
dsh plugin --profile desktop add link:"D:\code\dsh-prompt-scheduler"

# 卸载
dsh plugin --profile desktop remove dsh-prompt-scheduler
```

> `dsh plugin` 实际是把参数转发给该 profile 目录里的 pnpm，所以 `add` / `remove` / `why` 这些写法都成立。
> 装完同样要**重启 dsh**。

### 装完 / 升级后的检查清单

- [ ] **重启 dsh** —— Host 半边只在启动时注册 `/__dsh-prompt-scheduler` 路由；
- [ ] **插件** → 「定时按发送」状态为**运行中**；
- [ ] 输入框右侧能看到时钟按钮；输入 `/timer` 能看到「定时发送…」这一项；
- [ ] 设一个 1 分钟的定时，到点自动发出 —— 这是唯一的最终验收。

⚠️ **升级方式不要混**：从 npm 装的和本地目录（`link:`）装的会互相覆盖。开发调试用本地目录，日常使用用 npm 版。

## 使用（三步）

1. 在输入框里写好内容（可以先不发）。
2. 点发送按钮**左边那个时钟按钮**，或在输入框里输入 `/timer`（`/timer-off` 取消）/点击输入框左下角“+”。
3. 选「谷时」或「自定义」时间 → 设定。按钮上出现小圆点表示已定时；再点开可以「改时间 / 取消定时」。

到点自动按发送，页面需要保持打开。

## 边界

| 情况 | 行为 |
|---|---|
| 到点时**输入框为空** | 不发送，定时自动取消 |
| 到点时**已过期超过 5 分钟** | 不补发，直接取消（避免把过期内容发出去） |
| 到点前**你自己手动发了** | 定时立即取消 |
| **页面关闭 / 电脑睡眠** | 定时不会触发（发送动作发生在浏览器里） |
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

要改的话，配置文件在（`<用户名>` 换成你自己的）：

```
C:\Users\<用户名>\.dsh\profiles\desktop\cordis.patch.yml
```

用记事本 / VS Code 打开，在文件末尾加一段（注意缩进是两个空格），保存后**重启 dsh**：

```yaml
- id: prompt-scheduler
  config:
    timeZone: Asia/Shanghai
```

可选字段：`peakWindows`（UTC 峰时窗口）、`peakHolidays`（节假日）、`peakEffectiveAt`（峰谷生效时刻）。
改坏了也不要紧：插件读不到就回退内置规则，不会因此启动失败。

## 到点没发出去？先看事件日志

插件把每个决策点写进一个文件，不用点界面就能查（**在 Windows 终端里运行**）：

```powershell
# 看最近 20 条
Get-Content "$env:USERPROFILE\.dsh\storages\prompt-scheduler\events.log" -Tail 20

# 文件位置（实际路径，$DSH_HOME 就是这个目录）
# C:\Users\<用户名>\.dsh\storages\prompt-scheduler\events.log
```

每行一个 JSON，超过 256 KiB 自动滚成 `events.log.1`：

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
| `/snapshot` | `{}` | 峰谷快照（相位、下次谷时/峰时、规则来源） |
| `/snapshot` | `{date, time}` 或 `{at}` | 同一份快照，另加 `target`（该时刻的相位） |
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
index.js              Host 入口，只做装配（读配置 → 建 store/events → 注册路由与工具）
lib/routes.js         路由层：7 个子路径 → 业务操作 → JSON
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
locale/{zh,en}.json   插件管理页标题/描述/详情页
docs/DETAIL*.md       插件详情页（一行图 + 预览 SVG）
test/                 单测（time / peak / host-smoke）
scripts/              语法检查 / client 静态检查 / 包清单检查
```

### 自检

**这一节只给改代码的人**：先把克隆下来的仓库 `cd` 进去（示例路径换成你自己的），需要 Node ≥ 22 与 npm：

```powershell
# 换成你克隆仓库的位置
cd "D:\code\dsh-prompt-scheduler"
npm run check           # 语法 + client 静态检查（元素当组件这类只会在运行时炸的写法）
npm run check:manifest  # 包清单 / locale / 详情页 / files 白名单
npm test                # 7 + 22 + 125 条断言
npm run pack:dry        # 看会进包的文件
```

从 npm 安装的用户没有源码目录，**不需要跑这些**。四条命令都不用先 `npm install`——本仓库没有任何运行时依赖。

### 兼容版本

已声明并在真机验证：dsh `0.2.1-rc.5`、`0.2.2-rc.1` ～ `0.2.2-rc.5`。
依赖的扩展点只有四个：槽位 `conversation.input.right` / `shell.overlay`、composer 的
`[data-composer-card]` 与发送按钮的可访问名称、客户端命令 `ctx.commandUi`、Host 的
`webServer.register` 与 `tools.register`。核对方法见 [docs/UPSTREAM.md](docs/UPSTREAM.md)。

### 路线图

- 发布到插件市场（等仓库公开后提交）。

## 许可证

MIT © 2026 CYQ2007，见 [LICENSE](LICENSE)。贡献方式见 [CONTRIBUTING.md](CONTRIBUTING.md)。

> 长期项目文档：[规划与里程碑](docs/PLAN.md) · [决策记录](docs/DECISIONS.md) · [当前进展](docs/PROGRESS.md) ·
> [架构](docs/ARCHITECTURE.md) · [上游跟进](docs/UPSTREAM.md) · [发布检查单](docs/RELEASING.md)
