/**
 * 轻量对称加密（WebCrypto AES-GCM）
 *
 * 用途：把用户的 GitHub PAT 加密后存 D1，明文不落库。
 * 密钥由 APP_SECRET 派生（SHA-256），不额外引入 secret。
 * 密文格式：base64( iv[12] || ciphertext )
 *
 * 注意：更换 APP_SECRET 会导致已存 token 无法解密 —— 解绑重绑即可恢复。
 */

const enc = new TextEncoder()
const dec = new TextDecoder()
const IV_BYTES = 12

function b64encode(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s)
}

function b64decode(str: string): Uint8Array {
  const raw = atob(str)
  const out = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

async function deriveKey(secret: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', enc.encode(secret), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: enc.encode('kp-github-token-v1'), iterations: 100_000, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

/** 加密明文，返回 base64(iv + ciphertext) */
export async function seal(secret: string, plain: string): Promise<string> {
  const key = await deriveKey(secret)
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES))
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(plain)))
  const out = new Uint8Array(iv.length + cipher.length)
  out.set(iv, 0)
  out.set(cipher, iv.length)
  return b64encode(out)
}

/** 解密 seal 的结果；失败返回 null（密钥变更 / 数据损坏） */
export async function open(secret: string, sealed: string): Promise<string | null> {
  try {
    const buf = b64decode(sealed)
    if (buf.length <= IV_BYTES) return null
    const key = await deriveKey(secret)
    const iv = buf.slice(0, IV_BYTES)
    const cipher = buf.slice(IV_BYTES)
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher)
    return dec.decode(plain)
  } catch {
    return null
  }
}
