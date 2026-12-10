#!/usr/bin/env node
/**
 * 公开仓库守卫：防止把"内部记录 / 私人路径 / 密钥"带进公开仓库。
 *
 * 为什么需要它：内部文档已经从 git 历史里清洗过（2026-12-09），
 * 但只要有人（包括未来的我）往仓库里 `git add` 一次，历史就又脏了。
 * 这个脚本在 CI 与本地 `npm run check` 里跑，检查三类东西：
 *
 *   1. 被跟踪的文件名 —— 内部文档不允许出现在索引里（哪怕内容已清空）；
 *   2. 被跟踪文件的内容 —— 机器绝对路径、私人标识、常见密钥前缀；
 *   3. package.json 的 files 白名单 —— 不允许把整个 docs/ 拖进 npm 包。
 *
 * 退出码：0 = 干净；1 = 发现问题（逐个打印，含文件与行号）。
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const failures = []

// ① 内部文档名：这些文件只应存在于仓库外的 notes 目录
const INTERNAL_NAMES = [
  'docs/PROGRESS.md',
  'docs/REVIEW.md',
  'docs/PLAN.md',
  'docs/MAINTAINING.md',
  'docs/OSS-HANDBOOK-zh.md',
  'docs/ui-reference.md',
  'docs/DECISIONS.md',
  'docs/MOBILE.md',
  'CONTRACT.md',
]

function tracked() {
  return execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' })
    .split('\0')
    .filter(Boolean)
}

let files = []
try {
  files = tracked()
} catch {
  console.error('[check-public] 跳过：当前目录不是 git 仓库')
  process.exit(0)
}

for (const name of INTERNAL_NAMES) {
  if (files.includes(name)) {
    failures.push(`内部文档被跟踪了：${name}（应放在仓库外的 notes 目录）`)
  }
}

// ② 内容扫描（只扫文本类文件，跳过二进制与锁文件）
const SKIP_EXT = /\.(png|jpe?g|gif|webp|ico|svg|zip|tgz|gz|pdf|woff2?)$/i
const SECRET_PATTERNS = [
  { re: /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/, why: '私钥' },
  { re: /ghp_[A-Za-z0-9]{20,}/, why: 'GitHub personal access token' },
  { re: /github_pat_[A-Za-z0-9_]{20,}/, why: 'GitHub fine-grained token' },
  { re: /npm_[A-Za-z0-9]{20,}/, why: 'npm token' },
  { re: /sk-[A-Za-z0-9]{20,}/, why: 'API key 形态的字符串' },
  { re: /AKIA[0-9A-Z]{16}/, why: 'AWS access key' },
]
const PRIVATE_PATTERNS = [
  { re: /[A-Za-z]:\\Users\\[^\\\s]+\\/, why: 'Windows 用户目录绝对路径' },
  { re: /[A-Za-z]:\\DeepSeek Harness\\/, why: '本机工作目录绝对路径' },
  { re: /\/Users\/[a-z0-9._-]+\//i, why: 'macOS 用户目录绝对路径' },
]

for (const file of files) {
  if (SKIP_EXT.test(file) || file === 'package-lock.json') continue
  let text = ''
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    continue
  }
  const lines = text.split('\n')
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    for (const { re, why } of SECRET_PATTERNS) {
      if (re.test(line)) failures.push(`${file}:${index + 1} 疑似${why}`)
    }
    for (const { re, why } of PRIVATE_PATTERNS) {
      if (re.test(line)) failures.push(`${file}:${index + 1} ${why}`)
    }
  }
}

// ③ npm 白名单：docs/ 整体不能进包（会把内部记录带进 npm）
try {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
  for (const entry of pkg.files ?? []) {
    if (entry === 'docs' || entry === 'docs/' || entry.startsWith('docs/')) {
      failures.push(`package.json files 里出现了 ${entry}：docs 只用于仓库，不进 npm 包`)
    }
  }
} catch {
  failures.push('package.json 读不出来')
}

if (failures.length) {
  console.error('[check-public] 发现 %d 个问题：', failures.length)
  for (const line of failures) console.error('  - ' + line)
  console.error('  内部记录请放仓库外的 notes 目录。')
  process.exit(1)
}
console.log('[check-public] ok: %d 个跟踪文件，无内部文档/私人路径/密钥', files.length)
