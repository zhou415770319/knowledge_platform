/**
 * 模板路由（T048）
 * GET /api/templates?subject=&grade= — published 且适用范围匹配（allowed_subjects_json / allowed_grades_json，
 * 空数组表示不限制）；GET /:id 返回 manifest 详情。
 */
import { Hono } from 'hono'
import type { AppEnv } from '../types'
import { requireAuth } from '../middleware/auth'
import { ok } from '../lib/response'
import { AppError } from '../lib/errors'
import { validateTemplateZip, contentTypeOf, MAX_TEMPLATE_BYTES } from '../services/template-package'

export const templatesRoute = new Hono<AppEnv>()

templatesRoute.use('*', requireAuth)

type TplRow = {
  id: number
  code: string
  name: string
  mode: string
  category: string
  description: string
  cover_url: string | null
  manifest_json: string
  allowed_subjects_json: string
  allowed_grades_json: string
  is_official: number
  version: string
}

function scopeOk(listJson: string, value: string | undefined): boolean {
  let list: string[] = []
  try {
    list = JSON.parse(listJson || '[]')
  } catch {
    list = []
  }
  if (!list.length) return true // 不限制
  if (!value) return true // 未传条件时不过滤，前端自行展示
  return list.includes(value)
}

templatesRoute.get('/', async (c) => {
  const subject = c.req.query('subject') || undefined
  const grade = c.req.query('grade') || undefined

  const { results } = await c.env.DB.prepare(
    `SELECT id, code, name, mode, category, description, cover_url, manifest_json,
            allowed_subjects_json, allowed_grades_json, is_official, version
       FROM templates WHERE status = 'published' ORDER BY is_official DESC, id ASC`,
  ).all<TplRow>()

  const items = (results ?? [])
    .filter((t) => scopeOk(t.allowed_subjects_json, subject) && scopeOk(t.allowed_grades_json, grade))
    .map((t) => {
      let manifest: Record<string, unknown> = {}
      try {
        manifest = JSON.parse(t.manifest_json || '{}')
      } catch {
        manifest = {}
      }
      let subjects: string[] = []
      let grades: string[] = []
      try {
        subjects = JSON.parse(t.allowed_subjects_json || '[]')
      } catch { /* ignore */ }
      try {
        grades = JSON.parse(t.allowed_grades_json || '[]')
      } catch { /* ignore */ }
      return {
        id: t.id,
        code: t.code,
        name: t.name,
        mode: t.mode,
        category: t.category,
        description: t.description,
        coverUrl: t.cover_url,
        version: t.version,
        isOfficial: !!t.is_official,
        allowedSubjects: subjects,
        allowedGrades: grades,
        questionTypes: manifest.question_types ?? null,
      }
    })

  return ok(c, { items })
})

templatesRoute.get('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const t = await c.env.DB.prepare(
    `SELECT id, code, name, mode, category, description, rules_md, manifest_json,
            allowed_subjects_json, allowed_grades_json, is_official, version, status
       FROM templates WHERE id = ? AND status = 'published'`,
  )
    .bind(id)
    .first<Record<string, unknown>>()
  if (!t) throw new AppError('NOT_FOUND', '模板不存在')
  return ok(c, { ...t, manifest: JSON.parse((t.manifest_json as string) || '{}') })
})

/** 模板规则页数据（免登录也可看？规则页在登录布局内，走既有 requireAuth） */
templatesRoute.get('/:id/rules', async (c) => {
  const id = Number(c.req.param('id'))
  const t = await c.env.DB.prepare(
    `SELECT id, code, name, rules_md FROM templates WHERE id = ?`,
  ).bind(id).first<{ id: number; code: string; name: string; rules_md: string }>()
  if (!t) throw new AppError('NOT_FOUND', '模板不存在')
  return ok(c, t)
})

/** 我的模板提交（T079）：创作者跟踪自己的上传状态 */
templatesRoute.get('/mine/list', async (c) => {
  const user = c.get('user') as { id: number }
  const { results } = await c.env.DB.prepare(
    `SELECT id, code, name, status, created_at FROM templates
      WHERE author_id = ? AND storage_path IS NOT NULL ORDER BY id DESC`,
  ).bind(user.id).all()
  return ok(c, { items: results ?? [] })
})

/**
 * 创作者上传模板（T074/T079）：zip → 结构校验 → 存 R2 → status=pending
 * 表单字段：file（zip）
 */
