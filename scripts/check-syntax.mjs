// 语法检查：遍历仓库里所有 .js/.mjs 逐个跑 `node --check`。
//
// 以前 `npm run check` 把文件名一个个列在 package.json 里，拆文件/加文件时必漏检
// （P1 拆出 lib/*.js 那次差点漏掉）。这里改成自动发现，新增文件自动被覆盖。
import { execFileSync } from 'node:child_process'
import { readdirSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SKIP_DIRS = new Set(['node_modules', '.git', 'docs', 'test-fixtures'])
const EXTENSIONS = ['.js', '.mjs']

function walk(dir, out) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue
    const full = join(dir, name)
    const stats = statSync(full)
    if (stats.isDirectory()) {
      walk(full, out)
    } else if (EXTENSIONS.some((ext) => name.endsWith(ext))) {
      out.push(full)
    }
  }
  return out
}

const files = walk(root, []).sort()
const failures = []
for (const file of files) {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' })
  } catch (error) {
    const detail = String(error.stderr ?? error.message)
      .split('\n')
      .filter((line) => line.trim() !== '')
      .slice(0, 6)
      .join('\n  ')
    failures.push(`${relative(root, file)}\n  ${detail}`)
  }
}

if (failures.length > 0) {
  console.error(`[check-syntax] ${failures.length} 个文件语法错误：`)
  for (const failure of failures) console.error(`- ${failure}`)
  process.exit(1)
}
console.log(`[check-syntax] ok: ${files.length} 个文件`)
