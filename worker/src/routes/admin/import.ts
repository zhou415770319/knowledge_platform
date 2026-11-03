import { Hono } from 'hono'
import type { AppEnv } from '../../types'
import { requireAuth, requireRole } from '../../middleware/auth'
import { ok } from '../../lib/response'
import { AppError } from '../../lib/errors'
import { parseFiles, summarize, type NBook, type RawFile } from '../../services/import/congcong'
import { applyBook, emptyStats, fetchAllExistingKpRefs, mergeStats, previewBook, type ImportStats } from '../../services/import/apply'

export const adminImportRoute = new Hono<AppEnv>()

adminImportRoute.use('*', requireAuth, requireRole('admin'))

const MAX_PAYLOAD_BYTES = 40 * 1024 * 1024
const DEFAULT_DATASET_VERSION = 'v1.8.3'
const nowIso = () => new Date().toISOString()

type BookMeta = {
  key: string
  title: string
  subject: string
  grade: string
  semester: string
  units: number
  kps: number
  questions: number
  kpNew: number
  kpUpdated: number
  kpSame: number
}

type SessionIndex = {
  sid: string
  datasetVersion: string
  createdAt: string
  books: BookMeta[]
  parse: {
    files: number
    outlineFiles: number
    quizFiles: number
    orphanQuizzes: number
    autoCreatedKps?: number
    skippedFiles: { name: string; reason: string }[]
  }
}

type SessionState = {
  cursor: number
  done: boolean
  stats: ImportStats
  errors: string[]
  startedAt: string
  finishedAt?: string
}

const stateKey = (sid: string) => `import:state:${sid}`

async function readState(env: AppEnv['Bindings'], sid: string): Promise<SessionState> {
  const raw = await env.CACHE.get(stateKey(sid), 'json')
  if (raw) return raw as SessionState
  return { cursor: 0, done: false, stats: emptyStats(), errors: [], startedAt: nowIso() }
}

async function writeState(env: AppEnv['Bindings'], sid: string, state: SessionState): Promise<void> {
  await env.CACHE.put(stateKey(sid), JSON.stringify(state), { expirationTtl: 86400 })
}

async function readIndex(env: AppEnv['Bindings'], sid: string): Promise<SessionIndex | null> {
  const obj = await env.BUCKET.get(`import/${sid}/index.json`)
  if (!obj) return null
  return (await obj.json()) as SessionIndex
}

async function setSetting(env: AppEnv['Bindings'], key: string, value: string): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  )
    .bind(key, value, nowIso())
    .run()
}

/* ------------------------------ 数据源信息 ------------------------------ */

adminImportRoute.get('/source', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT key, value FROM settings WHERE key LIKE 'dataset_%' OR key = 'dict_version'`,
  ).all<{ key: string; value: string }>()
  const settings = Object.fromEntries((results ?? []).map((r) => [r.key, r.value]))

  const [kpCount, qCount] = await Promise.all([
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM knowledge_points WHERE source = 'import' AND level = 5`).first<{ n: number }>(),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM questions WHERE source = 'import'`).first<{ n: number }>(),
  ])

  return ok(c, {
    source: {
      name: 'congcong-school（聪聪学堂）',
      repo: 'https://github.com/wuwangzhang1216/congcong-school',
      release: 'v1.8.3',
      license: '代码 MIT；教材大纲与题目内容权利未明示（源自人教版/统编版教材 PDF）',
      usage: '教学 / 研究用途可用；商业使用需自建内容或取得授权',
    },
    dataset: {
      version: settings.dataset_version ?? '',
      importedAt: settings.dataset_imported_at ?? '',
      kpCount: kpCount?.n ?? 0,
      questionCount: qCount?.n ?? 0,
      report: settings.dataset_report ? safeParse(settings.dataset_report) : null,
    },
  })
})

/* -------------------------------- 预检 -------------------------------- */

adminImportRoute.post('/preview', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    files?: { name?: string; content?: string }[]
    datasetVersion?: string
  }

  const files = (body.files ?? []).filter((f) => f && typeof f.content === 'string') as RawFile[]
  if (!files.length) throw new AppError('VALIDATION_ERROR', '请选择要导入的 JSON 文件')

  const bytes = files.reduce((n, f) => n + f.content.length, 0)
  if (bytes > MAX_PAYLOAD_BYTES) {
    throw new AppError('VALIDATION_ERROR', `文件总大小超过 40MB（当前 ${(bytes / 1024 / 1024).toFixed(1)}MB），请分学科分批导入`)
  }

  const { books, stats } = parseFiles(files)
  if (!books.length) {
    throw new AppError(
      'VALIDATION_ERROR',
      `没有解析出可用的大纲数据。跳过文件 ${stats.skippedFiles.length} 个：${stats.skippedFiles
        .slice(0, 3)
        .map((s) => `${s.name}（${s.reason}）`)
        .join('；')}`,
    )
  }

  const existing = await fetchAllExistingKpRefs(c.env)
  const bookMetas: BookMeta[] = []
  const totals: ImportStats = emptyStats()

  for (const book of books) {
    const s = await previewBook(c.env, book, existing)
    const sum = summarize([book])
    bookMetas.push({
      key: book.key,
      title: book.title,
      subject: book.subject,
      grade: book.grade,
      semester: book.semester,
      units: sum.units,
      kps: sum.kps,
      questions: sum.questions,
      kpNew: s.kpNew,
      kpUpdated: s.kpUpdated,
      kpSame: s.kpSame,
    })
    mergeStats(totals, s)
  }

  // 落 R2：预检与执行分离，执行阶段按册分片读取
  const sid = `imp_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
  const index: SessionIndex = {
    sid,
    datasetVersion: body.datasetVersion?.trim() || DEFAULT_DATASET_VERSION,
    createdAt: nowIso(),
    books: bookMetas,
    parse: {
      files: stats.files,
      outlineFiles: stats.outlineFiles,
      quizFiles: stats.quizFiles,
      orphanQuizzes: stats.orphanQuizzes,
      autoCreatedKps: stats.autoCreatedKps,
      skippedFiles: stats.skippedFiles.slice(0, 20),
    },
  }

  await c.env.BUCKET.put(`import/${sid}/index.json`, JSON.stringify(index))
  for (let i = 0; i < books.length; i++) {
    await c.env.BUCKET.put(`import/${sid}/book-${i}.json`, JSON.stringify(books[i] satisfies NBook))
  }
  await writeState(c.env, sid, { cursor: 0, done: false, stats: emptyStats(), errors: [], startedAt: nowIso() })

  const totalsSum = summarize(books)
  return ok(
    c,
    {
      sid,
      datasetVersion: index.datasetVersion,
      preview: {
        ...totalsSum,
        kpNew: totals.kpNew,
        kpUpdated: totals.kpUpdated,
        kpSame: totals.kpSame,
        payloadBytes: bytes,
      },
      books: bookMetas,
      parse: index.parse,
    },
    '预检完成',
  )
})

