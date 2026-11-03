<template>
  <div class="page">
    <el-alert type="warning" :closable="false" class="mb12" title="数据授权提示">
      <div class="alert-body">
        默认知识点来自开源仓库
        <b>congcong-school</b>：代码为 MIT，但作者明确说明 MIT 不授予教材内容使用权——大纲与题目解析自人教版/统编版教材。
        <b>教学 / 研究用途可免费使用</b>；若平台商业化，需替换为自建内容或取得出版社/作者授权。
        所有导入数据均打 <code>source=import</code> 标记，可整体清空替换。
      </div>
    </el-alert>

    <el-card shadow="never" class="mb12">
      <template #header>
        <div class="card-head">
          <span class="card-title">数据源</span>
          <el-button size="small" @click="loadSource">刷新</el-button>
        </div>
      </template>
      <el-descriptions :column="3" size="small" border>
        <el-descriptions-item label="仓库">
          <a :href="source.repo" target="_blank" rel="noreferrer">{{ source.name }}</a>
        </el-descriptions-item>
        <el-descriptions-item label="版本">{{ source.release }}</el-descriptions-item>
        <el-descriptions-item label="许可">{{ source.license }}</el-descriptions-item>
        <el-descriptions-item label="已导入版本">{{ dataset.version || '未导入' }}</el-descriptions-item>
        <el-descriptions-item label="知识点">{{ dataset.kpCount }}</el-descriptions-item>
        <el-descriptions-item label="题库">{{ dataset.questionCount }}</el-descriptions-item>
      </el-descriptions>
      <div class="source-tip">
        获取数据：在本地执行 <code>node scripts/fetch-congcong.mjs --subject math</code>（走 GitHub Release，自动整理成
        <code>data/congcong/math</code>），然后选择该目录上传；也可直接上传已解压的
        <code>books/&lt;bookId&gt;/outline.json</code> 与 <code>lessons/*.json</code>。
      </div>
    </el-card>

    <el-card shadow="never" class="mb12">
      <template #header>
        <div class="card-head">
          <div>
            <span class="card-title">选择数据文件</span>
            <span class="hint">支持整目录上传（推荐），或手动多选 JSON</span>
          </div>
          <div class="head-actions">
            <el-button size="small" @click="dirInput?.click()">选择目录</el-button>
            <el-button size="small" @click="fileInput?.click()">选择文件</el-button>
            <el-button size="small" :disabled="!files.length" @click="clearFiles">清空</el-button>
          </div>
        </div>
      </template>

      <input ref="dirInput" type="file" webkitdirectory multiple class="hidden-input" @change="onPick" />
      <input ref="fileInput" type="file" accept=".json" multiple class="hidden-input" @change="onPick" />

      <el-empty v-if="!files.length" description="还没有选择文件" :image-size="70" />
      <template v-else>
        <div class="file-summary">
          已选 <b>{{ files.length }}</b> 个文件，共 <b>{{ sizeText }}</b>
          <span class="hint">（{{ bookCount }} 本书：{{ bookList }}）</span>
        </div>
        <el-table :data="filePreview" size="small" max-height="220">
          <el-table-column prop="name" label="文件" show-overflow-tooltip />
          <el-table-column prop="size" label="大小" width="110" />
        </el-table>
      </template>

      <div class="actions">
        <el-button type="primary" :loading="previewing" :disabled="!files.length" @click="doPreview">预检</el-button>
        <el-button v-if="preview" :loading="running" @click="runImport">
          {{ running ? '导入中…' : '开始导入' }}
        </el-button>
      </div>
    </el-card>

    <el-card v-if="preview" shadow="never" class="mb12">
      <template #header>
        <div class="card-head">
          <span class="card-title">预检报告</span>
          <el-tag size="small" type="info">载荷 {{ (preview.preview.payloadBytes / 1024 / 1024).toFixed(2) }}MB</el-tag>
        </div>
      </template>

      <el-row :gutter="12" class="stats">
        <el-col :span="4"><div class="stat"><div class="num">{{ preview.preview.books }}</div><div class="lbl">册</div></div></el-col>
        <el-col :span="4"><div class="stat"><div class="num">{{ preview.preview.units }}</div><div class="lbl">单元</div></div></el-col>
        <el-col :span="4"><div class="stat"><div class="num">{{ preview.preview.kps }}</div><div class="lbl">知识点</div></div></el-col>
        <el-col :span="4"><div class="stat"><div class="num">{{ preview.preview.questions }}</div><div class="lbl">题目</div></div></el-col>
        <el-col :span="4"><div class="stat"><div class="num c-new">{{ preview.preview.kpNew }}</div><div class="lbl">新增</div></div></el-col>
        <el-col :span="4"><div class="stat"><div class="num c-upd">{{ preview.preview.kpUpdated }}</div><div class="lbl">更新</div></div></el-col>
      </el-row>

      <el-alert
        v-if="preview.parse.skippedFiles?.length"
        type="warning"
        :closable="false"
        class="mb8"
        :title="`有 ${preview.parse.skippedFiles.length} 个文件被跳过`"
      >
        <div v-for="s in preview.parse.skippedFiles.slice(0, 5)" :key="s.name" class="skip-line">
          {{ s.name }} — {{ s.reason }}
        </div>
      </el-alert>

      <el-table :data="preview.books" size="small" max-height="320">
        <el-table-column prop="title" label="册" width="130" />
        <el-table-column prop="subject" label="学科" width="90" />
        <el-table-column prop="grade" label="年级" width="70" />
        <el-table-column prop="units" label="单元" width="70" />
        <el-table-column prop="kps" label="知识点" width="80" />
        <el-table-column prop="questions" label="题目" width="80" />
        <el-table-column label="变化" min-width="180">
          <template #default="{ row }">
            <el-tag v-if="row.kpNew" size="small" type="success" class="tag-gap">新增 {{ row.kpNew }}</el-tag>
            <el-tag v-if="row.kpUpdated" size="small" type="warning" class="tag-gap">更新 {{ row.kpUpdated }}</el-tag>
            <el-tag v-if="row.kpSame" size="small" type="info" class="tag-gap">跳过 {{ row.kpSame }}</el-tag>
          </template>
        </el-table-column>
      </el-table>
    </el-card>

    <el-card v-if="progress" shadow="never" class="mb12">
      <template #header>
        <div class="card-head">
          <span class="card-title">导入进度</span>
          <span class="hint">{{ progress.cursor }} / {{ progress.total }} 册</span>
        </div>
      </template>
      <el-progress :percentage="Math.round((progress.cursor / Math.max(progress.total, 1)) * 100)" :status="progress.done ? 'success' : undefined" />
      <div class="run-stats">
        本次新增知识点 <b>{{ stats.kpNew }}</b>、更新 <b>{{ stats.kpUpdated }}</b>、新题 <b>{{ stats.qNew }}</b>、题目去重跳过
        <b>{{ stats.qSame }}</b>
      </div>
      <div v-if="errors.length" class="errors">
        <div v-for="(e, i) in errors.slice(-6)" :key="i">· {{ e }}</div>
      </div>
      <el-alert v-if="progress.done" type="success" :closable="false" class="mt8" title="导入完成">
        数据已写入（source=import），重复导入不会产生重复数据（external_ref / 题干哈希双重去重）。知识点树页面在 US2 阶段上线。
      </el-alert>
    </el-card>

    <el-card shadow="never">
      <template #header>
        <span class="card-title">维护</span>
      </template>
      <div class="maint">
        <span class="hint">清空所有 <code>source=import</code> 的知识点与题目（手工创建的内容不受影响）</span>
        <div class="maint-ops">
          <el-input v-model="resetConfirm" placeholder="输入 RESET 确认" size="small" class="reset-input" />
          <el-button size="small" type="danger" :loading="resetting" @click="doReset">清空导入数据</el-button>
        </div>
      </div>
    </el-card>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { api, ApiError } from '../../lib/api'

type RawFile = { name: string; content: string; size: number }
type BookMeta = {
  key: string
  title: string
  subject: string
  grade: string
  units: number
  kps: number
  questions: number
  kpNew: number
  kpUpdated: number
  kpSame: number
}
type Preview = {
  sid: string
  datasetVersion: string
  preview: { books: number; units: number; kps: number; questions: number; kpNew: number; kpUpdated: number; kpSame: number; payloadBytes: number }
  books: BookMeta[]
  parse: { files: number; outlineFiles: number; quizFiles: number; orphanQuizzes: number; autoCreatedKps?: number; skippedFiles: { name: string; reason: string }[] }
}
type RunResp = {
  done: boolean
  cursor: number
  total: number
  processed: string[]
  stats: { kpNew: number; kpUpdated: number; kpSame: number; qNew: number; qSame: number }
  errors: string[]
}

const dirInput = ref<HTMLInputElement>()
const fileInput = ref<HTMLInputElement>()

const files = ref<RawFile[]>([])
const previewing = ref(false)
const preview = ref<Preview | null>(null)
const running = ref(false)
const progress = ref<RunResp | null>(null)
const stats = reactive({ kpNew: 0, kpUpdated: 0, kpSame: 0, qNew: 0, qSame: 0 })
const errors = ref<string[]>([])

const source = reactive({
  name: 'congcong-school',
  repo: 'https://github.com/wuwangzhang1216/congcong-school',
  release: 'v1.8.3',
  license: '',
})
const dataset = reactive({ version: '', kpCount: 0, questionCount: 0 })

const resetConfirm = ref('')
const resetting = ref(false)

const sizeText = computed(() => {
  const bytes = files.value.reduce((n, f) => n + f.size, 0)
  return bytes > 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(2)}MB` : `${(bytes / 1024).toFixed(0)}KB`
})

const bookCount = computed(() => {
  const set = new Set<string>()
  for (const f of files.value) {
    const m = /books\/([^/\\]+)\//.exec(f.name)
    if (m) set.add(m[1])
  }
  return set.size
})

const bookList = computed(() => {
  const set = new Set<string>()
  for (const f of files.value) {
    const m = /books\/([^/\\]+)\//.exec(f.name)
    if (m) set.add(m[1])
  }
  return [...set].slice(0, 6).join('、') + (set.size > 6 ? ' 等' : '')
})

const filePreview = computed(() =>
  files.value.slice(0, 40).map((f) => ({
    name: f.name,
    size: f.size > 1024 ? `${(f.size / 1024).toFixed(0)}KB` : `${f.size}B`,
  })),
)

async function onPick(e: Event) {
  const input = e.target as HTMLInputElement
  const picked = Array.from(input.files ?? []).filter((f) => f.name.endsWith('.json'))
  if (!picked.length) return
  const loaded: RawFile[] = []
  for (const f of picked) {
    const content = await f.text()
    loaded.push({ name: (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name, content, size: f.size })
  }
  files.value = loaded
  preview.value = null
  progress.value = null
  input.value = ''
  ElMessage.success(`已选择 ${loaded.length} 个 JSON 文件`)
}

function clearFiles() {
  files.value = []
  preview.value = null
  progress.value = null
}

async function doPreview() {
  previewing.value = true
  preview.value = null
  progress.value = null
  try {
    preview.value = await api.post<Preview>('/api/admin/import/preview', {
      files: files.value.map((f) => ({ name: f.name, content: f.content })),
      datasetVersion: 'v1.8.3',
    })
    ElMessage.success('预检完成，确认无误后开始导入')
  } catch (e) {
    ElMessage.error(e instanceof ApiError ? e.message : '预检失败')
  } finally {
    previewing.value = false
  }
}

async function runImport() {
  if (!preview.value) return
  running.value = true
  Object.assign(stats, { kpNew: 0, kpUpdated: 0, kpSame: 0, qNew: 0, qSame: 0 })
  errors.value = []
  progress.value = { done: false, cursor: 0, total: preview.value.preview.books, processed: [], stats: { ...stats }, errors: [] }

  try {
    for (let i = 0; i < 500; i++) {
      const res = await api.post<RunResp>('/api/admin/import/run', { sid: preview.value.sid, maxBooks: 2 })
      progress.value = res
      Object.assign(stats, res.stats)
      errors.value = res.errors ?? []
      if (res.done) break
    }
    ElMessage.success('导入完成')
    await loadSource()
  } catch (e) {
    ElMessage.error(e instanceof ApiError ? e.message : '导入失败')
  } finally {
    running.value = false
  }
}

async function doReset() {
  if (resetConfirm.value !== 'RESET') {
    ElMessage.warning('请输入 RESET 确认')
    return
  }
  try {
    await ElMessageBox.confirm('将删除所有导入的知识点与题目，操作不可撤销。', '确认清空', { type: 'warning' })
  } catch {
    return
  }
  resetting.value = true
  try {
    const res = await api.post<{ deleted: number }>('/api/admin/import/reset', { confirm: 'RESET' })
    ElMessage.success(`已清空 ${res.deleted} 条导入节点`)
    resetConfirm.value = ''
    await loadSource()
  } catch (e) {
    ElMessage.error(e instanceof ApiError ? e.message : '清空失败')
  } finally {
    resetting.value = false
  }
}

async function loadSource() {
  try {
    const data = await api.get<{
      source: { name: string; repo: string; release: string; license: string }
      dataset: { version: string; kpCount: number; questionCount: number }
    }>('/api/admin/import/source')
    Object.assign(source, data.source)
    Object.assign(dataset, data.dataset)
  } catch {
    /* 忽略：非关键信息 */
  }
}

