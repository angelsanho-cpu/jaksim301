/* 작심삼공일 v3.5 — 서버 웹 푸시 함수 실제 실행 테스트 (VAPID_PRIVATE_JWK 폴백)
   실제 Edge Function(supabase/functions/jaksim-push/index.ts)을 Deno 로 띄우고
   · PostgREST 대신 : 로컬 Postgres 에 v3.4 SQL 을 적용한 DB 를 psql 로 부르는 작은 서버
   · 푸시 서비스 대신 : 자체 서명 HTTPS 서버 (받은 알림을 브라우저 키로 직접 복호화)
   를 붙여서 '크론 호출 → 알림 판단 → 암호화 발송 → 결과 기록'을 처음부터 끝까지 확인한다.
   실행 : node tests/v34/push_e2e.js <deno 경로> <web-push node_modules> <psql 접속 문자열 앞부분> <db> */
const { execFileSync, spawn } = require('child_process');
const https = require('https'), http = require('http'), crypto = require('crypto'), fs = require('fs'), os = require('os'), path = require('path');
const [DENO, WPMOD, PGHOST, DB] = process.argv.slice(2);
const webpush = require(path.join(WPMOD, 'web-push'));
let fails = 0;
const check = (n, ok, info) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok || info === undefined ? '' : ' — ' + JSON.stringify(info))); if (!ok) fails++; };
const b64u = (b) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const psql = (sql) => execFileSync('psql', ['-h', PGHOST, '-p', '5499', '-U', 'postgres', '-d', DB, '-At', '-v', 'ON_ERROR_STOP=1', '-c', sql], { encoding: 'utf8' }).trim();
function hkdf(salt, ikm, info, len) {
  const prk = crypto.createHmac('sha256', salt).update(ikm).digest();
  return crypto.createHmac('sha256', prk).update(Buffer.concat([info, Buffer.from([1])])).digest().subarray(0, len);
}
function decrypt(body, ua, auth) {
  const salt = body.subarray(0, 16), idlen = body[20], asPub = body.subarray(21, 21 + idlen), ct = body.subarray(21 + idlen);
  const ikm = hkdf(auth, ua.computeSecret(asPub), Buffer.concat([Buffer.from('WebPush: info\0'), ua.getPublicKey(), asPub]), 32);
  const d = crypto.createDecipheriv('aes-128-gcm', hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16), hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12));
  d.setAuthTag(ct.subarray(ct.length - 16));
  const p = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
  let e = p.length - 1; while (e > 0 && p[e] === 0) e--;
  return p.subarray(0, e).toString('utf8');
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jpush-'));
  // v3.5 : 자체 서명 인증서를 'CA + 서버 인증서'로 나눠 만든다 (Deno 2는 CA:TRUE 를 서버 인증서로 거절)
  fs.writeFileSync(tmp + '/ext.cnf', 'subjectAltName=IP:127.0.0.1\nbasicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', tmp + '/ca.key', '-out', tmp + '/ca.pem', '-days', '1', '-subj', '/CN=Jaksim Test CA', '-addext', 'basicConstraints=critical,CA:TRUE'], { stdio: 'ignore' });
  execFileSync('openssl', ['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', tmp + '/k.pem', '-out', tmp + '/c.csr', '-subj', '/CN=127.0.0.1'], { stdio: 'ignore' });
  execFileSync('openssl', ['x509', '-req', '-in', tmp + '/c.csr', '-CA', tmp + '/ca.pem', '-CAkey', tmp + '/ca.key', '-CAcreateserial', '-out', tmp + '/c.pem', '-days', '1', '-extfile', tmp + '/ext.cnf'], { stdio: 'ignore' });

  // 1) 가짜 푸시 서비스
  const got = [];
  const push = https.createServer({ key: fs.readFileSync(tmp + '/k.pem'), cert: fs.readFileSync(tmp + '/c.pem') }, (q, r) => {
    const ch = []; q.on('data', (c) => ch.push(c)); q.on('end', () => {
      got.push({ path: q.url, headers: q.headers, body: Buffer.concat(ch) });
      r.writeHead(q.url.endsWith('/gone') ? 410 : 201); r.end();
    });
  }).listen(0, '127.0.0.1');
  await new Promise((ok) => push.on('listening', ok));
  const PP = push.address().port;

  // 2) 가짜 PostgREST (서비스 키 확인 + psql 로 실제 함수 호출)
  const SVC = 'svc_' + crypto.randomBytes(12).toString('hex');
  let rpcCalls = [];
  const rest = http.createServer((q, r) => {
    const ch = []; q.on('data', (c) => ch.push(c)); q.on('end', () => {
      const name = (/\/rest\/v1\/rpc\/([a-z_]+)$/.exec(q.url) || [])[1];
      if (q.headers.apikey !== SVC || q.headers.authorization !== 'Bearer ' + SVC) { r.writeHead(401); r.end('{}'); return; }
      const b = JSON.parse(Buffer.concat(ch).toString() || '{}');
      rpcCalls.push(name);
      let out;
      try {
        // 가짜 푸시 서버 주소는 구독 검사(알려진 푸시 서비스만)를 통과하지 못하므로 시험용으로 표에 직접 넣었다 — 함수에는 그대로 전달
        if (name === 'jaksim_push_due') out = psql(`select coalesce(json_agg(t), '[]') from public.jaksim_push_due('${String(b.p_now).replace(/'/g, '')}'::timestamptz) t`);
        else if (name === 'jaksim_push_report') out = psql(`select public.jaksim_push_report($$${JSON.stringify(b.p_res)}$$::jsonb, $$${b.p_version}$$, $$${b.p_vapid}$$)`);
        else { r.writeHead(404); r.end('{}'); return; }
      } catch (e) { r.writeHead(500); r.end(String(e.message)); return; }
      r.writeHead(200, { 'content-type': 'application/json' }); r.end(out);
    });
  }).listen(0, '127.0.0.1');
  await new Promise((ok) => rest.on('listening', ok));
  const RP = rest.address().port;

  // 3) DB 준비 : 오늘 아직 인증 안 한 방 + 아이 구독(성공) + 부모 구독(구독 끝 410)
  const ua1 = crypto.createECDH('prime256v1'); ua1.generateKeys(); const au1 = crypto.randomBytes(16);
  const ua2 = crypto.createECDH('prime256v1'); ua2.generateKeys(); const au2 = crypto.randomBytes(16);
  psql(`delete from public.jaksim_room where id like 'zpe%'; delete from public.jaksim_push_meta;`);
  psql(`insert into public.jaksim_room (id, c_token, s_token, ops) values ('zpe0room1', 'C_tok_pe_000000000000000000001', 'S_tok_pe_000000000000000000001',
        jsonb_build_array(jsonb_build_object('id','cfg','k','config','t',1,'v',jsonb_build_object('goal','줄넘기','start',to_char((now() at time zone 'Asia/Seoul')::date - 3,'YYYY-MM-DD'),'names',jsonb_build_object('challenger','지우')))))`);
  psql(`insert into public.jaksim_push_sub (room, role, endpoint, p256dh, auth, prefs) values
        ('zpe0room1','challenger','https://127.0.0.1:${PP}/push/ok','${b64u(ua1.getPublicKey())}','${b64u(au1)}','{"time":"00:00","late":false,"hide":true}'),
        ('zpe0room1','sponsor','https://127.0.0.1:${PP}/push/gone','${b64u(ua2.getPublicKey())}','${b64u(au2)}','{"time":"00:00","freq":"daily","quiet":false,"hide":false}')`);

  // 4) 함수 실행
  const vk = webpush.generateVAPIDKeys();
  const CRON = crypto.randomBytes(24).toString('hex');
  const FP = 8000;                                    /* Deno.serve 기본 포트 (함수 코드를 바꾸지 않고 그대로 띄운다) */
  const env = Object.assign({}, process.env, {
    SUPABASE_URL: 'http://127.0.0.1:' + RP, SUPABASE_SERVICE_ROLE_KEY: SVC,
    VAPID_PUBLIC_KEY: vk.publicKey, VAPID_PRIVATE_JWK: JSON.stringify({ kty: 'EC', crv: 'P-256', x: vk.publicKey, y: '-', d: vk.privateKey }), VAPID_SUBJECT: 'mailto:ops@example.invalid',
    JAKSIM_CRON_SECRET: CRON, DENO_CERT: tmp + '/ca.pem', NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost', DENO_NO_UPDATE_CHECK: '1'
  });
  const fn = spawn(DENO, ['run', '--allow-net', '--allow-env', '--allow-read', '--allow-sys',
    path.join(__dirname, '../../supabase/functions/jaksim-push/index.ts')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; fn.stdout.on('data', (d) => log += d); fn.stderr.on('data', (d) => log += d);
  const call = (secret) => new Promise((ok) => {
    const rq = http.request({ host: '127.0.0.1', port: FP, method: 'POST', path: '/', headers: secret ? { 'x-cron-secret': secret } : {} }, (r) => {
      const ch = []; r.on('data', (c) => ch.push(c)); r.on('end', () => ok({ status: r.statusCode, body: Buffer.concat(ch).toString() }));
    });
    rq.on('error', (e) => ok({ status: 0, body: e.message })); rq.end();
  });
  let up = false;
  for (let i = 0; i < 120 && !up; i++) { await new Promise((r) => setTimeout(r, 500)); const t = await call('x'); up = t.status === 401; }
  check('함수가 떴다 (비밀값 없으면 401)', up, log.slice(-400));
  if (!up) { fn.kill(); process.exit(1); }

  const r0 = await call('');
  check('크론 비밀값 없는 호출 거절', r0.status === 401);
  check('거절된 호출은 DB 를 건드리지 않음', rpcCalls.length === 0, rpcCalls);
  const r1 = await call(CRON);
  let j1 = {}; try { j1 = JSON.parse(r1.body); } catch (e) {}
  check('크론 호출 성공', r1.status === 200 && j1.ok === true, r1.body.slice(0, 300));
  check('보낼 알림 2건 (아이 c1 · 부모 s1)', j1.due === 2, j1);
  if (process.env.PE_DEBUG) console.log(JSON.stringify(j1), log.slice(-1500));
  check('함수 버전 응답 (v3.5)', /^v3\.5\.\d+$/.test(j1.fnVersion), j1.fnVersion);
  const okReq = got.find((g) => g.path.endsWith('/ok'));
  check('푸시 서비스가 아이 알림을 받음', !!okReq);
  if (okReq) {
    check('aes128gcm · TTL', okReq.headers['content-encoding'] === 'aes128gcm' && okReq.headers.ttl === '10800', okReq.headers);
    check('VAPID 헤더', /^vapid t=[^,]+, k=/.test(okReq.headers.authorization || ''));
    let p = null; try { p = JSON.parse(decrypt(okReq.body, ua1, au1)); } catch (e) { p = { err: e.message }; }
    check('복호화 : 제목', p.title === '오늘 인증할 시간이에요', p);
    check('복호화 : 잠금 화면 숨김(약속 내용 대신 30일 약속)', p.body === '30일 약속 · 4일차', p.body);
    check('복호화 : 이동 주소에 열쇠 없음', p.url === './?room=zpe0room1' && !/tok/.test(JSON.stringify(p)), p.url);
  }
  const gone = got.find((g) => g.path.endsWith('/gone'));
  if (gone) {
    let p2 = {}; try { p2 = JSON.parse(decrypt(gone.body, ua2, au2)); } catch (e) {}
    check('부모 알림 : 서버가 확인한 "아직이에요" + 이름', p2.title === '지우의 오늘 인증이 아직이에요', p2.title);
  }
  check('410 받은 부모 구독은 삭제', psql(`select count(*) from public.jaksim_push_sub where endpoint like '%/gone'`) === '0');
  check('성공한 아이 구독 last_ok 기록', psql(`select last_ok is not null from public.jaksim_push_sub where endpoint like '%/ok'`) === 't');
  check('함수 버전·공개 키가 DB 에 남음 (JWK 로도 동작)', /fn_version=v3\.5\.0,vapid_public=/.test(psql(`select string_agg(k || '=' || left(v, 6), ',' order by k) from public.jaksim_push_meta`)));
  check('앱이 읽는 jaksim_push_info 에 공개 키', JSON.parse(psql(`select public.jaksim_push_info('zpe0room1', 'C_tok_pe_000000000000000000001')`)).vapid === vk.publicKey);

  const before = got.length;
  const r2 = await call(CRON);
  let j2 = {}; try { j2 = JSON.parse(r2.body); } catch (e) {}
  check('다시 불러도 같은 날 같은 알림은 안 보냄', j2.due === 0 && got.length === before, j2);

  fn.kill(); push.close(); rest.close();
  psql(`delete from public.jaksim_room where id like 'zpe%'`);
  console.log(fails ? fails + ' FAILED' : 'PUSH E2E v3.5 (JWK) PASS');
  process.exit(fails ? 1 : 0);
})();
