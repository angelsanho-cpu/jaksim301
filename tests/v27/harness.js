const { chromium } = require('playwright');
const { Pool } = require('pg');
const fs = require('fs'), path = require('path');
const PKG = process.env.PRETENDARD_DIR;
const BASE = process.env.BASE || 'http://localhost:8765/index.html';
const pool = new Pool({ host: '/var/tmp/pgtest', port: 5499, user: 'postgres', database: process.env.DB || 'e2e' });
async function asAnon(sql, params) {
  const c = await pool.connect();
  try { await c.query('begin'); await c.query('set local role anon');
    await c.query("select set_config('request.headers', $1, true)", [JSON.stringify({ 'x-forwarded-for': '10.0.0.' + (1 + Math.floor(Math.random()*200)) })]);
    const r = await c.query(sql, params); await c.query('commit'); return { ok: true, rows: r.rows };
  } catch (e) { await c.query('rollback'); return { ok: false, err: e.message }; } finally { c.release(); }
}
const stats = { rpc: 0, bytes: 0, byFn: {} };
async function wire(ctx, opts = {}) {
  if (PKG) await ctx.route(/cdn\.jsdelivr\.net\/gh\/orioncactus\/pretendard.*/, r => {
    const rel = r.request().url().split('/dist/web/variable/')[1].split('?')[0].replace('.min.css', '.css');
    const f = path.join(PKG, rel);
    r.fulfill({ status: 200, contentType: f.endsWith('.css') ? 'text/css' : 'font/woff2', body: fs.readFileSync(f), headers: { 'access-control-allow-origin': '*' } });
  });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await ctx.route(/supabase\.co/, async r => {
    const req = r.request(); const u = new URL(req.url());
    const hdr = { 'access-control-allow-origin': '*', 'content-type': 'application/json' };
    if (opts.offline && opts.offline()) return r.abort('internetdisconnected');
    if (opts.delay) await new Promise(z => setTimeout(z, opts.delay()));
    const m = u.pathname.match(/\/rest\/v1\/rpc\/(\w+)/);
    if (m) {
      const body = JSON.parse(req.postData() || '{}'); const keys = Object.keys(body);
      const sql = 'select public.' + m[1] + '(' + keys.map((k, i) => k + ' => $' + (i + 1) + (typeof body[k] === 'object' && body[k] !== null ? '::jsonb' : '')).join(', ') + ') as r';
      const res = await asAnon(sql, keys.map(k => typeof body[k] === 'object' && body[k] !== null ? JSON.stringify(body[k]) : body[k]));
      stats.rpc++; stats.byFn[m[1]] = (stats.byFn[m[1]] || 0) + 1;
      if (!res.ok) {
        if (/does not exist/.test(res.err)) return r.fulfill({ status: 404, headers: hdr, body: JSON.stringify({ code: 'PGRST202', message: 'Could not find the function' }) });
        return r.fulfill({ status: 400, headers: hdr, body: JSON.stringify({ message: res.err }) });
      }
      const out = JSON.stringify(res.rows[0].r); stats.bytes += out.length;
      return r.fulfill({ status: 200, headers: hdr, body: out });
    }
    const t = u.pathname.match(/\/rest\/v1\/(\w+)/);
    if (t && req.method() === 'GET') {
      const id = (u.searchParams.get('id') || '').replace(/^eq\./, '');
      const res = await asAnon('select ops from public.' + t[1] + ' where id = $1', [id]);
      if (!res.ok) return r.fulfill({ status: 401, headers: hdr, body: JSON.stringify({ message: res.err }) });
      return r.fulfill({ status: 200, headers: hdr, body: JSON.stringify(res.rows) });
    }
    return r.fulfill({ status: 401, headers: hdr, body: '{}' });
  });
}
async function device(b, name, opts = {}) {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: opts.dpr || 1, permissions: ['clipboard-read', 'clipboard-write'], locale: 'ko-KR', timezoneId: 'Asia/Seoul' });
  await wire(ctx, opts);
  const p = await ctx.newPage(); p.errs = [];
  p.on('pageerror', e => p.errs.push(name + ': ' + e.message));
  p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|net::/.test(m.text())) p.errs.push(name + ' console: ' + m.text()); });
  p.ctx = ctx; return p;
}
module.exports = { chromium, pool, asAnon, wire, device, BASE, stats };
