/**
 * 免登录游玩路由（T060，US5 核心）
 *
 * GET /api/play/:code?deviceId=  → 游戏元数据 + 题目（剔除 answer/analysis）+ 配额状态
 *                                 pair 类模板附带 pairsSource（答案文本是游戏元素，key 供判分回传）
 * POST /api/play/:code/submit   → 服务端按快照判分；事务写 game_attempts + upsert game_quota
 *                                 unique(game_id, device_id) 去重；allow_replay 时累加至 play_limit；
 *                                 答题时长异常打标（abnormal）不进排行榜
 *
 * 安全（宪法 P5）：判分只在服务端做；下发数据永远不含 answer/analysis。
 */
import { Hono } from 'hono'
import { getCookie } from 'hono/cookie'
import type { Context } from 'hono'
import type { AppEnv } from '../types'
import { ok } from '../lib/response'
import { AppError } from '../lib/errors'
import { ipRateLimit } from '../middleware/rate-limit'
import { verifySession, SESSION_COOKIE } from '../lib/jwt'

export const playRoute = new Hono<AppEnv>()

/** IP 限流兜底（T067）：/api/play/* 默认 60 次/分钟/IP；第一道限流在 Cloudflare WAF */
playRoute.use('*', ipRateLimit())

type Viewer = { id: number; username: string; role: string; displayName: string }

/**
 * 可选登录态：游玩本身免登录，带有效会话时把成绩关联到账号。
 * 会话无效/过期不报错，按游客处理。
 */
async function resolveViewer(c: Context<AppEnv>): Promise<Viewer | null> {
  const token = getCookie(c, SESSION_COOKIE)
  const secret = c.env.JWT_SECRET || c.env.APP_SECRET
  if (!token || !secret) return null
  try {
    return (await verifySession(token, secret)) as Viewer | null
  } catch {
    return null
  }
}

/** 游客别名：去控制字符、限长 24；空则留空（排行榜显示"玩家XXXX"） */
function sanitizeNick(v: unknown): string {
  return String(v ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, 24)
}

type Snapshot = {
  seq: number
  id: number
  type: string
  stem: string
  options: { key: string; text: string }[]
  difficulty: number
  answer: string
  analysis: string
}

type GameRow = {
  id: number
  title: string
  kp_id: number
  kp_snapshot_json: string
  template_id: number
  difficulty: number
  question_count: number
  play_limit: number
  allow_replay: number
  share_code: string
  status: string
  config_json: string
}

type TemplateRow = { id: number; code: string; name: string; mode: string; entry_path: string; manifest_json: string }

/** pair 类模板（知识即游戏元素）：答案文本必须作为配对元素下发 */
const PAIR_MODES = new Set(['memory-pairs', 'synonym-crush', 'link-link'])

