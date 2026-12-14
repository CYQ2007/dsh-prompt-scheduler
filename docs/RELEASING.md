# 发布检查单

> 本文命令跨平台：`git` / `npm` 在 Windows PowerShell、macOS、Linux 下一致；
> 只有路径写法不同（Windows `%USERPROFILE%`，macOS/Linux `~`）。示例块标注 `powershell` 的属于 Windows 专属操作。（RELEASING）

> **English summary.** The release checklist: version + CHANGELOG, tag-driven publishing through
> GitHub Actions with npm **trusted publishing (OIDC)** — no token, no interactive 2FA — plus the
> one-time npmjs.com registration and a self-check release. §0.3 keeps the local 2FA fallback with its
> traps (the CLI auth link expires in ~2 minutes; tokens die after auth changes).

给维护者用。每次发版照做一遍，避免"忘了改版本号/忘了打标签/包内容不对"。

## 0. 一次性准备

- GitHub 仓库已建好，`origin` 指向 `https://github.com/CYQ2007/dsh-prompt-scheduler.git`。
- npm 账号已登录（`npm whoami` 有输出）。首次发布前确认包名未被占用：
  `npm view dsh-prompt-scheduler version`（404 = 可用）。
- 本地 git 身份已配置（`git config user.name` / `user.email`）。
- npm 账号**验证过邮箱**（未验证时 `npm publish` 会 403）：npmjs.com → Account → Email 状态 verified。

### 0.1 Trusted Publishing（OIDC，推荐；发布不再需要 token / 2FA）

`release.yml` 的 `publish-npm` job 已经写好，只差 npm 侧一次性登记：

1. 登录 npmjs.com → 打开包页面 `dsh-prompt-scheduler` → **Settings** → **Trusted Publisher** →
   **GitHub Actions**，填：
   - Organization or user：`CYQ2007`
   - Repository：`dsh-prompt-scheduler`
   - Workflow filename：`release.yml`（只写文件名，不带路径）
   - Environment：留空
2. 保存后，**两天内**完成一次成功发布（见 0.2 自检），否则这条信任配置可能失效、需要重配。
3. 之后发布流程变成：**推 tag → Actions 自动跑测试 → 自动 `npm publish`**，不需要你在浏览器点 2FA。

硬性要求（workflow 里已经处理好）：

| 要求 | 现状 |
|---|---|
| npm ≥ 11.5.1（Node 22 自带的是 10.x） | workflow 里 `npm install -g npm@11` |
| `permissions: id-token: write` | 只在 `publish-npm` job 上 |
| `package.json` 的 `repository.url` 与 GitHub 仓库一致 | `git+https://github.com/CYQ2007/dsh-prompt-scheduler.git` |
| **provenance 只对公开仓库生成** | 仓库目前私有，所以 workflow **没有**加 `--provenance`；转公开时同一次提交把它加上（npm 会自动生成"Built and signed on GitHub Actions"） |

### 0.2 OIDC 自检（2026-11-24，随 0.6.1 完成）

第一次真实 OIDC 发布的结果，含一个需要记住的教训：

- tag `v0.6.1`（提交 `a0917c6`）推送后**无人操作**，约 4–5 分钟后 registry 出现 0.6.1；
- **npm 侧成功**：tarball 50,784 字节、sha1 `b2577ad506c88b8fd6bd6a5af25c7b6d9ffe4506`，
  registry 的 `_npmUser` 是
  `{"name":"GitHub Actions","email":"npm-oidc-no-reply@github.com","trustedPublisher":{"id":"github","oidcConfigId":"…"}}`
  —— 发布者是 GitHub Actions 而不是账号本人，证明走的是 OIDC 信任发布；
- **但 Actions 那次运行是红的**：红在我自己加的"轮询 registry"步骤（只等 2 分钟，实际传播 4–5 分钟）。
  即"发布成功、检查器误判"。0.6.2 已修：轮询 8 分钟、走 registry 版本端点 + no-cache、
  超时降级为 warning（因为 `npm publish` 退出码 0 才是权威信号），并让工作流可重跑（版本已存在则跳过发布）。

**结论**：以后判断"发版成功没有"看两处 —— registry 上有没有这个版本（权威），以及 Actions 是否绿
（0.6.2 起才可信）。两者冲突时以 registry 为准。

以下步骤只在换包名/换仓库时才需要重做：

