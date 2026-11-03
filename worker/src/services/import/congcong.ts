/**
 * congcong-school 数据解析（T022）
 *
 * 真实数据结构（Release v1.8.3，data.zip）：
 *   data/books/{bookId}/outline.json      → { textbook, units:[{ unit_number, title, knowledge_points:[{name,description,difficulty}] }] }
 *   data/books/{bookId}/lessons/{id}.json → { id, title, bookId, unitNumber, questions[], knowledge{...} }
 *
 * 注意：outline 里的知识点没有 id，需按 `{bookId}-u{unit}-kp{index+1}` 生成，
 * 与 lessons 文件名对齐；对不上的课时（历史遗留 kp4/5/6）会自动补建知识点，避免丢题。
 */
import { stemHash } from '../../lib/hash'

export type RawFile = { name: string; content: string }

export type NQuestion = {
  type: string
  stem: string
  stemHash: string
  options: { key: string; text: string }[]
  answer: string
  analysis: string
  difficulty: number
}

export type NKp = {
  key: string
  name: string
  summary: string
  examples: { q: string; a: string }[]
  difficulty: number
  questions: NQuestion[]
}

export type NUnit = { key: string; title: string; kps: NKp[] }

export type NBook = {
  key: string
  subject: string
  grade: string
  semester: 'up' | 'down'
  title: string
  units: NUnit[]
}

export type ParseStats = {
  files: number
  outlineFiles: number
  quizFiles: number
  skippedFiles: { name: string; reason: string }[]
  orphanQuizzes: number
  autoCreatedKps: number
  duplicateKpKeys: number
}

export type ParseResult = { books: NBook[]; stats: ParseStats }

const SUBJECT_MAP: Record<string, string> = {
  数学: 'math',
  math: 'math',
  mathematics: 'math',
  语文: 'chinese',
  chinese: 'chinese',
  英语: 'english',
  english: 'english',
  科学: 'science',
  science: 'science',
  物理: 'physics',
  physics: 'physics',
  化学: 'chemistry',
  chemistry: 'chemistry',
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

const QUESTION_TYPE_MAP: Record<string, string> = {
  choice: 'single',
  single: 'single',
  single_choice: 'single',
  'single-choice': 'single',
  multi: 'multi',
  multiple_choice: 'multi',
  true_false: 'judge',
  truefalse: 'judge',
  judgement: 'judge',
  judge: 'judge',
  fill_blank: 'fill',
  fill: 'fill',
  fill_blank_text: 'fill',
  calculation: 'fill',
  matching: 'matching',
  match: 'matching',
  word_order: 'word_order',
  wordorder: 'word_order',
  ordering: 'word_order',
}

const TRUE_WORDS = new Set(['对', '正确', '√', 'true', 't', 'yes', '是'])
const FALSE_WORDS = new Set(['错', '错误', '×', 'x', 'false', 'f', 'no', '否'])

function get(o: unknown, ...keys: string[]): unknown {
  if (!o || typeof o !== 'object') return undefined
  for (const k of keys) {
    const v = (o as Record<string, unknown>)[k]
    if (v !== undefined && v !== null && v !== '') return v
  }
  return undefined
}

function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : []
}

function toText(v: unknown): string {
  if (v === undefined || v === null) return ''
  if (typeof v === 'string') return v.trim()
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  if (Array.isArray(v)) return v.map((x) => toText(x)).filter(Boolean).join('；')
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>
    return toText(get(o, 'text', 'content', 'value', 'name', 'point', 'mistake'))
  }
  return ''
}

/** 从文件相对路径里取 book 目录名：data/books/g1up/lessons/x.json → g1up */
function bookIdFromPath(fileName: string): string {
  const m = /books\/([^/\\]+)\//.exec(fileName)
  if (m) return m[1]
  const m2 = /([a-z]+-)?g[1-9](?:up|down)(?:-[a-z0-9-]+)?/i.exec(fileName)
  return m2 ? m2[0] : ''
}

type BookMeta = { subject: string; grade: string; semester: 'up' | 'down'; title: string }

