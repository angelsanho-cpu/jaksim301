/* 작심삼공일 v3.2 — 첫 페인트 전 부트스트랩
   · index.html 의 인라인 스크립트를 이 파일로 옮겨 CSP 에서 'unsafe-inline' 을 뺀다 (V32-136)
   · 틀 안에 넣어 누르게 하는 것(clickjacking) 차단 (V32-137)
   · 오류는 개수만 세고 내용은 120자까지만 메모리에 둔다 (개인정보 저장 없음)
   이 파일은 app.js·style.css 보다 먼저, 동기로 실행되어야 테마 깜빡임이 없다. */
(function () {
  'use strict';
  /* 다른 사이트 틀 안에 들어가면 최상위로 나간다 */
  /* 안심핑#1 : 최상위 이동은 브라우저가 막는 경우가 많다 — 틀 안이면 화면을 감추고 '새 창에서 열기'만 */
  var framed = false;
  try { framed = window.top !== window.self; } catch (e) { framed = true; }
  if (framed) {
    try { window.top.location = window.self.location; } catch (e) {}
    document.documentElement.style.visibility = 'hidden';
    addEventListener('DOMContentLoaded', function () {
      var a = document.createElement('a');
      a.href = location.href; a.target = '_blank'; a.rel = 'noopener';
      a.textContent = '작심삼공일을 새 창에서 열기';
      a.setAttribute('style', 'visibility:visible;position:fixed;inset:0;display:flex;align-items:center;justify-content:center;background:#111;color:#fff;font:600 18px sans-serif;text-decoration:underline;z-index:2147483647');
      document.body.innerHTML = '';
      document.body.appendChild(a);
    });
  }

  /* 테마·글자 크기·낮 테마를 첫 페인트 전에 결정 */
  try {
    var q = new URLSearchParams(location.search).get('theme');
    var t = q || localStorage.getItem('jaksim301:theme');
    if (t !== 'receipt' && t !== 'photo') t = 'photo';
    document.documentElement.setAttribute('data-theme', t);
    var fs = localStorage.getItem('jaksim301:fs');
    document.documentElement.setAttribute('data-fs', fs === 'large' ? 'large' : 'normal');
    /* v3.8 : 낮/밤 — 고른 적이 없으면 기기 라이트·다크 설정을 따른다 */
    var ds = localStorage.getItem('jaksim301:day');
    var light = !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches);
    var day = t === 'photo' && (ds === '1' || (ds !== '0' && light));
    document.documentElement.setAttribute('data-day', day ? '1' : '0');
    var mc = document.querySelector('meta[name="theme-color"]');
    if (!mc) { mc = document.createElement('meta'); mc.setAttribute('name', 'theme-color'); document.head.appendChild(mc); }
    mc.setAttribute('content', t === 'receipt' ? '#E7E1D4' : (day ? '#F4F1EA' : '#07080B'));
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
