/**
 * 题库路由（题库制改造 P2）
 * 题库为独立实体：题目挂 bank_id，kp_id 仅作归类（可空）。
 * 权限：所有登录用户可查看/使用题库；创建者与管理员可编辑、删除。
 * GET /api/banks                    列表（含题量/归档统计）
 * POST /api/banks                   新建
 * GET /api/banks/:id                详情（含知识点分布统计）
 * PATCH /api/banks/:id              更新基本信息/归档阈值
 * DELETE /api/banks/:id             软删除（status=deleted，已生成游戏用快照不受影响）
 * GET /api/banks/:id/questions      题目分页（含知识点名、当前查看者掌握进度）
 * POST /api/banks/:id/questions     手动加题（kpId 可空）
 * PUT /api/banks/:id/questions/:qid 编辑题目
 * DELETE /api/banks/:id/questions/:qid 删除题目（含错题本联动清理）
 * PATCH /api/banks/:id/questions/:qid/archive 归档/恢复（教师全局归档）
 */
import { Hono } from 'hono'
import type { AppEnv } from '../types'
import { requireAuth } from '../middleware/auth'
import { ok } from '../lib/response'
import { AppError } from '../lib/errors'
import { stemHash } from '../lib/hash'
import { validateQuestion, QUESTION_TYPES } from '../lib/question-validate'
import { generateDraftsForKp, type DraftQuestion } from '../services/ai-question'
import { extractQuestionsFromImages, OCR_MAX_IMAGES, OCR_MAX_IMAGE_BYTES } from '../services/ocr-question'

export const banksRoute = new Hono<AppEnv>()

banksRoute.use('*', requireAuth)

type User = { id: number; role: 'admin' | 'creator' }

const nowIso = () => new Date().toISOString()

type BankRow = {
  id: number
  name: string
  subject_code: string
  grade_code: string
  description: string
  owner_id: number | null
  mastery_threshold: number
  bank_cap: number
  status: string
  created_at: string
  parent_id: number | null
}

async function loadBank(env: AppEnv['Bindings'], id: number): Promise<BankRow> {
  const row = await env.DB.prepare(`SELECT * FROM question_banks WHERE id = ? AND status = 'active'`)
    .bind(id)
    .first<BankRow>()
  if (!row) throw new AppError('NOT_FOUND', '题库不存在')
  return row
}

async function assertBankOwner(c: { env: AppEnv['Bindings']; get: (k: 'user') => User }, bank: BankRow) {
  const user = c.get('user') as User
  if (user.role !== 'admin' && bank.owner_id !== user.id) {
    throw new AppError('FORBIDDEN', '只有题库创建者或管理员可以执行该操作')
  }
}

/** 校验 parentId 可作为主题库：存在、active、本身是主题库、与子题库同学科 */
async function assertCanBeParent(env: AppEnv['Bindings'], parentId: number, childSubjectCode: string): Promise<number> {
  if (!Number.isInteger(parentId) || parentId <= 0) throw new AppError('VALIDATION_ERROR', '上级题库参数不合法')
  const parent = await env.DB.prepare(
    `SELECT id, name, subject_code, parent_id FROM question_banks WHERE id = ? AND status = 'active'`,
  )
    .bind(parentId)
    .first<{ id: number; name: string; subject_code: string; parent_id: number | null }>()
  if (!parent) throw new AppError('NOT_FOUND', '上级题库不存在或已删除')
  if (parent.parent_id != null) throw new AppError('VALIDATION_ERROR', `「${parent.name}」本身是子题库，不能再挂子题库（只支持一层）`)
  if (parent.subject_code !== childSubjectCode) throw new AppError('VALIDATION_ERROR', '子题库必须与主题库同学科')
  return parent.id
}

