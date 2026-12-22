import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const PORT = Number(process.env.PORT || 3000);
const ADMIN_TOKEN = process.env.ADMIN_TOKEN;

fs.mkdirSync(DATA_DIR, { recursive: true });

const defaultDb = {
  settings: {
    downloads: 0,
    today: 0,
    visits: 0,
    uv: 0,
    notice: '系统运行正常，数据已实时同步',
    description: '前端提交诉求后，后端可立即接收；后端下发的指令结果与展示数据会同步到前端。',
    updatedAt: new Date().toISOString(),
    hours: Array(24).fill(0),
    regions: [
      { name: '美国', value: 0 },
      { name: '巴西', value: 0 },
      { name: '越南', value: 0 },
      { name: '老挝', value: 0 },
      { name: '其他', value: 0 }
    ]
  },
  requests: [],
  logs: []
};

function readDb() {
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      settings: { ...defaultDb.settings, ...(parsed.settings || {}) },
      requests: Array.isArray(parsed.requests) ? parsed.requests : [],
      logs: Array.isArray(parsed.logs) ? parsed.logs : []
    };
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    fs.writeFileSync(DB_FILE, JSON.stringify(defaultDb, null, 2));
    return structuredClone(defaultDb);
  }
}

function writeDb(db) {
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_FILE);
}

function now() {
  return new Date().toISOString();
}

function publicRequest(r) {
  return {
    id: r.id,
    title: r.title,
    detail: r.detail,
    type: r.type,
    priority: r.priority,
    owner: r.owner,
    status: r.status,
    progress: r.progress,
    result: r.result,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt
  };
}

function requireAdmin(req, res, next) {
  const token = req.get('x-admin-token');
  if (!ADMIN_TOKEN || token !== ADMIN_TOKEN) {
    return res.status(401).json({ ok: false, error: '管理令牌无效' });
  }
  next();
}

function addLog(db, action) {
  db.logs.unshift({ id: crypto.randomUUID(), action, time: now() });
  db.logs = db.logs.slice(0, 100);
}

const app = express();
app.get('/', (_req, res) => res.redirect(302, '/client'));
app.use('/api', (_req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});

// A browser owns only requests created with its opaque session cookie.
// Legacy records without a session remain visible to administrators only.
function session(req, res) {
  const match = (req.headers.cookie || '').match(/(?:^|;\s*)__Host-tasklink=([a-f0-9]{64})(?:;|$)/);
  const key = match?.[1] || crypto.randomBytes(32).toString('hex');
  if (!match) res.cookie('__Host-tasklink', key, {
    secure: true, httpOnly: true, sameSite: 'lax', path: '/', maxAge: 30 * 86400000
  });
  return crypto.createHash('sha256').update(key).digest('hex');
}
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, time: now() });
});

app.get('/api/state', (req, res) => {
  const sessionId = session(req, res);
  const db = readDb();
  res.json({
    ok: true,
    settings: db.settings,
    requests: db.requests.filter(r => r.sessionId === sessionId).map(publicRequest)
  });
});

app.post('/api/requests', (req, res) => {
  const { title, detail, type = '其他', priority = '普通', owner = '前端用户' } = req.body || {};
  if (typeof title !== 'string' || typeof detail !== 'string' || !title.trim() || !detail.trim()) {
    return res.status(400).json({ ok: false, error: '标题和详细内容不能为空' });
  }
  const db = readDb();
  const item = {
    sessionId: session(req, res),
    id: 'R' + Date.now().toString(36).toUpperCase() + crypto.randomBytes(3).toString('hex').toUpperCase(),
    title: title.trim(),
    detail: detail.trim(),
    type: String(type).slice(0, 30),
    priority: String(priority).slice(0, 20),
    owner: String(owner).slice(0, 50),
    status: 'pending',
    progress: 0,
    result: '',
    createdAt: now(),
    updatedAt: now()
  };
  db.requests.unshift(item);
  addLog(db, `前端提交诉求：${item.title}`);
  writeDb(db);
  res.json({ ok: true, request: publicRequest(item) });
});

app.get('/api/admin/state', requireAdmin, (_req, res) => {
  const db = readDb();
  res.json({ ok: true, settings: db.settings, requests: db.requests.map(({sessionId, ...record}) => record), logs: db.logs });
});

app.delete('/api/admin/requests/:id', requireAdmin, (req, res) => {
  const db = readDb();
  const before = db.requests.length;
  db.requests = db.requests.filter(x => x.id !== req.params.id);
  if (db.requests.length === before) return res.status(404).json({ ok: false, error: '诉求不存在' });
  addLog(db, `后端删除诉求：${req.params.id}`);
  writeDb(db);
  res.json({ ok: true });
});

app.patch('/api/admin/requests/:id', requireAdmin, (req, res) => {
  const { action, result, progress } = req.body || {};
  const db = readDb();
  const item = db.requests.find(x => x.id === req.params.id);
  if (!item) return res.status(404).json({ ok: false, error: '诉求不存在' });

  const allowed = {
    approve: { status: 'approved', defaultProgress: 10 },
    progress: { status: 'running' },
    complete: { status: 'done', defaultProgress: 100 },
    reject: { status: 'rejected' },
    reopen: { status: 'pending', defaultProgress: 0 }
  };
  if (!allowed[action]) return res.status(400).json({ ok: false, error: '未知操作' });

  item.status = allowed[action].status;
  if (action === 'progress') {
    const p = Number(progress);
    if (!Number.isFinite(p) || p < 0 || p > 100) return res.status(400).json({ ok: false, error: '进度必须为 0-100' });
    item.progress = Math.round(p);
  } else if (allowed[action].defaultProgress !== undefined) {
    item.progress = allowed[action].defaultProgress;
  }
  if (result !== undefined) item.result = String(result).slice(0, 5000);
  item.updatedAt = now();
  addLog(db, `后端${action}诉求：${item.title}`);
  writeDb(db);
  res.json({ ok: true, request: publicRequest(item) });
});

app.patch('/api/admin/settings', requireAdmin, (req, res) => {
  const db = readDb();
  const s = req.body || {};
  const num = v => Number(v);
  const updates = {
    downloads: Math.max(0, Math.floor(num(s.downloads) || 0)),
    today: Math.max(0, Math.floor(num(s.today) || 0)),
    visits: Math.max(0, Math.floor(num(s.visits) || 0)),
    uv: Math.max(0, Math.floor(num(s.uv) || 0)),
    notice: String(s.notice || '').slice(0, 200),
    description: String(s.description || '').slice(0, 2000),
    updatedAt: now()
  };
  if (Array.isArray(s.hours) && s.hours.length === 24 && s.hours.every(v => Number.isFinite(num(v)) && num(v) >= 0)) {
    updates.hours = s.hours.map(v => Math.round(num(v)));
  }
  if (Array.isArray(s.regions) && s.regions.every(r => r?.name && Number.isFinite(num(r.value)) && num(r.value) >= 0)) {
    updates.regions = s.regions.map(r => ({ name: String(r.name).slice(0, 30), value: Math.round(num(r.value)) }));
  }
  Object.assign(db.settings, updates);
  addLog(db, `后端更新展示数据：下载 ${db.settings.downloads} / 访问 ${db.settings.visits}`);
  writeDb(db);
  res.json({ ok: true, settings: db.settings });
});

app.get('/client', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'client.html')));
app.get('/admin', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));

app.listen(PORT, () => {
  console.log(`TaskLink server running on http://0.0.0.0:${PORT}`);
  console.log(`Frontend: /client | Admin: /admin`);
});
