<template>
  <div class="create-page">
    <el-card shadow="never">
      <el-steps :active="step" align-center finish-status="success">
        <el-step title="选择题库" />
        <el-step title="选择模板" />
        <el-step title="配置并生成" />
      </el-steps>
    </el-card>

    <!-- Step 1 · 学科 + 题库（多选 ≤3） -->
    <el-card v-show="step === 0" shadow="never" class="mt">
      <div class="subject-bar">
        <span class="bar-label">选择学科</span>
        <el-radio-group v-model="subject">
          <el-radio-button v-for="s in dict.subjects" :key="s.code" :value="s.code">{{ s.label }}</el-radio-button>
        </el-radio-group>
        <el-button size="small" text type="primary" class="ml" @click="router.push('/banks')">管理题库</el-button>
      </div>
      <div class="step-body mt">
        <div class="bank-pane">
          <el-alert type="info" :closable="false" class="mb"
            title="从题库生成游戏：只抽符合模板题型要求的题，每个玩家开玩时动态抽题（已掌握的题不再出现）" />
          <el-skeleton v-if="loadingBanks && !banks.length" :rows="3" animated />
          <el-empty v-else-if="!banks.length" description="该学科下还没有题库，先去「题库管理」新建">
            <el-button type="primary" size="small" @click="router.push('/banks')">去新建题库</el-button>
          </el-empty>
          <div v-else class="bank-grid">
            <div
              v-for="b in banks"
              :key="b.id"
              class="bank-card"
              :class="{ active: selectedBanks.some((x) => x.id === b.id), disabled: !availableOf(b) }"
              @click="toggleBank(b)"
            >
              <div class="bank-head">
                <b>{{ b.name }}</b>
                <el-tag v-if="b.masteryThreshold" size="small" type="warning">连对{{ b.masteryThreshold }}次归档</el-tag>
              </div>
              <div class="bank-desc">{{ b.description || '—' }}</div>
              <div class="bank-meta">
                <el-tag size="small" :type="availableOf(b) > 0 ? 'primary' : 'danger'">可用 {{ availableOf(b) }} 题</el-tag>
                <el-tag v-if="b.subCount" size="small" type="info">含 {{ b.subCount }} 个子题库</el-tag>
                <el-tag v-if="b.archivedCount" size="small" type="info">归档 {{ b.archivedCount }}</el-tag>
              </div>
            </div>
          </div>
        </div>
        <div class="sel-pane">
          <div class="sel-head">
            <span class="sel-title">已选题库 <b :class="{ over: selectedBanks.length > MAX_BANKS }">{{ selectedBanks.length }}</b>/{{ MAX_BANKS }}</span>
            <span v-if="selectedBanks.length" class="hint">可用题量合计 {{ totalQ }}{{ totalQ < form.questionCount ? '（不足将尝试 AI 补题）' : '' }}</span>
          </div>
          <div v-if="selectedBanks.length" class="sel-list">
            <div v-for="b in selectedBanks" :key="b.id" class="sel-item">
              <div class="sel-main">
                <span class="sel-name">{{ b.name }}</span>
                <span class="sel-meta">{{ subjectLabel(b.subjectCode) }} · 可用 {{ availableOf(b) }} 题</span>
              </div>
              <el-button link type="danger" size="small" @click="toggleBank(b)">移除</el-button>
            </div>
          </div>
          <el-empty v-else description="点击左侧题库卡片选择（最多 3 个）" :image-size="90" />
          <div class="actions">
            <el-button type="primary" :disabled="!canNext1" @click="step = 1">下一步：选模板</el-button>
          </div>
        </div>
      </div>
    </el-card>

    <!-- Step 2 · 模板 -->
    <el-card v-show="step === 1" shadow="never" class="mt" v-loading="loadingTpl">
      <el-alert v-if="selectedBanks.length" type="info" :closable="false" class="mb"
        :title="`将按模板题型从 ${selectedBanks.length} 个题库抽题（每个玩家开玩时各抽一套 ${form.questionCount} 题），题量不足会自动尝试 AI 补题`" />
      <el-empty v-if="!templates.length && !loadingTpl" description="没有匹配该学科的已上架模板" />
      <div class="tpl-grid">
        <div v-for="t in templates" :key="t.id" class="tpl-card" :class="{ active: tpl?.id === t.id }"
          @click="tpl = t">
          <div class="tpl-head">
            <span class="tpl-name">{{ t.name }}</span>
            <el-tag size="small" :type="modeTagType(t.mode)">{{ modeLabel(t.mode) }}</el-tag>
          </div>
          <div class="tpl-desc">{{ t.description }}</div>
          <div class="tpl-scope">
            <el-tag v-for="ty in t.questionTypes ?? []" :key="ty" size="small" type="warning">{{ typeLabel(ty) }}</el-tag>
            <el-tag v-for="s in t.allowedSubjects" :key="s" size="small" type="info" class="mr">{{ subjectLabel(s) }}</el-tag>
            <el-tag v-if="t.isOfficial" size="small" type="success">官方</el-tag>
            <el-link type="primary" class="rules-link" @click.stop="router.push(`/templates/market/${t.id}/rules`)">规则</el-link>
          </div>
        </div>
      </div>
      <div class="actions">
        <el-button @click="step = 0">上一步</el-button>
        <el-button type="primary" :disabled="!tpl" @click="step = 2">下一步：配置</el-button>
      </div>
    </el-card>

    <!-- Step 3 · 配置并生成 -->
    <el-card v-show="step === 2" shadow="never" class="mt">
      <el-form label-width="110px" style="max-width: 560px">
        <el-form-item label="题库">
          <div class="kp-tags">
            <el-tag v-for="b in selectedBanks" :key="b.id" size="small">{{ b.name }}</el-tag>
          </div>
        </el-form-item>
        <el-form-item label="模板">
          <el-tag type="success">{{ tpl?.name }}</el-tag>
        </el-form-item>
        <el-form-item label="游戏标题">
          <el-input v-model="form.title" :placeholder="defaultTitle" maxlength="40" show-word-limit />
        </el-form-item>
        <el-form-item label="难度">
          <el-radio-group v-model="form.difficulty">
            <el-radio-button :value="1">易</el-radio-button>
            <el-radio-button :value="2">中</el-radio-button>
            <el-radio-button :value="3">难</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="题量">
          <el-slider v-model="form.questionCount" :min="5" :max="30" show-input />
          <span class="hint">每个玩家一局抽到的题数；候选池会快照约 3 倍题目用于动态抽题</span>
        </el-form-item>
        <el-form-item label="可玩次数">
          <el-input-number v-model="form.playLimit" :min="1" :max="20" />
          <span class="hint ml">每台设备可玩的次数</span>
        </el-form-item>
        <el-form-item label="允许重玩">
          <el-switch v-model="form.allowReplay" />
          <span class="hint ml">默认关闭：同一设备玩过一次后不能再玩（防刷）</span>
        </el-form-item>
      </el-form>

      <el-alert v-if="genError" type="error" :title="genError" :closable="false" class="mb" />

      <div v-if="generating" class="gen-progress">
        <el-progress :percentage="progress" :stroke-width="14" striped striped-flow />
        <div class="stage-text">{{ stageText }}</div>
      </div>

      <div class="actions">
        <el-button :disabled="generating" @click="step = 1">上一步</el-button>
        <el-button type="primary" :loading="generating" @click="generate">生成游戏</el-button>
      </div>
    </el-card>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { api } from '../lib/api'
