/** 试卷抽题：从主题库（含其 active 子题库）随机抽未归档题，按题型均匀分布 */
import type { Env } from '../types'
import { AppError } from '../lib/errors'

export type PaperQuestion = {
  no: number
  type: string
  stem: string
  options: { key: string; text: string }[]
  answer: string
  analysis: string
}

export type PaperInput = {
  bankId: number
  includeSubs: boolean
  difficulty: number // 0=不限 1/2/3
  count: number
  types?: string[]
}

type QRow = {
  id: number
  type: string
  stem: string
  options_json: string
  answer: string
  analysis: string
  difficulty: number
}

/**
 * 抽题：主库（自身题） + 可选子题库题合并，按题型轮转保证多样性，再截到 count。
 * 只取未归档（archived=0）且有答案的题；题量不足时按实际数量出卷。
 */
export async function pickPaperQuestions(env: Env, input: PaperInput): Promise<PaperQuestion[]> {
  const ids = [input.bankId]
  if (input.includeSubs) {
    const subs = await env.DB.prepare(
      `SELECT id FROM question_banks WHERE parent_id = ? AND status = 'active'`,
    ).bind(input.bankId).all<{ id: number }>()
    ids.push(...(subs.results ?? []).map((r) => r.id))
  }
  const marks = ids.map(() => '?').join(',')
  const where: string[] = [`q.bank_id IN (${marks})`, 'q.archived = 0', "q.answer != ''"]
  const bind: unknown[] = [...ids]
  if (input.difficulty >= 1 && input.difficulty <= 3) {
    where.push('q.difficulty = ?')
    bind.push(input.difficulty)
  }
  const types = (input.types ?? []).filter((t) => ['single', 'multi', 'judge', 'fill'].includes(t))
  if (types.length) {
    where.push(`q.type IN (${types.map(() => '?').join(',')})`)
    bind.push(...types)
  }

  // 每个 eligible 题型各取 3×count，内存里轮转，避免单一题型刷屏
  const { results } = await env.DB.prepare(
    `SELECT q.id, q.type, q.stem, q.options_json, q.answer, q.analysis, q.difficulty
       FROM questions q
      WHERE ${where.join(' AND ')}
      ORDER BY RANDOM()
      LIMIT ?`,
  ).bind(...bind, input.count * 4).all<QRow>()

  const rows = (results ?? []).map((r) => {
    let options: { key: string; text: string }[] = []
    try { options = JSON.parse(r.options_json || '[]') } catch { options = [] }
    return {
      type: r.type,
      stem: r.stem,
      options,
      answer: r.answer,
      analysis: r.analysis,
    }
  })

  // 按题型分桶后轮转
  const buckets = new Map<string, typeof rows>()
  for (const r of rows) {
    if (!buckets.has(r.type)) buckets.set(r.type, [])
    buckets.get(r.type)!.push(r)
  }
  const keys = [...buckets.keys()]
  const picked: typeof rows = []
  let round = 0
  while (picked.length < input.count && round < input.count * 4) {
    let added = false
    for (const k of keys) {
      const b = buckets.get(k)!
      if (round < b.length && picked.length < input.count) {
        picked.push(b[round])
        added = true
      }
    }
    if (!added) break
    round++
  }
  if (!picked.length) throw new AppError('NOT_FOUND', '题库暂无可导出的题目（需有答案且未归档）')

  return picked.map((q, i) => ({ no: i + 1, ...q }))
}
