# Changelog

本项目的重要变更记录在此文件。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [Unreleased]

暂无。

## [0.8.4] - 2027-01-01

### Fixed

- 修复 2027 元旦等节假日被误判为峰时：内置 `DEFAULT_PEAK_HOLIDAYS` 补齐 2027 年公众假期（与当前 `dsh-cost-meter` 的 `DEFAULT_PEAK_HOLIDAYS` 对齐，2026+2027 共 39 天）；同时修复设置页保存空 `peakHolidays` 会写入 `[]` 并压掉 cost-meter 账本节假日的问题——空列表/空串现在表示不覆盖，`configSet` 清空或原样保存生效列表时不再落盘覆盖，`configRead` 返回当前生效列表。用真实 profile 数据验证 2027-01-01 17:29 北京判定为 `offpeak / holiday`（cost-meter 读到 39 个节假日）。
- 修复 DSH 0.4 新建对话页用工作区选择器切换时草稿被搬走/覆盖的问题：插件监听 `dsh.conversation.*` 的草稿持久化写入，发现“源会话被清空 + 同一份完整 `DraftSnapshot` 写入并覆盖另一空白会话”时恢复两边草稿（纯文字、引用、引号、命令芯片无损；源草稿带附件时保守跳过，不破坏 DSH 的附件绑定）。不同工作区的新对话可以各自保留草稿并同时定时；隔离 dsh 0.4.0-rc.1 / 0.4.0-rc.2 实测：A/B 同刻到点分别发出 `draft-B`（当前会话 `button`）与 `draft-A`（`composer-input`），伪模型收到两条对应消息。

### Changed

- 兼容矩阵（`dsh.compatibility.dshReleases`）新增 `0.4.0-rc.2`（2026-12-29，已进入 stable feed 与 npm `next`）：仅修复新建文件权限与结束轮次分叉按钮显示，未触及本插件契约；README 的已验证列表补上 rc.2。`compat-smoke` 渲染检查在当前 Edge 159 的 `--dump-dom` 返回空时回退到 Playwright，rc.1/rc.2 均 9/9；`e2e` 13/13（设置页小节仍 SKIP）。
- 兼容矩阵新增 `0.4.1-alpha.1`（2026-12-30，alpha）：默认改为智能体模式（`ptc`），原标准模式改名传统模式（`standard`）且默认关闭，极简模式隐藏，内置创造模式（`cordis`）移除并别名到 `standard`；新增 `agentPresets.select`（替代 `recompose`）和按预设启用 `tool-cua`。本插件依赖的 composer 输入机与 client slots 未变；隔离 npm alpha.1 的 `compat:smoke` 9/9、`e2e` 13/13，草稿保护 + 同刻定时端到端通过。真实标准/创造模式会话各复制一份到隔离 alpha.1：历史都能正常打开（界面显示传统模式），创造会话成功续聊；标准会话仅因隔离环境未登录旧的 `deepseek-account` 模型而提示登录，不是预设迁移故障。

## [0.8.3] - 2026-12-27

### Changed

- 兼容矩阵（`dsh.compatibility.dshReleases`）新增 `0.4.0-rc.1`（2026-12-26，0.4.0 首个 RC，已进 stable/develop feed）：汇总了自 0.3.0-rc.5 以来 0.4 系列的大更新（会话全文搜索、辅助模型配置、多工作区目录、上下文压缩、Cordis Fiber、PTC scoped-repl、Forge 服务拆分等），均未破坏本插件依赖的 composer 输入机与 client slots。隔离 npm 环境 `compat:smoke` 9/9、`e2e` 13/13；VM 内 dsh web + 伪模型三会话同一时刻到点 3/3 `sent`（当前会话 `button`，`latencyMs=9`，事件落盘晚约 1.09 s；后台 `composer-input`，`latencyMs=1426/1450`，VM 当时较慢），草稿全清、当前视图不变、伪模型收到三条对应消息、无 pageerror。详见 `docs/UPSTREAM.md`。

## [0.8.2] - 2026-12-26

### Changed

- 兼容矩阵（`dsh.compatibility.dshReleases`）新增 `0.4.0-alpha.2`（2026-12-26，develop；上游实际没有发布 rc.2）：会话全文搜索、长会话流畅度、上下文压缩、Cordis Fiber 任务与 PTC scoped-repl 等改动与本插件无关。隔离 npm 环境 `compat:smoke` 9/9、`e2e` 13/13；VM 内 dsh web + 伪模型三会话同一时刻到点 3/3 `sent`（当前 `button` 14 ms，后台 `composer-input` 514/545 ms），草稿全清、当前视图不变、伪模型收到三条对应消息、无 pageerror。详见 `docs/UPSTREAM.md`。

## [0.8.1] - 2026-12-26

### Changed

- 兼容矩阵（`dsh.compatibility.dshReleases`）新增 `0.3.0-rc.5` 与 `0.4.0-alpha.1`：
  - `0.3.0-rc.5`（2026-12-23，stable）：上游只改了 pwsh 工具省略 `description` 与前台命令超时转后台的状态显示。隔离跑 `compat:smoke` 9/9、`e2e` 13/13；虚拟机内 dsh web + 伪模型实测三会话同一时刻到点 3/3 `sent`（当前会话 `button` 24 ms，后台 `composer-input` 324/333 ms），草稿全清、当前视图不变、无页面异常。
  - `0.4.0-alpha.1`（2026-12-23，develop）：上游大更新（Agent/SubAgent、Cordis 事件监听、工具注册表等重构）。本插件依赖的 `ctx.inject`、`ctx.get('slots')`、`slots.inject`、`sessions.retain`/`sessions.binding`/`conversation.input.for` 未变；隔离跑 `compat:smoke` 9/9、`e2e` 13/13；虚拟机内三会话同一时刻到点 3/3 `sent`（当前 `button` 23 ms，后台 `composer-input` 456/486 ms），草稿全清、当前视图不变、伪模型收到三条消息、无 pageerror。详见 `docs/UPSTREAM.md`。

## [0.8.0] - 2026-12-19

### Added

- **多会话同时定时 / 跨会话自动发送**：别的会话到点时不再只能切过去点按钮。现在通过 DSH 自己的
  会话级 composer 输入机提交：`sessions.retain(id, {source:'draft', connection:false})` →
  `conversation.input.for(binding.ctx).submit('queue','click')`。它不依赖目标视图挂载、不切当前视图，
  多个会话同一时刻到点各自提交；发的是目标会话当时已持久化的草稿，不保存/预览消息快照。
  提交成功后 DSH 清内存草稿，插件再清掉目标会话的持久化 `dsh.conversation.<id>.draft`（保留 view 等其它偏好）；
  提交失败（输入机保留草稿）记 `press-failed`，不清草稿、不清 deadline，宽限期内重试。
- 当前会话仍优先点真实发送按钮 / 合成 Enter；视图未挂载或两者都没命中时，同一路径回退到会话输入机，
  不再直接误报 `press-failed`。
- Host `/timer` 的 `otherTimers` 改为返回**全部**其它会话的 deadline（原先前 5 条），按到点时间升序；
  这是跨会话调度器的完整输入。

### Fixed

- 多标签页抢占标记现在带标签页 owner：同一标签页在 `press-failed` 后的重试仍归自己（以前会误判
  `claimed-elsewhere` 并清掉 deadline）；别的标签页仍只记 `claimed-elsewhere`，不会重复发送。
  `handleForeignDeadlines` 现在也参与抢占，避免两个标签页同时向同一个后台会话提交。

### Changed

- 卡片里「其他会话还有 N 个定时」按运行时能力显示：有会话输入机（dsh `0.2.2-rc.1` 起）说「到点也会替你发送」；
  没有该接口的旧版（如 `0.2.1-rc.5`）如实说「旧版 dsh 只能尝试发送，可能切换当前会话」。
