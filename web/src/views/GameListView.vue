<template>
  <div class="list-page">
    <el-card shadow="never">
      <template #header>
        <div class="head">
          <span>我的游戏</span>
          <el-button type="primary" @click="router.push('/games/create')">生成游戏</el-button>
        </div>
      </template>

      <el-table :data="items" v-loading="loading" stripe>
        <el-table-column prop="title" label="标题" min-width="180" show-overflow-tooltip />
        <el-table-column label="知识点/题库" width="140" show-overflow-tooltip>
          <template #default="{ row }">{{ row.kp_name }}</template>
        </el-table-column>
        <el-table-column label="模板" width="130">
          <template #default="{ row }">
            {{ row.template_name }}
            <el-tag size="small" type="info" class="ml">{{ row.template_mode }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="难度" width="70" align="center">
          <template #default="{ row }">
            <el-tag size="small" :type="row.difficulty === 1 ? 'success' : row.difficulty === 2 ? 'warning' : 'danger'">
              {{ ['易', '中', '难'][row.difficulty - 1] }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="题量" width="70" align="center">
          <template #default="{ row }">{{ row.question_count }}</template>
        </el-table-column>
        <el-table-column label="游玩 / 可玩" width="110" align="center">
          <template #default="{ row }">
            {{ row.played_total }} / {{ row.play_limit }}
            <el-tag v-if="row.allow_replay" size="small" type="info">可重玩</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="玩家数" width="80" align="center">
          <template #default="{ row }">{{ row.players }}</template>
        </el-table-column>
        <el-table-column prop="created_at" label="创建时间" width="170">
          <template #default="{ row }">{{ fmt(row.created_at) }}</template>
        </el-table-column>
        <el-table-column label="操作" width="250" fixed="right">
          <template #default="{ row }">
            <el-button size="small" @click="copy(row)">复制链接</el-button>
            <el-button size="small" type="primary" @click="router.push(`/games/${row.id}/play`)">试玩</el-button>
            <el-popconfirm title="删除后学生端无法进入该游戏，确定？" @confirm="remove(row)">
              <template #reference>
                <el-button size="small" type="danger" plain>删除</el-button>
              </template>
            </el-popconfirm>
          </template>
        </el-table-column>
      </el-table>

      <el-pagination v-if="total > size" class="pager" layout="prev, pager, next" :total="total"
        :page-size="size" :current-page="page" @current-change="load" />
    </el-card>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { api } from '../lib/api'

const router = useRouter()
const items = ref<GameRow[]>([])
const total = ref(0)
const page = ref(1)
const size = 20
const loading = ref(false)

type GameRow = {
  id: number
  title: string
  share_code: string
  share_url: string
  difficulty: number
  question_count: number
  play_limit: number
  allow_replay: number
  played_total: number
  players: number
  template_name: string
  template_mode: string
  kp_name: string
  created_at: string
}

onMounted(() => load(1))

async function load(p = page.value) {
  page.value = p
  loading.value = true
  try {
    const r = await api.get<{ items: GameRow[]; total: number }>(`/api/games?page=${p}&size=${size}`)
    items.value = r.items
    total.value = r.total
  } finally {
    loading.value = false
  }
}

async function copy(row: GameRow) {
  try {
    await navigator.clipboard.writeText(row.share_url)
    ElMessage.success('分享链接已复制')
  } catch {
    ElMessage.warning('复制失败，请手动复制')
  }
}

async function remove(row: GameRow) {
  await api.delete(`/api/games/${row.id}`)
  ElMessage.success('已删除')
  load(page.value)
}

function fmt(s: string): string {
  if (!s) return ''
  return s.replace('T', ' ').slice(0, 16)
}
</script>

<style scoped>
.head { display: flex; justify-content: space-between; align-items: center; }
.pager { margin-top: 16px; justify-content: flex-end; }
.ml { margin-left: 4px; }
</style>
