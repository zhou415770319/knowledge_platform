/**
 * 公开站点接口（无需登录）
 * GET /api/public/stats      首页数据：题量 / 知识点 / 游戏 / 玩家
 * GET /api/public/templates  已上架玩法模板（首页玩法展示）
 * 仅暴露聚合数字与非敏感展示字段，不含任何题目内容与创作者信息。
 */
import { Hono } from 'hono'
import type { AppEnv } from '../types'
import { ok } from '../lib/response'

export const publicRoute = new Hono<AppEnv>()

const countOf = (r: D1Result | undefined): number =>
  ((r?.results?.[0] as { n?: number } | undefined)?.n ?? 0) as number

publicRoute.get('/stats', async (c) => {
  const [games, questions, kps, players] = await c.env.DB.batch([
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM games WHERE status != 'deleted'`),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM questions`),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM knowledge_points`),
    c.env.DB.prepare(`SELECT COUNT(DISTINCT device_id) AS n FROM game_attempts WHERE duplicate = 0`),
  ])

  return ok(c, {
    games: countOf(games),
    questions: countOf(questions),
    knowledgePoints: countOf(kps),
    players: countOf(players),
  })
})

publicRoute.get('/templates', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT code, name, description, category
       FROM templates
      WHERE status = 'published'
      ORDER BY is_official DESC, id ASC
      LIMIT 8`,
  ).all()

  return ok(c, { items: results ?? [] })
})
