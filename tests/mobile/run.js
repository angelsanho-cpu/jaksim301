/* 작심삼공일 출시 전 '실기기 근접' 모바일 테스트 (Chromium 기기 프로필)
   서버: node tests/mobile/server.js 8770 mob   (로컬 PostgreSQL에 v3.5 SQL 적용된 DB)
   실행: LANG=C.UTF-8 node tests/mobile/run.js <결과폴더>   (C 로케일이면 크롬이 한글 파일 이름을 'download'로 바꾼다 — 실기기와 다름)
   항목별 배점(합 85) — WebKit 엔진(15점)은 tests/mobile/webkit.js 가 채점한다.
     M 기기 매트릭스 15 · F 두 기기 핵심 흐름 20 · S 느린 폰·느린 망 10 · O 오프라인·복귀·업데이트 10
     A 다크·큰 글씨·대비·터치 10 · K 키보드·한글 조합 5 · I 카톡·삼성·웨일 인앱 5 · T 안정성 10 */
const { chromium, devices } = require('playwright');
const fs = require('fs'), path = require('path');
const { signIfAsked, closeSheet, SIGN_JS } = require('./sign.js');   // v3.9a~ 첫 기록 전 서명
const OUT = process.argv[2] || '/tmp/mob'; fs.mkdirSync(OUT, { recursive: true });
const BASE = 'http://localhost:8770/index.html';
const NET = q => fetch('http://localhost:8770/__net?' + q).then(r => r.json());
const W = { M: 15, F: 20, S: 10, O: 10, A: 10, K: 5, I: 5, T: 10 };
const R = []; // {c, n, ok, d}
const check = (c, ok, n, d) => { R.push({ c, n, ok: !!ok, d: d || '' }); console.log((ok ? '  ✓ ' : '  ✗ ') + '[' + c + '] ' + n + (d ? ' — ' + d : '')); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const IMG = path.join(__dirname, '..', '..', 'demo', 'sample-3.jpg');

const KO = { locale: 'ko-KR', timezoneId: 'Asia/Seoul' };
const UA_SAMSUNG = 'Mozilla/5.0 (Linux; Android 14; SM-S921N) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36';
const UA_WHALE = 'Mozilla/5.0 (Linux; Android 14; SM-S921N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Whale/3.28.0 Mobile Safari/537.36';
const UA_KAKAO_A = 'Mozilla/5.0 (Linux; Android 14; SM-S921N Build/UP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/128.0.0.0 Mobile Safari/537.36;KAKAOTALK 2410870';
const UA_KAKAO_I = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 KAKAOTALK 10.9.0';
const MATRIX = [
  ['Galaxy S24', devices['Galaxy S24']], ['Galaxy A55', devices['Galaxy A55']], ['Galaxy Z Flip 6', devices['Galaxy Z Flip 6']],
  ['Galaxy Z Fold 6 Cover', devices['Galaxy Z Fold 6 Cover']], ['Galaxy Z Fold 6 펼침', devices['Galaxy Z Fold 6']],
  ['Galaxy S9+ (구형 320px)', devices['Galaxy S9+']], ['iPhone SE', devices['iPhone SE']], ['iPhone 13 Mini', devices['iPhone 13 Mini']],
  ['iPhone 15', devices['iPhone 15']], ['iPhone 15 Pro Max', devices['iPhone 15 Pro Max']], ['Pixel 7', devices['Pixel 7']], ['iPad Mini', devices['iPad Mini']]
];

async function newDev(b, desc, extra) {
  const o = { ...desc, ...KO, permissions: ['clipboard-read', 'clipboard-write'], ...(extra || {}) };
  const ctx = await b.newContext(o);
  const p = await ctx.newPage(); p.errs = []; p.cerr = [];
  p.on('pageerror', e => p.errs.push(e.message));
  p.on('console', m => { if (m.type() === 'error' && !/favicon|ERR_|Failed to load resource|net::/.test(m.text())) p.cerr.push(m.text()); });
  return { ctx, p };
}
const txt = p => p.evaluate(() => document.body.innerText);
async function layout(p) {
  return p.evaluate(() => {
    const vw = document.documentElement.clientWidth, out = { sw: document.documentElement.scrollWidth, vw, over: [], small: 0, txt: 0, taps: [], clip: [] };
    document.querySelectorAll('body *').forEach(el => {
      if (el.offsetParent === null && getComputedStyle(el).position !== 'fixed') return;
      const r = el.getBoundingClientRect(); if (!r.width || !r.height) return;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.opacity === '0') return;
      if (el.closest('.sr-only,[class*=visually-hidden]')) return;
      if (r.right > vw + 1 && cs.position !== 'fixed' && !el.closest('[class*=scroll],[class*=chips],[class*=row-x],.hscroll,pre,.tabbar')) {
        let a = el.parentElement, clipped = false;
        while (a) { const ac = getComputedStyle(a); if (/(auto|scroll|hidden|clip)/.test(ac.overflowX)) { clipped = true; break; } a = a.parentElement; }
        if (!clipped) out.over.push((el.className || el.tagName) + '@' + Math.round(r.right));
      }
      const own = Array.from(el.childNodes).some(n => n.nodeType === 3 && n.textContent.trim());
      if (own) { out.txt++; if (parseFloat(cs.fontSize) < 12) out.small++;
        if (el.scrollWidth > el.clientWidth + 2 && cs.overflow === 'hidden' && cs.textOverflow !== 'ellipsis' && cs.whiteSpace === 'nowrap') out.clip.push(el.textContent.trim().slice(0, 16)); }
      if (el.matches('button, a[href], [data-act], input[type=checkbox], select') && !el.closest('.chips,.emoji-row')) {
        const h = Math.max(r.height, parseFloat(cs.minHeight) || 0);
        if (h < 32 || r.width < 32) out.taps.push((el.dataset.act || el.textContent.trim().slice(0, 10)) + ':' + Math.round(r.width) + 'x' + Math.round(r.height));
      }
    });
    out.over = out.over.slice(0, 6); out.taps = out.taps.slice(0, 8); out.clip = out.clip.slice(0, 5);
    return out;
  });
}

