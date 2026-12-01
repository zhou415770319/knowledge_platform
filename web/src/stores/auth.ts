import { defineStore } from 'pinia'
import { api } from '../lib/api'

export type SessionUser = { id: number; username: string; role: 'admin' | 'creator'; displayName: string; isMember?: boolean }

export const useAuthStore = defineStore('auth', {
  state: () => ({
    user: null as SessionUser | null,
    loaded: false,
  }),
  getters: {
    isLoggedIn: (s) => !!s.user,
    isAdmin: (s) => s.user?.role === 'admin',
    /** 会员：管理员恒为会员；导出试卷 50/100 题权限 */
    isMember: (s) => s.user?.role === 'admin' || s.user?.isMember === true,
  },
  actions: {
    async fetchMe(force = false) {
      if (this.loaded && !force) return this.user
      try {
        this.user = await api.get<SessionUser>('/api/auth/me')
      } catch {
        this.user = null
      }
      this.loaded = true
      return this.user
    },
    async login(username: string, password: string) {
      this.user = await api.post<SessionUser>('/api/auth/login', { username, password })
      this.loaded = true
      return this.user
    },
    async logout() {
      await api.post('/api/auth/logout')
      this.user = null
    },
    async bootstrap(username: string, password: string, displayName: string) {
      await api.post('/api/auth/bootstrap', { username, password, displayName })
    },
    async register(username: string, password: string, displayName: string) {
      await api.post('/api/auth/register', { username, password, displayName })
    },
  },
})
