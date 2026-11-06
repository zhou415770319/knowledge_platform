/**
 * US7 冒烟（模板市场 · GitHub 制）
 *
 * 制度变更：模板不再存 R2 / 站内 pending 审核，改为
 *   GitHub 仓库托管 + 投稿者本人开 PR + 管理员合并上架 + 缓存过期自动同步。
 *
 * 本脚本覆盖「本地可验证」的部分：
 *   - zip 结构与安全校验（缺 manifest / 缺字段 / 入口缺失 / 服务端脚本 / 路径穿越）
 *   - 未绑定 GitHub 时投稿被拦截
 *   - 市场列表（官方模板来自 GitHub 清单）
 *   - /t/ 反代静态服务（入口、子资源、404）
 *   - 规则接口、内置模板 rules_md
 *   - 审核页 PR 列表接口
 *
 * 真实投稿建 PR / 合并上架 需要 GitHub 凭据，由 .workbuddy/e2e-gh-bind.mjs 覆盖。
 */
const BASE = 'http://127.0.0.1:8787'
const { zipSync, strToU8 } = await import('../worker/node_modules/fflate/esm/browser.js')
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
    headers: body instanceof FormData ? (useCookie ? { cookie } : {}) : { 'content-type': 'application/json', ...(useCookie ? { cookie } : {}) },
    body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
  })
  const sc = r.headers.getSetCookie ? r.headers.getSetCookie() : []
  if (sc.length) cookie = sc.map((c) => c.split(';')[0]).join('; ')
  let json = null
  try { json = await r.json() } catch { /* ignore */ }
  return { status: r.status, json }
}

async function upload(zipBytes) {
  const fd = new FormData()
  fd.append('file', new Blob([zipBytes], { type: 'application/zip' }), 'tpl.zip')
  return req('POST', '/api/templates/submit', fd)
}

const makeZip = (files) => zipSync(files)

async function main() {
  await req('POST', '/api/auth/login', { username: 'admin', password: 'admin12345' })

  console.log('== zip 结构与安全校验 ==')
  const okZip = makeZip({
    'manifest.json': strToU8(JSON.stringify({
      name: '冒烟测试模板',
      entry: 'index.html',
      allowed_subjects: ['math'],
      allowed_grades: ['g3'],
      description: 'US7 冒烟上传',
    })),
    'index.html': strToU8('<!doctype html><html><body><h1>smoke tpl</h1></body></html>'),
    'game.js': strToU8('console.log("ok")'),
  })

  const bad1 = await upload(makeZip({ 'index.html': strToU8('<html></html>') }))
  check('缺 manifest.json 被拒绝', bad1.json?.code === 'VALIDATION_ERROR' && /manifest/.test(bad1.json?.message ?? ''), JSON.stringify(bad1.json?.message))

  const bad2 = await upload(makeZip({
    'manifest.json': strToU8(JSON.stringify({ name: 'x', entry: 'index.html' })),
    'index.html': strToU8('<html></html>'),
  }))
  check('manifest 缺 allowed_subjects 被拒绝', /allowed_subjects/.test(bad2.json?.message ?? ''), JSON.stringify(bad2.json?.message))

  const bad3 = await upload(makeZip({
    'manifest.json': strToU8(JSON.stringify({ name: 'x', entry: 'main.html', allowed_subjects: [], allowed_grades: [] })),
    'index.html': strToU8('<html></html>'),
  }))
  check('入口文件不存在被拒绝', /入口/.test(bad3.json?.message ?? ''), JSON.stringify(bad3.json?.message))

  const bad4 = await upload(makeZip({
    'manifest.json': strToU8(JSON.stringify({ name: 'x', entry: 'index.html', allowed_subjects: [], allowed_grades: [] })),
    'index.html': strToU8('<html></html>'),
    'shell.php': strToU8('<?php echo 1;'),
  }))
  check('含服务端脚本被拒绝', /不允许的文件类型/.test(bad4.json?.message ?? ''), JSON.stringify(bad4.json?.message))

  const bad5 = await upload(makeZip({
    'manifest.json': strToU8(JSON.stringify({ name: 'x', entry: 'index.html', allowed_subjects: [], allowed_grades: [] })),
    'index.html': strToU8('<html></html>'),
    '../evil.txt': strToU8('x'),
  }))
  check('路径穿越被拒绝', bad5.json?.code === 'VALIDATION_ERROR', JSON.stringify(bad5.json?.message))

  console.log('== 投稿身份门槛 ==')
  const gh = await req('GET', '/api/auth/github')
  const bound = gh.json?.data?.bound === true
  if (bound) {
    console.log('  · 当前账号已绑定 GitHub，跳过未绑定拦截用例（解绑后重跑可覆盖）')
  } else {
    const up = await upload(okZip)
    check('未绑定 GitHub 时投稿被拦截', up.json?.code === 'GITHUB_NOT_BOUND', JSON.stringify(up.json?.code))
  }

  console.log('== 市场列表（GitHub 清单） ==')
  const market = await req('GET', '/api/templates')
  const items = market.json?.data?.items ?? []
  check('市场列表可访问', market.json?.code === 0 && items.length > 0, `items=${items.length}`)
  const official = items.filter((t) => t.isOfficial || t.is_official)
  check('含 6 个官方模板', official.length >= 6, `official=${official.length}`)
  check('官方模板条目指向 /t/ 反代', items.every((t) => !t.entryPath || t.entryPath.startsWith('/t/')), JSON.stringify(items.map((t) => t.entryPath).slice(0, 3)))

  console.log('== /t/ 反代静态服务 ==')
  const t0 = Date.now()
  const entry = await fetch(`${BASE}/t/quiz-rush/index.html`, { signal: AbortSignal.timeout(45000) })
  const html = entry.status === 200 ? await entry.text() : ''
  check('模板入口可访问', entry.status === 200 && html.length > 500, `${entry.status} len=${html.length} ${Date.now() - t0}ms`)
  check('入口内容为 HTML', /<html|<!doctype/i.test(html.slice(0, 200)), html.slice(0, 60))

  const js = await fetch(`${BASE}/t/shared/protocol.js`, { signal: AbortSignal.timeout(45000) })
  const jsText = js.status === 200 ? await js.text() : ''
  check('公共资源 shared/protocol.js 可访问', js.status === 200 && jsText.length > 100, `${js.status} len=${jsText.length}`)

  const missing = await fetch(`${BASE}/t/quiz-rush/nope.css`, { signal: AbortSignal.timeout(45000) })
  check('不存在的文件 404', missing.status === 404, String(missing.status))

  const unknown = await fetch(`${BASE}/t/u1-nonexistent-code/index.html`, { signal: AbortSignal.timeout(45000) })
  check('未知模板 404', unknown.status === 404, String(unknown.status))

  console.log('== 规则接口 ==')
  const builtinRules = await req('GET', '/api/templates/1/rules')
  const md = builtinRules.json?.data?.rules_md ?? ''
  check('内置模板 rules_md 四节齐全', ['怎么玩', '需要哪些数据', '数据生成规则', '接入方式'].every((s) => md.includes(s)), md.slice(0, 60))

  console.log('== 审核页（PR 列表） ==')
  const prs = await req('GET', '/api/admin/templates/prs')
  check('PR 列表接口可用', prs.json?.code === 0 && Array.isArray(prs.json?.data?.items), JSON.stringify(prs.json?.code ?? prs.json?.message))

  console.log(`\n结果：${passed} 通过，${failed} 失败`)
  if (failed) { console.log('失败项：', fails.join(' | ')); process.exit(1) }
}

main().catch((e) => { console.error(e); process.exit(1) })