function bankView(b: BankRow, cnt: number, archived: number, extra?: { parentName?: string | null; subCount?: number; subQuestionCount?: number; subArchivedCount?: number }) {
  return {
    id: b.id,
    name: b.name,
    subjectCode: b.subject_code,
    gradeCode: b.grade_code,
    description: b.description,
    ownerId: b.owner_id,
    ownerName: null as string | null, // 由列表查询补充
    masteryThreshold: b.mastery_threshold,
    bankCap: b.bank_cap,
    questionCount: cnt,
    archivedCount: archived,
    parentId: b.parent_id ?? null,
    parentName: extra?.parentName ?? null,
    subCount: extra?.subCount ?? 0,
    subQuestionCount: extra?.subQuestionCount ?? 0,
    subArchivedCount: extra?.subArchivedCount ?? 0,
    createdAt: b.created_at,
  }
}

/* ------------------------------ 列表 / 新建 ------------------------------ */

banksRoute.get('/', async (c) => {
  const subject = (c.req.query('subject') || '').trim()
  const kw = (c.req.query('kw') || '').trim()
  const mainOnly = c.req.query('mainOnly') === '1' // 生成游戏用：只列主题库/独立题库
  const where: string[] = ["b.status = 'active'"]
  const bind: unknown[] = []
  if (mainOnly) where.push('b.parent_id IS NULL')
  if (subject) {
    where.push('b.subject_code = ?')
    bind.push(subject)
  }
  if (kw) {
    where.push('b.name LIKE ?')
    bind.push(`%${kw}%`)
  }
  const { results } = await c.env.DB.prepare(
    `SELECT b.*, u.display_name AS owner_name, p.name AS parent_name,
            (SELECT COUNT(*) FROM questions q WHERE q.bank_id = b.id) AS question_count,
            (SELECT COUNT(*) FROM questions q WHERE q.bank_id = b.id AND q.archived = 1) AS archived_count,
            (SELECT COUNT(*) FROM question_banks s WHERE s.parent_id = b.id AND s.status = 'active') AS sub_count,
            (SELECT COUNT(*) FROM questions q JOIN question_banks s ON q.bank_id = s.id
              WHERE s.parent_id = b.id AND s.status = 'active') AS sub_question_count,
            (SELECT COUNT(*) FROM questions q JOIN question_banks s ON q.bank_id = s.id
              WHERE s.parent_id = b.id AND s.status = 'active' AND q.archived = 1) AS sub_archived_count
       FROM question_banks b
       LEFT JOIN users u ON u.id = b.owner_id
       LEFT JOIN question_banks p ON p.id = b.parent_id
      WHERE ${where.join(' AND ')}
      ORDER BY b.id DESC`,
  )
    .bind(...bind)
    .all<BankRow & {
      owner_name: string | null; parent_name: string | null
      question_count: number; archived_count: number
      sub_count: number; sub_question_count: number; sub_archived_count: number
    }>()

  const items = (results ?? []).map((r) => ({
    ...bankView(r, r.question_count, r.archived_count, {
      parentName: r.parent_name,
      subCount: r.sub_count,
      subQuestionCount: r.sub_question_count,
      subArchivedCount: r.sub_archived_count,
    }),
    ownerName: r.owner_name,
  }))
  return ok(c, { items })
})