onMounted(loadSource)
</script>

<style scoped>
.page { max-width: 1100px; }
.card-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.card-title { font-weight: 600; }
.hint { color: var(--el-text-color-secondary); font-size: 12px; margin-left: 8px; }
.head-actions { display: flex; gap: 8px; }
.hidden-input { display: none; }
.mb12 { margin-bottom: 12px; }
.mb8 { margin-bottom: 8px; }
.mt8 { margin-top: 8px; }
.alert-body { line-height: 1.6; font-size: 12px; }
.source-tip { margin-top: 10px; font-size: 12px; color: var(--el-text-color-secondary); line-height: 1.7; }
.file-summary { margin-bottom: 8px; font-size: 13px; }
.actions { margin-top: 14px; display: flex; gap: 8px; }
.stats { margin-bottom: 12px; }
.stat { background: var(--el-fill-color-light); border-radius: 6px; padding: 10px 0; text-align: center; }
.stat .num { font-size: 20px; font-weight: 600; }
.stat .lbl { font-size: 12px; color: var(--el-text-color-secondary); }
.c-new { color: var(--el-color-success); }
.c-upd { color: var(--el-color-warning); }
.tag-gap { margin-right: 4px; }
.skip-line { font-size: 12px; line-height: 1.6; }
.run-stats { margin-top: 10px; font-size: 13px; color: var(--el-text-color-regular); }
.errors { margin-top: 8px; font-size: 12px; color: var(--el-color-danger); line-height: 1.6; }
.maint { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.maint-ops { display: flex; gap: 8px; align-items: center; }
.reset-input { width: 160px; }
code { background: var(--el-fill-color); padding: 0 4px; border-radius: 3px; }
</style>
