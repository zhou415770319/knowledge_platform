import type { AppEnv } from '../types'

/** 字典 code → 展示标签（找不到原样返回）；导入/投稿挂载树节点用标签命名 */
export async function resolveDictLabel(env: AppEnv['Bindings'], type: string, code: string): Promise<string> {
  if (!code) return code
  const row = await env.DB.prepare(`SELECT label FROM dict_items WHERE type = ? AND code = ? LIMIT 1`).bind(type, code).first<{ label: string }>()
  return row?.label ?? code
}
