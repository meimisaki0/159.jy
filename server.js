// 仓位管理器 — 云端同步服务器
// 提供静态资源托管 + Supabase 云端数据库 API

const express = require('express');
const path = require('path');
const { execSync } = require('child_process');
const { createClient } = require('@supabase/supabase-js');

// 加载环境变量（从 coze_workload_identity 获取 Supabase 凭证）
function loadEnv() {
  if (process.env.COZE_SUPABASE_URL && process.env.COZE_SUPABASE_ANON_KEY) return;

  // 尝试 dotenv
  try {
    require('dotenv').config();
    if (process.env.COZE_SUPABASE_URL && process.env.COZE_SUPABASE_ANON_KEY) return;
  } catch { /* dotenv 不可用 */ }

  // 尝试 coze_workload_identity SDK（通过临时 Python 脚本）
  try {
    const fs = require('fs');
    const scriptPath = '/tmp/_coze_load_env.py';
    fs.writeFileSync(scriptPath, [
      'import os, sys',
      'try:',
      '    from coze_workload_identity import Client',
      '    client = Client()',
      '    env_vars = client.get_project_env_vars()',
      '    client.close()',
      '    for env_var in env_vars:',
      '        print(f"{env_var.key}={env_var.value}")',
      'except Exception as e:',
      '    print(f"# Error: {e}", file=sys.stderr)',
      '',
    ].join('\n'));

    const output = execSync(`python3 ${scriptPath}`, {
      encoding: 'utf-8',
      timeout: 10000,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const lines = output.trim().split('\n');
    for (const line of lines) {
      if (line.startsWith('#')) continue;
      const eqIndex = line.indexOf('=');
      if (eqIndex > 0) {
        const key = line.substring(0, eqIndex);
        let value = line.substring(eqIndex + 1);
        if ((value.startsWith("'") && value.endsWith("'")) ||
            (value.startsWith('"') && value.endsWith('"'))) {
          value = value.slice(1, -1);
        }
        if (!process.env[key]) {
          process.env[key] = value;
        }
      }
    }

    // 清理临时脚本
    try { fs.unlinkSync(scriptPath); } catch { /* ignore */ }
  } catch { /* 静默失败 */ }
}

// 启动时加载环境变量
loadEnv();

const app = express();
const PORT = process.env.DEPLOY_RUN_PORT || 5000;

// 中间件
app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname)));

// 初始化 Supabase 客户端
function getSupabaseClient() {
  const url = process.env.COZE_SUPABASE_URL;
  const anonKey = process.env.COZE_SUPABASE_ANON_KEY;
  const serviceRoleKey = process.env.COZE_SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !anonKey) {
    throw new Error('Supabase 环境变量未配置 (COZE_SUPABASE_URL / COZE_SUPABASE_ANON_KEY)');
  }

  const key = serviceRoleKey || anonKey;

  return createClient(url, key, {
    db: { timeout: 60000 },
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

// 懒加载 Supabase 客户端（首次请求时初始化）
let supabase = null;
function getClient() {
  if (!supabase) {
    supabase = getSupabaseClient();
  }
  return supabase;
}

// ===== API 路由 =====

// 获取应用版本信息
app.get('/api/version', (req, res) => {
  res.json({
    success: true,
    version: '2.0.0',
    cloud_sync: true,
    timestamp: Date.now(),
  });
});

// 上传/更新仓位数据（upsert）
app.post('/api/portfolio', async (req, res) => {
  try {
    const { device_id, data } = req.body;
    if (!device_id) {
      return res.status(400).json({ success: false, error: '缺少 device_id' });
    }
    if (!data) {
      return res.status(400).json({ success: false, error: '缺少 data' });
    }

    const client = getClient();

    // 使用 upsert：如果 device_id 已存在则更新，否则插入
    const { data: result, error } = await client
      .from('portfolio_snapshots')
      .upsert(
        {
          device_id: String(device_id),
          data: data,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'device_id' }
      )
      .select('id, device_id, updated_at')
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

// 获取仓位数据（按 device_id）
app.get('/api/portfolio/:device_id', async (req, res) => {
  try {
    const deviceId = req.params.device_id;
    if (!deviceId) {
      return res.status(400).json({ success: false, error: '缺少 device_id' });
    }

    const client = getClient();

    const { data, error } = await client
      .from('portfolio_snapshots')
      .select('data, updated_at')
      .eq('device_id', deviceId)
      .maybeSingle();

    if (error) {
      console.error('[API] 查询失败:', error.message);
      return res.status(500).json({ success: false, error: '查询失败: ' + error.message });
    }

    if (!data) {
      return res.json({ success: true, data: null });
    }

    res.json({ success: true, data: data.data, updated_at: data.updated_at });
  } catch (e) {
    console.error('[API] GET /api/portfolio 异常:', e.message);
    res.status(500).json({ success: false, error: '服务器错误: ' + e.message });
  }
});

// 获取所有设备列表（用于多设备同步查看）
app.get('/api/devices', async (req, res) => {
  try {
    const client = getClient();

    const { data, error } = await client
      .from('portfolio_snapshots')
      .select('device_id, updated_at, created_at')
      .order('updated_at', { ascending: false })
      .limit(50);

    if (error) {
      console.error('[API] 设备列表查询失败:', error.message);
      return res.status(500).json({ success: false, error: '查询失败: ' + error.message });
    }

    res.json({ success: true, devices: data || [] });
  } catch (e) {
    console.error('[API] GET /api/devices 异常:', e.message);
    res.status(500).json({ success: false, error: '服务器错误: ' + e.message });
  }
});

// 删除某设备数据
app.delete('/api/portfolio/:device_id', async (req, res) => {
  try {
    const deviceId = req.params.device_id;
    if (!deviceId) {
      return res.status(400).json({ success: false, error: '缺少 device_id' });
    }

    const client = getClient();

    const { error } = await client
      .from('portfolio_snapshots')
      .delete()
      .eq('device_id', deviceId);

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
  console.log(`[仓位管理器] 云端同步: ${supabaseReady ? '已启用 (Supabase)' : '未启用 (环境变量缺失)'}`);
});
