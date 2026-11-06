/**
 * e2e：用户绑定 GitHub → 以本人身份投稿（fork 或主仓直连）→ 开 PR → 清理
 * 凭据从本机 git credential 取，不落盘
 */
import { zipSync, strToU8 } from '../worker/node_modules/fflate/esm/index.mjs'
import { readFileSync } from 'node:fs'
import { execSync } from 'node:child_process'

const BASE = 'http://127.0.0.1:8787'
const OWNER = 'zhou415770319'
const REPO = 'knowledge-game-templates'

let pass = 0
let fail = 0
function check(name, cond, extra) {
  if (cond) {
    pass++
    console.log('✓', name)
  } else {
    fail++
    console.log('✗', name, extra === undefined ? '' : JSON.stringify(extra).slice(0, 300))
  }
}

const cookie = readFileSync('.workbuddy/c.txt', 'utf8')
  .split('\n')
  .map((l) => l.replace(/^#HttpOnly_/, ''))
  .filter((l) => l && !l.startsWith('#'))
  .map((l) => l.split('\t'))
  .filter((p) => p.length >= 7)
  .map((p) => `${p[5]}=${p[6]}`)
  .join('; ')

const json = async (path, init = {}) => {
  const res = await fetch(BASE + path, { ...init, headers: { cookie, ...(init.headers || {}) } })
  return { status: res.status, body: await res.json().catch(() => null) }
}

const ghToken = execSync(
  `printf "protocol=https\\nhost=github.com\\n\\n" | git credential fill`,
  { encoding: 'utf8' },
)
  .split('\n')
  .find((l) => l.startsWith('password='))
  .slice(9)

const gh = async (method, path, body) => {
  const res = await fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${ghToken}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'kp-e2e',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  })
  return { status: res.status, body: res.status === 204 ? null : await res.json().catch(() => null) }
}

const code = `u1-e2e-${Date.now().toString(36)}`
const tplName = `E2E-${Date.now().toString(36)}`

function makeZip() {
  return new Uint8Array(
    zipSync({
      'manifest.json': strToU8(
        JSON.stringify({
          name: tplName,
          entry: 'index.html',
          allowed_subjects: ['math'],
          allowed_grades: ['g1', 'g2'],
          version: '1.0.0',
          mode: 'quiz',
          category: 'E2E',
          question_types: ['single', 'judge'],
          data: 'questions',
          rules_md: 'e2e 测试',
        }),
      ),
      'index.html': strToU8('<!doctype html><html><body><h1>e2e</h1></body></html>'),
    }),
  )
}

// 1) 绑定
const bind = await json('/api/auth/github', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ token: ghToken }),
})
check('绑定 GitHub 成功', bind.body?.code === 0, bind.body)
check('绑定返回 login', !!bind.body?.data?.login, bind.body?.data)

const st = await json('/api/auth/github')
check('状态查询 bound=true', st.body?.data?.bound === true, st.body?.data)
check('状态不回传 token 明文', !JSON.stringify(st.body).includes(ghToken.slice(0, 12)))

// 2) 投稿
const fd = new FormData()
fd.append('file', new Blob([makeZip()], { type: 'application/zip' }), 'tpl.zip')
const sub = await json('/api/templates/submit', { method: 'POST', body: fd })
const d = sub.body?.data
check('投稿成功并创建 PR', sub.body?.code === 0 && !!d?.prNumber, sub.body)
console.log('  → PR:', d?.prUrl, 'viaFork:', d?.viaFork)

// 3) 校验 PR 内容
if (d?.prNumber) {
  const pr = await gh('GET', `/repos/${OWNER}/${REPO}/pulls/${d.prNumber}`)
  check('PR 可在 GitHub 查询', pr.status === 200, pr.status)
  const body = pr.body?.body ?? ''
  check('PR 正文含模板 code', body.includes(code))
  check('PR 标题含模板名', (pr.body?.title ?? '').includes(tplName))

  const files = await gh('GET', `/repos/${OWNER}/${REPO}/pulls/${d.prNumber}/files?per_page=20`)
  const paths = (files.body ?? []).map((f) => f.filename)
  check('PR 含模板文件', paths.some((p) => p.endsWith('/index.html') && p.includes('templates/')), paths)
  check('PR 含清单更新', paths.some((p) => p.endsWith('templates/index.json')), paths)

  // 4) 清理：关 PR + 删分支
  const close = await gh('PATCH', `/repos/${OWNER}/${REPO}/pulls/${d.prNumber}`, { state: 'closed' })
  check('清理：关闭 PR', close.status === 200, close.status)
  if (d.branch) {
    const del = await gh('DELETE', `/repos/${OWNER}/${REPO}/git/refs/heads/${d.branch}`)
    check('清理：删除投稿分支', del.status === 204, del.status)
  }
}

// 5) 解绑 + 拦截
const unbind = await json('/api/auth/github', { method: 'DELETE' })
check('解绑成功', unbind.body?.code === 0, unbind.body)

const fd2 = new FormData()
fd2.append('file', new Blob([makeZip()], { type: 'application/zip' }), 'tpl.zip')
const after = await json('/api/templates/submit', { method: 'POST', body: fd2 })
check('解绑后投稿被拦截', after.body?.code === 'GITHUB_NOT_BOUND', after.body)

console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
process.exit(fail ? 1 : 0)
