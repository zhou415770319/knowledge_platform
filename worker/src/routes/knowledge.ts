/**
 * 知识点管理路由（T025–T028、T032）
 *
 * - 树懒加载：GET /children?parentId=（空 = 学科根层）
 * - 版本：settings.kp_version，任何写操作递增（宪法 P8，前端据此失效本地缓存）
 * - 权限：登录即可读；manual 来源写操作 creator/admin 均可，default/import 来源仅 admin
 * - 删除：级联（子孙 + 题目），前端先调 cascade-preview 拿统计再 confirm
 */
import { Hono } from 'hono'
import type { AppEnv } from '../types'
import { requireAuth } from '../middleware/auth'
import { ok } from '../lib/response'
import { AppError } from '../lib/errors'
import { resolveDictLabel } from '../lib/dict-label'

export const knowledgeRoute = new Hono<AppEnv>()

knowledgeRoute.use('*', requireAuth)

const nowIso = () => new Date().toISOString()

type User = { id: number; role: 'admin' | 'creator' }

/** 递增知识点版本（缓存失效依据） */
async function bumpKpVersion(env: AppEnv['Bindings']): Promise<string> {
  const version = `v${Date.now()}`
  await env.DB.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES ('kp_version', ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  )
    .bind(version, nowIso())
    .run()
  return version
}

async function getKpVersion(env: AppEnv['Bindings']): Promise<string> {
  const row = await env.DB.prepare(`SELECT value FROM settings WHERE key = 'kp_version'`).first<{ value: string }>()
  return row?.value ?? 'v0'
}

type KpRow = {
  id: number
  subject: string
  grade: string
  name: string
  code: string
  parent_id: number | null
  level: number
  path: string
  summary: string
  examples_json: string
  source: string
  external_ref: string | null
  created_at: string
  updated_at: string
}

function placeholders(n: number): string {
  return Array.from({ length: n }, () => '?').join(',')
}

/** 校验写权限：import/default 数据只有管理员能动 */
function assertCanWrite(user: User, source: string) {
  if (source !== 'manual' && user.role !== 'admin') {
    throw new AppError('FORBIDDEN', `该知识点来自${source === 'import' ? '默认数据集' : '系统内置'}，仅管理员可修改`)
  }
}

async function loadKp(env: AppEnv['Bindings'], id: number): Promise<KpRow> {
  const row = await env.DB.prepare(`SELECT * FROM knowledge_points WHERE id = ?`).bind(id).first<KpRow>()
  if (!row) throw new AppError('NOT_FOUND', '知识点不存在')
  return row
}

/* ------------------------------ T025 版本 ------------------------------ */

knowledgeRoute.get('/version', async (c) => {
  return ok(c, { version: await getKpVersion(c.env) })
})

/* ------------------------------ T026 树懒加载 ------------------------------ */

type TreeNode = {
  id: number
  name: string
  level: number
  subject: string
  grade: string
  source: string
  childCount: number
  questionCount: number
  hasChildren: boolean
}

knowledgeRoute.get('/children', async (c) => {
  const parentParam = c.req.query('parentId')
  let rows: KpRow[]

  if (!parentParam || parentParam === 'null' || parentParam === '0') {
    // 根层 = 学科节点（level 1）
    const r = await c.env.DB.prepare(`SELECT * FROM knowledge_points WHERE level = 1 ORDER BY id`).all<KpRow>()
    rows = r.results ?? []
  } else {
    const parentId = Number(parentParam)
    if (!Number.isFinite(parentId)) throw new AppError('VALIDATION_ERROR', 'parentId 无效')
    const r = await c.env.DB.prepare(`SELECT * FROM knowledge_points WHERE parent_id = ? ORDER BY level, id`).bind(parentId).all<KpRow>()
    rows = r.results ?? []
  }

  const ids = rows.map((r) => r.id)
  const childMap = new Map<number, number>()
  const qMap = new Map<number, number>()

  if (ids.length) {
    const { results: children } = await c.env.DB.prepare(
      `SELECT parent_id, COUNT(*) AS n FROM knowledge_points WHERE parent_id IN (${placeholders(ids.length)}) GROUP BY parent_id`,
    )
      .bind(...ids)
      .all<{ parent_id: number; n: number }>()
    for (const r of children ?? []) childMap.set(r.parent_id, r.n)

    const { results: qs } = await c.env.DB.prepare(
      `SELECT kp_id, COUNT(*) AS n FROM questions WHERE kp_id IN (${placeholders(ids.length)}) GROUP BY kp_id`,
    )
      .bind(...ids)
      .all<{ kp_id: number; n: number }>()
    for (const r of qs ?? []) qMap.set(r.kp_id, r.n)
  }

  const nodes: TreeNode[] = rows.map((r) => ({
    id: r.id,
    name: r.name,
    level: r.level,
    subject: r.subject,
    grade: r.grade,
    source: r.source,
    childCount: childMap.get(r.id) ?? 0,
    questionCount: qMap.get(r.id) ?? 0,
    hasChildren: (childMap.get(r.id) ?? 0) > 0,
  }))

  return ok(c, { nodes, version: await getKpVersion(c.env) })
})

