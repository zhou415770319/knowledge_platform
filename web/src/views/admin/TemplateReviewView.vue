<template>
  <div class="list-page">
    <!-- 待审 PR（GitHub 市场制：PR 合并 = 上架） -->
    <el-card shadow="never">
      <template #header>
        <div class="head">
          <span>待审 PR（{{ prs.length }}）</span>
          <div>
            <el-button size="small" :loading="loadingPrs" @click="loadPrs">刷新</el-button>
            <el-button size="small" type="primary" :loading="syncing" @click="syncMarket">同步市场清单</el-button>
          </div>
        </div>
      </template>

      <el-alert type="info" :closable="false" class="mb"
        title="投稿者以本人 GitHub 身份提交 PR，合并 PR 即完成上架"
        description="在本页点「合并上架」会自动合并并同步市场清单（需服务端配置 GITHUB_TOKEN）；也可以直接到 GitHub review 合并，合并后约 10 分钟内自动上架。" />

      <el-table :data="prs" v-loading="loadingPrs" stripe>
        <el-table-column prop="number" label="PR" width="70" align="center">
          <template #default="{ row }">
            <el-link type="primary" :href="row.url" target="_blank" rel="noopener">#{{ row.number }}</el-link>
          </template>
        </el-table-column>
        <el-table-column prop="title" label="标题" min-width="220" show-overflow-tooltip />
        <el-table-column prop="author" label="投稿人" width="110" />
        <el-table-column label="文件" width="120" show-overflow-tooltip>
          <template #default="{ row }">{{ row.summary || '—' }}</template>
        </el-table-column>
        <el-table-column prop="createdAt" label="创建时间" width="160">
          <template #default="{ row }">{{ fmt(row.createdAt) }}</template>
        </el-table-column>
        <el-table-column label="操作" width="220" fixed="right">
          <template #default="{ row }">
            <el-button size="small" type="success" @click="merge(row)">合并上架</el-button>
            <el-button size="small" type="danger" plain @click="close(row)">驳回</el-button>
            <el-link type="primary" :href="row.url" target="_blank" rel="noopener" class="gh-link">GitHub ↗</el-link>
          </template>
        </el-table-column>
      </el-table>
      <el-empty v-if="!loadingPrs && !prs.length" description="没有待审 PR" />
    </el-card>

    <!-- 模板列表（D1 视图：已上架 / 已驳回 / 历史待审） -->
    <el-card shadow="never" class="mt">
      <template #header>
        <div class="head">
          <span>模板列表</span>
          <el-radio-group v-model="status" size="small" @change="load">
            <el-radio-button value="submitted">待审核</el-radio-button>
            <el-radio-button value="published">已上架</el-radio-button>
            <el-radio-button value="rejected">已驳回</el-radio-button>
            <el-radio-button value="all">全部</el-radio-button>
          </el-radio-group>
        </div>
      </template>

      <el-table :data="items" v-loading="loading" stripe>
        <el-table-column prop="name" label="模板" min-width="150" show-overflow-tooltip />
        <el-table-column prop="code" label="编码" width="170" show-overflow-tooltip />
        <el-table-column prop="author_name" label="提交者" width="110">
          <template #default="{ row }">{{ row.author_name || '官方' }}</template>
        </el-table-column>
        <el-table-column label="适用范围" width="170">
          <template #default="{ row }">
            <el-tag v-for="s in scopeSubjects(row)" :key="s" size="small" class="mr">{{ s }}</el-tag>
            <el-tag v-if="!(row.manifest?.allowed_subjects ?? []).length" size="small" type="info">全学科</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="文件" width="90" align="center">
          <template #default="{ row }">
            <el-tag size="small" :type="row.fileCount ? 'success' : 'info'">
              {{ row.fileCount ?? '—' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="status" label="状态" width="110" align="center">
          <template #default="{ row }">
            <el-tag size="small" :type="row.status === 'published' ? 'success' : row.status === 'rejected' ? 'danger' : 'warning'">
              {{ statusLabel(row.status) }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="created_at" label="时间" width="150">
          <template #default="{ row }">{{ fmt(row.created_at) }}</template>
        </el-table-column>
        <el-table-column label="操作" width="240" fixed="right">
          <template #default="{ row }">
            <el-link v-if="row.prUrl" type="primary" :href="row.prUrl" target="_blank" rel="noopener" class="mr">PR #{{ row.prNumber }}</el-link>
            <el-button size="small" @click="showDetail(row)">详情</el-button>
            <el-button size="small" type="danger" text @click="remove(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
      <el-empty v-if="!loading && !items.length" description="暂无模板" />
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
const status = ref('submitted')
const loading = ref(false)

const prs = ref<PRRow[]>([])
const loadingPrs = ref(false)
const syncing = ref(false)

type Row = {
  id: number
  code: string
  name: string
  author_name: string
  status: string
  manifest: Record<string, unknown>
  fileCount: number | null
  prUrl?: string | null
  prNumber?: number | null
  is_official: number
  created_at: string
}

type PRRow = {
  number: number
  title: string
  author: string
  createdAt: string
  url: string
  branch: string
  templateCode: string | null
  summary: string
}

onMounted(async () => {
  await dict.load()
  await Promise.all([load(), loadPrs()])
})

async function load() {
  loading.value = true
  try {
    const r = await api.get<{ items: Row[] }>(`/api/admin/templates?status=${status.value}`)
    items.value = r.items
  } catch (e) {
    ElMessage.error(e instanceof ApiError ? e.message : '加载失败')
  } finally {
    loading.value = false
  }
}

async function loadPrs() {
  loadingPrs.value = true
  try {
    const r = await api.get<{ items: PRRow[] }>('/api/admin/templates/prs')
    prs.value = r.items
  } catch (e) {
    ElMessage.error(e instanceof ApiError ? e.message : 'PR 列表加载失败（检查 GITHUB_TOKEN 配置）')
    prs.value = []
  } finally {
    loadingPrs.value = false
  }
}

async function merge(row: PRRow) {
  try {
    await ElMessageBox.confirm(
      `合并 PR #${row.number} 会把模板「${row.title}」发布到市场并加入生成向导，确认？`,
      '合并上架',
      { type: 'warning', confirmButtonText: '合并', cancelButtonText: '取消' },
    )
  } catch {
    return
  }
  try {
    const r = await api.post<{ sync: { synced: number; inserted: number; updated: number } }>(
      `/api/admin/templates/prs/${row.number}/merge`, {},
    )
    ElMessage.success(`已合并并同步：新增 ${r.sync.inserted} / 更新 ${r.sync.updated}`)
    await Promise.all([loadPrs(), load()])
  } catch (e) {
    ElMessage.error(e instanceof ApiError ? e.message : '合并失败')
  }
}

async function close(row: PRRow) {
  try {
    await ElMessageBox.confirm(`驳回会关闭 PR #${row.number}，模板不会上架。确认？`, '驳回', {
      type: 'warning', confirmButtonText: '驳回', cancelButtonText: '取消',
    })
  } catch {
    return
  }
  try {
    await api.post(`/api/admin/templates/prs/${row.number}/close`, {})
    ElMessage.success('已驳回并关闭 PR')
    await Promise.all([loadPrs(), load()])
  } catch (e) {
    ElMessage.error(e instanceof ApiError ? e.message : '关闭失败')
  }
}

async function syncMarket() {
  syncing.value = true
  try {
    const r = await api.post<{ synced: number; inserted: number; updated: number }>('/api/admin/templates/sync', {})
    ElMessage.success(`已同步 ${r.synced} 个模板（新增 ${r.inserted} / 更新 ${r.updated}）`)
    await load()
  } catch (e) {
    ElMessage.error(e instanceof ApiError ? e.message : '同步失败')
  } finally {
    syncing.value = false
  }
}

function scopeSubjects(row: Row): string[] {
  const codes = (row.manifest?.allowed_subjects as string[]) ?? []
  return codes.map((c) => dict.subjects.find((s) => s.code === c)?.label ?? c)
}

/** 管理员删除模板（任意状态）：已上架模板若被游戏引用会被后端拒绝 */
async function remove(row: Row) {
  try {
    await ElMessageBox.confirm(
      `删除模板「${row.name}」会移除平台记录${row.is_official ? '' : '（仓库文件保留）'}，且无法恢复。确认删除？`,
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

function showDetail(row: Row) {
  ElMessageBox.alert(
    `<pre style="white-space:pre-wrap;font-size:12px">${JSON.stringify(row.manifest, null, 2)
      .replace(/</g, '&lt;')}</pre>`,
    `${row.name} · manifest`,
  )
}

function statusLabel(s: string): string {
  return ({ pending: '待审', submitted: '待审核', published: '已上架', rejected: '已驳回' } as Record<string, string>)[s] ?? s
}

function fmt(s: string): string {
  if (!s) return ''
  return s.replace('T', ' ').slice(0, 16)
}
</script>

<style scoped>
.head { display: flex; justify-content: space-between; align-items: center; }
.mr { margin-right: 8px; }
.mb { margin-bottom: 12px; }
.mt { margin-top: 16px; }
.gh-link { margin-left: 8px; }
</style>
