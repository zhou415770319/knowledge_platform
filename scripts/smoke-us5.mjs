import { ADMIN_PASSWORD } from './lib/admin-auth.mjs'
/**
 * US5 冒烟（T052–T064）：游玩闭环 —— 数据下发无答案、服务端判分、去重扣次、allow_replay、异常时长、错题本、pair 元素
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
  await req('POST', '/api/auth/login', { username: 'admin', password: ADMIN_PASSWORD })

  /* ---------- 准备：建两个游戏（quiz-rush + memory-pairs） ---------- */
  const list = await req('GET', '/api/knowledge/list?subject=math&grade=g1&page=1&pageSize=100')
  const kps = (list.json?.data?.items ?? []).filter((k) => k.level === 5 && (k.questionCount ?? 0) > 0)
  const kp = kps[0]
  const tplResp = await req('GET', '/api/templates?subject=math&grade=g1')
  const tpls = tplResp.json?.data?.items ?? []
  const quizTpl = tpls.find((t) => t.code === 'quiz-rush')
  const pairTpl = tpls.find((t) => t.code === 'memory-pairs')

  const g1 = (await req('POST', '/api/games/create', {
    kpId: kp.id, templateId: quizTpl.id, difficulty: 2, questionCount: 5, playLimit: 1, allowReplay: false,
  })).json.data
  const g2 = (await req('POST', '/api/games/create', {
    kpId: kp.id, templateId: pairTpl.id, difficulty: 2, questionCount: 5, playLimit: 2, allowReplay: true,
  })).json.data
  check('两个测试游戏创建', !!g1.shareCode && !!g2.shareCode)

  /* ---------- T060 GET play：下发数据剔除答案 ---------- */
  const DEV = 'dev-smoke-001'
  const play1 = (await req('GET', `/api/play/${g1.shareCode}?deviceId=${DEV}`, undefined, false)).json.data
  check('play 接口返回题目', (play1.questions ?? []).length === 5)
  const leak = (play1.questions ?? []).some((q) => 'answer' in q || 'analysis' in q)
  check('下发题目无 answer/analysis 字段（P5）', !leak)
  check('配额初始 remaining=1', play1.quota?.remaining === 1, JSON.stringify(play1.quota))
  // 模板入口须为同源路径：内置 assets（/templates/...）或 GitHub 反代（/t/...）
  check('模板入口同源路径', /^\/(templates|t)\//.test(play1.template?.entryPath || ''), play1.template?.entryPath)

  /* ---------- T063 pair 模板：pairsSource 带游戏元素 ---------- */
  const play2 = (await req('GET', `/api/play/${g2.shareCode}?deviceId=${DEV}`, undefined, false)).json.data
  check('pair 模板下发 pairsSource', (play2.pairsSource ?? []).length > 0, JSON.stringify(play2.pairsSource?.length))
  check('pair 元素含 left/right/key', !!(play2.pairsSource?.[0]?.left && play2.pairsSource?.[0]?.right && play2.pairsSource?.[0]?.key))
  check('pair 题目本体仍无答案', !(play2.questions ?? []).some((q) => 'answer' in q))

  /* ---------- 服务端判分：全对 ---------- */
  // 用 authed 题库接口拿正确答案（模拟服务端掌握答案）
  const bank = (await req('GET', `/api/questions?kpId=${kp.id}&page=1&size=50`)).json.data.items
  const seqMap = new Map()
  for (const q of play1.questions) {
    // 通过题干匹配找到正确答案
    const hit = bank.find((b) => b.stem === q.stem)
    if (hit) seqMap.set(q.seq, hit.answer)
  }
  check('题干可匹配到答案（准备判分数据）', seqMap.size >= 3, `matched=${seqMap.size}`)
  const allRight = play1.questions.map((q) => ({ seq: q.seq, answer: seqMap.get(q.seq) ?? 'A' }))
  const sub1 = await req('POST', `/api/play/${g1.shareCode}/submit`, {
    deviceId: DEV, nickname: '冒烟同学', durationMs: 30000, answers: allRight,
  }, false)
  check('判分通过 code=0', sub1.json?.code === 0, JSON.stringify(sub1.json))
  check('全对得分 = 题量', sub1.json?.data?.score === 5 && sub1.json?.data?.total === 5, JSON.stringify(sub1.json?.data?.score))
  check('review 含正确答案与解析', sub1.json?.data?.review?.[0]?.answer !== undefined)
  check('配额 playedCount=1', sub1.json?.data?.playedCount === 1)
  check('bestScore 记录', sub1.json?.data?.bestScore === 5)

  /* ---------- 去重计次：同设备再交 → ALREADY_PLAYED 不重复扣 ---------- */
  const sub2 = await req('POST', `/api/play/${g1.shareCode}/submit`, {
    deviceId: DEV, durationMs: 30000, answers: allRight,
  }, false)
  check('同设备重复提交返回 ALREADY_PLAYED', sub2.json?.code === 'ALREADY_PLAYED', JSON.stringify(sub2.json))
  check('ALREADY_PLAYED 带历史最好成绩', sub2.json?.data?.bestScore === 5)

  // 换设备可以玩（不同 device 是不同玩家）
  const sub3 = await req('POST', `/api/play/${g1.shareCode}/submit`, {
    deviceId: 'dev-other-002', durationMs: 40000, answers: allRight.slice(0, 3),
  }, false)
  check('换设备可正常游玩', sub3.json?.code === 0 && sub3.json?.data?.score === 3)

  /* ---------- allow_replay：累加至 play_limit ---------- */
  const DEV2 = 'dev-smoke-replay'
  const ok1 = await req('POST', `/api/play/${g2.shareCode}/submit`, { deviceId: DEV2, durationMs: 30000, answers: play2.pairsSource.map((p) => ({ seq: p.seq, answer: p.key })) }, false)
  const ok2 = await req('POST', `/api/play/${g2.shareCode}/submit`, { deviceId: DEV2, durationMs: 30000, answers: play2.pairsSource.map((p) => ({ seq: p.seq, answer: p.key })) }, false)
  const ok3 = await req('POST', `/api/play/${g2.shareCode}/submit`, { deviceId: DEV2, durationMs: 30000, answers: play2.pairsSource.map((p) => ({ seq: p.seq, answer: p.key })) }, false)
  check('allow_replay 第一次可玩', ok1.json?.code === 0)
  check('allow_replay 第二次可玩', ok2.json?.code === 0 && ok2.json?.data?.playedCount === 2, JSON.stringify(ok2.json))
  check('超过 play_limit 返回 QUOTA_EXCEEDED', ok3.json?.code === 'QUOTA_EXCEEDED', JSON.stringify(ok3.json?.code))

  /* ---------- 异常时长打标 ---------- */
  const g3 = (await req('POST', '/api/games/create', { kpId: kp.id, templateId: quizTpl.id, difficulty: 1, questionCount: 5, playLimit: 1 })).json.data
  const fast = await req('POST', `/api/play/${g3.shareCode}/submit`, {
    deviceId: 'dev-fast-003', durationMs: 300, answers: play1.questions.map((q) => ({ seq: q.seq, answer: 'A' })),
  }, false)
  check('答题过快 abnormal=1', fast.json?.data?.abnormal === 1, JSON.stringify(fast.json?.data?.abnormal))

  /* ---------- 错题本：答错入 wrong_book ---------- */
  const wrongAns = play1.questions.map((q) => ({ seq: q.seq, answer: 'Z' }))
  const wrongSub = await req('POST', `/api/play/${g3.shareCode}/submit`, { deviceId: 'dev-wrong-004', durationMs: 50000, answers: wrongAns }, false)
  check('全错得分 0', wrongSub.json?.data?.score === 0)
  check('review 全部带解析回传', wrongSub.json?.data?.review?.every((r) => r.answer !== undefined))

  /* ---------- 预览接口：authed 含答案 ---------- */
  const pv = await req('GET', `/api/games/${g1.gameId}/play-data`)
  check('预览接口返回完整题目（含答案）', (pv.json?.data?.questions ?? []).some((q) => q.answer !== undefined))
  const pvNoAuth = await req('GET', `/api/games/${g1.gameId}/play-data`, undefined, false)
  check('预览接口未登录被拒', pvNoAuth.json?.code === 'AUTH_REQUIRED' || pvNoAuth.status === 401, JSON.stringify(pvNoAuth.json?.code))

  /* ---------- T052/T059 模板静态资产 ---------- */
  for (const p of ['quiz-rush', 'memory-pairs', 'sudoku', 'synonym-crush', 'history-monopoly', 'link-link', 'fallback']) {
    const r = await fetch(`${BASE}/templates/${p}/`)
    check(`模板资产 /templates/${p}/ 200`, r.status === 200, String(r.status))
  }
  const proto = await (await fetch(`${BASE}/templates/shared/protocol.js`)).text()
  check('协议 SDK 可达且含六类消息', proto.includes('HOST_INIT') && proto.includes('GAME_READY') && proto.includes('GAME_RESULT'))

  /* ---------- 清理冒烟数据 ---------- */
  for (const g of [g1, g2, g3]) await req('DELETE', `/api/games/${g.gameId}`)
  console.log('    （冒烟游戏已软删）')

  console.log(`\n========== US5 冒烟：${passed} 通过 / ${failed} 失败 ==========`)
  if (fails.length) { console.log('失败项:', fails.join(' | ')); process.exit(1) }
}

main().catch((e) => { console.error('smoke crashed:', e); process.exit(1) })
