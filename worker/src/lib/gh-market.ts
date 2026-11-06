/**
 * GitHub 模板市场服务（模板市场由 R2 切换为 GitHub 仓库托管）
 *
 * 仓库结构：templates/index.json（市场清单，权威数据源）+ templates/{code}/*（模板文件）
 * 通道策略：
 *  - 公开读（清单/文件）：三镜像回退 raw.githubusercontent → cdn.jsdelivr.net → ghproxy.net
 *  - 强制刷新清单：GitHub Contents API（绕过 CDN 缓存，需 token）
 *  - 投稿：**以投稿者自己的 GitHub 身份**（用户在个人设置绑定 PAT）→ 确保 fork →
 *    同步 fork → 建分支 → 逐文件上传 → 更新 index.json → 向主仓开 PR
 *    （投稿者 token 对主仓无写权限，因此必须走 fork；平台不持有任何写权限 token）
 *  - 审核：管理员在 GitHub review 合并，或站内审核页用运维 token 合并
 *  - 上架同步：合并后市场缓存过期时自动 syncMarketToDb，把 index.json 条目同步进 D1 templates 表
 *    （D1 是 games.template_id 引用层，保留不动）
 */
import type { Env } from '../types'
import { AppError } from './errors'

export const MARKET_OWNER = 'zhou415770319'
export const MARKET_REPO = 'knowledge-game-templates'
export const MARKET_BRANCH = 'main'
/** 单模板文件数上限（免费版 Workers 单请求 50 子请求：fork 检查/同步/建分支/清单/PR ≈ 8 次固定开销） */
export const MAX_SUBMIT_FILES = 30
/** 上架同步后 D1 里 GitHub 来源模板的 storage_path 前缀标记 */
export const GH_STORAGE_PREFIX = 'gh:templates/'

export type MarketTemplate = {
  code: string
  name: string
  mode: string
  category: string
  description: string
  rulesMd: string
  entryPath: string
  allowedSubjects: string[]
  allowedGrades: string[]
  questionTypes: string[]
  dataKey: string
  version: string
  isOfficial: boolean
  author: string | null
  files: string[]
}

export type MarketIndex = {
  schemaVersion: number
  source: string
  templates: MarketTemplate[]
}

const INDEX_PATH = 'templates/index.json'
const INDEX_CACHE_KEY = 'gh-market:index'
const INDEX_TTL_SEC = 600

/* ------------------------------------------------------------------ *
 * 镜像拉取（公开读，无需 token）
 * ------------------------------------------------------------------ */

export function mirrorUrls(relPath: string): string[] {
  const raw = `https://raw.githubusercontent.com/${MARKET_OWNER}/${MARKET_REPO}/${MARKET_BRANCH}/${relPath}`
  return [
    raw,
    `https://cdn.jsdelivr.net/gh/${MARKET_OWNER}/${MARKET_REPO}@${MARKET_BRANCH}/${relPath}`,
    `https://ghproxy.net/${raw}`,
  ]
}

async function fetchWithTimeout(url: string, ms = 10_000, headers?: HeadersInit): Promise<Response> {
  return fetch(url, { headers, signal: AbortSignal.timeout(ms) })
}

/** 三镜像依次尝试拉取文本；全失败再走 GitHub Contents API（带 token，出口更稳）；返回 { ok: false } 表示彻底失败 */
export async function fetchText(env: Env, relPath: string): Promise<{ text: string; ok: boolean; used: string; error: string }> {
  let lastError = ''
  for (const url of mirrorUrls(relPath)) {
    try {
      const res = await fetchWithTimeout(url, 5000)
      if (res.ok) return { text: await res.text(), ok: true, used: url, error: '' }
      lastError = `HTTP ${res.status}`
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e)
    }
  }
  // 兜底：GitHub Contents API（api.github.com 通常比 CDN 镜像更稳）
  const viaApi = await fetchContentViaApi(env, relPath)
  if (viaApi !== null) return { text: viaApi, ok: true, used: 'github api', error: '' }
  return { text: '', ok: false, used: '', error: lastError }
}

