#!/usr/bin/env node
/** 截取外部网站首页（含滚动多屏）：node scripts/shot-site.mjs */
import { spawn } from 'node:child_process'
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

const URL = process.argv[2] ?? 'https://www.studyquest.app/'
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const PORT = 9556
const OUT = path.resolve('.workbuddy/site-shots')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

class CDP {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map()
    ws.addEventListener('message', (ev) => { const m = JSON.parse(ev.data)
      if (m.id && this.pending.has(m.id)) { const { resolve, reject } = this.pending.get(m.id)
        this.pending.delete(m.id); m.error ? reject(new Error(m.error.message)) : resolve(m.result) } }) }
  send(method, params = {}, sessionId) { const id = ++this.id
    this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject })) }
}

async function main() {
  await mkdir(OUT, { recursive: true })
  const profile = await mkdtemp(path.join(tmpdir(), 'sq-shot-'))
  const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--force-device-scale-factor=1',
    '--window-size=1440,900', 'about:blank'], { stdio: 'ignore' })
  try {
    let version = null
    for (let i = 0; i < 40; i++) { try { version = await fetch(`http://127.0.0.1:${PORT}/json/version`).then((r) => r.json()); break } catch { await sleep(250) } }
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
    await cdp.send('Page.navigate', { url: URL }, sessionId)
    await sleep(6000)
    // 提取关键样式信息
    const info = await evalJs(`(() => {
      const cs = getComputedStyle(document.body)
      const btn = document.querySelector('a[class*=button],button')
      const bcs = btn ? getComputedStyle(btn) : null
      const card = document.querySelector('[class*=card]')
      const ccs = card ? getComputedStyle(card) : null
      return JSON.stringify({
        bodyBg: cs.backgroundImage.slice(0,200) || cs.backgroundColor,
        bodyColor: cs.color,
        font: cs.fontFamily.slice(0,120),
        btnBg: bcs?.backgroundImage?.slice(0,200) || bcs?.backgroundColor,
        btnRadius: bcs?.borderRadius, btnColor: bcs?.color,
        cardBg: ccs?.backgroundColor, cardRadius: ccs?.borderRadius, cardBorder: ccs?.border,
        htmlCls: document.documentElement.className.slice(0,100),
      }, null, 1)
    })()`)
    console.log('=== 样式信息 ===\n' + info)
    for (let i = 0; i < 5; i++) {
      const shot = await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId)
      await writeFile(path.join(OUT, `sq-${i}.png`), Buffer.from(shot.data, 'base64'))
      console.log(`✓ 屏 ${i}`)
      if (i < 4) { await evalJs(`window.scrollBy(0, 850); 'ok'`); await sleep(1200) }
    }
    ws.close()
  } finally {
    chrome.kill()
    await rm(profile, { recursive: true, force: true }).catch(() => {})
  }
}
main().catch((e) => { console.error('✗ ' + e.message); process.exit(1) })
