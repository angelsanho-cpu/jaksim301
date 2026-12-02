/* 작심삼공일 UI 스모크 테스트 (서버 없이)
   실행:  python3 -m http.server 8765  (저장소 루트에서)
          node tests/ui-smoke.js
   확인:  주요 화면 10개가 스크립트 오류 없이 열리는지, 글자 크기 11px 미만이 없는지,
          한글에 나눔고딕코딩(코딩용 고정폭)이 쓰이지 않는지, 데모 방이 서버에 쓰지 않는지 */
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://localhost:8765/index.html';
const PAGES = [
  '?theme=photo', '?theme=receipt',
  '?room=demo301&theme=photo', '?room=demo301&theme=receipt',
  '?room=demo301&role=sponsor&theme=photo',
  '?room=demo301&theme=photo&tab=settle', '?room=demo301&theme=receipt&tab=settle',
  '?room=demo301&theme=photo&tab=contract',
  '?new=1&theme=photo', '?new=1&theme=receipt'
];
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 } });
  let wrote = false, fail = 0;
  await ctx.route(/supabase\.co/, r => {
    const q = r.request();
    if (q.method() !== 'GET' || /rpc\//.test(q.url())) { if (/jaksim_push|jaksim301_rooms/.test(q.url()) && q.method() !== 'GET') wrote = true; return r.abort(); }
    return r.continue();
  });
  for (const q of PAGES) {
    const p = await ctx.newPage(); const errs = [];
    p.on('pageerror', e => errs.push(e.message));
    await p.goto(BASE + q, { waitUntil: 'networkidle' }).catch(() => {});
    await p.waitForTimeout(800);
    const r = await p.evaluate(() => {
      let small = [], nanum = 0;
      document.querySelectorAll('body *').forEach(el => {
        if (!el.childNodes.length || el.offsetParent === null) return;
        const hasText = Array.from(el.childNodes).some(n => n.nodeType === 3 && n.textContent.trim());
        if (!hasText) return;
        const cs = getComputedStyle(el);
        if (parseFloat(cs.fontSize) < 11) small.push(el.className + ':' + cs.fontSize);
        if (/Nanum Gothic Coding/i.test(cs.fontFamily)) nanum++;
      });
      return { small: small.slice(0, 5), nanum };
    });
    const okp = !errs.length && !r.small.length && !r.nanum;
    if (!okp) fail++;
    console.log((okp ? '✓ ' : '✗ ') + q + (errs.length ? ' 오류:' + errs.join('|') : '') + (r.small.length ? ' 11px 미만:' + r.small.join(',') : '') + (r.nanum ? ' 나눔고딕코딩:' + r.nanum : ''));
    await p.close();
  }
  const p = await ctx.newPage();
  await p.goto(BASE + '?room=demo301&theme=photo', { waitUntil: 'networkidle' }).catch(() => {});
  await p.waitForTimeout(800);
  await p.click('button[data-act="skip"]').catch(() => {});
  await p.waitForTimeout(600);
  console.log((wrote ? '✗' : '✓') + ' 데모 방은 서버에 쓰지 않음'); if (wrote) fail++;
  await b.close();
  console.log(fail ? `\n실패 ${fail}건` : '\n모두 통과');
  process.exit(fail ? 1 : 0);
})();