/** 二进制版本（/t/ 反代静态文件用）：三镜像回退 + Contents API 兜底 */
export async function fetchFile(env: Env, relPath: string): Promise<{ body: ArrayBuffer | null; contentType: string; used: string }> {
  for (const url of mirrorUrls(relPath)) {
    try {
      const res = await fetchWithTimeout(url, 5000)
      if (res.ok) {
        return { body: await res.arrayBuffer(), contentType: res.headers.get('content-type') ?? '', used: url }
      }
    } catch {
      // 尝试下一镜像
    }
  }
  const viaApi = await fetchContentViaApi(env, relPath, true)
  if (viaApi !== null) {
    const buf = typeof viaApi === 'string' ? new TextEncoder().encode(viaApi).buffer : viaApi
    return { body: buf as ArrayBuffer, contentType: '', used: 'github api' }
  }
  return { body: null, contentType: '', used: '' }
}

/** GitHub Contents API 读单文件（Accept: raw）；asBinary 时返回 ArrayBuffer */
async function fetchContentViaApi(env: Env, relPath: string, asBinary?: false): Promise<string | null>
async function fetchContentViaApi(env: Env, relPath: string, asBinary: true): Promise<ArrayBuffer | null>
async function fetchContentViaApi(env: Env, relPath: string, asBinary = false): Promise<string | ArrayBuffer | null> {
  const url = `https://api.github.com/repos/${MARKET_OWNER}/${MARKET_REPO}/contents/${relPath}?ref=${MARKET_BRANCH}`
  try {
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github.raw',
      'User-Agent': 'knowledge-platform',
    }
    // 未配运维 token 时走匿名读取（公开仓库可读，速率 60/h）
    if (env.GITHUB_TOKEN) headers.Authorization = `Bearer ${env.GITHUB_TOKEN}`
    const res = await fetchWithTimeout(url, 15_000, headers)
    if (!res.ok) return null
    return asBinary ? await res.arrayBuffer() : await res.text()
  } catch {
    return null
  }
}

/* ------------------------------------------------------------------ *
 * 市场清单（KV 缓存 + 强刷）
 * ------------------------------------------------------------------ */

/** GitHub Contents API 直接读 main 的 index.json（绕 CDN 缓存，需 token） */
async function fetchIndexViaApi(env: Env): Promise<string | null> {
  return fetchContentViaApi(env, INDEX_PATH)
}

/** 读市场清单：默认走镜像 + KV 缓存 10 分钟；force=true 时走 GitHub API 并更新缓存 */
export async function fetchMarketIndex(env: Env, force = false): Promise<MarketIndex> {
  if (!force) {
    const cached = await env.CACHE.get<MarketIndex>(INDEX_CACHE_KEY, 'json')
    if (cached && Array.isArray(cached.templates)) return cached
  }

  let text = ''
  if (force) {
    text = (await fetchIndexViaApi(env)) ?? ''
  }
  if (!text) {
    const via = await fetchText(env, INDEX_PATH)
    if (!via.ok) {
      const cached = await env.CACHE.get<MarketIndex>(INDEX_CACHE_KEY, 'json')
      if (cached && Array.isArray(cached.templates)) return cached
      throw new AppError('MARKET_UNREACHABLE', `模板市场（GitHub 仓库）不可达：${via.error}`)
    }
    text = via.text
  }

  let index: MarketIndex
  try {
    index = JSON.parse(text) as MarketIndex
  } catch {
    throw new AppError('MARKET_BAD_INDEX', '模板市场清单格式错误')
  }
  if (!Array.isArray(index.templates)) {
    throw new AppError('MARKET_BAD_INDEX', '模板市场清单缺少 templates 数组')
  }
  await env.CACHE.put(INDEX_CACHE_KEY, JSON.stringify(index), { expirationTtl: INDEX_TTL_SEC })
  return index
}

/* ------------------------------------------------------------------ *
 * GitHub API（写操作，需 token）
 * ------------------------------------------------------------------ */

function requireToken(env: Env): string {
  if (!env.GITHUB_TOKEN) {
    throw new AppError('MARKET_NO_TOKEN', '服务端未配置 GITHUB_TOKEN（wrangler secret put GITHUB_TOKEN）')
  }
  return env.GITHUB_TOKEN
}

