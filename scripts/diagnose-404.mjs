#!/usr/bin/env node
import { ADMIN_PASSWORD } from './lib/admin-auth.mjs'
/**
 * 404 诊断：逐页打开，抓
 *  - 是否渲染了 NotFound 页（"页面不存在"）
 *  - 是否有重定向到 /login
 *  - 该页产生的 4xx/5xx 网络请求（含 URL 与状态码）
 *  - 控制台错误
 * 前置：Worker 已启动（8787）
 */
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

const BASE = process.env.SMOKE_BASE ?? 'http://127.0.0.1:8787'
const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const PORT = 9444
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const PAGES = [
  '/dashboard',
  '/knowledge',
  '/games',
  '/games/create',
  '/history',
  '/wrongbook',
  '/leaderboard',
  '/templates/market',
  '/templates/submit',
  '/admin/ai',
  '/admin/config',
  '/admin/knowledge',
  '/admin/kp-review',
  '/admin/templates',
]

class CDP {
  constructor(ws) {
    this.ws = ws
    this.id = 0
    this.pending = new Map()
    this.errors = []
    this.bad = []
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
      if (msg.method === 'Network.responseReceived') {
        const r = msg.params.response
        if (r.status >= 400) this.bad.push(`${r.status} ${msg.params.type} ${r.url.replace(BASE, '')}`)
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
  const profile = await mkdtemp(path.join(tmpdir(), 'kp-diag-'))
  const chrome = spawn(
    CHROME,
    [
      '--headless=new',
      `--remote-debugging-port=${PORT}`,
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      '--window-size=1440,1000',
      'about:blank',
    ],
    { stdio: 'ignore' },
  )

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
    await cdp.send('Network.enable', {}, sessionId)

    const evalJs = async (expression) => {
      const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId)
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'eval failed')
      return r.result?.value
    }

    // 登录（顺便验证 cookie 是否落盘）
    await cdp.send('Page.navigate', { url: `${BASE}/login` }, sessionId)
    await sleep(1500)
    const loginRes = await evalJs(`
      fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' },
        credentials: 'include', body: JSON.stringify({ username: 'admin', password: ${JSON.stringify(ADMIN_PASSWORD)} }) })
        .then(r => r.text())
    `)
    console.log('[login]', String(loginRes).slice(0, 100))

    const rows = []
    for (const p of PAGES) {
      cdp.errors.length = 0
      cdp.bad.length = 0
      await cdp.send('Page.navigate', { url: BASE + p }, sessionId)
      await sleep(2600)
      const info = await evalJs(`(() => {
        const txt = document.body.innerText || ''
        return {
          url: location.pathname,
          notFound: txt.includes('页面不存在') || txt.includes('404'),
          title: (document.querySelector('.page-title, h2, h1')?.innerText || '').slice(0, 30),
          first: txt.replace(/\\n{2,}/g, '\\n').split('\\n').slice(0, 3).join(' | ').slice(0, 90),
          hasApp: !!document.querySelector('#app')?.children.length,
        }
      })()`)
      const bad = [...new Set(cdp.bad)].slice(0, 4)
      rows.push({ p, ...info, bad, errors: [...cdp.errors].slice(0, 2) })
      const flag = info.notFound ? '✗404页' : info.hasApp ? '✓' : '✗空白'
      console.log(`${flag} ${p} → ${info.url}${info.title ? ` 〔${info.title}〕` : ''}`)
      if (info.notFound) console.log(`    文本: ${info.first}`)
      if (bad.length) console.log(`    失败请求: ${bad.join(' ; ')}`)
      if (cdp.errors.length) console.log(`    控制台: ${cdp.errors.slice(0, 2).join(' ; ').slice(0, 160)}`)
    }

    const broken = rows.filter((r) => r.notFound || !r.hasApp)
    console.log(`\n汇总：${rows.length} 页，异常 ${broken.length} 页`)

    // 2) 真实点击侧边栏菜单：从二级页面（/games/create）出发，逐个点，验证落地路径
    console.log('\n— 菜单点击验证（起点 /games/create）—')
    await cdp.send('Page.navigate', { url: `${BASE}/games/create` }, sessionId)
    await sleep(2200)
    const menuCount = await evalJs('document.querySelectorAll(".el-menu-item").length')
    console.log(`侧边栏菜单项：${menuCount} 个`)
    let clickBad = 0
    for (let i = 0; i < menuCount; i++) {
      await cdp.send('Page.navigate', { url: `${BASE}/games/create` }, sessionId)
      await sleep(1400)
      const label = await evalJs(`document.querySelectorAll('.el-menu-item')[${i}]?.innerText.trim()`)
      await evalJs(`document.querySelectorAll('.el-menu-item')[${i}].click()`)
      await sleep(1200)
      const after = await evalJs(`({ path: location.pathname, txt: (document.body.innerText||'').slice(0, 400) })`)
      const is404 = /页面不存在|404/.test(after.txt)
      if (is404) clickBad++
      console.log(`${is404 ? '✗ 404' : '✓'} 点「${label}」→ ${after.path}`)
    }
    console.log(`菜单点击结果：异常 ${clickBad} / ${menuCount}`)
    if (clickBad) process.exitCode = 1

    ws.close()
    process.exitCode = broken.length || clickBad ? 1 : 0
  } finally {
    chrome.kill()
    await rm(profile, { recursive: true, force: true }).catch(() => {})
  }
}

main().catch((e) => {
  console.error('✗ ' + e.message)
  process.exit(1)
})
