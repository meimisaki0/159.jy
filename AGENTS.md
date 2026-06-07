# 仓位管理器

## 项目概览
移动优先的仓位管理工具，支持短线/中线/长线三类持仓管理，含仓位公式明细、自动金额计算、占比饼图、时段标记。单HTML文件 + 用户认证 + 云端同步（Supabase）+ PWA离线支持，多设备数据实时同步。

## 技术栈
- **前端**: 原生 HTML + CSS + JavaScript + Supabase Auth SDK（CDN）
- **认证**: Supabase Auth（邮箱+密码登录/注册）
- **存储**: localStorage 本地缓存 + Supabase 云端数据库（双写，按用户隔离）
- **后端**: Node.js + Express（静态资源托管 + API 路由 + Auth 校验）
- **数据库**: Supabase PostgreSQL（portfolio_snapshots 表，含 user_id）
- **PWA**: manifest.json + Service Worker

## 文件结构
```
index.html       # 完整应用（结构+样式+逻辑+Auth模块+CloudSync模块，单文件）
server.js        # Express 后端（静态托管 + Supabase API + Auth校验）
package.json     # Node.js 依赖（express, @supabase/supabase-js）
manifest.json    # PWA 清单（安装到桌面/APK）
sw.js            # Service Worker（离线缓存）
icons/           # PWA 图标（192x192, 512x512）
AGENTS.md        # 项目说明
server/          # 后端 Supabase 客户端（TypeScript，构建后使用）
  src/storage/database/
    supabase-client.ts   # Supabase 初始化与客户端
src/storage/database/shared/
    schema.ts            # Drizzle ORM Schema（含 portfolio_snapshots）
```

## 核心功能
1. **仓位合计面板**: 短线/中线/长线仓位公式明细（如 5+1.25+1.25=7.5 / 10%），含进度条
2. **三大类持仓管理**: 名称、仓位%、金额、时段（星期+起止时间）
3. **子标的**: 每条标的可添加子类，仓位独立计算
4. **仓位上限校验**: 每类有独立上限，加减/输入时自动检查
5. **附加记录**: 不计入三大类，仅名称+金额+时段
6. **持仓汇总**: 仓位总计、金额总计、剩余可用
7. **占比饼图**: SVG 饼图展示短/中/长/空闲比例
8. **导入导出**: JSON 文件下载/上传，文本框导入
9. **用户认证**: 邮箱+密码登录/注册（Supabase Auth），数据按用户隔离
10. **云端同步**: Supabase 实时同步，多设备数据共享（按用户ID）
11. **PWA 安装**: 支持 Add to Home Screen，可封装 APK

## 用户认证架构
- **登录方式**: 邮箱+密码（Supabase Auth，自动确认，无需验证邮件）
- **前端 SDK**: Supabase JS Client（CDN），通过 /api/supabase-config 获取 URL+anonKey
- **会话传递**: 前端通过 `x-session` Header 传递 Supabase access_token
- **后端校验**: 服务端使用 service_role_key 调用 `supabase.auth.getUser(token)` 验证身份
- **数据隔离**: portfolio_snapshots 表按 user_id 隔离，未登录用户使用 "anonymous"
- **UI**: 登录/注册模态框，同步栏显示用户邮箱+登出按钮

## 云端同步架构
- **数据流**: 前端 saveState() → localStorage（即时）+ CloudSync.debouncedUpload()（2秒防抖）→ POST /api/portfolio（x-session header）→ Supabase upsert
- **初始化**: 页面加载 → AuthModule.init() → CloudSync.init() → GET /api/portfolio（x-session）→ 云端数据覆盖本地
- **用户绑定**: 登录用户使用 user_id 作为数据键，未登录使用 "anonymous"
- **降级策略**: 云端不可用时自动降级为本地存储，状态栏显示连接失败
- **手动同步**: 状态栏提供"手动同步"按钮，可随时强制上传
- **自动同步**: 页面获得焦点时（visibilitychange）自动拉取最新数据

## API 路由
- `GET  /api/version` — 版本信息（含 cloud_sync + auth 状态）
- `GET  /api/supabase-config` — 前端 Supabase SDK 配置（URL + anonKey）
- `GET  /api/auth/me` — 校验 x-session token，返回用户信息
- `POST /api/portfolio` — 上传/更新仓位数据（upsert by user_id+data_key）
- `GET  /api/portfolio` — 获取当前用户仓位数据
- `GET  /api/devices` — 列出所有已同步用户

## 数据库表 (portfolio_snapshots)
| 字段 | 类型 | 说明 |
|------|------|------|
| id | serial | 主键 |
| user_id | varchar(128) | 用户ID（Supabase Auth uid，未登录为 null） |
| data_key | varchar(64) | 数据键（默认 'shared'） |
| data | jsonb | 完整仓位状态 JSON |
| created_at | timestamptz | 创建时间 |
| updated_at | timestamptz | 最后更新时间 |

唯一约束: (user_id, data_key)
RLS 已启用，策略：允许所有访问（Allow all access）。

## 环境变量
- `COZE_SUPABASE_URL` — Supabase 项目 URL
- `COZE_SUPABASE_ANON_KEY` — Supabase 匿名密钥
- `COZE_SUPABASE_SERVICE_ROLE_KEY` — Supabase 服务端密钥（优先使用）
- `DEPLOY_RUN_PORT` — 服务端口（默认 5000）

## 移动端适配
- `viewport` meta 禁止缩放，适配触控
- `safe-area-inset-bottom` 适配刘海/底部安全区
- 4个响应式断点: ≤360px / ≤420px / 421-768px / >768px
- `.row-one` flex-wrap 允许换行，`.slot-group` 保证仓位槽位不拆散
- 所有输入框 `height: 36px` 触控友好
- 按钮按压缩放反馈 (`transform: scale(.96)`)

## 关键常量
- 默认短线上限: 10%
- 默认中线上限: 40%
- 默认长线上限: 50%
- 默认总可用金额: 100,000
- 默认仓位步长: 1
