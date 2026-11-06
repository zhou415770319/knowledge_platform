import { Hono } from 'hono'
import type { AppEnv } from '../../types'
import { requireAuth, requireRole } from '../../middleware/auth'
import { ok } from '../../lib/response'
import { AppError } from '../../lib/errors'
import { encryptText, decryptText, maskKey } from '../../lib/crypto'
import {
  AI_SCENES,
  PRESET_PROVIDERS,
  loadSceneMap,
  logProbe,
  probeProvider,
  probeVision,
  resolveProvider,
  type ProbeStatus,
} from '../../lib/ai'

export const adminAiRoute = new Hono<AppEnv>()

adminAiRoute.use('*', requireAuth, requireRole('admin'))

type ProviderRow = {
  id: number
  name: string
  base_url: string
  model: string
  api_key_enc: string
  extra_json: string
  is_default: number
  status: string
  created_at: string
}

type ProviderView = {
  id: number
  name: string
  baseUrl: string
  model: string
  apiKeyMask: string
  preset: string
  isDefault: boolean
  status: string
  createdAt: string
}

const nowIso = () => new Date().toISOString()

async function maskOf(enc: string, secret: string): Promise<string> {
  try {
    return maskKey(await decryptText(enc, secret))
  } catch {
    return '****（无法解密，请重新填写）'
  }
}

function parseExtra(s: string): Record<string, unknown> {
  try {
    const v = JSON.parse(s || '{}')
    return typeof v === 'object' && v ? v : {}
  } catch {
    return {}
  }
}

async function toView(row: ProviderRow, secret: string): Promise<ProviderView> {
  const extra = parseExtra(row.extra_json)
  return {
    id: row.id,
    name: row.name,
    baseUrl: row.base_url,
    model: row.model,
    apiKeyMask: row.api_key_enc ? await maskOf(row.api_key_enc, secret) : '****',
    preset: typeof extra.preset === 'string' ? extra.preset : 'custom',
    isDefault: row.is_default === 1,
    status: row.status,
    createdAt: row.created_at,
  }
}

function validateBaseUrl(v: string): string {
  const url = (v || '').trim()
  if (!/^https?:\/\/[^\s]+$/.test(url)) throw new AppError('VALIDATION_ERROR', 'API 地址需以 http(s):// 开头')
  return url.replace(/\/+$/, '')
}

/* ---------------------------- 供应商列表 ---------------------------- */

