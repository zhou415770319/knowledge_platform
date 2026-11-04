<template>
  <el-popover placement="bottom-end" :width="252" trigger="click" popper-class="theme-popper">
    <template #reference>
      <el-button circle :title="'主题设置'">
        <el-icon><component :is="isDark ? Moon : Sunny" /></el-icon>
      </el-button>
    </template>

    <div class="panel">
      <div class="label">外观模式</div>
      <div class="modes">
        <button
          v-for="m in MODES"
          :key="m.key"
          class="mode"
          :class="{ active: theme.mode === m.key }"
          @click="theme.mode = m.key"
        >
          <el-icon><component :is="m.icon" /></el-icon>
          <span>{{ m.name }}</span>
        </button>
      </div>

      <div class="label">主题色</div>
      <div class="swatches">
        <button
          v-for="a in ACCENTS"
          :key="a.key"
          class="swatch"
          :class="{ active: theme.accent === a.key }"
          :style="{ '--sw': a.color }"
          :title="a.name"
          @click="theme.accent = a.key"
        >
          <el-icon v-if="theme.accent === a.key" :size="12" color="#fff"><Check /></el-icon>
        </button>
      </div>
    </div>
  </el-popover>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { Check, Monitor, Moon, Sunny } from '@element-plus/icons-vue'
import { ACCENTS, useThemeStore, type ThemeMode } from '../stores/theme'

const theme = useThemeStore()
const isDark = computed(() => theme.mode === 'dark' || (theme.mode === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches))

const MODES: { key: ThemeMode; name: string; icon: typeof Sunny }[] = [
  { key: 'light', name: '亮色', icon: Sunny },
  { key: 'dark', name: '暗色', icon: Moon },
  { key: 'auto', name: '跟随系统', icon: Monitor },
]
</script>

<style>
.theme-popper .panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.theme-popper .label {
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
.theme-popper .modes {
  display: flex;
  gap: 6px;
}
.theme-popper .mode {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  padding: 8px 0;
  border: 1px solid var(--el-border-color-light);
  border-radius: 8px;
  background: transparent;
  color: var(--el-text-color-regular);
  font-size: 12px;
  cursor: pointer;
  transition: all 0.15s ease;
}
.theme-popper .mode:hover {
  border-color: var(--el-color-primary-light-5);
}
.theme-popper .mode.active {
  border-color: var(--el-color-primary);
  color: var(--el-color-primary);
  background: var(--el-color-primary-light-9);
}
.theme-popper .swatches {
  display: flex;
  gap: 10px;
  padding: 2px 2px 4px;
}
.theme-popper .swatch {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  border: 2px solid transparent;
  background: var(--sw);
  cursor: pointer;
  display: grid;
  place-items: center;
  transition: transform 0.15s ease, box-shadow 0.15s ease;
}
.theme-popper .swatch:hover {
  transform: scale(1.12);
}
.theme-popper .swatch.active {
  box-shadow: 0 0 0 2px var(--el-bg-color), 0 0 0 4px var(--sw);
}
</style>
