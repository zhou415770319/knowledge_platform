/**
 * 抽题服务（T045）—— 生成游戏的取题策略（宪法 P3 题库优先 + 功能分析 §7.2）
 *
 * pick(kpId, need, difficulty)：
 *  1. fresh 池：use_count < 3 且未打回（quality_flag ≠ review）且难度在目标 ±1 →
 *     ORDER BY use_count ASC, last_used_at ASC, RANDOM()（用得少的优先）
 *  2. 不足时走 ensureSupply（AI 补题，受 50 题上限约束），补后重查 fresh 池
 *  3. 仍不足：用「已用满 3 次」的旧题兜底（保证能开局），任何难度放宽
 *  4. 选中题目：写 question_usages、use_count += 1、last_used_at
 *
 * 返回 picked 题目列表（含快照所需字段）、shortfall（最终缺口）、genMode（bank/ai/mixed）。
 */
import type { Env } from '../types'
import { ensureSupply } from './question-bank'

export const FRESH_USE_LIMIT = 3

export type PickedQuestion = {
  id: number
  type: string
  stem: string
  options: { key: string; text: string }[]
  answer: string
  analysis: string
  difficulty: number
}

type QRow = {
  id: number
  type: string
  stem: string
  options_json: string
  answer: string
  analysis: string
  difficulty: number
  use_count: number
}

function toPicked(r: QRow): PickedQuestion {
  let options: { key: string; text: string }[] = []
  try {
    options = JSON.parse(r.options_json || '[]')
  } catch {
    options = []
  }
  return {
    id: r.id,
    type: r.type,
    stem: r.stem,
    options,
    answer: r.answer,
    analysis: r.analysis,
    difficulty: r.difficulty,
  }
}

async function queryFresh(env: Env, kpId: number, difficulty: number, limit: number, excludeIds: number[] = []): Promise<QRow[]> {
  if (limit <= 0) return []
  const excludeSql = excludeIds.length ? `AND id NOT IN (${excludeIds.map(() => '?').join(',')})` : ''
  const { results } = await env.DB.prepare(
    `SELECT id, type, stem, options_json, answer, analysis, difficulty, use_count
       FROM questions
      WHERE kp_id = ? AND use_count < ? AND (quality_flag IS NULL OR quality_flag = '')
        AND difficulty BETWEEN ? AND ? ${excludeSql}
      ORDER BY use_count ASC, COALESCE(last_used_at, '') ASC, RANDOM()
      LIMIT ?`,
  )
    .bind(kpId, FRESH_USE_LIMIT, Math.max(1, difficulty - 1), Math.min(3, difficulty + 1), ...excludeIds, limit)
    .all<QRow>()
  return results ?? []
}

/** 兜底：已用满的旧题，任何难度（题库实在没新的了，保证能开局） */
async function queryFallback(env: Env, kpId: number, excludeIds: number[], limit: number): Promise<QRow[]> {
  if (limit <= 0) return []
  const { results } = await env.DB.prepare(
    `SELECT id, type, stem, options_json, answer, analysis, difficulty, use_count
       FROM questions
      WHERE kp_id = ? ${excludeIds.length ? `AND id NOT IN (${excludeIds.map(() => '?').join(',')})` : ''}
      ORDER BY use_count ASC, COALESCE(last_used_at, '') ASC, RANDOM()
      LIMIT ?`,
  )
    .bind(kpId, ...excludeIds, limit)
    .all<QRow>()
  return results ?? []
}

export type PickResult = {
  picked: PickedQuestion[]
  shortfall: number // 最终缺口（>0 时前端应提示「题量不足 n/need」）
  genMode: 'bank' | 'ai' | 'mixed'
  bankBefore: number
  aiGenerated: number
  supplyCapped: boolean
}

/**
 * 抽题主入口。调用方在建游戏事务前调用；返回已扣使用次数的题目。
 * 注意：本服务自带扣次写入；若建游戏后续步骤失败，扣次已发生——
 * 可接受（use_count 多计一次只影响淘汰进度，不影响正确性）。
 */
export async function pickQuestions(
  env: Env,
  kpId: number,
  need: number,
  difficulty: number,
  kpInfo: { subject: string; grade: string; name: string; summary?: string },
  opts: { excludeIds?: number[] } = {},
): Promise<PickResult> {
  const excludeIds = opts.excludeIds ?? []
  const bankBefore = (
    await env.DB.prepare(`SELECT COUNT(*) AS n FROM questions WHERE kp_id = ?`).bind(kpId).first<{ n: number }>()
  )?.n ?? 0

  const rows: QRow[] = []
  let genMode: PickResult['genMode'] = 'bank'
  let aiGenerated = 0
  let supplyCapped = false

  // 1. 先抽 fresh 池（排除指定题目，如复习局的原始错题）
  const fresh = await queryFresh(env, kpId, difficulty, need, excludeIds)
  rows.push(...fresh)

  // 2. 不够 → AI 补题（ensureSupply 内部处理 50 上限与 AI 失败），再重查
  if (rows.length < need) {
    const remain = need - rows.length
    const supply = await ensureSupply(env, kpId, remain, difficulty, kpInfo).catch(() => null)
    if (supply) {
      supplyCapped = supply.capped
      aiGenerated = supply.generated
      if (supply.generated > 0) genMode = rows.length > 0 ? 'mixed' : 'ai'
    }
    if (rows.length < need) {
      const avoid = rows.map((r) => r.id)
      const more = (await queryFresh(env, kpId, difficulty, need - rows.length, [...avoid, ...excludeIds]))
      rows.push(...more)
    }
  }

  // 3. 仍不足 → 旧题兜底（任何难度，含已用满的）
  if (rows.length < need) {
    const avoid = [...rows.map((r) => r.id), ...excludeIds]
    rows.push(...(await queryFallback(env, kpId, avoid, need - rows.length)))
  }

  // 4. 扣次：use_count += 1、last_used_at（question_usages 等拿到 gameId 后由调用方补写）
  const now = new Date().toISOString()
  if (rows.length) {
    await env.DB.batch([
      ...rows.map((r) =>
        env.DB
          .prepare(`UPDATE questions SET use_count = use_count + 1, last_used_at = ? WHERE id = ?`)
          .bind(now, r.id),
      ),
    ])
  }

  const picked = rows.map(toPicked)
  return { picked, shortfall: Math.max(0, need - picked.length), genMode, bankBefore, aiGenerated, supplyCapped }
}

/** 拿到 gameId 后补写 question_usages（在 game-create 里调用） */
export async function recordUsages(env: Env, gameId: number, questionIds: number[]): Promise<void> {
  if (!questionIds.length) return
  await env.DB.batch(
    questionIds.map((qid) =>
      env.DB
        .prepare(`INSERT INTO question_usages (question_id, game_id, used_at) VALUES (?, ?, ?)`)
        .bind(qid, gameId, new Date().toISOString()),
    ),
  )
}
