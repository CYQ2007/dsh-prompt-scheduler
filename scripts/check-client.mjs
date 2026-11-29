/**
 * client.js 静态检查：抓「把元素当下传」这类只有运行时才炸的写法。
 *
 * 背景：`ClockIcon(size)` 是普通函数，直接返回元素。写成 `h(ClockIcon(14))`
 * 等于把**元素对象**当 React 元素类型传进去，运行时报 minified React #130，
 * 而 dsh 会把整个槽位条目判为 "slot entry crashed" 并永久摘掉——表现为按钮点了没反应。
 * 这类错误 `node --check` 和单元测试都发现不了，所以单列一条规则。
 *
 * 同时校验几个运行时必需符号还在（防止重构时误删）。
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const file = path.join(root, 'client.js')

let failed = 0
const fail = (message) => {
  failed += 1
  console.error(`[check-client] ${message}`)
}

const text = fs.readFileSync(file, 'utf8')
const lines = text.split('\n')

// 1) h(<Component>(...)) —— 把元素对象当元素类型（React #130）
lines.forEach((line, index) => {
  const code = line.replace(/\/\/.*$/, '')
  if (/\bh\(\s*[A-Z][A-Za-z0-9_]*\s*\(/.test(code)) {
    fail(
      `client.js:${index + 1} 的 h(<Xxx>(...)) 把元素当成了元素类型，运行时会报 React #130；` +
        '应直接传 Xxx(...) 的返回值',
    )
  }
})

// 2) 运行时必需符号
for (const needle of [
  'holdFiring',
  'overlayInDom',
  'pressSend',
  'callHost',
  'reportFire',
  'requestTimerClear',
  'loadPresets',
  'schedulePoll',
]) {
  if (!text.includes(needle)) fail(`client.js 里缺少必需符号 "${needle}"`)
}

// 2.5) 不许声明 h / React 之类会遮蔽短别名的变量（2026-11-28：for (var h = 0; ...) 遮蔽了
//      const h = React.createElement，运行到选时间的滚轮时才炸成 "h is not a function"）。
const aliasLine = /^\s*(?:var|let|const)\s+h\s*=\s*React\.createElement\b/m
const offending = text
  .split('\n')
  .map((line, index) => ({ line, index }))
  .filter((item) => /(?:var|let|const)\s+h\s*=/.test(item.line) && !aliasLine.test(item.line))
if (offending.length > 0) {
  fail(
    'client.js 里声明了名为 h 的变量（会遮蔽 React.createElement 的短别名），第 ' +
      offending.map((item) => item.index + 1).join('、') +
      ' 行',
  )
}

// 3) 轮询必须是自适应的 setTimeout 链：setInterval 会把节奏锁死成固定间隔
//    （历史问题：5 秒无条件轮询 = 720 次/小时）。要改回固定轮询，请连同这条规则一起改。
if (/\bsetInterval\s*\(/.test(text)) {
  fail('client.js 里出现了 setInterval()：轮询应为 schedulePoll 的 setTimeout 链（自适应 60s/15s）')
}
for (const needle of ['POLL_IDLE_MS', 'POLL_ARMED_MS', 'PRESETS_TTL_MS']) {
  if (!text.includes(needle)) fail(`client.js 里缺少轮询常量 "${needle}"`)
}

if (failed > 0) {
  process.exitCode = 1
} else {
  console.log('[check-client] ok')
}
