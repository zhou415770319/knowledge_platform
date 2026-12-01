<template>
  <div class="list-page">
    <el-card shadow="never" class="bank-head-card">
      <template #header>
        <div class="head">
          <div class="head-left">
            <el-button size="small" text @click="router.push('/banks')">← 返回</el-button>
            <b class="bank-name">{{ bank?.name || '…' }}</b>
            <el-tag v-if="bank" size="small">{{ subjectLabel(bank.subjectCode) }}</el-tag>
            <el-tag v-if="bank?.parentName" size="small" type="info">子题库 · 上级：{{ bank.parentName }}</el-tag>
            <el-tag v-if="bank?.subCount" size="small" type="info">含 {{ bank.subCount }} 个子题库</el-tag>
            <el-tag v-if="bank?.masteryThreshold" size="small" type="warning">连对 {{ bank.masteryThreshold }} 次归档</el-tag>
            <el-tag v-else size="small" type="info">不归档</el-tag>
          </div>
          <div class="filters">
            <el-button size="small" @click="openExport">导出试卷</el-button>
            <el-button size="small" @click="openGenDlg">从知识点生成</el-button>
            <el-button size="small" @click="uploadDlg = true">拍照/PDF 导入</el-button>
            <el-button size="small" type="primary" @click="openAdd">手动加题</el-button>
          </div>
        </div>
      </template>

      <div v-if="bank" class="stat-row">
        <span>题目总数 <b class="grad-text">{{ bank.questionCount }}</b> / 上限 {{ bank.bankCap }}</span>
        <el-divider direction="vertical" />
        <span>已归档 <b>{{ bank.archivedCount }}</b></span>
        <el-divider direction="vertical" />
        <span>未归类 <b>{{ bank.unclassifiedCount }}</b> 题</span>
        <template v-if="bank.subBanks?.length">
          <el-divider direction="vertical" />
          <span class="kp-distribution">
            子题库：
            <el-tag v-for="s in bank.subBanks" :key="s.id" size="small" class="kp-tag" @click="router.push(`/banks/${s.id}`)">
              {{ s.name }} {{ s.questionCount }}
            </el-tag>
          </span>
        </template>
        <el-divider direction="vertical" />
        <span class="kp-distribution">
          归类分布：
          <el-tag v-for="k in bank.kpDistribution.slice(0, 6)" :key="k.kpId" size="small" class="kp-tag">
            {{ k.kpName }} {{ k.count }}
          </el-tag>
          <el-tooltip v-if="bank.kpDistribution.length > 6" :content="bank.kpDistribution.map(k => `${k.kpName} ${k.count}`).join('、')">
            <el-tag size="small" type="info">等 {{ bank.kpDistribution.length }} 个知识点</el-tag>
          </el-tooltip>
        </span>
      </div>
    </el-card>

    <el-card shadow="never">
      <template #header>
        <div class="head">
          <span>题目列表</span>
          <div class="filters">
            <el-select v-model="q.kpId" placeholder="知识点归类" clearable size="small" style="width: 150px" @change="reload">
              <el-option v-for="k in bank?.kpDistribution ?? []" :key="k.kpId" :label="k.kpName" :value="k.kpId" />
            </el-select>
            <el-select v-model="q.difficulty" placeholder="难度" clearable size="small" style="width: 90px" @change="reload">
              <el-option label="易" :value="1" /><el-option label="中" :value="2" /><el-option label="难" :value="3" />
            </el-select>
            <el-select v-model="q.source" placeholder="来源" clearable size="small" style="width: 110px" @change="reload">
              <el-option label="手动" value="bank" /><el-option label="AI 生成" value="ai" />
              <el-option label="导入" value="import" /><el-option label="识别" value="ocr" />
            </el-select>
            <el-radio-group v-model="q.archived" size="small" @change="reload">
              <el-radio-button value="">全部</el-radio-button>
              <el-radio-button value="0">在用</el-radio-button>
              <el-radio-button value="1">已归档</el-radio-button>
            </el-radio-group>
            <el-input v-model="q.kw" placeholder="搜题干" size="small" clearable style="width: 150px" @keyup.enter="reload" />
          </div>
        </div>
      </template>

      <el-table v-loading="loading" :data="items" stripe>
        <el-table-column label="题型" width="80">
          <template #default="{ row }">
            <el-tag size="small" :type="typeTag(row.type)">{{ typeText(row.type) }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="stem" label="题干" min-width="260" show-overflow-tooltip />
        <el-table-column label="知识点归类" width="160">
          <template #default="{ row }">
            <span v-if="row.kpName">{{ row.kpName }}</span>
            <el-tag v-else size="small" type="info">未归类</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="难度" width="60">
          <template #default="{ row }">{{ ['易', '易', '中', '难'][row.difficulty] || '中' }}</template>
        </el-table-column>
        <el-table-column label="来源" width="80">
          <template #default="{ row }">{{ sourceText(row.source) }}</template>
        </el-table-column>
        <el-table-column width="110">
          <template #header>
            <el-tooltip content="游戏中连续答对达阈值即归档（不再抽到），答错清零重计；每个玩家独立计算。此列为当前账号的进度。" placement="top">
              <span>掌握进度 <el-icon style="vertical-align: -2px"><QuestionFilled /></el-icon></span>
            </el-tooltip>
          </template>
          <template #default="{ row }">
            <template v-if="row.myArchived">
              <el-tag size="small" type="success">已归档</el-tag>
            </template>
            <span v-else-if="row.myConsecutive > 0" class="mastery">{{ row.myConsecutive }}/{{ threshold }}</span>
            <span v-else class="mastery-zero">—</span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="220" fixed="right">
          <template #default="{ row }">
            <el-button size="small" @click="openEdit(row)">编辑</el-button>
            <el-button v-if="!row.archived" size="small" type="warning" plain @click="setArchived(row, true)">归档</el-button>
            <el-button v-else size="small" type="success" plain @click="setArchived(row, false)">恢复</el-button>
            <el-button size="small" type="danger" text @click="removeQ(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>

      <div class="pager">
        <el-pagination
          v-model:current-page="q.page"
          :page-size="q.pageSize"
          :total="total"
          layout="total, prev, pager, next"
          @current-change="loadQuestions"
        />
      </div>
    </el-card>

    <!-- 手动加题 / 编辑 -->
    <el-dialog v-model="qDlg" :title="editing ? '编辑题目' : '手动加题'" width="640px">
      <el-form label-width="80px">
        <el-form-item label="题型">
          <el-radio-group v-model="qf.type">
            <el-radio-button value="single">单选</el-radio-button>
            <el-radio-button value="multi">多选</el-radio-button>
            <el-radio-button value="judge">判断</el-radio-button>
            <el-radio-button value="fill">填空</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="题干" required>
          <el-input v-model="qf.stem" type="textarea" :rows="2" maxlength="500" />
        </el-form-item>
        <el-form-item v-if="qf.type === 'single' || qf.type === 'multi'" label="选项" required>
          <div v-for="(o, i) in qf.options" :key="i" class="opt-row">
            <span class="opt-key">{{ o.key }}</span>
            <el-input v-model="o.text" :placeholder="`选项 ${o.key}`" maxlength="200" />
            <el-button text type="danger" :disabled="qf.options.length <= 2" @click="qf.options.splice(i, 1)">删</el-button>
          </div>
          <el-button size="small" text type="primary" :disabled="qf.options.length >= 8" @click="addOption">+ 加选项</el-button>
        </el-form-item>
        <el-form-item :label="qf.type === 'judge' ? '答案' : '正确答案'" required>
          <el-input v-if="qf.type === 'fill'" v-model="qf.answer" placeholder="填空答案" maxlength="100" />
          <el-select v-else-if="qf.type === 'judge'" v-model="qf.answer" style="width: 160px">
            <el-option label="正确" value="true" /><el-option label="错误" value="false" />
          </el-select>
          <el-select v-else v-model="answerKeys" multiple style="width: 240px">
            <el-option v-for="o in qf.options" :key="o.key" :label="o.key" :value="o.key" />
          </el-select>
        </el-form-item>
        <el-form-item label="解析" required>
          <el-input v-model="qf.analysis" type="textarea" :rows="2" maxlength="500" placeholder="答错时展示给玩家，必填" />
        </el-form-item>
        <el-form-item label="难度">
          <el-radio-group v-model="qf.difficulty">
            <el-radio-button :value="1">易</el-radio-button>
            <el-radio-button :value="2">中</el-radio-button>
            <el-radio-button :value="3">难</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="知识点">
          <el-select v-model="qf.kpId" clearable filterable placeholder="选择归类（可空）" style="width: 100%">
            <el-option v-for="k in kpOptions" :key="k.id" :label="k.name" :value="k.id" />
          </el-select>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="qDlg = false">取消</el-button>
        <el-button type="primary" :loading="busy" @click="saveQuestion">{{ editing ? '保存' : '加入题库' }}</el-button>
      </template>
    </el-dialog>

    <!-- 从知识点生成（P3）：选题点 → AI 草稿 → 校对入库 -->
    <el-dialog v-model="genDlg" title="从知识点生成题目" width="620px" @open="genKps = []">
      <el-alert type="info" :closable="false" class="mb">
        选择知识点后 AI 生成<b>草稿</b>，校对确认后才会加入题库；低置信度题目会标黄提示。
      </el-alert>
      <el-form label-width="80px">
        <el-form-item label="知识点" required>
          <div class="tree-box">
            <KnowledgeTree :subject-code="bank?.subjectCode" multiple @check="(ns) => (genKps = ns)" />
          </div>
          <div class="form-tip">已选 {{ genKps.length }} 个知识点（最多 10 个）</div>
        </el-form-item>
        <el-form-item label="生成数量">
          <el-input-number v-model="genForm.count" :min="1" :max="20" />
        </el-form-item>
        <el-form-item label="难度">
          <el-radio-group v-model="genForm.difficulty">
            <el-radio-button :value="1">易</el-radio-button>
            <el-radio-button :value="2">中</el-radio-button>
            <el-radio-button :value="3">难</el-radio-button>
          </el-radio-group>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="genDlg = false">取消</el-button>
        <el-button type="primary" :loading="generating" @click="generateDraft">
          {{ generating ? '生成中（约 10-30 秒）…' : '生成草稿' }}
        </el-button>
      </template>
    </el-dialog>

    <!-- 草稿校对 -->
    <el-dialog v-model="draftDlg" title="草稿校对（确认后入库）" width="760px" top="4vh">
      <el-alert v-if="draftRejected.length" type="warning" :closable="false" class="mb">
        另有 {{ draftRejected.length }} 题被自动淘汰（重复/校验失败）：{{ draftRejected.slice(0, 3).map((r) => r.reason).join('；') }}
      </el-alert>
      <div class="draft-list">
        <el-card v-for="(d, i) in drafts" :key="i" shadow="never" class="draft-card" :class="{ dim: !d.include }">
          <div class="draft-head">
            <el-checkbox v-model="d.include">入库</el-checkbox>
            <el-tag size="small">{{ d.kpName }}</el-tag>
            <el-tag size="small" :type="typeTag(d.type)">{{ typeText(d.type) }}</el-tag>
            <el-tag v-if="d.flagged" size="small" type="warning">低置信 {{ d.confidence }}</el-tag>
            <span v-else class="conf">置信 {{ d.confidence }}</span>
            <el-select v-model="d.kpId" placeholder="知识点归类（可选）" clearable filterable size="small" style="width: 190px">
              <el-option v-for="k in kpOptions" :key="k.id" :label="k.name" :value="k.id" />
            </el-select>
            <el-button size="small" text type="danger" class="draft-del" @click="drafts.splice(i, 1)">移除</el-button>
          </div>
          <el-input v-model="d.stem" type="textarea" :rows="2" class="mt" maxlength="500" />
          <div v-if="d.type === 'single' || d.type === 'multi'" class="mt">
            <div v-for="(o, oi) in d.options" :key="oi" class="opt-row">
              <span class="opt-key">{{ o.key }}</span>
              <el-input v-model="o.text" maxlength="200" />
            </div>
            <el-select v-model="d.answer" multiple :placeholder="d.type === 'multi' ? '正确答案（可多选）' : '正确答案'" class="mt" style="width: 260px">
              <el-option v-for="o in d.options" :key="o.key" :label="o.key" :value="o.key" />
            </el-select>
          </div>
          <el-select v-else-if="d.type === 'judge'" v-model="d.answer" class="mt" style="width: 160px">
            <el-option label="正确" value="true" /><el-option label="错误" value="false" />
          </el-select>
          <el-input v-else v-model="d.answer" class="mt" placeholder="答案" maxlength="200" />
          <el-input v-model="d.analysis" type="textarea" :rows="2" class="mt" placeholder="解析（必填）" maxlength="500" />
          <div class="mt diff-row">
            难度：
            <el-radio-group v-model="d.difficulty" size="small">
              <el-radio-button :value="1">易</el-radio-button>
              <el-radio-button :value="2">中</el-radio-button>
              <el-radio-button :value="3">难</el-radio-button>
            </el-radio-group>
          </div>
        </el-card>
      </div>
      <template #footer>
        <el-button @click="draftDlg = false">取消</el-button>
        <el-button type="primary" :loading="busy" :disabled="!drafts.some((d) => d.include)" @click="confirmDraft">
          确认入库（{{ drafts.filter((d) => d.include).length }} 题）
        </el-button>
      </template>
    </el-dialog>

    <!-- 拍照/PDF 导入（P4）：图片直传 AI 识别，不落存储 -->
    <el-dialog v-model="uploadDlg" title="拍照 / PDF 试卷导入" width="640px" top="4vh" @close="pages = []">
      <el-alert type="info" :closable="false" class="mb">
        上传试卷照片或 PDF（≤{{ maxPages }} 张），AI 识别为题目<b>草稿</b>，校对确认后才加入题库。
        需要 AI 配置为<b>多模态模型</b>（可在「AI 服务配置」页点"识图"测试）。
      </el-alert>

      <el-upload
        drag
        multiple
        :show-file-list="false"
        accept="image/png,image/jpeg,image/webp,.pdf"
        :before-upload="handleUpload"
      >
        <el-icon :size="36" class="upload-icon"><UploadFilled /></el-icon>
        <div class="upload-text">拖拽或点击上传：图片（png/jpg/webp）或 PDF（≤10 页）</div>
      </el-upload>

      <div v-if="pages.length" class="page-list">
        <div v-for="(p, i) in pages" :key="i" class="page-item">
          <img :src="p" class="page-thumb" />
          <el-button size="small" text type="danger" @click="pages.splice(i, 1)">移除</el-button>
        </div>
      </div>
      <div class="form-tip">已添加 {{ pages.length }}/{{ maxPages }} 张，识别不占用任何存储空间</div>

      <template #footer>
        <el-button @click="uploadDlg = false">取消</el-button>
        <el-button type="primary" :loading="ocrRunning" :disabled="!pages.length" @click="runOcr">
          {{ ocrRunning ? '识别中（多页可能需要 1-2 分钟）…' : '开始识别' }}
        </el-button>
      </template>
    </el-dialog>

    <!-- 导出试卷 -->
    <el-dialog v-model="exportDlg" title="导出试卷" width="560px">
      <el-alert v-if="!auth.isMember" type="info" :closable="false" class="mb" show-icon
        title="普通用户每次可导出 10 / 20 题；开通会员后可导出 50 / 100 题" />
      <el-form label-width="88px">
        <el-form-item label="试卷标题">
          <el-input v-model="exportForm.title" maxlength="60" placeholder="留空则用「题库名 · 练习卷」" />
        </el-form-item>
        <el-form-item label="题目范围">
          <el-radio-group v-model="exportForm.count">
            <el-radio-button v-for="n in countOptions" :key="n" :value="n">{{ n }} 题</el-radio-button>
          </el-radio-group>
          <div v-if="!auth.isMember" class="form-tip">
            <el-tag size="small" type="warning">会员可解锁 50 / 100 题</el-tag>
            <el-button size="small" text type="primary" @click="router.push('/subscribe')">了解会员</el-button>
          </div>
        </el-form-item>
        <el-form-item v-if="bank?.subCount" label="含子题库">
          <el-switch v-model="exportForm.includeSubs" />
          <span class="form-tip inline">从本库及其 {{ bank.subCount }} 个子题库抽题</span>
        </el-form-item>
        <el-form-item label="难度">
          <el-radio-group v-model="exportForm.difficulty" size="small">
            <el-radio-button :value="0">不限</el-radio-button>
            <el-radio-button :value="1">易</el-radio-button>
            <el-radio-button :value="2">中</el-radio-button>
            <el-radio-button :value="3">难</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="导出格式">
          <el-radio-group v-model="exportForm.format">
            <el-radio-button value="docx">Word 文档</el-radio-button>
            <el-radio-button value="print">PDF（打印另存）</el-radio-button>
          </el-radio-group>
        </el-form-item>
      </el-form>
      <div class="form-tip">试卷含题目卷与答案卷两部分（分页分隔）；题目随机抽取，答案不会出现在题目卷中。</div>
      <template #footer>
        <el-button @click="exportDlg = false">取消</el-button>
        <el-button type="primary" :loading="exporting" @click="doExport">导出</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { UploadFilled, QuestionFilled } from '@element-plus/icons-vue'
import { api, ApiError } from '../lib/api'
import { useDictStore } from '../stores/dict'
import { useAuthStore } from '../stores/auth'
import KnowledgeTree from '../components/KnowledgeTree.vue'

type KpDist = { kpId: number; kpName: string; count: number }
type Bank = {
  id: number; name: string; subjectCode: string; description: string
  masteryThreshold: number; bankCap: number; questionCount: number; archivedCount: number
  unclassifiedCount: number; kpDistribution: KpDist[]
  parentName?: string | null; subCount?: number
  subBanks?: { id: number; name: string; questionCount: number; archivedCount: number }[]
}
type Q = {
  id: number; kpId: number | null; kpName: string | null; type: string
  stem: string; options: { key: string; text: string }[]; answer: string; analysis: string
  difficulty: number; source: string; useCount: number; archived: boolean
  myConsecutive: number; myArchived: boolean
}
type KpOption = { id: number; name: string }

const route = useRoute()
const router = useRouter()
const dict = useDictStore()
const auth = useAuthStore()

const bankId = computed(() => Number(route.params.id))
const bank = ref<Bank | null>(null)
const items = ref<Q[]>([])
const total = ref(0)
const loading = ref(false)
const busy = ref(false)
const kpOptions = ref<KpOption[]>([])

const q = reactive({ page: 1, pageSize: 20, kpId: null as number | null, difficulty: null as number | null, source: '', kw: '', archived: '' as '' | '0' | '1' })

const qDlg = ref(false)
const editing = ref<Q | null>(null)
const qf = ref({ type: 'single', stem: '', options: [{ key: 'A', text: '' }, { key: 'A', text: '' }], answer: '', analysis: '', difficulty: 2, kpId: null as number | null })
const answerKeys = ref<string[]>([])
const genDlg = ref(false)
const uploadDlg = ref(false)
const genKps = ref<{ id: number; name: string }[]>([])
const genForm = ref({ count: 5, difficulty: 2 })
const generating = ref(false)
const draftDlg = ref(false)
const drafts = ref<DraftItem[]>([])
const draftRejected = ref<{ stem: string; reason: string }[]>([])
const draftSource = ref<'ai' | 'ocr'>('ai')

const pages = ref<string[]>([])
const maxPages = 10
const ocrRunning = ref(false)

// 导出试卷
const exportDlg = ref(false)
const exporting = ref(false)
const countOptions = computed(() => (auth.isMember ? [10, 20, 50, 100] : [10, 20]))
const exportForm = reactive({ count: 10, format: 'docx' as 'docx' | 'print', includeSubs: true, difficulty: 0, title: '' })

function openExport() {
  exportForm.count = countOptions.value[0]
  exportDlg.value = true
}

async function doExport() {
  exporting.value = true
  try {
    const payload = {
      bankId: bankId.value,
      count: exportForm.count,
      format: exportForm.format,
      includeSubs: exportForm.includeSubs,
      difficulty: exportForm.difficulty,
      title: exportForm.title,
    }
    if (exportForm.format === 'print') {
      const r = await api.post<{ html: string; fileName: string; count: number }>('/api/export/paper', payload)
      const win = window.open('', '_blank')
      if (!win) { ElMessage.warning('请允许弹出窗口以打开打印页'); return }
      win.document.write(r.html)
      win.document.close()
      ElMessage.success(`已生成 ${r.count} 题，在打印窗口选「另存为 PDF」`)
    } else {
      // 二进制下载：走原生 fetch，解析 docx
      const res = await fetch('/api/export/paper', {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!res.ok) {
        const j = await res.json().catch(() => null)
        throw new ApiError(String(j?.code ?? 'INTERNAL'), j?.message ?? '导出失败', res.status)
      }
      const blob = await res.blob()
      const dispo = res.headers.get('content-disposition') ?? ''
      const m = dispo.match(/filename\*=UTF-8''([^;]+)/)
      const fileName = m ? decodeURIComponent(m[1]) : `${bank.value?.name ?? '试卷'}.docx`
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = fileName
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
      ElMessage.success(`已导出 ${res.headers.get('x-paper-count') ?? exportForm.count} 题`)
    }
    exportDlg.value = false
  } catch (e) {
    ElMessage.error(e instanceof ApiError ? e.message : '导出失败')
  } finally {
    exporting.value = false
  }
}

type DraftItem = {
  include: boolean
  kpId: number | null
  kpName: string
  type: string
  stem: string
  options: { key: string; text: string }[]
  answer: string | string[]
  analysis: string
  difficulty: number
  confidence: number
  flagged: boolean
}

const threshold = computed(() => bank.value?.masteryThreshold ?? 0)

onMounted(async () => {
  await dict.load()
  await loadBank()
  await reload()
  loadKpOptions()
})

async function loadBank() {
  try {
    bank.value = await api.get<Bank>(`/api/banks/${bankId.value}`)
  } catch (e) {
    ElMessage.error(e instanceof ApiError ? e.message : '题库不存在')
    router.replace('/banks')
  }
}

async function reload() {
  q.page = 1
  await loadQuestions()
}

async function loadQuestions() {
  loading.value = true
  try {
    const params = new URLSearchParams()
    if (q.kpId) params.set('kpId', String(q.kpId))
    if (q.difficulty) params.set('difficulty', String(q.difficulty))
    if (q.source) params.set('source', q.source)
    if (q.kw.trim()) params.set('kw', q.kw.trim())
    if (q.archived !== '') params.set('archived', q.archived)
    const r = await api.get<{ items: Q[]; total: number }>(`/api/banks/${bankId.value}/questions?${params.toString()}&page=${q.page}&pageSize=${q.pageSize}`)
    items.value = r.items
    total.value = r.total
  } finally {
    loading.value = false
  }
}

/** 本学科知识点下拉（懒加载树太重，直接用题库归类 + 学科下全部知识点搜索） */
async function loadKpOptions() {
  if (!bank.value) return
  try {
    const r = await api.get<{ items: KpOption[] }>(
      `/api/knowledge/list?subject=${encodeURIComponent(bank.value.subjectCode)}&pageSize=100`,
    )
    kpOptions.value = r.items
  } catch { /* 知识点接口路径不同时忽略，归类仍可用题库已有分布 */ }
}

function openAdd() {
  editing.value = null
  qf.value = { type: 'single', stem: '', options: [{ key: 'A', text: '' }, { key: 'B', text: '' }], answer: '', analysis: '', difficulty: 2, kpId: null }
  answerKeys.value = []
  qDlg.value = true
}

function openEdit(row: Q) {
  editing.value = row
  qf.value = {
    type: row.type === 'multi' || row.type === 'judge' || row.type === 'fill' ? row.type : 'single',
    stem: row.stem,
    options: (row.options ?? []).length ? row.options.map((o) => ({ ...o })) : [{ key: 'A', text: '' }, { key: 'B', text: '' }],
    answer: row.answer,
    analysis: row.analysis,
    difficulty: row.difficulty,
    kpId: row.kpId,
  }
  answerKeys.value = row.type === 'multi' ? String(row.answer).split(',').map((s) => s.trim()) : []
  qDlg.value = true
}

function addOption() {
  const next = String.fromCharCode(65 + qf.value.options.length)
  qf.value.options.push({ key: next, text: '' })
}

async function saveQuestion() {
  const f = qf.value
  if (!f.stem.trim()) return ElMessage.warning('请填写题干')
  let answer = f.answer
  if (f.type === 'multi') {
    if (!answerKeys.value.length) return ElMessage.warning('请选择正确答案')
    answer = answerKeys.value.join(',')
  } else if (f.type === 'single') {
    if (!answerKeys.value.length) return ElMessage.warning('请选择正确答案')
    answer = answerKeys.value[0]
  } else if (!answer.trim()) {
    return ElMessage.warning('请填写答案')
  }
  if (!f.analysis.trim()) return ElMessage.warning('请填写解析（答错时展示给玩家）')
  if ((f.type === 'single' || f.type === 'multi') && f.options.some((o) => !o.text.trim())) {
    return ElMessage.warning('选项内容不能为空')
  }

  busy.value = true
  try {
    const body = { kpId: f.kpId, type: f.type, stem: f.stem, options: f.options, answer, analysis: f.analysis, difficulty: f.difficulty }
    if (editing.value) {
      await api.put(`/api/banks/${bankId.value}/questions/${editing.value.id}`, body)
      ElMessage.success('已保存')
    } else {
      await api.post(`/api/banks/${bankId.value}/questions`, body)
      ElMessage.success('题目已加入题库')
    }
    qDlg.value = false
    await Promise.all([loadQuestions(), loadBank()])
  } catch (e) {
    ElMessage.error(e instanceof ApiError ? e.message : '保存失败')
  } finally {
    busy.value = false
  }
}

async function setArchived(row: Q, archived: boolean) {
  try {
    await api.patch(`/api/banks/${bankId.value}/questions/${row.id}/archive`, { archived })
    ElMessage.success(archived ? '已归档，新游戏不再抽到' : '已恢复')
    await Promise.all([loadQuestions(), loadBank()])
  } catch (e) {
    ElMessage.error(e instanceof ApiError ? e.message : '操作失败')
  }
}

async function removeQ(row: Q) {
  try {
    await ElMessageBox.confirm('删除题目后，已生成的游戏使用快照不受影响；错题本中的该题也会清理。确认删除？', '删除题目',
      { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' })
  } catch { return }
  try {
    await api.delete(`/api/banks/${bankId.value}/questions/${row.id}`)
    ElMessage.success('已删除')
    await Promise.all([loadQuestions(), loadBank()])
  } catch (e) {
    ElMessage.error(e instanceof ApiError ? e.message : '删除失败')
  }
}

function openGenDlg() { genDlg.value = true }

/* ---------------------- 拍照/PDF 导入（P4） ---------------------- */

/** 上传入口：图片压缩转 dataURL；PDF 用 pdf.js 逐页转图 */
async function handleUpload(file: File) {
  if (pages.value.length >= maxPages) {
    ElMessage.warning(`一次最多 ${maxPages} 张，请分批识别`)
    return false
  }
  try {
    if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') {
      await renderPdfToPages(file)
    } else if (file.type.startsWith('image/')) {
      const dataUrl = await compressImage(file)
      pages.value.push(dataUrl)
    } else {
      ElMessage.warning('仅支持图片（png/jpg/webp）或 PDF')
    }
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '文件处理失败')
  }
  return false // 阻止 el-upload 自动上传
}

/** 图片压缩：长边 ≤1600px，JPEG 0.85 */
function compressImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const img = new Image()
      img.onload = () => {
        const scale = Math.min(1, 1600 / Math.max(img.width, img.height))
        const canvas = document.createElement('canvas')
        canvas.width = Math.round(img.width * scale)
        canvas.height = Math.round(img.height * scale)
        canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
        resolve(canvas.toDataURL('image/jpeg', 0.85))
      }
      img.onerror = () => reject(new Error('图片读取失败'))
      img.src = String(reader.result)
    }
    reader.onerror = () => reject(new Error('文件读取失败'))
    reader.readAsDataURL(file)
  })
}

