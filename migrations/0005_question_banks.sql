-- 0005: 题库制改造
-- 核心变化：题库（question_banks）成为独立实体；questions 从"强绑定知识点"改为
-- "属于题库（bank_id 必填）+ 知识点归类（kp_id 可空）"。
-- 玩家掌握度（question_mastery）按玩家维度记录"连续答对"，达到题库阈值即归档。
-- play_sessions 记录每个玩家开玩时的动态抽题分配（刷新不换题、重玩重新抽）。

-- 1) 题库表
CREATE TABLE question_banks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  subject_code TEXT NOT NULL,
  grade_code TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  owner_id INTEGER,
  mastery_threshold INTEGER NOT NULL DEFAULT 3,  -- 0=不归档 | 3 | 5 | 10
  bank_cap INTEGER NOT NULL DEFAULT 500,         -- 题量上限
  status TEXT NOT NULL DEFAULT 'active',         -- active | deleted
  created_at TEXT NOT NULL
);
CREATE INDEX ix_banks_subject ON question_banks(subject_code);

-- 2) 玩家掌握度（每玩家每题一行；player_key: "u:{userId}" 登录 / "d:{deviceId}" 游客）
CREATE TABLE question_mastery (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  question_id INTEGER NOT NULL,
  player_key TEXT NOT NULL,
  consecutive_correct INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX ux_mastery_q_player ON question_mastery(question_id, player_key);
CREATE INDEX ix_mastery_player ON question_mastery(player_key);

-- 3) 开玩题目分配（动态抽题：生成时只存候选池，开玩时按玩家分配一套）
CREATE TABLE play_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id INTEGER NOT NULL,
  device_id TEXT NOT NULL,
  user_id INTEGER,
  question_ids_json TEXT NOT NULL DEFAULT '[]',
  started_at TEXT NOT NULL,
  finished_at TEXT
);
CREATE INDEX ix_sessions_game_device ON play_sessions(game_id, device_id);

-- 4) questions 重建：bank_id 必填、kp_id 转可空、新增归档字段
CREATE TABLE questions_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  bank_id INTEGER NOT NULL DEFAULT 0,
  kp_id INTEGER,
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
  archived INTEGER NOT NULL DEFAULT 0,
  archived_at TEXT,
  created_at TEXT NOT NULL
);
INSERT INTO questions_new (id, bank_id, kp_id, type, stem, stem_hash, options_json, answer, analysis,
                           difficulty, source, use_count, last_used_at, quality_flag, confidence,
                           created_by, archived, archived_at, created_at)
  SELECT id, 0, kp_id, type, stem, stem_hash, options_json, answer, analysis,
         difficulty, source, use_count, last_used_at, quality_flag, confidence,
         created_by, 0, NULL, created_at
    FROM questions;
DROP TABLE questions;
ALTER TABLE questions_new RENAME TO questions;
CREATE INDEX ix_questions_bank ON questions(bank_id);
CREATE INDEX ix_questions_bank_use ON questions(bank_id, use_count);
CREATE INDEX ix_questions_kp ON questions(kp_id);

-- 5) 按学科创建默认题库（名称取字典标签，如"数学题库"），存量题按其知识点的学科归入
--    默认库上限 5000（存量可能远超新建库的 500）
INSERT INTO question_banks (name, subject_code, description, owner_id, mastery_threshold, bank_cap, status, created_at)
SELECT di.label || '题库', di.code, '系统自动创建：原有题目按学科归入', NULL, 3, 5000, 'active', datetime('now')
  FROM dict_items di
 WHERE di.type = 'subject'
   AND di.code IN (SELECT DISTINCT subject FROM knowledge_points)
   AND di.enabled = 1;

UPDATE questions SET bank_id = COALESCE(
  (SELECT qb.id FROM question_banks qb
    WHERE qb.subject_code = (SELECT kp.subject FROM knowledge_points kp WHERE kp.id = questions.kp_id)),
  0);

-- 6) 兜底：存在未归类（bank_id=0）题目时建"未归类题库"
INSERT INTO question_banks (name, subject_code, description, owner_id, mastery_threshold, bank_cap, status, created_at)
SELECT '未归类题库', 'general', '迁移兜底：无法确定学科的存量题', NULL, 0, 500, 'active', datetime('now')
 WHERE EXISTS (SELECT 1 FROM questions WHERE bank_id = 0);

UPDATE questions SET bank_id = (SELECT id FROM question_banks WHERE subject_code = 'general')
 WHERE bank_id = 0;
