#!/usr/bin/env node
/**
 * 下载 congcong-school 数据集（GitHub Release），并整理成可直接上传到导入页的目录。
 *
 * 用法：
 *   node scripts/fetch-congcong.mjs                 # 默认 v1.8.3、只取 math
 *   node scripts/fetch-congcong.mjs --subject chinese
 *   node scripts/fetch-congcong.mjs --tag v1.8.3 --all
 *
 * 产物：data/congcong/<subject>/outlines/*.json + data/congcong/<subject>/quizzes/*.json
 * 然后到「默认知识点 → 导入」选择该目录（支持整目录上传）即可。
 *
 * 说明：数据不在 git 仓库内，只在 Release 附件中；本脚本只负责下载与解包，不做任何内容改写。
 */
import { createWriteStream } from 'node:fs'
import { mkdir, readdir, copyFile, rm, stat } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)
const ROOT = path.resolve(import.meta.dirname, '..')
const CACHE = path.join(ROOT, '.cache', 'congcong')
const OUT = path.join(ROOT, 'data', 'congcong')
const REPO = 'wuwangzhang1216/congcong-school'

const args = process.argv.slice(2)
const argOf = (name, fallback) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback
}
const TAG = argOf('tag', 'v1.8.3')
const SUBJECT = argOf('subject', 'math')
const ALL = args.includes('--all')

async function gh(pathname) {
  const res = await fetch(`https://api.github.com${pathname}`, {
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'kp-import-script' },
  })
  if (!res.ok) throw new Error(`GitHub API ${res.status}: ${pathname}`)
  return res.json()
}

async function download(url, dest) {
  const res = await fetch(url, { redirect: 'follow' })
  if (!res.ok) throw new Error(`下载失败 ${res.status}: ${url}`)
  await pipeline(Readable.fromWeb(res.body), createWriteStream(dest))
}

async function unzip(file, dest) {
  await rm(dest, { recursive: true, force: true })
  await mkdir(dest, { recursive: true })
  if (process.platform === 'win32') {
    await run('powershell', ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${file}' -DestinationPath '${dest}' -Force`])
  } else {
    await run('unzip', ['-o', '-q', file, '-d', dest])
  }
}

async function walk(dir, acc = []) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) await walk(full, acc)
    else if (entry.name.endsWith('.json')) acc.push(full)
  }
  return acc
}

async function main() {
  await mkdir(CACHE, { recursive: true })

  console.log(`→ 查询 Release ${TAG} …`)
  const release = await gh(`/repos/${REPO}/releases/tags/${TAG}`)
  const asset = (release.assets ?? []).find((a) => /\.zip$/i.test(a.name))
  if (!asset) throw new Error(`Release ${TAG} 没有 zip 附件，请手动下载：${release.html_url}`)

  const zipPath = path.join(CACHE, asset.name)
  const exists = await stat(zipPath).then((s) => s.size > 0).catch(() => false)
  if (!exists) {
    console.log(`→ 下载 ${asset.name}（${(asset.size / 1024 / 1024).toFixed(1)}MB）…`)
    await download(asset.browser_download_url, zipPath)
  } else {
    console.log(`→ 已缓存 ${asset.name}`)
  }

  const extractDir = path.join(CACHE, 'extracted')
  console.log('→ 解包 …')
  await unzip(zipPath, extractDir)

  const files = await walk(extractDir)
  const outlines = []
  const quizzes = []
  for (const f of files) {
    const rel = f.slice(extractDir.length + 1).replaceAll('\\', '/')
    if (!/\/outlines\//.test(rel) && !/\/quizzes\//.test(rel)) continue
    if (!ALL && !new RegExp(`(^|/)${SUBJECT}(/|-)`, 'i').test(rel)) continue
    ;(/\/outlines\//.test(rel) ? outlines : quizzes).push(f)
  }

  if (!outlines.length && !quizzes.length) {
    throw new Error(`没有找到 ${SUBJECT} 的 outlines/quizzes，试试 --all 或换 --subject`)
  }

  const targetDir = path.join(OUT, ALL ? 'all' : SUBJECT)
  await rm(targetDir, { recursive: true, force: true })
  await mkdir(path.join(targetDir, 'outlines'), { recursive: true })
  await mkdir(path.join(targetDir, 'quizzes'), { recursive: true })

  for (const [list, sub] of [
    [outlines, 'outlines'],
    [quizzes, 'quizzes'],
  ]) {
    for (const f of list) await copyFile(f, path.join(targetDir, sub, path.basename(f)))
  }

  console.log('')
  console.log(`✓ 完成：${outlines.length} 个大纲文件、${quizzes.length} 个题目文件`)
  console.log(`  目录：${targetDir}`)
  console.log('  下一步：管理员登录 → 默认知识点 → 导入 → 选择该目录（可整目录上传）')
  console.log('  授权提示：代码 MIT，教材大纲与题目内容权利未明示；商业使用需自建内容或取得授权。')
}

main().catch((e) => {
  console.error('\n✗ ' + e.message)
  process.exit(1)
})