function metaFromBookId(bookId: string, fileName: string, textbook?: string): BookMeta {
  const probe = `${bookId} ${fileName}`.toLowerCase()

  let subject = 'math'
  const subjHit = /^([a-z]+)-g[1-9]/.exec(bookId.toLowerCase())
  if (subjHit && SUBJECT_MAP[subjHit[1]]) subject = SUBJECT_MAP[subjHit[1]]
  else {
    for (const [k, code] of Object.entries(SUBJECT_MAP)) {
      if (new RegExp(`(^|[-/])${k}([-/]|$)`).test(probe)) {
        subject = code
        break
      }
    }
  }

  const g = /g([1-9])(up|down)?/.exec(bookId.toLowerCase())
  const grade = g ? `g${g[1]}` : 'g1'
  const semester: 'up' | 'down' = g && g[2] === 'down' ? 'down' : 'up'

  const title = textbook && textbook.trim() ? textbook.trim() : `${GRADE_LABEL[grade] ?? grade}${semester === 'up' ? '上册' : '下册'}`
  return { subject, grade, semester, title }
}

function normDifficulty(v: unknown): number {
  const n = Number(v)
  if (!Number.isFinite(n)) return 2
  if (n <= 2) return 1
  if (n <= 3) return 2
  return 3
}

function normType(v: unknown): string {
  const raw = String(v ?? '').trim().toLowerCase()
  return QUESTION_TYPE_MAP[raw] ?? (raw.includes('match') ? 'matching' : raw.includes('order') ? 'word_order' : 'single')
}

function letter(i: number): string {
  return String.fromCharCode(65 + (i % 26))
}

function normOptions(v: unknown): { key: string; text: string }[] {
  if (!v) return []
  if (Array.isArray(v)) {
    return v
      .map((item, i) => {
        if (typeof item === 'string' || typeof item === 'number') return { key: letter(i), text: String(item) }
        const key = String(get(item, 'key', 'label', 'id', 'option') ?? letter(i))
        const text = toText(get(item, 'text', 'content', 'value', 'option_text')) || String(get(item, 'value') ?? '')
        return { key, text }
      })
      .filter((o) => o.text)
  }
  if (typeof v === 'object') {
    return Object.entries(v as Record<string, unknown>)
      .map(([k, val]) => ({ key: k, text: toText(val) || String(val ?? '') }))
      .filter((o) => o.text)
  }
  return []
}

function normAnswer(v: unknown, options: { key: string; text: string }[], type: string): string {
  if (v === undefined || v === null) return ''
  if (Array.isArray(v)) return v.map((x) => normAnswer(x, options, type)).filter(Boolean).join(',')

  if (typeof v === 'boolean') return v ? 'true' : 'false'
  const raw = String(v).trim()
  if (!raw) return ''

  if (type === 'judge') {
    const low = raw.toLowerCase()
    if (TRUE_WORDS.has(low)) return 'true'
    if (FALSE_WORDS.has(low)) return 'false'
  }

  // 数据集里的选择题答案常常直接给选项文本，这里回填成选项 key，统一判分口径
  if (options.length) {
    const byText = options.find((o) => o.text === raw)
    if (byText) return byText.key
    const byKey = options.find((o) => o.key.toUpperCase() === raw.toUpperCase())
    if (byKey) return byKey.key
  }
  if (/^[a-z]$/i.test(raw)) return raw.toUpperCase()
  return raw
}

function normQuestion(raw: unknown): NQuestion | null {
  const stem = toText(get(raw, 'question', 'stem', 'content', 'text', 'title'))
  if (!stem) return null
  const type = normType(get(raw, 'type', 'question_type', 'kind', 'questionType'))
  const options = normOptions(get(raw, 'options', 'choices', 'options_list'))
  const answer = normAnswer(get(raw, 'answer', 'correct_answer', 'correctAnswer', 'solution', 'answers'), options, type)
  const analysis = toText(get(raw, 'explanation', 'analysis', 'comment', 'parsing'))

  return {
    type,
    stem,
    stemHash: stemHash(stem),
    options,
    answer,
    analysis,
    difficulty: normDifficulty(get(raw, 'difficulty', 'level', 'difficulty_level')),
  }
}

