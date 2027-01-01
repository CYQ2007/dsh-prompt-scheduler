# 跟进 dsh 上游（UPSTREAM）

> **English summary.** How to check, without cloning, whether a new dsh release still supports the
> extension points this plugin relies on: fetch the published client packages for the tag, compare the
> conversation bundle hash, the `commandUi` contract hash and the composer `phase` union, then record
> the result in `package.json` → `dsh.compatibility.dshReleases`.

本插件依赖 dsh 的少量公开扩展点。dsh 更新（尤其 0.2.2 起加入移动端/窄屏适配）时，按本文核对一遍，
通常只需要改下面列出的 1–2 处。

## 我们依赖的扩展点

| 扩展点 | 用在哪里 | 失效会怎样 |
|---|---|---|
| 槽位 `conversation.input.right`（list、session 作用域） | 发送按钮旁的小时钟 | 按钮不出现（`Slots.listSubTree` 里查不到 occupant） |
| 槽位 `shell.overlay`（list、root 作用域，点击穿透，条目自己开 `pointer-events`） | 贴按钮的小卡片 | 卡片不显示或不接收点击 |
| 标准 props：`sessionId`、`useInput(state => state.draft)` | 取会话 id 与草稿 | 拿不到草稿 → 到点判定为空、不发 |
| Host 服务：`webServer.register({kind:'prefix'})` | `/__dsh-prompt-scheduler` 路由 | Host 接口 404 |
| Host 服务：`tools.register` | agent 工具 `send_timer` | 工具消失（不影响 UI） |
| 主题变量 `--dsw-alias-*` / `--dsw-radius-*` / `--dsw-elevation-*` / `--dsw-specific-selector` | 全部样式 | 视觉退化（有字面量兜底，不会破版式） |
| **composer DOM**：发送按钮的可访问名称（发送/send/submit/提交）、`[contenteditable="true"]` 编辑框 | 到点「按发送」 | 到点可能按不下发送（见下） |
| 客户端服务 `ctx.commandUi`（`CommandUiContract.register`，0.2.2 起为业务包公开面） | `/timer`、`/timer-off` 命令（同时出现在 `/` 菜单与 `+` 菜单） | 命令消失，时钟按钮与卡片照常 |

`ctx.commandUi` 的用法（源码 `packages/client/ui-commands/src/client/contract.ts`）：
`commandUi.register({ name, label?, description?, icon?, available(session), ui })`，
`ui` 只能是 `{kind:'action', run(session)}` 或 `{kind:'popup', options(), onSelect()}`；
`session` 的最小投影是 `{ sessionId }`。**客户端命令与宿主命令同名会 fail loud**，
所以插件注册时逐条 try/catch，冲突只跳过命令、不影响其它功能。

⚠️ **0.4.2 起命令入口默认开启，并已用 Computer Use 在真机逐项验证**。关键事实（都在 0.2.2-rc.1 源码里）：
`candidates()`（`ui-commands/src/client/service.ts`）先合并宿主目录、再按 `available(session)` 追加客户端命令；
`sectionRows()`（`presentation.ts`）把「未列在 `SECTION_ROWS` 里的行」**追加到「指令」区末尾**——所以我们的
`/timer`、`/timer-off` 在空查询的菜单里排最后，需要滚动，直接打 `/t` 立刻命中。
另外 `available()` 返回 false 时该行直接不出现（`/timer-off` 未定时时正是如此）。
踩坑记录：菜单打开时会盖住输入框工具行，此时点时钟按钮无反应——曾误判成"命令注册把按钮搞坏了"。
兜底：`localStorage.setItem('psx:commands','off')` 后刷新可整体关闭命令注册。

最后一条"非契约"依赖：dsh 没有暴露"提交 composer"的 API，插件只能模拟用户操作。
`client.js` 里的 `pressSend()` 已经做了两级兜底（先点按钮、再在编辑框发 Enter），仍然失败时定时保持
已设定、5 秒后轮询重试，**不会产生副作用**。