```powershell
# 1) 随便发个补丁版（例如 0.6.1），走正常发版流程
git tag v0.6.1 && git push origin v0.6.1
# 2) 看 Actions：verify → release → publish-npm 三步都应绿
# 3) 确认 registry 上有这个版本（workflow 最后一步也会自动等它）
npm view dsh-prompt-scheduler version
```

若 Actions 里 `publish-npm` 报 `EOTP`/`403`：多半是 npm 侧登记没保存、workflow 文件名写成了
`.github/workflows/release.yml`（要写 `release.yml`）、或 `id-token: write` 没加。

### 0.3 兜底：本地手动发布（OIDC 不可用时）

`npm login --registry=https://registry.npmjs.org/` 之后 `npm publish`，浏览器里点一次 2FA。
注意：

- CLI 登录态的 **2FA 授权链接只活约 2 分钟**，超时会报
  `404 Not Found - GET https://registry.npmjs.org/-/v1/done?authId=...`（2026-11-23 实际踩过两次）；
  遇到就重新 `npm publish` 拿新链接，**立刻**在浏览器里确认。
- 登录 token 会在改过 2FA 设置后失效（`npm whoami` 401）；重新 `npm login` 即可。
- 长期 token 的"直连发布"2027-01 起会被 npm 限制，所以本地手发只当兜底。

## 1. 准备版本

1. 确认 `main` 干净且 CI 全绿：`git status`、GitHub Actions 页。
2. 决定版本号（语义化版本；0.x 阶段破坏性改动也升 minor）。
3. 更新两处版本号，必须一致：
   - `package.json` 的 `version`
   - `CHANGELOG.md`：把 `[Unreleased]` 改成 `[x.y.z] - YYYY-MM-DD`，并补上 compare 链接
4. 本地跑一遍：

   ```powershell
   npm run check
   npm test
   npm run pack:dry   # 看会进包的文件列表，确认没有 test/、docs/、内部笔记
   ```

5. 真实环境冒烟（必做，CI 覆盖不到）：
   - 安装/重装本 bundle，刷新页面（`client.js` 改动需要刷新，Host 改动需要禁用再启用 bundle）；
   - 输入框写一句 → 点发送按钮旁的小时钟 → 小窗口贴着按钮出现、**没有灰色蒙版**、焦点还在输入框；
   - 选「谷时」→ 设定 → **输入框内容保留**、按钮出现小圆点 → 再点开应看到「将于 HH:MM 自动按发送」，
     试「改时间」与「取消定时」；
   - **到点按发送**：设一个 1–2 分钟后的定时，输入框保持有内容不要动 → 到点消息应自己发出去，成为
     一条普通用户消息并开始一轮（**不应**有 `[SCHEDULE REMINDER]` 外壳）；
   - **改内容**：设定后修改输入框里的文字，到点应发送**修改后**的内容（验证"定时的是动作不是消息"）；
   - **空输入**：设定后清空输入框，到点应跳过并自动取消定时，不发空消息；
   - 多标签页（可选）：同一 workspace 开两个标签页并各设同一时段 → 只应发送一次。

## 2. 提交与打标签

```powershell
git add -A
git commit -m "chore(release): v0.2.0"
git tag -a v0.2.0 -m "v0.2.0"
git push origin main
git push origin v0.2.0
```

标签必须是带说明的 annotated tag（`-a`）。推 `v*` 标签会触发 `.github/workflows/release.yml`：
重新跑一遍检查与测试，然后用 GitHub 自动生成的 release notes 建 Release。

## 3. 检查 Release

- 仓库 → Releases：`v0.2.0` 存在，说明文字正确，源码 zip/tar 可下载。
- 若 workflow 失败：修好问题后删除本地与远端标签，重打一次：
  `git tag -d v0.2.0 && git push origin :refs/tags/v0.2.0`，再按上一步重来。

## 3.5 怎么判定"发布成功"（别信本地镜像）

本机 `npm config get registry` 可能是**国内镜像**（实测 `mirrors.huaweicloud.com`），同步滞后几分钟到几十分钟。
**以官方注册表为准**：

```bash
npm view <pkg> version --registry=https://registry.npmjs.org
# 或
node --input-type=module -e "const d=await (await fetch('https://registry.npmjs.org/<pkg>')).json();console.log(d['dist-tags'].latest, d.versions['<ver>']?.dist.shasum)"
```

