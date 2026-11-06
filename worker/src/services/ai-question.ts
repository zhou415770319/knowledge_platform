/**
 * AI 出题服务（T041）
 * 学科专用提示词 → 要求输出 confidence → 逐条结构校验 + 查重（库内 & 同批次）
 * → 通过入库（source=ai，confidence<0.7 打 quality_flag=review）→ 逐条返回结果（含失败原因）
 */
import type { Env } from '../types'
import { callChat, resolveProvider } from '../lib/ai'
import { stemHash } from '../lib/hash'
import { validateQuestion, findDuplicates, type QuestionInput } from '../lib/question-validate'

export type AiGenParams = {
  kpId: number
  subject: string
  grade: string
  kpName: string
  kpSummary?: string
  difficulty: number // 1|2|3
  count: number // 1–10
  /** 额外要避开的题干 hash（如本局已抽过的题） */
  avoidHashes?: string[]
  /** 题型限定（题库制：模板对题型有要求时传入，如 ['fill']） */
  allowedTypes?: string[]
}

export type AiGenItemResult = {
  stem: string
  ok: boolean
  reason?: string
  id?: number
  confidence?: number
  flagged?: boolean // quality_flag=review
}

export type AiGenResult = {
  requested: number
  generated: number
  rejected: number
  items: AiGenItemResult[]
}

const DIFF_LABEL: Record<number, string> = { 1: '容易', 2: '中等', 3: '较难' }

const SUBJECT_PROMPTS: Record<string, string> = {
  math: '你是小学数学命题专家。题目要考查对知识点的真实理解，计算量适中，选项干扰项要有典型性（对应学生常见错误），解析写清推导步骤。',
  chinese: '你是小学语文命题专家。题目围绕字词、句子、阅读理解与文学常识，语言规范，选项干扰项设置要符合该年段学生易混淆点，解析给出知识点归纳。',
  english: 'You are an expert primary-school English test writer in China. Questions should test vocabulary, grammar and usage appropriate for Chinese primary students. Keep stems simple; write analysis in Chinese.',
  general: '你是资深学科命题专家。题目紧扣知识点，难度适配学段，干扰项合理，解析说清考点。',
}

function buildMessages(p: Pick<AiGenParams, 'subject' | 'grade' | 'kpName' | 'kpSummary' | 'difficulty' | 'count' | 'allowedTypes'>): { role: 'system' | 'user'; content: string }[] {
  const subjectPrompt = SUBJECT_PROMPTS[p.subject] ?? SUBJECT_PROMPTS.general
  const gradeLabel = p.grade.replace(/^g/, '年级')
  const TYPE_LABEL: Record<string, string> = { single: '单选(single)', multi: '多选(multi)', judge: '判断(judge)', fill: '填空(fill)' }
  const typeLine = p.allowedTypes?.length
    ? `题型限定：只能生成 ${p.allowedTypes.map((t) => TYPE_LABEL[t] ?? t).join('、')} 这几种题型，type 字段必须完全匹配。\n`
    : ''
  return [
    { role: 'system', content: `${subjectPrompt} 只输出 JSON，不要输出任何解释或 markdown 代码块标记。` },
    {
      role: 'user',
      content: `请针对以下知识点出 ${p.count} 道题，难度：${DIFF_LABEL[p.difficulty] ?? '中等'}。

知识点：${p.kpName}
学科：${p.subject}（${gradeLabel}）
${p.kpSummary ? `知识点摘要：\n${p.kpSummary.slice(0, 600)}\n` : ''}${typeLine}
要求：
1. 题型以单选（single）为主，可少量判断（judge）；题目彼此不重复、不相似；
2. 选项 key 用 A/B/C/D，answer 填选项 key（判断题 answer 填 true/false）；
3. 每题必须有解析（说清为什么、易错点在哪）；
4. 每题输出 confidence（0–1 小数）表示你对题目正确性的把握，不确定就如实给低分。

输出格式：JSON 数组，每个元素：
{"type":"single","stem":"题干","options":[{"key":"A","text":"..."},{"key":"B","text":"..."},{"key":"C","text":"..."},{"key":"D","text":"..."}],"answer":"B","analysis":"解析","difficulty":${p.difficulty},"confidence":0.85}`,
    },
  ]
}

export function parseAiQuestions(content: string): (QuestionInput & { topic?: string })[] {
  const raw = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '')
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    // 容错：截取第一个 [ 到最后一个 ]
    const s = raw.indexOf('[')
    const e = raw.lastIndexOf(']')
    if (s >= 0 && e > s) {
      try {
        parsed = JSON.parse(raw.slice(s, e + 1))
      } catch {
        return []
      }
    } else return []
  }
  if (!Array.isArray(parsed)) return []
  return parsed.map((item) => {
    const o = (item ?? {}) as Record<string, unknown>
    const options = Array.isArray(o.options)
      ? o.options.map((op, i) => {
          if (typeof op === 'string') return { key: String.fromCharCode(65 + i), text: op }
          const opo = (op ?? {}) as Record<string, unknown>
          return { key: String(opo.key ?? String.fromCharCode(65 + i)), text: String(opo.text ?? '') }
        })
      : []
    return {
      type: String(o.type ?? 'single'),
      stem: String(o.stem ?? ''),
      options,
      answer: String(o.answer ?? ''),
      analysis: String(o.analysis ?? o.explanation ?? ''),
      difficulty: Number(o.difficulty ?? 2),
      confidence: Number(o.confidence ?? 0.5),
      topic: typeof o.topic === 'string' ? o.topic.slice(0, 40) : undefined,
    }
  })
}

