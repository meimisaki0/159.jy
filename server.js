// 仓位管理器 — API 服务器
// 提供云端数据同步接口，基于 Supabase 数据库

const express = require('express');
const path = require('path');
const { getSupabaseClient } = require('./server/src/storage/database/supabase-client');

const app = express();
const PORT = process.env.DEPLOY_RUN_PORT || 5000;

// 中间件
app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname)));

// ============ API 路由 ============

// 保存/更新仓位数据（upsert）
app.post('/api/portfolio', async (req, res) => {
  try {
    const { device_id, data } = req.body;
    if (!device_id || !data) {
      return res.status(400).json({ error: '缺少 device_id 或 data' });
    }

    const client = getSupabaseClient();

    // 先查询该设备是否已有记录
    const { data: existing, error: queryErr } = await client
      .from('portfolio_data')
      .select('id, updated_at')
      .eq('device_id', device_id)
      .maybeSingle();

    if (queryErr) throw new Error(`查询失败: ${queryErr.message}`);

    if (existing) {
      // 更新已有记录
      const { error: updateErr } = await client
        .from('portfolio_data')
        .update({ data, updated_at: new Date().toISOString() })
        .eq('id', existing.id);
      if (updateErr) throw new Error(`更新失败: ${updateErr.message}`);
      res.json({ success: true, action: 'updated', id: existing.id });
    } else {
      // 插入新记录
      const { data: inserted, error: insertErr } = await client
        .from('portfolio_data')
        .insert({ device_id, data })
        .select('id')
        .single();
      if (insertErr) throw new Error(`插入失败: ${insertErr.message}`);
      res.json({ success: true, action: 'created', id: inserted.id });
    }
  } catch (err) {
    console.error('[API] POST /api/portfolio error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// 获取仓位数据
app.get('/api/portfolio/:device_id', async (req, res) => {
  try {
    const { device_id } = req.params;
    const client = getSupabaseClient();

    const { data, error } = await client
      .from('portfolio_data')
      .select('data, updated_at')
      .eq('device_id', device_id)
      .maybeSingle();

    if (error) throw new Error(`查询失败: ${error.message}`);
    res.json({ success: true, data: data?.data || null, updated_at: data?.updated_at || null });
  } catch (err) {
    console.error('[API] GET /api/portfolio error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// 获取应用版本信息（用于版本一致性检查）
app.get('/api/version', (req, res) => {
  res.json({
    success: true,
    version: require('./package.json').version || '1.0.0',
    timestamp: Date.now()
  });
});

// SPA 兜底：所有未匹配的路由返回 index.html
app.get('/{*splat}', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`[仓位管理器] 服务器已启动: http://0.0.0.0:${PORT}`);
});
