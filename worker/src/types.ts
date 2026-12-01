/** Worker 环境绑定类型（与 wrangler.jsonc 一致） */
export type Env = {
  DB: D1Database
  BUCKET: R2Bucket
  CACHE: KVNamespace
  ASSETS: Fetcher
  APP_SECRET: string
  JWT_SECRET: string
  PUBLIC_BASE_URL: string
  /** GitHub 模板市场仓库凭据（wrangler secret，投稿 PR / 合并 / 强刷清单用） */
  GITHUB_TOKEN?: string
}

export type SessionUser = {
  id: number
  username: string
  role: 'admin' | 'creator'
  displayName: string
  /** 会员标识：管理员恒为 true；导出试卷题量档位按此判断 */
  isMember?: boolean
}

export type AppEnv = {
  Bindings: Env
  Variables: { user?: SessionUser }
}