## 升级 dsh 后的核对步骤

> 先跑自动化：`npm run compat:smoke -- --dsh <版本>`。它会在临时目录装 dsh、起一个 `web` profile、
> 调本插件的 Host 路由，并用无头浏览器确认按钮与设置页小节渲染出来；**不碰你的真实 profile**。
> 它通过之后，下面的人工核对才值得做。

1. 用上游源码（你自己的 fork 也行）对比这几处：
   - `packages/client/ui-conversation`：composer 的槽位声明与 `conversation.input.right` 是否还在；
   - `packages/client/ui-slots`：`register` 的选项是否有变化（`id`/`order`/`label`/`inject`）；
   - `packages/client/ui-commands`：`CommandUiContract` 的 `register` 签名与 `available`/`ui` 字段；
   - `packages/client/ui-theme`：主题变量（尤其 `--dsw-specific-selector`、`--dsw-elevation-prominent`）；
   - `packages/host/webserver`：`WebRoute` 的 `kind`/`path`/`handler` 是否仍是 node req/res。
2. 本仓库跑：`npm run check && npm test`。
3. 装进 profile（重新启用 bundle）并**刷新页面**，按 [RELEASING.md](RELEASING.md) 的真机检查单过一遍，
   其中最关键的是「到点自动按发送」这一步；如果没发出去，在浏览器 Console 跑：

   ```js
   __psxPromptSchedulerDebug()
   // { timer, sessionId, draftEmpty, sendButton, editor, commands }
   ```

   `sendButton` / `editor` 都为 false 时说明 dsh 的 composer DOM 变了，需要更新 `pressSend()` 的识别方式。
4. 更新 `package.json` 的 `dsh.compatibility.dshReleases`（把验证通过的版本加进去）与 CHANGELOG。

## 移动端 / 窄屏适配（0.2.2+）

- 小卡片用 `position: fixed` + 视口夹取（`max-width: calc(100vw - 16px)`、上下翻转、边距 8px），
  在窄屏/底部抽屉式 composer 下不会溢出视口。
- 不依赖宿主列布局；卡片始终贴着按钮出现，宿主换布局不需要改插件。
- 时钟按钮 28×28、`flex:none`，在空间紧张的移动工具行里不会被压缩；不注册 `label`，避免宿主把条目文字
  投影到工具行里。
- 若 dsh 后续把 composer 换成非 contenteditable 的编辑控件（如 textarea），`pressSend()` 的
  `editor` 兜底需要相应调整（`composerEditor()` 里选择器集中在一处）。

## 记录

| dsh 版本 | 验证结果 | 备注 |
|---|---|---|
| 0.2.1-rc.5 | 通过 | 0.1.x / 0.2.x 均在此外观与行为上验证 |
| 0.2.2-rc.1 | 通过 | 定时投递链路（0.2.0）、deadline + 按发送语义（0.3.0）都实测过 |

## 源码核对结论（0.2.2-rc.1，fork commit `fcc0ad4`）

以下结论来自源码，而不是反推安装包：

1. **`conversation.input.right` 渲染在 composer 的 `.standardControls` 里**
   （`packages/client/ui-conversation/src/client/skeleton/InputBar.tsx`），
   `.standardControls { display:flex; align-items:center; gap:12px; min-width:0 }`；
   容器宽度 < 560px 时 gap 降到 8px（`@container`）。**slot 的 `label` 只用于导航/标签页，
   不会投影成工具行文字**——所以按钮旁"多出文字"不是 label 造成的。
2. **composer 卡片有稳定的 DOM 钩子 `data-composer-card`**（`InputBar.tsx` 的 `cardRef`），
   编辑框与工具行都在它内部。小卡片改为锚定**整张 composer 卡片的顶部**，避免盖住正在编辑的草稿文字；
   `pressSend()` 也优先在 `[data-composer-card]` 内找发送按钮与编辑框。
