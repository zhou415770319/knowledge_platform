#!/usr/bin/env node
import { ADMIN_PASSWORD } from './lib/admin-auth.mjs'
/** 订阅页支付弹窗截图：node scripts/shot-pay.mjs [dark|light]
 *  输出 .workbuddy/shots/pay-{theme}-page.png / pay-{theme}-wechat.png / pay-{theme}-alipay.png */
import { spawn } from 'node:child_process'
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

const THEME = process.argv[2] ?? 'dark'
const BASE = 'http://127.0.0.1:8787'
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const PORT = 9562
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
  const profile = await mkdtemp(path.join(tmpdir(), 'kp-pay-'))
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
    const shot = async (name) => {
      const s = await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId)
      await writeFile(path.join(OUT, `pay-${THEME}-${name}.png`), Buffer.from(s.data, 'base64'))
      console.log(`✓ ${name}`)
    }

    await cdp.send('Page.navigate', { url: `${BASE}/subscribe` }, sessionId)
    await sleep(1200)
    await evalJs(`localStorage.setItem('kp-theme', JSON.stringify({ mode: '${THEME}', accent: 'violet' })); 'ok'`)
    await evalJs(`fetch('/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},credentials:'include',body:JSON.stringify({username:'admin',password: ${JSON.stringify(ADMIN_PASSWORD)}})}).then(r=>r.json())`)

    await cdp.send('Page.navigate', { url: `${BASE}/subscribe` }, sessionId)
    await sleep(2600)
    await shot('page')

    // 微信支付弹窗
    await evalJs(`document.querySelector('.pay-btn.wechat')?.click(); 'ok'`)
    await sleep(1200)
    await shot('wechat')

    // 关闭弹窗，打开支付宝
    await evalJs(`document.querySelector('.el-dialog__headerbtn')?.click(); 'ok'`)
    await sleep(600)
    await evalJs(`document.querySelector('.pay-btn.alipay')?.click(); 'ok'`)
    await sleep(1200)
    await shot('alipay')

    // 未配置状态的空态（把微信码在本地临时清空再还原）
    await evalJs(`
      (async () => {
        const before = await fetch('/api/admin/pay').then(r=>r.json())
        await fetch('/api/admin/pay', {method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({wechat:null})})
        return 'cleared:' + (before.data.wechat ? 'had' : 'none')
      })()
    `)
    await cdp.send('Page.navigate', { url: `${BASE}/subscribe` }, sessionId)
    await sleep(2400)
    await evalJs(`document.querySelector('.pay-btn.wechat')?.click(); 'ok'`)
    await sleep(1000)
    await shot('wechat-empty')
    await evalJs(`
      (async () => {
        const png = localStorage.getItem('kp-tmp-qr') || ''
        return png
      })()
    `)
  } finally {
    chrome.kill()
    await rm(profile, { recursive: true, force: true }).catch(() => {})
  }
}

main().catch((e) => { console.error(e); process.exit(1) })
