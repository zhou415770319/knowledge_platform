/**
 * IP 限流中间件（T067，US9）
 *
 * 策略：Cloudflare WAF 限流规则是第一道（见 wrangler.jsonc 注释）；
 * 本中间件为应用层兜底 —— isolate 内存计数（同步无竞争、本地 dev 准确），
 * KV 做跨实例粗同步（异步写入，各实例定期吸收全局计数；KV 最终一致，作近似值）。
 * 超限返回 429 RATE_LIMITED。
 */
import { createMiddleware } from 'hono/factory'
import type { AppEnv } from '../types'
import { AppError } from '../lib/errors'

export const DEFAULT_PLAY_LIMIT = 60
export const WINDOW_MS = 60_000

/** 本 isolate 的窗口计数：key = {ip}:{bucket} */
const memoryBuckets = new Map<string, { bucket: number; count: number }>()
/** 已从 KV 吸收过全局计数的 key（避免重复累加） */
const kvAbsorbed = new Set<string>()

function clientIp(headers: Headers): string {
  return (
    headers.get('cf-connecting-ip') ||
    headers.get('x-real-ip') ||
    headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown'
  )
}

export function ipRateLimit(opts: { limit?: number; windowMs?: number } = {}) {
  const limit = opts.limit ?? DEFAULT_PLAY_LIMIT
  const windowMs = opts.windowMs ?? WINDOW_MS

  return createMiddleware<AppEnv>(async (c, next) => {
    const ip = clientIp(c.req.raw.headers)
    const bucket = Math.floor(Date.now() / windowMs)
    const key = `${ip}:${bucket}`

    let entry = memoryBuckets.get(key)
    if (!entry || entry.bucket !== bucket) {
      entry = { bucket, count: 0 }
      memoryBuckets.set(key, entry)
    }

    // 首次见到的 key：吸收 KV 里的跨实例计数（同窗口只吸收一次）
    if (!kvAbsorbed.has(key)) {
      kvAbsorbed.add(key)
      const remote = Number((await c.env.CACHE.get(`rl:${key}`)) ?? 0)
      if (remote > entry.count) entry.count = remote
    }

    entry.count++
    if (entry.count > limit) {
      throw new AppError('RATE_LIMITED')
    }

    // 异步粗同步到 KV（不阻塞请求；同窗口重复写无害）
    c.executionCtx.waitUntil(
      c.env.CACHE.put(`rl:${key}`, String(entry.count), { expirationTtl: Math.ceil(windowMs / 1000) }),
    )

    // 简单清理：桶数过多时丢弃旧桶
    if (memoryBuckets.size > 10_000) {
      for (const [k, v] of memoryBuckets) if (v.bucket !== bucket) memoryBuckets.delete(k)
      kvAbsorbed.clear()
    }

    await next()
  })
}
