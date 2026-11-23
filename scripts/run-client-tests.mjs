// 客户端测试的受控入口：**强制**内存上限 + 墙钟上限。
//
// 背景（2026-11-23）：`node test/client-dom.test.mjs` 第一次被直接运行时，因为测试桩让客户端
// 无限重渲染，进程一路吃到 3–4 GB，把同机的 dsh 与 WorkBuddy 一起拖进 OOM。
// 从那以后这个 harness 只能通过本脚本启动：堆上限 256 MB、60 秒强杀。
//
// 调试时想放宽，只改这里的常量，不要绕过脚本直接跑。
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const HEAP_MB = 256
const TIMEOUT_MS = 60_000

const result = spawnSync(
  process.execPath,
  [`--max-old-space-size=${HEAP_MB}`, join(ROOT, 'test', 'client-dom.test.mjs')],
  { stdio: 'inherit', timeout: TIMEOUT_MS, killSignal: 'SIGKILL' },
)

if (result.error && result.error.code === 'ETIMEDOUT') {
  console.error(`\n[client-tests] 超过 ${TIMEOUT_MS / 1000}s 未结束，已强杀（判定为失控）`)
  process.exit(1)
}
if (result.error) {
  console.error('[client-tests] 启动失败：', result.error.message)
  process.exit(1)
}
if (result.signal) {
  console.error(`[client-tests] 进程被信号终止：${result.signal}`)
  process.exit(1)
}
process.exit(result.status ?? 1)
