<template>
  <div class="eb">
    <el-result icon="error" title="页面出错了" :sub-title="message">
      <template #extra>
        <el-button type="primary" @click="reload">刷新页面</el-button>
        <el-button @click="goHome">返回首页</el-button>
      </template>
    </el-result>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { useRouter } from 'vue-router'

const router = useRouter()
const message = ref('')

function show(err: unknown) {
  message.value = err instanceof Error ? err.message : String(err ?? '未知错误')
}
function reload() { location.reload() }
function goHome() { router.push('/dashboard') }

defineExpose({ show })
</script>

<style scoped>
.eb { padding: 60px 0; }
</style>
