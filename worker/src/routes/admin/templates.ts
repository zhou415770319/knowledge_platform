/**
 * 模板审核（T077，admin）：待审列表 / 通过 / 驳回
 */
import { Hono } from 'hono'
import type { AppEnv } from '../../types'
import { requireAuth, requireRole } from '../../middleware/auth'
import { ok } from '../../lib/response'
import { AppError } from '../../lib/errors'

export const adminTemplatesRoute = new Hono<AppEnv>()

adminTemplatesRoute.use('*', requireAuth, requireRole('admin'))

adminTemplatesRoute.get('/', async (c) => {
  const status = c.req.query('status') || 'pending'
  const { results } = await c.env.DB.prepare(
    `SELECT t.id, t.code, t.name, t.mode, t.category, t.description, t.entry_path, t.manifest_json,
            t.allowed_subjects_json, t.allowed_grades_json, t.status, t.storage_path, t.created_at,
            u.username AS author_name
       FROM templates t LEFT JOIN users u ON u.id = t.author_id
      WHERE (? = 'all' OR t.status = ?) AND t.storage_path IS NOT NULL
      ORDER BY t.id DESC`,
  ).bind(status, status).all()

  const items = (results ?? []).map((r: Record<string, unknown>) => {
    let manifest: Record<string, unknown> = {}
    try { manifest = JSON.parse(String(r.manifest_json || '{}')) } catch { /* ignore */ }
    return {
      ...r,
      manifest,
      fileCount: manifest.fileCount ?? null,
      r2Entry: manifest.entry ?? null,
    }
  })
  return ok(c, { items })
})

adminTemplatesRoute.post('/:id/review', async (c) => {
  const id = Number(c.req.param('id'))
  const body = (await c.req.json().catch(() => null)) as null | { approve?: boolean; note?: string }
  const t = await c.env.DB.prepare(
    `SELECT id, status FROM templates WHERE id = ? AND storage_path IS NOT NULL`,
  ).bind(id).first<{ id: number; status: string }>()
  if (!t) throw new AppError('NOT_FOUND', '模板不存在')
  if (t.status !== 'pending') throw new AppError('VALIDATION_ERROR', '该模板不在待审状态')

  const user = c.get('user') as { id: number }
  const status = body?.approve ? 'published' : 'rejected'
  await c.env.DB.prepare(
    `UPDATE templates SET status = ?, manifest_json = JSON_SET(manifest_json, '$.reviewNote', ?, '$.reviewedBy', ?) WHERE id = ?`,
  ).bind(status, body?.note ?? '', user.id, id).run()

  return ok(c, { id, status })
})
