<template>
  <div class="dashboard">
    <!-- 快捷操作（按权限显隐） -->
    <div class="quick-actions">
      <el-button type="primary" @click="router.push('/games/create')">
        <el-icon class="mr"><MagicStick /></el-icon>生成游戏
      </el-button>
      <el-button @click="router.push('/knowledge')">
        <el-icon class="mr"><Collection /></el-icon>知识点管理
      </el-button>
      <el-button @click="router.push('/games')">
        <el-icon class="mr"><Files /></el-icon>我的游戏
      </el-button>
      <template v-if="isAdmin">
        <el-button @click="router.push('/admin/knowledge')">
          <el-icon class="mr"><Download /></el-icon>默认知识点导入
        </el-button>
        <el-button @click="router.push('/admin/ai')">
          <el-icon class="mr"><Cpu /></el-icon>AI 服务配置
        </el-button>
      </template>
    </div>

    <!-- 待办告警 -->
    <el-alert
      v-for="t in todoItems"
      :key="t.type"
      class="todo-alert"
      type="warning"
      show-icon
      :closable="false"
    >
      <template #title>
        {{ t.label }}：<b>{{ t.count }}</b> 条
        <el-link type="primary" class="todo-link" @click="router.push(t.link)">去处理</el-link>
      </template>
    </el-alert>

    <!-- 统计卡片 -->
    <el-card shadow="never" class="block">
      <template #header>
        <div class="head">
          <span>数据概览{{ scopeLabel }}</span>
          <el-button v-if="stats.error" size="small" @click="stats.load()">重试</el-button>
        </div>
      </template>
      <el-skeleton v-if="stats.loading && !statsData" :rows="2" animated />
      <el-alert v-else-if="stats.error" type="error" :title="stats.error" :closable="false" />
      <template v-else-if="statsData">
        <div class="stat-grid">
          <div class="stat"><div class="num">{{ statsData.games }}</div><div class="lbl">游戏数</div></div>
          <div class="stat"><div class="num">{{ statsData.attempts }}</div><div class="lbl">游玩人次</div></div>
          <div class="stat"><div class="num">{{ statsData.players }}</div><div class="lbl">玩家数</div></div>
          <div class="stat"><div class="num">{{ statsData.knowledgePoints }}</div><div class="lbl">知识点</div></div>
          <div class="stat"><div class="num">{{ statsData.questions }}</div><div class="lbl">题库题目</div></div>
        </div>
        <div v-if="statsData.subjectDist.length" class="subject-dist">
          <div class="dist-title">学科分布（按游戏数）</div>
          <div v-for="d in statsData.subjectDist" :key="d.subject" class="dist-row">
            <span class="dist-label">{{ subjectLabel(d.subject) }}</span>
            <div class="dist-bar-wrap">
              <div class="dist-bar" :style="{ width: distPct(d.n) + '%' }"></div>
            </div>
            <span class="dist-num">{{ d.n }}</span>
          </div>
        </div>
      </template>
    </el-card>

    <!-- 最近游戏 -->
    <el-card shadow="never" class="block">
      <template #header>
        <div class="head">
          <span>最近游戏</span>
          <el-button v-if="recent.error" size="small" @click="recent.load()">重试</el-button>
          <el-button v-else size="small" text type="primary" @click="router.push('/games')">查看全部</el-button>
        </div>
      </template>
      <el-skeleton v-if="recent.loading && !recentItems.length" :rows="4" animated />
      <el-alert v-else-if="recent.error" type="error" :title="recent.error" :closable="false" />
      <el-empty v-else-if="!recentItems.length" description="还没有游戏，去生成一个吧" />
      <el-table v-else :data="recentItems" stripe size="small">
        <el-table-column prop="title" label="标题" min-width="160" show-overflow-tooltip />
        <el-table-column prop="kp_name" label="知识点/题库" width="140" show-overflow-tooltip />
        <el-table-column prop="template_name" label="模板" width="130" show-overflow-tooltip />
        <el-table-column label="游玩" width="70" align="center">
          <template #default="{ row }">{{ row.played_total }}/{{ row.play_limit }}</template>
        </el-table-column>
        <el-table-column label="玩家" width="60" align="center">
          <template #default="{ row }">{{ row.players }}</template>
        </el-table-column>
        <el-table-column prop="created_at" label="创建时间" width="150">
          <template #default="{ row }">{{ fmt(row.created_at) }}</template>
        </el-table-column>
        <el-table-column label="操作" width="140" fixed="right">
          <template #default="{ row }">
            <el-button size="small" @click="copyLink(row)">复制链接</el-button>
            <el-button size="small" type="primary" plain @click="router.push(`/games/${row.id}/play`)">试玩</el-button>
          </template>
        </el-table-column>
      </el-table>
    </el-card>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, shallowRef, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { MagicStick, Collection, Files, Download, Cpu } from '@element-plus/icons-vue'
