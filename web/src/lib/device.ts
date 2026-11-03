/** 设备标识：双因子（localStorage UUID 优先 + 浏览器指纹补强）（T016） */

const DID_KEY = 'kp_device_id'
const FP_KEY = 'kp_fp'

function uuid(): string {
  if (crypto.randomUUID) return crypto.randomUUID()
  const b = crypto.getRandomValues(new Uint8Array(16))
  b[6] = (b[6]! & 0x0f) | 0x40
  b[8] = (b[8]! & 0x3f) | 0x80
  const h = Array.from(b).map((x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

function canvasFingerprint(): string {
  try {
    const canvas = document.createElement('canvas')
    canvas.width = 200
    canvas.height = 40
    const ctx = canvas.getContext('2d')
    if (!ctx) return 'no-canvas'
    ctx.textBaseline = 'top'
    ctx.font = "14px 'Arial'"
    ctx.fillStyle = '#f60'
    ctx.fillRect(0, 0, 100, 20)
    ctx.fillStyle = '#069'
    ctx.fillText('kp-fp-测试-Jan2026', 2, 2)
    const gl = canvas.getContext('webgl') as WebGLRenderingContext | null
    const dbg = gl?.getExtension('WEBGL_debug_renderer_info')
    const renderer = dbg && gl ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : ''
    return `${canvas.toDataURL().slice(-64)}|${renderer}`
  } catch {
    return 'fp-error'
  }
}

async function sha256Hex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input))
  return Array.from(new Uint8Array(buf)).map((x) => x.toString(16).padStart(2, '0')).join('')
}

export async function getDeviceId(): Promise<string> {
  let did = localStorage.getItem(DID_KEY)
  if (!did) {
    did = uuid()
    localStorage.setItem(DID_KEY, did)
  }
  return did
}

export async function getFingerprint(): Promise<string> {
  let fp = localStorage.getItem(FP_KEY)
  if (!fp) {
    fp = await sha256Hex(
      [
        canvasFingerprint(),
        screen.width,
        screen.height,
        screen.colorDepth,
        navigator.language,
        navigator.platform,
        navigator.userAgent,
        Intl.DateTimeFormat().resolvedOptions().timeZone,
      ].join('|'),
    )
    localStorage.setItem(FP_KEY, fp)
  }
  return fp
}

export function shortDeviceCode(deviceId: string): string {
  return deviceId.replace(/-/g, '').slice(0, 6).toUpperCase()
}
