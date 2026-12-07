# 文档索引 / Documentation index

面向用户的文档在仓库根目录（User-facing docs live at the repository root），内部维护记录在 `docs/`。

## User-facing

| 文档 | English | 内容 |
|---|---|---|
| [README.md](../README.md) | [README.en.md](../README.en.md) | 它做什么/不做什么、安装、使用、边界、配置、排查 |
| [CONTRIBUTING.md](../CONTRIBUTING.md) | [CONTRIBUTING.en.md](../CONTRIBUTING.en.md) | 本地开发、测试纪律、提交与 PR、进度记录规则 |
| [CODE_OF_CONDUCT.md](../CODE_OF_CONDUCT.md) | 双语 / bilingual | 行为准则 |
| [SECURITY.md](../SECURITY.md) | 中文正文 + English summary | 漏洞报告方式、安全边界 |
| [CHANGELOG.md](../CHANGELOG.md) | — | 每个版本改了什么 |

## Maintainer（维护者内部记录）

每份文件顶部都有一段 **English summary**；正文为中文。

| 文档 | 内容 |
|---|---|
| [PROGRESS.md](PROGRESS.md) | **状态快照、真机验证矩阵、下一步、环境操作**（压缩上下文后先读它） |
| [REVIEW.md](REVIEW.md) | 开源前的架构/质量/性能复查，P0–P3 清单与结论 |
| [DECISIONS.md](DECISIONS.md) | D1–D16 决策记录：为什么定时的是动作、为什么留 HTTP 路由、为什么不支持重复定时 |
| [ARCHITECTURE.md](ARCHITECTURE.md) | 分层、数据流、依赖的四个扩展点 |
| [PLAN.md](PLAN.md) | 定位、不变量、里程碑 M0–M9、路线图 |
| [MAINTAINING.md](MAINTAINING.md) | 开源后的运营手册：仓库设置、发布策略、issue/PR 流程、支持边界、前 30 天计划 |
| [OSS-HANDBOOK-zh.md](OSS-HANDBOOK-zh.md) | **首次开源必读（中文）**：Git/GitHub 日常循环、仓库设置清单、issue 标签与回复模板、版版本策略、周/月维护节奏、无赞助运营、Git 保命手册 |
| [MOBILE.md](MOBILE.md) | 移动端现状（社区方案对比）与适配原则、验收清单 |
| [RELEASING.md](RELEASING.md) | 发版检查单、OIDC 信任发布配置与自检、本地兜底 |
| [UPSTREAM.md](UPSTREAM.md) | 如何核对新 dsh 版本是否仍支持我们的扩展点 |

## 阅读顺序建议

- **想用插件**：README
- **想贡献代码**：CONTRIBUTING → ARCHITECTURE → PROGRESS（了解现状）
- **接手维护**：PROGRESS → MAINTAINING → DECISIONS → RELEASING
