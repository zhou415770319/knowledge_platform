-- 0008_user_member: 会员标识（导出试卷题量档位用）
-- free = 普通用户（10/20 题）；member = 会员（10/20/50/100 题）
-- member_until 为 NULL 表示长期有效；过期后按普通用户处理
ALTER TABLE users ADD COLUMN member_level TEXT NOT NULL DEFAULT 'free';
ALTER TABLE users ADD COLUMN member_until TEXT;
CREATE INDEX IF NOT EXISTS idx_users_member ON users (member_level);
