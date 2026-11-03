<template>
  <div class="list-page">
    <el-card shadow="never">
      <template #header>
        <div class="head">
          <span>历史记录</span>
          <span class="sub">本设备（{{ shortCode }}）的游玩记录</span>
        </div>
      </template>

      <el-table :data="items" v-loading="loading" stripe>
        <el-table-column prop="game_title" label="游戏" min-width="180" show-overflow-tooltip />
        <el-table-column prop="kp_name" label="知识点" width="150" show-overflow-tooltip />
        <el-table-column prop="template_name" label="模板" width="130" show-overflow-tooltip />
        <el-table-column label="成绩" width="90" align="center">
          <template #default="{ row }">
            <b :class="row.score === row.total ? 'c-ok' : ''">{{ row.score }}</b>/{{ row.total }}
          </template>
        </el-table-column>
        <el-table-column label="错题数" width="80" align="center">
          <template #default="{ row }">
            <el-tag v-if="row.wrongCount > 0" size="small" type="danger">{{ row.wrongCount }}</el-tag>
            <span v-else>0</span>
          </template>
        </el-table-column>
        <el-table-column label="用时" width="100" align="center">
          <template #default="{ row }">{{ fmtDuration(row.duration_ms) }}</template>
        </el-table-column>
        <el-table-column prop="created_at" label="时间" width="160">
          <template #default="{ row }">{{ fmt(row.created_at) }}</template>
        </el-table-column>
        <el-table-column label="操作" width="170" fixed="right">
          <template #default="{ row }">
            <el-button size="small" @click="router.push(`/leaderboard?gameId=${row.game_id}`)">排行榜</el-button>
            <el-button size="small" type="primary" plain @click="router.push(`/wrongbook?gameId=${row.game_id}`)">错题</el-button>
          </template>
        </el-table-column>
      </el-table>

      <el-empty v-if="!loading && !items.length" description="本设备还没有游玩记录" />
      <el-pagination v-if="total > size" class="pager" layout="prev, pager, next" :total="total"
        :page-size="size" :current-page="page" @current-change="load" />
    </el-card>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { api } from '../lib/api'
import { getDeviceId, shortDeviceCode } from '../lib/device'

const router = useRouter()
const items = ref<Row[]>([])
const total = ref(0)
const page = ref(1)
const size = 20
const loading = ref(false)
const shortCode = ref('')

type Row = {
  id: number
  game_id: number
  game_title: string
  kp_name: string
  template_name: string
  score: number
  total: number
  wrongCount: number
  duration_ms: number
  abnormal: number
  created_at: string
}

onMounted(async () => {
  const deviceId = await getDeviceId()
  shortCode.value = shortDeviceCode(deviceId)
  await load(1)
})

async function load(p = page.value) {
  page.value = p
  loading.value = true
  try {
    const deviceId = await getDeviceId()
    const r = await api.get<{ items: Row[]; total: number }>(
      `/api/history?deviceId=${encodeURIComponent(deviceId)}&page=${p}&size=${size}`,
    )
    items.value = r.items
    total.value = r.total
  } finally {
    loading.value = false
  }
}

function fmtDuration(ms: number): string {
  const s = Math.round(ms / 1000)
  return s < 60 ? `${s} 秒` : `${Math.floor(s / 60)} 分 ${s % 60} 秒`
}

function fmt(s: string): string {
  if (!s) return ''
  return s.replace('T', ' ').slice(0, 16)
}
</script>

<style scoped>
.head { display: flex; justify-content: space-between; align-items: center; }
.sub { color: var(--el-text-color-secondary); font-size: 13px; }
.pager { margin-top: 16px; justify-content: flex-end; }
.c-ok { color: var(--el-color-success); }
</style>
