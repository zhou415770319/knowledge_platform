<template>
  <div class="result-panel">
    <el-card shadow="never">
      <div class="hero">
        <div class="score-ring" :class="gradeClass">
          <div class="score-num">{{ displayScore }}</div>
          <div class="score-den">/ {{ result.total }}</div>
        </div>
        <div class="stats">
          <div class="stat"><span class="v">{{ accuracy }}</span><span class="l">正确率</span></div>
          <div class="stat"><span class="v">{{ durationText }}</span><span class="l">用时</span></div>
          <div class="stat" v-if="result.bestScore != null"><span class="v">{{ result.bestScore }}</span><span class="l">最佳成绩</span></div>
          <div class="stat" v-if="result.playedCount != null"><span class="v">{{ result.remaining }}</span><span class="l">剩余次数</span></div>
        </div>
      </div>

      <el-alert v-if="result.abnormal" type="warning" :closable="false" class="mb"
        title="本次用时异常，成绩已记录但不会进入排行榜" />
      <el-alert v-if="preview" type="info" :closable="false" class="mb"
        title="预览模式：不计成绩、不扣次数" />

      <div class="review-head" v-if="review.length">逐题回顾</div>
      <div v-for="(r, i) in review" :key="r.seq" class="review-item" :class="{ ok: r.correct, bad: !r.correct }">
        <div class="q-head">
          <span class="idx">{{ i + 1 }}</span>
          <span class="q-stem">{{ r.stem }}</span>
          <el-tag size="small" :type="r.correct ? 'success' : 'danger'">{{ r.correct ? '✓' : '✗' }}</el-tag>
        </div>
        <div class="q-body">
          <div>我的答案：<b :class="r.correct ? 'c-ok' : 'c-bad'">{{ r.myAnswer || '（未作答）' }}</b></div>
          <div v-if="!r.correct">正确答案：<b class="c-ok">{{ r.answer }}</b></div>
          <div v-if="r.analysis" class="q-analysis">解析：{{ r.analysis }}</div>
        </div>
      </div>

      <div class="btn-row">
        <el-button v-if="canReplay" type="primary" @click="emit('replay')">再玩一次</el-button>
        <el-button v-if="result.gameId" @click="goLeaderboard">查看排行榜</el-button>
        <el-button @click="emit('back')">返回</el-button>
      </div>
    </el-card>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useRouter } from 'vue-router'

const router = useRouter()

/**
 * 结算面板（T064）：得分 / 正确率 / 用时 / 逐题错题回顾（服务端判分后返回的答案与解析）
 */
export type ReviewItem = {
  seq: number
  stem: string
  myAnswer: string
  correct: boolean
  answer: string
  analysis: string
}

const props = defineProps<{
  result: {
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
  preview?: boolean
  /** 是否允许再玩（quota 内或 allow_replay） */
  canReplay?: boolean
}>()

const emit = defineEmits<{ (e: 'replay'): void; (e: 'back'): void }>()

function goLeaderboard() {
  if (props.result.gameId) router.push(`/leaderboard?gameId=${props.result.gameId}`)
}

const displayScore = computed(() => (props.result.total > 0 && props.result.score <= props.result.total ? props.result.score : props.result.score))
const accuracy = computed(() => (props.result.total ? Math.round((props.result.score / props.result.total) * 100) + '%' : '-'))
const durationText = computed(() => {
  const s = Math.round(props.result.durationMs / 1000)
  return s < 60 ? s + ' 秒' : Math.floor(s / 60) + ' 分 ' + (s % 60) + ' 秒'
})
const review = computed(() => props.result.review ?? [])
const gradeClass = computed(() => {
  const p = props.result.total ? props.result.score / props.result.total : 0
  return p >= 0.8 ? 'good' : p >= 0.5 ? 'mid' : 'bad'
})
</script>

<style scoped>
.hero { display: flex; align-items: center; gap: 28px; justify-content: center; padding: 12px 0 20px; }
.score-ring { width: 110px; height: 110px; border-radius: 50%; display: flex; flex-direction: column; align-items: center; justify-content: center; color: #fff; }
.score-ring.good { background: radial-gradient(circle at 30% 30%, #2ecc71, #27ae60); }
.score-ring.mid { background: radial-gradient(circle at 30% 30%, #f5b041, #e67e22); }
.score-ring.bad { background: radial-gradient(circle at 30% 30%, #ff7b72, #e74c3c); }
.score-num { font-size: 34px; font-weight: 800; line-height: 1; }
.score-den { font-size: 13px; opacity: .85; }
.stats { display: flex; gap: 22px; }
.stat { text-align: center; }
.stat .v { display: block; font-size: 20px; font-weight: 700; color: #333; }
.stat .l { font-size: 12px; color: #999; }
.mb { margin-bottom: 12px; }
.review-head { font-weight: 700; margin: 10px 0; }
.review-item { border: 1px solid #eee; border-radius: 10px; padding: 12px; margin-bottom: 10px; }
.review-item.ok { border-left: 4px solid #2ecc71; }
.review-item.bad { border-left: 4px solid #e74c3c; }
.q-head { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
.idx { width: 20px; height: 20px; border-radius: 50%; background: #f0f0f0; color: #666; font-size: 12px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
.q-stem { flex: 1; font-size: 14px; }
.q-body { font-size: 13px; color: #666; display: flex; flex-direction: column; gap: 4px; padding-left: 28px; }
.c-ok { color: #27ae60; }
.c-bad { color: #e74c3c; }
.q-analysis { color: #888; background: #f8f8f8; border-radius: 6px; padding: 6px 8px; }
.btn-row { display: flex; justify-content: center; gap: 12px; margin-top: 16px; }
</style>
