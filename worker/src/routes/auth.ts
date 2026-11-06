import { Hono } from 'hono'
import { setCookie, deleteCookie, getCookie } from 'hono/cookie'
import type { AppEnv } from '../types'
import { ok } from '../lib/response'
import { AppError } from '../lib/errors'
import { hashPassword, verifyPassword } from '../lib/password'
import { signSession, verifySession, SESSION_COOKIE, SESSION_TTL } from '../lib/jwt'
import { requireAuth } from '../middleware/auth'
import { seal, open } from '../lib/crypto-box'
import { verifyGithubToken } from '../lib/gh-market'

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
    'SELECT id, username, password_hash, display_name, role, status FROM users WHERE username = ?1',
  )
    .bind(body.username)
    .first<{ id: number; username: string; password_hash: string; display_name: string; role: string; status: string }>()
  if (!row || !(await verifyPassword(body.password, row.password_hash))) {
    throw new AppError('VALIDATION_ERROR', '用户名或密码错误')
  }
  if (row.status === 'pending') throw new AppError('FORBIDDEN', '账号待管理员启用')
  if (row.status !== 'active') throw new AppError('FORBIDDEN', '账号已停用')

  const user = { id: row.id, username: row.username, role: row.role as 'admin' | 'creator', displayName: row.display_name }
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
  return ok(c, user)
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

/* ------------------------------------------------------------------ *
 * GitHub 身份绑定（模板投稿以「投稿者本人」身份开 PR）
 * ------------------------------------------------------------------ */

/** Token 创建引导页：classic PAT，勾 public_repo 即可（fork + 读写自己的仓库） */
const PAT_CREATE_URL = 'https://github.com/settings/tokens/new?scopes=public_repo&description=knowledge-platform-%E6%A8%A1%E6%9D%BF%E6%8A%95%E7%A8%BF'

authRoute.get('/github', requireAuth, async (c) => {
  const user = c.get('user') as { id: number }
  const row = await c.env.DB.prepare(
    'SELECT github_login, github_avatar, github_bound_at FROM users WHERE id = ?',
  )
    .bind(user.id)
    .first<{ github_login: string | null; github_avatar: string | null; github_bound_at: string | null }>()
  return ok(c, {
    bound: !!row?.github_login,
    login: row?.github_login ?? null,
    avatar: row?.github_avatar ?? null,
    boundAt: row?.github_bound_at ?? null,
    createTokenUrl: PAT_CREATE_URL,
  })
})

authRoute.post('/github', requireAuth, async (c) => {
  const user = c.get('user') as { id: number }
  const body = await c.req.json<{ token?: string }>().catch(() => null)
  const token = (body?.token ?? '').trim()
  if (!token) throw new AppError('VALIDATION_ERROR', '请填写 GitHub Token')
  if (token.length < 20 || token.length > 255) throw new AppError('VALIDATION_ERROR', 'Token 格式异常，请检查是否粘贴完整')

  const gh = await verifyGithubToken(token)
  const enc = await seal(c.env.APP_SECRET, token)
  await c.env.DB.prepare(
    'UPDATE users SET github_login = ?, github_token_enc = ?, github_avatar = ?, github_bound_at = ? WHERE id = ?',
  )
    .bind(gh.login, enc, gh.avatarUrl, nowIso(), user.id)
    .run()
  return ok(c, { login: gh.login, avatar: gh.avatarUrl }, `已绑定 GitHub 账号 @${gh.login}`)
})

authRoute.delete('/github', requireAuth, async (c) => {
  const user = c.get('user') as { id: number }
  await c.env.DB.prepare(
    'UPDATE users SET github_login = NULL, github_token_enc = NULL, github_avatar = NULL, github_bound_at = NULL WHERE id = ?',
  )
    .bind(user.id)
    .run()
  return ok(c, null, '已解绑 GitHub 账号')
})