- 旧版 dsh 没有会话输入机接口时保留原回退顺序：draftMirror 直连 `session.prompt` → 切视图点真实按钮再切回。

### Tests

- `client-dom` 9 → 13：新增跨会话输入机提交（清草稿/清 deadline/不点当前按钮/清持久化草稿）、
  两个别的会话同一时刻各提交一次、当前会话发送键缺失时回退输入机、提交失败保留草稿与 deadline。
- `host-smoke` 148 → 150：`otherTimers` 返回全部 7/7 且按时间升序。
- 在隔离 dsh `0.3.0-rc.4` 上实跑 3 个会话（A/C 后台、B 当前）同一毫秒到点：3/3 回报
  `sent` / `method: composer-input`，延迟约 75/396/418 ms，3 个草稿全部清空、3 个会话都进入真实对话、
  当前会话仍是 B、剩余定时 0、页面无异常。普通真实点击 `e2e` 仍 13/13。
- 向下兼容核实：源码核对该输入机接口自 dsh `0.2.2-rc.1` 起存在；在隔离 dsh `0.2.2-rc.5`（兼容矩阵里
  最老的 0.2.2 rc）实跑同一 3 会话同一毫秒测试：3/3 `sent` / `composer-input`，延迟约 80/611/654 ms，
  草稿全清、当前会话不变、剩余定时 0、无页面异常。`0.2.1-rc.5` 的客户端包没有该接口，自动走旧回退。

## [0.7.12] - 2026-12-18

### Added

- `compatibility` 写入 `0.3.0-rc.3` 与 `0.3.0-rc.4`：两者都在隔离实例里跑完 `compat:smoke`
  （9/9）与真实点击 `e2e`（13/13），详见 `docs/UPSTREAM.md`。上游这两版的发布说明里没有涉及
  本插件的变更（rc.3 是 CUA 默认启用与修复，rc.4 只放宽了 Bash 工具的 `description` 参数）。

## [0.7.11] - 2026-12-14

### Added

- `compatibility` 写入 `0.3.0-rc.1` 与 `0.3.0-rc.2`：两者都在隔离实例里跑完 `compat:smoke`
  （9/9）与真实点击 `e2e`（13/13），详见 `docs/UPSTREAM.md`。

### Fixed

- 兼容性与端到端脚本在 Windows 上装 dsh 时直接报 `spawnSync npm ENOENT`：`npm` 在 Windows 是
  `npm.cmd` 垫片，`spawnSync` 不会执行它。改为优先用当前 Node 的 `npm_execpath`（`node npm-cli.js`），
  退回 `npm.cmd` + shell；逻辑收到 `scripts/lib/dsh-harness.mjs` 一处，`compat-smoke` 复用。

### Notes

- 自本版起 npm 发布带 **provenance 来源签名**（workflow 里 `npm publish --access public --provenance`）；
  `0.7.10` 早于这次 CI 改动。

## [0.7.10] - 2026-12-13

### Added

- `scripts/compat-smoke.mjs`：跨版本兼容性冒烟（隔离安装 dsh → 起 web profile → 调 Host 路由 →
  校验工具注册 → 可选无头渲染）。已验证 0.3.0-rc.1：9/9。
- `scripts/e2e.mjs`：真实点击的端到端测试（Playwright + 本机 Edge/Chrome）：开卡片、谷时设定、
  取消、自定义日期/时间、滚轮确认，并监听页面异常；支持 `--with <插件>` 与其它插件共存。
  已验证 0.3.0-rc.1：13/13（设置页入口不可识别时自动跳过该场景）。
- 诊断字段 `tool`（`registered` / `error`）：工具契约若再变，设置页与 `/diagnostics` 可直接看到注册失败原因。

### Changed

- README 不再罗列"验证过的 dsh 版本"——上游迭代太快，列表必然过期；改为"支持 0.2.1-rc.5 及之后，
  以两条自动化结果为准"，具体结论记录在 `docs/UPSTREAM.md` 与 CHANGELOG。
- README 补「环境要求」，`peakWindows` 写明为 **UTC 小时区间**；标语改为与事实一致的"按钮在输入框
  右下角那一排、模型选择的左边"。

### Notes

- 测试工具只在仓库里，**不进 npm 包**（`files` 白名单仍只有运行时代码）。
- 本地与 CI 的 npm 发布策略见 `docs/RELEASING.md` §3.6（OIDC 失败时 Release 保持绿、本机补发）。


## [0.7.9] - 2026-12-11

### Fixed

- **CI 第二处过期断言**：`peak.test.mjs` 的 `normalizeConfig` 用例仍期待默认时区是
  `Asia/Shanghai`；改为与 `systemTimeZone()` 比较后，本地（Asia/Shanghai）与 CI（UTC）都成立。

## [0.7.8] - 2026-12-11（未发布：CI 发现第二处过期断言，内容并入 0.7.9）

### Fixed

- **CI 失败：`time.test.mjs` 的"非法时区回退"断言过期**。时区默认值改为系统时区后，
  非法值的回退目标不再是写死的 `Asia/Shanghai`；测试改为与 `systemTimeZone()` 比较
  （CI 机器是 UTC，本地是 Asia/Shanghai，两边都成立）。

## [0.7.7] - 2026-12-11（未发布：CI 发现测试断言过期，内容并入 0.7.8）

### Changed

- **时区默认跟随系统**：以前默认固定写死 `Asia/Shanghai`，与"定时本来就是按系统时间"的直觉不符。
  现在 `timeZone` 缺省时取操作系统时区（`Intl.DateTimeFormat().resolvedOptions().timeZone`），
  取不到才回退 `Asia/Shanghai`。峰谷判断仍按 DeepSeek 的 UTC 规则，时区只影响**显示**。
- **设置页的时区改为下拉选择**：第一项「跟随系统（当前时区）」，另有 8 个常用时区；
  不再要求手动输入 IANA 字符串（写错会被拒绝）。选择「跟随系统」保存空串，即回到系统时区。

### Docs

- README / README.en 同步：默认时区、下拉选择、`config.json` 优先级与"不改 cordis.patch.yml"的说明。
- `.gitignore` 删掉已移出仓库的逐文件条目，改为保留 `notes/`、`internal/`、`*.bundle`、`backups/`；
  逐文件拦截仍由 `scripts/check-public.mjs` 负责。

## [0.7.6] - 2026-12-10（未单独发布，内容并入 0.7.7）

### Added

- **设置页「定时发送」小节**（dsh 设置 → 定时发送）：显示插件版本、配置文件路径、事件日志路径、
  定时数据路径、最近 8 条事件，每行可复制；另提供 `timeZone` 与 `peakHolidays` 的编辑。
- **GUI 配置写入插件自己的 `config.json`**（`$DSH_HOME/storages/prompt-scheduler/config.json`，原子写），
  **不改 `cordis.patch.yml`**——那个文件混着所有插件的配置，写坏一个缩进可能让 profile 起不来。
  优先级：`config.json` > `cordis.patch.yml` > 内置默认；保存后立即生效。复杂字段（`peakWindows`）仍走文件。
- Host 新增 `/diagnostics`、`/settings/config`、`/settings/config/set`、`/settings/config/reset`。

### Fixed

- README 把 `peakEffectiveAt` 写成可选字段，但代码从未支持，已删除并说明真实字段。

### Changed

- `docs/DECISIONS.md`、`docs/MOBILE.md` 归入维护者内部记录（与 PROGRESS/REVIEW/PLAN 等一致），
  不再随公开仓库发布；`docs/` 只保留 ARCHITECTURE / RELEASING / UPSTREAM / 索引。


## [0.7.5] - 2026-12-09

### Fixed

