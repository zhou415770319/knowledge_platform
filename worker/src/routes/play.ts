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

  // 快照题目（含答案，服务端留存用于判分；下发前剔除）
  const gq = await c.env.DB.prepare(
    `SELECT seq, question_snapshot_json FROM game_questions WHERE game_id = ? ORDER BY seq ASC`,
  ).bind(game.id).all<{ seq: number; question_snapshot_json: string }>()
  const snaps: Snapshot[] = (gq.results ?? [])
    .map((r) => safeJson<Snapshot>(r.question_snapshot_json))
    .filter((s): s is Snapshot => !!s)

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

  const kpSnap = safeJson<{ name?: string; chain?: string[] }>(game.kp_snapshot_json) ?? {}
  const wantPairs = PAIR_MODES.has(tpl.code)
  const viewer = await resolveViewer(c)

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

  return ok(c, {
    game: {
      id: game.id,
      title: game.title,
      difficulty: game.difficulty,
      questionCount: game.question_count,
      playLimit: game.play_limit,
      allowReplay: !!game.allow_replay,
    },
    kp: { name: kpSnap.name, chain: kpSnap.chain ?? [] },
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

  // 服务端判分（按快照，不信任客户端分数）
  const gq = await c.env.DB.prepare(
    `SELECT seq, question_snapshot_json FROM game_questions WHERE game_id = ? ORDER BY seq ASC`,
  ).bind(game.id).all<{ seq: number; question_snapshot_json: string }>()
  const snaps: Snapshot[] = (gq.results ?? [])
    .map((r) => safeJson<Snapshot>(r.question_snapshot_json))
    .filter((s): s is Snapshot => !!s)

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

  // 错题本（quiz 类：判分错误的题）
  for (const r of review) {
    if (r.correct) continue
    const snap = snaps.find((s) => s.seq === r.seq)
    if (!snap) continue
    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO wrong_book (device_id, kp_id, question_id, game_id, my_answer, wrong_count, last_wrong_at, mastered)
         VALUES (?, ?, ?, ?, ?, 1, ?, 0)
         ON CONFLICT(device_id, question_id) DO UPDATE SET wrong_count = wrong_count + 1, last_wrong_at = ?, my_answer = ?, mastered = 0`,
      ).bind(deviceId, game.kp_id, snap.id, game.id, r.myAnswer, now, now, r.myAnswer),
    )
  }

  await c.env.DB.batch(stmts)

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

function safeJson<T = Record<string, unknown>>(s: string): T | null {
  try {
    return JSON.parse(s || '{}') as T
  } catch {
    return null
  }
}