3. **发送按钮**：`<button class="primary" aria-label={t('input.send')}>`，主键是 `aria-label`；
   CSS Modules 的类名是哈希的，**不能按类名找**，只能按可访问名称（我们已在做）。
4. **移动端规则**（`.agents/skills/dsh-responsive-ui/SKILL.md`）：
   - hover 效果必须包在 `@media (hover: hover)` 里；
   - `(pointer: coarse)` 下文本输入框有 16px 下限（避免 iOS 聚焦缩放），点按目标不能缩小；
   - 390 CSS px 是最低验收宽度，不能有意外重叠/裁切/横向滚动；
   - 辅助性 tooltip 在移动端不强制显示。

## dsh 0.2.3-alpha 通道核对（2026-12-07）

`@deepseek-ai/dsh-client-ui-conversation` 的 `dist-tags`：`latest = 0.0.1-rc.1`、`next = 0.2.2-rc.5`、**`alpha = 0.2.3-alpha.4`**。

下载 alpha 包逐项核对，我们依赖的接口都还在：

| 依赖点 | alpha 0.2.3-alpha.4 |
|---|---|
| `conversation.input.right` 槽位 | ✅ |
| `[data-composer-card]` | ✅ |
| `sessions.binding` / `sendSession` / `scopedSession` | ✅ |
| `sessions.retain(address, { source, connection })` | ✅ 存在，但 0.7.3 实测：对**未打开**的会话 `binding()` 仍返回空记录，不能据此静默发送 |
| 发送按钮 aria-label 规则 | ✅（未变） |

`package.json` 的 `compatibility` 已加 `0.2.3-alpha.1…alpha.4`。
**尚未真机验证**：alpha 需要装 alpha 版 dsh 才能端到端跑；当前结论只基于源码核对。

## dsh 0.3.0-alpha.1 核对（2026-12-11）

上游跳号：`0.2.3` 的 rc 还没出，直接从 `0.2.3-alpha.4` 跳到 **`dsh-v0.3.0-alpha.1`**（GitHub Releases，
桌面版；npm 的 `alpha` 标签仍停在 `0.2.3-alpha.4`，**npm 包尚未发布 0.3.0**）。

按 tag `dsh-v0.3.0-alpha.1` 的源码逐项核对（不是真机验证）：

| 依赖点 | 0.3.0-alpha.1 |
|---|---|
| 槽位 `conversation.input.right` | ✅ 仍在（list / session scope） |
| 槽位渲染顺序 `input.right → input.model → input.activity → 发送键` | ✅ 未变（`skeleton/InputBar.tsx`） |
| `[data-composer-card]` | ✅ 仍在（同一文件） |
| 发送键的 `aria-label`（动态 `primaryLabel`，运行中切 `input.stop`） | ✅ 仍是可访问名称，正则仍能匹配 |
| 槽位 `settings.section` | ✅ 仍在；外壳新增 `settings.section.view`（factory），`settings.section` 作为其子列表 |
| Host 的 `webServer.register` / `tools.register` | ✅ 未在变更说明里列出 |

新增可用点：

- **`conversation.input.overlay`**：composer 卡片的锚点容器（0.2.2 没有）。以后可以用它替代
  "读发送键矩形 + overlay 定位"的做法，卡片定位会更稳（当前实现仍用 `shell.overlay` + rect）。

升级说明里与本插件相关的条目：无。列出的破坏性变更（移除 `agent-loop` / 声明式 `agents`、把
`dsh-session-projection` 状态挪进 `SessionData`）都是 Agent/会话投影插件的事，我们不使用。

**结论：没有真机验证前不写进 `compatibility`。** 等 0.3.0 的 npm 包发布或桌面版可装，跑一遍
卡片、发送、跨会话、设置页四个场景后再加。

> 后续（2026-12-14）：npm 包已发布，`0.3.0-rc.1` / `0.3.0-rc.2` 都在隔离实例里跑完了冒烟与
> 真实点击端到端，已写入 `compatibility`。见下面两节。