- **`compatibility` 写坏过**：合并 alpha 支持时把整个对象替换了，只剩 4 条 alpha，
  0.2.1-rc.5 与 0.2.2-rc.1…rc.5 的用户会被判为不兼容。已恢复全部 10 条（6 rc + 4 alpha）——
  这是发版前人工审计发现的，CI 的清单检查只验形状、不验集合。
- **触屏笔记本上所有控件被放大到"偏胖"尺寸**：上一版把触摸媒体查询写成
  `(pointer: coarse), (any-pointer: coarse)`，而 `any-pointer` 只要**有一个**粗粒度指针就命中——
  小新 Duet 这类"触控板 + 触摸屏"的二合一因此被当成手机，卡片 padding 14px、
  按钮 40px、分段 36px、字号 14px，看起来就是"上下偏胖"。
  现在改为 `(pointer: coarse) and (hover: none)`：只有**触摸是唯一输入**（手机/平板）才放大，
  触屏笔记本恢复紧凑尺寸（padding 12px、按钮 28px、分段 24px、12px 字）。
- 加上"实际渲染尺寸"探测（`capabilities.styles`）：卡片/控件的高宽、min-height、padding、
  字号、圆角，以后再遇到"看起来不对"先量再改。


## [0.7.4] - 2026-12-07（未单独发布，内容并入 0.7.5）

### Added

- **跨会话静默发送（retain 路线）**：读 dsh alpha 源码发现 conversation 用
  `sessions.retain(address, { source: 'draft', connection: false })` 持有草稿会话——
  retain 之后 `sessions.binding(id).session` 才存在。现在静默发送会：
  retain → `binding(id).session.prompt([{type:'text',text}], 'queue')` → release；
  成功则**完全不切换视图**（事件记 `method: silent`），不可用才回退到"切过去发、再切回"。
- **声明兼容 dsh 0.2.3-alpha.1…alpha.4**：核对 alpha 包后确认我们依赖的
  `conversation.input.right`、`data-composer-card`、`sendSession`、`sessions.binding` 均在。

### Changed（界面）

- 卡片尺寸试过一版"瘦身"（296px / padding 10 / gap 7），实测看起来**上下偏胖**（窄而高），
  按用户反馈**回退到原尺寸**：宽度 320px、内边距 12px、行距 8px、最大高度 520/72vh；
  触摸端回到 340px。


## [0.7.3] - 2026-12-04

### Fixed

- **别的会话的定时会晚到几十秒**：实测 `latencyMs: 28039`。核对绝对时间后确认属实且**与"整分对齐"无关**：
  23:44:42 设定 → 到期 23:45:42 → 实际发出 23:46:10（28.04 秒）。原因是旧版只靠当前会话的
  空闲轮询（60 秒一次）顺带发现别人的 deadline，下一跳恰好落在 23:46:10。
  其余几次 2.5–5.3 秒则是"切过去发、再切回"本身的开销（等 composer 1.8 秒 + 350ms 切回）。
  现在给"别的会话最早的 deadline"单独挂本地闹钟（1 分钟内精确到点），并只要存在跨会话定时就把轮询
  从 60 秒收紧到 15 秒；停机时清理闹钟。

### Investigated（结论）

- **后台会话无法静默发送**：`sessions.binding(id)` 对"没被打开过"的会话返回的是空对象
  （`binding keys:` 为空，没有 `session`/`prompt`）。会话对象只在会话被 engage（打开）后才存在，
  所以"不切视图、对后台会话发送"在当前 dsh 上**没有可行入口**；现行为（切过去发、再切回）是唯一可靠方式。


## [0.7.2] - 2026-12-04

### Changed

- **别的会话到点不再"跳过去再跳回来"**：优先走静默发送——
  `sessions.binding(sessionId)` 拿到会话句柄后调用 `handle.prompt([{type:'text',text}], 'queue')`。
  dsh 自己的手动发送最终也是 `session.prompt`（见 `conversation.send()`），所以这是"同一动作，只是没切视图"。
  文本来自插件在 composer 里镜像的草稿（**只在浏览器内存里**，从不写 Host）。
- 静默路径不可用时（没有草稿镜像 / 拿不到句柄 / prompt 报错）自动回退到原来的
  "切过去发、再切回"，并保留事件记录（`method: silent` 或 `method: button`）。

### Known limitation

- 静默发送**不会**清空目标会话输入框里的草稿（那是输入框状态，插件无公开入口去改）。
  打开那个会话时可能还会看到原来的文字，别再次手动发送即可。
  若要"发完自动清草稿"，目前只有切换方案（会闪一下），见 DECISIONS D20。


## [0.7.1] - 2026-12-04

### Fixed

- **空白会话（还没发出第一条消息）的定时会产生副作用**：切过去时 dsh 可能"新建一个空白会话"
  而不是回到原来那个，导致侧边栏里多出一个同名会话、草稿与定时看起来"又出现一份"。
  现在切换前先查 `sessions.list` 是否包含目标会话：不在列表（空白或已删除）就
  **不切换**，记 `skipped-inactive`（detail: target session is blank or no longer listed）
  并清掉这条 deadline，避免留下"到点又冒出来"的僵尸定时。
- **页面在后台时不切换会话**（`document.hidden` → `skipped-inactive`），避免抢前台。
- **`send_timer action:"log"` 默认只返回当前会话的事件**，排查别的会话定时时会漏证据。
  现在默认返回**全部会话**；显式传 `sessionId` 才过滤。

### Notes

- 顺带确认（真机日志）：跨会话定时确实执行成功了——`report sent` / `method: button` / 延迟 23 ms。


## [0.7.0] - 2026-12-03

### Added

- **别的会话的定时现在会真的发送**（不再只是提示）。到点时插件：
  1. 记下当前会话 → 用 `uiWorkspace.openSession(target)` 切到目标会话；
  2. 等它的 composer 就绪（草稿由 dsh 自己恢复，最多等 1.8 秒）；
  3. 用**真实发送按钮**按下发送（与手动点击同一条路径）；
  4. 350ms 后切回原会话；串行执行，一次只切一个。
  失败/草稿为空/无切换能力都会切回并记事件（`press-failed` / `skipped-empty` / `skipped-inactive`），
  不会把用户留在别的会话里。

### Why not fully silent

探测确认：composer 的 slot props 里**没有**会话对象（`sessionPrompt: "no-session"`），
`conversation` 服务上只有 `send/sendSession/scopedSession`（需要会话句柄，属内部 API），
`sessions.scope(id).conversation` 被 Cordis 注入策略拦住。因此"完全不切换视图"目前只能依赖
版本脆弱的内部调用；这里的实现选择**确定可用**的一条（切换 + 真实按钮），代价是一次短暂切换。


## [0.6.12] - 2026-12-01

### Changed

- **触摸布局的媒体查询改为 `(pointer: coarse), (any-pointer: coarse)`**：为"触控板 + 触摸屏并存"的
  设备（例如传闻中的触控 MacBook）做准备——这类设备的**主指针仍是鼠标**，`pointer: coarse`
  不命中，只有 `any-pointer` 才知道还有触摸屏。命中后控件放大到 40px、输入框 16px、
  卡片收窄到 340px。
- 说明：插件不调用任何 Windows API，交互走标准 Pointer Events + `touch-action`，
  因此平台无关；`navigator.vibrate` 在 macOS 不存在时静默跳过（见 docs/MOBILE.md）。


## [0.6.11] - 2026-12-01

### Fixed

- **在 A 会话设的定时，切到 B 会话后就静默失效**（用户实测：两个会话各设了一个谷时定时，只有一个发出）。
  这是**设计边界**而不是实现 bug：到点"按发送"发生在**当前打开会话的输入框**里，
  别的会话的 deadline 无法执行。但以前它**完全静默**，用户永远不知道。现在：
  - `/timer` 额外返回 `otherTimers`（别的会话的定时，最多 5 条）；
  - 卡片在打开时明确提示「其他会话还有 N 个定时（最近 HH:MM）——只有当前会话的定时会被执行」；
  - 这些定时到点后，客户端给它们记一条 `report: skipped-inactive` 事件，`send_timer action:"log"`
    和 `events.log` 里能看到"为什么没发"，而不是凭空消失。
  新增 `skipped-inactive` 到结局白名单；README 的边界表与 outcome 说明同步更新。

