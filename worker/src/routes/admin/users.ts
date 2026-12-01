/**
 * 账号管理（admin）
 * GET  /api/admin/users              账号列表（status=all|pending|active|disabled，keyword 搜索）
 * POST /api/admin/users/:id/status   启用 / 停用（注册审核）
 * POST /api/admin/users/:id/role     调整角色（admin / creator）
 * POST /api/admin/users/:id/member   切换会员（导出试卷 50/100 题权限）
 * POST /api/admin/users/:id/password 重置密码
 * 保护：不能改自己的状态与角色；不能停用/降级最后一个可用管理员。
 */
import { Hono } from 'hono'
import type { Context } from 'hono'
import type { AppEnv } from '../../types'
import { requireAuth, requireRole } from '../../middleware/auth'
import { ok } from '../../lib/response'
import { AppError } from '../../lib/errors'
import { hashPassword } from '../../lib/password'
import { isMember as calcMember } from '../../lib/membership'

export const adminUsersRoute = new Hono<AppEnv>()

adminUsersRoute.use('*', requireAuth, requireRole('admin'))

type Target = { id: number; username: string; role: string; status: string }

/** 取目标账号；不存在则 404 */
async function loadTarget(c: Context<AppEnv>, id: number) {
  const t = await c.env.DB.prepare(`SELECT id, username, role, status FROM users WHERE id = ?`)
    .bind(id)
    .first<Target>()
  if (!t) throw new AppError('NOT_FOUND', '账号不存在')
  return t
}

/** 保证系统里至少保留一个可用管理员 */
async function assertNotLastAdmin(c: Context<AppEnv>, excludeId: number) {
  const row = await c.env.DB.prepare(
    `SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND status = 'active' AND id != ?`,
  )
    .bind(excludeId)
    .first<{ n: number }>()
  if ((row?.n ?? 0) < 1) throw new AppError('VALIDATION_ERROR', '系统至少需要保留一个可用的管理员账号')
}

adminUsersRoute.get('/', async (c) => {
  const status = c.req.query('status') || 'all'
  const keyword = (c.req.query('keyword') || '').trim()

  const { results } = await c.env.DB.prepare(
    `SELECT id, username, display_name, role, status, member_level, member_until, created_at
       FROM users
      WHERE (?1 = 'all' OR status = ?1)
        AND (?2 = '' OR username LIKE '%' || ?2 || '%' OR display_name LIKE '%' || ?2 || '%')
      ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'active' THEN 1 ELSE 2 END, id DESC`,
  )
    .bind(status, keyword)
    .all()

  const counts = await c.env.DB.prepare(
    `SELECT
       SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
       SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS active,
       SUM(CASE WHEN status = 'disabled' THEN 1 ELSE 0 END) AS disabled
     FROM users`,
  ).first<{ pending: number; active: number; disabled: number }>()

  const items = (results ?? []).map((r) => {
    const row = r as Record<string, unknown>
    return {
      ...row,
      isMember: calcMember({ role: String(row.role), member_level: row.member_level as string | null, member_until: row.member_until as string | null }),
    }
  })

  return ok(c, {
    items,
    counts: {
      pending: counts?.pending ?? 0,
      active: counts?.active ?? 0,
      disabled: counts?.disabled ?? 0,
    },
  })
})

adminUsersRoute.post('/:id/status', async (c) => {
  const id = Number(c.req.param('id'))
  const me = c.get('user') as { id: number }
  const body = (await c.req.json().catch(() => null)) as null | { status?: string }
  const status = body?.status
  if (status !== 'active' && status !== 'disabled' && status !== 'pending') {
    throw new AppError('VALIDATION_ERROR', '状态取值非法')
  }

  const t = await loadTarget(c, id)
  if (t.id === me.id) throw new AppError('VALIDATION_ERROR', '不能修改自己的账号状态')
  if (t.role === 'admin' && t.status === 'active' && status !== 'active') {
    await assertNotLastAdmin(c, t.id)
  }

  await c.env.DB.prepare(`UPDATE users SET status = ? WHERE id = ?`).bind(status, id).run()
  return ok(c, { id, status })
})

adminUsersRoute.post('/:id/role', async (c) => {
  const id = Number(c.req.param('id'))
  const me = c.get('user') as { id: number }
  const body = (await c.req.json().catch(() => null)) as null | { role?: string }
  const role = body?.role
  if (role !== 'admin' && role !== 'creator') throw new AppError('VALIDATION_ERROR', '角色取值非法')

  const t = await loadTarget(c, id)
  if (t.id === me.id) throw new AppError('VALIDATION_ERROR', '不能修改自己的角色')
  if (t.role === 'admin' && role === 'creator') await assertNotLastAdmin(c, t.id)

  await c.env.DB.prepare(`UPDATE users SET role = ? WHERE id = ?`).bind(role, id).run()
  return ok(c, { id, role })
})

adminUsersRoute.post('/:id/member', async (c) => {
  const id = Number(c.req.param('id'))
  const body = (await c.req.json().catch(() => null)) as null | { member?: boolean }
  if (typeof body?.member !== 'boolean') throw new AppError('VALIDATION_ERROR', 'member 必须为布尔值')

  const t = await loadTarget(c, id)
  const level = body.member ? 'member' : 'free'
  await c.env.DB.prepare(`UPDATE users SET member_level = ?, member_until = NULL WHERE id = ?`)
    .bind(level, t.id)
    .run()
  return ok(c, { id: t.id, member: body.member })
})

adminUsersRoute.post('/:id/password', async (c) => {
  const id = Number(c.req.param('id'))
  const body = (await c.req.json().catch(() => null)) as null | { password?: string }
  if (!body?.password || body.password.length < 8) {
    throw new AppError('VALIDATION_ERROR', '密码至少 8 位')
  }
  const t = await loadTarget(c, id)
  const hash = await hashPassword(body.password)
  await c.env.DB.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).bind(hash, t.id).run()
  return ok(c, { id: t.id })
})
