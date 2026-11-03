<script setup lang="ts">
/**
 * AI 提示词导入（T035）
 * 流程：选模板 → 复制提示词（去外部 AI 解析教材）→ 粘贴返回 JSON → 校验预览 → 导入
 */
import { ref, computed, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { CopyDocument, Document, Link } from '@element-plus/icons-vue'
import { api } from '../lib/api'
import { useDictStore } from '../stores/dict'
import { PROMPT_TEMPLATES, pickTemplate, renderPrompt, CHINATEXTBOOK_URL } from '../lib/prompt-templates'

type AiRow = {
  name: string
  parentPath?: string
  summary?: string
  examples?: { q: string; a: string }[]
}

const props = defineProps<{ modelValue: boolean }>()
const emit = defineEmits<{
  (e: 'update:modelValue', v: boolean): void
  (e: 'imported'): void
}>()

const dict = useDictStore()

const visible = computed({
  get: () => props.modelValue,
  set: (v: boolean) => emit('update:modelValue', v),
})

const step = ref<1 | 2>(1)
const subject = ref('')
const grade = ref('')
const textbook = ref('')
const templateKey = ref('general')
const rendered = ref('')
const pasted = ref('')
const parseError = ref('')
const rows = ref<AiRow[]>([])
const importing = ref(false)

const currentTemplate = computed(() => PROMPT_TEMPLATES.find((t) => t.key === templateKey.value) ?? pickTemplate(subject.value))

const gradesForSubject = computed(() => {
  const subj = dict.subjects.find((s) => s.code === subject.value)
  const bound = (subj?.meta as { grades?: string[] } | undefined)?.grades
  if (Array.isArray(bound) && bound.length) return dict.grades.filter((g) => bound.includes(g.code))
  return dict.grades
})

watch([subject, templateKey], () => {
  // 模板联动：切换学科时自动挑匹配模板
  templateKey.value = pickTemplate(subject.value).key
})

function buildPrompt() {
  if (!subject.value) {
    ElMessage.warning('请先选择学科')
    return
  }
  rendered.value = renderPrompt(currentTemplate.value, {
    subject: dict.labelOf('subject', subject.value),
    grade: grade.value ? dict.labelOf('grade', grade.value) : '',
    textbook: textbook.value,
  })
}

async function copyPrompt() {
  if (!rendered.value) buildPrompt()
  if (!rendered.value) return
  await navigator.clipboard.writeText(rendered.value)
  ElMessage.success('提示词已复制，去外部 AI 工具粘贴执行')
}

function parsePasted() {
  parseError.value = ''
  rows.value = []
  const raw = pasted.value.trim()
  if (!raw) {
    parseError.value = '请先粘贴 AI 返回的 JSON'
    return
  }
  // 容忍 AI 输出包了 ```json 代码块
  const jsonText = raw.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '')
  try {
    const parsed = JSON.parse(jsonText)
    const list = Array.isArray(parsed) ? parsed : [parsed]
    const valid: AiRow[] = []
    const bad: string[] = []
    list.forEach((item, i) => {
      const name = String(item?.name ?? '').trim()
      if (!name) {
        bad.push(`第 ${i + 1} 条缺少 name`)
        return
      }
      valid.push({
        name,
        parentPath: String(item?.parentPath ?? item?.parent_path ?? '').trim(),
        summary: String(item?.summary ?? '').trim(),
        examples: Array.isArray(item?.examples)
          ? item.examples
              .map((e: { q?: unknown; a?: unknown; question?: unknown; answer?: unknown }) => ({
                q: String(e?.q ?? e?.question ?? '').trim(),
                a: String(e?.a ?? e?.answer ?? '').trim(),
              }))
              .filter((e: { q: string }) => e.q)
          : [],
      })
    })
    if (!valid.length) {
      parseError.value = bad.join('；') || '没有可导入的数据'
      return
    }
    rows.value = valid
    step.value = 2
    if (bad.length) ElMessage.warning(`${bad.length} 条数据有问题已跳过：${bad[0]}`)
  } catch (e) {
    parseError.value = `JSON 解析失败：${(e as Error).message.slice(0, 120)}`
  }
}

