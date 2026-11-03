/**
 * 知识点投稿与审核（T036）
 * - creator 提交 → pending → 管理员通过（并入知识点树）/ 驳回（带理由）
 * - 支持批量审核；通过时挂到 parentKpId 下（未指定则挂到对应学科的年级节点）
 */
import { Hono } from 'hono'
import type { AppEnv } from '../types'
import { requireAuth, requireRole } from '../middleware/auth'
import { ok } from '../lib/response'
import { AppError } from '../lib/errors'
import { resolveDictLabel } from '../lib/dict-label'

export const kpSubmissionsRoute = new Hono<AppEnv>()

kpSubmissionsRoute.use('*', requireAuth)

const nowIso = () => new Date().toISOString()

type User = { id: number; role: 'admin' | 'creator' }

type SubRow = {
  id: number
  subject: string
  grade: string
  name: string
  parent_kp_id: number | null
  summary: string
  examples_json: string
  submitter_id: number
  status: string
  review_note: string | null
  merged_kp_id: number | null
  reviewed_by: number | null
  created_at: string
  reviewed_at: string | null
}

function view(r: SubRow, submitterName?: string) {
  let examples: unknown[] = []
  try {
    examples = JSON.parse(r.examples_json || '[]')
  } catch {
    examples = []
  }
  return {
    id: r.id,
    subject: r.subject,
    grade: r.grade,
    name: r.name,
    parentKpId: r.parent_kp_id,
    summary: r.summary,
    examples,
    submitterId: r.submitter_id,
    submitterName: submitterName ?? '',
    status: r.status,
    reviewNote: r.review_note,
    mergedKpId: r.merged_kp_id,
    createdAt: r.created_at,
    reviewedAt: r.reviewed_at,
  }
}

/* ------------------------------ 提交（creator/admin） ------------------------------ */

