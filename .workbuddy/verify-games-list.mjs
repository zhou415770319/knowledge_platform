import { ADMIN_PASSWORD } from '../scripts/lib/admin-auth.mjs'
/**
 * 题库制游戏「我的游戏」不可见 —— 回归验证
 * 覆盖：列表 / 详情 / 首页最近游戏 / 首页学科分布 / 排行榜 / 游玩历史
 */
const BASE = process.env.BASE || 'http://127.0.0.1:8787'
let cookie = ''
let failed = 0

function check(ok, msg, extra) {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}${extra ? '  ' + JSON.stringify(extra).slice(0, 220) : ''}`)
}

async function api(path, opt = {}) {
  const r = await fetch(BASE + path, {
    ...opt,
    headers: { 'content-type': 'application/json', cookie, ...(opt.headers || {}) },
  })
  const text = await r.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* 非 JSON */ }
  return { status: r.status, json, text }
}

const login = await fetch(BASE + '/api/auth/login', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ username: 'admin', password: ADMIN_PASSWORD }),
})
cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')
check(login.status === 200, '管理员登录', { status: login.status })

const banks = await api('/api/banks')
const bank = (banks.json?.data?.items ?? []).slice().sort((a, b) => b.question_count - a.question_count)[0]
check(!!bank, '取到题库', bank && { id: bank.id, name: bank.name, questions: bank.question_count })

const tpls = await api('/api/templates')
const tpl = (tpls.json?.data?.items ?? [])[0]
check(!!tpl, '取到已上架模板', tpl && { id: tpl.id, name: tpl.name })

const created = await api('/api/games/create', {
  method: 'POST',
  body: JSON.stringify({ bankIds: [bank.id], templateId: tpl.id, difficulty: 2, questionCount: 5, playLimit: 1 }),
})
check(created.status === 200 && created.json?.data?.gameId > 0, '题库制生成游戏', created.json?.data ?? created.text)
const gameId = created.json?.data?.gameId

const list = await api('/api/games?page=1&size=50')
const items = list.json?.data?.items ?? []
const hit = items.find((g) => g.id === gameId)
check(!!hit, '「我的游戏」列表包含新游戏', { total: list.json?.data?.total, count: items.length })
check(!!hit?.kp_name && hit.kp_name !== 'null', '列表显示题库名（非空）', { kp_name: hit?.kp_name })

const detail = await api(`/api/games/${gameId}`)
check(detail.status === 200, '游戏详情可打开', { status: detail.status, kp_name: detail.json?.data?.kp_name })

const recent = await api('/api/dashboard/recent-games')
const recentItems = recent.json?.data?.items ?? []
check(recentItems.some((g) => g.id === gameId), '首页最近游戏包含新游戏')

const stats = await api('/api/dashboard/stats')
const dist = stats.json?.data?.subjectDist ?? []
check(dist.length > 0, '首页学科分布非空', dist)

const board = await api(`/api/leaderboard/${gameId}`)
check(board.status === 200, '排行榜可打开（题库制游戏）', { status: board.status, kp_name: board.json?.data?.game?.kp_name })

const history = await api('/api/history?deviceId=verify-device-001&page=1&size=10')
check(history.status === 200, '游玩历史接口可用', { status: history.status })

if (gameId) {
  const del = await api(`/api/games/${gameId}`, { method: 'DELETE' })
  check(del.status === 200, '清理测试游戏', { status: del.status })
}

console.log(failed ? `\n${failed} 项失败` : '\n全部通过')
process.exit(failed ? 1 : 0)