/** PDF 逐页转 JPEG dataURL（最多 maxPages 页） */
async function renderPdfToPages(file: File) {
  const pdfjs = await import('pdfjs-dist')
  const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

  const buf = await file.arrayBuffer()
  const pdf = await pdfjs.getDocument({ data: buf }).promise
  const total = Math.min(pdf.numPages, maxPages - pages.value.length)
  if (pdf.numPages > maxPages) ElMessage.warning(`PDF 共 ${pdf.numPages} 页，仅取前 ${maxPages} 页`)
  for (let i = 1; i <= total; i++) {
    const page = await pdf.getPage(i)
    const baseViewport = page.getViewport({ scale: 1 })
    const scale = Math.min(2, 1600 / Math.max(baseViewport.width, baseViewport.height))
    const viewport = page.getViewport({ scale })
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(viewport.width)
    canvas.height = Math.round(viewport.height)
    await page.render({ canvas, canvasContext: canvas.getContext('2d')!, viewport }).promise
    pages.value.push(canvas.toDataURL('image/jpeg', 0.85))
  }
}

async function runOcr() {
  if (!pages.value.length) return
  ocrRunning.value = true
  try {
    const r = await api.post<{
      drafts: (DraftItem & { topic?: string })[]
      rejected: { stem: string; reason: string }[]
      rawCount: number
    }>(`/api/banks/${bankId.value}/ocr-draft`, { images: pages.value })
    if (!r.drafts.length) {
      ElMessage.warning('没有识别出可用题目：' + (r.rejected[0]?.reason ?? '图片中可能没有完整题目'))
      return
    }
    draftSource.value = 'ocr'
    drafts.value = r.drafts.map((d) => ({
      ...d,
      include: true,
      options: (d.options ?? []).map((o) => ({ ...o })),
      answer: d.type === 'multi' ? String(d.answer).split(',').filter(Boolean) : String(d.answer ?? ''),
    })) as DraftItem[]
    draftRejected.value = r.rejected
    uploadDlg.value = false
    draftDlg.value = true
  } catch (e) {
    ElMessage.error(e instanceof ApiError ? e.message : '识别失败')
  } finally {
    ocrRunning.value = false
  }
}

