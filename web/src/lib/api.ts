/** 统一 API 客户端：fetch 封装 + 错误码 → 提示文案（T010） */

export type ApiResp<T> = { code: string | number; message: string; data: T; detail?: unknown }

const FRIENDLY: Record<string, string> = {
  AUTH_REQUIRED: '请先登录',
  FORBIDDEN: '没有权限执行该操作',
  NOT_FOUND: '资源不存在',
  VALIDATION_ERROR: '输入有误',
  ALREADY_PLAYED: '已玩过该游戏',
  QUOTA_EXCEEDED: '可玩次数已用完',
  RATE_LIMITED: '操作过于频繁，请稍后再试',
  AI_TIMEOUT: 'AI 服务响应超时',
  AI_AUTH_FAILED: 'AI 服务鉴权失败，请检查密钥配置',
  AI_NETWORK_ERROR: 'AI 服务网络不可达',
  TEMPLATE_LOAD_FAILED: '模板加载失败',
  GITHUB_NOT_BOUND: '尚未绑定 GitHub 账号',
  GITHUB_TOKEN_INVALID: 'GitHub Token 无效或已过期',
  MARKET_FORK_FAILED: 'GitHub fork 创建失败',
  MARKET_UNREACHABLE: '模板市场仓库不可达',
  CONFLICT: '数据冲突',
  INTERNAL: '服务内部错误',
}

export class ApiError extends Error {
  code: string
  status: number
  detail: unknown

  constructor(code: string, message: string, status: number, detail?: unknown) {
    super(message || FRIENDLY[code] || '请求失败')
    this.code = code
    this.status = status
    this.detail = detail
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: 'include',
    headers: init?.body ? { 'content-type': 'application/json' } : undefined,
    ...init,
  })
  let json: ApiResp<T>
  try {
    json = await res.json()
  } catch {
    throw new ApiError('INTERNAL', `服务异常（HTTP ${res.status}）`, res.status)
  }
  if (json.code !== 0) {
    throw new ApiError(String(json.code), json.message, res.status, json.detail)
  }
  return json.data
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) }),
  put: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'PUT', body: body === undefined ? undefined : JSON.stringify(body) }),
  patch: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'PATCH', body: body === undefined ? undefined : JSON.stringify(body) }),
  delete: <T>(path: string) => request<T>(path, { method: 'DELETE' }),
}