import { api } from '../lib/api'
import { useAuthStore } from '../stores/auth'

const router = useRouter()
const auth = useAuthStore()
const isAdmin = computed(() => auth.user?.role === 'admin')

type Stats = {
  scope: 'platform' | 'mine'
  games: number
  attempts: number
  players: number
  knowledgePoints: number
  questions: number
  subjectDist: Array<{ subject: string; n: number }>
}
type GameRow = {
  id: number
  title: string
  share_url: string
  kp_name: string
  template_name: string
  question_count: number
  play_limit: number
  played_total: number
  players: number
  created_at: string
}
type Todo = { type: string; label: string; count: number; link: string }

const SUBJECT_LABELS: Record<string, string> = {
  math: '数学', chinese: '语文', english: '英语', science: '科学',
}

/** 模块加载器：每模块独立请求，loading/错误互不阻塞，卡片内可重试 */
function useModule<D>(loader: () => Promise<D>) {
  const data = shallowRef<D | null>(null)
  const loading = ref(false)
  const error = ref('')
  async function load() {
    loading.value = true
    error.value = ''
    try {
      data.value = await loader()
    } catch (e) {
      error.value = e instanceof Error ? e.message : '加载失败'
    } finally {
      loading.value = false
    }
  }
  return { data, loading, error, load }
}

/** reactive 包装使模板中嵌套 ref 自动解包（stats.error 等才不会恒为 truthy） */
const stats = reactive(useModule<Stats>(() => api.get<Stats>('/api/dashboard/stats')))
const recent = reactive(useModule<{ items: GameRow[] }>(() => api.get<{ items: GameRow[] }>('/api/dashboard/recent-games')))
const todos = reactive(useModule<Todo[]>(() => api.get<{ items: Todo[] }>('/api/dashboard/todos').then((r) => r.items)))

const recentItems = computed<GameRow[]>(() => recent.data?.items ?? [])
const todoItems = computed<Todo[]>(() => todos.data ?? [])
const statsData = computed<Stats | null>(() => stats.data)
const scopeLabel = computed(() => (statsData.value ? (statsData.value.scope === 'platform' ? '（全平台）' : '（我的）') : ''))

onMounted(() => {
  stats.load()
  recent.load()
  todos.load()
})

const maxDist = computed(() => Math.max(1, ...(statsData.value?.subjectDist ?? []).map((d) => d.n)))
function distPct(n: number): number {
  return Math.round((n / maxDist.value) * 100)
}
function subjectLabel(code: string): string {
  return SUBJECT_LABELS[code] ?? code
}

async function copyLink(row: GameRow) {
  try {
    await navigator.clipboard.writeText(row.share_url)
    ElMessage.success('分享链接已复制')
  } catch {
    ElMessage.warning('复制失败，请手动复制')
  }
}

function fmt(s: string): string {
  if (!s) return ''
  return s.replace('T', ' ').slice(0, 16)
}
</script>

<style scoped>
.dashboard { display: flex; flex-direction: column; gap: 16px; }
.quick-actions { display: flex; flex-wrap: wrap; gap: 0; }
.mr { margin-right: 6px; }
.todo-alert { margin: 0; }
.todo-link { margin-left: 8px; vertical-align: baseline; }
.block { width: 100%; }
.head { display: flex; justify-content: space-between; align-items: center; }
.stat-grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 12px; margin-bottom: 16px; }
.stat { background: var(--el-fill-color-light); border-radius: 8px; padding: 16px; text-align: center; }
.stat .num {
  font-size: 26px;
  font-weight: 700;
  background-image: var(--kp-grad-hero);
  -webkit-background-clip: text;
  background-clip: text;
  -webkit-text-fill-color: transparent;
  color: transparent;
}
.stat .lbl { margin-top: 4px; font-size: 13px; color: var(--el-text-color-secondary); }
.subject-dist { border-top: 1px solid var(--el-border-color-lighter); padding-top: 12px; }
.dist-title { font-size: 13px; color: var(--el-text-color-secondary); margin-bottom: 8px; }
.dist-row { display: flex; align-items: center; gap: 10px; margin-bottom: 6px; }
.dist-label { width: 48px; text-align: right; font-size: 13px; flex-shrink: 0; }
.dist-bar-wrap { flex: 1; height: 14px; background: var(--el-fill-color); border-radius: 7px; overflow: hidden; }
.dist-bar { height: 100%; background: var(--el-color-primary); border-radius: 7px; transition: width 0.4s; }
.dist-num { width: 36px; font-size: 13px; }
</style>
