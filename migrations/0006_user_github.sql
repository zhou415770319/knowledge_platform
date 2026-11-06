-- 0006: 模板市场改由 GitHub 仓库托管后，投稿者需要用「自己的 GitHub 身份」开 PR
-- 平台不再持有写权限 token（仅保留管理员合并 PR 用的运维 token）
-- token 以 AES-GCM 加密存储（密钥由 APP_SECRET 派生），明文不落库

ALTER TABLE users ADD COLUMN github_login TEXT;
ALTER TABLE users ADD COLUMN github_token_enc TEXT;
ALTER TABLE users ADD COLUMN github_avatar TEXT;
ALTER TABLE users ADD COLUMN github_bound_at TEXT;

CREATE INDEX IF NOT EXISTS idx_users_github_login ON users (github_login);
