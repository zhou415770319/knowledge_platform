import { SignJWT, jwtVerify } from 'jose'
import type { SessionUser } from '../types'

const TTL_SECONDS = 7 * 24 * 3600

function key(secret: string): Uint8Array {
  return new TextEncoder().encode(secret)
}

export async function signSession(user: SessionUser, secret: string): Promise<string> {
  return new SignJWT({ username: user.username, role: user.role, displayName: user.displayName, isMember: user.isMember === true })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(String(user.id))
    .setIssuedAt()
    .setExpirationTime(`${TTL_SECONDS}s`)
    .sign(key(secret))
}

export async function verifySession(token: string, secret: string): Promise<SessionUser | null> {
  try {
    const { payload } = await jwtVerify(token, key(secret))
    if (!payload.sub) return null
    return {
      id: Number(payload.sub),
      username: String(payload.username ?? ''),
      role: payload.role === 'admin' ? 'admin' : 'creator',
      displayName: String(payload.displayName ?? ''),
      isMember: payload.isMember === true || payload.role === 'admin',
    }
  } catch {
    return null
  }
}

export const SESSION_COOKIE = 'kp_session'
export const SESSION_TTL = TTL_SECONDS
