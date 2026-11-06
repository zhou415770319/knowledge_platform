import { createRouter, createWebHistory } from 'vue-router'
import { useAuthStore } from '../stores/auth'

/** 路由表：与 specs/001-game-platform §6 页面清单一致，未实现页面暂用占位组件 */
export const router = createRouter({
  history: createWebHistory(),
  routes: [
    // 公开首页（营销落地页）：无需登录，登录用户也可访问
    { path: '/', component: () => import('../views/LandingView.vue'), meta: { public: true, title: '把知识点变成游戏' } },
    { path: '/login', component: () => import('../views/LoginView.vue'), meta: { public: true, title: '登录' } },
    {
      path: '/',
      component: () => import('../layouts/MainLayout.vue'),
      children: [
        { path: 'dashboard', component: () => import('../views/DashboardView.vue'), meta: { title: '首页看板', icon: 'Odometer' } },
        { path: 'knowledge', component: () => import('../views/KnowledgeView.vue'), meta: { title: '知识点管理', icon: 'Collection' } },
        { path: 'banks', component: () => import('../views/BanksView.vue'), meta: { title: '题库管理', icon: 'Coin' } },
        { path: 'banks/:id', component: () => import('../views/BankDetailView.vue'), meta: { title: '题库详情', hidden: true } },
        { path: 'questions', component: () => import('../views/PlaceholderView.vue'), meta: { title: '题库', icon: 'EditPen', hidden: true } },
        { path: 'games', component: () => import('../views/GameListView.vue'), meta: { title: '我的游戏', icon: 'Files' } },
        { path: 'games/create', component: () => import('../views/GameCreateView.vue'), meta: { title: '生成游戏', icon: 'MagicStick', hidden: true } },
        { path: 'games/success', component: () => import('../views/GameSuccessView.vue'), meta: { title: '生成成功', hidden: true } },
        { path: 'templates/market', component: () => import('../views/TemplateMarketView.vue'), meta: { title: '模板市场', icon: 'Shop' } },
        { path: 'templates/market/:id/rules', component: () => import('../views/TemplateRulesView.vue'), meta: { title: '模板规则', hidden: true } },
        { path: 'templates/submit', component: () => import('../views/TemplateSubmitView.vue'), meta: { title: '上传模板', hidden: true } },
        { path: 'history', component: () => import('../views/HistoryView.vue'), meta: { title: '历史记录', icon: 'Clock' } },
        { path: 'wrongbook', component: () => import('../views/WrongBookView.vue'), meta: { title: '错题集', icon: 'Notebook' } },
        { path: 'leaderboard', component: () => import('../views/LeaderboardView.vue'), meta: { title: '排行榜', icon: 'Trophy' } },
        { path: 'subscribe', component: () => import('../views/SubscribeView.vue'), meta: { title: '订阅账户', icon: 'CreditCard' } },
        { path: 'admin/ai', component: () => import('../views/admin/AiConfigView.vue'), meta: { title: 'AI 服务配置', icon: 'Cpu', roles: ['admin'] } },
        { path: 'admin/config', component: () => import('../views/admin/DictView.vue'), meta: { title: '全局配置', icon: 'Setting', roles: ['admin'] } },
        { path: 'admin/users', component: () => import('../views/admin/UsersView.vue'), meta: { title: '账号管理', icon: 'User', roles: ['admin'] } },
        { path: 'admin/knowledge', component: () => import('../views/admin/KnowledgeImportView.vue'), meta: { title: '默认知识点', icon: 'Download', roles: ['admin'] } },
        { path: 'admin/kp-review', component: () => import('../views/admin/KpReviewView.vue'), meta: { title: '投稿审核', icon: 'Checked', roles: ['admin'] } },
        { path: 'admin/templates', component: () => import('../views/admin/TemplateReviewView.vue'), meta: { title: '模板审核', icon: 'Stamp', roles: ['admin'] } },
      ],
    },
    { path: '/s/:code', component: () => import('../views/SharePlayView.vue'), meta: { public: true, title: '游戏' } },
    { path: '/games/:id/play', component: () => import('../views/SharePlayView.vue'), meta: { title: '游戏预览' } },
    { path: '/:pathMatch(.*)*', component: () => import('../views/NotFoundView.vue'), meta: { public: true, title: '页面不存在' } },
  ],
})

router.beforeEach(async (to) => {
  const auth = useAuthStore()
  if (!to.meta.public) {
    const user = await auth.fetchMe()
    if (!user) return { path: '/login', query: { redirect: to.fullPath } }
    if (to.meta.roles && !(to.meta.roles as string[]).includes(user.role)) {
      return { path: '/dashboard' }
    }
  }
  document.title = to.meta.title ? `${to.meta.title} · 在线测试游戏生成平台` : '在线测试游戏生成平台'
  return true
})