### Tests

`host-smoke` 128 → **132**（`/timer` 不串会话、`otherTimers` 列出别的会话且不含自己）；
客户端 7 → **8**（别的会话有定时时卡片显示提示）。


## [0.6.10] - 2026-12-01

### Fixed

- **卡片拖到屏幕最上方会"拖不动"，反而拖动整个 dsh 窗口，叉叉也点不了**：
  拖拽用的是元素级 `setPointerCapture`，指针移出窗口（例如到标题栏）后收不到 `pointerup`，
  拖拽状态永远停在"进行中"。改为**窗口级监听**（`pointermove/pointerup/pointercancel/blur`），
  并额外用 `event.buttons === 0` 兜底结束；卡片加 `-webkit-app-region: no-drag` 不再触发窗口拖动；
  组件卸载时也会清理监听。
- **触摸屏拖不动卡片**：触摸时只允许从标题栏拖，但标题栏没有 `touch-action:none`，
  浏览器把手势当成页面滚动并发出 `pointercancel`。已给 `.psx-head` 加 `touch-action:none`。
- **滚轮刨动卡顿、时间被卡回 00 或 59**：上一版自研的 pointer 拖拽 + 惯性在跟浏览器原生滚动抢事件。
  **整套自研拖拽已删除**，触摸惯性/滚轮/触控板全部交回浏览器原生处理；我们只保留
  "滚动停下 80ms 后把最近一行设为选中"。同时修掉索引边界：原来用
  `scrollHeight / 行高` 推最大项数（上下 padding 会让它偏大，夹出错误的 0/最后一项），
  现在按实际项数（24 / 60）夹紧。

### Tests

新增客户端用例：拖动后位移、松手后不再跟随、窗口失焦后不再跟随。客户端用例 6 → **7**。


## [0.6.9] - 2026-12-01

### Removed

- **删掉手绘示意图与插件详情页**（`docs/preview.svg`、`docs/DETAIL*.md`、locale 里的 `meta.detail`）。
  原因：没有真实测量就不可能不画错比例；前后三版都被指出"和实际不像/语音键错位"。
  与其放一张会误导人的图，不如不放——插件管理页会回退到 `meta.description`（那段文字是准确的）。
  包里因此不再含 `docs/`，发布体积 54.6 kB / 20 个文件。
  真要配图，正确做法是用**真实截图**（作者提供、裁到插件区域），而不是手搓。

### Added

- **整卡拖拽**：卡片默认贴在 composer 上方，但可以按住非交互区域（按钮/输入框/滚轮/面板/分段之外）
  拖动到任意位置，自动限制在视口内；触摸设备从标题栏拖（避免和滚动抢手势）。
  关掉卡片后位置复位。

### Fixed

- **滚动时间滚轮时，上方时间不更新**：之前只有点「确定」才回写。现在 `hour/minute` 一变就
  通过 `onChange` 回写卡片（滚动即改值），「确定」只是收起面板。


## [0.6.8] - 2026-12-01

### Fixed

- **卡片定位终于改成不会跳的写法**：位置用**底边**表达（`bottom = 视口高 - 锚点上沿 + EDGE`），
  内容变高（展开月历/滚轮）时只会向上生长，不会重新算出一个不同的 `top`。
  之前"从输入框上方闪到下方再闪回来"就是"测量高度 → 反推位置 → 高度又变"的循环，
  这次是从坐标表达上消除，而不是加守卫。
- **点卡片内边距/拖动会误关闭**：外部点击判定原来用内层 `div.contains()`，卡片 `padding` 区域不属于它，
  于是被当成"点外面"。改为 `event.target.closest('.psx-card, .psx-btn')`。
- **滚轮滚动时选中状态不更新**：现在滚动停下 80ms 后把最近一行设为选中（高亮实时跟随），
  点某一项也会平滑滚过去。

### Added（移动端触感与手势）

- **指针拖拽 + 惯性**：滚轮支持鼠标/触摸拖动，松手后按速度衰减继续滑动，再吸附到最近一行
  （`scroll-snap-type` 在拖动期间临时关闭，避免与惯性打架）。
- **触感反馈**：换行时调用 `navigator.vibrate(6)`（不支持的环境静默跳过），为手机端做准备。
- 滚轮列加 `touch-action:none` + `overscroll-behavior:contain`，不让页面滚动抢事件。

### Changed（文档）

- 详情页示意图重画：卡片与输入框**同宽同列**（150–490），虚线正好落在时钟按钮上，
  输入框内按真实顺序排列「时钟 → 模型选择 → 语音 → 发送」。


## [0.6.7] - 2026-12-01

### Reverted

- **撤回"悬浮按钮锚定发送键"**：放到 overlay 层后与 dsh 的**语音输入按钮重合**，而且位置靠定时刷新本就脆弱。
  按钮回到 `conversation.input.right` 槽位（位置由宿主决定，插件不抢），
  见 DECISIONS D18（D17 作废）。

### Fixed

- **卡片"先出现在下面再弹到上面"**：一是首帧还没算位置就绘制，二是入场动效带了 4px 上移。
  现在位置用 `useLayoutEffect` 在绘制前算好、未定位前 `visibility:hidden`，
  入场只保留 100ms 淡入 + 极轻缩放（无位移）。
- 卡片选边改为**始终优先上方**（composer 在窗口底部，这是 dsh 自己的弹出方向），
  只有上方放不下一张可用卡片才翻到下方 —— 展开月历/滚轮不会再改变选边。
- 修掉 `prev is not defined`：上一轮删掉"滞回"逻辑时漏删了引用，会让卡片整个不渲染。

### Changed（界面）

- **时间滚轮更矮更细**：高度 96 → 84px、行高 32 → 28px、间距 8 → 6px；
  选中行的高亮块换成一上一下两条 0.5px 细线（更接近 dsh / iOS 的滚轮观感）。
- 详情页示意图更新为真实顺序：时钟按钮 → 模型选择胶囊 → 语音 → 发送。


## [0.6.6] - 2026-11-30

### Fixed

- **卡片上下疯狂抽搐**：`place()` 用**当前渲染高度**（`offsetHeight`，已被 max-height 夹过）去决定
  放上还是放下，而 `ResizeObserver` 又在高度变化后重算 —— 两边互相追：夹紧 → 变矮 → 换一侧 →
  放开 → 变高 → 再换回来。修复：
  - 改用**内容高度** `scrollHeight`（不受 max-height 影响）做判断；
  - 选边加**滞回**：上一次那侧仍放得下就保持不动，不来回翻；
  - max-height 直接取"该侧可用空间"，不再用会越过可用空间的 180px 下限；
  - `ResizeObserver` 回调合并到下一帧（`requestAnimationFrame`）再重排，打断连锁。


## [0.6.5] - 2026-11-30

### Changed（界面）

- **时钟按钮改为锚定发送键左侧的悬浮按钮**。dsh 的 composer 右侧顺序是
  `input.right → input.model（模型选择）→ input.activity → 发送键`，槽位里的按钮永远在模型选择左边，
  拿不到"紧挨发送键"的位置。现在把按钮放到 overlay 层，每 500ms 读一次发送键矩形落位；
  槽位里的组件仍然保留，但锚定成功时渲染 null（只负责同步 sessionId / draft / phase），
  锚定失败（无会话、只读态、找不到发送键）时兜底显示。