async function generateDraft() {
  if (!genKps.value.length) return ElMessage.warning('请先勾选知识点')
  if (genKps.value.length > 10) return ElMessage.warning('单次最多选择 10 个知识点')
  generating.value = true
  try {
    const r = await api.post<{ drafts: DraftItem[]; rejected: { stem: string; reason: string }[] }>(
      `/api/banks/${bankId.value}/generate-draft`,
      { kpIds: genKps.value.map((k) => k.id), count: genForm.value.count, difficulty: genForm.value.difficulty },
    )
    if (!r.drafts.length) {
      ElMessage.warning('没有生成可用草稿：' + (r.rejected[0]?.reason ?? 'AI 未返回有效题目'))
      return
    }
    draftSource.value = 'ai'
    drafts.value = r.drafts.map((d) => ({
      ...d,
      include: true,
      options: (d.options ?? []).map((o) => ({ ...o })),
      answer: d.type === 'multi' ? String(d.answer).split(',').filter(Boolean) : String(d.answer ?? ''),
    })) as DraftItem[]
    draftRejected.value = r.rejected
    genDlg.value = false
    draftDlg.value = true
  } catch (e) {
    ElMessage.error(e instanceof ApiError ? e.message : '生成失败')
  } finally {
    generating.value = false
  }
}

