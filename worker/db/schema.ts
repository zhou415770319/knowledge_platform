import { sqliteTable, text, integer, real, uniqueIndex, index } from 'drizzle-orm/sqlite-core'

/**
 * D1 表结构（drizzle-orm 0.36 写法：列名作为第一个参数）
 * 权威定义以 migrations/*.sql 为准，本文件用于类型推导与后续查询构建。
 */
const ts = (name: string) => text(name).notNull() // ISO 时间字符串

export const users = sqliteTable(
  'users',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    username: text('username').notNull(),
    passwordHash: text('password_hash').notNull(),
    displayName: text('display_name').notNull().default(''),
    role: text('role').notNull().default('creator'), // admin | creator
    status: text('status').notNull().default('pending'), // active | pending | disabled
    createdAt: ts('created_at'),
  },
  (t) => ({ uxUsername: uniqueIndex('ux_users_username').on(t.username) }),
)

export const aiProviders = sqliteTable('ai_providers', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  baseUrl: text('base_url').notNull(),
  apiKeyEnc: text('api_key_enc').notNull(),
  model: text('model').notNull(),
  extraJson: text('extra_json').notNull().default('{}'),
  isDefault: integer('is_default').notNull().default(0),
  status: text('status').notNull().default('active'), // active | disabled
  createdAt: ts('created_at'),
})

export const aiCallLogs = sqliteTable('ai_call_logs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  providerId: integer('provider_id'),
  scene: text('scene').notNull(), // question-gen | kp-extract | validate | test
  promptTokens: integer('prompt_tokens'),
  completionTokens: integer('completion_tokens'),
  durationMs: integer('duration_ms'),
  ok: integer('ok').notNull().default(0),
  error: text('error'),
  createdAt: ts('created_at'),
})

export const dictItems = sqliteTable(
  'dict_items',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    type: text('type').notNull(), // subject | grade | mode | game_type | difficulty
    code: text('code').notNull(),
    label: text('label').notNull(),
    sort: integer('sort').notNull().default(0),
    enabled: integer('enabled').notNull().default(1),
    metaJson: text('meta_json').notNull().default('{}'),
    createdAt: ts('created_at'),
  },
  (t) => ({ uxTypeCode: uniqueIndex('ux_dict_type_code').on(t.type, t.code) }),
)

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: ts('updated_at'),
})

export const knowledgePoints = sqliteTable(
  'knowledge_points',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    subject: text('subject').notNull(),
    grade: text('grade').notNull(),
    name: text('name').notNull(),
    code: text('code').notNull().default(''),
    parentId: integer('parent_id'),
    level: integer('level').notNull().default(1),
    path: text('path').notNull().default(''), // 祖先 id 链，如 "1/12/38"
    summary: text('summary').notNull().default(''),
    examplesJson: text('examples_json').notNull().default('[]'),
    source: text('source').notNull().default('manual'), // default | manual | import
    externalRef: text('external_ref'),
    createdBy: integer('created_by'),
    createdAt: ts('created_at'),
    updatedAt: ts('updated_at'),
  },
  (t) => ({
    ixParent: index('ix_kp_parent').on(t.parentId),
    ixSubjectGrade: index('ix_kp_subject_grade').on(t.subject, t.grade),
    uxExternalRef: uniqueIndex('ux_kp_external_ref').on(t.externalRef),
  }),
)

export const kpSubmissions = sqliteTable('kp_submissions', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  subject: text('subject').notNull(),
  grade: text('grade').notNull(),
  name: text('name').notNull(),
  parentKpId: integer('parent_kp_id'),
  summary: text('summary').notNull().default(''),
  examplesJson: text('examples_json').notNull().default('[]'),
  submitterId: integer('submitter_id').notNull(),
  status: text('status').notNull().default('pending'), // pending | approved | rejected
  reviewNote: text('review_note'),
  mergedKpId: integer('merged_kp_id'),
  reviewedBy: integer('reviewed_by'),
  createdAt: ts('created_at'),
  reviewedAt: ts('reviewed_at'),
})

