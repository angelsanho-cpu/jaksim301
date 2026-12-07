/* 작심삼공일 · 내 폰 점검 (qa.html)
   실기기에서만 알 수 있는 것(브라우저 종류·권한·홈 화면 앱·노치·글꼴 크기·시간대)을 사용자가 직접 확인한다.
   아무 데도 보내지 않는다 — 결과는 화면과 클립보드에만. */
(function () {
  'use strict';
  var ua = navigator.userAgent || '';
  var results = [], manual = [];
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function add(list, tb, st, name, val) {
    list.push({ st: st, name: name, val: val || '' });
    var tr = document.createElement('tr');
    var mark = st === 'ok' ? '✓' : (st === 'warn' ? '△' : '✗');
    tr.innerHTML = '<td class="s ' + st + '">' + mark + '</td><td>' + esc(name) + '</td><td class="v">' + esc(val || '') + '</td>';
    $(tb).appendChild(tr);
  }
  var A = function (st, n, v) { add(results, 'auto', st, n, v); };
  var M = function (st, n, v) { add(manual, 'manual', st, n, v); };

  function browserName() {
    if (/KAKAOTALK/i.test(ua)) return '카카오톡 인앱';
    if (/NAVER\(inapp/i.test(ua)) return '네이버 앱 인앱';
    if (/Instagram|FBAN|FBAV/i.test(ua)) return '인스타·페북 인앱';
    if (/SamsungBrowser\/([\d.]+)/.test(ua)) return '삼성 인터넷 ' + RegExp.$1;
    if (/Whale\/([\d.]+)/.test(ua)) return '네이버 웨일 ' + RegExp.$1;
    if (/CriOS\/([\d.]+)/.test(ua)) return '아이폰 크롬 ' + RegExp.$1;
    if (/EdgA?\/([\d.]+)/.test(ua)) return '엣지 ' + RegExp.$1;
    if (/Chrome\/([\d.]+)/.test(ua)) return '크롬 ' + RegExp.$1;
    if (/Version\/([\d.]+).*Safari/.test(ua)) return '사파리 ' + RegExp.$1;
    return '알 수 없음';
  }
  function osName() {
    if (/iPhone OS ([\d_]+)/.test(ua) || /CPU OS ([\d_]+)/.test(ua)) return 'iOS ' + RegExp.$1.replace(/_/g, '.');
    if (/Android ([\d.]+)/.test(ua)) return 'Android ' + RegExp.$1;
    return navigator.platform || '';
  }
  var isIOS = /iPhone|iPad|iPod/.test(ua);
  var inApp = /KAKAOTALK|NAVER\(inapp|Instagram|FBAN|FBAV|Line\//i.test(ua);
  var standalone = navigator.standalone === true || (window.matchMedia && matchMedia('(display-mode: standalone)').matches);

  async function auto() {
    A('ok', '브라우저', browserName() + ' · ' + osName());
    A(inApp ? 'warn' : 'ok', '인앱 브라우저 여부', inApp ? '인앱이에요 — 기록이 이 앱 안에만 남아요. ⋯ → 다른 브라우저로 열기 권장' : '일반 브라우저');
    A(standalone ? 'ok' : (isIOS ? 'warn' : 'ok'), '홈 화면 앱으로 열림', standalone ? '예' : (isIOS ? '아니요 — 아이폰 알림은 홈 화면 앱에서만 와요' : '아니요(괜찮아요)'));
    var iosVer = /OS (\d+)_(\d+)/.test(ua) ? Number(RegExp.$1) + Number(RegExp.$2) / 100 : 0;
    if (isIOS) A(iosVer >= 16.04 ? 'ok' : 'warn', 'iOS 알림 지원(16.4+)', iosVer ? 'iOS ' + iosVer.toFixed(2).replace(/0$/, '') : '확인 불가');
    A(window.isSecureContext ? 'ok' : 'bad', '보안 연결(https)', String(window.isSecureContext));
    A('serviceWorker' in navigator ? 'ok' : 'bad', '오프라인·홈 화면 앱 지원', 'serviceWorker' in navigator ? '지원' : '미지원');
    try { localStorage.setItem('jaksim301:qa', '1'); localStorage.removeItem('jaksim301:qa'); A('ok', '기기 저장소(localStorage)', '쓰기 가능'); }
    catch (e) { A('bad', '기기 저장소(localStorage)', '쓰기 불가 — 사생활 보호 모드인지 확인: ' + e.name); }
    if (navigator.storage && navigator.storage.estimate) {
      try { var est = await navigator.storage.estimate(); A('ok', '남은 저장 공간', Math.round((est.quota - est.usage) / 1048576) + 'MB'); } catch (e) {}
    }
    if (navigator.storage && navigator.storage.persisted) {
      try { var per = await navigator.storage.persisted(); A(per ? 'ok' : 'warn', '저장소 자동 삭제 보호', per ? '보호됨' : '보호 안 됨(오래 안 열면 브라우저가 지울 수 있어요 · 홈 화면 앱 권장)'); } catch (e) {}
    }
    var tz = ''; try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (e) {}
    var off = -new Date().getTimezoneOffset() / 60;
    A(off === 9 ? 'ok' : 'warn', '시간대', (tz || '?') + ' (UTC' + (off >= 0 ? '+' : '') + off + ')' + (off === 9 ? '' : ' — 앱은 한국 시각 기준으로 하루를 셉니다'));
    var kst = new Date(Date.now() + 9 * 3600e3);
    A('ok', '한국 날짜 계산', kst.getUTCFullYear() + '-' + (kst.getUTCMonth() + 1) + '-' + kst.getUTCDate() + ' ' + kst.getUTCHours() + '시');
    var fmt = ''; try { fmt = (1234567).toLocaleString('ko-KR') + ' · ' + new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric', weekday: 'short' }).format(new Date()); } catch (e) { fmt = 'Intl 오류'; }
    A(/1,234,567/.test(fmt) ? 'ok' : 'bad', '한국어 숫자·날짜 표기', fmt);
    var vw = document.documentElement.clientWidth, dpr = window.devicePixelRatio || 1;
    A(vw >= 320 ? 'ok' : 'warn', '화면 폭', vw + 'px × ' + innerHeight + 'px · 배율 ' + dpr);
    var probe = document.createElement('div');
    probe.style.cssText = 'position:fixed;top:0;left:0;width:1rem;height:1px;padding-bottom:env(safe-area-inset-bottom);padding-top:env(safe-area-inset-top);visibility:hidden';
    document.body.appendChild(probe);
    var cs = getComputedStyle(probe), rem = probe.getBoundingClientRect().width;
    A('ok', '노치·홈 표시줄 여백', '위 ' + parseFloat(cs.paddingTop) + 'px · 아래 ' + parseFloat(cs.paddingBottom) + 'px');
    A(rem <= 20 ? 'ok' : 'warn', '시스템 글꼴 크기', '1rem = ' + rem + 'px' + (rem > 20 ? ' — 큰 글씨 설정이에요. 앱 화면이 잘리지 않는지 봐 주세요' : ''));
    probe.remove();
    A('ok', '다크 모드', window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches ? '켜짐' : '꺼짐');
    var c = navigator.connection || {};
    A(navigator.onLine ? 'ok' : 'bad', '네트워크', (navigator.onLine ? '연결됨' : '끊김') + (c.effectiveType ? ' · ' + c.effectiveType : '') + (c.saveData ? ' · 데이터 절약' : ''));
    A(navigator.mediaDevices && navigator.mediaDevices.getUserMedia ? 'ok' : 'warn', '앱 카메라 지원', navigator.mediaDevices && navigator.mediaDevices.getUserMedia ? '지원' : '미지원 — 사진 고르기로 인증해요');
    A('Notification' in window ? 'ok' : (isIOS ? 'warn' : 'warn'), '알림 지원', 'Notification' in window ? '지원 · 현재 ' + Notification.permission : (isIOS ? '홈 화면 앱에서만 가능' : '미지원 — 캘린더 알림을 쓰세요'));
    var canFiles = false;
    try { canFiles = !!(navigator.canShare && navigator.canShare({ files: [new File(['x'], 'a.png', { type: 'image/png' })] })); } catch (e) {}
    A(navigator.share ? 'ok' : 'warn', '공유 시트', navigator.share ? (canFiles ? '이미지 공유 가능' : '링크만 공유') : '미지원 — 복사로 대신해요');
    A(navigator.clipboard && navigator.clipboard.writeText ? 'ok' : 'warn', '클립보드 복사', navigator.clipboard ? '지원' : '미지원');
    try {
      var cv = document.createElement('canvas'); cv.width = 1080; cv.height = 1920;
      var x = cv.getContext('2d'); x.fillStyle = '#B5342A'; x.fillRect(0, 0, 1080, 1920); x.fillStyle = '#fff'; x.font = '800 80px sans-serif'; x.fillText('작심삼공일', 100, 300);
      var t0 = performance.now();
      await new Promise(function (res, rej) { cv.toBlob(function (b) { b && b.size > 1000 ? res() : rej(new Error('빈 이미지')); }, 'image/png'); });
      var ms = Math.round(performance.now() - t0);
      A(ms < 1500 ? 'ok' : 'warn', '증명서 이미지 만들기(1080×1920)', ms + 'ms');
    } catch (e) { A('bad', '증명서 이미지 만들기(1080×1920)', e.message); }
    var webp = document.createElement('canvas').toDataURL('image/webp').indexOf('image/webp') > 0;
    A('ok', 'WebP 이미지', webp ? '지원' : 'JPEG로 대신해요');
    var mem = navigator.deviceMemory, cores = navigator.hardwareConcurrency;
    if (mem || cores) A(mem && mem < 2 ? 'warn' : 'ok', '기기 성능', (mem ? '메모리 ' + mem + 'GB ' : '') + (cores ? '코어 ' + cores : ''));
    var nav = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
    if (nav) A(nav.domContentLoadedEventEnd < 3000 ? 'ok' : 'warn', '이 페이지 여는 시간', Math.round(nav.domContentLoadedEventEnd) + 'ms');
    var bad = results.filter(function (r) { return r.st === 'bad'; }).length, warn = results.filter(function (r) { return r.st === 'warn'; }).length;
    $('score').textContent = bad ? '문제 ' + bad + '개' : (warn ? '사용 가능 · 확인 ' + warn + '개' : '모두 좋아요');
    $('score').className = 'score ' + (bad ? 'bad' : (warn ? 'warn' : 'ok'));
  }

  $('tCam').addEventListener('click', async function () {
    var v = $('vid');
    try {
      var s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      v.srcObject = s; v.style.display = 'block'; await v.play();
      await new Promise(function (r) { setTimeout(r, 1500); });
      M(v.videoWidth ? 'ok' : 'warn', '카메라', v.videoWidth + '×' + v.videoHeight);
      s.getTracks().forEach(function (t) { t.stop(); }); v.style.display = 'none';
    } catch (e) { M('bad', '카메라', e.name + (inApp ? ' — 인앱 브라우저는 카메라를 막는 경우가 많아요' : ' — 주소창 왼쪽에서 카메라 허용')); }
  });
  $('tNoti').addEventListener('click', async function () {
    if (!('Notification' in window)) { M('warn', '알림', isIOS ? '홈 화면에 추가한 앱에서 다시 시험해 주세요' : '미지원'); return; }
    try {
      var p = await Notification.requestPermission();
      if (p === 'granted') {
        var reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
        if (reg && reg.showNotification) await reg.showNotification('작심삼공일 알림 시험', { body: '이 알림이 보이면 성공이에요' });
        else new Notification('작심삼공일 알림 시험', { body: '이 알림이 보이면 성공이에요' });
        M('ok', '알림', '허용 · 시험 알림을 보냈어요');
      } else M('warn', '알림', p + ' — 휴대폰 설정에서 켜야 해요');
    } catch (e) { M('bad', '알림', e.message); }
  });
  $('tShare').addEventListener('click', async function () {
    if (!navigator.share) { M('warn', '공유', '공유 시트 없음 — 앱은 복사로 대신해요'); return; }
    try { await navigator.share({ title: '작심삼공일 점검', text: '공유 시험이에요', url: location.origin + location.pathname.replace(/qa\.html$/, '') }); M('ok', '공유', '공유 시트 열림'); }
    catch (e) { M(e.name === 'AbortError' ? 'ok' : 'bad', '공유', e.name === 'AbortError' ? '열렸다가 닫음' : e.name); }
  });
  $('tFile').addEventListener('click', function () { $('file').click(); });
  $('file').addEventListener('change', function () {
    var f = this.files && this.files[0]; if (!f) return;
    var img = new Image(), url = URL.createObjectURL(f);
    img.onload = function () { M('ok', '사진 고르기', f.type + ' · ' + Math.round(f.size / 1024) + 'KB · ' + img.naturalWidth + '×' + img.naturalHeight); URL.revokeObjectURL(url); };
    img.onerror = function () { M('bad', '사진 고르기', f.type + ' — 이 형식은 열지 못했어요(HEIC?)'); };
    img.src = url;
  });

  var LIST = [
    '링크를 카카오톡 ‘나에게 보내기’로 보내고, 카톡 안에서 열어 계약서 화면이 뜨는지',
    '같은 링크를 카톡 ⋯ → 다른 브라우저로 열기 → 기록이 그대로인지',
    '아이 화면에서 ‘오늘 인증’ → 사진 찍기 → 제출까지 30초 안에 되는지',
    '메모 칸에 한글을 쓰는 동안 키보드가 입력칸·버튼을 가리지 않는지',
    '부모 폰에서 앱을 다시 열었을 때 아이 인증이 바로 보이는지',
    '비행기 모드에서 앱을 열고 인증 → 비행기 모드 끄면 부모 폰에 올라가는지',
    '다른 앱을 여러 개 열었다가 돌아와도 쓰던 화면이 그대로인지',
    '홈 화면에 추가 → 아이콘으로 열기 → (아이폰) 알림 허용이 되는지',
    '휴대폰 글꼴을 가장 크게 바꿔도 글자가 잘리거나 겹치지 않는지',
    '자랑 카드·증명서 저장 → 사진 앱(갤러리)에 이미지가 들어가는지',
    '화면을 가로로 돌려도 버튼이 가려지지 않는지',
    '다크 모드에서 글자가 잘 보이는지'
  ];
  var box = $('list');
  LIST.forEach(function (t, i) {
    var l = document.createElement('label'); l.className = 'ck';
    l.innerHTML = '<input type="checkbox" id="ck' + i + '"><span>' + (i + 1) + '. ' + esc(t) + '</span>';
    box.appendChild(l);
  });

  $('copy').addEventListener('click', async function () {
    var lines = ['[작심삼공일 기기 점검] ' + new Date().toLocaleString('ko-KR'), ua, ''];
    results.concat(manual).forEach(function (r) { lines.push((r.st === 'ok' ? '✓ ' : r.st === 'warn' ? '△ ' : '✗ ') + r.name + ' : ' + r.val); });
    lines.push('', '점검표');
    LIST.forEach(function (t, i) { lines.push(($('ck' + i).checked ? '☑ ' : '☐ ') + (i + 1) + '. ' + t); });
    var text = lines.join('\n');
    try { await navigator.clipboard.writeText(text); $('copy').textContent = '복사했어요 · 카톡에 붙여 넣어 주세요'; }
    catch (e) {
      var ta = document.createElement('textarea'); ta.value = text; ta.setAttribute('aria-label', '점검 결과'); ta.style.cssText = 'width:100%;height:200px;margin-top:8px';
      $('copy').after(ta); ta.select(); $('copy').textContent = '아래 글을 길게 눌러 복사해 주세요';
    }
  });

  auto().catch(function (e) { A('bad', '점검 중 오류', e.message); });
})();
