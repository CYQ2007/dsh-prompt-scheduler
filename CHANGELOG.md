# Changelog

本项目的重要变更记录在此文件。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [Unreleased]

暂无。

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

[Unreleased]: https://github.com/CYQ2007/dsh-prompt-scheduler/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/CYQ2007/dsh-prompt-scheduler/releases/tag/v0.2.0
[0.1.0]: https://github.com/CYQ2007/dsh-prompt-scheduler/releases/tag/v0.1.0
