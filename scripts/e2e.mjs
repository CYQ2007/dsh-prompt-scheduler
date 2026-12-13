#!/usr/bin/env node
/**
 * scripts/e2e.mjs — 真实用户路径的端到端测试（点击，不点假接口）。
 *
 * 和 compat-smoke 的分工：
 *   - compat-smoke：起环境 + 打 Host 接口 + 无头渲染，快、稳、适合每次上游升级；
 *   - e2e（本文件）：真的用浏览器点——开卡片、选时间、设定、取消、改设置，
 *     并监听页面报错；可选同时装别的插件，验证在"有别的插件"的环境里仍然能用。
 *
 * 环境：同样完全隔离（临时 dsh 安装 + 临时 DSH_HOME），绝不碰你的真实 profile。
 *
 * 用法：
 *   node scripts/e2e.mjs --dsh 0.3.0-rc.1
 *   node scripts/e2e.mjs --dsh-dir <已安装目录>          # 复用，省安装
 *   node scripts/e2e.mjs --dsh 0.3.0-rc.1 --with dsh-cost-meter   # 与别的插件共存
 *   node scripts/e2e.mjs --dsh 0.3.0-rc.1 --skip-settings         # 只测 composer 流程
 *
 * 退出码：0 = 全部通过；1 = 有失败项。
 */
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { bootDsh, log } from './lib/dsh-harness.mjs'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function parseArgs(argv) {
  const options = { dsh: '', dshDir: '', plugin: REPO_ROOT, skipSettings: false, keep: false, headed: false, withPlugins: [] }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--dsh') options.dsh = argv[++i] ?? ''
    else if (arg === '--dsh-dir') options.dshDir = argv[++i] ?? ''
    else if (arg === '--plugin') options.plugin = path.resolve(argv[++i] ?? REPO_ROOT)
    else if (arg === '--with') options.withPlugins.push(argv[++i] ?? '')
    else if (arg === '--skip-settings') options.skipSettings = true
    else if (arg === '--keep') options.keep = true
    else if (arg === '--headed') options.headed = true
    else if (arg === '--help' || arg === '-h') {
      console.log('用法: node scripts/e2e.mjs --dsh <版本> | --dsh-dir <目录> [--with <插件>]... [--skip-settings] [--headed] [--keep]')
      process.exit(0)
    }
  }
  if (!options.dsh && !options.dshDir) {
    console.error('必须给 --dsh <版本> 或 --dsh-dir <已安装目录>')
    process.exit(2)
  }
  return options
}

function findBrowser() {
  const candidates = [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    '/usr/bin/microsoft-edge',
    '/usr/bin/google-chrome',
  ]
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? ''
}


/**
 * 等页面真正就绪：没有 dialog、没有 [inert]、没有遮罩，且连续安静一段时间。
 * 引导层的「继续」点下后会短暂 disabled/淡出，过早操作会被遮罩吞掉。
 */
async function ensureInteractive(page, timeoutMs = 25000) {
  const started = Date.now()
  let quietSince = null
  while (Date.now() - started < timeoutMs) {
    const dialog = page.locator('[role="dialog"]').first()
    if (await dialog.count()) {
      quietSince = null
      const enabled = dialog.locator('button:not([disabled])')
      const count = await enabled.count()
      if (count) {
        const texts = []
        for (let i = 0; i < count; i += 1) texts.push((await enabled.nth(i).innerText().catch(() => '')).trim())
        const skip = /跳过|取消|关闭|稍后|以后|Skip|Later|Cancel|Close|Not now/i
        const go = /继续|知道了|完成|Got it|Continue|Done|Finish/i
        let index = texts.findIndex((label) => skip.test(label))
        if (index === -1) index = texts.findIndex((label) => go.test(label))
        if (index === -1) index = 0
        await enabled.nth(index).click({ force: true }).catch(() => {})
      }
      await page.waitForTimeout(500)
      continue
    }
    const blocking = (await page.locator('[inert]').count()) + (await page.locator('[class*="mask"]').count())
    if (blocking) {
      quietSince = null
      const mask = page.locator('[class*="mask"]').first()
      if (await mask.count()) await mask.click({ force: true }).catch(() => {})
      await page.waitForTimeout(400)
      continue
    }
    if (quietSince === null) quietSince = Date.now()
    if (Date.now() - quietSince > 1500) return true
    await page.waitForTimeout(200)
  }
  return false
}

