// 仓位管理器 — Express 后端（Supabase 云端 + 用户认证）
const express = require('express');
const path = require('path');
const { createClient } = require('@supabase/supabase-js');
const { execSync } = require('child_process');

const app = express();
const PORT = process.env.DEPLOY_RUN_PORT || 5000;

// ===================== 环境变量加载 =====================
function loadEnv() {
  if (process.env.COZE_SUPABASE_URL) return; // 已有则跳过
  try {
    const pythonCode = `
import os, sys
try:
    from coze_workload_identity import Client
    client = Client()
    env_vars = client.get_project_env_vars()
    client.close()
    for env_var in env_vars:
        print(f"{env_var.key}={env_var.value}")
except Exception as e:
    print(f"# Error: {e}", file=sys.stderr)
`;
    const output = execSync('python3 -c ' + JSON.stringify(pythonCode), { encoding: 'utf-8', timeout: 10000 });
    for (const line of output.trim().split('\n')) {
      const match = line.match(/^([^=]+)=(.+)$/);
      if (match) process.env[match[1]] = match[2];
    }
  } catch (e) {
    // 静默失败，降级为本地存储
  }
}
loadEnv();

// ===================== Supabase 客户端 =====================
let _client = null;
let _adminClient = null;

function getClient() {
  if (!_client) {
    const url = process.env.COZE_SUPABASE_URL;
    const key = process.env.COZE_SUPABASE_ANON_KEY;
    if (url && key) _client = createClient(url, key);
  }
  return _client;
}

function getAdminClient() {
  if (!_adminClient) {
    const url = process.env.COZE_SUPABASE_URL;
    const serviceKey = process.env.COZE_SUPABASE_SERVICE_ROLE_KEY;
    const anonKey = process.env.COZE_SUPABASE_ANON_KEY;
    const key = serviceKey || anonKey;
    if (url && key) _adminClient = createClient(url, key);
  }
  return _adminClient;
}

// ===================== 中间件 =====================
app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname)));

// ===================== 认证辅助 =====================

/** 从请求头 x-session 获取 user_id，未登录返回 null */
async function getUserId(req) {
  const token = req.headers['x-session'];
  if (!token) return null;
  try {
    const adminClient = getAdminClient();
    const { data: { user }, error } = await adminClient.auth.getUser(token);
    if (error || !user) return null;
    return user.id;
  } catch (e) { return null; }
}

/** 获取当前用户的数据键：已登录用 user_id，未登录用 'anonymous' */
async function getDataKey(req) {
  const userId = await getUserId(req);
  return userId || 'anonymous';
}

// ===================== 认证 API =====================

// 获取 Supabase 配置（供前端 Auth SDK 初始化）
app.get('/api/supabase-config', (req, res) => {
  const url = process.env.COZE_SUPABASE_URL;
  const anonKey = process.env.COZE_SUPABASE_ANON_KEY;
  if (!url || !anonKey) return res.status(503).json({ success: false, error: 'Supabase 未配置' });
  res.json({ success: true, supabaseUrl: url, supabaseAnonKey: anonKey, appName: '仓位管理器' });
});

// 验证当前登录态
app.get('/api/auth/me', async (req, res) => {
  try {
    const userId = await getUserId(req);
    if (!userId) return res.json({ success: true, authenticated: false, user: null });
    // 获取用户邮箱
    const adminClient = getAdminClient();
    const { data: { user }, error } = await adminClient.auth.admin.getUserById(userId);
    if (error || !user) return res.json({ success: true, authenticated: false, user: null });
    res.json({ success: true, authenticated: true, user: { id: user.id, email: user.email } });
  } catch (e) {
    res.json({ success: true, authenticated: false, user: null });
  }
});

// ===================== 数据 API =====================

// 获取版本信息
app.get('/api/version', (req, res) => {
  res.json({
    success: true,
    version: '4.0.0',
    cloud_sync: true,
    sync_mode: 'user',
    auth_enabled: true,
    timestamp: Date.now(),
  });
});