export async function generateQuestions(env: Env, p: AiGenParams): Promise<AiGenResult> {
  const { drafts, rejected } = await generateDraftsForKp(env, p)
  const items: AiGenItemResult[] = []
  const now = new Date().toISOString()

  for (const d of drafts) {
    const confidence = d.confidence
    const flagged = confidence < 0.7
    const res = await env.DB.prepare(
      `INSERT INTO questions (kp_id, type, stem, stem_hash, options_json, answer, analysis, difficulty, source, use_count, quality_flag, confidence, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ai', 0, ?, ?, ?)`,
    )
      .bind(
        p.kpId,
        d.type,
        d.stem.trim(),
        stemHash(d.stem),
        JSON.stringify(d.options ?? []),
        (d.answer ?? '').trim(),
        (d.analysis ?? '').trim(),
        Math.min(3, Math.max(1, Math.round(d.difficulty))),
        flagged ? 'review' : null,
        confidence,
        now,
      )
      .run()
    items.push({ stem: d.stem, ok: true, id: res.meta.last_row_id, confidence, flagged })
  }
  items.push(...rejected)

  return {
    requested: p.count,
    generated: items.filter((i) => i.ok).length,
    rejected: items.filter((i) => !i.ok).length,
    items,
  }
}

/* ------------------------------ 草稿生成（题库制 P3/P4 共用） ------------------------------ */

export type DraftQuestion = QuestionInput & { confidence: number; topic?: string }

export type DraftGenResult = {
  /** 校验通过、与题库/批次不重复的候选题（未落库） */
  drafts: DraftQuestion[]
  /** 被淘汰的题与原因 */
  rejected: { stem: string; ok: false; reason: string }[]
}

/**
 * 为单个知识点生成题目草稿（不写库）：
 * AI 调用 → 结构解析 → 题库查重（按 bankId 或 kpId）+ 批次去重 → 结构校验
 */
export async function generateDraftsForKp(
  env: Env,
  p: Omit<AiGenParams, 'kpId'> & { kpId?: number; bankId?: number },
): Promise<DraftGenResult> {
  const provider = await resolveProvider(env, 'question-gen')
  const result = await callChat(env, provider, buildMessages(p), {
    scene: 'question-gen',
    temperature: 0.8,
    maxTokens: 3000,
  })

  const candidates = parseAiQuestions(result.content).slice(0, p.count)
  return postProcessCandidates(env, p.bankId, p.kpId, candidates, p.avoidHashes ?? [])
}

/**
 * 候选题后处理（生成/识别共用）：
 * 题库内查重（bankId 优先，否则 kpId）→ 批次去重 → 结构校验 → 附 confidence
 */
export async function postProcessCandidates(
  env: Env,
  bankId: number | undefined,
  kpId: number | undefined,
  candidates: QuestionInput[],
  avoidHashes: string[] = [],
): Promise<DraftGenResult> {
  const drafts: DraftQuestion[] = []
  const rejected: DraftGenResult['rejected'] = []

  const hashes = candidates.filter((q) => q.stem.trim()).map((q) => stemHash(q.stem))
  const dupIds = new Set<string>()
  if (hashes.length) {
    if (bankId) {
      for (let i = 0; i < hashes.length; i += 50) {
        const chunk = [...new Set(hashes)].slice(i, i + 50)
        if (!chunk.length) continue
        const marks = Array.from({ length: chunk.length }, () => '?').join(',')
        const { results } = await env.DB.prepare(
          `SELECT stem_hash FROM questions WHERE bank_id = ? AND stem_hash IN (${marks})`,
        )
          .bind(bankId, ...chunk)
          .all<{ stem_hash: string }>()
        for (const r of results ?? []) dupIds.add(r.stem_hash)
      }
    } else if (kpId) {
      const dupMap = await findDuplicates(env, kpId, hashes)
      for (const id of dupMap.keys()) dupIds.add(id)
    }
  }
  const batchSeen = new Set<string>(avoidHashes)

  for (const q of candidates) {
    const stem = q.stem.trim()
    if (!stem) {
      rejected.push({ stem: '', ok: false, reason: '题干为空' })
      continue
    }
    const hash = stemHash(stem)
    if (dupIds.has(hash)) {
      rejected.push({ stem, ok: false, reason: '与题库已有题目重复，已丢弃' })
      continue
    }
    if (batchSeen.has(hash)) {
      rejected.push({ stem, ok: false, reason: '与本批次其他题目重复，已丢弃' })
      continue
    }
    const v = validateQuestion(q)
    if (!v.ok) {
      rejected.push({ stem, ok: false, reason: v.reason })
      continue
    }
    batchSeen.add(hash)
    drafts.push({ ...q, stem, confidence: Number.isFinite(q.confidence) ? q.confidence! : 0.5 })
  }

  return { drafts, rejected }
}
