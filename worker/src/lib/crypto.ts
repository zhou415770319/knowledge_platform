/** AES-256-GCM 加密：AI 密钥只落加密密文（宪法 P7 密钥不落前端） */

const enc = new TextEncoder()
const dec = new TextDecoder()

function b64(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s)
}

function unb64(s: string): Uint8Array {
  const raw = atob(s)
  const out = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

async function deriveKey(secret: string): Promise<CryptoKey> {
  // 将任意长度的 APP_SECRET 归一为 32 字节密钥
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(secret))
  return crypto.subtle.importKey('raw', digest, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

export async function encryptText(plaintext: string, secret: string): Promise<string> {
  const key = await deriveKey(secret)
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(plaintext))
  return `v1.${b64(iv)}.${b64(ct)}`
}

export async function decryptText(payload: string, secret: string): Promise<string> {
  const [v, ivB64, ctB64] = payload.split('.')
  if (v !== 'v1' || !ivB64 || !ctB64) throw new Error('invalid cipher payload')
  const key = await deriveKey(secret)
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(ivB64) }, key, unb64(ctB64))
  return dec.decode(pt)
}

export function maskKey(plaintext: string): string {
  if (plaintext.length <= 4) return '****'
  return `${plaintext.slice(0, 3)}****${plaintext.slice(-4)}`
}