## dsh 0.3.0-rc.1 实测（2026-12-13，npm `next`）

上游再次跳号：`0.2.3` 的 rc 直接跳过，`0.3.0-rc.1` 已于 2026-12-12 发布，npm 的 `next` 已指向它。

**这次不是只看源码，是真装了一个隔离实例**：

```powershell
# 临时目录 + 临时 DSH_HOME，绝不碰真实 profile
npm install @deepseek-ai/dsh@0.3.0-rc.1
dsh plugin --profile web add "link:<your checkout>"
dsh --profile web --port 7395 --no-open
```

结果（`0.7.9`）：

| 检查 | 结果 |
|---|---|
| Host 半边加载 | ✅ `/__dsh-prompt-scheduler/diagnostics` 返回 200 |
| `/snapshot` | ✅ 返回峰谷快照 |
| `send_timer` 工具注册 | ✅ `toolRegistered=true`（诊断字段新加，见下） |
| 客户端时钟按钮 | ✅ 无头 Edge 渲染出的 DOM 里有 `psx-btn` |
| 设置页小节 | ✅ DOM 里出现「定时发送」 |
| 启动日志错误 | ✅ 无 |

## 0.3.0 的破坏性变更里，与我们相关的

| 变更 | 影响 | 结论 |
|---|---|---|
| **工具扩展接口改为 Native/PTC 注册表**，`register()` 前会 `assertToolDefinition()`，**要求 `output.schema` + `render`** | 旧的纯 schema 定义会被拒绝 | 我们的定义早已带 `output/render/execute`，实测通过；但**其他插件会炸** |
| **Cordis 4.0.0-rc.12**：Loader/Include、YAML 解析、配置校验、统一服务访问错误、`ctx.emit` 聚合抛错 | `ctx.get` / `ctx.inject` 行为可能更严格 | 我们的 `ctx.get('slots')`、`ctx.inject(['tools'])`、`webServer.register`、`tools.register` 实测均正常 |
| **前端插件加载标准化 + 按包样式隔离**，旧插槽 DOM 层级选择器需更新 | 我们按属性选择（`[data-composer-card]`、aria-label）而不是层级，不受影响 | ✅ |
| 新增 `conversation.input.overlay` 锚点槽 | 可替代"读发送键矩形"的定位方式 | 待做（非必需） |
| Node 最低 24.22.3 | 只影响 dsh 运行时，不影响插件包 | 无 |
| `agent-loop`/声明式 `agents` 移除、Session 职责拆分 | Agent/投影类插件 | 不涉及 |

## 状态

- 源码 + 无头冒烟通过；真实点击端到端（开卡片、谷时设定、取消、自定义日期/时间、滚轮）随后也通过，
  见下一节。
- 因此 `compatibility` 已写入 `0.3.0-rc.1`（npm 的 `latest` 仍是它）与 `0.3.0-rc.2`。
- 新增诊断字段 `tool`（`registered` / `error`）：以后工具契约再变，打开「设置 → 定时发送」或调 `/diagnostics` 就能立刻看到注册失败原因，而不是工具悄悄消失。

## dsh 0.3.0-rc.2 实测（2026-12-14）

上游在 rc.1 之后两天就发了 rc.2（npm `next` 指向它，`latest` 仍是 rc.1），版本号只跳一个，
**这次没有新的破坏性变更列表**；用同一个隔离实例（临时目录 + 临时 DSH_HOME）跑了两套自动化，
都是仓库里的现成命令：

```powershell
npm run compat:smoke -- --dsh 0.3.0-rc.2   # 9/9
npm run e2e          -- --dsh 0.3.0-rc.2   # 13/13
```

