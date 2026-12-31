import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

// 本地开发密钥放在 .dev.vars（已被 .gitignore 忽略）；CI/容器可直接注入环境变量
function loadDevVars() {
  const file = path.join(ROOT, '.dev.vars')
  if (!existsSync(file)) return {}
  const vars = {}
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const text = line.trim()
    if (!text || text.startsWith('#') || text.startsWith('//')) continue
    const eq = text.indexOf('=')
    if (eq < 0) continue
    let value = text.slice(eq + 1).trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    vars[text.slice(0, eq).trim()] = value
  }
  return vars
}

const devVars = loadDevVars()

export const ADMIN_USER = process.env.ADMIN_USER || devVars.ADMIN_USER || 'admin'
export const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || devVars.ADMIN_PASSWORD || ''

export function requireAdminPassword() {
  if (!ADMIN_PASSWORD) {
    throw new Error('缺少测试管理员密码：请在 .dev.vars 或环境变量中设置 ADMIN_PASSWORD（参考 .env.example）')
  }
  return ADMIN_PASSWORD
}