playRoute.get('/:code', async (c) => {
  const code = c.req.param('code')
  const deviceId = (c.req.query('deviceId') || '').trim()

  const game = await c.env.DB.prepare(
    `SELECT * FROM games WHERE share_code = ? AND status = 'active'`,
  ).bind(code).first<GameRow>()
  if (!game) throw new AppError('NOT_FOUND', '游戏不存在或已删除')

  const tpl = await c.env.DB.prepare(
    `SELECT id, code, name, mode, entry_path, manifest_json FROM templates WHERE id = ? AND status = 'published'`,
  ).bind(game.template_id).first<TemplateRow>()
  if (!tpl) throw new AppError('TEMPLATE_LOAD_FAILED', '模板不可用')

  // 配置：题库制动态抽题（config_json.poolMode='dynamic'） vs 知识点制固定题目
  const config = safeJson<{ poolMode?: string; bankIds?: number[]; bankNames?: string[] }>(game.config_json ?? '{}') ?? {}
  const dynamic = config.poolMode === 'dynamic'

  // 配额
  let quota: { playedCount: number; bestScore: number } | null = null
  if (deviceId) {
    const row = await c.env.DB.prepare(
      `SELECT played_count, best_score FROM game_quota WHERE game_id = ? AND device_id = ?`,
    ).bind(game.id, deviceId).first<{ played_count: number; best_score: number }>()
    quota = row ? { playedCount: row.played_count, bestScore: row.best_score } : null
  }
  const playedCount = quota?.playedCount ?? 0
  const alreadyPlayed = playedCount >= 1 && !game.allow_replay
  const quotaExceeded = playedCount >= game.play_limit

  const viewer = await resolveViewer(c)

  // 本局题目：动态模式按玩家分配（刷新稳定/重玩重抽）；固定模式=全部快照
  let snaps: Snapshot[]
  if (dynamic) {
    const session = await getOrCreateSession(c.env, game, deviceId, viewer?.id ?? null)
    snaps = session.snaps
  } else {
    const gq = await c.env.DB.prepare(
      `SELECT seq, question_snapshot_json FROM game_questions WHERE game_id = ? ORDER BY seq ASC`,
    ).bind(game.id).all<{ seq: number; question_snapshot_json: string }>()
    snaps = (gq.results ?? []).map((r) => safeJson<Snapshot>(r.question_snapshot_json)).filter((s): s is Snapshot => !!s)
  }

  const kpSnap = safeJson<{ name?: string; chain?: string[]; mode?: string; banks?: { name: string }[] }>(game.kp_snapshot_json) ?? {}
  const wantPairs = PAIR_MODES.has(tpl.code)

  // 下发题目：剔除 answer/analysis；pair 模板附 pairsSource（答案文本是游戏元素）
  const publicQuestions = snaps.map((s) => ({
    seq: s.seq,
    type: s.type,
    stem: s.stem,
    options: s.options ?? [],
    difficulty: s.difficulty,
  }))

  let pairsSource: { seq: number; left: string; right: string; key: string }[] = []
  if (wantPairs) {
    pairsSource = snaps
      .filter((s) => ['fill', 'single', 'judge'].includes(s.type))
      .map((s) => ({
        seq: s.seq,
        left: cleanStem(s.stem),
        right: answerText(s),
        key: s.answer,
      }))
      .filter((p) => p.left && p.right && p.key)
  }

  const kpName =
    kpSnap.mode === 'bank'
      ? (kpSnap.banks ?? []).map((b) => b.name).join('、') || '题库游戏'
      : kpSnap.name

  return ok(c, {
    game: {
      id: game.id,
      title: game.title,
      difficulty: game.difficulty,
      questionCount: game.question_count,
      playLimit: game.play_limit,
      allowReplay: !!game.allow_replay,
    },
    kp: { name: kpName, chain: kpSnap.chain ?? [] },
    template: { code: tpl.code, name: tpl.name, mode: tpl.mode, entryPath: tpl.entry_path },
    questions: publicQuestions,
    pairsSource,
    quota: {
      playedCount,
      remaining: Math.max(0, game.play_limit - playedCount),
      alreadyPlayed,
      quotaExceeded,
      bestScore: quota?.bestScore ?? null,
    },
    viewer: viewer
      ? { loggedIn: true, username: viewer.username, displayName: viewer.displayName || viewer.username }
      : { loggedIn: false, username: null, displayName: null },
  })
})

/* ------------------------------ 动态抽题会话（题库制 P6） ------------------------------ */

/**
 * 取或创建本局题目分配：
 * - 有未完成会话 → 沿用（刷新页面不换题）
 * - 否则从候选池抽题（排除该玩家已归档题），洗牌取 question_count 道，写 play_sessions
 */
