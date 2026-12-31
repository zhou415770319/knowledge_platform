import { ADMIN_PASSWORD } from './lib/admin-auth.mjs'
/**
 * US8 冒烟（T065–T066）：首页看板 —— 三接口按角色 scope、未登录拦截、数据完整性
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
  console.log('== 未登录拦截 ==')
  const anon = await req('GET', '/api/dashboard/stats', undefined, false)
  check('stats 未登录返回 AUTH_REQUIRED', anon.json?.code === 'AUTH_REQUIRED', JSON.stringify(anon.json))

  console.log('== 管理员登录 ==')
  const login = await req('POST', '/api/auth/login', { username: 'admin', password: ADMIN_PASSWORD })
  check('登录成功', login.json?.code === 0)

  console.log('== stats ==')
  const stats = await req('GET', '/api/dashboard/stats')
  const s = stats.json?.data
  check('stats code=0', stats.json?.code === 0)
  check('scope=platform（admin 看全平台）', s?.scope === 'platform', JSON.stringify(s?.scope))
  check('games 数值且 ≥0', typeof s?.games === 'number' && s.games >= 0)
  check('attempts 数值', typeof s?.attempts === 'number')
  check('players 数值', typeof s?.players === 'number')
  check('knowledgePoints > 0（已导入真实数据）', (s?.knowledgePoints ?? 0) > 0, String(s?.knowledgePoints))
  check('questions > 0', (s?.questions ?? 0) > 0, String(s?.questions))
  check('subjectDist 为数组', Array.isArray(s?.subjectDist))
  if (Array.isArray(s?.subjectDist) && s.subjectDist.length) {
    check('学科分布项含 subject/n', typeof s.subjectDist[0].subject === 'string' && typeof s.subjectDist[0].n === 'number')
  }

  console.log('== recent-games ==')
  const rg = await req('GET', '/api/dashboard/recent-games')
  const items = rg.json?.data?.items ?? []
  check('recent-games code=0', rg.json?.code === 0)
  check('返回 ≤8 条', items.length <= 8, String(items.length))
  if (items.length) {
    const it = items[0]
    check('含 title/template_name/kp_name', !!(it.title && it.template_name && it.kp_name))
    check('含 share_url 且为 /s/ 链接', typeof it.share_url === 'string' && it.share_url.includes('/s/'), it.share_url)
    check('含 played_total/players', typeof it.played_total === 'number' && typeof it.players === 'number')
  } else {
    console.log('  （当前无游戏数据，跳过字段校验）')
  }

  console.log('== todos ==')
  const td = await req('GET', '/api/dashboard/todos')
  check('todos code=0', td.json?.code === 0)
  check('items 为数组', Array.isArray(td.json?.data?.items))
  if (td.json?.data?.items?.length) {
    const t0 = td.json.data.items[0]
    check('待办项含 type/label/count/link', !!(t0.type && t0.label && typeof t0.count === 'number' && t0.link))
  }

  /* ---------- creator 视角（注册→SQL 启用→登录） ---------- */
  console.log('== creator scope ==')
  const uname = 'creator_us8_' + Date.now()
  const reg = await req('POST', '/api/auth/register', { username: uname, password: 'pass12345678', displayName: '看板测试' }, false)
  if (reg.json?.code === 0) {
    const { execSync } = await import('node:child_process')
    execSync(
      `npx wrangler d1 execute knowledge_platform --local --command "UPDATE users SET status='active' WHERE username='${uname}'" --json`,
      { cwd: process.cwd(), stdio: 'ignore' },
    )
    // d1 execute 会短暂锁住本地 sqlite，等待锁释放
    await new Promise((r) => setTimeout(r, 2000))
    let clogin = null
    for (let i = 0; i < 5; i++) {
      try {
        clogin = await req('POST', '/api/auth/login', { username: uname, password: 'pass12345678' }, false)
        break
      } catch { await new Promise((r) => setTimeout(r, 1500)) }
    }
    check('creator 登录成功', clogin.json?.code === 0, JSON.stringify(clogin.json))
    const stats2 = await req('GET', '/api/dashboard/stats')
    check('creator scope=mine', stats2.json?.data?.scope === 'mine', JSON.stringify(stats2.json?.data?.scope))
    const rg2 = await req('GET', '/api/dashboard/recent-games')
    check('creator 游戏列表 ≤8', (rg2.json?.data?.items ?? []).length <= 8)
  } else {
    console.log(`  （注册接口不可用：${reg.json?.code}，跳过 creator 校验）`)
  }

  console.log(`\n结果：${passed} 通过，${failed} 失败`)
  if (failed) { console.log('失败项：', fails.join(' | ')); process.exit(1) }
}

main().catch((e) => { console.error(e); process.exit(1) })
