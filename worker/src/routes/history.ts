/**
 * 历史与错题路由（T070/T073，US6）
 * GET  /api/history?deviceId=&page=&size=   本设备最近游玩（免登录设备视角）
 * GET  /api/wrongbook?deviceId=&mastered=   错题按知识点聚合（原题/我的答案/正确答案/解析/次数/来源游戏）
 * POST /api/wrongbook/:id/mastered          标记已掌握
 * POST /api/history/review                  选定 kp 列表 → 排除原错题生成复习局（走 createGame）
 */
import { Hono } from 'hono'
import type { AppEnv } from '../types'
import { ok } from '../lib/response'
import { AppError } from '../lib/errors'
import { KP_NAME_SQL } from '../lib/sql-snippets'
import { createGame } from '../services/game-create'

export const historyRoute = new Hono<AppEnv>()

function requireDeviceId(q: string | undefined): string {
  const deviceId = (q || '').trim()
  if (!deviceId || deviceId.length > 64) throw new AppError('VALIDATION_ERROR', '缺少设备标识')
  return deviceId
}

historyRoute.get('/history', async (c) => {
  const deviceId = requireDeviceId(c.req.query('deviceId'))
  const page = Math.max(1, Number(c.req.query('page') ?? 1))
  const size = Math.min(50, Math.max(1, Number(c.req.query('size') ?? 20)))
  const offset = (page - 1) * size

  const { results } = await c.env.DB.prepare(
    `SELECT a.id, a.game_id, a.score, a.total, a.duration_ms, a.abnormal, a.created_at,
            g.title AS game_title, g.share_code,
            t.name AS template_name, ${KP_NAME_SQL} AS kp_name
       FROM game_attempts a
       JOIN games g ON g.id = a.game_id AND g.status != 'deleted'
       JOIN templates t ON t.id = g.template_id
       LEFT JOIN knowledge_points k ON k.id = g.kp_id
      WHERE a.device_id = ? AND a.duplicate = 0
      ORDER BY a.id DESC LIMIT ? OFFSET ?`,
  ).bind(deviceId, size, offset).all()

  const total = (
    await c.env.DB.prepare(
      `SELECT COUNT(*) AS n FROM game_attempts a
        JOIN games g ON g.id = a.game_id AND g.status != 'deleted'
       WHERE a.device_id = ? AND a.duplicate = 0`,
    ).bind(deviceId).first<{ n: number }>()
  )?.n ?? 0

  // 错题数 = 未答对题数（判分每题 1 分）；历史页同时给出该游戏错题本当前未掌握数
  const items = (results ?? []).map((r: Record<string, unknown>) => ({
    ...r,
    wrongCount: Math.max(0, Number(r.total) - Number(r.score)),
    shareUrl: `${new URL(c.req.url).origin}/s/${r.share_code}`,
  }))
  return ok(c, { items, total, page, size })
})

historyRoute.get('/wrongbook', async (c) => {
  const deviceId = requireDeviceId(c.req.query('deviceId'))
  const mastered = c.req.query('mastered')

  const masteredSql = mastered === '0' ? 'AND w.mastered = 0' : mastered === '1' ? 'AND w.mastered = 1' : ''
  const { results } = await c.env.DB.prepare(
    `SELECT w.id, w.question_id, w.my_answer, w.wrong_count, w.last_wrong_at, w.mastered,
            q.type, q.stem, q.options_json, q.answer, q.analysis, w.kp_id, q.bank_id,
            COALESCE(k.name, b.name, '题库错题') AS kp_name, g.title AS game_title
       FROM wrong_book w
       JOIN questions q ON q.id = w.question_id
       LEFT JOIN knowledge_points k ON k.id = w.kp_id
       LEFT JOIN question_banks b ON b.id = q.bank_id
       JOIN games g ON g.id = w.game_id
      WHERE w.device_id = ? ${masteredSql}
      ORDER BY w.last_wrong_at DESC`,
  ).bind(deviceId).all<Record<string, unknown>>()

  // 分组：知识点制按 kp_id；题库制错题 kp_id=0，回落到题目所属题库（bank_id）
  type GroupOut = { groupId: string; kind: 'kp' | 'bank'; refId: number; kpId: number; kpName: string; items: unknown[] }
  const groups = new Map<string, GroupOut>()
  for (const r of results ?? []) {
    const kpId = Number(r.kp_id) || 0
    const bankId = Number(r.bank_id) || 0
    const kind: 'kp' | 'bank' = kpId > 0 ? 'kp' : 'bank'
    const refId = kind === 'kp' ? kpId : bankId
    const groupId = `${kind}:${refId}`
    let g = groups.get(groupId)
    if (!g) {
      g = { groupId, kind, refId, kpId, kpName: String(r.kp_name), items: [] }
      groups.set(groupId, g)
    }
    let options: unknown = []
    try { options = JSON.parse(String(r.options_json || '[]')) } catch { /* ignore */ }
    g.items.push({
      id: r.id,
      questionId: r.question_id,
      type: r.type,
      stem: r.stem,
      options,
      answer: r.answer,
      analysis: r.analysis,
      myAnswer: r.my_answer,
      wrongCount: r.wrong_count,
      lastWrongAt: r.last_wrong_at,
      mastered: !!r.mastered,
      gameTitle: r.game_title,
    })
  }
  const unmasteredTotal = (
    await c.env.DB.prepare(
      `SELECT COUNT(*) AS n FROM wrong_book WHERE device_id = ? AND mastered = 0`,
    ).bind(deviceId).first<{ n: number }>()
  )?.n ?? 0

  return ok(c, { groups: [...groups.values()], total: (results ?? []).length, unmasteredTotal })
})

