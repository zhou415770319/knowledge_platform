/** Worker 环境绑定类型（与 wrangler.jsonc 一致） */
export type Env = {
  DB: D1Database
  BUCKET: R2Bucket
  CACHE: KVNamespace
  ASSETS: Fetcher
  APP_SECRET: string
  JWT_SECRET: string
  PUBLIC_BASE_URL: string
}

export type SessionUser = {
  id: number
  username: string
  role: 'admin' | 'creator'
  displayName: string
}

export type AppEnv = {
  Bindings: Env
  Variables: { user?: SessionUser }
}
