# 贡献指南（Contributing）

感谢你愿意改进 `dsh-prompt-scheduler`。这个项目很小，流程也刻意保持简单——但请按下面的方式
提交，维护者才不用花时间猜你的改动。

## 先决条件

- Node.js `>= 22.19`（用 `node --version` 确认）。
- 一个已经装好 dsh 的 profile，用于真实环境验证 UI 行为。
- 本项目**没有任何 npm 依赖**：`npm install` 不会装东西，也不需要它。

## 安装与升级（细节）

普通用户只需要：**插件 → 添加插件 → 填 `dsh-prompt-scheduler` → 安装 → 重启 dsh**。
下面这些是调试和排查时才用得上的。

### 命令在哪运行

README 和本文档里的终端命令都在**系统终端**里运行，**不是 dsh 的聊天框**：

- Windows：`Win + X` → 终端 / PowerShell（示例用 `powershell` 标注）
- macOS：终端（Terminal）或 iTerm
- Linux：任意 shell（示例用 `bash` 标注）

命令本身（`dsh plugin …`、`npm …`）在各系统一致，只有路径写法不同：Windows 用 `%USERPROFILE%\`，
macOS/Linux 用 `~/`。若提示 `dsh` 不是可识别的命令，说明没装 CLI，改用界面安装。

### 安装源

界面安装默认用「中国大陆镜像源」。刚发布的新版本若显示"已是最新"，切到**官方源**再试一次。

### 装完检查

- 重启 dsh —— Host 半边只在启动时注册 `/__dsh-prompt-scheduler` 路由；
- 插件列表里「定时按发送」状态为**运行中**；
- 输入框右侧有时钟按钮，输入 `/timer` 能看到「定时发送…」；
- 设一个 1 分钟定时，到点自动发出——这是唯一的最终验收。

### 升级注意

- npm 版与本地 `link:` 版会互相覆盖，**不要混用**：开发用本地目录，日常用 npm 版；
- **0.6.0 起 Host 与浏览器半边必须一起升级**（路由口径变了）；
- 曾经手工覆盖过 `client.js` 的机器，整体重装一次最省心。

## 本地开发流程

```bash
git clone https://github.com/CYQ2007/dsh-prompt-scheduler.git
cd dsh-prompt-scheduler

# 1) 静态检查（语法）
npm run check

# 2) 跑测试（不联网、不依赖 dsh 运行时）
npm test

