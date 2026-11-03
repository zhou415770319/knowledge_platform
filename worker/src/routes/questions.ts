/**
 * 题库路由（T038、T042、T043）
 * GET /api/questions?kpId= 分页筛选排序；POST/PUT/DELETE、批量删除；
 * POST /ai-generate（AI 出题沉淀）；POST /review（低置信抽检：通过/驳回）
 */
import { Hono } from 'hono'
import type { AppEnv } from '../types'
import { requireAuth } from '../middleware/auth'
import { ok } from '../lib/response'
import { AppError } from '../lib/errors'
import { stemHash } from '../lib/hash'
import { validateQuestion, findDuplicates, QUESTION_TYPES } from '../lib/question-validate'
import { generateQuestions } from '../services/ai-question'
import { bankTotal, KP_BANK_CAP } from '../services/question-bank'

export const questionsRoute = new Hono<AppEnv>()

questionsRoute.use('*', requireAuth)

const nowIso = () => new Date().toISOString()

type User = { id: number; role: 'admin' | 'creator' }

type QRow = {
  id: number
  kp_id: number
  type: string
  stem: string
  stem_hash: string
  options_json: string
  answer: string
  analysis: string
  difficulty: number
  source: string
  use_count: number
  last_used_at: string | null
  quality_flag: string | null
  confidence: number | null
  created_at: string
}

function view(r: QRow) {
  let options: unknown[] = []
  try {
    options = JSON.parse(r.options_json || '[]')
  } catch {
    options = []
  }
  return {
    id: r.id,
    kpId: r.kp_id,
    type: r.type,
    stem: r.stem,
    options,
    answer: r.answer,
    analysis: r.analysis,
    difficulty: r.difficulty,
    source: r.source,
    useCount: r.use_count,
    lastUsedAt: r.last_used_at,
    qualityFlag: r.quality_flag,
    confidence: r.confidence,
    createdAt: r.created_at,
  }
}

async function loadQuestion(env: AppEnv['Bindings'], id: number): Promise<QRow> {
  const row = await env.DB.prepare(`SELECT * FROM questions WHERE id = ?`).bind(id).first<QRow>()
  if (!row) throw new AppError('NOT_FOUND', '题目不存在')
  return row
}

/* ------------------------------ 列表（T038） ------------------------------ */

