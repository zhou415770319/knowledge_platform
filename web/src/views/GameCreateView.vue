<template>
  <div class="create-page">
    <el-card shadow="never">
      <el-steps :active="step" align-center finish-status="success">
        <el-step title="选择知识点" />
        <el-step title="选择模板" />
        <el-step title="配置并生成" />
      </el-steps>
    </el-card>

    <!-- Step 1 · 学科 + 知识点（多选） -->
    <el-card v-show="step === 0" shadow="never" class="mt">
      <div class="subject-bar">
        <span class="bar-label">选择学科</span>
        <el-radio-group v-model="subject">
          <el-radio-button v-for="s in dict.subjects" :key="s.code" :value="s.code">{{ s.label }}</el-radio-button>
        </el-radio-group>
      </div>
      <div class="step-body mt">
        <div class="tree-pane">
          <KnowledgeTree
            v-if="subject"
            ref="treeRef"
            :key="subject"
            multiple
            :subject-code="subject"
            @check="onCheck"
          />
          <el-empty v-else description="请先选择学科" />
        </div>
        <div class="kp-pane">
          <div class="sel-head">
            <span class="sel-title">已选知识点 <b :class="{ over: selected.length > 10 }">{{ selected.length }}</b>/10</span>
            <span v-if="selected.length" class="hint">题库合计 {{ totalQ }} 题{{ totalQ < form.questionCount ? '（不足将尝试 AI 补题）' : '' }}</span>
          </div>
          <div v-if="selected.length" class="sel-list">
            <div v-for="k in selected" :key="k.id" class="sel-item">
              <div class="sel-main">
                <span class="sel-name">{{ k.name }}</span>
                <span class="sel-meta">{{ dict.labelOf('grade', k.grade) }} · 第{{ k.level }}层</span>
              </div>
              <el-tag size="small" :type="k.questionCount > 0 ? 'primary' : 'danger'">{{ k.questionCount }} 题</el-tag>
              <el-button link type="danger" size="small" @click="removeKp(k)">移除</el-button>
            </div>
          </div>
          <el-empty
            v-else
            description="在左侧勾选知识点（仅叶子层可勾选，可勾父级全选子级）"
            :image-size="90"
          />
          <el-alert
            v-if="selected.length > 10"
            type="error"
            :closable="false"
            class="mt"
            title="最多选择 10 个知识点，请取消部分勾选"
          />
          <div class="actions">
            <el-button type="primary" :disabled="!canNext1" @click="step = 1">下一步：选模板</el-button>
          </div>
        </div>
      </div>
    </el-card>

    <!-- Step 2 · 模板 -->
    <el-card v-show="step === 1" shadow="never" class="mt" v-loading="loadingTpl">
      <el-alert v-if="selected.length" type="info" :closable="false" class="mb"
        :title="`将从 ${selected.length} 个知识点按「${form.questionCount} 题」均摊抽题，题库不足的知识点会自动尝试 AI 补题`" />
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
          <div class="kp-tags">
            <el-tag v-for="k in selected" :key="k.id" size="small">{{ k.name }}</el-tag>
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
import KnowledgeTree from '../components/KnowledgeTree.vue'
import type { KpTreeNode } from '../stores/knowledge'

const router = useRouter()
const dict = useDictStore()

const step = ref(0)
const subject = ref('')
const selected = ref<KpTreeNode[]>([])
const treeRef = ref<InstanceType<typeof KnowledgeTree> | null>(null)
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

const MAX_KPS = 10

onMounted(() => {
  // 学科单选依赖字典（subjects），进入向导即加载
  dict.load()
})
const canNext1 = computed(() => selected.value.length >= 1 && selected.value.length <= MAX_KPS)
const totalQ = computed(() => selected.value.reduce((s, k) => s + (k.questionCount || 0), 0))
const firstKp = computed(() => selected.value[0] ?? null)
const defaultTitle = computed(() =>
  firstKp.value && tpl.value
    ? `${firstKp.value.name}${selected.value.length > 1 ? `等${selected.value.length}个知识点` : ''}·${tpl.value.name}`
    : '',
)

/** 切换学科：清空已选（树按 :key 重建，只加载该学科） */
watch(subject, () => {
  selected.value = []
  tpl.value = null
})

function onCheck(nodes: KpTreeNode[]) {
  if (nodes.length > MAX_KPS) {
    ElMessage.warning(`最多选择 ${MAX_KPS} 个知识点`)
    return // 不更新 selected，下一步按钮保持禁用，提示用户取消
  }
  selected.value = nodes
}

function removeKp(k: KpTreeNode) {
  treeRef.value?.uncheck(k.id)
  selected.value = selected.value.filter((x) => x.id !== k.id)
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
  if (s === 1 && subject.value) {
    loadingTpl.value = true
    tpl.value = null
    try {
      // 按学科取全部上架模板，年级范围在前端与所选知识点求交集
      const r = await api.get<{ items: TplItem[] }>(
        `/api/templates?subject=${encodeURIComponent(subject.value)}`,
      )
      const grades = [...new Set(selected.value.map((k) => k.grade))]
      templates.value = r.items.filter(
        (t) => !t.allowedGrades.length || t.allowedGrades.some((g) => grades.includes(g)),
      )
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
      kpIds: selected.value.map((k) => k.id),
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
.tree-pane { width: 420px; flex-shrink: 0; min-height: 420px; display: flex; flex-direction: column; }
.kp-pane { flex: 1; display: flex; flex-direction: column; }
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