kpSubmissionsRoute.post('/', async (c) => {
  const user = c.get('user') as User
  const body = (await c.req.json().catch(() => ({}))) as {
    subject?: string
    grade?: string
    name?: string
    parentKpId?: number | null
    summary?: string
    examples?: { q: string; a: string }[]
  }

  const subject = (body.subject || '').trim()
  const grade = (body.grade || '').trim()
  const name = (body.name || '').trim()
  if (!subject) throw new AppError('VALIDATION_ERROR', '请选择学科')
  if (!grade) throw new AppError('VALIDATION_ERROR', '请选择年级')
  if (!name) throw new AppError('VALIDATION_ERROR', '请填写知识点名称')

  if (body.parentKpId) {
    const parent = await c.env.DB.prepare(`SELECT id FROM knowledge_points WHERE id = ?`).bind(body.parentKpId).first()
    if (!parent) throw new AppError('NOT_FOUND', '目标上级知识点不存在')
  }

  const examples = Array.isArray(body.examples)
    ? body.examples
        .map((e) => ({ q: String(e?.q ?? '').trim(), a: String(e?.a ?? '').trim() }))
        .filter((e) => e.q)
        .slice(0, 20)
    : []

  // 防重复：同名待审投稿不重复收
  const dup = await c.env.DB.prepare(
    `SELECT id FROM kp_submissions WHERE name = ? AND subject = ? AND grade = ? AND status = 'pending'`,
  )
    .bind(name, subject, grade)
    .first()
  if (dup) throw new AppError('CONFLICT', '已有同名待审投稿，请等待管理员审核')

  const res = await c.env.DB.prepare(
    `INSERT INTO kp_submissions (subject, grade, name, parent_kp_id, summary, examples_json, submitter_id, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
  )
    .bind(subject, grade, name, body.parentKpId ?? null, (body.summary || '').trim(), JSON.stringify(examples), user.id, nowIso())
    .run()

  return ok(c, { id: res.meta.last_row_id }, '已提交，等待管理员审核')
})

/** 我的投稿 */
kpSubmissionsRoute.get('/mine', async (c) => {
  const user = c.get('user') as User
  const { results } = await c.env.DB.prepare(
    `SELECT * FROM kp_submissions WHERE submitter_id = ? ORDER BY id DESC LIMIT 100`,
  )
    .bind(user.id)
    .all<SubRow>()
  return ok(c, { items: (results ?? []).map((r) => view(r)) })
})

/* ------------------------------ 审核（admin） ------------------------------ */

kpSubmissionsRoute.use('/review*', requireRole('admin'))
kpSubmissionsRoute.use('/admin*', requireRole('admin'))

/** 待审列表（管理员，全量） */
kpSubmissionsRoute.get('/admin/list', async (c) => {
  const status = (c.req.query('status') || '').trim()
  const where = status ? 'WHERE s.status = ?' : ''
  const bind = status ? [status] : []
  const { results } = await c.env.DB.prepare(
    `SELECT s.*, u.display_name AS submitter_name
       FROM kp_submissions s LEFT JOIN users u ON u.id = s.submitter_id
       ${where} ORDER BY s.id DESC LIMIT 200`,
  )
    .bind(...bind)
    .all<SubRow & { submitter_name: string | null }>()

  // 命中已有同名知识点的提示（审核时参考）
  const { results: existing } = await c.env.DB.prepare(
    `SELECT id, subject, grade, name FROM knowledge_points WHERE level >= 3`,
  ).all<{ id: number; subject: string; grade: string; name: string }>()
  const existingSet = new Set((existing ?? []).map((e) => `${e.subject}|${e.grade}|${e.name}`))

  const items = (results ?? []).map((r) => ({
    ...view(r, r.submitter_name ?? ''),
    duplicateOfExisting: existingSet.has(`${r.subject}|${r.grade}|${r.name}`),
  }))
  return ok(c, { items })
})

/** 审核通过：并入知识点树 */
async function mergeSubmission(env: AppEnv['Bindings'], row: SubRow, reviewerId: number): Promise<number> {
  // 已有同名知识点 → 直接标记合并到它
  const existing = await env.DB.prepare(
    `SELECT id FROM knowledge_points WHERE subject = ? AND grade = ? AND name = ? AND level >= 3 LIMIT 1`,
  )
    .bind(row.subject, row.grade, row.name)
    .first<{ id: number }>()
  if (existing) return existing.id

  let parentId = row.parent_kp_id ?? null
  let level: number
  let path: string

  if (parentId) {
    const parent = await env.DB.prepare(`SELECT id, level, path FROM knowledge_points WHERE id = ?`).bind(parentId).first<{ id: number; level: number; path: string }>()
    if (!parent) {
      parentId = null
      level = 3
      path = ''
    } else {
      level = parent.level + 1
      path = `${parent.path}/${parent.id}`.replace(/^\//, '')
    }
  } else {
    // 挂到「学科 → 年级」下（按字典标签命名，兼容 code 查找），找不到就建
    const subjLabel = await resolveDictLabel(env, 'subject', row.subject)
    const gradeLabel = await resolveDictLabel(env, 'grade', row.grade)

    const subjectNode = await env.DB.prepare(`SELECT id FROM knowledge_points WHERE level = 1 AND name IN (?, ?) LIMIT 1`)
      .bind(subjLabel, row.subject)
      .first<{ id: number }>()
    if (!subjectNode) {
      const s = await env.DB.prepare(
        `INSERT INTO knowledge_points (subject, grade, name, level, path, source, created_at, updated_at) VALUES (?, '', ?, 1, '', 'manual', ?, ?)`,
      )
        .bind(row.subject, subjLabel, nowIso(), nowIso())
        .run()
      const g = await env.DB.prepare(
        `INSERT INTO knowledge_points (subject, grade, name, parent_id, level, path, source, created_at, updated_at) VALUES (?, ?, ?, ?, 2, ?, 'manual', ?, ?)`,
      )
        .bind(row.subject, row.grade, gradeLabel, s.meta.last_row_id, String(s.meta.last_row_id), nowIso(), nowIso())
        .run()
      parentId = g.meta.last_row_id
      level = 3
      path = `${s.meta.last_row_id}/${parentId}`
    } else {
      const gradeNode = await env.DB.prepare(`SELECT id, path FROM knowledge_points WHERE parent_id = ? AND name IN (?, ?) LIMIT 1`)
        .bind(subjectNode.id, gradeLabel, row.grade)
        .first<{ id: number; path: string }>()
      if (!gradeNode) {
        const g = await env.DB.prepare(
          `INSERT INTO knowledge_points (subject, grade, name, parent_id, level, path, source, created_at, updated_at) VALUES (?, ?, ?, ?, 2, ?, 'manual', ?, ?)`,
        )
          .bind(row.subject, row.grade, gradeLabel, subjectNode.id, String(subjectNode.id), nowIso(), nowIso())
          .run()
        parentId = g.meta.last_row_id
        level = 3
        path = `${subjectNode.id}/${parentId}`
      } else {
        parentId = gradeNode.id
        level = 3
        path = gradeNode.path ? `${gradeNode.path}/${gradeNode.id}` : String(gradeNode.id)
      }
    }
  }

  const res = await env.DB.prepare(
    `INSERT INTO knowledge_points (subject, grade, name, parent_id, level, path, summary, examples_json, source, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'manual', ?, ?, ?)`,
  )
    .bind(row.subject, row.grade, row.name, parentId, level, path, row.summary, row.examples_json, row.submitter_id, nowIso(), nowIso())
    .run()
  return res.meta.last_row_id
}

/** 批量审核：{ decisions: [{ id, action: 'approve'|'reject', note? }] } */
kpSubmissionsRoute.post('/review', async (c) => {
  const user = c.get('user') as User
  const body = (await c.req.json().catch(() => ({}))) as {
    decisions?: { id: number; action: 'approve' | 'reject'; note?: string }[]
  }
  const decisions = (body.decisions ?? []).filter((d) => Number.isFinite(d.id) && (d.action === 'approve' || d.action === 'reject'))
  if (!decisions.length) throw new AppError('VALIDATION_ERROR', '没有可执行的审核决定')

  const results: { id: number; action: string; mergedKpId?: number }[] = []
  let treeChanged = false

  for (const d of decisions) {
    const row = await c.env.DB.prepare(`SELECT * FROM kp_submissions WHERE id = ?`).bind(d.id).first<SubRow>()
    if (!row || row.status !== 'pending') {
      results.push({ id: d.id, action: 'skipped' })
      continue
    }

    if (d.action === 'reject') {
      await c.env.DB.prepare(
        `UPDATE kp_submissions SET status = 'rejected', review_note = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?`,
      )
        .bind((d.note || '').trim() || null, user.id, nowIso(), d.id)
        .run()
      results.push({ id: d.id, action: 'rejected' })
      continue
    }

    const mergedKpId = await mergeSubmission(c.env, row, user.id)
    await c.env.DB.prepare(
      `UPDATE kp_submissions SET status = 'approved', review_note = ?, merged_kp_id = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?`,
    )
      .bind((d.note || '').trim() || null, mergedKpId, user.id, nowIso(), d.id)
      .run()
    treeChanged = true
    results.push({ id: d.id, action: 'approved', mergedKpId })
  }

  // 树变了就递增 kp_version（宪法 P8）
  let version: string | null = null
  if (treeChanged) {
    version = `v${Date.now()}`
    await c.env.DB.prepare(
      `INSERT INTO settings (key, value, updated_at) VALUES ('kp_version', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
      .bind(version, nowIso())
      .run()
  }

  return ok(c, { results, version }, '审核完成')
})
