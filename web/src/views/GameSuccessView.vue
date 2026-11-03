<template>
  <div class="success-page">
    <el-card shadow="never" class="main-card">
      <el-result icon="success" title="游戏生成成功">
        <template #sub-title>
          <div>{{ result?.title }}</div>
          <div class="meta">
            <el-tag size="small" class="mr">{{ result?.questionCount }} 题</el-tag>
            <el-tag v-if="result?.shortfall" size="small" type="warning" class="mr">题量不足（{{ result.questionCount }}/{{ result.requestedCount }}）</el-tag>
            <el-tag v-if="result?.aiGenerated" size="small" type="success" class="mr">AI 补题 {{ result.aiGenerated }} 道</el-tag>
            <el-tag size="small" type="info">{{ genModeLabel }}</el-tag>
          </div>
        </template>
        <template #extra>
          <div class="qr-area">
            <div v-if="qrDataUrl" class="qr-box">
              <img :src="qrDataUrl" alt="扫码进入游戏" />
            </div>
            <div class="share-url">
              <el-input :model-value="result?.shareUrl" readonly>
                <template #append>
                  <el-button @click="copyLink">复制链接</el-button>
                </template>
              </el-input>
            </div>
            <div class="qr-tip">学生扫码免登录进入游戏 · 分享码 <b>{{ result?.shareCode }}</b></div>
          </div>
          <div class="btn-row">
            <el-button type="primary" @click="playNow">立即试玩</el-button>
            <el-button @click="downloadQr" :disabled="!qrDataUrl">下载二维码 PNG</el-button>
            <el-button @click="router.push('/games')">我的游戏</el-button>
            <el-button @click="regenerate">再生成一个</el-button>
          </div>
        </template>
      </el-result>
    </el-card>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { api } from '../lib/api'
import QRCode from 'qrcode'

const route = useRoute()
const router = useRouter()

type GenResult = {
  gameId: number
  shareCode: string
  shareUrl: string
  title: string
  questionCount: number
  requestedCount: number
  shortfall: number
  genMode: string
  aiGenerated: number
}

const result = ref<GenResult | null>(null)
const qrDataUrl = ref('')

const genModeLabel = computed(() => {
  const m = result.value?.genMode
  return m === 'ai' ? 'AI 生成' : m === 'mixed' ? '题库 + AI 补齐' : '题库抽题'
})

onMounted(async () => {
  // 优先用生成时缓存的完整结果；刷新页面后回源 /api/games/:id
  const cached = sessionStorage.getItem('game_create_result')
  if (cached) {
    try {
      result.value = JSON.parse(cached) as GenResult
    } catch { /* fallthrough */ }
  }
  if (!result.value) {
    const id = Number(route.query.id)
    if (!id) {
      router.replace('/games/create')
      return
    }
    const r = await api.get<GenResult & { share_url: string }>(`/api/games/${id}`)
    result.value = { ...r, shareUrl: r.share_url }
  }
  if (result.value) {
    qrDataUrl.value = await QRCode.toDataURL(result.value.shareUrl, { width: 240, margin: 2 })
  }
})

async function copyLink() {
  if (!result.value) return
  try {
    await navigator.clipboard.writeText(result.value.shareUrl)
    ElMessage.success('链接已复制')
  } catch {
    ElMessage.warning('复制失败，请手动选择复制')
  }
}

function downloadQr() {
  if (!qrDataUrl.value || !result.value) return
  const a = document.createElement('a')
  a.href = qrDataUrl.value
  a.download = `game-qr-${result.value.shareCode}.png`
  a.click()
}

function playNow() {
  if (result.value) router.push(`/games/${result.value.gameId}/play`)
}
function regenerate() {
  router.push('/games/create')
}
</script>

<style scoped>
.success-page { max-width: 720px; margin: 0 auto; }
.meta { margin-top: 8px; display: flex; justify-content: center; gap: 6px; }
.mr { margin-right: 4px; }
.qr-area { display: flex; flex-direction: column; align-items: center; gap: 14px; }
.qr-box { padding: 10px; border: 1px solid var(--el-border-color); border-radius: 8px; background: #fff; }
.qr-box img { display: block; width: 240px; height: 240px; }
.share-url { width: 100%; max-width: 460px; }
.qr-tip { color: var(--el-text-color-secondary); font-size: 13px; }
.btn-row { margin-top: 18px; display: flex; justify-content: center; flex-wrap: wrap; gap: 10px; }
</style>
