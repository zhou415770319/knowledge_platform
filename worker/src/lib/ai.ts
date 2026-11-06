import type { Env } from '../types'
import { AppError } from './errors'

/** AI 供应商配置（来自 ai_providers 行） */
export type AiProvider = {
  id: number
  name: string
  baseUrl: string
  model: string
  apiKeyEnc: string
  extra: Record<string, unknown>
}

/** AI 使用场景：管理员可按场景指定不同供应商（未指定则回落到默认供应商） */
export const AI_SCENES = [
  { key: 'question-gen', label: 'AI 出题', desc: '题库不足时生成新题' },
  { key: 'kp-extract', label: '知识点提炼', desc: '教材文本 → 结构化知识点' },
  { key: 'review', label: '错题复习生成', desc: '按薄弱知识点重新生成复习内容' },
  { key: 'validate', label: '题目校验', desc: 'AI 产物结构与学科正确性复核' },
  { key: 'ocr-extract', label: '试卷识别', desc: '拍照/PDF 识别题目（需多模态模型）' },
] as const

export type AiSceneKey = (typeof AI_SCENES)[number]['key']

/** 多模态消息内容块（OpenAI 兼容格式） */
export type ContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }

export type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string | ContentPart[] }

export type ChatResult = {
  content: string
  promptTokens: number
  completionTokens: number
  durationMs: number
}

const TIMEOUT_MS = 30_000

