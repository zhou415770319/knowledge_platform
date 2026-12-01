/**
 * 试卷导出：POST /api/export/paper
 * - 登录用户按会员档位限制题量：普通 10/20，会员 10/20/50/100
 * - format=docx 返回 .docx 二进制；format=print 返回打印 HTML（另存 PDF）
 * - 实时查库判定会员，管理员恒为会员
 */
import { Hono } from 'hono'
import type { AppEnv } from '../types'
import { requireAuth } from '../middleware/auth'
import { ok } from '../lib/response'
import { AppError } from '../lib/errors'
import { isMember as calcMember, EXPORT_LIMITS } from '../lib/membership'
import { pickPaperQuestions } from '../services/paper-data'
import { buildPaperDocx, buildPaperHtml } from '../services/paper-docx'

export const exportRoute = new Hono<AppEnv>()
exportRoute.use('*', requireAuth)

exportRoute.post('/paper', async (c) => {
  const user = c.get('user')!
  const body = (await c.req.json().catch(() => null)) as null | {
    bankId?: number
    includeSubs?: boolean
    difficulty?: number
    count?: number
    format?: 'docx' | 'print'
    title?: string
  }

  const bankId = Number(body?.bankId)
  const count = Number(body?.count)
  const format = body?.format === 'docx' ? 'docx' : body?.format === 'print' ? 'print' : null
  if (!Number.isInteger(bankId) || bankId <= 0) throw new AppError('VALIDATION_ERROR', '请选择题库')
  if (!format) throw new AppError('VALIDATION_ERROR', '导出格式只能是 docx 或 print')

  // 实时查会员（不信任 7 天 token 快照）
  const row = await c.env.DB.prepare('SELECT role, member_level, member_until FROM users WHERE id = ?1')
    .bind(user.id)
    .first<{ role: string; member_level: string | null; member_until: string | null }>()
  const member = calcMember(row)
  const allowed = (member ? EXPORT_LIMITS.member : EXPORT_LIMITS.free) as readonly number[]
  if (!Number.isInteger(count) || !allowed.includes(count)) {
    throw new AppError(
      'FORBIDDEN',
      member ? '导出题量只能是 10 / 20 / 50 / 100' : '普通用户最多导出 20 题，50/100 题需要会员',
      { allowed, isMember: member },
    )
  }

  const bank = await c.env.DB.prepare(
    `SELECT id, name, subject_code, grade_code FROM question_banks WHERE id = ? AND status = 'active'`,
  ).bind(bankId).first<{ id: number; name: string; subject_code: string; grade_code: string }>()
  if (!bank) throw new AppError('NOT_FOUND', '题库不存在或已删除')

  const questions = await pickPaperQuestions(c.env, {
    bankId,
    includeSubs: body?.includeSubs !== false,
    difficulty: Number(body?.difficulty ?? 0),
    count,
  })

  const now = new Date()
  const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  const title = (body?.title ?? '').trim().slice(0, 60) || `${bank.name} · 练习卷`
  const meta = {
    title,
    subtitle: `${bank.name}${body?.includeSubs !== false ? '（含子题库）' : ''}`,
    count,
    actualCount: questions.length,
    generatedAt: stamp,
  }

  const fileName = `${bank.name.replace(/[\\/:*?"<>|]/g, '_')}-${stamp}`

  if (format === 'docx') {
    const bytes = buildPaperDocx(meta, questions)
    return new Response(bytes as BodyInit, {
      headers: {
        'content-type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}.docx`,
        'content-length': String(bytes.byteLength),
        'x-paper-count': String(questions.length),
        'x-paper-member': member ? '1' : '0',
        'cache-control': 'no-store',
      },
    })
  }

  // print：返回 HTML 字符串，前端新窗口打开后调用 window.print()
  return ok(c, {
    html: buildPaperHtml(meta, questions),
    fileName,
    count: questions.length,
  })
})
