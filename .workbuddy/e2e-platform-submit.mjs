/**
 * e2e：平台后台代投稿（无需用户 GitHub 账号，不 fork）→ 开 PR → 站内合并 → 市场出现 → 清理
 * 平台 token 从本机 git credential 取（本地 dev 的 .dev.vars 已配置同一个）
 */
import { zipSync, strToU8 } from '../worker/node_modules/fflate/esm/index.mjs'
import { readFileSync } from 'node:fs'
import { execSync } from 'node:child_process'

const BASE = process.env.E2E_BASE || 'http://127.0.0.1:8787'
const OWNER = 'zhou415770319'
const REPO = 'knowledge-game-templates'

let pass = 0
let fail = 0
function check(name, cond, extra) {
  if (cond) {
    pass++
    console.log('✓', name)
  } else {
    fail++
    console.log('✗', name, extra === undefined ? '' : JSON.stringify(extra).slice(0, 300))
  }
}

const cookie = readFileSync(process.env.E2E_COOKIE || '.workbuddy/c.txt', 'utf8')
  .split('\n')
  .map((l) => l.replace(/^#HttpOnly_/, ''))
  .filter((l) => l && !l.startsWith('#'))
  .map((l) => l.split('\t'))
  .filter((p) => p.length >= 7)
  .map((p) => `${p[5]}=${p[6]}`)
  .join('; ')

const json = async (path, init = {}) => {
  const res = await fetch(BASE + path, { ...init, headers: { cookie, ...(init.headers || {}) } })
  return { status: res.status, body: await res.json().catch(() => null) }
}

const ghToken = execSync('printf "protocol=https\\nhost=github.com\\n\\n" | git credential fill', { encoding: 'utf8' })
  .split('\n')
  .find((l) => l.startsWith('password='))
  .slice(9)

const gh = async (method, path, body) => {
  const res = await fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${ghToken}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'kp-e2e',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  })
  return { status: res.status, body: res.status === 204 ? null : await res.json().catch(() => null) }
}

const stamp = Date.now().toString(36)
const tplName = `E2E-${stamp}`

function makeZip() {
  return new Uint8Array(
    zipSync({
      'manifest.json': strToU8(
        JSON.stringify({
          name: tplName,
          entry: 'index.html',
          allowed_subjects: ['math'],
          allowed_grades: ['g1'],
          version: '1.0.0',
          mode: 'quiz',
          category: 'E2E',
          question_types: ['single', 'judge'],
          data: 'questions',
          rules_md: 'e2e 平台代提测试',
        }),
      ),
      'index.html': strToU8('<!doctype html><html><body><h1>e2e platform submit</h1></body></html>'),
    }),
  )
}

// 记录合并前的 main 清单，测试后恢复
const beforeIndex = await gh('GET', `/repos/${OWNER}/${REPO}/contents/templates/index.json?ref=main`)
const beforeSha = beforeIndex.body?.sha
const beforeContent = beforeIndex.body?.content

// 1) 投稿（不绑定任何 GitHub 账号）
const fd = new FormData()
fd.append('file', new Blob([makeZip()], { type: 'application/zip' }), 'tpl.zip')
const sub = await json('/api/templates/submit', { method: 'POST', body: fd })
const d = sub.body?.data
check('投稿成功（未绑定 GitHub 账号也能提）', sub.body?.code === 0 && !!d?.prNumber, sub.body)
check('返回 viaFork 字段已移除', d && !('viaFork' in d), d)
console.log('  → PR:', d?.prUrl, '| code:', d?.code)
const code = d?.code

if (d?.prNumber) {
  // 2) PR 属主应为平台账号（不是 fork）
  const pr = await gh('GET', `/repos/${OWNER}/${REPO}/pulls/${d.prNumber}`)
  const prBody = pr.body ?? {}
  check('PR 可查询', pr.status === 200, pr.status)
  check('head 分支属主为主仓（非 fork）', prBody.head?.repo?.full_name === `${OWNER}/${REPO}`, prBody.head?.repo?.full_name)
  check('PR 正文注明投稿人（平台账号）', (prBody.body ?? '').includes('投稿人'))
  check('PR 标题含模板名', (prBody.title ?? '').includes(tplName))
  check('PR 未合并', prBody.state === 'open')

  const files = await gh('GET', `/repos/${OWNER}/${REPO}/pulls/${d.prNumber}/files?per_page=20`)
  const paths = (files.body ?? []).map((f) => f.filename)
  check('PR 含模板文件', paths.some((p) => p.includes(`templates/${code}/index.html`)), paths)
  check('PR 含清单更新', paths.some((p) => p.endsWith('templates/index.json')), paths)

  // 3) 站内合并（自动同步 D1）
  const merge = await json(`/api/admin/templates/prs/${d.prNumber}/merge`, { method: 'POST' })
  check('站内合并成功', merge.body?.code === 0, merge.body)

  // 4) 市场清单出现该模板
  const idx = await gh('GET', `/repos/${OWNER}/${REPO}/contents/templates/index.json?ref=main`)
  const idxJson = JSON.parse(Buffer.from(idx.body?.content ?? '', 'base64').toString('utf8'))
  const hit = (idxJson.templates ?? []).find((t) => t.code === code)
  check('主仓清单已含新模板', !!hit, (idxJson.templates ?? []).length)
  check('清单条目带投稿人', !!hit?.author, hit)
  const quiz = (idxJson.templates ?? []).find((t) => t.code === 'quiz-rush')
  check('合并后历史模板中文未损坏', quiz?.name === '选择题闯关', quiz?.name)

  // 5) 市场接口可见（D1 同步）
  const market = await json('/api/templates?subject=math')
  const visible = (market.body?.data?.items ?? []).some((t) => t.code === code)
  check('市场接口可见新模板', visible, (market.body?.data?.items ?? []).map((t) => t.code))

  // 6) 反代可加载文件
  const page = await fetch(`${BASE}/t/${code}/index.html`)
  const html = await page.text()
  check('反代可加载模板入口', page.status === 200 && html.includes('e2e platform submit'), page.status)

  // 7) 清理：还原清单 + 删模板目录 + 删 D1 记录
  if (code) {
    const cur = await gh('GET', `/repos/${OWNER}/${REPO}/contents/templates/index.json?ref=main`)
    await gh('PUT', `/repos/${OWNER}/${REPO}/contents/templates/index.json`, {
      message: `清理 e2e 模板 ${code}`,
      content: beforeContent,
      sha: cur.body?.sha ?? beforeSha,
      branch: 'main',
    })
    const tplFiles = ['manifest.json', 'index.html']
    for (const f of tplFiles) {
      const meta = await gh('GET', `/repos/${OWNER}/${REPO}/contents/templates/${code}/${f}?ref=main`)
      if (meta.body?.sha) {
        await gh('DELETE', `/repos/${OWNER}/${REPO}/contents/templates/${code}/${f}`, {
          message: `清理 e2e 模板 ${code}/${f}`,
          sha: meta.body.sha,
          branch: 'main',
        })
      }
    }
    const del = await json(`/api/templates/${d.id}`, { method: 'DELETE' })
    check('清理：删除 D1 模板记录', del.body?.code === 0, del.body)
    if (d.branch) await gh('DELETE', `/repos/${OWNER}/${REPO}/git/refs/heads/${d.branch}`)
  }
}

// 8) 已合并的 PR 无法重复合并
console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
process.exit(fail ? 1 : 0)
