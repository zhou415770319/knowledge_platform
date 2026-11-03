<template>
  <el-card class="placeholder">
    <el-empty :description="`${route.meta.title} — 模块开发中（见 specs/001-game-platform/tasks.md）`">
      <el-tag type="info">Phase 3+ 任务实现后此页替换为真实功能</el-tag>
    </el-empty>
  </el-card>
</template>

<script setup lang="ts">
import { useRoute } from 'vue-router'

const route = useRoute()
</script>

<style scoped>
.placeholder { max-width: 720px; margin: 24px auto; }
</style>
