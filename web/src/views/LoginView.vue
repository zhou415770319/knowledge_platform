<template>
  <div class="login-page">
    <el-card class="login-card">
      <h2 class="title">在线测试游戏生成平台</h2>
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
        <el-tab-pane label="注册（创作者）" name="register">
          <el-form @submit.prevent="doRegister">
            <el-form-item>
              <el-input v-model="form.username" placeholder="用户名" />
            </el-form-item>
            <el-form-item>
              <el-input v-model="form.password" type="password" placeholder="密码（至少 8 位）" show-password />
            </el-form-item>
            <el-form-item>
              <el-input v-model="form.displayName" placeholder="显示名称（可选）" />
            </el-form-item>
            <el-button native-type="submit" :loading="busy" class="btn-block">提交注册（待管理员启用）</el-button>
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
import { useAuthStore } from '../stores/auth'
import { ApiError } from '../lib/api'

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
  background: var(--el-fill-color-lighter);
}
.login-card { width: 400px; }
.title { text-align: center; margin: 4px 0 16px; font-size: 18px; }
.btn-block { width: 100%; }
</style>
