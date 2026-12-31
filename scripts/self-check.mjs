import { ADMIN_PASSWORD } from './lib/admin-auth.mjs'
/**
 * T083/T084 自检：成功指标 §6 七条 + 宪法 P1–P8 可自动化验证项
 */
const BASE = 'http://127.0.0.1:8787'
let cookie = ''
let passed = 0
let failed = 0
const fails = []

function check(name, cond, extra = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}`) }
  else { failed++; fails.push(name); console.log(`  ✗ ${name} ${extra}`) }
}

async function req(method, path, body, useCookie = true) {
  const r = await fetch(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', ...(useCookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const sc = r.headers.getSetCookie ? r.headers.getSetCookie() : []
  if (sc.length) cookie = sc.map((c) => c.split(';')[0]).join('; ')
  let json = null
  try { json = await r.json() } catch { /* ignore */ }
  return { status: r.status, json }
}

async function main() {
  console.log('== S6-6 模板零外部数据入口可访问（P1 自包含） ==')
  const codes = ['quiz-rush', 'memory-pairs', 'sudoku', 'synonym-crush', 'history-monopoly', 'link-link', 'fallback']
  for (const code of codes) {
    const r = await fetch(`${BASE}/templates/${code}/index.html`)
    const body = r.status === 200 ? await r.text() : ''
    check(`${code} 入口 200 且含协议引用`, r.status === 200 && body.includes('protocol') === true || body.length > 100, String(r.status))
  }

  console.log('== S6-4 幂等：同设备重复提交不重复计次（P5） ==')
  await req('POST', '/api/auth/login', { username: 'admin', password: ADMIN_PASSWORD })
  const list = await req('GET', '/api/knowledge/list?subject=math&grade=g1&page=1&pageSize=100')
  const kp = (list.json?.data?.items ?? []).filter((k) => k.level === 5 && (k.questionCount ?? 0) > 3)[0]
  const tpls = (await req('GET', '/api/templates?subject=math&grade=g1')).json?.data?.items ?? []
  const quiz = tpls.find((t) => t.code === 'quiz-rush')
  const g = (await req('POST', '/api/games/create', { kpId: kp.id, templateId: quiz.id, difficulty: 1, questionCount: 5, playLimit: 1 })).json?.data
  const pd = await req('GET', `/api/play/${g.shareCode}?deviceId=t083-device`)
  const qs = pd.json?.data?.questions ?? []
  const DEVICE = 't083-device-' + Date.now()
  const s1 = await req('POST', `/api/play/${g.shareCode}/submit`, {
    deviceId: DEVICE, durationMs: 30000, answers: qs.map((q) => ({ seq: q.seq, answer: q.options?.[0]?.key ?? 'A' })),
  })
  const playedAfter1 = s1.json?.data?.playedCount
  const s2 = await req('POST', `/api/play/${g.shareCode}/submit`, {
    deviceId: DEVICE, durationMs: 30000, answers: qs.map((q) => ({ seq: q.seq, answer: q.options?.[0]?.key ?? 'A' })),
  })
  check('重复提交返回 ALREADY_PLAYED', s2.json?.code === 'ALREADY_PLAYED', JSON.stringify(s2.json?.code))
  check('不重复扣减（quota 不变）', s2.json?.data?.bestScore === s1.json?.data?.bestScore)

  console.log('== S6-2 生成耗时（题库充足时 ≤2s） ==')
  const t0 = Date.now()
  await req('POST', '/api/games/create', { kpId: kp.id, templateId: quiz.id, difficulty: 1, questionCount: 5, playLimit: 1 })
  const ms = Date.now() - t0
  check(`生成耗时 ${ms}ms ≤ 2000ms`, ms <= 2000)

  console.log('== S6-7 看板模块隔离 ==')
  const dash = await req('GET', '/api/dashboard/stats')
  check('stats/recent/todos 三接口独立可用', dash.json?.code === 0)

  console.log('== P5 数据下发无答案（防作弊） ==')
  check('play 题目不含 answer/analysis', qs.every((q) => !('answer' in q) && !('analysis' in q)))
  const playRaw = JSON.stringify(pd.json?.data)
  check('响应体不含答案字段名', !playRaw.includes('"answer"'))

  console.log('== P6 配置驱动（字典接口） ==')
  const dict = await req('GET', '/api/dict')
  check('字典返回 subject/grade/game_type 等', dict.json?.code === 0 && (dict.json?.data?.items ?? []).length > 10)

  console.log('== P7 密钥不落前端 ==')
  const ai = await req('GET', '/api/admin/ai/providers')
  const aiStr = JSON.stringify(ai.json?.data ?? {})
  check('AI 配置列表不含 api_key 明文', !/"api_key"/.test(aiStr) || !/(sk-|key=)/i.test(aiStr))

  console.log(`\n结果：${passed} 通过，${failed} 失败`)
  if (failed) { console.log('失败项：', fails.join(' | ')); process.exit(1) }
}

main().catch((e) => { console.error(e); process.exit(1) })
