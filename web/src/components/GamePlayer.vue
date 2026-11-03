<template>
  <div class="player" :class="{ fullscreen: isFull }" ref="wrapRef">
    <div class="player-head">
      <span class="title">{{ title }}</span>
      <div class="head-btns">
        <el-button size="small" @click="toggleFull">{{ isFull ? '退出全屏' : '全屏' }}</el-button>
      </div>
    </div>

    <div class="stage" :style="{ aspectRatio: '16 / 9', maxHeight: stageMax }">
      <iframe
        ref="frameRef"
        :src="frameSrc"
        class="frame"
        allow="fullscreen"
        sandbox="allow-scripts allow-same-origin allow-pointer-lock"
        @load="onFrameLoad"
      ></iframe>

      <div v-if="!ready && !failed && !simpleMode" class="overlay">
        <el-icon class="rot"><Loading /></el-icon>
        <div>模板加载中…</div>
      </div>

      <div v-if="failed" class="overlay">
        <div class="fail-box">
          <div class="fail-title">{{ simpleMode ? '已切换简版模式' : '模板加载超时' }}</div>
          <div class="fail-actions">
            <el-button @click="reload">重试</el-button>
            <el-button v-if="!simpleMode" type="primary" @click="useFallback">简版模式</el-button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { Loading } from '@element-plus/icons-vue'

/**
 * 播放器宿主（T062）：
 * - iframe 挂载模板（同源 /templates/{code}/index.html）
 * - HOST_INIT / HOST_START 握手 + GAME_READY 监听（15s 超时 → 重试 / 简版模式）
 * - GAME_RESULT 接收 → emit('result', payload)
 * - 16:9 自适应 + Fullscreen API
 * - preview 模式：不提交成绩
 */
const props = defineProps<{
  /** 模板入口（/templates/{code}/index.html） */
  entryPath: string
  /** 下发给模板的数据（questions / pairsSource / difficulty 等） */
  gameData: Record<string, unknown>
  title?: string
  /** 预览模式：不提交成绩（创建者试玩） */
  preview?: boolean
}>()

const emit = defineEmits<{
  (e: 'ready'): void
  (e: 'result', payload: Record<string, unknown>): void
  (e: 'error', message: string): void
}>()

const frameRef = ref<HTMLIFrameElement>()
const wrapRef = ref<HTMLDivElement>()
const ready = ref(false)
const failed = ref(false)
const simpleMode = ref(false)
const isFull = ref(false)
const stageMax = ref('70vh')

const FALLBACK_ENTRY = '/templates/fallback/index.html'
const frameSrc = ref(props.entryPath)
const title = ref(props.title || '游戏')

let timer: number | undefined
let resultSeen = false

function post(type: string, payload?: unknown) {
  const win = frameRef.value?.contentWindow
  if (!win) return
  // Vue 响应式对象是 Proxy，structuredClone 会抛 DataCloneError —— 先深拷贝成纯对象
  const safe = payload === undefined ? null : JSON.parse(JSON.stringify(payload))
  win.postMessage({ channel: 'kp-game-v1', type, instanceId: instanceId, payload: safe }, window.location.origin)
}

const instanceId = 'inst-' + Math.random().toString(36).slice(2, 10)

function onMessage(e: MessageEvent) {
  if (e.origin !== window.location.origin) return
  const m = e.data as { channel?: string; type?: string; instanceId?: string | null; payload?: Record<string, unknown> }
  if (!m || m.channel !== 'kp-game-v1') return
  if (m.type === 'GAME_READY') {
    ready.value = true
    clearTimer()
    // 就绪 → 下发数据已随 INIT 发出，这里 START
    post('HOST_START')
    emit('ready')
  } else if (m.type === 'GAME_RESULT') {
    if (resultSeen) return
    resultSeen = true
    emit('result', m.payload || {})
  } else if (m.type === 'GAME_ERROR') {
    emit('error', String((m.payload as { message?: string })?.message || '模板错误'))
  }
}

function clearTimer() {
  if (timer) window.clearTimeout(timer)
  timer = undefined
}

function armTimeout() {
  clearTimer()
  timer = window.setTimeout(() => {
    if (!ready.value) failed.value = true
  }, 15000)
}

function onFrameLoad() {
  ready.value = false
  resultSeen = false
  armTimeout()
  // 下发数据（宿主 → 模板）
  post('HOST_INIT', { ...props.gameData, preview: !!props.preview })
}

function reload() {
  failed.value = false
  ready.value = false
  frameSrc.value = simpleMode.value ? FALLBACK_ENTRY : withBust(props.entryPath)
}

function useFallback() {
  simpleMode.value = true
  failed.value = false
  ready.value = false
  frameSrc.value = withBust(FALLBACK_ENTRY)
}

function withBust(path: string): string {
  return path + (path.includes('?') ? '&' : '?') + '_r=' + Date.now()
}

/* ---------- 全屏 ---------- */
async function toggleFull() {
  const el = wrapRef.value
  if (!el) return
  try {
    if (!document.fullscreenElement) {
      await el.requestFullscreen()
    } else {
      await document.exitFullscreen()
    }
  } catch { /* 某些环境不支持 */ }
}
function onFsChange() {
  isFull.value = document.fullscreenElement === wrapRef.value
  stageMax.value = isFull.value ? '100vh' : '70vh'
}

onMounted(() => {
  window.addEventListener('message', onMessage)
  document.addEventListener('fullscreenchange', onFsChange)
})
onBeforeUnmount(() => {
  window.removeEventListener('message', onMessage)
  document.removeEventListener('fullscreenchange', onFsChange)
  clearTimer()
})

defineExpose({ reload, useFallback })
</script>

<style scoped>
.player { background: #1c1f26; border-radius: 12px; overflow: hidden; }
.player-head { display: flex; justify-content: space-between; align-items: center; padding: 8px 14px; color: #dfe3ea; }
.title { font-size: 14px; font-weight: 600; }
.head-btns { display: flex; gap: 8px; }
.player-head :deep(.el-button) { --el-button-bg-color: transparent; --el-button-text-color: #dfe3ea; --el-button-border-color: #4a4f5a; }
.stage { position: relative; width: 100%; margin: 0 auto; max-height: v-bind(stageMax); max-width: calc(v-bind(stageMax) * 16 / 9); }
.frame { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; background: #fff; }
.overlay { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; flex-direction: column; gap: 12px; background: rgba(255,255,255,.92); color: #666; font-size: 14px; z-index: 3; }
.rot { font-size: 28px; color: #4a7cf6; animation: spin 1.2s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
.fail-box { text-align: center; }
.fail-title { font-size: 16px; font-weight: 600; color: #444; margin-bottom: 14px; }
.fail-actions { display: flex; gap: 10px; justify-content: center; }
</style>
