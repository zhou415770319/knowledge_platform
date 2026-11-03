<script setup lang="ts">
/**
 * 题库管理弹窗（T039/T042/T043）
 * - 表格：题干/类型/难度/来源/使用次数/待抽检标记，按难度/来源筛选、按使用次数排序
 * - 增删改：题干/类型/选项/答案/解析/难度
 * - AI 出题：数量/难度选择 → 结果逐条展示（成功/失败原因）→ 可重试
 * - 低置信抽检：黄色「待抽检」标记 + 通过/驳回
 */
import { ref, computed, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Plus, MagicStick, Delete, Edit, Search, Refresh } from '@element-plus/icons-vue'
import { api } from '../lib/api'
import { useDictStore } from '../stores/dict'

type QOption = { key: string; text: string }

type Question = {
  id: number
  kpId: number
  type: string
  stem: string
  options: QOption[]
  answer: string
  analysis: string
  difficulty: number
  source: string
  useCount: number
  lastUsedAt: string | null
  qualityFlag: string | null
  confidence: number | null
}

type AiItem = { stem: string; ok: boolean; reason?: string; id?: number; confidence?: number; flagged?: boolean }
type AiGenResp = { capped: boolean; bankTotal: number; cap: number; generated: number; rejected: number; items: AiItem[] }

const props = defineProps<{
  modelValue: boolean
  kpId: number | null
  /** 题量变化后通知父页面刷新角标 */
}>()
const emit = defineEmits<{
  (e: 'update:modelValue', v: boolean): void
  (e: 'changed', kpId: number): void
}>()

const dict = useDictStore()

const visible = computed({
  get: () => props.modelValue,
  set: (v: boolean) => emit('update:modelValue', v),
})

/* ---------------- 列表 ---------------- */
const kp = ref<{ id: number; name: string; subject: string; grade: string; summary: string } | null>(null)
const bankTotal = ref(0)
const cap = ref(50)
const items = ref<Question[]>([])
const total = ref(0)
const page = ref(1)
const pageSize = ref(20)
const loading = ref(false)
const fDifficulty = ref<number | null>(null)
const fSource = ref('')
const fKw = ref('')
const sort = ref<'id' | 'use_count'>('id')
const order = ref<'asc' | 'desc'>('desc')
const selected = ref<Question[]>([])

const TYPE_LABEL: Record<string, string> = {
  single: '单选',
  multi: '多选',
  judge: '判断',
  fill: '填空',
  matching: '配对',
  word_order: '连词成句',
}

async function load() {
  if (!props.kpId) return
  loading.value = true
  try {
    const qs = new URLSearchParams()
    qs.set('kpId', String(props.kpId))
    qs.set('page', String(page.value))
    qs.set('pageSize', String(pageSize.value))
    qs.set('sort', sort.value)
    qs.set('order', order.value)
    if (fDifficulty.value) qs.set('difficulty', String(fDifficulty.value))
    if (fSource.value) qs.set('source', fSource.value)
    if (fKw.value.trim()) qs.set('kw', fKw.value.trim())
    const data = await api.get<{
      kp: typeof kp.value
      bankTotal: number
      cap: number
      items: Question[]
      total: number
    }>(`/api/questions?${qs}`)
    kp.value = data.kp
    bankTotal.value = data.bankTotal
    cap.value = data.cap
    items.value = data.items
    total.value = data.total
  } finally {
    loading.value = false
  }
}

watch(
  () => [props.modelValue, props.kpId] as const,
  ([v]) => {
    if (v) {
      page.value = 1
      fDifficulty.value = null
      fSource.value = ''
      fKw.value = ''
      load()
    }
  },
)

function notifyChanged() {
  if (props.kpId) emit('changed', props.kpId)
}

/* ---------------- 编辑 ---------------- */
const editing = ref<null | { id?: number; type: string; stem: string; options: QOption[]; answer: string; analysis: string; difficulty: number }>(null)
const saving = ref(false)

const editingShow = computed({
  get: () => editing.value != null,
  set: (v: boolean) => {
    if (!v) editing.value = null
  },
})

const isChoice = computed(() => editing.value && ['single', 'multi'].includes(editing.value.type))

function openCreate() {
  editing.value = { type: 'single', stem: '', options: optionTemplate(), answer: '', analysis: '', difficulty: 2 }
}

function openEdit(row: Question) {
  editing.value = {
    id: row.id,
    type: row.type,
    stem: row.stem,
    options: row.options?.length ? row.options.map((o) => ({ ...o })) : optionTemplate(),
    answer: row.answer,
    analysis: row.analysis,
    difficulty: row.difficulty,
  }
}

