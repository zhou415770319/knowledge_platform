import { ADMIN_PASSWORD } from '../scripts/lib/admin-auth.mjs'
/**
 * 题库制错题「按题库复习」端到端验证
 * 生成题库制游戏 → 故意答错 → 错题本按题库分组 → 复习接口生成新局
 */
const BASE = process.env.BASE || 'http://127.0.0.1:8787'
let cookie = ''
let failed = 0

function check(ok, msg, extra) {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}${extra ? '  ' + JSON.stringify(extra).slice(0, 240) : ''}`)
}
async function api(path, opt = {}) {
  const r = await fetch(BASE + path, {
    ...opt,
    headers: { 'content-type': 'application/json', cookie, ...(opt.headers || {}) },
  })
  const text = await r.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* ignore */ }
  return { status: r.status, json, text }
}

const deviceId = 'rv-bank-' + Date.now()

const login = await fetch(BASE + '/api/auth/login', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ username: 'admin', password: ADMIN_PASSWORD }),
})
cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')
check(login.status === 200, '登录')

const banks = await api('/api/banks')
const bank = (banks.json?.data?.items ?? []).slice().sort((a, b) => b.questionCount - a.questionCount)[0]
const tpls = await api('/api/templates')
const tpl = (tpls.json?.data?.items ?? []).find((t) => t.code === 'quiz-rush')
check(!!bank && !!tpl, '取到题库与模板', { bank: bank?.name, tpl: tpl?.code })

const created = await api('/api/games/create', {
  method: 'POST',
  body: JSON.stringify({ bankIds: [bank.id], templateId: tpl.id, difficulty: 2, questionCount: 5, playLimit: 1, allowReplay: true }),
})
const gameId = created.json?.data?.gameId
const shareCode = created.json?.data?.shareCode
check(!!gameId, '生成题库制游戏', { gameId, shareCode })

const play = await api(`/api/play/${shareCode}?deviceId=${encodeURIComponent(deviceId)}`)
const questions = play.json?.data?.questions ?? []
check(questions.length > 0, '开玩下发题目', { count: questions.length })

const submit = await api(`/api/play/${shareCode}/submit`, {
  method: 'POST',
  body: JSON.stringify({
    deviceId,
    durationMs: questions.length * 3000,
    answers: questions.map((q) => ({ seq: q.seq, answer: '__wrong__' })),
  }),
})
check(submit.status === 200, '提交判分（全错）', { status: submit.status, score: submit.json?.data?.score })

const wb = await api(`/api/wrongbook?deviceId=${encodeURIComponent(deviceId)}&mastered=0`)
const groups = wb.json?.data?.groups ?? []
const bankGroup = groups.find((g) => g.kind === 'bank' && g.refId === bank.id)
check(!!bankGroup, '错题本按题库分组', groups.map((g) => ({ id: g.groupId, name: g.kpName, n: g.items.length })))
check(bankGroup?.kpName === bank.name, '分组名=题库名', { got: bankGroup?.kpName })
check((bankGroup?.items?.length ?? 0) >= 1, '组内含错题', { n: bankGroup?.items?.length })

const review = await api('/api/history/review', {
  method: 'POST',
  body: JSON.stringify({
    deviceId,
    targets: [{ kind: 'bank', refId: bank.id }],
    templateId: tpl.id,
    questionCount: 5,
    playLimit: 1,
  }),
})
const rg = review.json?.data?.games?.[0]
check(review.status === 200 && !!rg?.shareCode, '按题库复习生成新局', rg && { groupId: rg.groupId, kpName: rg.kpName, shareCode: rg.shareCode })
check(rg?.groupId === `bank:${bank.id}`, '返回 groupId 与分组一致', { got: rg?.groupId })

if (rg?.shareCode) {
  const play2 = await api(`/api/play/${rg.shareCode}?deviceId=rv-check-${Date.now()}`)
  check(play2.status === 200 && (play2.json?.data?.questions ?? []).length > 0, '复习局可正常开玩', {
    status: play2.status,
    count: play2.json?.data?.questions?.length,
  })
  await api(`/api/games/${rg.gameId}`, { method: 'DELETE' })
}
await api(`/api/games/${gameId}`, { method: 'DELETE' })
check(true, '清理测试游戏')

console.log(failed ? `\n${failed} 项失败` : '\n全部通过')
process.exit(failed ? 1 : 0)
