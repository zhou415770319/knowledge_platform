<template>
  <div class="landing">
    <!-- 顶部导航 -->
    <header class="nav">
      <div class="nav-inner">
        <router-link to="/" class="brand">
          <span class="brand-logo"><el-icon :size="18"><Trophy /></el-icon></span>
          <span class="brand-name grad-text">测试游戏平台</span>
        </router-link>
        <nav class="nav-links">
          <a href="#how">如何运作</a>
          <a href="#features">平台能力</a>
          <a href="#modes">玩法</a>
          <a href="#faq">常见问题</a>
          <router-link to="/subscribe">订阅账户</router-link>
        </nav>
        <div class="nav-actions">
          <ThemeToggle />
          <el-button v-if="loggedIn" type="primary" round @click="router.push('/dashboard')">进入工作台</el-button>
          <template v-else>
            <el-button text class="nav-login" @click="router.push('/login')">登录</el-button>
            <el-button type="primary" round @click="goStart">免费开始</el-button>
          </template>
        </div>
      </div>
    </header>

    <!-- 首屏 -->
    <section class="hero">
      <div class="glow g1" />
      <div class="glow g2" />
      <div class="hero-inner">
        <div class="hero-copy">
          <span class="pill">✨ AI 出题 · 学生免登录即可游玩</span>
          <h1>
            把知识点<br />
            <span class="grad-text">变成一场游戏</span>
          </h1>
          <p class="lead">
            选择学科和知识点，AI 自动抽题、缺题自动补齐，30 秒生成可分享的闯关游戏。
            学生扫个码就能玩，自动判分、错题自动沉淀、全班排行榜实时竞技。
          </p>
          <div class="cta">
            <el-button type="primary" size="large" round @click="goStart">
              <el-icon class="mr"><MagicStick /></el-icon>立即生成游戏
            </el-button>
            <el-button size="large" round @click="scrollTo('modes')">看看有哪些玩法</el-button>
          </div>
          <div class="trust">无需注册 · 手机 / 平板 / 电脑全端可玩 · 支持 6 种玩法</div>
        </div>

        <!-- 游戏界面示意（纯 CSS，无图片资源） -->
        <div class="hero-mock">
          <div class="mock-card">
            <div class="mock-top">
              <span class="mock-title">细胞的结构与功能</span>
              <span class="mock-count">3 / 10</span>
            </div>
            <div class="mock-progress"><i /></div>
            <div class="mock-stem">下列哪一项是植物细胞特有、而动物细胞没有的结构？</div>
            <ul class="mock-options">
              <li>线粒体</li>
              <li class="is-correct">细胞壁<el-icon :size="14"><Select /></el-icon></li>
              <li>细胞膜</li>
              <li>核糖体</li>
            </ul>
            <div class="mock-foot">
              <span class="combo">🔥 连对 3 题</span>
              <span class="score">+45 XP</span>
            </div>
          </div>
          <div class="float-chip chip-a">🏆 击败 82% 的同学</div>
          <div class="float-chip chip-b">⚡ 本局满分 120 XP</div>
        </div>
      </div>
    </section>

    <!-- 数据条 -->
    <section class="stats">
      <div class="stat"><b>{{ fmt(stats.questions) }}</b><span>道题目</span></div>
      <i class="sep" />
      <div class="stat"><b>{{ fmt(stats.knowledgePoints) }}</b><span>个知识点</span></div>
      <i class="sep" />
      <div class="stat"><b>{{ fmt(stats.games) }}</b><span>场游戏已生成</span></div>
      <i class="sep" />
      <div class="stat"><b>{{ fmt(stats.players) }}</b><span>位玩家参与</span></div>
    </section>

    <!-- 如何运作 -->
    <section id="how" class="section">
      <h2>三步，把复习变成闯关</h2>
      <p class="section-sub">不用手写题目、不用排版，选完知识点就能开玩</p>
      <div class="steps">
        <div v-for="(s, i) in steps" :key="s.title" class="step">
          <div class="step-no">{{ String(i + 1).padStart(2, '0') }}</div>
          <div class="step-emoji">{{ s.emoji }}</div>
          <h3>{{ s.title }}</h3>
          <p>{{ s.desc }}</p>
          <span v-if="i < steps.length - 1" class="step-arrow">→</span>
        </div>
      </div>
    </section>

    <!-- 平台能力 -->
    <section id="features" class="section alt">
      <h2>为「教」与「学」都设计好了</h2>
      <p class="section-sub">从出题到复盘，一条链路全部自动化</p>
      <div class="features">
        <div v-for="f in features" :key="f.title" class="feature">
          <div class="f-icon">{{ f.emoji }}</div>
          <h3>{{ f.title }}</h3>
          <p>{{ f.desc }}</p>
        </div>
      </div>
    </section>

    <!-- 玩法展示 -->
    <section id="modes" class="section">
      <h2>同一套知识点，{{ modes.length }} 种玩法</h2>
      <p class="section-sub">换一种玩法，复习就不像复习了</p>
      <div class="modes">
        <div v-for="m in modes" :key="m.code" class="mode">
          <span class="m-emoji">{{ emojiOf(m.code) }}</span>
          <div class="m-body">
            <h4>{{ m.name }}</h4>
            <p>{{ m.description || '由知识点驱动的互动玩法' }}</p>
          </div>
        </div>
      </div>
    </section>

    <!-- 常见问题 -->
    <section id="faq" class="section alt">
      <h2>常见问题</h2>
      <el-collapse class="faq">
        <el-collapse-item v-for="(q, i) in faqs" :key="i" :title="q.q" :name="String(i)">
          <p class="faq-a">{{ q.a }}</p>
        </el-collapse-item>
      </el-collapse>
    </section>

    <!-- 结尾 CTA -->
    <section class="final">
      <div class="final-glow" />
      <h2>下一局，就是你的复习课</h2>
      <p>选一个知识点，生成第一场游戏，把链接发给学生就能开玩。</p>
      <el-button type="primary" size="large" round @click="goStart">免费生成第一个游戏</el-button>
    </section>

    <footer class="foot">
      <div class="foot-brand">
        <span class="brand-logo sm"><el-icon :size="14"><Trophy /></el-icon></span>
        <span>测试游戏平台</span>
      </div>
      <p>知识点抽题 · 多玩法闯关 · 自动判分 · 错题沉淀</p>
      <p class="copy">Powered by Cloudflare Workers · D1 · R2</p>
    </footer>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { MagicStick, Select, Trophy } from '@element-plus/icons-vue'