banksRoute.post('/', async (c) => {
  const user = c.get('user') as User
  const body = (await c.req.json().catch(() => ({}))) as {
    name?: string
    subjectCode?: string
    gradeCode?: string
    description?: string
    masteryThreshold?: number
    bankCap?: number
    parentId?: number | null
  }
  const name = String(body.name ?? '').trim()
  const subjectCode = String(body.subjectCode ?? '').trim()
  if (!name || name.length > 60) throw new AppError('VALIDATION_ERROR', '题库名称必填（60 字以内）')
  if (!subjectCode) throw new AppError('VALIDATION_ERROR', '请选择学科')
  const threshold = [0, 3, 5, 10].includes(Number(body.masteryThreshold)) ? Number(body.masteryThreshold) : 3
  const cap = Math.min(5000, Math.max(50, Number(body.bankCap || 500)))

  // 可选：直接挂为某主题库的子题库（校验放最后，避免无谓查询）
  let parentId: number | null = null
  if (body.parentId != null) {
    parentId = await assertCanBeParent(c.env, Number(body.parentId), subjectCode)
  }

  const res = await c.env.DB.prepare(
    `INSERT INTO question_banks (name, subject_code, grade_code, description, owner_id, mastery_threshold, bank_cap, status, parent_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
  )
    .bind(name, subjectCode, String(body.gradeCode ?? '').trim(), String(body.description ?? '').trim().slice(0, 300), user.id, threshold, cap, parentId, nowIso())
    .run()

  return ok(c, { id: res.meta.last_row_id }, parentId ? '子题库已创建' : '题库已创建')
})

/* ------------------------------ 详情 / 更新 / 删除 ------------------------------ */

banksRoute.get('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const bank = await loadBank(c.env, id)

  // 知识点分布（题目归类统计）
  const { results: kpDist } = await c.env.DB.prepare(
    `SELECT q.kp_id AS kpId, kp.name AS kpName, COUNT(*) AS cnt
       FROM questions q
       LEFT JOIN knowledge_points kp ON kp.id = q.kp_id
      WHERE q.bank_id = ? AND q.kp_id IS NOT NULL
      GROUP BY q.kp_id
      ORDER BY cnt DESC`,
  )
    .bind(id)
    .all<{ kpId: number; kpName: string | null; cnt: number }>()
  const unclassified = await c.env.DB.prepare(
    `SELECT COUNT(*) AS n FROM questions WHERE bank_id = ? AND kp_id IS NULL`,
  )
    .bind(id)
    .first<{ n: number }>()

  const total = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM questions WHERE bank_id = ?`).bind(id).first<{ n: number }>()
  const archived = await c.env.DB.prepare(
    `SELECT COUNT(*) AS n FROM questions WHERE bank_id = ? AND archived = 1`,
  )
    .bind(id)
    .first<{ n: number }>()

  const owner = bank.owner_id
    ? await c.env.DB.prepare(`SELECT display_name FROM users WHERE id = ?`).bind(bank.owner_id).first<{ display_name: string }>()
    : null

  // 子题库信息（层级）
  const parentName = bank.parent_id
    ? (await c.env.DB.prepare(`SELECT name FROM question_banks WHERE id = ?`).bind(bank.parent_id).first<{ name: string }>())?.name ?? null
    : null
  const { results: subRows } = await c.env.DB.prepare(
    `SELECT b.id, b.name,
            (SELECT COUNT(*) FROM questions q WHERE q.bank_id = b.id) AS question_count,
            (SELECT COUNT(*) FROM questions q WHERE q.bank_id = b.id AND q.archived = 1) AS archived_count
       FROM question_banks b WHERE b.parent_id = ? AND b.status = 'active' ORDER BY b.id`,
  )
    .bind(id)
    .all<{ id: number; name: string; question_count: number; archived_count: number }>()
  const subBanks = (subRows ?? []).map((s) => ({
    id: s.id, name: s.name, questionCount: s.question_count, archivedCount: s.archived_count,
  }))

  return ok(c, {
    ...bankView(bank, total?.n ?? 0, archived?.n ?? 0, {
      parentName,
      subCount: subBanks.length,
      subQuestionCount: subBanks.reduce((s, x) => s + x.questionCount, 0),
      subArchivedCount: subBanks.reduce((s, x) => s + x.archivedCount, 0),
    }),
    ownerName: owner?.display_name ?? null,
    subBanks,
    kpDistribution: (kpDist ?? []).map((r) => ({ kpId: r.kpId, kpName: r.kpName ?? '未知知识点', count: r.cnt })),
    unclassifiedCount: unclassified?.n ?? 0,
  })
})

