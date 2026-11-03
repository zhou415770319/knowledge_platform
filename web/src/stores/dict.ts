import { defineStore } from 'pinia'
import { api } from '../lib/api'

export type DictItem = {
  id: number
  type: string
  code: string
  label: string
  sort: number
  enabled: boolean
  meta: Record<string, unknown>
}

const CACHE_KEY_PREFIX = 'kp_dict_'

/** 字典缓存：带版本（宪法 P8），版本一致不重新拉取 */
export const useDictStore = defineStore('dict', {
  state: () => ({
    version: '',
    items: [] as DictItem[],
    loading: false,
  }),
  getters: {
    subjects: (s) => s.items.filter((i) => i.type === 'subject' && i.enabled),
    grades: (s) => s.items.filter((i) => i.type === 'grade' && i.enabled),
    modes: (s) => s.items.filter((i) => i.type === 'mode' && i.enabled),
    gameTypes: (s) => s.items.filter((i) => i.type === 'game_type' && i.enabled),
    difficulties: (s) => s.items.filter((i) => i.type === 'difficulty' && i.enabled),
    labelOf() {
      return (type: string, code: string) =>
        this.items.find((i) => i.type === type && i.code === code)?.label ?? code
    },
  },
  actions: {
    async load(force = false) {
      if (this.loading) return
      if (!force) {
        const raw = localStorage.getItem(CACHE_KEY_PREFIX + 'current')
        if (raw) {
          try {
            const cached = JSON.parse(raw) as { version: string; items: DictItem[] }
            this.version = cached.version
            this.items = cached.items
          } catch {
            localStorage.removeItem(CACHE_KEY_PREFIX + 'current')
          }
        }
      }
      this.loading = true
      try {
        const data = await api.get<{ version: string; items: DictItem[] }>('/api/dict')
        // 版本一致且本地有数据 → 不覆盖（省一次渲染抖动）
        if (!force && data.version === this.version && this.items.length) return
        this.version = data.version
        this.items = data.items
        localStorage.setItem(CACHE_KEY_PREFIX + 'current', JSON.stringify(data))
      } finally {
        this.loading = false
      }
    },
  },
})