- **时间滚轮显示修复**：原来 top/bottom 两块"背景色渐变"把非选中行整片糊掉，只剩中间一行可见。
  改用 `mask-image` 轻微淡出 + 居中高亮条，高度 112 → 96（正好 3 行）。
- **卡片不再被屏幕切掉**：高度改成"放完之后剩下的空间"（之前用展开前的 `offsetHeight` 计算位置，
  展开月历/滚轮后底部被截断且看起来拖不动）；加 `ResizeObserver` 在内容变高后重新定位，
  卡片内部可滚动（`overscroll-behavior:contain`）。

### Tests

客户端用例改为"槽位（隐藏）+ overlay"双挂载，按钮从 `.psx-float .psx-btn` 取；
6 条仍全绿（渲染含武装视图 / 开卡片与 Esc / 月历与滚轮 / 到点发送 / 空输入 / 过期）。


## [0.6.4] - 2026-11-29

### Changed（界面）

- **日期/时间改用自绘选择器**，不再使用原生 `<input type="date"/"time">`（它的弹层由浏览器绘制，
  圆角与密度和 dsh 不一致）：
  - 日期：月历网格——月份标题与 ‹ › 翻月、周几表头（按语言用 `Intl` 生成）、今天描边、选中项填充主色；
  - 时间：两列 `scroll-snap` 滚轮（0–23 / 0–59），手机时钟式的平滑滚动，选中项加粗，"确定"提交。
  两者都走 dsh 的 token，触摸布局下控件高度 40px。

### Fixed

- **英文界面缺键、会直接显示 key**：`humanGap()` 读取的 `minute/hour/day/after` 四个键在字典里根本不存在
  （渲染成 `undefined`），英文界面里还硬编码了中文全角括号。现在 **zh/en 各 52 键完全对齐**，
  时间间隔与括号模板（`gapLeft/gapRight`）都走字典。
- **新增 `scripts/check-i18n.mjs`**（已接入 `npm run check`）：中英键平齐、`t()` 与 `dict().x` 的引用必须存在、
  DICT 之外不得出现中文字符串。已用"删掉一个 en 键"做过反向验证。
- **`var h = 0` 遮蔽了 `h = React.createElement`**：时间滚轮渲染时才炸成 `h is not a function`。
  `scripts/check-client.mjs` 现在禁止除别名定义外再声明 `h`（已用正反例验证）。

### Docs（开源准备）

- **新增维护者运营手册**（不进公开仓库）：仓库设置检查表、版本与发布策略（含撤回用
  `npm deprecate` 而非 unpublish）、issue 标签与 48 小时响应目标、PR review 只看五件事、支持边界、
  安全流程、跟随 dsh 上游的顺序、节奏与度量、常见运维动作、前 30 天计划、反模式。
- **新增 `docs/MOBILE.md`**：移动端现状（官方无移动端；`dsh-mobile` 沿用标准槽位；
  `dsh-mobile-shell`/`dsh-go`/`dsh-android` 是壳层；`dsh-adapt-packs` 的 `compat.json`
  按插件判定适配）+ 我们的适配原则与 390×844 验收清单。
- **新增 `.github/`**：issue 表单（bug/feature，强制填版本与事件日志）、`config.yml`（关闭空 issue、
  导流到 Discussions/安全报告/上游）、PR 模板（含"是否在真机验过""是否改接口"）。
- **新增 `CODE_OF_CONDUCT.md`**（Contributor Covenant 2.1 核心约定，中英双语）。
- **新增 `CONTRIBUTING.en.md`**：英文版贡献指南；`SECURITY.md` 补充英文摘要并修正过时的版本号与轮询描述。
- README（中英）加"参与贡献"索引；新增 `docs/README.md` 作为双语文档总览，并为
  `PLAN/DECISIONS/PROGRESS/REVIEW/ARCHITECTURE/UPSTREAM/RELEASING` 各加一段 **English summary**。

### Tests

新增一条客户端用例：切到「自定义」→ 打开月历（≥28 个日格）→ 选日期自动收起；
打开时间滚轮（24/60 两列）→ 选值 → 确定 → 字段显示 `HH:MM`。客户端用例 5 → **6**。


## [0.6.3] - 2026-11-28

开源前的界面与文档打磨，**无接口变化**。

### Changed（界面）

- **入场动效**：卡片出现时 120ms 淡入 + 4px 上移 + 轻微缩放（`cubic-bezier(.2,.8,.2,1)`），
  `prefers-reduced-motion` 下自动关闭。
- **贴合 dsh 的图标处理**：时钟按钮图标改为次级色，hover/展开时回到主色（与 dsh 工具行图标一致）；
  分段控件与输入框补上背景/描边过渡，不再瞬间跳变。
- **触摸命中区**：时钟按钮视觉仍是 28px，但用 `::after` 把可点区域扩到 44px（手机上拇指能命中）。
- **手机竖屏**：卡片宽度收到 `min(340px, 100vw - 20px)`、高度上限 `58vh`（键盘弹起也不至于顶出屏幕），
  输入框/按钮/分段按 40px 起。
- **`data-dsh-*` 标记**：按钮与卡片根节点带 `data-dsh-prompt-scheduler`。dsh 社区移动端适配包
  （`dsh-adapt-packs`）只能对带 `data-dsh*` 标记的第三方面板定点修复，没有标记就无法被适配。

### Changed（文档）

- **README 收敛为常规写法**：安装只留"界面安装 + 一行命令 + 重启"，其余（换源、升级、卸载、命令在哪运行）
  移进 `CONTRIBUTING.md` 的「安装与升级（细节）」。
- **详情页示意图重画**：`docs/preview.svg` 现在与真实卡片同构——标题行与关闭按钮、说明文字、
  「谷时 / 自定义」分段、日期+时间输入框、状态提示行、「设定」主按钮，以及输入框右侧紧挨发送键的时钟按钮。


- **"打开卡片 / Esc 关闭"回到自动化覆盖**：此前这条用例因 jsdom 里 `PopoverPosition` 无限重渲染被移除；
  2026-11-28 用独立实验室跑了三个变体（rAF 替身 / 布局替身 / `React.act`）**均未复现**，
  按稳定写法重写后通过。结论见内部复查记录「六点五」：测试 harness 问题，不是产品缺陷。


## [0.6.2] - 2026-11-24

发布链路修复，**无运行时逻辑变化**（Host/浏览器半边与 0.6.1 相同）。

### Fixed

- **0.6.1 的 Release 运行显示失败，但发布其实成功了**——失败的是我自己加的"轮询 registry"
  检查步骤：只等了 2 分钟，而元数据传播实测约 4–5 分钟。修复：
  - 轮询上限 2 → 8 分钟；
  - 改用 registry 版本端点 + `Cache-Control: no-cache`（不再受 CDN 缓存影响）；
  - 超时改为 `::warning::` 而不是 fail —— `npm publish` 退出码 0 本身已经是"registry 收下了"的权威信号，
    不该让二次检查把一次成功的发布判红。
- **工作流可重跑（幂等）**：发布前先查该版本是否已在 npm；已在则跳过 publish 并给出 notice，
  这样"重跑一次失败的 release"不会因 `403 不能覆盖已存在版本` 再红一次。
- `actions/checkout` / `actions/setup-node` 升到 v5，消掉 Node 20 弃用告警。

### Notes

- 0.6.1 的记录要更正：它在 npm 上是**正常发布**的（`_npmUser = GitHub Actions`，
  tarball sha1 `b2577ad5…`），只是 Actions 的运行状态被上面的检查步骤误判为失败。

## [0.6.1] - 2026-11-24

发布链路改造，**无运行时逻辑变化**（Host 与浏览器半边的代码与本版 0.6.0 相同）。

### Changed

