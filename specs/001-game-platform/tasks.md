# Tasks: 在线测试游戏生成平台

**Feature**: specs/001-game-platform
**Input**: spec.md v1.0.0（9 个用户故事）
**技术依据**: `.specify/memory/constitution.md` v1.1.0（Cloudflare 全栈约束）+ `docs/功能分析.md` v0.3
**说明**: 本项目无 plan.md（跳过 /speckit-plan），技术栈以宪法"技术与平台约束"为准：
Workers + Hono + Vue3/Vite/TS + Element Plus + Pinia + D1/Drizzle + R2 + KV。

**目录约定**:
```
worker/            # Hono API（Cloudflare Worker）
  src/routes/      # 按域拆分路由
  src/services/    # 业务逻辑
  src/lib/         # 基础库（ai、密码、响应封装）
  src/middleware/  # auth、限流
  db/schema.ts     # Drizzle schema
web/               # Vue3 SPA（构建产物挂 Workers Static Assets）
  src/views/       # 页面
  src/stores/      # Pinia
  src/components/  # 组件
templates/         # 内置游戏模板源码（纯静态，构建后随静态资产部署）
migrations/        # D1 迁移 SQL
```

## Phase 1 · Setup（项目初始化）

- [x] T001 初始化 Worker 工程：创建 `wrangler.jsonc`（D1/R2/KV 绑定、`nodejs_compat`、`main` 指向 `worker/src/index.ts`、Static Assets 指向 `web/dist`）、`worker/package.json`、`worker/tsconfig.json`（strict）
- [x] T002 [P] 初始化 Vue3 SPA：创建 `web/`（Vite + Vue3 + TS + Element Plus + Pinia + Vue Router），配置 `vite.config.ts` 的 `base` 与代理（dev 时代理到 wrangler 端口）
- [x] T003 [P] 编写全量 Drizzle schema `worker/db/schema.ts`（users、ai_providers、ai_call_logs、dict_items、settings、knowledge_points、kp_submissions、questions、question_usages、templates、games、game_questions、game_attempts、game_quota、wrong_book），约束含 `unique(game_id, device_id)`、`unique(share_code)`、`unique(kp_id, normalize(stem) hash)` 相关唯一索引；生成 `migrations/0001_init.sql` 并通过 `wrangler d1 migrations apply` 在本地库验证
- [x] T004 [P] 实现统一响应与错误码 `worker/src/lib/response.ts`、`worker/src/lib/errors.ts`（错误码枚举含 ALREADY_PLAYED、QUOTA_EXCEEDED、AI_TIMEOUT、TEMPLATE_LOAD_FAILED、RATE_LIMITED）
- [x] T005 实现健康检查路由 `worker/src/routes/health.ts`（GET /api/health，返回 D1/R2/KV 可用性）

**Checkpoint**: `wrangler dev` 启动后 `/api/health` 200，前端空壳可访问。

## Phase 2 · Foundational（所有故事的阻塞前置）

- [x] T006 [P] 实现 PBKDF2 密码哈希 `worker/src/lib/password.ts`（WebCrypto，迭代 ≥10 万，含盐校验函数）
- [x] T007 [P] 实现 JWT 签发与校验 `worker/src/lib/jwt.ts`（jose，httpOnly cookie，7 天有效期）
- [x] T008 实现 auth 中间件与角色守卫 `worker/src/middleware/auth.ts`（requireRole('admin'|'creator'|'admin|creator')，匿名通道白名单）
- [x] T009 实现认证路由 `worker/src/routes/auth.ts`（POST /api/auth/login、POST /api/auth/register[待启用]、GET /api/auth/me、POST /api/auth/logout）
- [x] T010 [P] 实现登录页 `web/src/views/LoginView.vue` 与前端 API 客户端 `web/src/lib/api.ts`（fetch 封装、错误码→提示文案、401 跳登录）
- [x] T011 实现主布局与路由骨架 `web/src/layouts/MainLayout.vue`、`web/src/router/index.ts`（侧边栏按角色显隐、路由守卫、§6 页面清单全部占位路由）
- [x] T012 [P] 实现字典接口 `worker/src/routes/dict.ts`（GET /api/dict 全量带 version；版本来自 settings 表 dict_version）
- [x] T013 实现字典 store 与本地缓存 `web/src/stores/dict.ts`（localStorage 按 dictVersion 缓存，变更才重拉）
- [x] T014 [P] 实现 AI 适配层 `worker/src/lib/ai.ts`（OpenAI 兼容 chat 调用：baseUrl/model/解密后的 key/温度/超时 30s；写 ai_call_logs：scene、耗时、token、ok、error）
- [x] T015 [P] 实现密钥加密库 `worker/src/lib/crypto.ts`（AES-256-GCM，密钥取 Worker Secret `APP_SECRET`，encrypt/decrypt 供 ai_providers 使用）
- [x] T016 [P] 实现设备标识模块 `web/src/lib/device.ts`（localStorage UUID + canvas/webgl/UA 指纹 hash，双因子）