historyRoute.post('/wrongbook/:id/mastered', async (c) => {
  const id = Number(c.req.param('id'))
  const body = (await c.req.json().catch(() => null)) as null | { deviceId?: string; mastered?: boolean }
  const deviceId = requireDeviceId(body?.deviceId)
  const res = await c.env.DB.prepare(
    `UPDATE wrong_book SET mastered = ? WHERE id = ? AND device_id = ?`,
  ).bind(body?.mastered === false ? 0 : 1, id, deviceId).run()
  if (!res.meta.changes) throw new AppError('NOT_FOUND', '错题记录不存在')
  return ok(c, { updated: true })
})

/**
 * 复习生成（T073）：选定 kp 列表 → 每个 kp 排除本设备原错题 → 生成新游戏
 * 复习局不重播旧题题干；标记 config.review=true；返回分享码直接进入游玩
 */
historyRoute.post('/history/review', async (c) => {
  const body = (await c.req.json().catch(() => null)) as null | {
    deviceId?: string
    /** 复习目标：知识点（kp）或题库（bank），顺序保留、上限 5 */
    targets?: { kind?: string; refId?: number }[]
    /** 兼容旧调用：仅知识点 */
    kpIds?: number[]
    templateId?: number
    questionCount?: number
    playLimit?: number
  }
  const deviceId = requireDeviceId(body?.deviceId)
  if (!body?.templateId) throw new AppError('VALIDATION_ERROR', '请选择游戏模板')
  const templateId = Number(body.templateId)
  const questionCount = Number(body.questionCount ?? 10)
  const playLimit = Number(body.playLimit ?? 1)

  const targets: { kind: 'kp' | 'bank'; refId: number }[] = []
  const seen = new Set<string>()
  const pushTarget = (kind: 'kp' | 'bank', refId: number) => {
    const key = `${kind}:${refId}`
    if (!(refId > 0) || seen.has(key)) return
    seen.add(key)
    targets.push({ kind, refId })
  }
  for (const t of body.targets ?? []) {
    const kind = t?.kind === 'bank' ? 'bank' : t?.kind === 'kp' ? 'kp' : null
    if (kind) pushTarget(kind, Number(t?.refId))
  }
  for (const id of body.kpIds ?? []) pushTarget('kp', Number(id))
  if (!targets.length) throw new AppError('VALIDATION_ERROR', '请选择要复习的知识点或题库')

  type ReviewGame = {
    groupId: string
    kind: 'kp' | 'bank'
    refId: number
    kpId: number
    kpName: string
    gameId: number
    shareCode: string
    shareUrl: string
  }
  const games: ReviewGame[] = []
  const origin = new URL(c.req.url).origin

  for (const t of targets.slice(0, 5)) {
    // 本设备该目标下的未掌握错题（原错题不重播，换同类新题）
    const wrong = t.kind === 'kp'
      ? await c.env.DB.prepare(
          `SELECT DISTINCT w.question_id FROM wrong_book w
            WHERE w.device_id = ? AND w.kp_id = ? AND w.mastered = 0`,
        ).bind(deviceId, t.refId).all<{ question_id: number }>()
      : await c.env.DB.prepare(
          `SELECT DISTINCT w.question_id FROM wrong_book w JOIN questions q ON q.id = w.question_id
            WHERE w.device_id = ? AND q.bank_id = ? AND w.mastered = 0`,
        ).bind(deviceId, t.refId).all<{ question_id: number }>()
    const excludeIds = (wrong.results ?? []).map((r) => r.question_id)

    const name = t.kind === 'kp'
      ? (await c.env.DB.prepare(`SELECT name FROM knowledge_points WHERE id = ?`).bind(t.refId).first<{ name: string }>())?.name
      : (await c.env.DB.prepare(`SELECT name FROM question_banks WHERE id = ? AND status = 'active'`).bind(t.refId).first<{ name: string }>())?.name
    if (!name) continue

    try {
      const result = await createGame(c.env, 0, t.kind === 'kp'
        ? { kpId: t.refId, templateId, difficulty: 2, questionCount, playLimit, allowReplay: true, excludeIds }
        : { bankIds: [t.refId], templateId, difficulty: 2, questionCount, playLimit, allowReplay: true, excludeIds })
      games.push({
        groupId: `${t.kind}:${t.refId}`,
        kind: t.kind,
        refId: t.refId,
        kpId: t.kind === 'kp' ? t.refId : 0,
        kpName: name,
        gameId: result.gameId,
        shareCode: result.shareCode,
        shareUrl: `${origin}/s/${result.shareCode}`,
      })
    } catch {
      // 单个目标生成失败（题库无题/AI 不可用）不影响其余目标
    }
  }
  if (!games.length) throw new AppError('VALIDATION_ERROR', '没有可复习的题目，请稍后重试')
  return ok(c, { games })
})