type GhApi = {
  get: <T>(p: string) => Promise<T>
  post: <T>(p: string, body: unknown) => Promise<T>
  put: <T>(p: string, body: unknown) => Promise<T>
  patch: <T>(p: string, body: unknown) => Promise<T>
}

export function ghApi(env: Env): GhApi {
  return ghApiWithToken(requireToken(env))
}

/** 只读客户端：配了运维 token 就带上（速率 5000/h），没配则匿名（60/h），够审核页刷新 */
export function ghApiPublic(env: Env): GhApi {
  return ghApiWithToken(env.GITHUB_TOKEN ?? '')
}

/** 用任意 token 构造 API 客户端（投稿走用户自己的 token；合并/强刷走平台运维 token） */
export function ghApiWithToken(token: string): GhApi {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'knowledge-platform',
  }
  if (token) headers.Authorization = `Bearer ${token}`
  const request = async <T>(method: string, p: string, body?: unknown): Promise<T> => {
    const res = await fetch(`https://api.github.com${p}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    })
    if (!res.ok) {
      const detail = await res.text().catch(() => '')
      const msg = `GitHub API ${res.status}: ${detail.slice(0, 300)}`
      if (res.status === 401) {
        throw new AppError('GITHUB_TOKEN_INVALID', 'GitHub Token 无效或已过期，请到个人设置重新绑定')
      }
      if (res.status === 403) {
        throw new AppError('MARKET_AUTH_FAILED', `GitHub 权限不足（可能触发了 API 限流）：${msg}`)
      }
      throw new AppError('MARKET_API_ERROR', msg)
    }
    if (res.status === 204) return undefined as T
    const text = await res.text()
    if (!text) return undefined as T
    return JSON.parse(text) as T
  }
  return {
    get: <T>(p: string) => request<T>('GET', p),
    post: <T>(p: string, body: unknown) => request<T>('POST', p, body),
    put: <T>(p: string, body: unknown) => request<T>('PUT', p, body),
    patch: <T>(p: string, body: unknown) => request<T>('PATCH', p, body),
  }
}

/* ------------------------------------------------------------------ *
 * 用户 GitHub 身份（绑定校验）
 * ------------------------------------------------------------------ */

export type GhUser = { login: string; avatarUrl: string; name: string | null }

/** 校验 token 是否有效并取出身份（绑定 / 投稿前置检查用） */
export async function verifyGithubToken(token: string): Promise<GhUser> {
  const api = ghApiWithToken(token)
  const me = await api.get<{ login: string; avatar_url: string; name: string | null }>('/user')
  if (!me?.login) throw new AppError('GITHUB_TOKEN_INVALID', 'GitHub Token 无效')
  return { login: me.login, avatarUrl: me.avatar_url, name: me.name }
}

/* ------------------------------------------------------------------ *
 * 投稿（建分支 → 上传文件 → 更新清单 → 开 PR）
 * ------------------------------------------------------------------ */

export type SubmitInput = {
  code: string
  files: Map<string, Uint8Array>
  entryPath: string
  manifest: {
    name: string
    description?: string
    allowed_subjects?: string[]
    allowed_grades?: string[]
    version?: string
    mode?: string
    category?: string
    question_types?: string[]
    data?: string
    rules_md?: string
  }
  authorName: string
}

export type SubmitResult = { branch: string; prNumber: number; prUrl: string; fileCount: number; viaFork: boolean }

/** 合并模板条目进市场清单（已存在则覆盖，否则追加） */
function mergeIndexEntry(index: MarketIndex, entry: MarketTemplate): MarketIndex {
  const idx = index.templates.findIndex((t) => t.code === entry.code)
  if (idx >= 0) index.templates[idx] = entry
  else index.templates.push(entry)
  index.schemaVersion = index.schemaVersion ?? 1
  index.source = index.source ?? 'knowledge-platform'
  return index
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/**
 * 确保投稿者有可写的工作仓库：
 *  - 主仓 owner 本人 → 直接在主仓操作（GitHub 不允许 fork 自己的仓库）
 *  - 其他人 → fork 已存在则同步到上游，不存在则创建并等待就绪
 */
async function ensureWorkRepo(api: GhApi, login: string): Promise<{ owner: string; viaFork: boolean }> {
  if (login.toLowerCase() === MARKET_OWNER.toLowerCase()) return { owner: MARKET_OWNER, viaFork: false }

  let exists = false
  try {
    await api.get(`/repos/${login}/${MARKET_REPO}`)
    exists = true
  } catch {
    exists = false
  }

  if (!exists) {
    await api.post(`/repos/${MARKET_OWNER}/${MARKET_REPO}/forks`, { default_branch_only: true })
  }

  // fork 是异步操作：轮询直到 main 分支可读（最多约 9 秒）
  for (let i = 0; i < 6; i++) {
    if (!exists || i > 0) await sleep(1500)
    try {
      const ref = await api.get<{ object: { sha: string } }>(
        `/repos/${login}/${MARKET_REPO}/git/ref/heads/${MARKET_BRANCH}`,
      )
      if (ref?.object?.sha) {
        // 与上游同步，避免基于过期的 main 建分支（已是最新时 GitHub 返回 409，忽略即可）
        await api.post(`/repos/${login}/${MARKET_REPO}/merge-upstream`, { branch: MARKET_BRANCH }).catch(() => undefined)
        return { owner: login, viaFork: true }
      }
    } catch {
      // fork 尚未就绪，继续等
    }
  }
  throw new AppError('MARKET_FORK_FAILED', 'GitHub fork 创建超时（约 9 秒未就绪），请稍后重试；若持续失败可先到 GitHub 手动 fork 一次')
}

/**
 * 投稿：以投稿者身份 fork → 建分支 → 上传文件 → 更新清单 → 向主仓开 PR
 * @param userToken 投稿者自己的 GitHub PAT（需能 fork 并写自己的 fork，classic 勾 public_repo / fine-grained 勾 Contents 读写）
 * @param login     投稿者 GitHub 登录名（绑定信息，省一次 /user 请求）
 */
export async function submitViaPullRequest(
  env: Env,
  input: SubmitInput,
  userToken: string,
  login: string,
): Promise<SubmitResult> {
  void env // 投稿全程用用户 token，平台 token 不参与
  if (input.files.size > MAX_SUBMIT_FILES) {
    throw new AppError('VALIDATION_ERROR', `模板文件数超过上限（${input.files.size} > ${MAX_SUBMIT_FILES}），请精简静态资源`)
  }
  const api = ghApiWithToken(userToken)
  const branch = `submit/${input.code}-${Date.now().toString(36)}`
  const work = await ensureWorkRepo(api, login)
  const repoPath = `/repos/${work.owner}/${MARKET_REPO}`

  // 1) 以工作仓库 main 最新 commit 建投稿分支
  const mainRef = await api.get<{ object: { sha: string } }>(`${repoPath}/git/ref/heads/${MARKET_BRANCH}`)
  await api.post(`${repoPath}/git/refs`, { ref: `refs/heads/${branch}`, sha: mainRef.object.sha })

  // 2) 逐文件上传（base64）
  for (const [name, data] of input.files.entries()) {
    let binary = ''
    for (const b of data) binary += String.fromCharCode(b)
    await api.put(`${repoPath}/contents/templates/${input.code}/${name}`, {
      message: `投稿模板 ${input.code}：${name}`,
      content: btoa(binary),
      branch,
    })
  }

  // 3) 清单以「主仓最新」为基线合并（fork 可能落后，避免把别人新加的条目冲掉）
  let baseIndex: MarketIndex = { schemaVersion: 1, source: 'knowledge-platform', templates: [] }
  let mainIndexSha: string | null = null
  try {
    const remote = await api.get<{ content: string; sha: string }>(
      `/repos/${MARKET_OWNER}/${MARKET_REPO}/contents/${INDEX_PATH}?ref=${MARKET_BRANCH}`,
    )
    mainIndexSha = remote.sha
    baseIndex = JSON.parse(atob(remote.content.replace(/\n/g, ''))) as MarketIndex
    if (!Array.isArray(baseIndex.templates)) baseIndex.templates = []
  } catch {
    // 主仓无清单时从零构建
  }

  const entry: MarketTemplate = {
    code: input.code,
    name: input.manifest.name,
    mode: input.manifest.mode ?? 'quiz',
    category: input.manifest.category ?? '社区模板',
    description: input.manifest.description ?? '',
    rulesMd: input.manifest.rules_md ?? '',
    entryPath: input.entryPath,
    allowedSubjects: input.manifest.allowed_subjects ?? [],
    allowedGrades: input.manifest.allowed_grades ?? [],
    questionTypes: input.manifest.question_types ?? [],
    dataKey: input.manifest.data ?? 'questions',
    version: input.manifest.version ?? '1.0.0',
    isOfficial: false,
    author: input.authorName,
    files: [...input.files.keys()],
  }
  const newIndex = mergeIndexEntry(baseIndex, entry)
  const newIndexB64 = btoa(unescape(encodeURIComponent(JSON.stringify(newIndex, null, 2))))

  // 写清单到分支：sha 先用主仓的（同步后一致），不一致时回查分支上的 sha 重试
  const putIndex = async (sha?: string) => {
    const body: Record<string, unknown> = { message: `投稿模板 ${input.code}：更新市场清单`, content: newIndexB64, branch }
    if (sha) body.sha = sha
    await api.put(`${repoPath}/contents/${INDEX_PATH}`, body)
  }
  try {
    await putIndex(mainIndexSha ?? undefined)
  } catch (e) {
    let branchSha: string | undefined
    try {
      const cur = await api.get<{ sha: string }>(`${repoPath}/contents/${INDEX_PATH}?ref=${branch}`)
      branchSha = cur.sha
    } catch {
      branchSha = undefined
    }
    if (!branchSha) throw e
    await putIndex(branchSha)
  }

  // 4) 向主仓开 PR（fork 时 head 需带 owner 前缀）
  const pr = await api.post<{ number: number; html_url: string }>(`/repos/${MARKET_OWNER}/${MARKET_REPO}/pulls`, {
    title: `投稿模板：${entry.name}（${input.code}）v${entry.version}`,
    head: work.viaFork ? `${login}:${branch}` : branch,
    base: MARKET_BRANCH,
    body: [
      `## 模板投稿：${entry.name}`,
      '',
      `- **模板 code**：${input.code}`,
      `- **版本**：${entry.version}`,
      `- **投稿人**：${input.authorName}${work.viaFork ? `（GitHub @${login}）` : ''}`,
      `- **入口**：${entry.entryPath}`,
      `- **适配学科**：${entry.allowedSubjects.join('、') || '不限'}`,
      `- **题型**：${entry.questionTypes.join('、') || '未声明'}`,
      `- **文件清单**（${input.files.size}）：${entry.files.join('、')}`,
      '',
      '> 本 PR 由平台「模板市场 → 上传模板」以投稿者本人身份创建，请管理员 review 后合并。合并后市场缓存过期（约 10 分钟）即自动上架。',
    ].join('\n'),
  })

  return { branch, prNumber: pr.number, prUrl: pr.html_url, fileCount: input.files.size, viaFork: work.viaFork }
}

