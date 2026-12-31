import { ADMIN_PASSWORD } from './lib/admin-auth.mjs'
/**
 * US9 冒烟（T067–T069）：IP 限流 429、排行榜排序/异常排除/我的名次
 * 顺序：先排行榜流程（<60 请求），最后打满限流桶。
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

  /* ---------- 准备：建一个游戏 ---------- */
  const list = await req('GET', '/api/knowledge/list?subject=math&grade=g1&page=1&pageSize=100')
  const kps = (list.json?.data?.items ?? []).filter((k) => k.level === 5 && (k.questionCount ?? 0) > 0)
  const kp = kps[0]
  const tplResp = await req('GET', '/api/templates?subject=math&grade=g1')
  const quizTpl = (tplResp.json?.data?.items ?? []).find((t) => t.code === 'quiz-rush')

  const created = await req('POST', '/api/games/create', {
    kpId: kp.id, templateId: quizTpl.id, difficulty: 1, questionCount: 5, playLimit: 1,
  })
  const game = created.json?.data
  check('游戏创建成功', created.json?.code === 0 && !!game?.gameId)
  game.id = game.gameId
  const playData = await req('GET', `/api/play/${game.shareCode}?deviceId=seed-device`)
  const questions = playData.json?.data?.questions ?? []
  const rightAnswers = questions.map((q) => q.seq)

  /* ---------- 排行榜：3 个设备提交（2 正常 + 1 异常时长） ---------- */
  async function submit(deviceId, correctCount, durationMs, nickname) {
    return req('POST', `/api/play/${game.shareCode}/submit`, {
      deviceId, nickname, durationMs,
      answers: questions.map((q, i) => ({ seq: q.seq, answer: i < correctCount ? (q.options?.[0]?.key ?? 'A') : 'ZZ' })),
    })
  }

  const s1 = await submit('aaa111-aaaaaa', 5, 30000, '张小明')
  check('设备A 提交成功', s1.json?.code === 0, JSON.stringify(s1.json?.data?.score))
  const s2 = await submit('bbb222-bbbbbb', 3, 45000, '')
  check('设备B 提交成功', s2.json?.code === 0, JSON.stringify(s2.json?.data?.score))
  const s3 = await submit('ccc333-cccccc', 5, 800, '异常侠')
  check('设备C 提交成功（异常时长打标）', s3.json?.code === 0 && s3.json?.data?.abnormal === 1, JSON.stringify(s3.json?.data))

  const lb = await req('GET', `/api/leaderboard/${game.id}?deviceId=bbb222-bbbbbb`)
  const d = lb.json?.data
  const codes = (d?.items ?? []).map((i) => i.deviceCode)
  check('排行榜 code=0', lb.json?.code === 0)
  check('含游戏元数据', d?.game?.id === game.id && !!d?.game?.title)
  check('异常时长不计入榜单', codes.every((c) => c !== 'CCC333'), JSON.stringify(codes))
  check('上榜人数 = 2', d?.total === 2, String(d?.total))
  // 设备A 全题用第一选项，设备B 是其前 3 题子集 → A 分数 ≥ B；同分 A 用时更短 → A 第一
  const a = d?.items?.[0]
  const b = d?.items?.[1]
  check('设备A 第一名', a?.deviceCode === 'AAA111', JSON.stringify(a))
  check('A 正确率与得分一致', a?.accuracy === Math.round(((a?.bestScore ?? 0) / 5) * 100), JSON.stringify(a?.accuracy))
  check('设备B 第二名', b?.deviceCode === 'BBB222', JSON.stringify(b))
  check('mine 定位设备B（rank 与行一致）', d?.mine?.rank === b?.rank && d?.mine?.bestScore === b?.bestScore && b?.mine === true, JSON.stringify(d?.mine))

  /* ---------- 限流（T067）：连发超过 60 次 /api/play/* ---------- */
  console.log('== IP 限流 ==')
  let got429 = false
  let okCount = 0
  const total = 70
  // 串行太慢，分 7 批并发
  for (let batch = 0; batch < 7 && !got429; batch++) {
    const results = await Promise.all(
      Array.from({ length: 10 }, () => req('GET', `/api/play/${game.shareCode}?deviceId=rl-test`, undefined, false)),
    )
    for (const r of results) {
      if (r.status === 429 || r.json?.code === 'RATE_LIMITED') { got429 = true; break }
      if (r.json?.code === 0) okCount++
    }
  }
  check(`连发 ${total} 次内触发 429 RATE_LIMITED`, got429, `ok=${okCount}`)
  const rlResp = await req('GET', `/api/play/${game.shareCode}?deviceId=rl-test`, undefined, false)
  check('超限后仍 429（窗口内）', rlResp.status === 429 || rlResp.json?.code === 'RATE_LIMITED', JSON.stringify(rlResp.json?.code))
  const dashOk = await req('GET', '/api/dashboard/stats')
  check('限流只作用于 /api/play/*（dashboard 不受影响）', dashOk.json?.code === 0)

  console.log(`\n结果：${passed} 通过，${failed} 失败`)
  if (failed) { console.log('失败项：', fails.join(' | ')); process.exit(1) }
}

main().catch((e) => { console.error(e); process.exit(1) })
