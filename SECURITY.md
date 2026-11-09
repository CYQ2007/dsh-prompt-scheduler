# 安全策略（Security）

## 支持范围

只维护最新发布版本（当前 `0.3.x`）。旧版本发现问题会提示升级，不单独出补丁。

## 报告漏洞

请不要开公开 issue。用 GitHub 的私有漏洞报告（仓库 → Security → Report a vulnerability），
或直接邮件联系维护者（GitHub 个人主页上的邮箱）。请附：

- 受影响的版本与 dsh 版本；
- 复现步骤或最小 PoC；
- 影响面（读取本地文件、越权发起发送、XSS、路径穿越……）。

## 安全边界（评估时参考）

- **本地 HTTP 路由**：Host 注册 `POST /__dsh-prompt-scheduler`，只服务同源页面，要求自定义头
  `x-dsh-prompt-scheduler: 1`（跨源请求必须走 CORS 预检，而本路由不应答预检，等于 CSRF 门）。
  路由不接受 GET，不返回文件，不执行传入命令，**也不会发送任何消息**。
- **本地文件**：只写自己的截止时间文件
  `$DSH_HOME/storages/prompt-scheduler/timer.json`（原子写，只含 `fireAtMs` / `createdAtMs`，不含聊天内容）；
  只**读** `cost-meter` 账本里的 `config.peak*` 字段（峰谷窗口/节假日/生效时刻）。
- **发送发生在页面里**：到点由浏览器端点击 composer 的发送按钮（找不到按钮时合成一次 Enter），
  与用户亲手点击同一条路径；插件没有额外的发送权限，也无法向其他会话发消息、无法提升工具权限或绕过审批。
- **不联网**：插件没有任何出网请求；峰谷规则本地计算。
- **计时器**：浏览器的 `setTimeout` + 5 秒轮询；页面关闭即停止。Host 侧没有任何计时器。
- **多标签页**：按发送前用 localStorage 标记抢占，避免同一截止时间被按两次。
