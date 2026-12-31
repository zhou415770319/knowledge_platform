#!/usr/bin/env node
import { ADMIN_PASSWORD } from './lib/admin-auth.mjs'
/**
 * UI 冒烟（CDP 直连 Chrome，无额外依赖）：
 * 渲染 /admin/ai、/admin/config、/admin/knowledge 三个页面，抓控制台错误与页面文本。
 *
 * 前置：本地 Worker 已启动（pnpm dev:worker）、web/dist 已构建。
 */
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

const BASE = process.env.SMOKE_BASE ?? 'http://127.0.0.1:8787'
const CHROME =
  process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const PORT = 9333

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

class CDP {
  constructor(ws) {
    this.ws = ws
    this.id = 0
    this.pending = new Map()
    this.errors = []
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data)
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id)
        this.pending.delete(msg.id)
        msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result)
        return
      }
      if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params?.exceptionDetails
        this.errors.push(`[exception] ${d?.exception?.description ?? d?.text}`)
      }
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
        this.errors.push(`[console] ${msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ')}`)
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
  const profile = await mkdtemp(path.join(tmpdir(), 'kp-ui-'))
  const chrome = spawn(CHROME, [
    '--headless=new',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu',
    '--window-size=1440,1000',
    'about:blank',
  ], { stdio: 'ignore' })

  try {
    let version = null
    for (let i = 0; i < 40; i++) {
      try {
        version = await fetch(`http://127.0.0.1:${PORT}/json/version`).then((r) => r.json())
        break
      } catch {
        await sleep(250)
      }
    }
    if (!version) throw new Error('Chrome 调试端口未就绪')

    const ws = new WebSocket(version.webSocketDebuggerUrl)
    await new Promise((res, rej) => {
      ws.addEventListener('open', res)
      ws.addEventListener('error', rej)
    })
    const cdp = new CDP(ws)

    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' })
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true })

    await cdp.send('Page.enable', {}, sessionId)
    await cdp.send('Runtime.enable', {}, sessionId)

    const goto = async (url) => {
      await cdp.send('Page.navigate', { url }, sessionId)
      await sleep(2200)
    }
    const evalJs = async (expression) => {
      const r = await cdp.send(
        'Runtime.evaluate',
        { expression, awaitPromise: true, returnByValue: true },
        sessionId,
      )
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'eval failed')
      return r.result?.value
    }

    // 1) 登录页渲染
    await goto(`${BASE}/login`)
    const loginText = await evalJs('document.body.innerText.slice(0,200)')
    console.log('\n[/login]', JSON.stringify(loginText))

    // 2) 登录（页面内 fetch，自动带上 cookie）
    const loginRes = await evalJs(`
      fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' },
        credentials: 'include', body: JSON.stringify({ username: 'admin', password: ${JSON.stringify(ADMIN_PASSWORD)} }) })
        .then(r => r.text())
    `)
    console.log('[login api]', String(loginRes).slice(0, 120))

    const pages = ['/dashboard', '/leaderboard', '/history', '/wrongbook', '/templates/market', '/templates/submit', '/admin/templates', '/templates/market', '/templates/submit', '/admin/templates', '/admin/ai', '/admin/config', '/admin/knowledge', '/knowledge', '/admin/kp-review', '/games', '/games/create']
    for (const p of pages) {
      cdp.errors.length = 0
      await goto(BASE + p)
      await sleep(1200)
      const text = await evalJs('document.body.innerText.replace(/\\n{2,}/g,"\\n").slice(0, 500)')
      const tables = await evalJs('document.querySelectorAll("table").length')
      const buttons = await evalJs('document.querySelectorAll("button").length')
      console.log(`\n[${p}] table=${tables} button=${buttons}`)
      console.log(String(text))
      if (cdp.errors.length) console.log('  ⚠ 控制台错误：\n   ' + cdp.errors.slice(0, 5).join('\n   '))
      else console.log('  ✓ 无控制台错误')
    }

    ws.close()
  } finally {
    chrome.kill()
    await rm(profile, { recursive: true, force: true }).catch(() => {})
  }
}

main().catch((e) => {
  console.error('✗ ' + e.message)
  process.exit(1)
})
