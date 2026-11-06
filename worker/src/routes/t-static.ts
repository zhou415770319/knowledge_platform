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
  const hit = await cache.match(cacheKey)
  if (hit) return hit

  const relPath = `templates/${code}/${path}`
  const file = await fetchFile(c.env, relPath)
  if (!file.body) {
    return c.text('Template file not found', 404)
  }

  const headers = new Headers()
  headers.set('content-type', contentTypeOf(path) || file.contentType || 'application/octet-stream')
  headers.set('cache-control', 'public, max-age=300')
  const res = new Response(file.body, { headers })
  c.executionCtx.waitUntil(cache.put(cacheKey, res.clone()))
  return res
})
