import { ADMIN_PASSWORD } from './lib/admin-auth.mjs'
/**
 * US6 冒烟（T070–T073）：历史、错题集、按知识点复习生成（排除原错题）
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

const DEVICE = `us6-${Date.now()}`

async function main() {
  await req('POST', '/api/auth/login', { username: 'admin', password: ADMIN_PASSWORD })

  /* ---------- 准备：建游戏，玩两局（一局全错 → 进错题本） ---------- */
  const list = await req('GET', '/api/knowledge/list?subject=math&grade=g1&page=1&pageSize=100')
  const kps = (list.json?.data?.items ?? []).filter((k) => k.level === 5 && (k.questionCount ?? 0) > 3)
  const kp = kps[0]
  const tplResp = await req('GET', '/api/templates?subject=math&grade=g1')
  const quizTpl = (tplResp.json?.data?.items ?? []).find((t) => t.code === 'quiz-rush')

  const created = await req('POST', '/api/games/create', {
    kpId: kp.id, templateId: quizTpl.id, difficulty: 1, questionCount: 5, playLimit: 1,
  })
  const game = created.json?.data
  const playData = await req('GET', `/api/play/${game.shareCode}?deviceId=${DEVICE}`)
  const questions = playData.json?.data?.questions ?? []

  // 全错提交（提交不存在的选项）
  const s1 = await req('POST', `/api/play/${game.shareCode}/submit`, {
    deviceId: DEVICE, nickname: 'US6测试', durationMs: 30000,
    answers: questions.map((q) => ({ seq: q.seq, answer: '__wrong__' })),
  })
  check('全错提交成功', s1.json?.code === 0 && s1.json?.data?.score === 0, JSON.stringify(s1.json?.data?.score))
  check('错题数 = 题数', s1.json?.data?.score === 0)

  /* ---------- 历史 ---------- */
  const hist = await req('GET', `/api/history?deviceId=${DEVICE}`)
  const hItems = hist.json?.data?.items ?? []
  check('历史含本次游玩', hItems.length >= 1 && hItems[0].game_title, JSON.stringify(hItems[0]))
  check('历史含成绩/用时/错题数', typeof hItems[0]?.score === 'number' && typeof hItems[0]?.duration_ms === 'number' && hItems[0]?.wrongCount === 5, JSON.stringify(hItems[0]?.wrongCount))
  const anon = await req('GET', '/api/history')
  check('缺 deviceId 报校验错误', anon.json?.code === 'VALIDATION_ERROR', JSON.stringify(anon.json?.code))

  /* ---------- 错题本 ---------- */
  const wb = await req('GET', `/api/wrongbook?deviceId=${DEVICE}&mastered=0`)
  const groups = wb.json?.data?.groups ?? []
  check('错题按知识点分组', groups.length >= 1 && groups[0].kpName)
  const g0 = groups.find((g) => g.kpId === kp.id)
  check('错题组含原题/答案/解析/我的答案/来源游戏', !!g0 && g0.items.every((i) => i.stem && i.answer !== undefined && i.gameTitle), JSON.stringify(g0?.items?.[0]))
  check('未掌握总数 = 5', wb.json?.data?.unmasteredTotal === 5, String(wb.json?.data?.unmasteredTotal))

  const first = g0.items[0]
  const mark = await req('POST', `/api/wrongbook/${first.id}/mastered`, { deviceId: DEVICE, mastered: true })
  check('标记已掌握成功', mark.json?.code === 0)
  const wb2 = await req('GET', `/api/wrongbook?deviceId=${DEVICE}&mastered=0`)
  check('已掌握后未掌握数 = 4', wb2.json?.data?.unmasteredTotal === 4, String(wb2.json?.data?.unmasteredTotal))

  /* ---------- 复习生成（T073） ---------- */
  const review = await req('POST', '/api/history/review', {
    deviceId: DEVICE, kpIds: [kp.id], templateId: quizTpl.id, questionCount: 5, playLimit: 1,
  })
  const rGames = review.json?.data?.games ?? []
  check('复习游戏生成成功', review.json?.code === 0 && rGames.length === 1, JSON.stringify(review.json))
  const rGame = rGames[0]

  // 验证复习局不含原错题题干
  const rPlay = await req('GET', `/api/play/${rGame.shareCode}?deviceId=${DEVICE}`)
  const rQuestions = rPlay.json?.data?.questions ?? []
  const wrongStems = new Set(g0.items.map((i) => i.stem))
  check('复习局题目数 = 5', rQuestions.length === 5, String(rQuestions.length))
  check('复习局不含原错题题干', rQuestions.every((q) => !wrongStems.has(q.stem)), JSON.stringify(rQuestions.map((q) => q.stem)))

  // config.review 标记：复习局 created_by=0 不属于 admin，GET /api/games/:id 不可见 → 直接查库
  const { execSync } = await import('node:child_process')
  const out = execSync(
    `npx wrangler d1 execute knowledge_platform --local --command "SELECT config_json FROM games WHERE id=${rGame.gameId}" --json`,
    { cwd: process.cwd(), encoding: 'utf8' },
  )
  const configJson = JSON.parse(out)[0]?.results?.[0]?.config_json
  const config = JSON.parse(configJson || '{}')
  check('config.review = true', config.review === true, JSON.stringify(config))

  // 复习局允许重玩（allowReplay）并可正常判分落库
  const rSubmit = await req('POST', `/api/play/${rGame.shareCode}/submit`, {
    deviceId: DEVICE, durationMs: 30000,
    answers: rQuestions.map((q) => ({ seq: q.seq, answer: q.options?.[0]?.key ?? 'A' })),
  })
  check('复习局可正常提交判分', rSubmit.json?.code === 0 && typeof rSubmit.json?.data?.score === 'number')

  console.log(`\n结果：${passed} 通过，${failed} 失败`)
  if (failed) { console.log('失败项：', fails.join(' | ')); process.exit(1) }
}

main().catch((e) => { console.error(e); process.exit(1) })
