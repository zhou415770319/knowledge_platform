/** 同步短哈希：用于题干去重（questions.stem_hash），无需异步 digest */

export function shortHash(input: string): string {
  // 双通道 FNV-1a，拼成 16 位十六进制，碰撞率足以支撑题干去重
  let h1 = 0x811c9dc5
  let h2 = 0x01000193
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i)
    h1 ^= c
    h1 = Math.imul(h1, 0x01000193)
    h2 = Math.imul(h2 ^ c, 0x85ebca6b)
  }
  const a = (h1 >>> 0).toString(16).padStart(8, '0')
  const b = (h2 >>> 0).toString(16).padStart(8, '0')
  return a + b
}

/** 题干归一：去空白/标点噪声，避免同一道题因空格差异被当作新题 */
export function normalizeStem(s: string): string {
  return s
    .replace(/\s+/g, '')
    .replace(/[（(]\s*[)）]/g, '')
    .replace(/[，,。．.]/g, '')
    .toLowerCase()
}

export function stemHash(stem: string): string {
  return shortHash(normalizeStem(stem))
}
