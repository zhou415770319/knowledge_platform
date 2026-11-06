#!/usr/bin/env node
/**
 * 从 migrations/0002_seed_templates.sql（元数据）+ 0003_template_rules.sql（rules_md，UTF-8）
 * 重新生成市场仓库 templates/index.json。
 *
 * 为什么不用 wrangler d1 execute --json：Windows 下该命令输出 GBK，Node 按 UTF-8 读会导致中文双重编码。
 *
 * 同时修正：
 *   - rules_md 里的旧路径 /templates/{code}/ → /t/{code}/（模板文件已由 R2 切到 GitHub 反代）
 *   - files 列表按仓库实际文件扫描，不再写死 ['index.html']
 */
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const REPO_DIR = '.workbuddy/gh-repo'
const TPL_DIR = join(REPO_DIR, 'templates')

const seedSql = readFileSync('migrations/0002_seed_templates.sql', 'utf-8')
const rulesSql = readFileSync('migrations/0003_template_rules.sql', 'utf-8')

// 0002：一行一条模板记录
const rowRe =
  /\(\s*'([^']+)',\s*'([^']+)',\s*'([^']+)',\s*'([^']+)',\s*'([^']*)',\s*'([^']*)',\s*'([^']+)',\s*'(\{.*?\})',\s*'(\[.*?\])',\s*'(\[.*?\])',\s*(\d+),\s*'(\w+)'/g

// 0003：UPDATE templates SET rules_md = '...' WHERE code = 'xxx'
const rulesRe = /UPDATE templates SET rules_md = '([\s\S]*?)'\s*\nWHERE code = '([^']+)'/g

const rulesByCode = new Map()
let rm
while ((rm = rulesRe.exec(rulesSql))) {
  const [, rulesMd, code] = rm
  rulesByCode.set(code, rulesMd)
}

/** 递归列出模板目录下的相对文件路径 */
function listFiles(dir, prefix = '') {
  const out = []
  if (!existsSync(dir)) return out
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out.push(...listFiles(full, `${prefix}${name}/`))
    else out.push(`${prefix}${name}`)
  }
  return out
}

const rows = []
let m
while ((m = rowRe.exec(seedSql))) {
  const [, code, name, mode, category, description, , entryPath, manifestJson, subjects, grades, isOfficial] = m
  const manifest = JSON.parse(manifestJson)
  const rulesMd = (rulesByCode.get(code) ?? '').replaceAll(`/templates/${code}/`, `/t/${code}/`)
  rows.push({
    code,
    name,
    mode,
    category,
    description,
    rulesMd,
    entryPath: entryPath.replace(/^\/templates\/[^/]+\//, ''), // /templates/x/index.html → index.html
    allowedSubjects: JSON.parse(subjects),
    allowedGrades: JSON.parse(grades),
    questionTypes: manifest.question_types ?? [],
    dataKey: manifest.data ?? 'questions',
    version: '1.0.0',
    isOfficial: !!Number(isOfficial),
    author: null,
    files: listFiles(join(TPL_DIR, code)),
  })
}

if (rows.length !== 6) {
  console.error('解析到的模板数不是 6：', rows.length)
  process.exit(1)
}
if (!/[\u4e00-\u9fa5]/.test(rows[0].name)) {
  console.error('解析结果中文异常：', rows[0].name)
  process.exit(1)
}
const noRules = rows.filter((r) => !r.rulesMd.includes('怎么玩'))
if (noRules.length) {
  console.error('以下模板缺少 rules_md 四节：', noRules.map((r) => r.code).join(', '))
  process.exit(1)
}

const index = { schemaVersion: 1, source: 'knowledge-platform', templates: rows }
writeFileSync(join(TPL_DIR, 'index.json'), JSON.stringify(index, null, 2), 'utf-8')
console.log(
  '已重新生成 index.json：',
  rows.map((r) => `${r.code}=${r.name}(${r.rulesMd.length}字/${r.files.length}文件)`).join(' / '),
)
