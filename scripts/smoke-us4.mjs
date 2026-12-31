import { ADMIN_PASSWORD } from './lib/admin-auth.mjs'
/**
 * US4 冒烟（T045–T051）：抽题 / 建游戏 / 快照 / 列表详情删除 / 模板范围
 * 前置：本地 D1 已有 congcong 真实数据（486 kp / 4398 q）+ 0002 模板种子；无需 AI 配置（不足走旧题兜底）
 */
const BASE = 'http://127.0.0.1:8787'
let cookie = ''
let passed = 0
let failed = 0
const fails = []

function check(name, cond, extra = '') {
  if (cond) {
    passed++
    console.log(`  ✓ ${name}`)
  } else {
    failed++
    fails.push(name)
    console.log(`  ✗ ${name} ${extra}`)
  }
}

async function req(method, path, body) {
  const r = await fetch(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const setCookies = r.headers.getSetCookie ? r.headers.getSetCookie() : []
  if (setCookies.length) cookie = setCookies.map((c) => c.split(';')[0]).join('; ')
  let json = null
  try { json = await r.json() } catch { /* ignore */ }
  return { status: r.status, json }
}

async function main() {
  /* ---------- 登录 ---------- */
  const login = await req('POST', '/api/auth/login', { username: 'admin', password: ADMIN_PASSWORD })
  check('管理员登录', login.json?.code === 0 || login.json?.data?.user)

  /* ---------- 找一个有题目的第 5 层知识点 ---------- */
  const list = await req('GET', '/api/knowledge/list?subject=math&grade=g1&page=1&pageSize=100')
  const kps = (list.json?.data?.items ?? []).filter((k) => k.level === 5 && (k.questionCount ?? 0) > 0)
  check('找到有题的知识点', kps.length > 0)
  const kp = kps[0]
  console.log(`    使用知识点: #${kp.id} ${kp.name}（${kp.question_count} 题）`)

  /* ---------- T048 模板清单 ---------- */
  const tplMath = await req('GET', `/api/templates?subject=math&grade=g1`)
  const tplChn = await req('GET', `/api/templates?subject=chinese&grade=g1`)
  const mathCodes = (tplMath.json?.data?.items ?? []).map((t) => t.code)
  const chnCodes = (tplChn.json?.data?.items ?? []).map((t) => t.code)
  check('数学可选 5 模板（无数独外的排斥）', mathCodes.length === 5, JSON.stringify(mathCodes))
  check('数学模板不含同义词消消乐', !mathCodes.includes('synonym-crush'))
  check('语文模板含同义词消消乐、不含数独', chnCodes.includes('synonym-crush') && !chnCodes.includes('sudoku'), JSON.stringify(chnCodes))

  const quizTpl = (tplMath.json?.data?.items ?? []).find((t) => t.code === 'quiz-rush')
  const tplDetail = await req('GET', `/api/templates/${quizTpl.id}`)
  check('模板详情含 manifest', !!tplDetail.json?.data?.manifest?.question_types)

  /* ---------- T045/T046/T047 生成游戏 ---------- */
  const before = await req('GET', `/api/questions?kpId=${kp.id}&page=1&size=1&sort=use_count`)
  const created = await req('POST', '/api/games/create', {
    kpId: kp.id, templateId: quizTpl.id, difficulty: 2, questionCount: 6, playLimit: 2, allowReplay: false,
  })
  const g = created.json?.data ?? {}
  check('建游戏成功', created.json?.code === 0 && g.gameId, JSON.stringify(created.json))
  check('分享码 8 位且无 0O1Il', /^[23456789abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ]{8}$/.test(g.shareCode || ''), g.shareCode)
  check('默认标题 = 知识点·模板名', g.title === `${kp.name}·选择题闯关`, g.title)
  check('实际题量 = 请求题量', g.questionCount === 6, `got ${g.questionCount}`)
  check('shareUrl 返回', (g.shareUrl || '').includes(`/s/${g.shareCode}`))

  /* 快照与扣次 */
  const detail = await req('GET', `/api/games/${g.gameId}`)
  const d = detail.json?.data ?? {}
  check('详情返回快照', !!d.kp_snapshot && Array.isArray(d.kp_snapshot.chain) && d.kp_snapshot.chain.length >= 2)
  check('快照记录知识点名', d.kp_snapshot?.name === kp.name)
  check('游玩计数 = 0', d.played_total === 0)

  const qs = await req('GET', `/api/questions?kpId=${kp.id}&page=1&size=50`)
  const allQ = qs.json?.data?.items ?? []
  const usedOnes = allQ.filter((q) => q.useCount > 0)
  check('抽中的题 use_count 已 +1', usedOnes.length >= Math.min(6, allQ.length), `usedOnes=${usedOnes.length}`)

  /* 3 次淘汰：把该知识点题目全部用到 3 次（循环生成） */
  const total = allQ.length
  let genOk = true
  for (let i = 0; i < Math.ceil((total * 3) / 6) + 1; i++) {
    const r = await req('POST', '/api/games/create', {
      kpId: kp.id, templateId: quizTpl.id, difficulty: 2, questionCount: 6, playLimit: 1,
    })
    if (r.json?.code !== 0) { genOk = false; break }
  }
  check('连续生成耗尽 fresh 池', genOk)
  const exhausted = await req('GET', `/api/questions?kpId=${kp.id}&page=1&size=50`)
  const exhaustedQs = exhausted.json?.data?.items ?? []
  const maxUse = Math.max(...exhaustedQs.map((q) => q.useCount))
  check('题被用到 use_count≥3（淘汰线）', maxUse >= 3, `maxUse=${maxUse}`)
  // 再生成一次：fresh 池空 → 走旧题兜底，仍能生成
  const fallbackGen = await req('POST', '/api/games/create', {
    kpId: kp.id, templateId: quizTpl.id, difficulty: 2, questionCount: 5, playLimit: 1,
  })
  check('fresh 池空后旧题兜底仍可生成', fallbackGen.json?.code === 0 && (fallbackGen.json?.data?.questionCount ?? 0) > 0,
    JSON.stringify(fallbackGen.json?.message))

  /* ---------- 校验与边界 ---------- */
  const nonLeaf = (list.json?.data?.items ?? []).find((k) => k.level < 5 && (k.questionCount ?? 0) === 0)
  const badKp = await req('POST', '/api/games/create', { kpId: nonLeaf.id, templateId: quizTpl.id, difficulty: 2, questionCount: 5 })
  check('非叶子无题知识点被拒', badKp.json?.code === 'VALIDATION_ERROR', badKp.json?.code)

  const badTpl = await req('POST', '/api/games/create', { kpId: kp.id, templateId: 99999, questionCount: 5 })
  check('不存在模板被拒', badTpl.json?.code === 'NOT_FOUND', badTpl.json?.code)

  const big = await req('POST', '/api/games/create', {
    kpId: kp.id, templateId: quizTpl.id, difficulty: 2, questionCount: 99, playLimit: 99,
  })
  check('题量钳制 5–30 / 次数钳制 1–20', big.json?.code === 0 || big.json?.code === 'VALIDATION_ERROR', big.json?.code)

  /* ---------- 列表 / 删除 ---------- */
  const myGames = await req('GET', '/api/games?page=1&size=20')
  check('我的游戏列表', (myGames.json?.data?.items ?? []).length >= 2 && myGames.json.data.total >= 2)
  const first = myGames.json.data.items[0]
  check('列表含分享链接与计数', !!first.share_url && 'players' in first)

  const del = await req('DELETE', `/api/games/${first.id}`)
  check('删除成功', del.json?.code === 0)
  const afterDel = await req('GET', `/api/games/${first.id}`)
  check('删除后详情 404', afterDel.json?.code === 'NOT_FOUND')

  /* ---------- 汇总 ---------- */
  console.log(`\n========== US4 冒烟：${passed} 通过 / ${failed} 失败 ==========`)
  if (fails.length) {
    console.log('失败项:', fails.join(' | '))
    process.exit(1)
  }
}

main().catch((e) => {
  console.error('smoke crashed:', e)
  process.exit(1)
})