/** 调用 OpenAI 兼容 chat/completions；写调用日志；错误归一为三态（超时/鉴权/网络） */
export async function callChat(
  env: Env,
  provider: AiProvider,
  messages: ChatMessage[],
  opts: { scene: string; temperature?: number; maxTokens?: number; timeoutMs?: number } = { scene: 'chat' },
): Promise<ChatResult> {
  const { decryptText } = await import('./crypto')
  const apiKey = await decryptText(provider.apiKeyEnc, env.APP_SECRET)
  const started = Date.now()
  const timeoutMs = opts.timeoutMs ?? TIMEOUT_MS

  const log = (ok: boolean, promptTokens: number, completionTokens: number, error?: string) => {
    // 异步写日志，不阻塞主流程；失败不影响业务
    env.DB.prepare(
      `INSERT INTO ai_call_logs (provider_id, scene, prompt_tokens, completion_tokens, duration_ms, ok, error, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
    )
      .bind(provider.id, opts.scene, promptTokens || null, completionTokens || null, Date.now() - started, ok ? 1 : 0, error ?? null, new Date().toISOString())
      .run()
      .catch(() => {})
  }

  let res: Response
  try {
    res = await fetch(`${provider.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: provider.model,
        messages,
        temperature: opts.temperature ?? 0.7,
        max_tokens: opts.maxTokens ?? 2048,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (e) {
    const err = e as Error
    const isTimeout = err.name === 'TimeoutError' || err.name === 'AbortError'
    log(false, 0, 0, isTimeout ? 'timeout' : `network: ${err.message}`)
    throw new AppError(isTimeout ? 'AI_TIMEOUT' : 'AI_NETWORK_ERROR')
  }

  const durationMs = Date.now() - started
  if (res.status === 401 || res.status === 403) {
    log(false, 0, 0, `auth: ${res.status}`)
    throw new AppError('AI_AUTH_FAILED')
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    log(false, 0, 0, `http ${res.status}: ${body.slice(0, 300)}`)
    throw new AppError('AI_NETWORK_ERROR', `AI 服务返回 ${res.status}`)
  }

  const json = (await res.json()) as {
    choices?: { message?: { content?: string } }[]
    usage?: { prompt_tokens?: number; completion_tokens?: number }
  }
  const content = json.choices?.[0]?.message?.content ?? ''
  const promptTokens = json.usage?.prompt_tokens ?? 0
  const completionTokens = json.usage?.completion_tokens ?? 0
  log(true, promptTokens, completionTokens)
  return { content, promptTokens, completionTokens, durationMs }
}

/** 内置预设供应商（选中后自动填充 baseUrl 与推荐模型） */
export const PRESET_PROVIDERS = [
  { key: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  { key: 'qwen', label: '通义千问', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' },
  { key: 'kimi', label: 'Kimi', baseUrl: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k' },
  { key: 'zhipu', label: '智谱', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash' },
  { key: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  { key: 'custom', label: '自定义', baseUrl: '', model: '' },
]

/* ------------------------------------------------------------------ *
 * 供应商解析（按场景 → 默认 → 首个可用）
 * ------------------------------------------------------------------ */

export type ProviderRow = {
  id: number
  name: string
  base_url: string
  model: string
  api_key_enc: string
  extra_json: string
  is_default: number
  status: string
}

export async function loadActiveProviders(env: Env): Promise<ProviderRow[]> {
  const { results } = await env.DB.prepare(
    `SELECT id, name, base_url, model, api_key_enc, extra_json, is_default, status
       FROM ai_providers WHERE status = 'active' ORDER BY is_default DESC, id ASC`,
  ).all<ProviderRow>()
  return results ?? []
}

/** 读取场景绑定表 { [scene]: providerId } */
export async function loadSceneMap(env: Env): Promise<Record<string, number>> {
  const row = await env.DB.prepare(`SELECT value FROM settings WHERE key = 'ai_scene_map'`).first<{ value: string }>()
  if (!row?.value) return {}
  try {
    const parsed = JSON.parse(row.value)
    return typeof parsed === 'object' && parsed ? (parsed as Record<string, number>) : {}
  } catch {
    return {}
  }
}

/** 解析某个场景该用哪个供应商；没有任何可用供应商时抛 AI_NOT_CONFIGURED */
export async function resolveProvider(env: Env, scene?: AiSceneKey): Promise<AiProvider> {
  const providers = await loadActiveProviders(env)
  if (!providers.length) throw new AppError('AI_NOT_CONFIGURED')

  let target = providers[0]
  if (scene) {
    const map = await loadSceneMap(env)
    const wanted = map[scene]
    const hit = wanted ? providers.find((p) => p.id === Number(wanted)) : undefined
    if (hit) target = hit
  }

  let extra: Record<string, unknown> = {}
  try {
    extra = JSON.parse(target.extra_json || '{}')
  } catch {
    extra = {}
  }

  return {
    id: target.id,
    name: target.name,
    baseUrl: target.base_url,
    model: target.model,
    apiKeyEnc: target.api_key_enc,
    extra,
  }
}

/* ------------------------------------------------------------------ *
 * 连通性测试：三态结果（连通 / 鉴权失败 / 网络不可达 + 超时）
 * ------------------------------------------------------------------ */

export type ProbeStatus = 'connected' | 'auth_failed' | 'network_error' | 'timeout' | 'http_error' | 'bad_response'

export type ProbeResult = {
  status: ProbeStatus
  ok: boolean
  latencyMs: number
  httpStatus?: number
  model?: string
  reply?: string
  message: string
}

const PROBE_TIMEOUT_MS = 10_000

/** 发一条最小请求验证配置可用性（不写业务日志，由调用方决定是否记录） */
export async function probeProvider(
  cfg: { baseUrl: string; model: string; apiKey: string },
  timeoutMs = PROBE_TIMEOUT_MS,
): Promise<ProbeResult> {
  const started = Date.now()
  const base = (cfg.baseUrl || '').trim().replace(/\/+$/, '')
  if (!base) {
    return { status: 'network_error', ok: false, latencyMs: 0, message: 'API 地址为空' }
  }

  let res: Response
  try {
    res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.apiKey}` },
      body: JSON.stringify({
        model: cfg.model,
        messages: [{ role: 'user', content: 'ping' }],
        max_tokens: 8,
        temperature: 0,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (e) {
    const err = e as Error
    const latencyMs = Date.now() - started
    const timeout = err.name === 'TimeoutError' || err.name === 'AbortError'
    return {
      status: timeout ? 'timeout' : 'network_error',
      ok: false,
      latencyMs,
      message: timeout ? `请求超时（>${Math.round(timeoutMs / 1000)}s）` : `网络不可达：${err.message}`,
    }
  }

  const latencyMs = Date.now() - started
  if (res.status === 401 || res.status === 403) {
    return { status: 'auth_failed', ok: false, latencyMs, httpStatus: res.status, message: '密钥无效或无权限（401/403）' }
  }
  if (res.status === 404) {
    return { status: 'http_error', ok: false, latencyMs, httpStatus: 404, message: '接口不存在，请检查 API 地址是否包含 /v1' }
  }
  if (res.status === 429) {
    return { status: 'http_error', ok: false, latencyMs, httpStatus: 429, message: '触发服务商限流（429），配置本身可用' }
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    return { status: 'http_error', ok: false, latencyMs, httpStatus: res.status, message: `服务返回 ${res.status}：${body.slice(0, 160)}` }
  }

  const json = (await res.json().catch(() => null)) as { choices?: { message?: { content?: string } }[]; model?: string } | null
  const reply = json?.choices?.[0]?.message?.content ?? ''
  if (!json?.choices) {
    return { status: 'bad_response', ok: false, latencyMs, httpStatus: res.status, message: '响应不是 OpenAI 兼容格式' }
  }
  return {
    status: 'connected',
    ok: true,
    latencyMs,
    httpStatus: res.status,
    model: json.model ?? cfg.model,
    reply: reply.trim().slice(0, 60),
    message: '连接正常',
  }
}

/** 记录一次连通性测试到调用日志（provider_id 可为空，表示未保存的草稿配置） */
export async function logProbe(env: Env, providerId: number | null, result: ProbeResult): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO ai_call_logs (provider_id, scene, prompt_tokens, completion_tokens, duration_ms, ok, error, created_at)
     VALUES (?, 'test', NULL, NULL, ?, ?, ?, ?)`,
  )
    .bind(providerId, result.latencyMs, result.ok ? 1 : 0, result.ok ? null : `${result.status}: ${result.message}`, new Date().toISOString())
    .run()
    .catch(() => {})
}

/* ------------------------------------------------------------------ *
 * 识图能力测试：向模型发一张纯色图片，验证多模态输入是否可用
 * ------------------------------------------------------------------ */

export type VisionProbeResult = {
  ok: boolean
  latencyMs: number
  reply?: string
  message: string
}

/** 发送内置红方块图，期望模型回答 red/红色 */
export async function probeVision(
  cfg: { baseUrl: string; model: string; apiKey: string },
  imageDataUrl: string,
  timeoutMs = PROBE_TIMEOUT_MS,
): Promise<VisionProbeResult> {
  const started = Date.now()
  const base = (cfg.baseUrl || '').trim().replace(/\/+$/, '')
  if (!base) return { ok: false, latencyMs: 0, message: 'API 地址为空' }

  let res: Response
  try {
    res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.apiKey}` },
      body: JSON.stringify({
        model: cfg.model,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: '这张图片的主色调是什么颜色？只回答一个英文颜色单词，例如 blue。' },
              { type: 'image_url', image_url: { url: imageDataUrl } },
            ],
          },
        ],
        max_tokens: 16,
        temperature: 0,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (e) {
    const err = e as Error
    const latencyMs = Date.now() - started
    const timeout = err.name === 'TimeoutError' || err.name === 'AbortError'
    return { ok: false, latencyMs, message: timeout ? `请求超时（>${Math.round(timeoutMs / 1000)}s）` : `网络不可达：${err.message}` }
  }

  const latencyMs = Date.now() - started
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    if (res.status === 400 && /image|multimodal|content|not support/i.test(body)) {
      return { ok: false, latencyMs, message: '模型不支持图片输入（400：请更换为多模态模型，如 qwen-vl-max / gpt-4o）' }
    }
    return { ok: false, latencyMs, message: `服务返回 ${res.status}：${body.slice(0, 160)}` }
  }

  const json = (await res.json().catch(() => null)) as { choices?: { message?: { content?: string | ContentPart[] } }[] } | null
  const raw = json?.choices?.[0]?.message?.content
  const reply = typeof raw === 'string' ? raw : Array.isArray(raw) ? raw.map((p) => ('text' in p ? p.text : '')).join('') : ''
  if (!json?.choices) return { ok: false, latencyMs, message: '响应不是 OpenAI 兼容格式' }
  if (/red|红/i.test(reply)) return { ok: true, latencyMs, reply: reply.trim().slice(0, 40), message: '识图能力正常' }
  return { ok: false, latencyMs, reply: reply.trim().slice(0, 40), message: '模型有响应但未正确识别测试图，多模态能力存疑' }
}
