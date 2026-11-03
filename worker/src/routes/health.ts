import { Hono } from 'hono'
import type { AppEnv } from '../types'
import { ok } from '../lib/response'

export const healthRoute = new Hono<AppEnv>()

healthRoute.get('/health', async (c) => {
  const checks: Record<string, string> = {}
  try {
    await c.env.DB.prepare('SELECT 1').first()
    checks.db = 'ok'
  } catch (e) {
    checks.db = `fail: ${(e as Error).message.slice(0, 80)}`
  }
  try {
    await c.env.CACHE.get('health-probe')
    checks.kv = 'ok'
  } catch (e) {
    checks.kv = `fail: ${(e as Error).message.slice(0, 80)}`
  }
  const allOk = Object.values(checks).every((v) => v === 'ok')
  return ok(c, { status: allOk ? 'healthy' : 'degraded', checks, time: new Date().toISOString() })
})
