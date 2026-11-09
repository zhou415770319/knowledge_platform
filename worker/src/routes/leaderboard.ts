/**
 * 排行榜接口（T068，US9）
 * GET /api/leaderboard/:gameId?deviceId=
 * 每设备取最好成绩（同分取最快用时），排除异常时长（abnormal=1）与去重标记记录；
 * 排序：分数 DESC、用时 ASC；带 deviceId 时返回我的名次定位。免登录可读。
 */
import { Hono } from 'hono'
import type { AppEnv } from '../types'
import { ok } from '../lib/response'
import { AppError } from '../lib/errors'
import { KP_NAME_SQL } from '../lib/sql-snippets'

export const leaderboardRoute = new Hono<AppEnv>()

type AttemptRow = {
  device_id: string
  user_id: number | null
  nickname: string
  score: number
  total: number
  duration_ms: number
  abnormal: number
}

leaderboardRoute.get('/:gameId', async (c) => {
  const gameId = Number(c.req.param('gameId'))
  if (!Number.isFinite(gameId)) throw new AppError('VALIDATION_ERROR', '游戏 ID 无效')
  const myDeviceId = (c.req.query('deviceId') || '').trim()

  const game = await c.env.DB.prepare(
    `SELECT g.id, g.title, g.question_count, g.status, ${KP_NAME_SQL} AS kp_name
       FROM games g LEFT JOIN knowledge_points k ON k.id = g.kp_id
      WHERE g.id = ? AND g.status != 'deleted'`,
  ).bind(gameId).first<{ id: number; title: string; question_count: number; status: string; kp_name: string }>()
  if (!game) throw new AppError('NOT_FOUND', '游戏不存在')

  const { results } = await c.env.DB.prepare(
    `SELECT device_id, user_id, nickname, score, total, duration_ms, abnormal
       FROM game_attempts
      WHERE game_id = ? AND duplicate = 0 AND abnormal = 0
      ORDER BY id ASC`,
  ).bind(gameId).all<AttemptRow>()

  // 每设备取最好成绩：分数 DESC，同分取最快用时
  const byDevice = new Map<string, AttemptRow & { plays: number }>()
  for (const a of results ?? []) {
    const cur = byDevice.get(a.device_id)
    if (!cur) {
      byDevice.set(a.device_id, { ...a, plays: 1 })
    } else {
      cur.plays++
      if (a.score > cur.score || (a.score === cur.score && a.duration_ms < cur.duration_ms)) {
        cur.score = a.score
        cur.total = a.total
        cur.duration_ms = a.duration_ms
        cur.nickname = a.nickname || cur.nickname
      }
    }
  }

  const items = [...byDevice.values()]
    .sort((x, y) => y.score - x.score || x.duration_ms - y.duration_ms)
    .map((r, i) => ({
      rank: i + 1,
      nickname: r.nickname || '',
      account: !!r.user_id,
      deviceCode: r.device_id.replace(/-/g, '').slice(0, 6).toUpperCase(),
      bestScore: r.score,
      accuracy: r.total > 0 ? Math.round((r.score / r.total) * 100) : 0,
      durationMs: r.duration_ms,
      plays: r.plays,
      mine: !!myDeviceId && r.device_id === myDeviceId,
    }))

  let mine: { rank: number; bestScore: number } | null = null
  const mineRow = items.find((r) => r.mine)
  if (mineRow) mine = { rank: mineRow.rank, bestScore: mineRow.bestScore }

  return ok(c, {
    game: { id: game.id, title: game.title, kpName: game.kp_name, questionCount: game.question_count },
    items,
    total: items.length,
    mine,
  })
})
