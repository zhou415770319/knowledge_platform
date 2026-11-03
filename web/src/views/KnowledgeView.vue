<script setup lang="ts">
/**
 * 知识点管理主页面（T030）
 * 左：懒加载树；右：分页列表（学科/年级/关键字筛选、批量删除、管理题库入口、
 *     批量导入 / AI 提示词导入 / 投稿新知识点）
 */
import { ref, computed, onMounted } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Plus, Upload, MagicStick, Delete, EditPen, Document } from '@element-plus/icons-vue'
import { api } from '../lib/api'
import { useAuthStore } from '../stores/auth'
import { useDictStore } from '../stores/dict'
import { useKnowledgeStore, type KpTreeNode } from '../stores/knowledge'
import KnowledgeTree from '../components/KnowledgeTree.vue'
import KpEditDrawer, { type KpEditPayload } from '../components/KpEditDrawer.vue'
import KpImportDialog from '../components/KpImportDialog.vue'
import KpAiImportDialog from '../components/KpAiImportDialog.vue'
import QuestionBankDialog from '../components/QuestionBankDialog.vue'

type KpListItem = {
  id: number
  subject: string
  grade: string
  name: string
  code: string
  parentId: number | null
  level: number
  summaryExcerpt: string
  summaryFull: string
  examplesCount: number
  questionCount: number
  source: string
  updatedAt: string
}

const auth = useAuthStore()
const dict = useDictStore()
const knowledge = useKnowledgeStore()

const isAdmin = computed(() => auth.isAdmin)

/* ---------------- 筛选与列表 ---------------- */
const fSubject = ref('')
const fGrade = ref('')
const fKw = ref('')
const page = ref(1)
const pageSize = ref(20)
const total = ref(0)
const items = ref<KpListItem[]>([])
const loading = ref(false)
const firstLoad = ref(true)
const selectedNode = ref<KpTreeNode | null>(null)

const selected = ref<number[]>([])

const gradesForSubject = computed(() => {
  if (!fSubject.value) return dict.grades
  const subj = dict.subjects.find((s) => s.code === fSubject.value)
  const bound = (subj?.meta as { grades?: string[] } | undefined)?.grades
  if (Array.isArray(bound) && bound.length) return dict.grades.filter((g) => bound.includes(g.code))
  return dict.grades
})

async function loadList(resetPage = false) {
  loading.value = true
  if (resetPage) page.value = 1
  try {
    const qs = new URLSearchParams()
    if (fSubject.value) qs.set('subject', fSubject.value)
    if (fGrade.value) qs.set('grade', fGrade.value)
    if (fKw.value.trim()) qs.set('kw', fKw.value.trim())
    if (selectedNode.value) qs.set('parentId', String(selectedNode.value.id))
    qs.set('page', String(page.value))
    qs.set('pageSize', String(pageSize.value))
    const data = await api.get<{ items: KpListItem[]; total: number }>(`/api/knowledge/list?${qs}`)
    items.value = data.items
    total.value = data.total
  } finally {
    loading.value = false
    firstLoad.value = false
  }
}

function onSelectNode(node: KpTreeNode | null) {
  selectedNode.value = node
  loadList(true)
}

function onFilterChange() {
  if (fSubject.value === '') fGrade.value = ''
  loadList(true)
}

/* ---------------- 批量选择 ---------------- */
function handleSelectionChange(rows: KpListItem[]) {
  selected.value = rows.map((r) => r.id)
}

async function batchDelete() {
  if (!selected.value.length) return
  const preview = await api.post<{ selected: number; found: number }>('/api/knowledge/batch-delete', {
    ids: selected.value,
    confirm: false,
  })
  // 级联影响统计
  const cascade = await api.post<{ kpCount: number; questionCount: number }>('/api/knowledge/cascade-preview', {
    ids: selected.value,
  })

  await ElMessageBox.confirm(
    `选中 ${preview.found} 个知识点，将级联删除：\n知识点（含子级）共 ${cascade.kpCount} 个、关联题目 ${cascade.questionCount} 道。\n删除后不可恢复，确认继续？`,
    '批量删除确认',
    { type: 'warning', confirmButtonText: '确认删除', cancelButtonText: '取消' },
  )
  await api.post('/api/knowledge/batch-delete', { ids: selected.value, confirm: true })
  ElMessage.success('已删除')
  selected.value = []
  await afterWrite()
}

/* ---------------- 编辑抽屉 ---------------- */
const drawerVisible = ref(false)
const editingTarget = ref<KpEditPayload | null>(null)

function openCreate() {
  editingTarget.value = null
  drawerVisible.value = true
}

function openEdit(row: KpListItem) {
  let examples: { q: string; a: string }[] = []
  // 列表只有摘要，完整 examples 需要时再拉详情；这里直接编辑摘要由后端 PUT 处理
  editingTarget.value = {
    id: row.id,
    subject: row.subject,
    grade: row.grade,
    name: row.name,
    code: row.code,
    parentId: row.parentId,
    parentName: '',
    summary: row.summaryFull,
    examples,
    source: row.source,
  }
  drawerVisible.value = true
}

async function afterWrite(parentKeys?: string[]) {
  await knowledge.syncVersion()
  const keys = parentKeys?.length ? parentKeys : selectedNode.value ? [String(selectedNode.value.id)] : []
  treeRef.value?.refresh(keys.length ? keys : ['root'])
  loadList()
}

/* ---------------- 弹窗 ---------------- */
const importVisible = ref(false)
const aiImportVisible = ref(false)
const treeRef = ref<InstanceType<typeof KnowledgeTree>>()

/* ---------------- 题库入口 ---------------- */
const bankKpId = ref<number | null>(null)
const bankVisible = ref(false)

