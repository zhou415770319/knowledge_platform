import { defineStore } from 'pinia'
import { api } from '../lib/api'

/**
 * 知识点树缓存（T029，宪法 P8）：
 * - 服务端维护 kp_version，任何写操作递增
 * - localStorage 按 kp_version 缓存「已展开节点的 children」
 * - 版本一致 → 直接读本地；版本变化 → 全部失效重新拉取
 */
export type KpTreeNode = {
  id: number
  name: string
  level: number
  subject: string
  grade: string
  source: string
  childCount: number
  questionCount: number
  hasChildren: boolean
}

export type SearchHit = {
  id: number
  name: string
  level: number
  subject: string
  grade: string
  ancestorIds: number[]
}

const CACHE_KEY = 'kp_tree_cache'

type CachedPayload = {
  version: string
  children: Record<string, KpTreeNode[]> // key = parentId 或 'root'
  savedAt: number
}

export const useKnowledgeStore = defineStore('knowledge', {
  state: () => ({
    version: '',
    childrenCache: {} as Record<string, KpTreeNode[]>,
    loadingKeys: new Set<string>(),
  }),
  actions: {
    /* ---------- 本地缓存 ---------- */
    hydrate() {
      try {
        const raw = localStorage.getItem(CACHE_KEY)
        if (!raw) return
        const cached = JSON.parse(raw) as CachedPayload
        if (cached.version === this.version) {
          this.childrenCache = cached.children
        } else {
          localStorage.removeItem(CACHE_KEY)
        }
      } catch {
        localStorage.removeItem(CACHE_KEY)
      }
    },
    persist() {
      try {
        const payload: CachedPayload = { version: this.version, children: this.childrenCache, savedAt: Date.now() }
        localStorage.setItem(CACHE_KEY, JSON.stringify(payload))
      } catch {
        /* 存储满时静默失败，缓存只是加速手段 */
      }
    },

    /* ---------- 拉取 ---------- */
    async loadChildren(parentKey: string, force = false): Promise<KpTreeNode[]> {
      if (!force && this.childrenCache[parentKey]) return this.childrenCache[parentKey]
      if (this.loadingKeys.has(parentKey)) return []
      this.loadingKeys.add(parentKey)
      try {
        const qs = parentKey === 'root' ? '' : `?parentId=${parentKey}`
        const data = await api.get<{ nodes: KpTreeNode[]; version: string }>(`/api/knowledge/children${qs}`)
        if (data.version !== this.version) {
          // 服务端版本变了 → 旧缓存全失效
          this.version = data.version
          this.childrenCache = {}
        }
        this.childrenCache[parentKey] = data.nodes
        this.persist()
        return data.nodes
      } finally {
        this.loadingKeys.delete(parentKey)
      }
    },

    async search(kw: string): Promise<SearchHit[]> {
      const data = await api.get<{ hits: SearchHit[] }>(`/api/knowledge/search?kw=${encodeURIComponent(kw)}`)
      return data.hits
    },

    /** 本地写操作后：只刷新受影响的父节点，不整树重拉 */
    invalidate(parentKeys: string[]) {
      for (const k of parentKeys) delete this.childrenCache[k]
      this.persist()
    },

    /** 写操作完成后同步服务端版本（本地缓存按需失效） */
    async syncVersion() {
      try {
        const data = await api.get<{ version: string }>('/api/knowledge/version')
        if (data.version !== this.version) {
          this.version = data.version
          this.childrenCache = {}
          this.persist()
        }
      } catch {
        /* 版本同步失败不影响主流程 */
      }
    },
  },
})