function optionTemplate(): QOption[] {
  return ['A', 'B', 'C', 'D'].map((k) => ({ key: k, text: '' }))
}

function onTypeChange() {
  if (!editing.value) return
  if (['single', 'multi'].includes(editing.value.type) && !editing.value.options.length) {
    editing.value.options = optionTemplate()
  }
}

function addOption() {
  editing.value?.options.push({
    key: String.fromCharCode(65 + editing.value.options.length),
    text: '',
  })
}

async function save() {
  const e = editing.value
  if (!e || !props.kpId) return
  saving.value = true
  try {
    const payload = { kpId: props.kpId, type: e.type, stem: e.stem, options: e.options, answer: e.answer, analysis: e.analysis, difficulty: e.difficulty }
    if (e.id) {
      await api.put(`/api/questions/${e.id}`, payload)
      ElMessage.success('已保存')
    } else {
      await api.post('/api/questions', payload)
      ElMessage.success('已创建')
    }
    editing.value = null
    load()
    notifyChanged()
  } finally {
    saving.value = false
  }
}

async function removeOne(row: Question) {
  await ElMessageBox.confirm(`删除题目「${row.stem.slice(0, 30)}…」？`, '删除确认', { type: 'warning' })
  await api.delete(`/api/questions/${row.id}`)
  ElMessage.success('已删除')
  load()
  notifyChanged()
}

async function batchDelete() {
  if (!selected.value.length) return
  await ElMessageBox.confirm(`删除选中的 ${selected.value.length} 道题？`, '批量删除', { type: 'warning' })
  await api.post('/api/questions/batch-delete', { ids: selected.value.map((q) => q.id) })
  ElMessage.success('已删除')
  load()
  notifyChanged()
}

/* ---------------- AI 出题 ---------------- */
const aiVisible = ref(false)
const aiCount = ref(5)
const aiDifficulty = ref(2)
const aiRunning = ref(false)
const aiResult = ref<null | AiGenResp>(null)

async function runAi() {
  if (!props.kpId) return
  aiRunning.value = true
  aiResult.value = null
  try {
    const result = await api.post<AiGenResp>('/api/questions/ai-generate', {
      kpId: props.kpId,
      count: aiCount.value,
      difficulty: aiDifficulty.value,
    })
    aiResult.value = result
    if (result.generated > 0) {
      load()
      notifyChanged()
    }
  } finally {
    aiRunning.value = false
  }
}

/* ---------------- 抽检 ---------------- */
const reviewSelection = computed(() => selected.value.filter((q) => q.qualityFlag === 'review'))

async function review(action: 'approve' | 'reject') {
  const list = action === 'approve' ? reviewSelection.value : selected.value.filter((q) => q.qualityFlag === 'review')
  if (!list.length) {
    ElMessage.warning('请先勾选「待抽检」的题目')
    return
  }
  if (action === 'reject') {
    await ElMessageBox.confirm(`驳回并删除 ${list.length} 道待抽检题目？`, '抽检驳回', { type: 'warning' })
  }
  await api.post('/api/questions/review', { ids: list.map((q) => q.id), action })
  ElMessage.success(action === 'approve' ? '抽检通过' : '已驳回并删除')
  load()
  notifyChanged()
}
</script>

