/**
 * 导入落库（T022）：按「册」为单位做幂等写入，供分片执行路由逐册调用。
 *
 * 关键约束：
 * - 知识点用 external_ref 幂等 upsert，重复导入不产生脏数据；
 * - 题目按 (kp_id, stem_hash) 去重，重复导入不会把题库灌爆；
 * - 树层级：学科(1) → 年级(2) → 册(3) → 单元(4) → 知识点(5)，path 存祖先 id 链。
 */
import type { Env } from '../../types'
import type { NBook } from './congcong'

export type ImportStats = {
  kpNew: number
  kpUpdated: number
  kpSame: number
  qNew: number
  qSame: number
}

export function emptyStats(): ImportStats {
  return { kpNew: 0, kpUpdated: 0, kpSame: 0, qNew: 0, qSame: 0 }
}

export function mergeStats(target: ImportStats, add: ImportStats): void {
  target.kpNew += add.kpNew
  target.kpUpdated += add.kpUpdated
  target.kpSame += add.kpSame
  target.qNew += add.qNew
  target.qSame += add.qSame
}

const GRADE_LABEL: Record<string, string> = {
  g1: '一年级',
  g2: '二年级',
  g3: '三年级',
  g4: '四年级',
  g5: '五年级',
  g6: '六年级',
  g7: '七年级',
  g8: '八年级',
  g9: '九年级',
}

const nowIso = () => new Date().toISOString()

function chunks<T>(arr: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size))
  return out
}

/** 批量执行器：控制每次 batch 的语句数，避免单次 subrequest 过大 */
class BatchRunner {
  private buf: D1PreparedStatement[] = []

  constructor(private readonly db: D1Database, private readonly size = 50) {}

  async add(stmt: D1PreparedStatement): Promise<void> {
    this.buf.push(stmt)
    if (this.buf.length >= this.size) await this.flush()
  }

  async flush(): Promise<void> {
    if (!this.buf.length) return
    const run = this.buf
    this.buf = []
    await this.db.batch(run)
  }
}

type NodeInput = {
  subject: string
  grade: string
  name: string
  code: string
  parentId: number | null
  level: number
  path: string
  externalRef: string
}

async function upsertNode(env: Env, node: NodeInput): Promise<number> {
  const now = nowIso()
  const row = await env.DB.prepare(
    `INSERT INTO knowledge_points
       (subject, grade, name, code, parent_id, level, path, summary, examples_json, source, external_ref, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, '', '[]', 'import', ?, NULL, ?, ?)
     ON CONFLICT(external_ref) DO UPDATE SET
       name = excluded.name, parent_id = excluded.parent_id, path = excluded.path,
       level = excluded.level, updated_at = excluded.updated_at
     RETURNING id`,
  )
    .bind(node.subject, node.grade, node.name, node.code, node.parentId, node.level, node.path, node.externalRef, now, now)
    .first<{ id: number }>()

  if (!row) throw new Error(`节点写入失败：${node.externalRef}`)
  return row.id
}

type ExistingKp = { id: number; name: string; summaryLen: number; examplesLen: number }

async function fetchExistingKps(env: Env, refs: string[]): Promise<Map<string, ExistingKp>> {
  const map = new Map<string, ExistingKp>()
  for (const part of chunks(refs, 80)) {
    const holders = part.map(() => '?').join(',')
    const { results } = await env.DB.prepare(
      `SELECT id, external_ref, name, length(summary) AS sl, length(examples_json) AS el
         FROM knowledge_points WHERE external_ref IN (${holders})`,
    )
      .bind(...part)
      .all<{ id: number; external_ref: string; name: string; sl: number; el: number }>()
    for (const r of results ?? []) {
      map.set(r.external_ref, { id: r.id, name: r.name, summaryLen: r.sl ?? 0, examplesLen: r.el ?? 0 })
    }
  }
  return map
}

async function fetchKpIds(env: Env, refs: string[]): Promise<Map<string, number>> {
  const map = new Map<string, number>()
  for (const part of chunks(refs, 80)) {
    const holders = part.map(() => '?').join(',')
    const { results } = await env.DB.prepare(
      `SELECT id, external_ref FROM knowledge_points WHERE external_ref IN (${holders})`,
    )
      .bind(...part)
      .all<{ id: number; external_ref: string }>()
    for (const r of results ?? []) map.set(r.external_ref, r.id)
  }
  return map
}

