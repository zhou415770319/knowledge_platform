<script setup lang="ts">
/**
 * 知识点编辑抽屉（T031）
 * 字段：名称 / 编码 / 学科 / 年级 / 上级 / 总结 / 练习示例（多条 q+a）
 */
import { ref, computed, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { Delete, Plus } from '@element-plus/icons-vue'
import { api } from '../lib/api'
import { useDictStore } from '../stores/dict'
import { useKnowledgeStore, type KpTreeNode } from '../stores/knowledge'

export type KpEditPayload = {
  id?: number
  subject: string
  grade: string
  name: string
  code: string
  parentId: number | null
  parentName: string
  summary: string
  examples: { q: string; a: string }[]
  source: string
}

const props = defineProps<{
  modelValue: boolean
  /** 编辑目标；null = 新建 */
  target: KpEditPayload | null
  /** 新建时的默认上级（来自树上选中节点） */
  defaultParent?: KpTreeNode | null
}>()
const emit = defineEmits<{
  (e: 'update:modelValue', v: boolean): void
  (e: 'saved', parentKeys: string[]): void
}>()

const dict = useDictStore()
const knowledge = useKnowledgeStore()

const visible = computed({
  get: () => props.modelValue,
  set: (v: boolean) => emit('update:modelValue', v),
})

const saving = ref(false)
const form = ref<KpEditPayload>(blank())

function blank(): KpEditPayload {
  return {
    subject: '',
    grade: '',
    name: '',
    code: '',
    parentId: null,
    parentName: '',
    summary: '',
    examples: [],
    source: 'manual',
  }
}

watch(
  () => [props.modelValue, props.target, props.defaultParent] as const,
  () => {
    if (!props.modelValue) return
    form.value = props.target ? JSON.parse(JSON.stringify(props.target)) : blank()
    if (!props.target && props.defaultParent) {
      form.value.subject = props.defaultParent.subject
      form.value.grade = props.defaultParent.grade
      form.value.parentId = props.defaultParent.id
      form.value.parentName = props.defaultParent.name
    }
  },
  { immediate: true },
)

/** 可选上级：懒加载搜索（el-tree-select 远程太重，这里用搜索接口） */
const parentOptions = ref<{ id: number; label: string }[]>([])
const parentSearching = ref(false)
async function searchParent(kw: string) {
  if (!kw.trim()) {
    parentOptions.value = []
    return
  }
  parentSearching.value = true
  try {
    const hits = await knowledge.search(kw.trim())
    parentOptions.value = hits.map((h) => ({ id: h.id, label: `${h.name}（${h.subject}/${h.grade}）` }))
  } finally {
    parentSearching.value = false
  }
}

const gradesForSubject = computed(() => {
  const subj = dict.subjects.find((s) => s.code === form.value.subject)
  const bound = (subj?.meta as { grades?: string[] } | undefined)?.grades
  if (Array.isArray(bound) && bound.length) {
    return dict.grades.filter((g) => bound.includes(g.code))
  }
  return dict.grades
})

function addExample() {
  form.value.examples.push({ q: '', a: '' })
}

function removeExample(i: number) {
  form.value.examples.splice(i, 1)
}

async function save() {
  const f = form.value
  if (!f.name.trim()) {
    ElMessage.warning('请填写知识点名称')
    return
  }
  if (!f.subject) {
    ElMessage.warning('请选择学科')
    return
  }
  if (!f.grade) {
    ElMessage.warning('请选择年级')
    return
  }
  saving.value = true
  try {
    const payload = {
      name: f.name.trim(),
      code: f.code.trim(),
      subject: f.subject,
      grade: f.grade,
      parentId: f.parentId ?? null,
      summary: f.summary,
      examples: f.examples.filter((e) => e.q.trim()),
    }
    const parentKeys = f.parentId ? [String(f.parentId)] : ['root']
    if (f.id) {
      await api.put(`/api/knowledge/${f.id}`, payload)
      // 移动节点时旧位置也要刷新
      if (props.target && props.target.parentId && String(props.target.parentId) !== String(f.parentId)) {
        parentKeys.push(String(props.target.parentId))
      }
      ElMessage.success('已保存')
    } else {
      await api.post('/api/knowledge', payload)
      ElMessage.success('已创建')
    }
    emit('saved', parentKeys)
    visible.value = false
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <el-drawer v-model="visible" :title="target ? '编辑知识点' : '新建知识点'" size="520px" destroy-on-close>
    <el-form label-position="top">
      <el-form-item label="知识点名称" required>
        <el-input v-model="form.name" maxlength="100" placeholder="如：一元二次方程" />
      </el-form-item>

      <el-row :gutter="12">
        <el-col :span="12">
          <el-form-item label="学科" required>
            <el-select v-model="form.subject" placeholder="选择学科" :disabled="!!target?.id && target.source !== 'manual'">
              <el-option v-for="s in dict.subjects" :key="s.code" :value="s.code" :label="s.label" />
            </el-select>
          </el-form-item>
        </el-col>
        <el-col :span="12">
          <el-form-item label="年级" required>
            <el-select v-model="form.grade" placeholder="选择年级">
              <el-option v-for="g in gradesForSubject" :key="g.code" :value="g.code" :label="g.label" />
            </el-select>
          </el-form-item>
        </el-col>
      </el-row>

      <el-form-item label="上级知识点">
        <el-select
          v-model="form.parentId"
          filterable
          remote
          clearable
          :remote-method="searchParent"
          :loading="parentSearching"
          placeholder="搜索并选择上级（留空=根级）"
        >
          <el-option v-for="o in parentOptions" :key="o.id" :value="o.id" :label="o.label" />
        </el-select>
        <div v-if="form.parentName && !parentOptions.length" class="parent-hint">当前上级：{{ form.parentName }}</div>
      </el-form-item>

      <el-form-item label="编码">
        <el-input v-model="form.code" placeholder="选填，如 G7-M-1.2.1" />
      </el-form-item>

      <el-form-item label="总结">
        <el-input v-model="form.summary" type="textarea" :rows="5" placeholder="核心概念 / 关键公式 / 易错点…" />
      </el-form-item>

      <el-form-item label="练习示例">
        <div class="examples">
          <div v-for="(ex, i) in form.examples" :key="i" class="example-row">
            <el-input v-model="ex.q" placeholder="题干" />
            <el-input v-model="ex.a" placeholder="答案" class="example-a" />
            <el-button :icon="Delete" text type="danger" @click="removeExample(i)" />
          </div>
          <el-button :icon="Plus" text type="primary" @click="addExample">添加示例</el-button>
        </div>
      </el-form-item>
    </el-form>

    <template #footer>
      <el-button @click="visible = false">取消</el-button>
      <el-button type="primary" :loading="saving" @click="save">保存</el-button>
    </template>
  </el-drawer>
</template>

<style scoped>
.examples {
  width: 100%;
}
.example-row {
  display: flex;
  gap: 8px;
  margin-bottom: 8px;
}
.example-a {
  width: 140px;
  flex-shrink: 0;
}
.parent-hint {
  font-size: 12px;
  color: var(--el-text-color-secondary);
  margin-top: 4px;
}
</style>