// 获取仓位数据（按用户隔离）
app.get('/api/portfolio', async (req, res) => {
  try {
    const client = getClient();
    if (!client) return res.status(503).json({ success: false, error: 'Supabase 未配置' });

    const dataKey = await getDataKey(req);

    const { data, error } = await client
      .from('portfolio_snapshots')
      .select('data, updated_at')
      .eq('data_key', dataKey)
      .maybeSingle();

    if (error) {
      console.error('[API] 查询失败:', error.message);
      return res.status(500).json({ success: false, error: '查询失败: ' + error.message });
    }

    if (!data) {
      return res.json({ success: true, data: null, updated_at: null, data_key: dataKey });
    }

    res.json({ success: true, data: data.data, updated_at: data.updated_at, data_key: dataKey });
  } catch (e) {
    console.error('[API] GET /api/portfolio 异常:', e.message);
    res.status(500).json({ success: false, error: '服务器错误: ' + e.message });
  }
});

// 上传/更新仓位数据（upsert，按用户隔离）
app.post('/api/portfolio', async (req, res) => {
  try {
    const client = getClient();
    if (!client) return res.status(503).json({ success: false, error: 'Supabase 未配置' });

    const { data } = req.body;
    if (!data) return res.status(400).json({ success: false, error: '缺少 data' });

    const dataKey = await getDataKey(req);
    const userId = await getUserId(req);

    const { data: result, error } = await client
      .from('portfolio_snapshots')
      .upsert(
        {
          data_key: dataKey,
          user_id: userId || null,
          data: data,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id,data_key' }
      )
      .select('id, data_key, updated_at')
      .maybeSingle();

    if (error) {
      console.error('[API] upsert 失败:', error.message);
      return res.status(500).json({ success: false, error: '保存失败: ' + error.message });
    }

    res.json({ success: true, data: result });
  } catch (e) {
    console.error('[API] POST /api/portfolio 异常:', e.message);
    res.status(500).json({ success: false, error: '服务器错误: ' + e.message });
  }
});

// 获取数据更新时间（轻量查询，用于冲突检测）
app.get('/api/portfolio/meta', async (req, res) => {
  try {
    const client = getClient();
    if (!client) return res.status(503).json({ success: false, error: 'Supabase 未配置' });

    const dataKey = await getDataKey(req);

    const { data, error } = await client
      .from('portfolio_snapshots')
      .select('updated_at')
      .eq('data_key', dataKey)
      .maybeSingle();

    if (error) return res.status(500).json({ success: false, error: '查询失败' });
    res.json({ success: true, updated_at: data ? data.updated_at : null });
  } catch (e) {
    res.status(500).json({ success: false, error: '服务器错误: ' + e.message });
  }
});

// 删除仓位数据
app.delete('/api/portfolio', async (req, res) => {
  try {
    const client = getClient();
    if (!client) return res.status(503).json({ success: false, error: 'Supabase 未配置' });

    const dataKey = await getDataKey(req);

    const { error } = await client
      .from('portfolio_snapshots')
      .delete()
      .eq('data_key', dataKey);

    if (error) {
      console.error('[API] 删除失败:', error.message);
      return res.status(500).json({ success: false, error: '删除失败: ' + error.message });
    }

    res.json({ success: true });
  } catch (e) {
    console.error('[API] DELETE /api/portfolio 异常:', e.message);
    res.status(500).json({ success: false, error: '服务器错误: ' + e.message });
  }
});

// SPA 兜底：所有未匹配的路由返回 index.html
app.get('/{*splat}', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.listen(PORT, '0.0.0.0', () => {
  const supabaseReady = !!(process.env.COZE_SUPABASE_URL && process.env.COZE_SUPABASE_ANON_KEY);
  console.log(`[仓位管理器] 服务器已启动: http://0.0.0.0:${PORT}`);
  console.log(`[仓位管理器] 云端同步: ${supabaseReady ? '已启用 (Supabase · 用户模式)' : '未启用 (环境变量缺失)'}`);
  console.log(`[仓位管理器] 用户认证: 已启用`);
});