**Checkpoint**: 能登录、路由守卫生效、字典可拉取且缓存、AI 适配层可单测。

## Phase 3 · US1 管理员完成平台初始化（P1）

**Story 目标**: 管理员可配置 AI、管理字典、导入默认知识点，平台达到"可生产内容"状态。
**独立测试**: 登录管理员 → 新增 AI 配置并测试连接（三态结果）→ 禁用一个字典项后创作者端不可见 → 执行数学知识点导入后树上可见且题目已入库。

- [x] T017 [US1] 实现 AI 供应商路由 `worker/src/routes/admin/ai.ts`（CRUD、设默认、按场景指定；密钥仅写，响应只回掩码 `sk-****后4位`）
- [x] T018 [US1] 实现连通性测试接口 `worker/src/routes/admin/ai.ts` 内 POST /test（发最小请求，10s 超时，返回连通/鉴权失败/网络不可达三态 + 耗时）
- [x] T019 [US1] 实现 AI 配置页 `web/src/views/admin/AiConfigView.vue`（预设供应商下拉联动 baseUrl/推荐模型、密钥掩码回显、测试连接、调用日志抽屉）
- [x] T020 [US1] 实现字典管理接口 `worker/src/routes/admin/dict.ts`（CRUD、排序、启停、学科-年级绑定；写操作递增 dict_version）
- [x] T021 [US1] 实现字典管理页 `web/src/views/admin/DictView.vue`（按类型分组表格、启停开关、学科年级绑定编辑器）
- [x] T022 [US1] 实现导入器数据端 `worker/src/services/import/congcong.ts`（解析 GitHub Release v1.8.3 包或本地上传包：outlines→知识点树（Book→学期册→Unit→KP，external_ref=Lesson.id）、quizzes→题目种子（题型映射 choice/true_false/fill/matching/word_order，难度 1-2→易 3→中 4-5→难，source=import，quality_flag=review）；预检报告（新增/更新/跳过）与幂等 upsert；每 200 条一个 D1 事务）
- [x] T023 [US1] 实现导入路由 `worker/src/routes/admin/import.ts`（POST /api/admin/import/preview、POST /api/admin/import/run；写 settings.dataset_version 与来源署名）
- [x] T024 [US1] 实现导入页 `web/src/views/admin/KnowledgeImportView.vue`（数据源版本展示、预检报告、进度、结果报告、许可署名区块）

**Checkpoint**: US1 独立验收场景全过。

## Phase 4 · US2 创作者维护知识点（P1）

**Story 目标**: 知识点树懒加载、CRUD、批量操作、AI 提示词导入、本地缓存、投稿审核全部可用。
**独立测试**: 选学科后逐层展开 ≤1s；二次访问命中缓存不拉全量；批量删除有级联提示；JSON 导入有预检与失败报告；提示词随学科年级联动；投稿→审核→入树闭环。

