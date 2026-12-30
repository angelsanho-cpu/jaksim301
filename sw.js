/* 작심삼공일 v3.11.2 — v3.11.2 교정 카피(닷뚜기 v1.0) : 겨울방학 배너 「새해 30일 약속 · 1/3 정식 오픈 예정」 · 홈 CTA 「무료 계약서 만들기」+「예시 계약 둘러보기」 · 무료/로그인 역할 분리 안내 · 사진 보관 400일↔증인 링크 60일 구분 · 체크/사진 동의문 분기 · 사진 인증 점검 중 안내 · 금액 step=1 정합 · 그 전 v3.11.1 첫 화면 로그인 칸 → 상단 헤더 오른쪽 작은 「로그인」 버튼(로그인 후 「계정」) · 내 계정 시트 회원탈퇴 버튼 가운데 정렬(로그아웃과 같은 좌우 여백) · 그 전 v3.11.0 — 보호자 로그인(카카오 PKCE·이메일 보조) · 방 소유자 계정 연결/복구 · 내 계정 · 회원탈퇴 · 그 전 v3.10.6 — 알림 시각 직접 입력 시 칩 강조 맞춤 · 겨울방학 배너 「1/1 시작 · 30일 함께」 · 점수 테스트 결과 유형별 한 줄 · 첫 화면 탭 3개(약속 만들기 · 진행 중인 약속 · 후기·안내) · 화면 글씨 최소 14px · 한 줄 후기 '전달완료' 배지(공개 동의 '아니요, 참고만 해주세요'로 보낸 후기는 '내가 남긴 후기 · 전달완료' · '후기는 공개되지 않아요', 저장값에 공개 동의 함께 기억) · 한 줄 후기 '내가 남긴 후기 · 확인 중'(후기를 보낸 이 기기에만 승인 전 미리보기 · 공개 목록에 오르면 중복 제거) · 초등 집중(어른 계약 칩 접기 · 계약서 폼 줄이기) · 데모 시드 정합(초등 프리셋 3,000원·서명 완료) · 서명 전 상태 문구 · 보관 400일 통일 · FAQ 장식 aria-hidden · 오프라인 셸 + 홈 화면 설치(PWA) + 알림
   · 정적 파일만 캐시한다. Supabase(/rest/v1/) 응답은 절대 캐시하지 않는다.
   · 앱 버전을 올릴 때 CACHE 이름과 index.html 의 ?v= 를 함께 올린다.
   · 알림 설정 요약은 'jaksim301-meta' 캐시의 remind.json (앱이 써 둔다 · 토큰 없음)
   · V32-155 : 잠금 화면 숨김이면 제목에도 아이 이름을 넣지 않는다 */
var CACHE = 'jaksim301-v3112-78';
var META = 'jaksim301-meta';
/* 안심핑#111 : './' 는 따로 저장하지 않는다 (옛 버전이 남던 원인) — 셸은 './index.html' 하나 */
var ASSETS = [
  './index.html',
  './boot.js?v=3',
  './app.js?v=78',
  './style.css?v=78',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './icon-512-maskable.png',
  './qr-home.png',
  './qr-cert.png',
  './qr-receipt.png',
  './qr-brag.png',
  './qr-contract.png',
  './qr-week.png',
  './privacy.html',
  './terms.html',
  './qr-fridge.png',
  './qr-pharmacy.png',
  './qr-academy.png'
];

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(CACHE)
      /* 안심핑#8 : 하나가 실패해도 나머지는 캐시 (addAll 은 전부 아니면 전무) */
      .then(function (c) { return Promise.all(ASSETS.map(function (a) { return c.add(a).catch(function () {}); })); })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys()
      .then(function (keys) {
        /* 알림 설정(META)은 버전이 바뀌어도 지우지 않는다 */
        return Promise.all(keys.filter(function (k) { return k !== CACHE && k !== META; }).map(function (k) { return caches.delete(k); }));
      })
      .then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('message', function (e) {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
});

