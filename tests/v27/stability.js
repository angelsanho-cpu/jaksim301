const H = require('./harness');
let ok = 0, bad = 0; const check = (c, m) => { if (c) { ok++; console.log('  ✓', m); } else { bad++; console.log('  ✗', m); } };
(async () => {
  const b = await H.chromium.launch();
  // 준비: 부모가 계약 생성, 아이 링크 확보
  const mom = await H.device(b, 'mom');
  await mom.goto(H.BASE + '?new=1&theme=photo', { waitUntil: 'networkidle' }); await mom.click('button[data-act="startday"][data-start="0"]').catch(() => {});
  await mom.click('button[data-act="consent-toggle"]'); await mom.click('button[data-act="create-nosig"]');
  await mom.waitForSelector('.link-box'); const link = (await mom.innerText('.link-box')).trim().replace(/^https?:\/\/[^?]+/, H.BASE);
  const room = new URL(link).searchParams.get('room');
  await mom.click('button[data-act="enter-room"]'); await mom.waitForTimeout(1500);

  console.log('1. 바뀐 게 없을 때 폴링 데이터량');
  H.stats.bytes = 0; H.stats.byFn = {}; await mom.waitForTimeout(20000);
  const fnCalls = JSON.stringify(H.stats.byFn), bytes = H.stats.bytes;
  check((H.stats.byFn.jaksim_pull || 0) === 0 && (H.stats.byFn.jaksim_pull_since || 0) >= 3, '변경분 확인 함수로 폴링: ' + fnCalls);
  check(bytes < 2500, '20초 동안 받은 데이터 ' + bytes + '바이트 (전체 다시 받기 없음)');

  console.log('2. 열 때 서버가 죽어 있다가 살아나면 자동 재연결');
  let down = true;
  const kid = await H.device(b, 'kid', { offline: () => down });
  await kid.goto(link, { waitUntil: 'domcontentloaded' }); await kid.waitForTimeout(2500);
  const t1 = await kid.innerText('body');
  check(/서버에 연결하지 못했어요|인터넷에 연결/.test(t1) && !/찾지 못했어요/.test(t1), '서버 장애 중 처음 열면 "연결 못 함 · 자동 재시도" 안내 ("찾지 못했어요" 아님)');
  down = false; await kid.waitForTimeout(12000);
  const st = await kid.evaluate(() => window.__jaksim.Sync.status);
  check(st === 'live', '서버가 살아나자 새로고침 없이 재연결 (status=' + st + ')');

  console.log('3. 인터넷이 끊긴 상태에서 인증 → 연결되면 자동 저장');
  down = true; await kid.ctx.setOffline(true); await kid.waitForTimeout(800);
  await kid.click('button[data-act="check"]'); await kid.waitForTimeout(400);
  const albumBtn = await kid.$('input[type=file]:not([capture])') || await kid.$('input[type=file]');
  await albumBtn.setInputFiles(require('path').join(__dirname, '..', '..', 'demo') + '/sample-2.jpg'); await kid.waitForTimeout(900);
  await kid.click('#submitCheck'); await kid.waitForTimeout(1500);
  const offTxt = await kid.innerText('body');
  check(/인터넷이 끊겼어요|오프라인|저장 안 됨|기기에/.test(offTxt), '오프라인 안내 표시');
  let r0 = await H.pool.query("select (select count(*) from jsonb_array_elements(ops) e where e->>'k'='check') c from jaksim_room where id=$1", [room]);
  check(Number(r0.rows[0].c) === 0, '오프라인 중에는 서버에 아직 없음');
  /* 오프라인인 채로 앱을 닫았다가(페이지 닫기) 온라인에서 다시 연다 */
  const kidUrl = kid.url(); await kid.close();
  down = false; await kid.ctx.setOffline(false);
  const kidB = await kid.ctx.newPage(); await kidB.goto(kidUrl, { waitUntil: 'networkidle' }); await kidB.waitForTimeout(6000);
  r0 = await H.pool.query("select (select count(*) from jsonb_array_elements(ops) e where e->>'k'='check') c from jaksim_room where id=$1", [room]);
  check(Number(r0.rows[0].c) === 1, '오프라인에서 남긴 인증이 앱을 다시 열자 서버에 저장');
  const ph = await H.pool.query('select count(*) from jaksim_room where id like $1', [room + '~p~%']);
  check(Number(ph.rows[0].count) === 1, '오프라인 때 찍은 사진도 이어서 전송');

  console.log('4. 응답이 멈춘 요청이 있어도 폴링이 계속됨');
  let hang = true;
  const slow = await H.device(b, 'slow', { delay: () => hang ? 20000 : 0 });
  await slow.goto(link, { waitUntil: 'domcontentloaded' }); await slow.waitForTimeout(14000);
  hang = false; await slow.waitForTimeout(14000);
  const st2 = await slow.evaluate(() => window.__jaksim.Sync.status);
  check(st2 === 'live', '12초 시간 제한 뒤 다시 시도해서 연결 (status=' + st2 + ')');

  console.log('5. 휴대폰 시계가 3시간 느려도 기록 순서가 맞음');
  const skewed = await b.newContext({ viewport: { width: 390, height: 844 }, locale: 'ko-KR', timezoneId: 'Asia/Seoul' });
  await H.wire(skewed);
  await skewed.addInitScript(() => { const off = -3 * 3600e3; const N = Date.now; Date.now = () => N() + off; });
  const sk = await skewed.newPage();
  await sk.goto(link, { waitUntil: 'networkidle' }); await sk.waitForTimeout(2000);
  check(/휴대폰 시계가/.test(await sk.innerText('body')), '시계 차이 안내 표시');
  await sk.click('button[data-act="undo"]').catch(() => {}); await sk.waitForTimeout(500);
  await sk.click('button[data-act="undo-yes"]').catch(() => {}); await sk.waitForTimeout(800);
  await sk.click('button[data-act="tab"][data-tab="today"]').catch(() => {});
  await sk.waitForTimeout(2500);
  await mom.reload({ waitUntil: 'networkidle' }); await mom.waitForTimeout(2500);
  const momTxt = await mom.innerText('body');
  check(/아직 인증 전/.test(momTxt), '느린 시계 기기의 "취소"가 부모 화면에서도 인증 뒤에 적용됨');

  const errs = [mom, slow, sk].flatMap(p => p.errs || []).filter(e => !/ERR_|net::|Failed to fetch|AbortError|aborted/.test(e));
  check(errs.length === 0, '스크립트 오류 없음' + (errs.length ? ' → ' + errs.join(' | ') : ''));
  console.log(`\n결과: ${ok}개 통과, ${bad}개 실패`);
  await b.close(); await H.pool.end(); process.exit(bad ? 1 : 0);
})();
