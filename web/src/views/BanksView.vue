<template>
  <div class="list-page">
    <el-card shadow="never">
      <template #header>
        <div class="head">
          <span>题库管理</span>
          <div class="filters">
            <el-select v-model="subject" placeholder="学科" clearable size="small" style="width: 110px" @change="load">
              <el-option v-for="s in dict.subjects" :key="s.code" :label="s.label" :value="s.code" />
            </el-select>
            <el-input v-model="kw" placeholder="搜索题库名" size="small" clearable style="width: 180px" @keyup.enter="load" />
            <el-button size="small" type="primary" @click="openCreate">新建题库</el-button>
          </div>
        </div>
      </template>

      <el-alert type="info" :closable="false" class="rules-alert">
        <template #title>题库规则说明</template>
        <div class="rules-body">
          <p>· <b>题库与知识点解耦</b>：题目属于题库，知识点仅作归类维度；生成游戏时选题库，自动只取符合游戏模板题型要求的题。</p>
          <p>· <b>子题库</b>：题库可挂到同学科的主题库下（如「数学题库 → 一年级上数学题库」）。生成游戏只选主题库，抽题时自动并入子题库的题；子题库可随时解除关联变为独立题库。</p>
          <p>· <b>题库三种建题方式</b>：从知识点 AI 生成、拍照/PDF 试卷识别（需人工校对）、手动录入。</p>
          <p>· <b>掌握归档</b>：题库可设置"连续答对 3/5/10 次归档"，达标后该题对这个玩家不再抽出（每个学生独立计算）。</p>
        </div>
      </el-alert>

      <el-skeleton v-if="loading && !items.length" :rows="4" animated />
      <el-empty v-else-if="!items.length" description="还没有题库，点右上角新建" />

      <el-table v-else :data="rows" stripe :row-class-name="rowClass">
        <el-table-column prop="name" label="题库名称" min-width="220">
          <template #default="{ row }">
            <span :class="{ 'sub-name': !!row.parentId }">
              <span v-if="row.parentId" class="sub-indent">└</span>
              <el-link type="primary" @click="router.push(`/banks/${row.id}`)"><b>{{ row.name }}</b></el-link>
            </span>
            <el-tag v-if="row.parentId" size="small" type="info" class="ml">子题库</el-tag>
            <el-tag v-if="row.parentName" size="small" class="ml" effect="plain">上级：{{ row.parentName }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="学科" width="90">
          <template #default="{ row }">{{ subjectLabel(row.subjectCode) }}</template>
        </el-table-column>
        <el-table-column label="题量" width="170">
          <template #default="{ row }">
            <b>{{ row.questionCount }}</b> 题
            <el-tag v-if="row.archivedCount" size="small" type="info" class="ml">归档 {{ row.archivedCount }}</el-tag>
            <div v-if="row.subCount" class="sub-count">
              含 {{ row.subCount }} 个子题库 · {{ row.subQuestionCount }} 题
            </div>
          </template>
        </el-table-column>
        <el-table-column label="归档阈值" width="100">
          <template #default="{ row }">
            <el-tag v-if="row.masteryThreshold" size="small" type="warning">连对 {{ row.masteryThreshold }} 次</el-tag>
            <el-tag v-else size="small" type="info">不归档</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="description" label="说明" min-width="140" show-overflow-tooltip />
        <el-table-column label="创建者" width="90">
          <template #default="{ row }">{{ row.ownerName || '系统' }}</template>
        </el-table-column>
        <el-table-column label="操作" width="270" fixed="right">
          <template #default="{ row }">
            <el-button size="small" @click="router.push(`/banks/${row.id}`)">管理</el-button>
            <el-button v-if="canEdit(row)" size="small" @click="openEdit(row)">编辑</el-button>
            <el-button v-if="canEdit(row) && row.parentId" size="small" type="warning" plain @click="unlink(row)">解除关联</el-button>
            <el-button v-if="canEdit(row) && !row.parentId" size="small" type="primary" plain @click="openLink(row)">设为子题库</el-button>
            <el-tooltip v-if="canEdit(row) && row.subCount" content="该题库下还有子题库，请先解除关联" placement="top">
              <el-button size="small" type="danger" plain disabled>删除</el-button>
            </el-tooltip>
            <el-button v-else-if="canEdit(row)" size="small" type="danger" plain @click="remove(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
    </el-card>

    <el-dialog v-model="dlg" :title="editing ? '编辑题库' : '新建题库'" width="480px">
      <el-form label-width="90px">
        <el-form-item label="题库名称" required>
          <el-input v-model="form.name" maxlength="60" placeholder="如：初一数学期中题库" />
        </el-form-item>
        <el-form-item label="学科" required>
          <el-select v-model="form.subjectCode" :disabled="!!editing" style="width: 100%">
            <el-option v-for="s in dict.subjects" :key="s.code" :label="s.label" :value="s.code" />
          </el-select>
        </el-form-item>
        <el-form-item v-if="!editing" label="上级题库">
          <el-select v-model="form.parentId" clearable placeholder="不选 = 独立题库" style="width: 100%">
            <el-option v-for="p in parentCandidates(form.subjectCode, 0)" :key="p.id" :label="p.name" :value="p.id" />
          </el-select>
          <div class="form-tip">挂到同学科主题库下作为子题库（生成游戏时随主库一起抽题）</div>
        </el-form-item>
        <el-form-item label="说明">
          <el-input v-model="form.description" type="textarea" :rows="2" maxlength="300" />
        </el-form-item>
        <el-form-item label="归档阈值">
          <el-radio-group v-model="form.masteryThreshold">
            <el-radio-button :value="0">不归档</el-radio-button>
            <el-radio-button :value="3">连对 3 次</el-radio-button>
            <el-radio-button :value="5">连对 5 次</el-radio-button>
            <el-radio-button :value="10">连对 10 次</el-radio-button>
          </el-radio-group>
          <div class="form-tip">题目被同一玩家连续答对达到次数后归档，该玩家后续游戏不再抽到</div>
        </el-form-item>
        <el-form-item v-if="!editing" label="题量上限">
          <el-input-number v-model="form.bankCap" :min="50" :max="5000" :step="50" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dlg = false">取消</el-button>
        <el-button type="primary" :loading="busy" @click="save">{{ editing ? '保存' : '创建' }}</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="linkDlg" title="设为子题库" width="440px">
      <el-form label-width="90px">
        <el-form-item label="题库">
          <el-tag>{{ linking?.name }}</el-tag>
        </el-form-item>
        <el-form-item label="主题库" required>
          <el-select v-model="linkTarget" placeholder="选择同学科的主题库" style="width: 100%">
            <el-option v-for="p in linkCandidates" :key="p.id" :label="p.name" :value="p.id" />
          </el-select>
          <div class="form-tip">挂为子题库后，该题库不再单独出现在生成游戏的选题列表，其题目随主题库一起抽</div>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="linkDlg = false">取消</el-button>
        <el-button type="primary" :loading="busy" @click="link">确认挂为子题库</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { api, ApiError } from '../lib/api'
import { useDictStore } from '../stores/dict'
import { useAuthStore } from '../stores/auth'

type Bank = {
  id: number
  name: string
  subjectCode: string
  description: string
  ownerId: number | null
  ownerName: string | null
  masteryThreshold: number
  bankCap: number
  questionCount: number
  archivedCount: number
  parentId: number | null
  parentName: string | null
  subCount: number
  subQuestionCount: number
  subArchivedCount: number
}

const router = useRouter()
const dict = useDictStore()
const auth = useAuthStore()

const items = ref<Bank[]>([])
const loading = ref(false)
const subject = ref('')
const kw = ref('')
const dlg = ref(false)
const editing = ref<Bank | null>(null)
const busy = ref(false)
const form = ref({ name: '', subjectCode: '', description: '', masteryThreshold: 3, bankCap: 500, parentId: null as number | null })

const linkDlg = ref(false)
const linking = ref<Bank | null>(null)
const linkTarget = ref<number | null>(null)

onMounted(load)

/** 层级分组：主题库在前、其子题库紧随其后；父库不在当前结果里的子库放末尾 */
const rows = computed<Bank[]>(() => {
  const mains = items.value.filter((b) => !b.parentId)
  const subs = items.value.filter((b) => !!b.parentId)
  const out: Bank[] = []
  for (const m of mains) {
    out.push(m, ...subs.filter((s) => s.parentId === m.id))
  }
  out.push(...subs.filter((s) => !mains.some((m) => m.id === s.parentId)))
  return out
})

/** 可作为上级的主题库候选：同学科、本身是主题库、且自己没有子题库（保持单层） */
function parentCandidates(subjectCode: string, excludeId: number): Bank[] {
  return items.value.filter((b) => b.id !== excludeId && !b.parentId && b.subjectCode === subjectCode && !b.subCount)
}

const linkCandidates = computed(() => (linking.value ? parentCandidates(linking.value.subjectCode, linking.value.id) : []))

function rowClass({ row }: { row: Bank }): string {
  return row.parentId ? 'sub-row' : ''
}

async function load() {
  loading.value = true
  try {
    await dict.load()
    const q = new URLSearchParams()
    if (subject.value) q.set('subject', subject.value)
    if (kw.value.trim()) q.set('kw', kw.value.trim())
    const r = await api.get<{ items: Bank[] }>(`/api/banks?${q.toString()}`)
    items.value = r.items
  } finally {
    loading.value = false
  }
}

function canEdit(b: Bank): boolean {
  return auth.isAdmin || b.ownerId === auth.user?.id
}

function openCreate() {
  editing.value = null
  form.value = { name: '', subjectCode: dict.subjects[0]?.code ?? '', description: '', masteryThreshold: 3, bankCap: 500, parentId: null }
  dlg.value = true
}

function openEdit(b: Bank) {
  editing.value = b
  form.value = { name: b.name, subjectCode: b.subjectCode, description: b.description, masteryThreshold: b.masteryThreshold, bankCap: b.bankCap, parentId: null }
  dlg.value = true
}

function openLink(b: Bank) {
  linking.value = b
  linkTarget.value = null
  linkDlg.value = true
}

async function save() {
  if (!form.value.name.trim()) return ElMessage.warning('请填写题库名称')
  if (!form.value.subjectCode) return ElMessage.warning('请选择学科')
  busy.value = true
  try {
    if (editing.value) {
      await api.patch(`/api/banks/${editing.value.id}`, {
        name: form.value.name, description: form.value.description, masteryThreshold: form.value.masteryThreshold,
      })
      ElMessage.success('已保存')
    } else {
      const r = await api.post<{ id: number }>('/api/banks', {
        name: form.value.name,
        subjectCode: form.value.subjectCode,
        description: form.value.description,
        masteryThreshold: form.value.masteryThreshold,
        bankCap: form.value.bankCap,
        parentId: form.value.parentId,
      })
      ElMessage.success(form.value.parentId ? '子题库已创建' : '题库已创建')
      dlg.value = false
      router.push(`/banks/${r.id}`)
      return
    }
    dlg.value = false
    load()
  } catch (e) {
    ElMessage.error(e instanceof ApiError ? e.message : '保存失败')
  } finally {
    busy.value = false
  }
}

async function link() {
  if (!linking.value || !linkTarget.value) return ElMessage.warning('请选择主题库')
  busy.value = true
  try {
    await api.patch(`/api/banks/${linking.value.id}/parent`, { parentId: linkTarget.value })
    ElMessage.success(`已将「${linking.value.name}」设为子题库`)
    linkDlg.value = false
    load()
  } catch (e) {
    ElMessage.error(e instanceof ApiError ? e.message : '操作失败')
  } finally {
    busy.value = false
  }
}

async function unlink(b: Bank) {
  try {
    await ElMessageBox.confirm(
      `解除关联后，「${b.name}」变为独立题库，可直接用于生成游戏。确认解除？`,
      '解除关联', { type: 'warning', confirmButtonText: '解除', cancelButtonText: '取消' },
    )
  } catch { return }
  try {
    await api.patch(`/api/banks/${b.id}/parent`, { parentId: null })
    ElMessage.success('已解除关联，该题库变为独立题库')
    load()
  } catch (e) {
    ElMessage.error(e instanceof ApiError ? e.message : '操作失败')
  }
}

async function remove(b: Bank) {
  try {
    await ElMessageBox.confirm(
      `删除题库「${b.name}」后，新游戏将不能选择它；已生成的游戏使用题目快照，不受影响。确认删除？`,
      '删除题库', { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' },
    )
  } catch { return }
  try {
    await api.delete(`/api/banks/${b.id}`)
    ElMessage.success('已删除')
    load()
  } catch (e) {
    ElMessage.error(e instanceof ApiError ? e.message : '删除失败')
  }
}

function subjectLabel(code: string): string {
  return dict.subjects.find((s) => s.code === code)?.label ?? code
}
</script>

<style scoped>
.rules-alert { margin-bottom: 14px; }
.rules-body p { margin: 4px 0; font-size: 12px; color: var(--el-text-color-regular); }
.form-tip { font-size: 12px; color: var(--el-text-color-secondary); margin-top: 4px; line-height: 1.4; }
.head { display: flex; justify-content: space-between; align-items: center; }
.filters { display: flex; gap: 8px; }
.sub-indent { margin-right: 4px; color: var(--el-text-color-secondary); }
.sub-name { color: var(--el-text-color-regular); }
.sub-count { font-size: 12px; color: var(--el-text-color-secondary); margin-top: 2px; }
:deep(.sub-row) { background: var(--el-fill-color-lighter); }
.ml { margin-left: 8px; }
</style>