- 发版改为 **GitHub Actions + npm Trusted Publishing（OIDC）**：推 tag 即自动跑检查 → 发布，
  不再需要长期 token，也不需要人工点 2FA。workflow 先校验"tag 与 package.json 版本一致"，
  发布后轮询 registry 确认真的上去了。
- CI 与 Release 补上 `npm ci`：客户端测试需要 jsdom/react（devDependency），缺依赖会让 CI 直接失败。
- `--provenance` 暂未开启：npm 只对**公开仓库**生成来源证明，仓库公开的同一次提交里打开。

### Notes

- 本版是 OIDC 链路的第一次真实发布（自检），见 docs/RELEASING.md §0.1 / §0.2。

## [0.6.0] - 2026-11-23

**破坏性变更**：HTTP 接口从 8 个路径收敛到 6 个。只影响直接调接口的脚本/插件；装插件用的用户无感。

### Changed（breaking）

- **`/presets` 与 `/phase` 合并为 `/snapshot`**：
  - `{ }` → 当前的峰谷快照（与旧 `/presets` 同体）；
  - `{date,time}` 或 `{at}` → 同一份快照，另加 `target` 描述该时刻的相位（旧 `/phase` 的全部字段）。
  - 理由：两者共用同一套峰谷计算，拆成两个路径只是让客户端多一条分支、文档多一行、测试多一处。
- **删除 `/config`**：它一直是 `/presets` 的早期别名，没有独立语义。
- **旧路径不再静默兼容**，而是返回 `410 gone` 并说明去哪了：静默兜底会让"以为已经删掉"变成永久的双份维护。

### 迁移

| 旧 | 新 |
|---|---|
| `POST /presets {}` | `POST /snapshot {}` |
| `POST /config {}` | `POST /snapshot {}` |
| `POST /phase {date,time}` | `POST /snapshot {date,time}` → 读 `body.target` |

⚠️ **Host 与浏览器半边必须一起升级**：这不是"可选迁移"，两半都改了口径。
从 npm 装/市场装的用户整体替换，无感；手工覆盖过 `client.js` 的（比如早期用文件替换升级的机器）
必须两半一起换，否则卡片读不到峰谷（旧 client 打 `/presets` 会收到 `410`）。

### 不变

- `/timer`、`/timer/set`、`/timer/clear`、`/timer/report`、`/events` 的请求与响应字段完全不变；
- agent 工具 `send_timer` 的入参与出参不变（它走的是内部操作层，不经过这些路径）。

### 测试

`host-smoke` 125 → 128 条：新增 `/snapshot` 的 `target` 断言、旧路径 `410` 断言。

### 测试基建（随本版进入仓库）

- **客户端（浏览器半边）测试基座**：`test/client-dom.test.mjs` 用 `jsdom` + 真 `react`/`react-dom`
  走 `client.js` 的真实入口（`window.__ModuleLoader__.load`）渲染组件，覆盖：两个槽位能渲染
  （含曾经崩过的"已定时"视图）、到点按发送回报 `sent`、空输入 `skipped-empty`、过期 `skipped-overdue`。
- `scripts/run-client-tests.mjs`：客户端测试的**唯一入口**，强制 `--max-old-space-size=256` 与 60 秒强杀。
- 测试用 devDependency：`jsdom`、`react`、`react-dom`（只用于测试，不进包；`package-lock.json` 已提交）。
- 修掉一个测试自身的坑：Host 桩必须实现 `res.text()`——`callHost` 读 `text()` 而不是 `json()`，
  少给一个会让每个请求静默失败（表现像"插件状态永远不变"）。

> ⚠️ 事故记录（2026-11-23）：该 harness 第一版曾直接裸跑，测试桩让客户端无限重渲染，进程吃到 3–4 GB，
> 把同机的 dsh 与 WorkBuddy 一起拖进 OOM。之后的硬规则见 CONTRIBUTING「测试的运行纪律」。

## [0.5.8] - 2026-11-22

开源前复查的 P0 落地，无功能变化。

### Changed

- **Host 侧按职责拆文件**（开源前复查 P1，纯搬移、行为不变）：`index.js` 从 769 行缩到 60 行，只剩装配；
  业务落到 `lib/http.js`（传输层）、`lib/presets.js`（峰谷计算）、`lib/operations.js`（deadline 读写与事件，
  HTTP 与工具共用）、`lib/routes.js`（子路径分发）、`lib/tool.js`（`send_timer`）、`lib/util.js`（失败表达/清理）。
  "HTTP 与工具行为一致"因此成了结构保证，不再靠两边各抄一遍。
- **轮询从"固定 5 秒"改成自适应**：没有定时时 60 秒一次、有定时 15 秒一次，其余靠事件触发
  （点开卡片 / 设置 / 取消 / 回到前台 / 另一个标签页改动）。定时精度本来就由本地 `setTimeout` 保证，
  轮询只负责对账。常驻一个标签页的请求量从 **720 次/小时降到 60 次/小时**（有定时时 240 次/小时）。
- `syncTimer()` 加了**单飞合并**：点击、轮询、可见性同时触发时只发一次请求，不再重复拉取。
- `/presets` 在客户端缓存 30 秒，卡片反复开关不再重复请求。
- 4 处各自拼 `/timer/clear` 的调用点合并成 `requestTimerClear()`；清掉定时后立刻恢复 60 秒节奏
  （否则会多跑几轮 15 秒）。
- `npm run check` 改为遍历全仓库所有 `.js/.mjs` 做语法检查（`scripts/check-syntax.mjs`）：
  以前把文件名逐个列在 package.json 里，拆文件/加文件时必漏检。

### Fixed

- Host 收到超过 256 KiB 的请求体时先 `req.resume()` 排空再返回 413，避免发送端空等到超时。

### Added

- 内部复查记录：开源前的架构 / 代码质量 / 性能复查，含三个明确结论——
  为什么 HTTP 路由该留、`send_timer` 到底是给谁用的、以及客户端零测试这个最大缺口。
- `check-client` 新增两条规则：**禁止 `setInterval`**（防止轮询节奏被打回固定值）、
  要求轮询常量存在。

## [0.5.7] - 2026-11-19

### Changed

- **插件详情页 + 市场就绪的元数据**：`locale/{zh,en}.json` 的标题与描述改成与真实行为一致的措辞
  （原标题"定时提示词"、描述"写好提示词…自动发送"描述的是早期语义；实际行为是**给发送按钮定时**，
  发的是那一刻输入框里的内容）。新增 `meta.detail` → `docs/DETAIL.zh.md` / `docs/DETAIL.md`，
  各含一行 `docs/preview.svg` 示意图。
- `README.md` / `README.en.md` 重写：先说清"做什么 / 不做什么"，边界（空输入、过期、提前手动发送、
  页面必须开着、多标签页）列成表，内部接口与自检挪到开发者小节。
- `package.json` 的 `files` 改为**精确列出**详情页的三个文件，而不是整个 `docs` 目录——否则
  这些维护者内部文档会跟着包一起公开（现已改为不进包、也不进公开仓库）。
- `scripts/check-manifest.mjs` 增加详情页校验：`meta.detail` 指向的文档必须存在、**恰好一行图**、
  图和文档都在 `files[]` 覆盖范围内；并禁止 `files` 出现整个 `docs` 目录。

## [0.5.6] - 2026-11-19

### Changed

- **跟随 dsh 0.2.2-rc.5**：`dsh.compatibility.dshReleases` 补齐 `0.2.2-rc.2` / `rc.3` / `rc.4` / `rc.5`。
  依据（都不是猜的）：
  - 这四个版本的 `dsh-client-ui-conversation` 客户端 bundle 与 rc.3 **逐字节一致**
    （sha256 `3D166EAB312749BF8C528DD7…`），`dsh-client-ui-commands` 的 `contract.d.ts` 也一致（`2D911982F03AA334`）；
  - composer 的 `phase` 五个取值（含我们依赖的 `'sending'`）未变；
  - `data-composer-card`、槽位 `conversation.input.right` 仍存在；
  - 在真机 **0.2.2-rc.5** 上跑 `send_timer action:"log"` 正常返回事件，说明 Host 半边在 rc.5 上工作正常。

