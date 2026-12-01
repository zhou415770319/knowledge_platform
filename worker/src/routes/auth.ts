import { Hono } from 'hono'
import { setCookie, deleteCookie, getCookie } from 'hono/cookie'
import type { AppEnv } from '../types'
import { ok } from '../lib/response'
import { AppError } from '../lib/errors'
import { hashPassword, verifyPassword } from '../lib/password'
import { signSession, verifySession, SESSION_COOKIE, SESSION_TTL } from '../lib/jwt'
import { isMember as calcMember } from '../lib/membership'

export const authRoute = new Hono<AppEnv>()

const nowIso = () => new Date().toISOString()

/** 系统初始化探测：users 为空时前端显示"首次初始化"标签页 */
authRoute.get('/bootstrap-ping', async (c) => {
  const count = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM users').first<{ n: number }>()
  return ok(c, { bootstrapOpen: (count?.n ?? 0) === 0 })
})

/** 仅当系统没有任何用户时可调用：创建第一个管理员 */
authRoute.post('/bootstrap', async (c) => {
  const body = await c.req.json<{ username?: string; password?: string; displayName?: string }>().catch(() => null)
  if (!body?.username || !body.password) throw new AppError('VALIDATION_ERROR', '需要 username 与 password')
  if (body.password.length < 8) throw new AppError('VALIDATION_ERROR', '密码至少 8 位')

  const count = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM users').first<{ n: number }>()
  if ((count?.n ?? 0) > 0) throw new AppError('FORBIDDEN', '系统已初始化，禁止重复 bootstrap')

  const hash = await hashPassword(body.password)
  await c.env.DB.prepare(
    `INSERT INTO users (username, password_hash, display_name, role, status, created_at)
     VALUES (?1, ?2, ?3, 'admin', 'active', ?4)`,
  )
    .bind(body.username, hash, body.displayName ?? '管理员', nowIso())
    .run()
  return ok(c, { username: body.username, role: 'admin' }, '管理员已创建，请登录')
})

authRoute.post('/login', async (c) => {
  const body = await c.req.json<{ username?: string; password?: string }>().catch(() => null)
  if (!body?.username || !body.password) throw new AppError('VALIDATION_ERROR', '需要 username 与 password')

  const row = await c.env.DB.prepare(
    'SELECT id, username, password_hash, display_name, role, status, member_level, member_until FROM users WHERE username = ?1',
  )
    .bind(body.username)
    .first<{ id: number; username: string; password_hash: string; display_name: string; role: string; status: string; member_level: string | null; member_until: string | null }>()
  if (!row || !(await verifyPassword(body.password, row.password_hash))) {
    throw new AppError('VALIDATION_ERROR', '用户名或密码错误')
  }
  if (row.status === 'pending') throw new AppError('FORBIDDEN', '账号待管理员启用')
  if (row.status !== 'active') throw new AppError('FORBIDDEN', '账号已停用')

  const user = {
    id: row.id,
    username: row.username,
    role: row.role as 'admin' | 'creator',
    displayName: row.display_name,
    isMember: calcMember(row),
  }
  const token = await signSession(user, c.env.JWT_SECRET || c.env.APP_SECRET)
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'Lax',
    path: '/',
    maxAge: SESSION_TTL,
    secure: new URL(c.req.url).protocol === 'https:',
  })
  return ok(c, { id: user.id, username: user.username, role: user.role, displayName: user.displayName })
})

authRoute.post('/logout', (c) => {
  deleteCookie(c, SESSION_COOKIE, { path: '/' })
  return ok(c, null, '已退出')
})

authRoute.get('/me', async (c) => {
  const token = getCookie(c, SESSION_COOKIE)
  const user = token ? await verifySession(token, c.env.JWT_SECRET || c.env.APP_SECRET) : null
  if (!user) throw new AppError('AUTH_REQUIRED')
  // 会员状态实时查库：管理员切换后立即生效，不受 7 天 token 快照影响
  const row = await c.env.DB.prepare('SELECT role, member_level, member_until FROM users WHERE id = ?1')
    .bind(user.id)
    .first<{ role: string; member_level: string | null; member_until: string | null }>()
  return ok(c, { ...user, isMember: calcMember(row) })
})

/** 自助注册：创建待启用创作者 */
authRoute.post('/register', async (c) => {
  const body = await c.req.json<{ username?: string; password?: string; displayName?: string }>().catch(() => null)
  if (!body?.username || !body.password) throw new AppError('VALIDATION_ERROR', '需要 username 与 password')
  if (body.password.length < 8) throw new AppError('VALIDATION_ERROR', '密码至少 8 位')

  const exists = await c.env.DB.prepare('SELECT id FROM users WHERE username = ?1').bind(body.username).first()
  if (exists) throw new AppError('CONFLICT', '用户名已存在')

  const hash = await hashPassword(body.password)
  await c.env.DB.prepare(
    `INSERT INTO users (username, password_hash, display_name, role, status, created_at)
     VALUES (?1, ?2, ?3, 'creator', 'pending', ?4)`,
  )
    .bind(body.username, hash, body.displayName ?? body.username, nowIso())
    .run()
  return ok(c, null, '注册成功，请等待管理员启用')
})

