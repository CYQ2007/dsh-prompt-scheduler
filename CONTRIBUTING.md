# 贡献指南（Contributing）

感谢你愿意改进 `dsh-prompt-scheduler`。这个项目很小，流程也刻意保持简单——但请按下面的方式
提交，维护者才不用花时间猜你的改动。

## 先决条件

- Node.js `>= 22.19`（用 `node --version` 确认）。
- 一个已经装好 dsh 的 profile，用于真实环境验证 UI 行为。
- 本项目**没有任何 npm 依赖**：`npm install` 不会装东西，也不需要它。

## 本地开发流程

```powershell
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

## 把插件装进本机 dsh 验证

```powershell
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

## 报告问题

- Bug：用 issue 模板，附 dsh 版本（设置页可见）、操作系统、复现步骤、以及 `%USERPROFILE%\.dsh` 里与插件相关的日志行。
- 安全：不要开公开 issue，见 [SECURITY.md](SECURITY.md)。