function buildSummary(raw: unknown): { summary: string; examples: { q: string; a: string }[] } {
  if (!raw) return { summary: '', examples: [] }
  if (typeof raw === 'string') return { summary: raw.trim(), examples: [] }

  const o = raw as Record<string, unknown>
  const lines: string[] = []
  const push = (label: string, v: unknown) => {
    const t = toText(v)
    if (t) lines.push(`${label}：${t}`)
  }
  push('核心概念', get(o, 'core_concept', 'coreConcept', 'concept'))
  push('关键公式', get(o, 'key_formula', 'keyFormula', 'formula'))
  push('易错点', get(o, 'common_mistakes', 'commonMistakes', 'mistakes'))
  push('学习提示', get(o, 'tips', 'tip', 'hint'))

  const examples: { q: string; a: string }[] = []
  for (const m of asArray(get(o, 'common_mistakes', 'commonMistakes'))) {
    if (typeof m === 'string') examples.push({ q: `易错示例：${m}`, a: '' })
    else {
      const q = toText(get(m, 'mistake', 'question', 'point', 'wrong'))
      const a = toText(get(m, 'correction', 'answer', 'fix', 'right'))
      if (q) examples.push({ q, a })
    }
  }
  for (const e of asArray(get(o, 'examples', 'practice', 'practice_examples'))) {
    const q = toText(get(e, 'question', 'stem', 'q'))
    const a = toText(get(e, 'answer', 'solution', 'a'))
    if (q) examples.push({ q, a })
  }

  return { summary: lines.join('\n'), examples: examples.slice(0, 10) }
}

function makeKp(raw: unknown, key: string): NKp | null {
  const name = toText(get(raw, 'name', 'title', 'point', 'knowledge_point'))
  if (!name) return null
  return {
    key,
    name,
    summary: toText(get(raw, 'description', 'summary', 'desc')),
    examples: [],
    difficulty: normDifficulty(get(raw, 'difficulty')),
    questions: [],
  }
}

type OutlineEntry = { book: NBook }
type QuizEntry = {
  lessonId: string
  bookId: string
  unitNumber: number
  unitTitle: string
  title: string
  summary: string
  examples: { q: string; a: string }[]
  questions: NQuestion[]
}

function parseOutline(raw: unknown, fileName: string): OutlineEntry | null {
  const bookNode = get(raw, 'book', 'book_info', 'meta') as Record<string, unknown> | undefined
  const bookId =
    String(get(bookNode ?? {}, 'id', 'book_id', 'bookId', 'code') ?? '') || bookIdFromPath(fileName) || 'unknown-book'
  const textbook = String(get(raw, 'textbook', 'title', 'name') ?? get(bookNode ?? {}, 'title') ?? '')
  const meta = metaFromBookId(bookId, fileName, textbook)

  const book: NBook = { key: bookId, ...meta, units: [] }

  const unitList = asArray(get(raw, 'units', 'unit_list', 'chapters'))
  if (unitList.length) {
    unitList.forEach((u, ui) => {
      const unitNo = Number(get(u, 'unit_number', 'number', 'index') ?? ui + 1)
      const unitKey = `${bookId}-u${unitNo}`
      const kpRaw = asArray(get(u, 'knowledge_points', 'knowledgePoints', 'points', 'kps', 'lessons'))
      const kps = kpRaw
        .map((k, ki) => makeKp(k, `${unitKey}-kp${ki + 1}`))
        .filter((k): k is NKp => Boolean(k))
      book.units.push({
        key: unitKey,
        title: toText(get(u, 'title', 'name', 'unit_title')) || `第${unitNo}单元`,
        kps,
      })
    })
  } else {
    const kp = makeKp(raw, `${bookId}-u1-kp1`)
    if (!kp) return null
    book.units.push({ key: `${bookId}-u1`, title: '未分单元', kps: [kp] })
  }

  return { book }
}

function parseLesson(raw: unknown, fileName: string): QuizEntry | null {
  const questions = asArray(get(raw, 'questions', 'quiz', 'items', 'exercises'))
  const lessonId = String(get(raw, 'id', 'lesson_id', 'lessonId', 'kp_id') ?? '')
  if (!questions.length && !lessonId) return null

  const { summary, examples } = buildSummary(get(raw, 'knowledge', 'knowledge_summary', 'summary'))
  const normalized = questions.map((q) => normQuestion(q)).filter((q): q is NQuestion => Boolean(q))

  return {
    lessonId,
    bookId: String(get(raw, 'bookId', 'book_id') ?? bookIdFromPath(fileName) ?? ''),
    unitNumber: Number(get(raw, 'unitNumber', 'unit_number') ?? 0),
    unitTitle: toText(get(raw, 'unitTitle', 'unit_title')),
    title: toText(get(raw, 'title', 'name')),
    summary,
    examples,
    questions: normalized,
  }
}

