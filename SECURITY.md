# 安全策略（Security）

> **English summary.** Only the latest release is supported. Report vulnerabilities privately via
> GitHub Security Advisories (Security → Report a vulnerability) — never in a public issue — and expect
> an acknowledgement within 24 hours. The plugin never sends messages from the Host, never makes network
> requests, and only stores a deadline file plus an event log under `$DSH_HOME/storages/prompt-scheduler/`.
> 中文正文如下。

## 支持范围

只维护**最新发布版本**。旧版本发现问题会提示升级，不单独出补丁；安全修复通常以一个 patch 版本发布。

## 报告漏洞

请不要开公开 issue。用 GitHub 的私有漏洞报告（仓库 → **Security** → **Report a vulnerability**），
公开后也可以走 GitHub Discussions 提问，但**漏洞细节只走私密报告**。请附：

- 受影响的插件版本与 dsh 版本；
- 复现步骤或最小 PoC；
- 影响面（读取本地文件、越权发起发送、XSS、路径穿越……）。

确认流程：**24 小时内确认收到 → 48 小时内给出初步影响判断 → 修复后发 patch + GHSA**。

## 安全边界（评估时参考）

- **本地 HTTP 路由**：Host 注册 `POST /__dsh-prompt-scheduler/*`，只服务同源页面，要求自定义头
  `x-dsh-prompt-scheduler: 1`（跨源请求必须走 CORS 预检，而本路由不应答预检，等于 CSRF 门）；
  请求体上限 256 KiB；不接受 GET，不返回文件，不执行传入命令，**也不会发送任何消息**。
- **本地文件**：只写自己的截止时间文件
  `$DSH_HOME/storages/prompt-scheduler/timer.json`（原子写，只含 `fireAtMs` / `createdAtMs`，不含聊天内容）
  与事件日志 `events.log`（只含时间、结局、sessionId，不含消息文本）；
  只**读** `cost-meter` 账本里的 `config.peak*` 字段（峰谷窗口/节假日/生效时刻）。
- **发送发生在页面里**：到点由浏览器端点击 composer 的发送按钮（找不到按钮时合成一次 Enter），
  与用户亲手点击同一条路径；插件没有额外的发送权限，也无法向其他会话发消息、无法提升工具权限或绕过审批。
- **不联网**：插件没有任何出网请求；峰谷规则本地计算。
- **计时器**：浏览器端本地 `setTimeout` 到点，另有自适应轮询（无定时 60 s、有定时 15 s）做对账；
  页面关闭即停止。**Host 侧没有任何计时器**。
- **多标签页**：按发送前用 localStorage 标记抢占，避免同一截止时间被按两次。