/** 搜索：返回命中节点与其祖先 id 链，前端据此逐层展开定位 */
knowledgeRoute.get('/search', async (c) => {
  const kw = (c.req.query('kw') || '').trim()
  if (!kw) return ok(c, { hits: [] })

  const { results } = await c.env.DB.prepare(
    `SELECT id, name, path, level, subject, grade FROM knowledge_points
      WHERE name LIKE ? AND level >= 3 ORDER BY level, id LIMIT 30`,
  )
    .bind(`%${kw}%`)
    .all<{ id: number; name: string; path: string; level: number; subject: string; grade: string }>()

  const hits = (results ?? []).map((r) => ({
    id: r.id,
    name: r.name,
    level: r.level,
    subject: r.subject,
    grade: r.grade,
    ancestorIds: (r.path || '').split('/').filter(Boolean).map(Number),
  }))

  return ok(c, { hits })
})

/* ------------------------------ T027 分页列表 ------------------------------ */

knowledgeRoute.get('/list', async (c) => {
  const subject = (c.req.query('subject') || '').trim()
  const grade = (c.req.query('grade') || '').trim()
  const kw = (c.req.query('kw') || '').trim()
  const parentId = Number(c.req.query('parentId') || 0)
  const page = Math.max(1, Number(c.req.query('page') || 1))
  const pageSize = Math.min(100, Math.max(1, Number(c.req.query('pageSize') || 20)))

  const where: string[] = ['level >= 3']
  const bind: unknown[] = []
  if (subject) {
    where.push('subject = ?')
    bind.push(subject)
  }
  if (grade) {
    where.push('grade = ?')
    bind.push(grade)
  }
  if (kw) {
    where.push('(name LIKE ? OR summary LIKE ?)')
    bind.push(`%${kw}%`, `%${kw}%`)
  }
  if (parentId > 0) {
    where.push('(parent_id = ? OR path LIKE ?)')
    bind.push(parentId, `${parentId}/%`)
  }
  const whereSql = where.join(' AND ')

  const total = (await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM knowledge_points WHERE ${whereSql}`).bind(...bind).first<{ n: number }>())!.n

  const { results } = await c.env.DB.prepare(
    `SELECT * FROM knowledge_points WHERE ${whereSql} ORDER BY subject, grade, level, id LIMIT ? OFFSET ?`,
  )
    .bind(...bind, pageSize, (page - 1) * pageSize)
    .all<KpRow>()

  const ids = (results ?? []).map((r) => r.id)
  const qMap = new Map<number, number>()
  if (ids.length) {
    const { results: qs } = await c.env.DB.prepare(
      `SELECT kp_id, COUNT(*) AS n FROM questions WHERE kp_id IN (${placeholders(ids.length)}) GROUP BY kp_id`,
    )
      .bind(...ids)
      .all<{ kp_id: number; n: number }>()
    for (const r of qs ?? []) qMap.set(r.kp_id, r.n)
  }

  const items = (results ?? []).map((r) => {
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
      code: r.code,
      parentId: r.parent_id,
      level: r.level,
      summaryExcerpt: (r.summary || '').slice(0, 120),
      summaryFull: r.summary || '',
      examplesCount: examples.length,
      questionCount: qMap.get(r.id) ?? 0,
      source: r.source,
      updatedAt: r.updated_at,
    }
  })

  return ok(c, { items, total, page, pageSize })
})

/* ------------------------------ T028 写接口 ------------------------------ */

type ExamplesPayload = { q: string; a: string }[]

function cleanExamples(v: unknown): ExamplesPayload {
  if (!Array.isArray(v)) return []
  return v
    .map((e) => {
      const o = (e ?? {}) as { q?: unknown; a?: unknown; question?: unknown; answer?: unknown }
      return { q: String(o.q ?? o.question ?? '').trim(), a: String(o.a ?? o.answer ?? '').trim() }
    })
    .filter((e) => e.q)
    .slice(0, 20)
}

async function resolveParent(env: AppEnv['Bindings'], parentId: number | null): Promise<KpRow | null> {
  if (!parentId) return null
  return env.DB.prepare(`SELECT * FROM knowledge_points WHERE id = ?`).bind(parentId).first<KpRow>()
}

knowledgeRoute.post('/', async (c) => {
  const user = c.get('user') as User
  const body = (await c.req.json().catch(() => ({}))) as {
    subject?: string
    grade?: string
    name?: string
    code?: string
    parentId?: number | null
    summary?: string
    examples?: ExamplesPayload
  }

  const subject = (body.subject || '').trim()
  const grade = (body.grade || '').trim()
  const name = (body.name || '').trim()
  if (!subject) throw new AppError('VALIDATION_ERROR', '请选择学科')
  if (!grade) throw new AppError('VALIDATION_ERROR', '请选择年级')
  if (!name) throw new AppError('VALIDATION_ERROR', '请填写知识点名称')
  if (name.length > 100) throw new AppError('VALIDATION_ERROR', '名称过长（≤100 字）')

  const parent = await resolveParent(c.env, body.parentId ?? null)
  // 挂到树上：层级与路径由父节点推导；没有父节点则按根节点处理（level 由学科树决定）
  const level = parent ? parent.level + 1 : 1
  const path = parent ? `${parent.path}/${parent.id}`.replace(/^\//, '') : ''
  const source = user.role === 'admin' && body.code === '__builtin__' ? 'default' : 'manual'

  // 同父同名去重
  const dup = await c.env.DB.prepare(
    `SELECT id FROM knowledge_points WHERE name = ? AND ${parent ? 'parent_id = ?' : 'level = 1'}`,
  )
    .bind(...(parent ? [name, parent.id] : [name]))
    .first()
  if (dup) throw new AppError('CONFLICT', '同级下已存在同名知识点')

  const res = await c.env.DB.prepare(
    `INSERT INTO knowledge_points (subject, grade, name, code, parent_id, level, path, summary, examples_json, source, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      parent ? parent.subject : subject,
      grade,
      name,
      (body.code || '').trim(),
      parent?.id ?? null,
      level,
      path,
      (body.summary || '').trim(),
      JSON.stringify(cleanExamples(body.examples)),
      source,
      user.id,
      nowIso(),
      nowIso(),
    )
    .run()

  const version = await bumpKpVersion(c.env)
  return ok(c, { id: res.meta.last_row_id, version }, '已创建')
})

knowledgeRoute.put('/:id', async (c) => {
  const user = c.get('user') as User
  const id = Number(c.req.param('id'))
  const row = await loadKp(c.env, id)
  assertCanWrite(user, row.source)

  const body = (await c.req.json().catch(() => ({}))) as {
    name?: string
    code?: string
    parentId?: number | null
    summary?: string
    examples?: ExamplesPayload
  }

  const name = body.name !== undefined ? body.name.trim() : row.name
  if (!name) throw new AppError('VALIDATION_ERROR', '名称不能为空')

  // ---- 父级变更：树校验（不得挂到自身或子孙下）----
  let newParentId = row.parent_id
  let newPath = row.path
  let newLevel = row.level

  if (body.parentId !== undefined) {
    const requested = body.parentId ?? null
    if (requested !== null) {
      if (requested === id) throw new AppError('VALIDATION_ERROR', '不能把知识点挂到自己下面')
      const newParent = await resolveParent(c.env, requested)
      if (!newParent) throw new AppError('NOT_FOUND', '目标上级知识点不存在')
      const ancestorIds = (newParent.path || '').split('/').filter(Boolean).map(Number)
      if (ancestorIds.includes(id)) throw new AppError('VALIDATION_ERROR', '不能把知识点挂到自己的子孙节点下')
      // 学科树内移动，沿用父级学科
      newParentId = newParent.id
      newLevel = newParent.level + 1
      newPath = `${newParent.path}/${newParent.id}`.replace(/^\//, '')
    } else {
      newParentId = null
      newLevel = 1
      newPath = ''
    }
  }

  // 同父同名去重（排除自己）
  const dup = await c.env.DB.prepare(
    `SELECT id FROM knowledge_points WHERE name = ? AND ${newParentId ? 'parent_id = ?' : 'level = 1 AND parent_id IS NULL'} AND id <> ?`,
  )
    .bind(...(newParentId ? [name, newParentId] : [name]), id)
    .first()
  if (dup) throw new AppError('CONFLICT', '目标位置已存在同名知识点')

  await c.env.DB.prepare(
    `UPDATE knowledge_points SET name = ?, code = ?, parent_id = ?, level = ?, path = ?, summary = ?, examples_json = ?, updated_at = ? WHERE id = ?`,
  )
    .bind(
      name,
      body.code !== undefined ? body.code.trim() : row.code,
      newParentId,
      newLevel,
      newPath,
      body.summary !== undefined ? body.summary.trim() : row.summary,
      body.examples !== undefined ? JSON.stringify(cleanExamples(body.examples)) : row.examples_json,
      nowIso(),
      id,
    )
    .run()

  // 子树路径重写（移动节点时）：直接子级 path = base，深层 = base/%
  if (newPath !== row.path) {
    const [oldBase, oldDeep] = subtreePatterns(row)
    const { results: descendants } = await c.env.DB.prepare(
      `SELECT id, path, level FROM knowledge_points WHERE path = ? OR path LIKE ?`,
    )
      .bind(oldBase, oldDeep)
      .all<{ id: number; path: string; level: number }>()
    if ((descendants ?? []).length) {
      const depthDelta = newLevel - row.level
      const stmts = (descendants ?? []).map((d) => {
        // 旧链：d.path = `${row.path}/${row.id}[/...]`；去掉祖先链与自身 id，得到余段
        const rest = row.path ? d.path.slice(row.path.length + 1) : d.path
        const restAfterId = rest.startsWith(`${row.id}`) ? rest.slice(String(row.id).length).replace(/^\//, '') : rest
        // 被移动节点的新链 = newPath（已含新父 id）；子级基准 = 新链 + 自身 id
        const childBase = newPath ? `${newPath}/${row.id}` : String(row.id)
        const newPathForChild = restAfterId ? `${childBase}/${restAfterId}` : childBase
        return c.env.DB.prepare(`UPDATE knowledge_points SET path = ?, level = level + ? WHERE id = ?`).bind(
          newPathForChild,
          depthDelta,
          d.id,
        )
      })
      await c.env.DB.batch(stmts)
    }
  }

  const version = await bumpKpVersion(c.env)
  return ok(c, { id, version }, '已保存')
})

/* ------------------------------ 级联统计与删除 ------------------------------ */

/** 子树匹配：直接子级 path = base（无尾斜杠），更深层 = base/% */
function subtreePatterns(row: { path: string; id: number }): [string, string] {
  const base = `${row.path ? row.path + '/' : ''}${row.id}`
  return [base, `${base}/%`]
}

knowledgeRoute.post('/cascade-preview', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { ids?: number[] }
  const ids = (body.ids ?? []).map(Number).filter((n) => Number.isFinite(n))
  if (!ids.length) throw new AppError('VALIDATION_ERROR', '请先选择知识点')

  let kpCount = 0
  let questionCount = 0
  for (const id of ids) {
    const row = await c.env.DB.prepare(`SELECT id, path FROM knowledge_points WHERE id = ?`).bind(id).first<{ id: number; path: string }>()
    if (!row) continue
    kpCount += 1
    const [base, deep] = subtreePatterns(row)
    const subtree = (
      await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM knowledge_points WHERE path = ? OR path LIKE ?`).bind(base, deep).first<{ n: number }>()
    )!.n
    kpCount += subtree
    const allIds = (
      await c.env.DB.prepare(`SELECT id FROM knowledge_points WHERE id = ? OR path = ? OR path LIKE ?`).bind(id, base, deep).all<{ id: number }>()
    ).results ?? []
    if (allIds.length) {
      const q = (
        await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM questions WHERE kp_id IN (${placeholders(allIds.length)})`)
          .bind(...allIds.map((x) => x.id))
          .first<{ n: number }>()
      )!.n
      questionCount += q
    }
  }
  return ok(c, { kpCount, questionCount })
})

