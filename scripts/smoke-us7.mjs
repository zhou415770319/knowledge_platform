/**
 * US7 冒烟（T074–T079）：模板上传校验、审核上架、R2 路由、规则页、市场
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

function makeZip(files) {
  return zipSync(files)
}

async function main() {
  await req('POST', '/api/auth/login', { username: 'admin', password: 'admin12345' })

  console.log('== 上传校验 ==')
  // 合规包
  const okZip = makeZip({
    'manifest.json': strToU8(JSON.stringify({
      name: '冒烟测试模板', entry: 'index.html',
      allowed_subjects: ['math'], allowed_grades: ['g3'],
      description: 'US7 冒烟上传',
    })),
    'index.html': strToU8('<!doctype html><html><body><h1>smoke tpl</h1><script src="game.js"></script></body></html>'),
    'game.js': strToU8('console.log("ok")'),
    'assets/logo.svg': strToU8('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
  })
  const up = await upload(okZip)
  check('合规 zip 上传成功 → pending', up.json?.code === 0 && up.json?.data?.status === 'pending', JSON.stringify(up.json))
  const tplCode = up.json?.data?.code
  const tplId = up.json?.data?.id

  // 缺 manifest
  const bad1 = await upload(makeZip({ 'index.html': strToU8('<html></html>') }))
  check('缺 manifest.json 被拒绝', bad1.json?.code === 'VALIDATION_ERROR' && /manifest/.test(bad1.json?.message ?? ''), JSON.stringify(bad1.json?.message))

  // manifest 缺字段
  const bad2 = await upload(makeZip({
    'manifest.json': strToU8(JSON.stringify({ name: 'x', entry: 'index.html' })),
    'index.html': strToU8('<html></html>'),
  }))
  check('manifest 缺 allowed_subjects 被拒绝', /allowed_subjects/.test(bad2.json?.message ?? ''), JSON.stringify(bad2.json?.message))

  // 入口不存在
  const bad3 = await upload(makeZip({
    'manifest.json': strToU8(JSON.stringify({ name: 'x', entry: 'main.html', allowed_subjects: [], allowed_grades: [] })),
    'index.html': strToU8('<html></html>'),
  }))
  check('入口文件不存在被拒绝', /入口/.test(bad3.json?.message ?? ''), JSON.stringify(bad3.json?.message))

  // 服务端脚本
  const bad4 = await upload(makeZip({
    'manifest.json': strToU8(JSON.stringify({ name: 'x', entry: 'index.html', allowed_subjects: [], allowed_grades: [] })),
    'index.html': strToU8('<html></html>'),
    'shell.php': strToU8('<?php echo 1;'),
  }))
  check('含服务端脚本被拒绝', /不允许的文件类型/.test(bad4.json?.message ?? ''), JSON.stringify(bad4.json?.message))

  // 路径穿越
  const bad5 = await upload(makeZip({
    'manifest.json': strToU8(JSON.stringify({ name: 'x', entry: 'index.html', allowed_subjects: [], allowed_grades: [] })),
    'index.html': strToU8('<html></html>'),
    '../evil.txt': strToU8('x'),
  }))
  check('路径穿越被拒绝', bad5.json?.code === 'VALIDATION_ERROR', JSON.stringify(bad5.json?.message))

  console.log('== 审核上架 ==')
  const pending = await req('GET', '/api/admin/templates?status=pending')
  check('待审列表包含新模板', (pending.json?.data?.items ?? []).some((t) => t.code === tplCode))
  const approve = await req('POST', `/api/admin/templates/${tplId}/review`, { approve: true })
  check('审核通过 → published', approve.json?.data?.status === 'published', JSON.stringify(approve.json))

  const market = await req('GET', '/api/templates')
  check('上架后出现在市场列表', (market.json?.data?.items ?? []).some((t) => t.code === tplCode))

  console.log('== R2 路由 ==')
  const entry = await fetch(`${BASE}/t/${tplCode}/index.html`)
  check('入口文件可访问', entry.status === 200 && (await entry.text()).includes('smoke tpl'), String(entry.status))
  const js = await fetch(`${BASE}/t/${tplCode}/game.js`)
  check('子资源可访问且 content-type 正确', js.status === 200 && (js.headers.get('content-type') || '').includes('javascript'), js.headers.get('content-type') ?? '')
  const missing = await fetch(`${BASE}/t/${tplCode}/nope.css`)
  check('不存在的文件 404', missing.status === 404)
  const unpublished = await fetch(`${BASE}/t/u1-nonexistent-code/index.html`)
  check('未知模板 404', unpublished.status === 404, `${unpublished.status} ${(await unpublished.text()).slice(0, 40)}`)

  console.log('== 规则页 ==')
  const rules = await req('GET', `/api/templates/${tplId}/rules`)
  check('规则接口返回', rules.json?.code === 0 && rules.json?.data?.name === '冒烟测试模板')
  const builtinRules = await req('GET', '/api/templates/1/rules')
  const md = builtinRules.json?.data?.rules_md ?? ''
  check('内置模板 rules_md 四节齐全', ['怎么玩', '需要哪些数据', '数据生成规则', '接入方式'].every((s) => md.includes(s)), md.slice(0, 60))

  console.log('== 我的提交 ==')
  const mine = await req('GET', '/api/templates/mine/list')
  check('mine 列表含已上传模板', (mine.json?.data?.items ?? []).some((t) => t.code === tplCode))

  console.log(`\n结果：${passed} 通过，${failed} 失败`)
  if (failed) { console.log('失败项：', fails.join(' | ')); process.exit(1) }
}

main().catch((e) => { console.error(e); process.exit(1) })