banksRoute.patch('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const bank = await loadBank(c.env, id)
  await assertBankOwner(c, bank)

  const body = (await c.req.json().catch(() => ({}))) as {
    name?: string
    description?: string
    gradeCode?: string
    masteryThreshold?: number
    bankCap?: number
  }
  const name = body.name === undefined ? bank.name : String(body.name).trim()
  if (!name || name.length > 60) throw new AppError('VALIDATION_ERROR', '题库名称必填（60 字以内）')
  const threshold =
    body.masteryThreshold === undefined ? bank.mastery_threshold : Number(body.masteryThreshold)
  if (![0, 3, 5, 10].includes(threshold)) throw new AppError('VALIDATION_ERROR', '归档阈值只能是 0/3/5/10')
  const cap = body.bankCap === undefined ? bank.bank_cap : Math.min(5000, Math.max(50, Number(body.bankCap)))

  await c.env.DB.prepare(
    `UPDATE question_banks SET name = ?, description = ?, grade_code = ?, mastery_threshold = ?, bank_cap = ? WHERE id = ?`,
  )
    .bind(name, body.description === undefined ? bank.description : String(body.description).trim().slice(0, 300),
      body.gradeCode === undefined ? bank.grade_code : String(body.gradeCode).trim(), threshold, cap, id)
    .run()

  return ok(c, { id }, '已保存')
})

banksRoute.delete('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const bank = await loadBank(c.env, id)
  await assertBankOwner(c, bank)
  // 有子题库的主库不能删：先解除关联，避免子库悬空
  const subs = await c.env.DB.prepare(
    `SELECT COUNT(*) AS n FROM question_banks WHERE parent_id = ? AND status = 'active'`,
  )
    .bind(id)
    .first<{ n: number }>()
  if ((subs?.n ?? 0) > 0) {
    throw new AppError('VALIDATION_ERROR', `该题库下还有 ${subs!.n} 个子题库，请先解除关联再删除`)
  }
  // 软删除：题目保留在库中（已生成游戏使用快照，不受影响），新游戏不可再选该题库
  await c.env.DB.prepare(`UPDATE question_banks SET status = 'deleted' WHERE id = ?`).bind(id).run()
  return ok(c, { id }, '题库已删除（题目与历史游戏不受影响，新游戏不再可选）')
})

/* ------------------------------ 子题库关联 ------------------------------ */

/**
 * PATCH /api/banks/:id/parent  body: { parentId: number | null }
 * parentId = null：解除关联，子题库变为独立主题库
 * parentId = N：挂为该主题库的子题库（同学科、单层；自身有子库的题库不能再挂）
 */
banksRoute.patch('/:id/parent', async (c) => {
  const id = Number(c.req.param('id'))
  const bank = await loadBank(c.env, id)
  await assertBankOwner(c, bank)
  const body = (await c.req.json().catch(() => ({}))) as { parentId?: number | null }
  const parentId = body.parentId == null ? null : Number(body.parentId)

  if (parentId === null) {
    if (bank.parent_id == null) throw new AppError('VALIDATION_ERROR', '该题库已是独立题库')
    await c.env.DB.prepare(`UPDATE question_banks SET parent_id = NULL WHERE id = ?`).bind(id).run()
    return ok(c, { id, parentId: null }, '已解除关联，该题库变为独立题库')
  }

  if (parentId === id) throw new AppError('VALIDATION_ERROR', '不能把自己设为自己的上级题库')
  // 自身有子库：不允许再挂为别人的子库（保持单层）
  const mySubs = await c.env.DB.prepare(
    `SELECT COUNT(*) AS n FROM question_banks WHERE parent_id = ? AND status = 'active'`,
  )
    .bind(id)
    .first<{ n: number }>()
  if ((mySubs?.n ?? 0) > 0) {
    throw new AppError('VALIDATION_ERROR', `「${bank.name}」下还有 ${mySubs!.n} 个子题库，先解除其子题库才能挂为子题库`)
  }
  const okParent = await assertCanBeParent(c.env, parentId, bank.subject_code)
  await c.env.DB.prepare(`UPDATE question_banks SET parent_id = ? WHERE id = ?`).bind(okParent, id).run()
  return ok(c, { id, parentId: okParent }, '已设为子题库')
})

/* ------------------------------ 题目管理 ------------------------------ */

type QRow = {
  id: number
  bank_id: number
  kp_id: number | null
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
  archived: number
  archived_at: string | null
  created_at: string
  kp_name?: string | null
  my_consecutive?: number | null
  my_archived?: number | null
}