questionsRoute.get('/', async (c) => {
  const kpId = Number(c.req.query('kpId') || 0)
  if (!kpId) throw new AppError('VALIDATION_ERROR', '缺少 kpId')
  const page = Math.max(1, Number(c.req.query('page') || 1))
  const pageSize = Math.min(100, Math.max(1, Number(c.req.query('pageSize') || 20)))
  const difficulty = Number(c.req.query('difficulty') || 0)
  const source = (c.req.query('source') || '').trim()
  const kw = (c.req.query('kw') || '').trim()
  const sort = c.req.query('sort') === 'use_count' ? 'use_count' : 'id'
  const order = c.req.query('order') === 'asc' ? 'asc' : 'desc'

  const where: string[] = ['kp_id = ?']
  const bind: unknown[] = [kpId]
  if (difficulty >= 1 && difficulty <= 3) {
    where.push('difficulty = ?')
    bind.push(difficulty)
  }
  if (source && ['bank', 'ai', 'import'].includes(source)) {
    where.push('source = ?')
    bind.push(source)
  }
  if (kw) {
    where.push('(stem LIKE ? OR analysis LIKE ?)')
    bind.push(`%${kw}%`, `%${kw}%`)
  }
  const whereSql = where.join(' AND ')

  const total = (await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM questions WHERE ${whereSql}`).bind(...bind).first<{ n: number }>())!.n
  const { results } = await c.env.DB.prepare(
    `SELECT * FROM questions WHERE ${whereSql} ORDER BY ${sort} ${order}, id DESC LIMIT ? OFFSET ?`,
  )
    .bind(...bind, pageSize, (page - 1) * pageSize)
    .all<QRow>()

  const kp = await c.env.DB.prepare(`SELECT id, name, subject, grade, summary FROM knowledge_points WHERE id = ?`)
    .bind(kpId)
    .first<{ id: number; name: string; subject: string; grade: string; summary: string }>()
  if (!kp) throw new AppError('NOT_FOUND', '知识点不存在')

  return ok(c, {
    kp: { id: kp.id, name: kp.name, subject: kp.subject, grade: kp.grade, summary: kp.summary ?? '' },
    bankTotal: total,
    cap: KP_BANK_CAP,
    items: (results ?? []).map(view),
    page,
    pageSize,
  })
})

/* ------------------------------ 增改（T038） ------------------------------ */

type QuestionBody = {
  kpId?: number
  type?: string
  stem?: string
  options?: { key: string; text: string }[]
  answer?: string
  analysis?: string
  difficulty?: number
}

async function normalizeAndValidate(body: QuestionBody): Promise<Required<Pick<QuestionBody, 'type' | 'stem' | 'options' | 'answer' | 'analysis' | 'difficulty'>>> {
  const q = {
    type: String(body.type ?? 'single'),
    stem: String(body.stem ?? ''),
    options: Array.isArray(body.options) ? body.options : [],
    answer: String(body.answer ?? ''),
    analysis: String(body.analysis ?? ''),
    difficulty: Number(body.difficulty ?? 2),
  }
  if (!QUESTION_TYPES.includes(q.type as never)) throw new AppError('VALIDATION_ERROR', `未知题型：${q.type}`)
  const v = validateQuestion(q)
  if (!v.ok) throw new AppError('VALIDATION_ERROR', v.reason)
  // 选项 key 规范化（空 key 自动补 A/B/C…）
  q.options = q.options.map((o, i) => ({ key: (o.key || String.fromCharCode(65 + i)).trim().toUpperCase(), text: String(o.text ?? '').trim() }))
  return q
}

questionsRoute.post('/', async (c) => {
  const user = c.get('user') as User
  const body = (await c.req.json().catch(() => ({}))) as QuestionBody
  const kpId = Number(body.kpId || 0)
  if (!kpId) throw new AppError('VALIDATION_ERROR', '缺少 kpId')
  const kp = await c.env.DB.prepare(`SELECT id FROM knowledge_points WHERE id = ?`).bind(kpId).first()
  if (!kp) throw new AppError('NOT_FOUND', '知识点不存在')

  const q = await normalizeAndValidate(body)
  const hash = stemHash(q.stem)
  const dups = await findDuplicates(c.env, kpId, [hash])
  if (dups.has(hash)) throw new AppError('CONFLICT', '该知识点下已存在相同题干的题目')

  // 人工新建不受 50 题上限约束
  const res = await c.env.DB.prepare(
    `INSERT INTO questions (kp_id, type, stem, stem_hash, options_json, answer, analysis, difficulty, source, use_count, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'bank', 0, ?, ?)`,
  )
    .bind(kpId, q.type, q.stem.trim(), hash, JSON.stringify(q.options), q.answer.trim(), q.analysis.trim(), q.difficulty, user.id, nowIso())
    .run()

  return ok(c, { id: res.meta.last_row_id }, '已创建')
})

questionsRoute.put('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const row = await loadQuestion(c.env, id)
  const body = (await c.req.json().catch(() => ({}))) as QuestionBody

  const q = await normalizeAndValidate({
    type: body.type ?? row.type,
    stem: body.stem ?? row.stem,
    options: body.options ?? (JSON.parse(row.options_json || '[]') as { key: string; text: string }[]),
    answer: body.answer ?? row.answer,
    analysis: body.analysis ?? row.analysis,
    difficulty: body.difficulty ?? row.difficulty,
  })

  // 题干变了才查重
  const hash = stemHash(q.stem)
  if (hash !== row.stem_hash) {
    const dups = await findDuplicates(c.env, row.kp_id, [hash])
    if (dups.has(hash)) throw new AppError('CONFLICT', '该知识点下已存在相同题干的题目')
  }

  await c.env.DB.prepare(
    `UPDATE questions SET type = ?, stem = ?, stem_hash = ?, options_json = ?, answer = ?, analysis = ?, difficulty = ? WHERE id = ?`,
  )
    .bind(q.type, q.stem.trim(), hash, JSON.stringify(q.options), q.answer.trim(), q.analysis.trim(), q.difficulty, id)
    .run()

  return ok(c, { id }, '已保存')
})

/* ------------------------------ 删除（T038） ------------------------------ */

questionsRoute.delete('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const row = await loadQuestion(c.env, id)
  // 已被游戏使用的题目仍可删（游戏引用的是快照，历史不受影响）
  await c.env.DB.prepare(`DELETE FROM questions WHERE id = ?`).bind(id).run()
  return ok(c, { id, freed: row.stem.slice(0, 20) }, '已删除')
})

questionsRoute.post('/batch-delete', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { ids?: number[] }
  const ids = (body.ids ?? []).map(Number).filter((n) => Number.isFinite(n))
  if (!ids.length) throw new AppError('VALIDATION_ERROR', '请先选择题目')
  const marks = Array.from({ length: ids.length }, () => '?').join(',')
  await c.env.DB.prepare(`DELETE FROM questions WHERE id IN (${marks})`).bind(...ids).run()
  return ok(c, { deleted: ids.length }, '已删除')
})

/* ------------------------------ AI 出题（T042） ------------------------------ */

questionsRoute.post('/ai-generate', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { kpId?: number; count?: number; difficulty?: number }
  const kpId = Number(body.kpId || 0)
  if (!kpId) throw new AppError('VALIDATION_ERROR', '缺少 kpId')
  const count = Math.min(10, Math.max(1, Number(body.count || 5)))
  const difficulty = Math.min(3, Math.max(1, Number(body.difficulty || 2)))

  const kp = await c.env.DB.prepare(`SELECT id, name, subject, grade, summary FROM knowledge_points WHERE id = ?`)
    .bind(kpId)
    .first<{ id: number; name: string; subject: string; grade: string; summary: string }>()
  if (!kp) throw new AppError('NOT_FOUND', '知识点不存在')

  const before = await bankTotal(c.env, kpId)
  if (before >= KP_BANK_CAP) {
    return ok(c, { capped: true, bankTotal: before, cap: KP_BANK_CAP, generated: 0, rejected: 0, items: [] },
      `该知识点题库已满 ${KP_BANK_CAP} 题，自动出题已关闭（人工新建不受限）`)
  }

  const result = await generateQuestions(c.env, {
    kpId,
    subject: kp.subject,
    grade: kp.grade,
    kpName: kp.name,
    kpSummary: kp.summary ?? '',
    difficulty,
    count: Math.min(count, KP_BANK_CAP - before),
  })

  return ok(c, { capped: false, bankTotal: await bankTotal(c.env, kpId), cap: KP_BANK_CAP, ...result })
})

/* ------------------------------ 低置信抽检（T043） ------------------------------ */

questionsRoute.post('/review', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { ids?: number[]; action?: 'approve' | 'reject' }
  const ids = (body.ids ?? []).map(Number).filter((n) => Number.isFinite(n))
  const action = body.action
  if (!ids.length) throw new AppError('VALIDATION_ERROR', '请先选择题目')
  if (action !== 'approve' && action !== 'reject') throw new AppError('VALIDATION_ERROR', 'action 必须是 approve 或 reject')

  if (action === 'approve') {
    // 通过：清除待抽检标记，参与抽题
    const marks = Array.from({ length: ids.length }, () => '?').join(',')
    await c.env.DB.prepare(`UPDATE questions SET quality_flag = NULL WHERE id IN (${marks})`).bind(...ids).run()
    return ok(c, { reviewed: ids.length, action }, '抽检通过')
  }

  // 驳回：直接删除（题目未进入抽题池，无历史引用）
  const marks = Array.from({ length: ids.length }, () => '?').join(',')
  await c.env.DB.prepare(`DELETE FROM questions WHERE id IN (${marks}) AND quality_flag = 'review'`).bind(...ids).run()
  return ok(c, { reviewed: ids.length, action }, '已驳回并删除')
})
