#!/usr/bin/env node
/**
 * scripts/compat-smoke.mjs — 跨 dsh 版本的兼容性冒烟测试。
 *
 * 为什么需要它：
 * 上游每个 rc 都可能改插件契约（0.3.0 就把工具注册改成必须带 output/render）。
 * 靠人肉"装一遍、点一遍"太贵，也容易漏。这个脚本把那次人工验证固化下来：
 *
 *   临时目录装 dsh（或复用已装好的）→ 临时 DSH_HOME → 把本插件 link 进去
 *   → 启动 `dsh --profile web` → 读 token → 带 cookie 调我们自己的 Host 路由
 *   → 可选：无头浏览器渲染页面，确认客户端按钮真的出现
 *   → 结束、清理、打印报告
 *
 * 它**绝不碰真实的 $DSH_HOME / profile**，也绝不联网发消息。
 *
 * 用法：
 *   node scripts/compat-smoke.mjs --dsh 0.3.0-rc.1
 *   node scripts/compat-smoke.mjs --dsh-dir <已安装 dsh 的目录>   # 复用，省安装时间
 *   node scripts/compat-smoke.mjs --dsh 0.3.0-rc.1 --skip-render  # 只测 Host 半边
 *
 * 退出码：0 = 全部通过；1 = 有失败项（逐项打印）。
 */
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { npmCommand } from './lib/dsh-harness.mjs'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const REGISTRY = 'https://registry.npmjs.org'
const CSRF_HEADER = { 'x-dsh-prompt-scheduler': '1', 'content-type': 'application/json' }

function parseArgs(argv) {
  const options = { dsh: '', dshDir: '', plugin: REPO_ROOT, skipRender: false, keep: false, timeoutMs: 180000 }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--dsh') options.dsh = argv[++i] ?? ''
    else if (arg === '--dsh-dir') options.dshDir = argv[++i] ?? ''
    else if (arg === '--plugin') options.plugin = path.resolve(argv[++i] ?? REPO_ROOT)
    else if (arg === '--skip-render') options.skipRender = true
    else if (arg === '--keep') options.keep = true
    else if (arg === '--timeout-ms') options.timeoutMs = Number(argv[++i]) || options.timeoutMs
    else if (arg === '--help' || arg === '-h') {
      console.log('用法: node scripts/compat-smoke.mjs --dsh <版本> | --dsh-dir <目录> [--plugin <路径>] [--skip-render] [--keep]')
      process.exit(0)
    }
  }
  if (!options.dsh && !options.dshDir) {
    console.error('必须给 --dsh <版本> 或 --dsh-dir <已安装目录>')
    process.exit(2)
  }
  return options
}

function log(message) {
  console.log(`[compat] ${message}`)
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.unref()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: 'pipe', encoding: 'utf8', ...options })
  if (result.error) throw result.error
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || '').trim().split('\n').slice(-8).join('\n')
    throw new Error(`${command} ${args.join(' ')} 失败（exit ${result.status}）\n${detail}`)
  }
  return result
}

/**
 * 返回 [可执行文件, 前缀参数]。
 * Windows 上 .cmd 不能直接 spawn（EINVAL），所以优先用 node 直接跑
 * node_modules/@deepseek-ai/dsh/lib/bin.js —— 参数里有空格也不会被 shell 转义搞坏。
 */
