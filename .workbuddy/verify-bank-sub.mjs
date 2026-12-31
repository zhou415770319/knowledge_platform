import { ADMIN_PASSWORD } from '../scripts/lib/admin-auth.mjs'
/**
 * 子题库功能端到端验证（0007）
 * 覆盖：新建主库+子库 → 挂为子题库 → 生成游戏拒绝子库 → 主库生成时抽题池并入子库题
 *      → mainOnly 列表 → 解除关联变独立 → 删除有子库的主库被拦截 → 清理
 * 用法：node .workbuddy/verify-bank-sub.mjs（需先 wrangler dev --port 8787 --local）
 */
const B = process.env.BASE_URL || 'http://127.0.0.1:8787'
let cookie = ''
let passed = 0, failed = 0
const t = (name, cond, extra = '') => {
  if (cond) { passed++; console.log(`  ✅ ${name}`) }
  else { failed++; console.log(`  ❌ ${name} ${extra}`) }
}
const api = async (method, path, body) => {
  const r = await fetch(B + path, {
    method,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  const setCookie = r.headers.getSetCookie?.() ?? []
  if (setCookie.length) cookie = setCookie.map((c) => c.split(';')[0]).join('; ')
  let j = null
  try { j = await r.json() } catch { /* ignore */ }
  return { status: r.status, j }
}

const created = { main: 0, sub1: 0, sub2: 0, game: 0 }

async function main() {
  console.log('子题库端到端验证')
  // 登录
  const login = await api('POST', '/api/auth/login', { username: 'admin', password: ADMIN_PASSWORD })
  t('管理员登录', login.status === 200)
  const me = await api('GET', '/api/auth/me')
  t('会话有效', me.status === 200)

  // 1. 新建主题库 + 两个子库（一个带 parentId 直接建，一个后挂）
  const m = await api('POST', '/api/banks', { name: 'RV-子题库-数学主库', subjectCode: 'math', description: 'e2e', masteryThreshold: 0 })
  t('创建主题库', m.status === 200 && m.j?.data?.id > 0, JSON.stringify(m.j).slice(0, 120))
  created.main = m.j.data.id
  const s1 = await api('POST', '/api/banks', { name: 'RV-子题库-一年级上', subjectCode: 'math', parentId: created.main })
  t('创建时直接挂为子题库', s1.status === 200 && s1.j?.data?.id > 0)
  created.sub1 = s1.j.data.id
  const s2 = await api('POST', '/api/banks', { name: 'RV-子题库-一年级下', subjectCode: 'math' })
  t('创建独立题库', s2.status === 200 && s2.j?.data?.id > 0)
  created.sub2 = s2.j.data.id

  // 2. 列表返回层级字段
  const list = await api('GET', '/api/banks?subject=math')
  const all = list.j?.data?.items ?? []
  const mRow = all.find((x) => x.id === created.main)
  const s1Row = all.find((x) => x.id === created.sub1)
  const s2Row = all.find((x) => x.id === created.sub2)
  t('列表含 parentId/parentName', s1Row?.parentId === created.main && s1Row?.parentName === 'RV-子题库-数学主库', JSON.stringify(s1Row).slice(0, 150))
  t('主库 subCount=1', mRow?.subCount === 1)
  t('独立库 parentId=null', s2Row?.parentId == null)

  // 3. mainOnly 只列主题库
  const mainList = await api('GET', '/api/banks?subject=math&mainOnly=1')
  const mainIds = (mainList.j?.data?.items ?? []).map((x) => x.id)
  t('mainOnly 排除子题库', mainIds.includes(created.main) && !mainIds.includes(created.sub1))

  // 4. 学科不一致不能挂
  const badSub = await api('PATCH', `/api/banks/${created.sub2}/parent`, { parentId: created.main })
  // sub2 也是 math，先制造一个别的学科的库测学科校验
  const other = await api('POST', '/api/banks', { name: 'RV-子题库-语文库', subjectCode: 'chinese' })
  const badLink = await api('PATCH', `/api/banks/${other.j.data.id}/parent`, { parentId: created.main })
  t('跨学科不能挂为子题库', badLink.status !== 200 && /同学科/.test(badLink.j?.message || ''))

  // 5. 子题库不能再挂子题库（单层）
  const nested = await api('POST', '/api/banks', { name: 'RV-子题库-嵌套', subjectCode: 'math' })
  const nestedLink = await api('PATCH', `/api/banks/${nested.j.data.id}/parent`, { parentId: created.sub1 })
  t('子题库不能再挂子库（单层）', nestedLink.status !== 200 && /一层/.test(nestedLink.j?.message || ''))
  await api('DELETE', `/api/banks/${nested.j.data.id}`)
  await api('DELETE', `/api/banks/${other.j.data.id}`)

  // 6. 挂 s2 为主库子题库
  const link = await api('PATCH', `/api/banks/${created.sub2}/parent`, { parentId: created.main })
  t('独立库挂为子题库', link.status === 200)

  // 7. 往子库手动加题（主库不加题），生成游戏用主库 → 抽题池应含子库的题
  for (const [bankId, stem] of [[created.sub1, 'RV子库一加法题：1+1=?'], [created.sub2, 'RV子库二减法题：3-1=?']]) {
    const q = await api('POST', `/api/banks/${bankId}/questions`, {
      type: 'single', stem, options: [{ key: 'A', text: '1' }, { key: 'B', text: '2' }], answer: 'B', analysis: 'rv', difficulty: 2,
    })
    t(`子库 ${bankId === created.sub1 ? 's1' : 's2'} 加题`, q.status === 200, JSON.stringify(q.j).slice(0, 150))
  }
  const list2 = await api('GET', '/api/banks?subject=math')
  const mRow2 = (list2.j?.data?.items ?? []).find((x) => x.id === created.main)
  t('主库聚合子库题量 subQuestionCount=2', mRow2?.subQuestionCount === 2 && mRow2?.subCount === 2, JSON.stringify(mRow2).slice(0, 200))

  // 8. 生成游戏：选子题库应被拒
  const tpls = await api('GET', '/api/templates?subject=math')
  const tplItem = (tpls.j?.data?.items ?? []).find((x) => x.questionTypes === null || (x.questionTypes || []).includes('single')) ?? tpls.j?.data?.items?.[0]
  const badGen = await api('POST', '/api/games/create', { bankIds: [created.sub1], templateId: tplItem.id, difficulty: 2, questionCount: 5, playLimit: 1 })
  t('选子题库生成游戏被拒', badGen.status !== 200 && /子题库/.test(badGen.j?.message || ''), JSON.stringify(badGen.j).slice(0, 150))

  // 9. 主库生成游戏：候选池含子库题
  const gen = await api('POST', '/api/games/create', { bankIds: [created.main], templateId: tplItem.id, difficulty: 2, questionCount: 5, playLimit: 1, title: 'RV-子题库-游戏' })
  t('主库生成游戏成功', gen.status === 200 && gen.j?.data?.gameId > 0, JSON.stringify(gen.j).slice(0, 200))
  created.game = gen.j?.data?.gameId || 0
  if (created.game) {
    const detail = await api('GET', `/api/games/${created.game}`)
    t('游戏详情可读', detail.status === 200)
    // 开玩（公开接口）：动态抽题应包含两个子库的题
    const play = await fetch(`${B}/api/play/${gen.j.data.shareCode}?deviceId=rv-bank-sub-dev`)
    const pj = await play.json().catch(() => null)
    const stems = (pj?.data?.questions ?? []).map((q) => q.stem).join('|')
    t('开玩抽题包含子库题目', play.status === 200 && stems.includes('RV子库一加法题') && stems.includes('RV子库二减法题'), `stems=${stems.slice(0, 160)}`)
    t('开玩题目不含答案', !(pj?.data?.questions ?? []).some((q) => 'answer' in q))
  }

  // 10. 删除有子库的主库被拦截
  const delMain = await api('DELETE', `/api/banks/${created.main}`)
  t('删除有子库的主库被拦截', delMain.status !== 200 && /子题库/.test(delMain.j?.message || ''), JSON.stringify(delMain.j).slice(0, 150))

  // 11. 解除关联 → sub2 变独立 → 可单独生成游戏
  const unlink = await api('PATCH', `/api/banks/${created.sub2}/parent`, { parentId: null })
  t('解除关联成功', unlink.status === 200)
  const mainList2 = await api('GET', '/api/banks?subject=math&mainOnly=1')
  const mainIds2 = (mainList2.j?.data?.items ?? []).map((x) => x.id)
  t('解除后子库出现在 mainOnly 列表', mainIds2.includes(created.sub2))
  const genSub = await api('POST', '/api/games/create', { bankIds: [created.sub2], templateId: tplItem.id, difficulty: 2, questionCount: 5, playLimit: 1, title: 'RV-独立后游戏' })
  t('解除后可独立生成游戏', genSub.status === 200, JSON.stringify(genSub.j).slice(0, 200))
  if (genSub.j?.data?.gameId) {
    const g2 = await api('DELETE', `/api/games/${genSub.j.data.gameId}`)
    t('清理独立局游戏', g2.status === 200)
  }

  // 清理
  if (created.game) await api('DELETE', `/api/games/${created.game}`)
  await api('DELETE', `/api/banks/${created.sub1}`)
  await api('DELETE', `/api/banks/${created.sub2}`)
  await api('DELETE', `/api/banks/${created.main}`)
  const list3 = await api('GET', '/api/banks?subject=math')
  const left = (list3.j?.data?.items ?? []).filter((x) => String(x.name).startsWith('RV-子题库'))
  t('测试数据已清理', left.length === 0, JSON.stringify(left.map((x) => x.name)))

  console.log(`\n结果：${passed} 通过 / ${failed} 失败`)
  process.exit(failed ? 1 : 0)
}
main().catch((e) => { console.error('脚本异常:', e); process.exit(1) })
