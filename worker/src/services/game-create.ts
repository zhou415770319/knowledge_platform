/**
 * 游戏创建服务（T046）
 * - kp 快照 + 题目快照落 games / game_questions（历史游戏不受后续修改影响）
 * - 生成 8 位分享码（nanoid 字符集，去 0O1Il）
 * - 默认标题「知识点名·模板名」；allow_replay 默认 0
 */
import type { Env } from '../types'
import { pickQuestions, recordUsages, type PickedQuestion } from './pick-questions'
import { AppError } from '../lib/errors'

const SHARE_ALPHABET = '23456789abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ' // 去 0O1Il

export function genShareCode(len = 8): string {
  const bytes = new Uint8Array(len)
  crypto.getRandomValues(bytes)
  let out = ''
  for (let i = 0; i < len; i++) out += SHARE_ALPHABET[bytes[i] % SHARE_ALPHABET.length]
  return out
}

export type CreateGameInput = {
  kpId: number
  templateId: number
  difficulty: number // 1 | 2 | 3
  questionCount: number // 5–30
  playLimit: number // 1–20
  allowReplay?: boolean
  title?: string
  /** 复习局：排除的原错题 question_id（不含原错题原题干） */
  excludeIds?: number[]
}

type KpRow = { id: number; name: string; subject: string; grade: string; summary: string; parent_id: number | null; path: string; level: number }

type TemplateRow = { id: number; name: string; code: string; mode: string; entry_path: string; status: string; manifest_json: string }

/** 取 kp 快照（含祖先链，供游戏端展示「册/单元/知识点」位置） */
async function kpSnapshot(env: Env, kp: KpRow): Promise<Record<string, unknown>> {
  const ancestors: { id: number; name: string }[] = []
  if (kp.path) {
    const ids = kp.path.split('/').filter(Boolean)
    if (ids.length) {
      const { results } = await env.DB.prepare(
        `SELECT id, name FROM knowledge_points WHERE id IN (${ids.map(() => '?').join(',')})`,
      )
        .bind(...ids)
        .all<{ id: number; name: string }>()
      const map = new Map((results ?? []).map((r) => [r.id, r.name]))
      for (const id of ids) {
        const name = map.get(Number(id))
        if (name) ancestors.push({ id: Number(id), name })
      }
    }
  }
  return {
    id: kp.id,
    name: kp.name,
    subject: kp.subject,
    grade: kp.grade,
    summary: kp.summary,
    chain: [...ancestors.map((a) => a.name), kp.name],
    fetchedAt: new Date().toISOString(),
  }
}

function questionSnapshot(q: PickedQuestion, seq: number): Record<string, unknown> {
  return { seq, ...q }
}

export type CreateGameResult = {
  gameId: number
  shareCode: string
  title: string
  questionCount: number
  requestedCount: number
  shortfall: number
  genMode: 'bank' | 'ai' | 'mixed'
  aiGenerated: number
  supplyCapped: boolean
  template: { id: number; code: string; name: string; mode: string; entryPath: string }
}

export async function createGame(env: Env, userId: number, input: CreateGameInput): Promise<CreateGameResult> {
  // ---- 校验 ----
  const difficulty = [1, 2, 3].includes(input.difficulty) ? input.difficulty : 2
  const questionCount = Math.max(5, Math.min(30, Math.round(input.questionCount || 10)))
  const playLimit = Math.max(1, Math.min(20, Math.round(input.playLimit || 1)))

  const kp = await env.DB.prepare(
    `SELECT id, name, subject, grade, COALESCE(summary,'') AS summary, parent_id, path, level
       FROM knowledge_points WHERE id = ?`,
  )
    .bind(input.kpId)
    .first<KpRow>()
  if (!kp) throw new AppError('NOT_FOUND', '知识点不存在')
  if (kp.level < 5) {
    // 允许挂任一层级，但非叶子点通常没有题；给出明确错误而不是空游戏
    const n = (await env.DB.prepare(`SELECT COUNT(*) AS n FROM questions WHERE kp_id = ?`).bind(kp.id).first<{ n: number }>())?.n ?? 0
    if (n === 0) throw new AppError('VALIDATION_ERROR', '该知识点下没有题目，请选择具体知识点（第 5 层）')
  }

  const tpl = await env.DB.prepare(
    `SELECT id, name, code, mode, entry_path, status, manifest_json FROM templates WHERE id = ?`,
  )
    .bind(input.templateId)
    .first<TemplateRow>()
  if (!tpl) throw new AppError('NOT_FOUND', '游戏模板不存在')
  if (tpl.status !== 'published') throw new AppError('VALIDATION_ERROR', '模板未上架，不能用于生成游戏')

  // ---- 抽题（含 AI 补题与扣次）----
  const pick = await pickQuestions(env, kp.id, questionCount, difficulty, {
    subject: kp.subject,
    grade: kp.grade,
    name: kp.name,
    summary: kp.summary,
  }, { excludeIds: input.excludeIds ?? [] })
  if (!pick.picked.length) throw new AppError('VALIDATION_ERROR', '该知识点题库为空且 AI 补题失败，无法生成游戏')

  // ---- 落库 ----
  const snap = await kpSnapshot(env, kp)
  const shareCode = genShareCode()
  const isReview = !!input.excludeIds?.length
  const title = (input.title || '').trim() || `${isReview ? '复习·' : ''}${kp.name}·${tpl.name}`
  const now = new Date().toISOString()

  const res = await env.DB.prepare(
    `INSERT INTO games (title, kp_id, kp_snapshot_json, template_id, difficulty, question_count, play_limit,
                        allow_replay, gen_mode, config_json, share_code, status, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
  )
    .bind(
      title,
      kp.id,
      JSON.stringify(snap),
      tpl.id,
      difficulty,
      pick.picked.length,
      playLimit,
      input.allowReplay ? 1 : 0,
      pick.genMode,
      JSON.stringify({
        requestedCount: questionCount,
        shortfall: pick.shortfall,
        supplyCapped: pick.supplyCapped,
        ...(input.excludeIds?.length ? { review: true, excludedWrongIds: input.excludeIds } : {}),
      }),
      shareCode,
      userId,
      now,
    )
    .run()

  const gameId = res.meta.last_row_id
  await env.DB.batch(
    pick.picked.map((q, i) =>
      env.DB
        .prepare(`INSERT INTO game_questions (game_id, question_id, seq, question_snapshot_json) VALUES (?, ?, ?, ?)`)
        .bind(gameId, q.id, i + 1, JSON.stringify(questionSnapshot(q, i + 1))),
    ),
  )
  await recordUsages(env, gameId, pick.picked.map((q) => q.id))

  return {
    gameId,
    shareCode,
    title,
    questionCount: pick.picked.length,
    requestedCount: questionCount,
    shortfall: pick.shortfall,
    genMode: pick.genMode,
    aiGenerated: pick.aiGenerated,
    supplyCapped: pick.supplyCapped,
    template: { id: tpl.id, code: tpl.code, name: tpl.name, mode: tpl.mode, entryPath: tpl.entry_path },
  }
}