async function fetchExistingHashes(env: Env, kpIds: number[]): Promise<Map<number, Set<string>>> {
  const map = new Map<number, Set<string>>()
  for (const part of chunks(kpIds, 80)) {
    const holders = part.map(() => '?').join(',')
    const { results } = await env.DB.prepare(
      `SELECT kp_id, stem_hash FROM questions WHERE kp_id IN (${holders})`,
    )
      .bind(...part)
      .all<{ kp_id: number; stem_hash: string }>()
    for (const r of results ?? []) {
      const set = map.get(r.kp_id) ?? new Set<string>()
      set.add(r.stem_hash)
      map.set(r.kp_id, set)
    }
  }
  return map
}

/** 导入一本教材（一个「册」），返回本次增量统计 */
export async function applyBook(env: Env, book: NBook): Promise<ImportStats> {
  const stats = emptyStats()
  const gradeLabel = GRADE_LABEL[book.grade] ?? book.grade
  const semLabel = book.semester === 'up' ? '上册' : '下册'

  // 1. 容器节点：学科 → 年级 → 册
  const subjectId = await upsertNode(env, {
    subject: book.subject,
    grade: '',
    name: subjectLabel(book.subject),
    code: `sub:${book.subject}`,
    parentId: null,
    level: 1,
    path: '',
    externalRef: `sub:${book.subject}`,
  })

  const gradeId = await upsertNode(env, {
    subject: book.subject,
    grade: book.grade,
    name: gradeLabel,
    code: `grade:${book.subject}:${book.grade}`,
    parentId: subjectId,
    level: 2,
    path: `${subjectId}`,
    externalRef: `grade:${book.subject}:${book.grade}`,
  })

  const bookId = await upsertNode(env, {
    subject: book.subject,
    grade: book.grade,
    name: book.title || `${gradeLabel}${semLabel}`,
    code: `book:${book.key}`,
    parentId: gradeId,
    level: 3,
    path: `${subjectId}/${gradeId}`,
    externalRef: `book:${book.key}`,
  })

  // 2. 单元节点
  const unitIds = new Map<string, number>()
  for (const unit of book.units) {
    const id = await upsertNode(env, {
      subject: book.subject,
      grade: book.grade,
      name: unit.title,
      code: `unit:${unit.key}`,
      parentId: bookId,
      level: 4,
      path: `${subjectId}/${gradeId}/${bookId}`,
      externalRef: `unit:${unit.key}`,
    })
    unitIds.set(unit.key, id)
  }

  // 3. 知识点：先比对已有数据，再决定插入/更新/跳过
  const allKps = book.units.flatMap((u) => u.kps.map((kp) => ({ unitKey: u.key, kp })))
  const refs = allKps.map((x) => x.kp.key)
  const existing = await fetchExistingKps(env, refs)

  const runner = new BatchRunner(env.DB)
  const now = nowIso()

  for (const { unitKey, kp } of allKps) {
    const examplesJson = JSON.stringify(kp.examples ?? [])
    const prev = existing.get(kp.key)
    const unitId = unitIds.get(unitKey)!

    if (prev) {
      const unchanged =
        prev.name === kp.name &&
        prev.summaryLen === (kp.summary ?? '').length &&
        prev.examplesLen === examplesJson.length
      if (unchanged) {
        stats.kpSame++
        continue
      }
      stats.kpUpdated++
      await runner.add(
        env.DB.prepare(
          `UPDATE knowledge_points
              SET name = ?, summary = ?, examples_json = ?, parent_id = ?, path = ?, level = 5, updated_at = ?
            WHERE id = ?`,
        ).bind(kp.name, kp.summary ?? '', examplesJson, unitId, `${subjectId}/${gradeId}/${bookId}/${unitId}`, now, prev.id),
      )
      continue
    }

    stats.kpNew++
    await runner.add(
      env.DB.prepare(
        `INSERT INTO knowledge_points
           (subject, grade, name, code, parent_id, level, path, summary, examples_json, source, external_ref, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 5, ?, ?, ?, 'import', ?, NULL, ?, ?)
         ON CONFLICT(external_ref) DO NOTHING`,
      ).bind(
        book.subject,
        book.grade,
        kp.name,
        kp.key,
        unitId,
        `${subjectId}/${gradeId}/${bookId}/${unitId}`,
        kp.summary ?? '',
        examplesJson,
        kp.key,
        now,
        now,
      ),
    )
  }
  await runner.flush()

  // 4. 题目：按 (kp_id, stem_hash) 去重后入库，标记待抽检
  const kpIds = await fetchKpIds(env, refs)
  const withQuestions = allKps.filter((x) => x.kp.questions.length > 0)
  const existingHashes = await fetchExistingHashes(
    env,
    withQuestions.map((x) => kpIds.get(x.kp.key)).filter((id): id is number => Boolean(id)),
  )

  for (const { kp } of withQuestions) {
    const kpId = kpIds.get(kp.key)
    if (!kpId) continue
    const seen = existingHashes.get(kpId) ?? new Set<string>()

    for (const q of kp.questions) {
      if (seen.has(q.stemHash)) {
        stats.qSame++
        continue
      }
      seen.add(q.stemHash)
      stats.qNew++
      await runner.add(
        env.DB.prepare(
          `INSERT INTO questions
             (kp_id, type, stem, stem_hash, options_json, answer, analysis, difficulty, source, use_count, quality_flag, confidence, created_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'import', 0, 'review', NULL, NULL, ?)`,
        ).bind(
          kpId,
          q.type,
          q.stem,
          q.stemHash,
          JSON.stringify(q.options ?? []),
          q.answer ?? '',
          q.analysis ?? '',
          q.difficulty,
          now,
        ),
      )
    }
  }
  await runner.flush()

  return stats
}