export const questions = sqliteTable(
  'questions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    bankId: integer('bank_id').notNull().default(0),
    kpId: integer('kp_id'), // 归类字段（可空）：题目属于哪个知识点
    type: text('type').notNull(), // single | multi | judge | fill | matching | word_order
    stem: text('stem').notNull(),
    stemHash: text('stem_hash').notNull(),
    optionsJson: text('options_json').notNull().default('[]'),
    answer: text('answer').notNull().default(''),
    analysis: text('analysis').notNull().default(''),
    difficulty: integer('difficulty').notNull().default(2), // 1 易 | 2 中 | 3 难
    source: text('source').notNull().default('bank'), // bank | ai | import | ocr
    useCount: integer('use_count').notNull().default(0),
    lastUsedAt: text('last_used_at'),
    qualityFlag: text('quality_flag'), // review=待抽检
    confidence: real('confidence'),
    createdBy: integer('created_by'),
    archived: integer('archived').notNull().default(0),
    archivedAt: text('archived_at'),
    createdAt: ts('created_at'),
  },
  (t) => ({
    ixBank: index('ix_questions_bank').on(t.bankId),
    ixBankUse: index('ix_questions_bank_use').on(t.bankId, t.useCount),
    ixKp: index('ix_questions_kp').on(t.kpId),
  }),
)

/** 题库（独立实体）：题目挂 bank_id，kp 仅作归类 */
export const questionBanks = sqliteTable(
  'question_banks',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    name: text('name').notNull(),
    subjectCode: text('subject_code').notNull(),
    gradeCode: text('grade_code').notNull().default(''),
    description: text('description').notNull().default(''),
    ownerId: integer('owner_id'),
    masteryThreshold: integer('mastery_threshold').notNull().default(3), // 0=不归档 | 3/5/10
    bankCap: integer('bank_cap').notNull().default(500),
    status: text('status').notNull().default('active'), // active | deleted
    createdAt: ts('created_at'),
  },
  (t) => ({ ixBanksSubject: index('ix_banks_subject').on(t.subjectCode) }),
)

/** 玩家掌握度：每玩家每题一行；连续答对达标（题库阈值）即对该玩家归档 */
export const questionMastery = sqliteTable(
  'question_mastery',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    questionId: integer('question_id').notNull(),
    playerKey: text('player_key').notNull(), // "u:{userId}" 登录 / "d:{deviceId}" 游客
    consecutiveCorrect: integer('consecutive_correct').notNull().default(0),
    archived: integer('archived').notNull().default(0),
    updatedAt: ts('updated_at'),
  },
  (t) => ({
    uxMasteryQPlayer: uniqueIndex('ux_mastery_q_player').on(t.questionId, t.playerKey),
    ixMasteryPlayer: index('ix_mastery_player').on(t.playerKey),
  }),
)

/** 开玩题目分配：动态抽题模式下每个玩家进入游戏时分到的一套题 */
export const playSessions = sqliteTable(
  'play_sessions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    gameId: integer('game_id').notNull(),
    deviceId: text('device_id').notNull(),
    userId: integer('user_id'),
    questionIdsJson: text('question_ids_json').notNull().default('[]'),
    startedAt: ts('started_at'),
    finishedAt: text('finished_at'),
  },
  (t) => ({ ixSessionsGameDevice: index('ix_sessions_game_device').on(t.gameId, t.deviceId) }),
)

export const questionUsages = sqliteTable('question_usages', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  questionId: integer('question_id').notNull(),
  gameId: integer('game_id').notNull(),
  usedAt: ts('used_at'),
})

