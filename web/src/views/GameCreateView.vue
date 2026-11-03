<template>
  <div class="create-page">
    <el-card shadow="never">
      <el-steps :active="step" align-center finish-status="success">
        <el-step title="选择知识点" />
        <el-step title="选择模板" />
        <el-step title="配置并生成" />
      </el-steps>
    </el-card>

    <!-- Step 1 · 知识点 -->
    <el-card v-show="step === 0" shadow="never" class="mt">
      <div class="step-body">
        <div class="tree-pane">
          <KnowledgeTree :selected-id="kp?.id ?? null" @select="onSelectKp" />
        </div>
        <div class="kp-pane">
          <el-descriptions v-if="kp" :column="1" border title="已选知识点">
            <el-descriptions-item label="名称">{{ kp.name }}</el-descriptions-item>
            <el-descriptions-item label="层级">
              <el-tag v-if="kp.level < 5" type="warning" size="small">非具体知识点（第{{ kp.level }}层）</el-tag>
              <el-tag v-else type="success" size="small">具体知识点</el-tag>
            </el-descriptions-item>
            <el-descriptions-item label="学科 / 年级">{{ kp.subject }} · {{ kp.grade }}</el-descriptions-item>
            <el-descriptions-item label="直接题量">
              <el-tag :type="kp.questionCount > 0 ? 'primary' : 'danger'" size="small">{{ kp.questionCount }} 题</el-tag>
              <span v-if="kp.questionCount > 0 && kp.questionCount < 15" class="hint">题库较薄，生成时会尝试 AI 补题</span>
            </el-descriptions-item>
          </el-descriptions>
          <el-empty v-else description="在左侧选择一个知识点" />
          <div class="actions">
            <el-button type="primary" :disabled="!canNext1" @click="step = 1">下一步：选模板</el-button>
          </div>
        </div>
      </div>
    </el-card>

    <!-- Step 2 · 模板 -->
    <el-card v-show="step === 1" shadow="never" class="mt" v-loading="loadingTpl">
      <el-alert v-if="kp && kp.level < 5" type="warning" :closable="false" class="mb"
        title="当前选中非具体知识点，生成时将以该节点的直接题目为准（无题会被拒绝）" />
      <el-empty v-if="!templates.length && !loadingTpl" description="没有匹配该学科/年级的已上架模板" />
      <div class="tpl-grid">
        <div v-for="t in templates" :key="t.id" class="tpl-card" :class="{ active: tpl?.id === t.id }"
          @click="tpl = t">
          <div class="tpl-head">
            <span class="tpl-name">{{ t.name }}</span>
            <el-tag size="small" :type="modeTagType(t.mode)">{{ modeLabel(t.mode) }}</el-tag>
          </div>
          <div class="tpl-desc">{{ t.description }}</div>
          <div class="tpl-scope">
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
        <el-form-item label="知识点">
          <el-tag>{{ kp?.name }}</el-tag>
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
import { computed, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { api } from '../lib/api'
import { useDictStore } from '../stores/dict'
import KnowledgeTree from '../components/KnowledgeTree.vue'
import type { KpTreeNode } from '../stores/knowledge'

const router = useRouter()
const dict = useDictStore()

const step = ref(0)
const kp = ref<KpTreeNode | null>(null)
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

type TplItem = {
  id: number
  code: string
  name: string
  mode: string
  description: string
  isOfficial: boolean
  allowedSubjects: string[]
  allowedGrades: string[]
}

const canNext1 = computed(() => !!kp.value)
const defaultTitle = computed(() => (kp.value && tpl.value ? `${kp.value.name}·${tpl.value.name}` : ''))

function onSelectKp(node: KpTreeNode) {
  kp.value = node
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

watch(step, async (s) => {
  if (s === 1 && kp.value) {
    loadingTpl.value = true
    tpl.value = null
    try {
      const r = await api.get<{ items: TplItem[] }>(
        `/api/templates?subject=${encodeURIComponent(kp.value.subject)}&grade=${encodeURIComponent(kp.value.grade)}`,
      )
      templates.value = r.items
    } finally {
      loadingTpl.value = false
    }
  }
})

const STAGES = [
  { at: 8, text: '校验知识点与模板…' },
  { at: 25, text: '从题库抽取可用题目…' },
  { at: 55, text: '题量不足时调用 AI 补题（题库优先，不足才补）…' },
  { at: 80, text: '写入知识点与题目快照…' },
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
  if (!kp.value || !tpl.value) return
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
      kpId: kp.value.id,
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
.step-body { display: flex; gap: 20px; }
.tree-pane { width: 420px; flex-shrink: 0; }
.kp-pane { flex: 1; }
.actions { margin-top: 20px; display: flex; gap: 10px; justify-content: flex-end; }
.hint { color: var(--el-text-color-secondary); font-size: 12px; }
.ml { margin-left: 8px; }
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
