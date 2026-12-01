/** 会员判定：管理员恒为会员；member 档位且未过期才算会员 */

export type MemberRow = {
  role?: string
  member_level?: string | null
  member_until?: string | null
}

export function isMember(row: MemberRow | null | undefined): boolean {
  if (!row) return false
  if (row.role === 'admin') return true
  if (row.member_level !== 'member') return false
  if (!row.member_until) return true
  return new Date(row.member_until).getTime() > Date.now()
}

/** 导出试卷允许的题量档位：普通 10/20，会员 10/20/50/100 */
export const EXPORT_LIMITS = {
  free: [10, 20],
  member: [10, 20, 50, 100],
} as const

export function assertExportCount(count: number, member: boolean): void {
  const allowed = (member ? EXPORT_LIMITS.member : EXPORT_LIMITS.free) as readonly number[]
  if (!allowed.includes(count)) {
    throw new Error(member ? '导出题量只能是 10 / 20 / 50 / 100' : '普通用户最多导出 20 题，50/100 题需要会员')
  }
}
