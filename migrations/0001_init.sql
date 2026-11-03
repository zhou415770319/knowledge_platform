-- 0001_init: 全量表结构 + 字典默认种子
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'creator',
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX ux_users_username ON users(username);

CREATE TABLE ai_providers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  base_url TEXT NOT NULL,
  api_key_enc TEXT NOT NULL,
  model TEXT NOT NULL,
  extra_json TEXT NOT NULL DEFAULT '{}',
  is_default INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL
);

CREATE TABLE ai_call_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider_id INTEGER,
  scene TEXT NOT NULL,
  prompt_tokens INTEGER,
  completion_tokens INTEGER,
  duration_ms INTEGER,
  ok INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE dict_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  code TEXT NOT NULL,
  label TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  meta_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX ux_dict_type_code ON dict_items(type, code);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE knowledge_points (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  subject TEXT NOT NULL,
  grade TEXT NOT NULL,
  name TEXT NOT NULL,
  code TEXT NOT NULL DEFAULT '',
  parent_id INTEGER,
  level INTEGER NOT NULL DEFAULT 1,
  path TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  examples_json TEXT NOT NULL DEFAULT '[]',
  source TEXT NOT NULL DEFAULT 'manual',
  external_ref TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX ix_kp_parent ON knowledge_points(parent_id);
CREATE INDEX ix_kp_subject_grade ON knowledge_points(subject, grade);
CREATE UNIQUE INDEX ux_kp_external_ref ON knowledge_points(external_ref);

CREATE TABLE kp_submissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  subject TEXT NOT NULL,
  grade TEXT NOT NULL,
  name TEXT NOT NULL,
  parent_kp_id INTEGER,
  summary TEXT NOT NULL DEFAULT '',
  examples_json TEXT NOT NULL DEFAULT '[]',
  submitter_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  review_note TEXT,
  merged_kp_id INTEGER,
  reviewed_by INTEGER,
  created_at TEXT NOT NULL,
  reviewed_at TEXT
);

CREATE TABLE questions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kp_id INTEGER NOT NULL,
  type TEXT NOT NULL,
  stem TEXT NOT NULL,
  stem_hash TEXT NOT NULL,
  options_json TEXT NOT NULL DEFAULT '[]',
  answer TEXT NOT NULL DEFAULT '',
  analysis TEXT NOT NULL DEFAULT '',
  difficulty INTEGER NOT NULL DEFAULT 2,
  source TEXT NOT NULL DEFAULT 'bank',
  use_count INTEGER NOT NULL DEFAULT 0,
  last_used_at TEXT,
  quality_flag TEXT,
  confidence REAL,
  created_by INTEGER,
  created_at TEXT NOT NULL
);
CREATE INDEX ix_questions_kp ON questions(kp_id);
CREATE INDEX ix_questions_kp_use ON questions(kp_id, use_count);

CREATE TABLE question_usages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  question_id INTEGER NOT NULL,
  game_id INTEGER NOT NULL,
  used_at TEXT NOT NULL
);

CREATE TABLE templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  mode TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  rules_md TEXT NOT NULL DEFAULT '',
  cover_url TEXT,
  entry_path TEXT NOT NULL,
  manifest_json TEXT NOT NULL DEFAULT '{}',
  version TEXT NOT NULL DEFAULT '1.0.0',
  allowed_subjects_json TEXT NOT NULL DEFAULT '[]',
  allowed_grades_json TEXT NOT NULL DEFAULT '[]',
  is_official INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'draft',
  author_id INTEGER,
  storage_path TEXT,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX ux_templates_code ON templates(code);

CREATE TABLE games (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  kp_id INTEGER NOT NULL,
  kp_snapshot_json TEXT NOT NULL DEFAULT '{}',
  template_id INTEGER NOT NULL,
  difficulty INTEGER NOT NULL DEFAULT 2,
  question_count INTEGER NOT NULL DEFAULT 5,
  play_limit INTEGER NOT NULL DEFAULT 1,
  allow_replay INTEGER NOT NULL DEFAULT 0,
  gen_mode TEXT NOT NULL DEFAULT 'mixed',
  config_json TEXT NOT NULL DEFAULT '{}',
  share_code TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_by INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX ux_games_share_code ON games(share_code);

CREATE TABLE game_questions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id INTEGER NOT NULL,
  question_id INTEGER NOT NULL,
  seq INTEGER NOT NULL,
  question_snapshot_json TEXT NOT NULL
);
CREATE UNIQUE INDEX ux_gq_game_seq ON game_questions(game_id, seq);

