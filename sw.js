/* 작심삼공일 v2.5.1 — 오프라인 셸 + 홈 화면 설치(PWA)
   · 정적 파일만 캐시한다. Supabase(/rest/v1/) 응답은 절대 캐시하지 않는다.
   · 앱 버전을 올릴 때 CACHE 이름과 index.html 의 ?v= 를 함께 올린다. */
var CACHE = 'jaksim301-v251-28';
var ASSETS = [
  './',
  './index.html',
  './app.js?v=28',
  './style.css?v=28',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './icon-512-maskable.png',
  './privacy.html'
];

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(CACHE)
      .then(function (c) { return c.addAll(ASSETS).catch(function () {}); })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys()
      .then(function (keys) {
        return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
      })
      .then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;                 /* 폰트·CDN은 그대로 */
  if (url.pathname.indexOf('/rest/v1/') >= 0) return;              /* 서버 데이터는 캐시 금지 */

  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req).then(function (r) {
        var copy = r.clone();
        caches.open(CACHE).then(function (c) { c.put('./index.html', copy); });
        return r;
      }).catch(function () {
        return caches.match('./index.html').then(function (hit) { return hit || caches.match('./'); });
      })
    );
    return;
  }

  e.respondWith(
    caches.match(req).then(function (hit) {
      if (hit) return hit;
      return fetch(req).then(function (r) {
        if (r && r.ok) {
          var copy = r.clone();
          caches.open(CACHE).then(function (c) { c.put(req, copy); });
        }
        return r;
      });
    })
  );
});
