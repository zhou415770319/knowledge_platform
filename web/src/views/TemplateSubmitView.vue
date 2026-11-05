<template>
  <div class="list-page">
    <el-card shadow="never">
      <template #header><span>上传游戏模板</span></template>

      <el-alert type="info" :closable="false" class="mb" title="zip 包要求" description="根目录含 manifest.json（name/entry/allowed_subjects/allowed_grades 必填）与入口 HTML；仅静态资源（html/css/js/图片/字体），总体积 ≤ 20MB；上传后需管理员审核上架。" />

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
        :title="`上传成功：${result.code}（${result.fileCount} 个文件，入口 ${result.entryPath}）`"
        description="已进入待审核状态，审核通过后将出现在模板市场与生成向导。" />
    </el-card>

    <el-card shadow="never" class="mt">
      <template #header><span>我的提交</span></template>
      <el-table :data="mine" v-loading="loadingMine" stripe>
        <el-table-column prop="name" label="模板" min-width="150" />
        <el-table-column prop="code" label="编码" width="180" show-overflow-tooltip />
        <el-table-column prop="status" label="状态" width="100" align="center">
          <template #default="{ row }">
            <el-tag size="small" :type="row.status === 'published' ? 'success' : row.status === 'rejected' ? 'danger' : 'warning'">
              {{ statusLabel(row.status) }}
            </el-tag>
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
const result = ref<{ code: string; fileCount: number; entryPath: string } | null>(null)
const mine = ref<Row[]>([])
const loadingMine = ref(false)

type Row = { id: number; name: string; code: string; status: string; created_at: string }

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
    ElMessage.success('上传成功，等待审核')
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
  return ({ pending: '待审', published: '已上架', rejected: '已驳回' } as Record<string, string>)[s] ?? s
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
.head { display: flex; justify-content: space-between; }
.mb { margin-bottom: 14px; }
.mt { margin-top: 16px; }
.submit-row { margin-top: 12px; }
</style>
