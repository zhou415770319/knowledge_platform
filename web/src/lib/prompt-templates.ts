/**
 * AI 提示词导入模板库（T034）
 * - 内置数学 / 语文 / 通用三套提炼提示词
 * - 占位符随学科、年级、教材版本联动替换
 * - 输出固定 JSON schema，粘贴回平台后可直接导入
 */

export type PromptVar = 'subject' | 'grade' | 'textbook'

export type PromptTemplate = {
  key: string
  name: string
  /** 适用学科 code；'*' = 通用 */
  subject: string
  description: string
  schemaHint: string
  /** 模板正文，含 {{subject}} {{grade}} {{textbook}} 占位符 */
  body: string
}

const OUTPUT_SPEC = `## 输出格式（严格遵守）

只输出一个 JSON 数组，不要输出任何解释文字、markdown 代码块标记。每个元素：

\`\`\`json
[
  {
    "name": "知识点名称（≤30字）",
    "parentPath": "挂载路径，用 / 分隔，如 三年级上册/第二单元；不确定留空",
    "summary": "知识点总结：核心概念、关键公式或方法、易错点、学习提示，用换行分段",
    "examples": [
      { "q": "练习示例题干", "a": "示例答案" }
    ]
  }
]
\`\`\`

要求：
- examples 0~5 条；没有可靠内容就留空数组，不要编造；
- summary 必须基于教材原文归纳，禁止虚构公式；
- name 必须与教材章节标题一致，不要自创名词。`

export const PROMPT_TEMPLATES: PromptTemplate[] = [
  {
    key: 'math',
    name: '数学教材提炼',
    subject: 'math',
    description: '按章节提炼数学知识点：概念、公式、易错点、配套练习',
    schemaHint: 'name / parentPath / summary / examples[]',
    body: `你是一名资深小学数学教研员。请从用户提供的教材内容（PDF/文字）中提炼知识点清单。

任务：
1. 识别教材目录结构与章节层级（单元 → 小节 → 知识点）；
2. 对每个知识点提炼：核心概念、关键公式或法则、学生常见易错点、1~2 道典型练习（含答案）；
3. 学科：{{subject}}；年级：{{grade}}；教材：{{textbook}}。
4. parentPath 按「册 / 单元」组织，例如「三年级上册/第二单元 万以内的加法和减法」。

${OUTPUT_SPEC}`,
  },
  {
    key: 'chinese',
    name: '语文教材提炼',
    subject: 'chinese',
    description: '按单元/课文提炼语文知识点：字词、文体要点、积累与练习',
    schemaHint: 'name / parentPath / summary / examples[]',
    body: `你是一名资深语文教研员。请从用户提供的教材内容（PDF/文字）中提炼知识点清单。

任务：
1. 按单元组织知识点，每个单元可拆出：字词积累、课文理解、文体知识、口语与写作要点；
2. 对每个知识点提炼：内容概述、学习方法与易错点、1~2 道练习（含参考答案，如组词、默写、阅读问答）；
3. 学科：{{subject}}；年级：{{grade}}；教材：{{textbook}}。
4. parentPath 按「册 / 单元」组织，例如「四年级下册/第三单元」。

${OUTPUT_SPEC}`,
  },
  {
    key: 'general',
    name: '通用提炼',
    subject: '*',
    description: '任意学科通用：章节 → 知识点 → 总结 + 练习示例',
    schemaHint: 'name / parentPath / summary / examples[]',
    body: `你是一名经验丰富的学科教研员。请从用户提供的教材或讲义内容中提炼知识点清单。

任务：
1. 识别内容的知识结构与层级（册 / 单元 / 知识点）；
2. 对每个知识点提炼：概念说明、要点或公式、易错点、1~2 道练习示例（含答案）；
3. 学科：{{subject}}；年级：{{grade}}；教材：{{textbook}}。

${OUTPUT_SPEC}`,
  },
]

/** 按变量替换占位符 */
export function renderPrompt(template: PromptTemplate, vars: { subject: string; grade: string; textbook?: string }): string {
  return template.body
    .replaceAll('{{subject}}', vars.subject || '不限')
    .replaceAll('{{grade}}', vars.grade || '不限')
    .replaceAll('{{textbook}}', vars.textbook?.trim() || '未指定（按通用课标处理）')
}

/** 按当前学科挑选默认模板：学科专用 > 通用 */
export function pickTemplate(subjectCode: string): PromptTemplate {
  const exact = PROMPT_TEMPLATES.find((t) => t.subject === subjectCode)
  return exact ?? PROMPT_TEMPLATES.find((t) => t.subject === '*')!
}

/** ChinaTextbook 教材下载入口（PDF 教材仓库） */
export const CHINATEXTBOOK_URL = 'https://github.com/TapXWorld/ChinaTextbook'
