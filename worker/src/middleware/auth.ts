import { createMiddleware } from 'hono/factory'
import { getCookie } from 'hono/cookie'
import type { AppEnv } from '../types'
import { verifySession, SESSION_COOKIE } from '../lib/jwt'
import { AppError } from '../lib/errors'

/** 需要登录（匿名通道 /api/play/*、/s 页面不走此中间件） */
export const requireAuth = createMiddleware<AppEnv>(async (c, next) => {
  const token = getCookie(c, SESSION_COOKIE) ?? bearer(c)
  const secret = c.env.JWT_SECRET || c.env.APP_SECRET
  const user = token ? await verifySession(token, secret) : null
  if (!user) throw new AppError('AUTH_REQUIRED')
  c.set('user', user)
  await next()
})

/** 角色守卫：requireRole('admin') / requireRole('admin','creator') */
export function requireRole(...roles: Array<'admin' | 'creator'>) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const user = c.get('user')
    if (!user) throw new AppError('AUTH_REQUIRED')
    if (!roles.includes(user.role)) throw new AppError('FORBIDDEN')
    await next()
  })
}

function bearer(c: { req: { header: (k: string) => string | undefined } }): string | undefined {
  const h = c.req.header('authorization')
  return h?.startsWith('Bearer ') ? h.slice(7) : undefined
}
