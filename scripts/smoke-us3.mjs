import { ADMIN_PASSWORD } from './lib/admin-auth.mjs'
/**
 * US3 接口冒烟（Phase 5）
 * 端到端：mock OpenAI 服务（8788）→ AI 出题沉淀/查重/低置信打标/抽检/CRUD/筛选/50 题上限
 * 前置：wrangler dev @8787，已 bootstrap admin/$ADMIN_PASSWORD
 */
import http from 'node:http'

const BASE = 'http://127.0.0.1:8787'
const MOCK_PORT = 8788
let cookie = ''
let passed = 0
let failed = 0
const cleanupKpIds = []
const cleanupQuestionIds = []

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

/** mock OpenAI：按请求次数返回不同的题组（含好题/重复题/低置信题/坏题） */
let mockCallCount = 0
function startMock() {
  const server = http.createServer((sreq, sres) => {
    let body = ''
    sreq.on('data', (d) => (body += d))
    sreq.on('end', () => {
      mockCallCount++
      const uniq = Date.now() + '-' + mockCallCount
      const questions = [
        {
          type: 'single',
          stem: `冒烟AI好题-${uniq}：3 + 5 = ？`,
          options: [
            { key: 'A', text: '6' },
            { key: 'B', text: '8' },
            { key: 'C', text: '9' },
            { key: 'D', text: '7' },
          ],
          answer: 'B',
          analysis: '3 加 5 等于 8，考查 10 以内加法。',
          difficulty: 1,
          confidence: 0.9,
        },
        {
          type: 'single',
          stem: '人工重复题干-固定值',
          options: [
            { key: 'A', text: 'x' },
            { key: 'B', text: 'y' },
          ],
          answer: 'A',
          analysis: '重复题（题干与人工建的完全一致，应被查重拒绝）',
          difficulty: 2,
          confidence: 0.9,
        },
        {
          type: 'single',
          stem: `冒烟AI低置信题-${uniq}：估算 197 + 204 ≈ ？`,
          options: [
            { key: 'A', text: '400' },
            { key: 'B', text: '401' },
            { key: 'C', text: '390' },
            { key: 'D', text: '410' },
          ],
          answer: 'B',
          analysis: '估算约 400，精确值 401。',
          difficulty: 2,
          confidence: 0.5,
        },
        {
          type: 'single',
          stem: `冒烟AI坏题-${uniq}：答案不在选项内`,
          options: [
            { key: 'A', text: '甲' },
            { key: 'B', text: '乙' },
          ],
          answer: 'C',
          analysis: '坏题',
          difficulty: 2,
          confidence: 0.9,
        },
      ]
      sres.writeHead(200, { 'content-type': 'application/json' })
      sres.end(
        JSON.stringify({
          id: 'mock',
          choices: [{ message: { role: 'assistant', content: JSON.stringify(questions) } }],
          usage: { prompt_tokens: 100, completion_tokens: 200 },
        }),
      )
    })
  })
  return new Promise((resolve) => server.listen(MOCK_PORT, '127.0.0.1', () => resolve(server)))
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

  // mock AI 供应商
  const server = await startMock()
  const prov = await req('POST', '/api/admin/ai/providers', {
    name: '冒烟mock-' + Date.now() % 100000,
    baseUrl: `http://127.0.0.1:${MOCK_PORT}/v1`,
    model: 'mock-model',
    apiKey: 'sk-mock',
  })
  check('创建 mock AI 供应商', prov.json?.code === 0, JSON.stringify(prov.json))
  const provId = prov.json?.data?.id

  try {
    // 准备一个冒烟知识点
    const root = await req('GET', '/api/knowledge/children')
    const mathRoot = root.json.data.nodes.find((n) => n.subject === 'math')
    const grades = await req('GET', `/api/knowledge/children?parentId=${mathRoot.id}`)
    const grade = grades.json.data.nodes[0]
    const kp = await req('POST', '/api/knowledge', {
      subject: 'math',
      grade: grade.grade,
      name: `冒烟题库点-${Date.now() % 100000}`,
      parentId: grade.id,
      summary: '冒烟用知识点：10 以内加法',
    })
    const kpId = kp.json.data.id
    cleanupKpIds.push(kpId)
    check('准备冒烟知识点', !!kpId)

    /* ---------- T038 CRUD ---------- */
    const good = await req('POST', '/api/questions', {
      kpId,
      type: 'single',
      stem: '人工重复题干-固定值',
      options: [
        { key: 'A', text: 'x' },
        { key: 'B', text: 'y' },
      ],
      answer: 'A',
      analysis: '用于验证 AI 查重',
      difficulty: 2,
    })
    check('T038 人工建题', good.json?.code === 0)
    if (good.json?.data?.id) cleanupQuestionIds.push(good.json.data.id)

    const dup = await req('POST', '/api/questions', {
      kpId,
      type: 'single',
      stem: '人工重复题干-固定值',
      options: [
        { key: 'A', text: 'x' },
        { key: 'B', text: 'y' },
      ],
      answer: 'B',
      analysis: '重复',
      difficulty: 2,
    })
    check('T038 同知识点同题干查重 409', dup.status === 409)

    const bad = await req('POST', '/api/questions', {
      kpId,
      type: 'single',
      stem: '坏题：答案不在选项内',
      options: [{ key: 'A', text: '甲' }],
      answer: 'C',
      analysis: 'x',
      difficulty: 2,
    })
    check('T040 结构校验拦截', bad.status === 400)

    const noAnalysis = await req('POST', '/api/questions', {
      kpId,
      type: 'judge',
      stem: '判断题没有解析',
      answer: 'true',
      analysis: '',
      difficulty: 1,
    })
    check('T040 解析非空校验', noAnalysis.status === 400)

    const updated = await req('PUT', `/api/questions/${good.json.data.id}`, { difficulty: 3 })
    check('T038 更新题目', updated.json?.code === 0)

    const list = await req('GET', `/api/questions?kpId=${kpId}&sort=use_count&order=desc`)
    check('T038 列表 + 排序参数', list.json?.data?.items?.length >= 1 && list.json.data.kp?.id === kpId)
    const listFiltered = await req('GET', `/api/questions?kpId=${kpId}&difficulty=3`)
    check('T038 难度筛选', (listFiltered.json?.data?.items ?? []).every((q) => q.difficulty === 3))

    /* ---------- T041/T042 AI 出题沉淀 ---------- */
    const ai = await req('POST', '/api/questions/ai-generate', { kpId, count: 4, difficulty: 2 })
    const d = ai.json?.data ?? {}
    check('T041 AI 出题成功入库 2 道（好题+低置信）', d.generated === 2, JSON.stringify({ generated: d.generated, rejected: d.rejected }))
    check('T041 校验失败被拒 1 道', (d.items ?? []).some((i) => !i.ok && /答案/.test(i.reason ?? '')))
    check('T041 重复题被查重拒绝', (d.items ?? []).some((i) => !i.ok && /重复/.test(i.reason ?? '')))
    const flagged = (d.items ?? []).find((i) => i.ok && i.flagged)
    check('T041 低置信（0.5<0.7）打 review 标', !!flagged)
    const clean = (d.items ?? []).find((i) => i.ok && !i.flagged)
    check('T041 高置信（0.9）不打标', !!clean)
    if (flagged?.id) cleanupQuestionIds.push(flagged.id)
    if (clean?.id) cleanupQuestionIds.push(clean.id)

    // 待抽检标记可见
    const listAll = await req('GET', `/api/questions?kpId=${kpId}&pageSize=100`)
    const flaggedRow = (listAll.json?.data?.items ?? []).find((q) => q.qualityFlag === 'review')
    check('T043 列表带待抽检标记', !!flaggedRow)

    /* ---------- T043 抽检：通过 + 驳回 ---------- */
    if (flaggedRow) {
      const ok1 = await req('POST', '/api/questions/review', { ids: [flaggedRow.id], action: 'approve' })
      check('T043 抽检通过清除标记', ok1.json?.code === 0)
      const after = await req('GET', `/api/questions?kpId=${kpId}&pageSize=100`)
      check('T043 通过后不再带标', !(after.json?.data?.items ?? []).some((q) => q.id === flaggedRow.id && q.qualityFlag === 'review'))
    }

    // 再来一轮拿一道低置信题做驳回
    await req('POST', '/api/questions/ai-generate', { kpId, count: 4, difficulty: 1 })
    const list2 = await req('GET', `/api/questions?kpId=${kpId}&pageSize=100`)
    const toReject = (list2.json?.data?.items ?? []).filter((q) => q.qualityFlag === 'review')
    check('T043 第二轮出题产生新的待抽检题', toReject.length >= 1, `count=${toReject.length}`)
    if (toReject.length) {
      const rej = await req('POST', '/api/questions/review', { ids: [toReject[0].id], action: 'reject' })
      check('T043 驳回删除题目', rej.json?.code === 0)
      const list3 = await req('GET', `/api/questions?kpId=${kpId}&pageSize=100`)
      check('T043 驳回后题目消失', !(list3.json?.data?.items ?? []).some((q) => q.id === toReject[0].id))
    }

    /* ---------- T044 50 题上限 ---------- */
    const kp2 = await req('POST', '/api/knowledge', {
      subject: 'math',
      grade: grade.grade,
      name: `冒烟满库点-${Date.now() % 100000}`,
      parentId: grade.id,
    })
    const kpId2 = kp2.json.data.id
    cleanupKpIds.push(kpId2)
    // 人工建 50 道（人工不受限）
    for (let i = 0; i < 50; i++) {
      const r = await req('POST', '/api/questions', {
        kpId: kpId2,
        type: 'fill',
        stem: `满库测试题 ${i}-${Date.now()}`,
        answer: String(i),
        analysis: '占位',
        difficulty: 1,
      })
      if (r.json?.data?.id) cleanupQuestionIds.push(r.json.data.id)
    }
    const full = await req('POST', '/api/questions/ai-generate', { kpId: kpId2, count: 5, difficulty: 1 })
    check('T044 满库时 AI 出题被拒（capped）', full.json?.data?.capped === true && full.json.data.generated === 0, JSON.stringify(full.json?.data))
    // 人工仍可建
    const manual = await req('POST', '/api/questions', {
      kpId: kpId2,
      type: 'fill',
      stem: `满库后人工新建 ${Date.now()}`,
      answer: '1',
      analysis: '人工不受限',
      difficulty: 1,
    })
    check('T044 满库后人工新建不受限', manual.json?.code === 0)
    if (manual.json?.data?.id) cleanupQuestionIds.push(manual.json.data.id)

    /* ---------- 批量删除 ---------- */
    const bd = await req('POST', '/api/questions/batch-delete', { ids: cleanupQuestionIds.slice(0, 3) })
    check('T038 批量删除', bd.json?.data?.deleted === Math.min(3, cleanupQuestionIds.length), JSON.stringify(bd.json?.data))
  } finally {
    // 清理：删冒烟知识点（级联删题）、删 mock 供应商
    for (const id of cleanupKpIds) await req('DELETE', `/api/knowledge/${id}`)
    if (provId) await req('DELETE', `/api/admin/ai/providers/${provId}`)
    server.close()
    console.log('\n清理完成（冒烟知识点/题目/mock 供应商）')
  }

  console.log(`\n===== US3 冒烟结果：${passed} 通过 / ${failed} 失败 =====`)
  process.exit(failed ? 1 : 0)
}

main().catch((e) => {
  console.error('冒烟脚本异常：', e)
  process.exit(1)
})
