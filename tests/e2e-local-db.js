const { chromium } = require('playwright');
const { Pool } = require('pg');
const fs = require('fs'), path = require('path');
/* 작심삼공일 v2.3 종단 테스트 — 로컬 PostgreSQL에 supabase/jaksim301_v23_secure.sql 을 올리고,
   앱의 Supabase 요청을 그 DB로 돌려서 부모·아이 두 기기 흐름을 끝까지 확인한다.
   준비:  PostgreSQL(소켓 /var/tmp/pgtest, 포트 5499)에 e2e DB 생성 →
          anon/authenticated 역할, jaksim301_rooms.sql → jaksim301_v23_secure.sql 순서로 실행
          npm i pg · python3 -m http.server 8765 (저장소 루트)
   실행:  PRETENDARD_DIR=<pretendard 패키지 dist/web/variable 경로> node tests/e2e-local-db.js  */
const S = process.env.TMPDIR || '/tmp';
const PKG = process.env.PRETENDARD_DIR || '';
const BASE = 'http://localhost:8765/index.html';
const pool = new Pool({ host: '/var/tmp/pgtest', port: 5499, user: 'postgres', database: 'e2e' });
let ok = 0, bad = 0;
const check = (cond, msg) => { if (cond) { ok++; console.log('  ✓', msg); } else { bad++; console.log('  ✗', msg); } };