## [0.5.5] - 2026-11-17

### Added

- **提前手动发送时，定时立刻作废。** 判定依据是 dsh composer 的 `phase === 'sending'`
  （用户自己发了一条）。不这么做的后果很实际：到点它会去按发送，把**那时输入框里的内容**发出去——
  可能是刚打了一半的字。我们自己 `pressSend()` 触发的 `sending` 会被 `engine.firing` 排除。
- `/timer/clear` 支持可选 `reason`，写进事件日志（手动发送记 `reason: "manual-send"`），
  排查时能区分"取消"和"发完清掉"。

## [0.5.4] - 2026-11-17

### Fixed

- **真正的原因：卡片「已定时」视图会把元素对象当组件传，导致渲染崩溃（React #130）。**
  小卡片里有一行写成 `h(ClockIcon(14))`，而 `ClockIcon` 是直接返回元素的普通函数，
  等于把元素对象当成元素类型传进去。这一行只在**已定时**视图渲染，所以：
  没定时时打开卡片一切正常（我本机就是这么测的，漏掉了），**一旦设过定时**，卡片切到"已定时"视图
  就崩，dsh 把 `shell.overlay` 槽位条目判为 `slot entry crashed` 并永久摘除——
  表现就是"第一次成功之后，按钮怎么点都没反应"。现在改为直接传 `ClockIcon(14)` 的返回值。
- `h(CloseIcon)` 同样改成 `CloseIcon()`，消除同一类混淆写法。

### Added

- `scripts/check-client.mjs` 静态检查，接进 `npm run check`：
  发现 `h(<大写名字>(...))` 这种"元素当类型"的写法直接失败，并校验运行时必需符号还在。
  （这类错误 `node --check` 和现有单测都发现不了，只有真机点开才炸。）

## [0.5.3] - 2026-11-16

### Changed

- **时钟按钮改为「只开不关」**：点一下永远打开卡片，关闭靠 Esc / 点外部 / 卡片右上角 ×。
  开关式在"状态说开着、但卡片没渲染"时会吃掉一次点击，看起来就像按钮失灵（VM 实测：手动发送一次后
  按钮点不动）。
- **每次点击都在 Console 打一行** `[prompt-scheduler] button click {open, rendered, timer, firing}`：
  - 有这行 = 点击到达了按钮，问题在渲染/定位；
  - 没有这行 = 点击根本没到按钮（多半是宿主把输入框工具行禁用了）。
  排查"点不动"时先看这一行，不用再猜。

## [0.5.2] - 2026-11-16

### Fixed

- **到点发送过一次之后不再发送 / 时钟按钮点不动**（虚拟机实测反馈）。三处一起改：
  - 火控锁 `engine.firing` 改为唯一入口 `holdFiring()`：开锁时挂 15 秒看门狗，超时自动解锁并重新同步。
    此前"发送 → 清定时"这段网络往返里任何一次没收敛，锁就永久卡死，之后所有到点都被静默跳过。
  - 发送结束（成功/失败/跳过都算）主动收起卡片：状态不再可能停在"打开"而 DOM 已被卸载，
    避免下一次点击变成"关掉一个看不见的卡片"。
  - 卡片锚点不再允许为 `null`——`null` 会把卡片渲染到视口外（`left/top = -9999`），
    表现就是点了没反应；取不到按钮/卡片矩形时改用视口兜底位置。
  - 窗口重新可见 / 获得焦点时自愈：状态说开着但 DOM 里没有卡片就清掉。

### Added

- `__psxPromptSchedulerDebug()` 增加 `firing` / `open` / `overlayInDom` / `anchor`，
  排查"点了没反应 / 不再发送"时一句话就能定位（`open:true` 但 `overlayInDom:false` = 卡片没渲染出来）。

## [0.5.1] - 2026-11-12

**首次发布到 npm**：`dsh-prompt-scheduler@0.5.1`（2026-11-12 18:36 CST，
shasum `f52425d787263920baec08f90275fcf8f7fa11b5`）。发布准备（无功能改动）：

- `package.json` 增加 `publishConfig`：`access: "public"` + `registry: "https://registry.npmjs.org/"`。
  后者是必需的——这台机器的 npm 源配的是华为云镜像，不加会把包推到镜像上（必然失败）。
- `npm run check` 补上 `lib/deadline.js`、`lib/events.js` 的语法检查（之前漏了两个文件）。
- 发布流程与 npm 账号注意事项写进 [docs/RELEASING.md](docs/RELEASING.md)。

## [0.5.0] - 2026-11-12

### Added

- **事件日志 `events.log`**（`$DSH_HOME/storages/prompt-scheduler/events.log`）：一行一个 JSON，
  超过 256 KiB 滚成 `events.log.1`。记录 `set` / `set-failed` / `clear` / `report`，
  让"到点到底发没发、为什么没发"可自证，不用再点界面或反推会话日志。
- **浏览器端结局回报**：到点后按五种结局之一回报 Host——`sent`（带 `method: button|enter` 与延迟）、
  `press-failed`、`skipped-empty`、`skipped-overdue`、`claimed-elsewhere`。`pressSend()` 现在返回
  实际走通的那条路，失败不再只是一个布尔值。
- 新路由 **`POST /timer/report`**（回报结局）与 **`POST /events`**（读最近事件）。
- agent 工具 `send_timer` 新增 **`action:"log"`**（`limit` 可选），排查时一条命令读最近事件。

### Changed

- `/timer/set`、`/timer/clear` 会写事件日志（`source: http|tool`）；`set` 额外记录所选时间方式
  （`when:offpeak` / `when:now` / `fireAtMs` / `at` / `wallclock`）、目标相位和提前量。

## [0.4.2] - 2026-11-12

### Changed

- **命令入口恢复默认开启**（`/timer`、`/timer-off`）。真机逐项验证通过：注册无报错，
  菜单里能看到「定时发送…」，回车执行后小卡片正常弹出、输入框里的命令 token 被消费。
  仍然保留一键关闭：`localStorage.setItem('psx:commands','off')` 后刷新；`removeItem` 恢复。

### Fixed

- **纠正 0.4.1 的误判**：当时认为命令注册会让 `/`、`+` 菜单失效，实测不是。
  真实情况是——客户端命令行排在「指令」区**末尾**（dsh `presentation.ts` 的 `sectionRows()`
  把未列名的行追加在最后），空查询的菜单只显示前十来行、需要**滚动**才能看到；
  而菜单打开时会盖住输入框工具行，此时点时钟按钮自然没反应。两条线索叠在一起像是"按钮坏了"。

## [0.4.1] - 2026-11-11

### Fixed

- **命令入口默认关闭**：0.4.0 的 `/timer`、`/timer-off` 注册后，用户反馈 `/` 菜单与 `+` 菜单点了没反应，
  连输入框工具行的按钮也点不动。dsh 的客户端命令在**构建候选时**才暴露错误
  （`ui-commands/src/client/service.ts` 的 `candidates()`），一旦其中一条抛错，整个菜单打不开，
  并把 composer 的交互卡住。所以先把命令入口改成**默认关闭**，恢复主体可用：
  在 Console 里 `localStorage.setItem('psx:commands', 'on')` 后刷新才会注册。
- 命令注册、`available`、`label`、`description`、`run` 全部加了 try/catch，任何一条命令出问题都不再
  连带影响菜单与其它功能。

### Added

- `__psxPromptSchedulerDebug().commands` 增加 `enabled` 字段，能直接看出命令入口开没开。

## [0.4.0] - 2026-11-09

