/**
 * 用户 GitHub 凭据读取
 *
 * 投稿走「投稿者自己的 GitHub 身份」，平台不持有写权限 token。
 * token 以 AES-GCM 加密存 users.github_token_enc，读取时解密。
 */
import type { Env } from '../types'
import { open } from './crypto-box'

export type GithubCredential = { token: string; login: string; avatar: string | null }

/** 取用户已绑定的 GitHub 凭据；未绑定 / 解密失败返回 null */
export async function getUserGithubCredential(env: Env, userId: number): Promise<GithubCredential | null> {
  const row = await env.DB.prepare(
    'SELECT github_login, github_token_enc, github_avatar FROM users WHERE id = ?',
  )
    .bind(userId)
    .first<{ github_login: string | null; github_token_enc: string | null; github_avatar: string | null }>()

  if (!row?.github_login || !row.github_token_enc) return null
  const token = await open(env.APP_SECRET, row.github_token_enc)
  if (!token) return null
  return { token, login: row.github_login, avatar: row.github_avatar }
}

/** 是否已绑定（不碰解密，列表/详情页轻量判断用） */
export async function isGithubBound(env: Env, userId: number): Promise<boolean> {
  const row = await env.DB.prepare('SELECT github_login, github_token_enc FROM users WHERE id = ?')
    .bind(userId)
    .first<{ github_login: string | null; github_token_enc: string | null }>()
  return !!(row?.github_login && row.github_token_enc)
}
