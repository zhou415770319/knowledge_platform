<template>
  <div class="list-page">
    <el-card shadow="never">
      <template #header>
        <div class="head">
          <span>错题集</span>
          <div class="filters">
            <el-radio-group v-model="masteredFilter" size="small" @change="load">
              <el-radio-button value="0">未掌握（{{ unmasteredTotal }}）</el-radio-button>
              <el-radio-button value="1">已掌握</el-radio-button>
              <el-radio-button value="">全部</el-radio-button>
            </el-radio-group>
            <el-button
              v-if="selectedKps.length"
              type="primary"
              size="small"
              :loading="reviewing"
              @click="startReview"
            >
              复习这 {{ selectedKps.length }} 个知识点
            </el-button>
          </div>
        </div>
      </template>

      <div v-loading="loading">
        <el-empty v-if="!groups.length" description="没有错题，继续保持！" />

        <div v-for="g in groups" :key="g.kpId" class="kp-group">
          <div class="kp-head">
            <el-checkbox
              :model-value="selectedKps.includes(g.kpId)"
              :disabled="masteredFilter === '1'"
              @change="toggleKp(g.kpId)"
            >
              <b>{{ g.kpName }}</b>
              <el-tag size="small" type="danger" class="ml">{{ g.items.length }} 题</el-tag>
            </el-checkbox>
          </div>

          <div v-for="it in g.items" :key="it.id" class="wrong-item" :class="{ mastered: it.mastered }">
            <div class="q-head">
              <el-tag size="small" :type="typeLabel(it.type).tag">{{ typeLabel(it.type).text }}</el-tag>
              <span class="stem">{{ it.stem }}</span>
            </div>
            <div class="q-body">
              <div>我的答案：<b class="c-bad">{{ it.myAnswer || '（未作答）' }}</b></div>
              <div>正确答案：<b class="c-ok">{{ it.answer }}</b></div>
              <div v-if="it.analysis" class="analysis">解析：{{ it.analysis }}</div>
              <div class="meta">
                错 {{ it.wrongCount }} 次 · 来源：{{ it.gameTitle }} · {{ fmt(it.lastWrongAt) }}
              </div>
            </div>
            <div class="ops">
              <el-button v-if="!it.mastered" size="small" type="success" plain @click="markMastered(it, g)">已掌握</el-button>
              <el-button v-else size="small" @click="markMastered(it, g, false)">取消掌握</el-button>
            </div>
          </div>
        </div>
      </div>
    </el-card>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { api } from '../lib/api'
import { getDeviceId } from '../lib/device'

const router = useRouter()
const groups = ref<Group[]>([])
const unmasteredTotal = ref(0)
const masteredFilter = ref('0')
const loading = ref(false)
const reviewing = ref(false)
const selectedKps = ref<number[]>([])

type Item = {
  id: number
  questionId: number
  type: string
  stem: string
  options: unknown
  answer: string
  analysis: string
  myAnswer: string
  wrongCount: number
  lastWrongAt: string
  mastered: boolean
  gameTitle: string
}
type Group = { kpId: number; kpName: string; items: Item[] }

onMounted(load)

async function load() {
  selectedKps.value = []
  loading.value = true
  try {
    const deviceId = await getDeviceId()
    const r = await api.get<{ groups: Group[]; unmasteredTotal: number }>(
      `/api/wrongbook?deviceId=${encodeURIComponent(deviceId)}&mastered=${masteredFilter.value}`,
    )
    groups.value = r.groups
    unmasteredTotal.value = r.unmasteredTotal
  } finally {
    loading.value = false
  }
}

function toggleKp(kpId: number) {
  const i = selectedKps.value.indexOf(kpId)
  if (i >= 0) selectedKps.value.splice(i, 1)
  else selectedKps.value.push(kpId)
}

async function markMastered(it: Item, g: Group, mastered = true) {
  const deviceId = await getDeviceId()
  await api.post(`/api/wrongbook/${it.id}/mastered`, { deviceId, mastered })
  ElMessage.success(mastered ? '已标记掌握' : '已移回未掌握')
  if (mastered) g.items = g.items.filter((x) => x.id !== it.id)
  else load()
}

/** 复习这些知识点：排除原错题生成新游戏（不重播旧题干），直接进入第一局 */
async function startReview() {
  reviewing.value = true
  try {
    const deviceId = await getDeviceId()
    // 模板取 quiz-rush（复习以刷题为主）
    const tpls = await api.get<{ items: Array<{ id: number; code: string }> }>('/api/templates')
    const quiz = tpls.items.find((t) => t.code === 'quiz-rush') ?? tpls.items[0]
    const r = await api.post<{ games: Array<{ gameId: number; shareCode: string; kpName: string }> }>(
      '/api/history/review',
      { deviceId, kpIds: selectedKps.value, templateId: quiz.id, questionCount: 10, playLimit: 1 },
    )
    ElMessage.success(`已生成 ${r.games.length} 个复习游戏`)
    router.push(`/s/${r.games[0].shareCode}`)
  } finally {
    reviewing.value = false
  }
}

function typeLabel(t: string): { text: string; tag: 'primary' | 'warning' | 'info' } {
  if (t === 'single') return { text: '单选', tag: 'primary' }
  if (t === 'judge') return { text: '判断', tag: 'warning' }
  return { text: '填空', tag: 'info' }
}

function fmt(s: string): string {
  if (!s) return ''
  return s.replace('T', ' ').slice(0, 16)
}
</script>

<style scoped>
.head { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; }
.filters { display: flex; align-items: center; gap: 12px; }
.kp-group { margin-bottom: 20px; }
.kp-head { padding: 8px 0; border-bottom: 1px solid var(--el-border-color-lighter); }
.ml { margin-left: 6px; }
.wrong-item { display: flex; gap: 12px; padding: 12px 8px; border-bottom: 1px dashed var(--el-border-color-lighter); }
.wrong-item.mastered { opacity: 0.6; }
.q-head { display: flex; align-items: flex-start; gap: 8px; flex: 1; }
.stem { line-height: 1.5; }
.q-body { width: 320px; flex-shrink: 0; font-size: 13px; color: var(--el-text-color-regular); }
.q-body > div { margin-bottom: 2px; }
.analysis { color: var(--el-text-color-secondary); }
.meta { color: var(--el-text-color-secondary); font-size: 12px; margin-top: 4px; }
.ops { width: 90px; flex-shrink: 0; text-align: right; }
.c-ok { color: var(--el-color-success); }
.c-bad { color: var(--el-color-danger); }
</style>
