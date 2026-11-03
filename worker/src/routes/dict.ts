import { Hono } from 'hono'
import type { AppEnv } from '../types'
import { ok } from '../lib/response'

export const dictRoute = new Hono<AppEnv>()

/** 全量字典（含版本号，前端按 version 缓存 —— 宪法 P8/P6） */
dictRoute.get('/dict', async (c) => {
  const versionRow = await c.env.DB.prepare(`SELECT value FROM settings WHERE key = 'dict_version'`).first<{ value: string }>()
  const { results } = await c.env.DB.prepare(
    'SELECT id, type, code, label, sort, enabled, meta_json FROM dict_items ORDER BY type, sort, id',
  ).all<{
    id: number
    type: string
    code: string
    label: string
    sort: number
    enabled: number
    meta_json: string
  }>()

  const items = (results ?? []).map((r) => ({
    id: r.id,
    type: r.type,
    code: r.code,
    label: r.label,
    sort: r.sort,
    enabled: r.enabled === 1,
    meta: safeJson(r.meta_json),
  }))

  return ok(c, {
    version: versionRow?.value ?? 'v1',
    items,
  })
})

function safeJson(s: string): unknown {
  try {
    return JSON.parse(s)
  } catch {
    return {}
  }
}