import { useAuthStore } from '../stores/auth'
import ThemeToggle from '../components/ThemeToggle.vue'

const router = useRouter()
const auth = useAuthStore()

const loggedIn = ref(false)
const stats = reactive({ questions: 0, knowledgePoints: 0, games: 0, players: 0 })

type ModeItem = { code: string; name: string; description?: string }
const FALLBACK_MODES: ModeItem[] = [
  { code: 'quiz-rush', name: '选择题闯关', description: '限时答完所有题目，连对拿高分' },
  { code: 'memory-pairs', name: '记忆翻牌配对', description: '翻开卡片，把题干与答案配对' },
  { code: 'sudoku', name: '数独', description: '在九宫格中完成逻辑推理' },
  { code: 'synonym-crush', name: '同义词消消乐', description: '消除同义配对，连击加分' },
  { code: 'history-monopoly', name: '历史大富翁', description: '掷骰前进，答对占领城池' },
  { code: 'link-link', name: '连连看', description: '把题目与正确答案连成一线' },
]
const modes = ref<ModeItem[]>(FALLBACK_MODES)

const steps = [
  { emoji: '📚', title: '选学科与知识点', desc: '从学科的年级目录里勾选知识点，支持一次多选（最多 10 个）。' },
  { emoji: '🎮', title: '挑一个玩法', desc: '按学科与年级筛选可用模板，设定题量、难度、可玩次数。' },
  { emoji: '🚀', title: '分享开玩', desc: '生成分享链接与二维码，学生免登录进入，自动判分出榜。' },
]

