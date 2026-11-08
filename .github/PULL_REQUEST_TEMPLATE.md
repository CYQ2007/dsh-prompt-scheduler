## 改了什么

<!-- 一两句话说清这个 PR 解决的问题；关联的 issue 用 "Closes #12" 关掉 -->

## 怎么验证的

<!-- 本地跑过什么；手动验证的步骤；截图/录屏更好 -->

- [ ] `npm run check`
- [ ] `npm run check:manifest`
- [ ] `npm test`
- [ ] 在真实 dsh 里装过并手动点过一遍

## 影响面

- [ ] 只改文档/注释
- [ ] 改了 `client.js`（浏览器端，需要刷新页面生效）
- [ ] 改了 Host 半边（`index.js` / `lib/*.js`，需要重载插件生效）
- [ ] 改了 HTTP 接口或 `prompt_schedule` 工具参数（破坏性，README/ARCHITECTURE 已同步）
- [ ] 改了峰谷判定（必须有对应测试）

## 备注

<!-- 任何需要 reviewer 特别注意的地方；或者你不太确定的设计取舍 -->