async function deleteCascade(env: AppEnv['Bindings'], id: number) {
  const row = await env.DB.prepare(`SELECT id, path FROM knowledge_points WHERE id = ?`).bind(id).first<{ id: number; path: string }>()
  if (!row) return
  const [base, deep] = subtreePatterns(row)
  const allIds = (
    await env.DB.prepare(`SELECT id FROM knowledge_points WHERE id = ? OR path = ? OR path LIKE ?`).bind(id, base, deep).all<{ id: number }>()
  ).results ?? []
  if (!allIds.length) return
  await env.DB.prepare(`DELETE FROM questions WHERE kp_id IN (${placeholders(allIds.length)})`).bind(...allIds.map((x) => x.id)).run()
  await env.DB.prepare(`DELETE FROM knowledge_points WHERE id IN (${placeholders(allIds.length)})`).bind(...allIds.map((x) => x.id)).run()
}

knowledgeRoute.post('/batch-delete', async (c) => {
  const user = c.get('user') as User
  const body = (await c.req.json().catch(() => ({}))) as { ids?: number[]; confirm?: boolean }
  const ids = (body.ids ?? []).map(Number).filter((n) => Number.isFinite(n))
  if (!ids.length) throw new AppError('VALIDATION_ERROR', '请先选择知识点')

  // 权限预检：非管理员不能删 default/import
  if (user.role !== 'admin') {
    const { results } = await c.env.DB.prepare(
      `SELECT source, COUNT(*) AS n FROM knowledge_points WHERE id IN (${placeholders(ids.length)}) AND source <> 'manual' GROUP BY source`,
    )
      .bind(...ids)
      .all<{ source: string; n: number }>()
    const locked = (results ?? []).reduce((s, r) => s + r.n, 0)
    if (locked > 0) throw new AppError('FORBIDDEN', `所选中有 ${locked} 个默认/导入知识点，仅管理员可删除`)
  }

  if (!body.confirm) {
    // 预览模式：只返回统计
    const preview = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM knowledge_points WHERE id IN (${placeholders(ids.length)})`).bind(...ids).first<{ n: number }>()
    return ok(c, { selected: ids.length, found: preview?.n ?? 0, needConfirm: true })
  }

  for (const id of ids) await deleteCascade(c.env, id)
  const version = await bumpKpVersion(c.env)
  return ok(c, { deleted: ids.length, version }, '已删除')
})

knowledgeRoute.delete('/:id', async (c) => {
  const user = c.get('user') as User
  const id = Number(c.req.param('id'))
  const row = await loadKp(c.env, id)
  assertCanWrite(user, row.source)
  await deleteCascade(c.env, id)
  const version = await bumpKpVersion(c.env)
  return ok(c, { id, version }, '已删除')
})

/* ------------------------------ T032 批量导入（JSON/CSV） ------------------------------ */

type ImportRow = {
  subject: string
  grade: string
  name: string
  parentPath: string // 如 "数学/g1/上册/第一单元" 或留空
  summary: string
  examples: { q: string; a: string }[]
}

function parseCsv(text: string): Record<string, string>[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim())
  if (lines.length < 2) return []
  const splitLine = (line: string): string[] => {
    const out: string[] = []
    let cur = ''
    let inQ = false
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]
      if (inQ) {
        if (ch === '"' && line[i + 1] === '"') {
          cur += '"'
          i++
        } else if (ch === '"') inQ = false
        else cur += ch
      } else if (ch === '"') inQ = true
      else if (ch === ',') {
        out.push(cur)
        cur = ''
      } else cur += ch
    }
    out.push(cur)
    return out.map((s) => s.trim())
  }
  const headers = splitLine(lines[0]).map((h) => h.toLowerCase())
  return lines.slice(1).map((line) => {
    const cells = splitLine(line)
    const row: Record<string, string> = {}
    headers.forEach((h, i) => (row[h] = cells[i] ?? ''))
    return row
  })
}

function rowsFromPayload(body: { files?: { name: string; content: string }[] }): { rows: ImportRow[]; errors: { row: number; reason: string }[] } {
  const rows: ImportRow[] = []
  const errors: { row: number; reason: string }[] = []

  for (const file of body.files ?? []) {
    const isCsv = /\.csv$/i.test(file.name)
    try {
      if (isCsv) {
        for (const r of parseCsv(file.content)) {
          let examples: { q: string; a: string }[] = []
          if (r.examples_json) {
            try {
              examples = cleanExamples(JSON.parse(r.examples_json))
            } catch {
              /* 忽略坏的示例 JSON */
            }
          } else if (r.example_q) {
            examples = [{ q: r.example_q, a: r.example_a ?? '' }]
          }
          rows.push({
            subject: (r.subject || '').trim(),
            grade: (r.grade || '').trim(),
            name: (r.name || '').trim(),
            parentPath: (r.parent_path || r.parent || '').trim(),
            summary: (r.summary || '').trim(),
            examples,
          })
        }
      } else {
        const parsed = JSON.parse(file.content.replace(/^\uFEFF/, ''))
        const list = Array.isArray(parsed) ? parsed : [parsed]
        for (const item of list) {
          const o = (item ?? {}) as Record<string, unknown>
          rows.push({
            subject: String(o.subject ?? '').trim(),
            grade: String(o.grade ?? '').trim(),
            name: String(o.name ?? '').trim(),
            parentPath: String(o.parentPath ?? o.parent_path ?? o.parent ?? '').trim(),
            summary: String(o.summary ?? '').trim(),
            examples: cleanExamples(o.examples),
          })
        }
      }
    } catch (e) {
      errors.push({ row: rows.length + 1, reason: `文件 ${file.name} 解析失败：${(e as Error).message.slice(0, 80)}` })
    }
  }

  rows.forEach((r, i) => {
    if (!r.name) errors.push({ row: i + 1, reason: '缺少 name' })
    if (!r.subject) errors.push({ row: i + 1, reason: '缺少 subject' })
    if (!r.grade) errors.push({ row: i + 1, reason: '缺少 grade' })
  })

  return { rows, errors }
}

/**
 * 在 subject/grade 下按 parentPath（"册/单元" 名称链）找或建挂载点。
 * 返回的 path 恒等于「含 parentId 的祖先 id 链」（不含自身），与平台树约定一致。
 * 学科/年级节点用字典标签命名（如 数学/一年级），同时兼容按 code 查找。
 */
async function ensureAncestors(
  env: AppEnv['Bindings'],
  subject: string,
  grade: string,
  parentPath: string,
): Promise<{ parentId: number; level: number; path: string }> {
  const subjLabel = await resolveDictLabel(env, 'subject', subject)
  const gradeLabel = grade ? await resolveDictLabel(env, 'grade', grade) : ''

  const findNode = async (parentId: number | null, names: string[]) => {
    const marks = placeholders(names.length)
    const row = parentId
      ? await env.DB.prepare(`SELECT id, path, level FROM knowledge_points WHERE parent_id = ? AND name IN (${marks}) LIMIT 1`)
          .bind(parentId, ...names)
          .first<{ id: number; path: string; level: number }>()
      : await env.DB.prepare(`SELECT id, path, level FROM knowledge_points WHERE level = 1 AND name IN (${marks}) LIMIT 1`)
          .bind(...names)
          .first<{ id: number; path: string; level: number }>()
    return row ?? null
  }

  const insertNode = async (name: string, parentId: number, level: number) => {
    // path = 含父 id 的祖先链（不含自身）
    const path = parentChain.join('/')
    const res = await env.DB.prepare(
      `INSERT INTO knowledge_points (subject, grade, name, parent_id, level, path, source, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'manual', ?, ?)`,
    )
      .bind(subject, grade, name, parentId, level, path, nowIso(), nowIso())
      .run()
    return { id: res.meta.last_row_id, path, level }
  }

  // 学科根
  const subjectNode = await findNode(null, [subjLabel, subject])
  const parentChain: number[] = []
  let level = 1
  if (subjectNode) {
    parentChain.push(subjectNode.id)
  } else {
    const created = await insertNode(subjLabel, 0, 1)
    parentChain.push(created.id)
  }

  // 年级
  let parentId = parentChain[parentChain.length - 1]
  if (gradeLabel) {
    const gradeNode = await findNode(parentId, [gradeLabel, grade])
    level = 2
    if (gradeNode) {
      parentChain.push(gradeNode.id)
    } else {
      const created = await insertNode(gradeLabel, parentId, level)
      parentChain.push(created.id)
    }
    parentId = parentChain[parentChain.length - 1]
  }

  // 更深层挂载点（册/单元…）
  for (const seg of parentPath.split('/').map((s) => s.trim()).filter(Boolean)) {
    const node = await findNode(parentId, [seg])
    level += 1
    if (node) {
      parentChain.push(node.id)
    } else {
      const created = await insertNode(seg, parentId, level)
      parentChain.push(created.id)
    }
    parentId = parentChain[parentChain.length - 1]
  }

  return { parentId, level, path: parentChain.join('/') }
}

knowledgeRoute.post('/import', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    files?: { name: string; content: string }[]
    dryRun?: boolean
  }
  const { rows, errors } = rowsFromPayload(body)
  const valid = rows.filter((r) => r.name && r.subject && r.grade)

  // 预检：同名冲突（同学科同父同名）
  const conflicts: { name: string; subject: string; grade: string; existingId: number }[] = []
  const checked = new Set<string>()
  for (const r of valid) {
    const key = `${r.subject}|${r.grade}|${r.parentPath}|${r.name}`
    if (checked.has(key)) continue
    checked.add(key)
    // 简化：同 subject+grade+name 已存在即视为冲突
    const existing = await c.env.DB.prepare(
      `SELECT id FROM knowledge_points WHERE subject = ? AND grade = ? AND name = ? AND level >= 3 LIMIT 1`,
    )
      .bind(r.subject, r.grade, r.name)
      .first<{ id: number }>()
    if (existing) conflicts.push({ name: r.name, subject: r.subject, grade: r.grade, existingId: existing.id })
  }

  if (body.dryRun !== false) {
    return ok(c, {
      total: rows.length,
      valid: valid.length,
      errors: errors.slice(0, 50),
      conflicts: conflicts.slice(0, 50),
      conflictCount: conflicts.length,
    })
  }

  // 正式导入：跳过冲突行
  const conflictNames = new Set(conflicts.map((x) => `${x.subject}|${x.grade}|${x.name}`))
  let inserted = 0
  let skipped = conflicts.length
  const now = nowIso()

  for (const r of valid) {
    if (conflictNames.has(`${r.subject}|${r.grade}|${r.name}`)) continue
    const { parentId, level, path } = await ensureAncestors(c.env, r.subject, r.grade, r.parentPath)
    // ensureAncestors 返回的 path 已含父 id 链（不含自身），level 为父层级
    await c.env.DB.prepare(
      `INSERT INTO knowledge_points (subject, grade, name, parent_id, level, path, summary, examples_json, source, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'manual', ?, ?)`,
    )
      .bind(r.subject, r.grade, r.name, parentId, level + 1, path, r.summary, JSON.stringify(r.examples), now, now)
      .run()
    inserted++
  }

  const version = await bumpKpVersion(c.env)
  return ok(c, { inserted, skipped, errors, version }, `导入完成：新增 ${inserted}，跳过 ${skipped}`)
})