function qView(r: QRow) {
  let options: unknown[] = []
  try {
    options = JSON.parse(r.options_json || '[]')
  } catch {
    options = []
  }
  return {
    id: r.id,
    bankId: r.bank_id,
    kpId: r.kp_id,
    kpName: r.kp_name ?? null,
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
    archived: !!r.archived,
    archivedAt: r.archived_at,
    myConsecutive: r.my_consecutive ?? 0,
    myArchived: !!r.my_archived,
    createdAt: r.created_at,
  }
}

banksRoute.get('/:id/questions', async (c) => {
  const id = Number(c.req.param('id'))
  await loadBank(c.env, id)
  const user = c.get('user') as User
  const playerKey = `u:${user.id}`

  const page = Math.max(1, Number(c.req.query('page') || 1))
  const pageSize = Math.min(100, Math.max(1, Number(c.req.query('pageSize') || 20)))
  const kpId = Number(c.req.query('kpId') || 0)
  const difficulty = Number(c.req.query('difficulty') || 0)
  const source = (c.req.query('source') || '').trim()
  const kw = (c.req.query('kw') || '').trim()
  const archived = c.req.query('archived') // ''=全部 '0'=未归档 '1'=已归档

  const where: string[] = ['q.bank_id = ?']
  const bind: unknown[] = [id]
  if (kpId) {
    where.push('q.kp_id = ?')
    bind.push(kpId)
  }
  if (difficulty >= 1 && difficulty <= 3) {
    where.push('q.difficulty = ?')
    bind.push(difficulty)
  }
  if (source && ['bank', 'ai', 'import', 'ocr'].includes(source)) {
    where.push('q.source = ?')
    bind.push(source)
  }
  if (kw) {
    where.push('(q.stem LIKE ? OR q.analysis LIKE ?)')
    bind.push(`%${kw}%`, `%${kw}%`)
  }
  if (archived === '0' || archived === '1') {
    where.push('q.archived = ?')
    bind.push(Number(archived))
  }
  const whereSql = where.join(' AND ')

  const total = (await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM questions q WHERE ${whereSql}`).bind(...bind).first<{ n: number }>())!.n
  const { results } = await c.env.DB.prepare(
    `SELECT q.*, kp.name AS kp_name, m.consecutive_correct AS my_consecutive, m.archived AS my_archived
       FROM questions q
       LEFT JOIN knowledge_points kp ON kp.id = q.kp_id
       LEFT JOIN question_mastery m ON m.question_id = q.id AND m.player_key = ?
      WHERE ${whereSql}
      ORDER BY q.archived ASC, q.id DESC
      LIMIT ? OFFSET ?`,
  )
    .bind(playerKey, ...bind, pageSize, (page - 1) * pageSize)
    .all<QRow>()

  return ok(c, { items: (results ?? []).map(qView), page, pageSize, total })
})

type QuestionBody = {
  kpId?: number | null
  type?: string
  stem?: string
  options?: { key: string; text: string }[]
  answer?: string
  analysis?: string
  difficulty?: number
}

async function normalizeAndValidate(body: QuestionBody) {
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
  q.options = q.options.map((o, i) => ({ key: (o.key || String.fromCharCode(65 + i)).trim().toUpperCase(), text: String(o.text ?? '').trim() }))
  return q
}

/** 题库内题干查重 */
async function dupInBank(env: AppEnv['Bindings'], bankId: number, hash: string, excludeId = 0): Promise<boolean> {
  const row = await env.DB.prepare(
    `SELECT id FROM questions WHERE bank_id = ? AND stem_hash = ? AND id != ? LIMIT 1`,
  )
    .bind(bankId, hash, excludeId)
    .first()
  return !!row
}

async function assertKpExists(env: AppEnv['Bindings'], kpId: number | null | undefined): Promise<number | null> {
  if (!kpId) return null
  const row = await env.DB.prepare(`SELECT id FROM knowledge_points WHERE id = ?`).bind(kpId).first()
  if (!row) throw new AppError('NOT_FOUND', '知识点不存在')
  return kpId
}

banksRoute.post('/:id/questions', async (c) => {
  const id = Number(c.req.param('id'))
  const bank = await loadBank(c.env, id)
  const user = c.get('user') as User
  const body = (await c.req.json().catch(() => ({}))) as QuestionBody

  const q = await normalizeAndValidate(body)
  const kpId = await assertKpExists(c.env, body.kpId ? Number(body.kpId) : null)
  const hash = stemHash(q.stem)
  if (await dupInBank(c.env, id, hash)) throw new AppError('CONFLICT', '该题库下已存在相同题干的题目')

  const cnt = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM questions WHERE bank_id = ?`).bind(id).first<{ n: number }>()
  if ((cnt?.n ?? 0) >= bank.bank_cap) throw new AppError('VALIDATION_ERROR', `题库已达上限 ${bank.bank_cap} 题`)

  const res = await c.env.DB.prepare(
    `INSERT INTO questions (bank_id, kp_id, type, stem, stem_hash, options_json, answer, analysis, difficulty, source, use_count, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'bank', 0, ?, ?)`,
  )
    .bind(id, kpId, q.type, q.stem.trim(), hash, JSON.stringify(q.options), q.answer.trim(), q.analysis.trim(), q.difficulty, user.id, nowIso())
    .run()

  return ok(c, { id: res.meta.last_row_id }, '题目已加入题库')
})

