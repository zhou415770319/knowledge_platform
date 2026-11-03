/**
 * R2 模板静态服务（T074）：GET /t/:code/* 免登录流式返回（iframe 同源加载）
 * 仅允许已上架（published）的 R2 模板；路径限制在 tpl/{code}/ 前缀内。
 */
import { Hono } from 'hono'
import type { AppEnv } from '../types'
import { contentTypeOf } from '../services/template-package'

export const tRoute = new Hono<AppEnv>()

tRoute.get('/:code/*', async (c) => {
  const code = c.req.param('code')
  // 子应用挂载下 param('*') 可能不可靠，直接从 URL 解析剩余路径
  const url = new URL(c.req.url)
  const path = decodeURIComponent(url.pathname.replace(/^\/t\/[^/]+\/?/, ''))

  // 防目录穿越
  if (path.includes('..') || path.startsWith('/')) {
    return c.text('Bad Request', 400)
  }

  // 模板须存在且已上架
  const t = await c.env.DB.prepare(
    `SELECT id, status, entry_path FROM templates WHERE code = ? AND storage_path IS NOT NULL`,
  ).bind(code).first<{ id: number; status: string; entry_path: string }>()
  if (!t) return c.text('Template not found', 404)
  if (t.status !== 'published') return c.text('Template not published', 404)

  const key = `tpl/${code}/${path}`
  const obj = await c.env.BUCKET.get(key)
  if (!obj) {
    console.log('[t-static] miss key:', key, 'code:', code, 'path:', JSON.stringify(path))
    return c.text('Not found', 404)
  }

  const headers = new Headers()
  obj.writeHttpMetadata(headers)
  headers.set('content-type', contentTypeOf(path))
  headers.set('cache-control', 'public, max-age=300')
  return new Response(obj.body, { headers })
})
