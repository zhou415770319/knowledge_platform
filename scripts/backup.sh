#!/usr/bin/env bash
# 数据备份（T081）：D1 导出到 R2 归档
# 用法：CLOUDFLARE_API_TOKEN=xxx CLOUDFLARE_ACCOUNT_ID=yyy ./scripts/backup.sh
# 说明：D1 自带 Time Travel（30 天内可回滚任意时点）作为兜底；本脚本做异地归档。
set -euo pipefail

DB_NAME="knowledge-platform"
BUCKET="kp-templates"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT="/tmp/${DB_NAME}-${STAMP}.sql"

echo "[backup] exporting D1 → ${OUT}"
npx wrangler d1 export "${DB_NAME}" --remote --output="${OUT}"

echo "[backup] uploading to R2: backups/${STAMP}.sql"
npx wrangler r2 object put "${BUCKET}/backups/${STAMP}.sql" --file="${OUT}" --remote

echo "[backup] cleaning local tmp"
rm -f "${OUT}"
echo "[backup] done: backups/${STAMP}.sql"