/* 부모가 만들고 링크 받기 */
async function createRoom(p, names) {
  await p.goto(BASE + '?new=1&theme=photo', { waitUntil: 'networkidle' });
  await p.click('button[data-act="startday"][data-start="0"]').catch(() => {});
  await p.click('button[data-act="consent-toggle"]');
  await p.fill('#nameChallenger', names[0]); await p.fill('#nameSponsor', names[1]);
  await p.click('button[data-act="create-nosig"]');
  await p.waitForSelector('.link-box', { timeout: 8000 });
  const link = (await p.innerText('.link-box')).trim();
  return link.replace('https://angelsanho-cpu.github.io/jaksim301/', BASE.replace('index.html', '') + 'index.html');
}
async function kidCheck(p, memo) {
  await p.click('button[data-act="check"]'); await sleep(400);
  await p.setInputFiles('#photoInput', IMG); await sleep(900);
  if (memo != null) await p.fill('#memoInput', memo);
  await p.click('#submitCheck'); await sleep(1500);
  if (await signIfAsked(p)) await closeSheet(p);
}

(async () => {
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  await NET('ms=0&down=0');

  console.log('M. 기기 매트릭스 (12종 × 6화면)');
  const PAGES = ['?new=1&theme=photo', '?room=demo301&theme=photo', '?room=demo301&role=sponsor&theme=photo', '?room=demo301&theme=photo&tab=settle', '?room=demo301&theme=photo&tab=contract', '?room=demo301&theme=receipt'];
  let mBad = 0, mTot = 0, mErr = 0;
  for (const [name, d] of MATRIX) {
    const { ctx, p } = await newDev(b, d);
    const probs = [];
    for (const q of PAGES) {
      await p.goto(BASE + q, { waitUntil: 'networkidle' }).catch(() => {}); await sleep(500);
      const L = await layout(p); mTot++;
      const bad = L.sw > L.vw + 1 || L.over.length || L.clip.length;
      if (bad) { mBad++; probs.push(q + ' sw=' + L.sw + '/' + L.vw + ' ' + L.over.concat(L.clip).join(',')); }
      if (q === PAGES[1]) await p.screenshot({ path: path.join(OUT, 'm_' + name.replace(/[^\w]+/g, '_') + '.png') });
    }
    mErr += p.errs.length;
    check('M', !probs.length, name + ' 가로 넘침·잘림 0', probs.slice(0, 2).join(' | '));
    await ctx.close();
  }
  check('M', mErr === 0, '12기기 × 6화면 스크립트 오류 0', mErr + '건');

  console.log('F. 두 기기 핵심 흐름 (부모 Galaxy S24 ↔ 아이 iPhone 13)');
  const mom = await newDev(b, devices['Galaxy S24']); const kid = await newDev(b, devices['iPhone 13']);
  const link = await createRoom(mom.p, ['서준', '엄마']);
  check('F', /role=challenger/.test(link) && /#k=/.test(link), '부모가 계약서 만들고 초대 링크 받음');
  await mom.p.click('button[data-act="enter-room"]'); await sleep(1200);
  await kid.p.goto(link, { waitUntil: 'networkidle' }); await sleep(1500);
  check('F', (await txt(kid.p)).includes('서준의 화면') && !kid.p.url().includes('#k='), '아이가 링크로 도전자 화면 · 주소창 열쇠 지움');
  await kidCheck(kid.p, '책 20분');
  check('F', /오늘 인증 완료|인증했어요|완료/.test(await txt(kid.p)), '아이 사진 인증 완료 화면');
  /* 부모 화면: 새로고침 없이 화면 복귀(visibility)만으로 반영 */
  await mom.p.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await sleep(2500);
  check('F', (await txt(mom.p)).includes('오늘 인증 완료'), '부모 화면에 새로고침 없이 인증 반영(화면 복귀 동기화)');
  /* 부모 확인 도장 */
  const ap = await mom.p.$('button[data-act="approve"]');
  if (ap) { await ap.click(); await sleep(1200); await signIfAsked(mom.p); }
  check('F', !!ap, '부모 확인 도장 버튼 존재·누름');
  await kid.p.reload({ waitUntil: 'networkidle' }); await sleep(1500);
  check('F', kid.p.errs.length === 0 && mom.p.errs.length === 0, '두 기기 스크립트 오류 0', kid.p.errs.concat(mom.p.errs).slice(0, 2).join(' | '));
  /* 정산·증명서 이미지 생성(캔버스) */
  await mom.p.goto(BASE + '?room=demo301&theme=photo&tab=settle', { waitUntil: 'networkidle' }); await sleep(800);
  const dl = mom.p.waitForEvent('download', { timeout: 8000 }).catch(() => null);
  /* v3.8 정산 탭은 접이식 — 보이는 저장 버튼을 고르고, 없으면 접힌 묶음을 펼친 뒤 다시 찾는다 */
  const SAVE = 'button[data-act="share-card-save"]:visible, button[data-act="save-card"]:visible';
  for (let i = 0; i < 5 && !(await mom.p.locator(SAVE).count()); i++) { const f = mom.p.locator('button.fold-row:not(.open)').first(); if (!(await f.count())) break; await f.click().catch(() => {}); await sleep(300); } /* 펼치면 화면이 다시 그려지므로 매번 새로 찾는다 */
  const cardBtn = mom.p.locator(SAVE).first();
  if (await cardBtn.count()) await cardBtn.click();
  const d1 = await dl;
  check('F', !!d1, '자랑 카드 이미지 저장(다운로드) 동작', d1 ? d1.suggestedFilename() : '다운로드 없음');
  if (d1) check('F', /\.(png|jpe?g)$/i.test(d1.suggestedFilename()) && !/^download$/.test(d1.suggestedFilename()), '저장 파일 이름·확장자 정상', d1.suggestedFilename());
  await mom.ctx.close(); await kid.ctx.close();

  console.log('S. 느린 폰(CPU 6배 느림) + 느린 망(지연 400ms·1.6Mbps)');
  {
    const { ctx, p } = await newDev(b, devices['Galaxy A55']);
    const cdp = await ctx.newCDPSession(p);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 });
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 400, downloadThroughput: 200 * 1024, uploadThroughput: 90 * 1024 });
    const t0 = Date.now();
    await p.goto(BASE + '?room=demo301&theme=photo', { waitUntil: 'commit' });
    await p.waitForFunction(() => !!document.body && /인증|30일/.test((document.querySelector('main') || document.body).innerText), null, { timeout: 20000 }).catch(() => {});
    const first = Date.now() - t0;
    check('S', first < 6000, '첫 화면 내용 표시 < 6초 (느린 폰·첫 방문)', first + 'ms');
    await sleep(3000); /* 서비스워커가 설치·제어할 시간 (실제 재방문은 몇 분~며칠 뒤) */
    const t1 = Date.now(); await p.reload({ waitUntil: 'commit' });
    await p.waitForFunction(() => !!document.body && /인증|30일/.test((document.querySelector('main') || document.body).innerText), null, { timeout: 20000 }).catch(() => {});
    const second = Date.now() - t1;
    check('S', second < 3000, '재방문(캐시) 표시 < 3초', second + 'ms');
    const lt = await p.evaluate(() => performance.getEntriesByType('longtask').length).catch(() => 0);
    /* 느린 서버 응답(1.5초)에서 인증 */
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    const m2 = await newDev(b, devices['Galaxy S24']);
    const lk = await createRoom(m2.p, ['하린', '아빠']);
    await NET('ms=1500');
    const t2 = Date.now();
    await p.goto(lk, { waitUntil: 'commit' });
    await p.waitForSelector('button[data-act="check"]', { timeout: 25000 }).catch(() => {});
    check('S', !!(await p.$('button[data-act="check"]')), '서버가 1.5초씩 늦어도 아이 화면 열림', (Date.now() - t2) + 'ms');
    await kidCheck(p, null); await sleep(2500);
    await NET('ms=0');
    const st = await p.evaluate(() => (document.querySelector('.sync-dot,.sync,[class*=sync]') || {}).textContent || '');
    check('S', /오늘 인증 완료|인증했어요|완료/.test(await txt(p)), '느린 서버에서도 인증 완료', st.trim().slice(0, 20));
    check('S', p.errs.length === 0, '느린 환경 스크립트 오류 0', p.errs.slice(0, 2).join(' | '));
    await m2.ctx.close(); await ctx.close();
  }

  console.log('O. 오프라인 · 복귀 · 업데이트');
  {
    const m = await newDev(b, devices['Galaxy S24']);
    const lk = await createRoom(m.p, ['도윤', '엄마']);
    const k = await newDev(b, devices['iPhone 15']);
    await k.p.goto(lk, { waitUntil: 'networkidle' }); await sleep(2500);
    const swOk = await k.p.evaluate(async () => !!(await navigator.serviceWorker.getRegistration()));
    check('O', swOk, '서비스워커 등록(홈 화면 앱·오프라인 셸)');
    await k.p.reload({ waitUntil: 'networkidle' }); await sleep(1200);
    await k.ctx.setOffline(true);
    await k.p.reload({ waitUntil: 'domcontentloaded' }).catch(() => {}); await sleep(2000);
    const offTxt = await txt(k.p).catch(() => '');
    check('O', /도윤|인증/.test(offTxt), '비행기 모드에서 새로고침해도 앱 화면이 뜸', offTxt.slice(0, 30).replace(/\s+/g, ' '));
    await kidCheck(k.p, '오프라인');
    const pend = await k.p.evaluate(() => document.body.innerText);
    check('O', /보내지 못|연결되면|오프라인|저장해 뒀|대기/.test(pend) || /오늘 인증 완료/.test(pend), '오프라인 인증은 기기에 저장·안내');
    await k.ctx.setOffline(false); await k.p.evaluate(() => window.dispatchEvent(new Event('online'))); await sleep(4000);
    const room = new URL(lk).searchParams.get('room');
    await m.p.goto(BASE + '?room=' + room + '&role=sponsor&theme=photo', { waitUntil: 'networkidle' }); await sleep(2000);
    check('O', (await txt(m.p)).includes('오늘 인증 완료'), '온라인 복귀 후 부모 기기에 자동 반영');
    /* 서버 끊김(요청 실패) → 재시도 */
    await NET('down=1'); await sleep(200);
    await m.p.reload({ waitUntil: 'domcontentloaded' }).catch(() => {}); await sleep(2500);
    const downTxt = await txt(m.p);
    check('O', /도윤/.test(downTxt) && m.p.errs.length === 0, '서버 장애 중에도 화면 유지·오류 없음', /연결|다시|오프라인/.test(downTxt) ? '안내 있음' : '안내 문구 없음');
    await NET('down=0');
    /* bfcache: 다른 페이지 갔다 뒤로 */
    await m.p.goto(BASE.replace('index.html', 'privacy.html')); await m.p.goBack(); await sleep(1500);
    check('O', /도윤|인증/.test(await txt(m.p)), '뒤로 가기로 돌아와도 화면 정상');
    /* 업데이트: sw.js 가 바뀌면 '새 버전' 안내 */
    await fetch('http://localhost:8770/__swbump?on=1');
    await m.p.reload({ waitUntil: 'networkidle' }); await sleep(1500);
    await m.p.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); if (r) await r.update(); }); await sleep(3500);
    const upd = await m.p.evaluate(() => document.body.innerText);
    check('O', /새 버전|업데이트|새로 고침|새로고침/.test(upd), '새 버전 배포 시 화면에 업데이트 안내');
    await fetch('http://localhost:8770/__swbump?on=0');
    await m.ctx.close(); await k.ctx.close();
  }

  console.log('A. 다크 모드 · 큰 글씨 · 대비 · 터치 크기');
  {
    const { ctx, p } = await newDev(b, devices['Galaxy S24'], { colorScheme: 'dark' });
    let lowC = [], smallPct = [], tapBad = [];
    for (const q of ['?room=demo301&theme=photo', '?room=demo301&role=sponsor&theme=photo', '?room=demo301&theme=photo&tab=settle', '?new=1&theme=photo']) {
      await p.goto(BASE + q, { waitUntil: 'networkidle' }); await sleep(500);
      const c = await p.evaluate(() => {
        const lum = rgb => { const a = rgb.match(/[\d.]+/g).slice(0, 3).map(v => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }); return .2126 * a[0] + .7152 * a[1] + .0722 * a[2]; };
        const bgOf = el => { while (el) { const c = getComputedStyle(el).backgroundColor; const m = c.match(/[\d.]+/g); if (m && (m.length < 4 || +m[3] > .5)) return c; el = el.parentElement; } return 'rgb(255,255,255)'; };
        const bad = [];
        document.querySelectorAll('main *, header *, nav *').forEach(el => {
          if (el.offsetParent === null) return;
          if (!Array.from(el.childNodes).some(n => n.nodeType === 3 && n.textContent.trim())) return;
          const cs = getComputedStyle(el); if (cs.opacity === '0' || el.closest('[disabled],.disabled')) return;
          const a = lum(cs.color), b2 = lum(bgOf(el)); const r = (Math.max(a, b2) + .05) / (Math.min(a, b2) + .05);
          const big = parseFloat(cs.fontSize) >= 18.66 || (parseFloat(cs.fontSize) >= 14 && +cs.fontWeight >= 700);
          if (r < (big ? 3 : 4.5)) bad.push(el.textContent.trim().slice(0, 12) + ':' + r.toFixed(1));
        });
        return bad;
      });
      lowC = lowC.concat(c.map(x => q.slice(0, 22) + ' ' + x));
      const L = await layout(p); smallPct.push(Math.round(100 * L.small / Math.max(1, L.txt))); tapBad = tapBad.concat(L.taps);
    }
    await p.screenshot({ path: path.join(OUT, 'a_dark.png') });
    check('A', lowC.length <= 3, '다크 모드 글자 대비 WCAG 미달 ≤ 3곳', lowC.length + '곳 ' + lowC.slice(0, 4).join(' / '));
    check('A', Math.max(...smallPct) <= 5, '12px 미만 글자 비율 ≤ 5%', smallPct.join('/') + '%');
    check('A', tapBad.length <= 4, '32px 미만 터치 대상 ≤ 4개', tapBad.length + '개 ' + tapBad.slice(0, 5).join(' '));
    await ctx.close();
    /* 가장 큰 글씨 + 좁은 화면 */
    const z = await newDev(b, devices['Galaxy Z Fold 6 Cover']);
    await z.p.goto(BASE + '?room=demo301&theme=photo', { waitUntil: 'networkidle' });
    await z.p.evaluate(() => { try { localStorage.setItem('jaksim301:fs', 'xlarge'); } catch (e) {} });
    let zb = [];
    for (const q of ['?room=demo301&theme=photo', '?room=demo301&theme=photo&tab=settle', '?room=demo301&theme=photo&tab=contract', '?new=1&theme=photo']) {
      await z.p.goto(BASE + q, { waitUntil: 'networkidle' }); await sleep(500);
      const L = await layout(z.p); if (L.sw > L.vw + 1 || L.over.length) zb.push(q + ':' + L.sw + ' ' + L.over.join(','));
    }
    const fsNow = await z.p.evaluate(() => document.documentElement.dataset.fs || '');
    await z.p.screenshot({ path: path.join(OUT, 'a_xlarge_fold.png') });
    check('A', zb.length === 0, '아주 큰 글씨 + 폴드 커버(344px)에서 넘침 0', 'fs=' + fsNow + ' ' + zb.slice(0, 2).join(' | '));
    /* 시스템 글꼴 확대(브라우저 최소 글꼴 크기 → 루트 130%) */
    await z.p.addStyleTag({ content: 'html{font-size:130% !important}' });
    const L2 = await layout(z.p);
    check('A', L2.sw <= L2.vw + 1, '시스템 글꼴 130%에서도 가로 넘침 0', 'sw=' + L2.sw + '/' + L2.vw);
    await z.ctx.close();
  }

  console.log('K. 키보드 · 한글 조합 입력');
  {
    const m = await newDev(b, devices['Galaxy S24']);
    const lk = await createRoom(m.p, ['지아', '아빠']);
    const k = await newDev(b, devices['Galaxy S24']);
    await k.p.goto(lk, { waitUntil: 'networkidle' }); await sleep(1200);
    await k.p.click('button[data-act="check"]'); await sleep(400);
    await k.p.setInputFiles('#photoInput', IMG); await sleep(800);
    /* 가상 키보드가 올라온 것처럼 화면 높이를 줄인다 (412×915 → 412×520) */
    await k.p.setViewportSize({ width: 412, height: 520 });
    await k.p.focus('#memoInput'); await sleep(300);
    const vis = await k.p.evaluate(() => { const i = document.getElementById('memoInput').getBoundingClientRect(); const s = document.getElementById('submitCheck').getBoundingClientRect(); const H = (window.visualViewport || window).height || innerHeight;
      return { inp: i.top >= 0 && i.bottom <= H, btnReach: s.bottom <= document.documentElement.scrollHeight + 1 }; });
    check('K', vis.inp, '키보드가 올라와도 입력칸이 화면 안에 보임');
    /* 한글 조합(IME): 'ㅊ→채→책' 조합 중 Enter가 제출되면 안 됨 */
    const cdp = await k.ctx.newCDPSession(k.p);
    await cdp.send('Input.imeSetComposition', { text: '책', selectionStart: 1, selectionEnd: 1 });
    await k.p.keyboard.press('Enter').catch(() => {}); await sleep(300);
    const stillOpen = await k.p.$('#submitCheck');
    await cdp.send('Input.insertText', { text: '책 읽음' });
    await sleep(200);
    const val = await k.p.inputValue('#memoInput').catch(() => '');
    check('K', !!stillOpen, '한글 조합 중 Enter는 제출하지 않음');
    check('K', /책/.test(val) && !/책책/.test(val), '한글 조합 입력 값 정상(중복 없음)', JSON.stringify(val));
    await k.p.setViewportSize({ width: 412, height: 915 });
    await k.p.click('#submitCheck'); await sleep(1500);
    if (await signIfAsked(k.p)) await closeSheet(k.p);
    check('K', /오늘 인증 완료|완료/.test(await txt(k.p)), '키보드 입력 후 제출 완료');
    await m.ctx.close(); await k.ctx.close();
  }

  console.log('I. 카카오톡 · 삼성 인터넷 · 웨일');
  for (const [nm, ua, d] of [['카톡 인앱(안드로이드)', UA_KAKAO_A, devices['Galaxy S24']], ['카톡 인앱(아이폰)', UA_KAKAO_I, devices['iPhone 15']], ['삼성 인터넷', UA_SAMSUNG, devices['Galaxy S24']], ['네이버 웨일', UA_WHALE, devices['Galaxy S24']]]) {
    const { ctx, p } = await newDev(b, { ...d, userAgent: ua });
    if (/KAKAO/.test(ua)) await p.addInitScript(() => { try { delete Navigator.prototype.share; delete Navigator.prototype.canShare; } catch (e) {} });
    const lk = await createRoom(p, ['유나', '엄마']);
    let ok = /#k=/.test(lk);
    /* 공유 API가 없을 때 '복사'로 대체 */
    const inv = await p.$('button[data-act="copy-invite"], button[data-act="share-invite"]');
    if (inv) { await inv.click(); await sleep(500); }
    const clip = await p.evaluate(() => navigator.clipboard.readText().catch(() => '')).catch(() => '');
    check('I', ok && (/#k=|room=/.test(clip) || !inv), nm + ': 계약서 만들기 + 초대 링크 복사', clip ? '복사됨' : '복사 안 됨');
    check('I', p.errs.length === 0, nm + ': 스크립트 오류 0', p.errs.slice(0, 1).join(''));
    await ctx.close();
  }

  console.log('T. 안정성 (반복 사용 · 메모리 · 콘솔)');
  {
    const { ctx, p } = await newDev(b, devices['Galaxy A55']);
    await p.goto(BASE + '?room=demo301&theme=photo', { waitUntil: 'networkidle' });
    const cdp = await ctx.newCDPSession(p); await cdp.send('Performance.enable');
    const heap = async () => { await cdp.send('HeapProfiler.collectGarbage').catch(() => {}); const m = await cdp.send('Performance.getMetrics'); return m.metrics.find(x => x.name === 'JSHeapUsedSize').value; };
    const h0 = await heap();
    for (let i = 0; i < 40; i++) {
      const tab = ['today', 'settle', 'contract', 'today'][i % 4];
      await p.click('button[data-act="tab"][data-tab="' + tab + '"]').catch(() => {});
      await sleep(60);
    }
    const h1 = await heap();
    check('T', h1 < h0 * 1.6 + 3e6, '탭 40번 전환 후 메모리 증가 제한', Math.round(h0 / 1e6) + '→' + Math.round(h1 / 1e6) + 'MB');
    for (let i = 0; i < 8; i++) { await p.reload({ waitUntil: 'domcontentloaded' }); await sleep(250); }
    check('T', p.errs.length === 0, '연속 새로고침 8회 + 탭 전환 40회 스크립트 오류 0', p.errs.slice(0, 2).join(' | '));
    check('T', p.cerr.length === 0, '콘솔 오류 0', p.cerr.slice(0, 2).join(' | '));
    const lsKeys = await p.evaluate(() => { let n = 0; for (let i = 0; i < localStorage.length; i++) n += (localStorage.getItem(localStorage.key(i)) || '').length; return n; });
    check('T', lsKeys < 2e6, '기기 저장소 사용량 적정(<2MB)', Math.round(lsKeys / 1024) + 'KB');
    await ctx.close();
  }

  await b.close();
  /* 채점 */
  const by = {}; R.forEach(r => { (by[r.c] = by[r.c] || []).push(r); });
  let score = 0; const lines = [];
  for (const c of Object.keys(W)) { const a = by[c] || []; const s = a.length ? W[c] * a.filter(r => r.ok).length / a.length : 0; score += s; lines.push(c + ' ' + s.toFixed(1) + '/' + W[c] + ' (' + a.filter(r => r.ok).length + '/' + a.length + ')'); }
  const res = { score: Math.round(score * 10) / 10, max: 85, lines, fails: R.filter(r => !r.ok), all: R };
  fs.writeFileSync(path.join(OUT, 'chromium.json'), JSON.stringify(res, null, 1));
  console.log('\n점수(Chromium 부분) ' + res.score + ' / 85\n  ' + lines.join('\n  '));
})().catch(e => { console.error('FATAL', e); process.exit(1); });
