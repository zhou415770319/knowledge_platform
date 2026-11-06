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
          <p>· <b>题库三种建题方式</b>：从知识点 AI 生成、拍照/PDF 试卷识别（需人工校对）、手动录入。</p>
          <p>· <b>掌握归档</b>：题库可设置"连续答对 3/5/10 次归档"，达标后该题对这个玩家不再抽出（每个学生独立计算）。</p>
        </div>
      </el-alert>

      <el-skeleton v-if="loading && !items.length" :rows="4" animated />
      <el-empty v-else-if="!items.length" description="还没有题库，点右上角新建" />

      <el-table v-else :data="items" stripe>
        <el-table-column prop="name" label="题库名称" min-width="180">
          <template #default="{ row }">
            <el-link type="primary" @click="router.push(`/banks/${row.id}`)"><b>{{ row.name }}</b></el-link>
          </template>
        </el-table-column>
        <el-table-column label="学科" width="90">
          <template #default="{ row }">{{ subjectLabel(row.subjectCode) }}</template>
        </el-table-column>
        <el-table-column label="题量" width="130">
          <template #default="{ row }">
            <b>{{ row.questionCount }}</b> 题
            <el-tag v-if="row.archivedCount" size="small" type="info" class="ml">已归档 {{ row.archivedCount }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="归档阈值" width="100">
          <template #default="{ row }">
            <el-tag v-if="row.masteryThreshold" size="small" type="warning">连对 {{ row.masteryThreshold }} 次</el-tag>
            <el-tag v-else size="small" type="info">不归档</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="description" label="说明" min-width="160" show-overflow-tooltip />
        <el-table-column label="创建者" width="100">
          <template #default="{ row }">{{ row.ownerName || '系统' }}</template>
        </el-table-column>
        <el-table-column label="操作" width="200" fixed="right">
          <template #default="{ row }">
            <el-button size="small" @click="router.push(`/banks/${row.id}`)">管理</el-button>
            <el-button v-if="canEdit(row)" size="small" @click="openEdit(row)">编辑</el-button>
            <el-button v-if="canEdit(row)" size="small" type="danger" plain @click="remove(row)">删除</el-button>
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
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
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
const form = ref({ name: '', subjectCode: '', description: '', masteryThreshold: 3, bankCap: 500 })

onMounted(load)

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
  form.value = { name: '', subjectCode: dict.subjects[0]?.code ?? '', description: '', masteryThreshold: 3, bankCap: 500 }
  dlg.value = true
}

function openEdit(b: Bank) {
  editing.value = b
  form.value = { name: b.name, subjectCode: b.subjectCode, description: b.description, masteryThreshold: b.masteryThreshold, bankCap: b.bankCap }
  dlg.value = true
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
      const r = await api.post<{ id: number }>('/api/banks', form.value)
      ElMessage.success('题库已创建')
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
</style>