async function loadBankQuestion(env: AppEnv['Bindings'], bankId: number, qid: number): Promise<QRow> {
  const row = await env.DB.prepare(`SELECT * FROM questions WHERE id = ? AND bank_id = ?`)
    .bind(qid, bankId)
    .first<QRow>()
  if (!row) throw new AppError('NOT_FOUND', '题目不存在')
  return row
}

banksRoute.put('/:id/questions/:qid', async (c) => {
  const id = Number(c.req.param('id'))
  const bank = await loadBank(c.env, id)
  await assertBankOwner(c, bank)
  const qid = Number(c.req.param('qid'))
  const row = await loadBankQuestion(c.env, id, qid)
  const body = (await c.req.json().catch(() => ({}))) as QuestionBody

  const q = await normalizeAndValidate({
    type: body.type ?? row.type,
    stem: body.stem ?? row.stem,
    options: body.options ?? (JSON.parse(row.options_json || '[]') as { key: string; text: string }[]),
    answer: body.answer ?? row.answer,
    analysis: body.analysis ?? row.analysis,
    difficulty: body.difficulty ?? row.difficulty,
  })
  const kpId = body.kpId === undefined ? row.kp_id : await assertKpExists(c.env, body.kpId ? Number(body.kpId) : null)

  const hash = stemHash(q.stem)
  if (hash !== row.stem_hash && (await dupInBank(c.env, id, hash, qid))) {
    throw new AppError('CONFLICT', '该题库下已存在相同题干的题目')
  }

  await c.env.DB.prepare(
    `UPDATE questions SET kp_id = ?, type = ?, stem = ?, stem_hash = ?, options_json = ?, answer = ?, analysis = ?, difficulty = ? WHERE id = ?`,
  )
    .bind(kpId, q.type, q.stem.trim(), hash, JSON.stringify(q.options), q.answer.trim(), q.analysis.trim(), q.difficulty, qid)
    .run()

  return ok(c, { id: qid }, '已保存')
})

banksRoute.delete('/:id/questions/:qid', async (c) => {
  const id = Number(c.req.param('id'))
  const bank = await loadBank(c.env, id)
  await assertBankOwner(c, bank)
  const qid = Number(c.req.param('qid'))
  await loadBankQuestion(c.env, id, qid)
  // 已被游戏使用的题目仍可删（游戏引用的是快照）；错题本联动清理
  await c.env.DB.prepare(`DELETE FROM questions WHERE id = ?`).bind(qid).run()
  await c.env.DB.prepare(`DELETE FROM wrong_book WHERE question_id = ?`).bind(qid).run()
  await c.env.DB.prepare(`DELETE FROM question_mastery WHERE question_id = ?`).bind(qid).run()
  return ok(c, { id: qid }, '已删除')
})

