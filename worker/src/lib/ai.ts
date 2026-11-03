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

export type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string }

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
