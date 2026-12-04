/* 작심삼공일 v3.4 — 서버 웹 푸시 암호화 왕복 테스트 (안심핑 #12 : '실제 복호화까지 검증')
   함수(supabase/functions/jaksim-push)와 같은 라이브러리·같은 옵션으로 알림을 만들고,
   브라우저 쪽 개인 키로 RFC 8291(aes128gcm)을 직접 풀어 내용이 같은지 본다. VAPID 서명(ES256)도 검증한다.
   실행 : node tests/v34/push_crypto.js <web-push 가 설치된 node_modules 경로>  */
const path = require('path');
const crypto = require('crypto');
const webpush = require(path.join(process.argv[2] || 'node_modules', 'web-push'));

let fails = 0;
function check(name, ok, info) { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok || !info ? '' : ' — ' + info)); if (!ok) fails++; }
const b64u = (b) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
function hkdf(salt, ikm, info, len) {
  const prk = crypto.createHmac('sha256', salt).update(ikm).digest();
  return crypto.createHmac('sha256', prk).update(Buffer.concat([info, Buffer.from([1])])).digest().subarray(0, len);
}

// 브라우저(받는 쪽) 키
const ua = crypto.createECDH('prime256v1'); ua.generateKeys();
const uaPub = ua.getPublicKey();
const authSecret = crypto.randomBytes(16);
const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/test-endpoint', keys: { p256dh: b64u(uaPub), auth: b64u(authSecret) } };
const vapid = webpush.generateVAPIDKeys();
check('VAPID 공개 키 길이가 SQL 규칙(80~100자)에 맞음', /^[A-Za-z0-9_-]{80,100}$/.test(vapid.publicKey), vapid.publicKey.length);
check('구독 키가 SQL 규칙에 맞음', /^[A-Za-z0-9_-]{80,100}={0,2}$/.test(sub.keys.p256dh) && /^[A-Za-z0-9_-]{16,32}={0,2}$/.test(sub.keys.auth));

const payload = JSON.stringify({ title: '오늘 인증할 시간이에요', body: '30일 약속 · 8일차', url: './?room=c0123456789ab', tag: 'jaksim-c1' });
const det = webpush.generateRequestDetails(sub, payload, {
  TTL: 3 * 3600, urgency: 'normal', vapidDetails: { subject: 'mailto:ops@example.invalid', publicKey: vapid.publicKey, privateKey: vapid.privateKey }
});
check('받는 주소 그대로', det.endpoint === sub.endpoint);
check('Content-Encoding aes128gcm', det.headers['Content-Encoding'] === 'aes128gcm');
check('TTL 3시간', String(det.headers.TTL) === '10800');

// RFC 8188 머리 : salt(16) rs(4) idlen(1) keyid
const body = det.body;
const salt = body.subarray(0, 16), rs = body.readUInt32BE(16), idlen = body[20];
const asPub = body.subarray(21, 21 + idlen), ct = body.subarray(21 + idlen);
check('보내는 쪽 공개 키 65바이트', idlen === 65 && asPub[0] === 4);
const ecdh = ua.computeSecret(asPub);
const ikm = hkdf(authSecret, ecdh, Buffer.concat([Buffer.from('WebPush: info\0'), uaPub, asPub]), 32);
const cek = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
const nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);
let plain = null;
try {
  const dec = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
  dec.setAuthTag(ct.subarray(ct.length - 16));
  const p = Buffer.concat([dec.update(ct.subarray(0, ct.length - 16)), dec.final()]);
  let end = p.length - 1; while (end > 0 && p[end] === 0) end--;
  check('마지막 레코드 구분자 0x02', p[end] === 2);
  plain = p.subarray(0, end).toString('utf8');
} catch (e) { check('복호화', false, e.message); }
check('복호화한 내용이 보낸 내용과 같음 (한글 포함)', plain === payload, plain);
check('레코드 크기 ≥ 본문', rs >= ct.length);

// VAPID : Authorization: vapid t=<JWT>, k=<공개 키>
const authz = det.headers.Authorization || '';
const m = /^vapid t=([^,]+), k=([A-Za-z0-9_-]+)$/.exec(authz);
check('VAPID 헤더 모양', !!m, authz.slice(0, 40));
if (m) {
  const [h, c, s] = m[1].split('.');
  const claims = JSON.parse(unb64u(c).toString());
  check('aud = 푸시 서비스 출처', claims.aud === 'https://fcm.googleapis.com', claims.aud);
  check('exp 24시간 이내', claims.exp > Date.now() / 1000 && claims.exp <= Date.now() / 1000 + 24 * 3600 + 60);
  check('k = 앱이 받은 공개 키', m[2] === vapid.publicKey);
  const pubKey = crypto.createPublicKey({ key: Buffer.concat([Buffer.from('3059301306072a8648ce3d020106082a8648ce3d030107034200', 'hex'), unb64u(vapid.publicKey)]), format: 'der', type: 'spki' });
  const ok = crypto.verify('sha256', Buffer.from(h + '.' + c), { key: pubKey, dsaEncoding: 'ieee-p1363' }, unb64u(s));
  check('ES256 서명 검증', ok);
}

// 다른 사람 키로는 못 푼다
try {
  const other = crypto.createECDH('prime256v1'); other.generateKeys();
  const ikm2 = hkdf(authSecret, other.computeSecret(asPub), Buffer.concat([Buffer.from('WebPush: info\0'), other.getPublicKey(), asPub]), 32);
  const d2 = crypto.createDecipheriv('aes-128-gcm', hkdf(salt, ikm2, Buffer.from('Content-Encoding: aes128gcm\0'), 16), hkdf(salt, ikm2, Buffer.from('Content-Encoding: nonce\0'), 12));
  d2.setAuthTag(ct.subarray(ct.length - 16));
  Buffer.concat([d2.update(ct.subarray(0, ct.length - 16)), d2.final()]);
  check('다른 기기 키로는 복호화 실패', false);
} catch (e) { check('다른 기기 키로는 복호화 실패', true); }

console.log(fails ? fails + ' FAILED' : 'PUSH CRYPTO PASS');
process.exit(fails ? 1 : 0);