/* V32-156 : 캐시가 무한히 커지지 않게 오래된 항목을 정리 */
function trimCache(name, max) {
  return caches.open(name).then(function (c) {
    return c.keys().then(function (keys) {
      /* 안심핑#7 : 셸 파일(ASSETS)은 지우지 않는다 — 오래된 그 밖의 항목만 */
      var shell = ASSETS.map(function (a) { return new URL(a, self.registration.scope).href; });
      var extra = keys.filter(function (k) { return shell.indexOf(k.url) < 0; });
      if (keys.length <= max || !extra.length) return;
      return Promise.all(extra.slice(0, Math.min(extra.length, keys.length - max)).map(function (k) { return c.delete(k); }));
    });
  });
}

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;                 /* 폰트·CDN은 그대로 */
  if (url.pathname.indexOf('/rest/v1/') >= 0) return;              /* 서버 데이터는 캐시 금지 */
  if (url.pathname.indexOf('/auth/') >= 0) return;                 /* v3.11 : 로그인 콜백(/auth/) 은 캐시 금지 */
  if (url.pathname.indexOf('~') >= 0) return;                      /* 사진 행은 캐시 금지 */
  if (/\/sw\.js$/.test(url.pathname)) return;                     /* 서비스 워커 자체는 캐시 금지 */

  /* 안심핑#48 : 개인정보처리방침·약관은 늘 최신이 먼저 (오프라인일 때만 캐시) */
  if (/\/(privacy|terms)\.html$/.test(url.pathname)) {
    e.respondWith(
      fetch(req).then(function (r) {
        if (r && r.ok && r.type === 'basic') { var cp = r.clone(); caches.open(CACHE).then(function (c) { c.put(req, cp); }); }
        return r;
      }).catch(function () { return caches.match(req, { ignoreSearch: true }); })
    );
    return;
  }

  if (req.mode === 'navigate') {
    /* chores/ 같은 하위 페이지를 앱 셸로 덮어쓰지 않는다 — 셸은 루트 화면만 (V32-158) */
    var shellPath = new URL('./', self.location.href).pathname;
    var isShellNav = url.pathname === shellPath || url.pathname === shellPath + 'index.html';
    e.respondWith(
      fetch(req).then(function (r) {
        /* v2.7 : 정상 응답만 셸로 저장 (예전에는 404·오류 페이지도 index.html 로 덮어쓸 수 있었다) */
        if (isShellNav && r && r.ok && r.type === 'basic') {
          var copy = r.clone();
          caches.open(CACHE).then(function (c) { c.put('./index.html', copy); });
        }
        return r;
      }).catch(function () {
        /* 오프라인에서 하위 페이지는 앱 셸 대신 오프라인 응답 */
        if (!isShellNav) return new Response('', { status: 503, statusText: 'offline' });
        return caches.match('./index.html').then(function (hit) { return hit || caches.match('./'); });
      })
    );
    return;
  }

  e.respondWith(
    caches.match(req).then(function (hit) {
      if (hit) return hit;
      return fetch(req).then(function (r) {
        if (r && r.ok && r.type === 'basic') {
          var copy = r.clone();
          caches.open(CACHE).then(function (c) { c.put(req, copy); trimCache(CACHE, 60); });
        }
        return r;
      }).catch(function () {
        /* V32-157 : 오프라인에서 없는 그림은 빈 응답 대신 404 로 (화면이 깨지지 않게) */
        return new Response('', { status: 404, statusText: 'offline' });
      });
    })
  );
});

/* ---------------- 알림 ---------------- */
function two(n) { return (n < 10 ? '0' : '') + n; }
/* v3.7.4 : 앱과 같은 한국 시각(KST) 기준 하루 — 해외·다른 시간대 폰에서 인증 후에도 알림이 울리던 어긋남 방지 */
function todayKey(d) { var k = new Date(d.getTime() + 9 * 3600e3); return k.getUTCFullYear() + '-' + two(k.getUTCMonth() + 1) + '-' + two(k.getUTCDate()); }

function readMeta() {
  return caches.open(META).then(function (c) { return c.match('./remind.json'); })
    .then(function (r) { return r ? r.json() : { list: [] }; })
    .catch(function () { return { list: [] }; });
}
function writeMeta(m) {
  return caches.open(META).then(function (c) {
    return c.put('./remind.json', new Response(JSON.stringify(m), { headers: { 'content-type': 'application/json' } }));
  });
}

