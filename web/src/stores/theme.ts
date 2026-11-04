import { defineStore } from 'pinia'
import { ref, watch } from 'vue'

/** 外观模式：亮色 / 暗色 / 跟随系统 */
export type ThemeMode = 'light' | 'dark' | 'auto'

/** 主题色预设（与 styles/theme.css 中 data-accent 预设一一对应） */
export const ACCENTS = [
  { key: 'violet', name: '星夜紫', color: '#7c5cff' },
  { key: 'blue', name: '晴空蓝', color: '#409eff' },
  { key: 'teal', name: '薄荷青', color: '#0d9488' },
  { key: 'orange', name: '活力橙', color: '#f97316' },
  { key: 'rose', name: '晚樱红', color: '#e11d48' },
] as const
export type AccentKey = (typeof ACCENTS)[number]['key']

const KEY = 'kp-theme'

function load(): { mode: ThemeMode; accent: AccentKey } {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    return {
      mode: (['light', 'dark', 'auto'] as const).includes(raw.mode) ? raw.mode : 'auto',
      accent: ACCENTS.some((a) => a.key === raw.accent) ? raw.accent : 'violet',
    }
  } catch {
    return { mode: 'auto', accent: 'violet' }
  }
}

export const useThemeStore = defineStore('theme', () => {
  const saved = load()
  const mode = ref<ThemeMode>(saved.mode)
  const accent = ref<AccentKey>(saved.accent)

  const media = window.matchMedia('(prefers-color-scheme: dark)')
  const resolvedDark = () => (mode.value === 'auto' ? media.matches : mode.value === 'dark')

  function apply() {
    const el = document.documentElement
    el.classList.toggle('dark', resolvedDark())
    el.dataset.accent = accent.value
  }

  /** 在 app.use(pinia) 之后调用一次 */
  function init() {
    apply()
    media.addEventListener('change', () => {
      if (mode.value === 'auto') apply()
    })
    watch([mode, accent], () => {
      apply()
      localStorage.setItem(KEY, JSON.stringify({ mode: mode.value, accent: accent.value }))
    })
  }

  return { mode, accent, init }
})
