/** 统一错误码（与 specs/001-game-platform T004 对应） */
export const ErrorCode = {
  AUTH_REQUIRED: { status: 401, message: '请先登录' },
  FORBIDDEN: { status: 403, message: '没有权限执行该操作' },
  NOT_FOUND: { status: 404, message: '资源不存在' },
  VALIDATION_ERROR: { status: 400, message: '参数校验失败' },
  ALREADY_PLAYED: { status: 200, message: '已玩过该游戏' },
  QUOTA_EXCEEDED: { status: 200, message: '可玩次数已用完' },
  RATE_LIMITED: { status: 429, message: '操作过于频繁，请稍后再试' },
  AI_TIMEOUT: { status: 504, message: 'AI 服务响应超时' },
  AI_NOT_CONFIGURED: { status: 503, message: '尚未配置可用的 AI 服务' },
  AI_AUTH_FAILED: { status: 502, message: 'AI 服务鉴权失败，请检查密钥配置' },
  AI_NETWORK_ERROR: { status: 502, message: 'AI 服务网络不可达' },
  TEMPLATE_LOAD_FAILED: { status: 502, message: '模板加载失败' },
  MARKET_UNREACHABLE: { status: 502, message: '模板市场仓库不可达' },
  MARKET_BAD_INDEX: { status: 502, message: '模板市场清单格式错误' },
  MARKET_NO_TOKEN: { status: 503, message: '服务端未配置 GitHub 凭据' },
  MARKET_AUTH_FAILED: { status: 502, message: 'GitHub 凭据无效或权限不足' },
  MARKET_API_ERROR: { status: 502, message: 'GitHub 接口调用失败' },
  MARKET_FORK_FAILED: { status: 502, message: 'GitHub fork 创建失败' },
  GITHUB_NOT_BOUND: { status: 400, message: '尚未绑定 GitHub 账号，请先到个人设置绑定 Token' },
  GITHUB_TOKEN_INVALID: { status: 400, message: 'GitHub Token 无效或已过期' },
  CONFLICT: { status: 409, message: '数据冲突' },
  INTERNAL: { status: 500, message: '服务内部错误' },
} as const

export type ErrorCodeKey = keyof typeof ErrorCode

export class AppError extends Error {
  code: ErrorCodeKey
  status: number
  detail?: unknown

  constructor(code: ErrorCodeKey, message?: string, detail?: unknown) {
    const def = ErrorCode[code]
    super(message ?? def.message)
    this.code = code
    this.status = def.status
    this.detail = detail
  }
}
