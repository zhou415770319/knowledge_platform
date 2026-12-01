/**
 * 试卷文档生成：共用试卷数据 → Word（OOXML zip）与打印 HTML（另存 PDF）
 * 用 fflate 的 zipSync/strToU8 生成 .docx，不引入重量级依赖；中文一律 UTF-8 编码。
 */
import { zipSync, strToU8 } from 'fflate'
import type { PaperQuestion } from './paper-data'

const TYPE_LABEL: Record<string, string> = {
  single: '单选题', multi: '多选题', judge: '判断题', fill: '填空题',
  matching: '配对题', word_order: '排序题',
}

function esc(s: string): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;',
  })[c]!)
}

/** 题干段落 */
function para(text: string, opts: { bold?: boolean; size?: number; spaceAfter?: number; style?: string } = {}): string {
  const rpr = [
    opts.bold ? '<w:b/>' : '',
    opts.size ? `<w:sz w:val="${opts.size * 2}"/>` : '',
  ].join('')
  const ppr = [
    opts.style ? `<w:pStyle w:val="${opts.style}"/>` : '',
    opts.spaceAfter !== undefined ? `<w:spacing w:after="${opts.spaceAfter}"/>` : '',
  ].join('')
  return `<w:p>${ppr ? `<w:pPr>${ppr}</w:pPr>` : ''}<w:r>${rpr ? `<w:rPr>${rpr}</w:rPr>` : ''}<w:t xml:space="preserve">${esc(text)}</w:t></w:r></w:p>`
}

function pageBreak(): string {
  return '<w:p><w:r><w:br w:type="page"/></w:r></w:p>'
}

function questionBlock(q: PaperQuestion, withAnswer: boolean): string {
  const out: string[] = []
  out.push(para(`${q.no}. [${TYPE_LABEL[q.type] ?? q.type}] ${q.stem}`, { bold: true, size: 11, spaceAfter: 60 }))
  for (const o of q.options) {
    out.push(para(`    ${o.key}. ${o.text}`, { spaceAfter: 30 }))
  }
  if (q.type === 'judge' && !q.options.length) out.push(para('    □ 正确    □ 错误', { spaceAfter: 30 }))
  if (q.type === 'fill' && !q.options.length) out.push(para('    答：________________', { spaceAfter: 30 }))
  if (withAnswer) {
    out.push(para(`    答案：${q.answer}`, { bold: true, spaceAfter: 20 }))
    if (q.analysis) out.push(para(`    解析：${q.analysis}`, { spaceAfter: 40 }))
  }
  out.push(para('', { spaceAfter: 120 }))
  return out.join('')
}

export type PaperMeta = { title: string; subtitle: string; count: number; actualCount: number; generatedAt: string }

/** 生成 Word 试卷（题目卷 + 答案卷分页），返回 docx 字节 */
export function buildPaperDocx(meta: PaperMeta, questions: PaperQuestion[]): Uint8Array {
  const body: string[] = []
  body.push(para(meta.title, { bold: true, size: 18, spaceAfter: 120 }))
  body.push(para(meta.subtitle, { size: 10, spaceAfter: 200 }))
  body.push(para(`共 ${questions.length} 题`, { spaceAfter: 200 }))
  for (const q of questions) body.push(questionBlock(q, false))

  body.push(pageBreak())
  body.push(para('参考答案与解析', { bold: true, size: 16, spaceAfter: 200 }))
  for (const q of questions) {
    body.push(para(`${q.no}. ${q.answer}`, { bold: true, spaceAfter: 20 }))
    if (q.analysis) body.push(para(`    解析：${q.analysis}`, { spaceAfter: 80 }))
  }

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body.join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`

  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`

  const docRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`

  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:eastAsia="宋体" w:hAnsi="Calibri"/><w:sz w:val="21"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>`

  return zipSync({
    '[Content_Types].xml': strToU8(contentTypes),
    '_rels/.rels': strToU8(rootRels),
    'word/document.xml': strToU8(documentXml),
    'word/_rels/document.xml.rels': strToU8(docRels),
    'word/styles.xml': strToU8(styles),
  })
}

/** 生成打印友好 HTML（浏览器另存 PDF：中文零依赖、文字可选） */
export function buildPaperHtml(meta: PaperMeta, questions: PaperQuestion[]): string {
  const qHtml = questions.map((q) => {
    const opts = q.options.length
      ? q.options.map((o) => `<div class="opt">${esc(o.key)}. ${esc(o.text)}</div>`).join('')
      : q.type === 'judge' ? '<div class="opt">□ 正确　　□ 错误</div>'
      : '<div class="opt">答：________________</div>'
    return `<div class="q"><div class="stem">${q.no}. <b>[${TYPE_LABEL[q.type] ?? q.type}]</b> ${esc(q.stem)}</div>${opts}</div>`
  }).join('')

  const ansHtml = questions.map((q) =>
    `<div class="ans"><b>${q.no}. ${esc(q.answer)}</b>${q.analysis ? `<div class="analysis">解析：${esc(q.analysis)}</div>` : ''}</div>`,
  ).join('')

  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${esc(meta.title)}</title>
<style>
@page { size: A4; margin: 18mm 16mm; }
body { font-family: "宋体", SimSun, serif; color: #111; font-size: 12pt; line-height: 1.7; margin: 0; }
h1 { text-align: center; font-size: 20pt; font-family: "黑体", SimHei, sans-serif; margin: 0 0 6pt; }
.sub { text-align: center; color: #555; font-size: 10pt; margin-bottom: 14pt; }
.q { margin: 0 0 12pt; break-inside: avoid; page-break-inside: avoid; }
.stem { margin-bottom: 3pt; }
.opt { padding-left: 2em; }
.answers { page-break-before: always; break-before: page; }
.answers h2 { font-family: "黑体", SimHei, sans-serif; font-size: 15pt; margin: 0 0 10pt; }
.ans { margin-bottom: 6pt; }
.analysis { color: #555; font-size: 10pt; padding-left: 1.5em; }
.toolbar { position: fixed; top: 10px; right: 10px; }
.toolbar button { padding: 8px 16px; font-size: 14px; cursor: pointer; }
@media print { .toolbar { display: none; } }
</style></head><body>
<div class="toolbar"><button onclick="window.print()">打印 / 另存为 PDF</button></div>
<h1>${esc(meta.title)}</h1><div class="sub">${esc(meta.subtitle)}　·　共 ${questions.length} 题　·　生成于 ${esc(meta.generatedAt)}</div>
${qHtml}
<div class="answers"><h2>参考答案与解析</h2>${ansHtml}</div>
</body></html>`
}
