import type { Context } from 'hono'
import type { ErrorCodeKey } from './errors'

/** 统一响应格式 { code, message, data }，code=0 表示成功 */
export function ok<T>(c: Context, data: T, message = 'ok') {
  return c.json({ code: 0, message, data })
}

export function fail(c: Context, code: ErrorCodeKey, message?: string, detail?: unknown, status?: number) {
  return c.json({ code, message, detail: detail ?? null }, (status ?? 200) as 200)
}
