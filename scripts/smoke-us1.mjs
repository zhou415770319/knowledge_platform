#!/usr/bin/env node
import { ADMIN_PASSWORD } from './lib/admin-auth.mjs'
/** Phase 3（US1）接口冒烟：AI 配置 → 字典 → 导入预检/执行 */
import { readFile } from 'node:fs/promises'
import path from 'node:path'

const BASE = process.env.SMOKE_BASE ?? 'http://127.0.0.1:8787'
const ROOT = path.resolve(import.meta.dirname, '..')
let cookie = ''

async function call(method, url, body) {
  const res = await fetch(BASE + url, {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(cookie ? { cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const setCookie = res.headers.getSetCookie?.() ?? []
  if (setCookie.length) cookie = setCookie.map((c) => c.split(';')[0]).join('; ')
  const text = await res.text()
  let json
  try {
    json = JSON.parse(text)
  } catch {
    json = { code: 'RAW', message: text.slice(0, 200) }
  }
  return { status: res.status, ...json }
}

const log = (label, data) => console.log(`\n[${label}]\n${typeof data === 'string' ? data : JSON.stringify(data, null, 2).slice(0, 1200)}`)

async function main() {
  // 1) 登录（首次自动初始化管理员）
  let r = await call('POST', '/api/auth/bootstrap', { username: 'admin', password: ADMIN_PASSWORD, displayName: '管理员' })
  console.log('bootstrap:', r.code === 0 ? 'created' : r.message)
  r = await call('POST', '/api/auth/login', { username: 'admin', password: ADMIN_PASSWORD })
  if (r.code !== 0) throw new Error('登录失败：' + r.message)
  log('login', { user: r.data.user })

  // 2) AI 供应商：新增 → 列表（密钥必须打码）
  r = await call('POST', '/api/admin/ai/providers', {
    name: '冒烟-DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    apiKey: 'sk-smoke-1234567890abcd',
    preset: 'deepseek',
  })
  if (r.code !== 0) throw new Error('新增 AI 配置失败：' + r.message)
  const providerId = r.data.id

  r = await call('GET', '/api/admin/ai/providers')
  const provider = r.data.providers.find((p) => p.id === providerId)
  log('providers', { count: r.data.providers.length, masked: provider?.apiKeyMask, isDefault: provider?.isDefault })
  if (!provider?.apiKeyMask?.includes('****')) throw new Error('密钥未打码！')

  // 3) 连通性测试（沙箱无外网 → 期望 network_error，验证三态）
  r = await call('POST', '/api/admin/ai/test', { providerId })
  log('ai test', { status: r.data.status, ok: r.data.ok, statusText: r.data.statusText, latencyMs: r.data.latencyMs, message: r.data.message })

  // 4) 场景绑定
  r = await call('PUT', '/api/admin/ai/scenes', { map: { 'question-gen': providerId } })
  log('scene map', r.data)

  // 5) 字典：新增 → 绑年级 → 校验版本递增 → 删除
  const beforeVersion = (await call('GET', '/api/admin/dict')).data.version
  r = await call('POST', '/api/admin/dict/items', { type: 'subject', code: 'smoke', label: '冒烟学科', sort: 99 })
  if (r.code !== 0) throw new Error('新增字典失败：' + r.message)
  const dictId = r.data.id

  r = await call('PUT', `/api/admin/dict/items/${dictId}/grades`, { grades: ['g1', 'g2'] })
  log('bind grades', r.data)

  r = await call('POST', '/api/admin/dict/items', { type: 'subject', code: 'smoke', label: '重复编码' })
  log('duplicate code guard', { code: r.code, message: r.message })

  const afterVersion = (await call('GET', '/api/admin/dict')).data.version
  console.log(`\n[dict version] ${beforeVersion} → ${afterVersion}（应变化）`)

  r = await call('DELETE', `/api/admin/dict/items/${dictId}`)
  log('delete dict item', { code: r.code, message: r.message })

  // 6) 导入：预检
  const files = []
  for (const name of ['g1up.outline.json', 'g1up-u1-kp1.quiz.json', 'g1up-u1-kp2.quiz.json']) {
    const content = await readFile(path.join(ROOT, 'fixtures/congcong-sample', name), 'utf8')
    files.push({ name, content })
  }
  r = await call('POST', '/api/admin/import/preview', { files, datasetVersion: 'v1.8.3' })
  if (r.code !== 0) throw new Error('预检失败：' + r.message)
  const sid = r.data.sid
  log('import preview', r.data.preview)
  log('import books', r.data.books)

  // 7) 导入：执行（分片直到完成）
  for (let i = 0; i < 10; i++) {
    r = await call('POST', '/api/admin/import/run', { sid, maxBooks: 2 })
    if (r.code !== 0) throw new Error('执行失败：' + r.message)
    console.log(`run ${i + 1}: ${r.data.cursor}/${r.data.total} done=${r.data.done} stats=${JSON.stringify(r.data.stats)}`)
    if (r.data.done) break
  }

  // 8) 重复导入同一批：全部应命中去重
  const again = await call('POST', '/api/admin/import/preview', { files, datasetVersion: 'v1.8.3' })
  log('re-import preview（应 kpNew=0）', again.data.preview)
  let done = false
  while (!done) {
    const run = await call('POST', '/api/admin/import/run', { sid: again.data.sid, maxBooks: 2 })
    if (run.code !== 0) throw new Error('重复导入失败：' + run.message)
    done = run.data.done
    if (done) console.log('re-import stats:', JSON.stringify(run.data.stats))
  }

  // 9) 数据源状态
  r = await call('GET', '/api/admin/import/source')
  log('dataset', r.data.dataset)

  console.log('\n✓ 冒烟完成')
}

main().catch((e) => {
  console.error('\n✗ ' + e.message)
  process.exit(1)
})