const features = [
  { emoji: '🤖', title: 'AI 自动补题', desc: '题库不足时自动调用大模型出题，答错率低的老题自动淘汰。' },
  { emoji: '🔗', title: '免登录分享', desc: '一条链接即可开玩，设备级识别防止重复刷分。' },
  { emoji: '✅', title: '自动判分 + 解析', desc: '支持单选、多选、判断、填空、匹配、排序六种题型。' },
  { emoji: '📕', title: '错题自动沉淀', desc: '每人一份错题本，记录错误次数与掌握状态，可回看解析。' },
  { emoji: '🏆', title: '实时排行榜', desc: '按分数、用时排名，展示正确率与异常作答标记。' },
  { emoji: '🧩', title: '模板可扩展', desc: '玩法以模板形式扩展，可上传自定义模板并审核上架。' },
]

const faqs = [
  { q: '学生需要注册账号吗？', a: '不需要。学生通过分享链接或二维码直接进入游戏，填写昵称即可开始，成绩与错题按设备维度记录。' },
  { q: '题目从哪里来？', a: '优先从平台题库抽取该知识点的题目；题量不足时由 AI 按知识点自动补齐，并标记来源与置信度供复核。' },
  { q: '老师需要准备什么材料？', a: '只需要确定要考的知识点。平台已内置学科-年级-知识点目录，也可以自行创建知识点或投稿。' },
  { q: '支持哪些题型和玩法？', a: '题型覆盖单选、多选、判断、填空、匹配、排序；玩法包括选择题闯关、记忆配对、数独、消消乐、大富翁、连连看等。' },
  { q: '可以在手机上玩吗？', a: '可以，游戏页面自适应手机、平板与电脑，分享链接在微信内也能直接打开。' },
  { q: '数据安全吗？', a: '平台可部署在学校或企业内网，题库存于自有数据库，学生侧仅收集昵称与设备标识用于计分和防刷。' },
]

const EMOJI: Record<string, string> = {
  'quiz-rush': '🎯',
  'memory-pairs': '🃏',
  sudoku: '🔢',
  'synonym-crush': '🍬',
  'history-monopoly': '🎲',
  'link-link': '🔗',
}
const emojiOf = (code: string) => EMOJI[code] ?? '🎮'

const fmt = (n: number) => (n >= 10000 ? `${(n / 10000).toFixed(1)}w` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n))