/* ------------------------------------------------------------------ *
 * PR 管理（审核页）
 * ------------------------------------------------------------------ */

export type MarketPR = {
  number: number
  title: string
  author: string
  createdAt: string
  url: string
  branch: string
  /** 从 PR 标题解析出的模板 code（未解析为 null） */
  templateCode: string | null
  /** 从 PR body 解析出的入口/文件数摘要 */
  summary: string
}

export async function listOpenPRs(env: Env): Promise<MarketPR[]> {
  const api = ghApiPublic(env)
  const prs = await api.get<
    { number: number; title: string; user: { login: string }; created_at: string; html_url: string; head: { ref: string }; body: string | null }[]
  >(`/repos/${MARKET_OWNER}/${MARKET_REPO}/pulls?state=open&base=${MARKET_BRANCH}&per_page=30`)

  return (prs ?? []).map((p) => {
    const m = p.title.match(/（(u\d+-[a-z0-9-]+)）/i)
    const filesLine = (p.body ?? '').split('\n').find((l) => l.includes('文件清单'))
    return {
      number: p.number,
      title: p.title,
      author: p.user.login,
      createdAt: p.created_at,
      url: p.html_url,
      branch: p.head.ref,
      templateCode: m ? m[1] : null,
      summary: filesLine ? filesLine.replace(/^-\s*\*\*[^*]+\*\*：?/, '').slice(0, 120) : '',
    }
  })
}

