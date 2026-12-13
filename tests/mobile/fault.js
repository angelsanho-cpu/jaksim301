/* 작심삼공일 — 일부러 실패를 넣는 시험 (안심핑 방식 차용, v3.7.4)
   서버: node tests/mobile/server.js <포트> <DB>
   실행: node tests/mobile/fault.js <결과폴더> [포트]
   G1 방 등록이 503으로 2번 연속 실패 → 링크를 숨기고 '다시 저장', 자동 재시도 후 링크가 생기고 아이가 실제로 인증
   G2 방 등록이 계속 실패하는 중에 새로고침 → 만든 계약이 사라지거나 '만료' 화면에 갇히지 않음, 복구되면 서버 등록
   G3 아이가 링크를 여는 순간 서버 전체 503 → '만료·잘못된 링크'로 단정하지 않고, 복구 후 아이 화면
   G4 느린 등록(3초) 중에는 초대 링크·복사 버튼이 보이지 않음 (등록 전 공유 방지) */
const { chromium, devices } = require('playwright');
const fs = require('fs'), path = require('path');
const { signIfAsked, closeSheet, SIGN_JS } = require('./sign.js');   // v3.9a~ 첫 기록 전 서명
const OUT = process.argv[2] || '/tmp/fault'; fs.mkdirSync(OUT, { recursive: true });
const PORT = process.argv[3] || '8771';
const BASE = 'http://localhost:' + PORT + '/index.html';
const IMG = path.join(__dirname, '..', '..', 'demo', 'sample-3.jpg');
const KO = { locale: 'ko-KR', timezoneId: 'Asia/Seoul' };
const R = [];
const check = (c, ok, n, d) => { R.push({ c, n, ok: !!ok, d: d || '' }); console.log((ok ? '  ✓ ' : '  ✗ ') + '[' + c + '] ' + n + (d ? ' — ' + d : '')); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const txt = p => p.evaluate(() => document.body ? document.body.innerText : '');
const { execFileSync } = require('child_process');
const DB = process.argv[4] || 'faul';
/* 서버 등록 여부는 DB를 직접 본다 (RPC로 확인하면 그 호출이 방을 만들어 버릴 수 있음) */
const roomExists = id => { try { return execFileSync('psql', ['-h', '/var/tmp/pgtest', '-p', '5499', '-U', 'postgres', '-d', DB, '-tAc', "select count(*) from public.jaksim_room where id = '" + String(id).replace(/[^A-Za-z0-9_-]/g, '') + "'"]).toString().trim() !== '0'; } catch (e) { return false; } };
const BAD = /만료|잘못된 링크|찾을 수 없|없는 방|삭제된/;

async function dev(b, d) {
  const ctx = await b.newContext({ ...d, ...KO });
  const p = await ctx.newPage(); p.errs = [];
  p.on('pageerror', e => p.errs.push(String(e)));
  return { ctx, p };
}
/* create_room 계열 RPC만 골라 실패시키는 스위치 */
async function failCreate(p, state) {
  await p.route(/\/sb\/rest\/v1\/rpc\/jaksim_create_room/, async r => {
    if (state.fail > 0 || state.always) { state.fail--; state.hits++; return r.fulfill({ status: 503, contentType: 'application/json', body: '{"message":"unavailable"}' }); }
    if (state.delay) await sleep(state.delay);
    return r.continue();
  });
}
async function startCreate(p, names) {
  await p.goto(BASE + '?new=1&theme=photo', { waitUntil: 'networkidle' });
  await p.click('button[data-act="startday"][data-start="0"]').catch(() => {});
  await p.click('button[data-act="consent-toggle"]');
  await p.fill('#nameChallenger', names[0]); await p.fill('#nameSponsor', names[1]);
  await p.click('button[data-act="create-nosig"]');
}
const linkOf = async p => { const el = await p.$('.link-box'); return el ? (await el.innerText()).trim().replace('https://angelsanho-cpu.github.io/jaksim301/', BASE.replace('index.html', '') + 'index.html') : ''; };

(async () => {
  const b = await chromium.launch();
  const G = devices['Galaxy S24'], I = devices['iPhone 13'];

  console.log('G1. 방 등록 503 × 2 → 자동 재시도');
  {
    const mom = await dev(b, G), kid = await dev(b, I);
    const st = { fail: 2, hits: 0 }; await failCreate(mom.p, st);
    await startCreate(mom.p, ['하린', '엄마']); await sleep(1500);
    const t0 = await txt(mom.p);
    check('G', !(await mom.p.$('.link-box')) && !!(await mom.p.$('button[data-act="retry-create"]')), '실패 중에는 링크 숨김 + 다시 저장 버튼');
    check('G', !BAD.test(t0), '실패 직후 만료·잘못된 링크 화면 아님');
    let link = '';
    for (let i = 0; i < 30 && !link; i++) { await sleep(1000); link = await linkOf(mom.p); }
    check('G', !!link && st.hits === 2, '자동 재시도로 서버 등록 → 링크 표시', 'hits=' + st.hits + (link ? '' : ' 링크 없음'));
    if (link) {
      await kid.p.goto(link, { waitUntil: 'networkidle' }); await sleep(1500);
      const kt = await txt(kid.p);
      check('G', kt.includes('하린의 화면') && !BAD.test(kt), '아이가 그 링크로 정상 입장');
      await kid.p.click('button[data-act="check"]').catch(() => {}); await sleep(400);
      await kid.p.setInputFiles('#photoInput', IMG).catch(() => {}); await sleep(900);
      await kid.p.click('#submitCheck').catch(() => {}); await sleep(1500);
      if (await signIfAsked(kid.p)) await closeSheet(kid.p);
      check('G', /오늘 인증 완료|인증했어요|완료/.test(await txt(kid.p)), '아이 인증이 서버에 받아들여짐');
    }
    check('G', mom.p.errs.length + kid.p.errs.length === 0, '스크립트 오류 0', mom.p.errs.concat(kid.p.errs).slice(0, 2).join(' | '));
    await mom.p.screenshot({ path: path.join(OUT, 'g1_mom.png') });
    await mom.ctx.close(); await kid.ctx.close();
  }

  console.log('G2. 계속 실패하는 중 새로고침 → 계약 유지 · 복구 후 등록');
  {
    const mom = await dev(b, G), kid = await dev(b, I);
    const st = { always: true, hits: 0 }; await failCreate(mom.p, st);
    await startCreate(mom.p, ['도윤', '아빠']); await sleep(1500);
    const roomId = await mom.p.evaluate(() => (Object.keys(localStorage).find(k => /^jaksim301:tk:/.test(k)) || '').split(':').pop());
    /* 앱을 닫았다 다시 열고 '내 계약서'에서 그 계약을 누름 (서버는 아직 장애) */
    await mom.p.goto(BASE, { waitUntil: 'networkidle' }); await sleep(1200);
    await mom.p.click('text=도윤 · 하루').catch(() => {}); await sleep(2500);
    const t1 = await txt(mom.p);
    check('G', t1.includes('도윤') && !BAD.test(t1) && !/초대 열쇠가 맞지 않아요/.test(t1), '다시 열어도 계약이 남고 만료·열쇠 오류에 갇히지 않음', t1.slice(0, 80).replace(/\n/g, ' '));
    st.always = false; st.fail = 0;
    /* 복구 — 앱이 스스로 서버에 다시 등록하는지 (사용자 조작 없이) */
    let registered = false, how = '';
    for (let i = 0; i < 40 && !registered; i++) {
      await sleep(1000);
      if (roomExists(roomId)) { registered = true; how = i + 's'; }
    }
    check('G', registered, '복구 후 사용자 조작 없이 서버에 방 등록됨', roomId + ' ' + how);
    await sleep(2000);
    const t2 = await txt(mom.p);
    check('G', !/초대 열쇠가 맞지 않아요/.test(t2), '등록 후 열쇠 오류 안내 없음');
    /* 아이 링크로 실제 입장 (다시 등록된 방이 원래 열쇠와 맞는지) */
    const tk = await mom.p.evaluate(id => JSON.parse(localStorage.getItem('jaksim301:tk:' + id)), roomId);
    await kid.p.goto(BASE + '?room=' + roomId + '&role=challenger#k=' + tk.challenger, { waitUntil: 'networkidle' }); await sleep(2000);
    const k2 = await txt(kid.p);
    check('G', k2.includes('도윤의 화면') && !BAD.test(k2) && !/초대 열쇠가 맞지 않아요/.test(k2), '다시 등록된 방에 아이가 원래 링크로 입장', k2.slice(0, 60).replace(/\n/g, ' '));
    check('G', mom.p.errs.length === 0, '스크립트 오류 0', mom.p.errs.slice(0, 2).join(' | '));
    await mom.p.screenshot({ path: path.join(OUT, 'g2_mom.png') });
    await mom.ctx.close(); await kid.ctx.close();
  }

  console.log('G3. 아이가 여는 순간 서버 전체 503');
  {
    const mom = await dev(b, G), kid = await dev(b, I);
    await startCreate(mom.p, ['서아', '엄마']);
    let link = ''; for (let i = 0; i < 10 && !link; i++) { await sleep(800); link = await linkOf(mom.p); }
    let down = true;
    await kid.p.route(/\/sb\/rest\/v1\//, r => down ? r.fulfill({ status: 503, contentType: 'application/json', body: '{}' }) : r.continue());
    await kid.p.goto(link, { waitUntil: 'networkidle' }); await sleep(2500);
    const k0 = await txt(kid.p);
    check('G', !BAD.test(k0), '서버 장애 중에도 만료·잘못된 링크로 단정하지 않음', k0.slice(0, 80).replace(/\n/g, ' '));
    down = false;
    await kid.p.evaluate(() => { dispatchEvent(new Event('online')); document.dispatchEvent(new Event('visibilitychange')); });
    await sleep(3000);
    let k1 = await txt(kid.p);
    if (!k1.includes('서아의 화면')) { await kid.p.reload({ waitUntil: 'networkidle' }); await sleep(1500); k1 = await txt(kid.p); }
    check('G', k1.includes('서아의 화면'), '복구 후 아이 화면');
    check('G', kid.p.errs.length === 0, '스크립트 오류 0', kid.p.errs.slice(0, 2).join(' | '));
    await mom.ctx.close(); await kid.ctx.close();
  }

  console.log('G4. 느린 등록(3초) 중 링크 비공개');
  {
    const mom = await dev(b, G);
    const st = { fail: 0, hits: 0, delay: 3000 }; await failCreate(mom.p, st);
    await startCreate(mom.p, ['지호', '엄마']); await sleep(800);
    const early = await mom.p.evaluate(() => ({ link: !!document.querySelector('.link-box'), copy: !!document.querySelector('[data-act="copy-link"],[data-act="share-link"]') }));
    check('G', !early.link && !early.copy, '등록 끝나기 전에는 링크·복사 버튼 없음', JSON.stringify(early));
    let link = ''; for (let i = 0; i < 10 && !link; i++) { await sleep(800); link = await linkOf(mom.p); }
    check('G', !!link, '등록 끝나면 링크 표시');
    await mom.ctx.close();
  }

  await b.close();
  const pass = R.filter(r => r.ok).length;
  fs.writeFileSync(path.join(OUT, 'fault.json'), JSON.stringify({ pass, total: R.length, fails: R.filter(r => !r.ok) }, null, 1));
  console.log('결과: ' + pass + '/' + R.length);
})().catch(e => { console.error(e); process.exit(1); });
