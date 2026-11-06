/**
 * R2 模板服务（T074，US7）
 * - 解压 zip 并校验：manifest.json 必填（name/entry/allowed_subjects/allowed_grades）、
 *   入口文件存在、无服务端脚本、总体积 ≤ 20MB
 * - 校验通过：文件存 R2（tpl/{code}/...），templates 表 status=pending 待审
 * - GET /t/:code/*：免登录流式返回 R2 模板文件（iframe 同源加载）
 */
import { unzipSync, strFromU8 } from 'fflate'
import { AppError } from '../lib/errors'

export const MAX_TEMPLATE_BYTES = 20 * 1024 * 1024

/** 允许入包的文件扩展名（无服务端脚本/可执行文件） */
const ALLOWED_EXT = new Set([
  '.html', '.htm', '.css', '.js', '.mjs', '.json', '.png', '.jpg', '.jpeg', '.gif',
  '.svg', '.webp', '.ico', '.woff', '.woff2', '.ttf', '.otf', '.txt', '.md', '.map',
])

export type TemplateValidation = {
  code: string
  manifest: {
    name?: string
    entry?: string
    allowed_subjects?: string[]
    allowed_grades?: string[]
    description?: string
    version?: string
    /** 以下为可选元数据（GitHub 市场清单用；缺省时用平台默认值） */
    mode?: string
    category?: string
    question_types?: string[]
    data?: string
    rules_md?: string
  }
  files: Map<string, Uint8Array>
  entryPath: string
}

/** 解压 + 结构校验；任何不合规抛 AppError（T077 审核页展示 detail） */
export function validateTemplateZip(bytes: Uint8Array): TemplateValidation {
  if (bytes.byteLength > MAX_TEMPLATE_BYTES) {
    throw new AppError('VALIDATION_ERROR', '模板包超过 20MB 上限', { limit: MAX_TEMPLATE_BYTES, actual: bytes.byteLength })
  }

  let entries: Record<string, Uint8Array>
  try {
    entries = unzipSync(bytes)
  } catch {
    throw new AppError('VALIDATION_ERROR', '无法解压：不是有效的 zip 文件')
  }

  const files = new Map<string, Uint8Array>()
  let totalSize = 0
  for (const [name, data] of Object.entries(entries)) {
    if (name.endsWith('/')) continue // 目录项
    if (name.includes('..') || name.startsWith('/')) {
      throw new AppError('VALIDATION_ERROR', `非法路径：${name}`)
    }
    const ext = name.slice(name.lastIndexOf('.')).toLowerCase()
    if (!ALLOWED_EXT.has(ext)) {
      throw new AppError('VALIDATION_ERROR', `不允许的文件类型：${name}（禁止服务端脚本与可执行文件）`, { file: name, ext })
    }
    totalSize += data.byteLength
    if (totalSize > MAX_TEMPLATE_BYTES) {
      throw new AppError('VALIDATION_ERROR', '解压后总体积超过 20MB 上限')
    }
    files.set(name, data)
  }
  if (!files.size) throw new AppError('VALIDATION_ERROR', '压缩包为空')

  // manifest.json 必填
  const manifestKey = [...files.keys()].find((k) => k.toLowerCase() === 'manifest.json')
    ?? [...files.keys()].find((k) => k.toLowerCase().endsWith('/manifest.json'))
  if (!manifestKey) {
    throw new AppError('VALIDATION_ERROR', '缺少 manifest.json（须包含 name/entry/allowed_subjects/allowed_grades）')
  }
  let manifest: TemplateValidation['manifest']
  try {
    manifest = JSON.parse(strFromU8(files.get(manifestKey)!))
  } catch {
    throw new AppError('VALIDATION_ERROR', 'manifest.json 不是合法 JSON')
  }
  const missing: string[] = []
  if (!manifest.name) missing.push('name')
  if (!manifest.entry) missing.push('entry')
  if (!Array.isArray(manifest.allowed_subjects)) missing.push('allowed_subjects')
  if (!Array.isArray(manifest.allowed_grades)) missing.push('allowed_grades')
  if (missing.length) {
    throw new AppError('VALIDATION_ERROR', `manifest.json 缺少必填字段：${missing.join(', ')}`, { missing })
  }

  // 入口存在（entry 相对 manifest 所在目录；通常 manifest 在根）
  const baseDir = manifestKey.includes('/') ? manifestKey.slice(0, manifestKey.lastIndexOf('/') + 1) : ''
  const entryRel = String(manifest.entry).replace(/^\//, '')
  const entryPath = baseDir + entryRel
  if (!files.has(entryPath)) {
    throw new AppError('VALIDATION_ERROR', `入口文件不存在：${manifest.entry}`, { entryPath })
  }

  return { code: '', manifest, files, entryPath }
}

/** response 头工具：按扩展名给 content-type */
export function contentTypeOf(path: string): string {
  const ext = path.slice(path.lastIndexOf('.')).toLowerCase()
  const map: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.htm': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml',
    '.webp': 'image/webp',
    '.ico': 'image/x-icon',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.ttf': 'font/ttf',
    '.otf': 'font/otf',
    '.txt': 'text/plain; charset=utf-8',
    '.md': 'text/markdown; charset=utf-8',
  }
  return map[ext] ?? 'application/octet-stream'
}