async function doImport() {
  if (!subject.value || !grade.value) {
    ElMessage.warning('请先在第一步选择学科和年级')
    step.value = 1
    return
  }
  importing.value = true
  try {
    const files = [
      {
        name: 'ai-import.json',
        content: JSON.stringify(
          rows.value.map((r) => ({ ...r, subject: subject.value, grade: grade.value })),
        ),
      },
    ]
    const pre = await api.post<{ total: number; valid: number; conflicts: unknown[] }>('/api/knowledge/import', { files, dryRun: true })
    if (!pre.valid) {
      ElMessage.error('预检未通过：没有可导入的有效数据')
      return
    }
    const result = await api.post<{ inserted: number; skipped: number }>('/api/knowledge/import', { files, dryRun: false })
    ElMessage.success(`导入完成：新增 ${result.inserted}，跳过 ${result.skipped}`)
    emit('imported')
    visible.value = false
    step.value = 1
    pasted.value = ''
    rows.value = []
  } finally {
    importing.value = false
  }
}
</script>

<template>
  <el-dialog v-model="visible" title="AI 提示词导入知识点" width="760px" destroy-on-close>
    <el-steps :active="step - 1" simple finish-status="success">
      <el-step title="复制提示词" />
      <el-step title="粘贴 JSON 导入" />
    </el-steps>

    <template v-if="step === 1">
      <el-alert type="info" :closable="false" class="flow-tip">
        到外部 AI 工具（如 DeepSeek / 通义）上传教材 PDF，粘贴下方提示词，把返回的 JSON 粘回来即可批量建知识点。
        <el-link :href="CHINATEXTBOOK_URL" target="_blank" type="primary" :icon="Link" class="ctb-link">
          ChinaTextbook 教材下载
        </el-link>
      </el-alert>

      <el-row :gutter="12">
        <el-col :span="8">
          <el-form-item label="学科" required>
            <el-select v-model="subject" placeholder="选择学科">
              <el-option v-for="s in dict.subjects" :key="s.code" :value="s.code" :label="s.label" />
            </el-select>
          </el-form-item>
        </el-col>
        <el-col :span="8">
          <el-form-item label="年级">
            <el-select v-model="grade" placeholder="选择年级">
              <el-option v-for="g in gradesForSubject" :key="g.code" :value="g.code" :label="g.label" />
            </el-select>
          </el-form-item>
        </el-col>
        <el-col :span="8">
          <el-form-item label="教材版本">
            <el-input v-model="textbook" placeholder="如：人教版" />
          </el-form-item>
        </el-col>
      </el-row>

      <el-form-item label="提示词模板">
        <el-select v-model="templateKey">
          <el-option v-for="t in PROMPT_TEMPLATES" :key="t.key" :value="t.key" :label="t.name" />
        </el-select>
        <div class="tpl-desc">{{ currentTemplate.description }}（输出字段：{{ currentTemplate.schemaHint }}）</div>
      </el-form-item>

      <el-input v-model="rendered" type="textarea" :rows="12" readonly placeholder="点击「生成提示词」" />
      <div class="actions">
        <el-button @click="buildPrompt">生成提示词</el-button>
        <el-button type="primary" :icon="CopyDocument" @click="copyPrompt">复制提示词</el-button>
      </div>
    </template>

    <template v-else>
      <el-alert v-if="parseError" :title="parseError" type="error" :closable="false" class="flow-tip" />
      <el-input v-model="pasted" type="textarea" :rows="10" placeholder="粘贴 AI 返回的 JSON 数组" />
      <div class="actions">
        <el-button @click="step = 1">上一步</el-button>
        <el-button type="primary" :icon="Document" @click="parsePasted">解析并预览</el-button>
      </div>
    </template>

    <template v-if="step === 2 && rows.length">
      <el-divider>预览（{{ rows.length }} 条）</el-divider>
      <el-table :data="rows" max-height="260" size="small">
        <el-table-column prop="name" label="知识点" min-width="140" />
        <el-table-column prop="parentPath" label="挂载路径" min-width="160" show-overflow-tooltip />
        <el-table-column label="总结" min-width="180">
          <template #default="{ row }">
            <span class="muted">{{ (row.summary || '—').slice(0, 60) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="示例" width="70">
          <template #default="{ row }">{{ (row.examples ?? []).length }}</template>
        </el-table-column>
      </el-table>
      <div class="actions">
        <el-button @click="step = 1">返回修改</el-button>
        <el-button type="success" :loading="importing" @click="doImport">确认导入 {{ rows.length }} 条</el-button>
      </div>
    </template>
  </el-dialog>
</template>

<style scoped>
.flow-tip {
  margin-bottom: 12px;
}
.ctb-link {
  margin-left: 8px;
  vertical-align: baseline;
}
.tpl-desc {
  font-size: 12px;
  color: var(--el-text-color-secondary);
  margin-top: 4px;
}
.actions {
  margin-top: 12px;
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
.muted {
  color: var(--el-text-color-secondary);
}
</style>