async function confirmDraft() {
  const picked = drafts.value.filter((d) => d.include)
  for (const d of picked) {
    if (!d.stem.trim() || !d.analysis.trim()) return ElMessage.warning('存在题干或解析为空的草稿，请补全或移除')
    const ans = Array.isArray(d.answer) ? d.answer.join(',') : d.answer
    if (!String(ans).trim()) return ElMessage.warning('存在未设置答案的草稿')
    if ((d.type === 'single' || d.type === 'multi') && (d.options ?? []).some((o) => !o.text.trim())) {
      return ElMessage.warning('存在空选项的草稿')
    }
  }
  busy.value = true
  try {
    const items = picked.map((d) => ({
      kpId: d.kpId,
      type: d.type,
      stem: d.stem,
      options: d.options,
      answer: Array.isArray(d.answer) ? d.answer.join(',') : d.answer,
      analysis: d.analysis,
      difficulty: d.difficulty,
      confidence: d.confidence,
      source: draftSource.value,
    }))
    const r = await api.post<{ inserted: number }>(`/api/banks/${bankId.value}/confirm-draft`, { items })
    ElMessage.success(`已入库 ${r.inserted} 题`)
    draftDlg.value = false
    await Promise.all([loadQuestions(), loadBank()])
  } catch (e) {
    ElMessage.error(e instanceof ApiError ? e.message : '入库失败')
  } finally {
    busy.value = false
  }
}