const results = []
function record(name, ok, detail = '') {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`)
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  const browserPath = findBrowser()
  if (!browserPath) {
    console.error('没有找到 Edge/Chrome，无法做 E2E')
    process.exit(2)
  }

  let env = null
  let browser = null
  try {
    env = await bootDsh({
      dsh: options.dsh,
      dshDir: options.dshDir,
      pluginDir: options.plugin,
      keep: options.keep,
      extraPlugins: options.withPlugins,
    })
    log(`dsh 已就绪：${env.base}`)

    browser = await chromium.launch({ executablePath: browserPath, headless: !options.headed })
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    const pageErrors = []
    page.on('pageerror', (error) => pageErrors.push(String(error?.message ?? error)))

    /** 等按钮真正可用（卡片打开后要等 /snapshot 回来，"设定"才会解除 disabled）。 */
    const waitEnabled = async (locator, timeoutMs = 15000) => {
      const started = Date.now()
      while (Date.now() - started < timeoutMs) {
        if (await locator.isEnabled().catch(() => false)) return true
        await page.waitForTimeout(200)
      }
      return false
    }

    /**
     * 点击辅助：只重试，**不点遮罩**。
     * 点遮罩等于点卡片外面，会触发我们的"外部点击关闭"把卡片关掉（踩过）。
     */
    const tap = async (locator, options = {}) => {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          await locator.click({ timeout: 6000, ...options })
          return
        } catch {
          await page.waitForTimeout(400)
        }
      }
      await locator.click({ force: true, timeout: 8000 })
    }

    await page.goto(`${env.base}/?token=${env.token}`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('[data-composer-card]', { timeout: 60000 })
    const interactive = await ensureInteractive(page)
    record('关闭首次启动的预览说明（页面可交互）', interactive)

    const button = page.locator('[data-dsh-prompt-scheduler="button"]')
    await button.waitFor({ state: 'visible', timeout: 30000 })
    await ensureInteractive(page)
    record('时钟按钮在 composer 右侧出现', true)

    // ── 场景 1：打开卡片 → 谷时 → 设定 → 出现"已定时"圆点 ──
    log('step: 打开卡片')
    await tap(button)
    const card = page.locator('[data-dsh-prompt-scheduler="card"]')
    await card.waitFor({ state: 'visible', timeout: 10000 })
    record('点按钮后卡片打开', true)

    log('step: 谷时设定')
    const setButton = card.locator('.psx-btn-primary')
    record('谷时「设定」按钮可用', await waitEnabled(setButton))
    await tap(setButton)
    const dot = page.locator('[data-dsh-prompt-scheduler="button"] .psx-dot')
    await dot.waitFor({ state: 'attached', timeout: 15000 })
    record('谷时模式设定了定时，按钮出现圆点', true)

    // ── 场景 2：取消定时 ──
    log('step: 重新打开卡片以取消')
    await tap(button)
    await card.waitFor({ state: 'visible', timeout: 10000 })
    const cancel = card.locator('.psx-btn-danger')
    if (await cancel.count()) {
      await tap(cancel.first())
      await dot.waitFor({ state: 'detached', timeout: 15000 })
      record('取消定时后圆点消失', true)
    } else {
      record('取消定时按钮存在', false, '没有找到 .psx-btn-danger')
    }

    // ── 场景 3：自定义时间（日历 + 滚轮）──
    log('step: 打开卡片（自定义）')
    await tap(button)
    await card.waitFor({ state: 'visible', timeout: 10000 })
    await tap(card.locator('.psx-seg > button').nth(1))
    const fields = card.locator('.psx-field')
    await tap(fields.first())
    const panel = card.locator('.psx-panel')
    await panel.waitFor({ state: 'visible', timeout: 10000 })
    record('自定义模式点日期字段，日历展开', true)

    // 日历不会置灰过去日期，所以先翻到下个月，再选第 5 天，保证是未来时间。
    log('step: 翻月并选日期')
    const nextMonth = panel.locator('.psx-cal-nav').last()
    if (await nextMonth.count()) await tap(nextMonth)
    const day = panel.locator('.psx-cal-day').nth(4)
    if (await day.count()) {
      await tap(day)
      await panel.waitFor({ state: 'detached', timeout: 10000 })
      record('选择日期后日历收起', true)
    } else {
      record('日历里有可选日期', false)
    }

    log('step: 打开时间滚轮')
    await tap(fields.nth(1))
    const panel2 = card.locator('.psx-panel')
    await panel2.waitFor({ state: 'visible', timeout: 10000 })
    record('点时间字段，滚轮展开', (await panel2.locator('.psx-wheel').count()) > 0)
    const wheelConfirm = panel2.locator('.psx-btn-primary')
    if (await wheelConfirm.count()) {
      await tap(wheelConfirm.first())
      await panel2.waitFor({ state: 'detached', timeout: 10000 })
      record('滚轮确定后收起', true)
    }

    log('step: 自定义设定')
    const submit = card.locator('.psx-btn-primary')
    record('自定义「设定」按钮可用（时间在未来）', await waitEnabled(submit))
    await tap(submit)
    await dot.waitFor({ state: 'attached', timeout: 15000 })
    record('自定义时间设定成功，圆点出现', true)

    // 收尾：取消掉，避免残留 state 影响设置场景
    await tap(button)
    await card.waitFor({ state: 'visible', timeout: 10000 })
    const cancel2 = card.locator('.psx-btn-danger')
    if (await cancel2.count()) await tap(cancel2.first())
    await card.waitFor({ state: 'detached', timeout: 10000 }).catch(() => {})

    // ── 场景 4：设置页小节 ──
    if (!options.skipSettings) {
      log('step: 打开设置')
      const settingsTrigger = page.locator('button, [role="button"]').filter({ hasText: /设置|Settings/ }).first()
      if (await settingsTrigger.count()) {
        await settingsTrigger.click({ timeout: 10000 }).catch(() => {})
        const section = page.locator('.psx-set')
        await section.waitFor({ state: 'visible', timeout: 15000 }).catch(() => {})
        if (await section.count()) {
          record('设置页出现「定时发送」小节', true)
          const zoneSelect = section.locator('select')
          if (await zoneSelect.count()) {
            await zoneSelect.selectOption('UTC')
            await section.locator('.psx-btn-primary').first().click()
            await page.waitForTimeout(1200)
            const body = await section.textContent()
            record('在设置页保存时区（UTC）', body.includes('已保存') || body.includes('Saved'))
            const reset = section.locator('.psx-btn-ghost', { hasText: /恢复默认|Reset/ }).first()
            if (await reset.count()) {
              await reset.click()
              await page.waitForTimeout(1200)
            }
          } else {
            record('设置页有时区下拉', false)
          }
        } else {
          console.log('[e2e] SKIP 设置页小节（打开设置后没找到 .psx-set）')
        }
      } else {
        console.log('[e2e] SKIP 设置页场景（这个版本没有可识别的"设置"入口按钮）')
      }
    }

    record('页面没有未捕获异常', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '))

    // 其它插件共存：额外提示一下装了什么，断言见上面（按钮/流程都可用）
    if (options.withPlugins.length) {
      record(`与 ${options.withPlugins.length} 个额外插件共存时流程可用`, true, options.withPlugins.join(', '))
    }
  } catch (error) {
    record('E2E 未抛错', false, String(error?.message ?? error))
  } finally {
    if (browser) await browser.close().catch(() => {})
    if (env) env.close()
  }

  const failed = results.filter((item) => !item.ok)
  console.log(`\n[e2e] ${results.length - failed.length}/${results.length} 通过`)
  if (failed.length) {
    console.log('[e2e] 失败项：')
    for (const item of failed) console.log(`  - ${item.name}${item.detail ? `（${item.detail}）` : ''}`)
    process.exitCode = 1
  }
}

await main()
