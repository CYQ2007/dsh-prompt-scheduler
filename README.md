# 定时提示词（dsh-prompt-scheduler）

[![CI](https://github.com/CYQ2007/dsh-prompt-scheduler/actions/workflows/ci.yml/badge.svg)](https://github.com/CYQ2007/dsh-prompt-scheduler/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![npm](https://img.shields.io/npm/v/dsh-prompt-scheduler?label=npm)](https://www.npmjs.com/package/dsh-prompt-scheduler)

> English: [README.en.md](README.en.md)

把一条提示词排到 **DeepSeek 谷价时段** 再自动跑：到点后 DSH 内置的提醒引擎把提示词投递回当前会话，agent 自动开跑。省钱的本质是「模型调用发生在低谷时段（峰价的一半）」。

本插件是 DSH 持久化插件（宿主 `index.js` + 浏览器 `client.js`），计时与持久化**不自己实现**，全部委托 Host 服务 `@deepseek-ai/dsh-schedule`；峰谷规则**与 cost-meter 插件完全一致**，数据直接读 cost-meter 账本。

## 安装

需要一个已经装好 DeepSeek Harness（dsh）的 profile。任选一种：

- **插件市场 / npm（推荐，发布后）**：DSH → 设置 → 插件管理 → 从市场安装 `dsh-prompt-scheduler`（或 `dsh plugin --profile <profile> add dsh-prompt-scheduler` 后在插件管理里启用该 bundle）。
- **本地源码**：把本仓库目录当作插件 bundle 安装——`dsh plugin --profile <profile> add <本目录绝对路径>`，然后在插件管理里启用；等价于在插件管理里「从本地目录安装」。

安装后 DSH 会热加载；若界面没出现变化，刷新页面（Ctrl+R）或重启 DSH。卸载：在插件管理里禁用/移除本 bundle。

依赖与降级：需要 DSH 内置的 `@deepseek-ai/dsh-schedule`（提醒引擎，随 dsh 提供）。峰谷窗口优先读本机 `cost-meter` 插件的账本配置；没装 cost-meter 时回退到内置的 DeepSeek 官方规则（见下文），功能不受影响。

## ⚠️ 两条必须知道的限制

1. **需保持 DSH 运行。** 插件没有独立的常驻进程或系统计划任务，DSH 关闭期间不会有任何投递。
2. **错过的任务在下次启动补发（可能落入峰时）。** 如果到点时 DSH 没在运行（关机 / 休眠 / 进程被退出），提醒会在 DSH 下次启动后补发——这时很可能已经错过谷价时段，费用按实际调用时段计算。想让「省钱」真正生效，别在关机前留着谷时任务。

## 峰谷规则（对齐 DeepSeek 官方 / cost-meter）

- **峰时** = 命中 `peakWindows`（UTC 小时，半开区间 `[start, end)`，支持 `end <= start` 跨午夜），
  **且**不在北京周末，**且**不在中国法定节假日，**且**已过 `peakEffectiveAt`。
  当前官方窗口：UTC `01:00–04:00`、`06:00–10:00`（北京时间 `09:00–12:00`、`14:00–18:00`）。
- **谷时** = 非峰时的补集（没有固定窗口）：其余时段、周末、法定节假日全天谷价（半价）。
- **周末** = 北京时间周六 / 周日（自 `2026-08-22T16:00Z` 起生效）；**调休上班的周末仍算谷**（不查补班表，与官方口径一致）。
- **法定节假日** = `peakHolidays` 里的北京日历日全天谷价。
- `peakEffectiveAt` 之前 → **平价（base）**：无峰谷之分，按基础价计费。
- `peakEnabled: false` → 同样按平价处理。

## 数据来源（像 cost-meter 那样）

优先级：**插件 config 覆盖 > cost-meter 账本 > 内置常数**。

1. **cost-meter 账本**：读 `$DSH_HOME/storages/cost-meter/ledger.json`（缺省 `~/.dsh/storages/cost-meter/ledger.json`）的
   `config.peakEnabled / peakEffectiveAt / peakWindows / peakHolidays / peakTimeZone`。
   文件按 `mtimeMs + size` 缓存，没变化不会重复 parse（账本约 600 KB）。
2. **内置常数**（账本读不到 / 字段非法时）：UTC 窗口 `[{1,4},{6,10}]`、2026 年节假日表、
   `peakEffectiveAt = 2026-08-01T00:00:00Z`、周末全谷价生效 `2026-08-22T16:00:00Z`——即 cost-meter 当前默认值。
3. **插件 config 强制覆盖**：`peakWindows` / `peakHolidays`（一般不需要，用于调试或强制场景）。

> 在 cost-meter 设置页改峰谷配置，本插件会在下一次请求时自动跟随（账本 mtime 变了就重新读）。

## 使用

**先在输入框写好提示词，再决定什么时候发**——这是主流程（对话框只是「什么时候发」的确认板）：

1. 在会话输入框里把提示词写好（正常打字，不发送）。
2. 点输入框工具行右侧的**闹钟**图标（发送按钮左边，28×28 圆形；有草稿时提示语变成「定时发送这条提示词」）。
3. 对话框里会**以只读预览显示你已经写好的内容**（点一下或「编辑」可改）；时间默认选「谷时」：
   - 现在是谷价 → 直接显示「现在就是谷价时段，约 1 分钟后发送」；
   - 现在是峰价 → 显示下一次谷时（例如 `2026-11-04 18:00（4 小时后）`），到点才发；
   - 也可以切「自定义」选任意日期 + 时间，右侧 chip 会标出该时刻是**谷价 / 峰价 / 平价**，
     峰价时提示「下一次谷时」，过去的时间会被拦下。
4. 点「定时发送」→ 任务建立，**输入框里的草稿会被清空**（内容已经交给定时器了），对话框显示
   「已设定，将在 … 自动发送」并自动关闭。
5. **同一会话只排一条定时消息**。已有定时消息时再点闹钟，对话框进入「已有一条定时消息」状态：
   只显示这一条的目标时间和内容，给三个动作——`取消定时`、`替换定时`（改时间/改内容后替换旧的）、
   `改用输入框里的草稿`（新写了内容想顶掉旧的）；**没有"再建一条"的入口**。
   要排下一条，等这条发出去、agent 回复完再写（下一条本来就依赖上一条的回复）。
6. 到点后提示词自动回到会话并开始执行；该记录随即变为 `inactive`（一次性提醒，无需手动清理）。

`timeZone` 只用于**显示和自定义时间的解释**，不参与峰谷判定（峰谷用 UTC 窗口 + 北京日历，与官方账单一致）。

## 界面（client.js）

两个座位，全部由 DSH 主题变量驱动，深浅色自动跟随：

- **`conversation.input.right`**（`prompt-scheduler-button`，order 15）
  - 28×28 圆形图标按钮，对齐宿主输入框工具行：`--dsw-specific-selector` 底、
    hover `--dsw-alias-interactive-bg-hover-solid`、16px 线性闹钟、`aria-label`。
  - 右上角小圆点 = 本会话已有一条待发送的定时消息（挂载/变更时读一次 `/list`，只算 active）。
- **`shell.overlay`**（`prompt-scheduler`，order 60）—— 对话框宿主，两种形态：
  - **新建**：壳体照抄宿主 `Modal` 原语（`--dsw-alias-bg-mask-1` 遮罩、`--dsw-alias-bg-layer-2` 面板、
    `--dsw-radius-panel` 圆角、`--dsw-elevation-prominent` 投影、24px 侧距、16px 标题、28px 关闭键）；
    Prompt 区是有草稿时的只读预览（5 行截断 + 「编辑」），空草稿时才是多行输入框；
    时间区是宿主 segmented 样式 + 谷价/峰价 chip（`color-mix` 10% 底色）+ 一行规则与数据来源；
    footer 是 `取消` / `定时发送`。
  - **已有一条**：标题变「已有一条定时消息」，正文顶部一条 `将在 … 发送` 的状态行，prompt 区显示这条内容，
    时间区用于选择替换后的时间，footer 是 `取消定时`（左，危险色） / `关闭` / `替换定时`。
  - 交互：Esc / 点遮罩关闭；关闭后焦点回到闹钟按钮；`prefers-reduced-motion` 下关闭过渡。
  - 文案：按 `ctx.locale` 当前语言取中/英字典，未取到回退浏览器语言。

## 配置

`cordis.patch.yml` 里本插件的 config（普通对象，非法值一律回退默认，不抛错）：

```yaml
- id: prompt-scheduler
  config:
    # 展示时区（IANA；只影响 UI 文案与自定义时间的解释，不影响峰谷判定）
    timeZone: Asia/Shanghai
    # 可选：投递文本前缀；空字符串表示不拼接（默认）
    promptPrefix: ''
    # 可选：强制覆盖（一般不用；缺省跟随 cost-meter 账本里的峰谷配置）
    # peakWindows:
    #   - start: 1
    #     end: 4
    #   - start: 6
    #     end: 10
    # peakHolidays: []
```

| 字段 | 非法/缺失时 |
|---|---|
| `timeZone` | 回退 `Asia/Shanghai`（用 `Intl.DateTimeFormat` 构造校验） |
| `promptPrefix` | 非字符串视为空；自动 trim |
| `peakWindows` | 非法（非数组 / 越界 / `start === end`）→ 忽略，回退账本/builtin |
| `peakHolidays` | 非法日期 → 忽略；`null` 表示显式「没有节假日」 |
| 未知字段（如旧版 `offPeakWindows`） | 忽略 |

`promptPrefix` 非空时，真正投递的提示词是 `<prefix>\n<prompt>`。

## 内部 HTTP 接口（Host ⇄ 浏览器端）

Host 注册 `kind: 'prefix'` 路由 `/__dsh-prompt-scheduler`：

- 只接受 `POST`（其他方法 405）
- 必须带请求头 `x-dsh-prompt-scheduler: 1`（CSRF 门，否则 403）
- 请求体为 JSON，上限 256 KiB（超限 413，解析失败 400）
- 响应统一 `application/json; charset=utf-8` + `Cache-Control: no-store`，正文 `{ok:true,...}` / `{ok:false, code, message}`
- 业务失败仍走 HTTP 200 + `ok:false`；协议层错误才用 4xx/405

### `POST /presets`（`/config` 同体）

```json
{ "ok": true,
  "source": "cost-meter",
  "timeZone": "Asia/Shanghai",
  "nowMs": 1762312320000,
  "nowLocal": { "date": "2026-11-04", "time": "13:52:00" },
  "peakEnabled": true,
  "peakWindowsUtc": [{ "start": 1, "end": 4 }, { "start": 6, "end": 10 }],
  "peakWindowsLocal": [{ "start": "09:00", "end": "12:00" }, { "start": "14:00", "end": "18:00" }],
  "peakHolidays": ["2026-09-25", "..."],
  "phaseNow": { "phase": "offpeak", "weekend": false, "holiday": false, "label": "谷时",
                "endsAtMs": 1762322400000,
                "endsAtLocal": { "date": "2026-11-04", "time": "18:00:00" },
                "minutesUntil": 247 },
  "nextOffPeak": { "atMs": 1762322400000, "at": "2026-11-04T10:00:00.000Z",
                   "date": "2026-11-04", "time": "18:00:00", "minutesUntil": 247 },
  "nextPeak": { "atMs": 1762304400000, "at": "2026-11-04T05:00:00.000Z",
                "date": "2026-11-04", "time": "13:00:00", "minutesUntil": 0 },
  "offPeakNote": "峰时：北京时间 09:00–12:00、14:00–18:00；其余时段、周末与法定节假日全天为谷价。" }
```

- `source`：`cost-meter`（读了账本）/ `builtin`（回退内置常数）/ `plugin-config`（插件 config 强制覆盖）。
- `phaseNow.endsAtMs` = 当前相位结束、下一相位开始的时刻。
- `nextOffPeak`：当前不是峰时且 `now+60s` 仍在非峰时 → `nowMs+60s`；若这 60 秒会**跨进峰时**、或当前就是峰时 → 真正的下一个谷时起点（例如北京 18:00），**不会**返回一个峰时时刻。它与 `/create`、工具的 `when:'offpeak'` 用的是同一个函数。
- `nextPeak`：当前不在峰时 → 下一次进入峰时的时刻；**当前已在峰时 → `null`**。
- `phaseNow.label`：`谷时` / `峰时` / `平价`。
- `nextOffPeak` / `nextPeak` 在无法确定时（例如 `peakEnabled:false`）为 `null`。

### `POST /phase`

请求 `{ date?: 'YYYY-MM-DD', time?: 'HH:MM[:SS]', at?: RFC3339 }`（按展示时区解释 date/time；都不传则用现在）：

```json
{ "ok": true, "at": "2026-11-05T00:30:00.000Z", "date": "2026-11-05", "time": "08:30:00",
  "phase": "offpeak", "weekend": false, "holiday": false, "label": "谷时",
  "minutesUntil": 1000,
  "nextOffPeak": { "date": "2026-11-05", "time": "08:31:00", "atMs": 0, "at": "..." } }
```

非法日期 / 时间 → `{ok:false, code:'invalid_time', message:'请输入有效的日期和时间'}`。

### `POST /create`

```json
{ "sessionId": "...", "prompt": "...", "title": "可选",
  "when": "offpeak | now",                       // 可选；给了 when 则忽略 date/time
  "date": "YYYY-MM-DD", "time": "HH:MM[:SS]",     // 主路径（展示时区）
  "at": "2026-12-31T01:00:00+08:00",              // 或容错路径：RFC3339 直接透传
  "replace": true }                               // 可选：先删掉本会话已有定时消息再建
```

返回 `{ok:true, record:{id, kind:'at', title, prompt, scheduledAt, phase}}`，`record.phase` 是**目标时刻**的相位。

**同一会话同一时间只允许一条定时消息**（下一条提示词要等上一条 agent 回复后才能写出来，多条排着只会乱）：

- 该会话已有 active 定时任务且没传 `replace:true` → 直接拒绝，**不会创建任何东西**：
  `{ok:false, code:'already_scheduled', message:'本会话已有一条定时消息，先取消或替换它。'}`
- `replace:true`：先 `schedule.list({sessionId})` 拿到该会话所有 active（历史遗留的多条也一起清），
  逐个删除，全部删成功后才创建新的；某个删除失败会继续尝试其余，最终报
  `{ok:false, code:'replace_failed', message:'替换旧定时消息失败：…'}`，**不会带着半删状态去创建**。
- `list` 行为不变：返回 `items`（客户端自己取第一条 active 当 pending），active/inactive 语义原样。

时间语义：

- `when:'offpeak'`：服务端按官方峰谷规则算出**真正的谷时**（推荐，模型不用自己算时区）：`now+60s` 若仍是非峰时就用它；若这 60 秒会跨进峰时（例如 13:59:30 距 14:00 进峰只有 30 秒），就顺延到下一个谷时起点（北京 18:00）。目标是峰时的概率为 0。
- `when:'now'`：尽快执行（`now+60s`，给提醒引擎留调度余量）；语义就是「现在发」，允许落进峰时。
- `schedule` 服务缺失 → `schedule_unavailable`；`schedule.create` 的错误码（`not_future` / `invalid_time_zone` …）原样透传。
- 并发说明：单条检查与创建是两步，`schedule` 服务自身有串行队列，但极端并发下仍可能两条同时通过检查；
  这个窄窗口接受（客户端是串行操作的），单请求内顺序严格：先查 → 必要时先删 → 再建。

### `POST /list`

`{sessionId?}`（省略 = 全部）→ `{ok:true, items:[{id,kind,title,prompt,scheduledAt,sessionId,status,lastDelivery?}], phaseNow, nextOffPeak}`。

### `POST /delete`

`{sessionId, id}` → `{ok:true, deleted:true}`；未找到 `{ok:false, code:'schedule_not_found', message}`。

### 错误码

| code | 含义 |
|---|---|
| `invalid_session` | `sessionId` 缺失或不是非空字符串 |
| `invalid_prompt` | `prompt` 为空（trim 后） |
| `invalid_time` | 日期 / 时间 / `at` 非法（`/create`、`/phase` 同） |
| `already_scheduled` | 本会话已有 active 定时消息，且没传 `replace:true`（不会创建任何东西） |
| `replace_failed` | `replace:true` 时删除旧任务失败（继续尝试其余，但**不会**创建新任务） |
| `schedule_unavailable` | Host 的 `schedule` 服务不可用 |
| `schedule_not_found` | `/delete` 未找到该定时任务 |
| `peak_unavailable` | 无法计算目标时间（理论上不出现） |
| `not_future` / `invalid_time_zone` / `invalid_rule` / `subagent_session` … | `schedule.create` 的原始错误码，原样透传 |
| `forbidden` / `method_not_allowed` / `invalid_json` / `payload_too_large` / `unknown_subpath` | HTTP 协议层错误（403 / 405 / 400 / 413 / 404） |
| `tool_failed` | 工具执行的兜底错误码（工具永远不会抛异常） |

## agent 工具 `prompt_schedule`

```json
{ "action": "create", "prompt": "跑一遍单元测试并总结失败项", "when": "offpeak" }
{ "action": "create", "prompt": "明早看日志", "date": "2026-11-05", "time": "09:00" }
{ "action": "create", "prompt": "换个时间的任务", "when": "offpeak", "replace": true }
{ "action": "list" }
{ "action": "cancel", "id": "sched-1" }
```

- `create` 不传 `sessionId` 时用调用它的会话（`exec.agent.session.id`）；缺 `title` 由 prompt 首行派生。
- 同一会话同一时间只允许一条定时消息：已有 active 时 `create` 返回 `already_scheduled`；
  换时间/换内容传 `replace:true`（先删掉该会话所有 active 再建新的）。
- `when:'offpeak'` 让模型不用自己算时区/峰谷（推荐），目标保证不是峰时；也可显式传 `date`+`time`（展示时区）或 `at`（RFC3339）。
- `list` 不传 `sessionId` 时默认当前会话，并顺带返回 `phaseNow` / `nextOffPeak`，跑一次就知道现在是不是谷价。
- 所有失败都返回 `{ok:false, code, message}`，**不会抛错**。

## 时间 / 峰谷计算

- `lib/peak.js`：峰谷纯函数（`phaseAt` / `nextTransition` / `nextOffPeakStart` / `windowTexts` / `readCostMeterPeak` / `resolvePeakConfig` / `normalizeConfig`），
  算法照抄 cost-meter：北京日历用固定 UTC+8、窗口用 UTC 整点小时、周末/节假日优先于窗口、`peakEffectiveAt` 门控。
- `lib/time.js`：展示时区工具（`zonedNow` / `formatInZone` / `instantFromWallClock` / `normalizeLocalTime` / 解析器），
  只用 `Intl.DateTimeFormat(..., { timeZone })` 取墙钟，绝不读宿主进程本地时区。
- 账本读取带缓存（`mtimeMs + size`），文件没变不重复 parse。

## 开发 / 自检

```powershell
node --check index.js
node --check lib/time.js
node --check lib/peak.js
node test/time.test.mjs     # 展示时区工具
node test/peak.test.mjs     # 峰谷规则 / 账本读取与缓存 / config 覆盖
node test/host-smoke.mjs    # Host 路由 + 工具冒烟（假 ctx / 假 req-res）
# Host 层不允许有 timers（投递是 reminder 引擎的事）
Select-String -Path index.js,lib/*.js -Pattern 'setInterval|setTimeout'   # 应无输出
```

> 沙箱里不要用 `node --test` 的 runner（它会 spawn 子进程、可能被 EPERM 拦掉）；直接 `node test/xxx.test.mjs` 跑。

## 文件

```
index.js             Host 入口（路由 + 工具 + 生命周期清理）
lib/peak.js          峰谷规则 + cost-meter 账本读取（带 mtime 缓存）
lib/time.js          展示时区工具（Intl 墙钟 / 墙钟→时刻 / 解析）
test/time.test.mjs   展示时区工具单测
test/peak.test.mjs   峰谷规则单测
test/host-smoke.mjs  Host 冒烟
client.js            浏览器端（输入框闹钟按钮 + 对话框）
```

## 已知限制

- v1 只有一次性提醒，没有重复规则。
- 补发语义由 DSH reminder 引擎决定；本插件只保证不自己计时、不自己持久化。
- **「谷时」模式保证目标时刻是谷价**：若当前仍是谷时但 1 分钟后就会进峰（例如 13:59 点「谷时」），
  目标会顺延到**下一次真正的谷时**（如 18:00），不会刚好跨进峰时。
- `when:'now'`（工具用）刻意保持 `now+60s`：语义就是"现在发"，允许落在峰时。
- `nextPeak` 在**当前已是峰时**时返回 `null`（没有"下一次进峰"可言），UI 不依赖它。
- 峰谷以 cost-meter 账本的 `config` 为准；若 cost-meter 尚未创建账本或字段非法，回退到内置常数（当前与官方一致）。
- 官方规则若再变（窗口 / 节假日 / 生效时刻），需同步更新 `lib/peak.js` 的 builtin 常数——有账本时优先级更高，通常跟随 cost-meter 即可。
- 不查调休补班表：北京周六 / 周日一律谷价（与官方/cost-meter 口径一致）。
- 不处理闰秒；夏令时跳变的小时按就近时刻处理（不会崩，但存在理论歧义）。
- 显示时区与计费无关：`timeZone` 只影响 UI 文案和自定义时间解释。
- 浏览器端的视觉验收需要人工看一眼；Host 侧路由/峰谷规则由单测与冒烟覆盖（`test/`）。

## 目录结构

```
index.js             Host 入口：HTTP 路由 + agent 工具 + 生命周期清理
lib/peak.js          峰谷规则（读 cost-meter 账本 / 内置官方规则）+ 相位计算
lib/time.js          展示时区工具（Intl 墙钟 ↔ 时刻，不读宿主本地时区）
client.js            浏览器端：输入框闹钟按钮 + 两个座位的注册
cordis.patch.yml     插件 bundle patch（一行 loader entry + 默认 config）
locale/{zh,en}.json  插件管理页显示的标题/描述
icon.svg             插件图标
test/                time 单测 / peak 单测 / Host 路由与工具冒烟
docs/ARCHITECTURE.md 设计与数据流说明
docs/RELEASING.md    发布检查单
```

## 许可证

MIT © 2026 CYQ2007，见 [LICENSE](LICENSE)。

## 贡献

欢迎 issue 与 PR：提 bug 请带上 dsh 版本、操作系统和复现步骤；改代码前请先看
[CONTRIBUTING.md](CONTRIBUTING.md)（分支、提交信息、测试要求）。
