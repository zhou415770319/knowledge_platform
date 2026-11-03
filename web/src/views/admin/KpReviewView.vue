<script setup lang="ts">
/**
 * 投稿审核（T037，管理员）
 * tab：待审 / 已通过 / 已驳回；批量通过、驳回填理由；重复名提示
 */
import { ref, computed, onMounted } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { api } from '../../lib/api'
import { useAuthStore } from '../../stores/auth'
import { useDictStore } from '../../stores/dict'

type Submission = {
  id: number
  subject: string
  grade: string
  name: string
  parentKpId: number | null
  summary: string
  examples: { q: string; a: string }[]
  submitterName: string
  status: 'pending' | 'approved' | 'rejected' | string
  reviewNote: string | null
  mergedKpId: number | null
  duplicateOfExisting?: boolean
  createdAt: string
  reviewedAt: string | null
}

const auth = useAuthStore()
const dict = useDictStore()

const tab = ref<'pending' | 'approved' | 'rejected'>('pending')
const items = ref<Submission[]>([])
const loading = ref(false)
const checked = ref<Submission[]>([])

const pending = computed(() => items.value.filter((i) => i.status === 'pending'))

async function load() {
  loading.value = true
  try {
    const data = await api.get<{ items: Submission[] }>(`/api/kp-submissions/admin/list?status=${tab.value}`)
    items.value = data.items
    checked.value = []
  } finally {
    loading.value = false
  }
}

function statusTag(s: Submission['status']) {
  if (s === 'pending') return { label: '待审', type: 'warning' as const }
  if (s === 'approved') return { label: '已通过', type: 'success' as const }
  return { label: '已驳回', type: 'danger' as const }
}

async function approveMany() {
  const list = checked.value.filter((s) => s.status === 'pending')
  if (!list.length) return
  await ElMessageBox.confirm(`将通过 ${list.length} 条投稿并并入知识点树，确认？`, '批量通过', {
    type: 'info',
    confirmButtonText: '确认通过',
  })
  const r = await api.post<{ results: { action: string }[] }>('/api/kp-submissions/review', {
    decisions: list.map((s) => ({ id: s.id, action: 'approve' })),
  })
  const okCount = r.results.filter((x) => x.action === 'approved').length
  ElMessage.success(`已通过 ${okCount} 条`)
  load()
}

async function rejectOne(row: Submission) {
  const { value } = await ElMessageBox.prompt('请输入驳回理由（投稿人可见）', `驳回「${row.name}」`, {
    inputPlaceholder: '如：与已有知识点重复 / 内容有误',
    confirmButtonText: '驳回',
    cancelButtonText: '取消',
  })
  await api.post('/api/kp-submissions/review', { decisions: [{ id: row.id, action: 'reject', note: value || '' }] })
  ElMessage.success('已驳回')
  load()
}

async function approveOne(row: Submission) {
  if (row.duplicateOfExisting) {
    await ElMessageBox.confirm(
      '知识库中已存在同名知识点，通过后将直接关联到该知识点（不会重复创建）。继续？',
      '重复提示',
      { type: 'warning', confirmButtonText: '仍要通过' },
    )
  }
  await api.post('/api/kp-submissions/review', { decisions: [{ id: row.id, action: 'approve' }] })
  ElMessage.success('已通过并并入知识树')
  load()
}

onMounted(async () => {
  await dict.load()
  load()
})
</script>

<template>
  <div class="review-page">
    <el-tabs v-model="tab" @tab-change="load">
      <el-tab-pane label="待审" name="pending" />
      <el-tab-pane label="已通过" name="approved" />
      <el-tab-pane label="已驳回" name="rejected" />
    </el-tabs>

    <div v-if="tab === 'pending'" class="batch-bar">
      <el-button type="success" :disabled="!checked.filter((s) => s.status === 'pending').length" @click="approveMany">
        批量通过（{{ checked.filter((s) => s.status === 'pending').length }}）
      </el-button>
    </div>

    <el-table v-loading="loading" :data="items" @selection-change="(rows: Submission[]) => (checked = rows)">
      <el-table-column v-if="tab === 'pending'" type="selection" width="42" />
      <el-table-column prop="name" label="知识点" min-width="150" show-overflow-tooltip>
        <template #default="{ row }">
          {{ row.name }}
          <el-tooltip v-if="row.duplicateOfExisting" content="知识库已存在同名知识点">
            <el-tag size="small" type="warning" effect="plain">重名</el-tag>
          </el-tooltip>
        </template>
      </el-table-column>
      <el-table-column label="学科 / 年级" width="140">
        <template #default="{ row }">
          {{ dict.labelOf('subject', row.subject) }} / {{ dict.labelOf('grade', row.grade) }}
        </template>
      </el-table-column>
      <el-table-column prop="submitterName" label="投稿人" width="110" />
      <el-table-column label="总结" min-width="200">
        <template #default="{ row }">
          <span class="muted">{{ (row.summary || '—').slice(0, 80) }}</span>
        </template>
      </el-table-column>
      <el-table-column label="示例" width="64" align="center">
        <template #default="{ row }">{{ (row.examples ?? []).length }}</template>
      </el-table-column>
      <el-table-column label="状态" width="90">
        <template #default="{ row }">
          <el-tag size="small" :type="statusTag(row.status).type">{{ statusTag(row.status).label }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column label="审核备注" min-width="120">
        <template #default="{ row }">
          <span class="muted">{{ row.reviewNote || '—' }}</span>
        </template>
      </el-table-column>
      <el-table-column v-if="tab === 'pending'" label="操作" width="150" fixed="right">
        <template #default="{ row }">
          <el-button size="small" type="success" @click="approveOne(row)">通过</el-button>
          <el-button size="small" type="danger" plain @click="rejectOne(row)">驳回</el-button>
        </template>
      </el-table-column>
    </el-table>
  </div>
</template>

<style scoped>
.batch-bar {
  margin-bottom: 10px;
}
.muted {
  color: var(--el-text-color-secondary);
  font-size: 13px;
}
</style>
