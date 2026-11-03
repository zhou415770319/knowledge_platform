import { Hono } from 'hono'
import type { AppEnv } from '../../types'
import { requireAuth, requireRole } from '../../middleware/auth'
import { ok } from '../../lib/response'
import { AppError } from '../../lib/errors'

export const adminDictRoute = new Hono<AppEnv>()

adminDictRoute.use('*', requireAuth, requireRole('admin'))

/** 字典类型（与前端分组 tab 一致） */
const DICT_TYPES = [
  { type: 'subject', label: '学科', desc: '知识点与题库的学科维度' },
  { type: 'grade', label: '年级', desc: '学科下可绑定的年级范围' },
  { type: 'mode', label: '游戏模式', desc: 'quiz / game-native / hybrid' },
  { type: 'game_type', label: '游戏类型', desc: '模板归类，用于向导筛选' },
  { type: 'difficulty', label: '难度', desc: '易 / 中 / 难的展示文案' },
] as const

const TYPE_SET = new Set(DICT_TYPES.map((t) => t.type))

type ItemRow = {
  id: number
  type: string
  code: string
  label: string
  sort: number
  enabled: number
  meta_json: string
  created_at: string
}

const nowIso = () => new Date().toISOString()

/** 任何写操作都要递增 dict_version，前端缓存才会失效（宪法 P8） */
async function bumpVersion(env: AppEnv['Bindings']): Promise<string> {
  const version = `v${Date.now()}`
  await env.DB.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES ('dict_version', ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  )
    .bind(version, nowIso())
    .run()
  return version
}

function parseMeta(s: string): Record<string, unknown> {
  try {
    const v = JSON.parse(s || '{}')
    return typeof v === 'object' && v ? v : {}
  } catch {
    return {}
  }
}

function view(r: ItemRow) {
  return {
    id: r.id,
    type: r.type,
    code: r.code,
    label: r.label,
    sort: r.sort,
    enabled: r.enabled === 1,
    meta: parseMeta(r.meta_json),
    createdAt: r.created_at,
  }
}

function assertType(t: string) {
  if (!TYPE_SET.has(t as never)) throw new AppError('VALIDATION_ERROR', `未知字典类型：${t}`)
}

/* ------------------------------- 列表 ------------------------------- */

adminDictRoute.get('/', async (c) => {
  const versionRow = await c.env.DB.prepare(`SELECT value FROM settings WHERE key = 'dict_version'`).first<{ value: string }>()
  const { results } = await c.env.DB.prepare(
    `SELECT id, type, code, label, sort, enabled, meta_json, created_at FROM dict_items ORDER BY type, sort, id`,
  ).all<ItemRow>()

  // 每个字典项的引用量（学科/年级被知识点使用的情况），供删除前提示
  const { results: usage } = await c.env.DB.prepare(
    `SELECT subject, grade, COUNT(*) AS n FROM knowledge_points WHERE level >= 1 GROUP BY subject, grade`,
  ).all<{ subject: string; grade: string; n: number }>()

  const bySubject = new Map<string, number>()
  const byGrade = new Map<string, number>()
  for (const u of usage ?? []) {
    bySubject.set(u.subject, (bySubject.get(u.subject) ?? 0) + u.n)
    if (u.grade) byGrade.set(u.grade, (byGrade.get(u.grade) ?? 0) + u.n)
  }

  const items = (results ?? []).map((r) => {
    const v = view(r)
    const refCount = r.type === 'subject' ? (bySubject.get(r.code) ?? 0) : r.type === 'grade' ? (byGrade.get(r.code) ?? 0) : 0
    return { ...v, refCount }
  })

  return ok(c, { version: versionRow?.value ?? 'v1', types: DICT_TYPES, items })
})

/* ------------------------------- 新增 ------------------------------- */