function scrollTo(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

function goStart() {
  if (loggedIn.value) router.push('/games/create')
  else router.push({ path: '/login', query: { redirect: '/games/create' } })
}

onMounted(async () => {
  loggedIn.value = !!(await auth.fetchMe(true))

  try {
    const res = await fetch('/api/public/stats')
    const json = await res.json()
    if (json?.data) Object.assign(stats, json.data)
  } catch {
    /* 首页数据失败不影响展示 */
  }

  try {
    const res = await fetch('/api/public/templates')
    const json = await res.json()
    const items = (json?.data?.items ?? []) as ModeItem[]
    if (items.length) modes.value = items
  } catch {
    /* 用内置展示兜底 */
  }
})
</script>

<style scoped>
.landing {
  position: relative;
  min-height: 100vh;
  overflow-x: hidden;
}
.mr { margin-right: 4px; }

/* ---------- 导航 ---------- */
.nav {
  position: sticky;
  top: 0;
  z-index: 20;
  background: color-mix(in srgb, var(--el-bg-color) 78%, transparent);
  backdrop-filter: blur(14px);
  border-bottom: 1px solid var(--el-border-color-lighter);
}
.nav-inner {
  max-width: 1180px;
  margin: 0 auto;
  padding: 12px 24px;
  display: flex;
  align-items: center;
  gap: 28px;
}
.brand {
  display: flex;
  align-items: center;
  gap: 9px;
  text-decoration: none;
  flex-shrink: 0;
}
.brand-logo {
  width: 32px;
  height: 32px;
  border-radius: 10px;
  display: grid;
  place-items: center;
  color: #fff;
  background-image: var(--kp-grad-btn);
  box-shadow: var(--kp-glow);
}
.brand-logo.sm { width: 24px; height: 24px; border-radius: 8px; }
.brand-name { font-size: 15px; font-weight: 800; letter-spacing: 0.2px; }
.nav-links {
  display: flex;
  gap: 22px;
  flex: 1;
}
.nav-links a {
  font-size: 13.5px;
  color: var(--el-text-color-regular);
  text-decoration: none;
  transition: color 0.18s ease;
}
.nav-links a:hover { color: var(--el-color-primary); }
.nav-actions { display: flex; align-items: center; gap: 8px; }

/* ---------- 首屏 ---------- */
.hero {
  position: relative;
  max-width: 1180px;
  margin: 0 auto;
  padding: 72px 24px 56px;
}
.glow {
  position: absolute;
  border-radius: 50%;
  filter: blur(110px);
  pointer-events: none;
  z-index: 0;
}
.g1 {
  width: 560px; height: 560px; top: -180px; right: -100px;
  background: var(--el-color-primary); opacity: 0.26;
}
.g2 {
  width: 420px; height: 420px; bottom: -200px; left: -120px;
  background: color-mix(in srgb, var(--el-color-primary) 40%, #f472b6); opacity: 0.16;
}
.hero-inner {
  position: relative;
  z-index: 1;
  display: grid;
  grid-template-columns: 1.05fr 0.95fr;
  gap: 56px;
  align-items: center;
}
.pill {
  display: inline-block;
  padding: 6px 12px;
  border-radius: 999px;
  font-size: 12.5px;
  color: var(--el-color-primary);
  background: color-mix(in srgb, var(--el-color-primary) 10%, transparent);
  border: 1px solid color-mix(in srgb, var(--el-color-primary) 26%, transparent);
}
h1 {
  margin: 18px 0 0;
  font-size: clamp(34px, 4.4vw, 56px);
  line-height: 1.12;
  font-weight: 900;
  letter-spacing: -0.5px;
  color: var(--el-text-color-primary);
}
.lead {
  margin: 18px 0 0;
  max-width: 520px;
  font-size: 15px;
  line-height: 1.85;
  color: var(--el-text-color-regular);
}
.cta { display: flex; gap: 12px; margin-top: 28px; flex-wrap: wrap; }
.trust { margin-top: 16px; font-size: 12.5px; color: var(--el-text-color-placeholder); }

/* 游戏界面示意 */
.hero-mock { position: relative; display: flex; justify-content: center; }
.mock-card {
  position: relative;
  width: 100%;
  max-width: 400px;
  padding: 20px;
  border-radius: 20px;
  background: color-mix(in srgb, var(--el-bg-color) 88%, transparent);
  border: 1px solid color-mix(in srgb, var(--el-color-primary) 24%, transparent);
  box-shadow: 0 24px 60px rgb(0 0 0 / 18%), 0 0 0 6px color-mix(in srgb, var(--el-color-primary) 5%, transparent);
  backdrop-filter: blur(10px);
}
.mock-top { display: flex; justify-content: space-between; align-items: center; }
.mock-title { font-size: 13px; font-weight: 700; color: var(--el-text-color-primary); }
.mock-count { font-size: 12px; color: var(--el-text-color-secondary); }
.mock-progress {
  margin-top: 10px;
  height: 6px;
  border-radius: 99px;
  background: var(--el-fill-color-light);
  overflow: hidden;
}
.mock-progress i {
  display: block;
  width: 30%;
  height: 100%;
  border-radius: 99px;
  background-image: var(--kp-grad-btn);
}
.mock-stem {
  margin-top: 16px;
  font-size: 14.5px;
  font-weight: 600;
  line-height: 1.6;
  color: var(--el-text-color-primary);
}
.mock-options {
  list-style: none;
  padding: 0;
  margin: 14px 0 0;
  display: grid;
  gap: 8px;
}
.mock-options li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 13px;
  border-radius: 10px;
  font-size: 13px;
  color: var(--el-text-color-regular);
  background: var(--el-fill-color-lighter);
  border: 1px solid var(--el-border-color-extra-light);
}
.mock-options li.is-correct {
  color: var(--el-color-primary);
  font-weight: 600;
  border-color: color-mix(in srgb, var(--el-color-primary) 45%, transparent);
  background: color-mix(in srgb, var(--el-color-primary) 12%, transparent);
}
.mock-foot {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-top: 16px;
  font-size: 12px;
}
.combo { color: #f59e0b; font-weight: 600; }
.score { color: var(--el-color-primary); font-weight: 700; }
.float-chip {
  position: absolute;
  padding: 7px 12px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  background: color-mix(in srgb, var(--el-bg-color) 92%, transparent);
  border: 1px solid var(--el-border-color-light);
  box-shadow: 0 10px 24px rgb(0 0 0 / 14%);
  color: var(--el-text-color-primary);
}
.chip-a { top: -16px; left: -14px; }
.chip-b { bottom: -16px; right: -8px; }

/* ---------- 数据条 ---------- */
.stats {
  max-width: 1180px;
  margin: 8px auto 0;
  padding: 18px 24px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  border-top: 1px solid var(--el-border-color-lighter);
  border-bottom: 1px solid var(--el-border-color-lighter);
}
.stat { text-align: center; flex: 1; }
.stat b {
  display: block;
  font-size: 26px;
  font-weight: 800;
  background-image: var(--kp-grad-hero);
  -webkit-background-clip: text;
  background-clip: text;
  -webkit-text-fill-color: transparent;
}
.stat span { font-size: 12.5px; color: var(--el-text-color-secondary); }
.sep { width: 1px; height: 28px; background: var(--el-border-color-lighter); }

/* ---------- 通用区块 ---------- */
.section { max-width: 1180px; margin: 0 auto; padding: 72px 24px; }
.section.alt { max-width: none; background: color-mix(in srgb, var(--el-fill-color-light) 55%, transparent); }
.section.alt > * { max-width: 1180px; margin-left: auto; margin-right: auto; }
.section h2 {
  margin: 0;
  text-align: center;
  font-size: clamp(24px, 2.6vw, 34px);
  font-weight: 800;
  letter-spacing: -0.3px;
  color: var(--el-text-color-primary);
}
.section-sub {
  margin: 12px 0 0;
  text-align: center;
  font-size: 14px;
  color: var(--el-text-color-secondary);
}

/* ---------- 三步 ---------- */
.steps { display: grid; grid-template-columns: repeat(3, 1fr); gap: 20px; margin-top: 44px; }
.step {
  position: relative;
  padding: 26px 22px;
  border-radius: 18px;
  background: var(--el-bg-color);
  border: 1px solid var(--el-border-color-lighter);
  transition: transform 0.2s ease, border-color 0.2s ease;
}
.step:hover { transform: translateY(-3px); border-color: color-mix(in srgb, var(--el-color-primary) 40%, transparent); }
.step-no {
  position: absolute;
  top: 14px;
  right: 18px;
  font-size: 34px;
  font-weight: 900;
  line-height: 1;
  color: color-mix(in srgb, var(--el-color-primary) 18%, transparent);
}
.step-emoji { font-size: 30px; }
.step h3 { margin: 12px 0 8px; font-size: 16px; color: var(--el-text-color-primary); }
.step p { margin: 0; font-size: 13.5px; line-height: 1.7; color: var(--el-text-color-regular); }
.step-arrow {
  position: absolute;
  right: -16px;
  top: 50%;
  transform: translateY(-50%);
  font-size: 18px;
  color: var(--el-color-primary);
  opacity: 0.6;
}

/* ---------- 能力 ---------- */
.features { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; margin-top: 44px; }
.feature {
  padding: 22px;
  border-radius: 16px;
  background: var(--el-bg-color);
  border: 1px solid var(--el-border-color-lighter);
  transition: transform 0.2s ease, box-shadow 0.2s ease;
}
.feature:hover {
  transform: translateY(-3px);
  box-shadow: 0 12px 30px color-mix(in srgb, var(--el-color-primary) 12%, transparent);
}
.f-icon {
  width: 40px;
  height: 40px;
  border-radius: 12px;
  display: grid;
  place-items: center;
  font-size: 19px;
  background: color-mix(in srgb, var(--el-color-primary) 12%, transparent);
}
.feature h3 { margin: 14px 0 8px; font-size: 15px; color: var(--el-text-color-primary); }
.feature p { margin: 0; font-size: 13px; line-height: 1.7; color: var(--el-text-color-regular); }

/* ---------- 玩法 ---------- */
.modes {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
  gap: 14px;
  margin-top: 44px;
}
.mode {
  display: flex;
  gap: 12px;
  align-items: flex-start;
  padding: 18px;
  border-radius: 14px;
  background: var(--el-bg-color);
  border: 1px solid var(--el-border-color-lighter);
  transition: border-color 0.2s ease, transform 0.2s ease;
}
.mode:hover { transform: translateY(-2px); border-color: color-mix(in srgb, var(--el-color-primary) 40%, transparent); }
.m-emoji { font-size: 24px; line-height: 1.2; }
.m-body h4 { margin: 0 0 6px; font-size: 14.5px; color: var(--el-text-color-primary); }
.m-body p { margin: 0; font-size: 12.5px; line-height: 1.6; color: var(--el-text-color-secondary); }

/* ---------- FAQ ---------- */
.faq {
  margin-top: 36px;
  border: none;
  background: transparent;
  --el-collapse-header-bg-color: transparent;
  --el-collapse-content-bg-color: transparent;
}
.faq :deep(.el-collapse-item__header) {
  font-size: 14.5px;
  font-weight: 600;
  color: var(--el-text-color-primary);
  background: transparent;
  border-bottom: 1px solid var(--el-border-color-lighter);
}
.faq :deep(.el-collapse-item__wrap) { background: transparent; }
.faq :deep(.el-collapse-item__content) { padding-bottom: 14px; }
.faq-a { margin: 0; font-size: 13.5px; line-height: 1.85; color: var(--el-text-color-regular); }

/* ---------- 结尾 ---------- */
.final {
  position: relative;
  max-width: 900px;
  margin: 20px auto 72px;
  padding: 56px 24px;
  text-align: center;
  border-radius: 24px;
  overflow: hidden;
  border: 1px solid color-mix(in srgb, var(--el-color-primary) 26%, transparent);
  background: color-mix(in srgb, var(--el-color-primary) 8%, var(--el-bg-color));
}
.final-glow {
  position: absolute;
  inset: -40% 20% auto;
  height: 320px;
  background: var(--el-color-primary);
  opacity: 0.18;
  filter: blur(110px);
  pointer-events: none;
}
.final h2 { position: relative; margin: 0; font-size: clamp(24px, 3vw, 32px); font-weight: 800; color: var(--el-text-color-primary); }
.final p { position: relative; margin: 12px 0 24px; font-size: 14px; color: var(--el-text-color-regular); }

/* ---------- 页脚 ---------- */
.foot {
  padding: 32px 24px 48px;
  text-align: center;
  border-top: 1px solid var(--el-border-color-lighter);
  font-size: 12.5px;
  color: var(--el-text-color-secondary);
}
.foot-brand {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 13.5px;
  font-weight: 700;
  color: var(--el-text-color-primary);
}
.foot p { margin: 10px 0 0; }
.foot .copy { color: var(--el-text-color-placeholder); font-size: 11.5px; }

/* ---------- 响应式 ---------- */
@media (max-width: 1024px) {
  .hero-inner { grid-template-columns: 1fr; gap: 48px; }
  .hero-copy { text-align: center; }
  .lead { margin-left: auto; margin-right: auto; }
  .cta { justify-content: center; }
  .hero-mock { margin-top: 8px; }
  .nav-links { display: none; }
}
@media (max-width: 860px) {
  .steps, .features { grid-template-columns: 1fr; }
  .step-arrow { display: none; }
  .stats { flex-wrap: wrap; }
  .sep { display: none; }
  .stat { flex: 1 1 40%; }
  .chip-a, .chip-b { display: none; }
}
</style>
