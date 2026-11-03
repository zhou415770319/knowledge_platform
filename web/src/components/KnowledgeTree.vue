<script setup lang="ts">
/**
 * 知识点懒加载树（T029）
 * - el-tree lazy load，根层 = 学科
 * - 节点角标：子节点数 / 直接题目数
 * - 搜索定位：调 /search 拿祖先链逐层展开
 */
import { ref, onMounted } from 'vue'
import { ElMessage } from 'element-plus'
import type Node from 'element-plus/es/components/tree/src/model/node'
import { useKnowledgeStore, type KpTreeNode } from '../stores/knowledge'

const props = defineProps<{
  /** 选中的知识点 id（高亮 + 双向） */
  selectedId?: number | null
}>()
const emit = defineEmits<{
  (e: 'select', node: KpTreeNode): void
  /** 树结构变化后通知父页面（创建/删除/移动） */
  (e: 'changed', parentKeys: string[]): void
}>()

const store = useKnowledgeStore()
const treeRef = ref()
const filterKw = ref('')
const searching = ref(false)

onMounted(async () => {
  store.hydrate()
})

function nodeKey(data: KpTreeNode) {
  return data.id
}

async function loadNode(node: Node, resolve: (children: KpTreeNode[]) => void) {
  const key = node.level === 0 ? 'root' : String(node.data.id)
  try {
    const children = await store.loadChildren(key)
    resolve(children)
  } catch {
    resolve([])
  }
}

function onSelect(data: KpTreeNode) {
  emit('select', data)
}

/** 树上标签：知识点名 + 角标 */
function badge(data: KpTreeNode): string {
  const parts: string[] = []
  if (data.questionCount > 0) parts.push(`${data.questionCount}题`)
  if (data.childCount > 0) parts.push(`${data.childCount}子级`)
  return parts.join(' · ')
}

function sourceTag(data: KpTreeNode): string {
  if (data.source === 'import') return '导入'
  if (data.source === 'manual') return '自建'
  return ''
}

/** 搜索定位：逐层展开祖先链后高亮 */
async function locate() {
  const kw = filterKw.value.trim()
  if (!kw) return
  searching.value = true
  try {
    const hits = await store.search(kw)
    if (!hits.length) {
      ElMessage.info('没有匹配的知识点')
      return
    }
    const hit = hits[0]
    // 沿祖先链逐层展开（lazy tree 需要 resolve 后才能继续展开下一层）
    const chain = [...hit.ancestorIds, hit.id]
    let currentNode: Node | null = null
    for (const id of chain) {
      // eslint-disable-next-line no-await-in-loop
      const node = await expandTo(id, currentNode)
      if (!node) break
      currentNode = node
    }
    if (currentNode) {
      treeRef.value.setCurrentKey(hit.id)
      emit('select', currentNode.data as KpTreeNode)
    }
  } finally {
    searching.value = false
  }
}

/** 展开某个节点（确保其父链已展开），返回该节点对应的 tree node */
function expandTo(id: number, from: Node | null): Promise<Node | null> {
  return new Promise((resolve) => {
    const doFind = () => {
      const found = treeRef.value.getNode ? treeRef.value.getNode(id) : null
      resolve(found ?? null)
    }
    if (!from) {
      // 根层已在初始加载中，直接找
      doFind()
      return
    }
    // 保证 from 已加载完子级
    if (!from.loaded) {
      from.expand(() => doFind())
    } else {
      from.expand()
      doFind()
    }
  })
}

/** 外部通知刷新（写操作后调用） */
function refresh(parentKeys: string[]) {
  store.invalidate(parentKeys)
  for (const key of parentKeys) {
    if (key === 'root') {
      treeRef.value.root.loaded = false
      treeRef.value.root.expand()
      continue
    }
    const node = treeRef.value.getNode?.(Number(key))
    if (node) {
      node.loaded = false
      node.expand()
    }
  }
  emit('changed', parentKeys)
}

defineExpose({ refresh })
</script>

<template>
  <div class="kp-tree">
    <div class="kp-tree__search">
      <el-input
        v-model="filterKw"
        placeholder="搜索知识点定位"
        clearable
        @keyup.enter="locate"
      >
        <template #append>
          <el-button :loading="searching" @click="locate">定位</el-button>
        </template>
      </el-input>
    </div>
    <el-tree
      ref="treeRef"
      lazy
      :load="loadNode"
      :props="{ label: 'name', isLeaf: (d: KpTreeNode) => !d.hasChildren }"
      node-key="id"
      highlight-current
      :expand-on-click-node="false"
      @node-click="onSelect"
    >
      <template #default="{ data }">
        <span class="kp-tree__node">
          <span class="kp-tree__name">{{ data.name }}</span>
          <el-tag v-if="sourceTag(data)" size="small" type="info" effect="plain">{{ sourceTag(data) }}</el-tag>
          <span v-if="badge(data)" class="kp-tree__badge">{{ badge(data) }}</span>
        </span>
      </template>
    </el-tree>
  </div>
</template>

<style scoped>
.kp-tree {
  display: flex;
  flex-direction: column;
  height: 100%;
}
.kp-tree__search {
  padding: 0 0 10px;
}
.kp-tree :deep(.el-tree) {
  flex: 1;
  overflow: auto;
}
.kp-tree__node {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding-right: 8px;
}
.kp-tree__name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 220px;
}
.kp-tree__badge {
  font-size: 12px;
  color: var(--el-text-color-secondary);
  white-space: nowrap;
}
</style>