- [x] T025 [US2] 实现知识点版本接口 `worker/src/routes/knowledge.ts` 内 GET /api/knowledge/version（version = max(updated_at)+count，写入 settings.kp_version）
- [x] T026 [US2] 实现知识点树接口 `worker/src/routes/knowledge.ts`（GET /api/knowledge/children?parentId= 懒加载；GET /api/knowledge/search 自动展开路径；节点含子节点数与题量角标）
- [x] T027 [US2] 实现知识点列表接口（GET /api/knowledge/list 分页 + 学科/年级/关键字筛选，含总结摘要、示例条数、题量）
- [x] T028 [US2] 实现知识点写接口（POST/PUT/DELETE /api/knowledge；父级变更做树校验：不得挂到自身或子孙下；删除时返回级联统计）
- [x] T029 [US2] 实现知识点树组件 `web/src/components/KnowledgeTree.vue`（懒加载、搜索定位展开、题量角标）与缓存 store `web/src/stores/knowledge.ts`（localStorage 按 kp_version 缓存已展开节点）
- [x] T030 [US2] 实现知识点主页面 `web/src/views/KnowledgeView.vue`（左树右表布局、骨架屏）
- [x] T031 [US2] 实现编辑抽屉 `web/src/components/KpEditDrawer.vue`（名称/编码/学科/年级/上级/总结/练习示例多条/标签）
- [x] T032 [US2] 实现批量删除（勾选 → 级联影响确认弹窗 → 执行）与批量导入接口 `worker/src/routes/knowledge.ts`（POST /api/knowledge/import：JSON/CSV 解析 → 预检 → 确认 → 结果报告，失败行可下载）
- [x] T033 [US2] 实现批量导入 UI `web/src/components/KpImportDialog.vue`（模板下载、上传、预检表格、冲突策略、结果）
- [x] T034 [US2] 实现提示词库 `web/src/lib/prompt-templates.ts`（数学/语文/通用三套提炼提示词，学科/年级/教材版本占位符联动替换，输出固定 JSON schema 声明）
- [x] T035 [US2] 实现 AI 提示词导入对话框 `web/src/components/KpAiImportDialog.vue`（复制提示词、粘贴 JSON → schema 校验 → 预览表格 → 冲突策略 → 导入；附 ChinaTextbook 教材下载外链）
- [x] T036 [US2] 实现投稿接口 `worker/src/routes/kp-submissions.ts`（POST 提交、GET 我的投稿、管理员 GET 待审列表、POST 审核[通过并入树记录 merged_kp_id / 驳回带理由]，支持批量审核）
- [x] T037 [US2] 实现投稿入口（知识点页"投稿新知识点"按钮 + 表单）与管理员审核页 `web/src/views/admin/KpReviewView.vue`（待审/已过/已驳 tab、批量通过、驳回理由输入）

**Checkpoint**: US2 独立验收场景全过。

## Phase 5 · US3 创作者维护题库（P1）

**Story 目标**: 题目 CRUD、AI 出题沉淀、查重、低置信抽检、3 次淘汰 + 50 题上限补题策略可用。
**独立测试**: 题库弹窗可增删改筛排；AI 出题合格入库、重复被拒；低置信题默认不参与抽题；用满 3 次触发补题且补后 ≤50。

- [x] T038 [US3] 实现题目接口 `worker/src/routes/questions.ts`（GET /api/questions?kpId= 分页筛选排序、POST/PUT/DELETE、批量删除）
- [x] T039 [US3] 实现题库弹窗 `web/src/components/QuestionBankDialog.vue`（表格 + 增删改表单：题干/类型/选项/答案/解析/难度；来源与使用次数展示；按难度/来源筛选、按使用次数排序）
- [ ] T040 [P] [US3] 实现题目校验与查重库 `worker/src/lib/question-validate.ts`（结构校验：题干非空、选项数、答案在选项内、解析非空；题干归一化 hash 查重函数）
- [x] T041 [US3] 实现 AI 出题服务 `worker/src/services/ai-question.ts`（学科专用提示词、要求输出 confidence；调用 ai.ts；逐条校验+查重；通过入库 source=ai，confidence<0.7 打 quality_flag=review；失败逐条原因返回）
- [x] T042 [US3] 实现 AI 出题接口与 UI（POST /api/questions/ai-generate；题库弹窗内"AI 出题"按钮、数量/难度选择、结果逐条展示与重试）
- [x] T043 [US3] 实现抽检操作（题库列表"待抽检"黄色标记；通过/驳回按钮；驳回即删除或标记不参与抽题）
- [x] T044 [US3] 实现补题服务 `worker/src/services/question-bank.ts`（ensureSupply：kp 题数 <50 时按需求调 ai-question 生成新题入库；≥50 跳过；返回实际可用量）

**Checkpoint**: US3 独立验收场景全过。

## Phase 6 · US4 创作者生成游戏（P2 核心）

**Story 目标**: 三步向导生成游戏，产出分享码/链接/二维码；快照与降级齐备。
**独立测试**: 题库充足时生成 ≤2s 且无 AI 调用；不足时补题后生成；AI 挂掉时仍能按现有题量生成；成功页链接可打开（进入 US5 页面）。