CREATE TABLE game_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id INTEGER NOT NULL,
  device_id TEXT NOT NULL,
  fingerprint TEXT NOT NULL DEFAULT '',
  nickname TEXT NOT NULL DEFAULT '',
  score INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  answers_json TEXT NOT NULL DEFAULT '[]',
  wrong_kp_ids_json TEXT NOT NULL DEFAULT '[]',
  abnormal INTEGER NOT NULL DEFAULT 0,
  duplicate INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX ix_attempts_game_device ON game_attempts(game_id, device_id);

CREATE TABLE game_quota (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id INTEGER NOT NULL,
  device_id TEXT NOT NULL,
  played_count INTEGER NOT NULL DEFAULT 0,
  best_score INTEGER NOT NULL DEFAULT 0,
  first_played_at TEXT NOT NULL
);
CREATE UNIQUE INDEX ux_quota_game_device ON game_quota(game_id, device_id);

CREATE TABLE wrong_book (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id TEXT NOT NULL,
  kp_id INTEGER NOT NULL,
  question_id INTEGER NOT NULL,
  game_id INTEGER NOT NULL,
  my_answer TEXT NOT NULL DEFAULT '',
  wrong_count INTEGER NOT NULL DEFAULT 1,
  last_wrong_at TEXT NOT NULL,
  mastered INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX ux_wrong_device_question ON wrong_book(device_id, question_id);

-- 字典默认种子（P6 配置驱动）
INSERT INTO dict_items (type, code, label, sort, created_at) VALUES
  ('subject', 'math', '数学', 1, '2026-11-03T00:00:00Z'),
  ('subject', 'chinese', '语文', 2, '2026-11-03T00:00:00Z'),
  ('subject', 'english', '英语', 3, '2026-11-03T00:00:00Z'),
  ('subject', 'science', '科学', 4, '2026-11-03T00:00:00Z'),
  ('grade', 'g1', '一年级', 1, '2026-11-03T00:00:00Z'),
  ('grade', 'g2', '二年级', 2, '2026-11-03T00:00:00Z'),
  ('grade', 'g3', '三年级', 3, '2026-11-03T00:00:00Z'),
  ('grade', 'g4', '四年级', 4, '2026-11-03T00:00:00Z'),
  ('grade', 'g5', '五年级', 5, '2026-11-03T00:00:00Z'),
  ('grade', 'g6', '六年级', 6, '2026-11-03T00:00:00Z'),
  ('mode', 'quiz', '题目外壳', 1, '2026-11-03T00:00:00Z'),
  ('mode', 'game-native', '知识即游戏元素', 2, '2026-11-03T00:00:00Z'),
  ('mode', 'hybrid', '混合', 3, '2026-11-03T00:00:00Z'),
  ('game_type', 'quiz-rush', '选择题闯关', 1, '2026-11-03T00:00:00Z'),
  ('game_type', 'memory-match', '记忆翻牌配对', 2, '2026-11-03T00:00:00Z'),
  ('game_type', 'sudoku', '数独', 3, '2026-11-03T00:00:00Z'),
  ('game_type', 'synonym-crush', '同义词消消乐', 4, '2026-11-03T00:00:00Z'),
  ('game_type', 'monopoly', '历史大富翁', 5, '2026-11-03T00:00:00Z'),
  ('game_type', 'link-game', '连连看', 6, '2026-11-03T00:00:00Z'),
  ('difficulty', '1', '易', 1, '2026-11-03T00:00:00Z'),
  ('difficulty', '2', '中', 2, '2026-11-03T00:00:00Z'),
  ('difficulty', '3', '难', 3, '2026-11-03T00:00:00Z');

INSERT INTO settings (key, value, updated_at) VALUES
  ('dict_version', 'v1', '2026-11-03T00:00:00Z'),
  ('kp_version', 'v0', '2026-11-03T00:00:00Z');
