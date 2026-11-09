# 发布检查单（RELEASING）

给维护者用。每次发版照做一遍，避免"忘了改版本号/忘了打标签/包内容不对"。

## 0. 一次性准备

- GitHub 仓库已建好，`origin` 指向 `https://github.com/CYQ2007/dsh-prompt-scheduler.git`。
- npm 账号已登录（`npm whoami` 有输出）。首次发布前确认包名未被占用：
  `npm view dsh-prompt-scheduler version`（404 = 可用）。
- 本地 git 身份已配置（`git config user.name` / `user.email`）。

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

## 4. 发布到 npm（首次或后续）

```powershell
npm login            # 浏览器授权，只需一次
npm whoami           # 确认登录
npm publish --access public
npm view dsh-prompt-scheduler version    # 回读确认
```

注意：

- `package.json` 里**不能有 `private: true`**，否则会被 npm 拒绝。
- `files` 字段决定包里有什么；`README.md`、`LICENSE`、`CHANGELOG.md`、`package.json` 由 npm 自动带上。
- 发布即不可撤回（只能 deprecate）。发错了就立刻发一个 `x.y.z+1` 修好，并在 CHANGELOG 说明。
- 后续发版同样先改版本号、再 `npm publish`，保持 git tag 与 npm 版本一致。

## 5. 让插件市场收录（可选）

社区市场通常通过 PR 往 `awesome-dsh-plugin` 目录里加一条记录（name / 描述 zh+en / 仓库地址 /
分类）。流程以该仓库的 CONTRIBUTING 为准；收录后用户就能在 dsh 的插件市场里搜到并一键安装。

## 6. 回滚

- GitHub Release 出问题：删除该 Release 与标签即可，`main` 不会被影响。
- npm 包有严重问题：`npm deprecate dsh-prompt-scheduler@0.1.0 "use 0.1.1"`，然后尽快发修复版。
- 不要 force-push `main`；回滚用 `git revert` 生成一个新提交。