async function asAnon(sql, params) {
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query("set local role anon");
    await c.query("select set_config('request.headers', $1, true)", [JSON.stringify({ 'x-forwarded-for': '10.0.0.1' })]);
    const r = await c.query(sql, params);
    await c.query('commit');
    return { ok: true, rows: r.rows };
  } catch (e) { await c.query('rollback'); return { ok: false, err: e.message }; } finally { c.release(); }
}
async function wire(ctx) {
  if (PKG) await ctx.route(/cdn\.jsdelivr\.net\/gh\/orioncactus\/pretendard.*/, r => {
    const rel = r.request().url().split('/dist/web/variable/')[1].split('?')[0].replace('.min.css', '.css');
    const f = path.join(PKG, rel);
    r.fulfill({ status: 200, contentType: f.endsWith('.css') ? 'text/css' : 'font/woff2', body: fs.readFileSync(f), headers: { 'access-control-allow-origin': '*' } });
  });
  await ctx.route(/supabase\.co/, async r => {
    const req = r.request(); const u = new URL(req.url());
    const hdr = { 'access-control-allow-origin': '*', 'content-type': 'application/json' };
    if (req.method() === 'OPTIONS') return r.fulfill({ status: 200, headers: { ...hdr, 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const m = u.pathname.match(/\/rest\/v1\/rpc\/(\w+)/);
    if (m) {
      const body = JSON.parse(req.postData() || '{}');
      const keys = Object.keys(body);
      const sql = 'select public.' + m[1] + '(' + keys.map((k, i) => k + ' => $' + (i + 1) + (typeof body[k] === 'object' ? '::jsonb' : '')).join(', ') + ') as r';
      const res = await asAnon(sql, keys.map(k => typeof body[k] === 'object' ? JSON.stringify(body[k]) : body[k]));
      if (!res.ok) {
        if (/does not exist/.test(res.err)) return r.fulfill({ status: 404, headers: hdr, body: JSON.stringify({ code: 'PGRST202', message: 'Could not find the function' }) });
        return r.fulfill({ status: 400, headers: hdr, body: JSON.stringify({ message: res.err }) });
      }
      return r.fulfill({ status: 200, headers: hdr, body: JSON.stringify(res.rows[0].r) });
    }
    const t = u.pathname.match(/\/rest\/v1\/(\w+)/);
    if (t && req.method() === 'GET') {
      const id = (u.searchParams.get('id') || '').replace(/^eq\./, '');
      const res = await asAnon('select ops from public.' + t[1] + ' where id = $1', [id]);
      if (!res.ok) return r.fulfill({ status: 401, headers: hdr, body: JSON.stringify({ message: res.err }) });
      return r.fulfill({ status: 200, headers: hdr, body: JSON.stringify(res.rows) });
    }
    return r.fulfill({ status: 401, headers: hdr, body: JSON.stringify({ message: 'permission denied' }) });
  });
}
async function device(b, name) {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, permissions: ['clipboard-read', 'clipboard-write'] });
  await wire(ctx);
  const p = await ctx.newPage();
  p.errs = [];
  p.on('pageerror', e => p.errs.push(name + ': ' + e.message));
  return p;
}
const shot = (p, n) => p.screenshot({ path: `${S}/jaksim-e2e-${n}.png` });
const text = p => p.innerText('body');

(async () => {
  const b = await chromium.launch();

  console.log('A. 부모가 계약서를 만들고 아이를 초대');
  const mom = await device(b, 'mom');
  await mom.goto(BASE + '?new=1&theme=photo', { waitUntil: 'networkidle' }); await mom.click('button[data-act="startday"][data-start="0"]').catch(() => {}); await mom.click('button[data-act="startday"][data-start="0"]').catch(() => {});
  await mom.click('button[data-act="create-nosig"]');
  await mom.waitForTimeout(400);
  check((await text(mom)).includes('보호자 동의에 체크'), '동의 없이 만들면 막힘');
  await mom.click('button[data-act="consent-toggle"]');
  await mom.fill('#nameChallenger', '서준'); await mom.fill('#nameSponsor', '아빠');
  await mom.click('button[data-act="create-nosig"]');
  await mom.waitForSelector('.link-box', { timeout: 5000 });
  const link = (await mom.innerText('.link-box')).trim();
  check(/role=challenger/.test(link) && /#k=[A-Za-z0-9_-]{30,}/.test(link), '아이에게 보낼 링크(도전자 + 초대 열쇠): ' + link.replace(/#k=.*/, '#k=…'));
  const room = new URL(link).searchParams.get('room');
  const dbRow = await pool.query('select c_token is not null and s_token is not null as tk, ops->0->\'v\'->>\'creator\' as creator, ops->0->\'v\'->\'consent\' is not null as consent from jaksim_room where id=$1', [room]);
  check(dbRow.rows[0] && dbRow.rows[0].tk && dbRow.rows[0].creator === 'sponsor' && dbRow.rows[0].consent, '서버 표에 토큰 2개 + 만든 사람=부모 + 동의 기록');
  await shot(mom, 'a1_created');
  await mom.click('button[data-act="enter-room"]');
  await mom.waitForTimeout(1500);
  check((await text(mom)).includes('아빠의 화면'), '부모는 응원자 화면으로 들어감');

  console.log('B. 아이가 링크로 들어와 사진 인증');
  const kid = await device(b, 'kid');
  await kid.goto(link.replace('https://angelsanho-cpu.github.io/jaksim301/', BASE), { waitUntil: 'networkidle' });
  await kid.waitForTimeout(1500);
  check(!(await kid.url()).includes('#k='), '주소창에서 초대 열쇠가 지워짐');
  check((await text(kid)).includes('서준의 화면'), '아이는 도전자 화면');
  await kid.click('button[data-act="check"]');
  await kid.waitForTimeout(300);
  const cap = await kid.getAttribute('#photoInput', 'capture');
  check(cap === 'environment', '카메라로만 찍기(capture=environment)');
  const img = path.join(__dirname, '..', 'demo', 'sample-3.jpg');
  await kid.setInputFiles('#photoInput', img);
  await kid.waitForTimeout(800);
  await kid.fill('#memoInput', '책 20분 완료');
  await kid.click('#submitCheck');
  await kid.waitForTimeout(1500);
  const r1 = await pool.query("select (select count(*) from jsonb_array_elements(ops) e where e->>'k'='check' and e->>'r'='challenger') as checks from jaksim_room where id=$1", [room]);
  check(Number(r1.rows[0].checks) === 1, '서버에 인증 1건(작성자=도전자)');
  const ph = await pool.query("select count(*) from jaksim_room where id like $1", [room + '~p~%']);
  check(Number(ph.rows[0].count) === 1, '사진 행 1개 저장');
  await shot(kid, 'b1_kid_done');

  console.log('C. 아이가 응원자 화면으로 바꿔 보상 도장을 찍으려 하면');
  await kid.goto(BASE + '?room=' + room + '&role=sponsor&theme=photo&tab=settle', { waitUntil: 'networkidle' });
  await kid.waitForTimeout(1200);
  check((await text(kid)).includes('미리보기'), '상대 화면은 미리보기로 표시');
  const forged = await kid.evaluate(async (room) => {
    const t = JSON.parse(localStorage.getItem('jaksim301:tk:' + room));
    const r = await fetch('https://dvguhjohruxjlynysams.supabase.co/rest/v1/rpc/jaksim_push', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_room: room, p_token: t.challenger, p_ops: [{ id: 'hack1', k: 'reward' }, { id: 'hack2', k: 'config', v: { perDay: 999999 } }, { id: 'hack3', k: 'reset' }] }) });
    return r.json();
  }, room);
  check(forged.added === 0 && forged.dropped === 3, '아이 열쇠로 보낸 보상·계약변경·초기화는 서버가 거절 (dropped=3)');
  const kidKeys = await kid.evaluate(r => Object.keys(JSON.parse(localStorage.getItem('jaksim301:tk:' + r))), room);
  check(!kidKeys.includes('sponsor'), '아이 기기에는 부모 열쇠가 없음');
  const delKid = await kid.evaluate(async (room) => {
    const t = JSON.parse(localStorage.getItem('jaksim301:tk:' + room));
    const r = await fetch('https://dvguhjohruxjlynysams.supabase.co/rest/v1/rpc/jaksim_delete_room', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ p_room: room, p_token: t.challenger }) });
    return r.json();
  }, room);
  check(delKid.ok === false, '아이 열쇠로 방 삭제 불가');

  console.log('D. 부모 화면에 인증이 보이고, 부모만 기록 삭제 메뉴');
  await mom.reload({ waitUntil: 'networkidle' }); await mom.waitForTimeout(1500);
  check((await text(mom)).includes('오늘 인증 완료'), '부모 화면에 오늘 인증 완료');
  await mom.click('button[data-act="tab"][data-tab="contract"]'); await mom.waitForTimeout(300);
  check((await mom.$('button[data-act="reset-room"]')) !== null, '부모 계약서 탭에 기록 삭제 메뉴');
  await shot(mom, 'd1_mom_contract');
  await kid.goto(BASE + '?room=' + room + '&theme=photo&tab=contract', { waitUntil: 'networkidle' }); await kid.waitForTimeout(1200);
  check((await kid.$('button[data-act="reset-room"]')) === null, '아이 계약서 탭에는 삭제 메뉴 없음');

  console.log('E. 이벤트 60개 한꺼번에 — 40개씩 나눠 보냄');
  const pushed = await kid.evaluate(async () => {
    const J = window.__jaksim; const ops = [];
    /* v2.7 서버는 '오늘 ±1일' 날짜만 받으므로 날짜 없는 찌르기 60개로 나눠 보내기를 확인 */
    for (let i = 0; i < 60; i++) ops.push({ id: 'bulk-' + i, t: Date.now() + i, k: 'nudge', from: 'challenger', note: 'n' + i });
    J.Sync.sendMany(ops); await new Promise(r => setTimeout(r, 2500)); return J.Sync.known.size;
  });
  const r2 = await pool.query("select jsonb_array_length(ops) n from jaksim_room where id=$1", [room]);
  check(Number(r2.rows[0].n) >= 62, '서버에 60개 모두 저장 (현재 ' + r2.rows[0].n + '개)');

  console.log('F. 아이가 먼저 만든 계약 — 부모 동의 전에는 사진 없이');
  const kid2 = await device(b, 'kid2');
  await kid2.goto(BASE + '?new=1&theme=receipt', { waitUntil: 'networkidle' }); await kid2.click('button[data-act="startday"][data-start="0"]').catch(() => {}); await kid2.click('button[data-act="startday"][data-start="0"]').catch(() => {});
  await kid2.click('button[data-act="creator"][data-who="challenger"]');
  await kid2.fill('#letterInput', "30일 뒤의 나야, 매일 조금씩 해낸 게 자랑스러워. 처음 시작할 때는 귀찮아서 그만두고 싶을 것 같았는데 엄마랑 같이 정한 약속이라 끝까지 해 보기로 했어. 힘든 날엔 조금만 해도 괜찮다고 나에게 말해 줄게. 이 편지를 읽을 때 나는 어떤 사람이 되어 있을까? 다 끝나면 받은 돈으로 서점에 가서 읽고 싶던 책을 살 거야. 포기하고 싶어지는 날에는 오늘 쓴 이 마음을 꼭 기억하자. 할 수 있어!"); // v3.4 : 편지 200자 필수
  await kid2.dispatchEvent('#letterInput', 'input');
  await kid2.click('button[data-act="consent-toggle"]');  // v3.7 보호자 확인
  await kid2.click('button[data-act="create-nosig"]');
  await kid2.waitForSelector('.link-box');
  const link2 = (await kid2.innerText('.link-box')).trim();
  check(/role=sponsor/.test(link2), '아이가 만들면 부모에게 보낼 링크(응원자)');
  await kid2.click('button[data-act="enter-room"]'); await kid2.waitForTimeout(1500);
  await kid2.click('button[data-act="check"]'); await kid2.waitForTimeout(300);
  check((await kid2.$('#photoInput')) === null && (await text(kid2)).includes('보호자 동의 전'), '동의 전: 사진 칸 없음');
  await shot(kid2, 'f1_kid_noconsent');
  const dad = await device(b, 'dad');
  await dad.goto(link2.replace('https://angelsanho-cpu.github.io/jaksim301/', BASE), { waitUntil: 'networkidle' }); await dad.waitForTimeout(1500);
  check((await text(dad)).includes('동의하고 시작하기'), '부모 화면에 동의 카드');
  await shot(dad, 'f2_dad_consent');
  await dad.click('button[data-act="consent"]'); await dad.waitForTimeout(1500);
  await kid2.reload({ waitUntil: 'networkidle' }); await kid2.waitForTimeout(2000);
  await kid2.click('button[data-act="check"]'); await kid2.waitForTimeout(300);
  check((await kid2.$('#photoInput')) !== null, '동의 후: 사진 인증 열림');

  console.log('G. 예전 표의 방 되찾기');
  const old = await device(b, 'old');
  await old.goto(BASE, { waitUntil: 'networkidle' });
  await old.evaluate(() => {
    localStorage.setItem('jaksim301:tk:legacy1', JSON.stringify({ challenger: 'L'.repeat(32), sponsor: 'M'.repeat(32), own: 'challenger' }));
    /* 만든 기기에는 계약서(config)가 기기 저장소에 남아 있다 — v2.4 되찾기는 그 createdAt 을 같이 보낸다 */
    localStorage.setItem('jaksim301:ops:legacy1', JSON.stringify([{ id: 'cfg-legacy1', t: 1, k: 'config', v: { preset: 'parent', goal: '예전 방', perDay: 5000, passDays: 27, verify: 'check', start: '2026-11-30', createdAt: 1764400000000, names: { challenger: '하늘', sponsor: '아빠' } } }]));
  });
  await old.goto(BASE + '?room=legacy1&role=challenger', { waitUntil: 'networkidle' }); await old.waitForTimeout(2000);
  check((await text(old)).includes('예전 방'), '만든 기기에서 열면 되찾아서 보임');
  const stranger = await device(b, 'stranger');
  await stranger.goto(BASE + '?room=legacy1&role=challenger#k=' + 'Z'.repeat(32), { waitUntil: 'networkidle' }); await stranger.waitForTimeout(1500);
  const st2 = await text(stranger);
  check(!st2.includes('예전 방'), '다른 열쇠로는 열 수 없음');
  const claimNoCreated = await asAnon("select public.jaksim_claim(p_room => 'legacy2', p_c => $1, p_s => $2) as r", ['X'.repeat(32), 'Y'.repeat(32)]);
  check(claimNoCreated.ok && claimNoCreated.rows[0].r.ok === false, 'createdAt 없이 되찾기 시도 → 거절');

  console.log('H. 데모 방은 서버에 쓰지 않음');
  const demo = await device(b, 'demo');
  let wrote = false;
  demo.on('request', q => { if (/rpc\/jaksim_push|jaksim301_rooms/.test(q.url()) && q.method() !== 'GET') wrote = true; });
  await demo.goto(BASE + '?room=demo301&theme=photo', { waitUntil: 'networkidle' }); await demo.waitForTimeout(1200);
  await demo.click('button[data-act="skip"]').catch(() => {}); await demo.waitForTimeout(800);
  check(!wrote, '데모에서 건너뛰기를 눌러도 서버 쓰기 없음');

  const errs = [mom, kid, kid2, dad, old, stranger, demo].flatMap(p => p.errs);
  check(errs.length === 0, '페이지 스크립트 오류 없음' + (errs.length ? ' → ' + errs.join(' | ') : ''));
  const stat = await pool.query('select ev, sum(n)::int n from jaksim_stat group by ev order by ev');
  console.log('익명 통계:', stat.rows.map(r => r.ev + '=' + r.n).join(', '));
  console.log(`\n결과: ${ok}개 통과, ${bad}개 실패`);
  await b.close(); await pool.end();
  process.exit(bad ? 1 : 0);
})();
