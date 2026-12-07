const H = require('./harness'); const fs = require('fs');
let ok = 0, bad = 0; const check = (c, m) => { if (c) { ok++; console.log('  ✓', m); } else { bad++; console.log('  ✗', m); } };
(async () => {
  const b = await H.chromium.launch();
  const mom = await H.device(b, 'mom');
  await mom.goto(H.BASE + '?new=1&theme=photo', { waitUntil: 'networkidle' }); await mom.click('button[data-act="startday"][data-start="0"]').catch(() => {});
  await mom.click('button[data-act="consent-toggle"]'); await mom.click('button[data-act="create-nosig"]');
  await mom.waitForSelector('.link-box'); const link = (await mom.innerText('.link-box')).trim().replace(/^https?:\/\/[^?]+/, H.BASE);
  const kid = await H.device(b, 'kid');
  await kid.ctx.grantPermissions(['notifications']);
  await kid.addInitScript(() => { try { Object.defineProperty(Notification, 'permission', { get: () => 'granted' }); Notification.requestPermission = () => Promise.resolve('granted'); } catch (e) {} });
  await kid.goto(link, { waitUntil: 'networkidle' }); await kid.waitForTimeout(1500);
  check(!!(await kid.$('button[data-act="remind"]')), '상단에 "알림 설정" 버튼');
  await kid.click('button[data-act="remind"]'); await kid.waitForTimeout(300);
  check(/캘린더에 알림 넣기/.test(await kid.innerText('#sheet')), '알림 시트: 캘린더 알림 + 기기 알림');
  await kid.screenshot({ path: process.argv[2] + '/remind_sheet.png' });
  await kid.click('button[data-act="remind-time"][data-time="21:00"]'); await kid.waitForTimeout(200);
  const [dl] = await Promise.all([kid.waitForEvent('download'), kid.click('button[data-act="remind-ics"]')]);
  const ics = fs.readFileSync(await dl.path(), 'utf8');
  /* v2.8 : 정한 시각이 이미 지났으면 내일부터 — 남은 날 수가 29 또는 30 */
  check(/BEGIN:VCALENDAR/.test(ics) && /RRULE:FREQ=DAILY;COUNT=(29|30)/.test(ics) && /T210000/.test(ics) && /BEGIN:VALARM/.test(ics), '캘린더 파일: 남은 날 매일 21:00 + 알림');
  check(!/#k=|k=[A-Za-z0-9_-]{20}/.test(ics), '캘린더 파일에 초대 열쇠가 들어가지 않음');
  // 기기 알림 켜기 → 지난 시각으로 바꾸면 바로 1회 알림
  await kid.click('button[data-act="remind-on"]'); await kid.waitForTimeout(800);
  const v = await kid.evaluate(() => JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k => /^jaksim301:remind:/.test(k)))));
  check(v && v.on && v.time === '21:00', '기기 알림 켜짐 저장 (' + JSON.stringify(v && { on: v.on, time: v.time }) + ')');
  await kid.evaluate(() => { const k = Object.keys(localStorage).find(k => /^jaksim301:remind:/.test(k)); const v = JSON.parse(localStorage.getItem(k)); v.time = '00:00'; v.notified = ''; localStorage.setItem(k, JSON.stringify(v)); });
  await kid.click('button[data-act="close"]').catch(() => {});
  await kid.evaluate(() => { window.__shown = []; const orig = ServiceWorkerRegistration.prototype.showNotification; ServiceWorkerRegistration.prototype.showNotification = function (t, o) { window.__shown.push(t); return orig.call(this, t, o); }; });
  await kid.evaluate(() => { const ev = new Event('visibilitychange'); document.dispatchEvent(ev); });
  await kid.waitForTimeout(1500);
  const shown = await kid.evaluate(() => window.__shown);
  check(shown.length === 1 && /오늘 인증할 시간/.test(shown[0]), '정한 시각이 지나면 오늘 인증 알림 1회 (' + JSON.stringify(shown) + ')');
  await kid.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await kid.waitForTimeout(800);
  /* v3.3 부터 밤 11시 이후에는 '자정까지 1시간' 2차 알림이 한 번 더 온다 — 그 경우만 2개 허용 */
  const again = await kid.evaluate(() => window.__shown);
  const late = await kid.evaluate(() => new Date().getHours() >= 23);
  check(again.length === 1 || (late && again.length === 2 && /자정까지 1시간/.test(again[1])), '같은 날 두 번 울리지 않음 (' + JSON.stringify(again) + ')');
  await kid.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await kid.waitForTimeout(800);
  check((await kid.evaluate(() => window.__shown.length)) === again.length, '한 번 더 열어도 더 울리지 않음');
  const meta = await kid.evaluate(async () => { const c = await caches.open('jaksim301-meta'); const r = await c.match('./remind.json'); return r ? r.json() : null; });
  check(meta && meta.list && meta.list.length === 1 && !JSON.stringify(meta).match(/token|challenger":"[A-Za-z0-9_-]{24}/), '서비스 워커용 알림 요약 저장 (토큰 없음)');
  const sw = await kid.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); return !!(r && (r.active || r.installing || r.waiting)); });
  check(sw, '서비스 워커 등록');
  // 인증하면 완료 표시
  await kid.click('button[data-act="check"]'); await kid.waitForTimeout(300);
  await kid.setInputFiles('#albumInput', require('path').join(__dirname, '..', '..', 'demo') + '/sample-1.jpg'); await kid.waitForTimeout(900);
  await kid.click('#submitCheck'); await kid.waitForTimeout(1200);
  const v2 = await kid.evaluate(() => JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k => /^jaksim301:remind:/.test(k)))));
  check(v2.done === new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10) /* v3.7.4: 하루는 KST 기준 */, '인증하면 오늘 완료로 표시 → 백그라운드 알림도 안 울림');
  const errs = [mom, kid].flatMap(p => p.errs);
  check(!errs.length, '스크립트 오류 없음 ' + errs.join('|'));
  console.log(`결과: ${ok}개 통과, ${bad}개 실패`);
  await b.close(); await H.pool.end(); process.exit(bad ? 1 : 0);
})();
