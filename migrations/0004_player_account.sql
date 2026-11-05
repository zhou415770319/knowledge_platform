-- 0004: 玩家身份
-- 免登录仍可游玩（device_id 维度），登录后成绩额外关联到用户账号，
-- 昵称以账号显示名为准（服务端写入，不信任客户端）。
ALTER TABLE game_attempts ADD COLUMN user_id INTEGER;
CREATE INDEX IF NOT EXISTS ix_attempts_user ON game_attempts(user_id);
