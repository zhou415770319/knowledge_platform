<template>
  <div class="list-page">
    <el-card shadow="never">
      <template #header>
        <div class="head">
          <span>排行榜</span>
          <el-input
            v-model="shareCode"
            class="code-input"
            placeholder="输入分享码查榜"
            maxlength="8"
            @keyup.enter="findByCode"
          >
            <template #append>
              <el-button @click="findByCode">查榜</el-button>
            </template>
          </el-input>
        </div>
      </template>

      <template v-if="gameId">
        <div v-if="meta" class="game-meta">
          <b>{{ meta.title }}</b>
          <el-tag size="small" type="info" class="ml">{{ meta.kpName }}</el-tag>
          <span class="hint">满分 {{ meta.questionCount }} 分 · 共 {{ total }} 人上榜（异常时长不计入）</span>
        </div>

        <el-table :data="items" v-loading="loading" stripe :row-class-name="rowClass">
          <el-table-column label="名次" width="90" align="center">
            <template #default="{ row }">
              <span :class="['rank', row.rank <= 3 ? 'top' + row.rank : '']">{{ rankLabel(row.rank) }}</span>
            </template>
          </el-table-column>
          <el-table-column label="玩家" min-width="160">
            <template #default="{ row }">
              <template v-if="row.nickname">{{ row.nickname }}</template>
              <span v-else class="anon">玩家{{ row.deviceCode }}</span>
              <el-tag v-if="row.account" size="small" type="primary" effect="plain" class="ml">账号</el-tag>
              <el-tag v-if="row.mine" size="small" type="success" class="ml">我</el-tag>
            </template>
          </el-table-column>
          <el-table-column label="最好成绩" width="110" align="center">
            <template #default="{ row }"><b>{{ row.bestScore }}</b> 分</template>
          </el-table-column>
          <el-table-column label="正确率" width="90" align="center">
            <template #default="{ row }">{{ row.accuracy }}%</template>
          </el-table-column>
          <el-table-column label="用时" width="110" align="center">
            <template #default="{ row }">{{ fmtDuration(row.durationMs) }}</template>
          </el-table-column>
          <el-table-column label="游玩次数" width="90" align="center">
            <template #default="{ row }">{{ row.plays }}</template>
          </el-table-column>
        </el-table>

        <el-alert
          v-if="mine"
          class="mine-alert"
          type="success"
          :closable="false"
          :title="`我的名次：第 ${mine.rank} 名（最好成绩 ${mine.bestScore} 分）`"
        />
        <el-empty v-else-if="!loading && !items.length" description="还没有有效成绩，快去玩一局吧" />
      </template>

      <el-empty v-else description="输入分享码查看该游戏排行榜，或从游戏结算页进入" />
    </el-card>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api } from '../lib/api'
import { getDeviceId } from '../lib/device'

const route = useRoute()
const router = useRouter()

const gameId = ref<number | null>(null)
const shareCode = ref('')
const loading = ref(false)
const meta = ref<{ title: string; kpName: string; questionCount: number } | null>(null)
const items = ref<Row[]>([])
const total = ref(0)
const mine = ref<{ rank: number; bestScore: number } | null>(null)

type Row = {
  rank: number
  nickname: string
  account?: boolean
  deviceCode: string
  bestScore: number
  accuracy: number
  durationMs: number
  plays: number
  mine: boolean
}

onMounted(async () => {
  const q = Number(route.query.gameId)
  if (Number.isFinite(q) && q > 0) await load(q)
})

async function load(id: number) {
  loading.value = true
  try {
    const deviceId = await getDeviceId()
    const r = await api.get<LbResp>(`/api/leaderboard/${id}?deviceId=${encodeURIComponent(deviceId)}`)
    gameId.value = id
    meta.value = r.game
    items.value = r.items
    total.value = r.total
    mine.value = r.mine
  } finally {
    loading.value = false
  }
}

async function findByCode() {
  const code = shareCode.value.trim().toUpperCase()
  if (!code) return
  try {
    const deviceId = await getDeviceId()
    const r = await api.get<{ game: { id: number } }>(`/api/play/${code}?deviceId=${encodeURIComponent(deviceId)}`)
    await load(r.game.id)
  } catch {
    /* 分享码无效时 SharePlayView 的提示已覆盖；此处静默保持榜单原状 */
  }
}

function rankLabel(rank: number): string {
  return rank === 1 ? '🥇 1' : rank === 2 ? '🥈 2' : rank === 3 ? '🥉 3' : String(rank)
}

function rowClass({ row }: { row: Row }): string {
  return row.mine ? 'mine-row' : ''
}

function fmtDuration(ms: number): string {
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s} 秒`
  return `${Math.floor(s / 60)} 分 ${s % 60} 秒`
}

type LbResp = {
  game: { title: string; kpName: string; questionCount: number }
  items: Row[]
  total: number
  mine: { rank: number; bestScore: number } | null
}
</script>

<style scoped>
.head { display: flex; justify-content: space-between; align-items: center; gap: 16px; }
.code-input { width: 240px; }
.game-meta { display: flex; align-items: center; gap: 8px; margin-bottom: 12px; }
.game-meta .hint { color: var(--el-text-color-secondary); font-size: 13px; }
.ml { margin-left: 4px; }
.anon { color: var(--el-text-color-secondary); }
.rank { font-weight: 600; }
.rank.top1 { color: #d4a017; }
.rank.top2 { color: #8c9196; }
.rank.top3 { color: #b0713a; }
.mine-alert { margin-top: 12px; }
:deep(.mine-row) { background: var(--el-color-success-light-9) !important; }
</style>