function subjectLabel(code: string): string {
  return dict.subjects.find((s) => s.code === code)?.label ?? code
}
function typeText(t: string): string {
  return ({ single: '单选', multi: '多选', judge: '判断', fill: '填空', matching: '配对', word_order: '排序' } as Record<string, string>)[t] ?? t
}
function typeTag(t: string): string {
  return ({ single: '', multi: 'warning', judge: 'success', fill: 'info', matching: 'warning', word_order: 'danger' } as Record<string, string>)[t] ?? 'info'
}
function sourceText(s: string): string {
  return ({ bank: '手动', ai: 'AI', import: '导入', ocr: '识别' } as Record<string, string>)[s] ?? s
}

watch(bankId, () => { if (route.path.startsWith('/banks/')) { loadBank(); reload() } })
</script>

<style scoped>
.head { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; }
.head-left { display: flex; align-items: center; gap: 8px; }
.bank-name { font-size: 16px; }
.filters { display: flex; gap: 8px; flex-wrap: wrap; }
.stat-row { color: var(--el-text-color-regular); font-size: 13px; display: flex; align-items: center; flex-wrap: wrap; gap: 4px; }
.kp-tag { margin: 2px; }
.mastery { color: var(--el-color-warning); font-weight: 600; }
.mastery-zero { color: var(--el-text-color-placeholder); }
.opt-row { display: flex; gap: 8px; align-items: center; margin-bottom: 6px; width: 100%; }
.opt-key { width: 20px; font-weight: 600; }
.tree-box { width: 100%; max-height: 260px; overflow: auto; border: 1px solid var(--el-border-color-lighter); border-radius: 6px; padding: 6px; }
.form-tip { font-size: 12px; color: var(--el-text-color-secondary); margin-top: 4px; }
.draft-list { max-height: 62vh; overflow: auto; display: flex; flex-direction: column; gap: 10px; }
.draft-card.dim { opacity: 0.5; }
.draft-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.draft-del { margin-left: auto; }
.conf { font-size: 12px; color: var(--el-text-color-secondary); }
.mt { margin-top: 8px; }
.diff-row { font-size: 13px; color: var(--el-text-color-regular); display: flex; align-items: center; gap: 8px; }
.upload-icon { color: var(--el-color-primary); margin-bottom: 6px; }
.upload-text { font-size: 13px; color: var(--el-text-color-secondary); }
.page-list { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 12px; }
.page-item { display: flex; flex-direction: column; align-items: center; gap: 4px; }
.page-thumb { width: 96px; height: 128px; object-fit: cover; border-radius: 6px; border: 1px solid var(--el-border-color); }
.pager { display: flex; justify-content: flex-end; margin-top: 12px; }
.mb { margin-bottom: 12px; }
</style>
