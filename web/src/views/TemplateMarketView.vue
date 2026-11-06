<template>
  <div class="list-page">
    <el-card shadow="never">
      <template #header>
        <div class="head">
          <span>模板市场</span>
          <div class="filters">
            <el-select v-model="subject" placeholder="学科" clearable size="small" style="width: 110px" @change="load">
              <el-option v-for="s in dict.subjects" :key="s.code" :label="s.label" :value="s.code" />
            </el-select>
            <el-select v-model="grade" placeholder="年级" clearable size="small" style="width: 110px" @change="load">
              <el-option v-for="g in dict.grades" :key="g.code" :label="g.label" :value="g.code" />
            </el-select>
            <el-input v-model="keyword" placeholder="搜索模板" size="small" clearable style="width: 180px" />
            <el-button size="small" type="primary" plain @click="router.push('/templates/submit')">上传模板</el-button>
          </div>
        </div>
      </template>

      <el-skeleton v-if="loading && !items.length" :rows="5" animated />
      <el-empty v-else-if="!filtered.length" description="没有匹配的模板" />

      <div v-else class="grid">
        <el-card v-for="t in filtered" :key="t.id" shadow="hover" class="tpl-card">
          <div class="tpl-name">
            <b>{{ t.name }}</b>
            <el-tag v-if="t.isOfficial" size="small" type="success">官方</el-tag>
            <el-tag v-else size="small" type="warning">社区</el-tag>
          </div>
          <div class="tpl-desc">{{ t.description || '—' }}</div>
          <div class="tpl-tags">
            <el-tag size="small" type="info">{{ modeLabel(t.mode) }}</el-tag>
            <el-tag v-for="s in t.allowedSubjects" :key="s" size="small">{{ subjectLabel(s) }}</el-tag>
            <el-tag v-if="!t.allowedSubjects.length" size="small" type="info">全学科</el-tag>
            <el-tag v-if="!t.allowedGrades.length" size="small" type="info" class="ml">全年级</el-tag>
            <el-tag v-for="g in t.allowedGrades" :key="g" size="small" type="warning" class="ml">{{ gradeLabel(g) }}</el-tag>
          </div>
          <div class="tpl-ops">
            <el-button size="small" @click="router.push(`/templates/market/${t.id}/rules`)">规则</el-button>
            <el-button size="small" type="primary" @click="router.push('/games/create')">用它生成</el-button>
            <el-button
              v-if="auth.isAdmin && !t.isOfficial"
              size="small"
              type="danger"
              text
              @click="remove(t)"
            >删除</el-button>
          </div>
        </el-card>
      </div>
    </el-card>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { api, ApiError } from '../lib/api'
import { useDictStore } from '../stores/dict'
import { useAuthStore } from '../stores/auth'

const router = useRouter()
const dict = useDictStore()
const auth = useAuthStore()

type Tpl = {
  id: number
  code: string
  name: string
  mode: string
  category: string
  description: string
  isOfficial: boolean
  allowedSubjects: string[]
  allowedGrades: string[]
}

const items = ref<Tpl[]>([])
const loading = ref(false)
const subject = ref('')
const grade = ref('')
const keyword = ref('')

const filtered = computed(() => {
  const kw = keyword.value.trim().toLowerCase()
  return items.value.filter(
    (t) => !kw || t.name.toLowerCase().includes(kw) || t.description.toLowerCase().includes(kw),
  )
})

onMounted(load)

async function load() {
  loading.value = true
  try {
    await dict.load()
    const q = new URLSearchParams()
    if (subject.value) q.set('subject', subject.value)
    if (grade.value) q.set('grade', grade.value)
    const r = await api.get<{ items: Tpl[] }>(`/api/templates?${q.toString()}`)
    items.value = r.items
  } finally {
    loading.value = false
  }
}

/** 管理员在市场内直接下架并删除模板；被游戏引用时后端会拒绝 */
async function remove(t: Tpl) {
  try {
    await ElMessageBox.confirm(
      `删除模板「${t.name}」会同时移除上传的文件，且无法恢复。确认删除？`,
      '删除模板',
      { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' },
    )
  } catch {
    return
  }
  try {
    await api.delete(`/api/templates/${t.id}`)
    ElMessage.success('已删除')
    load()
  } catch (e) {
    ElMessage.error(e instanceof ApiError ? e.message : '删除失败')
  }
}

const MODE_LABELS: Record<string, string> = {
  quiz: '题目外壳', 'game-native': '知识即游戏元素', hybrid: '混合',
}
function modeLabel(m: string): string {
  return MODE_LABELS[m] ?? m
}
function subjectLabel(code: string): string {
  return dict.subjects.find((s) => s.code === code)?.label ?? code
}
function gradeLabel(code: string): string {
  return dict.grades.find((g) => g.code === code)?.label ?? code
}
</script>

<style scoped>
.head { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; }
.filters { display: flex; gap: 8px; align-items: center; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 14px; }
.tpl-name { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
.tpl-desc { min-height: 40px; color: var(--el-text-color-secondary); font-size: 13px; margin-bottom: 8px; }
.tpl-tags { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 10px; }
.tpl-ops { display: flex; gap: 8px; }
.ml { margin-left: 2px; }
</style>