function findBin(root) {
  const entry = path.join(root, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js')
  if (fs.existsSync(entry)) return { command: process.execPath, prefix: [entry] }
  const fallback = path.join(root, 'node_modules', '.bin', process.platform === 'win32' ? 'dsh.cmd' : 'dsh')
  if (!fs.existsSync(fallback)) throw new Error(`找不到 dsh 入口（${entry}）`)
  return { command: fallback, prefix: [], shell: process.platform === 'win32' }
}

function findBrowser() {
  const candidates = [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    '/usr/bin/microsoft-edge',
    '/usr/bin/google-chrome',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ]
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? ''
}

async function installDsh(version, workDir) {
  log(`安装 @deepseek-ai/dsh@${version} 到临时目录（首次约 5 分钟，之后走 npm 缓存）`)
  fs.writeFileSync(path.join(workDir, 'package.json'), JSON.stringify({ name: 'compat-smoke', private: true }, null, 2))
  const npm = npmCommand()
  run(npm.command, [...npm.prefix, 'install', '--no-audit', '--no-fund', '--loglevel=error', '--registry', REGISTRY, `@deepseek-ai/dsh@${version}`], {
    cwd: workDir,
    env: { ...process.env, npm_config_registry: REGISTRY },
    shell: npm.shell,
  })
}

function stopTree(child) {
  if (!child || child.exitCode !== null) return
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
  } else {
    try {
      process.kill(-child.pid, 'SIGKILL')
    } catch {
      try { child.kill('SIGKILL') } catch { /* ignore */ }
    }
  }
}

