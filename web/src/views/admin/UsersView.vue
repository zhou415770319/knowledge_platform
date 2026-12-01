<template>
  <div class="list-page">
    <el-card shadow="never">
      <template #header>
        <div class="head">
          <span>账号管理</span>
          <div class="filters">
            <el-input
              v-model="keyword"
              placeholder="搜索用户名 / 显示名称"
              size="small"
              clearable
              style="width: 200px"
              @input="load"
            />
            <el-radio-group v-model="status" size="small" @change="load">
              <el-radio-button value="all">全部 {{ total }}</el-radio-button>
              <el-radio-button value="pending">待开通 {{ counts.pending }}</el-radio-button>
              <el-radio-button value="active">已启用 {{ counts.active }}</el-radio-button>
              <el-radio-button value="disabled">已停用 {{ counts.disabled }}</el-radio-button>
            </el-radio-group>
          </div>
        </div>
      </template>

      <el-alert
        v-if="counts.pending > 0"
        class="mb"
        type="warning"
        :closable="false"
        show-icon
        :title="`有 ${counts.pending} 个注册申请等待开通，点击「启用」后对方即可登录`"
      />

      <el-table :data="items" v-loading="loading" stripe>
        <el-table-column prop="username" label="用户名" min-width="140" show-overflow-tooltip />
        <el-table-column prop="display_name" label="显示名称" min-width="140" show-overflow-tooltip />
        <el-table-column label="角色" width="110" align="center">
          <template #default="{ row }">
            <el-tag size="small" :type="row.role === 'admin' ? 'danger' : 'info'" effect="light">
              {{ row.role === 'admin' ? '管理员' : '创作者' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="会员" width="90" align="center">
          <template #default="{ row }">
            <el-tag size="small" :type="row.isMember ? 'warning' : 'info'" effect="light">
              {{ row.isMember ? '会员' : '普通' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="100" align="center">
          <template #default="{ row }">
            <el-tag
              size="small"
              :type="row.status === 'active' ? 'success' : row.status === 'pending' ? 'warning' : 'info'"
            >
              {{ statusLabel(row.status) }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="created_at" label="注册时间" width="160">
          <template #default="{ row }">{{ fmt(row.created_at) }}</template>
        </el-table-column>
        <el-table-column label="操作" width="360" fixed="right">
          <template #default="{ row }">
            <el-button
              v-if="row.status !== 'active'"
              size="small"
              type="success"
              :disabled="row.id === auth.user?.id"
              @click="setStatus(row, 'active')"
            >{{ row.status === 'pending' ? '启用' : '恢复' }}</el-button>
            <el-button
              v-else
              size="small"
              type="warning"
              plain
              :disabled="row.id === auth.user?.id"
              @click="setStatus(row, 'disabled')"
            >停用</el-button>
            <el-button size="small" @click="toggleRole(row)" :disabled="row.id === auth.user?.id">
              {{ row.role === 'admin' ? '设为创作者' : '设为管理员' }}
            </el-button>
            <el-button
              v-if="row.role !== 'admin'"
              size="small"
              :type="row.isMember ? 'info' : 'warning'"
              plain
              @click="toggleMember(row)"
            >{{ row.isMember ? '取消会员' : '设为会员' }}</el-button>
            <el-button size="small" text type="primary" @click="resetPassword(row)">重置密码</el-button>
          </template>
        </el-table-column>
      </el-table>
      <el-empty v-if="!loading && !items.length" :description="status === 'pending' ? '没有待开通的账号' : '没有匹配的账号'" />
    </el-card>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { api, ApiError } from '../../lib/api'
import { useAuthStore } from '../../stores/auth'

type Row = {
  id: number
  username: string
  display_name: string
  role: string
  status: string
  isMember?: boolean
  created_at: string
}

const auth = useAuthStore()
const items = ref<Row[]>([])
const loading = ref(false)
const status = ref('all')
const keyword = ref('')
const counts = reactive({ pending: 0, active: 0, disabled: 0 })
const total = ref(0)

onMounted(load)

async function load() {
  loading.value = true
  try {
    const q = new URLSearchParams({ status: status.value })
    if (keyword.value.trim()) q.set('keyword', keyword.value.trim())
    const r = await api.get<{ items: Row[]; counts: typeof counts }>(`/api/admin/users?${q.toString()}`)
    items.value = r.items
    Object.assign(counts, r.counts)
    total.value = r.counts.pending + r.counts.active + r.counts.disabled
  } catch (e) {
    ElMessage.error(e instanceof ApiError ? e.message : '加载失败')
  } finally {
    loading.value = false
  }
}

async function setStatus(row: Row, next: 'active' | 'disabled') {
  if (next === 'disabled') {
    try {
      await ElMessageBox.confirm(`停用后「${row.username}」将无法登录，确认停用？`, '停用账号', {
        type: 'warning',
        confirmButtonText: '停用',
        cancelButtonText: '取消',
      })
    } catch {
      return
    }
  }
  try {
    await api.post(`/api/admin/users/${row.id}/status`, { status: next })
    ElMessage.success(next === 'active' ? (row.status === 'pending' ? '已开通，对方现在可以登录' : '已恢复') : '已停用')
    load()
  } catch (e) {
    ElMessage.error(e instanceof ApiError ? e.message : '操作失败')
  }
}

async function toggleRole(row: Row) {
  const next = row.role === 'admin' ? 'creator' : 'admin'
  try {
    await ElMessageBox.confirm(
      next === 'admin'
        ? `确认将「${row.username}」提升为管理员？管理员可访问全部配置与审核功能。`
        : `确认将「${row.username}」降为创作者？`,
      '调整角色',
    )
  } catch {
    return
  }
  try {
    await api.post(`/api/admin/users/${row.id}/role`, { role: next })
    ElMessage.success('角色已更新')
    load()
  } catch (e) {
    ElMessage.error(e instanceof ApiError ? e.message : '操作失败')
  }
}

async function toggleMember(row: Row) {
  const next = !row.isMember
  try {
    await api.post(`/api/admin/users/${row.id}/member`, { member: next })
    ElMessage.success(next ? `「${row.username}」已开通会员，可导出 50/100 题` : `「${row.username}」已取消会员`)
    load()
  } catch (e) {
    ElMessage.error(e instanceof ApiError ? e.message : '操作失败')
  }
}

async function resetPassword(row: Row) {
  try {
    const r = await ElMessageBox.prompt(`为「${row.username}」设置新密码（至少 8 位）`, '重置密码', {
      inputType: 'password',
      inputPattern: /^.{8,}$/,
      inputErrorMessage: '密码至少 8 位',
      confirmButtonText: '重置',
      cancelButtonText: '取消',
    })
    await api.post(`/api/admin/users/${row.id}/password`, { password: r.value })
    ElMessage.success('密码已重置，请告知对方')
  } catch (e) {
    if (e instanceof ApiError) ElMessage.error(e.message)
  }
}

function statusLabel(s: string): string {
  return ({ pending: '待开通', active: '已启用', disabled: '已停用' } as Record<string, string>)[s] ?? s
}

function fmt(s: string): string {
  if (!s) return ''
  return s.replace('T', ' ').slice(0, 16)
}
</script>

<style scoped>
.head { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; }
.filters { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.mb { margin-bottom: 14px; }
</style>
