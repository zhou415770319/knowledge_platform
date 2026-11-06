<template>
  <el-container class="layout">
    <el-aside width="232px" class="aside">
      <div class="brand">
        <div class="brand-logo"><el-icon :size="20"><Trophy /></el-icon></div>
        <div class="brand-text">
          <span class="brand-name grad-text">测试游戏平台</span>
          <span class="brand-sub">在线测试游戏生成</span>
        </div>
      </div>
      <el-menu :default-active="route.path" router class="menu">
        <el-menu-item v-for="item in menuItems" :key="item.path" :index="item.path">
          <el-icon class="mi"><component :is="ICONS[item.icon] ?? Collection" /></el-icon>
          <span>{{ item.title }}</span>
        </el-menu-item>
      </el-menu>
      <div class="aside-foot">Powered by Cloudflare</div>
    </el-aside>
    <el-container class="body-col">
      <el-header class="header" height="56px">
        <span class="page-title">{{ (route.meta.title as string) ?? '' }}</span>
        <div class="user-area">
          <ThemeToggle />
          <el-divider direction="vertical" />
          <span class="user-name">{{ auth.user?.displayName || auth.user?.username }}</span>
          <el-tag size="small" :type="auth.isAdmin ? 'danger' : 'info'" effect="light" round>
            {{ auth.isAdmin ? '管理员' : '创作者' }}
          </el-tag>
          <el-button link type="primary" @click="onLogout">退出</el-button>
        </div>
      </el-header>
      <el-main class="main">
        <router-view />
      </el-main>
    </el-container>
  </el-container>
</template>

<script setup lang="ts">
import { computed, type Component } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  Trophy, Odometer, Collection, Files, Shop, Clock, Notebook,
  Cpu, Setting, Download, Checked, Stamp, User, CreditCard, Coin,
} from '@element-plus/icons-vue'
import { useAuthStore } from '../stores/auth'
import ThemeToggle from '../components/ThemeToggle.vue'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()

/** 路由 meta.icon（组件名字符串）→ 图标组件 */
const ICONS: Record<string, Component> = {
  Odometer, Collection, Files, Shop, Clock, Notebook,
  Cpu, Setting, Download, Checked, Stamp, Trophy, User, CreditCard, Coin,
}

const menuItems = computed(() =>
  // 根路径 '/' 同时承载公开首页与后台布局，取带 children 的那条
  router.options.routes
    .find((r) => r.path === '/' && r.children?.length)
    ?.children?.filter((r) => {
      if (r.meta?.hidden || !r.meta?.title) return false // 空标题（redirect 项）不入菜单
      const roles = r.meta?.roles as string[] | undefined
      if (roles && auth.user && !roles.includes(auth.user.role)) return false
      return true
    })
    // 子路由 path 是相对路径（如 'games/create'），必须补前导 / 成为绝对路径；
    // 否则 router.push 会按当前路径的目录解析，在 /games/create 点菜单会拼成 /games/history → 404
    .map((r) => ({ path: r.path ? `/${r.path.replace(/^\/+/, '')}` : '/', title: r.meta?.title as string, icon: r.meta?.icon as string })),
)

async function onLogout() {
  await auth.logout()
  router.push('/login')
}
</script>

<style scoped>
.layout { height: 100%; }
.body-col { height: 100%; min-width: 0; }

/* ---------- 侧边栏 ---------- */
.aside {
  display: flex;
  flex-direction: column;
  background: var(--kp-sidebar-bg);
  border-right: 1px solid var(--kp-sidebar-border);
  transition: background-color 0.25s ease, border-color 0.25s ease;
}
html.dark .aside {
  background: color-mix(in srgb, var(--kp-sidebar-bg) 88%, transparent);
  backdrop-filter: blur(10px);
}
.brand {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 16px 14px 14px;
}
.brand-logo {
  width: 38px;
  height: 38px;
  border-radius: 12px;
  flex-shrink: 0;
  display: grid;
  place-items: center;
  color: #fff;
  background-image: var(--kp-grad-btn);
  box-shadow: var(--kp-glow);
}
.brand-name {
  display: block;
  font-size: 15px;
  font-weight: 800;
  line-height: 1.25;
  letter-spacing: 0.2px;
}
.brand-sub {
  display: block;
  font-size: 11px;
  color: var(--el-text-color-secondary);
}
.menu {
  flex: 1;
  border-right: none;
  background: transparent;
  padding: 4px 10px;
  overflow-y: auto;
}
.menu :deep(.el-menu-item) {
  height: 42px;
  margin: 2px 0;
  border-radius: var(--kp-menu-item-radius);
  color: var(--el-text-color-regular);
  transition: background-color 0.18s ease, color 0.18s ease;
}
.menu :deep(.el-menu-item .mi) {
  margin-right: 8px;
}
.menu :deep(.el-menu-item:hover) {
  background: var(--el-fill-color-light);
}
.menu :deep(.el-menu-item.is-active) {
  position: relative;
  background: linear-gradient(100deg, color-mix(in srgb, var(--el-color-primary) 20%, transparent), color-mix(in srgb, var(--el-color-primary) 6%, transparent));
  color: var(--el-color-primary);
  font-weight: 600;
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--el-color-primary) 22%, transparent);
}
.menu :deep(.el-menu-item.is-active)::before {
  content: '';
  position: absolute;
  left: -10px;
  top: 50%;
  transform: translateY(-50%);
  width: 3px;
  height: 18px;
  border-radius: 2px;
  background-image: var(--kp-grad-btn);
  box-shadow: 0 0 8px color-mix(in srgb, var(--el-color-primary) 60%, transparent);
}
.aside-foot {
  padding: 12px 16px;
  font-size: 11px;
  color: var(--el-text-color-placeholder);
  border-top: 1px solid var(--kp-sidebar-border);
}

/* ---------- 顶栏 ---------- */
.header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  background: var(--kp-header-bg);
  backdrop-filter: blur(8px);
  border-bottom: 1px solid var(--el-border-color-lighter);
  transition: background-color 0.25s ease, border-color 0.25s ease;
}
.page-title {
  font-size: 15px;
  font-weight: 600;
  color: var(--el-text-color-primary);
}
.user-area {
  display: flex;
  align-items: center;
  gap: 10px;
}
.user-name {
  font-size: 13px;
  color: var(--el-text-color-primary);
}

/* ---------- 主区 ---------- */
.main {
  background: transparent;
  padding: 18px;
  transition: background-color 0.25s ease;
}
</style>
