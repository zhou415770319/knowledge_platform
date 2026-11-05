<template>
  <div class="list-page">
    <el-card shadow="never">
      <template #header>
        <div class="head">
          <span>模板审核</span>
          <el-radio-group v-model="status" size="small" @change="load">
            <el-radio-button value="pending">待审</el-radio-button>
            <el-radio-button value="published">已上架</el-radio-button>
            <el-radio-button value="rejected">已驳回</el-radio-button>
            <el-radio-button value="all">全部</el-radio-button>
          </el-radio-group>
        </div>
      </template>

      <el-table :data="items" v-loading="loading" stripe>
        <el-table-column prop="name" label="模板" min-width="150" show-overflow-tooltip />
        <el-table-column prop="code" label="编码" width="170" show-overflow-tooltip />
        <el-table-column prop="author_name" label="提交者" width="110" />
        <el-table-column label="适用范围" width="170">
          <template #default="{ row }">
            <el-tag v-for="s in scopeSubjects(row)" :key="s" size="small" class="mr">{{ s }}</el-tag>
            <el-tag v-if="!(row.manifest?.allowed_subjects ?? []).length" size="small" type="info">全学科</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="结构校验" width="120" align="center">
          <template #default="{ row }">
            <el-tag size="small" :type="row.fileCount ? 'success' : 'danger'">
              {{ row.fileCount ?? '?' }} 文件
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="status" label="状态" width="90" align="center">
          <template #default="{ row }">
            <el-tag size="small" :type="row.status === 'published' ? 'success' : row.status === 'rejected' ? 'danger' : 'warning'">
              {{ statusLabel(row.status) }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="created_at" label="提交时间" width="160">
          <template #default="{ row }">{{ fmt(row.created_at) }}</template>
        </el-table-column>
        <el-table-column label="操作" width="260" fixed="right">
          <template #default="{ row }">
            <template v-if="row.status === 'pending'">
              <el-button size="small" type="success" @click="review(row, true)">通过</el-button>
              <el-button size="small" type="danger" plain @click="review(row, false)">驳回</el-button>
            </template>
            <el-button v-else size="small" @click="showDetail(row)">详情</el-button>
            <el-button size="small" type="danger" text @click="remove(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
      <el-empty v-if="!loading && !items.length" description="没有待审模板" />
    </el-card>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { api, ApiError } from '../../lib/api'
import { useDictStore } from '../../stores/dict'

const dict = useDictStore()
const items = ref<Row[]>([])
const status = ref('pending')
const loading = ref(false)

type Row = {
  id: number
  code: string
  name: string
  author_name: string
  status: string
  manifest: Record<string, unknown>
  fileCount: number | null
  created_at: string
}

onMounted(async () => {
  await dict.load()
  await load()
})

async function load() {
  loading.value = true
  try {
    const r = await api.get<{ items: Row[] }>(`/api/admin/templates?status=${status.value}`)
    items.value = r.items
  } finally {
    loading.value = false
  }
}

function scopeSubjects(row: Row): string[] {
  const codes = (row.manifest?.allowed_subjects as string[]) ?? []
  return codes.map((c) => dict.subjects.find((s) => s.code === c)?.label ?? c)
}

async function review(row: Row, approve: boolean) {
  let note = ''
  if (!approve) {
    const r = await ElMessageBox.prompt('请填写驳回理由', '驳回', { inputPattern: /\S+/, inputErrorMessage: '理由不能为空' })
    note = r.value
  } else {
    await ElMessageBox.confirm(`通过后模板将出现在生成向导与模板市场，确认上架「${row.name}」？`, '上架确认')
  }
  await api.post(`/api/admin/templates/${row.id}/review`, { approve, note })
  ElMessage.success(approve ? '已上架' : '已驳回')
  load()
}

/** 管理员删除模板（任意状态）：已上架模板若被游戏引用会被后端拒绝 */
async function remove(row: Row) {
  try {
    await ElMessageBox.confirm(
      `删除模板「${row.name}」会同时移除上传的文件，且无法恢复。确认删除？`,
      '删除模板',
      { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' },
    )
  } catch {
    return
  }
  try {
    await api.delete(`/api/templates/${row.id}`)
    ElMessage.success('已删除')
    load()
  } catch (e) {
    ElMessage.error(e instanceof ApiError ? e.message : '删除失败')
  }
}

function showDetail(row: Row) {  ElMessageBox.alert(
    `<pre style="white-space:pre-wrap;font-size:12px">${JSON.stringify(row.manifest, null, 2)
      .replace(/</g, '&lt;')}</pre>`,
    `${row.name} · manifest`,
  )
}

function statusLabel(s: string): string {
  return ({ pending: '待审', published: '已上架', rejected: '已驳回' } as Record<string, string>)[s] ?? s
}

function fmt(s: string): string {
  if (!s) return ''
  return s.replace('T', ' ').slice(0, 16)
}
</script>

<style scoped>
.head { display: flex; justify-content: space-between; align-items: center; }
.mr { margin-right: 4px; }
</style>
