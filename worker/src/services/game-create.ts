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
  /** 单知识点（复习局沿用此字段） */
  kpId?: number
  /** 多知识点（1–10 个），与 kpId 至少给一个；优先使用 */
  kpIds?: number[]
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

  // 多/单知识点归一：去重、过滤非法 id、上限 10
  const ids = [...new Set([...(input.kpIds ?? []), ...(input.kpId != null ? [input.kpId] : [])])]
    .map(Number)
    .filter((n) => Number.isInteger(n) && n > 0)
  if (!ids.length) throw new AppError('VALIDATION_ERROR', '缺少知识点')
  if (ids.length > 10) throw new AppError('VALIDATION_ERROR', '最多选择 10 个知识点')

  const { results: kpRows } = await env.DB.prepare(
    `SELECT id, name, subject, grade, COALESCE(summary,'') AS summary, parent_id, path, level
       FROM knowledge_points WHERE id IN (${ids.map(() => '?').join(',')})`,
  )
    .bind(...ids)
    .all<KpRow>()
  const kpMap = new Map((kpRows ?? []).map((r) => [r.id, r]))
  const missing = ids.filter((id) => !kpMap.has(id))
  if (missing.length) throw new AppError('NOT_FOUND', `知识点不存在（id: ${missing.join(', ')}）`)
  const kps = ids.map((id) => kpMap.get(id)!) // 保持用户选择的顺序

  for (const kp of kps) {
    if (kp.level < 5) {
      // 允许挂任一层级，但非叶子点通常没有题；给出明确错误而不是空游戏
      const n = (await env.DB.prepare(`SELECT COUNT(*) AS n FROM questions WHERE kp_id = ?`).bind(kp.id).first<{ n: number }>())?.n ?? 0
      if (n === 0) throw new AppError('VALIDATION_ERROR', `「${kp.name}」下没有题目，请选择具体知识点（第 5 层）`)
    }
  }

  const tpl = await env.DB.prepare(
    `SELECT id, name, code, mode, entry_path, status, manifest_json FROM templates WHERE id = ?`,
  )
    .bind(input.templateId)
    .first<TemplateRow>()
  if (!tpl) throw new AppError('NOT_FOUND', '游戏模板不存在')
  if (tpl.status !== 'published') throw new AppError('VALIDATION_ERROR', '模板未上架，不能用于生成游戏')

  // ---- 抽题：题量按知识点均摊（余数分给前几个），逐个调用（含 AI 补题与扣次）----
  const base = Math.floor(questionCount / kps.length)
  let rem = questionCount % kps.length
  const picks: { pick: Awaited<ReturnType<typeof pickQuestions>>; kp: KpRow }[] = []
  for (const kp of kps) {
    const need = rem-- > 0 ? base + 1 : base
    if (need <= 0) continue
    const pick = await pickQuestions(env, kp.id, need, difficulty, {
      subject: kp.subject,
      grade: kp.grade,
      name: kp.name,
      summary: kp.summary,
    }, { excludeIds: input.excludeIds ?? [] })
    picks.push({ pick, kp })
  }

  const picked = picks.flatMap((p) => p.pick.picked)
  if (!picked.length) throw new AppError('VALIDATION_ERROR', '所选知识点的题库均为空且 AI 补题失败，无法生成游戏')
  const genModes = new Set(picks.map((p) => p.pick.genMode))
  const genMode = genModes.size === 1 ? picks[0].pick.genMode : 'mixed'
  const shortfall = picks.reduce((s, p) => s + p.pick.shortfall, 0)
  const aiGenerated = picks.reduce((s, p) => s + p.pick.aiGenerated, 0)
  const supplyCapped = picks.some((p) => p.pick.supplyCapped)

  // ---- 落库 ----
  const primary = kps[0]
  const snaps: Record<string, unknown>[] = []
  for (const kp of kps) snaps.push(await kpSnapshot(env, kp))
  const shareCode = genShareCode()
  const isReview = !!input.excludeIds?.length
  const kpTitle = kps.length > 1 ? `${primary.name}等${kps.length}个知识点` : primary.name
  const title = (input.title || '').trim() || `${isReview ? '复习·' : ''}${kpTitle}·${tpl.name}`
  const now = new Date().toISOString()

  const res = await env.DB.prepare(
    `INSERT INTO games (title, kp_id, kp_snapshot_json, template_id, difficulty, question_count, play_limit,
                        allow_replay, gen_mode, config_json, share_code, status, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
  )
    .bind(
      title,
      primary.id,
      JSON.stringify(snaps[0]),
      tpl.id,
      difficulty,
      picked.length,
      playLimit,
      input.allowReplay ? 1 : 0,
      genMode,
      JSON.stringify({
        requestedCount: questionCount,
        shortfall,
        supplyCapped,
        kpIds: ids,
        ...(kps.length > 1 ? { kpSnapshots: snaps } : {}),
        ...(input.excludeIds?.length ? { review: true, excludedWrongIds: input.excludeIds } : {}),
      }),
      shareCode,
      userId,
      now,
    )
    .run()

  const gameId = res.meta.last_row_id
  await env.DB.batch(
    picked.map((q, i) =>
      env.DB
        .prepare(`INSERT INTO game_questions (game_id, question_id, seq, question_snapshot_json) VALUES (?, ?, ?, ?)`)
        .bind(gameId, q.id, i + 1, JSON.stringify(questionSnapshot(q, i + 1))),
    ),
  )
  await recordUsages(env, gameId, picked.map((q) => q.id))

  return {
    gameId,
    shareCode,
    title,
    questionCount: picked.length,
    requestedCount: questionCount,
    shortfall,
    genMode: genMode as CreateGameResult['genMode'],
    aiGenerated,
    supplyCapped,
    template: { id: tpl.id, code: tpl.code, name: tpl.name, mode: tpl.mode, entryPath: tpl.entry_path },
  }
}