| 检查 | 结果 |
|---|---|
| dsh 可执行 | ✅ `0.3.0-rc.2` |
| web 启动 + 会话 cookie | ✅ |
| `/diagnostics` / `/snapshot` / `/timer` | ✅ 均 200，时区 `Asia/Shanghai` |
| `send_timer` 工具注册 | ✅ |
| 客户端时钟按钮（无头 Edge） | ✅ |
| 设置页小节「定时发送」 | ✅ |
| 真实点击：开卡片 / 谷时设定 / 取消 / 自定义日期 / 时间滚轮 | ✅ 13/13（设置页场景因识别不到入口自动跳过） |
| 页面未捕获异常 | ✅ 无 |

> 本机是 Node 22.20，而 rc.2 的 `engines` 写的是 `^24.22.3 || >=26.13.1`：npm 只给 EBADENGINE
> 警告，不拦安装，实测运行正常。真机桌面版仍是另一回事（见下）。

## dsh 0.3.0-rc.3 与 0.3.0-rc.4 实测（2026-12-18）

两天内又连发两个 rc：`0.3.0-rc.3`（12-16，npm `latest` 指向它）与 `0.3.0-rc.4`（12-17，npm `next`）。
两版的上游发布说明里与我们相关的条目：**无**（rc.3 是 CUA 默认启用与修复，rc.4 只放宽了 Bash 工具
`description` 参数）。仍然各自在隔离实例里跑了两套自动化：

```powershell
npm run compat:smoke -- --dsh 0.3.0-rc.3   # 9/9
npm run e2e          -- --dsh 0.3.0-rc.3   # 13/13
npm run compat:smoke -- --dsh 0.3.0-rc.4   # 9/9
npm run e2e          -- --dsh 0.3.0-rc.4   # 13/13
```

| 检查 | rc.3 | rc.4 |
|---|---|---|
| dsh 可执行 / web 启动 + cookie | ✅ | ✅ |
| `/diagnostics`（0.7.11）/ `/snapshot` / `/timer` | ✅ 200 | ✅ 200 |
| `send_timer` 工具注册 | ✅ | ✅ |
| 客户端时钟按钮 / 设置页小节「定时发送」 | ✅ | ✅ |
| 真实点击：开卡片 / 谷时设定 / 取消 / 自定义日期 / 时间滚轮 | ✅ 13/13 | ✅ 13/13 |
| 页面未捕获异常 | ✅ 无 | ✅ 无 |

> 设置页场景沿用旧规则：识别不到「设置」入口按钮时自动跳过（两版都跳过）；设置页小节渲染已由
> 冒烟里的「定时发送」标签覆盖。

## dsh 0.3.0-rc.4 多会话发送机制核对（2026-12-19）

此前 D20 的结论"别的会话只能切视图点按钮"已过期：读 `@deepseek-ai/dsh-client-ui-conversation`
与 `dsh-api-session-controller` 的 rc.4 源码，并在隔离实例里实测，发现一条受支持的会话级发送路径：

```js
const ref = sessions.retain(sessionId, { source: 'draft', connection: false })
await ref.ready
const binding = sessions.binding(sessionId)          // retain 后立即有值；不需要打开过 UI
const input = conversation.input.for(binding.ctx)    // 目标会话自己的 composer 输入机
input.submit('queue', 'click')                       // 与按发送键同一个提交机
ref.release()
```

- `conversation` 是客户端 root 服务（`ctx.get('conversation')` 第三方便可拿到，已有注入探针）；
  `conversation.input` 的公开方法是 `for(actx)` / `requestDraftInitialization`，`for` 返回该会话的
  `SessionInput`，含 `state`、`notices`、`submit(mode?, source?)`、`setDraft` 等。
- `sessions.retain(id,{connection:false})` 后 `sessions.binding(id)` 同步有记录；`input.for(binding.ctx)`
  会创建该会话的 `SessionInputShell`，从 `localStorage['dsh.conversation.' + sessionId]`
  读取 DSH 自己持久化的 `{draft:{text,references},view,viewRequest}`。
