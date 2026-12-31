import { ADMIN_PASSWORD } from './lib/admin-auth.mjs'
/**
 * US2 接口冒烟（Phase 4）
 * 覆盖：树懒加载 / 搜索 / 列表 / CRUD / 树校验 / 批量删除级联 / 批量导入 / 投稿审核闭环 / 版本递增
 * 用法：node scripts/smoke-us2.mjs（需 wrangler dev 已在 8787 启动，且已 bootstrap admin/$ADMIN_PASSWORD）
 */
const BASE = 'http://127.0.0.1:8787'
let cookie = ''
let passed = 0
let failed = 0

function check(name, cond, detail = '') {
  if (cond) {
    passed++
    console.log(`  ✅ ${name}`)
  } else {
    failed++
    console.log(`  ❌ ${name}${detail ? ' — ' + detail : ''}`)
  }
}

async function req(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const json = await res.json().catch(() => ({}))
  return { status: res.status, json }
}

async function main() {
  // 登录
  const login = await fetch(BASE + '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: ADMIN_PASSWORD }),
  })
  cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')
  check('管理员登录', login.status === 200)

  /* ---------- T025 版本 ---------- */
  const v1 = await req('GET', '/api/knowledge/version')
  check('T025 版本接口', v1.json?.code === 0 && typeof v1.json.data.version === 'string', JSON.stringify(v1.json))

  /* ---------- T026 树懒加载 ---------- */
  const root = await req('GET', '/api/knowledge/children')
  const mathRoot = (root.json?.data?.nodes ?? []).find((n) => n.name === '数学' || n.subject === 'math')
  check('T026 根层返回学科', !!mathRoot, `nodes=${(root.json?.data?.nodes ?? []).length}`)

  const children = await req('GET', `/api/knowledge/children?parentId=${mathRoot.id}`)
  check('T026 懒加载子级', (children.json?.data?.nodes ?? []).length > 0)
  const gradeNode = (children.json?.data?.nodes ?? [])[0]

  /* ---------- 搜索定位（用库里的真实知识点名） ---------- */
  const listAll = await req('GET', '/api/knowledge/list?pageSize=1&kw=&subject=math')
  const sampleName = (listAll.json?.data?.items ?? [])[0]?.name ?? '数学'
  const search = await req('GET', '/api/knowledge/search?kw=' + encodeURIComponent(sampleName))
  check(
    'T026 搜索返回祖先链',
    (search.json?.data?.hits ?? []).length > 0 && Array.isArray(search.json.data.hits[0].ancestorIds),
    `kw=${sampleName} hits=${(search.json?.data?.hits ?? []).length}`,
  )

  /* ---------- T027 列表 ---------- */
  const list = await req('GET', '/api/knowledge/list?pageSize=5')
  check('T027 分页列表', (list.json?.data?.items ?? []).length > 0 && list.json.data.total > 0)
  const listFiltered = await req('GET', '/api/knowledge/list?subject=math&pageSize=3')
  check('T027 学科筛选', (listFiltered.json?.data?.items ?? []).every((i) => i.subject === 'math'))

  /* ---------- T028 CRUD ---------- */
  const vBefore = v1.json.data.version
  const created = await req('POST', '/api/knowledge', {
    subject: 'math',
    grade: gradeNode.grade || 'g1',
    name: `冒烟知识点-${Date.now() % 100000}`,
    summary: '冒烟测试用',
    parentId: gradeNode.id,
    examples: [{ q: '1+1=?', a: '2' }],
  })
  check('T028 创建', created.json?.code === 0 && created.json.data.id > 0, JSON.stringify(created.json))
  const newId = created.json.data.id

  const vAfterCreate = await req('GET', '/api/knowledge/version')
  check('T025 写操作递增版本', vAfterCreate.json.data.version !== vBefore)

  // 树校验：挂到自身
  const selfParent = await req('PUT', `/api/knowledge/${newId}`, { parentId: newId, name: 'x' })
  check('T028 树校验-禁止挂到自己', selfParent.status === 400)

  const updated = await req('PUT', `/api/knowledge/${newId}`, { name: '冒烟知识点-改名', summary: '改过' })
  check('T028 更新', updated.json?.code === 0)

  // 重复创建同名应冲突
  const dupName = `冒烟重复-${Date.now() % 100000}`
  await req('POST', '/api/knowledge', { subject: 'math', grade: 'g1', name: dupName, parentId: gradeNode.id })
  const dup = await req('POST', '/api/knowledge', { subject: 'math', grade: 'g1', name: dupName, parentId: gradeNode.id })
  check('T028 同级同名去重', dup.status === 409)

  /* ---------- 级联统计与批量删除 ---------- */
  const child = await req('POST', '/api/knowledge', {
    subject: 'math',
    grade: 'g1',
    name: `冒烟子点-${Date.now() % 100000}`,
    parentId: newId,
  })
  check('T028 创建子级', child.json?.code === 0)

  const preview = await req('POST', '/api/knowledge/batch-delete', { ids: [newId], confirm: false })
  check('批量删除预检', preview.json?.data?.needConfirm === true)

  const cascade = await req('POST', '/api/knowledge/cascade-preview', { ids: [newId] })
  check('级联统计（含直接子级）', cascade.json?.data?.kpCount >= 2, JSON.stringify(cascade.json?.data))

  // 移动子树：把 newId 挂到另一个单元下，验证子孙 path/level 重写
  const unitsSearch = await req('GET', `/api/knowledge/children?parentId=${gradeNode.id}`)
  const targetUnit = (unitsSearch.json?.data?.nodes ?? []).find((n) => n.id !== newId && n.hasChildren !== undefined && n.id !== (child.json.data.id))
  const grandChild = await req('POST', '/api/knowledge', { subject: 'math', grade: 'g1', name: `冒烟孙点-${Date.now() % 100000}`, parentId: child.json.data.id })
  if (targetUnit && grandChild.json?.code === 0) {
    const move = await req('PUT', `/api/knowledge/${newId}`, { parentId: targetUnit.id })
    check('T028 移动节点', move.json?.code === 0, JSON.stringify(move.json))
    const movedKids = await req('GET', `/api/knowledge/children?parentId=${newId}`)
    const kids = movedKids.json?.data?.nodes ?? []
    check('T028 移动后子级跟随', kids.length === 1, `kids=${kids.length}`)
    if (kids.length === 1) {
      const gc = await req('GET', `/api/knowledge/children?parentId=${kids[0].id}`)
      check('T028 孙级随子树重写', (gc.json?.data?.nodes ?? []).length === 1, JSON.stringify(gc.json?.data?.nodes?.length))
    }
  }

  const del = await req('POST', '/api/knowledge/batch-delete', { ids: [newId], confirm: true })
  check('批量删除执行', del.json?.code === 0)

  const gone = await req('GET', `/api/knowledge/children?parentId=${gradeNode.id}`)
  check('删除后子级消失', !(gone.json?.data?.nodes ?? []).some((n) => n.name === '冒烟知识点-改名'))

  /* ---------- T032 批量导入 ---------- */
  const files = [
    {
      name: 'smoke.json',
      content: JSON.stringify([
        { subject: 'math', grade: 'g1', name: '冒烟导入点A', parentPath: '冒烟册/冒烟单元', summary: 's', examples: [{ q: 'q', a: 'a' }] },
        { subject: 'math', grade: 'g1', name: '冒烟导入点B', parentPath: '冒烟册/冒烟单元' },
        { subject: 'math', grade: 'g1', name: '', summary: 'bad row' },
      ]),
    },
  ]
  const dry = await req('POST', '/api/knowledge/import', { files, dryRun: true })
  check('T032 导入预检', dry.json?.data?.valid === 2 && dry.json.data.errors.length === 1, JSON.stringify(dry.json?.data))

  const imp = await req('POST', '/api/knowledge/import', { files, dryRun: false })
  check('T032 导入执行', imp.json?.data?.inserted === 2, JSON.stringify(imp.json?.data))

  // 挂载点自动创建：冒烟册 → 冒烟单元 → 点A
  const smokeSearch = await req('GET', '/api/knowledge/search?kw=' + encodeURIComponent('冒烟导入点A'))
  const hit = (smokeSearch.json?.data?.hits ?? [])[0]
  check('T032 parentPath 挂载链创建', !!hit && hit.ancestorIds.length === 4, JSON.stringify(hit))

  // 再导一次 → 冲突跳过
  const imp2 = await req('POST', '/api/knowledge/import', { files, dryRun: false })
  check('T032 重复导入幂等（冲突跳过）', imp2.json?.data?.inserted === 0 && imp2.json.data.skipped === 2, JSON.stringify(imp2.json?.data))

  /* ---------- T036 投稿审核闭环 ---------- */
  const sub = await req('POST', '/api/kp-submissions', {
    subject: 'math',
    grade: 'g1',
    name: `冒烟投稿-${Date.now() % 100000}`,
    summary: '投稿总结',
    examples: [{ q: 'q1', a: 'a1' }],
  })
  check('T036 提交投稿', sub.json?.code === 0, JSON.stringify(sub.json))
  const subId = sub.json.data.id

  const mine = await req('GET', '/api/kp-submissions/mine')
  check('T036 我的投稿', (mine.json?.data?.items ?? []).some((i) => i.id === subId))

  const dupSub = await req('POST', '/api/kp-submissions', {
    subject: 'math',
    grade: 'g1',
    name: (await req('GET', '/api/kp-submissions/mine')).json.data.items.find((i) => i.id === subId).name,
  })
  check('T036 同名待审防重', dupSub.status === 409)

  const adminList = await req('GET', '/api/kp-submissions/admin/list?status=pending')
  check('T036 待审列表', (adminList.json?.data?.items ?? []).some((i) => i.id === subId))

  const review = await req('POST', '/api/kp-submissions/review', {
    decisions: [{ id: subId, action: 'approve', note: '冒烟通过' }],
  })
  check('T036 审核通过并入树', review.json?.data?.results?.[0]?.action === 'approved' && review.json.data.version, JSON.stringify(review.json?.data))

  const mergedKpId = review.json.data.results[0].mergedKpId
  const mergedKp = await req('GET', '/api/knowledge/search?kw=' + encodeURIComponent(adminList.json.data.items.find((i) => i.id === subId).name))
  check('T036 并入后可搜到', (mergedKp.json?.data?.hits ?? []).some((h) => h.id === mergedKpId))

  // 驳回路径
  const sub2 = await req('POST', '/api/kp-submissions', { subject: 'math', grade: 'g1', name: `冒烟驳回-${Date.now() % 100000}` })
  const rej = await req('POST', '/api/kp-submissions/review', { decisions: [{ id: sub2.json.data.id, action: 'reject', note: '内容不足' }] })
  check('T036 驳回带理由', rej.json?.data?.results?.[0]?.action === 'rejected')

  /* ---------- 清理冒烟数据 ---------- */
  // 冒烟册挂在 math/g1 下：通过导入点 A 定位册节点（ancestorIds = [学科, 年级, 册, 单元]），整册删除
  const smokeBookHits = await req('GET', '/api/knowledge/search?kw=' + encodeURIComponent('冒烟导入点A'))
  for (const h of smokeBookHits.json?.data?.hits ?? []) {
    if (h.name === '冒烟导入点A' && h.ancestorIds.length >= 3) {
      await req('POST', '/api/knowledge/batch-delete', { ids: [h.ancestorIds[2]], confirm: true })
      break
    }
  }
  const mine2 = await req('GET', '/api/kp-submissions/mine')
  for (const item of mine2.json?.data?.items ?? []) {
    if (item.name.startsWith('冒烟投稿-') && item.status === 'approved' && item.mergedKpId) {
      await req('DELETE', `/api/knowledge/${item.mergedKpId}`)
    }
  }
  console.log('\n清理冒烟数据完成')

  console.log(`\n===== US2 冒烟结果：${passed} 通过 / ${failed} 失败 =====`)
  process.exit(failed ? 1 : 0)
}

main().catch((e) => {
  console.error('冒烟脚本异常：', e)
  process.exit(1)
})
