/**
 * 游戏路由（T047）
 * POST /api/games/create、GET /api/games 我的列表、GET /api/games/:id 详情（含分享链接）、DELETE /api/games/:id
 */
import { Hono } from 'hono'
import type { AppEnv } from '../types'
import { requireAuth } from '../middleware/auth'
import { ok } from '../lib/response'
import { AppError } from '../lib/errors'
import { KP_NAME_SQL } from '../lib/sql-snippets'
import { createGame } from '../services/game-create'

export const gamesRoute = new Hono<AppEnv>()

gamesRoute.use('*', requireAuth)

function originOf(c: { req: { url: string } }): string {
  try {
    return new URL(c.req.url).origin
  } catch {
    return ''
  }
}

gamesRoute.post('/create', async (c) => {
  const body = (await c.req.json().catch(() => null)) as null | {
    kpId?: number
    /** 多知识点（1–10 个），旧流程/复习局使用 */
    kpIds?: number[]
    /** 题库制（1–3 个题库）：优先于 kpIds */
    bankIds?: number[]
    templateId?: number
    difficulty?: number
    questionCount?: number
    playLimit?: number
    allowReplay?: boolean
    title?: string
  }
  const hasBank = !!body && Array.isArray(body.bankIds) && body.bankIds.length > 0
  const hasKp = !!body && (Number.isFinite(Number(body.kpId)) || (Array.isArray(body.kpIds) && body.kpIds.length > 0))
  if (!body || (!hasBank && !hasKp) || !Number.isFinite(Number(body.templateId))) {
    throw new AppError('VALIDATION_ERROR', '缺少题库或知识点')
  }

  // 生成游戏只能选主题库/独立题库（子题库的题会自动并入所属主题库的抽题池）
  if (hasBank) {
    const ids = [...new Set(body.bankIds!.map(Number).filter((n) => Number.isInteger(n) && n > 0))]
    const { results: subs } = await c.env.DB.prepare(
      `SELECT b.id, b.name, p.name AS parent_name
         FROM question_banks b JOIN question_banks p ON p.id = b.parent_id
        WHERE b.id IN (${ids.map(() => '?').join(',')}) AND b.parent_id IS NOT NULL AND b.status = 'active'`,
    )
      .bind(...ids)
      .all<{ id: number; name: string; parent_name: string }>()
    if (subs?.length) {
      const hit = subs[0]
      throw new AppError('VALIDATION_ERROR', `「${hit.name}」是子题库，请选择其主题库「${hit.parent_name}」`)
    }
  }

  const user = c.get('user') as { id: number }
  const result = await createGame(c.env, user.id, {
    ...(hasBank
      ? { bankIds: body.bankIds!.map(Number) }
      : Array.isArray(body.kpIds) && body.kpIds.length
        ? { kpIds: body.kpIds.map(Number) }
        : { kpId: Number(body.kpId) }),
    templateId: Number(body.templateId),
    difficulty: Number(body.difficulty ?? 2),
    questionCount: Number(body.questionCount ?? 10),
    playLimit: Number(body.playLimit ?? 1),
    allowReplay: Boolean(body.allowReplay),
    title: body.title,
  })
  return ok(c, { ...result, shareUrl: `${originOf(c)}/s/${result.shareCode}` })
})