import { useDictStore } from '../stores/dict'

const router = useRouter()
const dict = useDictStore()

const step = ref(0)
const subject = ref('')
const banks = ref<BankItem[]>([])
const selectedBanks = ref<BankItem[]>([])
const loadingBanks = ref(false)
const templates = ref<TplItem[]>([])
const tpl = ref<TplItem | null>(null)
const loadingTpl = ref(false)

const form = reactive({
  title: '',
  difficulty: 2,
  questionCount: 10,
  playLimit: 1,
  allowReplay: false,
})

const generating = ref(false)
const genError = ref('')
const progress = ref(0)
const stageText = ref('')

type BankItem = {
  id: number
  name: string
  subjectCode: string
  description: string
  masteryThreshold: number
  questionCount: number
  archivedCount: number
  subCount?: number
  subQuestionCount?: number
  subArchivedCount?: number
}

type TplItem = {
  id: number
  code: string
  name: string
  mode: string
  description: string
  isOfficial: boolean
  allowedSubjects: string[]
  allowedGrades: string[]
  questionTypes?: string[] | null
}

const MAX_BANKS = 3

onMounted(() => {
  dict.load()
})

const canNext1 = computed(() => selectedBanks.value.length >= 1 && selectedBanks.value.length <= MAX_BANKS)
const totalQ = computed(() => selectedBanks.value.reduce((s, b) => s + availableOf(b), 0))
const defaultTitle = computed(() =>
  selectedBanks.value.length && tpl.value
    ? `${selectedBanks.value[0].name}${selectedBanks.value.length > 1 ? `等${selectedBanks.value.length}个题库` : ''}·${tpl.value.name}`
    : '',
)

