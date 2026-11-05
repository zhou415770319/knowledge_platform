<template>
  <div class="login-page">
    <div class="theme-float"><ThemeToggle /></div>
    <el-card class="login-card">
      <div class="brand">
        <div class="brand-logo"><el-icon :size="26"><Trophy /></el-icon></div>
        <h2 class="title grad-text">在线测试游戏生成平台</h2>
        <p class="subtitle">把知识点变成游戏 · 抽题 · 判分 · 排行榜</p>
      </div>
      <el-tabs v-model="tab">
        <el-tab-pane label="登录" name="login">
          <el-form @submit.prevent="doLogin">
            <el-form-item>
              <el-input v-model="form.username" placeholder="用户名" autocomplete="username" />
            </el-form-item>
            <el-form-item>
              <el-input v-model="form.password" type="password" placeholder="密码" show-password autocomplete="current-password" />
            </el-form-item>
            <el-button type="primary" native-type="submit" :loading="busy" class="btn-block">登 录</el-button>
          </el-form>
        </el-tab-pane>
        <el-tab-pane label="首次初始化" name="bootstrap">
          <el-alert v-if="!bootstrapOpen" type="info" :closable="false" description="系统已初始化，无需再创建管理员。" />
          <el-form v-else @submit.prevent="doBootstrap">
            <el-form-item>
              <el-input v-model="form.username" placeholder="管理员用户名" />
            </el-form-item>
            <el-form-item>
              <el-input v-model="form.password" type="password" placeholder="密码（至少 8 位）" show-password />
            </el-form-item>
            <el-form-item>
              <el-input v-model="form.displayName" placeholder="显示名称（可选）" />
            </el-form-item>
            <el-button type="primary" native-type="submit" :loading="busy" class="btn-block">创建管理员</el-button>
          </el-form>
        </el-tab-pane>
        <el-tab-pane label="注册账号" name="register">
          <el-form @submit.prevent="doRegister">
            <el-form-item>
              <el-input v-model="form.username" placeholder="用户名" />
            </el-form-item>
            <el-form-item>
              <el-input v-model="form.password" type="password" placeholder="密码（至少 8 位）" show-password />
            </el-form-item>
            <el-form-item>
              <el-input v-model="form.displayName" placeholder="显示名称（游戏内展示的名字，可选）" />
            </el-form-item>
            <el-button native-type="submit" :loading="busy" class="btn-block">注册（需管理员开通）</el-button>
          </el-form>
        </el-tab-pane>
      </el-tabs>
    </el-card>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { ElMessage } from 'element-plus'
import { Trophy } from '@element-plus/icons-vue'
import { useAuthStore } from '../stores/auth'
import { ApiError } from '../lib/api'
import ThemeToggle from '../components/ThemeToggle.vue'

const router = useRouter()
const route = useRoute()
const auth = useAuthStore()

const tab = ref('login')
const busy = ref(false)
const bootstrapOpen = ref(false)
const form = reactive({ username: '', password: '', displayName: '' })

onMounted(async () => {
  // 已登录直接进
  const me = await auth.fetchMe(true)
  if (me) {
    router.replace((route.query.redirect as string) || '/dashboard')
    return
  }
  // 探测系统是否未初始化（首次部署显示"首次初始化"）
  const res = await fetch('/api/auth/bootstrap-ping', { credentials: 'include' }).catch(() => null)
  if (res && res.ok) {
    const json = await res.json().catch(() => null)
    if (json?.data?.bootstrapOpen) {
      bootstrapOpen.value = true
      tab.value = 'bootstrap'
    }
  }
  // 从游玩页跳转过来时可指定默认标签（如 ?tab=register）
  if (!bootstrapOpen.value && (route.query.tab === 'register' || route.query.tab === 'login')) {
    tab.value = route.query.tab as string
  }
})

async function doLogin() {
  busy.value = true
  try {
    await auth.login(form.username, form.password)
    router.replace((route.query.redirect as string) || '/dashboard')
  } catch (e) {
    ElMessage.error(e instanceof ApiError ? e.message : '登录失败')
  } finally {
    busy.value = false
  }
}

async function doBootstrap() {
  busy.value = true
  try {
    await auth.bootstrap(form.username, form.password, form.displayName)
    ElMessage.success('管理员创建成功，请登录')
    tab.value = 'login'
  } catch (e) {
    ElMessage.error(e instanceof ApiError ? e.message : '创建失败')
  } finally {
    busy.value = false
  }
}

async function doRegister() {
  busy.value = true
  try {
    await auth.register(form.username, form.password, form.displayName)
    ElMessage.success('注册成功，请等待管理员启用')
    tab.value = 'login'
  } catch (e) {
    ElMessage.error(e instanceof ApiError ? e.message : '注册失败')
  } finally {
    busy.value = false
  }
}
</script>

<style scoped>
.login-page {
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  position: relative;
  overflow: hidden;
  transition: background-color 0.25s ease;
}
/* 双色光斑装饰（主色 + 品红，StudyQuest 渐变氛围） */
.login-page::before,
.login-page::after {
  content: '';
  position: absolute;
  border-radius: 50%;
  filter: blur(100px);
  pointer-events: none;
}
.login-page::before {
  width: 520px;
  height: 520px;
  top: -160px;
  right: -120px;
  background: var(--el-color-primary);
  opacity: 0.3;
}
.login-page::after {
  width: 460px;
  height: 460px;
  bottom: -180px;
  left: -140px;
  background: color-mix(in srgb, var(--el-color-primary) 45%, #f472b6);
  opacity: 0.22;
}
html.dark .login-page::before { opacity: 0.22; }
html.dark .login-page::after { opacity: 0.16; }

.theme-float {
  position: absolute;
  top: 16px;
  right: 16px;
  z-index: 2;
}

.login-card {
  width: 420px;
  border-radius: 16px;
  padding: 8px 10px 4px;
  position: relative;
  z-index: 1;
}
.brand { text-align: center; margin: 6px 0 2px; }
.brand-logo {
  width: 54px;
  height: 54px;
  margin: 0 auto 10px;
  border-radius: 16px;
  display: grid;
  place-items: center;
  color: #fff;
  background-image: var(--kp-grad-btn);
  box-shadow: var(--kp-glow);
}
.title {
  margin: 0;
  font-size: 22px;
  font-weight: 800;
  letter-spacing: 0.3px;
  color: var(--el-text-color-primary);
}
.subtitle {
  margin: 8px 0 4px;
  font-size: 12.5px;
  color: var(--el-text-color-secondary);
}
.btn-block { width: 100%; }
</style>