- `input.submit('queue','click')` 在没有挂载 React 视图的后台会话上也会：`phase` plain→sending→plain，
  成功后 `draft` 清空并写一条真实的 `session.prompt`（Host 把会话从 blank 变成真实对话）。
- 只有已挂载的 `DefaultConversationViews` 才调用 `bindDraftPersistence(actions.setDraft)`；未挂载时
  提交机只清内存状态，`localStorage` 草稿需要额外清（保留 view/viewRequest）。
- 实测 3 个会话（A/C 后台、B 当前）同一毫秒到点：3/3 `sent` / `method: composer-input`，延迟约
  75/396/418 ms，草稿全清、当前视图未变、无页面异常。

> 之前 0.7.3 的"retain 后 binding 仍为空"是旧版行为；当前 rc.4 不再如此。
>
> **向下兼容（2026-12-19 补测）**：逐个解包 npm 包核对，`SessionInputResolver` / `requestDraftInitialization`
> 等输入机接口从 `@deepseek-ai/dsh-client-ui-conversation@0.2.2-rc.1` 起就有，一直到 `0.3.0-rc.3`；
> `0.2.1-rc.5` 的客户端包没有。隔离安装真实 dsh `0.2.2-rc.5` 实跑同一 3 会话同一毫秒测试：3/3
> `sent` / `composer-input`，延迟约 80/611/654 ms，草稿全清、当前会话不变、无页面异常。因此新能力
> 适用于 `0.2.2-rc.1` 及之后具备该接口的版本（运行时仍需能力探测；实测覆盖 `0.2.2-rc.5` 与
> `0.3.0-rc.4`）；`0.2.1-rc.5` 自动回退旧路径，提示文案也按运行时能力切换。

## dsh 0.3.0-rc.5 与 0.4.0-alpha.1 实测（2026-12-23）

2026-12-23 上游连发两版：`0.3.0-rc.5`（stable，发布说明只改了 pwsh 工具省略 `description` 与前台命令超时转后台的状态显示，与插件相关条目：无）与 `0.4.0-alpha.1`（develop，大更新：Agent/SubAgent、Cordis 事件监听、工具注册表、Session fork 等重构）。两者均在隔离 npm 环境和 Windows 10 LTSC 虚拟机（dsh web + Edge + fake-echo 伪模型）做了实测：

| 测试 | 0.3.0-rc.5 | 0.4.0-alpha.1 |
|---|---|---|
| 隔离 npm `compat:smoke` | 9/9 通过 | 9/9 通过 |
| 隔离 npm `e2e`（真实点击） | 13/13 通过（设置页小节仍 SKIP） | 13/13 通过（设置页小节仍 SKIP） |
| VM 内卡片 UI（`vm-card-test.mjs`） | 正常，无 pageerror | 正常，无 pageerror |
| VM 内三会话同一 `fireAtMs` 到点 | 3/3 `sent`：当前 `button` 24 ms；后台 `composer-input` 324/333 ms | 3/3 `sent`：当前 `button` 23 ms；后台 `composer-input` 456/486 ms |
| 到点后草稿 / 当前视图 / 剩余 timer | 3 草稿清空；当前视图不变；timer 清空 | 3 草稿清空；当前视图不变；timer 清空 |
| 伪模型 requests.log | 3 条对应草稿均到达 | 3 条对应草稿均到达 |

