<script setup lang="ts">
/**
 * 知识点批量导入（T032/T033）
 * JSON / CSV → 预检（错误行 + 冲突）→ 确认导入 → 结果报告
 */
import { ref, computed } from 'vue'
import { ElMessage } from 'element-plus'
import type { UploadFile } from 'element-plus'
import { api } from '../lib/api'

type PreviewResult = {
  total: number
  valid: number
  errors: { row: number; reason: string }[]
  conflicts: { name: string; subject: string; grade: string; existingId: number }[]
  conflictCount: number
}

type ImportResult = { inserted: number; skipped: number; errors: { row: number; reason: string }[] }

const props = defineProps<{ modelValue: boolean }>()
const emit = defineEmits<{
  (e: 'update:modelValue', v: boolean): void
  (e: 'imported'): void
}>()

const visible = computed({
  get: () => props.modelValue,
  set: (v: boolean) => emit('update:modelValue', v),
})

const fileList = ref<UploadFile[]>([])
const previewing = ref(false)
const importing = ref(false)
const preview = ref<PreviewResult | null>(null)
const result = ref<ImportResult | null>(null)

const TEMPLATE_JSON = `[
  {
    "subject": "math",
    "grade": "g3",
    "name": "两位数乘两位数",
    "parentPath": "三年级下册/第四单元",
    "summary": "核心概念：……\\n关键公式：……\\n易错点：……",
    "examples": [{ "q": "25×12=？", "a": "300" }]
  }
]`

const TEMPLATE_CSV = `subject,grade,name,parent_path,summary,example_q,example_a
math,g3,两位数乘两位数,三年级下册/第四单元,"核心概念：……",25×12=？,300`

function downloadTemplate(kind: 'json' | 'csv') {
  const content = kind === 'json' ? TEMPLATE_JSON : TEMPLATE_CSV
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `kp-import-template.${kind}`
  a.click()
  URL.revokeObjectURL(a.href)
}

async function onFileChange() {
  const file = fileList.value[0]?.raw as File | undefined
  preview.value = null
  result.value = null
  if (!file) return
  await runPreview([file])
}

async function runPreview(files: File[]) {
  previewing.value = true
  try {
    const payloads = await Promise.all(
      files.map(async (f) => ({ name: f.name, content: await f.text() })),
    )
    preview.value = await api.post<PreviewResult>('/api/knowledge/import', { files: payloads, dryRun: true })
  } finally {
    previewing.value = false
  }
}

async function doImport() {
  const files = fileList.value.map((f) => f.raw as File).filter(Boolean)
  if (!files.length) return
  importing.value = true
  try {
    const payloads = await Promise.all(files.map(async (f) => ({ name: f.name, content: await f.text() })))
    result.value = await api.post<ImportResult>('/api/knowledge/import', { files: payloads, dryRun: false })
    ElMessage.success(`导入完成：新增 ${result.value.inserted}，跳过 ${result.value.skipped}`)
    emit('imported')
  } finally {
    importing.value = false
  }
}

function reset() {
  fileList.value = []
  preview.value = null
  result.value = null
}
</script>

<template>
  <el-dialog v-model="visible" title="批量导入知识点" width="680px" destroy-on-close @closed="reset">
    <el-alert type="info" :closable="false" class="tip">
      支持 JSON / CSV。字段：subject（学科 code）、grade（年级 code）、name（必填）、parent_path（挂载路径，用 / 分隔）、summary、examples（JSON）或 example_q/example_a。
    </el-alert>

    <div class="tpl-row">
      下载模板：
      <el-button text type="primary" @click="downloadTemplate('json')">JSON 模板</el-button>
      <el-button text type="primary" @click="downloadTemplate('csv')">CSV 模板（Excel 可另存）</el-button>
    </div>

    <el-upload
      v-model:file-list="fileList"
      drag
      accept=".json,.csv"
      :auto-upload="false"
      :limit="5"
      :on-change="onFileChange"
    >
      <el-icon size="36" class="el-icon--upload"><i /></el-icon>
      <div class="el-upload__text">拖拽文件到此处，或 <em>点击选择</em>（.json / .csv，≤5 个）</div>
    </el-upload>

    <template v-if="previewing">
      <el-skeleton :rows="3" animated class="preview-block" />
    </template>

    <template v-else-if="preview">
      <el-divider>预检结果</el-divider>
      <el-descriptions :column="3" size="small" border>
        <el-descriptions-item label="总行数">{{ preview.total }}</el-descriptions-item>
        <el-descriptions-item label="有效">
          <span class="ok">{{ preview.valid }}</span>
        </el-descriptions-item>
        <el-descriptions-item label="冲突（同名跳过）">
          <span :class="preview.conflictCount ? 'warn' : ''">{{ preview.conflictCount }}</span>
        </el-descriptions-item>
      </el-descriptions>

      <el-table v-if="preview.errors.length" :data="preview.errors" size="small" max-height="160" class="preview-block">
        <el-table-column prop="row" label="行" width="70" />
        <el-table-column prop="reason" label="问题" />
      </el-table>
    </template>

    <template v-if="result">
      <el-divider>导入结果</el-divider>
      <el-result
        :icon="result.inserted ? 'success' : 'warning'"
        :title="`新增 ${result.inserted} 条，跳过 ${result.skipped} 条`"
      />
    </template>

    <template #footer>
      <el-button @click="visible = false">关闭</el-button>
      <el-button
        v-if="preview && !result"
        type="primary"
        :loading="importing"
        :disabled="!preview.valid"
        @click="doImport"
      >
        确认导入（{{ preview.valid }} 条有效）
      </el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.tip {
  margin-bottom: 10px;
}
.tpl-row {
  margin-bottom: 10px;
  font-size: 13px;
}
.preview-block {
  margin-top: 12px;
}
.ok {
  color: var(--el-color-success);
  font-weight: 600;
}
.warn {
  color: var(--el-color-warning);
  font-weight: 600;
}
</style>