async function waitForBootUrl(stdoutBuffer, timeoutMs) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const match = /http:\/\/127\.0\.0\.1:(\d+)\/\?token=([A-Za-z0-9_-]+)/.exec(stdoutBuffer())
    if (match) return { port: Number(match[1]), token: match[2] }
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  throw new Error('等待 dsh web 启动超时（没有在输出里看到带 token 的地址）')
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  const workDir = options.dshDir ? path.resolve(options.dshDir) : fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-compat-'))
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-compat-home-'))
  const results = []
  let child = null

  const check = (name, ok, detail = '') => {
    results.push({ name, ok, detail })
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`)
  }

  try {
    if (!options.dshDir) await installDsh(options.dsh, workDir)
    const bin = findBin(workDir)
    const env = { ...process.env, DSH_HOME: homeDir }
    const dsh = (args) => [...bin.prefix, ...args]

    const version = run(bin.command, dsh(['--version']), { cwd: workDir, env, shell: bin.shell }).stdout.trim()
    check(`dsh 可执行（${version}）`, Boolean(version), version)

    // 路径里带空格时 dsh 的 link: 参数会被 percent-encode（变成 %20）而解析失败，
    // 所以先把插件原样复制到一个无空格的临时目录，再从那里 link。
    const pluginCopy = path.join(workDir, 'plugin')
    fs.cpSync(options.plugin, pluginCopy, {
      recursive: true,
      filter: (source) => !/node_modules|(^|\\)\.git(\\|$)|\.bundle$|events\.log$/.test(source),
    })
    log(`把插件以 link 方式装进临时 profile（${pluginCopy}）`)
    run(bin.command, dsh(['plugin', '--profile', 'web', 'add', `link:${pluginCopy}`]), { cwd: workDir, env, shell: bin.shell })

    const port = await freePort()
    log(`启动 dsh --profile web --port ${port}`)
    let stdout = ''
    let stderr = ''
    child = spawn(bin.command, dsh(['--profile', 'web', '--port', String(port), '--no-open']), {
      cwd: workDir,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: bin.shell,
      detached: process.platform !== 'win32',
    })
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })

    const boot = await waitForBootUrl(() => stdout, options.timeoutMs)
    check('dsh web 启动并给出带 token 的地址', boot.port === port, `port=${boot.port}`)

    const base = `http://127.0.0.1:${port}`
    // token 通常通过 302 + Set-Cookie 下发，必须手动跟随才能拿到 cookie。
    const handshake = await fetch(`${base}/?token=${boot.token}`, { redirect: 'manual' })
    const cookie = (handshake.headers.getSetCookie?.() ?? [])
      .map((value) => value.split(';')[0])
      .join('; ')
    const page = cookie ? await fetch(`${base}/`, { headers: { cookie }, redirect: 'manual' }) : handshake
    check('页面可访问（拿到会话 cookie）', Boolean(cookie) && page.status < 400, `HTTP ${handshake.status} → ${page.status}`)

    const callRoute = async (subPath, body = '{}') => {
      const response = await fetch(`${base}/__dsh-prompt-scheduler${subPath}`, {
        method: 'POST',
        headers: { ...CSRF_HEADER, cookie },
        body,
      })
      let json = null
      try { json = await response.json() } catch { /* non-JSON */ }
      return { status: response.status, json }
    }

    const diagnostics = await callRoute('/diagnostics')
    check('/diagnostics 200', diagnostics.status === 200, diagnostics.json?.version ?? '')
    check('工具 send_timer 已注册', diagnostics.json?.tool?.registered === true, diagnostics.json?.tool?.error ?? '')

    const snapshot = await callRoute('/snapshot')
    check('/snapshot 200 且有时区', snapshot.status === 200 && Boolean(snapshot.json?.timeZone), snapshot.json?.timeZone ?? '')

    const timerRead = await callRoute('/timer', JSON.stringify({ sessionId: 'compat-smoke' }))
    check('/timer 200', timerRead.status === 200)

    if (!options.skipRender) {
      const browser = findBrowser()
      if (!browser) {
        check('客户端渲染（无头浏览器）', false, '没有找到 Edge/Chrome，可用 --skip-render 跳过')
      } else {
        const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-compat-browser-'))
        const dom = spawnSync(browser, [
          '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
          `--user-data-dir=${profileDir}`, '--virtual-time-budget=12000', '--dump-dom',
          `${base}/?token=${boot.token}`,
        ], { encoding: 'utf8', timeout: 60000 })
        let html = dom.stdout ?? ''
        try { fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) } catch { /* Edge can still hold the profile briefly */ }
        // Edge 159+ on Windows returns an empty --dump-dom even for a data: URL.
        // Keep the zero-dependency fast path above, then fall back to the same
        // Playwright/Edge runner the e2e suite uses when that path yields nothing.
        if (!html.includes('psx-btn')) {
          try {
            const { chromium } = await import('playwright-core')
            const browserInstance = await chromium.launch({ executablePath: browser, headless: true })
            try {
              const page = await browserInstance.newPage({ viewport: { width: 1440, height: 900 } })
              await page.goto(`${base}/?token=${boot.token}`, { waitUntil: 'domcontentloaded' })
              await page.waitForSelector('.psx-btn', { timeout: 30000 }).catch(() => {})
              await page.waitForTimeout(500)
              html = await page.content()
            } finally {
              await browserInstance.close().catch(() => {})
            }
          } catch (error) {
            log(`--dump-dom 为空，Playwright 回退也失败：${error?.message ?? error}`)
          }
        }
        check('客户端时钟按钮渲染（.psx-btn）', html.includes('psx-btn'), `${html.length} bytes DOM`)
        check('设置页小节标签渲染（定时发送）', html.includes('定时发送') || html.includes('Timed send'))
      }
    }

    if (stderr.trim()) log(`启动期间 stderr 有输出（${stderr.trim().split('\n').length} 行），末行：${stderr.trim().split('\n').pop()}`)
  } catch (error) {
    check('冒烟过程未抛错', false, String(error?.message ?? error))
  } finally {
    stopTree(child)
    if (!options.keep) {
      fs.rmSync(homeDir, { recursive: true, force: true })
      if (!options.dshDir) fs.rmSync(workDir, { recursive: true, force: true })
    } else {
      log(`临时目录保留：dsh=${workDir} home=${homeDir}`)
    }
  }

  const failed = results.filter((item) => !item.ok)
  console.log(`\n[compat] ${results.length - failed.length}/${results.length} 通过`)
  if (failed.length) {
    console.log('[compat] 失败项：')
    for (const item of failed) console.log(`  - ${item.name}${item.detail ? `（${item.detail}）` : ''}`)
    process.exitCode = 1
  }
}

await main()