adminAiRoute.get('/providers', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT id, name, base_url, model, api_key_enc, extra_json, is_default, status, created_at
       FROM ai_providers ORDER BY is_default DESC, id ASC`,
  ).all<ProviderRow>()

  const providers = await Promise.all((results ?? []).map((r) => toView(r, c.env.APP_SECRET)))
  return ok(c, { providers, presets: PRESET_PROVIDERS, scenes: AI_SCENES })
})

/* ---------------------------- 新建供应商 ---------------------------- */

adminAiRoute.post('/providers', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    name?: string
    baseUrl?: string
    model?: string
    apiKey?: string
    preset?: string
    status?: string
  }

  const name = (body.name || '').trim()
  const model = (body.model || '').trim()
  const apiKey = (body.apiKey || '').trim()
  if (!name) throw new AppError('VALIDATION_ERROR', '请填写配置名称')
  if (!model) throw new AppError('VALIDATION_ERROR', '请填写模型名称')
  if (!apiKey) throw new AppError('VALIDATION_ERROR', '请填写 API 密钥')
  const baseUrl = validateBaseUrl(body.baseUrl || '')

  const count = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM ai_providers`).first<{ n: number }>()
  const isFirst = (count?.n ?? 0) === 0

  const enc = await encryptText(apiKey, c.env.APP_SECRET)
  const res = await c.env.DB.prepare(
    `INSERT INTO ai_providers (name, base_url, api_key_enc, model, extra_json, is_default, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      name,
      baseUrl,
      enc,
      model,
      JSON.stringify({ preset: body.preset || 'custom' }),
      isFirst ? 1 : 0,
      body.status === 'disabled' ? 'disabled' : 'active',
      nowIso(),
    )
    .run()

  return ok(c, { id: res.meta.last_row_id, isDefault: isFirst }, '已保存')
})

/* ---------------------------- 更新供应商 ---------------------------- */

adminAiRoute.put('/providers/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const body = (await c.req.json().catch(() => ({}))) as {
    name?: string
    baseUrl?: string
    model?: string
    apiKey?: string
    preset?: string
    status?: string
  }

  const row = await c.env.DB.prepare(`SELECT * FROM ai_providers WHERE id = ?`).bind(id).first<ProviderRow>()
  if (!row) throw new AppError('NOT_FOUND', 'AI 配置不存在')

  const name = body.name !== undefined ? body.name.trim() : row.name
  const model = body.model !== undefined ? body.model.trim() : row.model
  if (!name) throw new AppError('VALIDATION_ERROR', '配置名称不能为空')
  if (!model) throw new AppError('VALIDATION_ERROR', '模型名称不能为空')
  const baseUrl = body.baseUrl !== undefined ? validateBaseUrl(body.baseUrl) : row.base_url

  // 密钥只写不读：留空表示保持原密钥
  const enc = body.apiKey && body.apiKey.trim() ? await encryptText(body.apiKey.trim(), c.env.APP_SECRET) : row.api_key_enc

  const extra = parseExtra(row.extra_json)
  if (body.preset) extra.preset = body.preset

  await c.env.DB.prepare(
    `UPDATE ai_providers SET name = ?, base_url = ?, model = ?, api_key_enc = ?, extra_json = ?, status = ? WHERE id = ?`,
  )
    .bind(name, baseUrl, model, enc, JSON.stringify(extra), body.status === 'disabled' ? 'disabled' : body.status === 'active' ? 'active' : row.status, id)
    .run()

  // 停用当前默认供应商时，自动把默认让给下一个可用项
  if (body.status === 'disabled' && row.is_default === 1) {
    await c.env.DB.prepare(
      `UPDATE ai_providers SET is_default = 1 WHERE id = (SELECT id FROM ai_providers WHERE status = 'active' ORDER BY id LIMIT 1)`,
    ).run()
  }

  return ok(c, { id }, '已更新')
})

/* ---------------------------- 删除供应商 ---------------------------- */

adminAiRoute.delete('/providers/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const row = await c.env.DB.prepare(`SELECT id, is_default FROM ai_providers WHERE id = ?`).bind(id).first<{ id: number; is_default: number }>()
  if (!row) throw new AppError('NOT_FOUND', 'AI 配置不存在')

  await c.env.DB.prepare(`DELETE FROM ai_providers WHERE id = ?`).bind(id).run()
  if (row.is_default === 1) {
    await c.env.DB.prepare(
      `UPDATE ai_providers SET is_default = 1 WHERE id = (SELECT id FROM ai_providers WHERE status = 'active' ORDER BY id LIMIT 1)`,
    ).run()
  }
  // 场景绑定里指向该供应商的项一并清理
  const map = await loadSceneMap(c.env)
  const next: Record<string, number> = {}
  for (const [k, v] of Object.entries(map)) if (Number(v) !== id) next[k] = Number(v)
  await c.env.DB.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES ('ai_scene_map', ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  )
    .bind(JSON.stringify(next), nowIso())
    .run()

  return ok(c, { id }, '已删除')
})

/* ---------------------------- 设为默认 ---------------------------- */

adminAiRoute.post('/providers/:id/default', async (c) => {
  const id = Number(c.req.param('id'))
  const row = await c.env.DB.prepare(`SELECT id, status FROM ai_providers WHERE id = ?`).bind(id).first<{ id: number; status: string }>()
  if (!row) throw new AppError('NOT_FOUND', 'AI 配置不存在')
  if (row.status !== 'active') throw new AppError('VALIDATION_ERROR', '已停用的配置不能设为默认')

  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE ai_providers SET is_default = 0`),
    c.env.DB.prepare(`UPDATE ai_providers SET is_default = 1 WHERE id = ?`).bind(id),
  ])
  return ok(c, { id }, '已设为默认')
})

/* ---------------------------- 连通性测试 ---------------------------- */

adminAiRoute.post('/test', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    providerId?: number
    baseUrl?: string
    model?: string
    apiKey?: string
  }

  let baseUrl = (body.baseUrl || '').trim()
  let model = (body.model || '').trim()
  let apiKey = (body.apiKey || '').trim()
  let providerId: number | null = body.providerId ? Number(body.providerId) : null

  if (providerId) {
    const row = await c.env.DB.prepare(`SELECT * FROM ai_providers WHERE id = ?`).bind(providerId).first<ProviderRow>()
    if (!row) throw new AppError('NOT_FOUND', 'AI 配置不存在')
    baseUrl = baseUrl || row.base_url
    model = model || row.model
    if (!apiKey) {
      try {
        apiKey = await decryptText(row.api_key_enc, c.env.APP_SECRET)
      } catch {
        return ok(c, {
          status: 'auth_failed' as ProbeStatus,
          ok: false,
          latencyMs: 0,
          message: '密钥无法解密，请重新填写后测试',
        })
      }
    }
  } else {
    if (!baseUrl || !model || !apiKey) throw new AppError('VALIDATION_ERROR', '请先填写地址、模型与密钥')
    providerId = null
  }

  const result = await probeProvider({ baseUrl, model, apiKey })
  await logProbe(c.env, providerId, result)

  return ok(c, {
    ...result,
    statusText: statusText(result.status),
  })
})

