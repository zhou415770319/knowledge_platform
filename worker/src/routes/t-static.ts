/**
 * 模板静态服务（GitHub 市场制）：GET /t/:code/* 免登录流式返回（iframe 同源加载）
 *
 * 数据源：GitHub 模板仓库 templates/{code}/{path}（三镜像回退 raw → jsdelivr → ghproxy）
 * - 上架校验：code 必须在 D1 templates 且 status='published'（社区模板由 sync 同步后入表，
 *   open PR 的模板不会出现）；shared/fallback 为公共资源目录，豁免校验
 * - 边缘缓存：Cache API 5 分钟，模板文件基本不变，命中后不再回源
 */
import { Hono } from 'hono'
import type { AppEnv } from '../types'
import { contentTypeOf } from '../services/template-package'
import { fetchFile } from '../lib/gh-market'

export const tRoute = new Hono<AppEnv>()

/** 公共资源目录（不属于具体模板，直接放行） */
const PUBLIC_DIRS = new Set(['shared', 'fallback'])

tRoute.get('/:code/*', async (c) => {
  const url = new URL(c.req.url)
  const code = c.req.param('code')
  // 子应用挂载下 param('*') 可能不可靠，直接从 URL 解析剩余路径
  const path = decodeURIComponent(url.pathname.replace(/^\/t\/[^/]+\/?/, ''))

  // 防目录穿越
  if (path.includes('..') || path.startsWith('/')) {
    return c.text('Bad Request', 400)
  }
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(code)) {
    return c.text('Bad Request', 400)
  }

  // 上架校验（公共目录豁免）
  if (!PUBLIC_DIRS.has(code)) {
    const t = await c.env.DB.prepare(
      `SELECT id FROM templates WHERE code = ? AND status = 'published'`,
    )
      .bind(code)
      .first<{ id: number }>()
    if (!t) return c.text('Template not found or not published', 404)
  }

  // 边缘缓存命中直接返回
  const cache = caches.default
  const cacheKey = new Request(url.toString(), { method: 'GET' })
  try {
    const hit = await cache.match(cacheKey)
    if (hit) {
      const headers = new Headers(hit.headers)
      headers.set('x-tpl-cache', 'hit')
      return new Response(hit.body, { status: hit.status, headers })
    }
  } catch {
    // 某些环境（如本地 miniflare）Cache API 不可用，直接回源
  }

  const relPath = `templates/${code}/${path}`
  const kvKey = `tpl:${code}/${path}`

  // 二级缓存：KV（Cache API 在部分域名/环境不生效；KV 全球边缘读 10~50ms）
  try {
    const kvBody = await c.env.CACHE.get(kvKey, 'arrayBuffer')
    if (kvBody) {
      return new Response(kvBody, {
        headers: {
          'content-type': contentTypeOf(path) || 'application/octet-stream',
          'cache-control': 'public, max-age=300',
          'x-tpl-cache': 'kv',
        },
      })
    }
  } catch {
    // KV 读取失败继续回源
  }

  const file = await fetchFile(c.env, relPath)
  if (!file.body) {
    return c.text('Template file not found', 404)
  }

  const headers = new Headers()
  headers.set('content-type', contentTypeOf(path) || file.contentType || 'application/octet-stream')
  headers.set('cache-control', 'public, max-age=300')
  headers.set('x-tpl-cache', 'miss')
  const res = new Response(file.body, { headers })
  try {
    c.executionCtx.waitUntil(
      Promise.all([
        cache.put(cacheKey, res.clone()),
        // 懒写 KV：模板文件基本不变，1 天后自然过期重新拉取
        c.env.CACHE.put(kvKey, file.body, { expirationTtl: 86400 }),
      ]).then(() => undefined),
    )
  } catch {
    // 缓存写入失败不影响本次响应
  }
  return res
})
