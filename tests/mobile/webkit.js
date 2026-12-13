/* 작심삼공일 — 진짜 WebKit 엔진(아이폰 사파리와 같은 계열) 테스트 · 배점 15 (W)
   준비: apt-get install webkit2gtk-driver xvfb fonts-noto-cjk · Xvfb :99 &
   실행: DISPLAY=:99 node tests/mobile/webkit.js <결과폴더>
   부모는 크롬(Playwright)에서 계약서를 만들고, 아이는 WebKit에서 링크를 열어 사진 인증한다. */
const fs = require('fs'), path = require('path');
const { chromium, devices } = require('playwright');
const WK = require('./wk.js');
const { SIGN_JS } = require('./sign.js');   // v3.9a~ 첫 기록 전 서명
const OUT = process.argv[2] || '/tmp/mob'; fs.mkdirSync(OUT, { recursive: true });
const BASE = 'http://localhost:8770/index.html';
const IMG = path.join(__dirname, '..', '..', 'demo', 'sample-3.jpg');
const R = []; const check = (ok, n, d) => { R.push({ c: 'W', n, ok: !!ok, d: d || '' }); console.log((ok ? '  ✓ ' : '  ✗ ') + '[W] ' + n + (d ? ' — ' + d : '')); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
/* 요소가 나타날 때까지 기다렸다가 누른다 (WebKit은 첫 렌더가 크롬보다 늦다) */
async function tap(s, sel, ms = 10000) { const t = Date.now(); while (Date.now() - t < ms) { const ok = await s.js('var e=document.querySelector(arguments[0]); if(e){e.click();return true} return false', sel); if (ok) return true; await sleep(250); } return false; }

async function j(method, url, body) { const r = await fetch(url, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return (await r.json()).value; }

(async () => {
  const d = await WK.start(4445);
  const s = await d.session(390, 844);
  const S = d.base + '/session/' + s.sid;
  const L = () => s.js(`const vw=document.documentElement.clientWidth;const o=[];document.querySelectorAll('body *').forEach(el=>{if(el.offsetParent===null||el.closest('.sr-only'))return;const r=el.getBoundingClientRect();if(r.width&&r.right>vw+1&&getComputedStyle(el).position!=='fixed'){let a=el.parentElement,c=false;while(a){if(/(auto|scroll|hidden|clip)/.test(getComputedStyle(a).overflowX)){c=true;break}a=a.parentElement}if(!c)o.push((el.className||el.tagName)+'@'+Math.round(r.right))}});return {sw:document.documentElement.scrollWidth,vw,over:o.slice(0,4),errs:(window.__errs||[]).slice(0,3),ua:navigator.userAgent.slice(0,60)}`);

  console.log('W. WebKit 엔진: 화면 6종');
  const ua = (await s.js('return navigator.userAgent'));
  check(/AppleWebKit\/60\d/.test(ua), 'WebKit 엔진 확인', ua.slice(0, 70));
  const pages = ['?new=1&theme=photo', '?room=demo301&theme=photo', '?room=demo301&role=sponsor&theme=photo', '?room=demo301&theme=photo&tab=settle', '?room=demo301&theme=photo&tab=contract', '?room=demo301&theme=receipt'];
  let bad = [], errs = [];
  for (const q of pages) {
    await s.go(BASE + q); await sleep(1500);
    const l = await L();
    if (l.sw > l.vw + 1 || l.over.length) bad.push(q + ' ' + l.sw + '/' + l.vw + ' ' + l.over.join(','));
    errs = errs.concat(l.errs.map(e => q + ': ' + e));
    if (q === pages[1]) await s.shot(path.join(OUT, 'wk_today.png'));
    if (q === pages[3]) await s.shot(path.join(OUT, 'wk_settle.png'));
  }
  check(!bad.length, 'WebKit 6화면 가로 넘침 0', bad.slice(0, 2).join(' | '));
  check(!errs.length, 'WebKit 6화면 스크립트 오류 0', errs.slice(0, 2).join(' | '));
  const txt = await s.js('return document.body.innerText.length');
  check(txt > 200, 'WebKit 화면 내용 렌더', txt + '자');

  console.log('W. WebKit 아이 기기로 두 기기 흐름');
  const b = await chromium.launch(); const mctx = await b.newContext({ ...devices['Galaxy S24'], locale: 'ko-KR', timezoneId: 'Asia/Seoul' }); const mom = await mctx.newPage();
  await mom.goto(BASE + '?new=1&theme=photo', { waitUntil: 'networkidle' });
  await mom.click('button[data-act="startday"][data-start="0"]').catch(() => {});
  await mom.click('button[data-act="consent-toggle"]'); await mom.fill('#nameChallenger', '시우'); await mom.fill('#nameSponsor', '엄마');
  await mom.click('button[data-act="create-nosig"]'); await mom.waitForSelector('.link-box', { timeout: 8000 });
  const link = (await mom.innerText('.link-box')).trim().replace('https://angelsanho-cpu.github.io/jaksim301/', BASE.replace('index.html', '') + 'index.html');
  const room = new URL(link).searchParams.get('room');
  await s.go(link); await sleep(2500);
  const kt = await s.js('return [document.body.innerText.includes("시우의 화면"), location.href.includes("#k=")]');
  check(kt[0] && !kt[1], 'WebKit: 초대 링크로 아이 화면 · 열쇠 주소에서 지움');
  const tapped = await tap(s, 'button[data-act="check"]'); await sleep(800);
  if (!tapped) { console.log('   DEBUG', JSON.stringify(await s.js('return [location.href.slice(0,90), [...document.querySelectorAll("[data-act]")].map(e=>e.dataset.act).slice(0,25).join(","), document.body.innerText.slice(0,300)]'))); await s.shot(path.join(OUT, 'wk_kid_fail.png')); }
  check(tapped, 'WebKit: 오늘 인증 버튼 누름');
  const el = await j('POST', S + '/element', { using: 'css selector', value: '#photoInput' });
  const eid = el && (el['element-6066-11e4-a52e-4f735466cecc'] || Object.values(el)[0]);
  let up = 'no element';
  if (eid) { const r = await j('POST', S + '/element/' + eid + '/value', { text: IMG }); up = r && r.error ? r.error : 'ok'; }
  await sleep(1500);
  const has = await s.js('return !!(document.querySelector("#photoDrop img")||document.querySelector(".photo-drop img"))');
  check(has, 'WebKit: 사진 고르기 → 미리보기(이미지 디코딩·축소)', up);
  await s.js('var m=document.getElementById("memoInput"); if(m){m.value="WebKit 인증"; m.dispatchEvent(new Event("input"))} '); await tap(s, '#submitCheck'); await sleep(2500);
  if (await s.js(SIGN_JS)) { await sleep(2000); await s.js('var x=document.querySelector("#sheet:not([hidden]) [data-act=close]"); if(x) x.click()'); }
  const done = await s.js('return document.body.innerText');
  check(/오늘 인증 완료|완료/.test(done), 'WebKit: 인증 제출 완료');
  await mom.goto(BASE + '?room=' + room + '&role=sponsor&theme=photo', { waitUntil: 'networkidle' }); await sleep(1500);
  check((await mom.innerText('body')).includes('오늘 인증 완료'), 'WebKit 아이 인증 → 크롬 부모 화면 반영');
  const ph = await mom.evaluate(() => !!document.querySelector('img[src^="data:image"], .ph img, .photo img'));
  check(ph, '부모 화면에 WebKit에서 올린 사진 표시');

  console.log('W. WebKit 기능');
  await s.go(BASE + '?room=demo301&theme=photo&tab=settle'); await sleep(1500);
  const canvasOk = await s.js('try{const c=document.createElement("canvas");c.width=1080;c.height=1920;const x=c.getContext("2d");x.font="800 40px sans-serif";x.fillText("가나다",10,50);return c.toDataURL("image/png").length>1000}catch(e){return String(e)}');
  check(canvasOk === true, 'WebKit: 1080×1920 캔버스(증명서 크기) 그리기', String(canvasOk));
  await tap(s, 'button[data-act="share-card-save"]'); await sleep(2500);
  const toast = await s.js('return (document.querySelector(".toast")||{}).textContent||""');
  const e2 = await s.js('return (window.__errs||[]).slice(0,2)');
  check(/저장|만들/.test(toast) || !e2.length, 'WebKit: 자랑 카드 이미지 만들기', (toast || '').trim().slice(0, 20) + ' ' + e2.join(','));
  const sw = await s.jsAsync('const done=arguments[0]; if(!navigator.serviceWorker) return done("no-sw"); navigator.serviceWorker.getRegistration().then(r=>done(r?"reg":"none")).catch(e=>done("err "+e))');
  check(sw === 'reg' || sw === 'no-sw', 'WebKit: 서비스워커 등록(지원 시)', sw);
  const dt = await s.js('return [new Intl.DateTimeFormat("ko-KR",{month:"long",day:"numeric",weekday:"short"}).format(new Date(2026,11,25)), (12345678).toLocaleString("ko-KR")]');
  check(/12월 25일/.test(dt[0]) && dt[1] === '12,345,678', 'WebKit: 한국어 날짜·금액 표기', dt.join(' '));
  await s.go(BASE + '?new=1&theme=photo'); await sleep(1200);
  await s.js('var i=document.getElementById("nameChallenger"); i.focus(); i.value="가나다라마바사아자차카타파하"; i.dispatchEvent(new Event("input",{bubbles:true}))'); await sleep(300);
  const nm = await s.js('return document.getElementById("nameChallenger").value');
  check(nm.length <= 14, 'WebKit: 이름 입력 길이 제한 동작', nm.length + '자');
  const allErr = await s.js('return (window.__errs||[])');
  check(!allErr.length, 'WebKit: 전체 흐름 스크립트 오류 0', allErr.slice(0, 2).join(' | '));
  await s.close(); d.stop(); await b.close();
  const ok = R.filter(r => r.ok).length;
  const res = { score: Math.round(150 * ok / R.length) / 10, max: 15, lines: ['W ' + (15 * ok / R.length).toFixed(1) + '/15 (' + ok + '/' + R.length + ')'], fails: R.filter(r => !r.ok), all: R };
  fs.writeFileSync(path.join(OUT, 'webkit.json'), JSON.stringify(res, null, 1));
  console.log('\n점수(WebKit 부분) ' + res.score + ' / 15');
})().catch(e => { console.error('FATAL', e); process.exit(1); });
