<template>
  <el-container class="layout">
    <el-aside width="220px" class="aside">
      <div class="brand">🎮 测试游戏平台</div>
      <el-menu :default-active="route.path" router class="menu">
        <el-menu-item v-for="item in menuItems" :key="item.path" :index="item.path">
          <span>{{ item.title }}</span>
        </el-menu-item>
      </el-menu>
    </el-aside>
    <el-container>
      <el-header class="header">
        <span class="page-title">{{ (route.meta.title as string) ?? '' }}</span>
        <div class="user-area">
          <span class="user-name">{{ auth.user?.displayName || auth.user?.username }}</span>
          <el-tag size="small" :type="auth.isAdmin ? 'danger' : 'info'">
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
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAuthStore } from '../stores/auth'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()

const menuItems = computed(() =>
  router.options.routes
    .find((r) => r.path === '/')
    ?.children?.filter((r) => {
      if (r.meta?.hidden) return false
      const roles = r.meta?.roles as string[] | undefined
      if (roles && auth.user && !roles.includes(auth.user.role)) return false
      return true
    })
    // 子路由 path 是相对路径（如 'games/create'），必须补前导 / 成为绝对路径；
    // 否则 router.push 会按当前路径的目录解析，在 /games/create 点菜单会拼成 /games/history → 404
    .map((r) => ({ path: r.path ? `/${r.path.replace(/^\/+/, '')}` : '/', title: r.meta?.title as string })),
)

async function onLogout() {
  await auth.logout()
  router.push('/login')
}
</script>

<style scoped>
.layout { height: 100%; }
.aside { border-right: 1px solid var(--el-border-color-light); }
.brand { font-weight: 600; padding: 18px 16px; font-size: 16px; }
.menu { border-right: none; }
.header {
  display: flex; align-items: center; justify-content: space-between;
  border-bottom: 1px solid var(--el-border-color-light);
}
.user-area { display: flex; align-items: center; gap: 10px; }
.page-title { font-size: 15px; font-weight: 500; }
.main { background: var(--el-fill-color-lighter); }
</style>
