<template>
  <div class="list-page">
    <el-card shadow="never" v-loading="loading">
      <template #header>
        <div class="head">
          <span>模板规则{{ tpl ? `：${tpl.name}` : '' }}</span>
          <el-button size="small" @click="router.back()">返回</el-button>
        </div>
      </template>
      <el-empty v-if="!loading && !tpl" description="模板不存在" />
      <!-- rules_md 来自平台内置内容，非用户输入 -->
      <div v-else-if="tpl" class="rules" v-html="html"></div>
    </el-card>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api } from '../lib/api'
import { mdToHtml } from '../lib/md'

const route = useRoute()
const router = useRouter()
const tpl = ref<{ id: number; name: string; rules_md: string } | null>(null)
const loading = ref(false)

const html = computed(() => mdToHtml(tpl.value?.rules_md || '该模板暂无规则说明。'))

onMounted(async () => {
  loading.value = true
  try {
    tpl.value = await api.get(`/api/templates/${route.params.id}/rules`)
  } finally {
    loading.value = false
  }
})
</script>

<style scoped>
.head { display: flex; justify-content: space-between; align-items: center; }
.rules { max-width: 760px; }
.rules :deep(h3) { margin: 18px 0 8px; font-size: 16px; }
.rules :deep(h4) { margin: 14px 0 6px; font-size: 14px; }
.rules :deep(ul) { padding-left: 20px; margin: 6px 0; }
.rules :deep(li) { margin: 4px 0; line-height: 1.6; }
.rules :deep(p) { line-height: 1.7; margin: 6px 0; }
.rules :deep(code) { background: var(--el-fill-color); padding: 1px 6px; border-radius: 4px; font-size: 13px; }
</style>
