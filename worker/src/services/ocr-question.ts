/**
 * 试卷识别服务（题库制 P4）：拍照/PDF 图片 → 多模态 AI 结构化抽题 → 草稿（不落库）
 * 前提：AI 配置为多模态模型（qwen-vl-* / gpt-4o / glm-4v 等）
 * 图片以 data URL 直传 AI，不落 R2、不持久化存储。
 */
import type { Env } from '../types'
import { callChat, resolveProvider, type ContentPart } from '../lib/ai'
import { parseAiQuestions } from './ai-question'
import { postProcessCandidates, type DraftQuestion } from './ai-question'

export const OCR_MAX_IMAGES = 10
export const OCR_MAX_IMAGE_BYTES = 4 * 1024 * 1024 // 单图 data URL 上限（base64 后）

export type OcrDraft = DraftQuestion & { topic: string }

function buildOcrMessages(images: string[], subject?: string, grade?: string) {
  const subjectLine = subject ? `学科：${subject}${grade ? `（${grade.replace(/^g/, '年级')}）` : ''}\n` : ''
  const userContent: ContentPart[] = [
    {
      type: 'text',
      text: `请从下面 ${images.length} 张试卷图片中识别出所有完整题目并转为可练习的题目。
${subjectLine}要求：
1. 只输出题干完整、能独立作答的题目；被截断、印刷不清无法辨认的题跳过；
2. 选择题给出 4 个选项（不足 4 个按实际数量），answer 填选项 key；判断题 answer 填 true/false；填空题 answer 填参考答案；
3. 每题写解析（识别不出解析时根据学科知识补写）；
4. 每题标一个 topic 字段：该题考查的知识点短语（如"一元一次方程"、"比喻修辞"），不超过 20 字；
5. 选择题题型用 single（多选用 multi），判断题 judge，填空题 fill；
6. difficulty 按 1易/2中/3难 估计；confidence 为 0–1 的识别把握（字迹不清、答案靠推测时给低分）。

输出格式：JSON 数组，每个元素：
{"type":"single","topic":"知识点短语","stem":"题干","options":[{"key":"A","text":"..."},{"key":"B","text":"..."},{"key":"C","text":"..."},{"key":"D","text":"..."}],"answer":"B","analysis":"解析","difficulty":2,"confidence":0.8}
（判断/填空题没有 options 字段）`,
    },
    ...images.map((url) => ({ type: 'image_url' as const, image_url: { url } })),
  ]
  return [
    {
      role: 'system' as const,
      content:
        '你是试卷数字化专家。从图片中逐题识别试卷内容，输出结构化 JSON。只输出 JSON 数组，不要任何解释或 markdown 代码块标记。',
    },
    { role: 'user' as const, content: userContent },
  ]
}

/**
 * 从试卷图片识别题目草稿（不落库）。
 * images：data URL 数组（image/jpeg 或 image/png）
 */
export async function extractQuestionsFromImages(
  env: Env,
  images: string[],
  opts: { bankId: number; subject?: string; grade?: string },
): Promise<{ drafts: OcrDraft[]; rejected: { stem: string; reason: string }[]; rawCount: number }> {
  const provider = await resolveProvider(env, 'ocr-extract')
  const result = await callChat(env, provider, buildOcrMessages(images, opts.subject, opts.grade), {
    scene: 'ocr-extract',
    temperature: 0.2, // 识别任务求稳
    maxTokens: 4000,
    timeoutMs: 60_000, // 多模态识别较慢
  })

  const candidates = parseAiQuestions(result.content)
  const { drafts, rejected } = await postProcessCandidates(env, opts.bankId, undefined, candidates)
  return {
    drafts: drafts.map((d) => ({ ...d, topic: (d as { topic?: string }).topic ?? '' })),
    rejected,
    rawCount: candidates.length,
  }
}