function subjectLabel(code: string): string {
  const map: Record<string, string> = {
    math: '数学',
    chinese: '语文',
    english: '英语',
    science: '科学',
    physics: '物理',
    chemistry: '化学',
  }
  return map[code] ?? code
}

/** 预检：统计新增/更新/跳过（不写库） */
export async function previewBook(env: Env, book: NBook, existing?: Map<string, ExistingKp>): Promise<ImportStats> {
  const refs = book.units.flatMap((u) => u.kps.map((k) => k.key))
  const map = existing ?? (await fetchExistingKps(env, refs))
  const stats = emptyStats()

  for (const unit of book.units) {
    for (const kp of unit.kps) {
      const prev = map.get(kp.key)
      if (!prev) {
        stats.kpNew++
        continue
      }
      const examplesJson = JSON.stringify(kp.examples ?? [])
      const unchanged =
        prev.name === kp.name &&
        prev.summaryLen === (kp.summary ?? '').length &&
        prev.examplesLen === examplesJson.length
      if (unchanged) stats.kpSame++
      else stats.kpUpdated++
      stats.qSame += kp.questions.length // 预检阶段不区分题目重复，导入时再精确计数
    }
  }
  return stats
}

type RefRow = { id: number; external_ref: string | null; name: string; sl: number; el: number }

export async function fetchAllExistingKpRefs(env: Env): Promise<Map<string, ExistingKp>> {
  const map = new Map<string, ExistingKp>()
  let cursor = 0

  for (;;) {
    const sql = cursor
      ? `SELECT id, external_ref, name, length(summary) AS sl, length(examples_json) AS el
           FROM knowledge_points WHERE source = 'import' AND id > ? ORDER BY id LIMIT 1000`
      : `SELECT id, external_ref, name, length(summary) AS sl, length(examples_json) AS el
           FROM knowledge_points WHERE source = 'import' ORDER BY id LIMIT 1000`

    const stmt = env.DB.prepare(sql)
    const page: D1Result<RefRow> = await (cursor ? stmt.bind(cursor) : stmt).all<RefRow>()
    const rows: RefRow[] = page.results ?? []

    for (const r of rows) {
      if (!r.external_ref) continue
      map.set(r.external_ref, { id: r.id, name: r.name, summaryLen: r.sl ?? 0, examplesLen: r.el ?? 0 })
    }
    if (rows.length < 1000) break
    cursor = rows[rows.length - 1].id
  }
  return map
}