/** 教师全局归档 / 恢复（区别于按玩家的自动归档） */
banksRoute.patch('/:id/questions/:qid/archive', async (c) => {
  const id = Number(c.req.param('id'))
  const bank = await loadBank(c.env, id)
  await assertBankOwner(c, bank)
  const qid = Number(c.req.param('qid'))
  const body = (await c.req.json().catch(() => ({}))) as { archived?: boolean }
  const archived = body.archived === false ? 0 : 1
  await c.env.DB.prepare(`UPDATE questions SET archived = ?, archived_at = ? WHERE id = ? AND bank_id = ?`)
    .bind(archived, archived ? nowIso() : null, qid, id)
    .run()
  return ok(c, { id: qid, archived: !!archived }, archived ? '已归档（新游戏不再抽到）' : '已恢复')
})

/* ------------------------------ 从知识点生成草稿（P3） ------------------------------ */

/**
 * POST /api/banks/:id/generate-draft
 * body: { kpIds: number[], count, difficulty }
 * 按知识点逐个调 AI 生成"草稿"（不落库），返回候选 + 淘汰原因，前端校对后确认入库。
 */
banksRoute.post('/:id/generate-draft', async (c) => {
  const id = Number(c.req.param('id'))
  const bank = await loadBank(c.env, id)
  const body = (await c.req.json().catch(() => ({}))) as { kpIds?: number[]; count?: number; difficulty?: number }

  const kpIds = [...new Set((body.kpIds ?? []).map(Number).filter((n) => Number.isFinite(n)))]
  if (!kpIds.length) throw new AppError('VALIDATION_ERROR', '请先选择知识点')
  if (kpIds.length > 10) throw new AppError('VALIDATION_ERROR', '单次最多选择 10 个知识点')
  const count = Math.min(20, Math.max(1, Number(body.count || 5)))
  const difficulty = Math.min(3, Math.max(1, Number(body.difficulty || 2)))

  const cnt = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM questions WHERE bank_id = ?`).bind(id).first<{ n: number }>()
  const remaining = bank.bank_cap - (cnt?.n ?? 0)
  if (remaining <= 0) throw new AppError('VALIDATION_ERROR', `题库已达上限 ${bank.bank_cap} 题`)

  const perKp = Math.min(10, Math.max(1, Math.ceil(Math.min(count, remaining) / kpIds.length)))
  const batchSeen: string[] = []
  const drafts: (DraftQuestion & { kpId: number; kpName: string })[] = []
  const rejected: { stem: string; reason: string; kpName: string }[] = []

  for (const kpId of kpIds) {
    const kp = await c.env.DB.prepare(`SELECT id, name, subject, grade, summary FROM knowledge_points WHERE id = ?`)
      .bind(kpId)
      .first<{ id: number; name: string; subject: string; grade: string; summary: string }>()
    if (!kp) {
      rejected.push({ stem: '', reason: `知识点 #${kpId} 不存在`, kpName: `#${kpId}` })
      continue
    }
    try {
      const r = await generateDraftsForKp(c.env, {
        bankId: id,
        subject: kp.subject,
        grade: kp.grade,
        kpName: kp.name,
        kpSummary: kp.summary ?? '',
        difficulty,
        count: Math.min(perKp, remaining - drafts.length),
        avoidHashes: batchSeen,
      })
      for (const d of r.drafts) {
        batchSeen.push(stemHash(d.stem))
        drafts.push({ ...d, kpId: kp.id, kpName: kp.name })
        if (drafts.length >= Math.min(count, remaining)) break
      }
      for (const rj of r.rejected) rejected.push({ ...rj, kpName: kp.name })
    } catch (e) {
      rejected.push({ stem: '', reason: e instanceof Error ? e.message : 'AI 调用失败', kpName: kp.name })
    }
    if (drafts.length >= Math.min(count, remaining)) break
  }

  return ok(c, {
    drafts: drafts.map((d) => ({
      kpId: d.kpId, kpName: d.kpName, type: d.type, stem: d.stem, options: d.options,
      answer: d.answer, analysis: d.analysis, difficulty: Math.min(3, Math.max(1, Math.round(d.difficulty))),
      confidence: Math.round(d.confidence * 100) / 100, flagged: d.confidence < 0.7,
    })),
    rejected,
    requested: count,
  })
})

