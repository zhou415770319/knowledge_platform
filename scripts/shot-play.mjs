#!/usr/bin/env node
import { ADMIN_PASSWORD } from './lib/admin-auth.mjs'
/** 游玩页落地截图：node scripts/shot-play.mjs <code> [anon|auth] [dark|light]
 *  输出 .workbuddy/shots/play-{mode}-{theme}.png */
import { spawn } from 'node:child_process'
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

const CODE = process.argv[2] ?? 'Vcf4HfVh'
const MODE = process.argv[3] ?? 'anon'
const THEME = process.argv[4] ?? 'dark'
const BASE = 'http://127.0.0.1:8787'
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const PORT = 9558
const OUT = path.resolve('.workbuddy/shots')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

class CDP {
  constructor(ws) {
    this.ws = ws
    this.id = 0
    this.pending = new Map()
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(ev.data)
      if (m.id && this.pending.has(m.id)) {
        const { resolve, reject } = this.pending.get(m.id)
        this.pending.delete(m.id)
        m.error ? reject(new Error(m.error.message)) : resolve(m.result)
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
  const profile = await mkdtemp(path.join(tmpdir(), 'kp-play-'))
  const chrome = spawn(
    CHROME,
    ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
      '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--force-device-scale-factor=1',
      '--window-size=1280,900', 'about:blank'],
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
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId)

    const evalJs = async (expression) => {
      const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId)
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'eval failed')
      return r.result?.value
    }

    await cdp.send('Page.navigate', { url: `${BASE}/s/${CODE}` }, sessionId)
    await sleep(2200)
    await evalJs(`localStorage.setItem('kp-theme', JSON.stringify({ mode: '${THEME}', accent: 'violet' })); 'ok'`)

    if (MODE === 'auth') {
      await evalJs(`fetch('/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},credentials:'include',body:JSON.stringify({username:'admin',password: ${JSON.stringify(ADMIN_PASSWORD)}})}).then(r=>r.json())`)
    }
    await cdp.send('Page.navigate', { url: `${BASE}/s/${CODE}` }, sessionId)
    await sleep(2600)
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId)
    await writeFile(path.join(OUT, `play-${MODE}-${THEME}.png`), Buffer.from(shot.data, 'base64'))
    console.log(`✓ play-${MODE}-${THEME}.png`)
    ws.close()
  } finally {
    chrome.kill()
    await rm(profile, { recursive: true, force: true }).catch(() => {})
  }
}
main().catch((e) => { console.error('✗ ' + e.message); process.exit(1) })
