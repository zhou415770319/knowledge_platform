#!/usr/bin/env node
import { ADMIN_PASSWORD } from './lib/admin-auth.mjs'
/**
 * 批量导入本地 congcong-school 数据（模拟导入页的完整流程）
 *
 * 用法：
 *   node scripts/import-congcong.mjs --dir .cache/congcong/data --books g1up,g1down
 *   node scripts/import-congcong.mjs --dir .cache/congcong/data --all
 *
 * 需要先启动本地 Worker（pnpm dev:worker）并已初始化管理员。
 */
import { readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'

const BASE = process.env.SMOKE_BASE ?? 'http://127.0.0.1:8787'
const ROOT = path.resolve(import.meta.dirname, '..')
let cookie = ''

async function call(method, url, body) {
  const res = await fetch(BASE + url, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  const setCookie = res.headers.getSetCookie?.() ?? []
  if (setCookie.length) cookie = setCookie.map((c) => c.split(';')[0]).join('; ')
  const text = await res.text()
  try {
    return JSON.parse(text)
  } catch {
    return { code: 'RAW', message: text.slice(0, 300) }
  }
}

async function walk(dir, base = dir, acc = []) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) await walk(full, base, acc)
    else if (entry.name.endsWith('.json')) acc.push({ full, rel: path.relative(base, full).replaceAll('\\', '/') })
  }
  return acc
}

const args = process.argv.slice(2)
const argOf = (n, d) => {
  const i = args.indexOf(`--${n}`)
  return i >= 0 && args[i + 1] ? args[i + 1] : d
}
const DIR = path.resolve(ROOT, argOf('dir', '.cache/congcong/data'))
const ALL = args.includes('--all')
const BOOKS = new Set((argOf('books', '') || '').split(',').filter(Boolean))

async function main() {
  const login = await call('POST', '/api/auth/login', { username: 'admin', password: ADMIN_PASSWORD })
  if (login.code !== 0) throw new Error('登录失败：' + login.message)

  const all = await walk(DIR)
  const picked = all.filter(({ rel }) => {
    const m = /books\/([^/]+)\//.exec(rel)
    if (!m) return false
    if (ALL) return true
    return BOOKS.has(m[1])
  })
  if (!picked.length) throw new Error('没有匹配到文件，检查 --dir / --books')

  console.log(`→ 选中 ${picked.length} 个文件，读取中 …`)
  const files = []
  let bytes = 0
  for (const f of picked) {
    const content = await readFile(f.full, 'utf8')
    bytes += content.length
    files.push({ name: f.rel, content })
  }
  console.log(`→ 载荷 ${(bytes / 1024 / 1024).toFixed(2)}MB`)

  const preview = await call('POST', '/api/admin/import/preview', { files, datasetVersion: 'v1.8.3' })
  if (preview.code !== 0) throw new Error('预检失败：' + preview.message)

  const p = preview.data.preview
  console.log(
    `→ 预检：册 ${p.books} / 单元 ${p.units} / 知识点 ${p.kps}（新增 ${p.kpNew}、更新 ${p.kpUpdated}、跳过 ${p.kpSame}）/ 题目 ${p.questions}`,
  )
  console.log('  解析：', JSON.stringify(preview.data.parse))

  const sid = preview.data.sid
  let last = null
  for (let i = 0; i < 200; i++) {
    last = await call('POST', '/api/admin/import/run', { sid, maxBooks: 2 })
    if (last.code !== 0) throw new Error('执行失败：' + last.message)
    console.log(
      `  run ${i + 1}: ${last.data.cursor}/${last.data.total} done=${last.data.done} ` +
        `kp+${last.data.stats.kpNew} q+${last.data.stats.qNew} 用时 ${last.data.elapsedMs}ms`,
    )
    if (last.data.errors?.length) console.log('  errors:', last.data.errors)
    if (last.data.done) break
  }

  console.log('\n✓ 导入完成：', JSON.stringify(last.data.stats))
}

main().catch((e) => {
  console.error('\n✗ ' + e.message)
  process.exit(1)
})
