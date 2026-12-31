#!/usr/bin/env node
import { ADMIN_PASSWORD } from './lib/admin-auth.mjs'
/**
 * 冒烟：多知识点生成游戏
 * 1. 从本地 D1 取同学科两个有题的叶子知识点 + 一个已上架模板
 * 2. POST /api/games/create（kpIds 两个，questionCount=10）→ 校验题量均摊与 config.kpIds
 * 3. 回归：单 kpId 老参数仍可用；>10 个 kp 被拒绝
 * 前置：wrangler dev 已启动（8787）
 */
import { execSync } from 'node:child_process'

const BASE = 'http://127.0.0.1:8787'
let cookie = ''
let pass = 0
let fail = 0
function check(name, cond, detail = '') {
  if (cond) {
    pass++
    console.log(`✓ ${name}`)
  } else {
    fail++
    console.log(`✗ ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

function d1(sql) {
  // Windows cmd 下引号参数不能含换行，SQL 必须单行
  const out = execSync(
    `npx wrangler d1 execute knowledge_platform --local --json --command "${sql.replace(/\s+/g, ' ').replace(/"/g, '\\"').trim()}"`,
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
  )
  return JSON.parse(out)[0].results
}

async function req(method, path, body) {
  const r = await fetch(BASE + path, {
    method,
    headers: body instanceof FormData ? {} : { 'content-type': 'application/json', cookie },
    body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
  })
  const sc = r.headers.getSetCookie ? r.headers.getSetCookie() : []
  if (sc.length) cookie = sc.map((c) => c.split(';')[0]).join('; ')
  let json = null
  try { json = await r.json() } catch { /* ignore */ }
  return { status: r.status, json }
}

async function main() {
  const login = await req('POST', '/api/auth/login', { username: 'admin', password: ADMIN_PASSWORD })
  check('管理员登录', login.json?.code === 0)

  // 两个有题的叶子知识点（同一次导入数学）
  const kps = d1(
    `SELECT q.kp_id, k.name, COUNT(*) n FROM questions q JOIN knowledge_points k ON k.id = q.kp_id WHERE k.level = 5 GROUP BY q.kp_id ORDER BY n DESC LIMIT 12`,
  )
  check('存在有题叶子知识点', kps.length >= 2, `got ${kps.length}`)
  const [a, b] = kps

  const tpls = d1(`SELECT id, name FROM templates WHERE status = 'published' LIMIT 1`)
  check('存在已上架模板', tpls.length >= 1)

  // ---- 多知识点生成 ----
  const created = await req('POST', '/api/games/create', {
    kpIds: [a.kp_id, b.kp_id],
    templateId: tpls[0].id,
    questionCount: 10,
    playLimit: 1,
  })
  check('多 kp 创建成功', created.json?.code === 0, JSON.stringify(created.json)?.slice(0, 160))
  const g = created.json?.data
  if (g?.gameId) {
    check('标题含「等2个知识点」', /等2个知识点/.test(g.title ?? ''), g.title)
    check('实际题量 = 10（或库不足）', g.questionCount > 0 && g.questionCount <= 10, String(g.questionCount))
    const rows = d1(
      `SELECT DISTINCT q.kp_id FROM game_questions gq JOIN questions q ON q.id = gq.question_id WHERE gq.game_id = ${g.gameId}`,
    )
    check('题目覆盖 2 个知识点', rows.length === 2, JSON.stringify(rows))
    const cfg = d1(`SELECT config_json FROM games WHERE id = ${g.gameId}`)[0]
    const config = JSON.parse(cfg.config_json)
    check('config.kpIds 记录两个知识点', Array.isArray(config.kpIds) && config.kpIds.length === 2, cfg.config_json.slice(0, 120))
    check('config.kpSnapshots 含两份快照', Array.isArray(config.kpSnapshots) && config.kpSnapshots.length === 2)
  }

  // ---- 单知识点（老参数）回归 ----
  const single = await req('POST', '/api/games/create', {
    kpId: a.kp_id,
    templateId: tpls[0].id,
    questionCount: 5,
    playLimit: 1,
  })
  check('单 kpId 老参数兼容', single.json?.code === 0 && single.json?.data?.questionCount > 0, JSON.stringify(single.json)?.slice(0, 120))

  // ---- 超上限拒绝 ----
  const many = await req('POST', '/api/games/create', {
    kpIds: Array.from({ length: 11 }, (_, i) => kps[i % kps.length].kp_id),
    templateId: tpls[0].id,
    questionCount: 10,
  })
  check('超过 10 个知识点被拒绝', many.json?.code === 'VALIDATION_ERROR' && /最多/.test(many.json?.message ?? ''), JSON.stringify(many.json)?.slice(0, 120))

  console.log(`\n========== 多知识点冒烟：${pass} 通过 / ${fail} 失败 ==========`)
  process.exitCode = fail ? 1 : 0
}

main().catch((e) => {
  console.error('✗ ' + e.message)
  process.exit(1)
})