export async function mergePR(env: Env, number: number): Promise<{ merged: boolean }> {
  const api = ghApi(env)
  const res = await api.put<{ merged: boolean }>(
    `/repos/${MARKET_OWNER}/${MARKET_REPO}/pulls/${number}/merge`,
    { merge_method: 'squash' },
  )
  return { merged: !!res.merged }
}

export async function closePR(env: Env, number: number): Promise<void> {
  await ghApi(env).patch(`/repos/${MARKET_OWNER}/${MARKET_REPO}/pulls/${number}`, { state: 'closed' })
}

/* ------------------------------------------------------------------ *
 * 上架同步：GitHub index.json → D1 templates 表（games 引用层）
 * ------------------------------------------------------------------ */

/** 自动同步节流标记：合并 PR 后最多 10 分钟内落库一次 */
const LAST_SYNC_KEY = 'gh-market:last-sync'
const AUTO_SYNC_MS = 10 * 60 * 1000

/** 距上次同步是否已超过节流窗口（true = 该同步了） */
export async function needsAutoSync(env: Env): Promise<boolean> {
  const last = await env.CACHE.get(LAST_SYNC_KEY)
  const t = Number(last)
  if (!last || !Number.isFinite(t)) return true
  return Date.now() - t > AUTO_SYNC_MS
}