async function getOrCreateSession(
  env: AppEnv['Bindings'],
  game: GameRow,
  deviceId: string,
  userId: number | null,
): Promise<{ sessionId: number | null; snaps: Snapshot[] }> {
  const unfinished = deviceId
    ? await env.DB.prepare(
        `SELECT id, question_ids_json FROM play_sessions
          WHERE game_id = ? AND device_id = ? AND finished_at IS NULL
          ORDER BY id DESC LIMIT 1`,
      ).bind(game.id, deviceId).first<{ id: number; question_ids_json: string }>()
    : null

  // 候选池快照（question_id + 快照）
  const gq = await env.DB.prepare(
    `SELECT question_id, seq, question_snapshot_json FROM game_questions WHERE game_id = ? ORDER BY seq ASC`,
  ).bind(game.id).all<{ question_id: number; seq: number; question_snapshot_json: string }>()
  const pool = (gq.results ?? [])
    .map((r) => ({ qid: r.question_id, snap: safeJson<Snapshot>(r.question_snapshot_json) }))
    .filter((x): x is { qid: number; snap: Snapshot } => !!x.snap)

  if (unfinished) {
    const ids = safeJson<number[]>(unfinished.question_ids_json) ?? []
    const map = new Map(pool.map((x) => [x.qid, x.snap]))
    const snaps = ids
      .map((qid, i) => {
        const snap = map.get(qid)
        return snap ? { ...snap, seq: i + 1 } : null
      })
      .filter((s): s is Snapshot => !!s)
    return { sessionId: unfinished.id, snaps }
  }

  // 排除该玩家已归档的题
  const playerKey = userId ? `u:${userId}` : deviceId ? `d:${deviceId}` : ''
  let eligible = pool
  if (playerKey) {
    const { results: archived } = await env.DB.prepare(
      `SELECT question_id FROM question_mastery WHERE player_key = ? AND archived = 1`,
    ).bind(playerKey).all<{ question_id: number }>()
    const archivedSet = new Set((archived ?? []).map((r) => r.question_id))
    eligible = pool.filter((x) => !archivedSet.has(x.qid))
    if (!eligible.length) eligible = pool // 全被归档时回落到全池（总得有题可玩）
  }

  // 洗牌取 question_count 道，并重编号 seq（模板按 seq 作答）
  const picked = shuffle(eligible)
    .slice(0, Math.max(1, game.question_count))
    .map((x, i) => ({ qid: x.qid, snap: { ...x.snap, seq: i + 1 } }))
  const ids = picked.map((x) => x.qid)
  const now = new Date().toISOString()
  const res = await env.DB.prepare(
    `INSERT INTO play_sessions (game_id, device_id, user_id, question_ids_json, started_at)
     VALUES (?, ?, ?, ?, ?)`,
  )
    .bind(game.id, deviceId || 'anonymous', userId, JSON.stringify(ids), now)
    .run()
  return { sessionId: res.meta.last_row_id ?? null, snaps: picked.map((x) => x.snap) }
}

