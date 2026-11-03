import { sqliteTable, text, integer, real, uniqueIndex, index } from 'drizzle-orm/sqlite-core'

const ts = () => text().notNull() // ISO 时间字符串

export const users = sqliteTable('users', {
  id: integer().primaryKey({ autoIncrement: true }),
  username: text().notNull(),
  passwordHash: text({ name: 'password_hash' }).notNull(),
  displayName: text({ name: 'display_name' }).notNull().default(''),
  role: text().notNull().default('creator'), // admin | creator
  status: text().notNull().default('pending'), // active | pending | disabled
  createdAt: ts({ name: 'created_at' }),
}, (t) => [uniqueIndex('ux_users_username').on(t.username)])

export const aiProviders = sqliteTable('ai_providers', {
  id: integer().primaryKey({ autoIncrement: true }),
  name: text().notNull(),
  baseUrl: text({ name: 'base_url' }).notNull(),
  apiKeyEnc: text({ name: 'api_key_enc' }).notNull(),
  model: text().notNull(),
  extraJson: text({ name: 'extra_json' }).notNull().default('{}'),
  isDefault: integer({ name: 'is_default' }).notNull().default(0),
  status: text().notNull().default('active'), // active | disabled
  createdAt: ts({ name: 'created_at' }),
})

export const aiCallLogs = sqliteTable('ai_call_logs', {
  id: integer().primaryKey({ autoIncrement: true }),
  providerId: integer({ name: 'provider_id' }),
  scene: text().notNull(), // question-gen | kp-extract | validate | test
  promptTokens: integer({ name: 'prompt_tokens' }),
  completionTokens: integer({ name: 'completion_tokens' }),
  durationMs: integer({ name: 'duration_ms' }),
  ok: integer().notNull().default(0),
  error: text(),
  createdAt: ts({ name: 'created_at' }),
})

export const dictItems = sqliteTable('dict_items', {
  id: integer().primaryKey({ autoIncrement: true }),
  type: text().notNull(), // subject | grade | mode | game_type | difficulty
  code: text().notNull(),
  label: text().notNull(),
  sort: integer().notNull().default(0),
  enabled: integer().notNull().default(1),
  metaJson: text({ name: 'meta_json' }).notNull().default('{}'),
  createdAt: ts({ name: 'created_at' }),
}, (t) => [uniqueIndex('ux_dict_type_code').on(t.type, t.code)])

export const settings = sqliteTable('settings', {
  key: text().primaryKey(),
  value: text().notNull(),
  updatedAt: ts({ name: 'updated_at' }),
})

export const knowledgePoints = sqliteTable('knowledge_points', {
  id: integer().primaryKey({ autoIncrement: true }),
  subject: text().notNull(),
  grade: text().notNull(),
  name: text().notNull(),
  code: text().notNull().default(''),
  parentId: integer({ name: 'parent_id' }),
  level: integer().notNull().default(1),
  path: text().notNull().default(''), // 祖先 id 链，如 "1/12/38"
  summary: text().notNull().default(''),
  examplesJson: text({ name: 'examples_json' }).notNull().default('[]'),
  source: text().notNull().default('manual'), // default | manual | import
  externalRef: text({ name: 'external_ref' }),
  createdBy: integer({ name: 'created_by' }),
  createdAt: ts({ name: 'created_at' }),
  updatedAt: ts({ name: 'updated_at' }),
}, (t) => [
  index('ix_kp_parent').on(t.parentId),
  index('ix_kp_subject_grade').on(t.subject, t.grade),
  uniqueIndex('ux_kp_external_ref').on(t.externalRef),
])

export const kpSubmissions = sqliteTable('kp_submissions', {
  id: integer().primaryKey({ autoIncrement: true }),
  subject: text().notNull(),
  grade: text().notNull(),
  name: text().notNull(),
  parentKpId: integer({ name: 'parent_kp_id' }),
  summary: text().notNull().default(''),
  examplesJson: text({ name: 'examples_json' }).notNull().default('[]'),
  submitterId: integer({ name: 'submitter_id' }).notNull(),
  status: text().notNull().default('pending'), // pending | approved | rejected
  reviewNote: text({ name: 'review_note' }),
  mergedKpId: integer({ name: 'merged_kp_id' }),
  reviewedBy: integer({ name: 'reviewed_by' }),
  createdAt: ts({ name: 'created_at' }),
  reviewedAt: ts({ name: 'reviewed_at' }),
})

export const questions = sqliteTable('questions', {
  id: integer().primaryKey({ autoIncrement: true }),
  kpId: integer({ name: 'kp_id' }).notNull(),
  type: text().notNull(), // single | multi | judge | fill | matching | word_order
  stem: text().notNull(),
  stemHash: text({ name: 'stem_hash' }).notNull(),
  optionsJson: text({ name: 'options_json' }).notNull().default('[]'),
  answer: text().notNull().default(''),
  analysis: text().notNull().default(''),
  difficulty: integer().notNull().default(2), // 1 易 | 2 中 | 3 难
  source: text().notNull().default('bank'), // bank | ai | import
  useCount: integer({ name: 'use_count' }).notNull().default(0),
  lastUsedAt: text({ name: 'last_used_at' }),
  qualityFlag: text({ name: 'quality_flag' }), // review=待抽检
  confidence: real(),
  createdBy: integer({ name: 'created_by' }),
  createdAt: ts({ name: 'created_at' }),
}, (t) => [
  index('ix_questions_kp').on(t.kpId),
  index('ix_questions_kp_use').on(t.kpId, t.useCount),
])

