/**
 * 题目结构校验与查重（T040）
 * 结构校验：题干非空、类型合法、选项数、答案在选项内、解析非空、难度合规
 * 查重：题干归一化 hash 与库内比对（stemHash 来自 lib/hash）
 */
import type { Env } from '../types'
import { stemHash } from './hash'

export const QUESTION_TYPES = ['single', 'multi', 'judge', 'fill', 'matching', 'word_order'] as const
export type QuestionType = (typeof QUESTION_TYPES)[number]

export type QuestionInput = {
  type: string
  stem: string
  options: { key: string; text: string }[]
  answer: string
  analysis: string
  difficulty: number
  confidence?: number
}

export type ValidateResult = { ok: true } | { ok: false; reason: string }

const TYPE_LABEL: Record<string, string> = {
  single: '单选',
  multi: '多选',
  judge: '判断',
  fill: '填空',
  matching: '配对',
  word_order: '连词成句',
}

export function typeLabel(t: string): string {
  return TYPE_LABEL[t] ?? t
}

/** 结构校验（不含查重） */
export function validateQuestion(q: QuestionInput): ValidateResult {
  const stem = (q.stem ?? '').trim()
  if (!stem) return { ok: false, reason: '题干为空' }
  if (stem.length > 500) return { ok: false, reason: '题干过长（>500 字）' }

  const type = (q.type ?? '').trim()
  if (!QUESTION_TYPES.includes(type as QuestionType)) {
    return { ok: false, reason: `未知题型：${type || '空'}` }
  }

  const answer = (q.answer ?? '').trim()
  if (!answer) return { ok: false, reason: '答案为空' }

  if (type === 'judge') {
    if (!['true', 'false'].includes(answer)) return { ok: false, reason: `判断题答案必须是 true/false，实际「${answer}」` }
  } else if (type === 'single' || type === 'multi') {
    const options = q.options ?? []
    if (options.length < 2) return { ok: false, reason: '选择题至少需要 2 个选项' }
    if (options.length > 8) return { ok: false, reason: '选项超过 8 个' }
    if (options.some((o) => !o.text?.trim())) return { ok: false, reason: '存在空选项' }
    const keys = new Set(options.map((o) => o.key))
    const answerKeys = answer.split(',').map((s) => s.trim()).filter(Boolean)
    if (!answerKeys.length) return { ok: false, reason: '答案为空' }
    if (type === 'single' && answerKeys.length !== 1) return { ok: false, reason: '单选题答案只能有一个' }
    for (const k of answerKeys) {
      if (!keys.has(k)) return { ok: false, reason: `答案「${k}」不在选项 ${[...keys].join('/')} 内` }
    }
  } else if (type === 'fill') {
    // 填空：答案任意非空文本（可含多个空答案用 | 分隔）
    if (answer.length > 200) return { ok: false, reason: '填空答案过长' }
  } else if (type === 'matching' || type === 'word_order') {
    if (answer.length > 500) return { ok: false, reason: '答案过长' }
  }

  if (!(q.analysis ?? '').trim()) return { ok: false, reason: '解析为空' }

  const d = Number(q.difficulty)
  if (!Number.isFinite(d) || d < 1 || d > 3) return { ok: false, reason: `难度必须是 1–3，实际 ${q.difficulty}` }

  return { ok: true }
}

/** 与库内及同批次查重：返回重复的已存在题目 id */
export async function findDuplicates(env: Env, kpId: number, hashes: string[]): Promise<Map<string, number>> {
  const map = new Map<string, number>()
  if (!hashes.length) return map
  const uniq = [...new Set(hashes)]
  // 分批避免 SQL 变量上限
  for (let i = 0; i < uniq.length; i += 50) {
    const chunk = uniq.slice(i, i + 50)
    const marks = Array.from({ length: chunk.length }, () => '?').join(',')
    const { results } = await env.DB.prepare(`SELECT id, stem_hash FROM questions WHERE kp_id = ? AND stem_hash IN (${marks})`)
      .bind(kpId, ...chunk)
      .all<{ id: number; stem_hash: string }>()
    for (const r of results ?? []) map.set(r.stem_hash, r.id)
  }
  return map
}

/** 便捷：算题干 hash */
export function hashOf(stem: string): string {
  return stemHash(stem)
}