function statusText(s: ProbeStatus): string {
  switch (s) {
    case 'connected':
      return '连通'
    case 'auth_failed':
      return '鉴权失败'
    case 'network_error':
      return '网络不可达'
    case 'timeout':
      return '超时'
    case 'http_error':
      return '接口异常'
    case 'bad_response':
      return '响应格式不符'
  }
}

/** 识图能力测试：向指定（或默认）供应商发送测试图，验证多模态输入 */
adminAiRoute.post('/vision-test', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { providerId?: number }
  const { VISION_TEST_IMAGE_BASE64 } = await import('../../lib/vision-test-image')

  let cfg: { baseUrl: string; model: string; apiKey: string } | null = null
  let providerId: number | null = null

  if (body.providerId) {
    providerId = Number(body.providerId)
    const row = await c.env.DB.prepare(`SELECT * FROM ai_providers WHERE id = ?`).bind(providerId).first<ProviderRow>()
    if (!row) throw new AppError('NOT_FOUND', 'AI 配置不存在')
    let apiKey = ''
    try {
      apiKey = await decryptText(row.api_key_enc, c.env.APP_SECRET)
    } catch {
      return ok(c, { ok: false, latencyMs: 0, message: '密钥无法解密，请重新保存后再测试' })
    }
    cfg = { baseUrl: row.base_url, model: row.model, apiKey }
  } else {
    const provider = await resolveProvider(c.env)
    providerId = provider.id
    const { decryptText: dec } = await import('../../lib/crypto')
    cfg = { baseUrl: provider.baseUrl, model: provider.model, apiKey: await dec(provider.apiKeyEnc, c.env.APP_SECRET) }
  }

  const result = await probeVision(cfg, `data:image/png;base64,${VISION_TEST_IMAGE_BASE64}`)
  await c.env.DB.prepare(
    `INSERT INTO ai_call_logs (provider_id, scene, prompt_tokens, completion_tokens, duration_ms, ok, error, created_at)
     VALUES (?, 'vision-test', NULL, NULL, ?, ?, ?, ?)`,
  )
    .bind(providerId, result.latencyMs, result.ok ? 1 : 0, result.ok ? null : result.message, new Date().toISOString())
    .run()
    .catch(() => {})

  return ok(c, result)
})

/* ---------------------------- 场景绑定 ---------------------------- */

adminAiRoute.get('/scenes', async (c) => {
  const map = await loadSceneMap(c.env)
  return ok(c, { scenes: AI_SCENES, map })
})

adminAiRoute.put('/scenes', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { map?: Record<string, number | null> }
  const allowed = new Set(AI_SCENES.map((s) => s.key))
  const clean: Record<string, number> = {}
  for (const [k, v] of Object.entries(body.map ?? {})) {
    if (!allowed.has(k as never)) continue
    if (v === null || v === undefined || v === 0) continue
    clean[k] = Number(v)
  }

  await c.env.DB.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES ('ai_scene_map', ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  )
    .bind(JSON.stringify(clean), nowIso())
    .run()

  return ok(c, { map: clean }, '已保存')
})

/* ---------------------------- 调用日志 ---------------------------- */

adminAiRoute.get('/logs', async (c) => {
  const limit = Math.min(Number(c.req.query('limit') ?? 50) || 50, 200)
  const { results } = await c.env.DB.prepare(
    `SELECT l.id, l.provider_id, p.name AS provider_name, l.scene, l.prompt_tokens, l.completion_tokens,
            l.duration_ms, l.ok, l.error, l.created_at
       FROM ai_call_logs l LEFT JOIN ai_providers p ON p.id = l.provider_id
      ORDER BY l.id DESC LIMIT ?`,
  )
    .bind(limit)
    .all<{
      id: number
      provider_id: number | null
      provider_name: string | null
      scene: string
      prompt_tokens: number | null
      completion_tokens: number | null
      duration_ms: number | null
      ok: number
      error: string | null
      created_at: string
    }>()

  const logs = (results ?? []).map((r) => ({
    id: r.id,
    providerId: r.provider_id,
    providerName: r.provider_name ?? '（草稿配置）',
    scene: r.scene,
    promptTokens: r.prompt_tokens ?? 0,
    completionTokens: r.completion_tokens ?? 0,
    durationMs: r.duration_ms ?? 0,
    ok: r.ok === 1,
    error: r.error ?? '',
    createdAt: r.created_at,
  }))

  return ok(c, { logs })
})