/** Fisher–Yates 洗牌 */
function shuffle<T>(arr: T[]): T[] {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

/** 把选项 key 转成展示文本 / 直接返回文本答案 */
function answerText(s: Snapshot): string {
  if (s.type === 'single' || s.type === 'multi') {
    const keys = s.answer.split(',').map((k) => k.trim().toUpperCase())
    const hit = (s.options ?? []).filter((o) => keys.includes(o.key.toUpperCase()))
    if (hit.length) return hit.map((o) => o.text).join('、')
  }
  if (s.type === 'judge') {
    return s.answer === 'true' ? '对' : s.answer === 'false' ? '错' : s.answer
  }
  return s.answer
}

function cleanStem(stem: string): string {
  return stem
    .replace(/（\s*）|\(\s*\)|__+/g, '＝')
    .replace(/＝$/, '＝？')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
}

playRoute.post('/:code/submit', async (c) => {
  const code = c.req.param('code')
  const body = (await c.req.json().catch(() => null)) as null | {
    deviceId?: string
    fingerprint?: string
    nickname?: string
    durationMs?: number
    answers?: { seq: number; answer: string }[]
  }
  const deviceId = (body?.deviceId || '').trim()
  if (!deviceId || deviceId.length > 64) throw new AppError('VALIDATION_ERROR', '缺少设备标识')
  if (!body) throw new AppError('VALIDATION_ERROR', '参数错误')

  const game = await c.env.DB.prepare(
    `SELECT * FROM games WHERE share_code = ? AND status = 'active'`,
  ).bind(code).first<GameRow>()
  if (!game) throw new AppError('NOT_FOUND', '游戏不存在或已删除')

  // 登录态：有会话时用账号名（服务端权威），否则用游客别名
  const viewer = await resolveViewer(c)
  const nickname = viewer ? viewer.displayName || viewer.username : sanitizeNick(body.nickname)

  const now = new Date().toISOString()

  // 配额检查：同一 (game, device) 已玩过
  const existing = await c.env.DB.prepare(
    `SELECT id, played_count, best_score FROM game_quota WHERE game_id = ? AND device_id = ?`,
  ).bind(game.id, deviceId).first<{ id: number; played_count: number; best_score: number }>()

  if (existing && existing.played_count >= 1 && !game.allow_replay) {
    return c.json(
      { code: 'ALREADY_PLAYED', message: '已玩过该游戏', data: { alreadyPlayed: true, bestScore: existing.best_score } },
      200 as 200,
    )
  }
  if (existing && existing.played_count >= game.play_limit) {
    return c.json(
      { code: 'QUOTA_EXCEEDED', message: '可玩次数已用完', data: { quotaExceeded: true, bestScore: existing.best_score } },
      200 as 200,
    )
  }

  // 服务端判分（按快照/会话，不信任客户端分数）
  const config = safeJson<{ poolMode?: string }>(game.config_json ?? '{}') ?? {}
  const dynamic = config.poolMode === 'dynamic'
  let snaps: Snapshot[]
  let sessionId: number | null = null
  if (dynamic) {
    const session = await getOrCreateSession(c.env, game, deviceId, viewer?.id ?? null)
    snaps = session.snaps
    sessionId = session.sessionId
  } else {
    const gq = await c.env.DB.prepare(
      `SELECT seq, question_snapshot_json FROM game_questions WHERE game_id = ? ORDER BY seq ASC`,
    ).bind(game.id).all<{ seq: number; question_snapshot_json: string }>()
    snaps = (gq.results ?? []).map((r) => safeJson<Snapshot>(r.question_snapshot_json)).filter((s): s is Snapshot => !!s)
  }

  const answerMap = new Map<number, string>()
  for (const a of body.answers ?? []) answerMap.set(Number(a.seq), String(a.answer ?? ''))

  let score = 0
  const review = snaps.map((s) => {
    const my = answerMap.get(s.seq) ?? ''
    const correct = norm(my) !== '' && norm(my) === norm(s.answer)
    if (correct) score++
    return {
      seq: s.seq,
      stem: s.stem,
      myAnswer: my,
      correct,
      answer: s.answer,
      analysis: s.analysis,
    }
  })
  const total = snaps.length

  // 时长合理性：每题 <500ms 视为异常（打标不上榜）
  const durationMs = Math.max(0, Math.round(Number(body.durationMs ?? 0)))
  const abnormal = total > 0 && durationMs < total * 500 ? 1 : 0

  // 事务：attempt + quota + wrong_book
  const bestScore = Math.max(existing?.best_score ?? 0, score)
  const stmts: (D1PreparedStatement)[] = []

  if (existing) {
    // allow_replay：累加
    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO game_attempts (game_id, device_id, user_id, fingerprint, nickname, score, total, duration_ms, answers_json, wrong_kp_ids_json, abnormal, duplicate, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, 0, ?)`,
      ).bind(game.id, deviceId, viewer?.id ?? null, (body.fingerprint || '').slice(0, 128), nickname,
        score, total, durationMs, JSON.stringify(body.answers ?? []), abnormal, now),
    )
    stmts.push(
      c.env.DB.prepare(
        `UPDATE game_quota SET played_count = played_count + 1, best_score = ? WHERE id = ?`,
      ).bind(bestScore, existing.id),
    )
  } else {
    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO game_attempts (game_id, device_id, user_id, fingerprint, nickname, score, total, duration_ms, answers_json, wrong_kp_ids_json, abnormal, duplicate, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, 0, ?)`,
      ).bind(game.id, deviceId, viewer?.id ?? null, (body.fingerprint || '').slice(0, 128), nickname,
        score, total, durationMs, JSON.stringify(body.answers ?? []), abnormal, now),
    )
    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO game_quota (game_id, device_id, played_count, best_score, first_played_at)
         VALUES (?, ?, 1, ?, ?)`,
      ).bind(game.id, deviceId, bestScore, now),
    )
  }

  // 错题本（quiz 类：判分错误的题）；题库制游戏 kp_id=0，按题目当前归类回填
  let wrongKpMap = new Map<number, number | null>()
  const wrongSnaps = review.filter((r) => !r.correct).map((r) => snaps.find((s) => s.seq === r.seq)).filter((s): s is Snapshot => !!s)
  if (wrongSnaps.length) {
    if (dynamic) {
      const marks = wrongSnaps.map(() => '?').join(',')
      const { results: kpRows } = await c.env.DB.prepare(
        `SELECT id, kp_id FROM questions WHERE id IN (${marks})`,
      ).bind(...wrongSnaps.map((s) => s.id)).all<{ id: number; kp_id: number | null }>()
      wrongKpMap = new Map((kpRows ?? []).map((r) => [r.id, r.kp_id]))
    } else {
      wrongKpMap = new Map(wrongSnaps.map((s) => [s.id, game.kp_id]))
    }
  }
  for (const r of review) {
    if (r.correct) continue
    const snap = snaps.find((s) => s.seq === r.seq)
    if (!snap) continue
    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO wrong_book (device_id, kp_id, question_id, game_id, my_answer, wrong_count, last_wrong_at, mastered)
         VALUES (?, ?, ?, ?, ?, 1, ?, 0)
         ON CONFLICT(device_id, question_id) DO UPDATE SET wrong_count = wrong_count + 1, last_wrong_at = ?, my_answer = ?, mastered = 0`,
      ).bind(deviceId, wrongKpMap.get(snap.id) ?? 0, snap.id, game.id, r.myAnswer, now, now, r.myAnswer),
    )
  }

  await c.env.DB.batch(stmts)

  // 会话完结（动态模式）：本局结束，重玩时会重新抽题
  if (dynamic && sessionId) {
    await c.env.DB.prepare(`UPDATE play_sessions SET finished_at = ? WHERE id = ?`).bind(now, sessionId).run()
  }

  // 玩家掌握度（P7）：答对连续 +1、答错清零；达到题库阈值 → 该题对该玩家归档
  if (dynamic) {
    await updateMastery(c.env, snaps, body.answers ?? [], viewer?.id ?? null, deviceId)
  }

  const playedCount = (existing?.played_count ?? 0) + 1
  return ok(c, {
    score,
    total,
    durationMs,
    abnormal,
    review,
    bestScore,
    playedCount,
    remaining: Math.max(0, game.play_limit - playedCount),
    alreadyPlayed: false,
  })
})

