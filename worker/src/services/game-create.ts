/**
 * 游戏创建服务（T046）
 * - kp 快照 + 题目快照落 games / game_questions（历史游戏不受后续修改影响）
 * - 生成 8 位分享码（nanoid 字符集，去 0O1Il）
 * - 默认标题「知识点名·模板名」；allow_replay 默认 0
 */
import type { Env } from '../types'
import { pickQuestions, recordUsages, type PickedQuestion } from './pick-questions'
import { generateDraftsForKp, type DraftQuestion } from './ai-question'
import { stemHash } from '../lib/hash'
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
  /** 多知识点（1–10 个）；复习局/旧流程使用 */
  kpIds?: number[]
  /** 题库制（1–3 个题库）：优先于 kpIds；开玩时按玩家动态抽题 */
  bankIds?: number[]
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
  if (input.bankIds?.length) return createBankGame(env, userId, input)
  return createKpGame(env, userId, input)
}

/* ============================== 题库制（P5/P6） ============================== */

type BankRow = { id: number; name: string; subject_code: string; grade_code: string; bank_cap: number; parent_id: number | null }

/**
 * 题库制生成：
 * - 选题库（生成向导只允许主题库；错题本按题库复习可传子题库）
 * - 候选池 = 选中题库 + 其全部 active 子题库内 archived=0 且未打回且题型符合模板要求的题（use_count 少的优先，快照 3×题量，上限 90）
 * - 不足时 AI 补题（按题库学科生成，直接入库进选中题库）
 * - 开玩时按玩家从候选池动态抽题（P6），生成时不记 use_count
 */