2026-12-05 实测：Actions 三个 job 全绿、官方注册表 `17:02:16Z` 已有 `0.7.3`，
本地镜像仍显示 `0.6.2`，白轮询了 7 分钟。

## 3.6 两条实战教训（2026-12-09）

### publish 现在是"尽力而为"（2026-12-13）

release.yml 的 npm 发布步骤加了 continue-on-error：OIDC 被拒（例如仓库重建后 Trusted Publisher 对不上）时只告警、不把 Release 拖红，并在 workflow 的 Summary 里给出本机发布命令。所以看到"Release 全绿但 npm 没有新版本"时，先看 publish 步骤的告警：

    cd <仓库>
    npm publish --registry https://registry.npmjs.org

发布后仍以官方注册表为准（见 §3.5）。这是刻意的取舍：GitHub Release 与 npm 发布是两件事，不该因为 npm 侧的 OIDC 配置问题让前者显示失败。

## 3.6 两条实战教训（2026-12-09）

### 删库重建后，OIDC 绑定会失效

GitHub 仓库删除再重建后，npm 的 Trusted Publisher 记录与新的仓库身份对不上，发布报
`npm error code ENEEDAUTH`（npm 退回到"需要 token"，而 OIDC 流程没有 token）。
修法：npmjs.com → 包 → Settings → Trusted Publisher → 删除旧条目 → 重新添加
（Owner / Repository / Workflow filename = `release.yml`，Environment 留空）→ 保存后重新推 tag。

### 移动一个已经推过的 tag

`git push --force` 与删远程 tag 都可能被本地安全策略拦下，而且会丢掉"远程没被别人改过"的保证。
用带租约的推送代替：

```bash
# 先查远程当前指向，再带着它做租约
git push --force-with-lease=refs/tags/vX.Y.Z:<远程旧SHA> origin refs/tags/vX.Y.Z:refs/tags/vX.Y.Z
```

## 4. 发布到 npm（首次或后续）

```powershell
# 登录必须显式指定官方源：本机 npm 源是华为云镜像，登录/发布会打到镜像上
npm login --registry=https://registry.npmjs.org/
npm whoami --registry=https://registry.npmjs.org/   # 确认登录
npm publish                                          # publishConfig 已锁定官方源 + public
npm view dsh-prompt-scheduler version                # 回读确认（应等于 package.json 的 version）
```

发布前先看一眼包内容（当前应只有 14 个文件：index.js / lib/×4 / client.js / cordis.patch.yml /
locale×2 / icon.svg / LICENSE / README×2 / package.json，**不含** test/ 与 docs/）：

```powershell
npm run pack:dry
```

发布后确认：

1. `npm view dsh-prompt-scheduler version` 返回新版本号；
2. <https://www.npmjs.com/package/dsh-prompt-scheduler> 能打开，README 渲染正常；
3. 装一遍验证（换 profile 或同一台机器先移除 link 安装）：
   `dsh plugin --profile <profile> add dsh-prompt-scheduler`，刷新页面确认时钟按钮出现、
   到点自动发送仍工作（用 `send_timer action:"log"` 看 `events.log` 自证）。

注意：

- `package.json` 里**不能有 `private: true`**，否则会被 npm 拒绝。
- `files` 字段决定包里有什么；`README.md`、`LICENSE`、`CHANGELOG.md`、`package.json` 由 npm 自动带上。
- 发布即不可撤回（只能 deprecate）。发错了就立刻发一个 `x.y.z+1` 修好，并在 CHANGELOG 说明。
- 后续发版同样先改版本号、再 `npm publish`，保持 git tag 与 npm 版本一致。

## 5. 让插件市场收录（可选）

社区市场通常通过 PR 往 `awesome-dsh-plugin` 目录里加一条记录（name / 描述 zh+en / 仓库地址 /
分类）。流程以该仓库的 CONTRIBUTING 为准；收录后用户就能在 dsh 的插件市场里搜到并一键安装。

**合并不等于立刻可见。** 实测（2026-12-14）：PR 合并后列表页当天就有，但 dsh 市场读的是
`dsh-plugin-catalog` 这个 npm 包，它只在**每天夜间构建**（约 15:20 北京时间）结束时发布，
push/merge 都不触发。所以「合并了但市场搜不到」是正常的，先等一次夜间构建。