- 0.4.0-alpha.1 的破坏性变更集中在 Host 端 Agent/SubAgent/Cordis/工具注册表/fork 接口；prompt-scheduler 仅依赖 `ctx.inject(['webServer'/'tools'/'commandUi'])`、客户端 `ctx.inject(['conversation'])`、`ctx.get('slots')`、`slots.inject`、`sessions.retain`/`sessions.binding`、`conversation.input.for`，实测均未被破坏。
- 兼容矩阵（`package.json` 的 `dsh.compatibility.dshReleases`）已写入 `0.3.0-rc.5` 与 `0.4.0-alpha.1`。实测证据保存在 `D:\vm-test-work\`（`rc5-*`、`alpha1-*` 前缀文件）。

## dsh 0.4.0-alpha.2 实测（2026-12-26）

官方 npm `@deepseek-ai/dsh` 与 GitHub Releases 显示 2026-12-26 的 0.4 预发布是 **`0.4.0-alpha.2`**（`dist-tags.alpha`，develop feed），并不存在 `0.4.0-rc.2`。alpha.2 发布说明相关改动：会话全文搜索、长会话流畅度、上下文压缩机制、Cordis Fiber `signal`/`task()`、PTC 统一 `scoped-repl`、`agents.create`、Forge 服务拆分等；没有涉及 prompt-scheduler 使用的会话 composer 输入机与 client slots。

- 隔离 npm 环境（`@deepseek-ai/dsh@0.4.0-alpha.2`）：`compat:smoke` 9/9、`e2e` 13/13（设置页小节仍 SKIP，其余全部通过）。
- Windows 10 LTSC 虚拟机（dsh web + Edge + fake-echo）：卡片 UI 正常、无 pageerror；三会话同一 `fireAtMs` 到点 3/3 `sent`，当前会话 `method=button` 14 ms、后台 `method=composer-input` 514/545 ms；草稿全清、当前视图不变、伪模型收到 `vm-a-draft-alpha` / `vm-b-draft-bravo` / `vm-c-draft-charlie` 三条请求。
- `dsh.compatibility.dshReleases` 已写入 `0.4.0-alpha.2`。证据：`D:\vm-test-work\alpha2-*`。

## dsh 0.4.0-rc.1 实测（2026-12-27）

0.4.0 首个候选版 `0.4.0-rc.1` 已于 2026-12-26 16:15Z 左右进入 desktop stable/develop feed（npm `next`；GitHub Release `dsh-v0.4.0-rc.1`）。它汇总了自 0.3.0-rc.5 以来的全部 0.4 大更新（含 alpha.1/alpha.2/alpha.3 的内容）；对本插件而言仍只依赖 composer 输入机与 client slots，发布说明没有相关破坏性变更。

- 隔离 npm 环境（`@deepseek-ai/dsh@0.4.0-rc.1`，官方 registry）：`compat:smoke` 9/9、`e2e` 13/13（设置页小节仍 SKIP，其余全部通过）。
- Windows 10 LTSC 虚拟机（dsh web + Edge + fake-echo）：卡片 UI 正常、无 pageerror；三会话同一 `fireAtMs` 到点 3/3 `sent`：当前会话 `method=button`（`latencyMs=9`，事件落盘比 `fireAtMs` 晚约 1.09 s），后台两会话 `method=composer-input`（`latencyMs=1426/1450`）；草稿全清、当前视图不变、伪模型收到 `vm-a-draft-alpha` / `vm-b-draft-bravo` / `vm-c-draft-charlie` 三条请求（1:18:03–07；当时 VM 较慢导致到点整体滞后，但全部成功）。
- `dsh.compatibility.dshReleases` 已写入 `0.4.0-rc.1`。证据：`D:\vm-test-work\rc1-*`。

## dsh 0.4.0-rc.2 实测（2026-12-29）

`0.4.0-rc.2` 已进入 desktop stable feed 与 npm `next`（GitHub Release `dsh-v0.4.0-rc.2`）；发布说明只修复新建文件权限（0644）和结束轮次分叉按钮显示，未涉及本插件契约。核对 rc.2 tag 的 `dsh-client-ui-conversation` `moveDraft` 与 rc.1 相同（仍会清空源草稿并覆盖目标空白会话已有草稿），因此本次新增的草稿搬移保护仍有必要。

- 隔离 npm 环境（`@deepseek-ai/dsh@0.4.0-rc.2`，官方 registry）：`compat:smoke` 9/9、`e2e` 13/13（设置页小节仍 SKIP）。`scripts/compat-smoke.mjs` 的 Edge `--dump-dom` 在当前 Edge 159 对任意页面都返回 0 字节，已加 Playwright 回退；回退后 rc.1/rc.2 均 9/9。
- 隔离 npm + fake-echo 两阶段端到端（`repro-guard-rc2.mjs`）：两个工作区新对话分别写 `draft-A`/`draft-B` 并设同一 `fireAtMs`，在新建对话页用工作区选择器 A→B 后，A 仍持久化 `draft-A`、B 仍 `draft-B`（输入框显示 `draft-B`）；到点 B 当前会话 `method=button`（26 ms）、A 后台 `method=composer-input`（701 ms），草稿全清，伪模型分别收到 `draft-B` 与 `draft-A`。
- 客户端回归新增 5 条（覆盖保护、空目标不搬移、完整 DraftSnapshot 保留、普通编辑不误触、源草稿带附件时保守跳过），客户端测试 18/18 通过。
- `dsh.compatibility.dshReleases` 已写入 `0.4.0-rc.2`。证据：`D:\vm-test-work\repro-guard-rc2*`、`D:\vm-test-work\dsh-npm-rc2-04`。

## dsh 0.4.1-alpha.1 实测（2026-12-30）

`0.4.1-alpha.1` 已发布到 npm `alpha`（GitHub Release 未在当前网络拉取到）。重点变化是 `session-modes`：Web/桌面端默认智能体模式 `ptc`；标准模式改名传统模式 `standard` 且默认关闭；`minimal` 隐藏；内置 `cordis` 移除（日志保留原 ID，`cordis` 在未自定义时别名到 `standard`）；已有 standard/cordis 会话按传统模式继续，minimal 会话保持 minimal。Host 插件接口 `agentPresets.recompose` 改为 `agentPresets.select`；自定义/保存的预设需要添加 `tool-cua` 才提供原生电脑操作。官方包中没有“智能体引擎”字样，社区所说的新模式/预设界面应对应这组 `session-modes` 改动（“智能体引擎”应是第三方插件或社区叫法）。

- 隔离 npm 环境（`@deepseek-ai/dsh@0.4.1-alpha.1`，官方 registry）：`compat:smoke` 9/9、`e2e` 13/13（设置页小节仍 SKIP）；草稿保护 + 两个工作区新对话同刻定时端到端通过（伪模型收到各自 `draft-B` / `draft-A`）。
- 检查 alpha.1 源码：`dsh-client-ui-conversation` 的 `moveDraft` 与 rc.1/rc.2 相同，草稿保护仍必要。
- 真实会话迁移实测：把用户 profile 中标准模式会话 `session-1ea0226b`（237KB）与创造模式会话 `session-b679fe40`（252KB）连同工作区注册复制到隔离 alpha.1 profile：两者都能打开并渲染完整历史，标题旁显示“传统模式”；创造模式会话用 Fake Echo 成功续聊一轮。标准模式会话在隔离环境发送时提示“需要登录 DeepSeek 账号”（该会话旧模型选择是 `deepseek-account`，隔离环境未登录），这属于本地环境/模型选择问题，不是预设迁移失败。用户真实 profile 的 392 个会话记录分布：`liangshen` 154、`standard` 100、`cordis` 55、`ptc` 42、`router-spec` 7、`collab` 6、`minimal` 3、`router-standard` 2、`chat` 1、未记录 22。内置 standard/cordis/ptc/minimal/chat 会话按官方迁移指南继续可用；`liangshen`/`collab`/`router-*` 等自定义预设在升级前需确认其插件仍注册同名预设（尤其检查调用 `agentPresets.recompose` 的 Host 插件），否则会 `agent-preset/not-found`。
- `dsh.compatibility.dshReleases` 已写入 `0.4.1-alpha.1`。证据：`D:\vm-test-work\dsh-npm-alpha-041`、`D:\vm-test-work\test-old-sessions-alpha1.mjs`、`D:\vm-test-work\inspect-presets*.mjs`。