async function createBankGame(env: Env, userId: number, input: CreateGameInput): Promise<CreateGameResult> {
  const difficulty = [1, 2, 3].includes(input.difficulty) ? input.difficulty : 2
  const questionCount = Math.max(5, Math.min(30, Math.round(input.questionCount || 10)))
  const playLimit = Math.max(1, Math.min(20, Math.round(input.playLimit || 1)))

  const bankIds = [...new Set(input.bankIds!.map(Number).filter((n) => Number.isInteger(n) && n > 0))]
  if (!bankIds.length) throw new AppError('VALIDATION_ERROR', '缺少题库')
  if (bankIds.length > 3) throw new AppError('VALIDATION_ERROR', '最多选择 3 个题库')

  const { results: bankRows } = await env.DB.prepare(
    `SELECT id, name, subject_code, grade_code, bank_cap, parent_id FROM question_banks
      WHERE id IN (${bankIds.map(() => '?').join(',')}) AND status = 'active'`,
  )
    .bind(...bankIds)
    .all<BankRow>()
  const bankMap = new Map((bankRows ?? []).map((b) => [b.id, b]))
  const missing = bankIds.filter((id) => !bankMap.has(id))
  if (missing.length) throw new AppError('NOT_FOUND', `题库不存在或已删除（id: ${missing.join(', ')}）`)
  const banks = bankIds.map((id) => bankMap.get(id)!)

  // 子题库并入抽题池：选中题库的 active 子库全部参与（只支持一层）
  const { results: subRows } = await env.DB.prepare(
    `SELECT id, name, parent_id FROM question_banks
      WHERE parent_id IN (${bankIds.map(() => '?').join(',')}) AND status = 'active' ORDER BY id`,
  )
    .bind(...bankIds)
    .all<{ id: number; name: string; parent_id: number }>()
  const subsOf = new Map<number, { id: number; name: string }[]>()
  for (const s of subRows ?? []) {
    const list = subsOf.get(s.parent_id) ?? []
    list.push({ id: s.id, name: s.name })
    subsOf.set(s.parent_id, list)
  }
  const poolBankIds = [...new Set([...bankIds, ...(subRows ?? []).map((s) => s.id)])]

  const tpl = await env.DB.prepare(
    `SELECT id, name, code, mode, entry_path, status, manifest_json FROM templates WHERE id = ?`,
  )
    .bind(input.templateId)
    .first<TemplateRow>()
  if (!tpl) throw new AppError('NOT_FOUND', '游戏模板不存在')
  if (tpl.status !== 'published') throw new AppError('VALIDATION_ERROR', '模板未上架，不能用于生成游戏')

  // 模板题型要求（manifest.question_types；缺省视为不限）
  let allowedTypes: string[] = []
  try {
    const manifest = JSON.parse(tpl.manifest_json || '{}')
    if (Array.isArray(manifest.question_types) && manifest.question_types.length) {
      allowedTypes = manifest.question_types.map(String)
    }
  } catch { /* ignore */ }

  // ---- 候选池快照（含子题库） ----
  const poolCap = Math.min(90, Math.max(30, questionCount * 3))
  const candidates = await queryBankPool(env, poolBankIds, allowedTypes, difficulty, poolCap, input.excludeIds ?? [])
  let aiGenerated = 0
  let supplyCapped = false

  if (candidates.length < questionCount) {
    // AI 补题：按题库学科生成（模板限定了 fill 等类型时提示词对齐）
    const need = questionCount - candidates.length
    const avoid = candidates.map((q) => q.stemHash)
    const perBank = Math.ceil(need / banks.length)
    let genTotal = 0
    for (const bank of banks) {
      if (genTotal >= need) break
      const genN = Math.min(perBank, need - genTotal, bank.bank_cap)
      try {
        const r = await generateDraftsForKp(env, {
          bankId: bank.id,
          subject: bank.subject_code,
          grade: bank.grade_code || 'g0',
          kpName: bank.name,
          difficulty,
          count: genN,
          allowedTypes: allowedTypes.length ? allowedTypes : undefined,
          avoidHashes: avoid,
        })
        for (const d of r.drafts) {
          const id = await insertBankQuestion(env, bank.id, d, difficulty)
          if (id) {
            candidates.push({
              id,
              type: d.type,
              stem: d.stem.trim(),
              options: d.options ?? [],
              answer: (d.answer ?? '').trim(),
              analysis: (d.analysis ?? '').trim(),
              difficulty: Math.min(3, Math.max(1, Math.round(d.difficulty))),
              stemHash: stemHash(d.stem),
            })
            avoid.push(stemHash(d.stem))
            genTotal++
            aiGenerated++
          }
        }
        if (r.drafts.length === 0 && r.rejected.length) supplyCapped = true
      } catch {
        supplyCapped = true // AI 不可用/失败：降级为现有题池
      }
    }
  }

  if (!candidates.length) {
    throw new AppError(
      'VALIDATION_ERROR',
      allowedTypes.length
        ? `所选题库中没有符合模板题型要求（${allowedTypes.join('/')}）的题目，且 AI 补题失败`
        : '所选题库中没有可用题目，且 AI 补题失败',
    )
  }
  const shortfall = Math.max(0, questionCount - candidates.length)

  // ---- 落库：候选池快照进 game_questions，开玩时动态抽 ----
  const shareCode = genShareCode()
  const bankSnapshot = {
    mode: 'bank',
    banks: banks.map((b) => ({ id: b.id, name: b.name, subjectCode: b.subject_code })),
    subBanks: banks.flatMap((b) => (subsOf.get(b.id) ?? []).map((s) => ({ id: s.id, name: s.name }))),
    allowedTypes,
    fetchedAt: new Date().toISOString(),
  }
  const title = (input.title || '').trim() || `${banks[0].name}${banks.length > 1 ? `等${banks.length}个题库` : ''}·${tpl.name}`
  const now = new Date().toISOString()

  const res = await env.DB.prepare(
    `INSERT INTO games (title, kp_id, kp_snapshot_json, template_id, difficulty, question_count, play_limit,
                        allow_replay, gen_mode, config_json, share_code, status, created_by, created_at)
     VALUES (?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
  )
    .bind(
      title,
      JSON.stringify(bankSnapshot),
      tpl.id,
      difficulty,
      Math.min(questionCount, candidates.length), // 每个玩家一局抽到的题量（候选池另行快照）
      playLimit,
      input.allowReplay ? 1 : 0,
      aiGenerated > 0 ? (candidates.length > aiGenerated ? 'mixed' : 'ai') : 'bank',
      JSON.stringify({
        requestedCount: questionCount,
        shortfall,
        supplyCapped,
        bankIds,
        bankNames: banks.map((b) => b.name),
        subBankIds: (subRows ?? []).map((s) => s.id),
        poolBankIds,
        allowedTypes,
        poolMode: 'dynamic',
      }),
      shareCode,
      userId,
      now,
    )
    .run()

  const gameId = res.meta.last_row_id
  await env.DB.batch(
    candidates.slice(0, poolCap).map((q, i) =>
      env.DB
        .prepare(`INSERT INTO game_questions (game_id, question_id, seq, question_snapshot_json) VALUES (?, ?, ?, ?)`)
        .bind(gameId, q.id, i + 1, JSON.stringify(questionSnapshot(q, i + 1))),
    ),
  )

  return {
    gameId,
    shareCode,
    title,
    questionCount: Math.min(questionCount, candidates.length),
    requestedCount: questionCount,
    shortfall,
    genMode: aiGenerated > 0 ? (candidates.length > aiGenerated ? 'mixed' : 'ai') : 'bank',
    aiGenerated,
    supplyCapped,
    template: { id: tpl.id, code: tpl.code, name: tpl.name, mode: tpl.mode, entryPath: tpl.entry_path },
  }
}

/** 题库候选池查询：先难度±1 的 fresh，再放宽难度，最后放宽 use_count */
async function queryBankPool(
  env: Env,
  bankIds: number[],
  allowedTypes: string[],
  difficulty: number,
  limit: number,
  excludeIds: number[],
): Promise<(PickedQuestion & { stemHash: string })[]> {
  const bankMarks = bankIds.map(() => '?').join(',')
  // 注意前导空格：拼接点是 "...use_count < 3" / "...BETWEEN ? AND ?" 等，缺空格会拼出 "3AND" 这类非法 token
  const typeSql = allowedTypes.length ? ` AND type IN (${allowedTypes.map(() => '?').join(',')})` : ''
  const excludeSql = excludeIds.length ? ` AND id NOT IN (${excludeIds.map(() => '?').join(',')})` : ''

  const tiers = [
    `bank_id IN (${bankMarks}) AND archived = 0 AND (quality_flag IS NULL OR quality_flag = '') AND use_count < 3 AND difficulty BETWEEN ? AND ?${typeSql}${excludeSql}`,
    `bank_id IN (${bankMarks}) AND archived = 0 AND (quality_flag IS NULL OR quality_flag = '') AND use_count < 3${typeSql}${excludeSql}`,
    `bank_id IN (${bankMarks}) AND archived = 0 AND (quality_flag IS NULL OR quality_flag = '')${typeSql}${excludeSql}`,
  ]
  const seen = new Set<number>()
  const out: (PickedQuestion & { stemHash: string })[] = []
  for (const where of tiers) {
    if (out.length >= limit) break
    const bind: unknown[] = [...bankIds]
    if (where.includes('BETWEEN')) bind.push(Math.max(1, difficulty - 1), Math.min(3, difficulty + 1))
    if (allowedTypes.length) bind.push(...allowedTypes)
    if (excludeIds.length) bind.push(...excludeIds)
    const { results } = await env.DB.prepare(
      `SELECT id, bank_id, kp_id, type, stem, stem_hash, options_json, answer, analysis, difficulty, source
         FROM questions WHERE ${where} ORDER BY use_count ASC, id ASC LIMIT ?`,
    )
      .bind(...bind, limit - out.length)
      .all<QPoolRow>()
    for (const r of results ?? []) {
      if (seen.has(r.id)) continue
      seen.add(r.id)
      let options: { key: string; text: string }[] = []
      try {
        options = JSON.parse(r.options_json || '[]')
      } catch { options = [] }
      out.push({ id: r.id, type: r.type, stem: r.stem, options, answer: r.answer, analysis: r.analysis, difficulty: r.difficulty, stemHash: r.stem_hash })
    }
  }
  return out
}

type QPoolRow = {
  id: number
  bank_id: number
  kp_id: number | null
  type: string
  stem: string
  stem_hash: string
  options_json: string
  answer: string
  analysis: string
  difficulty: number
  source: string
}

/** AI 补题直接入库（题库制自动补题路径，confidence<0.7 打回抽检） */
async function insertBankQuestion(env: Env, bankId: number, d: DraftQuestion, _difficulty: number): Promise<number | null> {
  const res = await env.DB.prepare(
    `INSERT INTO questions (bank_id, kp_id, type, stem, stem_hash, options_json, answer, analysis, difficulty, source, use_count, quality_flag, confidence, created_at)
     VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, 'ai', 0, ?, ?, ?)`,
  )
    .bind(
      bankId,
      d.type,
      d.stem.trim(),
      stemHash(d.stem),
      JSON.stringify(d.options ?? []),
      (d.answer ?? '').trim(),
      (d.analysis ?? '').trim(),
      Math.min(3, Math.max(1, Math.round(d.difficulty))),
      d.confidence < 0.7 ? 'review' : null,
      d.confidence,
      new Date().toISOString(),
    )
    .run()
  return res.meta.last_row_id
}

/* ============================== 知识点制（复习局/兼容） ============================== */

async function createKpGame(env: Env, userId: number, input: CreateGameInput): Promise<CreateGameResult> {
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