/* -------------------------------- 执行 -------------------------------- */

adminImportRoute.post('/run', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { sid?: string; maxBooks?: number }
  const sid = (body.sid ?? '').trim()
  if (!sid) throw new AppError('VALIDATION_ERROR', '缺少导入会话 ID')

  const index = await readIndex(c.env, sid)
  if (!index) throw new AppError('NOT_FOUND', '导入会话已过期，请重新预检')

  const state = await readState(c.env, sid)
  if (state.done) {
    return ok(c, { done: true, cursor: state.cursor, total: index.books.length, stats: state.stats, errors: state.errors })
  }

  const maxBooks = Math.min(Math.max(Number(body.maxBooks) || 1, 1), 6)
  const total = index.books.length
  const startedAt = Date.now()
  const processed: string[] = []

  while (state.cursor < total && processed.length < maxBooks) {
    const i = state.cursor
    const obj = await c.env.BUCKET.get(`import/${sid}/book-${i}.json`)
    if (!obj) {
      state.errors.push(`第 ${i + 1} 册数据丢失，已跳过`)
      state.cursor++
      continue
    }
    const book = (await obj.json()) as NBook
    try {
      const s = await applyBook(c.env, book)
      mergeStats(state.stats, s)
      processed.push(book.key)
    } catch (e) {
      state.errors.push(`${book.title}：${(e as Error).message.slice(0, 160)}`)
    }
    state.cursor++
  }

  const done = state.cursor >= total
  if (done) {
    state.done = true
    state.finishedAt = nowIso()
    await setSetting(c.env, 'dataset_version', index.datasetVersion)
    await setSetting(c.env, 'dataset_source', 'congcong-school')
    await setSetting(c.env, 'dataset_license', 'MIT(code) / content-rights-unspecified')
    await setSetting(c.env, 'dataset_imported_at', state.finishedAt)
    await setSetting(
      c.env,
      'dataset_report',
      JSON.stringify({ ...state.stats, books: total, datasetVersion: index.datasetVersion }),
    )
  }
  await writeState(c.env, sid, state)

  return ok(c, {
    done,
    cursor: state.cursor,
    total,
    processed,
    stats: state.stats,
    errors: state.errors.slice(-10),
    elapsedMs: Date.now() - startedAt,
  })
})

/* ------------------------------ 会话状态 ------------------------------ */

adminImportRoute.get('/state/:sid', async (c) => {
  const sid = c.req.param('sid')
  const index = await readIndex(c.env, sid)
  if (!index) throw new AppError('NOT_FOUND', '导入会话已过期')
  const state = await readState(c.env, sid)
  return ok(c, { index, state })
})

/* ------------------------ 清空导入数据（维护用） ------------------------ */

adminImportRoute.post('/reset', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { confirm?: string }
  if (body.confirm !== 'RESET') throw new AppError('VALIDATION_ERROR', '请输入 RESET 以确认清空导入数据')

  const ids = await c.env.DB.prepare(`SELECT id FROM knowledge_points WHERE source = 'import'`).all<{ id: number }>()
  const list = (ids.results ?? []).map((r) => r.id)

  for (let i = 0; i < list.length; i += 50) {
    const part = list.slice(i, i + 50)
    const holders = part.map(() => '?').join(',')
    await c.env.DB.batch([
      c.env.DB.prepare(`DELETE FROM questions WHERE kp_id IN (${holders})`).bind(...part),
      c.env.DB.prepare(`DELETE FROM knowledge_points WHERE id IN (${holders})`).bind(...part),
    ])
  }

  await c.env.DB.prepare(
    `DELETE FROM settings WHERE key IN ('dataset_version','dataset_imported_at','dataset_report')`,
  ).run()

  return ok(c, { deleted: list.length }, `已清空 ${list.length} 条导入节点`)
})

function safeParse(s: string): unknown {
  try {
    return JSON.parse(s)
  } catch {
    return null
  }
}
