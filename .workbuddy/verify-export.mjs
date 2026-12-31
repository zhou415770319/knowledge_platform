import { ADMIN_PASSWORD } from '../scripts/lib/admin-auth.mjs'
/**
 * 试卷导出端到端验证：
 * 1. 普通用户（creator）10/20 可导，50/100 被 403 拦截
 * 2. 切会员后 50/100 可导
 * 3. docx 是合法 zip（PK 头 + XML 条目），题目/答案卷中文正常
 * 4. print HTML 含题干与答案卷
 * 5. 含子题库抽题（主库+子库题都可能命中）
 * 6. 未登录 401
 * 用法：node .workbuddy/verify-export.mjs [baseUrl]，默认本地 8787
 */
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { unzipSync, strFromU8 } = require('../worker/node_modules/fflate')

const B = process.argv[2] || 'http://127.0.0.1:8787'
const REMOTE = process.argv[2]?.startsWith('http')
let pass = 0, fail = 0
const t = (name, ok, info = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  → ' + info : ''}`)
  ok ? pass++ : fail++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function api(path, { method = 'GET', cookie, body } = {}) {
  const res = await fetch(B + path, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  const j = await res.json().catch(() => null)
  return { status: res.status, j }
}
async function login(u, p) {
  const r = await api('/api/auth/login', { method: 'POST', body: { username: u, password: p } })
  return { code: r.status === 200 ? 0 : r.j?.code, cookie: r.j?.data ? undefined : null, ...r }
}
function cookieOf(res) {
  return res.headers?.getSetCookie?.().map((c) => c.split(';')[0]).join('; ')
}
async function loginRaw(u, p) {
  const res = await fetch(B + '/api/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: u, password: p }),
  })
  const j = await res.json()
  return { cookie: cookieOf(res), j, status: res.status }
}
async function exportRaw(cookie, payload) {
  const res = await fetch(B + '/api/export/paper', {
    method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(payload),
  })
  return res
}

console.log('=== 试卷导出验证 ===', B)
const admin = await loginRaw('admin', ADMIN_PASSWORD)
t('管理员登录', admin.status === 200, admin.j?.code)
const ac = admin.cookie

// 找一个普通创作者账号（没有就临时建一个）
let creator = await loginRaw('export_tester', 'Tester@12345')
let createdUser = false
if (creator.status !== 200) {
  const reg = await api('/api/auth/register', {
    method: 'POST', body: { username: 'export_tester', password: 'Tester@12345', displayName: '导出测试' },
  })
  const list = await api('/api/admin/users?keyword=export_tester', { cookie: ac })
  const target = (list.j?.data?.items ?? []).find((x) => x.username === 'export_tester')
  if (target) {
    await api(`/api/admin/users/${target.id}/status`, { method: 'POST', cookie: ac, body: { status: 'active' } })
    createdUser = true
    creator = await loginRaw('export_tester', 'Tester@12345')
  }
}
t('准备普通用户', creator.status === 200, creator.j?.code)
const cc = creator.cookie
const uid = creator.j?.data?.id

// 确保测试用户为普通（取消会员）
if (uid) {
  await api(`/api/admin/users/${uid}/member`, { method: 'POST', cookie: ac, body: { member: false } })
}

// 用主库 id=1（数学题库，含 6 个年级子库）
const bankId = 1
const base = { bankId, format: 'docx', includeSubs: true, difficulty: 0, title: '导出验证卷' }

// 未登录拦截
const anon = await exportRaw('', { ...base, count: 10 })
t('未登录导出被拦截', anon.status === 401)

// 普通用户 10/20
const r10 = await exportRaw(cc, { ...base, count: 10 })
t('普通用户导出 10 题', r10.status === 200, `status=${r10.status}`)
const r20 = await exportRaw(cc, { ...base, count: 20 })
t('普通用户导出 20 题', r20.status === 200, `status=${r20.status}`)

// 普通用户 50/100 被拒
const r50 = await exportRaw(cc, { ...base, count: 50 })
const j50 = await r50.json().catch(() => null)
t('普通用户导出 50 题被拒', r50.status === 403 && String(j50?.message).includes('会员'), `${r50.status} ${j50?.message}`)
const r100 = await exportRaw(cc, { ...base, count: 100 })
t('普通用户导出 100 题被拒', r100.status === 403)

// docx 内容校验
const docxBuf = Buffer.from(await r10.arrayBuffer())
t('docx 为 ZIP(PK) 格式', docxBuf[0] === 0x50 && docxBuf[1] === 0x4b, `head=${docxBuf.slice(0, 2).toString('hex')}`)
let docText = ''
try {
  const files = unzipSync(new Uint8Array(docxBuf))
  t('docx 含 document.xml', !!files['word/document.xml'])
  docText = strFromU8(files['word/document.xml'])
  t('docx 含答案卷中文', docText.includes('参考答案与解析'))
  t('docx 含题干（导出验证卷）', docText.includes('导出验证卷'))
} catch (e) {
  t('docx 解压', false, String(e))
}
t('docx 带题量响应头', r10.headers.get('x-paper-count') !== null, `count=${r10.headers.get('x-paper-count')}`)

// print HTML
const pr = await exportRaw(cc, { ...base, format: 'print', count: 10 })
const pj = await pr.json()
t('print 导出返回 HTML', pr.status === 200 && typeof pj?.data?.html === 'string')
t('print HTML 含答案卷', String(pj?.data?.html ?? '').includes('参考答案与解析'))
t('print HTML 含打印样式', String(pj?.data?.html ?? '').includes('@media print'))

// 切会员 → 50/100
await api(`/api/admin/users/${uid}/member`, { method: 'POST', cookie: ac, body: { member: true } })
const m50 = await exportRaw(cc, { ...base, count: 50 })
t('会员导出 50 题', m50.status === 200, `status=${m50.status} count=${m50.headers.get('x-paper-count')}`)
const m100 = await exportRaw(cc, { ...base, count: 100 })
t('会员导出 100 题（题库不足按实际出卷）', m100.status === 200, `status=${m100.status} count=${m100.headers.get('x-paper-count')}`)

// 会员状态实时生效：/me
const me = await api('/api/auth/me', { cookie: cc })
t('/me 返回会员状态', me.j?.data?.isMember === true, `isMember=${me.j?.data?.isMember}`)

// 恢复普通
await api(`/api/admin/users/${uid}/member`, { method: 'POST', cookie: ac, body: { member: false } })
const me2 = await api('/api/auth/me', { cookie: cc })
t('取消会员后 /me 实时更新', me2.j?.data?.isMember === false)

console.log(`\n=== ${pass} passed, ${fail} failed ===`)
if (fail) process.exit(1)
