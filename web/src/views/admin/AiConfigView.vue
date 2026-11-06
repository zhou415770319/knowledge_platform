<template>
  <div class="page">
    <el-card shadow="never">
      <template #header>
        <div class="card-head">
          <div>
            <span class="card-title">AI 服务配置</span>
            <span class="hint">密钥加密存储，页面只回显掩码；连通性测试结果区分「连通 / 鉴权失败 / 网络不可达」</span>
          </div>
          <div class="head-actions">
            <el-button @click="openLogs">调用日志</el-button>
            <el-button type="primary" @click="openCreate">新增配置</el-button>
          </div>
        </div>
      </template>

      <el-table v-loading="loading" :data="providers" row-key="id" empty-text="还没有 AI 配置，先新增一个">
        <el-table-column label="名称" min-width="160">
          <template #default="{ row }">
            <span>{{ row.name }}</span>
            <el-tag v-if="row.isDefault" size="small" type="success" class="ml6">默认</el-tag>
            <el-tag v-if="row.status !== 'active'" size="small" type="info" class="ml6">已停用</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="baseUrl" label="API 地址" min-width="220" show-overflow-tooltip />
        <el-table-column prop="model" label="模型" min-width="140" />
        <el-table-column prop="apiKeyMask" label="密钥" min-width="140" />
        <el-table-column label="连通性" min-width="170">
          <template #default="{ row }">
            <template v-if="probeResult[row.id]">
              <el-tag size="small" :type="probeTagType(probeResult[row.id].status)">
                {{ probeResult[row.id].statusText }}
              </el-tag>
              <span class="latency">{{ probeResult[row.id].latencyMs }}ms</span>
            </template>
            <span v-else class="muted">未测试</span>
          </template>
        </el-table-column>
        <el-table-column label="识图" min-width="140">
          <template #default="{ row }">
            <template v-if="visionResult[row.id]">
              <el-tooltip :content="visionResult[row.id].message" placement="top">
                <el-tag size="small" :type="visionResult[row.id].ok ? 'success' : 'danger'">
                  {{ visionResult[row.id].ok ? '支持识图' : '不支持' }}
                </el-tag>
              </el-tooltip>
            </template>
            <span v-else class="muted">未测试</span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="260" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" :loading="testingId === row.id" @click="testRow(row)">测试</el-button>
            <el-button link type="primary" :loading="visionTestingId === row.id" @click="testVision(row)">识图</el-button>
            <el-button link type="primary" :disabled="row.isDefault || row.status !== 'active'" @click="setDefault(row)"
              >设默认</el-button
            >
            <el-button link type="primary" @click="openEdit(row)">编辑</el-button>
            <el-popconfirm title="确定删除该 AI 配置？" @confirm="remove(row)">
              <template #reference>
                <el-button link type="danger">删除</el-button>
              </template>
            </el-popconfirm>
          </template>
        </el-table-column>
      </el-table>
    </el-card>

    <el-card shadow="never" class="mt16">
      <template #header>
        <div class="card-head">
          <div>
            <span class="card-title">按场景指定供应商</span>
            <span class="hint">不指定则统一使用默认配置</span>
          </div>
          <el-button :loading="savingScenes" @click="saveScenes">保存场景绑定</el-button>
        </div>
      </template>
      <el-table :data="sceneRows" size="small">
        <el-table-column prop="label" label="场景" width="160" />
        <el-table-column prop="desc" label="说明" min-width="220" />
        <el-table-column label="使用配置" width="260">
          <template #default="{ row }">
            <el-select v-model="sceneMap[row.key]" placeholder="跟随默认" clearable size="small" class="w-full">
              <el-option v-for="p in activeProviders" :key="p.id" :label="p.name" :value="p.id" />
            </el-select>
          </template>
        </el-table-column>
      </el-table>
    </el-card>

    <!-- 新增 / 编辑 -->
    <el-dialog v-model="dialogOpen" :title="editing ? '编辑 AI 配置' : '新增 AI 配置'" width="560px">
      <el-form :model="form" label-width="96px">
        <el-form-item label="预设供应商">
          <el-select v-model="form.preset" class="w-full" @change="onPresetChange">
            <el-option v-for="p in presets" :key="p.key" :label="p.label" :value="p.key" />
          </el-select>
        </el-form-item>
        <el-form-item label="名称" required>
          <el-input v-model="form.name" placeholder="如：DeepSeek 主力 / 校内代理" maxlength="40" />
        </el-form-item>
        <el-form-item label="API 地址" required>
          <el-input v-model="form.baseUrl" placeholder="https://api.deepseek.com/v1" />
        </el-form-item>
        <el-form-item label="模型" required>
          <el-input v-model="form.model" placeholder="deepseek-chat" />
        </el-form-item>
        <el-form-item label="API 密钥" :required="!editing">
          <el-input
            v-model="form.apiKey"
            type="password"
            show-password
            :placeholder="editing ? `留空则保持原密钥（${editing.apiKeyMask}）` : 'sk-...'"
          />
        </el-form-item>
        <el-form-item label="启用">
          <el-switch v-model="form.active" />
        </el-form-item>

        <el-alert v-if="dialogProbe" :type="dialogProbe.ok ? 'success' : 'error'" :closable="false" class="mb8">
          <template #title>
            {{ dialogProbe.statusText }} · {{ dialogProbe.latencyMs }}ms
            <span v-if="dialogProbe.reply">· 模型回复：{{ dialogProbe.reply }}</span>
          </template>
          <div class="probe-msg">{{ dialogProbe.message }}</div>
        </el-alert>
      </el-form>
      <template #footer>
        <el-button :loading="testingDraft" @click="testDraft">测试连接</el-button>
        <el-button @click="dialogOpen = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="save">保存</el-button>
      </template>
    </el-dialog>

    <!-- 调用日志 -->
    <el-drawer v-model="logsOpen" title="AI 调用日志" size="620px">
      <el-table :data="logs" size="small" v-loading="logsLoading" empty-text="暂无调用记录">
        <el-table-column prop="createdAt" label="时间" width="170">
          <template #default="{ row }">{{ fmtTime(row.createdAt) }}</template>
        </el-table-column>
        <el-table-column prop="scene" label="场景" width="110" />
        <el-table-column prop="providerName" label="配置" min-width="120" show-overflow-tooltip />
        <el-table-column label="耗时" width="80">
          <template #default="{ row }">{{ row.durationMs }}ms</template>
        </el-table-column>
        <el-table-column label="tokens" width="110">
          <template #default="{ row }">{{ row.promptTokens }}/{{ row.completionTokens }}</template>
        </el-table-column>
        <el-table-column label="结果" width="80">
          <template #default="{ row }">
            <el-tag size="small" :type="row.ok ? 'success' : 'danger'">{{ row.ok ? '成功' : '失败' }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="error" label="错误" min-width="140" show-overflow-tooltip />
      </el-table>
    </el-drawer>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { api, ApiError } from '../../lib/api'

type Provider = {
  id: number
  name: string
  baseUrl: string
  model: string
  apiKeyMask: string
  preset: string
  isDefault: boolean
  status: string
  createdAt: string
}

type Preset = { key: string; label: string; baseUrl: string; model: string }
type Scene = { key: string; label: string; desc: string }
type Probe = { status: string; ok: boolean; statusText: string; latencyMs: number; message: string; reply?: string }
type LogRow = {
  id: number
  providerName: string
  scene: string
  promptTokens: number
  completionTokens: number
  durationMs: number
  ok: boolean
  error: string
  createdAt: string
}

const loading = ref(false)
const providers = ref<Provider[]>([])
const presets = ref<Preset[]>([])
const scenes = ref<Scene[]>([])
const sceneMap = reactive<Record<string, number | undefined>>({})
const savingScenes = ref(false)
const probeResult = reactive<Record<number, Probe>>({})
const testingId = ref(0)
const visionResult = reactive<Record<number, { ok: boolean; message: string }>>({})
const visionTestingId = ref(0)

async function testVision(row: Provider) {
  visionTestingId.value = row.id
  try {
    const r = await api.post<{ ok: boolean; message: string; reply?: string }>('/api/admin/ai/vision-test', { providerId: row.id })
    visionResult[row.id] = { ok: r.ok, message: r.reply ? `${r.message}（模型回答：${r.reply}）` : r.message }
  } catch (e) {
    visionResult[row.id] = { ok: false, message: e instanceof ApiError ? e.message : '识图测试失败' }
  } finally {
    visionTestingId.value = 0
  }
}

const dialogOpen = ref(false)
const editing = ref<Provider | null>(null)
const saving = ref(false)
const testingDraft = ref(false)
const dialogProbe = ref<Probe | null>(null)

const form = reactive({ preset: 'deepseek', name: '', baseUrl: '', model: '', apiKey: '', active: true })

const logsOpen = ref(false)
const logs = ref<LogRow[]>([])
const logsLoading = ref(false)

const activeProviders = computed(() => providers.value.filter((p) => p.status === 'active'))
const sceneRows = computed(() => scenes.value)

async function load() {
  loading.value = true
  try {
    const data = await api.get<{ providers: Provider[]; presets: Preset[]; scenes: Scene[] }>('/api/admin/ai/providers')
    providers.value = data.providers
    presets.value = data.presets
    scenes.value = data.scenes
    const map = await api.get<{ map: Record<string, number> }>('/api/admin/ai/scenes')
    for (const k of Object.keys(sceneMap)) delete sceneMap[k]
    for (const s of data.scenes) sceneMap[s.key] = map.map[s.key]
  } catch (e) {
    ElMessage.error(e instanceof ApiError ? e.message : '加载失败')
  } finally {
    loading.value = false
  }
}

function onPresetChange(key: string) {
  const p = presets.value.find((x) => x.key === key)
  if (!p) return
  if (p.baseUrl) form.baseUrl = p.baseUrl
  if (p.model) form.model = p.model
  if (!form.name || presets.value.some((x) => x.label === form.name)) form.name = p.label
}

function openCreate() {
  editing.value = null
  dialogProbe.value = null
  Object.assign(form, { preset: 'deepseek', name: '', baseUrl: '', model: '', apiKey: '', active: true })
  onPresetChange('deepseek')
  dialogOpen.value = true
}

function openEdit(row: Provider) {
  editing.value = row
  dialogProbe.value = null
  Object.assign(form, {
    preset: row.preset || 'custom',
    name: row.name,
    baseUrl: row.baseUrl,
    model: row.model,
    apiKey: '',
    active: row.status === 'active',
  })
  dialogOpen.value = true
}

async function testDraft() {
  testingDraft.value = true
  dialogProbe.value = null
  try {
    dialogProbe.value = await api.post<Probe>('/api/admin/ai/test', {
      providerId: editing.value?.id,
      baseUrl: form.baseUrl,
      model: form.model,
      apiKey: form.apiKey || undefined,
    })
  } catch (e) {
    dialogProbe.value = {
      status: 'network_error',
      ok: false,
      statusText: '测试失败',
      latencyMs: 0,
      message: e instanceof ApiError ? e.message : '测试失败',
    }
  } finally {
    testingDraft.value = false
  }
}

async function save() {
  if (!form.name.trim() || !form.baseUrl.trim() || !form.model.trim()) {
    ElMessage.warning('请填写名称、API 地址与模型')
    return
  }
  if (!editing.value && !form.apiKey.trim()) {
    ElMessage.warning('请填写 API 密钥')
    return
  }
  saving.value = true
  try {
    const payload = {
      name: form.name.trim(),
      baseUrl: form.baseUrl.trim(),
      model: form.model.trim(),
      apiKey: form.apiKey.trim() || undefined,
      preset: form.preset,
      status: form.active ? 'active' : 'disabled',
    }
    if (editing.value) await api.put(`/api/admin/ai/providers/${editing.value.id}`, payload)
    else await api.post('/api/admin/ai/providers', payload)
    ElMessage.success('已保存')
    dialogOpen.value = false
    await load()
  } catch (e) {
    ElMessage.error(e instanceof ApiError ? e.message : '保存失败')
  } finally {
    saving.value = false
  }
}

async function testRow(row: Provider) {
  testingId.value = row.id
  try {
    probeResult[row.id] = await api.post<Probe>('/api/admin/ai/test', { providerId: row.id })
  } catch (e) {
    probeResult[row.id] = {
      status: 'network_error',
      ok: false,
      statusText: '测试失败',
      latencyMs: 0,
      message: e instanceof ApiError ? e.message : '测试失败',
    }
  } finally {
    testingId.value = 0
  }
}

async function setDefault(row: Provider) {
  try {
    await api.post(`/api/admin/ai/providers/${row.id}/default`)
    ElMessage.success(`已将「${row.name}」设为默认`)
    await load()
  } catch (e) {
    ElMessage.error(e instanceof ApiError ? e.message : '操作失败')
  }
}

async function remove(row: Provider) {
  try {
    await api.delete(`/api/admin/ai/providers/${row.id}`)
    ElMessage.success('已删除')
    await load()
  } catch (e) {
    ElMessage.error(e instanceof ApiError ? e.message : '删除失败')
  }
}

async function saveScenes() {
  savingScenes.value = true
  try {
    const map: Record<string, number | null> = {}
    for (const s of scenes.value) map[s.key] = sceneMap[s.key] ?? null
    await api.put('/api/admin/ai/scenes', { map })
    ElMessage.success('场景绑定已保存')
  } catch (e) {
    ElMessage.error(e instanceof ApiError ? e.message : '保存失败')
  } finally {
    savingScenes.value = false
  }
}

async function openLogs() {
  logsOpen.value = true
  logsLoading.value = true
  try {
    const data = await api.get<{ logs: LogRow[] }>('/api/admin/ai/logs?limit=80')
    logs.value = data.logs
  } catch (e) {
    ElMessage.error(e instanceof ApiError ? e.message : '加载日志失败')
  } finally {
    logsLoading.value = false
  }
}

function probeTagType(status: string) {
  if (status === 'connected') return 'success'
  if (status === 'auth_failed') return 'warning'
  return 'danger'
}

function fmtTime(iso: string) {
  if (!iso) return ''
  return iso.replace('T', ' ').replace(/\..+$/, '').slice(5)
}

onMounted(load)
</script>

<style scoped>
.page { max-width: 1180px; }
.card-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.card-title { font-weight: 600; }
.hint { color: var(--el-text-color-secondary); font-size: 12px; margin-left: 8px; }
.head-actions { display: flex; gap: 8px; }
.ml6 { margin-left: 6px; }
.mt16 { margin-top: 16px; }
.mb8 { margin-bottom: 8px; }
.w-full { width: 100%; }
.latency { margin-left: 6px; color: var(--el-text-color-secondary); font-size: 12px; }
.muted { color: var(--el-text-color-placeholder); font-size: 12px; }
.probe-msg { font-size: 12px; color: var(--el-text-color-secondary); }
</style>
