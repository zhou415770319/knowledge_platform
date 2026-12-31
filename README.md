# 在线测试游戏生成平台

基于 Cloudflare 全家桶（Workers + Hono + D1 + R2 + KV + Static Assets）与 Vue 3 + Element Plus 的在线测试游戏生成平台：选择知识点 → 自动抽题（题库优先 + AI 补题）→ 生成免登录游玩的分享游戏（二维码）→ 服务端判分落库 → 排行榜 / 错题本 / 复习局。

## 技术栈

- **后端**：Cloudflare Workers + Hono；D1（数据）+ R2（模板包）+ KV（缓存/限流）
- **前端**：Vue 3 + Vite + Element Plus + Pinia；游戏模板为自包含 HTML，postMessage 协议 kp-game-v1 通信
- **安全**：JWT httpOnly Cookie；PBKDF2 密码；AES-256-GCM 密钥加密（页面仅回显掩码）；服务端判分（下发数据不含答案）；免登录通道 IP 限流（60 次/分钟，Cloudflare WAF 为第一道）

## 本地开发

```bash
pnpm install
pnpm db:migrate        # D1 迁移（0001 建表 + 0002 模板种子 + 0003 规则文案）
pnpm dev:worker        # Worker（http://127.0.0.1:8787）
pnpm dev:web           # 前端 dev server（另一终端，可选；生产走 Static Assets）
pnpm build:web         # 构建前端到 web/dist（构建前先停掉 wrangler dev，否则资产 watcher 失效）
pnpm typecheck         # 全仓类型检查
```

两种启动方式，按需要选一种：

**A. 单端口（默认，最省事）** —— 前后端同源，分享链接/二维码直接可用

```bash
pnpm build:web      # 首次或前端改动后执行（执行前先停掉 wrangler dev）
pnpm dev:worker     # 打开 http://127.0.0.1:8787
```

**B. 双端口（前端要热更新）** —— 终端 1 跑 Worker，终端 2 跑 Vite

```bash
pnpm dev:worker     # http://127.0.0.1:8787（API + 模板分发）
pnpm dev:web        # http://127.0.0.1:5173（HMR，/api 与 /t 已 proxy 到 8787）
```

⚠️ 常见坑：在 `wrangler dev` 运行中执行 `pnpm build:web` 会让 vite 清空 `web/dist`，wrangler 的资产 watcher 随之报 EPERM 失效，之后所有页面路由变 404（API 仍正常）。处理办法：杀掉 workerd 进程后重启 `pnpm dev:worker`。因此**先构建、后启动**，或改动前端时改用方式 B。

冒烟脚本（需先启动 dev worker 并完成数据导入）：

脚本登录使用环境变量 `ADMIN_PASSWORD`（用户名默认 `admin`，可用 `ADMIN_USER` 覆盖）。把密码写入 `.dev.vars`（已被 `.gitignore` 忽略）即可免每次输入，或临时注入：`ADMIN_PASSWORD=你的密码 node scripts/smoke-us1.mjs`。格式见 `.env.example`。

```bash
node scripts/smoke-us5.mjs   # 游玩闭环（判分/去重/配额）
node scripts/smoke-us6.mjs   # 历史/错题/复习生成
node scripts/smoke-us7.mjs   # 模板上传/审核/R2 路由
node scripts/smoke-us8.mjs   # 首页看板
node scripts/smoke-us9.mjs   # 限流/排行榜
node scripts/ui-smoke.mjs    # 全页面 CDP 渲染冒烟（需 Chrome）
node scripts/e2e-us5.mjs     # 浏览器全链路（生成→扫码→游玩→落库）
```

## 部署（公网域名）

> **生产地址**：https://knowledge.feiyumdm.cn （自定义域名，2026-11-05 上线）
> 部署命令：`npx wrangler deploy --config wrangler.deploy.jsonc`（R2 开通前用无 R2 的临时配置）

1. **资源清单**（已写入 `wrangler.jsonc`）：

   | 类型 | 名称 | 标识 | 绑定 |
   | --- | --- | --- | --- |
   | D1 | `knowledge_platform` | `ffa4e504-3f87-40de-b576-06af9caf655e` | `DB` |
   | KV | `knowledge` | 需在控制台复制 Namespace ID 填入 `wrangler.jsonc` 的 `kv_namespaces[0].id` | `CACHE` |
   | R2 | `kp-templates` | — | `BUCKET` |

   R2 桶若尚未创建，执行 `npx wrangler r2 bucket create kp-templates`。
2. **Secrets**：
   ```bash
   npx wrangler secret put APP_SECRET   # AES 密钥加密主密钥（32 字节以上随机串）
   npx wrangler secret put JWT_SECRET   # 会话签名密钥
   ```
3. **迁移与部署**：
   ```bash
   npx wrangler d1 migrations apply knowledge_platform --remote
   pnpm deploy          # = build:web + wrangler deploy
   ```
4. **域名**：Cloudflare Workers → Settings → Domains & Routes 绑定公网域名；`PUBLIC_BASE_URL`（vars）改为正式域名（二维码与分享链接基于请求 origin，此项为兜底）。
5. **WAF 限流（防刷第一道）**：安全性 → WAF → 速率限制规则：`http.request.uri.path contains "/api/play/"` → 同 IP 每分钟 60 次 → 阻止。
6. **备份**：定期执行 `./scripts/backup.sh`（D1 → R2 归档；Time Travel 30 天为兜底）。

## 首次初始化

1. 打开 `/login` → 「首次初始化」创建管理员；
2. 左侧菜单「AI 服务配置」新增供应商（密钥加密存储）并测试连通；
3. 「默认知识点」导入 congcong-school 数据（数学 1–6 年级默认提供，12 册 / 486 知识点 / 约 4400 题）；
4. 「知识点管理」可浏览五层树（学科→年级→册→单元→知识点）、投稿、审核。

## 页面速览

| 路由 | 说明 |
| --- | --- |
| `/dashboard` | 首页看板（统计/最近游戏/待办/快捷操作，模块独立加载） |
| `/knowledge` | 知识点树管理（懒加载/搜索/CRUD/批量删/导入） |
| `/games` `/games/create` | 我的游戏、三步生成向导 |
| `/s/:code` | 免登录游玩落地页（扫码进入） |
| `/history` `/wrongbook` `/leaderboard` | 游玩历史、错题集（复习局）、排行榜 |
| `/templates/market` `/templates/submit` | 模板市场、创作者 zip 上传 |
| `/admin/*` | AI 配置 / 全局字典 / 默认导入 / 投稿审核 / 模板审核 |