<template>
  <el-dialog v-model="visible" :title="`题库管理 · ${kp?.name ?? ''}`" width="900px" destroy-on-close top="4vh">
    <template v-if="kp">
      <div class="bank-head">
        <span>{{ dict.labelOf('subject', kp.subject) }} / {{ dict.labelOf('grade', kp.grade) }}</span>
        <el-tag :type="bankTotal >= cap ? 'warning' : 'info'" size="small">
          {{ bankTotal }}/{{ cap }} 题{{ bankTotal >= cap ? '（自动补题已关闭）' : '' }}
        </el-tag>
        <div class="head-spacer" />
        <el-button :icon="MagicStick" type="primary" plain @click="aiVisible = true; aiResult = null">AI 出题</el-button>
        <el-button :icon="Plus" type="primary" @click="openCreate">新建题目</el-button>
      </div>

      <div class="filters">
        <el-select v-model="fDifficulty" placeholder="难度" clearable style="width: 110px" @change="load(); page = 1">
          <el-option :value="1" label="易" />
          <el-option :value="2" label="中" />
          <el-option :value="3" label="难" />
        </el-select>
        <el-select v-model="fSource" placeholder="来源" clearable style="width: 110px" @change="load(); page = 1">
          <el-option value="bank" label="人工" />
          <el-option value="ai" label="AI 生成" />
          <el-option value="import" label="导入" />
        </el-select>
        <el-input v-model="fKw" placeholder="搜索题干 / 解析" clearable style="width: 200px" @keyup.enter="load(); page = 1">
          <template #append>
            <el-button :icon="Search" @click="load(); page = 1" />
          </template>
        </el-input>
        <el-button-group>
          <el-button size="small" :type="sort === 'id' ? 'primary' : ''" @click="sort = 'id'; load()">最新</el-button>
          <el-button size="small" :type="sort === 'use_count' ? 'primary' : ''" @click="sort = 'use_count'; load()">按使用次数</el-button>
          <el-button size="small" @click="order = order === 'desc' ? 'asc' : 'desc'; load()">
            {{ order === 'desc' ? '降序' : '升序' }}
          </el-button>
        </el-button-group>
        <div class="head-spacer" />
        <template v-if="selected.length">
          <el-button v-if="reviewSelection.length" size="small" type="success" plain @click="review('approve')">
            抽检通过（{{ reviewSelection.length }}）
          </el-button>
          <el-button v-if="reviewSelection.length" size="small" type="danger" plain @click="review('reject')">驳回</el-button>
          <el-button size="small" type="danger" :icon="Delete" plain @click="batchDelete">删除（{{ selected.length }}）</el-button>
        </template>
      </div>

      <el-table v-loading="loading" :data="items" max-height="480" @selection-change="(rows: Question[]) => (selected = rows)">
        <el-table-column type="selection" width="40" />
        <el-table-column label="题干" min-width="260">
          <template #default="{ row }">
            <span class="stem">
              <el-tooltip v-if="row.qualityFlag === 'review'" content="低置信 AI 题，待人工抽检（未通过不参与抽题）">
                <el-tag size="small" type="warning" effect="light" class="flag">待抽检</el-tag>
              </el-tooltip>
              {{ row.stem }}
            </span>
          </template>
        </el-table-column>
        <el-table-column label="类型" width="70">
          <template #default="{ row }">{{ TYPE_LABEL[row.type] ?? row.type }}</template>
        </el-table-column>
        <el-table-column label="难度" width="60">
          <template #default="{ row }">
            <el-tag size="small" :type="row.difficulty === 1 ? 'success' : row.difficulty === 2 ? 'info' : 'danger'" effect="plain">
              {{ ['易', '中', '难'][row.difficulty - 1] }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="来源" width="80">
          <template #default="{ row }">
            <el-tag size="small" :type="row.source === 'ai' ? 'primary' : row.source === 'import' ? 'info' : 'success'" effect="plain">
              {{ row.source === 'ai' ? 'AI' : row.source === 'import' ? '导入' : '人工' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="使用次数" width="90" sortable>
          <template #default="{ row }">
            <span :class="{ 'near-expiry': row.useCount >= 2 }">{{ row.useCount }}/3</span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="110" fixed="right">
          <template #default="{ row }">
            <el-button text type="primary" size="small" :icon="Edit" @click="openEdit(row)">编辑</el-button>
            <el-button text type="danger" size="small" :icon="Delete" @click="removeOne(row)" />
          </template>
        </el-table-column>
      </el-table>

      <div class="pager">
        <el-pagination
          v-model:current-page="page"
          v-model:page-size="pageSize"
          :total="total"
          layout="total, prev, pager, next"
          @current-change="load"
        />
      </div>
    </template>

    <!-- 新建/编辑抽屉 -->
    <el-dialog v-model="editingShow" :title="editing?.id ? '编辑题目' : '新建题目'" width="640px" append-to-body destroy-on-close>
      <el-form v-if="editing" label-position="top">
        <el-form-item label="题型" required>
          <el-radio-group v-model="editing.type" @change="onTypeChange">
            <el-radio-button value="single">单选</el-radio-button>
            <el-radio-button value="multi">多选</el-radio-button>
            <el-radio-button value="judge">判断</el-radio-button>
            <el-radio-button value="fill">填空</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="题干" required>
          <el-input v-model="editing.stem" type="textarea" :rows="3" maxlength="500" show-word-limit />
        </el-form-item>

        <template v-if="isChoice">
          <el-form-item :label="`选项（答案填 key，如 A；多选用逗号分隔）`" required>
            <div class="opt-list">
              <div v-for="(o, i) in editing.options" :key="i" class="opt-row">
                <el-input v-model="o.key" style="width: 70px" />
                <el-input v-model="o.text" placeholder="选项内容" />
              </div>
              <el-button text type="primary" :icon="Plus" @click="addOption">添加选项</el-button>
            </div>
          </el-form-item>
        </template>
        <el-form-item v-else-if="editing.type === 'judge'" label="答案" required>
          <el-radio-group v-model="editing.answer">
            <el-radio value="true">正确（true）</el-radio>
            <el-radio value="false">错误（false）</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item v-else label="答案" required>
          <el-input v-model="editing.answer" placeholder="填空答案" />
        </el-form-item>

        <el-form-item label="解析" required>
          <el-input v-model="editing.analysis" type="textarea" :rows="3" placeholder="说清考点与易错点" />
        </el-form-item>
        <el-form-item label="难度" required>
          <el-radio-group v-model="editing.difficulty">
            <el-radio :value="1">易</el-radio>
            <el-radio :value="2">中</el-radio>
            <el-radio :value="3">难</el-radio>
          </el-radio-group>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="editingShow = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="save">保存</el-button>
      </template>
    </el-dialog>

    <!-- AI 出题 -->
    <el-dialog v-model="aiVisible" title="AI 出题（自动沉淀入题库）" width="640px" append-to-body destroy-on-close>
      <el-form inline>
        <el-form-item label="数量">
          <el-input-number v-model="aiCount" :min="1" :max="10" />
        </el-form-item>
        <el-form-item label="难度">
          <el-radio-group v-model="aiDifficulty">
            <el-radio :value="1">易</el-radio>
            <el-radio :value="2">中</el-radio>
            <el-radio :value="3">难</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item>
          <el-button type="primary" :loading="aiRunning" :icon="Refresh" @click="runAi">
            {{ aiResult ? '重新生成' : '生成' }}
          </el-button>
        </el-form-item>
      </el-form>

      <el-alert
        v-if="aiResult?.capped"
        type="warning"
        :closable="false"
        :title="`题库已满 ${aiResult.cap} 题，自动出题已关闭（人工新建不受限）`"
      />
      <template v-else-if="aiResult">
        <el-alert
          :type="aiResult.generated ? 'success' : 'error'"
          :closable="false"
          :title="`成功入库 ${aiResult.generated} 道，被拒 ${aiResult.rejected} 道（重复/校验失败不落库）`"
          class="ai-summary"
        />
        <el-table :data="aiResult.items" size="small" max-height="300">
          <el-table-column label="题干" min-width="220" show-overflow-tooltip>
            <template #default="{ row }">
              <el-tag v-if="row.ok" size="small" type="success" effect="light">已入库</el-tag>
              <el-tag v-else size="small" type="danger" effect="light">被拒</el-tag>
              {{ row.stem || '（空题干）' }}
            </template>
          </el-table-column>
          <el-table-column label="置信度" width="80">
            <template #default="{ row }">{{ row.confidence != null ? row.confidence.toFixed(2) : '—' }}</template>
          </el-table-column>
          <el-table-column label="说明" min-width="150">
            <template #default="{ row }">
              <span v-if="row.flagged" class="flag-hint">低置信，待抽检</span>
              <span v-else-if="!row.ok" class="fail-hint">{{ row.reason }}</span>
              <span v-else class="muted">OK</span>
            </template>
          </el-table-column>
        </el-table>
      </template>
      <el-empty v-else-if="!aiRunning" description="选择数量与难度后点击生成" :image-size="60" />
    </el-dialog>
  </el-dialog>
</template>

<style scoped>
.bank-head {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 10px;
}
.head-spacer {
  flex: 1;
}
.filters {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 10px;
  align-items: center;
}
.stem {
  white-space: normal;
}
.flag {
  margin-right: 6px;
}
.near-expiry {
  color: var(--el-color-warning);
  font-weight: 600;
}
.pager {
  margin-top: 10px;
  display: flex;
  justify-content: flex-end;
}
.opt-list {
  width: 100%;
}
.opt-row {
  display: flex;
  gap: 8px;
  margin-bottom: 8px;
}
.ai-summary {
  margin-bottom: 10px;
}
.flag-hint {
  color: var(--el-color-warning);
}
.fail-hint {
  color: var(--el-color-danger);
  font-size: 12px;
}
.muted {
  color: var(--el-text-color-secondary);
}
</style>
