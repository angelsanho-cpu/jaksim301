/* 작심삼공일 모바일 실기기 근접 테스트 — 로컬 서버
   - 저장소 파일을 그대로 서빙하되, 앱의 Supabase 주소만 같은 오리진의 /sb 로 바꾼다
     (WebKit 같은 '가로채기 없는' 브라우저도 진짜 HTTP로 서버와 대화하게 하려고)
   - /sb/rest/v1/rpc/<함수> 는 로컬 PostgreSQL의 같은 SQL 함수를 anon 역할로 실행
   - 폰트(Pretendard)는 로컬 사본으로 대체 (PRETENDARD_DIR)
   - 네트워크 지연·끊김 흉내: /__net?ms=600&down=1  (모든 /sb 요청에 지연·실패 적용)
   실행: NODE_PATH=<pg 모듈 경로> node tests/mobile/server.js <포트> <DB이름> */
const http = require('http'), fs = require('fs'), path = require('path'), zlib = require('zlib');
const { Pool } = require('pg');
const ROOT = path.resolve(__dirname, '..', '..');
const PORT = +process.argv[2] || 8770, DB = process.argv[3] || 'mob';
const PKG = process.env.PRETENDARD_DIR || '';
const pool = new Pool({ host: '/var/tmp/pgtest', port: 5499, user: 'postgres', database: DB });
const NET = { ms: 0, down: false, swbump: false };
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain', '.xml': 'application/xml' };
const stats = { rpc: 0, fail: 0 };

async function asAnon(sql, params, ip) {
  const c = await pool.connect();
  try {
    await c.query('begin'); await c.query('set local role anon');
    await c.query("select set_config('request.headers', $1, true)", [JSON.stringify({ 'x-forwarded-for': ip })]);
    const r = await c.query(sql, params); await c.query('commit'); return { ok: true, rows: r.rows };
  } catch (e) { await c.query('rollback').catch(() => {}); return { ok: false, err: e.message }; } finally { c.release(); }
}
function body(req) { return new Promise(r => { let d = ''; req.on('data', c => d += c); req.on('end', () => r(d)); }); }
const sleep = ms => new Promise(r => setTimeout(r, ms));

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const hdr = { 'access-control-allow-origin': '*', 'content-type': 'application/json', 'cache-control': 'no-store' };
  try {
    if (u.pathname === '/__net') { NET.ms = +(u.searchParams.get('ms') || 0); NET.down = u.searchParams.get('down') === '1'; res.writeHead(200, hdr); return res.end(JSON.stringify({ NET, stats })); }
    if (u.pathname === '/__swbump') { NET.swbump = u.searchParams.get('on') === '1'; res.writeHead(200, hdr); return res.end('{}'); }
    if (u.pathname.startsWith('/sb/')) {
      if (req.method === 'OPTIONS') { res.writeHead(200, { ...hdr, 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }); return res.end(); }
      if (NET.ms) await sleep(NET.ms);
      if (NET.down) { stats.fail++; req.socket.destroy(); return; }
      const ip = '10.9.' + (req.headers['x-test-dev'] || '0') + '.' + (1 + (req.socket.remotePort % 200));
      const m = u.pathname.match(/\/rest\/v1\/rpc\/(\w+)/);
      if (m && req.method === 'POST') {
        stats.rpc++;
        const b = JSON.parse((await body(req)) || '{}'); const keys = Object.keys(b);
        const sql = 'select public.' + m[1] + '(' + keys.map((k, i) => k + ' => $' + (i + 1) + (b[k] !== null && typeof b[k] === 'object' ? '::jsonb' : '')).join(', ') + ') as r';
        const r = await asAnon(sql, keys.map(k => b[k] !== null && typeof b[k] === 'object' ? JSON.stringify(b[k]) : b[k]), ip);
        if (!r.ok) {
          if (/does not exist/.test(r.err)) { res.writeHead(404, hdr); return res.end(JSON.stringify({ code: 'PGRST202', message: 'Could not find the function' })); }
          res.writeHead(400, hdr); return res.end(JSON.stringify({ message: r.err }));
        }
        res.writeHead(200, hdr); return res.end(JSON.stringify(r.rows[0].r));
      }
      const t = u.pathname.match(/\/rest\/v1\/(\w+)/);
      if (t && req.method === 'GET') {
        const id = (u.searchParams.get('id') || '').replace(/^eq\./, '');
        const r = await asAnon('select ops from public.' + t[1] + ' where id = $1', [id], ip);
        if (!r.ok) { res.writeHead(401, hdr); return res.end(JSON.stringify({ message: r.err })); }
        res.writeHead(200, hdr); return res.end(JSON.stringify(r.rows));
      }
      res.writeHead(401, hdr); return res.end(JSON.stringify({ message: 'permission denied' }));
    }
    if (u.pathname === '/__errcap.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end("window.__errs=[];addEventListener('error',function(e){__errs.push(String(e.message||e))});addEventListener('unhandledrejection',function(e){__errs.push('rej:'+String(e.reason&&e.reason.message||e.reason))});"); }
    if (u.pathname.startsWith('/__pkg/') && PKG) {
      const f = path.join(PKG, u.pathname.slice(7).replace('.min.css', '.css'));
      if (!f.startsWith(PKG) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' }); return res.end(fs.readFileSync(f));
    }
    let p = decodeURIComponent(u.pathname); if (p.endsWith('/')) p += 'index.html';
    const f = path.join(ROOT, p);
    if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404, { 'content-type': 'text/html' }); return res.end(fs.readFileSync(path.join(ROOT, '404.html'))); }
    let data = fs.readFileSync(f);
    const ext = path.extname(f);
    if (p === '/sw.js' && NET.swbump) data = Buffer.from(data.toString().replace(/(jaksim301-v[\w-]+)'/, "$1-next'"));
    if (p === '/app.js') data = Buffer.from(data.toString().replace("url: 'https://dvguhjohruxjlynysams.supabase.co'", "url: location.origin + '/sb'"));
    if (ext === '.html') {
      let s = data.toString().replace(/ upgrade-insecure-requests/, '');
      if (process.env.ERRCAP !== '0') s = s.replace('<head>', '<head><script src="/__errcap.js"></script>');
      if (PKG) s = s.replace(/https:\/\/cdn\.jsdelivr\.net\/gh\/orioncactus\/pretendard@[^/]+\/dist\/web\/variable\//g, '/__pkg/');
      data = Buffer.from(s);
    }
    /* GitHub Pages 처럼 글자 파일은 gzip 으로 보낸다 (실서비스와 같은 전송량) */
    const h = { 'content-type': TYPES[ext] || 'application/octet-stream', 'cache-control': 'no-cache' };
    if (/\.(js|css|html|json|webmanifest|svg|txt|xml)$/.test(ext) && /gzip/.test(req.headers['accept-encoding'] || '')) { data = zlib.gzipSync(data); h['content-encoding'] = 'gzip'; h.vary = 'Accept-Encoding'; }
    res.writeHead(200, h); res.end(data);
  } catch (e) { res.writeHead(500, hdr); res.end(JSON.stringify({ message: String(e) })); }
}).listen(PORT, () => console.log('mobile test server :' + PORT + ' db=' + DB));
