/**
 * 题库补题服务（T044）
 * 规则（功能分析 §5.6）：
 * - 知识点题库达到 50 题后停止自动补题（人工新建不受限）
 * - 补题数量 = 需求，补后总数不超过 50
 * - 生成的新题与库内查重不重复（ai-question 内已处理）
 */
import type { Env } from '../types'
import { generateQuestions } from './ai-question'

export const KP_BANK_CAP = 50

export type EnsureSupplyResult = {
  bankTotal: number
  capped: boolean // 达到 50 上限，自动补题关闭
  generated: number
  available: number // 补后可用量（use_count<3 且未打回）
}

export async function bankTotal(env: Env, kpId: number): Promise<number> {
  const row = await env.DB.prepare(`SELECT COUNT(*) AS n FROM questions WHERE kp_id = ?`).bind(kpId).first<{ n: number }>()
  return row?.n ?? 0
}

export async function availableCount(env: Env, kpId: number): Promise<number> {
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM questions WHERE kp_id = ? AND use_count < 3 AND (quality_flag IS NULL OR quality_flag = '')`,
  )
    .bind(kpId)
    .first<{ n: number }>()
  return row?.n ?? 0
}

/**
 * 确保知识点题量够本局使用：不足且未达上限时调 AI 补题。
 * kpInfo: { subject, grade, name, summary }
 */
export async function ensureSupply(
  env: Env,
  kpId: number,
  need: number,
  difficulty: number,
  kpInfo: { subject: string; grade: string; name: string; summary?: string },
  opts: { avoidHashes?: string[]; maxPerCall?: number } = {},
): Promise<EnsureSupplyResult> {
  const total = await bankTotal(env, kpId)
  if (total >= KP_BANK_CAP) {
    return { bankTotal: total, capped: true, generated: 0, available: await availableCount(env, kpId) }
  }

  const quota = KP_BANK_CAP - total
  const toGenerate = Math.max(0, Math.min(need, quota, opts.maxPerCall ?? 10))
  if (toGenerate === 0) {
    return { bankTotal: total, capped: false, generated: 0, available: await availableCount(env, kpId) }
  }

  const gen = await generateQuestions(env, {
    kpId,
    subject: kpInfo.subject,
    grade: kpInfo.grade,
    kpName: kpInfo.name,
    kpSummary: kpInfo.summary,
    difficulty,
    count: toGenerate,
    avoidHashes: opts.avoidHashes,
  })

  const newTotal = await bankTotal(env, kpId)
  return { bankTotal: newTotal, capped: newTotal >= KP_BANK_CAP, generated: gen.generated, available: await availableCount(env, kpId) }
}