夜间构建完成后，若市场仍搜不到，通常是 jsdelivr 对「不带版本号」的地址缓存了旧的
`latest`（响应头 `x-jsd-version` 落后、`age` 很大、`s-maxage=43200` 即 12 小时）。手动清一次：

```bash
curl -s https://purge.jsdelivr.net/npm/dsh-plugin-catalog/index.json
# 返回 {"status":"finished", ...} 即为清理成功；再刷新市场页面即可
```

确认新目录里有没有自己那条（不需要下载整个文件）：

```bash
curl -s https://cdn.jsdelivr.net/npm/dsh-plugin-catalog/index.json | grep -c dsh-<你的包名>
```

## 6. 回滚

- GitHub Release 出问题：删除该 Release 与标签即可，`main` 不会被影响。
- npm 包有严重问题：`npm deprecate dsh-prompt-scheduler@0.1.0 "use 0.1.1"`，然后尽快发修复版。
- 不要 force-push `main`；回滚用 `git revert` 生成一个新提交。

## 7. 首次发布实战记录（2026-11-12，v0.5.1）

环境：npm 11.11.1 / node 22.20 / 本机 npm 源是华为云镜像。

1. **镜像源陷阱**：`npm config get registry` 是 `mirrors.huaweicloud.com`，直接 `npm publish` 会打到镜像。
   已在 `package.json` 用 `publishConfig.registry = https://registry.npmjs.org/` 锁死，登录也要带
   `--registry=https://registry.npmjs.org/`。
2. **邮箱 OTP 不算 2FA**：账号只开邮箱验证码时 `npm publish` 直接 403
   （`Two-factor authentication or granular access token with bypass 2fa enabled is required`）。
   开 **passkey / 安全密钥** 后放行。
3. **CLI 走浏览器验证**：`npm publish` 会打印
   `Authenticate your account at: https://www.npmjs.com/auth/cli/<uuid>` → `Press ENTER`，
   浏览器用 passkey 确认后终端自动继续。不需要在终端敲 OTP。
4. **占位版 `0.0.0-stage` 不是失败**：新包首次发布时 registry 先建一个
   `0.0.0-stage` 占位文档（描述写着 *Temporary Holding Version … awaiting a staged release*），
   正式版随后才出现——实测 **77 秒**（10:35:34 → 10:36:51）。占位版会永久留在 `versions` 列表里，
   以后看到别当异常。窗口期内 `npm view … version` 会误报 `0.0.0-stage`。
5. **三方校验**（推荐每次都做）：npm 发布成功邮件的 shasum = 本地 `npm pack` 产物的 sha1 =
   从 registry 下载的 tarball 的 sha1。复现：

   ```powershell
   npm pack dsh-prompt-scheduler@0.5.1 --registry=https://registry.npmjs.org/ --pack-destination $env:TEMP
   Get-FileHash "$env:TEMP\dsh-prompt-scheduler-0.5.1.tgz" -Algorithm SHA1
   tar -tzf "$env:TEMP\dsh-prompt-scheduler-0.5.1.tgz"   # 应为 14 个文件，无 docs/ 与 test/
   ```

6. **Staged Packages 页面可能是空的**：本次没有走 `npm stage publish`，所以
   Account → Staged Packages 显示"没有待审版本"是正常的——别据此判断发布失败，去看 registry。
7. **token 会失效（★ 最容易误判）**：开/改 2FA 之后，之前 `npm login` 拿到的 token 立即作废
   （`npm whoami` → `401`），此时 `npm publish` 报的是
   `404 Not Found - PUT https://registry.npmjs.org/dsh-prompt-scheduler`——**看着像包名问题，其实是没登录**。
   每次发布前先确认：
   ```powershell
   npm whoami --registry=https://registry.npmjs.org/     # 401 就重新 npm login
   ```
   发布本身还会再要一次 2FA：打印 `Authenticate your account at: https://www.npmjs.com/auth/cli/<uuid>`
   → 回车开浏览器 → 用密钥确认 → 终端继续。
8. **传播延迟不固定**：0.5.1 是 77 秒，0.5.2 花了约 10 分钟。`dist-tags` 先到、tarball 后到，
   中途 `npm pack` / 安装会 404。判断"到底发出去没有"要看 `GET /dsh-prompt-scheduler/<version>`
   和 tarball 能否下载，别只看插件管理器的"检查更新"。
