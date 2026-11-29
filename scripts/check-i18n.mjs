// 界面文案的完整性检查：中英字典必须一一对应，代码里引用的键必须存在。
//
// 背景（2026-11-28）：英文界面缺了 6 个键，会直接把 key 显示给用户；`humanGap` 读取的
// minute/hour/day/after 四个键根本不存在，渲染成 "undefined"；英文界面里还混着中文全角括号。
// 这些都是"只有切到英文、走到那条分支"才看得见的 bug，靠人工看代码必漏，所以做成检查。
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const CLIENT = readFileSync(join(ROOT, 'client.js'), 'utf8')
const failures = []

function dictKeys(locale) {
  const start = CLIENT.indexOf(`      ${locale}: {`)
  if (start === -1) return null
  const end = CLIENT.indexOf('\n      },', start)
  const block = CLIENT.slice(start, end)
  return [...block.matchAll(/^\s{8}([A-Za-z][A-Za-z0-9]*):/gm)].map((m) => m[1])
}

const zh = dictKeys('zh')
const en = dictKeys('en')
if (!zh || !en) {
  console.error('[check-i18n] 找不到 DICT 的 zh / en 块')
  process.exit(1)
}

const onlyZh = zh.filter((key) => !en.includes(key))
const onlyEn = en.filter((key) => !zh.includes(key))
if (onlyZh.length > 0) failures.push(`英文缺键：${onlyZh.join(', ')}`)
if (onlyEn.length > 0) failures.push(`中文缺键：${onlyEn.join(', ')}`)

// t('key') 的每次引用都必须能在两个字典里找到
const used = new Set([...CLIENT.matchAll(/\bt\('([A-Za-z0-9]+)'\)/g)].map((m) => m[1]))
const missing = [...used].filter((key) => !zh.includes(key) || !en.includes(key))
if (missing.length > 0) failures.push(`t() 引用了不存在的键：${missing.join(', ')}`)

// dict().xxx 的直接引用（时间单位、括号模板这类不走 t() 的键）
const direct = new Set([...CLIENT.matchAll(/\bd\.([A-Za-z][A-Za-z0-9]*)/g)].map((m) => m[1]))
const directMissing = [...direct].filter((key) => !zh.includes(key) || !en.includes(key))
if (directMissing.length > 0) failures.push(`dict().x 引用了不存在的键：${directMissing.join(', ')}`)

// DICT 之外不得出现中文字符串（注释除外）——避免英文界面混进中文
const lines = CLIENT.split('\n')
const dictStart = lines.findIndex((line) => line.trim().startsWith('var DICT = {'))
const dictEnd = lines.findIndex((line, index) => index > dictStart && line === '    }')
const cjk = /[\u3000-\u303f\u4e00-\u9fa5\uff00-\uffef]/
const leaks = []
for (let index = 0; index < lines.length; index += 1) {
  if (index >= dictStart && index <= dictEnd) continue
  const line = lines[index]
  if (/^\s*(\/\/|\*|\/\*)/.test(line)) continue
  const body = line.replace(/\/\/.*$/, '')
  for (const literal of body.match(/'[^']*'|"[^"]*"/g) ?? []) {
    if (cjk.test(literal)) leaks.push(`L${index + 1}: ${literal.trim().slice(0, 60)}`)
  }
}
if (leaks.length > 0) failures.push(`DICT 之外出现中文字符串：${leaks.join('；')}`)

if (failures.length > 0) {
  console.error('[check-i18n] FAILED:')
  for (const failure of failures) console.error('  - ' + failure)
  process.exit(1)
}
console.log(`[check-i18n] ok: zh/en 各 ${zh.length} 个键，t() 引用 ${used.size} 个，无中文泄漏`)
