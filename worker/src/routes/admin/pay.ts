/**
 * 订阅收款配置（管理员）
 * GET  /api/admin/pay  → { wechat, alipay, note }
 * PUT  /api/admin/pay  → 保存收款码（data URL）与收款说明，传 null 表示清除
 *
 * 收款码以 base64 data URL 存在 settings 表：
 *   pay_wechat_qr / pay_alipay_qr / pay_note
 * 前端会把图片先压缩到 480px 宽再上传，单张通常 20–60KB。
 */
import { Hono } from 'hono'
import type { AppEnv } from '../../types'
import { requireAuth, requireRole } from '../../middleware/auth'
import { ok } from '../../lib/response'
import { AppError } from '../../lib/errors'

export const adminPayRoute = new Hono<AppEnv>()

adminPayRoute.use('*', requireAuth, requireRole('admin'))

const KEYS = {
  wechat: 'pay_wechat_qr',
  alipay: 'pay_alipay_qr',
  note: 'pay_note',
} as const

/** data URL 上限：约 400KB（压缩后正常 60KB 以内，留足余量） */
const MAX_DATA_URL = 400 * 1024

type PayData = { wechat: string | null; alipay: string | null; note: string }

async function readPay(env: AppEnv['Bindings']): Promise<PayData> {
  const { results } = await env.DB.prepare(
    `SELECT key, value FROM settings WHERE key IN (?, ?, ?)`,
  )
    .bind(KEYS.wechat, KEYS.alipay, KEYS.note)
    .all<{ key: string; value: string }>()

  const map = Object.fromEntries((results ?? []).map((r) => [r.key, r.value]))
  return {
    wechat: map[KEYS.wechat] || null,
    alipay: map[KEYS.alipay] || null,
    note: map[KEYS.note] || '',
  }
}

adminPayRoute.get('/', async (c) => ok(c, await readPay(c.env)))

adminPayRoute.put('/', async (c) => {
  const body = await c.req.json<{ wechat?: string | null; alipay?: string | null; note?: string }>()

  for (const [field, value] of [['wechat', body.wechat], ['alipay', body.alipay]] as const) {
    if (value == null) continue
    if (typeof value !== 'string' || !value.startsWith('data:image/')) {
      throw new AppError('VALIDATION_ERROR', '收款码格式不正确，请上传图片')
    }
    if (value.length > MAX_DATA_URL) {
      throw new AppError('VALIDATION_ERROR', '收款码图片过大（请上传 1MB 以内的截图）')
    }
  }

  const now = new Date().toISOString()
  const stmts: D1PreparedStatement[] = []
  const upsert = (key: string, value: string | null) =>
    value === null
      ? c.env.DB.prepare(`DELETE FROM settings WHERE key = ?`).bind(key)
      : c.env.DB.prepare(
          `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        ).bind(key, value, now)

  if (body.wechat !== undefined) stmts.push(upsert(KEYS.wechat, body.wechat))
  if (body.alipay !== undefined) stmts.push(upsert(KEYS.alipay, body.alipay))
  if (body.note !== undefined) stmts.push(upsert(KEYS.note, body.note.slice(0, 200)))

  if (stmts.length) await c.env.DB.batch(stmts)
  return ok(c, await readPay(c.env))
})