export const templates = sqliteTable(
  'templates',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    mode: text('mode').notNull(), // quiz | game-native | hybrid
    category: text('category').notNull().default(''),
    description: text('description').notNull().default(''),
    rulesMd: text('rules_md').notNull().default(''),
    coverUrl: text('cover_url'),
    entryPath: text('entry_path').notNull(),
    manifestJson: text('manifest_json').notNull().default('{}'),
    version: text('version').notNull().default('1.0.0'),
    allowedSubjectsJson: text('allowed_subjects_json').notNull().default('[]'),
    allowedGradesJson: text('allowed_grades_json').notNull().default('[]'),
    isOfficial: integer('is_official').notNull().default(0),
    status: text('status').notNull().default('draft'), // draft | pending | published | rejected
    authorId: integer('author_id'),
    storagePath: text('storage_path'), // R2 key 前缀（上传模板），内置模板为空
    createdAt: ts('created_at'),
  },
  (t) => ({ uxCode: uniqueIndex('ux_templates_code').on(t.code) }),
)

export const games = sqliteTable(
  'games',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    title: text('title').notNull(),
    kpId: integer('kp_id').notNull(),
    kpSnapshotJson: text('kp_snapshot_json').notNull().default('{}'),
    templateId: integer('template_id').notNull(),
    difficulty: integer('difficulty').notNull().default(2),
    questionCount: integer('question_count').notNull().default(5),
    playLimit: integer('play_limit').notNull().default(1),
    allowReplay: integer('allow_replay').notNull().default(0),
    genMode: text('gen_mode').notNull().default('mixed'), // bank | ai | mixed
    configJson: text('config_json').notNull().default('{}'),
    shareCode: text('share_code').notNull(),
    status: text('status').notNull().default('active'),
    createdBy: integer('created_by').notNull(),
    createdAt: ts('created_at'),
  },
  (t) => ({ uxShareCode: uniqueIndex('ux_games_share_code').on(t.shareCode) }),
)

export const gameQuestions = sqliteTable(
  'game_questions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    gameId: integer('game_id').notNull(),
    questionId: integer('question_id').notNull(),
    seq: integer('seq').notNull(),
    questionSnapshotJson: text('question_snapshot_json').notNull(),
  },
  (t) => ({ uxGameSeq: uniqueIndex('ux_gq_game_seq').on(t.gameId, t.seq) }),
)

export const gameAttempts = sqliteTable(
  'game_attempts',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    gameId: integer('game_id').notNull(),
    deviceId: text('device_id').notNull(),
    userId: integer('user_id'), // 登录玩家关联；游客为空
    fingerprint: text('fingerprint').notNull().default(''),
    nickname: text('nickname').notNull().default(''),
    score: integer('score').notNull().default(0),
    total: integer('total').notNull().default(0),
    durationMs: integer('duration_ms').notNull().default(0),
    answersJson: text('answers_json').notNull().default('[]'),
    wrongKpIdsJson: text('wrong_kp_ids_json').notNull().default('[]'),
    abnormal: integer('abnormal').notNull().default(0),
    duplicate: integer('duplicate').notNull().default(0),
    createdAt: ts('created_at'),
  },
  (t) => ({ ixGameDevice: index('ix_attempts_game_device').on(t.gameId, t.deviceId) }),
)

export const gameQuota = sqliteTable(
  'game_quota',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    gameId: integer('game_id').notNull(),
    deviceId: text('device_id').notNull(),
    playedCount: integer('played_count').notNull().default(0),
    bestScore: integer('best_score').notNull().default(0),
    firstPlayedAt: text('first_played_at').notNull(),
  },
  (t) => ({ uxGameDevice: uniqueIndex('ux_quota_game_device').on(t.gameId, t.deviceId) }),
)

export const wrongBook = sqliteTable(
  'wrong_book',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    deviceId: text('device_id').notNull(),
    kpId: integer('kp_id').notNull(),
    questionId: integer('question_id').notNull(),
    gameId: integer('game_id').notNull(),
    myAnswer: text('my_answer').notNull().default(''),
    wrongCount: integer('wrong_count').notNull().default(1),
    lastWrongAt: text('last_wrong_at').notNull(),
    mastered: integer('mastered').notNull().default(0),
  },
  (t) => ({ uxDeviceQuestion: uniqueIndex('ux_wrong_device_question').on(t.deviceId, t.questionId) }),
)