gamesRoute.get('/', async (c) => {
  const user = c.get('user') as { id: number }
  const page = Math.max(1, Number(c.req.query('page') ?? 1))
  const size = Math.min(50, Math.max(1, Number(c.req.query('size') ?? 20)))
  const offset = (page - 1) * size

  const { results } = await c.env.DB.prepare(
    `SELECT g.id, g.title, g.share_code, g.difficulty, g.question_count, g.play_limit, g.allow_replay,
            g.gen_mode, g.status, g.created_at,
            t.name AS template_name, t.code AS template_code, t.mode AS template_mode,
            ${KP_NAME_SQL} AS kp_name,
            (SELECT COUNT(*) FROM game_attempts a WHERE a.game_id = g.id AND a.duplicate = 0) AS played_total,
            (SELECT COUNT(DISTINCT a.device_id) FROM game_attempts a WHERE a.game_id = g.id AND a.duplicate = 0) AS players
       FROM games g
       JOIN templates t ON t.id = g.template_id
       LEFT JOIN knowledge_points k ON k.id = g.kp_id
      WHERE g.created_by = ? AND g.status != 'deleted'
      ORDER BY g.id DESC LIMIT ? OFFSET ?`,
  )
    .bind(user.id, size, offset)
    .all()

  const total = (await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM games WHERE created_by = ? AND status != 'deleted'`).bind(user.id).first<{ n: number }>())?.n ?? 0
  const origin = originOf(c)
  const items = (results ?? []).map((r: Record<string, unknown>) => ({ ...r, share_url: `${origin}/s/${r.share_code}` }))
  return ok(c, { items, total, page, size })
})

gamesRoute.get('/:id', async (c) => {
  const user = c.get('user') as { id: number }
  const id = Number(c.req.param('id'))
  const g = await c.env.DB.prepare(
    `SELECT g.*, t.name AS template_name, t.code AS template_code, t.mode AS template_mode, t.entry_path,
            ${KP_NAME_SQL} AS kp_name
       FROM games g
       JOIN templates t ON t.id = g.template_id
       LEFT JOIN knowledge_points k ON k.id = g.kp_id
      WHERE g.id = ? AND g.created_by = ? AND g.status != 'deleted'`,
  )
    .bind(id, user.id)
    .first<Record<string, unknown>>()
  if (!g) throw new AppError('NOT_FOUND', '游戏不存在')

  const playedTotal = (await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM game_attempts WHERE game_id = ? AND duplicate = 0`).bind(id).first<{ n: number }>())?.n ?? 0
  const origin = originOf(c)
  return ok(c, {
    ...g,
    kp_snapshot: JSON.parse((g.kp_snapshot_json as string) || '{}'),
    played_total: playedTotal,
    share_url: `${origin}/s/${g.share_code}`,
  })
})

/** 创作者预览：完整题目（含答案与解析），仅创建者本人可用；不写配额与成绩 */
gamesRoute.get('/:id/play-data', async (c) => {
  const user = c.get('user') as { id: number }
  const id = Number(c.req.param('id'))
  const g = await c.env.DB.prepare(
    `SELECT g.*, t.code AS template_code, t.mode AS template_mode, t.entry_path, t.name AS template_name
       FROM games g JOIN templates t ON t.id = g.template_id
      WHERE g.id = ? AND g.created_by = ? AND g.status != 'deleted'`,
  ).bind(id, user.id).first<Record<string, unknown>>()
  if (!g) throw new AppError('NOT_FOUND', '游戏不存在')

  const gq = await c.env.DB.prepare(
    `SELECT question_snapshot_json FROM game_questions WHERE game_id = ? ORDER BY seq ASC`,
  ).bind(id).all<{ question_snapshot_json: string }>()
  const questions = (gq.results ?? [])
    .map((r) => {
      try { return JSON.parse(r.question_snapshot_json) } catch { return null }
    })
    .filter(Boolean)
  const kpSnap = (() => { try { return JSON.parse((g.kp_snapshot_json as string) || '{}') } catch { return {} } })()

  return ok(c, {
    game: { id, title: g.title, difficulty: g.difficulty, questionCount: g.question_count },
    kp: { name: kpSnap.name, chain: kpSnap.chain ?? [] },
    template: { code: g.template_code, name: g.template_name, mode: g.template_mode, entryPath: g.entry_path },
    questions,
  })
})

gamesRoute.delete('/:id', async (c) => {
  const user = c.get('user') as { id: number }
  const id = Number(c.req.param('id'))
  const res = await c.env.DB.prepare(`UPDATE games SET status = 'deleted' WHERE id = ? AND created_by = ?`).bind(id, user.id).run()
  if (!res.meta.changes) throw new AppError('NOT_FOUND', '游戏不存在')
  return ok(c, { deleted: true })
})
