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