function norm(v: string): string {
  return String(v ?? '').trim().toLowerCase()
}

/**
 * 玩家掌握度更新（题库制 P7）：
 * - 玩家键：登录 "u:{userId}" / 游客 "d:{deviceId}"
 * - 连续答对 +1，答错清零（未作答不更新）
 * - 阈值取题目所属题库的 mastery_threshold（0=不启用），达到即对该玩家归档
 */
async function updateMastery(
  env: AppEnv['Bindings'],
  snaps: Snapshot[],
  answers: { seq: number; answer: string }[],
  userId: number | null,
  deviceId: string,
): Promise<void> {
  const playerKey = userId ? `u:${userId}` : deviceId ? `d:${deviceId}` : ''
  if (!playerKey) return

  const answerMap = new Map<number, string>()
  for (const a of answers) {
    const v = String(a.answer ?? '').trim()
    if (v) answerMap.set(Number(a.seq), v)
  }
  if (!answerMap.size) return

  // 每题结果 + 所属题库阈值
  const results: { qid: number; correct: boolean }[] = []
  for (const s of snaps) {
    const my = answerMap.get(s.seq)
    if (my === undefined) continue
    results.push({ qid: s.id, correct: norm(my) !== '' && norm(my) === norm(s.answer) })
  }
  if (!results.length) return

  const marks = results.map(() => '?').join(',')
  const { results: bankRows } = await env.DB.prepare(
    `SELECT q.id AS qid, b.mastery_threshold AS threshold
       FROM questions q JOIN question_banks b ON b.id = q.bank_id
      WHERE q.id IN (${marks})`,
  )
    .bind(...results.map((r) => r.qid))
    .all<{ qid: number; threshold: number }>()
  const thresholdMap = new Map((bankRows ?? []).map((r) => [r.qid, r.threshold]))

  const now = new Date().toISOString()
  for (const r of results) {
    const threshold = thresholdMap.get(r.qid) ?? 0
    await env.DB.prepare(
      `INSERT INTO question_mastery (question_id, player_key, consecutive_correct, archived, updated_at)
       VALUES (?4, ?5, ?1, 0, ?2)
       ON CONFLICT(question_id, player_key) DO UPDATE SET
         consecutive_correct = CASE WHEN ?1 = 1 THEN question_mastery.consecutive_correct + 1 ELSE 0 END,
         archived = CASE
           WHEN ?3 > 0 AND (CASE WHEN ?1 = 1 THEN question_mastery.consecutive_correct + 1 ELSE 0 END) >= ?3 THEN 1
           ELSE question_mastery.archived END,
         updated_at = ?2`,
    )
      .bind(r.correct ? 1 : 0, now, threshold, r.qid, playerKey)
      .run()
  }
}

function safeJson<T = Record<string, unknown>>(s: string): T | null {
  try {
    return JSON.parse(s || '{}') as T
  } catch {
    return null
  }
}