function openQuestions(row: KpListItem) {
  bankKpId.value = row.id
  bankVisible.value = true
}

onMounted(async () => {
  await dict.load()
  loadList()
})
</script>

<template>
  <div class="kp-page">
    <div class="kp-page__tree">
      <KnowledgeTree ref="treeRef" @select="onSelectNode" />
    </div>

    <div class="kp-page__main">
      <div class="toolbar">
        <el-select v-model="fSubject" placeholder="学科" clearable style="width: 130px" @change="onFilterChange">
          <el-option v-for="s in dict.subjects" :key="s.code" :value="s.code" :label="s.label" />
        </el-select>
        <el-select v-model="fGrade" placeholder="年级" clearable style="width: 130px" @change="onFilterChange">
          <el-option v-for="g in gradesForSubject" :key="g.code" :value="g.code" :label="g.label" />
        </el-select>
        <el-input
          v-model="fKw"
          placeholder="搜索名称 / 总结"
          clearable
          style="width: 220px"
          @keyup.enter="onFilterChange"
          @clear="onFilterChange"
        >
          <template #append>
            <el-button @click="onFilterChange">搜索</el-button>
          </template>
        </el-input>

        <div class="toolbar__spacer" />
        <el-button v-if="selected.length" type="danger" plain :icon="Delete" @click="batchDelete">
          批量删除（{{ selected.length }}）
        </el-button>
        <el-button :icon="Upload" @click="importVisible = true">批量导入</el-button>
        <el-button :icon="MagicStick" @click="aiImportVisible = true">AI 提示词导入</el-button>
        <el-button type="primary" :icon="Plus" @click="openCreate">新建知识点</el-button>
      </div>

      <div v-if="selectedNode" class="node-banner">
        当前节点：<b>{{ selectedNode.name }}</b>
        <el-link type="primary" class="banner-clear" @click="onSelectNode(null)">查看全部</el-link>
      </div>

      <el-skeleton v-if="firstLoad" :rows="8" animated class="skeleton" />
      <template v-else>
        <el-table
          v-loading="loading"
          :data="items"
          @selection-change="handleSelectionChange"
        >
          <el-table-column type="selection" width="42" />
          <el-table-column prop="name" label="知识点" min-width="160" show-overflow-tooltip>
            <template #default="{ row }">
              <span class="kp-name">{{ row.name }}</span>
              <el-tag v-if="row.source === 'import'" size="small" type="info" effect="plain">导入</el-tag>
            </template>
          </el-table-column>
          <el-table-column label="学科 / 年级" width="140">
            <template #default="{ row }">
              {{ dict.labelOf('subject', row.subject) }} / {{ dict.labelOf('grade', row.grade) }}
            </template>
          </el-table-column>
          <el-table-column label="总结" min-width="220">
            <template #default="{ row }">
              <span v-if="row.summaryExcerpt" class="muted">{{ row.summaryExcerpt }}</span>
              <span v-else class="muted">—</span>
            </template>
          </el-table-column>
          <el-table-column label="示例" width="64" align="center">
            <template #default="{ row }">{{ row.examplesCount }}</template>
          </el-table-column>
          <el-table-column label="题量" width="80" align="center">
            <template #default="{ row }">
              <el-badge :value="row.questionCount" :hidden="!row.questionCount" type="primary" class="q-badge">
                <el-button size="small" text type="primary" :icon="EditPen" @click="openQuestions(row)">题库</el-button>
              </el-badge>
            </template>
          </el-table-column>
          <el-table-column label="操作" width="90" fixed="right">
            <template #default="{ row }">
              <el-button text type="primary" :disabled="row.source !== 'manual' && !isAdmin" @click="openEdit(row)">
                编辑
              </el-button>
            </template>
          </el-table-column>
        </el-table>

        <div class="pager">
          <el-pagination
            v-model:current-page="page"
            v-model:page-size="pageSize"
            :total="total"
            layout="total, sizes, prev, pager, next"
            :page-sizes="[20, 50, 100]"
            @current-change="() => loadList()"
            @size-change="() => loadList(true)"
          />
        </div>
      </template>
    </div>

    <KpEditDrawer v-model="drawerVisible" :target="editingTarget" :default-parent="selectedNode" @saved="afterWrite" />
    <KpImportDialog v-model="importVisible" @imported="() => afterWrite(['root'])" />
    <KpAiImportDialog v-model="aiImportVisible" @imported="() => afterWrite(['root'])" />
    <QuestionBankDialog v-model="bankVisible" :kp-id="bankKpId" @changed="() => loadList()" />
  </div>
</template>

<style scoped>
.kp-page {
  display: flex;
  gap: 16px;
  height: 100%;
  min-height: 0;
}
.kp-page__tree {
  width: 320px;
  flex-shrink: 0;
  background: var(--el-bg-color);
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px;
  padding: 12px;
  overflow: auto;
}
.kp-page__main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.toolbar {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}
.toolbar__spacer {
  flex: 1;
}
.node-banner {
  margin-bottom: 10px;
  font-size: 13px;
  color: var(--el-text-color-regular);
}
.banner-clear {
  margin-left: 10px;
  font-size: 12px;
}
.skeleton {
  background: var(--el-bg-color);
  border-radius: 8px;
  padding: 16px;
}
.muted {
  color: var(--el-text-color-secondary);
  font-size: 13px;
}
.kp-name {
  margin-right: 6px;
}
.q-badge :deep(.el-badge__content) {
  top: 8px;
  right: 22px;
}
.pager {
  margin-top: 12px;
  display: flex;
  justify-content: flex-end;
}
</style>