adminDictRoute.post('/items', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    type?: string
    code?: string
    label?: string
    sort?: number
    enabled?: boolean
    meta?: Record<string, unknown>
  }

  const type = (body.type || '').trim()
  const code = (body.code || '').trim()
  const label = (body.label || '').trim()
  assertType(type)
  if (!code) throw new AppError('VALIDATION_ERROR', '请填写编码')
  if (!/^[a-z0-9_-]{1,32}$/i.test(code)) throw new AppError('VALIDATION_ERROR', '编码只允许字母、数字、下划线与短横线')
  if (!label) throw new AppError('VALIDATION_ERROR', '请填写展示名称')

  const dup = await c.env.DB.prepare(`SELECT id FROM dict_items WHERE type = ? AND code = ?`).bind(type, code).first()
  if (dup) throw new AppError('CONFLICT', `该类型下已存在编码「${code}」`)

  const sort = Number.isFinite(body.sort) ? Number(body.sort) : 999
  const meta = body.meta ?? {}
  if (type === 'subject' && Array.isArray((meta as { grades?: unknown }).grades)) {
    await assertGrades(c.env, (meta as { grades: string[] }).grades)
  }

  const res = await c.env.DB.prepare(
    `INSERT INTO dict_items (type, code, label, sort, enabled, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(type, code, label, sort, body.enabled === false ? 0 : 1, JSON.stringify(meta), nowIso())
    .run()

  const version = await bumpVersion(c.env)
  return ok(c, { id: res.meta.last_row_id, version }, '已新增')
})

/* ------------------------------- 更新 ------------------------------- */

adminDictRoute.put('/items/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const body = (await c.req.json().catch(() => ({}))) as {
    label?: string
    code?: string
    sort?: number
    enabled?: boolean
    meta?: Record<string, unknown>
  }

  const row = await c.env.DB.prepare(`SELECT * FROM dict_items WHERE id = ?`).bind(id).first<ItemRow>()
  if (!row) throw new AppError('NOT_FOUND', '字典项不存在')

  const label = body.label !== undefined ? body.label.trim() : row.label
  if (!label) throw new AppError('VALIDATION_ERROR', '展示名称不能为空')

  const code = body.code !== undefined ? body.code.trim() : row.code
  if (code !== row.code) {
    if (!/^[a-z0-9_-]{1,32}$/i.test(code)) throw new AppError('VALIDATION_ERROR', '编码只允许字母、数字、下划线与短横线')
    const dup = await c.env.DB.prepare(`SELECT id FROM dict_items WHERE type = ? AND code = ? AND id <> ?`).bind(row.type, code, id).first()
    if (dup) throw new AppError('CONFLICT', `该类型下已存在编码「${code}」`)
  }

  const meta = body.meta !== undefined ? body.meta : parseMeta(row.meta_json)
  if (row.type === 'subject' && Array.isArray((meta as { grades?: unknown }).grades)) {
    await assertGrades(c.env, (meta as { grades: string[] }).grades)
  }

  await c.env.DB.prepare(
    `UPDATE dict_items SET label = ?, code = ?, sort = ?, enabled = ?, meta_json = ? WHERE id = ?`,
  )
    .bind(
      label,
      code,
      Number.isFinite(body.sort) ? Number(body.sort) : row.sort,
      body.enabled === undefined ? row.enabled : body.enabled ? 1 : 0,
      JSON.stringify(meta),
      id,
    )
    .run()

  const version = await bumpVersion(c.env)
  return ok(c, { id, version }, '已更新')
})

/* --------------------------- 学科-年级绑定 --------------------------- */

adminDictRoute.put('/items/:id/grades', async (c) => {
  const id = Number(c.req.param('id'))
  const body = (await c.req.json().catch(() => ({}))) as { grades?: string[] }

  const row = await c.env.DB.prepare(`SELECT * FROM dict_items WHERE id = ?`).bind(id).first<ItemRow>()
  if (!row) throw new AppError('NOT_FOUND', '字典项不存在')
  if (row.type !== 'subject') throw new AppError('VALIDATION_ERROR', '只有学科项可以绑定年级')

  const grades = Array.isArray(body.grades) ? [...new Set(body.grades.map((g) => String(g).trim()).filter(Boolean))] : []
  await assertGrades(c.env, grades)

  const meta = { ...parseMeta(row.meta_json), grades }
  await c.env.DB.prepare(`UPDATE dict_items SET meta_json = ? WHERE id = ?`).bind(JSON.stringify(meta), id).run()

  const version = await bumpVersion(c.env)
  return ok(c, { id, grades, version }, '已保存年级绑定')
})

/* ------------------------------- 排序 ------------------------------- */

adminDictRoute.put('/reorder', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { type?: string; ids?: number[] }
  assertType(body.type || '')
  const ids = (body.ids ?? []).map(Number).filter((n) => Number.isFinite(n))
  if (!ids.length) throw new AppError('VALIDATION_ERROR', '排序列表为空')

  const stmts = ids.map((id, idx) => c.env.DB.prepare(`UPDATE dict_items SET sort = ? WHERE id = ? AND type = ?`).bind(idx + 1, id, body.type))
  await c.env.DB.batch(stmts)

  const version = await bumpVersion(c.env)
  return ok(c, { version }, '排序已保存')
})

/* ------------------------------- 删除 ------------------------------- */

adminDictRoute.delete('/items/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const row = await c.env.DB.prepare(`SELECT * FROM dict_items WHERE id = ?`).bind(id).first<ItemRow>()
  if (!row) throw new AppError('NOT_FOUND', '字典项不存在')

  // 被知识点引用的学科/年级不允许直接删除，避免历史数据变成孤儿
  if (row.type === 'subject') {
    const used = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM knowledge_points WHERE subject = ?`).bind(row.code).first<{ n: number }>()
    if ((used?.n ?? 0) > 0) throw new AppError('CONFLICT', `该学科下还有 ${used!.n} 个知识点，请先清理后再删除`)
  }
  if (row.type === 'grade') {
    const used = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM knowledge_points WHERE grade = ?`).bind(row.code).first<{ n: number }>()
    if ((used?.n ?? 0) > 0) throw new AppError('CONFLICT', `该年级下还有 ${used!.n} 个知识点，请先清理后再删除`)
  }

  await c.env.DB.prepare(`DELETE FROM dict_items WHERE id = ?`).bind(id).run()
  const version = await bumpVersion(c.env)
  return ok(c, { id, version }, '已删除')
})

async function assertGrades(env: AppEnv['Bindings'], grades: string[]) {
  if (!grades.length) return
  const { results } = await env.DB.prepare(`SELECT code FROM dict_items WHERE type = 'grade'`).all<{ code: string }>()
  const known = new Set((results ?? []).map((r) => r.code))
  const missing = grades.filter((g) => !known.has(g))
  if (missing.length) throw new AppError('VALIDATION_ERROR', `未知年级：${missing.join('、')}`)
}
