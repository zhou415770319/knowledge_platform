<template>
  <div class="page">
    <el-card shadow="never">
      <template #header>
        <div class="card-head">
          <div>
            <span class="card-title">全局配置</span>
            <span class="hint">学科 / 年级 / 模式 / 类型统一在此维护，改动后全局字典版本自动递增，无需手动清缓存</span>
          </div>
          <div class="head-actions">
            <el-tag size="small" type="info">字典版本 {{ version || '-' }}</el-tag>
            <el-button size="small" @click="refreshCache">刷新本机缓存</el-button>
          </div>
        </div>
      </template>

      <el-tabs v-model="activeType" @tab-change="onTabChange">
        <el-tab-pane v-for="t in types" :key="t.type" :name="t.type" :label="`${t.label}（${countOf(t.type)}）`" />
      </el-tabs>

      <div class="tab-desc">{{ activeTypeMeta?.desc }}</div>

      <div class="toolbar">
        <el-button type="primary" @click="openCreate">新增{{ activeTypeMeta?.label }}</el-button>
      </div>

      <el-table v-loading="loading" :data="currentItems" row-key="id" size="small">
        <el-table-column label="排序" width="60">
          <template #default="{ $index }">{{ $index + 1 }}</template>
        </el-table-column>
        <el-table-column prop="label" label="展示名称" min-width="140" />
        <el-table-column prop="code" label="编码" min-width="120" />
        <el-table-column v-if="activeType === 'subject'" label="可绑定年级" min-width="220">
          <template #default="{ row }">
            <template v-if="gradesOf(row).length">
              <el-tag v-for="g in gradesOf(row)" :key="g" size="small" class="tag-gap">{{ gradeLabel(g) }}</el-tag>
            </template>
            <span v-else class="muted">未限制</span>
          </template>
        </el-table-column>
        <el-table-column label="引用数" width="90">
          <template #default="{ row }">
            <span :class="{ muted: !row.refCount }">{{ row.refCount || 0 }}</span>
          </template>
        </el-table-column>
        <el-table-column label="启用" width="80">
          <template #default="{ row }">
            <el-switch :model-value="row.enabled" size="small" @change="(v: boolean) => toggle(row, v)" />
          </template>
        </el-table-column>
        <el-table-column label="操作" width="240" fixed="right">
          <template #default="{ row, $index }">
            <el-button link type="primary" :disabled="$index === 0" @click="move($index, -1)">上移</el-button>
            <el-button link type="primary" :disabled="$index === currentItems.length - 1" @click="move($index, 1)"
              >下移</el-button
            >
            <el-button v-if="activeType === 'subject'" link type="primary" @click="openGrades(row)">绑定年级</el-button>
            <el-button link type="primary" @click="openEdit(row)">编辑</el-button>
            <el-popconfirm :title="`确定删除「${row.label}」？`" @confirm="remove(row)">
              <template #reference>
                <el-button link type="danger">删除</el-button>
              </template>
            </el-popconfirm>
          </template>
        </el-table-column>
      </el-table>
    </el-card>

    <!-- 新增 / 编辑 -->
    <el-dialog v-model="dialogOpen" :title="`${editing ? '编辑' : '新增'}${activeTypeMeta?.label}`" width="480px">
      <el-form :model="form" label-width="90px">
        <el-form-item label="展示名称" required>
          <el-input v-model="form.label" placeholder="如：数学 / 一年级 / 选择题闯关" maxlength="20" />
        </el-form-item>
        <el-form-item label="编码" required>
          <el-input v-model="form.code" placeholder="math / g1 / quiz-rush（字母数字下划线短横线）" :disabled="!!editing" />
        </el-form-item>
        <el-form-item label="排序">
          <el-input-number v-model="form.sort" :min="1" :max="999" />
          <span class="hint ml8">留空默认排最后</span>
        </el-form-item>
        <el-form-item label="启用">
          <el-switch v-model="form.enabled" />
          <span class="hint ml8">停用后不出现在创作者与游戏向导的下拉里</span>
        </el-form-item>
        <el-form-item v-if="activeType === 'subject'" label="可绑定年级">
          <el-checkbox-group v-model="form.grades">
            <el-checkbox v-for="g in grades" :key="g.code" :value="g.code" :label="g.code">{{ g.label }}</el-checkbox>
          </el-checkbox-group>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dialogOpen = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="save">保存</el-button>
      </template>
    </el-dialog>

    <!-- 学科绑定年级 -->
    <el-dialog v-model="gradesOpen" :title="`为「${gradeTarget?.label}」绑定可教年级`" width="440px">
      <el-checkbox-group v-model="gradeSelection">
        <el-checkbox v-for="g in grades" :key="g.code" :value="g.code" :label="g.code">{{ g.label }}</el-checkbox>
      </el-checkbox-group>
      <div class="hint mt8">不勾选表示不限制；勾选后该学科只在所选年级出现。</div>
      <template #footer>
        <el-button @click="gradesOpen = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="saveGrades">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { api, ApiError } from '../../lib/api'
import { useDictStore } from '../../stores/dict'

type DictType = { type: string; label: string; desc: string }
type Item = {
  id: number
  type: string
  code: string
  label: string
  sort: number
  enabled: boolean
  meta: { grades?: string[] }
  refCount?: number
}

const dict = useDictStore()

const loading = ref(false)
const version = ref('')
const types = ref<DictType[]>([])
const items = ref<Item[]>([])
const activeType = ref('subject')