/** 可用题量 = 自身 + 子题库（未归档） */
function availableOf(b: BankItem): number {
  const total = b.questionCount + (b.subQuestionCount || 0)
  const archived = b.archivedCount + (b.subArchivedCount || 0)
  return Math.max(0, total - archived)
}

/** 切换学科：清空已选，重新拉题库（只列主题库/独立题库，子题库的题并入主库抽题池） */
watch(subject, async (s) => {
  selectedBanks.value = []
  tpl.value = null
  banks.value = []
  if (!s) return
  loadingBanks.value = true
  try {
    const r = await api.get<{ items: BankItem[] }>(`/api/banks?subject=${encodeURIComponent(s)}&mainOnly=1`)
    banks.value = r.items
  } finally {
    loadingBanks.value = false
  }
})

function toggleBank(b: BankItem) {
  const idx = selectedBanks.value.findIndex((x) => x.id === b.id)
  if (idx >= 0) {
    selectedBanks.value.splice(idx, 1)
    return
  }
  if (selectedBanks.value.length >= MAX_BANKS) {
    ElMessage.warning(`最多选择 ${MAX_BANKS} 个题库`)
    return
  }
  if (!availableOf(b)) {
    ElMessage.warning('该题库没有可用题目（全部已归档或为空）')
    return
  }
  selectedBanks.value.push(b)
}

function modeLabel(m: string): string {
  return m === 'quiz' ? '题目+外壳' : m === 'hybrid' ? '混合' : '知识即游戏'
}
function modeTagType(m: string): 'primary' | 'success' | 'warning' {
  return m === 'quiz' ? 'primary' : m === 'hybrid' ? 'warning' : 'success'
}
function subjectLabel(code: string): string {
  const hit = dict.subjects.find((s) => s.code === code || s.label === code)
  return hit?.label ?? code
}
function typeLabel(t: string): string {
  return ({ single: '单选', multi: '多选', judge: '判断', fill: '填空', matching: '配对', word_order: '排序' } as Record<string, string>)[t] ?? t
}

watch(step, async (s) => {
  if (s === 1 && subject.value) {
    loadingTpl.value = true
    tpl.value = null
    try {
      const r = await api.get<{ items: TplItem[] }>(
        `/api/templates?subject=${encodeURIComponent(subject.value)}`,
      )
      templates.value = r.items
    } finally {
      loadingTpl.value = false
    }
  }
})

const STAGES = [
  { at: 8, text: '校验题库与模板…' },
  { at: 25, text: '从题库抽取符合模板题型的候选题…' },
  { at: 55, text: '题量不足时调用 AI 补题（题库优先，不足才补）…' },
  { at: 80, text: '写入题库与题目快照…' },
  { at: 93, text: '生成分享码与二维码数据…' },
]
let stageTimer: number | undefined
function startProgress() {
  progress.value = 0
  stageText.value = STAGES[0].text
  stageTimer = window.setInterval(() => {
    progress.value = Math.min(94, progress.value + 3 + Math.random() * 4)
    const next = [...STAGES].reverse().find((s) => s.at <= progress.value)
    if (next) stageText.value = next.text
  }, 240)
}
function stopProgress() {
  if (stageTimer) window.clearInterval(stageTimer)
  progress.value = 100
}

