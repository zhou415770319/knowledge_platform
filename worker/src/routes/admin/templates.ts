/**
 * 模板审核（GitHub 市场制，admin）
 * - GET  /            已投稿/已上架模板列表（D1 视图，含 PR 链接）
 * - GET  /prs         仓库 open PR 列表（待审）
 * - POST /prs/:n/merge  合并 PR（审核通过）→ 自动同步市场清单进 D1
 * - POST /prs/:n/close  关闭 PR（驳回）
 * - POST /sync        手动同步市场清单（仓库侧手动改动后的兜底）
 * - POST /:id/review  历史 R2 待审记录兼容（旧数据）
 */
import { Hono } from 'hono'
import type { AppEnv } from '../../types'
import { requireAuth, requireRole } from '../../middleware/auth'
import { ok } from '../../lib/response'
import { AppError } from '../../lib/errors'
import { listOpenPRs, mergePR, closePR, syncMarketToDb } from '../../lib/gh-market'

export const adminTemplatesRoute = new Hono<AppEnv>()

adminTemplatesRoute.use('*', requireAuth, requireRole('admin'))

adminTemplatesRoute.get('/', async (c) => {
  const status = c.req.query('status') || 'all'
  const { results } = await c.env.DB.prepare(
    `SELECT t.id, t.code, t.name, t.mode, t.category, t.description, t.entry_path, t.manifest_json,
            t.allowed_subjects_json, t.allowed_grades_json, t.status, t.storage_path, t.is_official, t.created_at,
            u.username AS author_name
       FROM templates t LEFT JOIN users u ON u.id = t.author_id
      WHERE (? = 'all' OR t.status = ?) AND (t.storage_path IS NOT NULL OR t.is_official = 0)
      ORDER BY CASE t.status WHEN 'submitted' THEN 0 WHEN 'pending' THEN 0 WHEN 'published' THEN 1 ELSE 2 END, t.id DESC`,
  ).bind(status, status).all()

  const items = (results ?? []).map((r: Record<string, unknown>) => {
    let manifest: Record<string, unknown> = {}
    try { manifest = JSON.parse(String(r.manifest_json || '{}')) } catch { /* ignore */ }
    return {
      ...r,
      manifest,
      fileCount: manifest.fileCount ?? null,
      prUrl: manifest.prUrl ?? null,
      prNumber: manifest.prNumber ?? null,
    }
  })
  return ok(c, { items })
})

adminTemplatesRoute.get('/prs', async (c) => {
  const items = await listOpenPRs(c.env)
  return ok(c, { items })
})

adminTemplatesRoute.post('/prs/:number/merge', async (c) => {
  const number = Number(c.req.param('number'))
  if (!number) throw new AppError('VALIDATION_ERROR', '缺少 PR 编号')
  if (!c.env.GITHUB_TOKEN) {
    throw new AppError(
      'MARKET_NO_TOKEN',
      '站内合并需要服务端配置 GITHUB_TOKEN（wrangler secret put GITHUB_TOKEN）；未配置时请直接到 GitHub 上合并该 PR，合并后约 10 分钟自动上架',
    )
  }
  const res = await mergePR(c.env, number)
  if (!res.merged) throw new AppError('MARKET_API_ERROR', 'PR 合并失败（可能存在冲突或已被关闭）')

  // 合并成功 → 市场清单同步进 D1（新模板 published / 官方 entry_path 切 /t/）
  const sync = await syncMarketToDb(c.env)
  return ok(c, { number, merged: true, sync }, 'PR 已合并，市场已同步')
})

adminTemplatesRoute.post('/prs/:number/close', async (c) => {
  const number = Number(c.req.param('number'))
  if (!number) throw new AppError('VALIDATION_ERROR', '缺少 PR 编号')
  if (!c.env.GITHUB_TOKEN) {
    throw new AppError(
      'MARKET_NO_TOKEN',
      '站内关闭需要服务端配置 GITHUB_TOKEN；未配置时请直接到 GitHub 上关闭该 PR',
    )
  }

  // 先反查（PR 关闭后就不在 open 列表里了），拿到模板 code 便于把 submitted 记录置为 rejected
  let rejectedCode: string | null = null
  try {
    const prs = await listOpenPRs(c.env)
    rejectedCode = prs.find((p) => p.number === number)?.templateCode ?? null
  } catch {
    rejectedCode = null
  }

  await closePR(c.env, number)

  if (rejectedCode) {
    await c.env.DB.prepare(`UPDATE templates SET status = 'rejected' WHERE code = ? AND status = 'submitted'`)
      .bind(rejectedCode)
      .run()
  }
  return ok(c, { number, closed: true, rejectedCode }, 'PR 已关闭')
})

adminTemplatesRoute.post('/sync', async (c) => {
  const sync = await syncMarketToDb(c.env)
  return ok(c, sync, `已同步 ${sync.synced} 个模板（新增 ${sync.inserted} / 更新 ${sync.updated}）`)
})

/** 历史 R2 待审记录兼容（新投稿不再产生 pending） */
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