async function markSynced(env: Env): Promise<void> {
  await env.CACHE.put(LAST_SYNC_KEY, String(Date.now()))
}

/** 拉最新清单（强刷）并全量同步进 D1 */
export async function syncMarketToDb(env: Env): Promise<{ synced: number; inserted: number; updated: number; officialSwitched: number }> {
  const index = await fetchMarketIndex(env, true)
  const result = await syncIndexToDb(env, index)
  await markSynced(env)
  return result
}

/** 把已取到的清单同步进 D1 templates 表（自动同步/手动同步共用，避免重复拉取） */
export async function syncIndexToDb(
  env: Env,
  index: MarketIndex,
): Promise<{ synced: number; inserted: number; updated: number; officialSwitched: number }> {
  let inserted = 0
  let updated = 0
  let officialSwitched = 0

  for (const t of index.templates) {
    const manifestJson = JSON.stringify({
      question_types: t.questionTypes,
      data: t.dataKey,
      entry: t.entryPath,
      fileCount: t.files.length,
      ghPrefix: `templates/${t.code}`,
      author: t.author,
    })
    const entryPath = `/t/${t.code}/${t.entryPath.replace(/^\//, '')}`
    const subjects = JSON.stringify(t.allowedSubjects ?? [])
    const grades = JSON.stringify(t.allowedGrades ?? [])
    const now = new Date().toISOString()

    const existing = await env.DB.prepare(`SELECT id, is_official, entry_path FROM templates WHERE code = ?`)
      .bind(t.code)
      .first<{ id: number; is_official: number; entry_path: string }>()

    if (existing) {
      await env.DB.prepare(
        `UPDATE templates SET name = ?, mode = ?, category = ?, description = ?, rules_md = ?, entry_path = ?,
           manifest_json = ?, allowed_subjects_json = ?, allowed_grades_json = ?, is_official = ?, version = ?,
           status = 'published', storage_path = ?
         WHERE id = ?`,
      )
        .bind(t.name, t.mode, t.category, t.description, t.rulesMd, entryPath, manifestJson, subjects, grades,
          t.isOfficial ? 1 : 0, t.version, GH_STORAGE_PREFIX + t.code, existing.id)
        .run()
      updated++
      if (existing.is_official && existing.entry_path !== entryPath) officialSwitched++
    } else {
      await env.DB.prepare(
        `INSERT INTO templates (code, name, mode, category, description, rules_md, entry_path, manifest_json,
           allowed_subjects_json, allowed_grades_json, is_official, version, status, author_id, storage_path, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'published', NULL, ?, ?)`,
      )
        .bind(t.code, t.name, t.mode, t.category, t.description, t.rulesMd, entryPath, manifestJson, subjects, grades,
          t.isOfficial ? 1 : 0, t.version, GH_STORAGE_PREFIX + t.code, now)
        .run()
      inserted++
    }
  }

  return { synced: index.templates.length, inserted, updated, officialSwitched }
}
