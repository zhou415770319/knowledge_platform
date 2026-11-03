<template>
  <div class="share-play">
    <!-- 加载态 -->
    <div v-if="loading" class="center"><el-icon class="rot"><Loading /></el-icon></div>

    <!-- 错误态 -->
    <el-result v-else-if="error" icon="error" :title="error">
      <template #extra><el-button @click="load">重试</el-button></template>
    </el-result>

    <!-- 已玩过 / 配额用完 -->
    <el-card v-else-if="stateBlocked" shadow="never" class="card">
      <el-result :icon="play.quota?.alreadyPlayed ? 'info' : 'warning'"
        :title="play.quota?.alreadyPlayed ? '你已玩过本游戏' : '可玩次数已用完'">
        <template #sub-title>
          <div v-if="play.quota?.bestScore != null">你的最佳成绩：{{ play.quota.bestScore }} / {{ play.game?.questionCount }}</div>
          <div v-else>本游戏限玩 {{ play.game?.playLimit ?? 1 }} 次，感谢参与！</div>
        </template>
        <template #extra>
          <el-button @click="load">刷新</el-button>
        </template>
      </el-result>
    </el-card>

    <!-- 开始页 -->
    <el-card v-else-if="phase === 'landing'" shadow="never" class="card">
      <div class="landing">
        <div class="kp-chain">{{ chainText }}</div>
        <h1 class="game-title">{{ play.game?.title }}</h1>
        <div class="meta-row">
          <el-tag size="small">{{ play.template?.name }}</el-tag>
          <el-tag size="small" type="info">{{ play.game?.questionCount }} 题</el-tag>
          <el-tag size="small" type="warning">{{ ['易', '中', '难'][(play.game?.difficulty ?? 2) - 1] }}度</el-tag>
          <el-tag size="small" type="success">剩余 {{ play.quota?.remaining }} 次</el-tag>
        </div>
        <div v-if="play.kp?.summary" class="kp-summary">{{ play.kp.summary }}</div>
        <el-button type="primary" size="large" class="start-btn" @click="start">开始游戏</el-button>
        <div class="tip">免登录 · 成绩自动记录</div>
      </div>
    </el-card>

    <!-- 游玩 -->
    <div v-else-if="phase === 'playing'" class="play-wrap">
      <GamePlayer
        ref="playerRef"
        :entry-path="entryPath"
        :game-data="gameData"
        :title="play.game?.title"
        @result="onResult"
        @error="onPlayerError"
      />
    </div>

    <!-- 结算 -->
    <div v-else-if="phase === 'result'" class="result-wrap">
      <GameResultPanel
        :result="resultPanel"
        :preview="preview"
        :can-replay="canReplayNow"
        @replay="replay"
        @back="back"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { ElMessage } from 'element-plus'
import { Loading } from '@element-plus/icons-vue'
import { api } from '../lib/api'
import { getDeviceId, getFingerprint } from '../lib/device'
import GamePlayer from '../components/GamePlayer.vue'
import GameResultPanel, { type ReviewItem } from '../components/GameResultPanel.vue'

/**
 * 分享落地页（T061）：
 * - /s/:code  → 学生免登录游玩（公开接口 /api/play/:code）
 * - /games/:id/play → 创作者预览（authed /api/games/:id/play-data，含答案；不提交成绩）
 */
const route = useRoute()

const preview = computed(() => route.path.startsWith('/games/'))
const gameId = computed(() => Number(route.params.id))
const shareCode = computed(() => String(route.params.code || ''))

const loading = ref(true)
const error = ref('')
const phase = ref<'landing' | 'playing' | 'result'>('landing')

type PlayData = {
  game: { id: number; title: string; difficulty: number; questionCount: number; playLimit: number; allowReplay: boolean }
  kp: { name?: string; chain: string[]; summary?: string }
  template: { code: string; name: string; mode: string; entryPath: string }
  questions: { seq: number; type: string; stem: string; options: { key: string; text: string }[]; difficulty: number }[]
  pairsSource?: { seq: number; left: string; right: string; key: string }[]
  quota?: { playedCount: number; remaining: number; alreadyPlayed: boolean; quotaExceeded: boolean; bestScore: number | null }
}
const play = ref<Partial<PlayData>>({})
const entryPath = ref('/templates/fallback/index.html')
const gameData = ref<Record<string, unknown>>({})
const playerRef = ref<InstanceType<typeof GamePlayer>>()

