/* 작심삼공일 v3.2 — 첫 페인트 전 부트스트랩
   · index.html 의 인라인 스크립트를 이 파일로 옮겨 CSP 에서 'unsafe-inline' 을 뺀다 (V32-136)
   · 틀 안에 넣어 누르게 하는 것(clickjacking) 차단 (V32-137)
   · 오류는 개수만 세고 내용은 120자까지만 메모리에 둔다 (개인정보 저장 없음)
   이 파일은 app.js·style.css 보다 먼저, 동기로 실행되어야 테마 깜빡임이 없다. */
(function () {
  'use strict';
  /* 다른 사이트 틀 안에 들어가면 최상위로 나간다 */
  try { if (window.top !== window.self) { window.top.location = window.self.location; } } catch (e) {}

  /* 테마·글자 크기·낮 테마를 첫 페인트 전에 결정 */
  try {
    var q = new URLSearchParams(location.search).get('theme');
    var t = q || localStorage.getItem('jaksim301:theme');
    if (t !== 'receipt' && t !== 'photo') t = 'photo';
    document.documentElement.setAttribute('data-theme', t);
    var fs = localStorage.getItem('jaksim301:fs');
    document.documentElement.setAttribute('data-fs', fs === 'large' ? 'large' : 'normal');
    var day = localStorage.getItem('jaksim301:day') === '1' && t === 'photo';
    document.documentElement.setAttribute('data-day', day ? '1' : '0');
    if (day) {
      var mc = document.createElement('meta');
      mc.setAttribute('name', 'theme-color');
      mc.setAttribute('content', '#F4F1EA');
      document.head.appendChild(mc);
    }
  } catch (e) {
    document.documentElement.setAttribute('data-theme', 'photo');
  }

  /* 오류 개수만 센다 (화면에는 app.js 가 짧게 알린다) */
  window.__errs = [];
  window.__errCount = 0;
  addEventListener('error', function (e) {
    window.__errCount++;
    if (window.__errs.length < 5) window.__errs.push(String(e.message || e).slice(0, 120));
  });
  addEventListener('unhandledrejection', function (e) {
    window.__errCount++;
    if (window.__errs.length < 5) window.__errs.push('rejection: ' + String((e.reason && e.reason.message) || e.reason).slice(0, 120));
  });
})();