### Added

- **第二入口：`/` 命令与输入框左侧 `+` 菜单。** 通过 dsh 客户端的 `ctx.commandUi.register()`
  注册两条客户端命令，同一次注册会同时出现在 `/` 命令菜单和 `+` 菜单里（两者同源），
  不需要新增界面元素：
  - `/timer` — 打开定时卡片（等价于点右侧时钟按钮）
  - `/timer-off` — 取消当前定时（仅在已定时时可选中）
- 调试钩子 `__psxPromptSchedulerDebug()` 增加 `commands` 字段（`registered` / `error`），
  命令注册失败（比如与宿主命令重名）时能直接看到原因。

### Changed

- 命令注册全程做了失败降级：`commandUi` 服务不存在或命令名冲突时只跳过命令，
  右侧时钟按钮与小卡片照常工作。

## [0.3.2] - 2026-11-09

### Fixed

- 小卡片改为锚定**整张 composer 卡片顶部**（用 dsh 源码里的 `data-composer-card`），不再锚定按钮本身，
  避免卡片盖住正在编辑的草稿文字、看起来"文字排错"。
- 到点按发送时优先在 `[data-composer-card]` 内查找发送按钮与编辑框（源码核对：发送按钮只有
  `aria-label` 稳定，CSS Modules 类名是哈希的），识别成功率更高。

### Changed

- 跟随 dsh 0.2.2 的响应式规则：hover 效果包进 `@media (hover: hover)`；
  `(pointer: coarse)` 下输入框 16px 下限、按钮加高到 36px；卡片宽度在触屏下用
  `min(360px, 100vw - 24px)`。
- `docs/UPSTREAM.md` 增加源码核对结论（槽位渲染位置、`data-composer-card`、发送按钮可访问名称、
  移动端规则），并记录核对用的 fork commit `fcc0ad4`。

## [0.3.1] - 2026-11-09

### Fixed

- 时钟按钮旁的文字排版问题：槽位注册不再传 `label`（0.2.2 起宿主可能把条目文字投影到工具行，导致按钮旁
  出现错位的文字），按钮固定 28×28、`flex:none`、`font-size:0`，只渲染图标。
- 小卡片 footer 被长文案挤成多行：说明收成单行并 `ellipsis`，按钮组 `flex:0 0 auto` 不换行。
- 卡片宽度改为 `max-width: calc(100vw - 16px)`，窄屏/移动端不溢出。

### Added

- `docs/UPSTREAM.md`：插件依赖的 dsh 扩展点（槽位、主题变量、路由契约、composer DOM）、升级核对步骤、
  以及 0.2.2 起移动端/窄屏适配的约束。

## [0.3.0] - 2026-11-09

**破坏性语义变更**：定时对象从「一条消息」改为「按下发送这个动作」。插件不再保存/预览/替换你的提示词，
只登记一个截止时间；到点由浏览器端替你在 composer 上按一次发送，发出去的是**届时输入框里的内容**。

### Changed

- Host 不再投递任何消息：删除 `sessionController.prompt` 投递、重试、补发与 `session/event` 安全网，
  删除 `lib/scheduler.js` / `lib/tasks.js`；只保留峰谷计算与截止时间存储（`lib/deadline.js`，
  `$DSH_HOME/storages/prompt-scheduler/timer.json`）。
- HTTP：`/status` `/create` `/cancel` 删除；新增 `/timer`、`/timer/set`、`/timer/clear`。
  没有「已有一条要替换」的概念——再次设定直接覆盖。
- agent 工具：`prompt_schedule` → `send_timer`（`status | set | clear`）。
- 小窗口去掉了内容预览、替换、确认框：只剩时间选择与「改时间 / 取消定时」。
- 到点未发送的情况：输入框为空、或已过期超过 5 分钟 → 取消定时（不再补发旧内容）。
- 多标签页：用 localStorage 标记保证同一截止时间只按一次发送。

### Removed

- 配置项 `promptPrefix`、`catchUpMissed`、`missedGraceHours`、`autoCancelOnManualSend`。

## [0.2.1] - 2026-11-09

### Fixed

- **手动发送护栏失效时会重复投递**：用户反馈已设定 18:00 定时后点了发送按钮，确认框没弹出、消息直接发出，
  定时任务却还在。修复分两层：
  - 浏览器端识别更宽：不再依赖 composer 祖先链；按发送按钮的 `aria-label`/`title`/文本匹配，回车不再要求
    编辑器属于某个已知容器，只按几何位置（视口下半部）判断主输入框；
  - Host 端新增**安全网**：会话里出现 `user/message` 而该会话仍有待发送任务时（且不是插件自己的投递），
    自动取消该任务并记 `last.kind = cancelled`，保证不会重复。配置项 `autoCancelOnManualSend`（默认 `true`）。
- 调试探针：`window.__psxPromptSchedulerDebug()` 返回护栏是否看到任务/输入框/发送按钮，便于排查版本差异。

### Added

- 回归测试：假 `session/event` 通道验证安全网（其它会话不误伤、自身投递不误伤、开关关闭时保留任务）。

## [0.2.0] - 2026-11-09

**破坏性变更**：到点投递不再走 dsh 的提醒/自动化任务引擎，改为插件自己计时、以**普通用户消息**投递
（调用 `sessionController.prompt`）。HTTP 接口与 agent 工具随之调整；v0.1.x 创建的任务不会自动迁移。

### Changed

- 交互形态：模态对话框 → **贴着发送按钮的小窗口**（无灰色蒙版、不抢焦点）。
- 设定定时后**不再清空输入框**：内容留在 composer，方便确认与继续编辑。
- 到点投递从「提醒引擎」改为「普通 prompt 投递」：消息表现为正常的用户消息并开一轮正常对话，
  不再有 `[SCHEDULE REMINDER]` 外壳，也不在「自动化任务」里留下记录。
- 插件不再依赖 `@deepseek-ai/dsh-schedule`；峰谷数据读取 `cost-meter` 账本降级为**可选增强**，
  没装 `cost-meter` 时使用内置的 DeepSeek 官方规则独立运行。
- HTTP：`/list`、`/delete` 移除，新增 `/status`、`/cancel`；`/create` 返回 `{task}`。
- agent 工具 `prompt_schedule` 的 action 改为 `status | create | cancel`（`list` 保留为 `status` 别名）。

### Added

- 插件自持计时器与落盘状态：`$DSH_HOME/storages/prompt-scheduler/tasks.json`（原子写），
  重启后继续计时；错过任务在宽限期（默认 24h）内补发，超期记 `missed`。
- 投递失败自动重试（3 次，5s / 15s 间隔），最终失败记录 `last.kind = failed`。
- **手动发送护栏**：已设定定时后手动发送/回车会先弹确认，可「立即发送并取消定时」或「保留定时」。
- 小窗口不自动聚焦、点击外部或 Esc 关闭、按钮小圆点表示存在待发送消息。

## [0.1.0] - 2026-11-08

首个公开版本：输入框工具行的闹钟按钮 + 模态对话框；谷时/自定义时间；同一会话单条；
投递委托 dsh 内置提醒引擎；峰谷规则对齐 `cost-meter`；agent 工具 `prompt_schedule`；单测与冒烟测试。

[Unreleased]: https://github.com/CYQ2007/dsh-prompt-scheduler/compare/v0.3.0...HEAD
[0.3.0]: https://github.com/CYQ2007/dsh-prompt-scheduler/releases/tag/v0.3.0
[0.2.1]: https://github.com/CYQ2007/dsh-prompt-scheduler/releases/tag/v0.2.1
[0.2.0]: https://github.com/CYQ2007/dsh-prompt-scheduler/releases/tag/v0.2.0
[0.1.0]: https://github.com/CYQ2007/dsh-prompt-scheduler/releases/tag/v0.1.0