const dialogOpen = ref(false)
const editing = ref<Item | null>(null)
const saving = ref(false)
const form = reactive({ label: '', code: '', sort: 999, enabled: true, grades: [] as string[] })

const gradesOpen = ref(false)
const gradeTarget = ref<Item | null>(null)
const gradeSelection = ref<string[]>([])

const currentItems = computed(() => items.value.filter((i) => i.type === activeType.value))
const activeTypeMeta = computed(() => types.value.find((t) => t.type === activeType.value))
const grades = computed(() => items.value.filter((i) => i.type === 'grade' && i.enabled))

function countOf(type: string) {
  return items.value.filter((i) => i.type === type).length
}

async function load() {
  loading.value = true
  try {
    const data = await api.get<{ version: string; types: DictType[]; items: Item[] }>('/api/admin/dict')
    version.value = data.version
    types.value = data.types
    items.value = data.items
  } catch (e) {
    ElMessage.error(e instanceof ApiError ? e.message : '加载失败')
  } finally {
    loading.value = false
  }
}

function onTabChange() {
  /* 切换 tab 时表格自动按 activeType 过滤 */
}

function gradesOf(row: Item) {
  return Array.isArray(row.meta?.grades) ? row.meta.grades : []
}

function gradeLabel(code: string) {
  return items.value.find((i) => i.type === 'grade' && i.code === code)?.label ?? code
}

function openCreate() {
  editing.value = null
  Object.assign(form, { label: '', code: '', sort: currentItems.value.length + 1, enabled: true, grades: [] })
  dialogOpen.value = true
}

function openEdit(row: Item) {
  editing.value = row
  Object.assign(form, {
    label: row.label,
    code: row.code,
    sort: row.sort,
    enabled: row.enabled,
    grades: gradesOf(row),
  })
  dialogOpen.value = true
}

async function save() {
  if (!form.label.trim() || !form.code.trim()) {
    ElMessage.warning('请填写名称与编码')
    return
  }
  saving.value = true
  try {
    const meta = activeType.value === 'subject' ? { grades: form.grades } : {}
    if (editing.value) {
      await api.put(`/api/admin/dict/items/${editing.value.id}`, {
        label: form.label.trim(),
        sort: form.sort,
        enabled: form.enabled,
        meta,
      })
    } else {
      await api.post('/api/admin/dict/items', {
        type: activeType.value,
        code: form.code.trim(),
        label: form.label.trim(),
        sort: form.sort,
        enabled: form.enabled,
        meta,
      })
    }
    ElMessage.success('已保存')
    dialogOpen.value = false
    await reload()
  } catch (e) {
    ElMessage.error(e instanceof ApiError ? e.message : '保存失败')
  } finally {
    saving.value = false
  }
}

async function toggle(row: Item, enabled: boolean) {
  try {
    await api.put(`/api/admin/dict/items/${row.id}`, { enabled })
    row.enabled = enabled
    ElMessage.success(enabled ? '已启用' : '已停用')
    await reload()
  } catch (e) {
    ElMessage.error(e instanceof ApiError ? e.message : '操作失败')
  }
}

async function move(index: number, delta: number) {
  const list = [...currentItems.value]
  const target = index + delta
  if (target < 0 || target >= list.length) return
  ;[list[index], list[target]] = [list[target], list[index]]
  try {
    await api.put('/api/admin/dict/reorder', { type: activeType.value, ids: list.map((i) => i.id) })
    await reload()
  } catch (e) {
    ElMessage.error(e instanceof ApiError ? e.message : '排序失败')
  }
}

async function remove(row: Item) {
  try {
    await api.delete(`/api/admin/dict/items/${row.id}`)
    ElMessage.success('已删除')
    await reload()
  } catch (e) {
    ElMessage.error(e instanceof ApiError ? e.message : '删除失败')
  }
}

function openGrades(row: Item) {
  gradeTarget.value = row
  gradeSelection.value = gradesOf(row)
  gradesOpen.value = true
}

async function saveGrades() {
  if (!gradeTarget.value) return
  saving.value = true
  try {
    await api.put(`/api/admin/dict/items/${gradeTarget.value.id}/grades`, { grades: gradeSelection.value })
    ElMessage.success('已保存年级绑定')
    gradesOpen.value = false
    await reload()
  } catch (e) {
    ElMessage.error(e instanceof ApiError ? e.message : '保存失败')
  } finally {
    saving.value = false
  }
}

/** 字典改动后：重新拉管理端数据，并强制刷新前端全局字典缓存 */
async function reload() {
  await load()
  await dict.load(true)
}

async function refreshCache() {
  await dict.load(true)
  ElMessage.success('本机字典缓存已刷新')
}

onMounted(load)
</script>

<style scoped>
.page { max-width: 1100px; }
.card-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.card-title { font-weight: 600; }
.hint { color: var(--el-text-color-secondary); font-size: 12px; margin-left: 8px; }
.head-actions { display: flex; align-items: center; gap: 8px; }
.tab-desc { color: var(--el-text-color-secondary); font-size: 12px; margin: 4px 0 12px; }
.toolbar { margin-bottom: 12px; }
.tag-gap { margin-right: 4px; }
.ml8 { margin-left: 8px; }
.mt8 { margin-top: 8px; }
.muted { color: var(--el-text-color-placeholder); font-size: 12px; }
</style>