# 3) 打包内容自检（确认哪些文件会进入 npm 包）
npm run pack:dry
```

测试分三层，都直接用 node 运行、没有测试框架依赖：

| 文件 | 覆盖什么 |
|---|---|
| `test/time.test.mjs` | 展示时区工具：Intl 墙钟、墙钟→时刻、解析、与宿主时区无关 |
| `test/peak.test.mjs` | 峰谷规则：窗口半开边界、跨午夜、周末/节假日、生效时刻、相位切换、账本读取与 mtime 缓存 |
| `test/host-smoke.mjs` | Host 路由 + agent 工具：HTTP 契约、CSRF 头、错误码、单条限制与替换 |

## 自动化验证（推荐先跑）

两条命令都在**临时目录 + 临时 DSH_HOME** 里跑，绝不碰你自己的 profile：

```bash
npm run compat:smoke -- --dsh <版本>    # Host 路由 + 工具注册 + 无头渲染（快）
npm run e2e -- --dsh <版本>             # 真实点击：开卡片、设定、取消、自定义日期/时间（慢）
```

- 已有安装可加 `--dsh-dir <目录>` 复用，省几分钟；
- e2e 用本机 Edge/Chrome（Playwright，无需下载浏览器）；`--with <插件>` 可验证与其它插件共存；
- 失败时加 `--keep` 保留临时目录，方便查日志。

## 把插件装进本机 dsh 验证

```bash
# 把当前目录作为 bundle 装进某个 profile（会以 link 方式引用，改代码后热加载）
dsh plugin --profile <profile> add <本目录绝对路径>
```

然后在 dsh 的「设置 → 插件管理」里启用 `dsh-prompt-scheduler`。改了 `client.js` 或 `index.js` 之后：

- Host 半边（`index.js`、`lib/*.js`）需要重新加载插件（插件管理里禁用再启用该 bundle 最省事）；
- 浏览器半边（`client.js`）如果界面没变化，刷新页面（Ctrl+R）。

## 分支与提交

- `main` 始终可发布：只接受能让 `npm run check && npm test` 通过的提交。
- 改动请开分支：`feat/<简短描述>`、`fix/<简短描述>`、`docs/<简短描述>`。
- 提交信息用 [Conventional Commits](https://www.conventionalcommits.org/zh-hans/)：
  `feat: 支持重复提醒`、`fix: 谷时模式在 13:59 会跨进峰时`、`docs: 补充安装说明`、`chore: 整理 CI`。
- 一个 PR 只做一件事；纯格式化/重排请不要混在功能改动里。

## 提交 PR

1. 从 `main` 拉分支，改完在本地跑 `npm run check && npm test`。
2. 推送分支，在 GitHub 开 PR（模板会自动出现），写清：
   - 改了什么、为什么；
   - 手动验证步骤（截图或文字说明都可以）；
   - 破坏了哪些兼容性（HTTP 契约、`cordis.patch.yml` 的 config 键、工具参数）。
3. CI 必须全绿（Windows + Linux，Node 22/24）。

## 代码约定

- 纯 ESM JavaScript，**不要给 Host 半边加第三方依赖**；新增依赖需要先说清理由。
- **Host 半边保持无状态、无动作**：它只算峰谷、只读写截止时间，不发送消息、不起计时器；"按下发送"只发生在
  浏览器端（`client.js`）。这条边界是 0.3.0 的语义核心，改动前先看 `docs/ARCHITECTURE.md`。
- 浏览器端的计时逻辑测试只能靠真机检查单（见 `docs/RELEASING.md`）；Host 侧新增逻辑必须有假时钟/假 fs 单测。
- 任何"什么时间算谷价"的判断都必须走 `lib/peak.js`，不要在浏览器端复制一份（浏览器端只能展示，不能判定）。
- 浏览器端只能用 `--dsw-*` 主题变量做颜色；不要 `require` 任何 `@deepseek-ai/*` 包。
- 新增或修改 HTTP 字段时，同步更新 `README.md` 的接口表与 `docs/ARCHITECTURE.md`。

## 公开 / 内部 的边界（硬性）

这个仓库是**公开仓库**，只放使用者需要的东西。维护者的过程记录（状态快照、复查清单、
里程碑、运营手册、调研笔记）放在仓库外：仓库外的 notes 目录。

- 不要把这些文件 `git add` 回来（`.gitignore` 已拦住，`npm run check` 的 `check-public` 也会失败）；
- 不要写机器绝对路径、私人邮箱、token（`check-public` 会扫描内容）；
- `docs/` 只保留面向使用者的设计文档，`package.json` 的 `files` 不要把 `docs` 打进 npm 包。

## 变更记录纪律

对话不是档案。**任何一次改动，只有写进仓库才算完成**——上下文会被压缩、会话会被换掉。

| 触发 | 必须更新 |
|---|---|
| 任何代码改动 | `CHANGELOG.md` 的 `[Unreleased]` 或当前版本小节 |
| 做了有取舍的决定 | 维护者内部决策记录（仓库外 notes）：新增 `D<n>`，写清决定、原因、代价、否决了什么 |
| 改了分层 / 数据流 / 接口 | `docs/ARCHITECTURE.md` + `README.md` 的接口表 |
| 发版 | `CHANGELOG.md` + `docs/RELEASING.md` 里踩到的新坑 + `git tag` |
| 上游发了新 dsh | 跑 `npm run compat:smoke -- --dsh <版本>` 与 `npm run e2e -- --dsh <版本>`，把结果写进 `docs/UPSTREAM.md` |

写法要求：

1. **可复核**：写数字、命令、提交号，不写"已优化""应该没问题"。
2. **区分验过与未验**：单测通过但真机没验，要写成两件事。
3. **不写流水账**：只记"现在是什么、为什么、还剩什么"，逐日过程交给 `git log`。

### 测试的运行纪律（硬性，来自一次事故）

2026-11-23：新写的客户端测试 harness 第一次被裸跑（`node test/client-dom.test.mjs`），
测试桩让客户端无限重渲染，进程涨到 3–4 GB，**把同机的 dsh 和 WorkBuddy 一起拖进 OOM 崩溃**。
之后固定下来：

1. **任何新 harness 第一次只能单用例 + 上限**：`node --max-old-space-size=256 --test-name-pattern=<一条>`，
   外加墙钟强杀；跑通再跑全套。
2. **客户端测试只能走 `npm test` / `scripts/run-client-tests.mjs`**：脚本内置 256 MB 堆上限与
   60 秒强杀。不要绕过它直接 `node test/client-dom.test.mjs`。
3. **测试桩要能自己喊停**：`client-dom` 的 fetch 桩在 120 次调用后直接判死（而不是等 OOM）。
4. 桩必须实现客户端真实使用的方法——比如 `callHost` 用的是 `res.text()` 而不是 `res.json()`。

## 报告问题

- Bug：用 issue 模板，附 dsh 版本（设置页可见）、操作系统、复现步骤、以及 `$DSH_HOME`（默认 `~/.dsh`，Windows `%USERPROFILE%\.dsh`）里与插件相关的日志行。
- 安全：不要开公开 issue，见 [SECURITY.md](SECURITY.md)。
