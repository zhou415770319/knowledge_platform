#!/usr/bin/env node
import { ADMIN_PASSWORD } from './lib/admin-auth.mjs'
/**
 * US5 全链路浏览器冒烟（CDP 直连 Chrome）：
 * 生成游戏 → 打开 /s/:code → 开始游戏 → 等 iframe 握手 GAME_READY → 自动答题到结算 → 校验成绩落库。
 * 前置：本地 Worker 运行中（web/dist 已构建，含 templates 静态资产）。
 */
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

const BASE = 'http://127.0.0.1:8787'
const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const PORT = 9334
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

class CDP {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map(); this.errors = []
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

let passed = 0, failed = 0
function check(name, cond, extra = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}`) }
  else { failed++; console.log(`  ✗ ${name} ${extra}`) }
}

async function main() {
  // ---- API 准备：登录 + 建游戏 ----
  const login = await fetch(BASE + '/api/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: ADMIN_PASSWORD }),
  })
  const cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')
  const H = { 'content-type': 'application/json', cookie }

  const kpList = await (await fetch(BASE + '/api/knowledge/list?subject=math&grade=g1&page=1&pageSize=100', { headers: H })).json()
  const kp = (kpList.data.items ?? []).find((k) => k.level === 5 && (k.questionCount ?? 0) > 0)
  const tplResp = await (await fetch(BASE + '/api/templates?subject=math&grade=g1', { headers: H })).json()
  const quizTpl = (tplResp.data.items ?? []).find((t) => t.code === 'quiz-rush')
  const created = await (await fetch(BASE + '/api/games/create', {
    method: 'POST', headers: H,
    body: JSON.stringify({ kpId: kp.id, templateId: quizTpl.id, difficulty: 1, questionCount: 5, playLimit: 1, allowReplay: false }),
  })).json()
  const game = created.data
  console.log(`测试游戏: /s/${game.shareCode}（${game.title}）`)

  const profile = await mkdtemp(path.join(tmpdir(), 'kp-us5-'))
  const chrome = spawn(CHROME, [
    '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--window-size=1200,900', 'about:blank',
  ], { stdio: 'ignore' })

  try {
    let version = null
    for (let i = 0; i < 40; i++) {
      try { version = await fetch(`http://127.0.0.1:${PORT}/json/version`).then((r) => r.json()); break }
      catch { await sleep(250) }
    }
    const ws = new WebSocket(version.webSocketDebuggerUrl)
    await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej) })
    const cdp = new CDP(ws)
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' })
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true })
    await cdp.send('Page.enable', {}, sessionId)
    await cdp.send('Runtime.enable', {}, sessionId)
    const evalJs = async (expression) => {
      const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId)
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'eval failed')
      return r.result?.value
    }
    const goto = async (url) => { await cdp.send('Page.navigate', { url }, sessionId); await sleep(2000) }

    // ---- 1. 落地页 ----
    await goto(`${BASE}/s/${game.shareCode}`)
    cdp.errors.length = 0
    const landing = await evalJs('document.body.innerText')
    check('落地页显示标题', landing.includes(game.title), landing.slice(0, 150))
    check('落地页显示知识点链', landing.includes(kp.name))
    check('落地页有开始按钮', (await evalJs(`[...document.querySelectorAll('button')].some(b => b.innerText.includes('开始游戏'))`)))

    // ---- 2. 开始 → 等 GAME_READY 握手（overlay 消失 = ready） ----
    await evalJs(`[...document.querySelectorAll('button')].find(b => b.innerText.includes('开始游戏')).click()`)
    let handshakeOk = false
    for (let i = 0; i < 20; i++) {
      await sleep(500)
      const overlay = await evalJs(`!!document.querySelector('.overlay')`)
      const iframe = await evalJs(`!!document.querySelector('iframe')`)
      if (iframe && !overlay) { handshakeOk = true; break }
    }
    check('iframe 握手 GAME_READY（15s 内 overlay 消失）', handshakeOk)
    check('加载期无控制台错误', cdp.errors.length === 0, cdp.errors.slice(0, 3).join(' | '))

    // ---- 3. 自动答题：iframe 内逐题点第一个选项 ----
    let answered = 0
    for (let i = 0; i < 12; i++) {
      const clicked = await evalJs(`(function(){
        const f = document.querySelector('iframe'); if (!f) return false;
        try {
          const btn = f.contentDocument.querySelector('.opt');
          if (btn) { btn.click(); return true }
        } catch(e) { return 'ERR:' + e.message }
        return false
      })()`)
      if (clicked === true) { answered++; await sleep(450) }
      else break
    }
    check('iframe 内可作答（答题数>0）', answered > 0, `answered=${answered}`)
    if (cdp.errors.length) console.log('  ⚠ 作答期控制台错误:', cdp.errors.slice(0, 3).join(' | '))

    // ---- 4. 结算页（submit 后出现 result-panel 或分数） ----
    let resultShown = false
    for (let i = 0; i < 16; i++) {
      await sleep(600)
      const t = await evalJs('document.body.innerText')
      if (t.includes('逐题回顾') || t.includes('正确率')) { resultShown = true; break }
    }
    check('服务端判分后结算页出现', resultShown)
    const summary = await evalJs('document.body.innerText.replace(/\\n{2,}/g,"\\n").slice(0,400)')
    console.log('  结算摘要:', JSON.stringify(summary.slice(0, 220)))

    // ---- 5. 校验落库（配额已扣，用浏览器真实的 device id） ----
    const browserDevId = await evalJs(`localStorage.getItem('kp_device_id') || ''`)
    const quotaResp = await (await fetch(BASE + `/api/play/${game.shareCode}?deviceId=${encodeURIComponent(browserDevId)}`)).json()
    check('成绩落库：playedCount=1', quotaResp.data?.quota?.playedCount === 1, JSON.stringify(quotaResp.data?.quota))
    check('已玩过标记', quotaResp.data?.quota?.alreadyPlayed === true)

    if (cdp.errors.length) console.log('  ⚠ 全程控制台错误：', cdp.errors.slice(0, 5).join('\n    '))

    // 清理
    await fetch(BASE + `/api/games/${game.gameId}`, { method: 'DELETE', headers: H })
    console.log('    （测试游戏已软删）')

    console.log(`\n========== US5 浏览器全链路：${passed} 通过 / ${failed} 失败 ==========`)
    if (failed) process.exit(1)
  } finally {
    chrome.kill()
    await rm(profile, { recursive: true, force: true }).catch(() => {})
  }
}

main().catch((e) => { console.error('✗ ' + e.message); process.exit(1) })