/** 解析上传的 JSON 文件集合 → 归一化教材树 */
export function parseFiles(files: RawFile[]): ParseResult {
  const stats: ParseStats = {
    files: files.length,
    outlineFiles: 0,
    quizFiles: 0,
    skippedFiles: [],
    orphanQuizzes: 0,
    autoCreatedKps: 0,
    duplicateKpKeys: 0,
  }

  const books = new Map<string, NBook>()
  const quizzes: QuizEntry[] = []

  const handleJson = (raw: unknown, fileName: string) => {
    if (Array.isArray(raw)) {
      raw.forEach((item) => handleJson(item, fileName))
      return
    }
    if (!raw || typeof raw !== 'object') {
      stats.skippedFiles.push({ name: fileName, reason: '不是对象结构' })
      return
    }

    const hasUnits = Array.isArray(get(raw, 'units', 'unit_list', 'chapters'))
    const hasQuestions = Array.isArray(get(raw, 'questions', 'quiz', 'items'))

    if (hasUnits) {
      const parsed = parseOutline(raw, fileName)
      if (!parsed) {
        stats.skippedFiles.push({ name: fileName, reason: '大纲中没有可识别的知识点' })
        return
      }
      stats.outlineFiles++
      const existing = books.get(parsed.book.key)
      if (existing) {
        const unitKeys = new Set(existing.units.map((u) => u.key))
        for (const u of parsed.book.units) if (!unitKeys.has(u.key)) existing.units.push(u)
      } else {
        books.set(parsed.book.key, parsed.book)
      }
      return
    }

    if (hasQuestions) {
      const q = parseLesson(raw, fileName)
      if (!q) {
        stats.skippedFiles.push({ name: fileName, reason: '题目文件无法解析' })
        return
      }
      stats.quizFiles++
      quizzes.push(q)
      return
    }

    stats.skippedFiles.push({ name: fileName, reason: '既不是大纲也不是题目文件' })
  }

  files.forEach((f) => {
    let raw: unknown
    try {
      raw = JSON.parse(f.content.replace(/^\uFEFF/, ''))
    } catch (e) {
      stats.skippedFiles.push({ name: f.name, reason: `JSON 解析失败：${(e as Error).message.slice(0, 80)}` })
      return
    }
    handleJson(raw, f.name)
  })

  // 建索引：lessonId → KP
  const kpIndex = new Map<string, NKp>()
  for (const book of books.values()) {
    for (const unit of book.units) {
      for (const kp of unit.kps) {
        if (kpIndex.has(kp.key)) {
          stats.duplicateKpKeys++
          continue
        }
        kpIndex.set(kp.key, kp)
      }
    }
  }

  for (const quiz of quizzes) {
    let kp = quiz.lessonId ? kpIndex.get(quiz.lessonId) : undefined

    // 大纲里没有对应知识点（历史遗留课时）→ 自动补建，保证题目不丢
    if (!kp && quiz.lessonId && quiz.bookId) {
      const book = books.get(quiz.bookId)
      if (book) {
        let unit = book.units.find((u) => u.key === `${book.key}-u${quiz.unitNumber}`)
        if (!unit) {
          unit = { key: `${book.key}-u${quiz.unitNumber}`, title: quiz.unitTitle || `第${quiz.unitNumber}单元`, kps: [] }
          book.units.push(unit)
        }
        const created: NKp = {
          key: quiz.lessonId,
          name: quiz.title || quiz.lessonId,
          summary: quiz.summary,
          examples: [],
          difficulty: 2,
          questions: [],
        }
        unit.kps.push(created)
        kpIndex.set(created.key, created)
        kp = created
        stats.autoCreatedKps++
      }
    }

    if (!kp) {
      stats.orphanQuizzes++
      continue
    }

    const seen = new Set(kp.questions.map((q) => q.stemHash))
    for (const q of quiz.questions) {
      if (seen.has(q.stemHash)) continue
      seen.add(q.stemHash)
      kp.questions.push(q)
    }
    // 课时里的 knowledge 结构更完整（核心概念/关键公式/易错点/提示），优先于大纲 description
    if (quiz.summary) kp.summary = quiz.summary
    if (quiz.examples.length) {
      const existing = new Set(kp.examples.map((e) => e.q))
      for (const e of quiz.examples) if (!existing.has(e.q)) kp.examples.push(e)
    }
  }

  const list = [...books.values()].sort((a, b) => a.key.localeCompare(b.key))
  return { books: list, stats }
}

/** 预估规模（用于预检报告） */
export function summarize(books: NBook[]) {
  let units = 0
  let kps = 0
  let questions = 0
  for (const b of books) {
    units += b.units.length
    for (const u of b.units) {
      kps += u.kps.length
      for (const k of u.kps) questions += k.questions.length
    }
  }
  return { books: books.length, units, kps, questions }
}