export const questionUsages = sqliteTable('question_usages', {
  id: integer().primaryKey({ autoIncrement: true }),
  questionId: integer({ name: 'question_id' }).notNull(),
  gameId: integer({ name: 'game_id' }).notNull(),
  usedAt: ts({ name: 'used_at' }),
})

export const templates = sqliteTable('templates', {
  id: integer().primaryKey({ autoIncrement: true }),
  code: text().notNull(),
  name: text().notNull(),
  mode: text().notNull(), // quiz | game-native | hybrid
  category: text().notNull().default(''),
  description: text().notNull().default(''),
  rulesMd: text({ name: 'rules_md' }).notNull().default(''),
  coverUrl: text({ name: 'cover_url' }),
  entryPath: text({ name: 'entry_path' }).notNull(),
  manifestJson: text({ name: 'manifest_json' }).notNull().default('{}'),
  version: text().notNull().default('1.0.0'),
  allowedSubjectsJson: text({ name: 'allowed_subjects_json' }).notNull().default('[]'),
  allowedGradesJson: text({ name: 'allowed_grades_json' }).notNull().default('[]'),
  isOfficial: integer({ name: 'is_official' }).notNull().default(0),
  status: text().notNull().default('draft'), // draft | pending | published | rejected
  authorId: integer({ name: 'author_id' }),
  storagePath: text({ name: 'storage_path' }), // R2 key 前缀（上传模板），内置模板为空
  createdAt: ts({ name: 'created_at' }),
}, (t) => [uniqueIndex('ux_templates_code').on(t.code)])

export const games = sqliteTable('games', {
  id: integer().primaryKey({ autoIncrement: true }),
  title: text().notNull(),
  kpId: integer({ name: 'kp_id' }).notNull(),
  kpSnapshotJson: text({ name: 'kp_snapshot_json' }).notNull().default('{}'),
  templateId: integer({ name: 'template_id' }).notNull(),
  difficulty: integer().notNull().default(2),
  questionCount: integer({ name: 'question_count' }).notNull().default(5),
  playLimit: integer({ name: 'play_limit' }).notNull().default(1),
  allowReplay: integer({ name: 'allow_replay' }).notNull().default(0),
  genMode: text({ name: 'gen_mode' }).notNull().default('mixed'), // bank | ai | mixed
  configJson: text({ name: 'config_json' }).notNull().default('{}'),
  shareCode: text({ name: 'share_code' }).notNull(),
  status: text().notNull().default('active'),
  createdBy: integer({ name: 'created_by' }).notNull(),
  createdAt: ts({ name: 'created_at' }),
}, (t) => [uniqueIndex('ux_games_share_code').on(t.shareCode)])

export const gameQuestions = sqliteTable('game_questions', {
  id: integer().primaryKey({ autoIncrement: true }),
  gameId: integer({ name: 'game_id' }).notNull(),
  questionId: integer({ name: 'question_id' }).notNull(),
  seq: integer().notNull(),
  questionSnapshotJson: text({ name: 'question_snapshot_json' }).notNull(),
}, (t) => [uniqueIndex('ux_gq_game_seq').on(t.gameId, t.seq)])

export const gameAttempts = sqliteTable('game_attempts', {
  id: integer().primaryKey({ autoIncrement: true }),
  gameId: integer({ name: 'game_id' }).notNull(),
  deviceId: text({ name: 'device_id' }).notNull(),
  fingerprint: text().notNull().default(''),
  nickname: text().notNull().default(''),
  score: integer().notNull().default(0),
  total: integer().notNull().default(0),
  durationMs: integer({ name: 'duration_ms' }).notNull().default(0),
  answersJson: text({ name: 'answers_json' }).notNull().default('[]'),
  wrongKpIdsJson: text({ name: 'wrong_kp_ids_json' }).notNull().default('[]'),
  abnormal: integer().notNull().default(0),
  duplicate: integer().notNull().default(0),
  createdAt: ts({ name: 'created_at' }),
}, (t) => [index('ix_attempts_game_device').on(t.gameId, t.deviceId)])

export const gameQuota = sqliteTable('game_quota', {
  id: integer().primaryKey({ autoIncrement: true }),
  gameId: integer({ name: 'game_id' }).notNull(),
  deviceId: text({ name: 'device_id' }).notNull(),
  playedCount: integer({ name: 'played_count' }).notNull().default(0),
  bestScore: integer({ name: 'best_score' }).notNull().default(0),
  firstPlayedAt: text({ name: 'first_played_at' }).notNull(),
}, (t) => [uniqueIndex('ux_quota_game_device').on(t.gameId, t.deviceId)])

export const wrongBook = sqliteTable('wrong_book', {
  id: integer().primaryKey({ autoIncrement: true }),
  deviceId: text({ name: 'device_id' }).notNull(),
  kpId: integer({ name: 'kp_id' }).notNull(),
  questionId: integer({ name: 'question_id' }).notNull(),
  gameId: integer({ name: 'game_id' }).notNull(),
  myAnswer: text({ name: 'my_answer' }).notNull().default(''),
  wrongCount: integer({ name: 'wrong_count' }).notNull().default(1),
  lastWrongAt: text({ name: 'last_wrong_at' }).notNull(),
  mastered: integer().notNull().default(0),
}, (t) => [uniqueIndex('ux_wrong_device_question').on(t.deviceId, t.questionId)])
