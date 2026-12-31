#!/usr/bin/env node
import { ADMIN_PASSWORD } from './lib/admin-auth.mjs'
/**
 * 页面截图（CDP）：登录后逐页截图，用于改版前后对比
 * 用法：node scripts/shots.mjs [前缀]
 * 输出：.workbuddy/shots/{前缀}{页面}.png
 */
import { spawn } from 'node:child_process'
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

const BASE = process.env.SMOKE_BASE ?? 'http://127.0.0.1:8787'
const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const PORT = 9555
const PREFIX = process.argv[2] ?? 'before-'
const OUT = path.resolve('.workbuddy/shots')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const PAGES = [
  ['login', '/login'],
  ['dashboard', '/dashboard'],
  ['knowledge', '/knowledge'],
  ['games', '/games'],
  ['create', '/games/create'],
  ['market', '/templates/market'],
  ['tpl-submit', '/templates/submit'],
  ['admin-tpl', '/admin/templates'],
  ['leaderboard', '/leaderboard'],
  ['admin-ai', '/admin/ai'],
  ['admin-users', '/admin/users'],
  ['banks', '/banks'],
  ['bank-detail', '/banks/1'],
  ['subscribe', '/subscribe'],
]

class CDP {
  constructor(ws) {
    this.ws = ws
    this.id = 0
    this.pending = new Map()
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data)
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id)
        this.pending.delete(msg.id)
        msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result)
      }
    })
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id
    this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }))
  }
}

async function main() {
  await mkdir(OUT, { recursive: true })
  const profile = await mkdtemp(path.join(tmpdir(), 'kp-shot-'))
  const chrome = spawn(
    CHROME,
    ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
      '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--force-device-scale-factor=1',
      '--window-size=1440,900', 'about:blank'],
    { stdio: 'ignore' },
  )
  try {
    let version = null
    for (let i = 0; i < 40; i++) {
      try { version = await fetch(`http://127.0.0.1:${PORT}/json/version`).then((r) => r.json()); break } catch { await sleep(250) }
    }
    if (!version) throw new Error('Chrome 未就绪')
    const ws = new WebSocket(version.webSocketDebuggerUrl)
    await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej) })
    const cdp = new CDP(ws)
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' })
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true })
    await cdp.send('Page.enable', {}, sessionId)
    await cdp.send('Runtime.enable', {}, sessionId)
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId)

    const evalJs = async (expression) => {
      const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId)
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'eval failed')
      return r.result?.value
    }

    // 主题预设（THEME="dark:violet" / "light:blue" / "auto:teal"）
    const theme = process.env.THEME

    // 登录页（未登录态先截）
    await cdp.send('Page.navigate', { url: `${BASE}/login` }, sessionId)
    await sleep(2000)
    if (theme) {
      // 先进站点再写 localStorage（同源），刷新让 index.html 的防闪烁脚本生效
      const [mode, accent] = theme.split(':')
      await evalJs(`
        localStorage.setItem('kp-theme', JSON.stringify({ mode: '${mode}', accent: '${accent ?? 'blue'}' }))
        'ok'
      `)
      await cdp.send('Page.navigate', { url: `${BASE}/login` }, sessionId)
      await sleep(2000)
    }
    let shot = await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId)
    await writeFile(path.join(OUT, `${PREFIX}login.png`), Buffer.from(shot.data, 'base64'))
    console.log('✓ login')

    await evalJs(`fetch('/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},credentials:'include',body:JSON.stringify({username:'admin',password: ${JSON.stringify(ADMIN_PASSWORD)}})}).then(r=>r.text())`)

    for (const [name, p] of PAGES.slice(1)) {
      await cdp.send('Page.navigate', { url: BASE + p }, sessionId)
      await sleep(2600)
      shot = await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId)
      await writeFile(path.join(OUT, `${PREFIX}${name}.png`), Buffer.from(shot.data, 'base64'))
      console.log(`✓ ${name}  ${p}`)
    }
    ws.close()
  } finally {
    chrome.kill()
    await rm(profile, { recursive: true, force: true }).catch(() => {})
  }
}
main().catch((e) => { console.error('✗ ' + e.message); process.exit(1) })
