/**
 * 首页看板接口（T065）
 * GET /api/dashboard/stats        统计卡片（游戏数/游玩人次/玩家数/知识点/题量 + 学科分布）
 * GET /api/dashboard/recent-games 最近游戏 8 条（含分享链接）
 * GET /api/dashboard/todos        待办告警（按角色区分）
 * scope：admin 看全平台，creator 看本人数据（知识点/题库为平台共享，两侧同源）
 */
import { Hono } from 'hono'
import type { AppEnv } from '../types'
import { requireAuth } from '../middleware/auth'
import { ok } from '../lib/response'
import { KP_NAME_SQL, SUBJECT_SQL } from '../lib/sql-snippets'

export const dashboardRoute = new Hono<AppEnv>()

dashboardRoute.use('*', requireAuth)

dashboardRoute.get('/stats', async (c) => {
  const user = c.get('user') as { id: number; role: string }
  const isAdmin = user.role === 'admin'
  const scope = isAdmin ? '' : 'AND g.created_by = ?'
  const bind: number[] = isAdmin ? [] : [user.id]

  const gameStats = await c.env.DB.prepare(
    `SELECT COUNT(*) AS games,
            COALESCE(SUM(a.played), 0) AS attempts,
            0 AS players
       FROM games g
       LEFT JOIN (
         SELECT game_id, COUNT(*) AS played
           FROM game_attempts WHERE duplicate = 0 GROUP BY game_id
       ) a ON a.game_id = g.id
      WHERE g.status != 'deleted' ${scope}`,
  )
    .bind(...bind)
    .first<{ games: number; attempts: number }>()

  const players = await c.env.DB.prepare(
    `SELECT COUNT(DISTINCT a.device_id) AS n
       FROM game_attempts a JOIN games g ON g.id = a.game_id
      WHERE a.duplicate = 0 AND g.status != 'deleted' ${scope}`,
  )
    .bind(...bind)
    .first<{ n: number }>()

  // 平台共享资源（知识点/题库）不按创建者隔离
  const shared = await c.env.DB.batch([
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM knowledge_points`),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM questions`),
  ])
  const kpCount = (shared[0].results?.[0] as { n?: number } | undefined)?.n ?? 0
  const questionCount = (shared[1].results?.[0] as { n?: number } | undefined)?.n ?? 0

  // 学科分布：按游戏关联知识点/题库的学科统计（题库制无 kp_id，回退快照里的题库学科）
  // GROUP BY 必须重复完整表达式——按别名分组会退化为按 k.subject，NULL 组与题库组会拆成两行同名学科
  const dist = await c.env.DB.prepare(
    `SELECT ${SUBJECT_SQL} AS subject, COUNT(*) AS n
       FROM games g LEFT JOIN knowledge_points k ON k.id = g.kp_id
      WHERE g.status != 'deleted' ${scope}
      GROUP BY ${SUBJECT_SQL} ORDER BY n DESC`,
  )
    .bind(...bind)
    .all<{ subject: string; n: number }>()

  return ok(c, {
    scope: isAdmin ? 'platform' : 'mine',
    games: gameStats?.games ?? 0,
    attempts: gameStats?.attempts ?? 0,
    players: players?.n ?? 0,
    knowledgePoints: kpCount,
    questions: questionCount,
    subjectDist: dist.results ?? [],
  })
})

dashboardRoute.get('/recent-games', async (c) => {
  const user = c.get('user') as { id: number; role: string }
  const isAdmin = user.role === 'admin'
  const scope = isAdmin ? '' : 'AND g.created_by = ?'
  const bind: number[] = isAdmin ? [] : [user.id]

  const { results } = await c.env.DB.prepare(
    `SELECT g.id, g.title, g.share_code, g.question_count, g.play_limit, g.created_at,
            t.name AS template_name, ${KP_NAME_SQL} AS kp_name,
            (SELECT COUNT(*) FROM game_attempts a WHERE a.game_id = g.id AND a.duplicate = 0) AS played_total,
            (SELECT COUNT(DISTINCT a.device_id) FROM game_attempts a WHERE a.game_id = g.id AND a.duplicate = 0) AS players
       FROM games g
       JOIN templates t ON t.id = g.template_id
       LEFT JOIN knowledge_points k ON k.id = g.kp_id
      WHERE g.status != 'deleted' ${scope}
      ORDER BY g.id DESC LIMIT 8`,
  )
    .bind(...bind)
    .all()

  const origin = new URL(c.req.url).origin
  const items = (results ?? []).map((r: Record<string, unknown>) => ({
    ...r,
    share_url: `${origin}/s/${r.share_code}`,
  }))
  return ok(c, { items })
})

dashboardRoute.get('/todos', async (c) => {
  const user = c.get('user') as { id: number; role: string }
  const isAdmin = user.role === 'admin'
  const items: Array<{ type: string; label: string; count: number; link: string }> = []

  if (isAdmin) {
    const [pendingKp, pendingUser, reviewQ, pendingTpl] = await c.env.DB.batch([
      c.env.DB.prepare(`SELECT COUNT(*) AS n FROM kp_submissions WHERE status = 'pending'`),
      c.env.DB.prepare(`SELECT COUNT(*) AS n FROM users WHERE status = 'pending'`),
      c.env.DB.prepare(`SELECT COUNT(*) AS n FROM questions WHERE quality_flag = 'review'`),
      c.env.DB.prepare(`SELECT COUNT(*) AS n FROM templates WHERE status = 'pending'`),
    ])
    const n = (r: typeof pendingKp) => (r.results?.[0] as { n?: number } | undefined)?.n ?? 0
    if (n(pendingKp)) items.push({ type: 'kp', label: '待审核知识点投稿', count: n(pendingKp), link: '/admin/kp-review' })
    if (n(pendingUser)) items.push({ type: 'user', label: '待开通账号', count: n(pendingUser), link: '/admin/users' })
    if (n(reviewQ)) items.push({ type: 'question', label: '待复核 AI 出题（低置信度）', count: n(reviewQ), link: '/questions' })
    if (n(pendingTpl)) items.push({ type: 'template', label: '待审核模板上架', count: n(pendingTpl), link: '/admin/templates' })
  } else {
    const pending = await c.env.DB.prepare(
      `SELECT COUNT(*) AS n FROM kp_submissions WHERE submitter_id = ? AND status = 'pending'`,
    ).bind(user.id).first<{ n: number }>()
    if (pending?.n) items.push({ type: 'kp', label: '我的知识点投稿待审核', count: pending.n, link: '/knowledge' })
  }
  return ok(c, { items })
})
