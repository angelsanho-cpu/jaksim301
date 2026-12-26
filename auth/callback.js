/* =========================================================
   작심삼공일 v3.11 — 로그인 콜백 (PKCE ?code= 교환)
   - 카카오 로그인 → Supabase Auth(/auth/v1/callback) → 이 페이지(?code=…)
   - verifier(localStorage 'jaksim301:auth:pkce') 로 /auth/v1/token?grant_type=pkce 교환
   - 세션은 앱과 같은 키(localStorage 'jaksim301:auth')에 저장 → app.js 의 Auth 가 읽습니다
   - 복귀 주소는 sessionStorage 'jaksim301:authnext' 에 저장해 둔 같은 사이트(/jaksim301/) 안 주소만 허용
   - 인라인 스크립트 금지(CSP script-src 'self') — 이 파일 하나만 씁니다
   ========================================================= */
(function () {
  'use strict';

  var SUPA_URL = 'https://dvguhjohruxjlynysams.supabase.co';
  var SUPA_KEY = 'sb_publishable_-jX_Oqp3PZ1ZOseT0dbODg_6iUHSsol';
  var AUTH_KEY = 'jaksim301:auth';
  var PKCE_KEY = 'jaksim301:auth:pkce';
  var NEXT_KEY = 'jaksim301:authnext';

  /* 이 페이지 위치: <base>/auth/callback.html → base = /jaksim301/ */
  var BASE = location.pathname.replace(/auth\/callback\.html$/, '');
  if (!/\/$/.test(BASE)) BASE = BASE + '/';

  function $(id) { return document.getElementById(id); }
  function fail(title, msg, raw) {
    try { $('cbBusy').className = 'hide'; } catch (e) {}
    $('cbError').className = '';
    $('cbTitle').textContent = title;
    $('cbMsg').textContent = msg;
    try { $('cbRetry').href = BASE + '?authopen=1'; } catch (e) {}
    var ua = navigator.userAgent || '';
    if (/KAKAOTALK/i.test(ua)) {
      var b = $('cbBrowser');
      if (b) {
        b.className = 'btn ghost';
        b.href = 'kakaotalk://web/openExternal?url=' + encodeURIComponent(location.origin + BASE + '?authopen=1');
        b.textContent = '카카오톡 밖 브라우저로 열기';
      }
      if (raw) { try { msg += ' (' + String(raw).slice(0, 80) + ')'; } catch (e) {} }
      $('cbMsg').textContent = msg;
    }
    try { if (window.console && console.warn) console.warn('[작심삼공일 로그인]', title, msg, raw || ''); } catch (e) {}
  }

  function safeNext() {
    var nx = '';
    try { nx = sessionStorage.getItem(NEXT_KEY) || ''; } catch (e) { nx = ''; }
    if (!nx) return BASE;
    /* 같은 사이트 안 주소만 — /jaksim301/ 로 시작하는 경로만 허용 (외부 주소·프로토콜 상대 주소·역슬래시 차단) */
    if (nx.charAt(0) !== '/' || nx.indexOf('//') === 0) return BASE;
    if (nx.indexOf(BASE) !== 0) return BASE;
    if (nx.indexOf('\\') >= 0 || /[\u0000-\u001f]/.test(nx)) return BASE;
    if (/^\s*javascript:/i.test(nx)) return BASE;
    return nx;
  }

  function saveSession(d) {
    var now = Math.floor(Date.now() / 1000);
    var u = (d && d.user) || {};
    var meta = u.user_metadata || {};
    var app = u.app_metadata || {};
    var rec = {
      access_token: String(d.access_token || ''),
      refresh_token: String(d.refresh_token || ''),
      expires_at: Number(d.expires_at) || (now + (Number(d.expires_in) || 3600)),
      user: {
        id: String(u.id || ''),
        email: String(u.email || ''),
        name: String(meta.name || meta.full_name || meta.nickname || meta.preferred_username || ''),
        provider: String(app.provider || (Array.isArray(u.identities) && u.identities[0] && u.identities[0].provider) || 'kakao')
      },
      at: Date.now()
    };
    localStorage.setItem(AUTH_KEY, JSON.stringify(rec));
    return rec;
  }

  function exchange(code) {
    var verifier = '';
    try { verifier = localStorage.getItem(PKCE_KEY) || ''; } catch (e) { verifier = ''; }
    if (!code) { fail('로그인 응답이 비어 있어요', '로그인이 취소되었거나 주소가 잘못되었어요. 다시 로그인해 주세요.'); return; }
    if (!verifier) {
      fail('같은 브라우저에서 처음부터 다시 로그인해 주세요',
        '카카오톡 안 브라우저이거나 다른 브라우저로 열려서 로그인 확인값을 찾지 못했어요.');
      return;
    }
    fetch(SUPA_URL + '/auth/v1/token?grant_type=pkce', {
      method: 'POST',
      headers: { apikey: SUPA_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ auth_code: code, code_verifier: verifier })
    }).then(function (r) {
      return r.json().catch(function () { return null; }).then(function (d) { return { ok: r.ok, status: r.status, data: d }; });
    }).then(function (res) {
      if (!res.ok || !res.data || !res.data.access_token) {
        var desc = (res.data && (res.data.error_description || res.data.msg || res.data.error)) || ('HTTP ' + res.status);
        fail('로그인을 확인하지 못했어요 — 다시 로그인해 주세요', '로그인 유효시간이 지났거나 통신이 끊겼어요. 처음부터 다시 시도해 주세요.', desc);
        return;
      }
      try {
        var rec = saveSession(res.data);
        localStorage.removeItem(PKCE_KEY);
        if (typeof BroadcastChannel !== 'undefined') {
          var bc = new BroadcastChannel('jaksim301-auth');
          bc.postMessage({ type: 'login', label: rec.user.email || rec.user.name || '' });
          bc.close();
        }
      } catch (e) {}
      /* 주소창에서 ?code= 를 지우고 복귀 — 돌아갈 주소는 sessionStorage 에서 꺼낸 뒤 지운다 */
      var nx = safeNext();
      try { sessionStorage.removeItem(NEXT_KEY); } catch (e5) {}
      try { history.replaceState(null, '', location.pathname); } catch (e4) {}
      location.replace(nx);
    }).catch(function () {
      fail('인터넷 연결을 확인해 주세요', '로그인 확인 중에 통신이 끊겼어요. 연결한 뒤 다시 로그인해 주세요.');
    });
  }

  var q = new URLSearchParams(location.search);
  var err = q.get('error') || q.get('error_code');
  var errDesc = q.get('error_description') || q.get('error_code') || '';
  if (err) {
    if (/access_denied|user_cancelled|consent/i.test(String(err) + ' ' + errDesc)) {
      fail('카카오 로그인을 취소하셨어요', '로그인을 허락하셔야 보호자 계정으로 계약을 이어서 열 수 있어요.', errDesc);
    } else {
      fail('카카오 로그인을 마치지 못했어요', '잠시 뒤 다시 시도해 주세요. 계속 안 되면 카카오톡 밖의 브라우저(크롬·사파리)에서 해 주세요.', errDesc);
    }
    return;
  }
  exchange(q.get('code') || '');
})();
