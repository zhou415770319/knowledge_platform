#!/usr/bin/env node
/**
 * UI 验证：生成向导「学科 → 多选知识点」流程
 * 登录 → /games/create → 选学科(数学) → 展开勾选 2 个知识点 → 校验已选列表 → 下一步 → 截图
 */
import { spawn } from 'node:child_process'
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

const BASE = 'http://127.0.0.1:8787'
const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const PORT = 9666
const OUT = path.resolve('.workbuddy/shots')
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
        this.errors.push(msg.params?.exceptionDetails?.exception?.description ?? 'exception')
      }
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
        this.errors.push(msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '))
      }
    })
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id
    this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }))
  }
}

let pass = 0
let fail = 0
const check = (name, cond, detail = '') => {
  cond ? pass++ : fail++
  console.log(`${cond ? '✓' : '✗'} ${name}${detail && !cond ? ` — ${detail}` : ''}`)
}

async function main() {
  await mkdir(OUT, { recursive: true })
  const profile = await mkdtemp(path.join(tmpdir(), 'kp-wiz-'))
  const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
    '--no-first-run', '--disable-gpu', '--window-size=1440,1000', 'about:blank'], { stdio: 'ignore' })
  try {
    let version = null
    for (let i = 0; i < 40; i++) {
      try { version = await fetch(`http://127.0.0.1:${PORT}/json/version`).then((r) => r.json()); break } catch { await sleep(250) }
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
    const goto = async (url, ms = 2000) => { await cdp.send('Page.navigate', { url }, sessionId); await sleep(ms) }

    // 登录
    await goto(`${BASE}/login`)
    await evalJs(`fetch('/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},credentials:'include',body:JSON.stringify({username:'admin',password:'admin12345'})}).then(r=>r.json())`)

    // 进入向导
    await goto(`${BASE}/games/create`, 2200)
    const step1 = await evalJs(`document.body.innerText.includes('选择学科')`)
    check('向导打开且有学科选择', step1)

    // 选学科（数学 = 第一个 radio-button）
    await evalJs(`document.querySelectorAll('.el-radio-button__original-radio')[0].click()`)
    await sleep(2500)
    const treeNodes = await evalJs(`document.querySelectorAll('.el-tree .el-tree-node').length`)
    check('选择学科后树已加载（学科层被跳过）', treeNodes > 0, `nodes=${treeNodes}`)

    // 展开第一个年级 → 第一个单元，勾选前两个叶子
    // 逐层展开第一棵子树直到出现叶子（年级→册→单元→知识点）
    // 注意：每轮点「第一个未展开的非叶子」图标，避免反复折叠第一个节点
    for (let d = 0; d < 6; d++) {
      const hasLeaf = await evalJs(`!!document.querySelector('.el-tree-node__expand-icon.is-leaf')`)
      if (hasLeaf) break
      await evalJs(`(() => {
        const t = [...document.querySelectorAll('.el-tree-node__expand-icon')]
          .find((i) => !i.classList.contains('is-leaf') && !i.classList.contains('expanded'))
        t?.click()
      })()`)
      await sleep(1500)
    }
    const leafCount = await evalJs(`document.querySelectorAll('.el-tree-node__expand-icon.is-leaf').length`)
    check('展开到叶子层', leafCount > 0, `leaves=${leafCount}`)
    // 勾选前两个叶子节点复选框（叶子 = expand-icon.is-leaf 所在节点）
    const clickLeafBox = (idx) => evalJs(`(() => {
      const leafNodes = [...document.querySelectorAll('.el-tree-node')].filter(
        (n) => n.querySelector(':scope > .el-tree-node__content .el-tree-node__expand-icon.is-leaf'),
      )
      leafNodes[${idx}]?.querySelector('.el-checkbox__inner')?.click()
      return leafNodes.length
    })()`)
    const leaves1 = await clickLeafBox(0)
    await sleep(700)
    await clickLeafBox(1)
    await sleep(900)
    check('叶子节点存在', leaves1 >= 2, `leaves=${leaves1}`)
    const selText = await evalJs(`document.body.innerText.match(/已选知识点\\s*(\\d+)\\/10/)?.[1]`)
    check('已选计数 = 2', selText === '2', `got ${selText}`)

    // 下一步
    await evalJs(`[...document.querySelectorAll('button')].find(b => b.innerText.includes('下一步'))?.click()`)
    await sleep(2200)
    const step2 = await evalJs(`document.body.innerText.includes('均摊抽题')`)
    check('进入模板步骤且提示均摊抽题', step2)

    // 截图
    let shot = await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId)
    await writeFile(path.join(OUT, 'wizard-step2.png'), Buffer.from(shot.data, 'base64'))
    // 回第 1 步截多选状态
    await evalJs(`[...document.querySelectorAll('button')].find(b => b.innerText.includes('上一步'))?.click()`)
    await sleep(1200)
    shot = await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId)
    await writeFile(path.join(OUT, 'wizard-step1.png'), Buffer.from(shot.data, 'base64'))

    check('零控制台错误', cdp.errors.length === 0, cdp.errors.slice(0, 3).join(' | ').slice(0, 200))
    console.log(`\n========== 向导 UI 验证：${pass} 通过 / ${fail} 失败 ==========`)
    process.exitCode = fail ? 1 : 0
  } finally {
    chrome.kill()
    await rm(profile, { recursive: true, force: true }).catch(() => {})
  }
}
main().catch((e) => { console.error('✗ ' + e.message); process.exit(1) })