templatesRoute.post('/submit', async (c) => {
  const user = c.get('user') as { id: number }
  const form = await c.req.formData().catch(() => null)
  const file = (form?.get('file') ?? null) as File | null
  if (!file) throw new AppError('VALIDATION_ERROR', '请上传 zip 文件')
  if (file.size > MAX_TEMPLATE_BYTES) throw new AppError('VALIDATION_ERROR', '文件超过 20MB 上限')

  const bytes = new Uint8Array(await file.arrayBuffer())
  const v = validateTemplateZip(bytes)

  // 生成模板 code：slug 化 + 随机后缀，避免冲突
  const slug = (v.manifest.name || 'template').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'template'
  const code = `u${user.id}-${slug}-${Math.random().toString(36).slice(2, 6)}`

  // 存 R2：tpl/{code}/...
  for (const [name, data] of v.files.entries()) {
    await c.env.BUCKET.put(`tpl/${code}/${name}`, data)
  }

  // manifest 落库（external 来源，entry_path 指向 R2 路由）
  const subjects = JSON.stringify(v.manifest.allowed_subjects ?? [])
  const grades = JSON.stringify(v.manifest.allowed_grades ?? [])
  const manifestJson = JSON.stringify({
    ...v.manifest,
    r2Prefix: `tpl/${code}`,
    entry: v.entryPath,
    fileCount: v.files.size,
  })
  const now = new Date().toISOString()
  const res = await c.env.DB.prepare(
    `INSERT INTO templates (code, name, mode, category, description, rules_md, entry_path, manifest_json,
                            allowed_subjects_json, allowed_grades_json, is_official, status, author_id, storage_path, created_at)
     VALUES (?, ?, 'quiz', '外部模板', ?, '', ?, ?, ?, ?, 0, 'pending', ?, ?, ?)`,
  )
    .bind(
      code,
      String(v.manifest.name).slice(0, 60),
      String(v.manifest.description || '创作者上传模板').slice(0, 200),
      `/t/${code}/${v.entryPath}`,
      manifestJson,
      subjects,
      grades,
      user.id,
      `tpl/${code}`,
      now,
    )
    .run()

  return ok(c, {
    id: res.meta.last_row_id,
    code,
    status: 'pending',
    fileCount: v.files.size,
    entryPath: v.entryPath,
  })
})

/**
 * 删除模板：管理员可删任意上传模板，创作者只能删自己的
 * 保护规则：内置模板不可删；已被游戏引用时不可删（避免破坏进行中的游戏）
 * 同时清理 R2 下 tpl/{code}/ 的全部文件
 */
templatesRoute.delete('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const user = c.get('user') as { id: number; role: string }

  const t = await c.env.DB.prepare(
    `SELECT id, code, name, author_id, storage_path, is_official
       FROM templates WHERE id = ?`,
  )
    .bind(id)
    .first<{
      id: number
      code: string
      name: string
      author_id: number | null
      storage_path: string | null
      is_official: number
    }>()
  if (!t) throw new AppError('NOT_FOUND', '模板不存在')

  if (user.role !== 'admin' && t.author_id !== user.id) {
    throw new AppError('FORBIDDEN', '只能删除自己上传的模板')
  }
  if (t.is_official || !t.storage_path) {
    throw new AppError('VALIDATION_ERROR', '内置模板不可删除')
  }

  const used = await c.env.DB.prepare(
    `SELECT COUNT(*) AS n FROM games WHERE template_id = ? AND status != 'deleted'`,
  )
    .bind(id)
    .first<{ n: number }>()
  const usedCount = used?.n ?? 0
  if (usedCount > 0) {
    throw new AppError('VALIDATION_ERROR', `该模板已被 ${usedCount} 个游戏使用，请先删除相关游戏`)
  }

  // 清理 R2 文件（分页删，单页上限 1000）
  let cursor: string | undefined
  do {
    const listed = await c.env.BUCKET.list({ prefix: `${t.storage_path}/`, cursor })
    const keys = (listed.objects ?? []).map((o) => o.key)
    if (keys.length) await Promise.all(keys.map((k) => c.env.BUCKET.delete(k)))
    cursor = listed.truncated ? listed.cursor : undefined
  } while (cursor)

  await c.env.DB.prepare(`DELETE FROM templates WHERE id = ?`).bind(id).run()

  return ok(c, { id, code: t.code })
})