- [x] T045 [US4] 实现抽题服务 `worker/src/services/pick-questions.ts`（pick(kpId, need, difficulty)：fresh=use_count<3 且 quality_flag≠review 且难度 ±1 → 按 use_count asc/last_used_at asc/random 取 → 不足走 ensureSupply → 仍不足用旧题兜底 → 写 question_usages、use_count+=1、last_used_at；返回不足量提示）
- [x] T046 [US4] 实现游戏创建服务 `worker/src/services/game-create.ts`（kp 快照 + 题目快照落 games/game_questions；生成 8 位分享码 nanoid 去 0O1Il；默认标题「知识点·模板名」；allow_replay 默认 0）
- [x] T047 [US4] 实现游戏路由 `worker/src/routes/games.ts`（POST /api/games/create、GET /api/games 我的列表、GET /api/games/:id 详情含链接/二维码数据、DELETE）
- [x] T048 [US4] 实现模板清单接口 `worker/src/routes/templates.ts` 内 GET /api/templates?subject=&grade=（published 且适用范围匹配）
- [x] T049 [US4] 实现三步向导页 `web/src/views/GameCreateView.vue`（Step1 复用 KnowledgeTree 单选并显示题量与难度覆盖；Step2 模板卡片列表含模式徽标与适用范围过滤；Step3 配置表单：难度/题量 5–30/可玩次数 1–20/允许重玩/标题；生成进度条含阶段提示）
- [x] T050 [US4] 实现成功页 `web/src/views/GameSuccessView.vue`（分享链接复制、二维码生成与 PNG 下载[前端 qrcode 库]、立即试玩、重新生成）
- [x] T051 [US4] 实现"我的游戏"列表页 `web/src/views/GameListView.vue`（状态、游玩/可玩计数、复制链接、删除、查看结果）

**Checkpoint**: US4 独立验收场景全过（可与 US5 的播放页联调）。

## Phase 7 · US5 学生扫码游玩（P2 核心）

**Story 目标**: 免登录游玩闭环：进入 → 加载模板（含 6 个内置模板）→ 玩 → 服务端判分结算 → 幂等落库。
**独立测试**: 手机浏览器扫码全程可玩；断网/模板超时有重试与简版模式；同设备重复提交不重复扣次且返回已玩过；接口下发数据无答案字段。

- [ ] T052 [P] [US5] 实现模板协议 SDK `templates/shared/protocol.js`（v1 六类消息常量、收发封装、instanceId 校验、origin 同源校验、GAME_READY 上报；供 6 个内置模板复用）
- [ ] T053 [P] [US5] 实现内置模板·选择题闯关 `templates/quiz-rush/`（manifest.json 含 mode=quiz、allowed_subjects、allowed_grades、entry；default-data.json；自包含 index.html/css/js：答对前进、扣血、进度条、结算）
- [ ] T054 [P] [US5] 实现内置模板·记忆翻牌配对 `templates/memory-match/`（mode=game-native，术语↔释义配对由题目自动生成，计时排名）
- [ ] T055 [P] [US5] 实现内置模板·数独 `templates/sudoku/`（仅数学；题干给盘面答案给解，校验/提示/计时）
- [ ] T056 [P] [US5] 实现内置模板·同义词消消乐 `templates/synonym-crush/`（仅语文；配对消除、连锁计分）
- [ ] T057 [P] [US5] 实现内置模板·历史大富翁 `templates/monopoly/`（mode=hybrid；掷骰前进、落格答题、答对得地得分）
- [ ] T058 [P] [US5] 实现内置模板·连连看 `templates/link-game/`（术语↔释义两两连线、路径判定、限时）
- [ ] T059 [US5] 模板静态资产接入：内置 6 模板构建产物挂 Static Assets 路径 `/templates-static/{code}/`；在 `worker/src/routes/templates.ts` 注册清单
- [ ] T060 [US5] 实现免登录游玩数据接口 `worker/src/routes/play.ts`（GET /api/play/:code：校验分享码与配额，返回游戏数据与题目（**剔除 answer/analysis**）与模板入口；POST /api/play/:code/submit：服务端按快照判分 → 事务写 game_attempts + upsert game_quota[unique(game_id,device_id)] → 已有记录时返回 ALREADY_PLAYED 不重复扣减；allow_replay=1 时累加至 play_limit、成绩取最好；答题时长合理性校验，异常打标不上榜）
- [ ] T061 [US5] 实现分享落地页 `web/src/views/SharePlayView.vue`（/s/:code：标题/知识点/题量/剩余次数/开始按钮；QUOTA_EXCEEDED 与 ALREADY_PLAYED 提示态）
- [ ] T062 [US5] 实现播放器宿主组件 `web/src/components/GamePlayer.vue`（iframe 挂载、HOST_INIT/HOST_START 握手、15s 未 GAME_READY 显示"重试/简版模式"、GAME_RESULT 接收、16:9 scale 自适应、Fullscreen API 全屏、预览模式不扣次不落成绩）
- [ ] T063 [US5] 实现简版降级外壳 `templates/fallback/`（最简 quiz 外壳，任何题目数据可玩可结算）
- [ ] T064 [US5] 实现结算页 `web/src/components/GameResultPanel.vue`（得分、正确率、用时、逐题错题回顾[判分后返回的答案与解析]、再玩一次/返回）

