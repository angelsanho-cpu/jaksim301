/* 작심삼공일 — 에뮬레이터가 흔히 놓치는 실사용 상황 심화 테스트 · 배점 20 (D)
   실행: LANG=C.UTF-8 node tests/mobile/deep.js <결과폴더>   (서버: tests/mobile/server.js) */
const { chromium, devices } = require('playwright');
const fs = require('fs'), path = require('path');
const { signIfAsked, closeSheet, SIGN_JS } = require('./sign.js');   // v3.9a~ 첫 기록 전 서명
const OUT = process.argv[2] || '/tmp/mob'; fs.mkdirSync(OUT, { recursive: true });
const BASE = 'http://localhost:8770/index.html';
const IMG = path.join(__dirname, '..', '..', 'demo', 'sample-3.jpg');
const R = []; const check = (ok, n, d) => { R.push({ c: 'D', n, ok: !!ok, d: d || '' }); console.log((ok ? '  ✓ ' : '  ✗ ') + '[D] ' + n + (d ? ' — ' + d : '')); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const KO = { locale: 'ko-KR', timezoneId: 'Asia/Seoul' };
const LETTER = '삼십일 뒤의 나에게. 오늘부터 매일 책을 이십 분씩 읽기로 엄마랑 약속했어. 처음 사흘은 쉬울 것 같은데 일주일이 지나면 귀찮아질 수도 있을 것 같아. 그래도 사진 한 장만 찍으면 되니까 끝까지 해 보자. 다 채우면 오디션 지원권을 받을 수 있어. 삼십일 뒤의 나는 지금보다 책을 더 좋아하게 됐을까? 궁금하다. 힘들 때는 이 편지를 생각하면서 하루만 더 해 보자. 화이팅!';

async function dev(b, d, extra) {
  const ctx = await b.newContext({ ...d, ...KO, ...(extra || {}) });
  const p = await ctx.newPage(); p.errs = [];
  p.on('pageerror', e => p.errs.push(e.message)); p.on('dialog', dl => dl.accept().catch(() => {}));
  return { ctx, p };
}
async function createRoom(p, names) {
  await p.goto(BASE + '?new=1&theme=photo', { waitUntil: 'networkidle' });
  await p.click('button[data-act="startday"][data-start="0"]').catch(() => {});
  await p.click('button[data-act="consent-toggle"]');
  await p.fill('#nameChallenger', names[0]); await p.fill('#nameSponsor', names[1]);
  await p.click('button[data-act="create-nosig"]');
  await p.waitForSelector('.link-box', { timeout: 8000 });
  return (await p.innerText('.link-box')).trim().replace('https://angelsanho-cpu.github.io/jaksim301/', BASE.replace('index.html', '') + 'index.html');
}
const txt = p => p.evaluate(() => document.body.innerText);
async function draw(p, sel) {
  const bx = await p.$eval(sel, c => { const r = c.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
  await p.mouse.move(bx.x + bx.w * .15, bx.y + bx.h * .6); await p.mouse.down();
  for (let i = 1; i <= 12; i++) await p.mouse.move(bx.x + bx.w * (.15 + .06 * i), bx.y + bx.h * (.6 - .3 * Math.sin(i / 2)), { steps: 2 });
  await p.mouse.up();
}

(async () => {
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });

  console.log('D1. 한국 자정 넘김 (23:59:40 → 00:00:20)');
  {
    const { ctx, p } = await dev(b, devices['Galaxy S24']);
    await p.clock.install({ time: new Date('2026-12-20T14:59:40Z') }); /* = KST 12/20 23:59:40 */
    await p.goto(BASE + '?room=demo301&theme=photo', { waitUntil: 'networkidle' }); await sleep(500);
    const before = await p.evaluate(() => (document.querySelector('[data-countdown] .cd-txt') || {}).textContent || '');
    await p.clock.runFor(45000); await sleep(800);
    const after = await p.evaluate(() => document.body.innerText);
    check(/자정까지/.test(before), '자정 직전 카운트다운 "자정까지" 표시', before.trim());
    check(p.errs.length === 0 && !/NaN|undefined/.test(after), '자정이 지나도 오류·NaN 없이 다음 날로 넘어감');
    await ctx.close();
  }

  console.log('D2. 해외(로스앤젤레스) 아이 폰 + 한국 부모 폰 — 같은 날짜');
  {
    const m = await dev(b, devices['Galaxy S24']);
    const lk = await createRoom(m.p, ['리아', '엄마']);
    const k = await dev(b, devices['iPhone 15'], { timezoneId: 'America/Los_Angeles' });
    await k.p.goto(lk, { waitUntil: 'networkidle' }); await sleep(1200);
    const ok = await k.p.$('button[data-act="check"]');
    check(!!ok && !/내일부터 1일차/.test(await txt(k.p)), '시간대가 달라도 아이 화면이 오늘을 1일차로 표시');
    if (ok) { await ok.click(); await sleep(300); await k.p.setInputFiles('#photoInput', IMG); await sleep(700); await k.p.click('#submitCheck'); await sleep(1500); if (await signIfAsked(k.p)) await closeSheet(k.p); }
    const room = new URL(lk).searchParams.get('room');
    await m.p.goto(BASE + '?room=' + room + '&role=sponsor&theme=photo', { waitUntil: 'networkidle' }); await sleep(1200);
    check((await txt(m.p)).includes('오늘 인증 완료'), '해외 아이 인증을 서버가 받아들이고 부모가 오늘 칸으로 봄');
    await m.ctx.close(); await k.ctx.close();
  }

  console.log('D3. 아이 서명(손가락) + 30일 뒤 편지 200자');
  {
    const m = await dev(b, devices['Galaxy S24']);
    const lk = await createRoom(m.p, ['도하', '아빠']);
    const { ctx, p } = await dev(b, devices['Galaxy A55']);
    await p.goto(lk, { waitUntil: 'networkidle' }); await sleep(1200);
    await p.click('button[data-act="sign-open"]'); await sleep(500);
    for (let i = 0; i < 8; i++) {
      const st = await p.evaluate(() => ({ agree: !!document.querySelector('[data-act="pledge-agree"]:not(.on)'), next: !!document.querySelector('[data-act="pledge-next"]'), ta: !!document.querySelector('.sheet textarea, dialog textarea, #letterText'), sig: !!document.querySelector('#sig2'), save: !!document.querySelector('[data-act="sign-save"]') }));
      if (st.ta) { const sel = await p.$('#letterText') ? '#letterText' : '.sheet textarea'; const v = await p.inputValue(sel).catch(() => ''); if (v.length < 200) await p.fill(sel, LETTER); }
      if (st.agree) { await p.click('[data-act="pledge-agree"]:not(.on)'); await sleep(200); }
      if (st.sig && st.save) { await draw(p, '#sig2'); await sleep(200); await p.click('[data-act="sign-save"]'); await sleep(1200); break; }
      if (st.next) { await p.click('[data-act="pledge-next"]'); await sleep(400); continue; }
      await sleep(300);
    }
    const t = await txt(p);
    await p.screenshot({ path: path.join(OUT, 'd3_signed.png') });
    check(!/아직 서명 전/.test(t), '손가락 서명 저장 → "서명 전" 안내 사라짐');
    /* v3.9.3 : 편지는 서명 시트에서 빠지고 선택 — 오늘 화면의 [편지 쓰기]로 쓰고 잠근다 */
    if (!/잠김|열려요/.test(t)) {
      /* 1~2일차엔 오늘 화면에 편지 카드가 없다(3일차부터) — 받을 돈 탭에서 쓴다 */
      if (!(await p.$('button[data-act="letter-open"]'))) { await p.click('[data-act="tab"][data-tab="settle"]').catch(() => {}); await sleep(600); }
      await p.click('button[data-act="letter-open"]', { timeout: 5000 }).catch(() => {}); await sleep(500);
      await p.fill('#letterText', LETTER).catch(() => {}); await sleep(200);
      await p.click('[data-act="letter-save"]').catch(() => {}); await sleep(1200);
    }
    const t2 = await txt(p);
    check(/편지/.test(t2) && (/잠김|열려요|도착/.test(t2)), '200자 편지가 잠긴 상태로 남음');
    check(p.errs.length === 0, '서명·편지 흐름 스크립트 오류 0', p.errs.slice(0, 1).join(''));
    await m.ctx.close(); await ctx.close();
  }

  console.log('D4. 앱 카메라(가짜 카메라 장치)로 찍어서 인증');
  {
    const m = await dev(b, devices['Galaxy S24']);
    const lk = await createRoom(m.p, ['준', '엄마']);
    const { ctx, p } = await dev(b, devices['Galaxy S24'], { permissions: ['camera'] });
    await p.goto(lk, { waitUntil: 'networkidle' }); await sleep(1000);
    await p.click('button[data-act="check"]'); await sleep(400);
    const co = await p.$('[data-act="cam-open"]');
    if (co) { await co.click(); await sleep(2000); const sh = await p.$('[data-act="cam-shot"]'); if (sh) { await sh.click(); await sleep(1500); } }
    const prev = await p.evaluate(() => !!document.querySelector('#photoDrop img'));
    check(!!co && prev, '앱 카메라 열기 → 촬영 → 미리보기', co ? '' : '카메라 버튼 없음');
    if (prev) { await p.click('#submitCheck'); await sleep(1500); if (await signIfAsked(p)) await closeSheet(p); }
    check(/오늘 인증 완료|완료/.test(await txt(p)) && p.errs.length === 0, '카메라 사진으로 인증 완료');
    await m.ctx.close(); await ctx.close();
  }

  console.log('D5. 권한 거부·저장소 가득 참');
  {
    const { ctx, p } = await dev(b, devices['Galaxy S24']); /* 알림·클립보드 권한 없음 */
    await p.addInitScript(() => { try { Notification.requestPermission = () => Promise.resolve('denied'); Object.defineProperty(Notification, 'permission', { get: () => 'denied' }); } catch (e) {} });
    const lk = await createRoom(p, ['서아', '엄마']);
    const inv = await p.$('button[data-act="copy-invite"]'); if (inv) { await inv.click(); await sleep(600); }
    check(p.errs.length === 0, '클립보드 권한 없을 때 링크 복사 → 오류 없이 대체', (await p.evaluate(() => (document.querySelector('.toast') || {}).textContent || '')).trim().slice(0, 30));
    await p.click('button[data-act="enter-room"]').catch(() => {}); await sleep(1000);
    await p.click('button[data-act="remind"]').catch(() => {}); await sleep(500);
    await p.click('button[data-act="remind-on"]').catch(() => {}); await sleep(800);
    const rt = await txt(p);
    check(p.errs.length === 0 && /앱 안에서|캘린더|설정에서/.test(rt), '알림 거부 시 대체 안내(앱 안·캘린더)');
    await ctx.close();
    const q = await dev(b, devices['Galaxy S24']);
    await q.p.addInitScript(() => { const o = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (String(v).length > 50) { const e = new DOMException('quota', 'QuotaExceededError'); throw e; } return o.call(this, k, v); }; });
    await q.p.goto(BASE + '?room=demo301&theme=photo', { waitUntil: 'networkidle' }); await sleep(800);
    await q.p.click('button[data-act="tab"][data-tab="settle"]').catch(() => {}); await sleep(300);
    check(q.p.errs.length === 0 && (await txt(q.p)).length > 200, '기기 저장소가 가득 차도 화면이 깨지지 않음', q.p.errs.slice(0, 1).join(''));
    await q.ctx.close();
  }

  console.log('D6. 아이폰 사파리 설치 안내 · 매니페스트 · 노치(safe-area)');
  {
    const { ctx, p } = await dev(b, devices['iPhone 15']);
    await p.goto(BASE + '?room=demo301&theme=photo', { waitUntil: 'networkidle' }); await sleep(600);
    await p.click('button[data-act="tools"]').catch(() => {}); await sleep(300);
    const g = await p.$('[data-act="install-guide"]');
    if (g) { await g.click(); await sleep(500); }
    const gt = await txt(p);
    check(!!g && /홈 화면에 추가/.test(gt), '아이폰 사파리: 더보기에 홈 화면 추가 안내 → 방법 시트', g ? '' : '안내 버튼 없음');
    const mf = await p.evaluate(async () => { const l = document.querySelector('link[rel=manifest]'); const j = await (await fetch(l.href)).json(); return { j, apple: !!document.querySelector('link[rel=apple-touch-icon]'), vp: (document.querySelector('meta[name=viewport]') || {}).content || '' }; });
    const icons = (mf.j.icons || []).map(i => i.sizes + (i.purpose ? ':' + i.purpose : '')).join(',');
    check(mf.j.name && /standalone|fullscreen/.test(mf.j.display) && /192/.test(icons) && /512/.test(icons) && /maskable/.test(icons) && mf.j.start_url, '매니페스트(이름·standalone·192/512·maskable·start_url)', icons);
    check(mf.apple && /viewport-fit=cover/.test(mf.vp), '아이폰 홈 화면 아이콘 + 노치 대응(viewport-fit=cover)', mf.vp);
    const kk = await dev(b, { ...devices['iPhone 15'], userAgent: devices['iPhone 15'].userAgent + ' KAKAOTALK 10.9.0' });
    await kk.p.goto(BASE + '?room=demo301&theme=photo', { waitUntil: 'networkidle' }); await kk.p.click('button[data-act="tools"]').catch(() => {}); await sleep(300);
    check(!(await kk.p.$('[data-act="install-guide"].pill')), '카톡 인앱(아이폰)에는 홈 화면 추가 안내를 띄우지 않음(추가 불가 환경)');
    await kk.ctx.close();
    const sa = await p.evaluate(() => [...document.styleSheets].some(s => { try { return [...s.cssRules].some(r => /safe-area-inset-bottom/.test(r.cssText)); } catch (e) { return false; } }));
    check(sa, '하단 탭바가 홈 표시줄(safe-area)을 피함');
    await ctx.close();
  }

  console.log('D7. 가로 모드 · 접근성 이름');
  {
    const { ctx, p } = await dev(b, devices['Galaxy S24 landscape'] || { ...devices['Galaxy S24'], viewport: { width: 780, height: 360 } });
    let over = [];
    for (const q of ['?room=demo301&theme=photo', '?room=demo301&theme=photo&tab=settle', '?new=1&theme=photo']) {
      await p.goto(BASE + q, { waitUntil: 'networkidle' }); await sleep(400);
      const L = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, vw: document.documentElement.clientWidth }));
      if (L.sw > L.vw + 1) over.push(q + ':' + L.sw + '/' + L.vw);
    }
    check(!over.length, '가로 모드 넘침 0', over.join(' '));
    await p.goto(BASE + '?room=demo301&theme=photo', { waitUntil: 'networkidle' }); await sleep(400);
    const cover = await p.evaluate(() => { const bar = document.querySelector('.tabbar'); const btn = document.querySelector('button[data-act="check"]'); if (!bar || !btn) return 'n/a'; btn.scrollIntoView({ block: 'end' }); const a = bar.getBoundingClientRect(), c = btn.getBoundingClientRect(); return c.bottom <= a.top + 1 ? 'ok' : 'covered ' + Math.round(c.bottom) + '>' + Math.round(a.top); });
    check(cover === 'ok' || cover === 'n/a', '가로 모드에서 탭바가 인증 버튼을 가리지 않음', cover);
    const a11y = [];
    for (const q of ['?room=demo301&theme=photo', '?room=demo301&role=sponsor&theme=photo', '?new=1&theme=photo', '?room=demo301&theme=photo&tab=settle']) {
      await p.goto(BASE + q, { waitUntil: 'networkidle' }); await sleep(300);
      a11y.push(...await p.evaluate(() => [...document.querySelectorAll('button, a[href], input:not([type=hidden]), textarea, select')].filter(e => e.offsetParent !== null && !e.closest('details:not([open])')).filter(e => {
        const n = (e.getAttribute('aria-label') || e.getAttribute('title') || e.innerText || e.value || e.getAttribute('placeholder') || (e.labels && e.labels[0] && e.labels[0].innerText) || '').trim();
        return !n && !e.querySelector('img[alt]:not([alt=""])');
      }).map(e => e.tagName + '.' + (e.dataset.act || e.id || e.className).slice(0, 20))));
    }
    const imgs = await p.evaluate(() => [...document.querySelectorAll('img')].filter(i => i.offsetParent && !i.hasAttribute('alt')).length);
    check(a11y.length === 0, '모든 버튼·입력칸에 읽을 수 있는 이름(스크린리더)', a11y.length + '개 ' + [...new Set(a11y)].slice(0, 5).join(' '));
    check(imgs === 0 && (await p.evaluate(() => document.documentElement.lang)) === 'ko', '이미지 대체 텍스트 · 문서 언어 ko', 'alt 없음 ' + imgs);
    await ctx.close();
  }

  console.log('D8. 내 폰 점검 페이지(qa.html) — 갤럭시·아이폰·카톡');
  for (const [nm, d] of [['갤럭시', devices['Galaxy S24']], ['아이폰', devices['iPhone 15']], ['카톡 아이폰', { ...devices['iPhone 15'], userAgent: devices['iPhone 15'].userAgent + ' KAKAOTALK 10.9.0' }]]) {
    const { ctx, p } = await dev(b, d, { permissions: ['clipboard-read', 'clipboard-write'] });
    await p.goto(BASE.replace('index.html', 'qa.html'), { waitUntil: 'networkidle' }); await sleep(1500);
    const sc = await p.textContent('#score'); const rows = await p.$$eval('#auto tr', t => t.length);
    await p.click('#copy'); await sleep(400);
    const clip = await p.evaluate(() => navigator.clipboard.readText().catch(() => ''));
    const L = await p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
    check(p.errs.length === 0 && rows >= 18 && /점검/.test(clip) && L && !/점검 중/.test(sc), '내 폰 점검(' + nm + '): 자동 점검 ' + rows + '항목 · 결과 복사', sc + (/카톡/.test(nm) && /인앱/.test(clip) ? ' · 인앱 감지' : ''));
    await ctx.close();
  }

  await b.close();
  const ok = R.filter(r => r.ok).length;
  const res = { score: Math.round(200 * ok / R.length) / 10, max: 20, lines: ['D ' + (20 * ok / R.length).toFixed(1) + '/20 (' + ok + '/' + R.length + ')'], fails: R.filter(r => !r.ok), all: R };
  fs.writeFileSync(path.join(OUT, 'deep.json'), JSON.stringify(res, null, 1));
  console.log('\n점수(심화) ' + res.score + ' / 20');
})().catch(e => { console.error('FATAL', e); process.exit(1); });