type SubmitResult = {
  score: number
  total: number
  durationMs: number
  abnormal?: number
  review?: ReviewItem[]
  bestScore?: number
  playedCount?: number
  remaining?: number
  alreadyPlayed?: boolean
}
type PanelResult = {
  gameId?: number
  score: number
  total: number
  durationMs: number
  abnormal?: number
  review?: ReviewItem[]
  bestScore?: number | null
  playedCount?: number
  remaining?: number
  alreadyPlayed?: boolean
}
const submitResult = ref<SubmitResult | null>(null)
const localResult = ref<{ score: number; total: number; durationMs: number } | null>(null)

const stateBlocked = computed(() => {
  const q = play.value.quota
  return !preview.value && !!q && (q.alreadyPlayed || q.quotaExceeded)
})

const chainText = computed(() => (play.value.kp?.chain ?? []).join(' · '))
const canReplayNow = computed(() => preview.value || !!play.value.game?.allowReplay)
const resultPanel = computed<PanelResult>(() => {
  const gameId = play.value.game?.id
  if (submitResult.value) return { ...submitResult.value, gameId }
  return {
    gameId,
    score: localResult.value?.score ?? 0,
    total: localResult.value?.total ?? 0,
    durationMs: localResult.value?.durationMs ?? 0,
    review: [],
  }
})

onMounted(load)

async function load() {
  loading.value = true
  error.value = ''
  phase.value = 'landing'
  submitResult.value = null
  localResult.value = null
  try {
    if (preview.value) {
      const r = await api.get<PlayData>(`/api/games/${gameId.value}/play-data`)
      play.value = r
      entryPath.value = r.template.entryPath
      gameData.value = { game: r.game, kp: r.kp, questions: r.questions, difficulty: r.game.difficulty, preview: true }
    } else {
      const deviceId = await getDeviceId()
      const r = await api.get<PlayData>(`/api/play/${shareCode.value}?deviceId=${encodeURIComponent(deviceId)}`)
      play.value = r
      entryPath.value = r.template.entryPath
      gameData.value = {
        game: r.game,
        kp: r.kp,
        questions: r.questions,
        pairsSource: r.pairsSource,
        difficulty: r.game.difficulty,
      }
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    loading.value = false
  }
}

function start() {
  phase.value = 'playing'
}

async function onResult(payload: Record<string, unknown>) {
  if (preview.value) {
    // 预览模式：不提交成绩，本地展示
    localResult.value = {
      score: Number(payload.score ?? 0),
      total: Number(payload.total ?? 0),
      durationMs: Number(payload.durationMs ?? 0),
    }
    phase.value = 'result'
    return
  }
  try {
    const deviceId = await getDeviceId()
    const fingerprint = await getFingerprint()
    const r = await api.post<SubmitResult>(`/api/play/${shareCode.value}/submit`, {
      deviceId,
      fingerprint,
      durationMs: Number(payload.durationMs ?? 0),
      answers: payload.answers ?? [],
    })
    submitResult.value = r
    phase.value = 'result'
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '成绩提交失败')
    // 提交失败也进入结算页（本地分数展示），不阻塞
    localResult.value = { score: 0, total: Number(payload.total ?? 0), durationMs: Number(payload.durationMs ?? 0) }
    phase.value = 'result'
  }
}

function onPlayerError(msg: string) {
  ElMessage.warning('模板内部错误：' + msg + '（可切换简版模式）')
  playerRef.value?.useFallback()
}

async function replay() {
  if (preview.value) {
    phase.value = 'playing'
    playerRef.value?.reload()
    return
  }
  const deviceId = await getDeviceId()
  const r = await api.get<PlayData>(`/api/play/${shareCode.value}?deviceId=${encodeURIComponent(deviceId)}`)
  play.value = r
  if (stateBlocked.value) {
    phase.value = 'landing'
    return
  }
  phase.value = 'playing'
  playerRef.value?.reload()
}

function back() {
  if (preview.value) window.close()
  else phase.value = 'landing'
}
</script>

<style scoped>
.share-play { max-width: 860px; margin: 0 auto; padding: 16px; }
.center { text-align: center; padding: 80px 0; }
.rot { font-size: 32px; color: #4a7cf6; animation: spin 1.2s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
.card { min-height: 300px; }
.landing { text-align: center; padding: 24px 0; }
.kp-chain { color: #999; font-size: 13px; margin-bottom: 8px; }
.game-title { font-size: 26px; margin-bottom: 14px; }
.meta-row { display: flex; gap: 8px; justify-content: center; flex-wrap: wrap; margin-bottom: 16px; }
.kp-summary { color: #666; font-size: 14px; line-height: 1.6; max-width: 520px; margin: 0 auto 18px; white-space: pre-wrap; }
.start-btn { width: 220px; height: 48px; font-size: 17px; }
.tip { color: #aaa; font-size: 12px; margin-top: 12px; }
.play-wrap { background: #14161b; padding: 10px; border-radius: 14px; }
</style>