async function generate() {
  if (!canNext1.value || !tpl.value) return
  generating.value = true
  genError.value = ''
  startProgress()
  try {
    const r = await api.post<{
      gameId: number
      shareUrl: string
      shareCode: string
      title: string
      questionCount: number
      requestedCount: number
      shortfall: number
      genMode: string
      aiGenerated: number
    }>('/api/games/create', {
      bankIds: selectedBanks.value.map((b) => b.id),
      templateId: tpl.value.id,
      difficulty: form.difficulty,
      questionCount: form.questionCount,
      playLimit: form.playLimit,
      allowReplay: form.allowReplay,
      title: form.title,
    })
    sessionStorage.setItem('game_create_result', JSON.stringify(r))
    router.push(`/games/success?id=${r.gameId}`)
  } catch (e) {
    genError.value = e instanceof Error ? e.message : String(e)
  } finally {
    stopProgress()
    generating.value = false
  }
}
</script>

<style scoped>
.create-page { max-width: 1100px; }
.mt { margin-top: 16px; }
.mb { margin-bottom: 12px; }
.subject-bar {
  display: flex;
  align-items: center;
  gap: 14px;
  padding-bottom: 4px;
  border-bottom: 1px dashed var(--el-border-color-lighter);
}
.bar-label { font-size: 13px; font-weight: 600; color: var(--el-text-color-secondary); }
.step-body { display: flex; gap: 20px; align-items: stretch; }
.bank-pane { flex: 1; min-width: 0; }
.sel-pane { width: 320px; flex-shrink: 0; display: flex; flex-direction: column; }
.sel-head { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 10px; }
.sel-title { font-weight: 600; color: var(--el-text-color-primary); }
.sel-title .over { color: var(--el-color-danger); }
.sel-list {
  flex: 1;
  overflow: auto;
  max-height: 380px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px;
}
.sel-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 12px;
  border-bottom: 1px solid var(--el-border-color-extra-light);
}
.sel-item:last-child { border-bottom: none; }
.sel-main { flex: 1; min-width: 0; }
.sel-name { display: block; font-size: 13px; color: var(--el-text-color-primary); }
.sel-meta { font-size: 12px; color: var(--el-text-color-secondary); }
.actions { margin-top: 20px; display: flex; gap: 10px; justify-content: flex-end; }
.hint { color: var(--el-text-color-secondary); font-size: 12px; }
.ml { margin-left: 8px; }
.kp-tags { display: flex; flex-wrap: wrap; gap: 6px; }
.bank-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 12px; }
.bank-card { border: 1px solid var(--el-border-color); border-radius: 8px; padding: 12px; cursor: pointer; transition: all .15s; }
.bank-card:hover { border-color: var(--el-color-primary-light-5); }
.bank-card.active { border-color: var(--el-color-primary); box-shadow: 0 0 0 1px var(--el-color-primary) inset; }
.bank-card.disabled { opacity: 0.55; cursor: not-allowed; }
.bank-head { display: flex; justify-content: space-between; align-items: center; gap: 6px; margin-bottom: 6px; }
.bank-desc { color: var(--el-text-color-secondary); font-size: 12px; min-height: 18px; margin-bottom: 8px; }
.bank-meta { display: flex; gap: 6px; flex-wrap: wrap; }
.tpl-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 14px; }
.tpl-card { border: 1px solid var(--el-border-color); border-radius: 8px; padding: 14px; cursor: pointer; transition: all .15s; }
.tpl-card:hover { border-color: var(--el-color-primary-light-5); }
.tpl-card.active { border-color: var(--el-color-primary); box-shadow: 0 0 0 1px var(--el-color-primary) inset; }
.tpl-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; }
.tpl-name { font-weight: 600; }
.tpl-desc { color: var(--el-text-color-secondary); font-size: 13px; min-height: 36px; }
.tpl-scope { margin-top: 8px; display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
.rules-link { font-size: 12px; margin-left: auto; }
.mr { margin-right: 4px; }
.gen-progress { max-width: 560px; margin: 8px 0; }
.stage-text { color: var(--el-text-color-secondary); font-size: 13px; margin-top: 8px; }
</style>
