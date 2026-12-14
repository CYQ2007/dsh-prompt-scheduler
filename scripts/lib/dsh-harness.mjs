/**
 * scripts/lib/dsh-harness.mjs — 隔离的 dsh 测试环境（给 compat-smoke / e2e 共用）。
 *
 * 目标：一条命令起一个**完全隔离**的 dsh：
 *   - 临时目录装指定版本（或复用 --dsh-dir）
 *   - 临时 DSH_HOME（绝不碰真实 profile）
 *   - 插件从无空格临时目录 link 进去（dsh 的 link: 会 percent-encode 空格）
 *   - 启动 web、解析 token、带回话 cookie
 *
 * 只做"起环境"，不做断言；断言留给调用方。
 */
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'

const REGISTRY = 'https://registry.npmjs.org'

export function log(message) {
  console.log(`[harness] ${message}`)
}

export function freePort() {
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

export function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: 'pipe', encoding: 'utf8', ...options })
  if (result.error) throw result.error
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || '').trim().split('\n').slice(-10).join('\n')
    throw new Error(`${command} ${args.join(' ')} 失败（exit ${result.status}）\n${detail}`)
  }
  return result
}

/** Windows 上 .cmd 不能直接 spawn，优先用 node 跑包的 bin.js。 */
export function dshCommand(root) {
  const entry = path.join(root, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js')
  if (fs.existsSync(entry)) return { command: process.execPath, prefix: [entry], shell: false }
  const fallback = path.join(root, 'node_modules', '.bin', process.platform === 'win32' ? 'dsh.cmd' : 'dsh')
  if (!fs.existsSync(fallback)) throw new Error(`找不到 dsh 入口（${entry}）`)
  return { command: fallback, prefix: [], shell: process.platform === 'win32' }
}

/**
 * How to invoke npm from here.
 *
 * `spawnSync('npm', ...)` cannot work on Windows: the npm shim is `npm.cmd`,
 * and libuv resolves only `.exe`, so the spawn fails with ENOENT before any
 * install starts. Prefer the CLI script Node is already running from
 * (npm_execpath), then fall back to a shell for the `.cmd` shim.
 */
export function npmCommand() {
  const execPath = process.env.npm_execpath
  if (execPath && fs.existsSync(execPath)) return { command: process.execPath, prefix: [execPath], shell: false }
  if (process.platform === 'win32') return { command: 'npm.cmd', prefix: [], shell: true }
  return { command: 'npm', prefix: [], shell: false }
}

export function installDsh(version, workDir) {
  log(`安装 @deepseek-ai/dsh@${version}（首次约 5 分钟，之后走 npm 缓存）`)
  fs.writeFileSync(path.join(workDir, 'package.json'), JSON.stringify({ name: 'dsh-harness', private: true }, null, 2))
  const npm = npmCommand()
  run(npm.command, [...npm.prefix, 'install', '--no-audit', '--no-fund', '--loglevel=error', '--registry', REGISTRY, `@deepseek-ai/dsh@${version}`], {
    cwd: workDir,
    env: { ...process.env, npm_config_registry: REGISTRY },
    shell: npm.shell,
  })
}

export function copyPlugin(sourceDir, targetDir) {
  fs.cpSync(sourceDir, targetDir, {
    recursive: true,
    filter: (source) => !/node_modules|(^|[\\/])\.git([\\/]|$)|\.bundle$|events\.log$/.test(source),
  })
  return targetDir
}

export function stopTree(child) {
  if (!child || child.exitCode !== null) return
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
  } else {
    try { process.kill(-child.pid, 'SIGKILL') } catch { try { child.kill('SIGKILL') } catch { /* ignore */ } }
  }
}

/**
 * 起一个隔离 dsh web。
 * @returns {Promise<{base:string, token:string, cookie:string, workDir:string, homeDir:string,
 *   callRoute:(sub:string, body?:string)=>Promise<{status:number,json:any}>,
 *   close:()=>void, stderr:()=>string, stdout:()=>string}>}
 */
export async function bootDsh(options = {}) {
  const workDir = options.dshDir ? path.resolve(options.dshDir) : fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-harness-'))
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-harness-home-'))
  const pluginCopy = path.join(workDir, 'plugin')
  const keep = options.keep === true
  let child = null
  let stdout = ''
  let stderr = ''

  const cleanup = () => {
    stopTree(child)
    if (keep) {
      log(`临时目录保留：dsh=${workDir} home=${homeDir}`)
      return
    }
    fs.rmSync(homeDir, { recursive: true, force: true })
    if (!options.dshDir) fs.rmSync(workDir, { recursive: true, force: true })
  }

  try {
    if (!options.dshDir) await installDsh(options.dsh, workDir)
    const bin = dshCommand(workDir)
    const env = { ...process.env, DSH_HOME: homeDir }
    const dsh = (args) => [...bin.prefix, ...args]

    run(bin.command, dsh(['--version']), { cwd: workDir, env, shell: bin.shell })
    copyPlugin(options.pluginDir, pluginCopy)
    log(`插件已复制到无空格目录：${pluginCopy}`)
    run(bin.command, dsh(['plugin', '--profile', 'web', 'add', `link:${pluginCopy}`]), { cwd: workDir, env, shell: bin.shell })

    // 额外插件：用于"和别的插件共存"的兼容性场景。
    for (const spec of options.extraPlugins ?? []) {
      log(`额外安装插件：${spec}`)
      run(bin.command, dsh(['plugin', '--profile', 'web', 'add', spec]), { cwd: workDir, env, shell: bin.shell })
    }

    const port = options.port ?? (await freePort())
    log(`启动 dsh --profile web --port ${port}`)
    child = spawn(bin.command, dsh(['--profile', 'web', '--port', String(port), '--no-open']), {
      cwd: workDir,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: bin.shell,
      detached: process.platform !== 'win32',
    })
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })

    const started = Date.now()
    const timeoutMs = options.timeoutMs ?? 180000
    let match = null
    while (Date.now() - started < timeoutMs) {
      match = /http:\/\/127\.0\.0\.1:(\d+)\/\?token=([A-Za-z0-9_-]+)/.exec(stdout)
      if (match) break
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
    if (!match) throw new Error(`dsh web 启动超时（${timeoutMs}ms 内没有输出带 token 的地址）`)

    const base = `http://127.0.0.1:${match[1]}`
    const token = match[2]
    const handshake = await fetch(`${base}/?token=${token}`, { redirect: 'manual' })
    const cookie = (handshake.headers.getSetCookie?.() ?? []).map((value) => value.split(';')[0]).join('; ')
    if (!cookie) throw new Error(`没有拿到会话 cookie（握手 HTTP ${handshake.status}）`)

    const callRoute = async (subPath, body = '{}') => {
      const response = await fetch(`${base}/__dsh-prompt-scheduler${subPath}`, {
        method: 'POST',
        headers: { 'x-dsh-prompt-scheduler': '1', 'content-type': 'application/json', cookie },
        body,
      })
      let json = null
      try { json = await response.json() } catch { /* non-JSON */ }
      return { status: response.status, json }
    }

    return {
      base,
      token,
      cookie,
      workDir,
      homeDir,
      callRoute,
      close: cleanup,
      stderr: () => stderr,
      stdout: () => stdout,
    }
  } catch (error) {
    cleanup()
    throw error
  }
}
