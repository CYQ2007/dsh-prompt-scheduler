# 跟进 dsh 上游（UPSTREAM）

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

最后一条是唯一"非契约"的依赖：dsh 没有暴露"提交 composer"的 API，插件只能模拟用户操作。
`client.js` 里的 `pressSend()` 已经做了两级兜底（先点按钮、再在编辑框发 Enter），仍然失败时定时保持
已设定、5 秒后轮询重试，**不会产生副作用**。

## 升级 dsh 后的核对步骤

1. 用上游源码（你自己的 fork 也行）对比这几处：
   - `packages/client/ui-conversation`：composer 的槽位声明与 `conversation.input.right` 是否还在；
   - `packages/client/ui-slots`：`register` 的选项是否有变化（`id`/`order`/`label`/`inject`）；
   - `packages/client/ui-theme`：主题变量（尤其 `--dsw-specific-selector`、`--dsw-elevation-prominent`）；
   - `packages/host/webserver`：`WebRoute` 的 `kind`/`path`/`handler` 是否仍是 node req/res。
2. 本仓库跑：`npm run check && npm test`。
3. 装进 profile（重新启用 bundle）并**刷新页面**，按 [RELEASING.md](RELEASING.md) 的真机检查单过一遍，
   其中最关键的是「到点自动按发送」这一步；如果没发出去，在浏览器 Console 跑：

   ```js
   __psxPromptSchedulerDebug()
   // { timer, sessionId, draftEmpty, sendButton, editor }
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
