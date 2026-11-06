<template>
  <div class="list-page">
    <el-card shadow="never">
      <template #header><span>上传游戏模板</span></template>

      <el-alert type="info" :closable="false" class="mb" title="zip 包要求" description="根目录含 manifest.json（name/entry/allowed_subjects/allowed_grades 必填，可选 version/mode/category/question_types/data/rules_md）与入口 HTML；仅静态资源（html/css/js/图片/字体），文件数 ≤ 30、总体积 ≤ 20MB。" />

      <el-alert type="warning" :closable="false" class="mb" title="上架流程（GitHub 审核）"
        description="提交后平台会自动创建 Pull Request（无需 GitHub 账号）；管理员在 GitHub review 合并即完成上架，模板随后出现在市场与生成向导（合并后约 10 分钟内自动同步）。" />

      <el-upload
        drag
        accept=".zip"
        :auto-upload="false"
        :limit="1"
        :on-change="onFile"
        :file-list="fileList"
      >
        <el-icon class="el-icon--upload"><UploadFilled /></el-icon>
        <div class="el-upload__text">拖拽 zip 到此处，或 <em>点击选择文件</em></div>
      </el-upload>

      <div class="submit-row">
        <el-button type="primary" :loading="uploading" :disabled="!file" @click="submit">提交审核</el-button>
      </div>

      <el-alert v-if="result" type="success" :closable="false" class="mb"
        :title="`已提交：${result.code}（${result.fileCount} 个文件，入口 ${result.entryPath}）`"
        :description="`已创建 Pull Request #${result.prNumber ?? '-'}，管理员合并后即上架。`">
        <template #default>
          <div class="pr-row">
            <span>已创建 Pull Request #{{ result.prNumber }} —— 管理员合并后自动上架</span>
            <el-link v-if="result.prUrl" type="primary" :href="result.prUrl" target="_blank" rel="noopener">查看 PR ↗</el-link>
          </div>
        </template>
      </el-alert>
    </el-card>

    <el-card shadow="never" class="mt">
      <template #header><span>我的提交</span></template>
      <el-table :data="mine" v-loading="loadingMine" stripe>
        <el-table-column prop="name" label="模板" min-width="150" />
        <el-table-column prop="code" label="编码" width="180" show-overflow-tooltip />
        <el-table-column prop="status" label="状态" width="122" align="center">
          <template #default="{ row }">
            <el-tag size="small" :type="row.status === 'published' ? 'success' : row.status === 'rejected' ? 'danger' : 'warning'">
              {{ statusLabel(row.status) }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="PR" width="80" align="center">
          <template #default="{ row }">
            <el-link v-if="row.prUrl" type="primary" :href="row.prUrl" target="_blank" rel="noopener">#{{ row.prNumber }}</el-link>
            <span v-else class="muted">—</span>
          </template>
        </el-table-column>
        <el-table-column prop="created_at" label="提交时间" width="160">
          <template #default="{ row }">{{ fmt(row.created_at) }}</template>
        </el-table-column>
        <el-table-column label="操作" width="90" align="center">
          <template #default="{ row }">
            <el-button size="small" type="danger" text @click="remove(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
      <el-empty v-if="!loadingMine && !mine.length" description="还没有提交过模板" />
    </el-card>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { UploadFilled } from '@element-plus/icons-vue'
import { api, ApiError } from '../lib/api'

const file = ref<File | null>(null)
const fileList = ref<unknown[]>([])
const uploading = ref(false)
const result = ref<{ code: string; fileCount: number; entryPath: string; prNumber?: number; prUrl?: string } | null>(null)
const mine = ref<Row[]>([])
const loadingMine = ref(false)

type Row = { id: number; name: string; code: string; status: string; created_at: string; prUrl?: string | null; prNumber?: number | null }

onMounted(loadMine)

function onFile(f: { raw?: File }) {
  file.value = f.raw ?? null
}

async function submit() {
  if (!file.value) return
  uploading.value = true
  result.value = null
  try {
    const fd = new FormData()
    fd.append('file', file.value)
    const r = await fetch('/api/templates/submit', { method: 'POST', body: fd, credentials: 'include' })
    const json = await r.json().catch(() => null)
    if (json?.code !== 0) {
      const detail = json?.detail?.missing ? `（缺少：${json.detail.missing.join(', ')}）` : ''
      ElMessage.error(`${json?.message || '上传失败'}${detail}`)
      return
    }
    result.value = json.data
    ElMessage.success('已创建 Pull Request，等待管理员合并上架')
    file.value = null
    fileList.value = []
    loadMine()
  } finally {
    uploading.value = false
  }
}

async function loadMine() {
  loadingMine.value = true
  try {
    const r = await api.get<{ items: Row[] }>('/api/templates/mine/list')
    mine.value = r.items
  } catch {
    mine.value = []
  } finally {
    loadingMine.value = false
  }
}

function statusLabel(s: string): string {
  return ({ pending: '待审', submitted: '待审核（PR）', published: '已上架', rejected: '已驳回' } as Record<string, string>)[s] ?? s
}

/** 删除自己的模板（含 R2 文件）；已被游戏引用或内置模板会被后端拒绝 */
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
    loadMine()
  } catch (e) {
    ElMessage.error(e instanceof ApiError ? e.message : '删除失败')
  }
}

function fmt(s: string): string {
  if (!s) return ''
  return s.replace('T', ' ').slice(0, 16)
}
</script>

<style scoped>
.head { display: flex; justify-content: space-between; align-items: center; }
.mb { margin-bottom: 14px; }
.mt { margin-top: 16px; }
.submit-row { margin-top: 12px; display: flex; align-items: center; gap: 12px; }
.pr-row { display: flex; align-items: center; gap: 12px; margin-top: 4px; }
.muted { color: var(--el-text-color-placeholder); }
</style>