/**
 * POST /api/banks/:id/ocr-draft
 * body: { images: string[] }  — data URL 数组（拍照或 PDF 转图）
 * 多模态 AI 识别试卷题目 → 草稿（不落库），前端校对后 confirm-draft 入库。
 * 图片直传 AI，不落 R2、不持久化。
 */
banksRoute.post('/:id/ocr-draft', async (c) => {
  const id = Number(c.req.param('id'))
  const bank = await loadBank(c.env, id)
  const body = (await c.req.json().catch(() => ({}))) as { images?: string[] }

  const images = (body.images ?? []).filter((s) => /^data:image\/(png|jpe?g|webp);base64,/.test(s))
  if (!images.length) throw new AppError('VALIDATION_ERROR', '请先上传试卷照片或 PDF')
  if (images.length > OCR_MAX_IMAGES) throw new AppError('VALIDATION_ERROR', `一次最多 ${OCR_MAX_IMAGES} 张图片，请分批识别`)
  for (const img of images) {
    if (img.length > OCR_MAX_IMAGE_BYTES) throw new AppError('VALIDATION_ERROR', '单张图片过大（>3MB），请压缩后再试')
  }

  const cnt = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM questions WHERE bank_id = ?`).bind(id).first<{ n: number }>()
  if ((cnt?.n ?? 0) >= bank.bank_cap) throw new AppError('VALIDATION_ERROR', `题库已达上限 ${bank.bank_cap} 题`)

  const r = await extractQuestionsFromImages(c.env, images, { bankId: id, subject: bank.subject_code, grade: bank.grade_code || undefined })
  return ok(c, {
    drafts: r.drafts.map((d) => ({
      kpId: null, kpName: d.topic || '未归类', type: d.type, stem: d.stem, options: d.options,
      answer: d.answer, analysis: d.analysis,
      difficulty: Math.min(3, Math.max(1, Math.round(d.difficulty))),
      confidence: Math.round(d.confidence * 100) / 100, flagged: d.confidence < 0.7, topic: d.topic,
    })),
    rejected: r.rejected,
    rawCount: r.rawCount,
  })
})

/**
 * POST /api/banks/:id/confirm-draft
 * body: { items: [{kpId?, type, stem, options, answer, analysis, difficulty, confidence?, source?}] }
 * 校对后的草稿入库（source 默认 ai；拍照/PDF 识别为 ocr；confidence<0.7 打 quality_flag=review）
 */
banksRoute.post('/:id/confirm-draft', async (c) => {
  const id = Number(c.req.param('id'))
  const bank = await loadBank(c.env, id)
  const body = (await c.req.json().catch(() => ({}))) as {
    items?: (QuestionBody & { confidence?: number; source?: string })[]
  }
  const items = body.items ?? []
  if (!items.length) throw new AppError('VALIDATION_ERROR', '没有要入库的草稿')

  const cnt = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM questions WHERE bank_id = ?`).bind(id).first<{ n: number }>()
  let inserted = 0
  const now = nowIso()

  for (const item of items) {
    if (inserted + (cnt?.n ?? 0) >= bank.bank_cap) break
    const q = await normalizeAndValidate(item)
    const kpId = await assertKpExists(c.env, item.kpId ? Number(item.kpId) : null)
    const hash = stemHash(q.stem)
    if (await dupInBank(c.env, id, hash)) continue // 批次内或与库内重复：跳过
    const confidence = Math.min(1, Math.max(0, Number(item.confidence ?? 1)))
    const source = item.source === 'ocr' ? 'ocr' : 'ai'
    await c.env.DB.prepare(
      `INSERT INTO questions (bank_id, kp_id, type, stem, stem_hash, options_json, answer, analysis, difficulty, source, use_count, quality_flag, confidence, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
    )
      .bind(id, kpId, q.type, q.stem.trim(), hash, JSON.stringify(q.options), q.answer.trim(), q.analysis.trim(), q.difficulty,
        source, confidence < 0.7 ? 'review' : null, confidence, now)
      .run()
    inserted++
  }

  return ok(c, { inserted, skipped: items.length - inserted }, `已入库 ${inserted} 题`)
})