**Checkpoint**: US5 独立验收场景全过；US4+US5 闭环"生成→扫码→游玩→落库"。

## Phase 8 · US8 首页看板（P2）

**Story 目标**: 模块化看板，四区独立加载互不阻塞。
**独立测试**: 框架先出；单模块接口挂掉仅该卡片显示重试；创作者看本人数据、管理员看全平台。

- [ ] T065 [US8] 实现看板接口 `worker/src/routes/dashboard.ts`（GET /api/dashboard/stats、/recent-games、/todos；scope 按 role 过滤）
- [ ] T066 [US8] 实现看板页 `web/src/views/DashboardView.vue`（统计卡片含学科分布小图、最近游戏 8 条含复制链接、快捷操作按权限显隐、待办告警；每模块独立请求 + 骨架屏 + 卡片内错误重试）

**Checkpoint**: US8 独立验收场景全过。

## Phase 9 · US9 结果可信与防刷（P2）

**Story 目标**: IP 限流与排行榜就位（幂等去重已在 T060 完成，此处补齐周边）。
**独立测试**: 超频请求返回 429 友好提示；异常时长成绩不在榜；榜单数据正确排序。

- [ ] T067 [US9] 实现 IP 限流中间件 `worker/src/middleware/rate-limit.ts`（KV 计数，/api/play/* 默认 60 次/分钟/IP，超限 429 RATE_LIMITED；wrangler.jsonc 配置说明 Cloudflare WAF 限流规则作为第一道）
- [ ] T068 [US9] 实现排行榜接口 `worker/src/routes/leaderboard.ts`（GET /api/leaderboard/:gameId：最好成绩、正确率、用时、昵称/设备短码；排除时长异常记录）
- [ ] T069 [US9] 实现排行榜页 `web/src/views/LeaderboardView.vue`（游戏内排行列表、名次高亮、我的名次定位）

**Checkpoint**: US9 独立验收场景全过。

## Phase 10 · US6 学生复习与查看历史（P3）

**Story 目标**: 历史、错题集、按知识点重新生成复习局。
**独立测试**: 错题按知识点聚合且可标记已掌握；复习生成的游戏不含原错题原题干；成绩照常落库。

- [ ] T070 [US6] 实现历史与错题接口 `worker/src/routes/history.ts`（GET /api/history 本设备最近游玩；GET /api/wrongbook 按 kp 聚合[原题、我的答案、正确答案、解析、错误次数、来源游戏]；POST /api/wrongbook/:id/mastered）
- [ ] T071 [US6] 实现历史页 `web/src/views/HistoryView.vue`（游玩记录、成绩、用时、错题数）
- [ ] T072 [US6] 实现错题集页 `web/src/views/WrongBookView.vue`（按知识点分组、原题回顾、已掌握标记、"复习这些知识点"多选入口）
- [ ] T073 [US6] 实现复习生成链路（POST /api/history/review：选定 kp 列表 → 走 pick-questions 并排除原错题 question_id → 复用 game-create 生成新游戏 → 返回分享码直接进入游玩；标记 game.config.review=true）

**Checkpoint**: US6 独立验收场景全过。

## Phase 11 · US7 游戏模板与市场（P3）

**Story 目标**: 规则页、模板市场、外部模板上传上架审核闭环；R2 模板路由。
**独立测试**: 每个内置模板规则页四节齐全；上传不合规 zip 被明确拒绝；上架通过后出现在生成向导。

- [ ] T074 [US7] 实现 R2 模板路由 `worker/src/routes/templates.ts`（POST /api/templates/submit：zip 解压校验[manifest 必填含 allowed_subjects/allowed_grades、入口存在、无服务端脚本、体积上限 20MB] → 存 R2 → status=pending；GET /t/:code/* 流式返回 R2 模板文件供 iframe 同源加载）
- [ ] T075 [US7] 实现模板市场页 `web/src/views/TemplateMarketView.vue`（卡片列表、模式/学科筛选、搜索、加载态、适用范围徽标、规则页入口）
- [ ] T076 [US7] 实现模板规则页 `web/src/views/TemplateRulesView.vue`（渲染 rules_md：怎么玩/需要哪些数据/数据生成规则/接入方式四节；内置 6 模板补齐 rules_md 内容）
- [ ] T077 [US7] 实现上架审核页 `web/src/views/admin/TemplateReviewView.vue`（待审列表、结构校验详情、通过[status=published]/驳回[带理由]）
- [ ] T078 [US7] 生成向导集成已上架模板（T049 的 Step2 数据源合并 R2 模板；manifest 校验规则说明链接到规则页）
- [ ] T079 [US7] 实现创作者模板上传入口 `web/src/views/TemplateSubmitView.vue`（zip 上传、校验结果、我的提交状态跟踪）

**Checkpoint**: US7 独立验收场景全过。

## Phase 12 · Polish 与横切关注点

- [ ] T080 全局 404/错误页与统一 loading（`web/src/views/NotFoundView.vue`、错误边界组件）
- [ ] T081 备份脚本 `scripts/backup.sh`（`wrangler d1 export` 输出到 R2，README 说明 Time Travel 30 天兜底）
- [ ] T082 部署文档 `README.md`（wrangler 配置、Secret 设置 APP_SECRET、D1 迁移、首次初始化步骤[建管理员→配 AI→导知识点]、公网域名与二维码说明）
- [ ] T083 成功指标自检：对照 spec.md §6 七条逐项验证并记录结果（生成耗时、缓存命中、幂等、模板零数据可玩、看板隔离）
- [ ] T084 宪法合规自检：对照 `.specify/memory/constitution.md` P1–P8 逐条检查（模板零数据可玩、协议来源校验、密钥掩码、AI 超时降级、去重幂等、字典驱动、缓存版本），不合规项修复后关闭

## 依赖关系

```
Phase 1 (Setup) → Phase 2 (Foundational) ─┬→ Phase 3  US1 ─┐
                                          ├→ Phase 4  US2 ─┤
                                          └→ Phase 5  US3 ─┘
US1+US2+US3 → Phase 6 US4 → Phase 7 US5 → Phase 9 US9 → Phase 10 US6
                            ├→ Phase 8  US8（可与 US5 后并行）
                            └→ Phase 11 US7（可在 US5 后与 US6 并行）
全部 → Phase 12 (Polish)
```

- US1/US2/US3 相互独立，可并行（US3 的 AI 出题依赖 US1 的 AI 配置已就绪——只需管理员配好默认供应商）。
- US4 依赖 US2（知识点）+ US3（题库服务）+ US5 的模板资产（T052–T058 可提前并行开发）。
- US6 依赖 US5（游玩产生成绩/错题）；US7 依赖 US5 的协议 SDK。
- 关键路径：T001→T006–T016→T045–T046→T060–T063。

## 并行执行建议

- **第一批**：T002、T003、T004（Setup 内互不依赖）+ T006、T007、T012、T014、T015、T016（Foundational 内）。
- **第二批**：T052–T058（7 个模板/SDK 文件完全独立，可 7 路并行，建议提前到 US4 阶段启动）。
- **第三批**：US1/US2/US3 三条故事线并行。
- US8/US9 在 US5 闭环后可并行收尾。

## MVP 建议

**MVP = Phase 1–7（US1–US5）**：管理员初始化 → 知识点 → 题库 → 生成 → 扫码游玩闭环。
US8/US9 是可用性增强，US6/US7 补齐复习与模板生态；Polish 阶段 T083/T084 必做（对应宪法合规审查）。

## 任务统计

- 总任务数：**84**
- 按故事：US1×8 · US2×13 · US3×7 · US4×7 · US5×13 · US6×4 · US7×6 · US8×2 · US9×3 · Setup×5 · Foundational×11 · Polish×5
- 并行机会：模板开发（T052–T058 七路并行）、三条 P1 故事并行、Foundational 六个 [P] 任务
- 格式校验：全部任务为 `- [ ] Tnnn [P?] [USn?] 描述+文件路径` 格式 ✅