/* 정한 시각이 지났는데 오늘 기록이 없는 방만 한 번 알린다 (앱이 알고 있는 마지막 상태 기준) */
function remindDue() {
  return readMeta().then(function (m) {
    var now = new Date(), tk = todayKey(now), hm = two(now.getHours()) + ':' + two(now.getMinutes());
    var jobs = [];
    (m.list || []).forEach(function (it) {
      if (!it || !it.time) return;
      if (it.start && tk < it.start) return;
      if (it.done === tk) return;
      /* v3.3 : 아이 23시 2차 알림 */
      if (it.role !== 'sponsor' && it.late !== false && hm >= '23:00' && it.notified === tk && it.notified2 !== tk) {
        it.notified2 = tk;
        jobs.push(self.registration.showNotification('자정까지 1시간 남았어요', {
          body: (it.hide ? '30일 약속' : (it.goal || '30일 약속')) + ' · 오늘 인증이 아직이면 지금 해요',
          /* 안심핑#52 : 1차 알림과 태그를 나눠, 2차가 1차를 조용히 덮어쓰지 않게 */
          icon: 'icon-192.png', badge: 'icon-192.png', tag: 'remind-late-' + it.room, renotify: true,
          data: { url: './?room=' + encodeURIComponent(it.room) + '&role=challenger&act=check' }
        }));
        return;
      }
      if (hm < it.time || it.notified === tk) return;
      /* v3.3 : 부모 '이틀 연속 놓칠 때만' — 앱이 마지막으로 본 어제 상태 기준 */
      if (it.role === 'sponsor' && it.freq === 'two' && !it.yMiss) return;
      /* v3.3 : 조용한 시간은 받는 쪽(부모)만 (안심핑 #6) */
      if (it.role === 'sponsor' && it.quiet === true && (hm >= '22:00' || hm < '07:00')) return;
      it.notified = tk;
      /* V32-155 : 숨김이면 아이 이름도 제목에 넣지 않는다 */
      /* v3.3 : 이름이 들어가는 건 부모 제목뿐 — 아이 제목은 그대로 */
      var title = it.role === 'sponsor'
        ? (it.hide ? '오늘 인증을 확인할 시간이에요' : (it.name || '아이') + '의 오늘 인증을 확인해 보세요')
        : '오늘 인증할 시간이에요';
      jobs.push(self.registration.showNotification(title, {
        /* v3.3 : 부모 기기는 앱이 마지막으로 본 상태라 단정하지 않는다 (안심핑 #3) */
        body: it.role === 'sponsor' ? '아직 인증 전일 수 있어요 · 눌러서 확인해 보세요'
          : (it.hide ? '30일 약속' : (it.goal || '30일 약속')) + ' · 자정 전에 기록해요',
        icon: 'icon-192.png', badge: 'icon-192.png', tag: 'remind-' + it.room,
        data: { url: './?room=' + encodeURIComponent(it.room) + '&role=' + (it.role || 'challenger') }
      }));
    });
    return Promise.all(jobs).then(function () { return jobs.length ? writeMeta(m) : null; });
  });
}

self.addEventListener('periodicsync', function (e) {
  if (e.tag === 'jaksim-remind') e.waitUntil(remindDue());
});

/* v3.4 : 서버 웹 푸시 (안심핑 #12) — 앱이 꺼져 있어도 온다. 받은 알림 20개는 기기에만 남긴다 (#21) */
self.addEventListener('push', function (e) {
  var d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = {}; }
  var title = String(d.title || '작심삼공일').slice(0, 60);
  var body = String(d.body || '').slice(0, 140);
  var url = /^\.\/\?room=[a-z0-9]{4,64}(&role=(challenger|sponsor|witness))?(&act=check)?$/.test(String(d.url || '')) ? d.url : './';  /* 안심핑#114 */
  var room = (/room=([a-z0-9]{4,64})/.exec(url) || [])[1] || '';
  var tag = /^jaksim-[a-z0-9]{1,8}$/.test(String(d.tag || '')) ? d.tag : 'jaksim-push';
  e.waitUntil(Promise.all([
    self.registration.showNotification(title, { body: body, tag: tag, renotify: true, icon: './icon-192.png', badge: './icon-192.png', data: { url: url } }),
    caches.open('jaksim301-meta').then(function (c) {
      return c.match('./pushlog.json').then(function (r) { return r ? r.json() : { list: [] }; }).catch(function () { return { list: [] }; })
        .then(function (j) {
          var list = [{ title: title, body: body, room: room, at: Date.now() }].concat((j && j.list) || []).slice(0, 20);
          return c.put('./pushlog.json', new Response(JSON.stringify({ list: list }), { headers: { 'content-type': 'application/json' } }));
        });
    }).catch(function () {}),
    self.clients.matchAll({ type: 'window' }).then(function (cs) {
      cs.forEach(function (c) { try { c.postMessage({ type: 'PUSH', room: room }); } catch (err) {} });
    })
  ]));
});

self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  var target = (e.notification.data && e.notification.data.url) || './';
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
      for (var i = 0; i < list.length; i++) {
        var c = list[i];
        if (c.url.indexOf(self.registration.scope) === 0 && 'focus' in c) { c.navigate && c.navigate(target); return c.focus(); }
      }
      return self.clients.openWindow ? self.clients.openWindow(target) : null;
    })
  );
});
