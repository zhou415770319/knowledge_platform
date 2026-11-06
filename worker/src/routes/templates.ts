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
import { validateTemplateZip, MAX_TEMPLATE_BYTES } from '../services/template-package'
import { submitViaPullRequest, GH_STORAGE_PREFIX, needsAutoSync, syncMarketToDb } from '../lib/gh-market'
import { getUserGithubCredential } from '../lib/github-cred'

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

  // 合并 PR 后自动上架：缓存节流窗口（10 分钟）外触发一次后台同步，玩家/老师无感
  try {
    if (await needsAutoSync(c.env)) {
      c.executionCtx.waitUntil(syncMarketToDb(c.env).catch(() => undefined))
    }
  } catch {
    // 无 executionCtx 的环境（如部分测试运行时）直接跳过
  }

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

/** 我的模板提交（T079）：创作者跟踪自己的上传状态（含审核 PR 链接） */
templatesRoute.get('/mine/list', async (c) => {
  const user = c.get('user') as { id: number }
  const { results } = await c.env.DB.prepare(
    `SELECT id, code, name, status, manifest_json, created_at FROM templates
      WHERE author_id = ? AND (storage_path IS NOT NULL OR status = 'submitted') ORDER BY id DESC`,
  ).bind(user.id).all<{ id: number; code: string; name: string; status: string; manifest_json: string; created_at: string }>()

  const items = (results ?? []).map((r) => {
    let manifest: Record<string, unknown> = {}
    try { manifest = JSON.parse(r.manifest_json || '{}') } catch { /* ignore */ }
    return {
      id: r.id,
      code: r.code,
      name: r.name,
      status: r.status,
      created_at: r.created_at,
      prUrl: (manifest.prUrl as string) ?? null,
      prNumber: (manifest.prNumber as number) ?? null,
    }
  })
  return ok(c, { items })
})

/**
 * 创作者上传模板（T074/T079，GitHub 市场制）：
 * zip → 结构校验 → 建投稿分支 → 逐文件上传 → 更新市场清单 index.json → 开 PR
 * 管理员在 GitHub review，合并 PR 即上架；站内审核页合并会自动同步进 D1
 * 表单字段：file（zip）
 */
templatesRoute.post('/submit', async (c) => {
  const user = c.get('user') as { id: number; username: string; displayName?: string }

  const form = await c.req.formData().catch(() => null)
  const file = (form?.get('file') ?? null) as File | null
  if (!file) throw new AppError('VALIDATION_ERROR', '请上传 zip 文件')
  if (file.size > MAX_TEMPLATE_BYTES) throw new AppError('VALIDATION_ERROR', '文件超过 20MB 上限')

  const bytes = new Uint8Array(await file.arrayBuffer())
  const v = validateTemplateZip(bytes)

  // 投稿必须以投稿者本人的 GitHub 身份开 PR（平台不持有写权限 token）
  const cred = await getUserGithubCredential(c.env, user.id)
  if (!cred) {
    throw new AppError(
      'GITHUB_NOT_BOUND',
      '投稿需要用你自己的 GitHub 账号创建 PR：请先在上方绑定 GitHub Token（只需 public_repo 权限）',
    )
  }

  // 生成模板 code：slug 化 + 随机后缀，避免冲突
  const slug = (v.manifest.name || 'template').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'template'
  const code = `u${user.id}-${slug}-${Math.random().toString(36).slice(2, 6)}`

  // 已有待审/已上架的同一模板名时提示（避免重复投稿刷 PR）
  const dup = await c.env.DB.prepare(
    `SELECT code, status FROM templates WHERE name = ? AND status IN ('submitted','published') LIMIT 1`,
  ).bind(String(v.manifest.name).slice(0, 60)).first<{ code: string; status: string }>()
  if (dup) {
    throw new AppError('CONFLICT', `已存在同名模板（${dup.code}，状态 ${dup.status}），请改名后再提交`)
  }

  // 走 GitHub：fork（必要时）→ 建分支 → 上传文件 → 更新清单 → 开 PR
  const result = await submitViaPullRequest(
    c.env,
    {
      code,
      files: v.files,
      entryPath: v.entryPath,
      manifest: {
        name: String(v.manifest.name).slice(0, 60),
        description: String(v.manifest.description || '创作者上传模板').slice(0, 200),
        allowed_subjects: v.manifest.allowed_subjects ?? [],
        allowed_grades: v.manifest.allowed_grades ?? [],
        version: String(v.manifest.version || '1.0.0'),
        mode: String(v.manifest.mode || 'quiz'),
        category: String(v.manifest.category || '社区模板'),
        question_types: v.manifest.question_types ?? [],
        data: String(v.manifest.data || 'questions'),
        rules_md: String(v.manifest.rules_md || ''),
      },
      authorName: user.displayName || user.username,
    },
    cred.token,
    cred.login,
  )

  // D1 留痕（供「我的提交」跟踪；合并后 syncMarketToDb 会把它转成 published）
  const subjects = JSON.stringify(v.manifest.allowed_subjects ?? [])
  const grades = JSON.stringify(v.manifest.allowed_grades ?? [])
  const manifestJson = JSON.stringify({
    ...v.manifest,
    ghPrefix: `templates/${code}`,
    entry: v.entryPath,
    fileCount: v.files.size,
    prUrl: result.prUrl,
    prNumber: result.prNumber,
    branch: result.branch,
  })
  const now = new Date().toISOString()
  const res = await c.env.DB.prepare(
    `INSERT INTO templates (code, name, mode, category, description, rules_md, entry_path, manifest_json,
                            allowed_subjects_json, allowed_grades_json, is_official, status, author_id, storage_path, created_at)
     VALUES (?, ?, 'quiz', '社区模板', ?, '', ?, ?, ?, ?, 0, 'submitted', ?, ?, ?)`,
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
      GH_STORAGE_PREFIX + code,
      now,
    )
    .run()

  return ok(c, {
    id: res.meta.last_row_id,
    code,
    status: 'submitted',
    fileCount: v.files.size,
    entryPath: v.entryPath,
    prNumber: result.prNumber,
    prUrl: result.prUrl,
    branch: result.branch,
    viaFork: result.viaFork,
  }, '已创建 Pull Request，管理员合并后自动上架')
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

  // 清理文件：GitHub 来源（gh:templates/ 前缀）文件在仓库里，仅删本地记录；
  // 历史 R2 来源模板仍清理 tpl/{code}/ 下文件
  if (!t.storage_path.startsWith(GH_STORAGE_PREFIX)) {
    let cursor: string | undefined
    do {
      const listed = await c.env.BUCKET.list({ prefix: `${t.storage_path}/`, cursor })
      const keys = (listed.objects ?? []).map((o) => o.key)
      if (keys.length) await Promise.all(keys.map((k) => c.env.BUCKET.delete(k)))
      cursor = listed.truncated ? listed.cursor : undefined
    } while (cursor)
  }

  await c.env.DB.prepare(`DELETE FROM templates WHERE id = ?`).bind(id).run()

  return ok(c, { id, code: t.code })
})
