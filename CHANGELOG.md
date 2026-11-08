# Changelog

本项目的重要变更记录在此文件。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [Unreleased]

暂无。

## [0.1.0] - 2026-11-08

首个公开版本。功能在上述三轮迭代中定型：

### Added

- 输入框工具行的闹钟按钮：在会话输入框写好提示词，点一下即可设定稍后自动发送。
- 只读预览 + 编辑：有草稿时对话框只展示待发送内容与时间选择；空草稿时可直接写。
- 两种时间选择：
  - **谷时**：按 DeepSeek 官方峰谷规则计算下一次真正的谷价时刻（若 1 分钟后进入峰时则顺延到峰段结束）；
  - **自定义**：任意日期 + 时间，并标注该时刻是谷价 / 峰价 / 平价。
- 峰谷规则与 `cost-meter` 插件完全对齐：读取其账本的 `peakWindows` / `peakHolidays` / `peakEffectiveAt`，
  读不到时回退内置的 DeepSeek 官方规则（峰时 UTC 01–04、06–10；周末与法定节假日全天谷价）。
- **同一会话只保留一条待发送消息**：已有定时消息时再设定走「替换」（先删旧的再建新的），
  服务端拒绝第二条（`code: already_scheduled`），避免多条同时到点互相干扰。
- 发送成功后清空输入框草稿，并显示「已设定，将在 … 自动发送」。
- agent 工具 `prompt_schedule`（`list` / `create` / `cancel`，支持 `when: offpeak`），供模型自己排定时任务。
- 插件管理页显示中文/英文标题与描述、原创图标。
- 单元测试与冒烟测试：展示时区工具、峰谷规则与账本读取、Host 路由与工具（含 CSRF、错误码、单条限制）。

### Notes

- 计时与持久化完全委托 dsh 内置的提醒引擎（`@deepseek-ai/dsh-schedule`），插件本身没有计时器与常驻进程。
- dsh 关闭期间不会投递；错过的任务在下次启动补发（可能落在峰价时段）。
- 仅支持一次性提醒，暂不支持重复规则。

[Unreleased]: https://github.com/CYQ2007/dsh-prompt-scheduler/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/CYQ2007/dsh-prompt-scheduler/releases/tag/v0.1.0
