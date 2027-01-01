/* =========================================================================
   작심삼공일 v3.6 — 30일 보상 계약 · 대상 4개(초등·청소년·대학생·취준·직장인·부모) · 비금전 보상 티켓 해금형
   -------------------------------------------------------------------------
   · 두 가지 스킨 : photo(딥블랙 포토캘린더) / receipt(아날로그 영수증)
   · 이벤트 소싱 : 방 1개 = Supabase 행 1개 · ops 배열
     - v2.2는 초대 토큰(RPC: public.jaksim_room) 우선, SQL 미적용이면
       기존 표(public.jaksim301_rooms) REST로 자동 폴백한다.
   · 사진은 480px JPEG로 줄여 '사진 행'(room~p~날짜)에 따로 저장한다.
   · 데모 방(demo301)의 10일 인증은 demo/sample-*.jpg 정적 썸네일을 쓴다.
     (Supabase 폴링 부담 없음 · 어느 기기에서나 같은 화면)
   · 돈은 앱이 보관하지 않는다. 정산표와 송금 안내만 보여준다.
   ========================================================================= */
(function () {
  'use strict';

  /* ---------------- 공통 유틸 ---------------- */
  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };
  var pad = function (n) { return String(n).padStart(2, '0'); };
  var uid = function () { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); };
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  /* 받침 유무에 맞는 조사 (엄마가 / 지우가 / 진수이 -> 진수가) */
  function josa(word, withBatchim, withoutBatchim) {
    var s = String(word == null ? '' : word);
    if (!s) return '';
    var c = s.charCodeAt(s.length - 1);
    var has = (c >= 0xAC00 && c <= 0xD7A3) ? ((c - 0xAC00) % 28) > 0 : false;
    return s + (has ? withBatchim : withoutBatchim);
  }
  /* v3.7.1 : 따옴표로 감싼 말 뒤에 붙일 조사만 (「…」은 / 「…」는) */
  function josaOnly(word, withBatchim, withoutBatchim) {
    var s = String(word == null ? '' : word);
    return josa(s, withBatchim, withoutBatchim).slice(s.length);
  }
  var clamp = function (n, a, b) { return Math.max(a, Math.min(b, n)); };
  var FONT = '"Pretendard Variable", "Pretendard", -apple-system, "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", "Noto Sans CJK KR", sans-serif';
  /* 영문·숫자만 고정폭, 한글은 Pretendard로 떨어지게
     v3.0 : IBM Plex Mono 웹폰트를 받지 않는다 — 기기 고정폭 글꼴로 대신 (요청 1곳 감소) */
  var MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Pretendard Variable", "Pretendard", -apple-system, "Apple SD Gothic Neo", "Noto Sans KR", monospace';
  /* V32-007 : 서버·저장소에서 온 글자는 길이·제어문자를 먼저 정리한다 (앱 화면이 깨지지 않게) */
  function cleanText(s, n) {
    return String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, n || 40);
  }
  /* v3.4 : 30일 뒤 편지 — 시작 전에 200자 이상 (산호님 제안). 줄바꿈은 살린다.
     글자 수는 띄어쓰기를 포함해 세되, 같은 글자 3번 이상 반복(ㅋㅋㅋㅋ)·연속 공백은 줄여서 센다 */
  var LETTER_MIN = 200, LETTER_MAX = 1000;
  function cleanLetter(s) {
    return String(s == null ? '' : s).replace(/\r/g, '').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '')
      .replace(/\n{3,}/g, '\n\n').trim().slice(0, LETTER_MAX);
  }
  /* v3.7.1 : 글자 수는 화면에 보이는 글자(코드 포인트) 기준 — 이모지는 1자로 센다 */
  function letterLen(s) {
    return Array.from(cleanLetter(s).replace(/\s+/g, ' ').replace(/(.)\1{2,}/gu, '$1$1')).length;
  }
  function letterOk(s) {
    var t = Array.from(cleanLetter(s).replace(/\s+/g, ''));
    var uniq = {}; for (var i = 0; i < t.length; i++) uniq[t[i]] = 1;
    return letterLen(s) >= LETTER_MIN && Object.keys(uniq).length >= 25;
  }
  /* v3.5 : 편지에 전화번호·메일·주소가 들어가면 알려만 준다 (막지는 않는다 — 아이가 쓴 문장을 지우지 않게) */
  function letterPII(s) {
    var t = cleanLetter(s).replace(/\s+/g, ' ');
    if (/(01[016789])[^0-9]{0,2}\d{3,4}[^0-9]{0,2}\d{4}/.test(t)) return '전화번호';
    if (/[\w.+-]+@[\w-]+\.[\w.]{2,}/.test(t)) return '메일 주소';
    if (/(서울|인천|부산|대구|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주)[^\n]{0,12}(로|길|동|읍|면)\s?\d/.test(t)) return '집 주소 같은 곳';
    return '';
  }
  /* v3.5 : 쓰다 만 편지는 이 기기에만 남긴다 (앱을 닫아도 이어 쓰게) */
  function letterDraftKey() { return 'jaksim301:letterdraft:' + (App.room || 'new'); }
  function letterDraftGet() { try { return localStorage.getItem(letterDraftKey()) || ''; } catch (e) { return ''; } }
  function letterDraftSet(v) {
    try {
      if (v) localStorage.setItem(letterDraftKey(), cleanLetter(v));
      else localStorage.removeItem(letterDraftKey());
    } catch (e) {}
  }
  var LETTER_PROMPTS = [
    ['약속한 이유', '내가 이 약속을 한 이유는 '],
    ['힘든 날', '\n하기 싫은 날의 나에게 하고 싶은 말은 '],
    ['30일 뒤', '\n30일 뒤의 내가 이런 모습이면 좋겠어. '],
    ['고마운 사람', '\n옆에서 응원해 주는 사람에게 '],
    ['보상 받으면', '\n보상을 받으면 하고 싶은 것은 ']
  ];
  /* V32-008 : 날짜 키는 YYYY-MM-DD 만 통과 ('__proto__' 같은 키가 상태 객체를 건드리지 않게) */
  function safeDate(k) { return /^\d{4}-\d{2}-\d{2}$/.test(String(k || '')) ? String(k) : ''; }

  /* v3.0 : 서버·저장소에서 온 이미지 주소는 data:image 만 허용 (속성 탈출·외부 추적 차단) */
  function safeImg(u) {
    var s = String(u || '');
    if (/^demo\/sample-\d+\.jpg$/.test(s)) return s;
    if (/^demo\/sign-\d+\.png$/.test(s)) return s;   /* v3.9.9 : 데모 시드의 서명(미리 받아 둔 두 사람) */
    if (/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(s)) return s;
    return '';
  }
  /* v3.0 : 긴 글자는 화면에서 자르고, 저장은 정해진 길이까지만 */
  function cut(s, n) { return String(s == null ? '' : s).slice(0, n); }

  var DOW = ['일', '월', '화', '수', '목', '금', '토'];

  function dateKey(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function parseKey(k) { var p = String(k).split('-').map(Number); return new Date(p[0], p[1] - 1, p[2]); }
  function addDays(k, n) { var d = parseKey(k); d.setDate(d.getDate() + n); return dateKey(d); }
  function diffDays(a, b) { return Math.round((parseKey(b) - parseKey(a)) / 86400000); }
  /* v2.7 : 휴대폰 시계가 서버와 10분 넘게 다르면 서버 시각 기준으로 '오늘'을 정한다 (날짜 바꿔 소급 인증 방지) */
  /* v3.7.4 : '오늘'은 한국 시각(KST, UTC+9) 기준 — 서버(jaksim_push)도 Asia/Seoul 날짜로 검사한다.
     해외에 있거나 시간대가 다른 폰에서도 부모·아이가 같은 날을 본다 (WebKit 실기기 근접 테스트에서 발견) */
  var KST = 9 * 3600e3;
  function nowMs() {
    var sk = (typeof Cloud !== 'undefined' && Cloud.skew) || 0;
    return Math.abs(sk) > 600000 ? Date.now() + sk : Date.now();
  }
  function kstHour() { return new Date(nowMs() + KST).getUTCHours(); }
  function kstKeyOf(ms) {
    var d = new Date(Number(ms) + KST);
    return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
  }
  function todayKey() { return kstKeyOf(nowMs()); }
  function won(n) { return Number(n || 0).toLocaleString('ko-KR'); }
  function fmtDot(k) { var d = parseKey(k); return d.getFullYear() + '.' + pad(d.getMonth() + 1) + '.' + pad(d.getDate()); }
  function fmtMD(k) { var d = parseKey(k); return (d.getMonth() + 1) + '월 ' + d.getDate() + '일'; }
  function fmtMDDOW(k) { var d = parseKey(k); return fmtMD(k) + ' (' + DOW[d.getDay()] + ')'; }
  function ago(t) {
    var s = Math.max(0, Math.floor((Date.now() - (t || 0)) / 1000));
    if (s < 60) return '방금';
    if (s < 3600) return Math.floor(s / 60) + '분 전';
    if (s < 86400) return Math.floor(s / 3600) + '시간 전';
    return Math.floor(s / 86400) + '일 전';
  }

  /* 폰 사진 → 가로 720px · JPEG (v2.5 : 화면은 선명하게, 전송은 가볍게)
     결과가 150KB를 넘으면 화질을 한 단계 낮춰 다시 만든다 (서버 한 장 상한 300KB) */
  /* v2.7 : 인증 사진 아래에 날짜·시각·일차를 새긴다 (나중에 앨범 사진과 구분되도록) */
  function stampCanvas(cv, label) {
    if (!label) return;
    try {
      var ctx = cv.getContext('2d'), w = cv.width, h = cv.height;
      var fs = Math.max(14, Math.round(w * 0.04));
      /* v3.7.2 : 화면에서 읽히게 키우되(3.2%→4%), 좁은 사진에선 한 줄에 들어가게 줄인다 */
      ctx.font = '600 ' + fs + 'px ' + FONT;
      while (fs > 14 && ctx.measureText(label).width + fs * 0.82 * 5.6 + fs * 2.6 > w) { fs--; ctx.font = '600 ' + fs + 'px ' + FONT; }
      var padY = Math.round(fs * 0.9);
      var bandH = fs + padY * 2;
      var g = ctx.createLinearGradient(0, h - bandH * 1.6, 0, h);
      g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.62)');
      ctx.fillStyle = g; ctx.fillRect(0, h - bandH * 1.6, w, bandH * 1.6);
      ctx.font = '600 ' + fs + 'px ' + FONT;
      ctx.fillStyle = 'rgba(255,255,255,0.95)'; ctx.textBaseline = 'alphabetic';
      ctx.fillText(label, Math.round(fs * 0.9), h - padY);
      ctx.font = '700 ' + Math.round(fs * 0.82) + 'px ' + FONT;
      ctx.textAlign = 'right'; ctx.fillStyle = 'rgba(200,255,0,0.95)';
      ctx.fillText('작심삼공일', w - Math.round(fs * 0.9), h - padY);
      ctx.textAlign = 'left';
    } catch (e) {}
  }
  /* v3.9.4 P1-1 : 스탬프는 한국 날짜·시각 (인증 날짜와 같은 기준) — 예전엔 기기 시각이라 뉴욕에서 14일 인증 사진에 '12.13'이 찍혔다.
     기기 시간대가 한국과 30분 이상 다르면 '(현지 12.13 10:26)'을 뒤에 붙인다 */
  function stampLabel(kind) {
    var ms = nowMs(), rs = (typeof roomState === 'function') ? roomState() : null;
    var k = new Date(ms + KST);
    var hm = pad(k.getUTCHours()) + ':' + pad(k.getUTCMinutes());
    var day = rs && rs.todayDay ? ' · ' + rs.todayDay.i + '일차' : '';
    var loc = '';
    var local = new Date(ms);
    if (Math.abs(-local.getTimezoneOffset() * 60000 - KST) >= 1800000) {
      loc = ' (현지 ' + (local.getMonth() + 1) + '.' + pad(local.getDate()) + ' ' + pad(local.getHours()) + ':' + pad(local.getMinutes()) + ')';
    }
    return (k.getUTCMonth() + 1) + '.' + pad(k.getUTCDate()) + ' (' + DOW[k.getUTCDay()] + ') ' + hm + day + loc + (kind === 'album' ? ' · 앨범 사진' : '');
  }
  function canvasToJpeg(cv) {
    var out = cv.toDataURL('image/jpeg', 0.75);
    if (out.length > 205000) out = cv.toDataURL('image/jpeg', 0.62);
    if (out.length > 290000) out = cv.toDataURL('image/jpeg', 0.5);
    return out;
  }
  /* v3.1 : 저가폰·키즈폰(램 2~3GB) 대응 — 12MP 사진을 dataURL 문자열로 통째로 읽지 않는다.
     1) createImageBitmap(resize) : 디코딩 단계에서 바로 줄여 메모리 사용을 크게 낮춤
     2) 안 되면 objectURL + <img> (문자열 복사 없음)
     3) 그래도 안 되면 예전 FileReader 방식 */
  function drawToJpeg(src, w, h, label) {
    var MAX = 720;
    var sc = Math.min(1, MAX / Math.max(w, h));
    var cw = Math.max(1, Math.round(w * sc)), ch = Math.max(1, Math.round(h * sc));
    var cv = document.createElement('canvas');
    cv.width = cw; cv.height = ch;
    var ctx = cv.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cw, ch);
    ctx.drawImage(src, 0, 0, cw, ch);
    stampCanvas(cv, label);
    var out = canvasToJpeg(cv);
    cv.width = cv.height = 0;           /* 캔버스 메모리 즉시 반납 (iOS 캔버스 총량 제한) */
    return out;
  }
  function compressImage(file, cb, label) {
    var done = false;
    function finish(v) { if (done) return; done = true; cb(v); }
    function viaUrl() {
      var url;
      try { url = URL.createObjectURL(file); } catch (e) { return viaReader(); }
      var img = new Image();
      img.onerror = function () { try { URL.revokeObjectURL(url); } catch (e) {} viaReader(); };
      img.onload = function () {
        try {
          var w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
          var out = (w && h) ? drawToJpeg(img, w, h, label) : null;
          try { URL.revokeObjectURL(url); } catch (e) {}
          finish(out);
        } catch (e) { try { URL.revokeObjectURL(url); } catch (e2) {} viaReader(); }
      };
      img.src = url;
    }
    if (typeof createImageBitmap === 'function') {
      /* 가로를 720으로 줄이며 디코딩(세로는 비율대로) → drawToJpeg 가 긴 쪽 720 으로 마무리 */
      createImageBitmap(file, { imageOrientation: 'from-image', resizeWidth: 720, resizeQuality: 'high' }).then(function (bm) {
        try { var out = drawToJpeg(bm, bm.width, bm.height, label); if (bm.close) bm.close(); finish(out); }
        catch (e) { if (bm.close) bm.close(); viaUrl(); }
      }).catch(function () { viaUrl(); });
      return;
    }
    viaUrl();
    function viaReader() { compressImageLegacy(file, finish, label); }
  }
  function compressImageLegacy(file, cb, label) {
    var reader = new FileReader();
    reader.onerror = function () { cb(null); };
    reader.onload = function () {
      var img = new Image();
      img.onerror = function () { cb(null); };
      img.onload = function () {
        try {
          var MAX = 720;
          var w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
          if (!w || !h) { cb(null); return; }
          var sc = Math.min(1, MAX / Math.max(w, h));
          var cw = Math.max(1, Math.round(w * sc)), ch = Math.max(1, Math.round(h * sc));
          var cv = document.createElement('canvas');
          cv.width = cw; cv.height = ch;
          var ctx = cv.getContext('2d');
          ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cw, ch);
          ctx.drawImage(img, 0, 0, cw, ch);
          stampCanvas(cv, label);
          cb(canvasToJpeg(cv));
        } catch (e) { cb(null); }
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  }
  function dataSize(u) {
    var s = String(u || '');
    var i = s.indexOf(',');
    var b = i >= 0 ? s.length - i - 1 : s.length;
    var bytes = Math.floor(b * 3 / 4);
    return bytes > 1024 ? Math.round(bytes / 1024) + 'KB' : bytes + 'B';
  }

  /* v2.5 : 오늘 남은 시간 (자정 마감) */
  function msToMidnight() {
    var k = nowMs() + KST;                                  /* todayKey() 와 같은 기준 — 한국 자정까지 */
    return Math.max(0, (Math.floor(k / 86400e3) + 1) * 86400e3 - k);
  }
  function fmtDur(ms) {
    var t = Math.max(0, Math.floor(ms / 1000));
    var h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60);
    /* v3.9.4 P0-1 : 자정 10분 전부터는 남은 초까지 — '1분 안'으로 뭉개면 자정 직전에 눌러도 되는지 알 수 없다 */
    if (t < 600) return '00:' + pad(m) + ':' + pad(t % 60);
    if (h > 0) return h + '시간 ' + m + '분';
    if (m > 0) return m + '분';
    return '1분 안';
  }

  function loadImg(src) {
    return new Promise(function (res) {
      if (!src) { res(null); return; }
      var im = new Image();
      im.onload = function () { res(im); };
      im.onerror = function () { res(null); };
      im.src = src;
    });
  }


  /* ---------------- 아이콘 (이모지 대신 SVG) ---------------- */
  var ICONS = {
    camera: '<path d="M4 9h3.2L9 6.8h6L16.8 9H20v9.2H4z"/><circle cx="12" cy="13.2" r="3.1"/>',
    receipt: '<path d="M6.5 3.2h11v17.6l-2.8-1.8-2.7 1.8-2.7-1.8-2.8 1.8z"/><path d="M9.4 8h5.2M9.4 11.6h5.2M9.4 15.2h3"/>',
    check: '<path d="M5 12.6l4.4 4.4L19 6.8"/>',
    users: '<circle cx="9" cy="9.2" r="3"/><path d="M3.2 20c0-3.2 2.6-5.8 5.8-5.8s5.8 2.6 5.8 5.8"/><circle cx="17.4" cy="10.6" r="2.2"/><path d="M15.6 20c0-2.2 1.4-3.9 3.3-4.3"/>',
    heart: '<path d="M12 20.2S4.8 15.8 4.8 11A4.2 4.2 0 0112 8.4 4.2 4.2 0 0119.2 11c0 4.8-7.2 9.2-7.2 9.2z"/>',
    flame: '<path d="M12 3.4c3 4 4.9 5.9 4.9 8.9a4.9 4.9 0 11-9.8 0c0-1.9.9-3.4 2.4-4.9.3 1.2 1 2 2 2.4-.3-2.1-.1-4 .5-6.4z"/>',
    zap: '<path d="M13.2 2.6L5.6 13.8h5.4l-1 7.6 7.4-11.2h-5.2z"/>',
    moon: '<path d="M20.2 14.6A8.6 8.6 0 019.4 3.8a8.6 8.6 0 1010.8 10.8z"/>',
    clock: '<circle cx="12" cy="12" r="8.6"/><path d="M12 7.4V12l3.1 2"/>',
    pen: '<path d="M4.5 19.5l1-4.2L15.8 5a2.1 2.1 0 013 3L8.7 18.5z"/><path d="M4.5 19.5l4.2-1"/>',
    flip: '<path d="M4 12a8 8 0 0113.6-5.7L20 8.5M20 4v4.5h-4.5M20 12a8 8 0 01-13.6 5.7L4 15.5M4 20v-4.5h4.5"/>',
    bell: '<path d="M6.2 16.6V11a5.8 5.8 0 0111.6 0v5.6l1.6 1.8H4.6z"/><path d="M10 20.4a2.2 2.2 0 004 0"/>',
    calendar: '<rect x="4" y="5.4" width="16" height="14.6" rx="2"/><path d="M4 10h16M8.5 3.4v3.6M15.5 3.4v3.6"/>',
    back: '<path d="M14.5 5.5L8 12l6.5 6.5"/>',
    arrow: '<path d="M4.5 12h15M13.5 6l6 6-6 6"/>',
    gift: '<path d="M4.2 10h15.6v3H4.2zM5.6 13v7h12.8v-7M12 10v10"/><path d="M12 10c-1.6-3.6-5.6-4-5.6-1.6 0 1.6 2.8 1.6 5.6 1.6zM12 10c1.6-3.6 5.6-4 5.6-1.6 0 1.6-2.8 1.6-5.6 1.6z"/>',
    book: '<path d="M12 6.4C10.2 5 7.6 4.6 4.4 4.8v13.6c3.2-.2 5.8.2 7.6 1.6 1.8-1.4 4.4-1.8 7.6-1.6V4.8c-3.2-.2-5.8.2-7.6 1.6zM12 6.4V20"/>',
    type: '<path d="M4.6 18.4L9 6h1.2l4.4 12.4M6.2 14h6.8M16.4 12.2c.6-.8 1.5-1.2 2.4-1.2 1.4 0 2.2.9 2.2 2.3v5.1M21 15.6c-2.6 0-4.6.4-4.6 1.6 0 .8.7 1.3 1.6 1.3 1.6 0 3-1 3-2.9"/>',
    broom: '<path d="M15.8 3.6l-4.2 8.2M8.4 11.2l6.4 3.2-1.6 6.4c-3.2-.6-6.4-2.2-8.6-4.6l2-1.4-1-1.8 2.8-1.8z"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    shield: '<path d="M12 3.4l7 2.6v5.4c0 4.4-3 7.8-7 9.2-4-1.4-7-4.8-7-9.2V6z"/><path d="M8.8 12.2l2.2 2.2 4.2-4.4"/>',
    eye: '<path d="M2.8 12S6.2 5.8 12 5.8 21.2 12 21.2 12 17.8 18.2 12 18.2 2.8 12 2.8 12z"/><circle cx="12" cy="12" r="2.8"/>',
    link: '<path d="M10.2 13.8a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1.2 1.2M13.8 10.2a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1.2-1.2"/>',
    image: '<rect x="3.8" y="4.8" width="16.4" height="14.4" rx="2"/><circle cx="9" cy="10" r="1.7"/><path d="M20.2 15.4l-4.6-4.6L5.6 19.2"/>',
    trash: '<path d="M4.8 7h14.4M9.6 7V4.8h4.8V7M6.6 7l.9 12.2h9l.9-12.2"/>',
    sun: '<circle cx="12" cy="12" r="3.8"/><path d="M12 2.8v2M12 19.2v2M2.8 12h2M19.2 12h2M5.5 5.5l1.4 1.4M17.1 17.1l1.4 1.4M5.5 18.5l1.4-1.4M17.1 6.9l1.4-1.4"/>',
    medal: '<circle cx="12" cy="14.6" r="5.4"/><path d="M8.4 9.6L6 3.4h4.4L12 7l1.6-3.6H18l-2.4 6.2"/><path d="M12 12.2l.9 1.9 2 .3-1.5 1.4.4 2-1.8-1-1.8 1 .4-2-1.5-1.4 2-.3z"/>',
    spark: '<path d="M12 3.2l1.9 5.3 5.3 1.9-5.3 1.9L12 17.6l-1.9-5.3L4.8 10.4l5.3-1.9z"/><path d="M19.2 16.2l.7 1.9 1.9.7-1.9.7-.7 1.9-.7-1.9-1.9-.7 1.9-.7z"/>',
    leaf: '<path d="M5 19c0-8 5-13 14-14-1 9-6 14-14 14z"/><path d="M5 19l7-7"/>',
    pie: '<path d="M12 3.5a8.5 8.5 0 1 0 8.5 8.5H12z"/><path d="M14.5 3.9A8.5 8.5 0 0 1 20.1 9.5h-5.6z"/>',
    share: '<circle cx="17.4" cy="6" r="2.6"/><circle cx="6.2" cy="12" r="2.6"/><circle cx="17.4" cy="18" r="2.6"/><path d="M8.6 10.8l6.4-3.4M8.6 13.2l6.4 3.4"/>',
    save: '<path d="M12 4v10.4M7.6 10l4.4 4.4 4.4-4.4"/><path d="M4.8 17.4v1.8h14.4v-1.8"/>',
    help: '<circle cx="12" cy="12" r="8.6"/><path d="M9.6 9.4a2.5 2.5 0 114.1 1.9c-.9.7-1.6 1.2-1.6 2.4"/><path d="M12 17.2h.01"/>',
    home: '<path d="M4 10.4L12 4l8 6.4V20h-5.4v-5.4h-5.2V20H4z"/>',
    chev: '<path d="M9 5.5l6.5 6.5L9 18.5"/>',
    /* V32-001 : v3.1 신뢰 카드·저장 정보 표에서 이름만 쓰고 정의가 없어 빈 SVG 로 나오던 아이콘 */
    key: '<circle cx="8" cy="8" r="4.2"/><path d="M11 11l8.2 8.2M15.4 15.4l2-2M17.8 17.8l2-2"/>',
    list: '<path d="M8.4 6.4h11M8.4 12h11M8.4 17.6h11"/><circle cx="4.6" cy="6.4" r="1"/><circle cx="4.6" cy="12" r="1"/><circle cx="4.6" cy="17.6" r="1"/>',
    lock: '<rect x="4.6" y="10.2" width="14.8" height="10" rx="2.2"/><path d="M8 10.2V7.8a4 4 0 018 0v2.4M12 14v3"/>',
    team: '<circle cx="8" cy="9" r="2.8"/><circle cx="16" cy="9" r="2.8"/><path d="M2.8 19.6c0-2.9 2.3-5.2 5.2-5.2s5.2 2.3 5.2 5.2M11.4 19.6c.2-2.6 2.2-4.6 4.8-4.6 2.7 0 4.8 2.1 4.8 4.6"/>'
  };
  function ic(name, size) {
    /* v3.0 : 12~13px처럼 작은 아이콘은 선을 조금 굵게 (2.0), 나머지는 1.8 */
    var sw = (size && size <= 13) ? 2 : 1.8;
    return '<svg class="ic" width="' + (size || 16) + '" height="' + (size || 16) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="' + sw + '" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICONS[name] || '') + '</svg>';
  }

  /* ---------------- 정의 ---------------- */
  var SUPA = {
    url: 'https://dvguhjohruxjlynysams.supabase.co',
    key: 'sb_publishable_-jX_Oqp3PZ1ZOseT0dbODg_6iUHSsol'
    /* v3.3 : 예전 공개 표 이름(table) 삭제 — 앱은 RPC 함수로만 서버에 접근한다 */
  };
  /* v3.11 : 로그인 세션(사용자 JWT)이 있으면 Authorization 에 싣는다 — 없으면 예전처럼 공개키 */
  function authBearer() { try { var t = (typeof Auth !== 'undefined' && Auth && Auth.token) ? Auth.token() : ''; return t || SUPA.key; } catch (e) { return SUPA.key; } }
  var H = function () { return { apikey: SUPA.key, Authorization: 'Bearer ' + authBearer() }; };
  var HJ = function () { return { apikey: SUPA.key, Authorization: 'Bearer ' + authBearer(), 'Content-Type': 'application/json' }; };

  /* v2.2 타깃 : 부모 ↔ 자녀 30일 보상 계약.
     couple·dream은 v2.1에 만든 방을 여는 호환용으로만 남긴다(새 계약 화면에는 안 나온다). */
  var PRESETS = {
    parent: {
      key: 'parent', icon: 'users', emoji: '👨‍👩‍👧', name: '부모 ↔ 자녀', tag: '보상', short: '아이와 30일 보상 계약',
      examples: ['매일 책 20분 읽기', '영단어 20개 외우기', '방 정리 · 할 일 끝내기'],
      roles: { challenger: '자녀', sponsor: '부모' },
      defNames: { challenger: '지우', sponsor: '엄마' }
    },
    couple: {
      key: 'couple', icon: 'heart', emoji: '💑', name: '연인·친구', tag: '내기', short: '같이 지킬 약속이 있을 때',
      examples: ['야식 금지 30일', '커플 여행비 30일 모으기', '매일 30분 같이 운동'],
      roles: { challenger: '', sponsor: '' },
      defNames: { challenger: '민지', sponsor: '현우' }
    },
    dream: {
      key: 'dream', icon: 'flame', emoji: '🔥', name: '나만의 목표', tag: '혼자', short: '혼자서도 끝까지 가고 싶을 때',
      examples: ['공시생 30일 출석', '다이어트 30일 식단', '매일 책 20쪽 읽기'],
      roles: { challenger: '혼자', sponsor: '' },
      defNames: { challenger: '나', sponsor: '미래의 나' }
    }
  };
  /* 홈·새 계약서에 바로 띄우는 아이 미션 3가지 (직접 입력도 가능) */
  var MISSIONS = [
    { goal: '매일 책 20분 읽기', emoji: '📚', icon: 'book', sub: '독서 습관' },
    { goal: '영단어 20개 외우기', emoji: '🔤', icon: 'type', sub: '매일 20개' },
    { goal: '방 정리 · 할 일 끝내기', emoji: '🧹', icon: 'broom', sub: '스스로 하기' }
  ];
  /* 달마다 아이가 실제로 몰리는 약속 (방학·새 학기) — 데이터만 바꾸면 된다 */
  var SEASON_PACKS = {
    winter: { label: '겨울방학', sub: '이번 달 추천', items: [
      { goal: '매일 책 30분 읽기', emoji: '📚', icon: 'book', sub: '방학 독서' },
      { goal: '줄넘기 300개', emoji: '🪢', icon: 'flame', sub: '하루 10분' },
      { goal: '일기 3줄 쓰기', emoji: '📝', icon: 'pen', sub: '매일 밤' }
    ] },
    spring: { label: '새 학기', sub: '이번 달 추천', items: [
      { goal: '아침 스스로 일어나기', emoji: '⏰', icon: 'clock', sub: '준비 10분' },
      { goal: '가방 미리 싸기', emoji: '🎒', icon: 'check', sub: '전날 밤' },
      { goal: '숙제 먼저 하기', emoji: '✏️', icon: 'pen', sub: '저녁 전에' }
    ] },
    /* v3.3 : 설 — 세뱃돈 대신 30일 계약서 (안심핑 #52) */
    lunar: { label: '설맞이', sub: '세뱃돈 대신 30일 계약서', items: [
      { goal: '세배 연습·인사 잘하기', emoji: '🙇', icon: 'heart', sub: '어른께 먼저' },
      { goal: '용돈 기록장 쓰기', emoji: '📒', icon: 'pen', sub: '받은 돈 적기' },
      { goal: '책 30분 읽기', emoji: '📚', icon: 'book', sub: '연휴에도' }
    ] },
    summer: { label: '여름방학', sub: '이번 달 추천', items: [
      { goal: '물 1L 마시기', emoji: '💧', icon: 'sun', sub: '하루 세 번' },
      { goal: '양치 3번 하기', emoji: '🪥', icon: 'check', sub: '아침·점심·밤' },
      { goal: '운동 30분', emoji: '🏃', icon: 'flame', sub: '방학 체력' }
    ] }
  };
  /* v2.5 : 대상 × 카테고리 추천 팩. 데이터만 바꾸면 화면이 따라온다.
     v3.6 : 초등 저학년·고학년·중학생 → 초등 / 청소년 / 대학생·취준 / 직장인·부모 4개로 개편.
     ticket 이 있으면 하루 0원 · 보상 티켓(비금전) 계약이 된다. */
  var AGE_KEYS = ['elem', 'teen', 'univ', 'work'];
  var AGE_LABELS = { elem: '초등', teen: '청소년', univ: '대학생·취준', work: '직장인·부모' };
  var PACK_CATS = [
    { key: 'study', label: '공부', icon: 'book' },
    { key: 'life', label: '생활습관', icon: 'broom' },
    { key: 'health', label: '건강·운동', icon: 'flame' }
  ];
  var PACK_ITEMS = [
    /* --- 초등 --- */
    { cat: 'study', ages: ['elem'], goal: '매일 책 20분 읽기', icon: 'book', sub: '독서 습관', perDay: 3000, passDays: 27 },
    { cat: 'study', ages: ['elem'], goal: '받아쓰기 10문제 연습', icon: 'pen', sub: '매일 저녁', perDay: 3000, passDays: 27 },
    { cat: 'study', ages: ['elem'], goal: '일기 3줄 쓰기', icon: 'pen', sub: '매일 밤', perDay: 3000, passDays: 27 },
    { cat: 'life', ages: ['elem'], goal: '장난감 정리하기', icon: 'broom', sub: '자기 전 5분', perDay: 3000, passDays: 25 },
    { cat: 'life', ages: ['elem'], goal: '스스로 가방 싸기', icon: 'check', sub: '전날 밤', perDay: 3000, passDays: 27 },
    { cat: 'life', ages: ['elem'], goal: '양치 3번 하기', icon: 'check', sub: '아침·점심·밤', perDay: 3000, passDays: 30 },
    { cat: 'health', ages: ['elem'], goal: '줄넘기 100개', icon: 'flame', sub: '하루 5분', perDay: 3000, passDays: 27 },
    { cat: 'health', ages: ['elem'], goal: '물 1컵 3번 마시기', icon: 'sun', sub: '아침·점심·저녁', perDay: 3000, passDays: 30 },
    { cat: 'health', ages: ['elem'], goal: '스트레칭 5분', icon: 'flame', sub: '자기 전', perDay: 3000, passDays: 27 },
    /* --- 청소년 --- */
    { cat: 'study', ages: ['teen'], goal: '영단어 30개 외우기', icon: 'type', sub: '하루 한 세트', perDay: 5000, passDays: 27 },
    { cat: 'study', ages: ['teen'], goal: '수학 문제 10개 풀기', icon: 'check', sub: '매일 한 장', perDay: 5000, passDays: 27 },
    { cat: 'study', ages: ['teen'], goal: '오답노트 1페이지', icon: 'book', sub: '틀린 문제 다시', perDay: 5000, passDays: 27 },
    { cat: 'life', ages: ['teen'], goal: '휴대폰 22시까지 넣기', icon: 'clock', sub: '잠들기 전', perDay: 5000, passDays: 27 },
    { cat: 'life', ages: ['teen'], goal: '아침 스스로 일어나기', icon: 'clock', sub: '준비 10분', perDay: 5000, passDays: 27 },
    { cat: 'life', ages: ['teen'], goal: '방 정리 10분', icon: 'broom', sub: '매일 한 번', perDay: 5000, passDays: 27 },
    { cat: 'health', ages: ['teen'], goal: '달리기 20분', icon: 'flame', sub: '매일 저녁', perDay: 5000, passDays: 27 },
    { cat: 'health', ages: ['teen'], goal: '물 1컵 3번 마시기', icon: 'sun', sub: '아침·점심·저녁', perDay: 5000, passDays: 30 },
    { cat: 'health', ages: ['teen'], goal: '23시 전에 자기', icon: 'moon', sub: '수면 습관', perDay: 5000, passDays: 27 },
    /* --- 대학생·취준 --- */
    { cat: 'study', ages: ['univ'], goal: '모의고사 1회 풀기', icon: 'check', sub: '매일 한 세트', perDay: 5000, passDays: 27 },
    { cat: 'study', ages: ['univ'], goal: '전공서 10쪽 읽기', icon: 'book', sub: '매일 조금씩', perDay: 5000, passDays: 27 },
    { cat: 'study', ages: ['univ'], goal: '오답 정리 20분', icon: 'pen', sub: '저녁마다', perDay: 5000, passDays: 27 },
    { cat: 'life', ages: ['univ'], goal: '30분 안에 책상 앞', icon: 'clock', sub: '기상 직후', perDay: 5000, passDays: 27 },
    { cat: 'life', ages: ['univ'], goal: '하루 1시간 폰 멀리', icon: 'moon', sub: '집중 시간', perDay: 5000, passDays: 27 },
    { cat: 'life', ages: ['univ'], goal: '방 청소 15분', icon: 'broom', sub: '매일 한 번', perDay: 5000, passDays: 27 },
    { cat: 'health', ages: ['univ'], goal: '헬스장 30분', icon: 'flame', sub: '하루 한 번', perDay: 5000, passDays: 27 },
    { cat: 'health', ages: ['univ'], goal: '물 1L 마시기', icon: 'sun', sub: '하루 세 번', perDay: 5000, passDays: 30 },
    { cat: 'health', ages: ['univ'], goal: '7시간 수면 지키기', icon: 'moon', sub: '수면 습관', perDay: 5000, passDays: 27 },
    /* --- 직장인·부모 (역방향·성인 계약 포함) --- */
    { cat: 'study', ages: ['work'], goal: '한 달 미라클 모닝', icon: 'sun', sub: '성공하면 전공 도전 찬성', ticket: '전공 도전 찬성권', cn: '나', sn: '부모님', hot: 1, passDays: 27 },
    { cat: 'study', ages: ['work'], goal: '자기 전 20분 책 읽기', icon: 'book', sub: '하루 마무리', perDay: 5000, passDays: 27 },
    { cat: 'study', ages: ['work'], goal: '하루 15분 배우기', icon: 'type', sub: '온라인 강의', perDay: 5000, passDays: 27 },
    { cat: 'life', ages: ['work'], goal: '부모님께 하루 1번 안부 인사 드리기', icon: 'heart', sub: '전화 한 통', ticket: '부모님과 저녁 한 끼', cn: '나', sn: '부모님', hot: 1, passDays: 27 },
    { cat: 'life', ages: ['work'], goal: '아침 10분 명상', icon: 'moon', sub: '하루 시작', perDay: 5000, passDays: 27 },
    { cat: 'life', ages: ['work'], goal: '집안일 15분', icon: 'broom', sub: '매일 한 번', perDay: 5000, passDays: 27 },
    { cat: 'health', ages: ['work'], goal: '엄마 매일 30분 운동', icon: 'flame', sub: '자녀가 용돈 보내드리기', perDay: 5000, passDays: 27, cn: '엄마', sn: '자녀', hot: 1 },
    { cat: 'health', ages: ['work'], goal: '하루 8잔 물 마시기', icon: 'sun', sub: '아침·점심·저녁', perDay: 3000, passDays: 30 },
    { cat: 'health', ages: ['work'], goal: '23시 전에 자기', icon: 'moon', sub: '수면 습관', perDay: 5000, passDays: 27 }
  ];
  /* 성인·역방향 계약은 '아이/부모' 대신 '도전자/응원자'로 말한다 */
  function adultAge(age) { return age === 'univ' || age === 'work'; }
  function packTicket(it) { return (it && it.ticket) || ''; }
  function packItems(cat, age) {
    return PACK_ITEMS.filter(function (x) { return x.cat === cat && x.ages.indexOf(age) >= 0; }).slice(0, 3);
  }

  /* v2.5 : 마일스톤 배지 (3·7·15·21·30일) */
  /* sub = 배지를 받은 뒤에 보이는 말 · hint = 아직 받기 전 「다음 목표」 안내 (v2.5.1: 달성 전에 "넘었어요"가 뜨지 않게 분리) */
  var MILESTONES = [
    { d: 3, label: '3일', sub: '습관이 붙는 첫 고비', hint: '첫 고비, 3일만 넘기면 붙어요', icon: 'spark' },
    { d: 7, label: '7일', sub: '일주일을 채웠어요', hint: '7일 연속이면 소원권도 받아요', icon: 'flame' },
    { d: 15, label: '15일', sub: '절반을 넘었어요', hint: '30일의 절반, 여기가 고비예요', icon: 'medal' },
    { d: 21, label: '21일', sub: '3주 · 이제 습관이에요', hint: '3주를 채우면 습관이 돼요', icon: 'medal' },
    { d: 30, label: '30일', sub: '30칸 완주', hint: '마지막 칸, 완주까지 한 걸음', icon: 'medal' }
  ];
  /* v2.5 : 부모가 보내는 칭찬 스티커 */
  var STICKERS = [
    { k: 'best', label: '최고예요', short: '최고' },
    { k: 'nice', label: '멋져요', short: '멋져' },
    { k: 'thanks', label: '고마워요', short: '고마' }
  ];
  function stickerOf(k) {
    for (var i = 0; i < STICKERS.length; i++) if (STICKERS[i].k === k) return STICKERS[i];
    return null;
  }
  /* v2.5 : ?ref= 유입별 환영 문구 (약국·학원 등 오프라인 제휴) */
  var REF_COPY = {
    pharmacy: { t: '약국에서 받은 링크예요', d: '약사 선생님이 권한 30일 습관 계약 · 하루 5초면 돼요.' },
    academy: { t: '학원에서 받은 링크예요', d: '선생님이 권한 30일 숙제·복습 약속 · 부모님이 보상해요.' },
    school: { t: '학교에서 받은 링크예요', d: '우리 반 30일 약속 · 아이와 부모가 함께 채워요.' },
    pwa: { t: '홈 화면에서 열었어요', d: '오늘 인증은 여기서 5초면 끝나요.' },
    family: { t: '가족이 보낸 링크예요', d: '초대받은 화면에서 바로 시작할 수 있어요.' },
    /* v2.8 : 콘텐츠·이미지 유입 구분 */
    blog: { t: '블로그에서 오셨네요', d: '약사가 만든 30일 보상 계약서 · 하루 5초면 돼요.' },
    insta: { t: '카드뉴스에서 오셨네요', d: '30칸 보드와 영수증·증명서로 남는 약속이에요.' },
    qr: { t: 'QR로 오셨네요', d: '부모와 아이가 함께 쓰는 30일 계약서 · 무료예요.' },
    cert: { t: '증명서를 보고 오셨네요', d: '우리 아이도 30일 계약서를 써 볼 수 있어요.' },
    contract: { t: '계약서를 보고 오셨네요', d: '서명한 약속이 30일 뒤 영수증으로 남아요.' },
    /* v3.8.2 J1~J4 : 카드 종류·부모·증인 공유를 따로 센다 */
    brag: { t: '자랑 카드를 보고 오셨네요', d: '우리 아이도 30일 계약서를 무료로 시작할 수 있어요.' },
    receipt: { t: '30일 영수증을 보고 오셨네요', d: '기록은 남습니다 · 다음 30일을 새로 시작해 보세요.' },
    'share-parent': { t: '친구 부모님이 보낸 링크예요', d: '무료로 30일 계약서를 만들고 미리 볼 수 있어요 · 공유는 보호자 로그인' },
    'share-witness': { t: '지켜보던 분이 보낸 링크예요', d: '30일 약속 계약서를 써 볼 수 있어요 · 무료예요.' },
    share: { t: '공유 링크로 오셨네요', d: '초대받은 화면에서 바로 시작할 수 있어요.' },
    fridge: { t: '냉장고 QR이에요', d: '이 기기에 계약서가 있으면 바로 오늘 인증으로 열려요.' }
  };

  function seasonKey() {
    var now = new Date(), m = now.getMonth() + 1, dd = now.getDate();
    /* v3.3 : 1/25 ~ 2/15 는 설 시즌 (세뱃돈 대신 계약서) */
    if ((m === 1 && dd >= 25) || (m === 2 && dd <= 15)) return 'lunar';
    if (m === 12 || m <= 2) return 'winter';
    if (m >= 3 && m <= 5) return 'spring';
    if (m >= 6 && m <= 8) return 'summer';
    return '';
  }
  function missionsNow() {
    var k = seasonKey();
    return (k && SEASON_PACKS[k]) ? SEASON_PACKS[k].items : MISSIONS;
  }
  /* 현금 말고도 고를 수 있는 보상 — 완주하면 한 번 더 */
  var REWARD_BONUS = ['🎁 갖고 싶은 선물', '🎮 게임 30분', '🍗 치킨 한 마리', '🎡 놀이공원 하루'];
  var AMOUNTS = [
    { v: 3000, label: '3천원', sub: '총 9만원' },
    { v: 5000, label: '5천원', sub: '총 15만원' },
    { v: 10000, label: '1만원', sub: '총 30만원' },
    { v: 20000, label: '2만원', sub: '총 60만원' }
  ];
  var PASS_OPTS = [
    { v: 27, label: '27일', sub: '건너뛰기 3번' },
    { v: 25, label: '25일', sub: '건너뛰기 5번' },
    { v: 30, label: '30일', sub: '하루도 빠짐없이' }
  ];
  /* 데모 방 10일 인증 ↔ 샘플 썸네일 */
  var SAMPLE_DAY = { 1: 1, 2: 2, 3: 3, 4: 4, 6: 5, 7: 6, 8: 7, 10: 8, 11: 9, 12: 10 };

  /* ---------------- 상태 계산 (이벤트 소싱) ---------------- */

  /* v3.3 : 취소 이력 도우미 — 서버가 붙인 역할(r)·시각(ts)을 먼저 믿는다 */
  function auditT(op) { var ts = Number(op && op.ts) || 0; return ts > 1e12 ? ts : (ts > 1e9 ? ts * 1000 : (Number(op && op.t) || 0)); }
  function auditBy(op, dflt) { var r = op && (op.r || op.by); return r === 'sponsor' || r === 'challenger' ? r : dflt; }
  var AUDIT_WORD = { undo: '인증 기록을 취소', skip_undo: '건너뛰기를 취소', approve_undo: '확인 도장을 취소', reward_undo: '보상 도장을 취소' };
  function auditLine(a) {
    var x = new Date(a.t || 0), when = a.t ? fmtMD(dateKey(x)) + ' ' + (x.getHours() < 12 ? '오전 ' : '오후 ') + (((x.getHours() + 11) % 12) + 1) + ':' + pad(x.getMinutes()) : '';
    return esc(josa(nameOf(a.by), '이', '가')) + ' ' + (when ? when + '에 ' : '') + (AUDIT_WORD[a.kind] || '기록을 취소') + '했어요';
  }

  function derive(ops) {
    var st = { cfg: null, rec: {}, nudges: [], reward: null, consent: null, signs: {}, cheers: {}, received: null,
      amends: [], amendPending: null, amendApplied: null, amendAccepted: 0,
      /* v3.0 */ pings: [], pauses: [], reports: [], rewardPhoto: null,
      /* v3.2 : 부모 확인 도장 · 가족 증인 한마디 · 소원권 사용 · 30일 뒤 편지 */
      approvals: {}, witnessNotes: [], wishUsed: [], letter: null,
      audit: [],                                            /* v3.3 : 취소 이력 (안심핑 #11) */
      /* v3.9c 킥3 : 보류권 (계약당 1회) · 사과로 해제 */
      hold: null, holdOff: null };
    var decs = {};                 /* v2.6 : 수정 제안에 대한 답(수락/거절) — 제안보다 늦게 정렬돼도 붙는다 */
    var pdec = {};                 /* v3.0 : 3일 쉼표 제안에 대한 답 */
    /* v2.7 : 서버 시각(ts)이 있으면 그걸로 순서를 정한다 — 두 기기 시계가 달라도 '취소'가 '인증'보다 앞서지 않게.
       아직 서버에 안 간 내 기록은 기기 시각에 서버와의 차이(skew)를 더해 비교한다. */
    var skew = (typeof Cloud !== 'undefined' && Cloud.skew) || 0;
    var keyOf = function (o) { return o.ts ? Number(o.ts) : (Number(o.t) || 0) + skew; };
    var list = (ops || []).slice().sort(function (a, b) {
      return (keyOf(a) - keyOf(b)) || (String(a.id) < String(b.id) ? -1 : 1);
    });
    for (var i = 0; i < list.length; i++) {
      var op = list[i];
      if (!op || !op.k) continue;
      if (op.k === 'config') {
        st.cfg = Object.assign({}, st.cfg || {}, op.v || {});
        if (op.v && op.v.names) {
          /* V32-009 : 이름은 8자·제어문자 제거 — 서버에서 온 값도 화면 규칙과 같게 */
          st.cfg.names = {
            challenger: cleanText(op.v.names.challenger, 8),
            sponsor: cleanText(op.v.names.sponsor, 8)
          };
        }
        if (op.v) {
          st.cfg.goal = cleanText(op.v.goal, 20) || st.cfg.goal;
          st.cfg.bonus = cleanText(op.v.bonus, 14);
          /* v3.3 : 달성률 구간 보너스 · 저축 매칭 · 부모도 거는 약속 (정해진 값만) */
          st.cfg.tiers = op.v.tiers === true;
          st.cfg.match = [10, 20, 30, 50].indexOf(Number(op.v.match)) >= 0 ? Number(op.v.match) : 0;
          st.cfg.pledge = cleanText(op.v.pledge, 24);
          /* 서버에서 온 숫자도 화면 규칙과 같게 — 글자가 섞이면 passDays 가 HTML 에 그대로 들어간다 */
          st.cfg.perDay = Math.max(0, Math.min(100000, Math.round(Number(st.cfg.perDay)) || 0));
          st.cfg.passDays = Math.max(1, Math.min(30, Math.round(Number(st.cfg.passDays)) || 27));
        }
      } else if (op.k === 'check') {
        var ckDate = safeDate(op.date);
        if (!ckDate) continue;
        st.rec[ckDate] = { check: {
          id: op.id, t: Number(op.t) || 0,
          /* V32-007 : 메모는 40자까지만, 사진 출처는 정해진 값만 */
          memo: cleanText(op.memo, 40), hasPhoto: op.hasPhoto === true,
          src: op.src === 'album' ? 'album' : (op.src === 'cam' ? 'cam' : (op.src === 'camera' ? 'camera' : '')),
          offT: Number(op.offT) || 0,
          /* v3.9b 킥1 : 미룬 날을 갚는 인증 — 그날 2칸 (repay = 미룬 날짜) */
          n: op.n === 2 && safeDate(op.repay) ? 2 : 1, repay: op.n === 2 ? (safeDate(op.repay) || '') : '',
          /* v3.9c 킥2 : 오늘의 물건 (사진 인증에서만, 8자) */
          item: cleanText(op.item, 8)
        } };
      } else if (op.k === 'skip') {
        var skDate = safeDate(op.date);
        /* v3.9b 킥1 : defer 가 붙은 skip 은 '미루기' — 기한(미룬 날+3일)은 늘 날짜로 다시 계산한다(보낸 값은 믿지 않음) */
        if (skDate) st.rec[skDate] = op.defer ? { skip: true, defer: { due: addDays(skDate, 3) } } : { skip: true };
      } else if (op.k === 'undo') {
        var unDate = safeDate(op.date);
        if (unDate) {
          /* v3.3 : 누가·언제 취소했는지 남긴다 — 서버 시각(ts)이 있으면 그것을 쓴다 */
          var unWas = st.rec[unDate] && st.rec[unDate].skip ? 'skip' : 'check';
          st.audit.push({ kind: unWas === 'skip' ? 'skip_undo' : 'undo', date: unDate, t: auditT(op), by: auditBy(op, 'challenger') });
          delete st.rec[unDate];
        }
      } else if (op.k === 'nudge') {
        st.nudges.push({ id: op.id, from: op.from, t: Number(op.t) || 0, note: cleanText(op.note, 20) });
      } else if (op.k === 'reward') {
        st.reward = {
          id: op.id, t: Number(op.t) || 0, by: op.by || 'sponsor', kind: op.kind === 'partial' ? 'partial' : 'full',
          amount: Number(op.amount) || 0, note: cleanText(op.note, 24)
        };
      } else if (op.k === 'reward-undo') {
        if (st.reward) st.audit.push({ kind: 'reward_undo', date: '', t: auditT(op), by: auditBy(op, 'sponsor') });
        st.reward = null;
      } else if (op.k === 'consent') {
        /* v3.3 : 동의 문구 버전을 함께 남긴다 (안심핑 #39) — 버전이 없으면 v3.2 이전 동의 */
        st.consent = { t: op.t, by: 'sponsor', ver: /^v\d\.\d{1,2}$/.test(String(op.ver || '')) ? String(op.ver) : '', ts: Number(op.ts) || 0 };
      } else if (op.k === 'sign') {
        var sgRole = op.role === 'sponsor' ? 'sponsor' : 'challenger';
        st.signs[sgRole] = { sig: op.sig || '', t: op.t };
      } else if (op.k === 'cheer') {
        var chDate = safeDate(op.date);
        if (chDate) st.cheers[chDate] = { note: cleanText(op.note, 20), st: stickerOf(op.st) ? op.st : '', t: Number(op.t) || 0, by: op.r || op.by || 'sponsor' };
      } else if (op.k === 'approve') {
        /* V32-106 : 부모 확인 도장 — 날짜마다 한 번, 취소는 approve_undo */
        var apDate = safeDate(op.date);
        if (apDate) st.approvals[apDate] = { t: Number(op.t) || 0, by: 'sponsor', note: cleanText(op.note, 20) };
      } else if (op.k === 'approve_undo') {
        var apUn = safeDate(op.date);
        if (apUn && st.approvals[apUn]) st.audit.push({ kind: 'approve_undo', date: apUn, t: auditT(op), by: auditBy(op, 'sponsor') });
        if (apUn) delete st.approvals[apUn];
      } else if (op.k === 'witness_note') {
        /* V32-114 : 가족 증인 한마디 — 증인 역할만, 40자 */
        var wn = cleanText(op.note, 40);
        if (wn) st.witnessNotes.push({ id: op.id, t: Number(op.t) || 0, note: wn, by: op.r || op.by || 'witness',
          who: cleanText(op.who, 8) || '' });                 /* v3.3 : 증인 호칭 (할머니·이모 …) */
      } else if (op.k === 'wish_used') {
        /* V32-121 : 소원권 사용 표시 (부모가 '썼어요'를 눌렀을 때) */
        st.wishUsed.push({ id: op.id, t: Number(op.t) || 0, n: Math.max(1, Math.min(9, Number(op.n) || 1)), by: op.r || op.by || 'sponsor' });
      } else if (op.k === 'letter') {
        /* V32-129 : 30일 뒤 편지 — 시작할 때 아이가 한 줄, 끝나면 열린다 */
        var lt = cleanLetter(op.text);
        if (lt) st.letter = { text: lt, t: Number(op.t) || 0, by: op.r || 'challenger' };
      } else if (op.k === 'received') {
        st.received = { t: op.t, amount: Number(op.amount) || 0 };
      } else if (op.k === 'hold') {
        /* v3.9c 킥3 : 아이가 그날 확인 도장을 보류 — 계약당 첫 번째만 */
        var hdDate = safeDate(op.date);
        if (hdDate && !st.hold) st.hold = { date: hdDate, note: cleanText(op.note, 40), t: Number(op.ts || op.t) || 0 };
      } else if (op.k === 'hold_off') {
        /* 부모의 사과 한마디 — 보류한 날짜와 같을 때만, 한 번 */
        var hoDate = safeDate(op.date);
        if (st.hold && !st.holdOff && hoDate === st.hold.date) st.holdOff = { note: cleanText(op.note, 40), t: Number(op.ts || op.t) || 0 };
      } else if (op.k === 'amend_propose') {
        var av = (op.v && typeof op.v === 'object') ? op.v : {};
        st.amends.push({
          id: op.id, t: op.t || 0, by: op.r || op.by || '',
          v: av, note: String(av.note || '').slice(0, 40), dec: null
        });
      } else if (op.k === 'amend_accept' || op.k === 'amend_reject') {
        var ref = String(op.ref || op.rid || '');
        if (ref && !decs[ref]) {
          decs[ref] = { kind: op.k === 'amend_accept' ? 'accept' : 'reject', by: op.r || op.by || '', t: op.t || 0 };
        }
      } else if (op.k === 'ping') {
        st.pings.push({ id: op.id, t: op.t || 0, from: op.r || op.from || 'sponsor', note: cut(op.note, 40), kind: op.kind === 'care' ? 'care' : 'check' });
      } else if (op.k === 'pause_req') {
        var pFrom = /^\d{4}-\d{2}-\d{2}$/.test(String(op.from || '')) ? op.from : '';
        st.pauses.push({ id: op.id, t: op.t || 0, by: op.r || op.by || '', from: pFrom, days: clamp(Number(op.days) || 3, 1, 3), dec: null });
      } else if (op.k === 'pause_ok' || op.k === 'pause_no') {
        var pRef = String(op.ref || '');
        if (pRef && !pdec[pRef]) pdec[pRef] = { kind: op.k === 'pause_ok' ? 'ok' : 'no', by: op.r || op.by || '', t: op.t || 0 };
      } else if (op.k === 'report') {
        st.reports.push({ id: op.id, t: op.t || 0, by: op.r || op.by || '', date: op.date || '', reason: cut(op.reason, 80), kind: op.kind || 'photo' });
      } else if (op.k === 'reward_photo') {
        var rp = safeImg(op.photo);
        if (rp) st.rewardPhoto = { photo: rp, t: op.t || 0, by: op.r || op.by || 'sponsor' };
      } else if (op.k === 'reset') {
        st.rec = {}; st.nudges = []; st.reward = null; st.cheers = {};
        /* v3.2 : 확인 도장도 기록이므로 함께 지운다 (편지·증인 한마디는 계약서에 남긴다) */
        st.approvals = {};
      }
    }
    if (!st.consent && st.cfg && st.cfg.consent) st.consent = st.cfg.consent;
    /* v2.6 : 제안과 답을 짝지어 '대기 중'과 '반영된 조건'을 만든다 */
    var pend = null, applied = null;
    for (var aa = 0; aa < st.amends.length; aa++) {
      var ap = st.amends[aa];
      if (decs[ap.id]) ap.dec = decs[ap.id];
      if (!ap.dec) {
        if (!pend || ap.t > pend.t) pend = ap;
      } else if (ap.dec.kind === 'accept' && ap.v) {
        if (!applied || ap.dec.t >= applied.dec.t) applied = ap;
        st.amendAccepted++;
      }
    }
    st.amendPending = pend;
    st.amendApplied = applied ? applied.v : null;
    /* v3.0 : 3일 쉼표 — 제안과 답을 짝지어 확정된 것만 일정에 반영 */
    for (var pp = 0; pp < st.pauses.length; pp++) {
      var pq = st.pauses[pp];
      if (pdec[pq.id]) pq.dec = pdec[pq.id];
    }
    return st;
  }

  function roomState() {
    var st = App.st;
    if (!st || !st.cfg) return null;
    var cfg = st.cfg;
    /* v2.6 : 승인 전에 두 사람이 합의한 조건 수정은 두 기기 모두 같은 값으로 덮어쓴다 */
    var amApplied = st.amendApplied || null;
    if (amApplied) {
      cfg = Object.assign({}, cfg);
      if (amApplied.goal) cfg.goal = String(amApplied.goal).slice(0, 20);
      var amPer = Number(amApplied.perDay);
      if (amPer >= 1000) cfg.perDay = clamp(amPer, 1000, 100000);
      var amPass = Number(amApplied.passDays);
      if (amPass >= 1 && amPass <= 30) cfg.passDays = amPass;
      if (typeof amApplied.bonus === 'string') cfg.bonus = amApplied.bonus.slice(0, 14);
    }
    var passDays = cfg.passDays || 27;
    var today = App.todayKey;
    var start = cfg.start || today;
    /* v3.0 : 두 사람이 동의한 3일 쉼표는 달력에서 건너뛰고 계약 끝을 뒤로 민다 */
    var pausesOn = (st.pauses || []).filter(function (p) { return p.dec && p.dec.kind === 'ok' && p.from; });
    function inPause(k) {
      for (var a = 0; a < pausesOn.length; a++) {
        var pf = pausesOn[a].from;
        if (k >= pf && k <= addDays(pf, pausesOn[a].days - 1)) return true;
      }
      return false;
    }
    var days = [], cur = start, guard = 0;
    while (days.length < 30 && guard < 500) {
      guard++;
      if (inPause(cur)) { cur = addDays(cur, 1); continue; }
      days.push({ i: days.length + 1, date: cur });
      cur = addDays(cur, 1);
    }
    var endDay = days[days.length - 1].date;
    var beforeStart = diffDays(today, start) > 0;
    var todayIdx = -1;
    for (var ti = 0; ti < days.length; ti++) if (days[ti].date === today) { todayIdx = ti; break; }
    var pausedNow = !beforeStart && todayIdx < 0 && today <= endDay && inPause(today);
    var over = !beforeStart && todayIdx < 0 && !pausedNow && diffDays(endDay, today) > 0;
    var passed = 0;
    for (var pi = 0; pi < days.length; pi++) if (days[pi].date < today) passed++;
    var elapsedRaw = beforeStart ? diffDays(start, today) : (todayIdx >= 0 ? todayIdx : passed);
    var elapsed = clamp(elapsedRaw, 0, 29);
    var done = 0, skipped = 0, missed = 0;
    /* v3.9b 킥1 : 내일 두 칸 — 미룬 날(D)은 D+1~D+3 중 2칸 인증(repay=D)이 있으면 '갚음'(인증 1일로 셈),
       기한 안이면 '미룸'(건너뛰기·연속에 영향 없음), 기한이 지나거나 계약이 끝나면 '건너뜀'으로 확정 */
    var repaidBy = {};
    Object.keys(st.rec).forEach(function (rk) {
      var rc = st.rec[rk] && st.rec[rk].check;
      if (rc && rc.n === 2 && rc.repay) {
        var drec = st.rec[rc.repay];
        if (drec && drec.skip && drec.defer && rk > rc.repay && rk <= drec.defer.due && !repaidBy[rc.repay]) repaidBy[rc.repay] = rk;
      }
    });
    var pendingDefer = null, deferN = 0;
    /* v3.9.4 P0-3 : 미루기는 계약당 1번 — 미룬 기록(갚았든 아니든)이 하나라도 있으면 다시 못 건다.
       예전엔 갚고 나면 다시 미룰 수 있어 '미루기 → 2칸 인증'을 반복하면 15번 인증으로 30칸이 찼다. */
    var deferUsed = 0;
    Object.keys(st.rec).forEach(function (rk) { var r0 = st.rec[rk]; if (r0 && r0.skip && r0.defer) deferUsed++; });
    var repaidN = 0;
    for (var i = 1; i <= 30; i++) {
      var sd = days[i - 1];
      var date = sd.date;
      var rec = st.rec[date] || null;
      var status, deferSt = '';
      if (rec && rec.skip && rec.defer) {
        if (repaidBy[date]) {
          deferSt = 'repaid'; repaidN++;
          rec = { check: { id: 'repay-' + date, t: 0, memo: '', hasPhoto: false, src: '', offT: 0, n: 1, repay: '', repaidOn: repaidBy[date] }, repaid: repaidBy[date] };
        } else if (!over && today <= rec.defer.due) deferSt = 'pending';
        else deferSt = 'lapsed';
      }
      if (rec && rec.check) { status = 'done'; done++; }
      else if (deferSt === 'pending') {
        status = 'skip'; deferN++;
        if (!pendingDefer) pendingDefer = { date: date, due: rec.defer.due, i: i };
      }
      else if (rec && rec.skip) { status = 'skip'; skipped++; }
      else if (date < today) { status = 'miss'; missed++; }
      else { status = 'future'; }
      if (date === today && !over) {
        if (status === 'done') status = 'done-today';
        else if (status === 'skip') status = 'skip-today';
        else status = 'today';
      }
      days[i - 1] = { i: i, date: date, status: status, rec: rec, defer: deferSt };
    }
    var todayDay = null;
    if (!over && todayIdx >= 0) todayDay = days[todayIdx];
    /* v3.9b P0-3 : 오늘 바로 앞까지 연속으로 놓친 날 수 (미룬 날·건너뛴 날·쉼표는 놓친 게 아님) */
    var missRun = 0;
    if (todayDay) for (var mr = todayIdx - 1; mr >= 0; mr--) { if (days[mr].status === 'miss') missRun++; else break; }

    /* 연속 기록 — 오늘 기록 전이면 어제까지의 연속을 유지해서 보여준다 */
    var run = 0, best = 0, streakDates = [];
    for (var k = 0; k < days.length; k++) {
      var dd = days[k];
      /* v3.8.2 : 남은 날(오늘 포함)은 연속에서 빼고 거기서 멈춘다.
         예전엔 30일 끝까지 돌아 아직 안 온 날에서 연속이 0으로 지워졌다. */
      if (dd.date >= today && !over) break;
      if (dd.rec && dd.rec.check) {
        run++;
        if (run > best) best = run;
      } else if (dd.defer === 'pending') {
        /* v3.9b : 미룬 날은 갚을 때까지 연속을 끊지 않는다 */
      } else run = 0;
    }
    var todayRec = todayDay && todayDay.rec;
    if (!over && todayRec && todayRec.check) { run++; if (run > best) best = run; }
    else if (!over && todayRec && todayRec.skip && todayDay.defer !== 'pending') run = 0;
    var streak = run;
    if (streak > 0) {
      var from = Math.max(0, doneStopIndex(days, today, over, streak));
      for (var s = from; s < from + streak && s < days.length; s++) streakDates.push(days[s].date);
    }

    /* v3.1 : 소원권 — 연속 7일을 채울 때마다 1장 (쉼표 날은 days 에 없으니 연속을 끊지 않는다)
       30일을 기다리지 않는 중간 보상. 쓰는 방법은 두 사람이 정한다(앱은 장수만 센다) */
    var wishes = 0, wr = 0;
    for (var wk = 0; wk < days.length; wk++) {
      var wdd = days[wk];
      if (wdd.rec && wdd.rec.check) { wr++; if (wr % 7 === 0) wishes++; }
      else if (wdd.date >= today) break;              /* 오늘(아직 전)·미래 */
      else if (wdd.defer === 'pending') continue;     /* v3.9b : 미룬 날은 갚을 때까지 끊지 않음 */
      else wr = 0;
    }

    /* v2.5 : 이번 주(오늘 포함 최근 7일, 시작 전·미래 제외) */
    var weekDone = 0, weekTotal = 0, weekPaid = 0;   /* v3.9.4 P0-3 : weekPaid = 돈으로 셀 날 (갚은 미룬 날 제외) */
    for (var w = 0; w < days.length; w++) {
      var wd = days[w], wDiff = diffDays(wd.date, today);
      if (wDiff > 6 || wDiff < 0) continue;
      weekTotal++;
      if (wd.rec && wd.rec.check) { weekDone++; if (wd.defer !== 'repaid') weekPaid++; }
    }
    /* v2.5 : 마일스톤 배지 — 달성한 것과 다음 목표 */
    var badges = MILESTONES.map(function (m) {
      return { d: m.d, label: m.label, sub: m.sub, hint: m.hint || m.sub, icon: m.icon, got: done >= m.d };
    });
    var nextBadge = null;
    for (var b = 0; b < badges.length; b++) if (!badges[b].got) { nextBadge = badges[b]; break; }
    /* v2.5 : 응원 하트·칭찬 스티커 집계 */
    var cheerKeys = Object.keys(st.cheers || {}), stickerCount = 0;
    for (var ck = 0; ck < cheerKeys.length; ck++) if (st.cheers[cheerKeys[ck]].st) stickerCount++;

    /* V32-110 : 부모 확인 도장 집계 — 인증한 날에만 센다 */
    var approvals = st.approvals || {};
    var approvalCount = 0;
    for (var ak = 0; ak < days.length; ak++) {
      if (approvals[days[ak].date] && days[ak].rec && days[ak].rec.check) approvalCount++;
    }
    var todayApproved = !!(todayDay && approvals[todayDay.date]);
    var wishesUsed = 0;
    (st.wishUsed || []).forEach(function (w) { wishesUsed += Math.max(1, Number(w.n) || 1); });

    var total = cfg.perDay * 30;
    /* v3.9.4 P0-3 : 보드는 갚은 미룬 날까지 2칸을 그대로 채우지만, 돈은 실제로 인증한 날만 — paidDays = done - 갚은 미룬 날 */
    var paidDays = Math.max(0, done - repaidN);
    var saved = paidDays * cfg.perDay;
    var daysAfterToday = over ? 0 : Math.max(0, 30 - passed - (todayIdx >= 0 ? 1 : 0));
    var todayCanAdd = (todayDay && !(todayDay.rec && (todayDay.rec.check || todayDay.rec.skip))) ? 1 : 0;
    var maxPossible = over ? done : Math.min(30, done + todayCanAdd + daysAfterToday + deferN);
    var allowance = Math.max(0, 30 - passDays);
    var skipLeft = Math.max(0, allowance - skipped - missed);   /* 놓친 날도 성공 여유를 줄인다 (성공 = 인증일 ≥ 성공 기준) */

    return {
      cfg: cfg, start: start, end: endDay, today: today,
      elapsed: elapsed, elapsedRaw: elapsedRaw, days: days,
      done: done, skipped: skipped, missed: missed, paidDays: paidDays, repaidN: repaidN, deferUsed: deferUsed,
      saved: saved, total: total, todayDay: todayDay,
      bonus: cfg.bonus || '', reward: st.reward, success: done >= passDays,
      /* v2.3 이전 계약(동의 기록 없음)은 그대로 사진 허용 */
      consent: st.consent || (cfg.v23 ? null : { legacy: true }),
      over: over,
      beforeStart: beforeStart,
      dLabel: beforeStart ? 'D-' + (-diffDays(start, today)) : (pausedNow ? '쉼표 중' : (elapsedRaw === 0 ? '1일차' : (over ? '종료' : Math.min(30, elapsedRaw + 1) + '일차'))),
      onTrack: (done + daysAfterToday + deferN) >= passDays,
      impossible: !over && maxPossible < passDays,
      maxPossible: maxPossible, daysAfterToday: daysAfterToday,
      allowance: allowance, skipLeft: skipLeft,
      /* v3.9b 킥1 : 갚을 미룬 날(계약당 1개) · 오늘 인증이 2칸이 되는지 */
      pendingDefer: pendingDefer, missRun: missRun,
      /* v3.9c 킥3 : 보류권 — holdOn = 보류 중(사과 전) */
      hold: st.hold, holdOff: st.holdOff, holdOn: !!(st.hold && !st.holdOff),
      repayToday: !!(pendingDefer && todayDay && todayDay.date > pendingDefer.date && todayDay.date <= pendingDefer.due),
      streak: streak, bestStreak: best, streakDates: streakDates,
      wishes: wishes, toNextWish: 7 - (wr % 7),
      /* V32-121 : 쓴 소원권을 빼고 남은 장수 */
      wishesUsed: wishesUsed, wishLeft: Math.max(0, wishes - wishesUsed),
      approvals: approvals, approvalCount: approvalCount, todayApproved: todayApproved,
      witnessNotes: st.witnessNotes || [], letter: st.letter || null,
      weekDone: weekDone, weekTotal: weekTotal, weekPaid: weekPaid,
      /* v3.9.4 P0-3 : 돈으로 받을 수 있는 최대 일수 — 미룬 날(갚기 전·후)은 보드 칸일 뿐 돈이 아니다 */
      maxPaid: Math.max(0, maxPossible - repaidN - deferN),
      badges: badges, nextBadge: nextBadge, stickerCount: stickerCount,
      round: Math.max(1, Number(cfg.round) || 1),
      prevRounds: Array.isArray(cfg.prevRounds) ? cfg.prevRounds : [],
      ref: cfg.ref || '',
      signs: st.signs || {}, cheers: st.cheers || {}, received: st.received || null,
      amend: amendStateOf(st, cfg),
      /* v3.0 : 쉼표·인증 요청·신고·보상 사진 */
      pausedNow: pausedNow, pauseAccepted: pausesOn.length, pausePending: (function () {
        var pp = null;
        (st.pauses || []).forEach(function (x) { if (!x.dec && (!pp || x.t > pp.t)) pp = x; });
        return pp;
      })(),
      pauseUsed: pausesOn.length, pings: st.pings || [], reports: st.reports || [], rewardPhoto: st.rewardPhoto || null,
      /* 보호자 동의 전에는 화면도 체크 인증으로 (카드 문구와 실제 인증이 같아야 한다) */
      verifyEff: (st.consent || (cfg.v23 ? null : { legacy: true })) ? cfg.verify : 'check',
      cheerCount: Object.keys(st.cheers || {}).length,
      roles: (PRESETS[cfg.preset] || PRESETS.parent).roles
    };
  }

  /* v3.9a : 이 역할이 서명했는지 — 계약서에 그린 서명(cfg.sig) 또는 서명 op */
  function signedRole(rs, role) {
    if (!rs) return false;
    var cfg = rs.cfg || {};
    return !!(rs.signs && rs.signs[role] && rs.signs[role].sig) || !!(cfg.sigBy === role && cfg.sig);
  }

  /* v2.6 : 승인(서명·동의) 전 조건 수정 — 계약 카드와 같은 기준으로 서명 상태를 본다 */
  function amendStateOf(st, cfg) {
    var sigC = (cfg.sigBy === 'challenger' && cfg.sig) ? cfg.sig : ((st.signs && st.signs.challenger && st.signs.challenger.sig) || '');
    var sigS = (cfg.sigBy === 'sponsor' && cfg.sig) ? cfg.sig : ((st.signs && st.signs.sponsor && st.signs.sponsor.sig) || '');
    var anyRecord = Object.keys(st.rec || {}).length > 0;
    var signedUp = (!!sigC && !!sigS) || (!!st.consent && !!sigC);
    return {
      list: st.amends || [], pending: st.amendPending || null, applied: st.amendApplied || null,
      accepted: st.amendAccepted || 0,
      locked: anyRecord || signedUp,
      lockWhy: anyRecord ? 'record' : (signedUp ? 'signed' : '')
    };
  }

  /* 연속 구간의 시작 인덱스 (오늘 기록 전이면 어제에서 끝남) */
  function doneStopIndex(days, today, over, streak) {
    var end = -1;
    for (var i = 0; i < days.length; i++) {
      if (days[i].date === today && !over) { continue; }
      if (days[i].rec && days[i].rec.check) end = i;
    }
    if (end < 0) return 0;
    return end - streak + 1;
  }

  /* ---------------- 초대 토큰 (방마다 도전자 c · 응원자 s) ---------------- */
  var TOKEN_BYTES = 24;              /* 192비트 */
  function b64url(bytes) {
    var s = '';
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function newToken() {
    var a = new Uint8Array(TOKEN_BYTES);
    var ok = false;
    try { if (window.crypto && crypto.getRandomValues) { crypto.getRandomValues(a); ok = true; } } catch (e) {}
    if (!ok) for (var i = 0; i < a.length; i++) a[i] = Math.floor(Math.random() * 256);
    return b64url(a);
  }
  /* V32-013 : 방 번호 = c + 16진수 12자(48비트) — URL 에 넣어도 서버 규칙(영소문자·숫자)에 맞는다 */
  function newRoomId() {
    var a = new Uint8Array(6), ok = false;
    try { if (window.crypto && crypto.getRandomValues) { crypto.getRandomValues(a); ok = true; } } catch (e) {}
    if (!ok) for (var i = 0; i < a.length; i++) a[i] = Math.floor(Math.random() * 256);
    var s = 'c';
    for (var j = 0; j < a.length; j++) s += ('0' + a[j].toString(16)).slice(-2);
    return s;
  }
  function tokenStore(room) {
    try { return JSON.parse(localStorage.getItem('jaksim301:tk:' + room)) || {}; } catch (e) { return {}; }
  }
  function saveTokens(room, obj) {
    try { localStorage.setItem('jaksim301:tk:' + room, JSON.stringify(obj)); } catch (e) {}
  }
  function exactToken(room, role) {
    var t = tokenStore(room);
    return t[normalizeRole(role)] || '';
  }
  function pickToken(room, role) {
    var t = tokenStore(room);
    var r = normalizeRole(role);
    if (r === 'witness') return t.witness || '';
    return t[r] || t[otherRole(r)] || '';
  }
  /* 이 기기의 '내 역할' — 처음 만든 사람 또는 초대 링크로 들어온 역할.
     쓰기는 이 역할의 토큰으로만 한다 (상대 화면은 미리보기). */
  function ownRole(room) {
    var t = tokenStore(room);
    if (t.own === 'challenger' || t.own === 'sponsor' || t.own === 'witness') return t.own;
    if (t.challenger && !t.sponsor) return 'challenger';
    if (t.sponsor && !t.challenger) return 'sponsor';
    if (t.witness && !t.challenger && !t.sponsor) return 'witness';
    if (t.challenger) return 'challenger';
    return '';
  }
  /* 이 기기를 다른 역할의 기기로 넘길 때만 own을 바꾼다 (초대 링크로는 바뀌지 않는다) */
  function setOwn(room, role) {
    var t = tokenStore(room);
    if (!t[role]) return false;
    t.own = role;
    saveTokens(room, t);
    return true;
  }
  function roomThemeKey(room) { return 'jaksim301:theme:' + room; }
  function writeToken(room) {
    var own = ownRole(room);
    return own ? exactToken(room, own) : '';
  }
  /* 지금 보는 화면에서 기록할 수 있나? */
  function canWrite() {
    if (App.room === 'demo301') return App.role !== 'witness';
    if (App.role === 'witness') return false;               /* V32-113 : 증인은 읽기 전용 */
    var own = ownRole(App.room);
    if (!own) return Cloud.mode !== 'rpc';               /* 토큰 없는 예전 방(REST) */
    if (own === 'witness') return false;
    return App.role === own;
  }
  function isWitness() { return App.role === 'witness'; }
  function isPreview() {
    if (App.room === 'demo301') return false;
    if (App.role === 'witness') return false;
    var own = ownRole(App.room);
    return !!own && App.role !== own;
  }
  /* 초대 링크: 토큰은 ?room=...#k=... 해시로만 전달하고, 진입 즉시 주소창에서 지운다 */
  function inviteLink(room, role, theme, tokens) {
    var tok = tokens ? (tokens[normalizeRole(role)] || '') : exactToken(room, role);
    return location.origin + location.pathname +
      '?room=' + encodeURIComponent(room) + '&role=' + normalizeRole(role) +
      '&theme=' + (theme || App.theme) + (tok ? '#k=' + tok : '');
  }

  /* ---------------- Supabase ---------------- */
  /* RPC 호출 — SQL 미적용(함수 없음)과 토큰 거부를 구분해서 돌려준다 */
  /* v2.7 : 모든 서버 요청에 시간 제한 — 응답 없는 요청이 폴링을 영영 멈추게 하지 않도록 */
  var NET_TIMEOUT = 12000;
  function fetchT(url, opt, ms) {
    opt = opt || {};
    if (typeof AbortController === 'undefined') return fetch(url, opt);
    var ac = new AbortController();
    /* V32-014 : 이미 넘어온 signal 이 있으면 함께 취소되게 (덮어써서 취소가 안 되던 문제) */
    if (opt.signal) {
      if (opt.signal.aborted) ac.abort();
      else { try { opt.signal.addEventListener('abort', function () { try { ac.abort(); } catch (e) {} }); } catch (e) {} }
    }
    var tm = setTimeout(function () { try { ac.abort(); } catch (e) {} }, ms || NET_TIMEOUT);
    opt.signal = ac.signal;
    return fetch(url, opt).finally(function () { clearTimeout(tm); });
  }
  /* v3.11 : rpc 한 번 호출 — 상태 코드까지 돌려준다(로그인 세션이 만료되면 401 → 토큰 갱신 뒤 한 번 더) */
  async function rpcOnce(name, body) {
    var r;
    try {
      r = await fetchT(SUPA.url + '/rest/v1/rpc/' + name, {
        method: 'POST', headers: HJ(), body: JSON.stringify(body), cache: 'no-store'
      });
    } catch (e) { return { net: true }; }
    var txt = '';
    try { txt = await r.text(); } catch (e) {}
    var j = null;
    if (txt) { try { j = JSON.parse(txt); } catch (e) {} }
    return { status: r.status, ok: r.ok, j: j, txt: txt };
  }
  async function rpc(name, body) {
    var res = await rpcOnce(name, body);
    /* v3.11 : 로그인한 사용자의 JWT 가 만료돼 401 이면 한 번 갱신해 다시 부른다 */
    if (!res.net && res.status === 401 && Auth.isLoggedIn()) {
      var nt = await Auth.refresh();
      if (nt) res = await rpcOnce(name, body);
    }
    if (res.net) return { ok: false, err: 'net' };
    var r = { status: res.status, ok: res.ok }, j = res.j, txt = res.txt;
    if (r.status === 404) return { ok: false, err: 'nofunc' };
    if (!r.ok) {
      var msg = (j && (j.message || j.details || j.hint)) || txt || '';
      if ((j && j.code === 'PGRST202') || /could not find the function|schema cache/i.test(msg)) return { ok: false, err: 'nofunc' };
      if (r.status === 401 || r.status === 403) return { ok: false, err: 'denied' };
      return { ok: false, err: 'http', status: r.status, body: j };
    }
    if (!j || typeof j !== 'object') return { ok: false, err: 'bad' };
    return j;
  }

  /* ---------------- v3.11 보호자 로그인 (Supabase Auth · 카카오 PKCE + 이메일 보조) ----------------
     - 아이·부모·증인으로 초대 링크(?room=…#k=…)를 받아 쓰는 사람은 지금처럼 로그인 없이 그대로 씁니다.
     - 로그인한 사람은 모든 RPC 의 Authorization 에 자기 JWT 를 싣고, 서버 jaksim__role() 이 멤버십으로 역할을 돌려줍니다.
       (로그인하지 않았거나 세션이 없으면 예전과 똑같이 Bearer 공개키)
     - 세션은 localStorage 'jaksim301:auth' — supabase-js 없이 Auth REST 만 직접 부릅니다.
     - URL 해시(#k=)를 앱이 쓰므로 implicit(#access_token=) 흐름은 쓰지 않습니다 → PKCE(?code=) + auth/callback.html */
  var AUTH_KEY = 'jaksim301:auth';
  var AUTH_PKCE = 'jaksim301:auth:pkce';
  var AUTH_NEXT = 'jaksim301:authnext';
  function authBase() { return location.pathname.replace(/[^\/]*$/, ''); }
  function authCallbackUrl() { return location.origin + authBase() + 'auth/callback.html'; }
  function authSha256B64u(str) {
    try {
      var buf = crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(str)));
      return buf.then(function (b) {
        var bin = '';
        Array.from(new Uint8Array(b)).forEach(function (x) { bin += String.fromCharCode(x); });
        return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      }).catch(function () { return ''; });
    } catch (e) { return Promise.resolve(''); }
  }
  var Auth = {
    _refreshing: null,
    session: function () {
      try {
        var raw = localStorage.getItem(AUTH_KEY);
        if (!raw) return null;
        var s = JSON.parse(raw);
        if (!s || !s.access_token) return null;
        return s;
      } catch (e) { return null; }
    },
    save: function (s) { try { localStorage.setItem(AUTH_KEY, JSON.stringify(s)); } catch (e) {} },
    clear: function () { try { localStorage.removeItem(AUTH_KEY); } catch (e) {} },
    token: function () { var s = this.session(); return s ? String(s.access_token || '') : ''; },
    user: function () { var s = this.session(); return (s && s.user) || null; },
    isLoggedIn: function () { return !!this.token(); },
    label: function () {
      var u = this.user() || {};
      return String(u.email || u.name || (u.provider === 'kakao' ? '카카오 계정' : '내 계정')).slice(0, 40);
    },
    providerLabel: function () { var u = this.user() || {}; return u.provider === 'kakao' ? '카카오 로그인' : '이메일 로그인'; },
    /* 세션 기록 하나로 모으기 (토큰 응답과 콜백이 같은 모양) */
    fromToken: function (d, old) {
      var u = (d && d.user) || {};
      var meta = u.user_metadata || {};
      var app = u.app_metadata || {};
      var prev = (old && old.user) || {};
      var now = Math.floor(Date.now() / 1000);
      return {
        access_token: String((d && d.access_token) || ''),
        refresh_token: String((d && d.refresh_token) || (old && old.refresh_token) || ''),
        expires_at: Number(d && d.expires_at) || (now + (Number(d && d.expires_in) || 3600)),
        user: {
          id: String(u.id || prev.id || ''),
          email: String(u.email || prev.email || ''),
          name: String(meta.name || meta.full_name || meta.nickname || meta.preferred_username || prev.name || '').slice(0, 40),
          provider: String(app.provider || prev.provider || ((Array.isArray(u.identities) && u.identities[0] && u.identities[0].provider) || 'kakao'))
        },
        at: Date.now()
      };
    },
    /* 액세스 토큰이 곧 만료되면 미리 갱신 (부팅·화면 복귀 때) */
    fresh: async function () {
      var s = this.session();
      if (!s) return '';
      var now = Math.floor(Date.now() / 1000);
      if (s.expires_at && Number(s.expires_at) - now > 60) return String(s.access_token || '');
      var t = await this.refresh();
      return t || String(s.access_token || '');
    },
    refresh: function () {
      var self = this;
      if (this._refreshing) return this._refreshing;
      var s = this.session();
      if (!s || !s.refresh_token) return Promise.resolve('');
      this._refreshing = fetch(SUPA.url + '/auth/v1/token?grant_type=refresh_token', {
        method: 'POST',
        headers: { apikey: SUPA.key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: s.refresh_token })
      }).then(function (r) {
        return r.json().catch(function () { return null; }).then(function (d) { return { ok: r.ok, status: r.status, data: d }; });
      }).then(function (res) {
        if (!res.ok || !res.data || !res.data.access_token) {
          /* v3.11 : 오프라인처럼 통신이 끊긴 때(status 0)는 세션을 지우지 않는다 — 갱신 토큰이 더 이상 유효하지 않을 때만 */
          if (res.status === 400 || res.status === 401 || res.status === 403) self.clear();
          return '';
        }
        var rec = self.fromToken(res.data, s);
        self.save(rec);
        return rec.access_token;
      }).catch(function () { return ''; }).then(function (t) { self._refreshing = null; return t; });
      return this._refreshing;
    },
    logout: async function () {
      var s = this.session();
      try {
        if (s && s.access_token) {
          await fetch(SUPA.url + '/auth/v1/logout', { method: 'POST', headers: { apikey: SUPA.key, Authorization: 'Bearer ' + s.access_token } });
        }
      } catch (e) {}
      this.clear();
      App.myRooms = null;
      this.broadcast('logout');
    },
    broadcast: function (type) {
      try {
        if (typeof BroadcastChannel !== 'undefined') { var bc = new BroadcastChannel('jaksim301-auth'); bc.postMessage({ type: type }); bc.close(); }
      } catch (e) {}
    },
    /* PKCE 시작 — 카카오 로그인 화면으로 이동. nextUrl 은 같은 사이트(/jaksim301/) 안 주소(콜백이 검사해 복귀) */
    startKakao: async function (nextUrl) {
      var verifier = newToken() + newToken();
      var chal = await authSha256B64u(verifier);
      if (!chal) { toast('이 브라우저에서는 로그인을 시작할 수 없어요 — 크롬·사파리로 열어 주세요', true, 'error'); return false; }
      try { localStorage.setItem(AUTH_PKCE, verifier); } catch (e) {}
      try { sessionStorage.setItem(AUTH_NEXT, String(nextUrl || authBase())); } catch (e2) {}
      location.href = SUPA.url + '/auth/v1/authorize?provider=kakao' +
        '&redirect_to=' + encodeURIComponent(authCallbackUrl()) +
        '&code_challenge=' + encodeURIComponent(chal) + '&code_challenge_method=s256';
      return true;
    },
    /* 이메일+비밀번호 — 처음이면 가입, 이미 있으면 로그인 (Confirm email OFF 전제) */
    signInEmail: async function (email, pw) {
      email = String(email || '').trim().toLowerCase();
      pw = String(pw || '');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 120) return { ok: false, msg: '이메일 주소를 확인해 주세요.' };
      if (pw.length < 8) return { ok: false, msg: '비밀번호는 8자 이상으로 정해 주세요.' };
      if (pw.length > 100) return { ok: false, msg: '비밀번호는 100자 이하로 정해 주세요.' };
      function post(path, body) {
        return fetch(SUPA.url + path, {
          method: 'POST',
          headers: { apikey: SUPA.key, 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        }).then(function (r) {
          return r.json().catch(function () { return null; }).then(function (d) { return { ok: r.ok, status: r.status, data: d }; });
        }).catch(function () { return { ok: false, status: 0, data: null }; });
      }
      var r1 = await post('/auth/v1/token?grant_type=password', { email: email, password: pw });
      if (r1.ok && r1.data && r1.data.access_token) {
        this.save(this.fromToken(r1.data, null));
        return { ok: true, signup: false };
      }
      if (r1.status === 0) return { ok: false, msg: '인터넷 연결을 확인해 주세요.' };
      if (r1.status === 429) return { ok: false, msg: '시도가 많아요. 잠시 뒤 다시 해 주세요.' };
      /* 로그인 실패 → 가입 시도. Confirm email OFF 라 새 계정이면 바로 세션이 옵니다. */
      var r2 = await post('/auth/v1/signup', { email: email, password: pw });
      if (r2.ok && r2.data && r2.data.access_token) {
        this.save(this.fromToken(r2.data, null));
        return { ok: true, signup: true };
      }
      var m2 = String((r2.data && (r2.data.error_description || r2.data.msg || r2.data.error_code || r2.data.error)) || '');
      if (r2.status === 429 || /rate|too many/i.test(m2)) return { ok: false, msg: '시도가 많아요. 잠시 뒤 다시 해 주세요.' };
      if (/weak|password/i.test(m2)) return { ok: false, msg: '비밀번호는 8자 이상으로 정해 주세요.' };
      if (/already|registered|exists/i.test(m2)) return { ok: false, msg: '이미 가입된 이메일이에요. 비밀번호를 확인하거나 카카오로 로그인해 주세요.' };
      return { ok: false, msg: '로그인하지 못했어요. 이미 가입했다면 비밀번호를 확인해 주세요(비밀번호 찾기는 아직 준비 중 — 카카오 로그인을 써 주세요).' };
    },
    /* v3.11 : 내 계정에 연결된 계약 목록(jaksim_my_rooms) — 로그인만으로 방 열기·폰 변경 복구 */
    refreshMyRooms: async function () {
      if (!this.isLoggedIn()) { App.myRooms = null; return null; }
      var r = await rpc('jaksim_my_rooms', {});
      if (Array.isArray(r)) { App.myRooms = r; return r; }
      if (r && r.err === 'nofunc') { App.myRooms = []; return []; }
      return null;
    },
    roomEntry: function (room) {
      var list = Array.isArray(App.myRooms) ? App.myRooms : [];
      for (var i = 0; i < list.length; i++) if (list[i] && list[i].room === room) return list[i];
      return null;
    },
    myRoomCount: function () { return Array.isArray(App.myRooms) ? App.myRooms.length : 0; },
    /* 서버가 돌려준 소유자 열쇠를 이 기기의 방 열쇠 자리에 넣는다(그 방 초대 링크를 연 것과 같게) */
    adoptKeys: function (m) {
      if (!m || !m.room || !/^[a-z0-9]{4,64}$/.test(String(m.room))) return false;
      var t = tokenStore(m.room) || {};
      if (typeof m.c === 'string' && /^[A-Za-z0-9_-]{24,64}$/.test(m.c)) t.challenger = m.c;
      if (typeof m.s === 'string' && /^[A-Za-z0-9_-]{24,64}$/.test(m.s)) t.sponsor = m.s;
      if (typeof m.w === 'string' && /^[A-Za-z0-9_-]{24,64}$/.test(m.w)) t.witness = m.w;
      t.own = m.role === 'challenger' ? 'challenger' : 'sponsor';
      saveTokens(m.room, t);
      return true;
    }
  };

  /* v3.10.0 : 데모 시드 버전 — 시드 내용을 바꾸면 이 값을 올린다.
     기기에 적힌 값과 다르면 날짜가 같아도 한 번 다시 시드한다(오늘 이미 데모를 본 사람도 새 시드를 본다). */
  var SEED_V = 'v3.11.6';   /* v3.11.6 : 기본 데모를 체크형으로 바꿨다 — 시드 버전을 올려 이미 본 기기도 다시 시드한다 */

  /* 저장소 어댑터 — rpc(토큰 보호) 우선, SQL 미적용이면 기존 REST로 폴백 */
  var Cloud = {
    mode: 'unknown',                 /* unknown | rpc | down (v3.3 : rest 경로 없음) */

    /* v3.3 : 예전 공개 표(REST) 예비 경로 제거 (안심핑 검토 #1·#2)
       예전에는 RPC 가 없으면 익명 GET → ops 전체 PATCH 로 덮어썼다 — 동시 쓰기 때 기록이 사라지고,
       표가 열려 있으면 누구나 덮어쓸 수 있었다. 이제 RPC 가 없으면 '서버 점검 중'으로 보고 기기에 둔다. */
    async restGet(id) {
      this.mode = 'down';
      var e = new Error('server-down'); e.code = 'down'; throw e;
    },

    async restUpsert(id, ops) {
      this.mode = 'down';
      return false;
    },

    /* 한 방(또는 사진 행)의 ops 읽기. 토큰이 없거나 SQL 미적용이면 REST. */
    since: {}, skew: 0, noSince: false, lastOk: 0,
    async pull(room, token, opt) {
      if (!token && !Auth.isLoggedIn()) { var et = new Error('token'); et.code = 'token'; throw et; }   /* v3.3 : 열쇠 없이는 서버를 보지 않는다 · v3.11 로그인 세션은 멤버십으로 */
      if (token == null) token = '';
      var prev = this.mode;
      var res;
      /* v2.7 : 바뀐 게 없으면 ops 를 다시 받지 않는다 (jaksim_pull_since). 함수가 없으면 예전 pull */
      var useSince = !this.noSince && room.indexOf('~') < 0;
      if (useSince) {
        var since = (opt && opt.full) ? 0 : (this.since[room] || 0);
        res = await rpc('jaksim_pull_since', { p_room: room, p_token: token, p_since: since });
        if (res.err === 'nofunc') { this.noSince = true; useSince = false; }
      }
      if (!useSince) res = await rpc('jaksim_pull', { p_room: room, p_token: token });
      if (res.err === 'nofunc') { this.mode = 'down'; return this.restGet(room); }
      if (res.ok === true) {
        this.lastOk = Date.now();
        if (res.now) {
          this.skew = Number(res.now) - Date.now();
          var tk2 = todayKey();
          if (typeof App !== 'undefined' && App.todayKey && tk2 !== App.todayKey) { v394syncDay(); }
        }
        if (res.at) this.since[room] = Number(res.at);
      }
      if (res.ok === true && res.unchanged) { this.mode = 'rpc'; return { ops: [], unchanged: true }; }
      if (res.ok === true && Array.isArray(res.ops)) { this.mode = 'rpc'; return { ops: res.ops }; }
      if (res.err === 'token' || res.err === 'denied') { this.mode = 'rpc'; var e = new Error('token'); e.code = 'token'; throw e; }
      if (res.err === 'unclaimed') {
        /* 예전 표에서 옮겨 온 방 — 처음 만든 기기(토큰 2개)가 되찾는다 */
        this.mode = 'rpc';
        var base = String(room).split('~')[0];
        var tk = tokenStore(base);
        if (tk.challenger && tk.sponsor && !this._claimed) {
          this._claimed = true;
          var created = '';
          try {
            var arr = JSON.parse(localStorage.getItem('jaksim301:ops:' + base) || '[]');
            for (var ci = 0; ci < arr.length; ci++) {
              if (arr[ci] && arr[ci].k === 'config' && arr[ci].v && arr[ci].v.createdAt) created = String(arr[ci].v.createdAt);
            }
          } catch (e) {}
          var cl = await rpc('jaksim_claim', { p_room: base, p_c: tk.challenger, p_s: tk.sponsor, p_created: created });
          if (cl && cl.ok) return this.pull(room, token);
        }
        var u = new Error('unclaimed'); u.code = 'unclaimed'; throw u;
      }
      if (res.err === 'missing') {
        /* SQL 적용 전에 만든 방(레거시 표)일 수 있으니 첫 시도에서만 REST를 확인 */
        this.mode = 'rpc';
        return null;
      }
      throw new Error('pull ' + (res.err || 'fail'));
    },

    async push(room, token, ops) {
      if (!token && !Auth.isLoggedIn()) return false;
      if (token == null) token = '';
      var prev = this.mode;
      /* V32-146 : v3.2 이벤트를 받는 함수를 먼저 부르고, 없으면 v3.1 push 로 넘어간다 */
      var res;
      if (this.noPushV32) res = await rpc('jaksim_push', { p_room: room, p_token: token, p_ops: ops || [] });
      else {
        res = await rpc('jaksim_push_v32', { p_room: room, p_token: token, p_ops: ops || [] });
        if (res.err === 'nofunc') {
          this.noPushV32 = true;
          res = await rpc('jaksim_push', { p_room: room, p_token: token, p_ops: ops || [] });
        }
      }
      if (res.err === 'nofunc') { this.mode = 'down'; return this.restUpsert(room, ops); }
      if (res.ok === true) {
        this.mode = 'rpc';
        this.lastOk = Date.now();
        /* 서버가 일부를 걸러 냈으면(역할·기간 밖 등) 다시 보내지는 않되 화면에 알린다 */
        if (res.dropped > 0) this.lastDropped = (this.lastDropped || 0) + res.dropped;
        return true;
      }
      if (res.err === 'role') { this.mode = 'rpc'; this.lastPushErr = 'role'; return false; }  /* 서버가 거절한 쓰기는 화면에 알린다 */
      if (res.err === 'token' || res.err === 'denied') { this.mode = 'rpc'; var e = new Error('token'); e.code = 'token'; throw e; }
      return false;
    },

    /* 방 생성 — RPC 성공 시 rpc 모드, 함수가 없으면 REST. exists면 새 번호로 재시도. */
    async create(room, tokens, ops) {
      var res = await rpc('jaksim_create_room', {
        p_room: room, p_c: tokens.challenger, p_s: tokens.sponsor, p_ops: ops || []
      });
      if (res.err === 'nofunc') { this.mode = 'down'; return { ok: await this.restUpsert(room, ops) }; }
      if (res.ok === true) { this.mode = 'rpc'; return { ok: true }; }
      if (res.err === 'exists') { this.mode = 'rpc'; return { ok: false, err: 'exists' }; }
      this.lastErr = res.err || '';
      return { ok: false, err: res.err || 'fail' };
    },

    /* V32-112 : 가족 증인 열쇠까지 함께 만드는 v3.2 생성 함수.
       SQL v3.2 를 아직 실행하지 않았으면 nofunc 를 돌려주고, 부르는 쪽이 기존 create 로 넘어간다. */
    async createWithWitness(room, tokens, ops) {
      var res = await rpc('jaksim_create_room_v32', {
        p_room: room, p_c: tokens.challenger, p_s: tokens.sponsor,
        p_w: tokens.witness || null, p_ops: ops || []
      });
      if (res.err === 'nofunc') return { ok: false, err: 'nofunc' };
      if (res.ok === true) { this.mode = 'rpc'; return { ok: true, witness: true }; }
      if (res.err === 'exists') { this.mode = 'rpc'; return { ok: false, err: 'exists' }; }
      return { ok: false, err: res.err || 'fail', witness: false };
    },

    /* v3.11 : 로그인한 사람의 새 계약 — 방 생성 + 소유자(멤버) 등록을 한 트랜잭션으로(jaksim_create_room_owned).
       실패해도 예전 익명 생성(jaksim_create_room_v32)으로 넘어가지 않는다 — 주인 없는 방을 남기지 않기 위함.
       own = 만든 사람의 역할('challenger' | 'sponsor') → 서버가 stored_role 로 저장. */
    async createOwned(room, tokens, own, ops) {
      var res = await rpc('jaksim_create_room_owned', {
        p_room: room, p_c: tokens.challenger, p_s: tokens.sponsor,
        p_w: tokens.witness || null, p_own: own === 'challenger' ? 'challenger' : 'sponsor', p_ops: ops || []
      });
      if (res.err === 'nofunc') { this.lastErr = 'nofunc'; return { ok: false, err: 'nofunc' }; }
      if (res.ok === true) { this.mode = 'rpc'; return { ok: true, witness: !!res.witness, own: res.own || own }; }
      if (res.err === 'exists') { this.mode = 'rpc'; return { ok: false, err: 'exists' }; }
      this.lastErr = res.err || '';
      return { ok: false, err: res.err || 'fail' };
    },

    /* V32-112 : 나중에 증인 열쇠를 등록 (부모 열쇠 필요) — 기존 방에도 증인을 붙일 수 있다 */
    async setWitness(room, token, w) {
      if (!room || !token || !w) return { ok: false, err: 'notoken' };
      var res = await rpc('jaksim_set_witness', { p_room: room, p_token: token, p_w: w });
      if (res.err === 'nofunc') return { ok: false, err: 'nofunc' };
      return res;
    },

    async deleteRoom(room, token) {
      if (!token) return { ok: false, err: 'notoken' };
      var res = await rpc('jaksim_delete_room', { p_room: room, p_token: token });
      if (res.err === 'nofunc') { this.mode = 'down'; return { ok: false, err: 'nofunc' }; }
      return res;
    },

    async deletePhotos(room, token) {
      if (!token) return { ok: false, err: 'notoken' };
      var res = await rpc('jaksim_delete_photos', { p_room: room, p_token: token });
      if (res.err === 'nofunc') { this.mode = 'down'; return { ok: false, err: 'nofunc' }; }
      return res;
    },

    /* 하루치 사진 행 삭제 — 기록을 취소하면 그날 사진도 서버에서 지운다 */
    async deletePhoto(room, token, date) {
      if (!token || !date) return { ok: false, err: 'notoken' };
      var res = await rpc('jaksim_delete_photo', { p_room: room, p_token: token, p_date: date });
      if (res.err === 'nofunc') { this.mode = 'down'; return { ok: false, err: 'nofunc' }; }
      return res;
    }
  };

  /* 익명 통계 — 날짜·이벤트·유입경로별 횟수만 (개인정보 없음, 실패해도 무시) */
  /* v3.3 : 조용한 시간 — 22:00 ~ 06:59 */
  function quietNow(hm) { return hm >= '22:00' || hm < '07:00'; }
  function refTag() {
    try {
      var r = new URLSearchParams(location.search).get('ref');
      if (r && /^[a-z0-9_-]{1,16}$/.test(r)) { sessionStorage.setItem('jaksim301:ref', r); return r; }
      return sessionStorage.getItem('jaksim301:ref') || '';
    } catch (e) { return ''; }
  }
  function track(ev) {
    /* v3.0 : 이 기기의 퍼널도 함께 센다 (이름 없이 횟수만) */
    if (typeof funnelBump === 'function') funnelBump(ev);
    /* 예전 방식(REST) 방이거나, 이번 세션에서 통계 함수가 없다고 확인됐으면 부르지 않는다.
       (v2.4는 첫 RPC 성공 뒤에만 불러서 홈 방문·초대 열기 같은 퍼널 첫 단계가 늘 빠졌다) */
    if (Cloud.mode === 'down') return;              /* v3.3 : 서버 함수가 없으면 통계도 보내지 않는다 */
    try { if (sessionStorage.getItem('jaksim301:trk') === 'off') return; } catch (e) {}
    try {
      rpc('jaksim_track', { p_ev: ev, p_ref: refTag() }).then(function (r) {
        if (r && r.err === 'nofunc') { try { sessionStorage.setItem('jaksim301:trk', 'off'); } catch (e) {} }
      });
    } catch (e) {}
  }

  /* ---------------- Sync ---------------- */
  var Sync = {
    room: '', ops: new Map(), status: 'init', adapter: 'local', token: '',
    known: new Set(),                /* 서버에 이미 있는 이벤트 id — 새것만 나눠 보낸다 */
    /* v3.9.4 P0-2 : 서버가 버린 확인 도장(approve · approve_undo) 다시 보내기 — id → { n, at, date, k, failed }
       서버(jaksim_push_v32)는 그 날짜의 check 가 서버에 아직 없으면 approve 를 버린다(아이 인증이 늦게 올라오는 경우).
       예전엔 ok 응답에 chunk 전체를 known 에 넣어 다시 보낼 길이 없었다 → 부모 폰엔 '찍음', 아이 폰엔 영원히 없음.
       이제 known 에서 빼고 60초 → 180초 → 180초 (최대 3번) 다시 보낸다. 그 날짜의 check 가 서버에서 보이면 바로 보낸다. */
    apRetry: {},
    RETRY_KINDS: { approve: 1, approve_undo: 1 },
    retryKey: function () { return 'jaksim301:retry:' + this.room; },
    loadRetry: function () {
      try { this.apRetry = JSON.parse(localStorage.getItem(this.apRetryKey()) || '{}') || {}; } catch (e) { this.apRetry = {}; }
    },
    saveRetry: function () {
      try {
        if (Object.keys(this.apRetry).length) localStorage.setItem(this.apRetryKey(), JSON.stringify(this.apRetry));
        else localStorage.removeItem(this.apRetryKey());
      } catch (e) {}
    },
    /* 화면용 : 그 날짜의 확인 도장이 전달 대기(wait) · 실패(failed) 인지 */
    approveRetryOf: function (date) {
      var out = null, self = this;
      Object.keys(this.apRetry).forEach(function (id) {
        var r = self.apRetry[id];
        if (r && r.k === 'approve' && r.date === date && self.ops.has(id)) out = r;
      });
      return out;
    },
    /* 다음 재전송 시각에 맞춰 깨운다 — 보내기 전에 먼저 받아 와서(pull) check 가 왔는지 본다 */
    armRetry: function () {
      var self = this, next = 0;
      clearTimeout(this._apRetryT);
      Object.keys(this.apRetry).forEach(function (id) { var r = self.apRetry[id]; if (r && !r.failed && (!next || r.at < next)) next = r.at; });
      if (!next) return;
      this._apRetryT = setTimeout(async function () {
        if (!self.room) return;
        self._fullAt = 0;
        await self.pullOnce();
        self.push();
      }, Math.max(1000, next - Date.now()));
    },
    /* 받아 온 서버 기록으로 대기 목록 정리 : 서버에 이미 있으면 끝, 그 날짜 check 가 서버에 있으면 지금 보낸다 */
    settleRetry: function (serverOps) {
      var ids = Object.keys(this.apRetry);
      if (!ids.length) return false;
      var have = {}, checkOn = {}, self = this, now = false, changed = false;
      /* 서버가 돌려준 목록에 그 날짜 check 가 있으면 = 서버에 아이 인증이 올라왔다 (부모 기기에만 있는 check 는 세지 않는다) */
      (serverOps || []).forEach(function (o) { if (o && o.id) { have[o.id] = 1; if (o.k === 'check' && o.date) checkOn[o.date] = 1; } });
      ids.forEach(function (id) {
        var r = self.apRetry[id];
        if (!self.ops.has(id) || have[id]) { delete self.apRetry[id]; self.known.add(id); changed = true; return; }
        /* 처음 보일 때 한 번만 바로 보낸다 — 인증이 있는데도 다른 이유로 버려지면 그다음부턴 백오프대로 */
        if (!r.failed && r.k === 'approve' && checkOn[r.date] && !r.ck) { r.ck = 1; r.at = 0; now = true; changed = true; }
      });
      if (changed) { this.saveRetry(); this.changed(); }
      return now;
    },
    /* [다시 보내기] : 실패로 멈춘 도장을 한 번 더 3번까지 */
    resendFailed: function () {
      var self = this;
      Object.keys(this.apRetry).forEach(function (id) { var r = self.apRetry[id]; if (r && r.failed) { r.failed = false; r.n = 0; r.at = 0; } });
      this.saveRetry();
      this._fullAt = 0;
      this.pullOnce().then(function () { self.push(); });
    },
    bc: null, _timer: null, _pushing: false, _dirty: false, _lastErr: 0, _ver: 0,

    storeKey: function () { return 'jaksim301:ops:' + this.room; },

    load: function () {
      try {
        var raw = localStorage.getItem(this.storeKey());
        if (raw) {
          JSON.parse(raw).forEach(function (o) {
            if (o && o.id && !Sync.ops.has(o.id)) Sync.ops.set(o.id, o);
          });
          Sync._ver++;
        }
      } catch (e) {}
    },
    persist: function () {
      try { localStorage.setItem(this.storeKey(), JSON.stringify(Array.from(this.ops.values()))); }
      catch (e) {
        if (!this._quotaWarned) { this._quotaWarned = true; toast('저장 공간 부족 · 기록은 서버에 있어요'); }
      }
    },
    add: function (op) {
      if (!op || !op.id || this.ops.has(op.id)) return false;
      this.ops.set(op.id, op);
      this._ver++;
      return true;
    },
    /* v2.7 : 서버에서 온 이벤트 — 없으면 더하고, 이미 있으면 서버 시각(ts)·작성자(r)만 채운다 */
    merge: function (o) {
      if (!o || !o.id) return false;
      this.known.add(o.id);
      var cur = this.ops.get(o.id);
      if (!cur) { this.ops.set(o.id, o); this._ver++; return true; }
      if ((o.ts && !cur.ts) || (o.r && !cur.r)) { this.ops.set(o.id, Object.assign({}, cur, { ts: o.ts || cur.ts, r: o.r || cur.r })); this._ver++; return true; }
      return false;
    },
    mergeAll: function (list) {
      var n = 0, self = this;
      (list || []).forEach(function (o) { if (self.merge(o)) n++; });
      return n;
    },
    setStatus: function (s) { if (this.status !== s) { this.status = s; render(); } },

    /* 저장 실패를 화면에 알린다 (조용히 '기기에 저장'으로 끝나지 않게) */
    fail: function (reason) {
      App.syncError = reason || 'save';
      if (this.status !== 'error') { this.status = 'error'; render(); }
    },
    clearFail: function () {
      if (App.syncError || this.status === 'error') {
        App.syncError = null;
        if (this.status === 'error') this.status = 'live';
        render();
      }
    },

    open: async function (room) {
      this.room = room;
      this.ops = new Map();
      this.known = new Set();
      this._ver++;
      this.token = pickToken(room, App.role);
      clearTimeout(this._apRetryT);
      this.loadRetry();                    /* v3.9.4 P0-2 */
      this.armRetry();                     /* 앱을 다시 열어도 대기 중인 도장의 다음 재전송 시각을 다시 건다 */
      photoBusy = {};                       /* V32-016 : 방을 바꾸면 진행 중 표시를 비운다 */
      this.load();
      if (typeof BroadcastChannel !== 'undefined') {
        try {
          if (this.bc) { try { this.bc.close(); } catch (e) {} }   /* V32-015 : 이전 탭 채널 정리 */
          this.bc = new BroadcastChannel('jaksim301:' + room);
          this.bc.onmessage = function (e) {
            if (Sync.add(e.data)) { Sync.persist(); Sync.changed(); }
          };
        } catch (e) {}
      }
      App.st = deriveNow();
      render();
      if (room === 'demo301') { this.demoLocal(); return; }
      await this.startCloud();
    },

    /* 데모는 서버를 아예 보지 않는다 — 기기에서 '오늘-12일'로 다시 시드해서 날짜가 흘러가지 않게
       v3.10.0 : 시드 버전(SEED_V)을 함께 적어, 시드를 바꾼 날 오늘 이미 데모를 열었던 기기도 새 시드로 바뀐다. */
    demoLocal: function () {
      var seedDay = '', seedV = '';
      var seedTag = SEED_V + ':' + (isPhotoDemo() ? 'photo' : 'check');
      try {
        seedDay = localStorage.getItem('jaksim301:demo:day') || '';
        seedV = localStorage.getItem('jaksim301:demo:v') || '';
      } catch (e) {}
      if (this.ops.size === 0 || seedDay !== App.todayKey || seedV !== seedTag) {
        var self = this;
        Array.from(this.ops.keys()).forEach(function (k) { if (/^demo-/.test(k)) self.ops.delete(k); });
        this.persist();
        try {
          localStorage.setItem('jaksim301:demo:day', App.todayKey);
          localStorage.setItem('jaksim301:demo:v', seedTag);
        } catch (e) {}
        this.seedDemo();
      }
      this.adapter = 'local';
      this.status = 'demo';
      App.st = deriveNow();
      adoptRoomTheme();
      rememberRoom();
      render();
    },

    startCloud: async function () {
      try {
        var row = await Cloud.pull(this.room, this.token, { full: true });
        if (row && Array.isArray(row.ops)) {
          this.mergeAll(row.ops);
          this.persist();
        }
        this._retryN = 0;
        this.adapter = 'supabase';
        this.status = 'live';
        App.st = deriveNow();
        adoptRoomTheme();
        rememberRoom();
        render();
        this.poll();
        this.pushPending();
        if (this.room === 'demo301' && this.ops.size === 0) this.seedDemo();
        return;
      } catch (e) {
        /* v3.7.4 : 만들 때 서버 등록이 실패한 채 앱을 닫았다 다시 연 경우 — 이 기기가 만든 방이면 다시 등록 */
        if (e && e.code === 'token') {
          var rr = await this.reRegister();
          if (rr === 'ok') return this.startCloud();
          if (rr === 'fail') { this.adapter = 'local'; this.status = 'local'; render(); this.scheduleRetry(); return; }
        }
        if (e && (e.code === 'token' || e.code === 'unclaimed')) {
          this.adapter = 'supabase';
          this.status = e.code === 'unclaimed' ? 'unclaimed' : 'denied';
          render();
          return;
        }
        this.adapter = 'local';
        this.status = 'local';
        /* 서버가 잠시 쉬어도 데모는 늘 보이게 — 데모 방은 기기에 시드 */
        if (this.room === 'demo301' && this.ops.size === 0) this.seedDemo();
        render();
        this.scheduleRetry();
      }
    },

    /* v3.7.4 (안심핑식 실패 주입 시험에서 발견) : 방을 만들 때 서버 등록이 실패하고 앱을 닫으면
       다시 열었을 때 '초대 열쇠가 맞지 않아요'에 갇히고 서버에는 끝내 방이 없었다.
       이 기기가 만든 방(열쇠 두 개 + own 표시 + 계약 설정 기록)이면 같은 열쇠로 다시 등록한다.
       서버에 이미 있으면(exists) 덮어쓰지 않고 원래대로 '열쇠가 맞지 않음'. 반환: ok | exists | fail | skip */
    reRegister: async function () {
      var room = this.room, t = tokenStore(room);
      if (!room || room === 'demo301' || this._reReg === room) return 'skip';
      if (!t.own || !t.challenger || !t.sponsor) return 'skip';
      /* v3.11 : 서버 등록은 로그인한 사람의 jaksim_create_room_owned 로만. 로그인 전에는 이 기기에만 둔다. */
      if (!Auth.isLoggedIn()) return 'skip';
      var ops = Array.from(this.ops.values()).filter(function (o) { return o && (o.k === 'config' || o.k === 'letter'); });
      if (!ops.some(function (o) { return o.k === 'config'; })) return 'skip';
      this._reReg = room;
      var tokens = { challenger: t.challenger, sponsor: t.sponsor, witness: t.witness || null }, res = null;
      try { res = await Cloud.createOwned(room, tokens, t.own, ops); } catch (e) { res = null; }
      if (res && res.ok) {
        if (App.created && App.created.id === room) App.created.ok = true;
        track('room_create');
        toast('서버에 저장됐어요 · 이제 링크를 보낼 수 있어요', true);
        return 'ok';
      }
      if (res && res.err === 'exists') return 'exists';
      this._reReg = '';
      return 'fail';
    },

    /* v2.7 : 처음 연결이 실패하면 5→10→20→40→60초 간격으로 계속 다시 시도 (v2.6은 한 번만 시도하고 멈췄다) */
    scheduleRetry: function () {
      var self = this;
      clearTimeout(this._retryT);
      var n = this._retryN = (this._retryN || 0) + 1;
      var wait = Math.min(60000, 5000 * Math.pow(2, n - 1));
      this._retryT = setTimeout(function () { if (self.adapter === 'local' && self.room && self.room !== 'demo301') self.retry(); }, wait);
    },

    retry: async function () {
      try {
        var row = await Cloud.pull(this.room, this.token, { full: true });
        if (row && Array.isArray(row.ops)) this.mergeAll(row.ops);
        this.persist();
        this._retryN = 0;
        this.adapter = 'supabase';
        this.status = 'live';
        App.st = deriveNow();
        adoptRoomTheme();
        rememberRoom();
        render();
        this.poll();
        this.pushPending();
        if (this.room === 'demo301' && this.ops.size === 0) this.seedDemo();
      } catch (e) {
        if (e && e.code === 'token') {
          var rr = await this.reRegister();
          if (rr === 'ok') return this.retry();
          if (rr === 'fail') { this.status = 'local'; render(); this.scheduleRetry(); return; }
        }
        if (e && (e.code === 'token' || e.code === 'unclaimed')) { this.status = e.code === 'unclaimed' ? 'unclaimed' : 'denied'; render(); return; }
        this.status = navigator.onLine === false ? 'offline' : 'local';
        if (this.room === 'demo301' && this.ops.size === 0) this.seedDemo();
        render();
        this.scheduleRetry();
      }
    },

    /* 화면이 보일 때만 돕니다 — 숨겨지면 요청을 멈추고, 돌아오면 pullOnce()로 즉시 한 번 */
    /* v2.7 : 바뀐 게 없으면 4초 → 8초 → 15초로 천천히, 오류가 나면 최대 60초까지 물러난다.
       화면이 돌아오거나 내가 기록하면 바로 4초로. 1분마다 한 번은 전체를 다시 받는다. */
    idle: 0, errN: 0,
    wake: function () { this.idle = 0; this.errN = 0; this._wakeAt = Date.now(); },
    nextWait: function () {
      if (this.errN) return Math.min(60000, 4000 * Math.pow(2, this.errN));
      if (this.idle > 60) return 15000;
      if (this.idle > 15) return 8000;
      return 4000;
    },
    poll: async function () {
      if (this._polling) return;
      this._polling = true;
      while (this.room) {
        if (document.visibilityState !== 'visible') { await sleep(1200); continue; }
        await this.pullOnce();
        var wait = this.nextWait(), waited = 0, mark = this._wakeAt;
        while (waited < wait && this.room && this._wakeAt === mark) { await sleep(500); waited += 500; }
      }
      this._polling = false;
    },

    pullOnce: async function () {
      if (!this.room) return;
      try {
        var full = !this._fullAt || Date.now() - this._fullAt > 60000;
        var row = await Cloud.pull(this.room, this.token, { full: full });
        if (full) this._fullAt = Date.now();
        var n = 0;
        if (row && Array.isArray(row.ops)) n = this.mergeAll(row.ops);
        if (n) { this.persist(); this.changed(); this.idle = 0; } else this.idle++;
        /* v3.9.4 P0-2 : 버려진 확인 도장 — 서버에 들어갔으면 정리, 그 날짜 인증이 이제 보이면 바로 다시 보낸다 */
        if (row && Array.isArray(row.ops) && this.settleRetry(row.ops)) this.push();
        this.errN = 0;
        if (this.status !== 'live') { this.status = 'live'; this.changed(); }
        if (App.syncError && /^(net|save)$/.test(App.syncError)) this.push();
      } catch (e) {
        this.errN = Math.min(5, this.errN + 1);
        if (e && (e.code === 'token' || e.code === 'unclaimed')) {
          var stt = e.code === 'unclaimed' ? 'unclaimed' : 'denied';
          if (this.status !== stt) { this.status = stt; this.changed(); }
          return;
        }
        if (Date.now() - this._lastErr > 15000 || navigator.onLine === false) {
          this._lastErr = Date.now();
          var ns = navigator.onLine === false ? 'offline' : 'local';
          if (this.status !== ns) { this.status = ns; this.changed(); }
        }
      }
    },

    push: async function () {
      if (this.adapter !== 'supabase' && this.adapter !== 'local') return;
      if (this.room === 'demo301') return;                 /* 데모 기록은 이 기기에만 */
      if (this._pushing) { this._dirty = true; return; }
      this._pushing = true;
      try {
        var self = this;
        var nowT = Date.now();
        var pending = Array.from(this.ops.values()).filter(function (o) {
          if (!o || !o.id || self.known.has(o.id)) return false;
          var r = self.apRetry[o.id];
          return !(r && (r.failed || r.at > nowT));     /* v3.9.4 P0-2 : 재전송 대기 중이면 시각이 될 때까지 둔다 */
        });
        var tok = writeToken(this.room) || this.token;
        var ok = true;
        var chunk = [];
        Cloud.lastDropped = 0;
        var heldDrop = 0, otherDrop = 0;
        for (var i = 0; i < pending.length && ok; i += 40) {
          chunk = pending.slice(i, i + 40);
          var before = Cloud.lastDropped || 0;
          ok = await Cloud.push(this.room, tok, chunk);
          if (ok) chunk.forEach(function (o) { self.known.add(o.id); });
          var dropped = ok ? (Cloud.lastDropped || 0) - before : 0;
          if (dropped > 0) {
            /* v3.9.4 P0-2 : 서버는 몇 개를 버렸는지만 알려 준다 → 이 chunk 의 확인 도장은 모두 '확인 필요'로 돌려
               다음 받아 오기(pull)에서 서버에 있으면 정리하고, 없으면 60초 → 180초 백오프로 최대 3번 다시 보낸다 */
            var mine = chunk.filter(function (o) { return self.RETRY_KINDS[o.k]; });
            mine.forEach(function (o) {
              self.known.delete(o.id);
              var r = self.apRetry[o.id];
              if (!r) r = self.apRetry[o.id] = { n: 0, at: 0, date: o.date || '', k: o.k, failed: false };
              else r.n++;
              if (r.n >= 3) { r.failed = true; r.at = 0; }
              else r.at = Date.now() + (r.n === 0 ? 60000 : 180000);
            });
            heldDrop += Math.min(dropped, mine.length);
            otherDrop += Math.max(0, dropped - mine.length);
          } else if (ok) {
            /* 버린 것 없이 들어간 chunk 의 대기 항목은 끝 */
            chunk.forEach(function (o) { if (self.apRetry[o.id]) { delete self.apRetry[o.id]; heldDrop = heldDrop || -1; } });
          }
        }
        if (heldDrop) { this.saveRetry(); this._fullAt = 0; this.armRetry(); this.changed(); }   /* -1 = 대기 해소만 */
        if (ok && otherDrop) {
          this.fail('dropped');
        } else if (ok) {
          this._pushN = 0;
          this.clearFail();
          if (this.adapter !== 'supabase') { this.adapter = 'supabase'; this.status = 'live'; render(); }
        } else {
          this.fail(Cloud.lastPushErr || 'save');
          if (Cloud.lastPushErr !== 'role') this.schedulePush();
        }
      } catch (e) {
        if (e && e.code === 'token') { this.status = 'denied'; render(); this._pushing = false; return; }
        this.fail('net');
        this.schedulePush();
      }
      this._pushing = false;
      if (this._dirty) { this._dirty = false; this.push(); }
    },

    /* v2.7 : 앱을 닫기 전에 못 보낸 기록(오프라인 등)을 다시 열자마자 보낸다 */
    pushPending: function () {
      var self = this;
      if (this.room === 'demo301') return;
      var n = Array.from(this.ops.values()).filter(function (o) { return o && o.id && !self.known.has(o.id); }).length;
      if (n) this.push();
    },

    /* v2.7 : 저장 실패는 5→10→20→40→60초 뒤 자동으로 다시 보낸다 (v2.6은 '다시' 버튼을 눌러야 했다) */
    schedulePush: function () {
      var self = this;
      clearTimeout(this._pushT);
      var n = this._pushN = Math.min(6, (this._pushN || 0) + 1);
      /* V32-086 : 여러 기기가 같은 순간에 다시 보내지 않게 지터를 더한다 */
      var wait = Math.min(60000, 5000 * Math.pow(2, n - 1)) + Math.round(Math.random() * 1500);
      this._nextPushAt = Date.now() + wait;
      this._pushT = setTimeout(function () { if (self.room) self.push(); }, wait);
    },

    /* v3.9.4 P1-2 : 같은 날 인증은 id 를 날짜로 고정 — 두 번 눌러도 · 탭 여러 개여도 서버엔 1건.
       인증 취소(undo) 뒤 다시 인증하는 경우만 새 id 가 되도록 그 날짜의 취소 횟수를 붙인다 */
    checkIdFor: function (date) {
      var n = 0;
      this.ops.forEach(function (o) { if (o && o.k === 'undo' && o.date === date) n++; });
      return 'chk-' + date + (n ? '-' + n : '');
    },
    send: function (op) {
      this.wake();
      if (op.k === 'check' && op.id && this.ops.has(op.id)) {
        /* 아직 서버에 안 간 같은 날 인증이면 마지막 것(새 사진·메모)으로 바꾸고, 이미 서버에 있으면 보내지 않는다 */
        if (this.known.has(op.id)) return this.ops.get(op.id);
        if (!op.t) op.t = Date.now();
        this.ops.set(op.id, op); this._ver++;
        this.persist(); this.changed(true); this.push();
        return op;
      }
      if (!op.id) op.id = uid();
      if (!op.t) op.t = Date.now();
      /* v3.0 : 한 이벤트가 서버 한도(400KB)를 넘지 않게 미리 막는다 */
      if (!opSizeOk([op])) { toast('기록이 너무 커서 보내지 못했어요', false, 'error'); return op; }
      var fresh = this.add(op);
      this.persist();
      if (this.bc) { try { this.bc.postMessage(op); } catch (e) {} }
      this.changed(true);
      if (fresh) this.push();
      return op;
    },

    sendMany: function (ops) {
      var self = this;
      ops.forEach(function (op) { if (!op.id) op.id = uid(); if (!op.t) op.t = Date.now(); self.add(op); });
      this.persist();
      this.changed(true);
      this.push();
    },

    changed: function (immediate) {
      var self = this;
      App.st = deriveNow();
      if (immediate) { render(); return; }
      if (this._timer) return;
      this._timer = setTimeout(function () { self._timer = null; render(); }, 40);
    },

    /* 데모 방: 부모–아이 30일 책 읽기 → 완주 보너스 (3,000원 × 30일 = 9만)
       v3.9.9 : 성인 댄스 목표를 부모–아이 정체성에 맞는 목표로 바꾸고, 두 사람 서명을 미리 받아 둔다
       (10일 인증이 쌓였는데 '아직 서명 전'이 뜨던 모순 제거).
       v3.10.0 : 하루 금액을 초등 프리셋(매일 책 20분 = 3,000원 · 27일)과 같게 맞추고, 목표 문구도 프리셋과 통일.
       이전 성인 목표에서 남은 칭찬 문구를 책 읽기로 바꾼다. */
    seedDemo: function () {
      var today = App.todayKey;
      var start = addDays(today, -12);
      var now = Date.now();
      /* v3.11.6 (P1 ③) : 기본 데모는 새 계약서 기본과 같은 체크형 — 오늘 인증을 바로 체크 1번으로 체험한다.
         사진형(10일 샘플 사진 · 사진 인증) 데모는 &demo=photo 로 연다. */
      var photoDemo = isPhotoDemo();
      var cfg = {
        preset: 'parent',
        goal: '매일 책 20분 읽기',
        perDay: 3000, days: 30, verify: photoDemo ? 'photo' : 'check', passDays: 27,
        bonus: '가족 영화 보기',
        names: { challenger: '지우', sponsor: '엄마' },
        start: start, createdAt: now - 13 * 864e5, demo: true, theme: 'photo'
      };
      var ops = [{ id: 'demo-cfg', t: now - 13 * 864e5, k: 'config', v: cfg }];
      ops.push({ id: 'demo-sign-c', t: now - 13 * 864e5 + 3600e3, k: 'sign', role: 'challenger', sig: 'demo/sign-1.png' });
      ops.push({ id: 'demo-sign-s', t: now - 13 * 864e5 + 3900e3, k: 'sign', role: 'sponsor', sig: 'demo/sign-2.png' });
      var memos = {
        1: '첫날 · 만화책 20분',
        2: '좋아하는 책 처음부터',
        3: '소리 내어 10분',
        4: '피곤해서 15분만',
        6: '도서관에서 빌린 책',
        7: '엄마한테 줄거리 이야기',
        8: '이불 속에서 20분',
        10: '새 책 첫 장',
        11: '읽은 책 목록에 한 줄',
        12: '책 덮고 감상 한 줄'
      };
      var skippedDays = { 5: 1, 9: 1 };
      for (var i = 1; i <= 12; i++) {
        var date = addDays(start, i - 1);
        if (memos[i]) {
          ops.push({ id: 'demo-chk-' + i, t: new Date(now - (13 - i) * 864e5).setHours(19, 5 + (i * 7) % 50, 0, 0), k: 'check', date: date, memo: memos[i], hasPhoto: photoDemo });
        } else if (skippedDays[i]) {
          ops.push({ id: 'demo-skip-' + i, t: new Date(now - (13 - i) * 864e5).setHours(21, 30, 0, 0), k: 'skip', date: date });
        }
      }
      ops.push({ id: 'demo-nudge-1', t: now - 2 * 3600e3, k: 'nudge', from: 'sponsor', note: '오늘도 화이팅!' });
      /* v2.5 : 데모에서도 칭찬 스티커가 보이게 */
      ops.push({ id: 'demo-cheer-8', t: now - 4 * 864e5 + 7200e3, k: 'cheer', date: addDays(start, 6), note: '도서관 책 골라 온 것 멋졌어', st: 'best' });
      ops.push({ id: 'demo-cheer-11', t: now - 1 * 864e5 + 5400e3, k: 'cheer', date: addDays(start, 10), note: '친구 앞에서도 소리 내어 읽었구나', st: 'thanks' });
      this.sendMany(ops);
    }
  };

  /* V32-068 : 같은 이벤트 묶음이면 상태 계산을 다시 하지 않는다 (렌더마다 30일 보드를 다시 접는 CPU 절약) */
  function deriveNow() {
    var key = String(Sync._ver || 0);
    if (App._deriveKey === key && App._deriveSt) return App._deriveSt;
    App._deriveKey = key;
    App._deriveSt = derive(Array.from(Sync.ops.values()));
    return App._deriveSt;
  }

  /* v3.9.4 P0-1 : 자정 창 — '오늘'은 로드 때와 30초마다만 바뀌어서 23:59:50 에 연 화면으로 00:00:05 에 누르면
     어제 칸에 저장되거나, 어제가 이미 인증됐으면 '오늘은 이미 인증했어요'라는 틀린 안내가 떴다.
     누르는 순간 날짜를 다시 계산하고, 바뀌었으면 화면을 새로 그린 뒤 true (호출한 쪽은 멈추고 새 날로 다시 시작).
     같은 날짜로 두 번 불러도 토스트는 한 번만 (App.todayKey 를 먼저 바꾸므로 다음 호출은 false). */
  function v394syncDay() {
    var t = todayKey();
    if (t === App.todayKey) return false;
    App.todayKey = t;
    App.signSkipped = false;
    if (App.route !== 'room') return true;
    App.st = deriveNow();
    render();
    var rs = roomState();
    toast('날짜가 바뀌었어요 · 오늘은 ' + (rs ? rs.dLabel : '1일차') + '예요', true);
    return true;
  }

  /* ---------------- v2.7 앱 안 카메라 ---------------- */
  function camPermHelp() {
    var ua = navigator.userAgent || '';
    if (/KAKAOTALK/i.test(ua)) return '카톡 ⋮ → 다른 브라우저로 열어 주세요';
    if (/iPhone|iPad|iPod/i.test(ua)) return '아이폰 설정 → Safari → 카메라 → 허용';
    if (/SamsungBrowser/i.test(ua)) return '주소창 왼쪽 자물쇠 → 권한 → 카메라 허용';
    if (/Android/i.test(ua)) return '주소창 왼쪽 아이콘 → 권한 → 카메라 허용';
    return '주소창 왼쪽 아이콘에서 카메라를 허용해 주세요';
  }
  var Cam = {
    stream: null, facing: 'environment',
    can: function () {
      return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) && (window.isSecureContext !== false);
    },
    open: async function () {
      if (!this.can()) { toast('이 브라우저는 앱 카메라를 못 써요 · 기본 카메라로 찍어 주세요'); return false; }
      var layer = document.getElementById('camLayer');
      if (!layer) {
        layer = document.createElement('div'); layer.id = 'camLayer'; layer.className = 'cam-layer';
        layer.setAttribute('role', 'dialog'); layer.setAttribute('aria-label', '카메라');
        document.body.appendChild(layer);
      }
      layer.innerHTML =
        '<video id="camVideo" playsinline autoplay muted></video>' +
        '<div class="cam-top"><button class="cam-x" data-act="cam-close" aria-label="카메라 닫기">' + ic('back', 20) + '</button>' +
          '<span class="cam-stamp">' + esc(stampLabel('cam')) + '</span></div>' +
        '<div class="cam-guide" aria-hidden="true"></div>' +
        '<div class="cam-bar">' +
          '<span class="cam-side"></span>' +
          '<button class="cam-shutter" data-act="cam-shot" aria-label="찍기"><i></i></button>' +
          '<button class="cam-flip" data-act="cam-flip" aria-label="앞뒤 카메라 바꾸기">' + ic('flip', 22) + '</button>' +
        '</div>' +
        '<p class="cam-msg" id="camMsg">카메라를 여는 중…</p>';
      layer.hidden = false;
      document.body.style.overflow = 'hidden';
      return this.start();
    },
    start: async function () {
      this.stopTracks();
      var msg = document.getElementById('camMsg');
      try {
        this.stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: this.facing }, width: { ideal: 1280 }, height: { ideal: 1280 } }, audio: false
        });
        var v = document.getElementById('camVideo');
        if (!v) { this.stopTracks(); return false; }
        v.srcObject = this.stream;
        v.classList.toggle('mirror', this.facing === 'user');
        try { await v.play(); } catch (e) {}
        if (msg) msg.textContent = '인증할 장면을 화면에 담아요';
        return true;
      } catch (e) {
        var denied = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
        /* v3.1 : 한 번 거부하면 브라우저 설정에서만 풀린다 — 기기별 경로를 알려 준다 */
        if (msg) msg.textContent = denied ? '카메라 권한이 꺼져 있어요 · ' + camPermHelp() : '카메라를 열지 못했어요';
        toast(denied ? camPermHelp() + ' · 기본 카메라도 돼요' : '카메라가 안 열려요 · 기본 카메라로 찍어요');
        setTimeout(function () { Cam.close(); }, denied ? 4200 : 1600);
        return false;
      }
    },
    flip: function () { this.facing = this.facing === 'user' ? 'environment' : 'user'; this.start(); },
    shot: function () {
      var v = document.getElementById('camVideo');
      if (!v || !v.videoWidth) { toast('카메라가 아직 준비되지 않았어요'); return; }
      var w = v.videoWidth, h = v.videoHeight, sc = Math.min(1, 720 / Math.max(w, h));
      var cv = document.createElement('canvas');
      cv.width = Math.round(w * sc); cv.height = Math.round(h * sc);
      var ctx = cv.getContext('2d');
      if (this.facing === 'user') { ctx.translate(cv.width, 0); ctx.scale(-1, 1); }
      ctx.drawImage(v, 0, 0, cv.width, cv.height);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      /* V32-072 : 너무 어두운 사진이면 조명을 켜라고 한 번 알려 준다 (기록은 그대로 허용) */
      var dark = false;
      try {
        var small = document.createElement('canvas'); small.width = 32; small.height = 24;
        var sx = small.getContext('2d'); sx.drawImage(cv, 0, 0, 32, 24);
        var px = sx.getImageData(0, 0, 32, 24).data, sum = 0;
        for (var pi = 0; pi < px.length; pi += 4) sum += (px[pi] * 0.299 + px[pi + 1] * 0.587 + px[pi + 2] * 0.114);
        dark = (sum / (px.length / 4)) < 42;
        small.width = small.height = 0;
      } catch (e) {}
      stampCanvas(cv, stampLabel('cam'));
      var url = canvasToJpeg(cv);
      cv.width = cv.height = 0;                    /* V32-065 : 큰 캔버스 메모리 즉시 반납 */
      try { navigator.vibrate && navigator.vibrate(15); } catch (e) {}
      this.close();
      setPendingPhoto(url, 'cam');
      if (dark) toast('사진이 어두워요 · 불을 켜고 찍어요');
    },
    stopTracks: function () {
      if (this.stream) { try { this.stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {} }
      this.stream = null;
    },
    close: function () {
      this.stopTracks();
      var layer = document.getElementById('camLayer');
      if (layer) { layer.hidden = true; layer.innerHTML = ''; }
      if (!document.getElementById('sheet') || document.getElementById('sheet').hidden) document.body.style.overflow = '';
    }
  };
  document.addEventListener('visibilitychange', function () { if (document.visibilityState !== 'visible' && Cam.stream) Cam.close(); });

  /* ---------------- v2.7 알림 (리마인더) ----------------
     서버 푸시 없이 할 수 있는 세 가지를 함께 쓴다.
     ① 캘린더 알림 : 30일치 반복 일정(.ics)을 휴대폰 캘린더에 넣는다 → 앱이 꺼져 있어도 울린다 (가장 확실)
     ② 기기 알림   : 알림 권한 + 서비스 워커. 앱이 열려 있거나 홈 화면 앱(안드로이드)이면 정한 시각에 알림
     ③ 앱 배지     : 오늘 인증 전이면 홈 화면 아이콘에 표시 (지원 기기만) */
  var Remind = {
    /* v3.1 : 잠금 화면·캘린더에 약속 내용 숨기기 — 아이 기기는 기본으로 숨김(친구가 봐도 '숙제'가 안 보이게) */
    hidden: function (v) { return v && typeof v.hide === 'boolean' ? v.hide : App.role === 'challenger'; },
    key: function (room) { return 'jaksim301:remind:' + room; },
    get: function (room) {
      try { return JSON.parse(localStorage.getItem(this.key(room || App.room)) || 'null'); } catch (e) { return null; }
    },
    set: function (room, v) {
      try { localStorage.setItem(this.key(room), JSON.stringify(v)); } catch (e) {}
      this.syncMeta();
    },
    /* 서비스 워커가 읽을 요약 — 방마다 시각·역할·오늘 완료 여부 (토큰은 넣지 않는다) */
    syncMeta: function () {
      if (!('caches' in window)) return;
      var list = [];
      try {
        for (var i = 0; i < localStorage.length; i++) {
          var k = localStorage.key(i);
          if (!/^jaksim301:remind:/.test(k)) continue;
          var v = JSON.parse(localStorage.getItem(k) || 'null');
          var hid = !!v && (typeof v.hide === 'boolean' ? v.hide : v.role === 'challenger');
          if (v && v.on) list.push({ room: k.split(':')[2], time: v.time, role: v.role, goal: hid ? '' : (v.goal || ''), name: v.name || '', hide: hid,
            start: v.start || '', done: v.done || '', notified: v.notified || '',
            /* v3.3 : 23시 '1시간 남음' 2차 알림(아이) · 부모 '이틀 연속 놓칠 때만' (안심핑 #4·#5) */
            late: v.late !== false, notified2: v.notified2 || '', freq: v.freq === 'two' ? 'two' : 'daily', yMiss: v.yMiss || '',
            /* v3.3 : 조용한 시간은 받는 쪽(부모)만 — 아이 알림은 그대로 (안심핑 #6) */
            quiet: v.role === 'sponsor' && v.quiet === true });
        }
      } catch (e) {}
      caches.open('jaksim301-meta').then(function (c) {
        return c.put('./remind.json', new Response(JSON.stringify({ at: Date.now(), list: list }), { headers: { 'content-type': 'application/json' } }));
      }).catch(function () {});
    },
    /* 오늘 기록이 생기면 완료로 표시 (알림·배지 끄기) */
    markDone: function () {
      var v = this.get(App.room); if (!v) { this.badge(); return; }
      v.done = App.todayKey; this.set(App.room, v); this.badge();
    },
    pendingToday: function () {
      var rs = roomState();
      if (!rs || rs.over || rs.beforeStart || !rs.todayDay) return false;
      var rec = rs.todayDay.rec;
      return !(rec && (rec.check || rec.skip));
    },
    badge: function () {
      try {
        if (!navigator.setAppBadge || App.route !== 'room' || App.room === 'demo301') return;
        if (App.role === 'challenger' && this.pendingToday()) navigator.setAppBadge(1).catch(function () {});
        else navigator.clearAppBadge().catch(function () {});
      } catch (e) {}
    },
    /* 앱이 열려 있는 동안 1분마다 확인 — 정한 시각이 지났고 오늘 기록이 없으면 한 번 알린다 */
    check: function () {
      if (App.route !== 'room' || !App.room || App.room === 'demo301') return;
      if (App.role === 'witness') return;            /* V32-114 : 증인 화면에는 알림·배지를 만들지 않는다 */
      var v = this.get(App.room);
      this.badge();
      if (!v || !v.on) return;
      var now = new Date(), hm = pad(now.getHours()) + ':' + pad(now.getMinutes());
      var rs = roomState(); if (!rs || rs.over || rs.beforeStart || !rs.todayDay) return;
      var rec = rs.todayDay.rec, done = rec && (rec.check || rec.skip);
      /* v3.3 : 어제 놓쳤는지 기억 (부모 '이틀 연속' 설정과 서비스 워커용) */
      var yk = addDays(App.todayKey, -1), yMiss = '';
      for (var yi = 0; yi < rs.days.length; yi++) if (rs.days[yi].date === yk && rs.days[yi].status === 'miss') yMiss = yk;
      if (v.yMiss !== yMiss) { v.yMiss = yMiss; this.set(App.room, v); }
      if (done) return;
      /* v3.3 : 아이 2차 알림 — 23시에 '자정까지 1시간' 한 번 더 (1차를 받았고 아직 안 했을 때) */
      if (App.role === 'challenger' && v.late !== false && hm >= '23:00' && v.notified === App.todayKey && v.notified2 !== App.todayKey) {
        v.notified2 = App.todayKey; this.set(App.room, v);
        this.notify('자정까지 1시간 남았어요', (this.hidden(v) ? '30일 약속' : String(rs.cfg.goal || '')) + ' · ' + rs.todayDay.i + '일차');
        toast('자정까지 1시간 남았어요', true);
        return;
      }
      if (hm < v.time || v.notified === App.todayKey) return;
      /* v3.3 : 부모가 '이틀 연속 놓칠 때만'을 골랐으면 어제도 놓쳤을 때만 */
      if (App.role === 'sponsor' && v.freq === 'two' && !yMiss) return;
      if (App.role === 'sponsor' && v.quiet === true && quietNow(hm)) return;
      v.notified = App.todayKey; this.set(App.room, v);
      /* V32-123 : 잠금 화면 숨김이 켜져 있으면 아이 이름도 알림 제목에 넣지 않는다 */
      var hide = this.hidden(v);
      /* v3.3 : 이름이 들어가는 건 부모 제목뿐 — 아이 알림까지 '확인할 시간'(부모 말투)으로 바뀌던 것 되돌림 */
      var title = App.role === 'sponsor'
        ? (hide ? '오늘 인증을 확인할 시간이에요' : nameOf('challenger') + '의 오늘 인증 아직이에요')
        : '오늘 인증할 시간이에요';
      /* 알림은 HTML 이 아니라 글자 그대로 보인다 — esc() 를 쓰면 '&amp;' 가 그대로 보였다 */
      var body = (hide ? '30일 약속' : String(rs.cfg.goal || '')) + ' · ' + rs.todayDay.i + '일차 · 자정까지 ' + fmtDur(msToMidnight());
      this.notify(title, body);
      toast(title, true);
    },
    notify: function (title, body) {
      try {
        if (!('Notification' in window) || Notification.permission !== 'granted') return;
        var url = location.pathname + '?room=' + encodeURIComponent(App.room) + '&role=' + App.role;
        var plain = function () { try { new Notification(title, { body: body, icon: 'icon-192.png' }); } catch (e) {} };
        /* 안심핑#9 : 서비스 워커가 없으면 ready 가 영원히 기다린다 — 등록 확인 + 3초 제한 */
        if (navigator.serviceWorker && navigator.serviceWorker.getRegistration) {
          var reg0 = navigator.serviceWorker.getRegistration().then(function (r) {
            if (!r) return null;
            return Promise.race([navigator.serviceWorker.ready, new Promise(function (res) { setTimeout(function () { res(null); }, 3000); })]);
          });
          reg0.then(function (reg) {
            if (!reg) { plain(); return; }
            return reg.showNotification(title, { body: body, icon: 'icon-192.png', badge: 'icon-192.png', tag: 'remind-' + App.room, renotify: true, data: { url: url } }).catch(plain);
          }).catch(plain);
        } else { plain(); }
      } catch (e) {}
    },
    /* v3.9.3 (킬러 테스트 P0-1) : '켜짐'은 저장값이 아니라 실제 권한까지 보고 판단한다 —
       예전에는 권한이 거부돼도 on:true 를 먼저 저장해 '✓ 켜짐'으로 보였다 */
    perm: function () { return ('Notification' in window) ? Notification.permission : 'none'; },
    devOn: function (v) { v = v || this.get(App.room) || {}; return !!v.on && this.perm() === 'granted'; },
    askPermission: async function (quiet) {
      if (!('Notification' in window)) { if (!quiet) toast('이 폰에선 알림이 안 돼요 · 캘린더에 넣어 주세요'); return false; }
      var p = Notification.permission;
      if (p === 'default') { try { p = await Notification.requestPermission(); } catch (e) {} }
      if (p !== 'granted') { if (!quiet) toast('이 폰에선 알림이 안 돼요 · 캘린더에 넣어 주세요'); return false; }
      /* 안드로이드 홈 화면 앱이면 하루 한 번 백그라운드 확인 (지원 기기만) */
      try {
        var reg = await Promise.race([navigator.serviceWorker.ready, new Promise(function (r) { setTimeout(function () { r(null); }, 1500); })]);   /* v3.9.3 : 서비스 워커가 없으면 ready 가 안 끝나 켜기가 멈췄다 */
        if (reg && reg.periodicSync) {
          var st = await navigator.permissions.query({ name: 'periodic-background-sync' }).catch(function () { return null; });
          if (!st || st.state === 'granted') await reg.periodicSync.register('jaksim-remind', { minInterval: 6 * 3600e3 });
        }
      } catch (e) {}
      return true;
    },
    /* 캘린더 파일 — 남은 날만큼 매일 같은 시각, 정각에 알림 */
    ics: function () {
      var rs = roomState(); if (!rs) return;
      var v = this.get(App.room) || {};
      var time = (v.time || '20:00').split(':');
      var from = rs.beforeStart ? rs.start : App.todayKey;
      /* v2.8 : 정한 시각이 이미 지났으면 오늘 일정은 넣지 않고 내일부터 (지난 일정이 생기던 문제) */
      if (!rs.beforeStart && from === App.todayKey) {
        var nowMin = new Date().getHours() * 60 + new Date().getMinutes();
        if (nowMin >= (+time[0]) * 60 + (+time[1])) from = addDays(from, 1);
      }
      var left = diffDays(from, rs.end) + 1;
      if (left <= 0) { toast('남은 기간이 없어요'); return; }
      var d = parseKey(from);
      var dt = d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + 'T' + pad(+time[0]) + pad(+time[1]) + '00';
      var now = new Date(), stamp = now.getUTCFullYear() + pad(now.getUTCMonth() + 1) + pad(now.getUTCDate()) + 'T' + pad(now.getUTCHours()) + pad(now.getUTCMinutes()) + '00Z';
      var who = App.role === 'sponsor' ? nameOf('challenger') + ' 인증 확인' : '오늘 인증';
      var url = location.origin + location.pathname + '?room=' + encodeURIComponent(App.room) + '&role=' + App.role;
      var esc2 = function (t) { return String(t).replace(/[\\,;]/g, function (c) { return '\\' + c; }).replace(/\n/g, ' '); };
      var lines = [
        'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//jaksim301//remind//KO', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
        'BEGIN:VTIMEZONE', 'TZID:Asia/Seoul', 'BEGIN:STANDARD', 'DTSTART:19700101T000000', 'TZOFFSETFROM:+0900', 'TZOFFSETTO:+0900', 'TZNAME:KST', 'END:STANDARD', 'END:VTIMEZONE',
        'BEGIN:VEVENT',
        'UID:jaksim301-' + App.room + '-' + App.role + '@jaksim301',
        'DTSTAMP:' + stamp,
        'DTSTART;TZID=Asia/Seoul:' + dt,
        'DURATION:PT10M',
        'RRULE:FREQ=DAILY;COUNT=' + left,
        'SUMMARY:' + esc2('작심삼공일 · ' + who + (Remind.hidden(v) ? '' : ' (' + rs.cfg.goal + ')')),
        'DESCRIPTION:' + esc2((isTicket(rs) ? '보상 1칸' : '하루 ' + won(rs.cfg.perDay) + '원') + ' · 자정 전에 인증해요. ' + url),
        'URL:' + url,
        'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + esc2(who), 'TRIGGER:PT0M', 'END:VALARM',
        'END:VEVENT', 'END:VCALENDAR'
      ];
      var blob = new Blob([lines.join('\r\n') + '\r\n'], { type: 'text/calendar;charset=utf-8' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = 'jaksim301-' + App.room + '-alarm.ics';
      document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
      toast('캘린더 파일 받음 · 열어서 추가해요', true);
    }
  };

  /* v2.7 : 알림을 아직 안 정했으면 첫 화면에 한 줄 권유 (닫으면 다시 안 보임) */
  function remindPrompt(rs) {
    if (App.room === 'demo301' || rs.over || isPreview()) return '';
    /* v2.9 : 아이 첫 화면에 띠가 3개 겹치지 않게 — 서명 권유가 떠 있으면 알림 권유는 다음에 */
    if (App.role === 'challenger' && !(rs.signs && rs.signs.challenger) && !App.signSkipped && !(rs.cfg.sigBy === 'challenger' && rs.cfg.sig)) return '';
    if (Remind.get(App.room)) return '';
    try { if (localStorage.getItem('jaksim301:remind-skip:' + App.room)) return ''; } catch (e) {}
    return '<div class="remind-prompt">' + ic('bell', 15) +
      '<span>' + (App.role === 'sponsor' ? esc(josa(nameOf('challenger'), '이', '가')) + ' 잊은 날, 정한 시각에 알려 드릴까요?' : '매일 잊지 않게 알림을 맞춰 둘까요?') + '</span>' +
      '<button data-act="remind">알림 맞추기</button><button class="x" data-act="remind-skip" aria-label="알림 권유 닫기">✕</button></div>';
  }

  function remindSheet() {
    var rs = roomState(); if (!rs) return;
    var v = Remind.get(App.room) || { on: false, time: App.role === 'sponsor' ? '21:00' : '19:00' };
    var times = ['07:30', '16:00', '19:00', '20:00', '21:00'];
    var perm = ('Notification' in window) ? Notification.permission : 'none';
    var chips = times.map(function (t) {
      return '<button class="chip ' + (v.time === t ? 'on' : '') + '" data-act="remind-time" data-time="' + t + '" aria-pressed="' + (v.time === t) + '">' + t + '</button>';
    }).join('');
    openSheet(
      '<div class="sheet-head"><h3>' + ic('bell', 17) + ' 알림 설정</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<p class="slead">' + (App.role === 'sponsor'
        ? '정한 시각까지 ' + esc(nameOf('challenger')) + '의 인증이 없으면 알려 드려요.'
        : '매일 정한 시각에 알려 줄게요. 이미 인증했으면 안 울려요.') + '</p>' +
      '<div class="field" style="margin-top:6px"><label for="remindTime">알림 시각</label><div class="chips">' + chips + '</div>' +
        '<input class="input" type="time" id="remindTime" step="300" value="' + esc(v.time) + '" aria-label="알림 시각 직접 입력 (5분 단위)"></div>' +
      '<div class="remind-opt">' +
        '<b>' + ic('calendar', 16) + ' 캘린더 알림 <em>가장 확실해요</em></b>' +
        '<span>남은 ' + Math.max(1, diffDays(rs.beforeStart ? rs.start : App.todayKey, rs.end) + 1) + '일 동안 앱이 꺼져 있어도 울려요.</span>' +
        '<button class="cta" data-act="remind-ics">캘린더에 알림 넣기</button>' +
      '</div>' +
      '<div class="remind-opt">' +
        '<b>' + ic('bell', 16) + ' 이 기기 알림 ' + (Remind.devOn(v) ? '<em class="on">켜짐</em>' : '') + '</b>' +
        (!Remind.devOn(v) && (perm === 'denied' || perm === 'none' || App.notifyDenied)
          ? '<span class="nob-no-t">이 폰에선 알림이 안 돼요. 위의 캘린더 알림이 가장 확실해요.' + (perm === 'denied' ? ' 폰 설정 → 브라우저 → 알림에서 다시 켤 수 있어요.' : '') + '</span>'
          : '<span>홈 화면에 추가한 앱에서 잘 울려요.</span>' +
            '<button class="gbtn" data-act="' + (Remind.devOn(v) ? 'remind-off' : 'remind-on') + '">' + (Remind.devOn(v) ? '기기 알림 끄기' : '기기 알림 켜기') + '</button>') +
      '</div>' +
      '<div id="spushBox"></div>' +
      '<button class="remind-opt toggle-row" data-act="remind-hide" aria-pressed="' + Remind.hidden(v) + '">' +
        '<b>' + ic('shield', 16) + ' 잠금 화면에 약속 내용 숨기기 ' + (Remind.hidden(v) ? '<em class="on">켜짐</em>' : '<em>꺼짐</em>') + '</b>' +
        '<span>알림에 \'30일 약속\'으로만 보여요. 친구가 봐도 무슨 약속인지 몰라요.</span>' +
      '</button>' +
      /* v3.3 : 알림 빈도 (안심핑 #4·#5) */
      (App.role === 'challenger'
        ? '<button class="remind-opt toggle-row" data-act="remind-late" aria-pressed="' + (v.late !== false) + '">' +
            '<b>' + ic('clock', 16) + ' 밤 11시에 한 번 더 ' + (v.late !== false ? '<em class="on">켜짐</em>' : '<em>꺼짐</em>') + '</b>' +
            '<span>그때까지 못 했으면 다시 알려요.</span></button>'
        : '<div class="remind-opt"><b>' + ic('bell', 16) + ' 알림 빈도</b>' +
            '<div class="seg sm"><button class="' + (v.freq !== 'two' ? 'on' : '') + '" data-act="remind-freq" data-freq="daily">매일</button>' +
            '<button class="' + (v.freq === 'two' ? 'on' : '') + '" data-act="remind-freq" data-freq="two">이틀 연속 놓칠 때만</button></div>' +
            '<span>잔소리처럼 느껴지면 \'이틀 연속\'으로 바꿔요.</span></div>' +
          '<button class="remind-opt toggle-row" data-act="remind-quiet" aria-pressed="' + (v.quiet === true) + '">' +
            '<b>' + ic('moon', 16) + ' 조용한 시간 (밤 10시~아침 7시) ' + (v.quiet === true ? '<em class="on">켜짐</em>' : '<em>꺼짐</em>') + '</b>' +
            '<span>이 시간에는 내 기기에 알림을 보내지 않아요. ' + esc(nameOf('challenger')) + ' 알림은 그대로 울려요.</span></button>') +
      /* v3.3 : 기기별 알림 안내 (안심핑 #18·#19·#22) */
      '<details class="remind-help"><summary>' + ic('help', 14) + ' 알림이 안 울려요</summary><ul>' +
        '<li><b>아이폰</b> 공유 → \'홈 화면에 추가\' 후 그 아이콘으로 열어요(iOS 16.4+).</li>' +
        '<li><b>갤럭시</b> 설정 → 애플리케이션 → 크롬(또는 삼성 인터넷) → 배터리 → \'제한 없음\'으로 바꿔 주세요.</li>' +
        '<li><b>공통</b> 앱이 꺼져 있으면 늦을 수 있어요. 캘린더 알림이 가장 확실해요.</li>' +
      '</ul></details>'
    );
    var ti = document.getElementById('remindTime');
    if (ti) ti.addEventListener('change', function () {
      if (!/^\d{2}:\d{2}$/.test(ti.value)) return;
      saveRemind({ time: ti.value });
      /* v3.10.6 : 칩에 없는 시각을 직접 넣으면 칩 강조를 풀고, 같은 시각 칩이 있으면 그 칩만 강조 */
      document.querySelectorAll('[data-act="remind-time"]').forEach(function (c) {
        var on = c.getAttribute('data-time') === ti.value;
        c.classList.toggle('on', on); c.setAttribute('aria-pressed', String(on));
      });
    });
    V34.fillPushBox();
  }
  function saveRemind(patch) {
    var rs = roomState();
    var cur = Remind.get(App.room) || { on: false, time: App.role === 'sponsor' ? '21:00' : '19:00' };
    var v = Object.assign(cur, patch || {}, {
      role: App.role, goal: rs ? rs.cfg.goal : '', name: nameOf('challenger'), start: rs ? rs.start : ''
    });
    Remind.set(App.room, v);
    V34.syncPrefs();
    return v;
  }

  /* ---------------- 사진 (별도 행) ---------------- */
  /* 사진 본문은 IndexedDB에 보관한다. localStorage(약 5MB)에 30장을 밀어 넣으면
     iOS가 조용히 비우거나 저장에 실패해 사진이 사라진 것처럼 보인다. */
  var PhotoDB = {
    _db: null, _no: false,
    open: function () {
      var self = this;
      if (self._db) return Promise.resolve(self._db);
      if (self._no || typeof indexedDB === 'undefined') return Promise.reject(new Error('noidb'));
      return new Promise(function (res, rej) {
        var rq;
        try { rq = indexedDB.open('jaksim301', 1); } catch (e) { self._no = true; rej(e); return; }
        rq.onupgradeneeded = function () { try { rq.result.createObjectStore('photos'); } catch (e) {} };
        rq.onsuccess = function () { self._db = rq.result; res(self._db); };
        rq.onerror = function () { self._no = true; rej(rq.error || new Error('idb')); };
      });
    },
    run: function (mode, fn) {
      return this.open().then(function (db) {
        return new Promise(function (res, rej) {
          var tx = db.transaction('photos', mode);
          var rq = fn(tx.objectStore('photos'));
          tx.onabort = tx.onerror = function () { rej(tx.error || new Error('idb')); };
          if (rq) { rq.onsuccess = function () { res(rq.result); }; rq.onerror = function () { rej(rq.error); }; }
          else tx.oncomplete = function () { res(true); };
        });
      });
    },
    get: function (k) { return this.run('readonly', function (s) { return s.get(k); }).then(function (v) { return v || null; }); },
    put: function (k, v) { return this.run('readwrite', function (s) { return s.put(v, k); }); },
    del: function (k) { return this.run('readwrite', function (s) { return s.delete(k); }); }
  };
  var photoStoreWarned = false;

  var Photos = {
    cache: {},
    /* V32-061 : 저사양 폰에서 사진 dataURL 을 30장씩 메모리에 들고 있지 않게 — 최근 8장만 */
    _order: [],
    keep: function (k) {
      var i = this._order.indexOf(k);
      if (i >= 0) this._order.splice(i, 1);
      this._order.push(k);
      while (this._order.length > 8) {
        var old = this._order.shift();
        if (old !== k) delete this.cache[old];
      }
    },
    rowId: function (date) { return Sync.room + '~p~' + date; },
    key: function (date) { return 'jaksim301:ph:' + Sync.room + ':' + date; },
    get: async function (date) {
      var k = this.key(date);
      if (this.cache[k]) { this.keep(k); return this.cache[k]; }
      try {
        var idb = await PhotoDB.get(k);
        if (idb) { this.cache[k] = idb; this.keep(k); return idb; }
      } catch (e) {}
      if (Sync.room === 'demo301') return null;   /* 데모는 이 기기(IndexedDB)에 둔 사진만 — 서버는 안 본다 */
      try {
        var raw = localStorage.getItem(k);
        if (raw) {
          this.cache[k] = raw; this.keep(k);
          PhotoDB.put(k, raw).then(function () { try { localStorage.removeItem(k); } catch (e) {} }).catch(function () {});
          return raw;
        }
      } catch (e) {}
      try {
        var row = await Cloud.pull(this.rowId(date), Sync.token);
        var p = row && Array.isArray(row.ops) && row.ops[0] && row.ops[0].p;
        if (p) {
          var safe = safeImg(p);
          if (!safe) return null;
          this.cache[k] = safe; this.keep(k);
          PhotoDB.put(k, safe).catch(function () {});
          return safe;
        }
      } catch (e) {}
      return null;
    },
    put: async function (date, dataUrl) {
      var k = this.key(date);
      this.cache[k] = dataUrl; this.keep(k);
      var kept = false;
      try { await PhotoDB.put(k, dataUrl); kept = true; } catch (e) {}
      if (!kept) {
        try { localStorage.setItem(k, dataUrl); kept = true; }
        catch (e) {
          if (!photoStoreWarned) { photoStoreWarned = true; toast('사진은 서버에만 저장해요'); }
        }
      }
      var sent = true;
      try {
        if (Sync.room === 'demo301') return { ok: kept, server: true };
        sent = !!(await Cloud.push(this.rowId(date), writeToken(Sync.room) || Sync.token, [{ id: 'ph-' + date, t: Date.now(), p: dataUrl }]));
      } catch (e) { sent = false; }
      if (!sent) { this.pending[date] = kept ? true : dataUrl; this.savePending(); }
      return { ok: kept, server: sent };
    },
    /* v2.7 : 못 보낸 사진 목록을 기기에 남겨 앱을 다시 열어도 이어서 보낸다 (사진 본문은 IndexedDB) */
    pkey: function () { return 'jaksim301:phq:' + Sync.room; },
    savePending: function () {
      try { localStorage.setItem(this.pkey(), JSON.stringify(Object.keys(this.pending || {}))); } catch (e) {}
    },
    loadPending: async function () {
      var dates = [];
      try { dates = JSON.parse(localStorage.getItem(this.pkey()) || '[]') || []; } catch (e) {}
      /* V32-066 : 사진 본문은 IndexedDB 에 두고, 메모리에는 '보낼 날짜'만 표시한다 */
      for (var i = 0; i < dates.length; i++) if (safeDate(dates[i])) this.pending[dates[i]] = true;
      if (Object.keys(this.pending).length) this.retry();
    },
    /* 서버 전송에 실패한 사진은 연결이 돌아오면 다시 보낸다 */
    pending: {},
    _lastTry: 0, _retryN: 0,
    retry: async function () {
      /* v3.0 : 실패가 반복될 때 15초에 한 번만 시도 (배터리·요청 절약)
         V32-087 : 계속 실패하면 30초→1분→2분→5분으로 물러난다 */
      var wait = Math.min(300000, 15000 * Math.pow(2, Math.min(4, this._retryN || 0)));
      if (Date.now() - (this._lastTry || 0) < wait) return;
      this._lastTry = Date.now();
      var dates = Object.keys(this.pending || {});
      if (!dates.length || Sync.room === 'demo301') return;
      var left = {};
      for (var i = 0; i < dates.length; i++) {
        var d = dates[i], ok = false;
        var body = this.pending[d];
        /* V32-066 : 메모리에는 표시만 있으므로 사진 본문은 기기 저장소에서 그때 읽는다 */
        if (body === true || !body) {
          try { body = await PhotoDB.get(this.key(d)); } catch (e) { body = null; }
          if (!body) { try { body = localStorage.getItem(this.key(d)); } catch (e) { body = null; } }
        }
        if (!body) continue;                       /* 기기에도 없으면 보낼 것이 없다 */
        try {
          ok = !!(await Cloud.push(this.rowId(d), writeToken(Sync.room) || Sync.token, [{ id: 'ph-' + d + '-' + Date.now().toString(36), t: Date.now(), p: body }]));
        } catch (e) { ok = false; }
        if (!ok) left[d] = true;
      }
      this.pending = left;
      this.savePending();
      if (Object.keys(left).length) this._retryN = Math.min(4, (this._retryN || 0) + 1);
      else this._retryN = 0;
      if (!Object.keys(left).length && App.syncError === 'photo') { App.syncError = null; render(); }
    },
    forget: function (dates) {
      var self = this;
      (dates || []).forEach(function (date) {
        var k = self.key(date);
        delete self.cache[k];
        var oi = self._order.indexOf(k); if (oi >= 0) self._order.splice(oi, 1);
        delete self.pending[date];
        try { localStorage.removeItem(k); } catch (e) {}
        PhotoDB.del(k).catch(function () {});
      });
      this.savePending();
    },
    /* 기록 취소·방 삭제 시 서버 사진 행도 같이 정리 */
    remove: async function (date) {
      var k = this.key(date);
      delete this.cache[k];
      var oi = this._order.indexOf(k); if (oi >= 0) this._order.splice(oi, 1);
      delete this.pending[date]; this.savePending();
      try { localStorage.removeItem(k); } catch (e) {}
      PhotoDB.del(k).catch(function () {});
      if (Sync.room === 'demo301') return { ok: true };
      try { return await Cloud.deletePhoto(Sync.room, writeToken(Sync.room) || Sync.token, date); }
      catch (e) { return { ok: false, err: 'net' }; }
    }
  };

  /* ---------------- 앱 상태 ---------------- */
  var App = {
    route: 'home', room: '', role: 'challenger', tab: 'today', theme: 'photo',
    draft: null, st: null, created: null, creating: false,
    todayKey: todayKey(), pendingPhoto: null,
    sigDrawn: false, sigData: null,
    roomSig: null, signSkipped: false,
    syncError: null, kakao: false, installEvent: null,
    lastNudgeId: null, lastCheerId: null, nudgeCooldown: 0,
    /* v2.5 */
    packCat: 'study', packAge: 'elem', mineFilter: 'all', bannerClosed: false,
    nudgeClosedId: null, pledgeStep: 1, pledgeAgree: false, cheerSticker: '', myLink: '',
    /* v2.6 */
    amendDraft: null, lastAmendId: null,
    /* v3.0 */ toolsOpen: false, formErr: null, repReason: '', cards: null, albumItems: null,
    errorCount: 0, errorShown: false, pingClosedId: null, weekClosed: '', classDraft: null,
    /* v2.8 */ updateReady: false, sheetReturn: null,
    /* v3.2 : 중복 제출 방지 · 확인 도장 · 증인 · 형제 팀 · 편지 */
    submitting: false, confirmBusy: false, witnessBusy: false, witnessNoteBusy: false,
    teamPick: false, letterOpen: false, letterDraft: '', draftDirty: false,
    /* v3.11.7 : 만들기 3단계(①약속 ②보상·기간 ③미리보기·시작) 현재 단계 · 초안 이어쓰기 안내 */
    cstep: 1, draftResumed: false,
    /* v3.8 : 정산 탭 접이식 묶음 열림 상태 (기본 접힘) */
    folds: {},
    /* v3.11 : 보호자 로그인 · 내 계정 */
    myRooms: null, authSheet: null, delSheet: null,
    _photoIO: null, _focusKey: null, _deriveKey: '', _deriveSt: null
  };
  var photoBusy = {};
  var themeLocked = false;
  App.kakao = /KAKAOTALK/i.test((typeof navigator !== 'undefined' && navigator.userAgent) || '');
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    App.installEvent = e;
    if (App.route !== 'home') render();
  });
  window.addEventListener('appinstalled', function () {
    App.installEvent = null;
    try { localStorage.setItem('jaksim301:installed', '1'); } catch (e) {}
    render();
  });

  function isR() { return App.theme === 'receipt'; }
  /* v3.6 : 비금전 보상 — 하루 금액이 0원이면 '보상 티켓 해금형' 계약으로 그린다 */
  function isTicket(rs) { return !!(rs && rs.cfg && !(Number(rs.cfg.perDay) > 0)); }
  function ticketOf(cfg) { return String((cfg && cfg.ticket) || '').trim() || '보상 티켓'; }
  function goalPct(done, passDays) { return Math.min(100, Math.round((Number(done) || 0) / Math.max(1, Number(passDays) || 27) * 100)); }
  /* 인증 한 번이 쌓는 것 — 금액 또는 보상 1칸 */
  function stepText(rs, withPlus) { return isTicket(rs) ? (withPlus ? '+1칸' : '1칸') : (withPlus ? '+' : '') + won(rs.cfg.perDay) + '원'; }
  function preset() { return PRESETS[(App.st && App.st.cfg && App.st.cfg.preset) || 'parent'] || PRESETS.parent; }
  function cfgOf() { return (App.st && App.st.cfg) || null; }
  /* ---------------- v3.9.3 (킬러 테스트 P0-2) : 계약 유형별 어휘 ----------------
     예전에는 성인 계약·둘의 내기(?pair=1)도 '자녀/부모/보호자/아이'가 그대로 나왔다.
     kid(기본) 는 손대지 않고, adult·pair 는 화면을 그릴 때 관계어만 바꾼다.
     · 바꾸는 말(부모·보호자·자녀·아이)과 바뀌는 말(응원자·상대·도전자)이 모두 받침이 없어 조사(가/를/는/와)가 그대로 맞는다.
     · 사용자가 쓴 글(목표·이름·메모·한마디·편지)은 바꾸지 않는다 — 그리기 전에 자리표로 빼 두었다가 되돌린다. */
  var VOCAB = {
    adult: { c: '도전자', s: '응원자', title: '30일 약속 계약', proof: '우리도 30일 약속', def: { challenger: '나', sponsor: '응원자' } },
    pair: { c: '도전자', s: '상대', title: '둘의 30일 내기', proof: '우리도 30일 내기', def: { challenger: '나', sponsor: '상대' } }
  };
  function kindOf(cfg) {
    cfg = cfg || (App.route === 'new' ? App.draft : cfgOf()) || {};
    if (cfg.preset && cfg.preset !== 'parent') return 'other';
    return cfg.pair ? 'pair' : (cfg.adult ? 'adult' : 'kid');
  }
  function vocab(cfg) { return VOCAB[kindOf(cfg)] || null; }
  function vTitle(cfg) { var v = vocab(cfg); return v ? v.title : '부모와 아이 30일 보상 계약'; }
  /* v3.11.3 : 공유 이미지 꼬리말 — '가입 없음' 대신 실제 동작(무료로 계약서 만들고, 공유 링크는 보호자 로그인) */
  var PROOF_NOTE = '무료 계약서 만들기 · 공유는 보호자 로그인';
  function vProof(cfg) { var v = vocab(cfg); return v ? v.proof + ' · ' + PROOF_NOTE : '우리 아이도 30일 계약 · ' + PROOF_NOTE; }
  var VW_RE = /부모와 아이 30일 보상 계약|우리 아이도 30일 계약|형제·자매|부모님|부모|보호자|자녀|아이(?!콘|폰|디|템|패드|클라우드)/g;
  function vUserStrings() {
    var out = [], seen = {};
    var walk = function (v, depth) {
      if (depth > 6 || v == null) return;
      if (typeof v === 'string') {
        if (v.length > 1 && v.length < 4000 && v.indexOf('data:') !== 0 && /부모|보호자|자녀|아이|형제/.test(v) && !seen[v]) { seen[v] = 1; out.push(v); }
        return;
      }
      if (Array.isArray(v)) { for (var i = 0; i < v.length; i++) walk(v[i], depth + 1); return; }
      if (typeof v === 'object') for (var k in v) if (Object.prototype.hasOwnProperty.call(v, k)) walk(v[k], depth + 1);
    };
    walk(App.route === 'new' ? App.draft : App.st, 0);
    return out.sort(function (a, b) { return b.length - a.length; });
  }
  function vWords(html, cfg) {
    var v = vocab(cfg);
    if (!v || !html) return html;
    var keep = [];
    vUserStrings().forEach(function (u) {
      var e = esc(u);
      if (html.indexOf(e) < 0) return;
      keep.push(e);
      html = html.split(e).join('\u0001' + (keep.length - 1) + '\u0002');
    });
    html = html.replace(VW_RE, function (w) {
      if (w === '부모와 아이 30일 보상 계약') return v.title;
      if (w === '우리 아이도 30일 계약') return v.proof;
      if (w === '형제·자매') return '함께';
      if (w === '자녀' || w === '아이') return v.c;
      return v.s;
    });
    return html.replace(/\u0001(\d+)\u0002/g, function (_, n) { return keep[Number(n)]; });
  }
  function defNamesOf(cfg) {
    var v = vocab(cfg); if (v) return v.def;
    return (PRESETS[cfg && cfg.preset] || PRESETS.parent).defNames;
  }
  /* v3.9.6 : 성함 칸은 비워 두고 placeholder 로만 예시를 보여 준다 (기본 이름이 value 에 박혀 엉뚱한 이름으로 만들어지던 문제) */
  function nameHints(d) {
    if (d && d.pair) return { challenger: '예: 나', sponsor: '예: 친구' };
    if (d && d.adult) return { challenger: '예: 나', sponsor: '예: 엄마' };
    return { challenger: '예: 지우', sponsor: '예: 엄마' };
  }
  function nameOf(role) {
    var cfg = cfgOf(); if (!cfg) return role === 'sponsor' ? '상대' : '나';
    return (cfg.names && cfg.names[role]) || defNamesOf(cfg)[role];
  }
  function nameOf2(cfg, role) {
    return (cfg.names && cfg.names[role]) || defNamesOf(cfg)[role];
  }
  /* 성인·내기로 바뀌면 앱이 넣어 둔 기본 이름만 비운다 — 사용자가 적은 이름은 그대로 둔다 */
  function vDraftNames(d) {
    if (!d || !d.names) return;
    var kidDef = PRESETS.parent.defNames, nd = defNamesOf(d);
    ['challenger', 'sponsor'].forEach(function (r) {
      var cur = d.names[r];
      if (!cur || cur === kidDef[r] || cur === VOCAB.adult.def[r] || cur === VOCAB.pair.def[r] || cur === nd[r]) d.names[r] = '';
    });
  }

  /* 역할 이름 — 도전자(인증하는 사람) / 응원자(확인하는 사람) */
  var ROLE_ALIAS = {
    challenger: 'challenger', challenge: 'challenger', a: 'challenger',
    sponsor: 'sponsor', supporter: 'sponsor', partner: 'sponsor', cheer: 'sponsor', b: 'sponsor',
    /* V32-112 : 가족 증인 — 읽기 전용, 한마디만 남길 수 있다 */
    witness: 'witness', w: 'witness', grandma: 'witness', grandpa: 'witness', guest: 'witness'
  };
  function normalizeRole(v) {
    return ROLE_ALIAS[String(v == null ? '' : v).trim().toLowerCase()] || 'challenger';
  }
  function roleLabel(role) { return role === 'sponsor' ? '응원자' : (role === 'witness' ? '증인' : '도전자'); }
  function roleDesc(role) { return role === 'sponsor' ? '확인하는 사람' : (role === 'witness' ? '지켜보는 사람' : '인증하는 사람'); }
  function otherRole(role) { return role === 'sponsor' ? 'challenger' : 'sponsor'; }
  /* 유형별 관계어(자녀·부모 등) — 없으면 빈 문자열 */
  function relOf(p, role) {
    p = p || PRESETS.parent;
    if (p.key === 'parent' && vocab()) return '';     /* v3.9.3 : 성인·내기는 '자녀/부모' 꼬리를 붙이지 않는다 */
    return (p.roles && p.roles[role]) || '';
  }
  function roleNote(p, role) {
    var r = relOf(p, role);
    return r ? ' <em>' + esc(r) + '</em>' : '';
  }
  function relTail(p, role, sep) {
    var r = relOf(p, role);
    return r ? sep + r : '';
  }

  /* ---------------- 테마 ---------------- */
  /* 방 화면은 방 설정을 따른다. 이 기기에서 직접 고른 경우만 그 방에만 고정 */
  function adoptRoomTheme() {
    /* 데모 방은 홈에서 고른 테마(주소의 ?theme=)를 그대로 보여 준다 — 영수증 데모가 포토로 바뀌던 문제 */
    if (App.room === 'demo301' && App.urlTheme) return;
    var t = App.st && App.st.cfg && App.st.cfg.theme;
    var mine = null;
    try { mine = localStorage.getItem(roomThemeKey(App.room)); } catch (e) {}
    var want = (mine === 'photo' || mine === 'receipt') ? mine : t;
    if ((want === 'photo' || want === 'receipt') && want !== App.theme) {
      App.theme = want;
      applyThemeDom();
    }
  }
  function applyThemeDom() {
    document.documentElement.dataset.theme = App.theme;
    /* v3.0 : 아이 화면은 강조색을 하나 더 쓴다 */
    if (App.route === 'room') document.documentElement.dataset.role = App.role;
    else delete document.documentElement.dataset.role;
    var m = document.querySelector('meta[name="theme-color"]');
    if (m) m.setAttribute('content', App.theme === 'photo' ? '#07080B' : '#E7E1D4');
    /* v3.0 : 글자 크기 · 낮 포토 테마도 같이 반영 */
    if (typeof V30 !== 'undefined') V30.applyDom();
  }
  function syncUrlTheme() {
    try {
      var q = new URLSearchParams(location.search);
      q.set('theme', App.theme);
      history.replaceState(null, '', location.pathname + '?' + q.toString());
    } catch (e) {}
  }
  function setTheme(t) {
    if (t !== 'photo' && t !== 'receipt') return;
    App.theme = t;
    try {
      localStorage.setItem('jaksim301:theme', t);
      if (App.route === 'room' && App.room) localStorage.setItem(roomThemeKey(App.room), t);
    } catch (e) {}
    applyThemeDom();
    syncUrlTheme();
    render();
  }
  /* v3.11.4 : 상단 테마 스위치가 '인증 방식'으로 오해되지 않게 — 테마(화면 표현)와 인증(체크 기본)은 별개 */
  function themeNote() {
    return '<p class="theme-note" id="themeNote">화면 테마만 바뀌어요 · 인증은 체크 1번이 기본</p>';
  }
  function themeSwitch() {
    return '<div class="theme-sw" role="group" aria-label="테마 전환">' +
      '<button class="' + (App.theme === 'photo' ? 'on' : '') + '" data-act="theme" data-theme="photo" aria-label="포토캘린더 테마" aria-pressed="' + (App.theme === 'photo') + '"><span class="em">' + ic('camera', 13) + '</span><span class="tl">포토</span></button>' +
      '<button class="' + (App.theme === 'receipt' ? 'on' : '') + '" data-act="theme" data-theme="receipt" aria-label="영수증 테마" aria-pressed="' + (App.theme === 'receipt') + '"><span class="em">' + ic('receipt', 13) + '</span><span class="tl">영수증</span></button>' +
      '</div>';
  }
  function brand() {
    return '<div class="brand"><span class="brand-mark">30</span><span class="brand-name">작심삼공일</span></div>';
  }

  /* ---------------- 사진 소스 ---------------- */
  /* v3.11.6 (P1 ③) : 데모 인증 방식 — 기본은 새 계약서와 같은 체크형(demo301),
     사진형 데모는 주소에 &demo=photo 를 붙여 연다(데모 방 상단의 「사진형 데모 보기」 링크). */
  function isPhotoDemo() {
    if (App.room !== 'demo301') return false;
    try { return new URLSearchParams(location.search).get('demo') === 'photo'; } catch (e) { return false; }
  }
  function demoPhotoFor(d) {
    if (App.room !== 'demo301' || !isPhotoDemo()) return '';
    var n = SAMPLE_DAY[d.i];
    return n ? 'demo/sample-' + n + '.jpg' : '';
  }
  function photoSrc(d) {
    /* v3.0 : 서버·저장소에서 온 주소는 data:image 만 통과 */
    var real = Photos.cache[Photos.key(d.date)];
    if (real) return safeImg(real);
    return safeImg(demoPhotoFor(d)) || '';
  }

  /* ---------------- 내 계약서 (계정 없이 여러 계약을 오가기) ---------------- */
  function mineList() {
    try {
      var a = JSON.parse(localStorage.getItem('jaksim301:mine') || '[]');
      if (!Array.isArray(a)) return [];
      /* V32-020 : 손상된 항목·너무 긴 글자가 홈을 깨뜨리지 않게 정리해서 돌려준다 */
      return a.filter(function (x) { return x && typeof x.id === 'string' && /^[a-z0-9]{4,64}$/.test(x.id); })
        .map(function (x) {
          return Object.assign({}, x, {
            goal: cleanText(x.goal, 20), perDay: Math.max(0, Math.min(100000, Number(x.perDay) || 0)),
            passDays: Math.max(1, Math.min(30, Number(x.passDays) || 27)),
            role: x.role === 'sponsor' || x.role === 'witness' ? x.role : 'challenger'
          });
        });
    } catch (e) { return []; }
  }
  function rememberMine(info) {
    if (!info || !info.id || info.id === 'demo301') return;
    try {
      var list = mineList().filter(function (x) { return x.id !== info.id; });
      list.unshift(info);
      localStorage.setItem('jaksim301:mine', JSON.stringify(list.slice(0, 6)));
    } catch (e) {}
  }
  function forgetMine(id) {
    try {
      localStorage.setItem('jaksim301:mine', JSON.stringify(mineList().filter(function (x) { return x.id !== id; })));
    } catch (e) {}
  }
  function rememberRoom() {
    var rs = roomState(); if (!rs) return;
    rememberMine({
      id: App.room, goal: rs.cfg.goal, names: rs.cfg.names, start: rs.start,
      perDay: rs.cfg.perDay, passDays: rs.cfg.passDays, theme: rs.cfg.theme || App.theme,
      role: ownRole(App.room) || App.role, done: rs.done, over: rs.over, round: rs.round
    });
  }
  /* 이 기기에 저장된 기록으로 계약 목록의 진행률·오늘 인증 여부를 계산 (v2.5) */
  function mineStat(m) {
    var out = {
      done: Number(m.done) || 0, passDays: Number(m.passDays) || 27, start: m.start || '',
      over: !!m.over, todayDone: false, round: Math.max(1, Number(m.round) || 1), known: false
    };
    if (!out.start) return out;
    var ops = [];
    try { ops = JSON.parse(localStorage.getItem('jaksim301:ops:' + m.id) || '[]'); } catch (e) { ops = []; }
    if (!ops.length) return out;
    /* V32-069 : 홈을 그릴 때마다 계약마다 30일을 다시 세지 않는다 */
    var ck = m.id + '|' + ops.length + '|' + ((ops[0] && ops[0].id) || '') + '|' + ((ops[ops.length - 1] && ops[ops.length - 1].id) || '') + '|' + App.todayKey;
    var memo = App._mineCache || (App._mineCache = {});
    if (memo[ck] && memo[ck].known) return memo[ck];
    out = mineStatCalc(ops, out);
    memo[ck] = out;
    if (Object.keys(memo).length > 24) { var ks = Object.keys(memo); for (var mk = 0; mk < ks.length - 24; mk++) delete memo[ks[mk]]; }
    return out;
  }
  function mineStatCalc(ops, out) {
    var st = derive(ops);
    if (!st.cfg || !st.cfg.start) return out;
    var start = st.cfg.start, done = 0, todayDone = false;
    /* v3.0 : 쉼표로 밀린 날짜까지 반영해 30일을 센다 */
    var pauses = (st.pauses || []).filter(function (p) { return p.dec && p.dec.kind === 'ok' && p.from; });
    var inP = function (k) {
      for (var a = 0; a < pauses.length; a++) if (k >= pauses[a].from && k <= addDays(pauses[a].from, pauses[a].days - 1)) return true;
      return false;
    };
    var dcur = start, day = 0, guard = 0, end = start;
    while (day < 30 && guard < 500) {
      guard++;
      if (inP(dcur)) { dcur = addDays(dcur, 1); continue; }
      day++; end = dcur;
      var r = st.rec[dcur];
      if (r && r.check) { done++; if (dcur === App.todayKey) todayDone = true; }
      dcur = addDays(dcur, 1);
    }
    out.done = done;
    out.passDays = Number(st.cfg.passDays) || 27;
    out.start = start;
    out.over = diffDays(end, App.todayKey) > 0;
    out.todayDone = todayDone;
    out.round = Math.max(1, Number(st.cfg.round) || 1);
    out.known = true;
    return out;
  }
  function mineDayLabel(m, s) {
    var d = diffDays(s.start || App.todayKey, App.todayKey);
    if (s.over) return '종료';
    if (d < 0) return 'D-' + (-d);
    if (d === 0) return '1일차';
    return Math.min(30, d + 1) + '일차';
  }
  function mineBlock() {
    var list = mineList();
    if (!list.length) return '';
    var only = App.mineFilter || 'all';
    var items = list.map(function (m) { return { m: m, s: mineStat(m) }; });
    var running = items.filter(function (x) { return !x.s.over; }).length;
    var ended = items.length - running;
    var shown = items.filter(function (x) {
      if (only === 'run') return !x.s.over;
      if (only === 'end') return x.s.over;
      return true;
    });
    /* v3.0 : 한 부모가 아이 둘과 계약했을 때 아이별로 묶어서 (이름 기준) */
    var groups = [], gmap = {};
    shown.forEach(function (x) {
      var key = (x.m.names && x.m.names.challenger) || '';
      if (!gmap[key]) { gmap[key] = { name: key, items: [] }; groups.push(gmap[key]); }
      gmap[key].items.push(x);
    });
    var filter =
      '<div class="mine-filter" role="group" aria-label="계약 목록 필터">' +
        '<button class="' + (only === 'all' ? 'on' : '') + '" data-act="mine-filter" data-filter="all" aria-pressed="' + (only === 'all') + '">전체 ' + items.length + '</button>' +
        '<button class="' + (only === 'run' ? 'on' : '') + '" data-act="mine-filter" data-filter="run" aria-pressed="' + (only === 'run') + '">진행 중 ' + running + '</button>' +
        '<button class="' + (only === 'end' ? 'on' : '') + '" data-act="mine-filter" data-filter="end" aria-pressed="' + (only === 'end') + '">끝난 계약 ' + ended + '</button>' +
      '</div>';
    var rowOf = function (x) {
      var m = x.m, s = x.s;
      var pct = Math.round((Math.min(s.done, 30) / 30) * 100);
      var okToday = s.todayDone;
      var todayTxt = s.over ? '계약 종료' : (okToday ? '오늘 인증 완료' : '오늘 아직이에요');
      return '<button class="mine-item' + (s.over ? ' ended' : '') + '" data-act="open-mine" data-room="' + esc(m.id) + '" data-role="' + esc(m.role || 'challenger') + '">' +
        '<span class="mi-top"><span class="mi-goal" title="' + esc(m.goal || '계약') + '">' + esc(m.goal || '계약') + '</span><span class="mi-day">' + mineDayLabel(m, s) + '</span></span>' +
        '<span class="mi-meta">' + esc((m.names && m.names.challenger) || '') + ' · ' + (Number(m.perDay) > 0 ? '하루 ' + won(m.perDay) + '원' : '보상 티켓') + (s.round > 1 ? ' · ' + s.round + '회차' : '') + '</span>' +
        '<span class="mine-bar" role="progressbar" aria-valuemin="0" aria-valuemax="30" aria-valuenow="' + Math.min(s.done, 30) + '" aria-label="' + esc(m.goal || '') + ' 진행률"><i style="width:' + pct + '%"></i></span>' +
        '<span class="mi-foot"><span>' + s.done + ' / 30일 · ' + (s.done >= s.passDays ? '성공 기준 통과' : '성공까지 ' + Math.max(0, s.passDays - s.done) + '일') + '</span>' +
          '<span class="mi-today ' + (s.over ? '' : okToday ? 'ok' : 'warn') + '">' + todayTxt + '</span></span>' +
        '<span class="mi-ar">' + ic('arrow', 14) + '</span></button>';
    };
    var rows = groups.map(function (g) {
      var head = groups.length > 1 && g.name ? '<div class="mine-group"><span>' + ic('flame', 12) + ' ' + esc(g.name) + '</span><em>' + g.items.length + '개</em></div>' : '';
      return head + g.items.map(rowOf).join('');
    }).join('');
    var searchBtn = list.length >= 4 ? '<button class="sh-link" data-act="mine-search">찾기</button>' : '';
    return '<div class="section-h"><h3>내 계약서</h3>' +
        '<span class="sh-acts">' + searchBtn + '<button class="sh-link" data-act="mine-manage">목록 정리</button></span></div>' +
      filter +
      '<div class="mine-list">' + (rows || '<p class="empty-note">여기엔 계약이 없어요.</p>') + '</div>';
  }

  /* v2.5 : 목록 정리 — 계약 기록은 지우지 않고 이 기기 목록에서만 숨긴다 */
  function mineManageSheet() {
    var list = mineList();
    openSheet(
      '<div class="sheet-head"><h3>내 계약서 정리</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<p class="slead">이 기기 목록에서만 지워요. 링크로 다시 열 수 있어요.</p>' +
      (list.length ? list.map(function (m) {
        return '<div class="manage-row"><span><b>' + esc(m.goal || '계약') + '</b><em>' + esc((m.names && m.names.challenger) || '') + ' · ' + esc(m.id) + '</em></span>' +
          '<button class="linkbtn danger" data-act="mine-forget" data-room="' + esc(m.id) + '">목록에서 지우기</button></div>';
      }).join('') : '<p class="empty-note">정리할 계약이 없어요.</p>') +
      '<button class="cta" data-act="close" style="margin-top:14px">알겠어요</button>'
    );
  }

  /* ---------------- 홈 ---------------- */
  function homeBoard() {
    var cells = '';
    for (var i = 1; i <= 30; i++) {
      var n = SAMPLE_DAY[i];
      var cls = 'hb' + (n ? ' on' : '') + (i === 13 ? ' today' : '');
      cells += '<div class="' + cls + '">' + (n ? '<img src="demo/sample-' + n + '.jpg" alt="" width="720" height="720" loading="' + (i <= 10 ? 'eager' : 'lazy') + '" decoding="async">' : (i === 13 ? '<span class="hb-today">13</span>' : '')) + '</div>';
    }
    /* v3.11.4 : 홈 예시 보드가 '사진 인증이 기본'처럼 보이지 않게 — 실제 인증은 체크 1번이 기본 */
    return '<div class="hero-board-cap"><span>' + (isR() ? '30일 도장 카드' : '30일 포토 보드') + '</span><span>예시 · 10 / 30</span></div>' +
      '<div class="hero-board">' + cells + '</div>' +
      '<p class="hero-board-note">' + ic('check', 13) + ' 예시 화면이에요 · 실제 인증은 체크 1번이 기본</p>';
  }

  /* v2.5 : ?ref= 유입별 환영 배너 (약국·학원·학교 등 오프라인 제휴) */
  function refBanner() {
    var r = refTag();
    if (!r || App.bannerClosed) return '';
    var c = REF_COPY[r];
    if (!c) return '';
    return '<div class="ref-banner" role="status">' +
      '<span class="rb-ico">' + ic('spark', 15) + '</span>' +
      '<span class="rb-txt"><b>' + esc(c.t) + '</b><em>' + esc(c.d) + '</em></span>' +
      '<button class="rb-x" data-act="banner-close" aria-label="배너 닫기">✕</button></div>';
  }

  /* v2.5 : 대상 × 카테고리 추천 팩 (v3.6 : 4개 대상) */
  function packBlock() {
    var cat = App.packCat || 'study';
    var age = App.packAge || 'elem';
    var items = packItems(cat, age);
    /* v3.10.1 : 초등 집중 — 홈에는 초등·청소년만, 어른 계약(대학생·취준 · 직장인·부모)은 '어른 계약 보기'로 접는다.
       성인·둘의 내기 링크로 왔거나 어른 대상을 이미 골랐으면 처음부터 펼친다. 칩·링크·역방향 계약은 그대로 남는다. */
    var adultOpen = App.adultAgesOpen || adultAge(age) || App.heroFlavor === 'adult' || App.heroFlavor === 'pair';
    var ages = AGE_KEYS.filter(function (k) { return adultOpen || !adultAge(k); }).map(function (k) {
      return '<button class="chip sm ' + (age === k ? 'on' : '') + '" data-act="pack-age" data-age="' + k + '" aria-pressed="' + (age === k) + '">' + AGE_LABELS[k] + '</button>';
    }).join('') + (adultOpen ? '' :
      '<button class="chip sm ghost adult-more" data-act="pack-adult" aria-expanded="false">어른 계약 보기 ›</button>');
    var cats = PACK_CATS.map(function (c) {
      return '<button class="chip sm ' + (cat === c.key ? 'on' : '') + '" data-act="pack-cat" data-cat="' + c.key + '" aria-pressed="' + (cat === c.key) + '">' + ic(c.icon, 13) + ' ' + c.label + '</button>';
    }).join('');
    var adult = adultAge(age) ? ' data-adult="1"' : '';
    var cards = items.map(function (m) {
      var tk = packTicket(m);
      return '<button class="preset-card" data-act="new-with" data-goal="' + esc(m.goal) + '"' +
        (tk ? ' data-tk="' + esc(tk) + '"' : ' data-amt="' + m.perDay + '"') + ' data-pass="' + m.passDays + '"' +
        (m.cn ? ' data-cn="' + esc(m.cn) + '" data-sn="' + esc(m.sn) + '"' : '') + adult + '>' +
        '<span class="em">' + ic(m.icon, 20) + '</span>' +
        '<span style="min-width:0"><b>' + esc(m.goal) + '</b><span>' + esc(m.sub) + ' · ' +
          (tk ? '보상 티켓' : '하루 ' + won(m.perDay) + '원') + ' · ' + m.passDays + '일 성공</span></span>' +
        '<span class="mi-ar">' + ic('chev', 14) + '</span></button>';
    }).join('');
    return '<div class="section-h"><h3>추천 약속</h3><span>누르면 바로 계약서로</span></div>' +
      '<div class="chips pack-chips" role="group" aria-label="누구를 위한 약속인가요">' + ages + '</div>' +
      '<div class="chips pack-chips" role="group" aria-label="약속 종류">' + cats + '</div>' +
      '<div class="preset-list pack-list">' + cards +
        '<button class="preset-card" data-act="new-with"' + adult + '><span class="em">' + ic('pen', 20) + '</span>' +
          '<span style="min-width:0"><b>직접 정할게요</b><span>' + (adultAge(age) ? '우리 상황에 맞는 약속' : '우리 아이에게 맞는 약속') + '</span></span><span class="mi-ar">' + ic('chev', 14) + '</span></button>' +
      '</div>';
  }

  /* v2.5 : 이번 달 시즌 추천 (방학·새 학기) */
  function seasonBlock() {
    var pack = SEASON_PACKS[seasonKey()];
    if (!pack) return '';
    var chips = pack.items.map(function (m) {
      return '<button class="chip" data-act="new-with" data-goal="' + esc(m.goal) + '">' + ic(m.icon, 14) + ' ' + esc(m.goal) + '</button>';
    }).join('');
    return '<div class="section-h"><h3>' + esc(pack.label) + ' 추천</h3><span>이번 달</span></div>' +
      '<div class="chips">' + chips + '</div>';
  }

  /* ---------- v3.9.7 한 줄 후기 (공용 표 app_reviews · 공개 뷰 public_app_reviews) ----------
     - 후기 벽: 첫 화면(홈) 맨 아래. 승인된 공개 후기만 최대 3장.
     - 후기 모달: 별점 · 한 줄(2~160자) · 역할 · 공개 동의(직접 고르기) · 아쉬운 점(선택·비공개)
     - 성공 순간 1회 요청: 첫 오늘 인증 직후 · 30일 완주 순간 (이 기기에서 한 번만, 닫으면 다시 안 문음)
     - 가짜 후기·가짜 이용자 수는 쓰지 않는다. 0건이면 정직한 빈 상태만 보여 준다. */
  var RV = { app: 'jaksim301', roles: ['초등 자녀 부모', '중·고등 자녀 부모', '가족·지인', '기타'] };
  var RV_ASK_KEY = 'jaksim301:review:ask';
  var RV_DONE_KEY = 'jaksim301:review:done';
  var RV_MINE_KEY = 'jaksim301:review:mine';   /* v3.10.2 이 기기에서 방금 남긴 내 후기 (승인 전 미리보기) */
  var RV_EMPTY = '아직 첫 후기를 기다리고 있어요. 써보신 분의 한 줄이 이 자리의 첫 번째가 됩니다.';

  function rvState() {
    if (!App.rv) App.rv = { list: null, err: '', busy: false, stars: 0, text: '', role: '', consent: '', note: '', sendErr: '', done: '' };
    return App.rv;
  }
  function rvStars(n) {
    var k = Math.max(0, Math.min(5, Number(n) || 0));
    return '★★★★★'.slice(0, k) + '☆☆☆☆☆'.slice(0, 5 - k);
  }
  function lsSetRV(k) { try { localStorage.setItem(k, '1'); } catch (e) {} }
  function lsGetRV(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  /* v3.10.2 내가 남긴 후기 — 승인 전에도 이 기기에서만 보여 주려고 localStorage에 둡니다.
     v3.10.3: 공개 동의(consent '1' 공개 · '0' 비공개)를 함께 기억하고, 예전에 저장된 값(필드 없음)은 공개 동의로 봅니다.
     저장 실패가 제출 성공을 깨지 않게 모두 try/catch로 감쌉니다. */
  function rvMineGet() {
    try {
      var m = JSON.parse(lsGetRV(RV_MINE_KEY) || 'null');
      if (!m || typeof m !== 'object') return null;
      var content = String(m.content || '').trim();
      if (content.length < 2) return null;
      var consent = (m.consent === '0' || m.consent === 0 || m.consent === false || m.publicConsent === false) ? '0' : '1';
      return { stars: Math.max(1, Math.min(5, Number(m.stars) || 0)), content: content, role: String(m.role || ''), at: Number(m.at) || 0, consent: consent };
    } catch (e) { return null; }
  }
  function rvMineSet(o) {
    try { localStorage.setItem(RV_MINE_KEY, JSON.stringify(o)); } catch (e) {}
  }
  function rvMineDrop() {
    try { localStorage.removeItem(RV_MINE_KEY); } catch (e) {}
  }
  /* 공개 목록에 내 저장값과 같은 글이 올라왔는지 (승인 완료 → '확인 중' 카드 중복 제거) */
  function rvMineInList(m, list) {
    if (!m || !list || !list.length) return false;
    return list.some(function (r) {
      return r && String(r.content || '').trim() === m.content && Number(r.stars) === Number(m.stars);
    });
  }
  async function rvLoad() {
    var s = rvState();
    if (s.busy) return;
    s.busy = true;
    s.err = '';
    if (!s.list) rvWallPaint();
    var url = SUPA.url.replace(/\/$/, '') + '/rest/v1/public_app_reviews' +
      '?select=id,app_id,stars,content,role,display_month,is_event,created_at&app_id=eq.' + encodeURIComponent(RV.app) + '&limit=3';
    try {
      var r = await fetchT(url, { headers: H(), cache: 'no-store' }, 12000);
      var rows = null;
      try { rows = await r.json(); } catch (e) { rows = null; }
      if (r.ok && Array.isArray(rows)) {
        s.list = rows.slice(0, 3);
        /* v3.10.2 승인되어 공개 목록에 올라왔으면 내 저장값은 지워 '확인 중' 카드가 겹치지 않게 */
        var mineNow = rvMineGet();
        if (mineNow && mineNow.consent === '1' && rvMineInList(mineNow, s.list)) rvMineDrop();   /* v3.10.3: 공개 동의 후기만 승인으로 봅니다 */
      }
      else { s.list = s.list || []; s.err = '후기를 불러오지 못했어요. 잠시 뒤 다시 열어 주세요.'; }
    } catch (e) {
      s.list = s.list || [];
      s.err = '후기를 불러오지 못했어요. 잠시 뒤 다시 열어 주세요.';
    }
    s.busy = false;
    rvWallPaint();
  }
  function rvEnsureLoad() {
    var s = rvState();
    if (s.list !== null || s.busy) return;
    rvLoad();
  }
  function rvCardHtml(r) {
    var stars = Math.max(1, Math.min(5, Number(r && r.stars) || 0));
    return '<article class="rv-card">' +
      '<div class="rv-card-top"><span class="rv-stars" role="img" aria-label="별점 5점 중 ' + stars + '점">' + rvStars(stars) + '</span>' +
        '<span class="rv-month">' + esc(r && r.display_month || '') + '</span></div>' +
      '<p class="rv-text">' + esc((r && r.content) || '') + '</p>' +
      '<div class="rv-meta">' + (r && r.is_event ? '<span class="rv-event">🎁 이벤트 참여 후기</span>' : '') +
        (r && r.role ? '<span class="rv-role">' + esc(r.role) + '</span>' : '') + '</div>' +
    '</article>';
  }
  /* v3.10.2 내가 남긴 후기 카드 — 이 기기에만 보이는 미리보기 (승인 전 '확인 중')
     v3.10.3: 공개 동의('아니요, 참고만 해주세요')로 보낸 후기는 '전달완료' · '후기는 공개되지 않아요' */
  function rvMineCardHtml(m) {
    var stars = Math.max(1, Math.min(5, Number(m && m.stars) || 0));
    var priv = !!(m && m.consent === '0');
    return '<article class="rv-card rv-card-mine" id="rvMineCard">' +
      '<div class="rv-card-top"><span class="rv-stars" role="img" aria-label="별점 5점 중 ' + stars + '점">' + rvStars(stars) + '</span>' +
        '<span class="rv-mine-badge">' + (priv ? '내가 남긴 후기 · 전달완료' : '내가 남긴 후기 · 확인 중') + '</span></div>' +
      '<p class="rv-text">' + esc(m.content) + '</p>' +
      '<div class="rv-meta">' +
        (m.role ? '<span class="rv-role">' + esc(m.role) + '</span>' : '') +
        '<span class="rv-pending">' + (priv ? '후기는 공개되지 않아요' : '확인 후 첫 화면에 올라가요') + '</span></div>' +
    '</article>';
  }
  function rvWallHtml() {
    var s = rvState();
    var mine = rvMineGet();
    if (mine && mine.consent === '1' && rvMineInList(mine, s.list)) mine = null;   /* 공개 목록에 이미 있으면 목록 카드로만 보임(공개 동의 후기만) */
    var body;
    if (s.list === null) body = '<div class="rv-empty">후기를 불러오는 중…</div>';
    else if (!s.list.length) body = '<div class="rv-empty">' + (s.err ? esc(s.err) : RV_EMPTY) + '</div>';
    else body = '<div class="rv-cards">' + s.list.map(rvCardHtml).join('') + '</div>';
    return '<section class="rv-wall" id="review-wall" aria-labelledby="rvWallH">' +
      '<div class="rv-wall-head"><h2 id="rvWallH">💬 써보신 분의 한 줄</h2>' +
        (s.list && s.list.length ? '<span class="rv-who">확인 후 올라온 후기</span>' : '') + '</div>' +
      (mine ? '<div class="rv-cards rv-mine-wrap">' + rvMineCardHtml(mine) + '</div>' : '') +
      body +
      '<button type="button" class="rv-write" data-act="rv-open">한 줄 후기 남기기 (30초)</button>' +
      (s.err ? '<button type="button" class="rv-retry" data-act="rv-reload">다시 불러오기</button>' : '') +
      '<p class="rv-fine">후기는 남겨 주신 분이 공개에 동의하고 확인을 마친 글만 보여요. 광고·가짜 후기는 올리지 않습니다.</p>' +
    '</section>';
  }
  function rvWallPaint() {
    var el = document.getElementById('review-wall');
    if (!el) return;
    var tmp = document.createElement('div');
    tmp.innerHTML = rvWallHtml();
    var next = tmp.firstChild;
    if (next) el.parentNode.replaceChild(next, el);
  }

  function rvCollect() {
    var s = rvState();
    var t = document.getElementById('rvText');
    if (t) s.text = t.value;
    var n = document.getElementById('rvNote');
    if (n) s.note = n.value;
  }
  function rvSheetHtml() {
    var s = rvState();
    var len = String(s.text || '').length;
    var starsPick = [1, 2, 3, 4, 5].map(function (n) {
      return '<button type="button" class="rv-star' + (s.stars >= n ? ' on' : '') + '" data-act="rv-star" data-v="' + n + '" aria-pressed="' + (s.stars === n ? 'true' : 'false') + '" aria-label="별 ' + n + '개">★</button>';
    }).join('');
    var roles = RV.roles.map(function (r) {
      return '<button type="button" class="chip rv-chip' + (s.role === r ? ' on' : '') + '" data-act="rv-role" data-v="' + esc(r) + '" aria-pressed="' + (s.role === r ? 'true' : 'false') + '">' + esc(r) + '</button>';
    }).join('');
    var cons = [['1', '네, 공개해도 돼요'], ['0', '아니요, 참고만 해주세요']].map(function (c) {
      return '<button type="button" class="chip rv-chip' + (s.consent === c[0] ? ' on' : '') + '" data-act="rv-consent" data-v="' + c[0] + '" aria-pressed="' + (s.consent === c[0] ? 'true' : 'false') + '">' + c[1] + '</button>';
    }).join('');
    if (s.done) {
      return '<div class="sheet-head"><h3>💬 한 줄 후기</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
        '<div class="rv-done" role="status"><b>' + esc(s.done) + '</b>' +
          '<button type="button" class="cta" data-act="close">닫기</button></div>';
    }
    return '<div class="sheet-head"><h3>💬 한 줄 후기</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<p class="slead">써 보신 그대로 한 줄만 남겨 주세요. 확인한 뒤 첫 화면에 올라가요.</p>' +
      '<div class="rv-field"><span class="rv-lab">별점</span><div class="rv-star-pick" role="group" aria-label="별점">' + starsPick +
        '<span class="rv-star-lab">' + (s.stars ? s.stars + '점' : '눌러서 고르기') + '</span></div></div>' +
      '<div class="rv-field"><label class="rv-lab" for="rvText">한 줄 후기 <small class="rv-cnt" id="rvCnt">' + len + '/160</small></label>' +
        '<textarea id="rvText" maxlength="160" rows="2" placeholder="예: 30일 같이 채우니 아이가 스스로 해요">' + esc(s.text) + '</textarea></div>' +
      '<div class="rv-field"><span class="rv-lab">어떤 입장에서 쓰셨어요?</span><div class="rv-chips" role="group" aria-label="역할">' + roles + '</div></div>' +
      '<div class="rv-field"><span class="rv-lab">첫 화면에 공개해도 될까요?</span><div class="rv-chips" role="group" aria-label="공개 여부">' + cons + '</div></div>' +
      '<div class="rv-field"><label class="rv-lab" for="rvNote">아쉬웠던 점 한 줄 (선택 · 비공개)</label>' +
        '<input id="rvNote" type="text" maxlength="200" autocomplete="off" placeholder="고쳐졌으면 하는 점" value="' + esc(s.note) + '"></div>' +
      '<p class="fineprint" style="text-align:left">아쉬웠던 점은 앱 화면에 보이지 않아요. 만든 사람만 확인합니다.</p>' +
      '<button type="button" class="cta" data-act="rv-send"' + (s.busy ? ' disabled' : '') + '>' + (s.busy ? '보내는 중…' : '후기 보내기') + '</button>' +
      (s.sendErr ? '<p class="rv-err" role="alert">' + esc(s.sendErr) + '</p>' : '');
  }
  function rvRenderSheet() {
    openSheet(rvSheetHtml());
    var t = document.getElementById('rvText');
    if (t) t.addEventListener('input', function () {
      rvState().text = t.value;
      var c = document.getElementById('rvCnt');
      if (c) c.textContent = t.value.length + '/160';
    });
    var n = document.getElementById('rvNote');
    if (n) n.addEventListener('input', function () { rvState().note = n.value; });
  }
  function rvOpen() {
    var s = rvState();
    s.sendErr = '';
    s.done = '';
    lsSetRV(RV_ASK_KEY);
    App.rvAsk = null;
    rvRenderSheet();
  }
  async function rvSend() {
    var s = rvState();
    rvCollect();
    if (s.busy) return;
    var text = String(s.text || '').trim();
    if (!s.stars) { s.sendErr = '별점을 먼저 골라 주세요.'; rvRenderSheet(); return; }
    if (text.length < 2) { s.sendErr = '한 줄 후기는 2자 이상 적어 주세요.'; rvRenderSheet(); var t0 = document.getElementById('rvText'); if (t0) t0.focus(); return; }
    if (text.length > 160) { s.sendErr = '한 줄 후기는 160자까지예요.'; rvRenderSheet(); return; }
    if (!s.role) { s.sendErr = '어떤 입장에서 쓰셨는지 골라 주세요.'; rvRenderSheet(); return; }
    if (s.consent !== '1' && s.consent !== '0') { s.sendErr = '첫 화면 공개 여부를 골라 주세요.'; rvRenderSheet(); return; }
    if (!navigator.onLine) { s.sendErr = '인터넷이 끊겼어요. 적은 내용은 그대로 있으니 연결되면 다시 눌러 주세요.'; rvRenderSheet(); return; }
    s.busy = true; s.sendErr = '';
    rvRenderSheet();
    var ok = false;
    try {
      var r = await fetch(SUPA.url.replace(/\/$/, '') + '/rest/v1/app_reviews', {
        method: 'POST',
        cache: 'no-store',
        headers: HJ(),
        body: JSON.stringify({
          app_id: RV.app, stars: Number(s.stars), content: text, role: String(s.role),
          consent_public: s.consent === '1', improvement_note: String(s.note || '').trim() || null,
          approved: false, is_event: false
        })
      });
      ok = r.ok;
    } catch (e) { ok = false; }
    s.busy = false;
    if (ok) {
      lsSetRV(RV_DONE_KEY);
      lsSetRV(RV_ASK_KEY);
      App.rvAsk = null;
      /* v3.10.2 방금 보낸 후기를 이 기기에 저장 — 승인 전에도 후기 벽에 '확인 중'으로 보입니다
         v3.10.3: 공개 동의('1' 공개 · '0' 비공개)를 함께 저장 — 비공개는 '전달완료'로 보여 줍니다 */
      try { rvMineSet({ stars: Number(s.stars), content: text, role: String(s.role), consent: s.consent === '0' ? '0' : '1', at: Date.now() }); } catch (eM) {}
      s.done = '소중한 한 줄 고맙습니다! 확인 후 첫 화면에 반영돼요.';
      s.stars = 0; s.text = ''; s.role = ''; s.consent = ''; s.note = '';
      track('review_send');
      /* 시트 안 안내와 겹치지 않게 토스트는 띄우지 않는다 */
      rvRenderSheet();
      rvWallPaint();
      return;
    }
    s.sendErr = '보내지 못했어요 — 잠시 뒤 다시 눌러 주세요. 적은 내용은 그대로 있어요.';
    rvRenderSheet();
  }

  /* 성공 순간 1회 부탁 */
  function rvAskDue() {
    if (!App.room || App.room === 'demo301' || isPreview() || isWitness()) return false;
    if (lsGetRV(RV_ASK_KEY) || lsGetRV(RV_DONE_KEY)) return false;
    return true;
  }
  function rvAskHtml() {
    return '<div class="rv-ask" id="rvAsk" role="region" aria-label="한 줄 후기 부탁">' +
      '<div class="rv-ask-t"><b>' + esc(App.rvAsk || '') + '</b><span>한 줄 후기로 다른 가족에게도 알려 주실래요? (30초)</span></div>' +
      '<div class="rv-ask-b"><button type="button" class="cta" data-act="rv-ask-go">한 줄 남기기</button>' +
        '<button type="button" class="gbtn" data-act="rv-ask-close">나중에</button></div>' +
    '</div>';
  }
  function rvAskPaint() {
    if (!App.rvAsk) return;
    var app = document.getElementById('app');
    if (!app || document.getElementById('rvAsk')) return;
    app.insertAdjacentHTML('beforeend', rvAskHtml());
  }
  function rvAskAfter(msg) {
    if (App.rvAsk || !rvAskDue()) return;
    App.rvAsk = msg;
    rvAskPaint();
  }

  function renderHome() {
    var T = isR();
    var pack = SEASON_PACKS[seasonKey()] || null;
    var hero = heroCopy(T);
    rvEnsureLoad();   /* v3.9.7 첫 화면 후기 벽 — 처음 한 번만 서버에 물어봄 */
    var tab = homeTab();
    return '<div class="app fade-up">' +
      (App.updateReady ? updateBar() : '') +
      '<header class="topbar">' + brand() +
        '<div class="spacer"></div>' +
        '<button class="icon-btn" data-act="help" aria-label="사용법 보기">' + ic('help', 18) + '</button>' +
        themeSwitch() + authTopBtn() + '</header>' +
      themeNote() +
      kakaoBar() +
      classBanner() +
      challengeBlock() +
      refBanner() +
      /* v3.10.4 : 첫 화면을 탭 3개로 나눠 스크롤을 줄인다 (소개·추천·후기 벽이 한꺼번에 길게 쌓이던 문제).
         세 칸은 모두 그려 두고 고른 칸만 보인다 — 다른 칸의 버튼·링크는 그대로 살아 있다. */
      homeTabsBar(tab) +
      '<div class="home-panel" id="hp-mine" role="tabpanel" aria-labelledby="ht-mine"' + (tab === 'mine' ? '' : ' hidden') + '>' +
        (mineList().length ? mineBlock() : mineEmpty()) +
        authRoomsBlock() +
        planBlock() +
        '<button class="linkbtn help-link" data-act="recover-open">휴대폰을 바꿨다면 · 복구 코드로 열기</button>' +
      '</div>' +
      '<div class="home-panel" id="hp-make" role="tabpanel" aria-labelledby="ht-make"' + (tab === 'make' ? '' : ' hidden') + '>' +
      '<section class="hero' + (mineList().length ? ' compact' : '') + (hero.season ? ' winter' : '') + '">' +
        '<span class="hero-eyebrow">' + hero.eyebrow + '</span>' +
        '<h1 class="hero-title">' + hero.title + '</h1>' +
        (hero.bridge ? '<p class="hero-bridge">' + ic('heart', 13) + '<span>' + hero.bridge + '</span></p>' : '') +
        '<p class="hero-sub">' + hero.sub + '</p>' +
        '<button class="cta" data-act="new">' + (hero.cta || '무료 계약서 만들기') + ' ' + ic('arrow', 17) + '</button>' +
        '<button class="ghost" data-act="demo">예시 계약 둘러보기</button>' +
        /* v3.11.2 : 무료 범위와 로그인 조건을 역할별로 분리 — 보호자만 공유 링크를 만들 때 로그인 */
        '<p class="fineprint hero-fine">무료로 계약서를 만들고 미리 볼 수 있어요. 보호자가 공유 링크를 만들 때는 로그인하고, 아이는 받은 링크로 시작해요.</p>' +
        homeBoard() +
        journeyStrip() +
        (hero.season ? '<button class="ghost" data-act="tpl">' + ic('receipt', 15) + ' 인쇄용 계약서 3종 보기</button>' : '') +
        '<button class="linkbtn help-link" data-act="help">처음이면 15초 사용법 보기</button>' +
      '</section>' +
      (pack ? seasonBlock() : '') +
      packBlock() +
      '</div>' +
      '<div class="home-panel" id="hp-info" role="tabpanel" aria-labelledby="ht-info"' + (tab === 'info' ? '' : ' hidden') + '>' +
      '<section class="trust-box" aria-label="작심삼공일이 지키는 것">' +
        '<h3>부모가 먼저 확인하는 3가지</h3>' +
        '<div class="trust-row">' + ic('shield', 16) + '<div><b>돈은 앱이 만지지 않아요</b><span>송금은 부모와 아이가 직접 해요.</span></div></div>' +
        '<div class="trust-row">' + ic('key', 16) + '<div><b>초대받은 두 사람만</b><span>링크를 받은 사람만 사진과 기록을 봐요.</span></div></div>' +
        '<div class="trust-row">' + ic('trash', 16) + '<div><b>기록 삭제는 보호자 화면에서</b><span>계약서 탭에서 기록이나 계약 전체를 지우면 서버 삭제도 요청해요.</span></div></div>' +
        /* v3.1 : 앱스토어 '수집하는 정보' 표처럼 — 홈에서 바로 확인 */
        '<details class="data-table"><summary>' + ic('list', 14) + ' 저장하는 정보 · 저장하지 않는 정보</summary>' +
          '<table><thead><tr><th scope="col">저장해요 (계약서·계정)</th><th scope="col">저장하지 않아요</th></tr></thead><tbody>' +
          '<tr><td>부르는 이름(호칭)·약속·금액</td><td>실명·전화번호·주소·연락처</td></tr>' +
          '<tr><td>인증 날짜·사진·한 줄 메모·서명</td><td>위치·광고용 기기 식별자</td></tr>' +
          '<tr><td>보호자 로그인 계정(카카오 회원번호 또는 이메일·닉네임·프로필 사진)</td><td>광고 ID · 외부 광고·분석 도구</td></tr>' +
          '<tr><td>익명 숫자 통계(방문·인증 횟수)</td><td>결제·계좌 정보</td></tr>' +
          '<tr><td>서버 알림 주소(끄면 삭제) · 남용 방지 IP 암호값(1~7일 뒤 삭제)</td><td>푸시 알림 내용 속 사진·메모·열쇠</td></tr>' +
          '</tbody></table>' +
          '<p class="fineprint">계약에는 실명·전화번호를 적지 않아도 돼요. 아이·가족 증인은 가입 없이 링크로 시작하고, 보호자 로그인 계정만 위처럼 처리돼요. 서버: Supabase 서울 리전 · 자세히는 ' + privacyLink() + '</p>' +
        '</details>' +
      '</section>' +
      '<section class="how">' +
        '<h3>이렇게 진행돼요</h3>' +
        '<ol>' +
          '<li><span class="n">01</span><div><b>계약서 30초.</b> 아이와 지킬 것·하루 보상·완주 보너스를 정하고 서명하면 아이에게 보낼 링크가 나와요.</div></li>' +
          '<li><span class="n">02</span><div><b>하루 5초 인증.</b> 사진 한 장 또는 체크 한 번. 30칸이 하나씩 채워져요.</div></li>' +
          '<li><span class="n">03</span><div><b>30일 뒤 정산.</b> 인증일수 × 하루 금액으로 정산표가 나오고, 부모가 보상 도장을 찍어요.</div></li>' +
        '</ol>' +
      '</section>' +
      '<section class="faq" aria-label="자주 묻는 질문">' +
        /* v3.6 : 기본 접힘 — 첫 화면 스크롤을 줄인다 (누르면 전체 FAQ, 각 질문은 그대로 아코디언) */
        /* v3.10.0 : 열림/닫힘 표시(+ · −)를 CSS 가상 요소에서 aria-hidden 장식으로 옮겼다.
           가상 요소의 '+' 는 화면 낭독기 접근성 트리에 '＋＋＋…'로 읽혔다(장식이 이름이 됨). */
        '<details class="faq-acc">' +
        '<summary><span class="faq-tt">' + ic('help', 14) + ' 자주 묻는 질문</span><span class="faq-n">9가지</span>' + faqMark() + '</summary>' +
        '<div class="faq-list">' +
        '<details><summary>돈은 앱이 보내 주나요?' + faqMark() + '</summary><p>아니요. 앱은 기록과 계산만 하고, 송금은 부모와 아이가 직접 해요. 앱은 돈을 보관하지 않아요.</p></details>' +
        '<details><summary>아이가 초대 링크를 잃어버리면?' + faqMark() + '</summary><p>화면 위 ‘내 링크 보관’ 버튼에서 내 화면 링크를 다시 복사해 카카오톡 ‘나에게 보내기’로 두면 돼요. 홈 화면에 추가해 두면 다음부터 한 번에 열려요.</p></details>' +
        '<details><summary>아이폰에서도 알림이 오나요?' + faqMark() + '</summary><p>홈 화면에 추가한 앱(iOS 16.4 이상)에서 와요. ‘캘린더에 알림 넣기’가 가장 확실해요.</p></details>' +
        /* v3.11.8 (키뚜기 P2 ⑦) : 아이폰 답만 있었다 — 안드로이드 홈 화면 앱의 하루 한 번 백그라운드 확인(지원 기기만)을 실제 동작대로 안내 */
        '<details><summary>안드로이드에서도 알림이 오나요?' + faqMark() + '</summary><p>홈 화면에 추가한 앱(크롬·삼성 인터넷 등)에서 기기 알림을 켤 수 있어요. 지원 기기에서는 하루 한 번 백그라운드로 확인해 알려 주고, 그 밖의 기기에서는 ‘캘린더에 알림 넣기’가 가장 확실해요.</p></details>' +
        '<details><summary>사진은 누가 볼 수 있나요?' + faqMark() + '</summary><p>그 계약서의 초대 열쇠를 가진 두 사람만 볼 수 있어요. 인증 사진은 마지막 기록 후 최대 400일 보관되고, 가족 증인 링크가 60일 뒤 닫히는 것과는 다른 기간이에요. 사진 보호·삭제 기능은 현재 점검 중이라 점검 전에는 사진 없이 체크하는 방식을 권해요. 기록을 취소하거나 계약서 탭에서 계약을 삭제하면 서버의 사진 삭제를 요청해요. 서버 응답이 실패하면 사진 사본이 남을 수 있어요.</p></details>' +
        '<details><summary>하루를 놓치면 처음부터 다시 하나요?' + faqMark() + '</summary><p>아니요. 성공 기준을 30일 중 27일·25일·30일에서 고를 수 있어요. 남은 건너뛰기 횟수 안에서 ‘오늘은 건너뛰기’를 쓸 수 있어요. 연속 기록은 그날 끊기지만, 지난 기록과 받은 배지는 그대로 남아요.</p></details>' +
        '<details><summary>학원에서 반 단위로 쓸 수 있나요?' + faqMark() + '</summary><p>네. 선생님이 ?class=반이름 링크를 보내면 학부모가 각자 계약해요. 선생님께는 완주 현황만 보내고, 사진·점수는 모으지 않아요.</p></details>' +
      '<details><summary>냉장고에 QR을 붙여 두고 바로 인증할 수 있나요?' + faqMark() + '</summary><p>네. 이 주소로 QR을 만들어 붙이세요: <b>' + esc(location.origin + location.pathname) + '?last=1&amp;act=check</b> — 열쇠가 없는 주소라 인쇄해도 안전해요. 계약서가 있는 휴대폰으로 찍으면 오늘 인증이 열려요.</p></details>' +
      '<details><summary>회원가입이나 결제가 필요한가요?' + faqMark() + '</summary><p>계약에 실명이나 전화번호를 입력할 필요는 없어요. 무료로 계약서를 만들고 미리 볼 수 있고, 보호자가 공유 링크를 만들 때는 로그인해요. 아이는 받은 링크로 시작해요. 보호자가 로그인할 때는 로그인에 필요한 계정 정보가 처리될 수 있고, 보관 항목은 개인정보처리방침에서 확인할 수 있어요. 결제와 광고는 없어요.</p></details>' +
      '</div>' +
      '</details>' +
      '</section>' +
      rvWallHtml() +   /* v3.9.7 써보신 분의 한 줄 — 칸 맨 아래(회원가입 안내 위) 자리 그대로 */
      '<p class="trust-line">' + ic('shield', 13) + ' 광고·결제 없음 · 보호자만 로그인, 아이는 링크로 시작</p>' +
      '</div>' +
      '<p class="fineprint" style="margin-top:18px">작심삼공일 v' + V30.VERSION + ' · 부모 ↔ 자녀 30일 보상 계약 · ' + privacyLink() + ' · ' + termsLink() +
        /* v3.11.8 (키뚜기 P2 ⑥) : 하위 페이지(/minggi-test/, /chores/)가 30일 완주 카드에만 있었다 — 첫 화면 푸터에도 조용한 링크로 둔다(?ref= 유입 구분 유지) */
        '<br><a class="flink foot-eco" data-eco="home-test" href="minggi-test/?ref=home">밍기적 다이어트 루틴 점검</a> · <a class="flink foot-eco" data-eco="home-chores" href="chores/?ref=home">집안일 맞춤도</a> (무료)' + '</p>' +
      installBar() +
    '</div>';
  }

  /* v3.10.4 : 첫 화면 탭 — 기본은 내 계약서가 있으면 '진행 중인 약속', 없으면 '약속 만들기' */
  var HOME_TABS = [
    { key: 'make', label: '약속 만들기' },
    { key: 'mine', label: '진행 중인 약속' },
    { key: 'info', label: '후기·안내' }
  ];
  function homeTab() {
    var ok = function (k) { return k === 'make' || k === 'mine' || k === 'info'; };
    if (!ok(App.homeTab)) App.homeTab = mineList().length ? 'mine' : 'make';
    return App.homeTab;
  }
  function homeTabsBar(cur) {
    var n = mineList().filter(function (m) { return !m.over; }).length;
    return '<nav class="home-tabs" role="tablist" aria-label="첫 화면 메뉴">' +
      HOME_TABS.map(function (t) {
        var on = t.key === cur;
        return '<button type="button" class="ht' + (on ? ' on' : '') + '" role="tab" id="ht-' + t.key + '" data-act="home-tab" data-tab="' + t.key + '"' +
          ' aria-selected="' + on + '" aria-controls="hp-' + t.key + '" tabindex="' + (on ? '0' : '-1') + '">' + t.label +
          (t.key === 'mine' && n ? '<span class="ht-n" aria-label="진행 중 ' + n + '개">' + n + '</span>' : '') + '</button>';
      }).join('') + '</nav>';
  }
  function mineEmpty() {
    return '<section class="mine-empty">' +
      '<p class="me-t">아직 진행 중인 약속이 없어요</p>' +
      '<p class="me-s">계약서를 만들거나 받은 링크를 열면 여기에 모여요.</p>' +
      '<button class="cta" data-act="home-tab" data-tab="make">약속 만들러 가기 ' + ic('arrow', 17) + '</button>' +
      '</section>';
  }
  /* 다시 그리지 않고 칸만 바꾼다 (스크롤 위치 · 입력 상태 유지) */
  function setHomeTab(k, focus) {
    if (k !== 'make' && k !== 'mine' && k !== 'info') return;
    App.homeTab = k;
    HOME_TABS.forEach(function (t) {
      var b = document.getElementById('ht-' + t.key), p = document.getElementById('hp-' + t.key), on = t.key === k;
      if (b) { b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); b.setAttribute('tabindex', on ? '0' : '-1'); if (on && focus) b.focus(); }
      if (p) p.hidden = !on;
    });
    var bar = document.querySelector('.home-tabs');
    if (bar && bar.getBoundingClientRect().top < 0) bar.scrollIntoView({ block: 'start' });
  }

  /* v3.10.0 : FAQ 열림/닫힘 표시 — 장식이라 접근성 트리에서 숨긴다(aria-hidden). */
  function faqMark() {
    return '<span class="fx" aria-hidden="true"><i class="fx-p">+</i><i class="fx-m">−</i></span>';
  }

  function privacyLink() {
    return '<a class="flink" href="privacy.html" target="_blank" rel="noopener noreferrer">개인정보처리방침</a>';
  }
  function termsLink() {
    return '<a class="flink" href="terms.html" target="_blank" rel="noopener noreferrer">이용약관</a>';
  }
  /* v2.8 : 새 버전이 준비되면 새로고침 안내 (서비스 워커가 조용히 바뀌던 문제) */
  function updateBar() {
    return '<div class="update-bar" role="status">' + ic('spark', 14) +
      '<span>새 버전이 준비됐어요</span>' +
      '<button data-act="reload-app">새로고침</button></div>';
  }

  /* ---------------- 약속 티켓 (미리보기) ---------------- */
  function ticketPreview(cfg, opt) {
    opt = opt || {};
    var p = PRESETS[cfg.preset] || PRESETS.parent;
    var goal = (cfg.goal || '').trim();
    var names = cfg.names || {};
    var tk = !(Number(cfg.perDay) > 0);
    var mini = '';
    for (var i = 1; i <= 30; i++) mini += '<i class="' + (i <= (cfg.passDays || 27) ? 'a' : '') + '"></i>';
    var serial = opt.serial || 'NO. 0301-' + pad(Math.min(30, 13));
    return '<div class="ticket-preview' + (tk ? ' is-ticket' : '') + '" id="ticketPreview">' +
      '<div class="tp-top"><span class="tp-tag">' + (isR() ? 'JAKSIM 301 · CONTRACT' : '30-DAY CONTRACT') + '</span><span class="tp-serial">' + serial + '</span></div>' +
      '<div class="tp-title" id="tpTitle">' + (goal ? esc(goal) : '<span style="color:var(--ink-3)">무엇을 할까요?</span>') + '</div>' +
      '<div class="tp-meta">' +
        '<span>' + (cfg.adult ? '30일 계약' : p.name) + '</span>' +
        '<span id="tpPerDay">' + (tk ? '매일 +1칸' : '매일 ' + won(cfg.perDay) + '원') + '</span>' +
        '<span id="tpPass">30일 중 ' + cfg.passDays + '일</span>' +
      '</div>' +
      (tk ? '<div class="tp-bonus" id="tpTicket">🔓 보상 티켓 · ' + esc(String(cfg.ticket || '').trim() || '보상 이름을 적어 주세요') + '</div>' : '') +
      '<div class="tp-bonus" id="tpBonus"' + (cfg.bonus ? '' : ' hidden') + '>완주 보너스 · ' + esc(cfg.bonus || '') + '</div>' +
      '<div class="tp-mini">' + mini + '</div>' +
      '<div class="tp-bottom">' +
        '<div class="tp-names"><span class="tp-role">도전자</span> <b id="tpChallenger"' + (String(names.challenger || '').trim() ? '' : ' class="tp-ph"') + '>' + esc(String(names.challenger || '').trim() || '이름') + '</b><br><span class="tp-role">응원자</span> <b id="tpSponsor"' + (String(names.sponsor || '').trim() ? '' : ' class="tp-ph"') + '>' + esc(String(names.sponsor || '').trim() || '이름') + '</b></div>' +
        '<div class="tp-amount"><b id="tpAmount">' + (tk ? '보상 1개' : won(maxPay(cfg))) + '</b><span>' + (tk ? '성공 기준 ' + cfg.passDays + '일' : '30일 최대') + '</span></div>' +
      '</div>' +
    '</div>';
  }

  /* ---------------- 만들기 ---------------- */
  function newDraft(key, theme) {
    var p = PRESETS[key] || PRESETS.parent;
    var hour = kstHour();
    return {
      /* v3.11.3 : 사진 인증 보호·삭제 기능 점검 중 — 새 계약서 기본은 체크형. 사진은 사용자가 주의 안내를 보고 직접 고를 때만 쓴다 */
      preset: key, goal: p.examples[0], perDay: 5000, verify: 'check', passDays: 27,
      custom: false, theme: theme || App.theme, bonus: '',
      tiers: false, match: 0, pledge: '',
      creator: 'sponsor', consent: false,
      /* v3.9a P0-2 : 새 계약은 카메라 인증이 기본 (기존 방은 cfg.allowAlbum 미정의 = 허용 그대로) */
      allowAlbum: false, letter: '',
      /* v3.6 : 하루 0원 보상 티켓 · 성인·역방향 계약 문구 · v3.9a : 둘의 내기(pair) */
      ticket: '', adult: false, pair: false,
      round: 1, prevRounds: [],
      /* 밤 11시에 시작하면 1일차가 10분짜리가 된다 — 21시 이후엔 내일부터 */
      startTomorrow: hour >= 21 || hour < 5,
      /* v3.9.6 : 이름은 비워 두고 placeholder 로 예시만 (놓치면 엉뚱한 이름으로 만들어지던 문제) */
      names: { challenger: '', sponsor: '' }
    };
  }

  /* 약속 예시 : 시즌 팩 + 이 연령의 추천 팩 (금액·성공 기준도 같이 제안) */
  function exampleItems() {
    var out = [], seen = {};
    var push = function (o) { if (o && o.goal && !seen[o.goal]) { seen[o.goal] = 1; out.push(o); } };
    var age = App.packAge || 'elem';
    if (!adultAge(age)) (missionsNow() || []).forEach(push);
    /* v3.6 : 성인 팩의 사용자 지정 예시(역방향·보상 티켓)는 앞에 먼저 */
    PACK_ITEMS.forEach(function (it) { if (it.hot && it.ages.indexOf(age) >= 0) push({ goal: it.goal, icon: it.icon, sub: it.sub, perDay: it.ticket ? 0 : it.perDay, passDays: it.passDays, ticket: it.ticket, cn: it.cn, sn: it.sn, adult: 1 }); });
    packItems('study', age).forEach(push);
    packItems('life', age).forEach(push);
    packItems('health', age).forEach(push);
    return out.slice(0, 6);
  }

  /* v3.9.6 : '하루 금액 × 30일 + 완주 보너스 = 최대 ○○원'을 한 줄로 보여 준다.
     완주 보너스가 '자전거' 같은 물건이면 금액에 더하지 않고 이름만 보여 준다. */
  function bonusMoney(txt) {
    var s = String(txt || '').replace(/[,\s]/g, '');
    var m = s.match(/(\d+(?:\.\d+)?)(만)?원/);
    if (!m) return 0;
    return Math.round(parseFloat(m[1]) * (m[2] ? 10000 : 1));
  }
  function rewardMax(d) {
    var per = Number(d.perDay) || 0;
    var base = per * 30;
    var extra = Math.round(base * ((d.tiers ? 20 : 0) + (Number(d.match) || 0)) / 100 / 10) * 10;
    var bm = bonusMoney(d.bonus);
    return { base: base, extra: extra, bonus: bm, total: base + extra + bm };
  }
  function maxLineHtml(d) {
    var m = rewardMax(d);
    if (!m.base) return '';
    var s = '하루 <b>' + won(Number(d.perDay) || 0) + '원</b> × 30일 + 완주 보너스 ' +
      (d.bonus ? (m.bonus ? '<b>' + won(m.bonus) + '원</b>' : '「' + esc(d.bonus) + '」') : '<b>0원</b>');
    if (m.extra) s += ' + 달성 보너스 <b>' + won(m.extra) + '원</b>';
    return s + ' = 최대 <b class="mx">' + won(m.total) + '원</b>';
  }

  /* v2.5 : 처음 계약 추천 조합 — 측정치가 아니라 우리가 권하는 기본값임을 문구에 밝힌다 */
  function recommendBox(d) {
    /* 보상 티켓(하루 0원)에는 금액 추천이 맞지 않아 숨긴다 · 추천 팩(3천원)과 말이 어긋나지 않게 범위로 */
    if (!(Number(d.perDay) > 0)) return '';
    var diff = (Number(d.perDay) < 3000 || Number(d.perDay) > 5000 || Number(d.passDays) !== 27);
    if (!diff) return '';   /* v3.10.1 : 이미 추천값이면 상자를 숨긴다 (폼 길이 줄이기) */
    return '<div class="rec-box">' +
      '<p class="rec-t">' + ic('spark', 14) + ' 처음이면 이렇게 권해요</p>' +
      '<p class="rec-d">하루 <b>3천~5천원</b> · 30일 중 <b>27일</b><br>감기·시험 같은 날 3번은 건너뛰어도 성공</p>' +
      (diff ? '<button class="linkbtn" data-act="rec-fill">추천값으로 맞추기</button>' : '') +
    '</div>';
  }

  /* v3.11.6 (P1 ①) : 단계 제목 옆 요약(sum1·sum2·sum3)을 한곳에서 계산한다.
     renderCreate(첫 그림)와 patchPreview(입력 중 즉시 갱신)가 같은 함수를 읽어, 미리보기와 요약이 어긋나지 않는다. */
  function stepSubs(d) {
    var ticket = !!d.ticket || Number(d.perDay) === 0;
    var gTrim = String(d.goal || '').trim();
    var s1 = gTrim ? esc(gTrim.length > 9 ? gTrim.slice(0, 9) + '…' : gTrim) + ' · ' + (d.verify === 'check' ? '체크' : '사진') + ' · ' + d.passDays + '일' : '무엇을, 어떻게';
    var s2 = ticket ? (d.ticket ? esc(d.ticket) : '보상 티켓 1장') : '하루 ' + won(Number(d.perDay) || 0) + '원' + (d.bonus ? ' + 보너스' : '');
    var nmCv = String((d.names && d.names.challenger) || '').trim(), nmSv = String((d.names && d.names.sponsor) || '').trim();
    var s3 = nmCv && nmSv ? esc(nmCv) + ' · ' + esc(nmSv) : '실명 대신 호칭도 좋아요';
    return [s1, s2, s3];
  }

  function renderCreate() {
    var d = App.draft;
    var p = PRESETS[d.preset] || PRESETS.parent;

    var amounts = AMOUNTS.map(function (a) {
      var on = !d.custom && d.perDay === a.v;
      return '<button class="chip ' + (on ? 'on' : '') + '" data-act="amount" data-amt="' + a.v + '" aria-pressed="' + on + '">' +
        a.label + '<small>' + a.sub + '</small></button>';
    }).join('') +
      '<button class="chip ' + (d.custom ? 'on' : '') + '" data-act="amount" data-amt="custom" aria-pressed="' + !!d.custom + '">직접 입력<small>원하는 만큼</small></button>';

    var passes = PASS_OPTS.map(function (o) {
      var on = d.passDays === o.v;
      return '<button class="chip ' + (on ? 'on' : '') + '" data-act="pass" data-pass="' + o.v + '" aria-pressed="' + on + '">' +
        o.label + '<small>' + o.sub + '</small></button>';
    }).join('');

    /* v3.7 (5차 검토) : 이미 입력칸에 있는 약속은 칩에서 뺀다 — 같은 말이 두 번 보이던 것 */
    var exChips = exampleItems().filter(function (m) { return m.goal !== String(d.goal || '').trim(); }).map(function (m) {
      return '<button class="chip" data-act="example" data-ex="' + esc(m.goal) + '"' +
        (m.ticket ? ' data-tk="' + esc(m.ticket) + '"' : (m.perDay ? ' data-amt="' + m.perDay + '"' : '')) +
        (m.passDays ? ' data-pass="' + m.passDays + '"' : '') +
        (m.cn ? ' data-cn="' + esc(m.cn) + '" data-sn="' + esc(m.sn) + '"' : '') + '>' +
        ic(m.icon || 'book', 14) + ' ' + esc(m.goal) + '</button>';
    }).join('');

    var bonusChips = REWARD_BONUS.map(function (b) {
      var on = d.bonus === b;
      return '<button class="chip ' + (on ? 'on' : '') + '" data-act="bonus" data-bonus="' + esc(b) + '" aria-pressed="' + on + '">' + esc(b) + '</button>';
    }).join('');
    var bonusCustom = d.bonus && REWARD_BONUS.indexOf(d.bonus) < 0 ? d.bonus : '';

    var parentFirst = d.creator !== 'challenger';
    /* v3.6 : 성인·역방향 계약이면 '아이/부모' 대신 '도전자/응원자'로 말한다 */
    var adult = !!d.adult;
    var nmC = String(d.names.challenger || '').trim() === '';
    var nmS = String(d.names.sponsor || '').trim() === '';
    var nh = nameHints(d);
    var ticket = !!d.ticket || Number(d.perDay) === 0;
    /* v3.10.1 : 단계 제목 옆에 지금 고른 내용을 요약 — 접어 둔 항목이 있어도 한눈에
       v3.11.6 : 값은 stepSubs(d) 한곳에서만 계산하고, patchPreview 가 같은 계산으로 바로 갱신한다 */
    var subs = stepSubs(d);
    var sum1 = subs[0], sum2 = subs[1], sum3 = subs[2];
    var detOpen = function (k, force) { return (force || (App.det && App.det[k])) ? ' open' : ''; };
    /* v3.11.7 (UX 3단계 축약) : ① 약속 정하기 → ② 보상·기간 확인 → ③ 미리보기·시작.
       '다음'을 누르면 지난 단계는 요약 한 줄(.folded)로 접히고, '바꾸기'로 다시 연다.
       기본(App.cstep=1)은 세 단계 모두 펼쳐 둔다 — 기존 화면·검사 흐름과 같게. */
    var curStep = clamp(Number(App.cstep) || 1, 1, 3);
    var cStepFold = function (n) { return n < curStep; };
    var stepHead = function (n, t, sub) {
      var folded = cStepFold(n);
      return '<div class="step-h" data-step-head="' + n + '"><span class="step-n">' + n + '</span><h3>' + t + '</h3>' +
        (sub ? '<span class="step-sub" data-step-sub="' + n + '">' + sub + '</span>' : '') +
        (folded ? '<button type="button" class="cstep-edit" data-act="step-edit" data-step="' + n + '">바꾸기</button>' : '') + '</div>';
    };
    var cstepOpen = function (n, t, sub) {
      return '<section class="cstep' + (cStepFold(n) ? ' folded' : '') + '" data-cstep="' + n + '">' + stepHead(n, t, sub) + '<div class="cstep-body">';
    };
    var cstepClose = function (n, nextLabel) {
      return (n < 3 && nextLabel && !cStepFold(n) ? '<button type="button" class="gbtn cstep-next" data-act="step-next" data-step="' + (n + 1) + '"><span>' + nextLabel + '</span>' + ic('arrow', 15) + '</button>' : '') +
        '</div></section>';
    };

    return '<div class="app create fade-up">' +
      '<header class="topbar">' +
        '<button class="icon-btn" data-act="home" aria-label="닫기">' + ic('back', 18) + '</button>' +
        '<div class="brand" style="margin-left:2px"><span class="brand-name">새 계약서</span></div>' +
        '<div class="spacer"></div>' +
      '</header>' +
      '<div class="create-head">' +
        '<h2>' + (d.pair ? '둘의 30일 내기' : (adult ? '30일 보상 계약' : '부모·자녀 30일 보상 계약')) + '</h2>' +
        '<p>' + (d.pair ? '한 사람이 매일 인증하고, 30일 뒤 결과를 한 장으로 남겨요.' : (adult ? '한 사람이 인증하면, 다른 사람이 보상해요.' : '아이가 매일 인증하면 부모가 보상해요.')) + '</p>' +
        (d.round > 1 ? '<p class="round-note">' + ic('medal', 14) + ' 지난 30일을 이어받은 <b>' + d.round + '회차</b> 계약이에요' + (d.prevRounds && d.prevRounds.length ? ' · 지난번 ' + (Number(d.prevRounds[d.prevRounds.length - 1].done) || 0) + '일 ' + (Number(d.prevRounds[d.prevRounds.length - 1].done) >= Number(d.prevRounds[d.prevRounds.length - 1].passDays || 27) ? '성공' : '미달') : '') + '</p>' : '') +
      '</div>' +
      classBanner() +
      /* v3.11.4 : 펼친 화면(≥900px)에서만 미리보기 카드를 폼 옆에 나란히 — 모바일은 지금 순서 그대로(단일 열) */
      '<div class="create-grid">' +
      '<div class="create-form">' +
      (App.draftResumed ? '<div class="draft-note" role="status">' + ic('clock', 14) + '<span>작성하던 계약서를 이어 왔어요</span><button type="button" class="cstep-edit" data-act="draft-reset">처음부터</button></div>' : '') +

      /* ---- 1. 약속 정하기 ---- */
      cstepOpen(1, '약속 정하기', sum1) +
      '<div class="field">' +
        '<label>지금 누가 쓰고 있나요?</label>' +
        '<div class="seg">' +
          '<button class="' + (parentFirst ? 'on' : '') + '" data-act="creator" data-who="sponsor" aria-pressed="' + parentFirst + '">' + ic('heart', 15) + ' ' + (adult ? '응원자예요' : '부모예요') + '</button>' +
          '<button class="' + (!parentFirst ? 'on' : '') + '" data-act="creator" data-who="challenger" aria-pressed="' + (!parentFirst) + '">' + ic('flame', 15) + ' ' + (adult ? '도전자예요' : '아이예요') + '</button>' +
        '</div>' +
        '<p class="hint">' + (parentFirst ? '다 만들면 ' + (adult ? '상대' : '아이') + '에게 보낼 링크가 나와요.' : '다 만들면 ' + (adult ? '상대' : '부모님') + '께 보낼 링크가 나와요.') + '</p>' +
      '</div>' +

      '<div class="field">' +
        '<label for="goalInput">' + (d.creator === 'challenger' ? '내가 지킬 약속' : (adult ? '도전자와 지킬 약속' : '아이와 지킬 약속')) + ' <span class="counter" id="goalCount">' + d.goal.length + '/20</span></label>' +
        '<input class="input' + (App.formErr && App.formErr.goal ? ' bad' : '') + '" id="goalInput" maxlength="20" value="' + esc(d.goal) + '" placeholder="예: 매일 책 20분 읽기" aria-describedby="goalHint' + (App.formErr && App.formErr.goal ? ' errGoal' : '') + '">' +
        /* v3.11.8 (키뚜기 P2) : 20자 제한 옆에 짧은 안내 한 줄 */
        '<p class="hint goal-hint" id="goalHint">짧게 쓰면 카드에 크게 보여요 (20자까지)</p>' +
        (App.formErr && App.formErr.goal ? '<p class="field-err" id="errGoal" role="alert">' + ic('help', 12) + ' ' + esc(App.formErr.goal) + '</p>' : '') +
        '<div class="chips" style="margin-top:0">' + exChips + '</div>' +
      '</div>' +

      '<div class="field">' +
        '<label>매일 무엇으로 인증할까요?</label>' +
        '<div class="seg">' +
          '<button class="' + (d.verify === 'photo' ? 'on' : '') + '" data-act="verify" data-verify="photo" aria-pressed="' + (d.verify === 'photo') + '">' + ic('camera', 15) + ' 사진 1장</button>' +
          '<button class="' + (d.verify === 'check' ? 'on' : '') + '" data-act="verify" data-verify="check" aria-pressed="' + (d.verify === 'check') + '">' + ic('check', 15) + ' 체크 1번</button>' +
        '</div>' +
        '<p class="hint">' + (d.verify === 'photo' ? '사진 한 장으로 인증해요. 현재 사진 인증은 보호·삭제 기능을 점검 중이라, 사진 없이 체크하는 방식을 권해요.' : '버튼 한 번으로 인증해요. 사진은 남기지 않아요.') + '</p>' +
        /* v3.11.3 : 사진을 골랐을 때는 주의를 한눈에 보이게 — 점검 중 · 사진 없이 체크 방식 권장 */
        (d.verify === 'photo'
          ? '<p class="warn-note">' + ic('shield', 14) + ' 점검 중 · 사진 없이 체크 방식을 권장해요. 사진 인증은 보호·삭제 기능을 확인하는 중이에요. 사진은 마지막 기록 뒤 최대 400일 보관되고, 기록 취소·방 삭제 때 서버 사진 삭제를 요청해요.</p>'
          : '') +
        (d.verify === 'photo'
          ? '<details class="opt-det" data-det="album"' + detOpen('album', d.allowAlbum) + '><summary>' + ic('plus', 13) + ' 사진 옵션 <span class="counter">' + (d.allowAlbum ? '앨범 허용' : '카메라만') + '</span></summary>' +
            '<div class="consent-row tiny ' + (d.allowAlbum ? 'on' : '') + '" data-act="allow-album" role="checkbox" tabindex="0" aria-checked="' + (d.allowAlbum ? 'true' : 'false') + '">' +
              '<span class="cbox">' + (d.allowAlbum ? ic('check', 14) : '') + '</span>' +
              '<span><b>앨범에서 고르는 것도 허용</b><em>카메라로 찍으면 날짜가 사진에 새겨져요. 앨범 사진은 ‘확인 필요’로 표시돼요.</em></span>' +
            '</div>' +
            '<p class="hint">인증 사진은 마지막 기록 후 최대 400일 보관돼요. 가족 증인 링크의 60일 유효기간과는 달라요.</p></details>'
          : '') +
      '</div>' +

      cstepClose(1, '다음 · 보상·기간 확인') +

      /* ---- 2. 보상·기간 ---- */
      cstepOpen(2, '보상·기간 확인', sum2) +
      '<div class="field">' +
        '<label>' + (ticket ? '보상 티켓' : '하루 보상 금액') + '</label>' +
        '<button class="toggle-line" data-act="ticket-toggle" aria-pressed="' + ticket + '">' +
          '<span class="tl-box">' + (ticket ? ic('check', 13) : '') + '</span>' +
          '<span><b>돈 대신 보상 티켓</b><em>' + (adult ? '예: 오디션 지원권' : '예: 놀이공원 하루') + ' · 성공하면 한 번에</em></span></button>' +
        (ticket
          ? '<input class="input" id="ticketInput" maxlength="20" value="' + esc(d.ticket || '') + '" placeholder="' + (adult ? '예: 오디션 지원권' : '예: 놀이공원 하루') + '" aria-label="보상 티켓 이름" autocomplete="off">' +
            '<div class="amount-line">매일 <b>+1칸</b> · ' + d.passDays + '일을 채우면 <b>🔓 보상 열림</b></div>'
          : '<div class="chips amt-grid">' + amounts + '</div>' +
            (d.custom ? '<input class="input" id="customAmt" type="number" inputmode="numeric" step="1" min="1000" max="100000" value="' + (d.perDay || '') + '" placeholder="예: 3000" aria-label="하루 금액 직접 입력" aria-describedby="errAmt" autocomplete="off">' +
              '<p class="hint">1,000원 이상 100,000원 이하, 원 단위까지 정할 수 있어요.</p>' : '') +
            '<div class="amount-line" id="amountLine">' + maxLineHtml(d) + '</div>' +
            '<p class="hint">하루 보상은 가족이 직접 정해요. 추천 금액은 예시예요.</p>') +
        (App.formErr && App.formErr.amt ? '<p class="field-err" id="errAmt" role="alert">' + ic('help', 12) + ' ' + esc(App.formErr.amt) + '</p>' : '') +
      '</div>' +


      '<div class="field">' +
        '<label>시작일</label>' +
        '<div class="seg">' +
          '<button class="' + (!d.startTomorrow ? 'on' : '') + '" data-act="startday" data-start="0" aria-pressed="' + (!d.startTomorrow) + '">오늘부터</button>' +
          '<button class="' + (d.startTomorrow ? 'on' : '') + '" data-act="startday" data-start="1" aria-pressed="' + d.startTomorrow + '">내일부터</button>' +
        '</div>' +
        '<p class="hint">' + (d.startTomorrow
          ? (kstHour() < 5 ? '지금은 새벽이라 내일부터 1일차예요.' : '내일이 1일차예요.')   /* v3.9.4 P2 : 규칙만 있고 설명이 없었다 */
          : (kstHour() >= 21 ? '밤늦게는 내일부터를 추천해요.' : '오늘이 1일차예요.')) + '</p>' +
      '</div>' +

      /* v3.10.1 : 성공 기준은 기본값 한 줄 + '바꾸기' (펼치면 기존 칩 그대로) */
      '<details class="field pass-det" data-det="pass"' + detOpen('pass') + '>' +
        '<summary><span class="pd-l">성공 기준</span><span class="pd-v"><b>30일 중 ' + d.passDays + '일</b>' + (d.passDays < 30 ? ' · ' + (30 - d.passDays) + '번 건너뛰어도 성공' : ' · 하루도 빠짐없이') + '</span><span class="pd-b">바꾸기</span></summary>' +
        '<div class="chips">' + passes + '</div>' +
      '</details>' +
      recommendBox(d) +
      '<details class="field opt-det" data-det="bonus"' + detOpen('bonus', d.bonus) + '>' +
        '<summary>' + ic('plus', 13) + ' 완주 보너스 <span class="counter">' + (d.bonus ? esc(d.bonus) : '선택') + '</span></summary>' +
        '<div class="chips">' + bonusChips + '</div>' +
        '<input class="input" id="bonusInput" maxlength="14" value="' + esc(bonusCustom) + '" placeholder="직접 입력 · 예: 자전거, 30분 게임" aria-label="완주 보너스 직접 입력">' +
        '<p class="hint">성공하면 한 번 더 주는 보상이에요.</p>' +
      '</details>' +
      /* v3.3 : 더 정하기 (선택) — 챌린저스 달성률 구간 · BusyKid 저축 매칭 · '부모가 지는 계약' */
      '<details class="field more-terms"' + (d.tiers || d.match || d.pledge ? ' open' : '') + '><summary>' + ic('plus', 14) + ' 더 정하기 <span class="counter">선택</span></summary>' +
        (ticket ? '' : '<button class="toggle-line" data-act="tiers-toggle" aria-pressed="' + !!d.tiers + '">' +
          '<span class="tl-box">' + (d.tiers ? ic('check', 13) : '') + '</span>' +
          '<span><b>달성률 보너스</b><em>27일 이상이면 모은 돈의 10%, 30일 모두면 20%를 더해요(둘 중 하나)</em></span></button>' +
        '<label class="sub-label">저축 매칭 <span class="counter">모은 돈에 ' + (adult ? '응원자가' : '부모가') + ' 더 얹기</span></label>' +
        '<div class="chips">' + [0, 10, 20, 50].map(function (m) {
          var on = (Number(d.match) || 0) === m;
          return '<button class="chip ' + (on ? 'on' : '') + '" data-act="match" data-match="' + m + '" aria-pressed="' + on + '">' + (m ? m + '%' : '안 함') + '</button>';
        }).join('') + '</div>') +
        '<label class="sub-label" for="pledgeInput">' + (adult ? '응원자도' : '부모도') + ' 30일 지킬 약속 <span class="counter">24자</span></label>' +
        '<input class="input" id="pledgeInput" maxlength="24" value="' + esc(d.pledge || '') + '" placeholder="예: 밤 9시 이후 휴대폰 안 보기">' +
        '<p class="hint">' + (adult ? '한 사람만' : '아이만') + ' 하는 계약이 아니라는 걸 보여 줘요. 계약서와 오늘 화면에 함께 적혀요.</p>' +
      '</details>' +
      cstepClose(2, '다음 · 미리보기·시작') +

      /* ---- 3. 미리보기·시작 ---- */
      cstepOpen(3, '미리보기·시작', sum3) +
      '<div class="field' + (App.formErr && App.formErr.names ? ' err' : '') + '" id="nameFieldWrap">' +
        '<div class="name-grid">' +
          '<div class="name-cell"><label class="name-role" for="nameChallenger">' + (adult ? '도전자' : '도전자 · 아이') + '</label>' +
            '<input class="input' + (App.formErr && App.formErr.names && nmC ? ' bad' : '') + '" id="nameChallenger" maxlength="8" value="' + esc(d.names.challenger) + '" placeholder="' + nh.challenger + '" autocomplete="off" aria-label="도전자 이름"' + (App.formErr && App.formErr.names && nmC ? ' aria-describedby="errNames"' : '') + '></div>' +
          '<div class="name-cell"><label class="name-role" for="nameSponsor">' + (adult ? '응원자' : '응원자 · 부모') + '</label>' +
            '<input class="input' + (App.formErr && App.formErr.names && nmS ? ' bad' : '') + '" id="nameSponsor" maxlength="8" value="' + esc(d.names.sponsor) + '" placeholder="' + nh.sponsor + '" autocomplete="off" aria-label="응원자 이름"' + (App.formErr && App.formErr.names && nmS ? ' aria-describedby="errNames"' : '') + '></div>' +
        '</div>' +
        (App.formErr && App.formErr.names ? '<p class="field-err" id="errNames" role="alert">' + ic('help', 12) + ' ' + esc(App.formErr.names) + '</p>' : '') +
      '</div>' +

      '<details class="field opt-det" data-det="theme"' + detOpen('theme') + '>' +
        '<summary>' + ic('plus', 13) + ' 화면 스타일 <span class="counter">' + (App.theme === 'receipt' ? '영수증' : '포토캘린더') + ' · 나중에 바꿔도 돼요</span></summary>' +
        '<div class="theme-pick">' +
          '<button class="' + (App.theme === 'photo' ? 'on' : '') + '" data-act="pick-theme" data-theme="photo" aria-pressed="' + (App.theme === 'photo') + '">' +
            '<span class="sw p">' + ic('camera', 15) + '</span><span><b>포토캘린더</b><em>사진으로 채우는 보드</em></span></button>' +
          '<button class="' + (App.theme === 'receipt' ? 'on' : '') + '" data-act="pick-theme" data-theme="receipt" aria-pressed="' + (App.theme === 'receipt') + '">' +
            '<span class="sw r">' + ic('receipt', 15) + '</span><span><b>영수증</b><em>도장으로 채우는 종이</em></span></button>' +
        '</div>' +
        '<p class="hint theme-pick-note">화면 스타일만 바뀌어요 · 인증 방법은 위에서 ‘체크 1번 / 사진 1장’으로 따로 골라요</p>' +
      '</details>' +

      /* V32-129 : 30일 뒤 편지 (선택) */
      (d.creator === 'challenger'
        ? '<div class="field' + (App.formErr && App.formErr.letter ? ' err' : '') + '" id="letterFieldWrap">' +
            '<label for="letterInput">30일 뒤 나에게 편지 <span class="counter">선택 · 쓰면 ' + LETTER_MIN + '자 이상</span></label>' +
            letterField('letterInput', d.letter || '') +
            (App.formErr && App.formErr.letter ? '<p class="field-err err-msg lf-err" role="alert">' + ic('pen', 13) + ' ' + App.formErr.letter + '</p>' : '') +
            '<p class="hint">30일이 끝나는 날 화면에서 열려요. 그 전에는 앱 화면에 보여 주지 않아요.</p>' +
          '</div>'
        /* v3.9.3 (킬러 테스트 P1) : 편지는 두 사람 모두 선택 — 아이 서명 화면과 같은 규칙으로 안내 */
        : '<div class="field"><p class="hint">' + ic('pen', 13) + ' <b>30일 뒤 나에게 편지</b>는 선택이에요. ' + (adult ? '도전자가' : '아이가') + ' 원하면 계약서 탭에서 ' + LETTER_MIN + '자 넘게 써서 잠가 두고, 30일이 끝나는 날 열려요.</p></div>') +
      authCreateNotice() +
      cstepClose(3) +

      '</div>' +   /* /create-form */
      /* v3.10.1 : 미리보기는 서명 바로 위 — 약속·금액·성공 기준을 한 장으로 보고 서명한다
         v3.11.4 : 펼친 화면에서는 이 미리보기 카드만 폼 옆에 붙는다(폼 순서는 그대로 선형) */
      '<aside class="create-side" aria-label="계약서 미리보기">' +
      '<div class="pre-sign"><p class="pre-sign-t">' + ic('check', 13) + ' 서명 전에 한 장으로 확인해요</p>' +
        ticketPreview(d, { serial: 'DRAFT' }) +
        '<details class="opt-det j-det" data-det="journey"' + detOpen('journey') + '><summary>' + ic('plus', 13) + ' 30일은 이렇게 흘러가요 <span class="counter">7 · 15 · 27일차</span></summary>' + journeyCard(d) + '</details>' +
      '</div>' +
      '</aside>' +
      '<div class="create-sign">' +
      '<div class="field">' +
        '<label>서명 <span class="counter">손가락으로</span></label>' +
        '<div class="sign-box" id="signBox"><canvas id="sig" role="img" aria-label="서명란 — 손가락으로 서명해 주세요"></canvas><div class="ph">여기에 서명</div></div>' +
        '<div class="sign-tools"><span class="hint">내 서명이 계약서에 그대로 들어가요.</span>' +
          '<button class="linkbtn" data-act="sigclear">지우기</button></div>' +
      '</div>' +

      /* 안심핑#2·#3 : 아이가 만들 때도 서버에 올리기 전에 보호자 확인 (개인정보보호법 22조의2) + 3줄 요약 */
      '<button class="consent-row ' + (d.consent ? 'on' : '') + '" data-act="consent-toggle" role="checkbox" aria-checked="' + (d.consent ? 'true' : 'false') + '">' +
        '<span class="cbox">' + (d.consent ? ic('check', 14) : '') + '</span>' +
        '<span><b>' + (adult ? '함께 기록하는 데 동의해요' : (parentFirst ? '보호자로서 동의해요' : '보호자가 직접 체크해요')) + '</b><em>' +
          (adult ? '서로의 이름·' + (d.verify === 'photo' ? '인증 사진' : '인증 기록') + '·메모를 이 계약에 기록하는 데 동의합니다.'
            : parentFirst ? (d.verify === 'photo'
              ? '아이의 이름·인증 사진·메모를 이 계약에 기록하는 데 동의합니다. 사진에는 얼굴·이름·학교·연락처가 찍히지 않게 해 주세요. 만 14세 미만 아이는 보호자 동의가 꼭 필요해요.'
              : '사진 없이 버튼으로 인증해요. 아이의 이름·약속·인증 기록과 메모를 이 계약에 기록하는 데 동의합니다. 만 14세 미만 아이는 보호자 동의가 꼭 필요해요.')
            : (d.verify === 'photo'
              ? '휴대폰을 보호자에게 건네 주세요. 아이의 이름·약속·인증 사진·편지를 저장하는 데 보호자로서 동의합니다. 사진에는 얼굴·이름·학교·연락처가 찍히지 않게 해 주세요.'
              : '휴대폰을 보호자에게 건네 주세요. 사진 없이 버튼으로 인증하며, 아이의 이름·약속·인증 기록·편지를 저장하는 데 보호자로서 동의합니다.')) + '</em></span>' +
      '</button>' +
      '<ul class="consent-sum"><li>목적: 30일 약속 기록을 두 사람이 함께 보기</li><li>보관: 마지막 기록 뒤 최대 400일 · 기록 취소·방 삭제 때 서버 삭제를 요청해요(서버 응답이 실패하면 남을 수 있어요)</li>' +
        (d.verify === 'photo' ? '<li>사진 보관: 마지막 기록 뒤 최대 400일 (가족 증인 링크 60일과 달라요) · 사진 인증은 보호·삭제 기능을 점검 중이에요</li>' : '') +
        '<li>거부해도 돼요. 다만 계약은 만들 수 없어요</li></ul>' +
      (App.formErr && App.formErr.consent ? '<p class="field-err" id="errConsent" role="alert">' + ic('help', 12) + ' ' + esc(App.formErr.consent) + '</p>' : '') +
      ((parentFirst || adult || d.verify !== 'photo') ? '' : '<p class="hint consent-wait">' + ic('shield', 14) + ' 사진 인증은 부모님이 링크를 열고 한 번 더 동의하면 열려요.</p>') +

      '<div class="create-actions">' +
        '<button class="cta" data-act="create">' + (App.creating ? '계약서 저장 중…' : '서명하고 계약서 만들기') + '</button>' +
        '<button class="ghost nosig-link" data-act="create-nosig">서명 없이 만들기</button>' +
      '</div>' +
      '<p class="fineprint nosig-note">서명 없이 만들면 두 사람 모두 첫 인증·첫 확인 도장 때 서명해요. 그 전에는 인증·적립이 쌓이지 않아요.</p>' +
      '<p class="fineprint">앱은 돈을 보관하거나 송금하지 않아요<br>' + privacyLink() + '</p>' +
      '</div>' +   /* /create-sign */
      '</div>' +   /* /create-grid */
    '</div>';
  }

  function renderCreated() {
    var cr = App.created;
    if (!cr) return renderHome();
    var cfg = cr.cfg;
    var other = otherRole(cr.own || 'challenger');
    var otherName = nameOf2(cfg, other);
    var link = inviteLink(cr.id, other, cfg.theme || App.theme, cr.tokens);
    var needLogin = !cr.ok && !Auth.isLoggedIn();
    return '<div class="app create fade-up">' +
      '<header class="topbar">' + brand() + '<div class="spacer"></div>' +
        '<button class="tiny-link" data-act="home">홈</button>' +
      '</header>' +
      '<div class="done-hero">' +
        '<div class="mark">' + ic('check', 26) + '</div>' +
        '<h2>' + (needLogin ? '계약서 완성 — 로그인하고 서버에 올려요' : !cr.ok ? '거의 다 됐어요' : cr.unsigned ? '계약서를 만들었어요 · 아직 서명 전' : '계약서가 완성됐어요') + '</h2>' +
        '<p>' + (needLogin ? '지금 쓴 계약서는 이 기기에만 있어요. 카카오(또는 이메일)로 로그인하면 내 계정에 올리고 보낼 링크가 나와요.'
          : !cr.ok ? '서버에 아직 못 올렸어요. 인터넷을 확인하고 다시 저장해 주세요. 계약서는 이 기기에 있어요.'
          : cr.unsigned ? '서명은 두 사람이 첫 인증·첫 확인 도장 바로 전에 해요. 그때까지는 기록이 쌓이지 않아요.'
          : esc(otherName) + '에게 링크를 보내면 시작이에요.') + '</p>' +
      '</div>' +
      ticketPreview(cfg, { serial: 'NO. 0301-NEW' }) +
      (needLogin
        ? '<div class="contract-actions">' +
            '<button class="cta" data-act="auth-open" data-method="kakao">로그인하고 서버에 올리기</button>' +
            '<button class="ghost" data-act="enter-room">이 기기에서 먼저 보기</button>' +
          '</div>' +
          '<p class="fineprint">카카오(기본) 또는 이메일로 로그인해요. 로그인하면 이 계약서가 내 계정에 연결돼 폰을 바꿔도 다시 열 수 있어요.</p>'
        : !cr.ok
        ? '<div class="contract-actions">' +
            '<button class="cta" data-act="retry-create"' + (cr.retrying ? ' disabled aria-busy="true"' : '') + '>' + (cr.retrying ? '저장하는 중…' : '다시 저장하기') + '</button>' +
            '<button class="ghost" data-act="enter-room">이 기기에서 먼저 보기</button>' +
          '</div>' +
          '<p class="fineprint">연결되면 자동으로 다시 저장해요. 저장되면 보낼 링크가 나와요.</p>'
        : '<div class="contract-actions">' +
        '<button class="cta" data-act="copy-invite">' + esc(otherName) + '에게 보낼 링크 복사</button>' +
        '<button class="ghost" data-act="share-invite">' + ic('link', 15) + ' 카카오톡으로 보내기</button>' +
        '<button class="ghost" data-act="enter-room">보냈어요 · 내 화면으로</button>' +
      '</div>' +
      '<div class="link-box">' + esc(link) + '</div>' +
      '<p class="fineprint">링크에 초대 열쇠가 들어 있어요 · ' + esc(otherName) + '에게만 보내 주세요</p>' +
      (cr.own === 'sponsor' ? '<p class="fineprint">' + ic('key', 12) + ' 휴대폰을 바꿀 때를 대비해 들어가서 더보기 → 복구 코드를 만들어 두세요</p>' : '')) +
    '</div>';
  }

  /* ---------------- 30칸 ---------------- */
  function mosaic(rs) {
    var cells = rs.days.map(function (d) {
      var isCheck = !!(d.rec && d.rec.check);
      var isSkip = !!(d.rec && d.rec.skip);
      var isToday = d.date === rs.today;
      var cls = 'mcell';
      var body = '';
      if (isCheck) {
        cls += ' done';
        if (isToday) cls += ' today';
        var src = photoSrc(d);
        var hasPhoto = d.rec.check.hasPhoto || !!demoPhotoFor(d);
        if (src) {
          body += '<img data-photo="' + d.date + '" src="' + src + '" class="loaded" width="720" height="720" loading="lazy" decoding="async" alt="">';
        } else {
          cls += ' done-ph';
          body += '<img data-photo="' + d.date + '" width="720" height="720" loading="lazy" decoding="async" alt="">';
        }
        if (hasPhoto) body += '<span class="cam">▣</span>';
        else body += '<span class="check">✓</span>';
        if (d.rec.check.src === 'album') { cls += ' album'; body += '<span class="alb" aria-hidden="true">앨범</span>'; }
        /* v3.9b 킥1 : 갚은 날 · 2칸 채운 날 표시 */
        if (d.defer === 'repaid') { cls += ' repaid'; body += '<span class="alb rp" aria-hidden="true">갚음</span>'; }
        else if (d.rec.check.n === 2) body += '<span class="alb two" aria-hidden="true">2칸</span>';
      } else if (isSkip) {
        cls += ' skip';
        if (d.defer === 'pending') { cls += ' deferred'; body += '<span class="alb df" aria-hidden="true">미룸</span>'; }
        if (isToday) cls += ' today';
      } else if (isToday) {
        cls += ' today';
        body += '<span class="today-txt">오늘</span>';
      } else if (d.status === 'miss') {
        cls += ' miss';
      } else {
        cls += ' future';
        /* v3.0 : 7·15·21일 칸에 작은 이정표 점 (빈 칸만) */
        if (d.i === 7 || d.i === 15 || d.i === 21) cls += ' milestone';
      }
      body += (rs.cheers && rs.cheers[d.date] ? '<span class="hbadge" aria-hidden="true">' + ic('heart', 9) + '</span>' : '');
      if (rs.cheers && rs.cheers[d.date] && rs.cheers[d.date].st) cls += ' st-' + rs.cheers[d.date].st;
      if (rs.streakDates && rs.streakDates.indexOf(d.date) >= 0) cls += ' run';
      body += '<span class="num">' + pad(d.i) + '</span>';
      var stTxt = isCheck ? (d.defer === 'repaid' ? '미룬 날 갚음' : d.rec.check.n === 2 ? '인증 2칸' : d.rec.check.src === 'album' ? '인증(앨범 사진)' : '인증') : isSkip ? (d.defer === 'pending' ? '미룸' : '건너뜀') : isToday ? '오늘' : d.status === 'miss' ? '미인증' : '예정';
      return '<button class="' + cls + '" data-act="day" data-day="' + d.i + '" aria-label="' + d.i + '일차 ' + fmtMD(d.date) + ' · ' + stTxt + '">' + body + '</button>';
    }).join('');
    return '<div class="mosaic">' + cells + '</div>';
  }

  function boardLegend(rs) {
    var cheerN = (rs && rs.cheerCount) || 0;
    return '<div class="board-legend"><span><i class="d"></i>인증</span><span><i class="s"></i>건너뜀</span><span><i class="t"></i>오늘</span>' +
      (cheerN ? '<span class="lg-heart">' + ic('heart', 10) + ' ' + (App.role === 'sponsor' ? '보낸' : '받은') + ' 칭찬 ' + rs.cheerCount + '개' + (rs.stickerCount ? ' · 스티커 ' + rs.stickerCount + '개' : '') + '</span>' : '') +
    '</div>';
  }

  /* ---------------- 방 : 공통 ---------------- */
  function syncText() {
    if (Sync.status === 'live') return '실시간 공유';
    if (Sync.status === 'demo') return '데모 · 내 기기';
    if (Sync.status === 'denied') return '초대 열쇠 확인 필요';
    if (Sync.status === 'unclaimed') return '처음 만든 기기에서 열어 주세요';
    if (Sync.status === 'error') return '서버에 저장 안 됨';
    if (Sync.status === 'local') return '연결 다시 시도 중 · 기기에 저장';
    if (Sync.status === 'offline') return '오프라인 · 연결되면 자동 저장';
    return '연결 중';
  }
  /* v2.7 : 연결 상태 한 줄 (계약서 탭) — 마지막으로 서버와 주고받은 시각 */
  function syncHealth() {
    if (App.room === 'demo301') return '';
    var last = Cloud.lastOk ? ago(Cloud.lastOk) : '아직 없음';
    var pend = Array.from(Sync.ops.values()).filter(function (o) { return o && o.id && !Sync.known.has(o.id); }).length;
    var phq = Object.keys(Photos.pending || {}).length;
    /* V32-093 : 다음 재시도가 언제인지 알려 준다 */
    var next = Sync._nextPushAt && Sync._nextPushAt > Date.now() ? ' · 다음 재시도 ' + Math.max(1, Math.round((Sync._nextPushAt - Date.now()) / 1000)) + '초 뒤' : '';
    return '<p class="sync-health">' + ic('shield', 12) + ' ' + esc(syncText()) + ' · 마지막 동기화 ' + esc(last) +
      (pend ? ' · 보낼 기록 ' + pend + '개' : '') + (phq ? ' · 보낼 사진 ' + phq + '장' : '') + esc(next) + '</p>';
  }
  /* v2.7 : 휴대폰 시계가 서버와 10분 넘게 다르면 날짜 계산이 어긋날 수 있어 알려 준다 */
  function skewBar() {
    if (App.room === 'demo301' || Math.abs(Cloud.skew || 0) < 600000) return '';
    var min = Math.round(Math.abs(Cloud.skew) / 60000);
    return '<div class="fail-bar soft" role="status"><span>' + ic('clock', 14) + ' 휴대폰 시계가 ' + min + '분 ' + (Cloud.skew > 0 ? '느려요' : '빨라요') + ' · 설정에서 자동 시간을 켜 주세요</span></div>';
  }

  /* v3.9.8 : '최대 ○○원'이 어디서 나온 숫자인지 — 지금까지 모은 돈 + 남은 날 × 하루 금액
     · 돈 받을 수 있는 날(maxPaid)은 미룬 날을 뺀 날이라 30일보다 적을 수 있다 (v3.9.4 P0-3 그대로)
     · 성공 기준(passDays)이 아니라 '채울 수 있는 날'로 센다 — 27일 성공이어도 30일 채우면 30일치 */
  function maxMoney(rs) {
    var per = Math.max(0, Number(rs && rs.cfg && rs.cfg.perDay) || 0);
    var days = Math.max(0, Number((rs && typeof rs.maxPaid === 'number') ? rs.maxPaid : 30) || 0);
    var paid = Math.max(0, Number(rs && rs.paidDays) || 0);
    var now = Math.max(0, Number(rs && rs.saved) || 0);
    return { per: per, days: days, paid: paid, now: now, left: Math.max(0, days - paid), total: per * days };
  }
  /* 괄호 안 — '남은 18일 모두 채우면' */
  function maxNote(rs) {
    var m = maxMoney(rs);
    if (!m.per || !m.days) return '';
    return m.left ? '남은 ' + m.left + '일 모두 채우면' : '돈 받는 날 ' + m.days + '일을 다 채운 금액';
  }
  /* 계산식 — '지금 100,000원 + 남은 18일 × 하루 10,000원' */
  function maxCalc(rs) {
    var m = maxMoney(rs);
    if (!m.per || !m.days) return '';
    if (!m.left) return '하루 ' + won(m.per) + '원 × ' + m.days + '일';
    if (!m.now) return '남은 ' + m.left + '일 × 하루 ' + won(m.per) + '원';
    return '지금 ' + won(m.now) + '원 + 남은 ' + m.left + '일 × 하루 ' + won(m.per) + '원';
  }

  function potBlock(rs) {
    if (isR()) return '';
    /* v3.6 : 하루 0원 계약 — 저금통 대신 보상 티켓 진행 */
    if (isTicket(rs)) {
      var tpct = goalPct(rs.done, rs.cfg.passDays);
      var tleft = Math.max(0, rs.cfg.passDays - rs.done);
      return '<section class="card pot ticket-pot fade-up">' +
        '<div class="pot-head">' +
          '<div><p class="pot-label">' + (rs.success ? '🔓' : '🔒') + ' 보상 티켓</p><p class="pot-name">' + esc(ticketOf(rs.cfg)) + '</p></div>' +
          '<div class="pot-right"><b>' + rs.done + ' / ' + rs.cfg.passDays + '</b><span>' + tpct + '% 완성</span></div>' +
        '</div>' +
        '<div class="pot-bar" role="progressbar" aria-label="30일 저금통 진행" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + tpct + '" aria-valuetext="목표 ' + rs.cfg.passDays + '일 중 ' + rs.done + '일"><i style="width:' + tpct + '%"></i></div>' +
        '<div class="pot-foot"><span>' + (rs.success ? '🔓 보상 열림!' : tleft + '일 더 채우면 열려요') + '</span><span class="r">목표 ' + rs.cfg.passDays + '일</span></div>' +
      '</section>';
    }
    var pct = Math.round((rs.saved / Math.max(1, rs.total)) * 100);
    return '<section class="card pot fade-up">' +
      '<div class="pot-head">' +
        '<div><p class="pot-label">30일 저금통</p>' +
          '<p class="pot-amount">' + won(rs.saved) + '<small>원</small></p></div>' +
        '<div class="pot-right"><b>' + rs.dLabel + '</b><span>' + rs.done + '일 인증</span></div>' +
      '</div>' +
      '<div class="pot-bar" role="progressbar" aria-label="30일 저금통 진행" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + pct + '" aria-valuetext="30일 중 ' + rs.done + '일 인증"><i style="width:' + pct + '%"></i></div>' +
      '<div class="pot-foot"><span>최대 ' + won(Math.max(rs.saved, maxMoney(rs).total)) + '원' + (maxNote(rs) ? ' <em class="mx-note">(' + maxNote(rs) + ')</em>' : '') + '</span><span class="r">목표 ' + rs.cfg.passDays + '일 중 ' + rs.done + '일</span></div>' +
      (maxCalc(rs) ? '<p class="pot-calc">' + maxCalc(rs) + '</p>' : '') +
    '</section>';
  }

  function photoBoardCard(rs) {
    var nb = notebookStats(rs);
    return '<section class="card board-card fade-up">' +
      '<div class="board-top"><span class="t">' + (isR() ? '도장 카드' : '포토 보드') + '</span><span class="c">' + rs.done + ' / 30</span></div>' +
      mosaic(rs) +
      boardLegend(rs) +
      notebookOpenBtn(rs, nb) +
    '</section>';
  }

  /* ============================================================
     v3.9.5 — 인증 수첩 : 아이가 올린 인증 사진·메모를 날짜별로 한곳에
     기존 기록(rec.check)과 기기·서버에 이미 있는 사진을 그대로 불러온다 (새 저장 없음)
     ============================================================ */
  function notebookStats(rs) {
    var rec = 0, ph = 0;
    if (!rs) return { rec: 0, ph: 0 };
    rs.days.forEach(function (d) {
      if (!(d.rec && d.rec.check)) return;
      rec++;
      if (d.rec.check.hasPhoto || demoPhotoFor(d)) ph++;
    });
    return { rec: rec, ph: ph };
  }
  function notebookOpenBtn(rs, nb) {
    nb = nb || notebookStats(rs);
    return '<button class="nb-open" data-act="notebook" aria-label="인증 수첩 · ' + (rs.verifyEff === 'photo' ? '날짜별 인증 사진과 기록 모아보기' : '날짜별 인증 기록 모아보기') + '">' +
      ic('book', 15) + '<span>인증 수첩</span>' +
      '<em>' + (nb.ph ? '사진 ' + nb.ph + '장' : nb.rec ? '기록 ' + nb.rec + '일' : '아직 비어 있어요') + '</em>' +
      '<span class="nb-chev" aria-hidden="true">' + ic('chev', 14) + '</span></button>';
  }
  function clockText(t) {
    if (!Number(t)) return '';
    var x = new Date(Number(t));
    return (x.getHours() < 12 ? '오전 ' : '오후 ') + (((x.getHours() + 11) % 12) + 1) + ':' + pad(x.getMinutes());
  }
  function notebookRow(rs, d) {
    var ck = d.rec.check;
    var src = photoSrc(d);
    var hasPh = !!(ck.hasPhoto || demoPhotoFor(d));
    var cheer = rs.cheers && rs.cheers[d.date];
    var sticker = cheer && stickerOf(cheer.st);
    var meta = [hasPh ? (ck.src === 'album' ? '앨범 사진' : (ck.src === 'cam' || ck.src === 'camera') ? '카메라 인증' : '사진 인증') : '체크 인증'];
    var tTxt = clockText(ck.t);
    if (tTxt) meta.push(tTxt);
    if (d.repaid || d.defer === 'repaid') meta.push('미룬 날 갚음');
    else if (ck.n === 2) meta.push('2칸');
    if (rs.approvals && rs.approvals[d.date]) meta.push(esc(nameOf('sponsor')) + ' 확인');
    if (sticker) meta.push(sticker.label);
    var label = d.i + '일차 ' + fmtMDDOW(d.date) + ' · ' + (hasPh ? '인증 사진' : '체크 인증') + (ck.memo ? ' · 메모 있음' : '') + (sticker ? ' · ' + sticker.label : '');
    var thumb = src
      ? '<img class="loaded" src="' + esc(src) + '" alt="" width="128" height="128" loading="lazy" decoding="async">'
      : hasPh
        ? '<img data-photo="' + d.date + '" alt="" width="128" height="128" loading="lazy" decoding="async">'
        : '<span class="nb-mark">' + ic('check', 22) + '</span>';
    return '<button class="nb-item" data-act="day" data-day="' + d.i + '" aria-label="' + esc(label) + '">' +
      '<span class="nb-thumb" aria-hidden="true">' + thumb + '</span>' +
      '<span class="nb-body">' +
        '<span class="nb-date">' + d.i + '일차 · ' + fmtMDDOW(d.date) + '</span>' +
        (ck.memo ? '<span class="nb-memo">“' + esc(ck.memo) + '”</span>'
          : '<span class="nb-memo none">메모 없이 인증했어요</span>') +
        '<span class="nb-meta">' + meta.join(' · ') + '</span>' +
      '</span></button>';
  }
  /* v3.9.6 : 인증 수첩 이름도 인증 방식에 맞춘다 */
  function notebookLabel(rs) { return '인증 수첩 · ' + (rs && rs.verifyEff === 'photo' ? '날짜별 사진' : '날짜별 기록'); }
  function notebookSheet() {
    if (isWitness()) return;              /* 증인에게는 사진·메모를 열지 않는다 (daySheet 와 같은 규칙) */
    var rs = roomState(); if (!rs) return;
    var photoMode = rs.verifyEff === 'photo';
    var items = rs.days.filter(function (d) { return !!(d.rec && d.rec.check); }).slice().reverse();
    var nb = notebookStats(rs);
    var html = '<div class="sheet-head"><h3>' + ic('book', 17) + ' 인증 수첩</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>';
    if (!items.length) {
      html += '<div class="nb-empty">' +
        '<span class="nb-empty-ic" aria-hidden="true">' + ic(photoMode ? 'camera' : 'check', 26) + '</span>' +
        '<p class="nb-empty-t">' + (photoMode ? '아직 인증 사진이 없어요' : '아직 인증 기록이 없어요') + '</p>' +
        '<p class="nb-empty-d">' + (rs.beforeStart
          ? fmtMD(rs.start) + '부터 시작해요. 첫 인증을 하면 이 수첩에 날짜별로 ' + (photoMode ? '한 장씩' : '하나씩') + ' 모여요.'
          : (photoMode ? '오늘 인증 한 장이면 여기에 날짜별로 모여요. 사진 없이 체크만 해도 기록은 남아요.' : '오늘 인증 한 번이면 여기에 날짜별로 모여요.')) + '</p>' +
        (!rs.beforeStart && !rs.over && App.role === 'challenger' && canWrite()
          ? '<button class="cta" data-act="check">' + ic(photoMode ? 'camera' : 'check', 16) + ' 오늘 인증하기</button>' : '') +
        '<button class="gbtn" data-act="close">닫기</button>' +
      '</div>';
      openSheet(html);
      track('notebook');
      return;
    }
    html += '<p class="slead">' + esc(rs.cfg.goal) + ' · ' + (photoMode ? '사진 <b class="nb-b">' + nb.ph + '장</b> · ' : '') + '기록 <b class="nb-b">' + nb.rec + '일</b></p>';
    if (photoMode && !nb.ph) html += '<p class="nb-note">' + ic('help', 13) + ' 아직 사진은 없어요. 사진으로 인증하면 이 수첩에 한 장씩 모여요.</p>';
    html += '<div class="nb-list">' + items.map(function (d) { return notebookRow(rs, d); }).join('') + '</div>' +
      '<p class="fineprint">' + (photoMode ? '날짜를 누르면 그날 사진을 크게 볼 수 있어요' : '날짜를 누르면 그날 기록을 볼 수 있어요') + ' · 두 사람만 봐요.</p>';
    openSheet(html);
    hydratePhotos();                   /* 수첩 사진도 화면에 가까운 것부터 불러온다 */
    track('notebook');
  }

  function receiptToday(rs) {
    var cfg = rs.cfg;
    var no = '0301-' + pad(Math.min(30, rs.elapsed + 1));
    /* 안심핑#11 : 지난 날·건너뛴 날은 빼고, 오늘부터 끝까지 아직 기록할 수 있는 날 */
    var remaining = Math.max(0, rs.maxPossible - rs.done);
    return '<div class="rcpt-wrap today-rcpt fade-up"><div class="rcpt-paper">' +
      '<div class="rc-head">' +
        '<div class="rc-brand">JAKSIM 301</div>' +
        '<div class="rc-sub">30-DAY CONTRACT RECEIPT</div>' +
      '</div>' +
      '<div class="rc-meta">' +
        '<div><span>RECEIPT #</span><span>' + no + '</span></div>' +
        '<div><span>DATE</span><span>' + fmtDot(rs.today) + '</span></div>' +
        '<div><span>DAY</span><span>' + Math.min(30, rs.elapsed + 1) + ' / 30</span></div>' +
      '</div>' +
      '<hr class="rc-hr">' +
      '<div class="rc-line"><span class="k">계약</span><span class="v" style="max-width:62%;text-align:right">' + esc(cfg.goal) + '</span></div>' +
      '<div class="rc-line"><span class="k">도전자</span><span class="v">' + esc(nameOf('challenger')) + '</span></div>' +
      '<div class="rc-line"><span class="k">응원자</span><span class="v">' + esc(nameOf('sponsor')) + '</span></div>' +
      '<div class="rc-line"><span class="k">' + (isTicket(rs) ? '보상 티켓' : '하루 금액') + '</span><span class="v">' + (isTicket(rs) ? esc(ticketOf(cfg)) : won(cfg.perDay) + '원') + '</span></div>' +
      '<hr class="rc-hr">' +
      '<div class="rc-line"><span class="k">인증 ' + rs.done + (isTicket(rs) ? '칸' : '일') + '</span><span class="v">' + (isTicket(rs) ? rs.done + ' / ' + cfg.passDays : won(rs.saved)) + '</span></div>' +
      /* v3.9.8 : 영수증 스킨에도 '최대 ○○원'의 근거를 괄호로 (남은 18일 × 10,000원) */
      '<div class="rc-line"><span class="k">' + (isTicket(rs) ? '보상까지' : '남은 ' + remaining + '일') + '</span><span class="v">' + (isTicket(rs) ? Math.max(0, cfg.passDays - rs.done) + '칸' : '최대 ' + won(remaining * cfg.perDay) + (remaining && Number(cfg.perDay) > 0 ? ' <em class="mx-note">(' + remaining + '일 × ' + won(cfg.perDay) + '원)</em>' : '')) + '</span></div>' +
      '<div class="rc-total"><span class="k">' + (isTicket(rs) ? '보상' : '모은 돈') + '</span><span class="v">' + (isTicket(rs) ? (rs.success ? '🔓 열림' : goalPct(rs.done, cfg.passDays) + '%') : won(rs.saved) + '<small>원</small>') + '</span></div>' +
      '<div class="board-top" style="margin-top:16px"><span class="t">도장 카드</span><span class="c">' + rs.done + ' / 30</span></div>' +
      mosaic(rs) +
      '<div class="barcode"></div>' +
      '<div class="barcode-num">301 ' + no.replace('-', ' ') + ' 30</div>' +
      '<div class="rc-note">' + (App.role === 'challenger' ? (isTicket(rs) ? '보상은 부모님이 직접 줘요' : '돈은 부모님이 직접 줘요') : (isTicket(rs) ? '보상은 앱이 보관하지 않습니다 · 두 분이 직접 주고받아요' : '돈은 앱이 보관하지 않습니다 · 두 분이 직접 주고받아요')) + '</div>' +
    '</div></div>';
  }

  /* 아이 빠른 답장 — 오늘 이미 했거나 건너뛰었으면 그에 맞게 */
  function replyNote(rs) {
    var r = rs && rs.todayDay && rs.todayDay.rec;
    return r && r.check ? '오늘 벌써 했어요!' : (r && r.skip ? '오늘은 건너뛸게요' : '네, 지금 할게요!');
  }
  function nudgeBanner(rs) {
    var list = (rs && App.st && App.st.nudges) ? App.st.nudges : [];
    var received = list.filter(function (n) { return n.from !== App.role && Date.now() - n.t < 12 * 3600e3; });
    if (!received.length) return '';
    var n = received[received.length - 1];
    if (App.nudgeClosedId === n.id) return '';
    var who = n.from === 'sponsor' ? nameOf('sponsor') : nameOf('challenger');
    var mine = canWrite() && !isPreview();
    return '<div class="nudge-banner warm fade-up" role="status">' +
      '<div class="nb-top"><span class="nb-ico">' + ic('zap', 14) + '</span>' +
        '<b>' + esc(who) + '의 찌르기</b><span class="ago">' + ago(n.t) + '</span>' +
        '<button class="nb-x" data-act="nudge-close" data-id="' + esc(n.id) + '" aria-label="알림 닫기">✕</button></div>' +
      '<p class="nb-note">' + (n.note ? '“' + esc(n.note) + '”' : esc(josa(who, '이', '가')) + ' 오늘을 기다려요') + '</p>' +
      (mine ? '<div class="nb-acts">' +
        (App.role === 'challenger' && !rs.over && !rs.beforeStart && !(rs.todayDay && rs.todayDay.rec && (rs.todayDay.rec.check || rs.todayDay.rec.skip))
          ? '<button class="gbtn sm" data-act="check">' + ic('check', 14) + ' 바로 인증하기</button>'
          : '') +
        (App.role === 'sponsor' && rs.todayDay && rs.todayDay.rec && rs.todayDay.rec.check
          ? '<button class="gbtn sm" data-act="cheer-open" data-date="' + rs.today + '">' + ic('heart', 14) + ' 칭찬 보내기</button>'
          : '') +
        '<button class="gbtn sm" data-act="nudge-reply" data-to="' + esc(n.from) + '">' + ic('zap', 14) + ' “' + (n.from === 'sponsor' ? replyNote(rs) : '고마워요, 오늘도 할게요!') + '” 보내기</button>' +
      '</div>' : '') +
    '</div>';
  }

  /* ---------------- 오늘 ---------------- */
  /* v3.3 : 잔소리(부모 찌르기) 없이 지낸 날 — 아이가 자랑하는 숫자 (안심핑 #51) */
  function calmDays(rs) {
    if (!rs || rs.beforeStart) return 0;
    var base = rs.start;
    ((App.st && App.st.nudges) || []).forEach(function (n) {
      if (n.from !== 'sponsor' || !n.t) return;
      var k = kstKeyOf(n.t);
      if (k > base && k <= rs.today) base = k;
    });
    return Math.max(0, diffDays(base, rs.today));
  }
  function calmText(rs) {
    return '[작심삼공일] 잔소리 없이 ' + calmDays(rs) + '일째! 30일 약속 "' + rs.cfg.goal + '" ' + rs.done + '일 인증했어요 💪\n' +
      location.origin + location.pathname + '?ref=calm';
  }

  /* v3.4 : 자라는 나무 (다시 그림)
     - 인증한 날마다 잎 1장 (30장). 잎을 누르면 그날 기록이 열린다.
     - 씨앗 → 새싹 → 어린 나무 → 가지가 무성 → 큰 나무 → 완성 (6단계, 줄기·가지가 실제로 길어진다)
     - 열매 = 소원권(7일 연속), 꽃 = 성공 기준 달성, 새 = 받은 응원 하트, 나비 = 가족 한마디
     - 놓친 날은 그리지 않는다 (아이 화면은 칭찬만 — 숫자는 보드·정산에 그대로 있다)
     - 아이·부모·증인, 포토·영수증 테마, 데모 방 모두에서 보인다 */
  var TREE = {
    W: 320, H: 260, GY: 228, CX: 160,
    /* 가지: f = 줄기 아래에서 위로의 위치, s = 좌우, a = 올라가는 각도, L = 다 자랐을 때 길이 */
    BR: [
      { f: 0.86, s: -1, a: 42, L: 48 }, { f: 0.80, s: 1, a: 40, L: 50 },
      { f: 0.70, s: -1, a: 30, L: 62 }, { f: 0.64, s: 1, a: 28, L: 64 },
      { f: 0.54, s: -1, a: 22, L: 70 }, { f: 0.48, s: 1, a: 20, L: 70 },
      { f: 0.38, s: -1, a: 15, L: 60 }, { f: 0.33, s: 1, a: 13, L: 58 }
    ],
    /* 줄기 꼭대기 잎 6장: [x, y, 향하는 각도(도, 위쪽이 +)] */
    CROWN: [[-4, 2, 160], [4, 2, 20], [-3, -6, 125], [3, -6, 55], [0, -10, 90], [0, 8, 230]],
    STAGES: [
      { n: 0, t: '씨앗을 심었어요', s: '씨앗' }, { n: 1, t: '새싹이 났어요', s: '새싹' },
      { n: 5, t: '어린 나무로 자라는 중', s: '어린 나무' }, { n: 12, t: '가지가 무성해졌어요', s: '무성한 나무' },
      { n: 21, t: '큰 나무가 됐어요', s: '큰 나무' }, { n: 30, t: '30일 나무 완성!', s: '완성' }
    ]
  };
  function treeStage(n) {
    var st = TREE.STAGES[0];
    for (var i = 0; i < TREE.STAGES.length; i++) if (n >= TREE.STAGES[i].n) st = TREE.STAGES[i];
    return st;
  }
  function treeNext(n) {
    for (var i = 0; i < TREE.STAGES.length; i++) if (TREE.STAGES[i].n > n) return TREE.STAGES[i];
    return null;
  }
  /* 잎 자리 30개 — 순서대로 채워진다 (꼭대기 6장 → 위쪽 가지부터 3장씩) */
  function treeSlots(n) {
    var T = TREE, prog = Math.min(30, Math.max(n, 1)) / 30;
    var h = 52 + 118 * Math.pow(prog, 0.7);            /* 줄기 높이 */
    var top = T.GY - h;
    var slots = [], branches = [];
    T.CROWN.forEach(function (c) { slots.push({ x: T.CX + c[0], y: top + c[1], a: c[2], br: -1 }); });
    T.BR.forEach(function (b, bi) {
      var ay = T.GY - b.f * h;
      var len = b.L * 1.12 * (0.55 + 0.45 * prog);
      var rad = b.a * Math.PI / 180;
      var ex = T.CX + b.s * len * Math.cos(rad), ey = ay - len * Math.sin(rad);
      var qx = T.CX + b.s * len * 0.5 * Math.cos(rad), qy = ay - len * 0.5 * Math.sin(rad) - 9;   /* 위로 휘는 가지 */
      branches.push({ x0: T.CX, y0: ay, qx: qx, qy: qy, x1: ex, y1: ey, s: b.s });
      [0.52, 0.8, 1].forEach(function (t, k) {
        var u = 1 - t;
        var x = u * u * T.CX + 2 * u * t * qx + t * t * ex;
        var y = u * u * ay + 2 * u * t * qy + t * t * ey;
        var dx = 2 * u * (qx - T.CX) + 2 * t * (ex - qx), dy = 2 * u * (qy - ay) + 2 * t * (ey - qy);
        var dir = Math.atan2(-dy, dx) * 180 / Math.PI;    /* 위쪽이 + */
        var off = k === 2 ? 0 : (k === 0 ? 48 : -48) * b.s;
        slots.push({ x: x, y: y, a: dir + off, br: bi });
      });
    });
    return { h: h, top: top, slots: slots, branches: branches };
  }
  /* v3.5 : 잎 하나가 누를 수 있는 단추 — 그림은 그대로 두고 투명한 32×32(화면 44px 이상) 판을 깔았다.
     키보드(Tab·Enter·Space)로도 열리고, 화면 낭독기에는 '3일차 인증 기록 보기'로 읽힌다 */
  function treeLeaf(x, y, a, cls, day, size, label) {
    var sc = size || 1;
    var tap = !!day;
    return '<g class="tl' + (tap ? ' tap' : '') + '" transform="translate(' + x.toFixed(1) + ' ' + y.toFixed(1) + ') rotate(' + (-a).toFixed(1) + ') scale(' + sc + ')"' +
      (tap ? ' data-act="day" data-day="' + day + '" tabindex="0" role="button" aria-label="' + esc(label || (day + '일차 기록 보기')) + '"' : ' aria-hidden="true"') + '>' +
      (tap ? '<rect class="hit" x="-6" y="-16" width="32" height="32" rx="9" fill="transparent"/>' : '') +
      '<path class="' + cls + '" d="M0 0C4 -7 12 -8 19 0C12 8 4 7 0 0Z"/>' +
      '<path class="rib" d="M1 0L16 0"/></g>';
  }
  function nearestLeaf(el, cx, cy) {
    var svg = el.ownerSVGElement || el.closest('svg');
    if (!svg) return el;
    var best = el, bd = Infinity;
    svg.querySelectorAll('.tl.tap').forEach(function (g) {
      var body = g.querySelector('path') || g;
      var r = body.getBoundingClientRect();
      var dx = r.left + r.width / 2 - cx, dy = r.top + r.height / 2 - cy, d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = g; }
    });
    return best;
  }
  function treeFlower(x, y, r) {
    var p = '';
    for (var i = 0; i < 5; i++) {
      var a = i * 72 * Math.PI / 180;
      p += '<circle cx="' + (x + Math.cos(a) * r).toFixed(1) + '" cy="' + (y + Math.sin(a) * r).toFixed(1) + '" r="' + (r * 0.85).toFixed(1) + '" class="pet"/>';
    }
    return '<g class="flw">' + p + '<circle cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="' + (r * 0.7).toFixed(1) + '" class="fc"/></g>';
  }
  function treeSvg(rs) {
    var T = TREE;
    var checks = rs.days.filter(function (d) { return d.rec && d.rec.check; });
    var n = Math.min(30, checks.length);
    var geo = treeSlots(n);
    var todayDone = !!(rs.todayDay && rs.todayDay.rec && rs.todayDay.rec.check);
    var todayOpen = !!(rs.todayDay && !(rs.todayDay.rec && (rs.todayDay.rec.check || rs.todayDay.rec.skip)) && !rs.pausedNow);
    var approvals = rs.approvals || {};
    var out = '';
    /* 하늘 · 해(또는 달) · 언덕 */
    out += '<defs>' +
      '<linearGradient id="gtSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="sk1"/><stop offset="1" class="sk2"/></linearGradient>' +
      '<radialGradient id="gtSun" cx="0.5" cy="0.5" r="0.5"><stop offset="0" class="sn1"/><stop offset="1" class="sn2"/></radialGradient>' +
      '<linearGradient id="gtTrunk" x1="0" y1="0" x2="1" y2="0"><stop offset="0" class="tr1"/><stop offset="1" class="tr2"/></linearGradient>' +
      '</defs>' +
      '<rect x="0" y="0" width="' + T.W + '" height="' + T.H + '" rx="18" fill="url(#gtSky)"/>' +
      '<circle cx="262" cy="52" r="34" fill="url(#gtSun)"/>' +
      '<circle cx="262" cy="52" r="15" class="sun"/>' +
      '<g class="stars"><circle cx="40" cy="30" r="1.4"/><circle cx="84" cy="56" r="1"/><circle cx="210" cy="22" r="1.2"/><circle cx="300" cy="104" r="1"/><circle cx="22" cy="96" r="1"/></g>' +
      '<g class="cloud"><ellipse cx="62" cy="64" rx="22" ry="8"/><ellipse cx="78" cy="58" rx="14" ry="9"/><ellipse cx="50" cy="60" rx="10" ry="7"/></g>' +
      '<path class="hill2" d="M0 214C60 196 120 204 170 212C230 222 280 200 320 206V260H0Z"/>' +
      '<path class="hill" d="M0 230C70 216 120 220 160 224C210 230 260 216 320 222V260H0Z"/>';
    /* 풀과 작은 꽃 (언덕 장식) */
    [[24, 232], [58, 228], [96, 230], [226, 228], [262, 230], [298, 226]].forEach(function (g, i) {
      out += '<path class="grass" d="M' + g[0] + ' ' + g[1] + 'l-3 -9M' + g[0] + ' ' + g[1] + 'l1 -11M' + g[0] + ' ' + g[1] + 'l4 -8"/>';
      if (n >= 1 && (i % 2 === 0 || n >= 12)) out += '<g class="gf g' + (i % 3) + '">' + treeFlower(g[0] + 6, g[1] - 5, 2.4) + '</g>';
    });
    if (n === 0) {
      /* 씨앗 · 흙더미 · 오늘 심을 자리 */
      out += '<ellipse cx="' + T.CX + '" cy="' + (T.GY - 2) + '" rx="26" ry="8" class="soil"/>' +
        '<ellipse cx="' + T.CX + '" cy="' + (T.GY - 8) + '" rx="7" ry="5" class="seed"/>' +
        '<path class="sprout-hint" d="M' + T.CX + ' ' + (T.GY - 13) + 'C' + (T.CX - 2) + ' ' + (T.GY - 24) + ' ' + (T.CX + 6) + ' ' + (T.GY - 30) + ' ' + (T.CX + 10) + ' ' + (T.GY - 34) + '"/>';
      return out;
    }
    /* 줄기 (아래가 두꺼운 사다리꼴 + 뿌리) */
    var w = 4 + 12 * Math.min(1, n / 30), top = geo.top;
    out += '<path class="trunk" fill="url(#gtTrunk)" d="M' + (T.CX - w / 2 - 4) + ' ' + T.GY + 'C' + (T.CX - w / 2) + ' ' + (T.GY - 10) + ' ' + (T.CX - w * 0.35) + ' ' + (top + geo.h * 0.4) + ' ' + (T.CX - 1.2) + ' ' + top +
      'L' + (T.CX + 1.2) + ' ' + top + 'C' + (T.CX + w * 0.35) + ' ' + (top + geo.h * 0.4) + ' ' + (T.CX + w / 2) + ' ' + (T.GY - 10) + ' ' + (T.CX + w / 2 + 4) + ' ' + T.GY + 'Z"/>';
    if (n >= 12) out += '<path class="bark" d="M' + (T.CX - 1) + ' ' + (T.GY - 16) + 'q2 -10 0 -20M' + (T.CX + 2) + ' ' + (T.GY - 44) + 'q-2 -8 0 -16"/>';
    /* 가지 — 잎이 하나라도 달릴(또는 오늘 달릴) 가지만 */
    var need = n + (todayOpen ? 1 : 0);
    geo.branches.forEach(function (b, bi) {
      var first = 6 + bi * 3;
      if (need <= first) return;
      var bw = 1.6 + 3.2 * Math.min(1, n / 30);
      out += '<path class="branch" stroke-width="' + bw.toFixed(1) + '" d="M' + b.x0 + ' ' + b.y0.toFixed(1) + 'Q' + b.qx.toFixed(1) + ' ' + b.qy.toFixed(1) + ' ' + b.x1.toFixed(1) + ' ' + b.y1.toFixed(1) + '"/>';
    });
    /* 잎 뒤 풍성한 수관 — 잎이 늘수록 넓고 진해진다 */
    if (n >= 3) {
      var used = geo.slots.slice(0, n), mx0 = 0, my0 = 0;
      used.forEach(function (u) { mx0 += u.x; my0 += u.y; });
      mx0 /= used.length; my0 /= used.length;
      used.forEach(function (u, ui) {
        if (ui % 2) return;
        out += '<circle class="canopy c' + (ui % 3) + '" cx="' + ((u.x + mx0) / 2).toFixed(1) + '" cy="' + ((u.y + my0) / 2).toFixed(1) + '" r="' + (10 + Math.min(20, n * 0.7)).toFixed(1) + '"/>';
      });
    }
    /* 잎 — 인증한 날 순서대로. 잎 색은 날마다 조금씩 다르게, 7·15·21·30일째 잎은 금빛 */
    var hues = ['l1', 'l2', 'l3', 'l4', 'l6', 'l2', 'l1', 'l3', 'l7', 'l4'];
    for (var i = 0; i < n; i++) {
      var sl = geo.slots[i], d = checks[i];
      var gold = (i + 1 === 7 || i + 1 === 15 || i + 1 === 21 || i + 1 === 30);
      var cls = 'lf ' + (gold ? 'l5 gold' : hues[(i * 7 + 3) % hues.length]);
      if (todayDone && i === n - 1) cls += ' new';
      out += treeLeaf(sl.x, sl.y, sl.a, cls, d.i, n < 5 ? 1.9 : n < 12 ? 1.6 : 1.45,
        d.i + '일차 · ' + fmtMD(d.date) + (d.rec && d.rec.check ? ' 인증 기록 보기' : ' 기록 보기'));
      if (gold) out += '<path class="spark" d="M' + sl.x.toFixed(1) + ' ' + (sl.y - 12).toFixed(1) + 'l1.4 3.2 3.2 1.4 -3.2 1.4 -1.4 3.2 -1.4 -3.2 -3.2 -1.4 3.2 -1.4Z"/>';
      if (approvals[d.date]) out += '<circle class="dew" cx="' + (sl.x + Math.cos(sl.a * Math.PI / 180) * 15).toFixed(1) + '" cy="' + (sl.y - Math.sin(sl.a * Math.PI / 180) * 15 - 1).toFixed(1) + '" r="2"/>';
    }
    /* 반짝임 — 잎 5장마다 하나 */
    for (var sp = 0; sp < Math.floor(n / 5); sp++) {
      var ss = geo.slots[(sp * 11 + 4) % n];
      out += '<path class="spark tw' + (sp % 3) + '" d="M' + (ss.x + 14).toFixed(1) + ' ' + (ss.y - 16).toFixed(1) + 'l1.2 2.8 2.8 1.2 -2.8 1.2 -1.2 2.8 -1.2 -2.8 -2.8 -1.2 2.8 -1.2Z"/>';
    }
    /* 오늘 달릴 자리 — 반짝이는 꽃눈 */
    if (todayOpen && n < 30) {
      var nx = geo.slots[n];
      out += '<g class="bud"><circle cx="' + nx.x.toFixed(1) + '" cy="' + nx.y.toFixed(1) + '" r="9" class="bud-ring"/><circle cx="' + nx.x.toFixed(1) + '" cy="' + nx.y.toFixed(1) + '" r="3.4" class="bud-dot"/></g>';
    }
    /* 열매 = 남은 소원권 (v3.5 : 쓴 소원권은 열매에서 빠진다 — 나무가 실제 남은 장수와 맞게) */
    var fruits = Math.min(4, Math.max(0, rs.wishLeft != null ? rs.wishLeft : (rs.wishes || 0)));
    var fruitAt = [11, 14, 17, 20];
    for (var f = 0; f < fruits; f++) {
      var fs = geo.slots[Math.min(fruitAt[f], Math.max(0, n - 1))];
      var fx = fs.x + (f % 2 ? 6 : -6), fy = fs.y + 9;
      out += '<g class="fruit"><path class="stem" d="M' + fx.toFixed(1) + ' ' + (fy - 9).toFixed(1) + 'l0 4"/><circle cx="' + fx.toFixed(1) + '" cy="' + fy.toFixed(1) + '" r="6"/><circle class="hl" cx="' + (fx - 2).toFixed(1) + '" cy="' + (fy - 2).toFixed(1) + '" r="1.6"/></g>';
    }
    /* 꽃 = 성공 기준 달성 */
    if (n >= rs.cfg.passDays) {
      [2, 4, 8, 13, 19, 25].forEach(function (k, j) {
        if (k >= n) return;
        var s2 = geo.slots[k];
        out += treeFlower(s2.x + (j % 2 ? 4 : -4), s2.y - 4, 3.2);
      });
    }
    /* 30장 = 완성 — 무지개와 꼭대기 별 */
    if (n >= 30) {
      ['r1', 'r2', 'r3', 'r4', 'r5'].forEach(function (rc, ri) {
        out = out.replace('<path class="hill2"', '<path class="rainbow ' + rc + '" d="M' + (20 + ri * 6) + ' 214A' + (140 - ri * 6) + ' ' + (150 - ri * 6) + ' 0 0 1 ' + (300 - ri * 6) + ' 214"/><path class="hill2"');
      });
      var sx = T.CX, sy = Math.max(14, top - 26);
      out += '<path class="star" d="M' + sx + ' ' + (sy - 9) + 'L' + (sx + 2.6) + ' ' + (sy - 2.8) + 'L' + (sx + 9) + ' ' + (sy - 2.8) + 'L' + (sx + 3.9) + ' ' + (sy + 1.4) +
        'L' + (sx + 5.6) + ' ' + (sy + 8) + 'L' + sx + ' ' + (sy + 4) + 'L' + (sx - 5.6) + ' ' + (sy + 8) + 'L' + (sx - 3.9) + ' ' + (sy + 1.4) + 'L' + (sx - 9) + ' ' + (sy - 2.8) + 'L' + (sx - 2.6) + ' ' + (sy - 2.8) + 'Z"/>';
    }
    /* 새 = 받은 응원 (가지가 생긴 뒤) */
    if ((rs.cheerCount || 0) > 0 && n >= 8) {
      var bb = geo.branches[n >= 15 ? 3 : 1], bx = (bb.qx + bb.x1) / 2 + 4, by = (bb.qy + bb.y1) / 2 - 7;
      out += '<g class="bird"><ellipse cx="' + bx.toFixed(1) + '" cy="' + by.toFixed(1) + '" rx="7" ry="5.4" class="bd"/>' +
        '<circle cx="' + (bx + 5).toFixed(1) + '" cy="' + (by - 4).toFixed(1) + '" r="3.6" class="bd"/>' +
        '<path class="bk" d="M' + (bx + 8.4).toFixed(1) + ' ' + (by - 4.4).toFixed(1) + 'l3.4 1 -3.4 1.2Z"/>' +
        '<circle cx="' + (bx + 6).toFixed(1) + '" cy="' + (by - 4.8).toFixed(1) + '" r="0.9" class="eye"/>' +
        '<path class="wg" d="M' + (bx - 5).toFixed(1) + ' ' + (by - 1).toFixed(1) + 'q5 -4 9 1"/></g>';
    }
    /* 나비 = 가족 한마디 */
    if ((rs.witnessNotes || []).length) {
      var mx = n >= 20 ? 40 : T.CX + 70, my = n >= 20 ? 150 : Math.max(40, top + 6);
      out += '<g class="bfly" style="transform-origin:' + mx + 'px ' + my + 'px"><ellipse cx="' + (mx - 4) + '" cy="' + (my - 3) + '" rx="4.6" ry="3.4" class="w1"/><ellipse cx="' + (mx + 4) + '" cy="' + (my - 3) + '" rx="4.6" ry="3.4" class="w1"/>' +
        '<ellipse cx="' + (mx - 3) + '" cy="' + (my + 3) + '" rx="3" ry="2.4" class="w2"/><ellipse cx="' + (mx + 3) + '" cy="' + (my + 3) + '" rx="3" ry="2.4" class="w2"/>' +
        '<path class="bb" d="M' + mx + ' ' + (my - 6) + 'L' + mx + ' ' + (my + 6) + '"/></g>';
    }
    return out;
  }

  function growCard(rs) {
    if (!rs || !rs.cfg || !rs.days) return '';
    var n = Math.min(30, rs.done);
    var st = treeStage(n), nx = treeNext(n);
    var mine = App.role === 'challenger';
    var title = mine ? '내 30일 나무' : nameOf('challenger') + '의 30일 나무';
    var todayDone = !!(rs.todayDay && rs.todayDay.rec && rs.todayDay.rec.check);
    var todayOpen = !!(rs.todayDay && !(rs.todayDay.rec && (rs.todayDay.rec.check || rs.todayDay.rec.skip)) && !rs.pausedNow);
    var lead = rs.beforeStart ? fmtMD(rs.start) + '에 시작하면 첫 잎이 나요'
      : rs.pausedNow ? '쉬는 중이에요. 쉼표가 끝나면 다시 자라요'
      : todayDone ? '오늘 잎이 새로 났어요' + (mine ? ' — 잘했어요!' : '')
      : todayOpen ? (mine ? '오늘 인증하면 반짝이는 자리에 잎이 나요' : esc(josa(nameOf('challenger'), '이', '가')) + ' 오늘 인증하면 반짝이는 자리에 잎이 나요')
      : rs.over ? (rs.success ? '30일 약속을 지켰어요 · 잎 ' + n + '장' : '30일이 끝났어요 · 잎 ' + n + '장') : '';
    /* v3.5 : 끝난 뒤에는 '다음 목표'를 띄우지 않는다 (끝난 계약에 할 일이 남은 것처럼 보였다) */
    var goals = [];
    if (!rs.over && !rs.beforeStart && !rs.pausedNow) {
      if (nx) goals.push(nx.s + '까지 잎 ' + (nx.n - n) + '장');
      if (n < rs.cfg.passDays) goals.push('꽃까지 잎 ' + (rs.cfg.passDays - n) + '장');
      if (rs.streak > 0 && rs.toNextWish > 0) goals.push('열매까지 ' + rs.toNextWish + '일 연속');
    }
    var calm = mine ? calmDays(rs) : 0;
    var legend = [['l', '잎 = 인증한 날', true], ['f', '열매 = 남은 소원권 ' + Math.max(0, rs.wishLeft || 0) + '장', (rs.wishLeft || 0) > 0], ['w', '꽃 = 목표 달성', n >= rs.cfg.passDays],
      ['b', '새 = 받은 응원', (rs.cheerCount || 0) > 0 && n >= 8], ['y', '나비 = 가족 한마디', (rs.witnessNotes || []).length > 0], ['d', '이슬 = 부모님 확인', rs.approvalCount > 0]];
    return '<section class="card grow-card fade-up" aria-label="' + esc(title) + ' · 잎 ' + n + '장 · ' + st.s + '">' +
      '<div class="grow-head"><div><p class="gk">' + ic('leaf', 13) + ' ' + esc(title) + '</p><p class="gt">' + st.t + '</p></div>' +
        '<div class="gn"><b>' + n + '</b><span>/30 잎</span></div></div>' +
      '<div class="grow-stage" aria-hidden="true">' + TREE.STAGES.map(function (s) {
        return '<i class="' + (n >= s.n ? 'on' : '') + (st === s ? ' cur' : '') + '" title="' + s.s + '"></i>';
      }).join('') + '</div>' +
      '<svg viewBox="0 0 ' + TREE.W + ' ' + TREE.H + '" class="grow-svg' + (n >= 30 ? ' done30' : '') + '" role="group" aria-label="' + esc(title) + ': 잎 ' + n + '장, 열매 ' + Math.min(4, Math.max(0, rs.wishLeft != null ? rs.wishLeft : (rs.wishes || 0))) + '개">' + treeSvg(rs) + '</svg>' +
      (lead ? '<p class="grow-t">' + lead + '</p>' : '') +
      (goals.length ? '<div class="grow-goals">' + goals.slice(0, 1).map(function (g) { return '<span>' + g + '</span>'; }).join('') + '</div>' : '') +
      '<div class="grow-legend">' + legend.filter(function (l) { return l[2]; }).map(function (l) {
        return '<span><i class="sw ' + l[0] + '"></i>' + l[1] + '</span>';
      }).join('') + '</div>' +
      (n > 0 ? '<p class="fineprint grow-tip">잎을 누르면 그날 사진이 보여요</p>' : '') +
      (calm >= 2 ? '<div class="calm-line"><span>' + ic('heart', 13) + ' 잔소리 없이 <b>' + calm + '일째</b></span>' +
        '<button class="linkbtn" data-act="calm-share">자랑하기</button></div>' : '') +
      '</section>';
  }

  /* v3.3 : 아침 요약 — 어제를 놓쳤으면 한 줄로 알려 주고 오늘 할 일로 이어 준다 (안심핑 #9) */
  /* v3.9b P0-3 : 이틀 연속 놓쳤으면 한 줄이 아니라 카드로 붙잡는다 (인앱만 · 서버·푸시 없음) */
  function missRunCard(rs) {
    var t = rs.todayDay;
    if (rs.missRun < 2 || (t.rec && (t.rec.check || t.rec.skip)) || rs.pausedNow) return '';
    var n = rs.missRun, nTxt = n === 2 ? '이틀' : n + '일';
    if (App.role === 'challenger') {
      return '<section class="card miss-card fade-up" role="note">' +
        '<p class="mc-kicker">' + ic('clock', 14) + ' ' + nTxt + ' 놓쳤어요</p>' +
        '<p class="mc-title">오늘 한 칸이면 다시 이어져요</p>' +
        '<p class="mc-sub">놓친 날은 지나갔어요. 오늘 한 번이 다음 연속의 1일차예요.</p>' +
        '<div class="mc-row"><button class="cta" data-act="check">' + ic('check', 16) + ' 지금 인증</button>' +
        '<button class="gbtn" data-act="pause-open">' + ic('moon', 15) + ' 3일 쉼표 부탁</button></div>' +
      '</section>';
    }
    var who = nameOf('challenger');
    return '<section class="card miss-card sp fade-up" role="note">' +
      '<p class="mc-kicker">' + ic('clock', 14) + ' ' + esc(josa(who, '이', '가')) + ' ' + nTxt + '째 조용해요</p>' +
      '<p class="mc-title">찌르기보다 한마디</p>' +
      '<p class="mc-sub">혼내는 말보다 “오늘 한 칸이면 돼”가 다시 시작하게 해요.</p>' +
      '<div class="mc-row"><button class="cta" data-act="ping-care">' + ic('heart', 15) + ' 응원 한마디</button>' +
      '<button class="gbtn" data-act="nudge">' + ic('zap', 15) + ' 찌르기</button></div>' +
    '</section>';
  }
  function yesterdayLine(rs) {
    if (rs.over || rs.beforeStart || !rs.todayDay || isWitness()) return '';
    if (rs.missRun >= 2) return missRunCard(rs);
    var yk = addDays(rs.today, -1), yd = null;
    for (var i = 0; i < rs.days.length; i++) if (rs.days[i].date === yk) { yd = rs.days[i]; break; }
    if (!yd || yd.status !== 'miss') return '';
    var kid = App.role === 'challenger';
    return '<p class="yday-line" role="note">' + ic('clock', 14) + '<span>' +
      (kid ? '어제는 놓쳤어요. 오늘부터 다시!' : esc(josa(nameOf('challenger'), '이', '가')) + ' 어제는 인증을 못 했어요. 다그치기보다 오늘 응원 한마디가 좋아요.') +
      ' · 남은 건너뛰기 ' + rs.skipLeft + '번</span></p>';
  }

  /* v3.3 : 부모도 거는 약속 — 아이만 하는 계약이 아니라는 걸 매일 보이게 */
  /* v3.9c 킥2 : 오늘의 물건 — 계약 1~30일차마다 하나 (날짜 순번으로 고정 = 두 기기 같음).
     이미지 인식은 없다 : 부모 눈 + 앨범 배지 + 라벨로 '어제 사진이면 티가 나는' 구조 */
  var ITEMS = ['숟가락', '신발', '리모컨', '물컵', '시계', '연필', '양말', '베개', '칫솔', '우산',
    '휴지', '지우개', '모자', '젓가락', '수건', '가방', '동전', '빗', '이불', '냄비',
    '공책', '가위', '머리끈', '텀블러', '그릇', '달력', '충전기', '인형', '손톱깎이', '열쇠'];
  function itemOf(i) { return ITEMS[((Math.max(1, Number(i) || 1) - 1) % 30 + 30) % 30]; }
  function itemToday(rs) {
    return rs && rs.verifyEff === 'photo' && rs.todayDay ? itemOf(rs.todayDay.i) : '';
  }

  /* v3.9c 킥3 : 보류권 — 부모가 자기 약속을 어긴 날, 아이가 그날 확인 도장을 보류 (계약당 1회).
     부모가 사과 한마디를 남기면 풀리고, 그때 도장을 찍을 수 있다. 돈·정산은 건드리지 않는다 */
  function holdBlock(rs) {
    if (!rs || !rs.cfg.pledge || rs.beforeStart || isWitness()) return '';
    var sp = nameOf('sponsor'), kid = nameOf('challenger');
    var why = '<span class="hd-why">' + esc(sp) + '의 약속 “' + esc(rs.cfg.pledge) + '”' + (rs.hold && rs.hold.note ? ' · ' + esc(rs.hold.note) : '') + '</span>';
    if (rs.holdOn) {
      if (App.role === 'sponsor') {
        return '<section class="card hold-card on fade-up" role="note">' +
          '<p class="hd-k">' + ic('lock', 14) + ' ' + esc(josa(kid, '이', '가')) + ' ' + fmtMD(rs.hold.date) + ' 도장을 보류했어요</p>' +
          '<p class="hd-t">이유 : ' + why + '</p>' +
          '<p class="hd-s">사과 한마디를 남기면 풀리고, 그때 확인 도장을 찍을 수 있어요. 돈·정산은 그대로예요.</p>' +
          (canWrite() ? '<button class="cta" data-act="holdoff-open">' + ic('heart', 15) + ' 사과 한마디 남기기</button>' : '') +
        '</section>';
      }
      return '<section class="card hold-card on fade-up" role="note">' +
        '<p class="hd-k">' + ic('lock', 14) + ' ' + fmtMD(rs.hold.date) + ' 도장을 보류했어요</p>' +
        '<p class="hd-s">' + esc(josa(sp, '이', '가')) + ' 사과 한마디를 남기면 풀려요. 이유 : ' + why + '</p>' +
      '</section>';
    }
    if (rs.hold && rs.holdOff) {
      /* 풀린 뒤 사흘 동안만 사과 한마디를 보여 준다 */
      if (rs.over || diffDays(rs.hold.date, rs.today) > 3) return '';
      return '<p class="hold-done">' + ic('heart', 13) + '<span><b>' + esc(sp) + '의 사과</b> “' + esc(rs.holdOff.note) + '” · ' + fmtMD(rs.hold.date) + ' 보류 풀림</span></p>';
    }
    /* 아직 안 썼음 : 아이가 오늘 인증했고, 오늘 도장이 아직이면 보류할 수 있다 */
    var t = rs.todayDay;
    if (App.role !== 'challenger' || rs.over || !canWrite() || !t || !(t.rec && t.rec.check) || rs.todayApproved) return '';
    return '<p class="hold-offer"><span>' + esc(josa(sp, '이', '가')) + ' 오늘 약속을 못 지켰다면</span>' +
      '<button class="linkbtn" data-act="hold-open">' + ic('lock', 13) + ' 오늘 도장 보류 <em>계약에 1번</em></button></p>';
  }
  function holdSheet() {
    var rs = roomState(); if (!rs || !rs.todayDay) return;
    if (rs.hold) { toast('보류권은 계약에 한 번만 쓸 수 있어요'); return; }
    var sp = nameOf('sponsor');
    openSheet(
      '<div class="sheet-head"><h3>' + ic('lock', 17) + ' 오늘 도장 보류</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<p class="slead">' + esc(sp) + '의 약속 <b>“' + esc(rs.cfg.pledge) + '”</b>' + josaOnly(rs.cfg.pledge, '을', '를') + ' 오늘 못 지켰다면, 오늘 확인 도장을 잠시 멈춰요.</p>' +
      '<ul class="defer-rules">' +
        '<li><b>풀리면</b><span>' + esc(josa(sp, '이', '가')) + ' 사과 한마디를 남기면 풀리고 그때 도장을 찍어요</span></li>' +
        '<li><b>그대로</b><span>오늘 인증 · 모은 ' + (isTicket(rs) ? '보상 칸' : '돈') + ' · 정산은 바뀌지 않아요</span></li>' +
        '<li><b>한 번만</b><span>이 계약에서 딱 한 번 쓸 수 있어요</span></li>' +
      '</ul>' +
      '<input class="memo-input" id="holdNote" maxlength="40" autocomplete="off" placeholder="무슨 일이 있었는지 (안 써도 돼요)">' +
      '<button class="cta" data-act="hold-send">' + ic('lock', 15) + ' 오늘 도장 보류하기</button>' +
      '<button class="ghost" data-act="close">괜찮아요</button>'
    );
  }
  function holdOffSheet() {
    var rs = roomState(); if (!rs || !rs.holdOn) return;
    var quick = ['미안해, 약속 못 지켰어', '내일은 꼭 지킬게', '말해 줘서 고마워'];
    openSheet(
      '<div class="sheet-head"><h3>' + ic('heart', 17) + ' 사과 한마디</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<p class="slead">' + esc(nameOf('challenger')) + ' 화면에 그대로 보여요. 남기면 ' + fmtMD(rs.hold.date) + ' 보류가 풀려요.</p>' +
      '<div class="chips">' + quick.map(function (q) { return '<button class="chip" data-act="holdoff-quick" data-note="' + esc(q) + '">' + esc(q) + '</button>'; }).join('') + '</div>' +
      '<input class="memo-input" id="holdOffNote" maxlength="40" autocomplete="off" placeholder="사과 한마디 (꼭 써 주세요)">' +
      '<button class="cta" data-act="holdoff-send">사과하고 보류 풀기</button>'
    );
  }
  function sendHold() {
    var rs = roomState(); if (!rs || !rs.todayDay) return;
    if (rs.hold) { toast('보류권은 계약에 한 번만 쓸 수 있어요'); return; }
    if (!rs.cfg.pledge) { toast('부모 약속이 있는 계약에서만 쓸 수 있어요'); return; }
    if (!(rs.todayDay.rec && rs.todayDay.rec.check)) { toast('오늘 인증한 뒤에 보류할 수 있어요'); return; }
    var el = document.getElementById('holdNote');
    Sync.send({ k: 'hold', date: rs.todayDay.date, note: V30.clean(el ? el.value : '', 40) });
    track('hold');
    closeSheet();
    toast('오늘 도장을 보류했어요 · ' + nameOf('sponsor') + ' 화면에 떠요', true);
  }
  function sendHoldOff() {
    var rs = roomState(); if (!rs || !rs.holdOn) return;
    var el = document.getElementById('holdOffNote');
    var note = V30.clean(el ? el.value : '', 40);
    if (!note) { toast('사과 한마디를 써 주세요'); if (el) el.focus(); return; }
    Sync.send({ k: 'hold_off', date: rs.hold.date, note: note });
    track('hold_off');
    closeSheet();
    toast('보류를 풀었어요 · 이제 확인 도장을 찍을 수 있어요', true);
  }

  function pledgeLine(rs) {
    if (!rs.cfg.pledge || rs.over) return '';
    return '<p class="pledge-line">' + ic('heart', 14) + '<span><b>' + esc(nameOf('sponsor')) + '의 약속</b> ' + esc(rs.cfg.pledge) + '</span></p>';
  }
  function todayBlock(rs) {
    if (rs.over) return endedCard(rs);
    if (rs.beforeStart) return beforeStartCard(rs);
    if (rs.pausedNow || !rs.todayDay) return pausedDayCard(rs);
    if (App.role === 'sponsor') return sponsorBlock(rs);
    var t = rs.todayDay;
    var isDone = t.rec && t.rec.check;
    var isSkip = t.rec && t.rec.skip;
    if (isDone) return doneTodayCard(rs, t);
    if (isSkip) return skipTodayCard(rs, t);
    return emptyTodayCard(rs, t);
  }

  /* v3.0 : 쉼표 중인 날 — 기록하지 않고 쉬는 날 */
  function pausedDayCard(rs) {
    return '<section class="card today-card fade-up">' +
      '<p class="tc-kicker">' + ic('moon', 13) + ' 쉼표 · 오늘은 기록하지 않아요</p>' +
      '<p class="tc-title">푹 쉬어 가요</p>' +
      '<p class="tc-sub">쉼표가 끝나면 다시 이어서 해요.</p>' +
      '<div class="done-foot"><span>지금까지 ' + rs.done + '일 인증</span><span class="day">' + (isTicket(rs) ? rs.done + ' / ' + rs.cfg.passDays + ' 보상 칸' : won(rs.saved) + '원') + '</span></div>' +
    '</section>';
  }

  function streakRow(rs) {
    if (!rs.streak && !rs.bestStreak) return '';
    return '<div class="streak-row">' +
      (rs.streak ? '<span class="sf">' + ic('flame', 13) + ' ' + rs.streak + '일 연속</span>' : '') +
      (rs.bestStreak > rs.streak ? '<span>최고 연속 ' + rs.bestStreak + '일</span>' : '') +
      (rs.weekTotal ? '<span class="sw">이번 주 ' + rs.weekDone + '/' + rs.weekTotal + '</span>' : '') +
      '<span class="sg">목표 ' + rs.cfg.passDays + '일 중 ' + rs.done + '일</span>' +
      (rs.wishes ? '<span class="swish">' + ic('gift', 12) + ' 소원권 ' + rs.wishes + '장</span>' : '') +
    '</div>';
  }

  /* v2.5 : 자정까지 남은 시간 — 오늘 기록이 없을 때만 */
  function countdownLine(rs) {
    if (rs.over || rs.beforeStart) return '';
    var t = rs.todayDay;
    if (t && t.rec && (t.rec.check || t.rec.skip)) return '';
    var ms = msToMidnight(), urgent = ms < 3600e3;
    return '<p class="countdown' + (urgent ? ' urgent' : '') + '" data-countdown="1">' +
      '<span class="cd-ico">' + ic('clock', 13) + '</span>' +
      '<span class="cd-txt">' + (urgent ? '자정까지 ' + fmtDur(ms) : '오늘 인증 마감까지 ' + fmtDur(ms)) + '</span>' +
      /* v3.9.8 : 남은 시간만으로는 '언제까지'인지 감이 안 온다 — 끝나는 시각을 괄호로 같이 적는다 (초등 아이도 바로 이해) */
      '<span class="cd-when">(오늘 밤 12시까지)</span>' +
      (ms < 600000 ? '<span class="cd-tip">자정이 지나면 오늘 칸은 못 채워요</span>' : '') + '</p>';
  }
  function paintCountdown() {
    var el = document.querySelector('[data-countdown] .cd-txt');
    if (!el) return;
    var ms = msToMidnight(), urgent = ms < 3600e3;
    el.textContent = (urgent ? '자정까지 ' : '오늘 인증 마감까지 ') + fmtDur(ms);
    var box = el.parentNode;
    if (box && box.classList) box.classList.toggle('urgent', urgent);
  }

  /* ============================================================
     v3.9.5 — 30일 여정 예고 (7일차 첫 주 체크 · 15일차 반환점 · 성공 기준일 보상 달성선)
     시작 전·홈·계약서에 '언제 무슨 일이 생기는지'를 세 칸으로 미리 보여 준다.
     ============================================================ */
  /* v3.9.9 : 보상 규칙은 화면마다 다른 말을 하지 않는다 — 한 곳에서 만들어 모든 화면이 같은 문장을 쓴다.
     실제 계산 : 채운 날만큼 하루 금액이 쌓이고(성공 기준과 상관없이 계속), 성공 기준을 채우면 완주 도장(+완주 보너스).
     보상 티켓(하루 0원)만 성공 기준에서 열린다. */
  function ruleLine(cfg) {
    if (!cfg) return '채운 날만큼 하루 금액이 쌓이고, 성공 기준을 채우면 완주 도장과 보너스도 함께예요.';
    var pass = Math.max(1, Math.min(30, Math.round(Number(cfg.passDays)) || 27));
    var per = Math.max(0, Number(cfg.perDay) || 0);
    if (!per) return '성공 기준 ' + pass + '일을 채우면 「' + ticketOf(cfg) + '」 보상이 열려요 · 못 채우면 열리지 않아요.';
    return '채운 날만큼 하루 ' + won(per) + '원이 쌓여요. 성공 기준 ' + pass + '일을 채우면 완주 도장' +
      (cfg.bonus ? '과 완주 보너스' : '') + '도 함께예요.';
  }

  function journeySteps(cfg) {
    cfg = cfg || {};
    var passDays = Math.max(1, Math.min(30, Math.round(Number(cfg.passDays)) || 27));
    var ticket = !(Number(cfg.perDay) > 0);
    var last;
    if (ticket) last = '「' + ticketOf(cfg) + '」가 열리는 날 · 목표 ' + passDays + '일';
    else if (passDays >= 30) last = '하루도 빠짐없이 30일 — 완주 도장을 찍는 날';
    else last = '성공 기준 ' + passDays + '일 · 남은 ' + (30 - passDays) + '일도 채우면 그만큼 더 쌓여요';
    var steps = [
      { d: 7, title: '첫 주 체크', short: '첫 주 체크', sub: '7일 연속이면 소원권 1장 · 습관이 붙는 첫 고비', icon: 'flame' },
      { d: 15, title: '반환점', short: '반환점', sub: '30일의 절반 — 여기까지 오면 끝이 보여요', icon: 'medal' },
      { d: passDays, title: '최종 보상 달성선', short: '보상 달성선', sub: last, icon: 'gift' }
    ];
    /* 성공 기준이 7·15일이면 같은 날 두 칸이 되지 않게 한 줄로 합친다 */
    var seen = {}, out = [];
    steps.sort(function (a, b) { return a.d - b.d; }).forEach(function (s) {
      if (seen[s.d]) { seen[s.d].sub += ' · 이날 완주 도장도 함께'; return; }
      seen[s.d] = s; out.push(s);
    });
    return out;
  }

  function journeyCard(cfg, rs) {
    var steps = journeySteps(cfg);
    var cur = rs ? (rs.beforeStart ? 0 : Math.min(30, rs.elapsed + 1)) : 0;
    var rows = steps.map(function (s) {
      var st = '', when = '';
      if (rs) {
        if (rs.beforeStart) { st = 'ahead'; when = s.d + '일 뒤'; }
        else if (rs.over || cur > s.d) { st = 'past'; when = '지났어요'; }
        else if (cur === s.d) { st = 'today'; when = '오늘'; }
        else { st = 'ahead'; when = (s.d - cur) + '일 뒤'; }
      }
      return '<li class="j-row' + (st ? ' ' + st : '') + '">' +
        '<span class="j-dot" aria-hidden="true">' + (st === 'past' ? ic('check', 14) : String(s.d)) + '</span>' +
        '<span class="j-tx"><span class="j-t"><b>' + s.d + '일차 · ' + s.title + '</b>' +
          (when ? '<span class="j-when">' + when + '</span>' : '') + '</span>' +
          '<span class="j-sub">' + s.sub + '</span></span></li>';
    }).join('');
    var head = steps.map(function (s) { return s.d; }).join(' · ') + '일차';
    return '<section class="card j-card fade-up" aria-label="30일 여정 예고">' +
      '<div class="share-head"><b>' + ic('flame', 15) + ' 30일 여정</b><span>' + head + '</span></div>' +
      '<ol class="j-list">' + rows + '</ol></section>';
  }

  /* 홈 첫 화면용 — 한 줄로 7 · 15 · 27일차만 */
  function journeyStrip() {
    var steps = journeySteps({ passDays: 27, perDay: 5000 });
    return '<div class="jstrip" role="list" aria-label="30일 여정 미리보기">' +
      steps.map(function (s) {
        return '<div class="js-e" role="listitem"><b>' + s.d + '일차</b><span>' + s.short + '</span></div>';
      }).join('') + '</div>' +
      '<p class="jstrip-cap">7일 연속이면 소원권, ' + ruleLine() + '</p>';
  }

  /* v2.5 : 마일스톤 배지 — 3 · 7 · 15 · 21 · 30일 */
  function milestoneRow(rs) {
    var items = rs.badges.map(function (b) {
      return '<div class="ms' + (b.got ? ' got' : '') + '" title="' + esc(b.sub) + '">' +
        '<span class="ms-dot" aria-hidden="true">' + (b.got ? ic('check', 12) : String(b.d)) + '</span>' +
        '<span class="ms-l">' + b.label + '</span></div>';
    }).join('');
    return '<section class="card ms-card fade-up" aria-label="마일스톤 배지">' +
      '<div class="ms-head"><b>도전 배지</b><span>30일 중 ' + rs.done + '일' + (rs.nextBadge ? '' : ' · 모두 달성') + '</span></div>' +
      '<div class="ms-row">' + items + '</div>' +
      wishLine(rs) +
      (rs.nextBadge && !rs.over ? '<p class="ms-tip">' + ic('spark', 12) + '<span>' + rs.nextBadge.d + '일 인증 배지까지 ' + Math.max(0, rs.nextBadge.d - rs.done) + '일 남았어요</span></p>' : '') +
    '</section>';
  }

  /* v3.1 : 소원권 — 연속 7일마다 1장. 30일을 기다리지 않는 중간 보상 */
  function wishLine(rs) {
    if (rs.beforeStart) return '';
    var kid = App.role === 'challenger';
    var got = rs.wishes || 0;
    var left = rs.over ? 0 : rs.toNextWish;
    var used = rs.wishesUsed || 0;
    var remain = Math.max(0, got - used);
    var canUse = App.role === 'sponsor' && canWrite() && remain > 0;
    return '<div class="wish-line" role="note">' + ic('gift', 15) +
      '<span>' + (got
        ? '<b>소원권 ' + got + '장</b>' + (used ? ' · 쓴 ' + used + '장 · 남은 <b>' + remain + '장</b>' : '') +
          ' · ' + (kid ? '부모님께 보여 주고 소원을 말해요' : esc(nameOf('challenger')) + '의 소원 하나를 들어줄 차례예요')
        : '<b>7일 연속</b>이면 소원권 1장') +
      (left && !rs.over ? ' · <span style="white-space:nowrap">다음 소원권까지 ' + left + '일</span>' : '') + '</span>' +
      (canUse ? '<button class="linkbtn" data-act="wish-use" data-n="1">썼어요</button>' : '') +
      (remain > 0 ? '<button class="linkbtn" data-act="wish-print">종이로 인쇄</button>' : '') +
    '</div>';
  }

  /* ============================================================
     v3.2 — 부모 확인 도장 · 가족 증인 · 형제 팀 · 소원권 · 편지
     ============================================================ */
  /* V32-106~111 : 부모 확인 도장 */
  function confirmCard(rs, where) {
    if (!rs || rs.beforeStart || rs.over || rs.pausedNow) return '';
    var t = rs.todayDay;
    if (!t || !(t.rec && t.rec.check)) return '';
    var done = !!rs.todayApproved;
    if (rs.holdOn && rs.hold.date === t.date) return '';     /* v3.9c : 보류 중엔 holdBlock 이 대신 보인다 */
    var item = t.rec.check.item;
    if (App.role === 'sponsor') {
      if (!canWrite()) return '';
      return '<div class="confirm-card' + (done ? ' on' : '') + '" role="group" aria-label="부모 확인 도장">' +
        '<span class="cf-ico">' + ic(done ? 'check' : 'eye', 20) + '</span>' +
        '<div><p class="cf-t">' + (done ? '오늘 인증을 확인했어요' : '오늘 인증, 확인했나요?') + '</p>' +
          '<p class="cf-d">' + (done ? esc(nameOf('challenger')) + '에게 ‘확인했어요’가 보여요 · 지금까지 ' + rs.approvalCount + '일 확인' : (item ? '오늘의 물건 <b>' + esc(item) + '</b>' + josa(item, '이', '가').slice(item.length) + ' 사진에 보이나요? ' : '') + '한 번 누르면 아이 화면에 ‘' + esc(josa(nameOf('sponsor'), '이', '가')) + ' 오늘 인증을 봤어요’가 떠요') + '</p></div>' +
        '<span class="cf-act"><button data-act="' + (done ? 'approve-undo' : 'approve') + '" data-date="' + t.date + '"' + (App.confirmBusy ? ' disabled' : '') + '>' + (done ? '취소' : '확인 도장') + '</button></span>' +
        approveRetryBand(t.date) +
      '</div>';
    }
    if (App.role === 'challenger' && done) {
      return '<p class="confirm-badge">' + ic('check', 12) + ' ' + esc(josa(nameOf('sponsor'), '이', '가')) + ' 오늘 인증을 봤어요</p>';
    }
    return '';
  }

  /* v3.9.4 P0-2 : 서버가 아직 받지 않은 확인 도장 — 성공으로 단정하지 않고 상태를 남긴다 */
  function approveRetryBand(date) {
    var r = Sync.approveRetryOf(date);
    if (!r) return '';
    if (r.failed) return '<p class="cf-retry fail" role="status"><span>' + ic('shield', 12) + ' 아직 ' + esc(vWords('아이')) + ' 폰에 전달되지 않았어요</span> ' +
      '<button class="linkbtn" data-act="approve-resend">다시 보내기</button></p>';
    return '<p class="cf-retry" role="status"><span>' + ic('clock', 12) + ' 도장은 찍혔어요 · ' + esc(vWords('아이')) + ' 인증이 올라오면 자동으로 전달돼요</span></p>';
  }

  function sendApprove(date, undo) {
    if (App.confirmBusy) return;
    var rs = roomState(); if (!rs || !date) return;
    /* V32-108 : 오늘 인증한 날에만 도장을 찍을 수 있다 (지난 날·미인증 방지) */
    var day = null;
    for (var i = 0; i < rs.days.length; i++) if (rs.days[i].date === date) day = rs.days[i];
    if (!day || !(day.rec && day.rec.check)) { toast('인증한 날만 찍을 수 있어요'); return; }
    /* v3.9c 킥3 : 보류된 날은 사과 한마디가 먼저 */
    if (!undo && rs.holdOn && rs.hold.date === date) { toast('보류된 날이에요 · 사과 한마디를 먼저 남겨 주세요'); return; }
    /* v3.9.3 : 부모도 첫 확인 도장 전에 한 번 서명 (아이의 첫 인증 전 서명과 같은 규칙) */
    if (!undo && App.role === 'sponsor' && !signedRole(rs, 'sponsor')) { App.pendingApprove = date; firstSignSheet(); return; }
    App.confirmBusy = true;
    Sync.send({ k: undo ? 'approve_undo' : 'approve', date: date });
    track(undo ? 'approve_undo' : 'approve');
    toast(undo ? '확인 도장을 취소했어요' : '확인 도장을 찍었어요', true);
    try { navigator.vibrate && navigator.vibrate(18); } catch (e) {}
    setTimeout(function () { App.confirmBusy = false; }, 500);
  }

  /* V32-117~120 : 형제·자매 팀 도장 (같은 기기에 있는 두 계약을 이어 계산) */
  function teamKey(room) { return 'jaksim301:team:' + room; }
  function teamLinkOf(room) {
    try { var v = JSON.parse(localStorage.getItem(teamKey(room)) || 'null'); return v && v.partner ? v.partner : ''; } catch (e) { return ''; }
  }
  function setTeamLink(room, partner) {
    try {
      localStorage.setItem(teamKey(room), JSON.stringify({ partner: partner, at: Date.now() }));
      if (partner) localStorage.setItem(teamKey(partner), JSON.stringify({ partner: room, at: Date.now() }));
    } catch (e) {}
  }
  function clearTeamLink(room) {
    var p = teamLinkOf(room);
    try { localStorage.removeItem(teamKey(room)); if (p) localStorage.removeItem(teamKey(p)); } catch (e) {}
  }
  function roomOps(room) {
    try { return JSON.parse(localStorage.getItem('jaksim301:ops:' + room) || '[]') || []; } catch (e) { return []; }
  }
  function teamStats(rs, partnerId) {
    var pst = derive(roomOps(partnerId));
    var n = 0, today = !!(pst.rec && pst.rec[rs.today] && pst.rec[rs.today].check);
    rs.days.forEach(function (d) {
      if (!(d.rec && d.rec.check)) return;
      if (pst.rec[d.date] && pst.rec[d.date].check) n++;
    });
    return { stamps: n, today: today, goal: pst.cfg ? pst.cfg.goal : '', name: pst.cfg && pst.cfg.names ? pst.cfg.names.challenger : '' };
  }
  function teamCard(rs) {
    if (App.room === 'demo301' || rs.beforeStart || rs.over || rs.pausedNow) return '';
    if (vocab()) return '';                          /* v3.9.3 : 형제·자매 팀 도장은 아이 계약에만 */
    if (App.role === 'witness') return '';
    var partnerId = teamLinkOf(App.room);
    var list = mineList().filter(function (m) { return m.id !== App.room && !m.over; });
    if (!partnerId && list.length < 1) return '';
    if (!partnerId) {
      return '<section class="card team-card fade-up">' +
        '<div class="team-head"><span class="th-ico">' + ic('team', 18) + '</span><div><b style="font-size:14px">형제·자매 팀 도장</b>' +
          '<p class="cf-d">둘 다 인증한 날 팀 도장이 붙어요.</p></div></div>' +
        '<button class="gbtn" style="margin-top:10px" data-act="team-open">' + ic('team', 15) + ' 형제 계약과 이어 두기</button>' +
      '</section>';
    }
    var pr = null;
    var all = mineList();
    for (var i = 0; i < all.length; i++) if (all[i].id === partnerId) pr = all[i];
    if (!pr) return '';
    var ts = teamStats(rs, partnerId);
    var mineToday = !!(rs.todayDay && rs.todayDay.rec && rs.todayDay.rec.check);
    var both = mineToday && ts.today;
    return '<section class="card team-card fade-up">' +
      '<div class="team-head"><span class="th-ico">' + ic('team', 18) + '</span><div><b style="font-size:14px">형제·자매 팀</b>' +
        '<p class="cf-d">' + esc(rs.cfg.names && rs.cfg.names.challenger || '') + ' · ' + esc(ts.name || pr.names && pr.names.challenger || '형제') + ' — 둘 다 오늘 인증하면 팀 도장</p></div></div>' +
      (both ? '<p class="team-stamp">' + ic('check', 13) + ' 오늘 팀 도장 · 함께 ' + ts.stamps + '개</p>' :
        '<p class="cf-d" style="margin-top:8px">' + (mineToday ? esc(ts.name || '형제') + '의 오늘 인증을 기다려요' : '내 오늘 인증을 먼저 채우면 팀 도장이 보여요') + ' · 지금까지 팀 도장 ' + ts.stamps + '개</p>') +
      '<button class="linkbtn" style="margin-top:6px" data-act="team-unlink">이어 두기 해제</button>' +
    '</section>';
  }
  function teamSheet() {
    var rs = roomState(); if (!rs) return;
    var list = mineList().filter(function (m) { return m.id !== App.room && !m.over; });
    openSheet(
      '<div class="sheet-head"><h3>' + ic('team', 17) + ' 형제·자매 팀</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<p class="slead">이 기기의 다른 계약과 이으면, 둘 다 인증한 날 팀 도장이 붙어요.</p>' +
      (list.length ? list.map(function (m) {
        return '<div class="team-pick"><div><p class="tp-n">' + esc(m.goal || '계약') + '</p>' +
          '<p class="tp-d">' + esc((m.names && m.names.challenger) || '') + ' · ' + (Number(m.perDay) > 0 ? '하루 ' + won(m.perDay) + '원' : '보상 티켓') + '</p></div>' +
          '<button class="gbtn sm" data-act="team-link" data-room="' + esc(m.id) + '">이어 두기</button></div>';
      }).join('') : '<p class="empty-note">이 기기에 다른 계약이 없어요.</p>') +
      '<p class="fineprint">두 계약이 이 기기에 있어야 해요.</p>' +
      '<button class="gbtn" data-act="close">닫기</button>'
    );
  }

  /* ============================================================
     v3.4 — 안심핑 검토 보류분 (서버 웹 푸시 · 증인 링크 여러 개 · 열람 기록 · 부모 복구 코드)
     모두 v3.4 SQL 이 없으면 조용히 숨는다 (함수 없음 = 'nofunc').
     ============================================================ */
  var V34 = {
    myRole: function () { return ownRole(App.room) || ''; },
    myToken: function () { var r = this.myRole(); return r ? exactToken(App.room, r) : ''; },

    /* ---------- 열람 기록 (안심핑 #41) ---------- */
    seen: function () {
      if (!App.room || App.room === 'demo301' || Sync.status === 'denied') return;   /* 열쇠가 맞지 않는 방엔 부르지 않는다 */
      var k = 'jaksim301:seen:' + App.room;
      try { if (localStorage.getItem(k) === App.todayKey) return; } catch (e) {}
      var tk = this.myToken(); if (!tk) return;
      rpc('jaksim_seen', { p_room: App.room, p_token: tk }).then(function (r) {
        if (r && r.ok) { try { localStorage.setItem(k, App.todayKey); } catch (e) {} }
      });
    },
    loadViews: function () {
      var self = this, tk = this.myToken(), role = this.myRole();
      if (!tk || role === 'witness' || App.room === 'demo301' || Sync.status === 'denied') return;
      if (App.viewsFor === App.room) return;
      App.viewsFor = App.room;
      rpc('jaksim_views', { p_room: App.room, p_token: tk }).then(function (r) {
        if (r && r.ok && Array.isArray(r.list)) { App.views = r.list; render(); }
      });
    },
    viewsLine: function () {
      if (isWitness() || App.room === 'demo301' || App.viewsFor !== App.room) return '';
      if (!App.views || !App.views.length) {
        /* v3.5 : 증인은 있는데 아직 아무도 안 열었으면 그 사실을 알려 준다 (빈 줄로 사라지지 않게) */
        if (!(App.witnessList || []).some(function (w) { return w.active; })) return '';
        return '<p class="views-line soft">' + ic('eye', 13) + ' 아직 증인이 안 봤어요 <button class="linkbtn" data-act="witness-open">증인 링크 보기</button></p>';
      }
      var latest = {}, count = {};
      App.views.forEach(function (v) { var w = String(v.who || '가족'); count[w] = (count[w] || 0) + (Number(v.n) || 1); if (!latest[w] || v.at > latest[w]) latest[w] = v.at; });
      var names = Object.keys(latest).sort(function (a, b) { return latest[b] - latest[a]; }).slice(0, 3);
      return '<p class="views-line">' + ic('eye', 13) + ' ' + names.map(function (n) {
        return '<b>' + esc(n) + '</b> ' + ago(latest[n]) + (count[n] > 1 ? ' · ' + count[n] + '번' : '');
      }).join(' · ') + ' 봤어요 <button class="linkbtn" data-act="witness-open">증인 링크 관리</button></p>';
    },
    /* v3.5 : 링크 기한을 사람이 읽는 말로 — 남은 날·만료·해제 */
    expiryText: function (w) {
      if (!w || w.active === false) return w && w.expires ? fmtMD(dateKey(new Date(w.expires))) + '까지였어요' : '닫힘';
      if (!w.expires) return '기한 없음';
      var left = Math.ceil((Number(w.expires) - Date.now()) / 86400000);
      if (left <= 0) return '오늘까지';
      return fmtMD(dateKey(new Date(w.expires))) + '까지 · D-' + left;
    },

    /* ---------- 증인 링크 여러 개 (안심핑 #27 · #34 기한 · #35 해제 시 구독 삭제) ---------- */
    witnessSheet: async function () {
      if (App.room === 'demo301') { toast('데모 방에서는 증인 링크를 만들 수 없어요'); return; }
      if (App.role !== 'sponsor' || !canWrite()) { toast('부모(응원자) 화면에서 만들 수 있어요'); return; }
      openSheet('<div class="sheet-head"><h3>' + ic('users', 17) + ' 가족 증인</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div><p class="slead">불러오는 중…</p>');
      var tk = this.myToken();
      var r = await rpc('jaksim_witness_list', { p_room: App.room, p_token: tk });
      if (r && r.err === 'nofunc') { witnessShareSheet(); return; }           /* v3.4 SQL 전: 예전 한 개 방식 */
      if (!r || !r.ok) { toast('지금은 증인 목록을 불러오지 못했어요', false, 'error'); closeSheet(); return; }
      App.witnessList = r.list || [];
      var v = await rpc('jaksim_views', { p_room: App.room, p_token: tk });
      App.views = (v && v.ok && v.list) || App.views || [];
      if (document.getElementById('sheet').hidden) return;   /* 불러오는 동안 닫았으면 다시 띄우지 않는다 */
      this.renderWitnessSheet();
    },
    renderWitnessSheet: function () {
      var list = App.witnessList || [];
      var active = list.filter(function (w) { return w.active; });
      var links = tokenStore(App.room).wlinks || {};
      var rows = list.map(function (w) {
        var exp = this.expiryText(w);
        var seen = w.active ? (w.seen ? '마지막으로 봄 ' + ago(w.seen) : '아직 안 열어 봤어요') : '지금은 열 수 없어요';
        return '<div class="wl-row' + (w.active ? '' : ' off') + '"><div><p class="wl-n">' + esc(w.who || '가족') +
          '<span class="wl-num">' + (w.id === 0 ? '첫 링크' : '#' + w.id) + '</span></p>' +
          '<p class="wl-d">' + seen + ' · ' + exp + '</p></div>' +
          (w.active ? '<span class="wl-acts">' + (links[w.id]
            ? '<button class="gbtn sm" data-act="wl-copy" data-id="' + w.id + '">링크 복사</button>'
            : '<span class="wl-note">이 기기에서 만든 링크가 아니에요</span>') +
            '<button class="linkbtn" data-act="wl-extend" data-id="' + w.id + '">기한 +60일</button>' +
            '<button class="linkbtn danger" data-act="wl-revoke" data-id="' + w.id + '">해제</button></span>' : '') + '</div>';
      }, this).join('');
      openSheet('<div class="sheet-head"><h3>' + ic('users', 17) + ' 가족 증인</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
        '<p class="slead">가족·친구처럼 지켜봐 줄 사람마다 링크를 따로 만들어요. <b>' + active.length + ' / 5명</b> · 60일 뒤 닫혀요 · 사진은 안 보여요.</p>' +
        (rows || '<p class="empty-note">아직 증인이 없어요. 아래에 호칭(예: 이모)을 적고 링크를 만들어 보내세요.</p>') +
        (active.length < 5
          ? '<div class="wl-add"><input class="input" id="wlWho" maxlength="8" placeholder="예: 이모" aria-label="증인 호칭 (8자)">' +
            '<button class="cta" data-act="wl-add">' + ic('plus', 15) + ' 링크 만들기</button></div>'
          : '<p class="soft-note">증인은 5명까지예요. 하나를 해제하면 새로 만들 수 있어요.</p>') +
        '<p class="fineprint">링크가 퍼진 것 같으면 \'해제\'를 누르세요. 바로 닫혀요.</p>');
    },
    /* v3.5 : 실수로 누르지 않게 확인 시트 (confirm 창 대신 — 화면과 같은 테마·44px) */
    revokeAsk: function (id) {
      var w0 = null;
      (App.witnessList || []).forEach(function (w) { if (String(w.id) === String(id)) w0 = w; });
      openSheet('<div class="sheet-head"><h3>' + ic('users', 17) + ' 증인 링크를 닫을까요?</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
        '<p class="slead">' + esc((w0 && w0.who) || '이 증인') + ' 링크로는 더 이상 볼 수 없어요. 새 링크는 언제든 만들 수 있어요.</p>' +
        '<button class="cta danger" data-act="wl-revoke-yes" data-id="' + esc(id) + '">링크 닫기</button>' +
        '<button class="gbtn" data-act="witness-open">그대로 두기</button>');
    },
    extendWitness: async function (id) {
      var r = await rpc('jaksim_witness_extend', { p_room: App.room, p_token: this.myToken(), p_id: Number(id), p_days: 60 });
      if (r && r.err === 'nofunc') { toast('지금은 기한을 늘릴 수 없어요 · 잠시 뒤 다시 해 주세요'); return; }
      if (!r || !r.ok) { toast(r && r.err === 'slow_down' ? '잠시 뒤에 다시 해 주세요' : '기한을 늘리지 못했어요', false, 'error'); return; }
      track('witness_extend');
      toast('링크 기한을 60일 더 늘렸어요', true);
      this.witnessSheet();
    },
    addWitness: async function () {
      var whoEl = document.getElementById('wlWho');
      var who = cleanText(whoEl ? whoEl.value : '', 8) || '가족';
      if (this._addBusy) return;   /* 두 번 눌러 증인 링크가 2개 생기지 않게 */
      this._addBusy = true;
      var w = newToken(), r;
      try { r = await rpc('jaksim_witness_add', { p_room: App.room, p_token: this.myToken(), p_w: w, p_who: who, p_days: 60 }); } finally { this._addBusy = false; }
      if (!r || !r.ok) {
        toast(r && r.err === 'too_many' ? '증인은 5명까지예요' : r && r.err === 'slow_down' ? '잠시 뒤에 다시 해 주세요' : '링크를 만들지 못했어요', false, 'error');
        return;
      }
      var tks = tokenStore(App.room);
      tks.wlinks = tks.wlinks || {};
      tks.wlinks[r.id] = w;
      saveTokens(App.room, tks);
      track('witness_add');
      openSheet(witnessShareHtml(w, true));
    },
    revokeWitness: async function (id) {
      var r = await rpc('jaksim_witness_revoke', { p_room: App.room, p_token: this.myToken(), p_id: Number(id) });
      if (!r || !r.ok) { toast('해제하지 못했어요', false, 'error'); return; }
      var tks = tokenStore(App.room);
      if (tks.wlinks) delete tks.wlinks[id];
      if (String(id) === '0') delete tks.witness;
      saveTokens(App.room, tks);
      track('witness_revoke');
      toast('그 링크를 닫았어요', true);
      this.witnessSheet();
    },

    /* ---------- 부모 복구 코드 (안심핑 #33) ---------- */
    newCode: function () {
      var al = '0123456789ABCDEFGHJKLMNPQRSTUVWXYZ', a = new Uint8Array(20), s = '';
      crypto.getRandomValues(a);
      for (var i = 0; i < 20; i++) s += al[a[i] % al.length];      /* 34자 — 0/O·1/I 헷갈림 줄임 */
      return s;
    },
    sha256: async function (t) {
      var buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t));
      return Array.from(new Uint8Array(buf)).map(function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
    },
    codeText: function (room, code) { return room + '-' + code.replace(/(.{5})(?=.)/g, '$1-'); },
    recoveryMadeKey: function () { return 'jaksim301:recoverymade:' + App.room; },
    recoverySheet: async function () {
      if (App.room === 'demo301' || this.myRole() !== 'sponsor') { toast('부모(응원자) 기기에서 만들 수 있어요'); return; }
      if (!(window.crypto && crypto.subtle)) { toast('이 브라우저에서는 복구 코드를 만들 수 없어요'); return; }
      /* v3.5 : 이미 만든 적이 있으면 새 코드가 예전 코드를 무효로 만든다는 걸 먼저 알린다.
         서버(v3.5 SQL)가 있으면 다른 기기에서 만든 코드도 알아챈다 */
      var made = '';
      try { made = localStorage.getItem(this.recoveryMadeKey()) || ''; } catch (e) {}
      var inf = await rpc('jaksim_recovery_info', { p_room: App.room, p_token: this.myToken() });
      if (inf && inf.ok && inf.has) made = inf.at ? fmtMD(dateKey(new Date(inf.at))) : '이전에 만든 코드';
      else if (inf && inf.ok && !inf.has) made = '';
      if (made) {
        openSheet('<div class="sheet-head"><h3>' + ic('key', 17) + ' 복구 코드를 새로 만들까요?</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
          '<p class="slead">새로 만들면 <b>예전 코드는 바로 못 써요</b>.</p>' +
          '<p class="fineprint">마지막으로 만든 때 ' + esc(made) + '</p>' +
          '<button class="cta" data-act="recovery-make-yes">새 코드 만들기</button>' +
          '<button class="gbtn" data-act="close">그대로 두기</button>');
        return;
      }
      this.makeRecovery();
    },
    makeRecovery: async function () {
      if (this._mkBusy) return;   /* 두 번 눌러 코드가 둘 생기면 화면의 코드와 서버의 코드가 어긋난다 */
      this._mkBusy = true;
      var code = this.newCode(), r;
      try { r = await rpc('jaksim_recovery_set', { p_room: App.room, p_token: this.myToken(), p_hash: await this.sha256(code) }); } finally { this._mkBusy = false; }
      if (r && r.err === 'nofunc') { toast('지금은 복구 코드를 만들 수 없어요 · 잠시 뒤 다시 해 주세요'); return; }
      if (!r || !r.ok) { toast(r && r.err === 'slow_down' ? '잠시 뒤에 다시 해 주세요' : '복구 코드를 만들지 못했어요', false, 'error'); return; }
      track('recovery_set');
      try { localStorage.setItem(this.recoveryMadeKey(), fmtMD(App.todayKey)); } catch (e) {}
      var txt = this.codeText(App.room, code);
      App.recoveryText = txt;
      openSheet('<div class="sheet-head"><h3>' + ic('key', 17) + ' 부모 복구 코드</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
        '<p class="slead">휴대폰을 바꿔도 이 코드로 부모 화면을 되찾아요. <b>지금 한 번만 보여요.</b> 적어 두세요.</p>' +
        '<div class="code-box" aria-label="복구 코드">' + esc(txt) + '</div>' +
        '<button class="cta" data-act="recovery-copy">' + ic('save', 16) + ' 코드 복사</button>' +
        '<p class="fineprint">한 번 쓰면 사라지고, 새로 만들면 예전 코드는 못 써요. 다른 사람에게 보내지 마세요.</p>');
    },
    recoverOpen: function () {
      openSheet('<div class="sheet-head"><h3>' + ic('key', 17) + ' 복구 코드로 열기</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
        '<p class="slead">부모 휴대폰을 바꿨다면, 만들어 둔 복구 코드를 <b>처음부터 끝까지 그대로</b> 붙여 넣어 주세요.</p>' +
        '<input class="input code-input" id="recIn" autocomplete="off" autocapitalize="characters" spellcheck="false" inputmode="text" placeholder="예) c1a2b3c4d5e6-ABCDE-FGHJK-LMNPQ" aria-label="복구 코드">' +
        '<button class="cta" data-act="recover-go">' + ic('key', 16) + ' 부모 화면 되찾기</button>' +
        '<p class="fineprint">틀린 코드는 1시간에 10번까지 넣을 수 있어요.</p>');
    },
    recoverGo: async function () {
      var el = document.getElementById('recIn');
      /* v3.5 : 붙여 넣은 값의 대소문자·공백·하이픈을 먼저 정리한다 (사람이 옮겨 적다 틀리는 부분) */
      var raw = String(el ? el.value : '').trim().replace(/[\u2010-\u2015]/g, '-');
      var m = /^([a-z0-9]{4,64})[-\s]+([0-9A-Za-z][0-9A-Za-z\-\s]{19,40})$/i.exec(raw);
      if (m) m[1] = m[1].toLowerCase();
      var code = m ? m[2].replace(/[-\s]/g, '').toUpperCase() : '';
      if (!m || code.length !== 20) { toast('코드 모양이 맞지 않아요 · 받은 코드 전체를 그대로 붙여 넣어 주세요'); return; }
      if (/[^0-9A-Z]/.test(code)) { toast('코드에는 숫자와 영문만 들어가요'); return; }
      var r = await rpc('jaksim_recover', { p_room: m[1], p_code: code });
      if (!r || !r.ok || !r.token) {
        toast(r && r.err === 'slow_down' ? '너무 많이 시도했어요 · 1시간 뒤에 다시 해 주세요' : r && r.err === 'nofunc' ? '지금은 복구 코드를 쓸 수 없어요 · 잠시 뒤 다시 해 주세요' : '코드가 맞지 않아요', false, 'error');
        return;
      }
      var tks = tokenStore(m[1]);
      tks.sponsor = r.token; tks.own = 'sponsor';
      saveTokens(m[1], tks);
      track('recover');
      try { localStorage.setItem('jaksim301:recovered', m[1]); } catch (e) {}
      location.href = location.pathname + '?room=' + encodeURIComponent(m[1]) + '&role=sponsor';
    },

    /* ---------- 서버 웹 푸시 (안심핑 #12~#17 · #21) ---------- */
    pushOk: function () { return 'serviceWorker' in navigator && 'PushManager' in window && typeof Notification !== 'undefined'; },
    pushKey: function () { return 'jaksim301:spush:' + App.room; },
    pushOn: function () { try { return localStorage.getItem(this.pushKey()) === '1'; } catch (e) { return false; } },
    b64u: function (s) {
      var p = '='.repeat((4 - s.length % 4) % 4), b = atob((s + p).replace(/-/g, '+').replace(/_/g, '/'));
      var a = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return a;
    },
    prefs: function () {
      var v = Remind.get(App.room) || {};
      return { time: v.time || (this.myRole() === 'sponsor' ? '21:00' : '19:00'), late: v.late !== false,
        freq: v.freq === 'two' ? 'two' : 'daily', quiet: v.quiet === true, hide: Remind.hidden(v), weekly: true };
    },
    info: async function () {
      var tk = this.myToken(); if (!tk) return null;
      var r = await rpc('jaksim_push_info', { p_room: App.room, p_token: tk });
      App.pushInfo = r && r.ok ? r : (r && r.err === 'nofunc' ? { nofunc: true } : null);
      return App.pushInfo;
    },
    subscribe: async function (silent) {
      if (!this.pushOk()) { if (!silent) toast('서버 알림이 안 돼요 · 캘린더 알림을 써 주세요'); return false; }
      var inf = App.pushInfo || await this.info();
      if (!inf || !inf.vapid) { if (!silent) toast('서버 알림은 아직 준비 중이에요'); return false; }
      if (Notification.permission !== 'granted') {
        if (silent) return false;
        var p = await Notification.requestPermission();
        if (p !== 'granted') { toast('휴대폰 설정에서 알림을 허용해 주세요'); return false; }
      }
      try {
        var reg = await navigator.serviceWorker.ready;
        var sub = await reg.pushManager.getSubscription();
        if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: this.b64u(inf.vapid) });
        var j = sub.toJSON();
        var r = await rpc('jaksim_push_subscribe', { p_room: App.room, p_token: this.myToken(), p_endpoint: j.endpoint,
          p_p256dh: j.keys && j.keys.p256dh, p_auth: j.keys && j.keys.auth, p_prefs: this.prefs() });
        if (!r || !r.ok) { if (!silent) toast(r && r.err === 'bad_endpoint' ? '이 브라우저는 아직 안 돼요' : '서버 알림을 켜지 못했어요', false, 'error'); return false; }
        try { localStorage.setItem(this.pushKey(), '1'); } catch (e) {}
        if (!silent) { track('push_on'); toast('서버 알림을 켰어요 · 앱을 닫아도 와요', true); }
        App.pushInfo = Object.assign({}, inf, { devices: r.devices });
        return true;
      } catch (e) {
        if (!silent) toast('홈 화면 앱에서 다시 켜 주세요', false, 'error');
        return false;
      }
    },
    unsubscribe: async function () {
      try {
        var reg = await navigator.serviceWorker.ready;
        var sub = await reg.pushManager.getSubscription();
        if (sub) {
          await rpc('jaksim_push_unsubscribe', { p_room: App.room, p_token: this.myToken(), p_endpoint: sub.endpoint });
          var others = false;
          for (var i = 0; i < localStorage.length; i++) {
            var k = localStorage.key(i);
            if (/^jaksim301:spush:/.test(k) && k !== this.pushKey() && localStorage.getItem(k) === '1') others = true;
          }
          if (!others) await sub.unsubscribe();
        }
      } catch (e) {}
      try { localStorage.removeItem(this.pushKey()); } catch (e) {}
      track('push_off');
      toast('이 계약의 서버 알림을 껐어요');
    },
    /* 알림 시각·빈도를 바꾸면 서버에도 같은 값을 보낸다 */
    syncPrefs: function () { if (this.pushOn()) this.subscribe(true); },
    readLog: async function () {
      try {
        var c = await caches.open('jaksim301-meta');
        var res = await c.match('./pushlog.json');
        var j = res ? await res.json() : null;
        return (j && j.list) || [];
      } catch (e) { return []; }
    },
    fillPushBox: async function () {
      var box = document.getElementById('spushBox'); if (!box) return;
      if (App.room === 'demo301' || !this.myToken()) { box.innerHTML = ''; return; }
      var inf = await this.info();
      box = document.getElementById('spushBox'); if (!box) return;
      if (!inf || inf.nofunc || !inf.vapid) { box.innerHTML = ''; return; }
      var on = this.pushOn();
      var log = await this.readLog();
      var mine = log.filter(function (l) { return !l.room || l.room === App.room; }).slice(0, 5);
      box = document.getElementById('spushBox'); if (!box) return;
      box.innerHTML = '<div class="remind-opt spush">' +
        '<b>' + ic('zap', 16) + ' 서버 알림 (앱을 닫아도 와요) ' + (on ? '<em class="on">켜짐</em>' : '') + '</b>' +
        '<span>인증 전이면 정한 시각에 보내요. ' + (this.myRole() === 'witness' ? '증인은 일요일 저녁 주간 소식만 받아요.' : '') + '</span>' +
        '<button class="gbtn" data-act="' + (on ? 'spush-off' : 'spush-on') + '">' + (on ? '서버 알림 끄기' : '서버 알림 켜기') + '</button>' +
        /* v3.9.3 (킬러 테스트 P0-1) : 기기 수·서버 확인·함수 버전은 개발자용 — 관리자 화면(?debug=1)에서만 */
        (/[?&]debug=1/.test(location.search)
          ? '<span class="spush-meta">이 역할 기기 ' + (inf.devices || 0) + '/' + (inf.max || 5) + '대' +
            (inf.lastRun ? ' · 서버 확인 ' + ago(inf.lastRun) : '') + (inf.fnVersion ? ' · 알림 함수 ' + esc(inf.fnVersion) : '') + '</span>'
          : '') +
        (mine.length ? '<details class="remind-help"><summary>' + ic('list', 14) + ' 최근 받은 알림 ' + mine.length + '개</summary><ul>' +
          mine.map(function (l) { return '<li><b>' + esc(l.title || '') + '</b> ' + esc(l.body || '') + ' · ' + ago(l.at) + '</li>'; }).join('') + '</ul></details>' : '') +
      '</div>';
    }
  };

  /* V32-112~116 : 가족 증인 (읽기 전용 + 한마디) */
  function witnessToken() { return tokenStore(App.room).witness || ''; }
  function witnessUrl(w) {
    return location.origin + location.pathname + '?room=' + encodeURIComponent(App.room) +
      '&role=witness&theme=' + App.theme + '#k=' + (w || witnessToken());
  }
  async function witnessShareSheet() {
    var rs = roomState(); if (!rs) return;
    if (App.room === 'demo301') { toast('데모 방에서는 증인 링크를 만들 수 없어요'); return; }
    if (App.role !== 'sponsor' || !canWrite()) { toast('부모(응원자) 화면에서 만들 수 있어요'); return; }
    openSheet('<div class="sheet-head"><h3>가족 증인 초대</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div><p class="slead">증인 열쇠를 준비하는 중…</p>');
    var tks = tokenStore(App.room);
    var w = tks.witness;
    if (!w) { w = newToken(); tks.witness = w; saveTokens(App.room, tks); }
    var res = await Cloud.setWitness(App.room, exactToken(App.room, 'sponsor') || writeToken(App.room), w);
    if (res && res.ok) {
      track('witness_invite');
      openSheet(witnessShareHtml(w, true));
      return;
    }
    if (res && (res.err === 'nofunc' || Cloud.mode === 'down')) {
      openSheet(witnessFallbackHtml());
      return;
    }
    if (res && res.err === 'denied') { toast('부모 열쇠가 맞지 않아요 · 계약을 만든 기기에서 열어 주세요', false, 'error'); closeSheet(); return; }
    /* 연결이 잠시 안 되면 링크는 보여 주고, 서버가 연결되면 열린다고 알린다 */
    openSheet(witnessShareHtml(w, false));
  }
  function witnessShareHtml(w, ok) {
    var link = witnessUrl(w);
    App.witnessLink = link;
    return '<div class="sheet-head"><h3>' + ic('users', 17) + ' 가족 증인 초대</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<p class="slead">지켜봐 줄 한 사람에게만 보내세요. 증인은 진행 상황을 보고 한마디만 남길 수 있어요.</p>' +
      '<div class="link-box">' + esc(link) + '</div>' +
      (ok ? '' : '<p class="soft-note">' + ic('clock', 14) + ' 연결되면 이 링크가 열려요.</p>') +
      '<button class="cta" data-act="witness-copy">' + ic('share', 16) + ' 증인 초대 문구 복사</button>' +
      '<button class="gbtn" data-act="witness-share">' + ic('link', 15) + ' 카톡·문자로 보내기</button>' +
      '<p class="fineprint">증인에게는 사진이 보이지 않아요.</p>';
  }
  function witnessFallbackHtml() {
    return '<div class="sheet-head"><h3>' + ic('users', 17) + ' 가족 증인 초대</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<p class="slead">가족 증인 링크는 아직 준비 중이에요. 지금은 요약을 복사해 보낼 수 있어요.</p>' +
      '<p class="soft-note">' + ic('shield', 14) + ' 계약·기록·사진은 지금도 두 사람만 볼 수 있어요.</p>' +
      '<button class="cta" data-act="witness-copy">' + ic('pen', 16) + ' 계약 요약 복사해서 보내기</button>' +
      '<button class="gbtn" data-act="close">닫기</button>';
  }
  function witnessSummaryText() {
    var rs = roomState(); if (!rs) return '';
    return '[작심삼공일] 가족 증인에게\n' +
      '· 약속: ' + rs.cfg.goal + '\n' +
      '· ' + nameOf('challenger') + ' · ' + nameOf('sponsor') + '\n' +
      '· 기간: ' + fmtDot(rs.start) + ' — ' + fmtDot(rs.end) + '\n' +
      '· 지금 ' + rs.done + '/30일 인증 · 성공 기준 ' + rs.cfg.passDays + '일\n' +
      '증인은 기록을 볼 수만 있고 바꿀 수 없어요.';
  }
  /* v3.3 : 증인 호칭 — 이 기기에만 저장, 한마디와 함께 보낸다 */
  function witnessWho() {
    try { return cleanText(localStorage.getItem('jaksim301:wwho:' + App.room) || '', 8); } catch (e) { return ''; }
  }
  var WITNESS_CHIPS = ['정말 잘했어', '오늘도 최고야', '멀리서 응원해', '조금만 더 힘내', '자랑스러워'];   /* v3.9.3 : 호칭 고정 문구 대신 누구나 쓰는 말 */
  /* v3.3 : 이번 주 한 줄 (✓ 인증 · – 건너뜀 · ✕ 놓침 · · 아직) — 아이·증인 화면 (안심핑 #43) */
  function weekStrip(rs) {
    if (!rs || rs.beforeStart) return '';
    var cells = [], labels = [];
    for (var i = 6; i >= 0; i--) {
      var k = addDays(rs.today, -i), d = null;
      for (var j = 0; j < rs.days.length; j++) if (rs.days[j].date === k) { d = rs.days[j]; break; }
      var mark = '·', cls = 'none', word = '기간 밖';
      if (d) {
        if (d.rec && d.rec.check) { mark = d.rec.check.n === 2 ? '2' : '✓'; cls = 'ok'; word = d.defer === 'repaid' ? '갚음' : (d.rec.check.n === 2 ? '2칸' : '인증'); }
        else if (d.rec && d.rec.skip) { mark = '–'; cls = 'skip'; word = d.defer === 'pending' ? '미룸' : '건너뜀'; }
        else if (k < rs.today) { mark = '✕'; cls = 'miss'; word = '놓침'; }
        else { mark = '·'; cls = 'wait'; word = '아직'; }
      }
      var dw = DOW[parseKey(k).getDay()];
      cells.push('<span class="ws-c ' + cls + '"><b aria-hidden="true">' + mark + '</b><em>' + dw + '</em></span>');
      labels.push(dw + ' ' + word);
    }
    return '<div class="week-strip" role="img" aria-label="이번 주: ' + labels.join(', ') + '">' + cells.join('') + '</div>';
  }
  /* v3.3 : 손주 자랑하기 — 사진 없이 숫자만 (안심핑 #50) */
  function bragText(rs) {
    return '[작심삼공일] ' + nameOf('challenger') + '의 30일 약속 "' + rs.cfg.goal + '"\n' +
      '30일 중 ' + rs.done + '일 인증' + (rs.streak ? ' · ' + rs.streak + '일 연속' : '') + (rs.success ? ' · 성공!' : '') + '\n' +
      '가족 증인으로 지켜보고 있어요 💛\n' + location.origin + location.pathname + '?ref=family';
  }

  function witnessScreen(rs) {
    var cfg = rs.cfg;
    var t = rs.todayDay;
    var doneToday = !!(t && t.rec && t.rec.check);
    var notes = (rs.witnessNotes || []).slice().reverse();
    return '<div class="app room witness">' +
      '<h1 class="sr-only">' + esc(cfg.goal) + ' · 가족 증인 화면</h1>' +
      (App.updateReady ? updateBar() : '') +
      '<header class="topbar">' + (ownRole(App.room) ? '<button class="icon-btn" data-act="home" aria-label="홈">' + ic('back', 18) + '</button>' : '') +
        '<div class="room-name"><b>' + esc(cfg.goal) + '</b><span>가족 증인 · 읽기 전용</span></div>' +
        (ownRole(App.room) && ownRole(App.room) !== 'witness'
          ? '<button class="tiny-link" data-act="preview-exit">내 화면</button>'
          : '<span class="pill static">' + ic('eye', 12) + ' 보기만</span>') + '</header>' +
      '<div class="witness-hero"><p class="wh-k">가족 증인</p><p class="wh-t">' + esc(nameOf('challenger')) + '의 30일 약속</p>' +
        '<p class="wh-d">' + esc(josa(nameOf('sponsor'), '이', '가')) + ' 초대했어요. 응원 한마디를 남겨 주세요.</p></div>' +
      /* v3.4 : 증인 화면 단순화 (안심핑 #30) — 숫자·막대는 나무가 보여 주고, 한마디를 위로 */
      '<section class="card witness-card fade-up">' +
        '<div class="set-label">진행 상황 · 30일 중 ' + rs.done + '일</div>' +
        '<p class="set-sub" style="margin-top:4px">' + (rs.over ? '계약이 끝났어요' : rs.beforeStart ? fmtMD(rs.start) + '부터 시작' : (doneToday ? '오늘 인증 완료' : '오늘은 아직 인증 전')) + ' · 성공 기준 ' + cfg.passDays + '일</p>' +
        (rs.over ? '' : '<p class="fineprint" style="margin-top:6px">기간 ' + fmtDot(rs.start) + ' — ' + fmtDot(rs.end) + '</p>') +
        weekStrip(rs) +
        '<button class="gbtn" data-act="witness-brag">' + ic('share', 15) + ' 사진 없이 자랑하기</button>' +
      '</section>' +
      '<section class="card witness-card fade-up">' +
        '<div class="share-head"><b>' + ic('heart', 15) + ' 응원 한마디</b><span>' + notes.length + '개</span></div>' +
        (notes.length ? notes.slice(0, 6).map(function (n) {
          return '<div class="witness-note-row"><span class="wn-ico">' + ic('heart', 14) + '</span><div><p class="wn-t">“' + esc(n.note) + '”</p><p class="wn-d">' + (n.who ? esc(n.who) + ' · ' : '') + ago(n.t) + '</p></div></div>';
        }).join('') : '<p class="empty-note">첫 응원을 남겨 보세요.</p>') +
        '<div class="wchips" role="group" aria-label="빠른 응원">' + WITNESS_CHIPS.map(function (c) {
          return '<button class="chip" data-act="witness-chip" data-note="' + esc(c) + '">' + esc(c) + '</button>';
        }).join('') + '</div>' +
        '<label class="wwho"><span>내 호칭</span><input class="input" id="witnessWho" maxlength="8" value="' + esc(witnessWho()) + '" placeholder="예: 이모 · 친구" aria-label="내 호칭 (8자)"></label>' +
        '<input class="memo-input" id="witnessNote" maxlength="40" placeholder="응원 한마디 (40자)" aria-label="증인 응원 한마디">' +
        '<button class="cta" data-act="witness-note"' + (App.witnessNoteBusy ? ' disabled' : '') + '>' + ic('heart', 16) + ' 한마디 남기기</button>' +
        '<p class="fineprint">두 사람과 다른 증인도 봐요. 전화번호·주소는 빼 주세요.</p>' +
      '</section>' +
      growCard(rs) +
      /* v3.8.2 J3 → v3.9.3 : 증인 화면 하단 한 줄 — 호칭을 정하지 않는 일반 문구로 */
      '<section class="card witness-card fade-up"><div class="share-head"><b>🎁 다른 사람에게도</b><span>30초</span></div>' +
        '<p class="share-d">함께 30일 약속을 해 보고 싶은 사람이 있으면 같은 방법으로 하나 더 만들 수 있어요. 회원가입도 결제도 없어요.</p>' +
        '<button class="gbtn" data-act="share-witness">' + ic('share', 15) + ' 30일 계약 소개하기</button></section>' +
      /* v3.4 : 증인은 매일 알림 대신 일요일 저녁 주간 소식 (안심핑 #8) */
      (App.pushInfo && App.pushInfo.vapid && V34.pushOk() && App.room !== 'demo301'
        ? '<section class="card witness-card fade-up"><div class="share-head"><b>' + ic('bell', 15) + ' 주간 소식</b><span>' + (V34.pushOn() ? '켜짐' : '꺼짐') + '</span></div>' +
            '<p class="share-d">일요일 저녁 7시에 한 주 소식만 알려 드려요.</p>' +
            '<button class="gbtn" data-act="' + (V34.pushOn() ? 'spush-off' : 'spush-on') + '">' + (V34.pushOn() ? '주간 소식 끄기' : '주간 소식 받기') + '</button></section>'
        : '') +
      /* v3.9.3 (킬러 테스트 P0-2) : 글자 크기는 첫 블록 대신 아래 설정 한 줄로 */
      (function () {
        var fs = V30.fs();
        var b = function (k, t) { return '<button class="chip' + (fs === k ? ' on' : '') + '" data-act="fs" data-fs="' + k + '" aria-pressed="' + (fs === k) + '">' + t + '</button>'; };
        return '<div class="wset" role="group" aria-label="화면 설정"><span>' + ic('type', 14) + ' 글자 크기</span><div class="chips">' + b('normal', '보통') + b('large', '크게') + b('xlarge', '아주 크게') + '</div></div>';
      })() +
      '<div class="witness-lock">' + ic('shield', 15) + '<span>증인은 보기만 하고 한마디만 남길 수 있어요.</span></div>' +
      '<p class="fineprint" style="margin-top:14px">' + privacyLink() + '</p>' +
    '</div>';
  }
  function witnessUnavailable() {
    return '<div class="app">' +
      '<header class="topbar"><button class="icon-btn" data-act="home" aria-label="홈">' + ic('back', 18) + '</button>' + brand() + '</header>' +
      '<div class="card notice-card"><p class="nc-t">가족 증인 링크를 열 수 없어요</p>' +
        '<p class="nc-d">링크가 해제됐거나 60일 기한이 지났어요.<br>링크를 보낸 분께 새 링크를 받아 주세요.</p>' +
        '<button class="cta" data-act="home">홈으로</button></div></div>';
  }
  function sendWitnessNote() {
    if (App.witnessNoteBusy) return;
    var whoEl = document.getElementById('witnessWho');
    if (whoEl) { try { localStorage.setItem('jaksim301:wwho:' + App.room, cleanText(whoEl.value, 8)); } catch (e) {} }
    var el = document.getElementById('witnessNote');
    var note = cleanText(el ? el.value : '', 40);
    if (!note) { toast('응원 한마디를 적어 주세요'); return; }
    App.witnessNoteBusy = true;
    var who = witnessWho();
    Sync.send({ k: 'witness_note', note: note, by: 'witness', who: who });
    track('witness_note');
    toast('한마디를 남겼어요', true);
    try { navigator.vibrate && navigator.vibrate(20); } catch (e) {}
    setTimeout(function () { App.witnessNoteBusy = false; }, 700);
  }

  /* V32-129~130 : 30일 뒤 편지 */
  /* v3.4 : 편지 칸 — 질문 칩을 누르면 첫 문장이 들어가고, 200자를 채워야 다음으로 */
  function letterField(id, val) {
    var n = letterLen(val || '');
    return '<div class="letter-field">' +
      '<div class="lf-chips" role="group" aria-label="편지 첫 문장 고르기">' + LETTER_PROMPTS.map(function (p, i) {
        return '<button type="button" class="chip" data-act="letter-prompt" data-for="' + id + '" data-i="' + i + '">+ ' + p[0] + '</button>';
      }).join('') + '</div>' +
      '<textarea class="memo-input letter-ta" id="' + id + '" maxlength="' + LETTER_MAX + '" rows="7" aria-describedby="' + id + 'N" placeholder="30일 뒤의 나에게. 막히면 위 단추를 눌러 봐요.">' + esc(val || '') + '</textarea>' +
      '<div class="lf-meter"><i style="width:' + Math.min(100, Math.round(n / LETTER_MIN * 100)) + '%"></i></div>' +
      '<p class="lf-count" id="' + id + 'N" aria-live="polite">' + letterCountText(val || '') + '</p>' +
    '</div>';
  }
  function letterCountText(v) {
    var n = letterLen(v), pii = letterPII(v);
    var tail = pii ? ' · ' + josa(pii, '은', '는') + ' 빼는 게 안전해요' : '';
    return n >= LETTER_MIN ? (letterOk(v) ? '✓ ' + n + '자 · 다 썼어요!' : n + '자 · 서로 다른 글자가 25자 넘게 들어가야 해요')
      : n + ' / ' + LETTER_MIN + '자' + tail;
  }
  /* v3.7 : 모자랄 때 한 줄 안내 — 무엇이 모자란지만 */
  function letterShortMsg(v) {
    var n = letterLen(v);
    if (n === 0) return '편지를 먼저 써 주세요';
    if (n < LETTER_MIN) return (LETTER_MIN - n) + '자만 더 써 주세요';
    return '같은 글자 반복이 많아요 · 서로 다른 글자가 25자 넘게 들어가야 해요';
  }
  /* 칸을 살짝 흔들고, 막대·글자 수를 빨갛게, 커서를 칸으로 */
  function letterNudge(id) {
    var ta = document.getElementById(id); if (!ta) return;
    var f = ta.closest('.letter-field');
    if (f) {
      f.classList.remove('bad'); void f.offsetWidth; f.classList.add('bad');
      /* 아래 빨간 안내 줄이 이미 있으면(만들기 화면) 글자 수만, 없으면(선서·편지 시트) 안내 한 줄 */
      var c = document.getElementById(id + 'N');
      if (c) c.textContent = (ta.closest('.field.err') ? '' : letterShortMsg(ta.value) + ' · ') + letterLen(ta.value) + ' / ' + LETTER_MIN + '자';
    }
    try { navigator.vibrate && navigator.vibrate(30); } catch (e) {}
    try { ta.focus({ preventScroll: true }); ta.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) { ta.focus(); }
  }
  function bindLetterField(id, onChange) {
    var ta = document.getElementById(id); if (!ta) return;
    var upd = function () {
      var c = document.getElementById(id + 'N'), m = ta.parentNode.querySelector('.lf-meter i');
      if (c) c.textContent = letterCountText(ta.value);
      if (m) m.style.width = Math.min(100, Math.round(letterLen(ta.value) / LETTER_MIN * 100)) + '%';
      var btn = document.querySelector('[data-letter-gate="' + id + '"]');
      if (btn) btn.classList.toggle('dim', !letterOk(ta.value));
      /* v3.7 : 다 채우면 빨간 표시를 바로 거둔다 */
      if (letterOk(ta.value)) {
        var lf = ta.closest('.letter-field'); if (lf) lf.classList.remove('bad');
        var wrap = ta.closest('.field.err'); if (wrap) { wrap.classList.remove('err'); var em = wrap.querySelector('.lf-err'); if (em) em.remove(); }
        if (App.formErr && App.formErr.letter) App.formErr = null;
      }
      if (onChange) onChange(ta.value);
    };
    ta.addEventListener('input', upd);
    upd();
  }
  function letterOpenNow(rs) { return !!(rs && (rs.over || (rs.end && rs.today >= rs.end))); }
  function letterCard(rs) {
    if (!rs) return '';
    var open = letterOpenNow(rs);
    var lt = rs.letter;
    var child = App.role === 'challenger';
    if (!lt) {
      if (!child || !canWrite() || rs.over) return '';
      return '<section class="card letter-card need fade-up"><div class="share-head"><b>' + ic('pen', 15) + ' 30일 뒤 나에게 편지</b><span>안 써도 돼요</span></div>' +
        '<p class="share-d">지금 마음을 ' + LETTER_MIN + '자 넘게 써서 잠가 두면 ' + fmtMD(rs.end) + '에 열려요. 쓰고 싶을 때 써요.</p>' +
        '<button class="cta alt" data-act="letter-open">' + ic('pen', 15) + ' 편지 쓰기</button></section>';
    }
    var who = lt.by === 'challenger' || !lt.by ? (child ? '내가' : esc(josa(nameOf('challenger'), '이', '가'))) : esc(josa(nameOf(lt.by), '이', '가'));
    /* v3.5 : 쓴 날로부터 며칠 뒤에 열렸는지 — 시작 전에 쓴 편지도 '30일 전'으로 뭉개지 않는다 */
    var wroteK = lt.t ? kstKeyOf(lt.t) : '';
    var back = wroteK ? Math.max(0, diffDays(wroteK, rs.today)) : 0;
    var when = back >= 1 ? back + '일 전에' : '오늘';
    if (open) {
      return '<section class="card letter-card opened fade-up"><div class="share-head"><b>' + ic('pen', 15) + ' ' + when + ' 쓴 편지</b><span>도착</span></div>' +
        '<div class="letter-paper">' + esc(lt.text) + '</div><p class="letter-sealed">' + fmtMD(wroteK || rs.today) + '에 쓴 편지 · ' + letterLen(lt.text) + '자 · ' + who + ' 보냄</p></section>';
    }
    var left = Math.max(0, diffDays(rs.today, rs.end));
    return '<section class="card letter-card sealed fade-up" data-act="letter-open" role="button" tabindex="0" aria-label="잠긴 편지 · 지금은 열 수 없어요">' +
      '<div class="share-head"><b>' + ic('pen', 15) + ' 30일 뒤 편지</b><span>잠김</span></div>' +
      '<div class="envelope" aria-hidden="true"><i class="flap"></i><i class="seal">' + ic('heart', 14) + '</i></div>' +
      '<p class="letter-sealed">' + ic('lock', 14) + ' ' + who + ' 쓴 ' + letterLen(lt.text) + '자 편지 · ' + fmtMD(rs.end) + '에 열려요' + (left ? ' · ' + left + '일 남음' : '') + '</p>' +
    '</section>';
  }
  /* v3.4 : 오늘 화면 — 아직 안 쓴 편지(아이) 또는 오늘 도착한 편지 */
  function letterToday(rs) {
    if (!rs || isPreview()) return '';
    /* v3.9a P0-1 : 안 쓴 편지는 서명한 뒤, 3일차부터만 오늘 화면에 — 첫 화면이 '숙제'로 시작하지 않게 */
    if (!rs.letter) return (App.role === 'challenger' && !rs.over && signedRole(rs, 'challenger') && rs.todayDay && rs.todayDay.i >= 3) ? letterCard(rs) : '';
    /* v3.5 : 봉인한 편지는 끝나는 날 전에도 '봉투와 D-day'로 보여 준다
       (v3.4 보고서는 그렇게 적었지만 실제로는 오늘 화면에서 사라져 있었다) */
    return letterCard(rs);
  }
  function letterSheet() {
    var rs = roomState(); if (!rs) return;
    if (rs.letter && letterOpenNow(rs)) {
      openSheet('<div class="sheet-head"><h3>' + ic('pen', 17) + ' 그때 내가 쓴 편지</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
        '<div class="letter-paper">' + esc(rs.letter.text) + '</div><button class="gbtn" data-act="close">닫기</button>');
      return;
    }
    if (rs.letter) {
      /* v3.5 : 아직 열리는 날이 아니면 토스트로 끝내지 않고 봉인 봉투를 보여 준다 */
      var left0 = Math.max(0, diffDays(rs.today, rs.end));
      openSheet('<div class="sheet-head"><h3>' + ic('lock', 17) + ' 잠긴 편지</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
        '<div class="envelope big" aria-hidden="true"><i class="flap"></i><i class="seal">' + ic('heart', 16) + '</i></div>' +
        '<p class="slead center">' + fmtMD(rs.end) + '에 열려요' + (left0 ? ' · ' + left0 + '일 남음' : '') + '</p>' +
        '<p class="fineprint center">그날 전에는 앱 화면에서 나도 부모님도 볼 수 없어요. 고칠 수도 없어요.</p>' +
        '<button class="gbtn" data-act="close">닫기</button>');
      return;
    }
    openSheet('<div class="sheet-head"><h3>' + ic('pen', 17) + ' 30일 뒤 나에게 편지</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<p class="slead">' + LETTER_MIN + '자 넘게 써 주세요. ' + fmtMD(rs.end) + '에 화면에서 열리고, 그 전에는 앱 화면에 보여 주지 않아요.</p>' +
      letterField('letterText', App.letterDraft || letterDraftGet()) +
      '<button class="cta dim" data-act="letter-save" data-letter-gate="letterText">' + ic('lock', 16) + ' 편지 잠그기</button>' +
      '<p class="fineprint">열린 뒤에는 두 사람이 함께 볼 수 있어요. 전화번호·주소는 적지 마세요.</p>');
    bindLetterField('letterText', function (v) { App.letterDraft = v; letterDraftSet(v); });
  }

  /* V32-059 : 겨울방학 공식 챌린지 */
  function challengeBlock() {
    if (App.challengeClosed || App.route !== 'home') return '';
    /* V32-196 : 닫으면 그날은 다시 띄우지 않는다 */
    try { if (localStorage.getItem('jaksim301:challenge-close') === App.todayKey) return ''; } catch (e) {}
    var now = new Date();
    var m = now.getMonth() + 1, d = now.getDate();
    if (!((m === 11 && d >= 15) || m === 12 || (m === 1 && d <= 15))) return '';
    var year = m === 1 ? now.getFullYear() : now.getFullYear() + 1;
    /* v3.11.2 : 1/1 선행 이벤트는 없다 — 1/3 정식 오픈에 맞춰 카운트다운 기준을 1/3으로 옮기고 날짜를 정직하게 적는다 */
    var openAt = new Date(year, 0, 3);
    var days = Math.ceil((openAt - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
    var label = days > 0 ? 'D-' + days : '오픈했어요';
    return '<div class="challenge-bar" role="status">' +
      '<span class="cb2-ico">' + ic('spark', 15) + '</span>' +
      '<div class="cb2-body"><span class="cb2-k">겨울방학 공식 챌린지 · ' + label + '</span>' +
        '<span class="cb2-t">' + (days > 0 ? '새해 30일 약속 · 1/3 정식 오픈 예정' : '새해 30일 약속 · 30일 함께') + '</span>' +
        /* v3.11.8 (키뚜기 P1 ①) : 오픈 예정 문구만으로는 지금 쓸 수 있는지 애매했다 — 상태 문구를 한 줄 덧붙인다(날짜·D-day 계산은 그대로) */
        '<span class="cb2-d">지금 바로 체험 가능 · 무료</span></div>' +
      '<button class="cb2-x" data-act="challenge-close" aria-label="챌린지 안내 닫기" title="챌린지 안내 닫기">✕</button></div>';
  }

  /* V32-061 : 미달 영수증 — 성공하지 못해도 남는 기록 */
  function missCard(rs) {
    if (!rs || !rs.over || rs.success) return '';
    return '<section class="card miss-card fade-up"><div class="share-head"><b>' + ic('receipt', 15) + ' 이번 계약 영수증</b><span>30일 중 ' + rs.done + '일</span></div>' +
      '<p class="share-d">성공 기준 ' + rs.cfg.passDays + '일에는 못 닿았지만, ' + rs.done + '일 기록은 남아요.</p>' +
      '<div class="mc-line"><span>인증한 날</span><b>' + rs.done + '일</b></div>' +
      '<div class="mc-line"><span>최고 연속</span><b>' + rs.bestStreak + '일</b></div>' +
      (isTicket(rs) ? '' : '<div class="mc-line"><span>쌓인 금액</span><b>' + won(rs.saved) + '원</b></div>') +
      '<button class="gbtn" style="margin-top:10px" data-act="share-card-save" data-ref="receipt">' + ic('save', 15) + ' 이 영수증 저장</button>' +
      '<button class="gbtn" data-act="miss-print">' + ic('receipt', 15) + ' 인쇄용 영수증 (A4)</button></section>';
  }

  /* 계약 시작 전 (내일부터 시작 · 밤늦게 만든 계약) */
  function beforeStartCard(rs) {
    return '<section class="card ended-card fade-up">' +
      '<p class="tc-kicker">시작 전 · ' + fmtMDDOW(rs.start) + '부터</p>' +
      '<p class="tc-title">' + (rs.elapsedRaw === -1 ? '내일부터 1일차예요' : (-rs.elapsedRaw) + '일 뒤에 시작해요') + '</p>' +
      '<p class="tc-sub">' + esc(rs.cfg.goal) + '<br>30일 중 ' + rs.cfg.passDays + '일 하면 성공 · ' + (isTicket(rs) ? '「' + esc(ticketOf(rs.cfg)) + '」 보상' : '하루 ' + won(rs.cfg.perDay) + '원') + '</p>' +
      /* v2.9 : 시작 전 하루를 비워 두지 않게 — 서명·알림을 미리 끝내 두기 */
      '<ul class="prep-list">' +
        '<li class="' + ((rs.signs && rs.signs[App.role]) || (rs.cfg.sigBy === App.role && rs.cfg.sig) ? 'ok' : '') + '">' + ic('pen', 14) + ' 계약서 읽고 서명하기</li>' +
        '<li class="' + ((Remind.get(App.room) || {}).time ? 'ok' : '') + '">' + ic('bell', 14) + ' 알림 시각 정하기</li>' +
        (App.role === 'sponsor' ? '<li>' + ic('link', 14) + ' ' + esc(nameOf('challenger')) + '에게 링크 보냈는지 확인</li>' : '<li>' + ic('camera', 14) + ' 무엇을 찍을지 미리 정하기</li>') +
      '</ul>' +
      journeyCard(rs.cfg, rs) +
      '<div class="ended-acts">' +
        (!(rs.signs && rs.signs[App.role]) && !(rs.cfg.sigBy === App.role && rs.cfg.sig) && canWrite() ? '<button class="cta" data-act="sign-open">계약서 읽고 서명하기</button>' : '<button class="cta" data-act="tab" data-tab="contract">계약서 보기</button>') +
        (App.room !== 'demo301' ? '<button class="gbtn" data-act="remind">' + ic('bell', 15) + ' 알림 시각 정하기</button>' : '') +
      '</div>' +
    '</section>';
  }

  /* 계약 기간이 끝난 방 — 여기서는 기록을 더할 수 없다 (정산 조작 방지) */
  function endedCard(rs) {
    var cfg = rs.cfg;
    var success = rs.done >= cfg.passDays;
    return '<section class="card ended-card fade-up">' +
      '<p class="tc-kicker">계약 종료 · ' + fmtDot(rs.end) + '</p>' +
      '<p class="tc-title">' + (success ? '성공 기준을 넘고 끝났어요' : '이번 계약은 여기까지예요') + '</p>' +
      '<p class="tc-sub">30일 중 ' + rs.done + '일 인증 · ' + (isTicket(rs) ? '「' + esc(ticketOf(cfg)) + '」 ' + goalPct(rs.done, cfg.passDays) + '%' : won(rs.saved) + '원 정산') + '<br>끝난 약속이라 이제 기록은 더하지 않아요.</p>' +
      '<div class="ended-stats">' +
        '<div><b>' + rs.done + '일</b><span>인증</span></div>' +
        '<div><b>' + (isTicket(rs) ? rs.done + '/' + cfg.passDays : won(rs.saved) + '원') + '</b><span>' + (isTicket(rs) ? '보상 칸' : (App.role === 'challenger' ? '받을 돈' : '정산 예정')) + '</span></div>' +
        '<div><b>' + rs.bestStreak + '일</b><span>최고 연속</span></div>' +
      '</div>' +
      '<div class="ended-acts">' +
        '<button class="cta" data-act="tab" data-tab="settle">' + (App.role === 'challenger' ? (isTicket(rs) ? '받을 보상' : '받을 돈') + ' · 증명서 보기' : '정산 · 증명서 보기') + '</button>' +
        '<button class="gbtn" data-act="next30">' + ic('flame', 15) + ' 다음 30일 이어가기</button>' +
      '</div>' +
    '</section>';
  }

  function emptyTodayCard(rs, t) {
    var cfg = rs.cfg;
    var amt = won(cfg.perDay);
    var tk = isTicket(rs);
    var R = isR();
    var eff = rs.verifyEff;
    var noConsent = !rs.consent;
    var title, sub, btnSub;
    if (tk) {
      title = '한 칸만 채우면 돼요';
      sub = '한 칸 더 채우면 「' + esc(ticketOf(cfg)) + '」에 가까워져요 · ' + rs.done + ' / ' + cfg.passDays + ' 완성';
      btnSub = '보상 +1칸 · ' + (eff === 'photo' ? '사진 1장' : '체크 1번');
    } else if (eff === 'photo') {
      title = '사진 한 장이면 충분해요';
      sub = '찍은 사진은 30일 뒤 포토 보드 한 장이 돼요.';
      btnSub = '사진 1장 · 5초';
    } else if (noConsent) {
      title = '버튼 한 번이면 끝나요';
      sub = '부모님이 허락하기 전까지는 버튼만 누르면 돼요.';
      btnSub = '체크 1번 · 2초';
    } else {
      title = '버튼 한 번이면 끝나요';
      sub = '오늘도 채우면 ' + amt + '원이 쌓여요.';
      btnSub = '체크 1번 · 2초';
    }
    var allowance = 30 - cfg.passDays;
    /* v3.9b 킥1 : 포기 버튼(건너뛰기) 대신 '미루기' — 내일 2칸을 채우면 연속도 건너뛰기도 그대로.
       갚을 미룬 날이 이미 있거나 마지막 날이면 예전 건너뛰기를 보여 준다 (미룸은 계약당 1개) */
    var canDefer = allowance > 0 && rs.skipLeft > 0 && !rs.pendingDefer && !rs.deferUsed && t.i < 30;   /* v3.9.4 P0-3 : 계약당 1번 */
    var skipBtn = allowance <= 0
      ? '<span class="skip-note">30일 모두 하는 약속이에요</span>'
      : (canDefer
        ? '<button class="skipbtn defer" data-act="defer" aria-label="오늘 미루기, 내일 2칸">오늘 미루기 <em>내일 2칸</em></button>'
        : rs.skipLeft > 0
        ? '<button class="skipbtn" data-act="skip" aria-label="오늘 건너뛰기, ' + rs.skipLeft + '번 남음">오늘 건너뛰기 <em>' + rs.skipLeft + '번 남음</em></button>'
        : '<span class="skip-note">건너뛰기를 다 썼어요</span>');
    var repay = rs.repayToday;
    if (repay) {
      title = '오늘은 2칸이에요';
      sub = fmtMD(rs.pendingDefer.date) + '에 미룬 한 칸까지 오늘 인증하면 함께 채워져요 · ' + fmtMD(rs.pendingDefer.due) + '까지';
      btnSub = '오늘 몫 + 미룬 몫 · 연속 그대로';
    }
    return '<section class="card today-card fade-up">' +
      streakRow(rs) + weekStrip(rs) +
      '<p class="tc-kicker">' + (R ? '오늘 · NO.' + pad(t.i) : '오늘의 인증 · ' + t.i + '일차') + '</p>' +
      '<p class="tc-title">' + (R ? '오늘 도장을 찍어 주세요' : title) + '</p>' +
      '<p class="tc-sub">' + (R
        ? '인증하면 이 영수증에 ' + (tk ? '보상 1칸이' : amt + '원이') + ' 한 줄 더 쌓입니다.'
        : sub) + '</p>' +
      countdownLine(rs) +
      '<button class="big-btn" data-act="check">' +
        '<span class="m">' + (R ? ic('receipt', 17) : (eff === 'photo' ? ic('camera', 18) : ic('check', 18))) + (repay ? ' 오늘 2칸 채우기' : tk ? ' 오늘 보상 +1칸' : ' 오늘 ' + amt + '원 ' + (R ? '도장 찍기' : '채우기')) + '</span>' +
        '<span class="s">' + (R && !repay ? (eff === 'photo' ? '사진 1장 · 5초' : '체크 1번 · 2초') : btnSub) + '</span>' +
      '</button>' +
      '<div class="tc-row">' +
        skipBtn +
        '<button class="nudgebtn" data-act="nudge">' + ic('zap', 14) + ' ' + esc(nameOf('sponsor')) + ' 찌르기</button>' +
      '</div>' +
      /* v3.9.4 P0-3 : 미루기를 이미 쓴 계약 — 버튼 줄 아래 한 줄로 (버튼 줄 안에 넣으면 390px 에서 찌그러진다) */
      (allowance > 0 && rs.deferUsed && !rs.pendingDefer && rs.skipLeft > 0 && t.i < 30 ? '<p class="defer-used">미루기는 계약에 한 번만 쓸 수 있어요</p>' : '') +
      (eff === 'photo' ? '<button class="linkbtn guide-link" data-act="guide">' + ic('camera', 13) + ' 이렇게 찍어요</button>' : '') +
    '</section>';
  }

  function doneTodayCard(rs, t) {
    var cfg = rs.cfg;
    var tk = isTicket(rs);
    var hasPhoto = !!(t.rec.check.hasPhoto || demoPhotoFor(t));
    var R = isR();
    var ch = rs.cheers[t.date];
    var stk = ch ? stickerOf(ch.st) : null;
    var pct = goalPct(rs.done, cfg.passDays);
    return '<section class="card today-card done-today fade-up">' +
      (hasPhoto
        ? '<div class="photo-hero" id="todayPhoto" data-date="' + t.date + '"><span class="glass">오늘의 사진</span></div>'
        : '') +
      '<span class="done-badge">' + (t.rec.check.n === 2 ? '✓ 오늘 2칸 · 미룬 날까지 채웠어요' : tk ? '✓ 오늘 인증 · 보상 +1칸' : (R ? '✓ 오늘 인증 · ' + won(cfg.perDay) + '원' : '✓ 오늘 인증 완료')) + '</span>' +
      (t.rec.check.memo
        ? '<p class="done-memo" title="' + esc(t.rec.check.memo) + '">“' + esc(t.rec.check.memo) + '”</p>'
        : '<p class="done-memo empty">' + (R ? '메모 없이 도장만 찍었어요' : '메모 없이 인증했어요') + '</p>') +
      (t.rec.check.offT ? '<p class="off-note">' + ic('clock', 12) + ' 인터넷이 끊겼을 때 찍었어요 · 찍은 시각으로 남아요</p>' : '') +
      (ch
        ? '<div class="cheer-line better">' + ic('heart', 13) +
            (stk ? '<span class="stk st-' + stk.k + '">' + stk.label + '</span>' : '') +
            (ch.note ? ' “' + esc(ch.note) + '”' : ' ' + esc(josa(nameOf('sponsor'), '이', '가')) + ' 하트를 눌렀어요') + '</div>'
        : '') +
      (stk && !ch.note ? '<p class="stk-note">' + esc(nameOf('sponsor')) + '의 칭찬 스티커가 붙었어요</p>' : '') +
      '<div class="done-foot"><span class="plus">' + (tk ? rs.done + ' / ' + cfg.passDays + ' 완성 (' + pct + '%)' : '+' + won(cfg.perDay) + '원') + '</span>' +
        '<span class="day">' + t.i + '일차 · ' + fmtMDDOW(t.date) + '</span></div>' +
      (tk ? '<div class="unlock-bar" role="progressbar" aria-label="보상 해금 진행" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + pct + '" aria-valuetext="목표 ' + cfg.passDays + '일 중 ' + rs.done + '일"><i style="width:' + pct + '%"></i></div>' : '') +
      (Remind.devOn() && t.i < 30 ? '<p class="next-remind">' + ic('bell', 12) + ' 내일 ' + esc(Remind.get(App.room).time) + '에 다시 알려 줄게요</p>' : '') +
      '<div class="tc-row" style="margin-top:10px">' +
        '<button class="nudgebtn" data-act="nudge">' + ic('zap', 14) + ' ' + esc(nameOf('sponsor')) + ' 찌르기</button>' +
        '<button class="skipbtn" data-act="undo">인증 취소</button>' +
      '</div>' +
    '</section>';
  }

  function skipTodayCard(rs, t) {
    var R = isR();
    var allowance = 30 - rs.cfg.passDays;
    if (t.defer === 'pending') {
      /* v3.9b 킥1 : 오늘 미룸 — 내일 2칸, 기한·못 갚을 때를 정직하게 */
      return '<section class="card today-card defer-card fade-up">' +
        streakRow(rs) + weekStrip(rs) +
        '<p class="tc-kicker">' + (R ? '미룸 · NO.' + pad(t.i) : '오늘은 미뤘어요') + '</p>' +
        '<p class="tc-title">내일 2칸이면 그대로 이어져요</p>' +
        '<p class="tc-sub">' + fmtMD(addDays(t.date, 1)) + '~' + fmtMD(t.rec.defer.due) + ' 중 하루 인증하면 오늘 몫까지 2칸이 채워져요. 연속도 건너뛰기도 그대로예요.<br>' +
          '그때까지 못 채우면 건너뛰기 1번이 쓰여요.</p>' +
        '<button class="big-btn" data-act="check"><span class="m">' + (R ? ic('receipt', 17) : (rs.verifyEff === 'photo' ? ic('camera', 18) : ic('check', 18))) + ' 그냥 오늘 할게요</span><span class="s">미루기를 취소하고 인증해요</span></button>' +
        '<div class="tc-row"><button class="skipbtn" data-act="undo">미루기 취소</button><button class="nudgebtn" data-act="nudge">' + ic('zap', 14) + ' ' + esc(nameOf('sponsor')) + ' 찌르기</button></div>' +
      '</section>';
    }
    return '<section class="card today-card fade-up">' +
      streakRow(rs) + weekStrip(rs) +
      '<p class="tc-kicker">' + (R ? '건너뜀 · NO.' + pad(t.i) : '오늘은 건너뛰었어요') + '</p>' +
      '<p class="tc-title">오늘은 건너뛰었어요</p>' +
      '<p class="tc-sub">' + (allowance > 0
        ? '건너뛰기가 ' + rs.skipLeft + '번 남았어요.'
        : '30일 모두 하는 약속이라 건너뛰기가 없어요.') + '</p>' +
      '<button class="big-btn" data-act="check"><span class="m">' + (R ? ic('receipt', 17) : (rs.verifyEff === 'photo' ? ic('camera', 18) : ic('check', 18))) + (isTicket(rs) ? ' 오늘 보상 +1칸' : ' 오늘 ' + won(rs.cfg.perDay) + '원 채우기') + '</span><span class="s">건너뛰기를 취소하고 인증해요</span></button>' +
      '<div class="tc-row"><button class="skipbtn" data-act="undo">건너뛰기 취소</button><button class="nudgebtn" data-act="nudge">' + ic('zap', 14) + ' ' + esc(nameOf('sponsor')) + ' 찌르기</button></div>' +
    '</section>';
  }

  function sponsorBlock(rs) {
    var cfg = rs.cfg;
    var t = rs.todayDay;
    var isDone = t.rec && t.rec.check;
    var isSkip = t.rec && t.rec.skip;
    var who = nameOf('challenger');
    var hasPh = !!(isDone && (t.rec.check.hasPhoto || demoPhotoFor(t)));
    var body = isDone
      ? '<p class="sp-status ok">오늘 인증 완료</p><p class="sp-desc">' + (t.rec.check.memo ? '“' + esc(t.rec.check.memo) + '”' : (hasPh ? '오늘 사진을 남겼어요' : '체크로 인증했어요')) +
        '<br>' + (isTicket(rs) ? '보상 칸이 한 칸 열렸어요 · ' + rs.done + ' / ' + cfg.passDays : '+' + won(cfg.perDay) + '원이 쌓였어요') + ' · ' + esc(ago(t.rec.check.t)) + '</p>'
      : isSkip && t.defer === 'pending'
        ? '<p class="sp-status">오늘은 미룸</p><p class="sp-desc">' + esc(josa(who, '이', '가')) + ' 오늘 몫을 미뤘어요.<br>' + fmtMD(t.rec.defer.due) + '까지 하루 2칸을 채우면 그대로 이어져요.</p>'
      : isSkip
        ? '<p class="sp-status">오늘은 건너뜀</p><p class="sp-desc">' + esc(josa(who, '이', '가')) + ' 오늘은 건너뛰기를 썼어요.<br>남은 건너뛰기 ' + rs.skipLeft + '번</p>'
        : '<p class="sp-status">아직 인증 전이에요</p><p class="sp-desc">' + esc(who) + '의 오늘 기록을 기다려요.</p>' + countdownLine(rs);
    var ch = rs.cheers[t.date];
    var stk = ch ? stickerOf(ch.st) : null;
    return '<section class="card sp-card fade-up">' +
      /* v2.7 : 부모 화면에서도 오늘 사진을 바로 본다 (예전에는 보드까지 내려가야 했다) */
      (hasPh ? '<div class="photo-hero" id="todayPhoto" data-date="' + t.date + '"><span class="glass">' + esc(nameOf('challenger')) + '의 오늘 사진' + (t.rec.check.src === 'album' ? ' · 앨범 · 확인 필요' : '') + (t.rec.check.item ? ' · 물건 ' + esc(t.rec.check.item) : '') + '</span></div>' : '') +
      streakRow(rs) + weekStrip(rs) +
      '<p class="sp-kicker">' + esc(who) + '의 오늘 · ' + t.i + '일차 · ' + fmtMDDOW(t.date) + '</p>' +
      '<div class="sp-ico">' + (isDone ? ic('check', 24) : isSkip ? ic('moon', 22) : ic('clock', 22)) + '</div>' + body +
      (isDone && ch
        ? '<div class="cheer-line better">' + ic('heart', 12) + (stk ? '<span class="stk st-' + stk.k + '">' + stk.label + '</span>' : '') + ' 내가 보낸 칭찬' + (ch.note ? ' · “' + esc(ch.note) + '”' : '') + '</div>'
        : '') +
      (isDone ? '<button class="gbtn cheerbtn" data-act="cheer-open" data-date="' + t.date + '">' + ic('heart', 15) + ' ' + (ch ? '칭찬 바꾸기' : '오늘 사진에 칭찬 남기기') + '</button>' : '') +
      (isDone ? '' : '<button class="big-btn" style="margin-top:14px" data-act="nudge"><span class="m">' + ic('zap', 17) + ' 찌르기 보내기</span><span class="s">' + esc(who) + ' 화면에 살짝 알려요</span></button>' +
      '<div class="sp-acts">' +
        '<button class="gbtn" data-act="ping">' + ic('bell', 15) + ' 오늘 인증 요청 카드 보내기</button>' +
        (rs.verifyEff === 'photo' ? '<button class="linkbtn" data-act="guide">' + ic('camera', 13) + ' 찍는 법 알려주기</button>' : '') +   /* v3.9.3 : 체크 계약엔 없음 */
      '</div>') +
      /* v3.7 (5차 검토·안심핑#83) : 데모는 맨 위에 같은 버튼이 있어 카드 안 버튼은 뺀다 */
      (App.room === 'demo301' ? '' : '<div class="tc-row"><button class="skipbtn" data-act="switch-to-challenger">' + ic('eye', 14) + ' ' + esc(who) + ' 화면 미리보기</button></div>') +
      '<div class="sp-stats">' +
        '<div><b>' + rs.done + '일</b><span>인증</span></div>' +
        '<div><b>' + rs.skipped + '일</b><span>건너뜀</span></div>' +
        '<div><b>' + (isTicket(rs) ? rs.done + '/' + cfg.passDays : won(rs.saved)) + '</b><span>' + (isTicket(rs) ? '보상 칸' : '쌓인 금액') + '</span></div>' +
      '</div>' +
      ((rs.cheerCount || 0) ? '<p class="sp-cheer">' + ic('heart', 12) + ' 보낸 칭찬 ' + rs.cheerCount + '개' + (rs.stickerCount ? ' · 스티커 ' + rs.stickerCount + '개' : '') + '</p>' : '') +
      /* v3.9c 킥3 : 단톡방용 주간 카드 — 이번 주 1일 이상 채웠을 때만 */
      (rs.weekDone ? '<button class="gbtn week-one" data-act="week-card-share">' + ic('share', 15) + ' 이번 주 우리 집 1장 <em>' + rs.weekDone + '/' + (rs.weekTotal || 7) + '</em></button>' : '') +
    '</section>';
  }

  /* ---------------- 정산 ---------------- */
  function timeline(rs) {
    var rows = rs.days.filter(function (d) { return (d.rec && d.rec.check) || (d.rec && d.rec.skip); })
      .slice().reverse().map(function (d) {
        var isCheck = d.rec && d.rec.check;
        var dt = parseKey(d.date);
        var meta = '';
        if (isCheck) {
          var at = d.rec.check.t ? new Date(d.rec.check.t) : null;
          meta = (d.rec.check.hasPhoto ? (d.rec.check.src === 'album' ? '앨범 사진' : '사진') : '체크')
            + (at ? ' · ' + pad(at.getHours()) + ':' + pad(at.getMinutes()) : '');
          /* V32-191 : 부모가 확인한 날은 기록에도 표시 */
          if (rs.approvals && rs.approvals[d.date]) meta += ' · ' + (App.role === 'challenger' ? '부모님 확인' : '확인 도장');
          if (d.rec.check.item) meta += ' · 물건 ' + esc(d.rec.check.item);
          if (rs.hold && rs.hold.date === d.date) meta += rs.holdOff ? ' · 보류 → 풀림' : ' · 도장 보류 중';
        }
        return '<div class="tl-item">' +
          '<div class="tl-date"><b>' + pad(dt.getDate()) + '</b>' + (dt.getMonth() + 1) + '월</div>' +
          '<div class="tl-body"><b>' + (isCheck ? '인증' : '건너뜀') + ' · ' + DOW[dt.getDay()] + '요일</b>' +
            '<span>' + (isCheck ? esc(d.rec.check.memo || '메모 없음') : '쉬어간 날') + '</span>' +
            (meta ? '<em class="tl-meta">' + meta + '</em>' : '') + '</div>' +
          '<div class="tl-amt ' + (isCheck ? 'plus' : '') + '">' + (isCheck ? (isTicket(rs) ? '+1칸' : '+' + won(rs.cfg.perDay)) : '—') + '</div>' +
        '</div>';
      }).join('');
    return rows ? '<div class="timeline">' + rows + '</div>' : '<p class="empty-note">아직 기록이 없어요.</p>';
  }

  /* 완주 후 흐름 : 보상 지급 도장(부분 보상 포함) + 다음 30일 이어가기 */
  function rewardBlock(rs) {
    var paid = rs.reward;
    var who = nameOf('sponsor');
    var partial = !!(paid && paid.kind === 'partial');
    var mine = App.role === 'sponsor' && canWrite();
    var body;
    if (paid) {
      body = '<div class="paid-stamp"><b>' + (partial ? '부분 보상 지급' : '보상 지급 완료') + '</b><span>' + fmtDot(dateKey(new Date(paid.t || Date.now()))) + ' · ' + roleLabel(paid.by) + '</span></div>' +
        (partial && paid.amount ? '<div class="pay-split"><span>약속 ' + won(rs.saved) + '원</span><span>실제 지급 ' + won(paid.amount) + '원 (부분)</span></div>' : '') +
        (partial && paid.note ? '<p class="rb-note">“' + esc(paid.note) + '”</p>' : '') +
        (rs.rewardPhoto ? '<figure class="reward-photo"><img src="' + esc(safeImg(rs.rewardPhoto.photo)) + '" alt="보상 전달 사진"><figcaption>보상을 건넨 순간 · ' + fmtMD(dateKey(new Date(rs.rewardPhoto.t || Date.now()))) + '</figcaption></figure>' : '') +
        (mine && !rs.rewardPhoto ? '<button class="gbtn" data-act="reward-photo">' + ic('camera', 15) + ' 보상 전달 사진 남기기 (선택)</button>' : '') +
        '<p class="rb-note">' + esc(josa(who, '이', '가')) + ' 보상을 건넸어요.' + (mine ? ' <button class="linkbtn" data-act="reward-undo">도장 취소</button>' : '') + '</p>';
    } else {
      var head = rs.success
        ? (mine
          ? '<p class="rb-note">성공 기준 ' + rs.cfg.passDays + '일을 넘었어요. 보상을 건넸다면 도장을 찍어주세요.</p>' +
            '<button class="stamp-btn" data-act="reward">' + ic('gift', 17) + ' 보상 지급 완료 도장</button>'
          : '<p class="rb-note">성공 기준 ' + rs.cfg.passDays + '일을 넘었어요. ' + esc(josa(who, '이', '가')) + ' 보상을 건네면 도장이 찍혀요.</p>')
        : '<p class="rb-note">' + (App.role === 'challenger'
            ? (isTicket(rs) ? rs.cfg.passDays + '일을 채우면 보상이 열려요. 지금 ' + rs.done + '칸.' : rs.cfg.passDays + '일 채우면 ' + (rs.bonus ? '보너스!' : '완주 도장!') + ' (지금 ' + rs.done + '일)')
            : (isTicket(rs) ? '성공 기준 ' + rs.cfg.passDays + '일을 채우면 보상 도장을 찍을 수 있어요. 지금 ' + rs.done + '칸.' : '성공 기준 ' + rs.cfg.passDays + '일을 채우면 ' + (rs.bonus ? '보너스를 주고 ' : '') + '완주 도장을 찍어요. 지금 ' + rs.done + '일.')) + '</p>';
      /* v2.7 : 부분 보상은 끝났거나 성공이 불가능해졌을 때만 (1일차부터 보이면 헷갈린다) · v3.6 : 비금전 계약엔 없음 */
      body = head + (mine && !isTicket(rs) && (rs.over || rs.impossible || rs.success)
        ? '<button class="gbtn" data-act="partial">' + ic('pen', 14) + ' 약속과 다른 금액으로 지급 (부분 보상)</button>'
        : '');
    }
    /* v3.9a P0-2 : 부모의 '보냈다고 표시'와 아이의 '받았어요'를 같은 카드에 나란히 — 금액·지급 여부는 앱이 판정하지 않는다 */
    if (paid || rs.received) body += '<p class="rb-note pay-states">' + ic('check', 13) + ' ' + payStateLine(rs) + '</p>';
    return '<section class="card reward-card fade-up">' +
      '<div class="rb-head"><p class="set-label">' + (isTicket(rs) ? '보상 티켓' : '완주 보너스') + '</p>' +
        (rs.bonus ? '<span class="rb-bonus">' + esc(rs.bonus) + '</span>' : (isTicket(rs) || App.role === 'challenger' ? '' : '<span class="rb-bonus none">보너스 없음</span>')) + '</div>' +
      body +
      /* v2.7 : 다음 30일은 끝났거나 성공 기준을 넘었을 때만 */
      ((rs.over || rs.success || rs.impossible)
        ? '<button class="cta alt" data-act="next30">' + ic('flame', 17) + ' 다음 30일 이어가기</button>' +
          '<p class="rb-note sm">' + '지금 조건 그대로 새 계약서를 써요.' + '</p>'
        : '') +
    '</section>';
  }

  /* v2.5 : 중간 자랑 카드 — 스토리·카톡 올리기 */
  function shareBlock(rs) {
    return '<section class="card share-card fade-up">' +
      '<div class="share-head"><b>중간 자랑 카드</b><span>스토리·카톡용</span></div>' +
      '<p class="share-d">지금까지 채운 ' + rs.done + '일' + (isTicket(rs) ? '을' : '과 쌓인 ' + won(rs.saved) + '원을') + ' 한 장으로 만들어요. 30일을 다 기다리지 않아도 자랑할 수 있어요.</p>' +
      (navigator.share ? '<button class="cta alt" data-act="share-card">' + ic('share', 16) + ' 자랑 카드 공유하기</button>' : '') +
      '<button class="gbtn" data-act="share-card-save">' + ic('save', 15) + ' 이미지로 저장</button>' +
      ((rs.over || rs.success) && App.role !== 'challenger' ? '<button class="gbtn" data-act="share-app">' + ic('users', 15) + ' 친구 부모에게도 알려주기</button>' : '') +
    '</section>';
  }
  /* v2.5 : 기록 보관 — 계약이 끝난 뒤에도 부모가 남길 수 있게 */
  function keepBlock(rs) {
    if (App.role === 'challenger') return '';
    return '<section class="card keep-card fade-up">' +
      '<div class="share-head"><b>기록 보관</b><span>내 폰으로</span></div>' +
      '<p class="share-d">계약 조건과 날짜별 기록을 파일로 저장해요. 사진은 빠져요.</p>' +
      '<button class="gbtn" data-act="export-json">' + ic('save', 15) + ' 기록 파일 저장</button>' +
      '<button class="gbtn" data-act="export-csv">' + ic('receipt', 15) + ' 엑셀로 저장</button>' +
      '<button class="gbtn" data-act="export-text">' + ic('pen', 15) + ' 요약 글 복사</button>' +
    '</section>';
  }

  /* v3.3 : 추가 보상 계산 — 달성률 보너스(27일↑ +10%, 30일 +20%) · 저축 매칭 */
  function extraPay(rs) {
    var c = rs.cfg, base = rs.saved;
    var tierPct = !c.tiers ? 0 : (rs.done >= 30 ? 20 : (rs.done >= 27 ? 10 : 0));
    var tier = Math.round(base * tierPct / 100 / 10) * 10;
    var match = Math.round(base * (c.match || 0) / 100 / 10) * 10;
    return { tierPct: tierPct, tier: tier, match: match, total: base + tier + match };
  }
  /* v3.8 : 30일 앨범 — 정산 탭 첫 화면에 한 카드로 (본문 길이를 줄이려고 설명 문단은 뺐다) */
  function albumCard(rs) {
    return '<section class="card album-card fade-up">' +
      '<div class="share-head"><b>' + ic('image', 15) + ' 30일 앨범</b><span>' + (App.role === 'challenger' ? '인쇄용 PDF' : 'PDF · 카드뉴스') + '</span></div>' +
      '<div class="extra-acts">' +
        '<button class="gbtn" data-act="album">' + ic('image', 15) + ' 앨범 · PDF</button>' +
        '<button class="gbtn" data-act="notebook">' + ic('book', 15) + ' ' + notebookLabel(rs) + '</button>' +
        (App.role === 'challenger' ? '' : '<button class="gbtn" data-act="cardnews">' + ic('share', 15) + ' 카드뉴스 4장</button>') +
      '</div>' +
    '</section>';
  }

  /* v3.8 : 정산 탭 접이식 묶음 — 부가·이력·상세는 기본 접힘. 열어 둔 상태는 다시 그려도 유지 */
  function foldOpen(k) { return !!(App.folds && App.folds[k]); }
  function foldGroup(k, title, sub, inner) {
    if (!inner) return '';
    var open = foldOpen(k);
    return '<button class="fold-row' + (open ? ' open' : '') + '" data-act="fold" data-fold="' + k + '" aria-expanded="' + open + '" aria-controls="fold-' + k + '">' +
        '<span class="fr-t"><b>' + title + '</b><em>' + sub + '</em></span>' +
        '<span class="fr-ic" aria-hidden="true">' + ic('chev', 15) + '</span></button>' +
      '<div class="fold-body" id="fold-' + k + '"' + (open ? '' : ' hidden') + '>' + inner + '</div>';
  }

  /* v3.7.3 : 새 계약서 미리보기 '30일 최대' — 달성률 보너스(30일 20%)·저축 매칭까지 더한 금액 */
  function maxPay(c) {
    var base = (Number(c.perDay) || 0) * 30;
    return base + Math.round(base * ((c.tiers ? 20 : 0) + (Number(c.match) || 0)) / 100 / 10) * 10;
  }
  function splitOf() {
    var v = '50-30-20';
    try { v = localStorage.getItem('jaksim301:split:' + App.room) || v; } catch (e) {}
    var a = v.split('-').map(Number);
    return (a.length === 3 && a[0] + a[1] + a[2] === 100) ? a : [50, 30, 20];
  }
  /* 정산 탭 : 추가 보상 + '모으기·쓰기·나누기' (아이부자식 금융 습관 · 기록만, 돈은 앱 밖) */
  function extraBlock(rs) {
    var c = rs.cfg, x = extraPay(rs), out = '';
    if (c.tiers || c.match) {
      out += '<section class="card extra-card fade-up"><div class="share-head"><b>' + ic('gift', 15) + ' 추가 보상</b><span>계약서 조항</span></div>' +
        (c.tiers ? '<div class="row"><span>달성률 보너스 ' + (x.tierPct ? '+' + x.tierPct + '%' : '(27일부터)') + '</span><b>' + won(x.tier) + '원</b></div>' : '') +
        (c.match ? '<div class="row"><span>저축 매칭 ' + c.match + '%</span><b>' + won(x.match) + '원</b></div>' : '') +
        '<div class="row total"><span>모두 합쳐</span><b class="big">' + won(x.total) + '원</b></div>' +
        (c.tiers && !x.tierPct && !rs.over ? '<p class="fineprint">27일을 채우면 모은 돈의 10%, 30일 모두면 20%가 붙어요(둘 중 하나) · 지금 ' + rs.done + '일</p>' : '') +
      '</section>';
    }
    if (x.total > 0) {
      var sp = splitOf(), names = ['모으기', '쓰기', '나누기'], icons = ['save', 'gift', 'heart'];
      var presets = [[50, 30, 20], [70, 20, 10], [34, 33, 33]];
      out += '<section class="card split-card fade-up"><div class="share-head"><b>' + ic('pie', 15) + (App.role === 'challenger' ? ' 받을 돈 나눠 보기' : ' ' + esc(nameOf('challenger')) + ' 용돈 나누기') + '</b><span>계획만 세워요</span></div>' +
        '<div class="split-grid">' + names.map(function (n, i) {
          return '<div class="split-cell"><span class="sc-ico">' + ic(icons[i], 16) + '</span><b>' + n + '</b><em>' + sp[i] + '%</em><strong>' + won(Math.round(x.total * sp[i] / 100 / 10) * 10) + '원</strong></div>';
        }).join('') + '</div>' +
        '<div class="chips">' + presets.map(function (p) {
          var on = p.join('-') === sp.join('-');
          return '<button class="chip sm ' + (on ? 'on' : '') + '" data-act="split-set" data-split="' + p.join('-') + '" aria-pressed="' + on + '">' + p.join(' · ') + '%</button>';
        }).join('') + '</div>' +
        '<p class="fineprint">모으기는 저금통, 쓰기는 사고 싶은 것, 나누기는 기부·선물이에요. 이 기기에만 저장돼요.</p>' +
      '</section>';
    }
    return out;
  }

  /* v3.8 : 증명서 — 주 버튼(라임)은 '증명서 이미지 저장' 하나만, 나머지는 보조 버튼 */
  function certCard() {
    return '<section class="card cert-card fade-up">' +
      '<div class="share-head"><b>' + ic('receipt', 15) + ' 증명서</b><span>세로 이미지 · A4</span></div>' +
      '<button class="cta" data-act="cert">' + ic('save', 16) + ' 증명서 이미지 저장</button>' +
      '<button class="gbtn" data-act="cert-share">' + ic('link', 14) + ' 증명서 공유하기</button>' +
      '<button class="gbtn" data-act="cert-print">' + ic('receipt', 14) + ' 인쇄용 증명서 (A4)</button>' +
      '<p class="fineprint">카톡에 올리거나, 인쇄해 냉장고에 붙여 두세요</p>' +
      /* v3.9.3 (킬러 테스트 P2) : 외부 테스트 링크는 계약이 끝난 뒤에만 — 진행 중엔 정산 화면을 벗어나게 하지 않는다 */
      ((roomState() || {}).over ? ecoLink('test') : '') +
    '</section>';
  }

  /* v3.9b P0-4 : 밍기적 생태계 — 자리마다 목적이 다른 링크 하나씩 (어른 화면만 · 아이 화면에는 넣지 않는다).
     같은 오리진은 상대 주소, 클릭은 track('eco_*') 로 이름 없이 횟수만 */
  var ECO = {
    /* v3.9.3 : 실제 페이지(직장인 다이어트 루틴 점수 테스트)와 같은 이름으로 */
    test: { href: 'minggi-test/?ref=cert', ico: 'heart', t: '30일 끝! 이제 내 루틴도 1분 점검', s: '약사가 만든 직장인 다이어트 루틴 테스트' },
    chores: { href: 'chores/?ref=settle', ico: 'broom', t: '다음 30일은 집안일 맞춤도로 정하기', s: '누가 뭘 맡을지 5분 테스트' },
    blog: { href: 'https://m.blog.naver.com/mingmiracleyaksa', ico: 'book', t: '밍기적약사의 혼잣말', s: '블로그 · 새 창', ext: true }
  };
  function ecoLink(k, cls) {
    if (App.role === 'challenger') return '';
    var e = ECO[k]; if (!e) return '';
    return '<a class="' + (cls || 'eco-link') + '" data-eco="' + k + '" href="' + e.href + '"' + (e.ext ? ' target="_blank" rel="noopener"' : '') + '>' +
      '<span class="mi-ico">' + ic(e.ico, cls ? 18 : 15) + '</span><span class="mi-t">' + e.t + '<em>' + e.s + '</em></span><span class="mi-ar">' + ic('arrow', 14) + '</span></a>';
  }

  /* v3.8 : 정산 탭 — 핵심 요약만 위에 두고 이력·상세는 접어 둔다 (4.6화면 → 2화면 안쪽) */
  function recordFoldInner(rs) {
    return '<div class="section-h"><h3>' + (isR() ? '도장 카드' : '포토 보드') + '</h3><span>' + rs.done + '/30</span></div>' +
      '<div class="card board-card">' + mosaic(rs) + boardLegend(rs) + '</div>' +
      '<div class="section-h"><h3>날짜별 기록</h3><span>' + rs.done + '건</span></div>' + timeline(rs);
  }

  /* v3.6 : 비금전 계약의 정산 탭 = 보상 티켓 해금 카드 하나로 */
  function ticketSettle(rs) {
    var cfg = rs.cfg;
    var pct = goalPct(rs.done, cfg.passDays);
    var left = Math.max(0, cfg.passDays - rs.done);
    var open = rs.done >= cfg.passDays;
    var cells = '';
    for (var i = 1; i <= cfg.passDays; i++) cells += '<i class="' + (i <= rs.done ? 'on' : '') + '"></i>';
    var weekNote = '<div class="week-note">' + ic('flame', 14) +
      '<span>이번 주 <b>' + rs.weekDone + '/' + rs.weekTotal + '일</b> 인증' +
      (rs.bestStreak ? ' · 최고 <b>' + rs.bestStreak + '일</b> 연속' : '') + '</span></div>';
    return '<div class="fade-up">' + weekNote +
      '<section class="card unlock-card' + (open ? ' open' : '') + '" aria-label="보상 티켓 해금">' +
        '<p class="uc-kicker">' + ic(open ? 'gift' : 'key', 14) + ' 보상 티켓</p>' +
        '<p class="uc-name">' + esc(ticketOf(cfg)) + '</p>' +
        '<div class="uc-cells" aria-hidden="true">' + cells + '</div>' +
        '<div class="uc-line"><b>' + rs.done + ' / ' + cfg.passDays + '</b><span>' + pct + '%</span></div>' +
        '<div class="uc-bar" role="progressbar" aria-label="보상 해금 진행" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + pct + '" aria-valuetext="목표 ' + cfg.passDays + '일 중 ' + rs.done + '일"><i style="width:' + pct + '%"></i></div>' +
        '<p class="uc-status ' + (open ? 'ok' : '') + '">' + (open ? '🔓 보상 열림!' : '🔒 ' + left + '칸 더 채우면 열려요') + '</p>' +
        '<p class="uc-note">돈 대신 약속한 보상 하나</p>' +
      '</section>' +
      certCard() +
      missCard(rs) +
      letterCard(rs) +
      albumCard(rs) +
      foldGroup('detail', '정산 상세', '완주 보너스 · 다음 30일 · 달성 배지', rewardBlock(rs) + (App.role === 'challenger' ? '' : milestoneRow(rs))) +
      foldGroup('record', '기록 · 포토 보드', rs.done + '/30칸 · 날짜별 ' + rs.done + '건', recordFoldInner(rs)) +
      foldGroup('more', '보관 · 더 보기', '기록 파일 · 앨범 밖 설정', keepBlock(rs) + settleExtra(rs)) +
      ecoLink('chores', 'eco-link settle-eco') +
    '</div>';
  }

  /* v3.9a P0-2 : 정산 맨 위 확인 요약 — 부모 서명 여부 · 확인 도장 · 앨범 사진 · 보냈다/받았다 (앱은 판정하지 않고 보여 주기만) */
  function payStateLine(rs, neutral) {
    return '보냈다고 표시 ' + (rs.reward ? fmtDot(dateKey(new Date(rs.reward.t || Date.now()))) : '—') +
      ' · ' + (App.role === 'challenger' && !neutral ? '내가 받았다고 확인 ' : '아이 수령 확인 ') +
      (rs.received ? fmtDot(dateKey(new Date(Number(rs.received.t) || Date.now()))) : '—');
  }
  function albumDays(rs) {
    return rs.days.filter(function (d) { return d.rec && d.rec.check && d.rec.check.hasPhoto && d.rec.check.src === 'album'; }).length;
  }
  function settleAudit(rs) {
    if (!rs || rs.beforeStart) return '';
    var noApprove = Math.max(0, rs.done - (rs.approvalCount || 0));
    var alb = albumDays(rs);
    var lines = [];
    if (!signedRole(rs, 'sponsor')) lines.push('<p class="sa-mark">' + ic('pen', 12) + ' 부모 서명 전</p>');
    /* 아이 화면에는 '확인 없이 인증 N일'을 보이지 않는다 — 감시·추궁으로 읽히지 않게 (부모·증인 화면에만) */
    if (rs.done > 0 && App.role !== 'challenger') {
      lines.push('<p>부모 확인 <b>' + (rs.approvalCount || 0) + '일</b> · 확인 없이 인증 <b>' + noApprove + '일</b>' +
        (alb ? ' · 앨범 사진 <b>' + alb + '일</b>' : '') + ' <span>(인증 ' + rs.done + '일 중)</span></p>');
    }
    if (rs.over || rs.reward || rs.received) lines.push('<p>' + payStateLine(rs) + '</p>');
    /* v3.9c 킥3 : 보류권 기록 (관계 규칙 — 돈은 그대로) */
    if (rs.hold) lines.push('<p>' + ic('lock', 12) + ' 보류 <b>1회</b> · 해제 <b>' + (rs.holdOff ? 1 : 0) + '회</b> <span>(' + fmtMD(rs.hold.date) + ')</span></p>');
    if (!lines.length) return '';
    return '<section class="card settle-audit fade-up" aria-label="확인 기록">' + lines.join('') + '</section>';
  }

  function settleSection(rs) {
    if (isTicket(rs)) return ticketSettle(rs).replace('<div class="fade-up">', '<div class="fade-up">' + settleAudit(rs));
    var cfg = rs.cfg;
    var successNow = rs.done >= cfg.passDays;
    var canPay = App.role === 'sponsor' && canWrite();
    var passText = successNow ? '✓ 성공 기준을 넘었어요'
      : rs.impossible ? '성공 기준에 닿을 수 없어요'
      : rs.onTrack ? '남은 날을 채우면 성공해요' : '조금 더 채워야 해요';

    /* 송금 UI는 돈을 보내는 사람(응원자)에게만. 아이 화면에는 받을 금액과 [받았어요]만 */
    var payBlock = canPay
      ? (rs.over || rs.reward
        ? '<div class="pay-row one">' +
            '<button class="pay-btn" data-act="pay" data-method="toss">보낼 금액 보기 · 송금 앱 열기</button>' +
          '</div><p class="fineprint">앱은 돈을 보내지 않아요 · 두 분이 직접 주고받아요</p>'
        : '<p class="fineprint">30일이 끝나면 여기서 송금 앱을 열 수 있어요</p>')
      /* v3.8 : 아이 화면 — 30일 전에는 위 요약 카드가 금액을 이미 보여 주므로 큰 상자(약 150px)를 뺐다.
         끝났거나 보상이 있을 때만 받을 금액·[받았어요]를 보여 준다. */
      : ((rs.over || rs.reward || rs.received) ? '<div class="receive-box">' +
          '<p class="rb-k">' + esc(josa(nameOf('sponsor'), '이', '가')) + ' 보낼 금액</p>' +
          '<p class="receive-amt">' + won(extraPay(rs).total) + '<small>원</small></p>' +
          (rs.received
            ? '<p class="receive-done">' + ic('check', 13) + ' ' + fmtDot(dateKey(new Date(Number(rs.received.t) || Date.now()))) + '에 받았다고 확인했어요</p>'
            : (App.role === 'challenger' && canWrite() && (rs.over || rs.reward)
              ? '<button class="cta alt" data-act="received">' + ic('check', 16) + ' 받았어요</button>'
              : '<p class="fineprint">' + esc(josa(nameOf('sponsor'), '이', '가')) + ' 보내면 받았다고 표시할 수 있어요</p>')) +
        '</div>' : '');

    var impossibleCard = rs.impossible
      ? '<section class="card warn-card fade-up">' +
          '<p class="warn-t">' + ic('clock', 15) + ' 이번 계약은 성공 기준에 닿을 수 없어요</p>' +
          '<p class="warn-d">남은 ' + rs.daysAfterToday + '일을 모두 채워도 ' + rs.maxPossible + '일이에요 · 성공 기준 ' + cfg.passDays + '일<br>' +
            '지금 ' + rs.done + '일 = ' + won(rs.saved) + '원' + (App.role === 'challenger' ? '' : ' 정산') + '</p>' +
          '<div class="warn-acts">' +
            '<button class="gbtn" data-act="lower-goal">성공 기준 ' + Math.max(1, Math.min(30, rs.maxPossible)) + '일로 낮춰 다시</button>' +
            '<button class="gbtn" data-act="next30">다음 30일</button>' +
          '</div>' +
        '</section>'
      : '';

    var weekNote = '<div class="week-note">' + ic('flame', 14) +
      '<span>이번 주 <b>' + rs.weekDone + '/' + rs.weekTotal + '일</b> 인증' +
      (rs.bestStreak ? ' · 최고 <b>' + rs.bestStreak + '일</b> 연속' : '') + '</span></div>';

    if (isR()) {
      return '<div class="fade-up">' + settleAudit(rs) + impossibleCard + weekNote +
        '<div class="rcpt-wrap"><div class="rcpt-paper">' +
          '<div class="rc-head"><div class="rc-brand">SETTLEMENT</div><div class="rc-sub">30-DAY CONTRACT RECEIPT</div></div>' +
          '<div class="rc-meta">' +
            '<div><span>FROM</span><span>응원자 ' + esc(nameOf('sponsor')) + '</span></div>' +
            '<div><span>TO</span><span>도전자 ' + esc(nameOf('challenger')) + '</span></div>' +
            '<div><span>PERIOD</span><span>' + fmtDot(rs.start) + ' — ' + fmtDot(rs.end) + '</span></div>' +
          '</div>' +
          '<hr class="rc-hr">' +
          '<div class="rc-line"><span class="k">계약</span><span class="v" style="max-width:60%;text-align:right">' + esc(cfg.goal) + '</span></div>' +
          '<div class="rc-line"><span class="k">하루 금액</span><span class="v">' + won(cfg.perDay) + '원</span></div>' +
          '<hr class="rc-hr">' +
          '<div class="rc-line"><span class="k">인증 ' + rs.paidDays + '일 × ' + won(cfg.perDay) + '</span><span class="v">' + won(rs.saved) + '</span></div>' +
          (rs.repaidN ? '<div class="rc-line rc-defer"><span class="k">미룬 날 ' + rs.repaidN + '일 포함(보드 ' + (rs.repaidN * 2) + '칸, 정산 ' + rs.repaidN + '일치)</span><span class="v">—</span></div>' : '') +
          '<div class="rc-line"><span class="k">미인증 · 건너뜀 ' + (rs.skipped + rs.missed) + '일</span><span class="v">—</span></div>' +
          '<div class="rc-total"><span class="k">정산 예정</span><span class="v">' + won(rs.saved) + '<small>원</small></span></div>' +
          '<div class="rc-sub-lines">' +
            '<div class="rc-line" style="padding:2px;">성공 기준 <b>' + cfg.passDays + '일</b></div>' +
            '<div class="rc-line" style="padding:2px;">현재 <b>' + (successNow ? '기준 통과' : (rs.impossible ? '성공 불가' : (rs.onTrack ? '아직 가능' : '조금 더 필요'))) + '</b></div>' +
          '</div>' +
          /* v3.8 : 도장 카드(30칸)는 '기록' 묶음으로 옮기고 영수증에는 한 줄만 — 정산 탭 길이를 2화면 안으로 */
          '<div class="rc-line" style="padding:2px;"><span class="k">도장 카드</span><span class="v">' + rs.done + ' / 30</span></div>' +
          '<div class="rc-stamp"><b>' + (successNow ? '성공' : '진행중') + '</b><span>' + (successNow ? 'PASSED' : 'ON TRACK') + '</span></div>' +
          '<div class="barcode"></div><div class="barcode-num">301 SETTLE ' + rs.done + ' 30</div>' +
          '<div class="rc-note">이 영수증은 정산 안내용입니다 · 실제 송금은 두 분이 직접</div>' +
        '</div></div>' +
        payBlock +
        certCard() +
        missCard(rs) +
        letterCard(rs) +
        albumCard(rs) +
        foldGroup('detail', '정산 상세', '추가 보상 · 완주 보너스 · 성공 기준', rewardBlock(rs) + extraBlock(rs) + (App.role === 'challenger' ? '' : milestoneRow(rs))) +
        foldGroup('record', '기록 · 날짜별', rs.done + '/30칸 · 날짜별 ' + rs.done + '건', recordFoldInner(rs)) +
        foldGroup('more', '보관 · 더 보기', '자랑 카드 · 기록 파일 · 다음 약속', shareBlock(rs) + keepBlock(rs) + settleExtra(rs)) +
        ecoLink('chores', 'eco-link settle-eco') +
      '</div>';
    }

    var rows = [
      ['인증 일수', rs.done + '일', ''],
      ['하루 금액', won(cfg.perDay) + '원', ''],
      /* v3.7.3 : 아이 화면은 위 큰 숫자와 같은 '모은 돈' 줄을 빼서 같은 금액이 세 번 나오지 않게 */
      (App.role === 'challenger' && extraPay(rs).total <= rs.saved) ? null : [App.role === 'challenger' ? '모은 돈' : '정산 예정', won(rs.saved) + '원', extraPay(rs).total > rs.saved ? '' : 'big'],
      /* v3.3 : 추가 보상이 있으면 합계 줄 */
      extraPay(rs).total > rs.saved ? ['추가 보상 포함', won(extraPay(rs).total) + '원', 'big'] : null,
      [App.role === 'challenger' ? '주는 사람' : '정산 방향', App.role === 'challenger' ? nameOf('sponsor') : nameOf('sponsor') + ' → ' + nameOf('challenger'), ''],
      ['성공 기준', '30일 중 ' + cfg.passDays + '일', '']
    ].filter(Boolean).map(function (r) {
      return '<div class="row"><span>' + r[0] + '</span><b class="' + r[2] + '">' + esc(r[1]) + '</b></div>';
    }).join('');

    var pct = goalPct(rs.done, cfg.passDays);
    return '<div class="fade-up">' +
      settleAudit(rs) + impossibleCard + weekNote +
      '<section class="card settle-top glow-card">' +
        '<p class="set-label">' + (App.role === 'challenger' ? '지금까지 모은 돈' : (rs.over ? '30일 정산' : '지금까지 쌓인 금액')) + '</p>' +
        '<p class="set-amount">' + won(rs.saved) + '<small>원</small></p>' +
        '<p class="set-sub">' + rs.paidDays + '일 × ' + won(cfg.perDay) + '원 · ' + esc(nameOf('sponsor')) + ' → ' + esc(nameOf('challenger')) + '</p>' +
        (rs.repaidN ? '<p class="set-sub set-defer">미룬 날 ' + rs.repaidN + '일 포함(보드 ' + (rs.repaidN * 2) + '칸, 정산 ' + rs.repaidN + '일치)</p>' : '') +
        '<div class="set-prog"><div class="sp-bar" role="progressbar" aria-label="성공 기준 진행" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + pct + '" aria-valuetext="성공 기준 ' + cfg.passDays + '일 중 ' + rs.done + '일"><i style="width:' + pct + '%"></i></div>' +
          '<span><b>' + rs.done + ' / ' + cfg.passDays + '일</b> · ' + pct + '%</span></div>' +
        '<p class="set-rule">' + ruleLine(cfg) + '</p>' +
        '<span class="pass-badge ' + (successNow ? 'ok' : (rs.impossible ? 'bad' : '')) + '">' + passText + '</span>' +
      '</section>' +
      payBlock +
      certCard() +
      missCard(rs) +
      letterCard(rs) +
      albumCard(rs) +
      foldGroup('detail', '정산 상세', '인증 일수 · 하루 금액 · 추가 보상', '<div class="card ledger">' + rows + '</div>' + rewardBlock(rs) + extraBlock(rs) + (App.role === 'challenger' ? '' : milestoneRow(rs))) +
      foldGroup('record', '기록 · 포토 보드', rs.done + '/30칸 · 날짜별 ' + rs.done + '건', recordFoldInner(rs)) +
      foldGroup('more', '보관 · 더 보기', '자랑 카드 · 기록 파일 · 다음 약속', shareBlock(rs) + keepBlock(rs) + settleExtra(rs)) +
      ecoLink('chores', 'eco-link settle-eco') +
    '</div>';
  }

  /* v3.0 : 보낼 것이 남았을 때 오늘 화면 위에 한 줄 (오프라인 복구) */
  function queueBar() {
    if (App.room === 'demo301' || App.role === 'witness') return '';
    var pend = Array.from(Sync.ops.values()).filter(function (o) { return o && o.id && !Sync.known.has(o.id); }).length;
    var phq = Object.keys(Photos.pending || {}).length;
    if (!pend && !phq) return '';
    return '<div class="queue-bar" role="status" aria-live="polite">' + ic('save', 13) +
      '<span>보낼 기록 ' + pend + '개' + (phq ? ' · 사진 ' + phq + '장' : '') + ' · 연결되면 자동으로 보내요</span>' +
      '<button data-act="retry-sync">지금 보내기</button></div>';
  }

  /* v3.0 : 계약서를 불러오는 동안의 뼈대 화면 */
  function loadingCard() {
    return '<div class="card notice-card skeleton" role="status" aria-label="계약서를 불러오는 중">' +
      '<div class="sk sk-t"></div><div class="sk sk-l"></div><div class="sk sk-l short"></div>' +
      '<div class="sk sk-box"></div><p class="nc-d">계약서를 불러오는 중…</p></div>';
  }

  /* v3.8 : 정산 탭 아래 — 다음 약속·쉼표·반 (편지·미달 영수증은 핵심 요약에 따로) */
  function settleExtra(rs) {
    return nextRecBlock(rs) + pauseHistory(rs) + classBlock(rs);
  }

  /* ---------------- 계약서 ---------------- */
  function contractSection(rs) {
    var cfg = rs.cfg;
    var p = PRESETS[cfg.preset] || PRESETS.parent;
    var mySign = rs.signs || {};
    var sigC = (cfg.sigBy === 'challenger' && cfg.sig) ? cfg.sig : ((mySign.challenger && mySign.challenger.sig) || '');
    var sigS = (cfg.sigBy === 'sponsor' && cfg.sig) ? cfg.sig : ((mySign.sponsor && mySign.sponsor.sig) || '');
    var bothSigned = !!(sigC && sigS);
    var sigImg = function (src) { return src ? '<img src="' + esc(safeImg(src)) + '" alt="서명">' : '<span class="sig-empty">서명 전</span>'; };
    /* v3.0 : 서명 전 빈칸을 버튼으로 — 누르면 바로 서명 화면 */
    var sigCell = function (role, src) {
      var isMine = App.role === role && canWrite() && !rs.over;
      var done = !!src || !!(rs.signs && rs.signs[role]);
      if (done || !isMine) return '<div class="line">' + sigImg(src) + '</div>';
      return '<div class="line"><button class="sign-now" data-act="sign-open">' + ic('pen', 14) + ' 서명하기</button></div>';
    };

    var card =
      '<div class="contract-card ' + (isR() ? 'rcpt-paper' : 'card') + '">' +
        '<div class="cc-head">' +
          '<span class="cc-doc">' + (isR() ? 'CONTRACT NO. 0301' : '30일 약속') + '</span>' +
          '<span class="cc-seal">작심<br>삼공일</span>' +
        '</div>' +
        '<h2 class="cc-title">' + esc(cfg.goal) + '</h2>' +
        (rs.round > 1 ? '<p class="cc-round">' + rs.round + '회차 계약' + (rs.prevRounds.length ? ' · 지난 ' + (rs.round - 1) + '회차 ' + (Number(rs.prevRounds[rs.prevRounds.length - 1].done) || 0) + '일' : '') + '</p>' : '') +
        '<div class="cc-parties">' +
          '<span>도전자 <b>' + esc(nameOf('challenger')) + '</b>' + relTail(p, 'challenger', ' · ') + '</span>' +
          '<span>응원자 <b>' + esc(nameOf('sponsor')) + '</b>' + relTail(p, 'sponsor', ' · ') + '</span>' +
        '</div>' +
        '<div class="cc-clauses">' +
          '<div><em>1</em><span><b>기간</b> ' + fmtDot(rs.start) + ' — ' + fmtDot(rs.end) + ' (30일)</span></div>' +
          '<div><em>2</em><span><b>매일 인증</b> ' + (cfg.verify === 'photo' ? ('사진 1장' + (cfg.allowAlbum !== false ? ', 앨범 사진도 돼요' : ', 카메라로만')) : '체크 1번') + ' · ' + (isTicket(rs) ? '보상 칸 +1' : '하루 ' + won(cfg.perDay) + '원') + '</span></div>' +
          '<div><em>3</em><span><b>성공 기준</b> 30일 중 ' + cfg.passDays + '일 이상</span></div>' +
          '<div><em>4</em><span><b>' + (isTicket(rs) ? '보상' : '정산') + '</b> ' + (isTicket(rs) ? '「' + esc(ticketOf(cfg)) + '」 한 번, 목표 ' + cfg.passDays + '일' : esc(nameOf('sponsor')) + ' → ' + esc(nameOf('challenger')) + ' · ' + ruleLine(cfg)) + '</span></div>' +
          (cfg.bonus ? '<div><em>5</em><span><b>완주 보너스</b> ' + esc(cfg.bonus) + '</span></div>' : '') +
          /* v3.3 : 추가 조항 */
          (cfg.tiers ? '<div><em>+</em><span><b>달성률 보너스</b> 27일 이상 모은 돈의 10% · 30일이면 20% (둘 중 하나)</span></div>' : '') +
          (cfg.match ? '<div><em>+</em><span><b>저축 매칭</b> 모은 돈의 ' + cfg.match + '%를 ' + esc(josa(nameOf('sponsor'), '이', '가')) + ' 더해요</span></div>' : '') +
          (cfg.pledge ? '<div><em>♡</em><span><b>' + esc(nameOf('sponsor')) + '의 약속</b> ' + esc(cfg.pledge) + '</span></div>' : '') +
          '<div><em>' + (cfg.bonus ? 6 : 5) + '</em><span><b>' + (rs.verifyEff === 'photo' ? '기록·사진' : '기록') + '</b> 우리 둘만 봐요 · 삭제는 계약서 탭에서 보호자가 해요' + (rs.verifyEff === 'photo' ? ' · 사진 인증은 보호·삭제 기능 점검 중' : '') + '</span></div>' +
          (rs.cfg.className ? '<div><em>' + (cfg.bonus ? 7 : 6) + '</em><span><b>학원 반</b> ' + esc(rs.cfg.className) + (rs.cfg.classTeacher ? ' · ' + esc(rs.cfg.classTeacher) + ' 선생님' : '') + ' 링크로 시작 · 반 전체 기록은 모으지 않음</span></div>' : '') +
        '</div>' +
        '<div class="cc-note">' + (isTicket(rs) ? '이 계약의 보상은 두 사람이 직접 주고받습니다. 작심삼공일은 보상을 보관하지 않고 기록만 남깁니다.' : '이 계약의 금액은 두 사람이 직접 주고받습니다. 작심삼공일은 금액을 보관하지 않고 기록과 계산만 합니다.') + '</div>' +
        '<div class="cc-signs">' +
          '<div class="cc-sign"><span>도전자 ' + esc(nameOf('challenger')) + '</span>' + sigCell('challenger', sigC) + '</div>' +
          '<div class="cc-sign"><span>응원자 ' + esc(nameOf('sponsor')) + '</span>' + sigCell('sponsor', sigS) + '</div>' +
        '</div>' +
        '<p class="cc-sigline">' + (bothSigned ? ic('check', 12) + ' 두 사람 서명 완료' : '서명한 사람: ' + esc(sigC ? nameOf('challenger') : sigS ? nameOf('sponsor') : '아직 없음') + (sigC || sigS ? ' · ' + esc(nameOf(sigC ? 'sponsor' : 'challenger')) + ' 서명 기다리는 중' : '')) + '</p>' +
        (rs.amend && rs.amend.accepted ? '<p class="cc-amendline">' + ic('pen', 12) + ' 조건 수정 ' + rs.amend.accepted + '회 반영됨</p>' : '') +
      '</div>';

    var own = ownRole(App.room);
    var demo = App.room === 'demo301';
    var target = otherRole(own || App.role);
    var hasOtherKey = !!exactToken(App.room, target);
    var inviteLabel = hasOtherKey ? esc(nameOf(target)) + '에게 보낼 링크 복사' : '내 화면 링크 복사 (다른 기기용)';
    var isSponsorMe = (demo && App.role === 'sponsor') || (own === 'sponsor' && App.role === 'sponsor');
    var unsafe = false;                          /* v3.3 : 예전 공개 표 경로 제거 — 열쇠 없는 방은 열리지 않는다 */

    return '<div class="fade-up">' +
      (isR() ? '<div class="rcpt-wrap">' + card + '</div>' : card) +
      journeyCard(rs.cfg, rs) +
      amendBlock(rs) +
      roundHistory(rs) +
      classBlock(rs) +
      (rs.verifyEff === 'photo' ? reportBlock(rs) : '') +   /* v3.9.6 : 체크 인증 계약에는 사진 신고·삭제 자리가 없다 */
      /* V32-115 : 부모가 가족 증인을 초대하는 자리 (읽기 전용 링크) */
      (isSponsorMe && !demo && canWrite()
        ? '<button class="gbtn" data-act="witness-open">' + ic('users', 15) + ' 가족 증인 초대</button>'
        : '') +
      '<div class="contract-actions">' +
        (demo
          ? (App.role === 'challenger' ? '' : '<button class="cta" data-act="new">' + ic('pen', 17) + ' 우리 가족 계약서 쓰기</button>')
          : '<button class="cta" data-act="copy-invite">' + ic('link', 17) + ' ' + inviteLabel + '</button>') +
        '<button class="gbtn" data-act="print-contract">' + ic('save', 15) + ' 계약서 인쇄 · PDF로 저장</button>' +
        (demo ? '' : '<button class="ghost" data-act="share-invite">' + ic('link', 15) + ' 카카오톡으로 보내기</button>') +
      '</div>' +
      (demo ? '<p class="fineprint">데모 방의 기록은 이 기기에만 남아요 · 몇 번 눌렸는지 같은 익명 횟수만 세요</p>' : '<p class="fineprint">링크에 초대 열쇠가 들어 있어요 · 받을 사람에게만 보내 주세요</p>') +
      '<div class="menu-list">' +
        (App.role === 'challenger' && canWrite() && !sigC
          ? '<button class="menu-item" data-act="sign-open"><span class="mi-ico">' + ic('pen', 18) + '</span><span class="mi-t">약속 읽고 서명하기</span><span class="mi-ar">' + ic('arrow', 14) + '</span></button>'
          : '') +
        (App.role === 'sponsor' && canWrite() && !sigS
          ? '<button class="menu-item" data-act="sign-open"><span class="mi-ico">' + ic('pen', 18) + '</span><span class="mi-t">계약서 확인하고 서명하기</span><span class="mi-ar">' + ic('arrow', 14) + '</span></button>'
          : '') +
        '<button class="menu-item" data-act="save-contract"><span class="mi-ico">' + ic('image', 18) + '</span><span class="mi-t">계약서 카드 이미지 저장</span><span class="mi-ar">' + ic('arrow', 14) + '</span></button>' +
        '<button class="menu-item" data-act="notebook"><span class="mi-ico">' + ic('book', 18) + '</span><span class="mi-t">' + notebookLabel(rs) + '</span><span class="mi-ar">' + ic('arrow', 14) + '</span></button>' +
        (App.role === 'challenger' ? '' : '<button class="menu-item" data-act="tpl"><span class="mi-ico">' + ic('receipt', 18) + '</span><span class="mi-t">빈 계약서 인쇄 템플릿 3종</span><span class="mi-ar">' + ic('arrow', 14) + '</span></button>') +
        (App.role === 'challenger' ? '' : '<button class="menu-item" data-act="copy-summary"><span class="mi-ico">' + ic('pen', 18) + '</span><span class="mi-t">계약 요약 문구 복사</span><span class="mi-ar">' + ic('arrow', 14) + '</span></button>') +
        '<button class="menu-item" data-act="my-link"><span class="mi-ico">' + ic('link', 18) + '</span><span class="mi-t">내 링크 보관 · 카톡으로 보내기</span><span class="mi-ar">' + ic('arrow', 14) + '</span></button>' +
        (demo ? '' : '<button class="menu-item" data-act="remind"><span class="mi-ico">' + ic('bell', 18) + '</span><span class="mi-t">알림 설정' + (Remind.devOn() ? ' · ' + Remind.get(App.room).time : '') + '</span><span class="mi-ar">' + ic('arrow', 14) + '</span></button>') +
        (App.role === 'challenger' ? '' : '<button class="menu-item" data-act="export-json"><span class="mi-ico">' + ic('save', 18) + '</span><span class="mi-t">기록 파일로 저장</span><span class="mi-ar">' + ic('arrow', 14) + '</span></button>') +
        '<button class="menu-item" data-act="help"><span class="mi-ico">' + ic('help', 18) + '</span><span class="mi-t">' + (App.role === 'challenger' ? '' : roleLabel(App.role) + ' ') + '15초 사용법</span><span class="mi-ar">' + ic('arrow', 14) + '</span></button>' +
        '<button class="menu-item" data-act="support"><span class="mi-ico">' + ic('shield', 18) + '</span><span class="mi-t">1:1 오류 문의</span><span class="mi-ar">' + ic('arrow', 14) + '</span></button>' +
        ecoLink('blog', 'menu-item eco') +
        ((!demo && own) ? '<button class="menu-item" data-act="switch-role"><span class="mi-ico">' + ic('eye', 18) + '</span><span class="mi-t">' + esc(nameOf(otherRole(App.role))) + ' 화면 미리보기</span><span class="mi-ar">' + ic('arrow', 14) + '</span></button>' : '') +
        (demo ? '' : '<button class="menu-item" data-act="new"><span class="mi-ico">' + ic('plus', 18) + '</span><span class="mi-t">새 계약 만들기</span><span class="mi-ar">' + ic('arrow', 14) + '</span></button>') +
        '<div class="menu-item static"><span class="mi-ico">' + (isR() ? ic('receipt', 18) : ic('camera', 18)) + '</span><span class="mi-t">화면 스타일</span>' + themeSwitch() + '</div>' +
        (isSponsorMe
          ? '<button class="menu-item danger" data-act="reset-room"><span class="mi-ico">' + ic('trash', 18) + '</span><span class="mi-t">기록 삭제 · 계약 삭제</span><span class="mi-ar">' + ic('arrow', 14) + '</span></button>'
          : '') +
      '</div>' +
      (unsafe ? '<p class="warn-note">' + ic('shield', 14) + ' 서버 보호 설정이 아직 적용되지 않은 방이에요. 링크 없이도 기록이 보일 수 있어요.</p>' : '') +
      (!isSponsorMe && App.role !== 'challenger' ? '<p class="fineprint">기록 삭제는 ' + esc(nameOf('sponsor')) + ' 화면에서 할 수 있어요</p>' : '') +
      syncHealth() +
      '<p class="fineprint">' + privacyLink() + '</p>' +
    '</div>';
  }

  /* ---------------- v2.6 : 승인 전 조건 수정 제안 ---------------- */
  /* 비교표 — 지금 계약값 vs 제안값 (바뀐 항목만) */
  function amendRows(rs, v) {
    var cfg = rs.cfg;
    var rows = [];
    function add(k, a, b) {
      rows.push('<div class="amend-row"><span class="ar-k">' + k + '</span>' +
        '<span class="ar-o">' + a + '</span><span class="ar-ar">' + ic('arrow', 12) + '</span>' +
        '<span class="ar-n">' + b + '</span></div>');
    }
    if (v.goal && String(v.goal) !== cfg.goal) add('약속', esc(cfg.goal), '<b>' + esc(String(v.goal)) + '</b>');
    if (Number(v.perDay) >= 1000 && Number(v.perDay) !== cfg.perDay) add('하루 보상', won(cfg.perDay) + '원', '<b>' + won(Number(v.perDay)) + '원</b>');
    if (Number(v.passDays) && Number(v.passDays) !== cfg.passDays) add('성공 기준', '30일 중 ' + cfg.passDays + '일', '<b>30일 중 ' + Number(v.passDays) + '일</b>');
    if (typeof v.bonus === 'string' && v.bonus !== (cfg.bonus || '')) add('완주 보너스', esc(cfg.bonus || '없음'), '<b>' + esc(v.bonus || '없음') + '</b>');
    if (!rows.length) return '';
    return '<div class="amend-rows">' +
      '<div class="amend-row is-head"><span class="ar-k"></span><span class="ar-o">지금</span><span class="ar-ar"></span><span class="ar-n">바꿀 값</span></div>' +
      rows.join('') + '</div>';
  }

  function amendCard(rs, opts) {
    var am = rs.amend;
    if (!am) return '';
    var pend = am.pending;
    if (pend) {
      if (pend.by === App.role) {
        return '<section class="card amend-card is-mine fade-up">' +
          '<p class="ac-k">' + ic('pen', 14) + ' 내가 보낸 수정 제안</p>' +
          '<p class="ac-t">' + esc(nameOf(otherRole(App.role))) + '의 확인을 기다리고 있어요</p>' +
          (pend.note ? '<p class="ac-note">“' + esc(pend.note) + '”</p>' : '') +
          amendRows(rs, pend.v) +
          (canWrite() ? '<button class="ghost amend-cancel" data-act="amend-cancel">제안 취소</button>' : '') +
          '<p class="ac-hint">상대가 수락하면 조건이 바뀌어요.</p>' +
        '</section>';
      }
      var who = pend.by ? nameOf(pend.by) : '상대';
      return '<section class="card amend-card fade-up">' +
        '<p class="ac-k">' + ic('pen', 14) + ' 계약 수정 제안</p>' +
        '<p class="ac-t">💬 ' + esc(josa(who, '이', '가')) + ' 계약 수정을 제안했어요</p>' +
        (pend.note ? '<p class="ac-note">“' + esc(pend.note) + '”</p>' : '') +
        amendRows(rs, pend.v) +
        (canWrite()
          ? '<div class="amend-acts">' +
              '<button class="cta" data-act="amend-accept">' + ic('check', 16) + ' 좋아요, 바꿀게요</button>' +
              '<button class="ghost" data-act="amend-reject">↩️ 원래대로</button>' +
            '</div>'
          : '<p class="ac-hint">미리보기예요 · 답은 내 화면에서</p>') +
      '</section>';
    }
    if (opts && opts.compact) return '';
    if (am.locked) {
      return '<div class="soft-note amend-lock">' + ic('shield', 13) + ' ' +
        (am.lockWhy === 'record' ? '인증 기록이 생겨서' : '두 사람 서명·동의가 끝나서') +
        ' 조건 수정이 잠겼어요' + (am.lockWhy === 'record' ? ' · 서명과 상관없이 첫 인증부터 잠가요(기록이 바뀌지 않게)' : '') + '</div>';
    }
    if (!canWrite()) return '';
    return '<section class="amend-open-card fade-up">' +
      '<button class="amend-btn" data-act="amend-open">' + ic('pen', 16) + ' 조건 수정 제안하기</button>' +
      '<p class="ac-hint">첫 인증 전까지 두 사람이 함께 조건을 고칠 수 있어요.</p>' +
    '</section>';
  }

  /* 계약서 탭 — 대기 중 제안 · 제안 버튼 · 잠금 안내를 계약 카드 아래에 */
  function amendBlock(rs) {
    return amendCard(rs);
  }

  /* 오늘 탭 — 상대가 보낸 제안만 위에 띄운다 */
  function amendToday(rs) {
    return amendCard(rs, { compact: true });
  }

  function amendSheet(rs) {
    var d = App.amendDraft;
    if (!d) return;
    var amtChips = AMOUNTS.map(function (a) {
      return '<button class="chip ' + (d.perDay === a.v ? 'on' : '') + '" data-act="amend-amt" data-amt="' + a.v + '" aria-pressed="' + (d.perDay === a.v) + '">' +
        a.label + '<small>' + a.sub + '</small></button>';
    }).join('');
    var passChips = PASS_OPTS.map(function (o) {
      return '<button class="chip ' + (d.passDays === o.v ? 'on' : '') + '" data-act="amend-pass" data-pass="' + o.v + '" aria-pressed="' + (d.passDays === o.v) + '">' +
        o.label + '<small>' + o.sub + '</small></button>';
    }).join('');
    openSheet(
      '<div class="sheet-head"><h3>조건 수정 제안</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<p class="slead">보내면 상대가 수락할 때까지 계약 조건은 그대로예요.</p>' +
      '<div class="field"><label for="amGoal">약속 <span class="counter" id="amGoalCount">' + d.goal.length + '/20</span></label>' +
        '<input class="input" id="amGoal" maxlength="20" value="' + esc(d.goal) + '" placeholder="예: 매일 책 20분 읽기"></div>' +
(isTicket(rs) ? '' :       '<div class="field"><label>하루 보상 금액</label><div class="chips">' + amtChips + '</div>' +
        '<input class="input" id="amAmt" type="number" inputmode="numeric" step="1" min="1000" max="100000" value="' + (d.perDay || '') + '" aria-label="하루 금액 직접 입력" style="margin-top:8px">' +
        '<div class="amount-line" id="amAmountLine">하루 <b>' + won(d.perDay) + '원</b> × 30일 = <b>' + won((d.perDay || 0) * 30) + '원</b></div></div>') +
      '<div class="field"><label>성공 기준</label><div class="chips">' + passChips + '</div>' +
        '<p class="hint" id="amPassHint">30일 중 ' + d.passDays + '일을 채우면 성공이에요.' + (d.passDays < 30 ? ' ' + (30 - d.passDays) + '번은 건너뛰어도 돼요.' : '') + '</p></div>' +
      '<div class="field"><label for="amBonus">완주 보너스 <span class="counter">선택</span></label>' +
        '<input class="input" id="amBonus" maxlength="14" value="' + esc(d.bonus || '') + '" placeholder="예: 치킨 한 마리"></div>' +
      '<div class="field"><label for="amNote">제안 한마디 <span class="counter">선택</span></label>' +
        '<input class="input" id="amNote" maxlength="40" value="' + esc(d.note || '') + '" placeholder="예: 하루 30분으로 줄이면 어때?"></div>' +
      '<button class="cta amend-send" data-act="amend-send">' + ic('pen', 16) + ' 이 내용으로 제안하기</button>' +
      '<p class="fineprint">기간과 시작일은 바뀌지 않아요.</p>'
    );
    bindAmendInputs();
  }

  function openAmendSheet() {
    var rs = roomState();
    if (!rs) return;
    amendSheet(rs);
  }

  function bindAmendInputs() {
    var d = App.amendDraft; if (!d) return;
    var g = document.getElementById('amGoal');
    if (g) g.addEventListener('input', function () {
      d.goal = g.value.slice(0, 20);
      var c = document.getElementById('amGoalCount'); if (c) c.textContent = d.goal.length + '/20';
    });
    var a = document.getElementById('amAmt');
    if (a) a.addEventListener('input', function () {
      var v = parseInt(String(a.value).replace(/[^0-9]/g, ''), 10);
      if (isNaN(v)) return;   /* 고쳐 쓰려고 지운 순간 '하루 0원'으로 바뀌지 않게 */
      d.perDay = Math.max(1, Math.min(100000, v));   /* 범위 보정은 칸을 벗어날 때 */
      var line = document.getElementById('amAmountLine');
      if (line) line.innerHTML = '하루 <b>' + won(d.perDay) + '원</b> × 30일 = <b>' + won(d.perDay * 30) + '원</b>';
      $$('.chip[data-act="amend-amt"]').forEach(function (el) { el.classList.toggle('on', Number(el.getAttribute('data-amt')) === d.perDay); });
    });
    if (a) a.addEventListener('change', function () {
      d.perDay = clamp(Number(d.perDay) || 1000, 1000, 100000);
      a.value = d.perDay;
      var line = document.getElementById('amAmountLine');
      if (line) line.innerHTML = '하루 <b>' + won(d.perDay) + '원</b> × 30일 = <b>' + won(d.perDay * 30) + '원</b>';
      $$('.chip[data-act="amend-amt"]').forEach(function (el) { el.classList.toggle('on', Number(el.getAttribute('data-amt')) === d.perDay); });
    });
    var b = document.getElementById('amBonus');
    if (b) b.addEventListener('input', function () { d.bonus = b.value.slice(0, 14); });
    var n = document.getElementById('amNote');
    if (n) n.addEventListener('input', function () { d.note = n.value.slice(0, 40); });
  }

  function detectAmendToast() {
    if (!App.st || App.route !== 'room') return;
    var pend = App.st.amendPending;
    if (!pend || pend.by === App.role) return;
    if (App.lastAmendId === pend.id) return;
    if (App.lastAmendId === null) { App.lastAmendId = pend.id; return; }
    App.lastAmendId = pend.id;
    toast('💬 ' + josa(nameOf(pend.by), '이', '가') + ' 계약 수정을 제안했어요 · 계약서 탭에서 확인', true);
  }

  /* ---------------- 방 전체 ---------------- */
  function renderRoom() {
    var rs = roomState();
    if (!rs) {
      return '<div class="app">' +
        '<header class="topbar"><button class="icon-btn" data-act="home" aria-label="홈">' + ic('back', 18) + '</button>' + brand() + '<div class="spacer"></div></header>' +
        (Sync.status === 'unclaimed'
          ? '<div class="card notice-card"><p class="nc-t">처음 만든 기기에서 한 번 열어 주세요</p><p class="nc-d">만든 기기에서 한 번 열면 다시 함께 쓸 수 있어요.</p><button class="cta" data-act="home">홈으로</button></div>'
          : isWitness()
          ? witnessUnavailable()
          : Sync.status === 'denied'
          ? '<div class="card notice-card"><p class="nc-t">이 링크로는 열 수 없어요</p><p class="nc-d">보낸 사람에게 링크를 다시 받아 주세요.</p><button class="cta" data-act="home">홈으로</button></div>'
          : (Sync.status === 'local' || Sync.status === 'offline')
          ? '<div class="card notice-card"><p class="nc-t">' + (Sync.status === 'offline' || navigator.onLine === false ? '인터넷에 연결되어 있지 않아요' : '서버에 연결하지 못했어요') + '</p><p class="nc-d">계약서는 그대로 있어요. 잠시 뒤 다시 열어요.</p><button class="cta" data-act="retry-open">지금 다시 시도</button></div>'
          : loadingCard()) +
        '</div>';
    }

    var me = App.role;
    var demo = App.room === 'demo301';
    /* V32-113 : 가족 증인은 읽기 전용 화면만 본다 */
    if (isWitness()) return witnessScreen(rs);
    return '<div class="app room">' +
      '<h1 class="sr-only">' + esc(rs.cfg.goal) + ' · 부모와 아이 30일 보상 계약</h1>' +
      (App.updateReady ? updateBar() : '') +
      '<header class="topbar sticky">' +
        '<button class="icon-btn" data-act="home" aria-label="홈">' + ic('back', 18) + '</button>' +
        '<div class="room-name"><b title="' + esc(rs.cfg.goal) + '">' + esc(rs.cfg.goal) + '</b><span role="status" aria-live="polite">' + (rs.round > 1 ? rs.round + '회차 · ' : '') + esc(nameOf(me)) + '의 화면 · ' + rs.dLabel + ' · ' + syncText() + '</span></div>' +
        '<button class="icon-btn" data-act="help" aria-label="사용법 보기">' + ic('help', 17) + '</button>' +
      '</header>' +
      '<div class="room-tools' + (App.toolsOpen ? ' open' : '') + '">' + toolsBlock(rs, demo) + '</div>' +
      (demo
        ? '<div class="role-row">' +
            '<span class="demo-tag">데모</span>' +
            (isPhotoDemo()
              ? '<a class="switch" href="' + esc(location.pathname + '?room=demo301&role=' + me + '&theme=' + App.theme) + '">체크형 데모로 보기</a>'
              : '<a class="switch" href="' + esc(location.pathname + '?room=demo301&role=' + me + '&theme=' + App.theme + '&demo=photo') + '">사진형 데모 보기</a>') +
            '<button class="switch" data-act="switch-role" aria-label="' + esc(nameOf(otherRole(me))) + ' 화면 미리보기">' + ic('eye', 14) + ' ' + esc(nameOf(otherRole(me))) + ' 화면 미리보기</button>' +
          '</div>'
        : '') +
      kakaoBar() +
      (isPreview()
        ? '<div class="preview-bar"><span>' + ic('eye', 14) + ' ' + esc(nameOf(me)) + ' 화면 미리보기</span>' +
            '<span class="pb-acts"><button data-act="takeover">이 기기에서 쓰기</button><button data-act="preview-exit">내 화면으로</button></span></div>'
        : '') +
      failBar() + skewBar() + errorBar() + queueBar() +
      (Sync.status === 'offline' ? '<div class="fail-bar soft" role="status"><span>' + ic('shield', 14) + ' 인터넷이 끊겼어요 · 연결되면 자동으로 보내요</span></div>' : '') +
      (Sync.status === 'denied' ? '<div class="denied-bar">초대 열쇠가 맞지 않아요 · 이 기기 기록만 보여요</div>' : '') +
      (App.tab === 'today' ? consentBanner(rs) : '') +
      (App.tab === 'today' ? signPrompt(rs) : '') +
      (App.tab === 'today' ? amendToday(rs) : '') +
      (App.tab === 'today' ? remindPrompt(rs) : '') +
      (App.tab === 'today' ? authClaimBanner() : '') +
      (App.tab === 'today'
        ? pingBanner(rs) + V34.viewsLine() + pauseBlock(rs) + (App.role === 'challenger' ? yesterdayLine(rs) + todayBlock(rs) + nudgeBanner(rs) : nudgeBanner(rs) + yesterdayLine(rs) + todayBlock(rs)) + letterToday(rs) + pledgeLine(rs) + holdBlock(rs) + confirmCard(rs) +
          weekCard(rs) +   /* v3.7.3 : 일요일 주간 카드가 오늘 할 일(인증·찌르기)을 화면 밖으로 밀어내서 아래로 */
          milestoneRow(rs) + teamCard(rs) + sevenDayInvite(rs) +
          (isR() ? growCard(rs) + receiptToday(rs) : potBlock(rs) + growCard(rs) + photoBoardCard(rs))
        : App.tab === 'settle' ? settleSection(rs) : contractSection(rs)) +
      installBar() +
      tabbar() +
    '</div>';
  }

  function tabbar() {
    var rs = roomState();
    var pending = !!(rs && !rs.over && !rs.beforeStart && !rs.pausedNow && App.role === 'challenger' && rs.todayDay && !(rs.todayDay.rec && (rs.todayDay.rec.check || rs.todayDay.rec.skip)));
    /* v3.1 : 아이 화면은 어른 말 대신 쉬운 말 ('정산' → '받을 돈') · v3.6 : 비금전이면 '받을 보상' */
    var moneyWord = App.role === 'challenger' ? (isTicket(rs) ? '받을 보상' : '받을 돈') : '정산';
    var tabs = [['today', 'sun', '오늘'], ['settle', 'receipt', moneyWord], ['contract', 'pen', '계약서']];
    return '<nav class="tabbar" aria-label="화면 이동"><div class="inner">' + tabs.map(function (t) {
      var on = App.tab === t[0];
      return '<button class="' + (on ? 'on' : '') + '" data-act="tab" data-tab="' + t[0] + '" aria-controls="app"' + (on ? ' aria-current="page"' : '') + (t[0] === 'today' && pending ? ' aria-label="오늘 · 인증 남음"' : '') + '>' +
        '<span class="ti">' + ic(t[1], 22) + (t[0] === 'today' && pending ? '<i class="tab-dot" aria-hidden="true"></i>' : '') + '</span>' + t[2] + '</button>';
    }).join('') + '</div></nav>';
  }

  /* 보호자 동의 — 아이가 만든 v2.3 계약은 부모가 링크를 열고 동의해야 사진 인증이 열린다 */
  function consentBanner(rs) {
    if (rs.consent || App.room === 'demo301') return '';
    /* v3.9.6 : 체크 인증 계약에는 '사진' 대신 '인증 기록'으로 묻는다 */
    var photoMode = rs.cfg.verify === 'photo';
    if (App.role === 'sponsor' && canWrite()) {
      return '<section class="card consent-card fade-up">' +
        '<p class="cc-k">' + ic('shield', 15) + ' 보호자 동의</p>' +
        '<p class="cc-t">' + esc(nameOf('challenger')) + '의 ' + (photoMode ? '인증 사진' : '인증 기록') + '을 저장해도 될까요?</p>' +
        '<p class="cc-d">이름·' + (photoMode ? '인증 사진' : '인증 기록') + '·메모가 이 계약에만 저장되고, 두 사람만 볼 수 있어요.' +
          (photoMode ? ' 사진은 마지막 기록 후 최대 400일 보관돼요. 가족 증인 링크의 60일 유효기간과는 달라요. 얼굴·이름·학교·연락처는 찍지 않게 해 주세요. 기록 취소·방 삭제 때 서버 사진 삭제를 요청해요(서버 응답이 실패하면 남을 수 있어요).' : '') +
          ' 기록 삭제·방 삭제는 계약서 탭에서 보호자가 할 수 있어요.</p>' +
        (photoMode ? '<p class="warn-note">' + ic('shield', 14) + ' 현재 사진 인증은 보호·삭제 기능을 점검 중이에요. 사진 없이 체크하는 방식으로 이용해 주세요.</p>' : '') +
        '<button class="cta" data-act="consent">동의하고 시작하기</button>' +
      '</section>';
    }
    /* 체크 인증은 동의 전후 모두 버튼 한 번이라 안내를 띄우지 않는다 */
    if (!photoMode) return '';
    return '<div class="soft-note">' + ic('shield', 14) + ' ' + esc(josa(nameOf('sponsor'), '이', '가')) + ' 사진을 허락하기 전이라 오늘은 체크만 하면 돼요</div>';
  }

  /* ---------------- 렌더 ---------------- */
  function focusKeyOf(el) {
    if (!el || !el.getAttribute) return '';
    var a = el.getAttribute('data-act');
    if (!a) return '';
    return [a, el.getAttribute('data-tab') || '', el.getAttribute('data-day') || '',
      el.getAttribute('data-filter') || '', el.getAttribute('data-theme') || '',
      el.getAttribute('data-date') || '', el.getAttribute('data-amt') || '',
      el.getAttribute('data-fold') || ''].join('|');
  }
  function restoreFocus() {
    var key = App._focusKey;
    if (!key) return;
    var sh = document.getElementById('sheet');
    if (sh && !sh.hidden) return;                 /* 시트는 자기 초점을 따로 잡는다 */
    var el = $$('[data-act]').filter(function (x) { return focusKeyOf(x) === key; })[0];
    if (!el) return;
    try { el.focus({ preventScroll: true }); } catch (e) {}
  }
  function render() {
    var y = window.scrollY || 0;
    var app = document.getElementById('app');
    if (!app) return;
    /* V32-031 : 칩·탭을 눌러 다시 그릴 때 키보드 초점이 body 로 사라지지 않게 */
    var ae = document.activeElement;
    if (ae && ae !== document.body && ae.getAttribute && ae.getAttribute('data-act')) App._focusKey = focusKeyOf(ae);
    preserveSig();
    applyThemeDom();
    if (App.route === 'home') app.innerHTML = renderHome();
    else if (App.route === 'new') app.innerHTML = vWords(App.created ? renderCreated() : renderCreate());
    else app.innerHTML = vWords(renderRoom());
    window.scrollTo(0, y);
    /* A1 : 화면마다 다른 탭 제목 (뒤로 가기 목록·화면 읽기에서 구분) — 이름·목표는 넣지 않는다 */
    try { document.title = (App.route === 'home' ? '' : App.route === 'new' ? (App.created ? '계약서 완성 · ' : '새 계약서 · ') : ({ today: '오늘 · ', settle: '정산 · ', contract: '계약서 · ' }[App.tab] || '')) + '작심삼공일 · ' + (App.route === 'home' ? '부모와 아이 30일 보상 계약' : vTitle()); } catch (e) {}

    if (App.route === 'new' && !App.created) { bindCreateInputs(); initSig(); }
    if (App.route === 'room') { hydratePhotos(); hydrateTodayHero(); paintCountdown(); }
    restoreFocus();
    detectNudgeToast();
    detectCheerToast();
    detectAmendToast();
    rvAskPaint();   /* v3.9.7 첫 인증·30일 완주 직후 한 번 — 한 줄 후기 부탁 */
  }

  function preserveSig() {
    var c = document.getElementById('sig');
    if (!c || !App.sigDrawn) return;
    var t = trimSignature(c);
    if (t) App.sigData = t;
  }

  function pkeyOf(date) { return Photos.key(date); }

  function hydratePhotos() {
    if (Sync.room === 'demo301') return;          /* 데모 사진은 정적 샘플 — 서버를 보지 않는다 */
    var rs = roomState();
    if (!rs) return;
    /* V32-062 : 화면에 가까운 사진만 읽는다 (30장을 한 번에 메모리에 올리지 않게) */
    try { if (App._photoIO) App._photoIO.disconnect(); } catch (e) {}
    var io = null;
    if (typeof IntersectionObserver === 'function') {
      io = App._photoIO = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          if (!en.isIntersecting) return;
          var im = en.target;
          io.unobserve(im);
          loadBoardPhoto(im.getAttribute('data-photo'), im);
        });
      }, { rootMargin: '240px 0px' });
    }
    var queue = [];
    rs.days.forEach(function (d) {
      if (!(d.rec && d.rec.check && d.rec.check.hasPhoto)) return;
      var k = pkeyOf(d.date);
      if (Photos.cache[k]) return;
      $$('[data-photo="' + d.date + '"]').forEach(function (im) {
        if (im.getAttribute('src')) return;
        if (io) io.observe(im);
        else queue.push({ date: d.date, im: im });
      });
    });
    /* IntersectionObserver 가 없는 오래된 브라우저: 3장씩만 순서대로 */
    (function next() {
      var job = queue.shift();
      if (!job) return;
      loadBoardPhoto(job.date, job.im).then(next, next);
    })();
  }

  function loadBoardPhoto(date, im) {
    if (!date) return Promise.resolve();
    var k = pkeyOf(date);
    if (Photos.cache[k]) { paintBoardPhoto(im, Photos.cache[k]); return Promise.resolve(); }
    if (photoBusy[k]) return Promise.resolve();
    photoBusy[k] = 1;
    return Photos.get(date).then(function (p) {
      delete photoBusy[k];
      if (!p) return;
      paintBoardPhoto(im, p);
      $$('[data-photo="' + date + '"]').forEach(function (el) { paintBoardPhoto(el, p); });
    }, function () { delete photoBusy[k]; });
  }

  function paintBoardPhoto(im, p) {
    if (!im) return;
    var u = safeImg(p);
    if (!u) return;
    im.src = u; im.classList.add('loaded');
    var cell = im.closest('.mcell');
    if (cell) cell.classList.remove('done-ph');
  }

  function hydrateTodayHero() {
    var rs = roomState();
    if (!rs || !rs.todayDay || !rs.todayDay.rec || !rs.todayDay.rec.check) return;
    var hero = document.getElementById('todayPhoto');
    if (!hero) return;
    var cap = hero.querySelector('.glass') ? hero.querySelector('.glass').textContent : '오늘의 사진';
    var paint = function (el, p) {
      var u = safeImg(p);
      if (!u) return;
      el.innerHTML = '<img src="' + esc(u) + '" alt="오늘 인증 사진"><span class="glass">' + esc(cap) + '</span>';
    };
    var src = photoSrc(rs.todayDay);
    if (src) { paint(hero, src); return; }
    if (rs.todayDay.rec.check.hasPhoto) {
      Photos.get(rs.todayDay.date).then(function (p) {
        var el = document.getElementById('todayPhoto');
        if (el && p) paint(el, p);
      });
    }
  }

  function detectNudgeToast() {
    if (!App.st || App.route !== 'room') return;
    var mine = App.st.nudges.filter(function (n) { return n.from !== App.role; });
    if (!mine.length) return;
    var last = mine[mine.length - 1];
    if (Date.now() - last.t > 5 * 60000) return;
    if (App.lastNudgeId === last.id) return;
    if (App.lastNudgeId === null) { App.lastNudgeId = last.id; return; }
    App.lastNudgeId = last.id;
    var who = last.from === 'sponsor' ? nameOf('sponsor') : nameOf('challenger');
    toast(who + '의 찌르기' + (last.note ? ' · ' + last.note : ''), true);
    try { navigator.vibrate && navigator.vibrate(30); } catch (e) {}
  }

  function detectCheerToast() {
    if (!App.st || App.route !== 'room') return;
    var cheers = App.st.cheers || {};
    var dates = Object.keys(cheers);
    if (!dates.length) return;
    var lastDate = dates[0];
    for (var i = 1; i < dates.length; i++) if ((cheers[dates[i]].t || 0) > (cheers[lastDate].t || 0)) lastDate = dates[i];
    var ch = cheers[lastDate];
    if (!ch) return;
    if (Date.now() - (ch.t || 0) > 5 * 60000) return;
    var id = lastDate + ':' + ch.t;
    if (App.lastCheerId === id) return;
    if (App.lastCheerId === null) { App.lastCheerId = id; return; }
    App.lastCheerId = id;
    if (ch.by === App.role) return;
    toast(josa(nameOf('sponsor'), '이', '가') + ' ' + ((((roomState() || {}).days || []).filter(function (x) { return x.date === lastDate; })[0] || { i: diffDays(App.st.cfg.start, lastDate) + 1 }).i) + '일차 기록에 하트를 눌렀어요' + (ch.note ? ' · ' + ch.note : ''), true);
  }

  /* ---------------- 만들기 입력 ---------------- */
  /* v3.9.6 : 오류 문구를 한 칸만 지우거나, 다 채우면 바로 거둔다 */
  function clearFormErr(key) {
    if (!App.formErr || App.formErr[key] === undefined) return;
    try { delete App.formErr[key]; } catch (e) { App.formErr[key] = undefined; }
    var left = false;
    for (var k in App.formErr) if (Object.prototype.hasOwnProperty.call(App.formErr, k) && App.formErr[k]) { left = true; break; }
    if (!left) App.formErr = null;
  }
  function clearNameErr() {
    var d = App.draft; if (!d) return;
    if (!App.formErr || !App.formErr.names) return;
    if (!String(d.names.challenger || '').trim() || !String(d.names.sponsor || '').trim()) return;
    clearFormErr('names');
    var wrap = document.getElementById('nameFieldWrap');
    if (wrap) wrap.classList.remove('err');
    var em = document.getElementById('errNames'); if (em) em.remove();
    ['nameChallenger', 'nameSponsor'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) { el.classList.remove('bad'); el.removeAttribute('aria-describedby'); }
    });
  }
  function patchPreview() {
    var d = App.draft; if (!d) return;
    var tk = Number(d.perDay) === 0;
    var t = document.getElementById('tpTitle');
    if (t) t.innerHTML = (d.goal || '').trim() ? esc(d.goal) : '<span style="color:var(--ink-3)">' + (d.creator === 'challenger' ? '내가 지킬 약속' : (d.adult ? '도전자와 지킬 약속' : '아이와 지킬 약속')) + '</span>';
    var a = document.getElementById('tpAmount'); if (a) a.textContent = tk ? '보상 1개' : won(maxPay(d) + bonusMoney(d.bonus));
    var pd = document.getElementById('tpPerDay'); if (pd) pd.textContent = tk ? '매일 +1칸' : '매일 ' + won(d.perDay) + '원';
    var ps = document.getElementById('tpPass'); if (ps) ps.textContent = '30일 중 ' + d.passDays + '일';
    var tt = document.getElementById('tpTicket');
    if (tt) { tt.hidden = !tk; if (tk) tt.textContent = '🔓 보상 티켓 · ' + (String(d.ticket || '').trim() || '보상 이름을 적어 주세요'); }
    var n1 = document.getElementById('tpChallenger');
    if (n1) { n1.textContent = d.names.challenger || '이름'; n1.className = d.names.challenger ? '' : 'tp-ph'; }
    var n2 = document.getElementById('tpSponsor');
    if (n2) { n2.textContent = d.names.sponsor || '이름'; n2.className = d.names.sponsor ? '' : 'tp-ph'; }
    var b = document.getElementById('tpBonus');
    if (b) {
      if (d.bonus) { b.hidden = false; b.textContent = '완주 보너스 · ' + d.bonus; }
      else { b.hidden = true; b.textContent = ''; }
    }
    /* v3.11.6 (P1 ①) : 미리보기와 같은 값(stepSubs)으로 단계 요약도 입력 즉시 맞춘다 —
       금액을 직접 입력해도 「보상」 요약이 5,000원에 멈춰 있던 stale 버그, 이름·호칭 요약이 안 바뀌던 문제 */
    var subs = stepSubs(d);
    for (var si = 0; si < 3; si++) {
      var se = document.querySelector('.step-sub[data-step-sub="' + (si + 1) + '"]');
      if (se) se.innerHTML = subs[si];
    }
  }

  /* v3.0 : 만들던 계약서는 기기에 12시간 보관 — 실수로 닫아도 이어 쓴다 */
  var draftTimer = null;
  function saveDraft() {
    if (App.route !== 'new' || !App.draft || App.created) return;
    try { localStorage.setItem('jaksim301:draft', JSON.stringify({ d: App.draft, at: Date.now(), step: clamp(Number(App.cstep) || 1, 1, 3) })); App.draftDirty = false; } catch (e) {}
  }
  function saveDraftSoon() { clearTimeout(draftTimer); draftTimer = setTimeout(saveDraft, 400); }
  function clearDraft() { try { localStorage.removeItem('jaksim301:draft'); } catch (e) {} }
  /* v3.11.7 : 단계(①약속 ②보상·기간 ③미리보기·시작)로 부드럽게 이동 */
  function scrollToCreateStep(n, instant) {
    var el = document.querySelector('.cstep[data-cstep="' + n + '"] .step-h');
    if (!el) return;
    var top = Math.max(0, Math.round(el.getBoundingClientRect().top + (window.scrollY || 0) - 58));
    try { if (instant) window.scrollTo(0, top); else window.scrollTo({ top: top, behavior: 'smooth' }); } catch (e) { window.scrollTo(0, top); }
  }
  /* v3.11.7 : 초안에 바로 저장할 동작 — 칩·토글처럼 입력 이벤트가 없는 선택도 초안에 남긴다 */
  var DRAFT_ACTS = { creator: 1, 'consent-toggle': 1, 'ticket-toggle': 1, 'tiers-toggle': 1, match: 1, 'allow-album': 1,
    verify: 1, pass: 1, example: 1, 'rec-fill': 1, amount: 1, startday: 1, bonus: 1, 'pick-theme': 1, 'step-next': 1, 'step-edit': 1 };

  function bindCreateInputs() {
    var d = App.draft; if (!d) return;
    var wrap = document.querySelector('.create');
    if (wrap && !wrap.dataset.draftWired) {
      wrap.dataset.draftWired = '1';
      wrap.addEventListener('input', function () { App.draftTouched = true; App.draftDirty = true; saveDraftSoon(); });
      wrap.addEventListener('change', function () { App.draftTouched = true; App.draftDirty = true; saveDraftSoon(); });
    }
    var g = document.getElementById('goalInput');
    if (g) g.addEventListener('input', function () {
      d.goal = g.value.slice(0, 20);
      var c = document.getElementById('goalCount');
      if (c) c.textContent = d.goal.length + '/20';
      patchPreview();
    });
    var ca = document.getElementById('customAmt');
    if (ca) ca.addEventListener('input', function () {
      var v = parseInt(String(ca.value).replace(/[^0-9]/g, ''), 10);
      if (isNaN(v)) return;   /* 다 지운 순간 0원(=보상 티켓 계약)으로 바뀌지 않게 */
      d.perDay = Math.max(1, Math.min(100000, v));   /* 치는 중에는 1,000원으로 튀지 않게 — 범위 보정은 칸을 벗어날 때 */
      var line = document.getElementById('amountLine');
      if (line) line.innerHTML = maxLineHtml(d);
      patchPreview();
    });
    if (ca) ca.addEventListener('change', function () {
      d.perDay = clamp(Number(d.perDay) || 1000, 1000, 100000);
      ca.value = d.perDay;                         /* 칸과 안내 줄이 같은 값을 보이게 */
      var line = document.getElementById('amountLine');
      if (line) line.innerHTML = maxLineHtml(d);
      patchPreview();
    });
    var tki = document.getElementById('ticketInput');
    if (tki) tki.addEventListener('input', function () {
      d.ticket = tki.value.slice(0, 20);
      patchPreview();
    });
    var me = document.getElementById('nameChallenger');
    if (me) me.addEventListener('input', function () {
      d.names.challenger = me.value.slice(0, 8);
      clearNameErr();
      patchPreview();
    });
    var you = document.getElementById('nameSponsor');
    if (you) you.addEventListener('input', function () {
      d.names.sponsor = you.value.slice(0, 8);
      clearNameErr();
      patchPreview();
    });
    var bi = document.getElementById('bonusInput');
    if (bi) bi.addEventListener('input', function () {
      d.bonus = bi.value.trim().slice(0, 14);
      $$('.chip[data-act="bonus"]').forEach(function (el) { el.classList.toggle('on', el.getAttribute('data-bonus') === d.bonus); });
      var line = document.getElementById('amountLine');
      if (line) line.innerHTML = maxLineHtml(d);
      patchPreview();
    });
    var pli = document.getElementById('pledgeInput');
    if (pli) pli.addEventListener('input', function () { d.pledge = pli.value.slice(0, 24); });
    /* V32-129 : 편지 입력도 초안에 저장 */
    /* v3.5 : 만들기 화면에서 쓴 편지도 초안에 저장 — 실수로 새로고침해도 날아가지 않게 */
    if (document.getElementById('letterInput')) bindLetterField('letterInput', function (v) { d.letter = v.slice(0, LETTER_MAX); saveDraftSoon(); });
  }

  /* ---------------- 서명 ---------------- */
  function initSig() {
    var c = document.getElementById('sig');
    if (!c || c.dataset.ready) return;
    c.dataset.ready = '1';
    var rect = c.getBoundingClientRect();
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var W = Math.max(260, Math.round(rect.width)), H = Math.max(120, Math.round(rect.height));
    c.width = W * dpr; c.height = H * dpr;
    var ctx = c.getContext('2d');
    ctx.scale(dpr, dpr);
    var stroke = isR() ? '#15120E' : '#F5F7FA';
    ctx.lineWidth = 2.6; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = stroke;
    var drawing = false, last = null;

    function pos(e) {
      var r = c.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    }
    c.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      drawing = true; last = pos(e);
      try { c.setPointerCapture(e.pointerId); } catch (err) {}
    });
    c.addEventListener('pointermove', function (e) {
      if (!drawing) return;
      var p = pos(e);
      ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(p.x, p.y); ctx.stroke();
      last = p;
      App.sigDrawn = true;
      var box = document.getElementById('signBox');
      if (box) box.classList.add('has-ink');
    });
    c.addEventListener('pointerup', function () { drawing = false; });
    c.addEventListener('pointercancel', function () { drawing = false; });
    c.addEventListener('pointerleave', function () { drawing = false; });

    if (App.sigData) {
      var img = new Image();
      img.onload = function () {
        var iw = img.width || 360, ih = img.height || 80;
        var sc = Math.min(W / iw, (H * 0.78) / ih);
        var dw = iw * sc, dh = ih * sc;
        ctx.save();
        if (!isR()) ctx.filter = 'invert(1)';
        ctx.drawImage(img, 12, (H - dh) / 2, dw, dh);
        ctx.restore();
        App.sigDrawn = true;
        var b2 = document.getElementById('signBox');
        if (b2) b2.classList.add('has-ink');
      };
      img.src = App.sigData;
    }
  }

  /* 검은 잉크 + 투명 배경 PNG (테마에 따라 CSS invert) */
  function trimSignature(canvas) {
    try {
      var w = canvas.width, h = canvas.height;
      var ctx = canvas.getContext('2d');
      var data = ctx.getImageData(0, 0, w, h).data;
      var minX = w, minY = h, maxX = 0, maxY = 0, found = false;
      for (var y = 0; y < h; y += 2) {
        for (var x = 0; x < w; x += 2) {
          if (data[(y * w + x) * 4 + 3] > 12) {
            found = true;
            if (x < minX) minX = x; if (x > maxX) maxX = x;
            if (y < minY) minY = y; if (y > maxY) maxY = y;
          }
        }
      }
      if (!found) return null;
      var padPx = 8;
      minX = Math.max(0, minX - padPx); minY = Math.max(0, minY - padPx);
      maxX = Math.min(w, maxX + padPx); maxY = Math.min(h, maxY + padPx);
      var cw = maxX - minX, ch = maxY - minY;
      var outW = 360, outH = Math.max(20, Math.round(ch * (outW / cw)));
      var out = document.createElement('canvas');
      out.width = outW; out.height = outH;
      var o = out.getContext('2d');
      o.drawImage(canvas, minX, minY, cw, ch, 0, 0, outW, outH);
      o.globalCompositeOperation = 'source-in';
      o.fillStyle = '#000'; o.fillRect(0, 0, outW, outH);
      return out.toDataURL('image/png');
    } catch (e) { return null; }
  }

  /* ---------------- 계약 만들기 ---------------- */
  async function createContract(useSig) {
    if (App.creating) return;
    var d = App.draft;
    if (!d) return;
    App.formErr = null;
    if (!d.goal || !d.goal.trim()) { App.formErr = { goal: (d.creator === 'challenger' ? '내가 지킬 약속을' : (d.adult ? '도전자와 지킬 약속을' : '아이와 지킬 약속을')) + ' 먼저 적어 주세요' }; render(); document.getElementById('goalInput') && document.getElementById('goalInput').focus(); return; }
    if (Number(d.perDay) === 0 && !String(d.ticket || '').trim()) { App.formErr = { amt: '보상 티켓 이름을 적어 주세요' }; render(); document.getElementById('ticketInput') && document.getElementById('ticketInput').focus(); return; }
    if (!(Number(d.perDay) === 0) && (!d.perDay || d.perDay < 1000)) { App.formErr = { amt: '하루 보상 금액을 1,000원 이상으로 정해 주세요' }; render(); toast('하루 보상 금액을 1,000원 이상으로 정해 주세요', false, 'error'); return; }
    var creator = d.creator === 'challenger' ? 'challenger' : 'sponsor';
    if (creator === 'challenger' && String(d.letter || '').trim() && !letterOk(d.letter || '')) {   /* v3.9.3 : 편지는 선택 — 쓰다 만 것만 막는다 */
      /* v3.4 : 아이가 직접 만들 때는 시작 전에 편지 200자 */
      /* v3.7 : 빨간 토스트 대신 칸 안에서만 — 짧은 한 줄 + 글자 수는 아래 막대가 보여 준다 */
      App.formErr = { letter: letterShortMsg(d.letter || '') };
      render();
      letterNudge('letterInput');
      var lfw = document.getElementById('letterFieldWrap');
      if (lfw) { try { lfw.scrollIntoView({ block: 'center' }); document.getElementById('letterInput').focus(); } catch (e) {} }
      return;
    }
    /* v3.9.6 : 이름이 비어 있으면 기본 이름으로 만들지 않고 그 자리에서 적게 한다 */
    if (!String(d.names.challenger || '').trim() || !String(d.names.sponsor || '').trim()) {
      var lackC = !String(d.names.challenger || '').trim();
      App.formErr = { names: lackC ? (d.pair ? '내 이름을' : (d.adult ? '도전자 이름을' : '아이 이름을')) + ' 적어 주세요'
        : (d.adult || d.pair ? '상대 이름을' : '보호자 이름을') + ' 적어 주세요' };
      render();
      var nf = document.getElementById(lackC ? 'nameChallenger' : 'nameSponsor');
      if (nf) { try { nf.scrollIntoView({ block: 'center' }); nf.focus(); } catch (e) { nf.focus(); } }
      return;
    }
    if (!d.consent) {
      /* v3.0.3 : 동의 오류가 화면 어디에도 안 보여 '눌러도 반응 없음'이던 것 — 안내 + 동의 칸으로 이동
         v3.7 (안심핑#2) : 아이가 만들 때도 보호자 확인 없이는 서버에 올리지 않는다 */
      App.formErr = { consent: d.adult ? '동의에 체크해 주세요' : (creator === 'sponsor' ? '보호자 동의에 체크해 주세요' : '보호자에게 보여 주고 체크를 받아 주세요') }; render();
      toast(App.formErr.consent, false, 'error');
      var crw = document.querySelector('.consent-row[data-act="consent-toggle"]');
      if (crw) { try { crw.scrollIntoView({ block: 'center' }); crw.focus(); } catch (e) {} }
      return;
    }

    var sig = null;
    if (useSig) {
      var c = document.getElementById('sig');
      if (c) sig = trimSignature(c);
      if (!sig) { toast('서명을 먼저 해 주세요 · 서명 없이 만들기도 돼요'); return; }
    }
    App.sigData = sig;

    App.creating = true; render();
    var gen = App.createGen = (App.createGen || 0) + 1;   /* 15초 뒤 다시 누르면 앞선 요청 결과는 버린다 (방이 두 번 바뀌지 않게) */
    /* V32-024 : 네트워크가 멈춰도 '저장 중…'에 갇히지 않게 15초 안전장치 */
    var safeT = setTimeout(function () { if (App.creating) { App.creating = false; render(); toast('저장이 늦어요 · 다시 눌러 주세요'); } }, 15000);
    var tokens = { challenger: newToken(), sponsor: newToken(), witness: newToken() };
    /* V32-013 : 방 번호도 예측하기 어려운 난수로 (예전엔 Math.random 6자) */
    var id = newRoomId();
    var cfg = {
      preset: d.preset,
      goal: d.goal.trim().slice(0, 20),
      perDay: Number(d.perDay) === 0 ? 0 : d.perDay, days: 30, verify: d.verify, passDays: d.passDays,
      /* v3.6 : 하루 0원 = 비금전 보상 티켓 */
      ticket: Number(d.perDay) === 0 ? String(d.ticket || '').trim().slice(0, 20) : '',
      bonus: (d.bonus || '').trim().slice(0, 14),
      tiers: !!d.tiers, match: [10, 20, 30, 50].indexOf(Number(d.match)) >= 0 ? Number(d.match) : 0,
      pledge: cleanText(d.pledge || '', 24),
      names: {
        challenger: (d.names.challenger || '').trim() || PRESETS[d.preset].defNames.challenger,
        sponsor: (d.names.sponsor || '').trim() || PRESETS[d.preset].defNames.sponsor
      },
      start: d.startTomorrow ? addDays(App.todayKey, 1) : App.todayKey, createdAt: Date.now(), sig: sig, sigBy: sig ? creator : '',
      allowAlbum: d.verify === 'photo' ? !!d.allowAlbum : false,
      /* v3.9a : 성인·둘의 내기 계약 표시 (문구만 바꾼다 — 정산·권한 규칙은 같다) */
      adult: !!d.adult, pair: !!d.pair,
      theme: d.theme || App.theme,
      round: Math.max(1, Number(d.round) || 1),
      prevRounds: Array.isArray(d.prevRounds) ? d.prevRounds.slice(-4) : [],
      /* v3.0 : 학원 반 링크로 들어온 계약은 반 이름·선생님을 함께 남긴다 */
      className: (classInfo() && classInfo().name) || '', classTeacher: (classInfo() && classInfo().teacher) || '',
      ref: refTag() || '',
      v23: true, creator: creator, liveOnly: true,
      /* v3.3 : 동의 문구 버전도 함께 (안심핑 #39) */
      consent: creator === 'sponsor' ? { t: Date.now(), by: 'sponsor', ver: 'v' + V30.VERSION } : null,
      /* v3.7 : 아이가 만든 계약 — 이 기기에서 보호자가 저장에 동의한 기록 (사진 동의는 부모 링크에서 따로) */
      guardianOk: creator === 'challenger' ? { t: Date.now(), ver: 'v' + V30.VERSION } : null
    };
    var op = { id: 'cfg-' + id, t: Date.now(), k: 'config', v: cfg };
    var ops = [op];
    if (creator === 'challenger' && d.letter && letterOk(d.letter)) {
      ops.push({ id: 'lt-' + id, t: Date.now() + 1, k: 'letter', r: 'challenger', text: cleanLetter(d.letter) });
    }
    /* 방 번호가 중복됐으면 새 번호로 최대 3번까지
       v3.11 : 서버에 올리기(방 생성)는 로그인한 사람만 — jaksim_create_room_owned(방 생성+소유자 등록 한 트랜잭션).
       로그인하지 않았거나 실패하면 익명 생성으로 넘어가지 않는다(주인 없는 방을 남기지 않음) → 이 기기에만 저장. */
    var ok = false, wit = false, loginNeeded = !Auth.isLoggedIn();
    if (!loginNeeded) {
      for (var attempt = 0; attempt < 3; attempt++) {
        try {
          var res = await Cloud.createOwned(id, tokens, creator, ops);
          if (res.ok) { ok = true; wit = !!res.witness; break; }
          if (res.err === 'exists') {
            id = newRoomId();
            op = { id: 'cfg-' + id, t: op.t, k: 'config', v: cfg };
            ops = [op].concat(ops.filter(function (o) { return o.k !== 'config'; }));
            if (ops[1]) ops[1].id = 'lt-' + id;
            continue;
          }
          break;
        } catch (e) { break; }
      }
    }
    if (gen !== App.createGen) return;
    if (!ok && Cloud.lastErr === 'slow_down') toast('지금은 이 기기에만 저장했어요');
    Sync.room = id;
    Sync.ops = new Map();
    Sync.bc = null;
    Sync._ver++;
    Sync.token = tokens[creator];
    ops.forEach(function (o) { Sync.add(o); });
    Sync.persist();
    saveTokens(id, { challenger: tokens.challenger, sponsor: tokens.sponsor, witness: tokens.witness, own: creator });
    if (ok) track('room_create');
    /* v3.3 : 추가 조항을 쓰는 가정이 얼마나 되는지 (이름 없이 횟수만) */
    if (cfg.tiers) track('tiers_on');
    if (cfg.match) track('match_on');
    if (cfg.pledge) track('pledge_on');

    clearTimeout(safeT);
    App.creating = false;
    App.created = { id: id, cfg: cfg, ok: ok, tokens: tokens, own: creator, witnessOk: wit, unsigned: !useSig, ops: ops, loginNeeded: loginNeeded };
    if (!ok) retryCreateLater();
    App.draftTouched = false;
    clearDraft();
    rememberMine({ id: id, goal: cfg.goal, names: cfg.names, start: cfg.start, perDay: cfg.perDay, passDays: cfg.passDays, theme: cfg.theme, role: creator, round: cfg.round });
    App.theme = cfg.theme;
    applyThemeDom();
    render();
    window.scrollTo(0, 0);
    if (ok) toast(!useSig ? '계약서를 만들었어요 · 아직 서명 전이에요' : '계약서가 만들어졌어요', true);
    else if (loginNeeded) toast('로그인하면 서버에 올리고 링크를 보낼 수 있어요', true);
    else toast('서버에 아직 못 올렸어요 · 다시 저장을 눌러 주세요', false, 'error');
  }

  /* 안심핑#5 : 서버 저장에 실패하면 링크를 숨기고 '다시 저장' + 10초마다·연결될 때 자동 재시도 */
  async function retryCreate(manual) {
    var cr = App.created;
    if (!cr || cr.ok || cr.retrying) return;
    /* v3.11 : 서버 등록은 로그인한 사람만(jaksim_create_room_owned). 로그인 전에는 이 기기에만 둔다. */
    if (!Auth.isLoggedIn()) {
      cr.loginNeeded = true;
      if (manual) { authSheetOpen({ next: 'upload', room: cr.id }); }
      return;
    }
    cr.loginNeeded = false;
    cr.retrying = true; if (manual) render();
    var res = null;
    try { res = await Cloud.createOwned(cr.id, cr.tokens, cr.own, cr.ops); } catch (e) { res = null; }
    cr.retrying = false;
    if (App.created !== cr) return;
    if (res && (res.ok || res.err === 'exists')) {
      cr.ok = true; cr.witnessOk = !!res.witness;
      track('room_create');
      toast('서버에 저장됐어요 · 이제 링크를 보낼 수 있어요', true);
    } else if (manual) {
      toast(res && res.err === 'nofunc' ? '서버 업데이트가 아직 안 됐어요 · 잠시 뒤 다시 해 주세요' : '아직 연결이 안 돼요 · 잠시 뒤 자동으로 다시 해 볼게요', false, 'error');
    }
    if (App.route === 'created' || App.created === cr) render();
  }
  function retryCreateLater() {
    if (App._crTimer) return;
    App._crTimer = setInterval(function () {
      if (!App.created || App.created.ok) { clearInterval(App._crTimer); App._crTimer = null; return; }
      if (Auth.isLoggedIn()) retryCreate(false);
    }, 10000);
    addEventListener('online', function () { if (App.created && !App.created.ok && Auth.isLoggedIn()) retryCreate(false); });
  }
  /* v3.11 : 로그인하기 전에 이 기기에 만든 계약(초안)을 내 계정으로 서버에 올린다 — jaksim_create_room_owned
     (로그인 직후 '서버에 올리기' · ?authupload=1 로 돌아왔을 때). 익명 생성으로 넘어가지 않는다. */
  async function uploadOwnedRoom(room) {
    if (!room || room === 'demo301' || !Auth.isLoggedIn()) return { ok: false, err: 'login' };
    var t = tokenStore(room);
    if (!t.challenger || !t.sponsor) return { ok: false, err: 'notoken' };
    var own = t.own === 'challenger' ? 'challenger' : 'sponsor';
    var ops = [];
    try {
      var arr = JSON.parse(localStorage.getItem('jaksim301:ops:' + room) || '[]');
      ops = (Array.isArray(arr) ? arr : []).filter(function (o) { return o && (o.k === 'config' || o.k === 'letter'); });
    } catch (e) { ops = []; }
    if (!ops.some(function (o) { return o.k === 'config'; })) return { ok: false, err: 'nocfg' };
    var res = await Cloud.createOwned(room, { challenger: t.challenger, sponsor: t.sponsor, witness: t.witness || null }, own, ops);
    if (res.ok || res.err === 'exists') {
      track('room_create');
      if (App.created && App.created.id === room) { App.created.ok = true; App.created.witnessOk = !!res.witness; }
      return { ok: true };
    }
    return res || { ok: false, err: 'fail' };
  }

  /* ---------------- 시트 ---------------- */
  /* v2.8 : 시트 포커스 트랩 — Tab이 시트 밖으로 나가지 않는다 */
  function sheetFocusables(s) {
    return $$('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])', s).filter(function (el) {
      return el.getClientRects().length > 0 && !el.disabled;
    });
  }
  function openSheet(html) {
    var s = document.getElementById('sheet');
    var wasHidden = s.hidden;
    /* 이전 시트를 닫을 때 초점을 돌려줄 곳을 기억 (이미 열려 있으면 유지) */
    if (wasHidden) App.sheetReturn = document.activeElement;
    if (App.route !== 'home') html = vWords(html);
    s.innerHTML = '<div class="sheet-panel" role="dialog" aria-modal="true" aria-label="대화상자"><div class="sheet-grab"></div>' + html + '</div>';
    s.hidden = false;
    /* V32-032 : 대화상자 이름을 '대화상자' 대신 실제 제목으로 */
    var panelEl = s.querySelector('.sheet-panel');
    var titleEl = s.querySelector('.sheet-head h3');
    if (panelEl && titleEl) {
      titleEl.id = 'sheetTitle';
      panelEl.setAttribute('aria-labelledby', 'sheetTitle');
      panelEl.removeAttribute('aria-label');
      var lead = s.querySelector('.slead');
      if (lead) { lead.id = 'sheetLead'; panelEl.setAttribute('aria-describedby', 'sheetLead'); }
    }
    /* v3.0 : 바탕을 누르면 닫기 + 긴 시트는 항상 위에서 시작 */
    s.onclick = function (e) { if (e.target === s) closeSheet(); };
    s.scrollTop = 0;
    var panel0 = s.querySelector('.sheet-panel');
    if (panel0) {
      panel0.scrollTop = 0;
      /* v3.11.3 : 이미 열린 시트의 내용만 다시 그릴 때(동의 체크·탭 전환 등)는 올라오기 애니메이션을 다시 트지 않는다.
         매번 다시 재생하면 시트가 튀어 오르고, 그 순간 44px 닫기 버튼의 rect 높이가 부동소수 오차로 43.999…px 로 잡혀
         v311/features ⑨ 터치 크기 검사가 CI 에서 간헐 실패했다. */
      if (!wasHidden) panel0.style.animation = 'none';
    }
    /* v2.8 : 고정하기 전에 스크롤 위치를 먼저 기억. 이미 열린 시트를 다시 그릴 때는 건드리지 않는다. */
    if (wasHidden) {
      var sheetY = window.scrollY || 0;
      document.body.classList.add('sheet-lock');
      document.body.style.top = (-sheetY) + 'px';
    }
    s.onkeydown = function (e) {
      if (e.key !== 'Tab') return;
      var f = sheetFocusables(s);
      if (!f.length) return;
      var first = f[0], last = f[f.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === s)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    try { var h = s.querySelector('.sheet-head h3'); if (h) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); } } catch (e) {}
    /* V32-033 : 시트 첫 화면도 스크린리더가 제목을 읽었는지 확인할 수 있게 상태를 남긴다 */
    App._sheetTitle = h ? h.textContent : '';
  }
  function closeSheet() {
    if (Cam.stream) Cam.close();
    var s = document.getElementById('sheet');
    s.hidden = true; s.innerHTML = ''; s.onkeydown = null; s.onclick = null;
    var y = -(parseInt(document.body.style.top || '0', 10) || 0);
    document.body.classList.remove('sheet-lock');
    document.body.style.top = '';
    document.body.style.overflow = '';
    if (y) window.scrollTo(0, y);
    try { if (App.sheetReturn && App.sheetReturn.focus && document.contains(App.sheetReturn)) App.sheetReturn.focus({ preventScroll: true }); } catch (e) {}
    App.sheetReturn = null;
  }

  function checkSheet() {
    if (v394syncDay()) closeSheet();              /* v3.9.4 P0-1 : 날짜가 바뀌었으면 새 날 기준으로 다시 연다 */
    var rs = roomState(); if (!rs) return;
    if (rs.over) { toast('종료된 계약에는 기록을 더할 수 없어요'); return; }
    if (rs.beforeStart) { toast(fmtMD(rs.start) + '부터 기록할 수 있어요'); return; }
    if (rs.pausedNow) { toast('쉼표 중이에요 · 쉬는 날이 끝나면 인증해요'); return; }
    if (rs.todayDay && rs.todayDay.rec && rs.todayDay.rec.check) { toast('오늘은 이미 인증했어요'); return; }
    var cfg = rs.cfg;
    /* v3.9.6 : 체크 인증 계약에는 카메라·사진 안내를 띄우지 않는다.
       rs.verifyEff 는 '보호자 동의 전'이면 체크로 낮춰 주는 값이라, 체크 계약은 늘 'check' 다. */
    var photoMode = rs.verifyEff === 'photo';
    var photoOk = photoMode && !!rs.consent;             /* 보호자 동의 전에는 사진을 받지 않는다 */
    var needPhoto = photoOk;
    var allowAlbum = cfg.allowAlbum !== false;
    openSheet(
      '<div class="sheet-head"><h3>' + (isR() ? '오늘 도장 찍기' : '오늘의 인증') + '</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<p class="slead">' + (isTicket(rs) ? (needPhoto ? '사진 한 장을 남기면 보상 칸이 한 칸 열려요.' : '누르면 바로 보상 칸이 한 칸 열려요.') : (needPhoto ? '사진 한 장을 남기면 ' + won(cfg.perDay) + '원이 쌓여요.' : '누르면 바로 ' + won(cfg.perDay) + '원이 쌓여요.')) + '</p>' +
      (photoOk && itemToday(rs)
        ? '<p class="item-chip">' + ic('eye', 14) + ' 오늘의 물건 · <b>' + esc(itemToday(rs)) + '</b><span>사진 한쪽에 같이 찍어요</span></p>' : '') +
      (photoOk
        ? '<div class="shot-guide">' + ic('camera', 14) + '<span><b>이렇게 찍어요</b> ' + esc(guideSteps(rs)[0]) + '</span></div>' : '') +
      (photoMode
        ? (photoOk
          ? (Cam.can()
              ? '<button class="cam-open" data-act="cam-open">' + ic('camera', 22) + '<span><b>앱 카메라로 찍기</b><em>날짜가 사진에 새겨져요</em></span></button>'
              : '') +
            '<div class="photo-pick' + (allowAlbum ? '' : ' one') + '" id="photoPickWrap">' +
              '<label class="photo-drop" id="photoDrop">' +
                '<input type="file" accept="image/*" id="photoInput" capture="environment">' +
                '<div class="pd-empty"><span class="cam">' + ic('camera', 24) + '</span><b>' + (Cam.can() ? '휴대폰 카메라' : '카메라로 찍기') + '</b>' +
                '<span>' + (needPhoto ? '평소 쓰는 카메라로' : '남기고 싶으면 한 장') + '</span></div>' +
              '</label>' +
              (allowAlbum
                ? '<label class="photo-drop sub" id="albumDrop">' +
                    '<input type="file" accept="image/*" id="albumInput">' +
                    '<div class="pd-empty"><span class="cam">' + ic('image', 22) + '</span><b>앨범에서 고르기</b><span>‘앨범’ 표시가 붙어요</span></div>' +
                  '</label>'
                : '') +
            '</div>' +
            (allowAlbum
              ? '<p class="hint">카메라가 안 되면 앨범에서 골라요.</p>'
              : '<p class="hint">이 계약은 카메라 인증만 허용해요.</p>')
          : '<p class="soft-note">' + ic('shield', 14) + ' 보호자 동의 전이라 사진 없이 인증해요</p>')
        : '<p class="soft-note">' + ic('check', 14) + ' 오늘은 버튼 한 번이면 인증돼요</p>') +
      '<div class="chips memo-chips" aria-label="자주 쓰는 메모">' + ['오늘도 완료', '끝까지 했어요', '조금 늦었어요'].map(function (q) {
        return '<button class="chip" data-act="memo-quick" data-note="' + esc(q) + '">' + esc(q) + '</button>';
      }).join('') + '</div>' +
      '<input class="memo-input" id="memoInput" maxlength="40" autocomplete="off" placeholder="오늘 한 줄 (안 써도 돼요)">' +
      memoEmojiRow() +
      '<button class="cta" id="submitCheck" data-act="submit-check">' + (isTicket(rs) ? '인증하기 · 보상 +1칸' : '인증하기 · +' + won(cfg.perDay) + '원') + '</button>' +
      '<p class="fineprint">' + (photoMode ? '사진은 우리 둘만 볼 수 있어요 · 사진 보호·삭제 기능은 점검 중이에요' : '인증 기록은 두 사람만 볼 수 있어요') + '</p>'
    );
    App.pendingPhoto = null;
    App.pendingSrc = '';
    App.photoRequired = needPhoto;
    wirePhotoInput();
    var mi = document.getElementById('memoInput');
    if (mi) mi.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); submitCheck(); } });
  }

  /* 고른/찍은 사진을 시트에 미리 보여 주고 인증 대기 사진으로 둔다 */
  function setPendingPhoto(dataUrl, src) {
    App.pendingPhoto = dataUrl;
    App.pendingSrc = src || '';
    var wrap = document.getElementById('photoPickWrap');
    if (!wrap) return;
    var co = document.querySelector('.cam-open'); if (co) co.hidden = true;
    wrap.classList.add('one');
    wrap.innerHTML = '<label class="photo-drop" id="photoDrop">' +
      '<input type="file" accept="image/*" id="photoInput" capture="environment" style="display:none">' +
      '<img src="' + dataUrl + '" alt="인증 사진">' +
      (src === 'album' ? '<span class="pd-src">앨범 사진</span>' : (src === 'cam' ? '<span class="pd-src ok">앱 카메라</span>' : '')) +
      '<span class="pd-change">다시 고르기</span></label>' +
      (Cam.can() ? '<button class="linkbtn" data-act="cam-open">' + ic('camera', 14) + ' 앱 카메라로 다시 찍기</button>' : '');
    wirePhotoInput();
  }

  function wirePhotoInput() {
    ['photoInput', 'albumInput'].forEach(function (id) {
      var input = document.getElementById(id);
      if (!input || input.dataset.wired) return;
      input.dataset.wired = '1';
      input.addEventListener('change', function () {
        var f = input.files && input.files[0];
        if (!f) return;
        if (f.size > 25 * 1024 * 1024) { toast('사진이 너무 커요 (25MB 이하)'); return; }
        if (f.type && !/^image\//.test(f.type)) { toast('사진 파일만 올릴 수 있어요'); return; }
        var src = id === 'albumInput' ? 'album' : 'camera';
        toast('사진을 준비하는 중…');
        compressImage(f, function (dataUrl) {
          if (!dataUrl) {
          var heic = /heic|heif/i.test(f.type || '') || /\.hei[cf]$/i.test(f.name || '');
          var alt = Cam.can() ? ' · 앱 카메라는 돼요' : '';
          toast(heic ? '이 브라우저가 HEIC 사진을 못 읽어요 · 아이폰 설정 > 카메라 > 포맷 > ‘호환성 우선’으로 바꾸거나 JPEG로 골라 주세요' + alt
            : (f.size > 8 * 1024 * 1024 ? '사진이 너무 커요 · 카메라로 찍어 주세요' + alt
              : '사진을 읽지 못했어요. 다른 사진으로 해보세요' + alt), false, 'error');
          return;
        }
          setPendingPhoto(dataUrl, src);
        }, stampLabel(src));
      });
    });
  }

  async function submitCheck() {
    /* v3.9.4 P0-1 : 시트를 연 뒤 자정이 넘었으면 저장하지 않고 새 날 시트를 다시 연다 (사진 스탬프·오늘의 물건·2칸 여부가 바뀐다) */
    if (v394syncDay()) { App.pendingPhoto = null; App.pendingSrc = ''; checkSheet(); return; }
    var rs = roomState(); if (!rs) return;
    if (rs.over) { toast('종료된 계약에는 기록을 더할 수 없어요'); return; }
    if (rs.beforeStart) { toast('아직 시작 전이에요'); return; }
    if (rs.pausedNow || (rs.todayDay && rs.todayDay.rec && rs.todayDay.rec.check)) { closeSheet(); toast('오늘은 이미 인증했어요'); return; }
    if (App.submitting) return;                    /* V32-022 : 두 번 눌러도 한 번만 기록 */
    var cfg = rs.cfg;
    var beforeDone = rs.done;
    var memoEl = document.getElementById('memoInput');
    var memo = memoEl ? V30.clean(memoEl.value, 40) : V30.clean(App.pendingMemo || '', 40);
    if (App.photoRequired && !App.pendingPhoto) { toast('먼저 위에서 사진을 찍어 주세요'); return; }
    /* v3.9a P0-1 : 첫 인증 전에 1화면 서명 — 기록이 생기면 조건이 잠기므로, 잠기기 전에 약속을 읽고 서명하게 한다.
       사진·메모는 들고 있다가 서명이 끝나면 그대로 인증으로 보낸다. */
    if (App.role === 'challenger' && !signedRole(rs, 'challenger')) {
      App.pendingMemo = memo;
      App.pendingCheck = true;
      firstSignSheet();
      return;
    }
    var btn = document.getElementById('submitCheck');
    App.submitting = true;
    if (btn) { btn.disabled = true; btn.textContent = '보내는 중…'; }
    try {
      var date = rs.todayDay ? rs.todayDay.date : App.todayKey;
      var photoRes = null;
      if (App.pendingPhoto) photoRes = await Photos.put(date, App.pendingPhoto);
      var offNow = Sync.status !== 'live' && Sync.status !== 'demo';
      var checkOp = { id: Sync.checkIdFor(date), k: 'check', date: date, memo: memo, hasPhoto: !!App.pendingPhoto, src: App.pendingPhoto ? (App.pendingSrc || 'camera') : '' };
      /* v3.0 : 오프라인에서 찍은 기록은 찍은 시각을 함께 보낸다 — 서버는 24시간 안이면 그 시각을 기준으로 받는다 */
      if (offNow) checkOp.offT = Date.now();
      /* v3.9b 킥1 : 미룬 날이 기한 안이면 오늘 인증이 2칸 (repay = 미룬 날) */
      var repayD = rs.repayToday ? rs.pendingDefer.date : '';
      if (App.pendingPhoto && itemToday(rs)) checkOp.item = itemToday(rs);   /* v3.9c 킥2 */
      if (repayD) { checkOp.n = 2; checkOp.repay = repayD; }
      Sync.send(checkOp);
      Remind.markDone();
      track('check');
      App.pendingPhoto = null;
      App.pendingSrc = '';
      App.pendingMemo = '';
      App.pendingCheck = false;
      closeSheet();
      toast(repayD ? '2칸 채웠어요 · 미룬 날까지 갚았어요' : isTicket(rs) ? '보상 +1칸 열었어요' : '+' + won(cfg.perDay) + '원 채웠어요', true);
      if (photoRes && photoRes.server === false) {
        App.syncError = 'photo';
        toast('사진은 연결되면 다시 보낼게요');
      }
      try { navigator.vibrate && navigator.vibrate([12, 40, 18]); } catch (e) {}
      confetti(18);
      bumpCheckCount();
      var after = roomState();
      /* v3.9.7 첫 오늘 인증 직후·30일 완주 순간에 한 번만 — 한 줄 후기 부탁 (이 기기에서 닫으면 다시 안 문음) */
      if (after) {
        if (after.done >= 30) rvAskAfter('30일 완주, 정말 대단해요');
        else if (after.done === 1) rvAskAfter('첫 인증 성공했어요 🎉');
      }
      if (after && !after.over) {
        var ms = null;
        for (var mi = 0; mi < MILESTONES.length; mi++) {
          if (beforeDone < MILESTONES[mi].d && after.done >= MILESTONES[mi].d && MILESTONES[mi].d < 30) ms = MILESTONES[mi];   /* 이번 인증으로 막 넘은 배지만 — 기기를 바꿔도 지난 축하가 다시 뜨지 않게 */
        }
        var fresh = ms ? !milestoneSeen(App.room, ms.d) : false;
        if (fresh) { setTimeout(function () { milestoneSheet(after, ms); }, 380); }
        else {
          var crossed = (beforeDone < cfg.passDays && after.done >= cfg.passDays) || (beforeDone < 30 && after.done >= 30);
          if (crossed) setTimeout(function () { celebrate(after); }, 350);
          /* v3.9b P0-3 : 첫 인증을 마친 바로 그 순간에 알림 3가지를 한 번만 권한다 (방마다 1회) */
          else if (notifyOnboardDue()) setTimeout(function () { notifyOnboardSheet(true); }, 650);
        }
      }
    } catch (err) {
      /* 시트가 아직 열려 있으면(보내기 전 실패) 버튼 문구를 되돌리고 알린다 */
      if (btn && document.body.contains(btn)) {
        btn.textContent = isTicket(rs) ? '인증하기 · 보상 +1칸' : '인증하기 · +' + won(cfg.perDay) + '원';
        toast('인증을 보내지 못했어요 · 다시 눌러 주세요', false, 'error');
      }
    } finally {
      App.submitting = false;
      if (btn && document.body.contains(btn)) btn.disabled = false;
    }
  }

  /* ---------------- v3.9b P0-3 : 알림 온보딩 (첫 인증 직후 1회) ---------------- */
  function notifyOnboardKey() { return 'jaksim301:notify-onboard:' + App.room; }
  function notifyOnboardDue() {
    if (!App.room || App.room === 'demo301' || isPreview() || isWitness()) return false;
    try { return !localStorage.getItem(notifyOnboardKey()); } catch (e) { return false; }
  }
  /* 지금 브라우저 종류 — 카톡 인앱 / 다른 인앱 / 아이폰 사파리 / 아이폰 홈 화면 앱 / 그 밖(안드로이드·PC) */
  function uaKind() {
    var ua = navigator.userAgent || '';
    if (/KAKAOTALK/i.test(ua)) return 'kakao';
    if (/NAVER|Instagram|FBAN|FBAV|Line\//i.test(ua)) return 'inapp';
    if (/iPhone|iPad|iPod/.test(ua)) {
      var sa = navigator.standalone === true;
      try { sa = sa || matchMedia('(display-mode: standalone)').matches; } catch (e) {}
      return sa ? 'ios-app' : 'ios';
    }
    return 'other';
  }
  function notifyOnboardSheet(first) {
    var rs = roomState(); if (!rs) return;
    if (first) { try { localStorage.setItem(notifyOnboardKey(), String(Date.now())); } catch (e) {} }
    var kind = uaKind();
    var rv = Remind.get(App.room) || {};
    var on = Remind.devOn(rv);
    var perm = Remind.perm();
    var denied = !on && (perm === 'denied' || perm === 'none' || App.notifyDenied);
    var row = function (n, icon, title, sub, btn) {
      return '<div class="nob-row"><span class="nob-n">' + n + '</span><div class="nob-t"><b>' + ic(icon, 15) + ' ' + title + '</b><em>' + sub + '</em></div>' + btn + '</div>';
    };
    var push = function (n) {
      if (denied) return row(n, 'bell', '이 폰에선 알림이 안 돼요', '캘린더에 넣으면 앱을 닫아도 매일 울려요' + (perm === 'denied' ? ' · 폰 설정에서 다시 켤 수 있어요' : ''),
        '<button class="gbtn sm" data-act="remind-ics">캘린더에 넣기</button>');
      return row(n, 'bell', '이 폰 알림 켜기', on ? '켜졌어요 · ' + esc(rv.time || '') + '에 아직이면 알려 줘요' : '정한 시각에 아직이면 알려 줘요',
        on ? '<span class="nob-ok">' + ic('check', 14) + ' 켜짐</span>' : '<button class="gbtn sm" data-act="nob-push">켜기</button>');
    };
    var cal = function (n) {
      return row(n, 'calendar', '캘린더에 30일 넣기', '앱을 닫아도 폰 캘린더가 매일 울려요', '<button class="gbtn sm" data-act="remind-ics">넣기</button>');
    };
    var home = function (n, ios) {
      return row(n, 'home', '홈 화면에 추가', ios ? '공유 → ‘홈 화면에 추가’ · 그 아이콘으로 열면 알림도 와요' : '한 번에 열리고 알림이 더 잘 와요',
        App.installEvent && !ios ? '<button class="gbtn sm" data-act="install">추가</button>' : '<button class="gbtn sm" data-act="install-guide">방법</button>');
    };
    var body;
    if (kind === 'kakao' || kind === 'inapp') {
      body = '<p class="nob-warn">' + ic('bell', 14) + ' 지금은 알림을 켤 수 없어요 — 카톡 안에서 연 화면이라서요.</p>' +
        '<button class="cta" data-act="open-external">' + ic('link', 15) + ' ' + (/iPhone|iPad|iPod/.test(navigator.userAgent || '') ? '사파리로 열기' : '다른 브라우저로 열기') + '</button>' +
        '<div class="nob-list">' + cal(1) + '</div>';
    } else if (kind === 'ios') {
      /* 아이폰 사파리는 홈 화면에 추가한 앱(iOS 16.4+)에서만 기기 알림이 온다 → 캘린더·홈 화면을 먼저 */
      body = '<div class="nob-list">' + cal(1) + home(2, true) + '</div>' +
        '<figure class="nob-fig" aria-label="사파리 아래 공유 버튼을 누르고 홈 화면에 추가를 고르는 그림">' +
          '<div class="nf-bar"><span></span><span class="nf-share">' + ic('share', 16) + '</span><span></span></div>' +
          '<div class="nf-menu"><span>복사</span><span class="on">홈 화면에 추가 ' + ic('plus', 12) + '</span><span>책갈피 추가</span></div>' +
          '<figcaption>① 아래 가운데 공유 버튼 → ② ‘홈 화면에 추가’ → ③ 새 아이콘으로 열고 알림 켜기</figcaption>' +
        '</figure>';
    } else {
      body = '<div class="nob-list">' + push(1) + cal(2) + (kind === 'ios-app' ? '' : home(3, false)) + '</div>';
    }
    openSheet(
      '<div class="sheet-head"><h3>' + (first ? '첫 칸 채웠어요 · 내일을 잊지 않게' : '알림 3가지') + '</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<p class="slead">30일을 끝까지 가는 집은 대부분 알림을 하나는 켜 둬요. 하나만 골라도 돼요.</p>' +
      body + '<div id="spushBox"></div>' +
      '<button class="ghost" data-act="close">나중에 할게요</button>'
    );
    try { V34.fillPushBox(); } catch (e) {}
  }

  /* v2.5 : 마일스톤 1회 축하 */
  function milestoneSeen(room, d) {
    try { return !!localStorage.getItem('jaksim301:ms:' + room + ':' + d); } catch (e) { return true; }
  }
  function milestoneSheet(rs, m) {
    if (!m) return;
    try { localStorage.setItem('jaksim301:ms:' + App.room + ':' + m.d, '1'); } catch (e) {}
    var badge = null;
    for (var i = 0; i < MILESTONES.length; i++) if (MILESTONES[i].d === m.d) badge = MILESTONES[i];
    openSheet(
      '<div class="celebrate ms-celebrate">' +
        '<div class="cb-seal">' + m.label + '</div>' +
        '<h3>' + m.d + '일을 채웠어요</h3>' +
        '<p>' + (badge ? esc(badge.sub) : '') + '<br>' + rs.done + '일 인증 · ' + (isTicket(rs) ? rs.done + '/' + rs.cfg.passDays + ' 보상 칸' : won(rs.saved) + '원') + ' · 다음은 ' + (rs.nextBadge ? rs.nextBadge.label : '완주') + '</p>' +
        '<button class="cta" data-act="share-card">' + ic('share', 16) + ' 자랑 카드 만들기</button>' +
        '<button class="gbtn" data-act="share-card-save">' + ic('save', 15) + ' 이미지로 저장</button>' +
        '<button class="gbtn" data-act="ms-copy" data-d="' + m.d + '">' + ic('pen', 15) + ' 축하 문구 복사</button>' +
        '<button class="gbtn" data-act="close">계속 채우기</button>' +
      '</div>'
    );
    confetti(34);
    try { navigator.vibrate && navigator.vibrate([14, 50, 14, 50, 22]); } catch (e) {}
  }

  function bumpCheckCount() {
    try { localStorage.setItem('jaksim301:checks', String(Number(localStorage.getItem('jaksim301:checks') || '0') + 1)); } catch (e) {}
  }

  function daySheet(i) {
    if (isWitness()) return;              /* 증인에게는 사진·메모를 열지 않는다 (증인 초대 안내와 같게) */
    var rs = roomState(); if (!rs) return;
    var d = rs.days[i - 1]; if (!d) return;
    var cfg = rs.cfg;
    var isCheck = d.rec && d.rec.check;
    var isSkip = d.rec && d.rec.skip;
    var cheer = rs.cheers[d.date];
    var canCheer = App.role === 'sponsor' && canWrite() && isCheck && !rs.over;
    var html = '<div class="sheet-head"><h3>' + d.i + '일차 · ' + fmtMDDOW(d.date) + '</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>';
    /* v3.3 : 이 날 취소 이력 (누가·언제) */
    var dayAudit = ((App.st && App.st.audit) || []).filter(function (a) { return a.date === d.date; });
    var auditHtml = dayAudit.length ? '<div class="audit-list" aria-label="취소 이력">' + dayAudit.slice(-3).map(function (a) {
      return '<p class="audit-row">' + ic('clock', 12) + ' ' + auditLine(a) + '</p>'; }).join('') + '</div>' : '';

    if (isCheck) {
      var src = photoSrc(d);
      html += (src
          ? '<div class="day-photo" id="dayPhoto"><img src="' + esc(safeImg(src)) + '" alt="인증 사진"></div>'
          : (d.rec.check.hasPhoto ? '<div class="day-photo" id="dayPhoto"><span class="noimg">불러오는 중…</span></div>'
            : '<div class="day-photo" style="min-height:90px"><span class="noimg">✓ 체크 인증</span></div>')) +
        '<p class="done-memo ' + (d.rec.check.memo ? '' : 'empty') + '" style="margin-top:12px">' +
          (d.rec.check.memo ? '“' + esc(d.rec.check.memo) + '”' : '메모 없음') + '</p>' +
        '<div class="done-foot"><span class="plus">' + stepText(rs, true) + '</span><span class="day">' +
          (d.rec.check.hasPhoto || demoPhotoFor(d) ? (d.rec.check.src === 'album' ? '앨범 사진 인증' : d.rec.check.src === 'cam' ? '앱 카메라 인증' : '사진 인증') : '체크 인증') +
          (d.rec.check.t ? ' · ' + (function (t) { var x = new Date(t); return (x.getHours() < 12 ? '오전 ' : '오후 ') + (((x.getHours() + 11) % 12) + 1) + ':' + pad(x.getMinutes()); })(d.rec.check.t) : '') +
        '</span></div>' +
        (cheer
          ? '<div class="cheer-done">' + ic('heart', 13) + ' ' + esc(nameOf('sponsor')) + (stickerOf(cheer.st) ? ' · ' + stickerOf(cheer.st).label : '') + (cheer.note ? ' · “' + esc(cheer.note) + '”' : ' 하트를 눌렀어요') + '</div>'
          : '') +
        (canCheer ? '<button class="gbtn cheerbtn" data-act="cheer-open" data-date="' + d.date + '">' + ic('heart', 15) + ' ' + (cheer ? '칭찬 바꾸기' : '칭찬 스티커 · 한마디') + '</button>' : '') +
        (d.date === rs.today && !rs.over ? '<button class="gbtn" data-act="undo">이 기록 취소하기</button>' : '') + auditHtml;
      openSheet(html);
      if (!src && d.rec.check.hasPhoto) {
        Photos.get(d.date).then(function (p) {
          var el = document.getElementById('dayPhoto');
          if (el) el.innerHTML = safeImg(p) ? '<img src="' + esc(safeImg(p)) + '" alt="' + d.i + '일차 인증 사진">'
            : '<span class="noimg">사진을 아직 못 받았어요</span><button class="gbtn" data-act="day" data-day="' + d.i + '">다시 불러오기</button>';
        });
      }
    } else if (isSkip) {
      html += '<p class="slead">건너뛴 날이에요. ' + (30 - cfg.passDays) + '번까지 괜찮아요.</p>' +
        (d.date === rs.today && !rs.over ? '<button class="gbtn" data-act="undo">건너뛰기 취소</button>' : '') + auditHtml;
      openSheet(html);
    } else if (rs.over) {
      html += '<p class="slead">끝난 계약이라 기록을 더할 수 없어요.</p>' +
        '<button class="cta" data-act="close" style="margin-top:14px">알겠어요</button>';
      openSheet(html);
    } else if (d.date === rs.today && App.role === 'sponsor') {
      /* v3.7.3 : 부모가 오늘 칸을 누르면 아이용 인증 시트 대신 '아직 인증 전 + 찌르기' (대신 인증하는 기능으로 오해) */
      html += '<p class="slead">' + esc(josa(nameOf('challenger'), '이', '가')) + ' 아직 오늘 인증 전이에요.</p>' +
        (canWrite() ? '<button class="cta" data-act="nudge" style="margin-top:14px">' + ic('zap', 16) + ' 찌르기 보내기</button>' : '') +
        '<button class="gbtn" data-act="close">닫기</button>';
      openSheet(html);
    } else if (d.date === rs.today) {
      closeSheet(); checkSheet();
    } else {
      html += '<p class="slead">' + (d.status === 'miss' ? '지나간 날은 채울 수 없어요.' : '아직 오지 않은 날이에요.') + '</p>' +
        '<button class="cta" data-act="close" style="margin-top:14px">알겠어요</button>';
      openSheet(html);
    }
  }

  function paySheet(method) {
    var rs = roomState(); if (!rs) return;
    var cfg = rs.cfg;
    var xp = extraPay(rs);
    var amt = xp.total;                 /* v3.3 : 달성률 보너스·저축 매칭 포함 */
    openSheet(
      '<div class="sheet-head"><h3>정산하기</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<p class="slead">' + esc(nameOf('sponsor')) + ' → ' + esc(nameOf('challenger')) + ' · ' + rs.done + '일 인증</p>' +
      '<div class="card" style="text-align:center"><p class="set-label">보낼 금액</p><p class="set-amount" style="font-size:34px">' + won(amt) + '<small>원</small></p>' +
        '<p class="set-sub">' + won(cfg.perDay) + '원 × ' + rs.done + '일' + (amt > rs.saved ? ' + 추가 보상 ' + won(amt - rs.saved) + '원' : '') + '</p></div>' +
      '<p class="slead" style="margin-top:12px">금액을 복사해 앱에서 보내 주세요. 앱이 대신 송금하지 않아요.</p>' +
      '<button class="cta" data-act="copy-amount" data-amt="' + amt + '">금액 복사 · ' + won(amt) + '원</button>' +
      '<button class="gbtn" data-act="open-app" data-scheme="supertoss://send?amount=' + amt + '">토스 앱 열기</button>' +
      '<button class="gbtn" data-act="open-app" data-scheme="kakaopay://">카카오페이 앱 열기</button>'
    );
  }

  function roleSheet() {
    var rs = roomState(); if (!rs) return;
    var cfg = rs.cfg;
    var p = PRESETS[cfg.preset] || PRESETS.parent;
    openSheet(
      '<div class="sheet-head"><h3>화면 바꾸기</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<p class="slead">두 사람의 화면을 오가며 봐요.</p>' +
      '<button class="role-opt ' + (App.role === 'challenger' ? 'on' : '') + '" data-act="set-role" data-role="challenger">' +
        '<span class="ro-ico">' + ic('flame', 16) + '</span><div><b>도전자 · ' + esc(nameOf('challenger')) + '</b><span>매일 인증하는 사람' + relTail(p, 'challenger', ' · ') + '</span></div>' +
        '<span style="margin-left:auto">' + (App.role === 'challenger' ? '✓' : '') + '</span></button>' +
      '<button class="role-opt ' + (App.role === 'sponsor' ? 'on' : '') + '" data-act="set-role" data-role="sponsor">' +
        '<span class="ro-ico">' + ic('heart', 16) + '</span><div><b>응원자 · ' + esc(nameOf('sponsor')) + '</b><span>확인하고 응원하는 사람' + relTail(p, 'sponsor', ' · ') + '</span></div>' +
        '<span style="margin-left:auto">' + (App.role === 'sponsor' ? '✓' : '') + '</span></button>' +
      '<button class="gbtn" style="margin-top:14px" data-act="copy-invite">' + (App.role === 'sponsor' ? '내 화면 링크 복사' : '상대 초대 링크 복사') + '</button>'
    );
  }

  /* ---------------- 아이 서명(체결) — v2.5 : 3단계 약속 선서 ---------------- */
  /* v3.4 : 아이가 서명하기 전에 30일 뒤 편지를 쓴다 (편지가 아직 없을 때만) */
  function needLetterStep(rs) {
    /* v3.9a P0-1 : 편지는 더 이상 서명의 필수 단계가 아니다 (계약서 탭·3일차 카드에서 자유롭게) */
    return false;
  }
  function signSheet() {
    var rs = roomState(); if (!rs) return;
    var cfg = rs.cfg;
    var other = nameOf(otherRole(App.role));
    /* 안심핑#6 : 제안한 사람 = 계약을 만든 사람 (늘 상대방이 아니다) */
    var proposer = cfg.creator === 'challenger' || cfg.creator === 'sponsor' ? cfg.creator : 'sponsor';
    var proposerTxt = proposer === App.role ? '내가 제안한 계약이에요' : josa(nameOf(proposer), '이', '가') + ' 제안한 계약이에요';
    var step = App.pledgeStep || 1;
    var child = App.role === 'challenger';
    var agree = !!App.pledgeAgree;
    var total = (needLetterStep(rs) || App.letterSentInPledge) ? 4 : 3;
    var dots = [1, 2, 3, 4].slice(0, total).map(function (n) { return '<span class="pd' + (step >= n ? ' on' : '') + '"></span>'; }).join('');

    var body = '';
    if (step === 1) {
      body =
        '<p class="pledge-k">' + esc(proposerTxt) + '</p>' +
        '<p class="pledge-goal">' + esc(cfg.goal) + '</p>' +
        '<div class="sign-sum">' +
          '<div class="ss-row"><span>기간</span><b>' + fmtDot(rs.start) + ' — ' + fmtDot(rs.end) + ' · 30일</b></div>' +
          '<div class="ss-row"><span>매일 하는 사람</span><b>' + esc(nameOf('challenger')) + '</b></div>' +
          '<div class="ss-row"><span>응원하는 사람</span><b>' + esc(nameOf('sponsor')) + '</b></div>' +
        '</div>' +
        '<p class="slead">' + (child ? '내가 매일 채울 약속이에요.' : '아이와 함께 지킬 계약이에요.') + '</p>' +
        '<button class="cta" data-act="pledge-next">약속 확인했어요</button>';
    } else if (step === 2) {
      body =
        '<p class="pledge-k">보상과 성공 기준</p>' +
        '<div class="sign-sum">' +
          '<div class="ss-row"><span>하루 보상</span><b>' + (isTicket(rs) ? '「' + esc(ticketOf(cfg)) + '」 1칸' : won(cfg.perDay) + '원') + '</b></div>' +
          '<div class="ss-row"><span>성공 기준</span><b>30일 중 ' + cfg.passDays + '일</b></div>' +
          (isTicket(rs) ? '' : '<div class="ss-row"><span>최대 금액</span><b>' + won(Math.max(rs.saved, maxMoney(rs).total)) + '원' + (maxNote(rs) ? ' <em class="mx-note">(' + maxNote(rs) + ')</em>' : '') + '</b></div>') +
          (cfg.bonus ? '<div class="ss-row"><span>완주 보너스</span><b>' + esc(cfg.bonus) + '</b></div>' : '') +
        '</div>' +
        '<button class="consent-row ' + (agree ? 'on' : '') + '" data-act="pledge-agree" role="checkbox" aria-checked="' + (agree ? 'true' : 'false') + '">' +
          '<span class="cbox">' + (agree ? ic('check', 14) : '') + '</span>' +
          '<span><b>' + (child ? '나는 30일 동안 매일 인증할게요' : '보호자로서 아이의 기록에 동의해요') + '</b>' +
            '<em>' + (child ? (30 - cfg.passDays > 0 ? '못 하는 날은 ' + (30 - cfg.passDays) + '번까지 건너뛸 수 있어요.' : '건너뛰기 없이 30일 모두 하는 약속이에요.') : '성공하면 약속한 보상을 주고, 아이의 사진·기록은 두 사람만 보게 해요.') + '</em></span>' +
        '</button>' +
        '<button class="cta' + (agree ? '' : ' dim') + '" data-act="pledge-next">' + (agree ? '서명하러 가기' : (child ? '위 네모를 눌러 체크해요' : '위 내용에 동의해 주세요')) + '</button>' +
        '<button class="linkbtn" data-act="pledge-back" style="margin:6px auto 0;display:block">← 약속 다시 보기</button>';
    } else if (step === 3 && total === 4 && !rs.letter) {
      body =
        '<p class="pledge-k">30일 뒤 나에게 편지</p>' +
        '<p class="slead">서명 전에 지금 마음을 ' + LETTER_MIN + '자 넘게 써요. ' + fmtMD(rs.end) + '에 화면에서 열려요. 그 전에는 앱 화면에 보여 주지 않아요.</p>' +
        letterField('pledgeLetter', App.letterDraft || '') +
        '<button class="cta dim" data-act="pledge-next" data-letter-gate="pledgeLetter">편지 봉인하고 서명하러 가기</button>' +
        '<button class="linkbtn" data-act="pledge-back" style="margin:6px auto 0;display:block">← 이전</button>';
    } else {
      body =
        '<p class="pledge-k">마지막 · 서명</p>' +
        '<p class="slead">' + (child ? (rs.beforeStart ? '서명하면 계약이 시작돼요.' : '서명으로 약속을 확인해요.') : '두 사람이 서명하면 계약이 완성돼요.') + '</p>' +
        '<div class="sign-box" id="signBox2"><canvas id="sig2" role="img" aria-label="서명란 — 손가락으로 서명해 주세요"></canvas><div class="ph">여기에 서명</div></div>' +
        '<div class="sign-tools"><span class="hint">틀리면 지우고 다시 써요</span><button class="linkbtn" data-act="sigclear2">지우기</button></div>' +
        '<button class="cta" data-act="sign-save">' + (child ? '서명하고 약속 시작' : '서명하고 계약 완성') + '</button>' +
        '<button class="linkbtn" data-act="pledge-back" style="margin:6px auto 0;display:block">← 이전</button>';
    }

    openSheet(
      '<div class="sheet-head"><h3>약속 서명</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<div class="pledge-bar" aria-label="서명 단계 ' + step + ' / ' + total + '">' + dots + '<span class="pledge-step">' + step + ' / ' + total + '</span></div>' +
      body +
      (step >= 3 ? '' : '<button class="gbtn" data-act="sign-later">나중에 할게요</button>')
    );
    if (document.getElementById('sig2')) initSig2();
    if (document.getElementById('pledgeLetter')) bindLetterField('pledgeLetter', function (v) { App.letterDraft = v; letterDraftSet(v); });
  }

  /* v3.9a P0-1 : 첫 인증 직전 1화면 서명 — 약속 4줄 + 체크 1개 + 손가락 서명 (편지 없음) */
  /* v3.9.3 (킬러 테스트 P1) : 서명 규칙을 두 사람 같게 — 둘 다 서명 없이 열 수 있고,
     각자 '첫 기록' 앞에서 한 번 서명한다 (아이 = 첫 인증, 부모 = 첫 확인 도장) */
  function firstSignSheet() {
    var rs = roomState(); if (!rs) return;
    var cfg = rs.cfg;
    var agree = !!App.pledgeAgree;
    var skipN = Math.max(0, 30 - cfg.passDays);
    var sp = App.role === 'sponsor';
    openSheet(
      '<div class="sheet-head"><h3>약속 서명</h3><button class="x" data-act="first-sign-later" aria-label="닫기">✕</button></div>' +
      '<p class="slead">' + (sp ? '첫 확인 도장 전에 약속을 한 번 읽고 서명해요. 서명하면 바로 도장이 찍혀요.' : '첫 인증 전에 약속을 한 번 읽고 서명해요. 서명하면 바로 인증돼요.') + '</p>' +
      '<div class="sign-sum">' +
        '<div class="ss-row"><span>약속</span><b>' + esc(cfg.goal) + '</b></div>' +
        '<div class="ss-row"><span>하루 보상</span><b>' + (isTicket(rs) ? '「' + esc(ticketOf(cfg)) + '」 1칸' : won(cfg.perDay) + '원') + '</b></div>' +
        '<div class="ss-row"><span>성공 기준</span><b>30일 중 ' + cfg.passDays + '일</b></div>' +
        '<div class="ss-row"><span>건너뛰기</span><b>' + (skipN ? skipN + '번까지' : '없음') + '</b></div>' +
      '</div>' +
      '<button class="consent-row ' + (agree ? 'on' : '') + '" data-act="first-sign-agree" role="checkbox" aria-checked="' + (agree ? 'true' : 'false') + '">' +
        '<span class="cbox">' + (agree ? ic('check', 14) : '') + '</span>' +
        '<span><b>' + (sp ? '나는 30일 동안 확인하고 약속한 보상을 줄게요' : '나는 30일 동안 매일 인증할게요') + '</b><em>서명한 뒤에는 조건을 혼자 바꿀 수 없어요.</em></span>' +
      '</button>' +
      '<div class="sign-box" id="signBox2"><canvas id="sig2" role="img" aria-label="서명란 — 손가락으로 서명해 주세요"></canvas><div class="ph">여기에 서명</div></div>' +
      '<div class="sign-tools"><span class="hint">틀리면 지우고 다시 써요</span><button class="linkbtn" data-act="sigclear2">지우기</button></div>' +
      (sp ? '' : '<p class="fineprint">' + ic('pen', 12) + ' 30일 뒤 나에게 편지는 선택이에요 · 계약서 탭에서 언제든 써요</p>') +
      '<button class="cta" data-act="first-sign-save">' + (sp ? '서명하고 확인 도장 찍기' : '서명하고 인증하기') + '</button>' +
      '<button class="gbtn" data-act="first-sign-later">나중에 할게요</button>'
    );
    initSig2();
  }
  function saveFirstSign() {
    if (!App.pledgeAgree) { toast('위 네모를 눌러 체크해 주세요'); return; }
    var c = document.getElementById('sig2');
    var sig = c ? trimSignature(c) : null;
    if (!sig) { toast('네모 칸에 손가락으로 이름을 써 주세요'); return; }
    var sRole = App.role === 'sponsor' ? 'sponsor' : 'challenger';
    Sync.send({ k: 'sign', role: sRole, sig: sig });
    track('sign');
    App.signSkipped = false;
    App.pledgeAgree = false;
    closeSheet();
    if (sRole === 'sponsor' && App.pendingApprove) { var pa = App.pendingApprove; App.pendingApprove = ''; sendApprove(pa); }
    else if (sRole === 'challenger' && App.pendingCheck) submitCheck();
    else toast('서명 완료! 이제 약속 시작이에요', true);
  }

  function initSig2() {
    var c = document.getElementById('sig2');
    if (!c) return;
    var rect = c.getBoundingClientRect();
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var W = Math.max(220, Math.round(rect.width)), H = Math.max(110, Math.round(rect.height));
    c.width = W * dpr; c.height = H * dpr;
    var ctx = c.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.lineWidth = 2.6; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.strokeStyle = isR() ? '#15120E' : '#F5F7FA';
    var drawing = false, last = null;
    function pos(e) {
      var r = c.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    }
    c.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      drawing = true; last = pos(e);
      try { c.setPointerCapture(e.pointerId); } catch (err) {}
      var box = document.getElementById('signBox2');
      if (box) box.classList.add('has-ink');
    });
    c.addEventListener('pointermove', function (e) {
      if (!drawing) return;
      var p = pos(e);
      ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(p.x, p.y); ctx.stroke();
      last = p;
    });
    c.addEventListener('pointerup', function () { drawing = false; });
    c.addEventListener('pointercancel', function () { drawing = false; });
    c.addEventListener('pointerleave', function () { drawing = false; });
  }

  /* ---------------- 찌르기 한마디 ---------------- */
  function nudgeSheet() {
    var rs = roomState(); if (!rs) return;
    var to = nameOf(otherRole(App.role));
    var quick = App.role === 'sponsor'
      ? ['오늘 인증 기다릴게', '사진 한 장 부탁해', '같이 해 볼까?']
      : ['오늘 할게요', '조금 늦어요', '응원해 주세요'];
    openSheet(
      '<div class="sheet-head"><h3>' + esc(to) + '에게 찌르기</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<p class="slead">' + (App.role === 'challenger' ? '버튼 하나 고르거나 한마디 써서 보내요.' : '짧은 한마디를 붙이면 훨씬 잘 전해져요.') + '</p>' +
      '<div class="chips">' + quick.map(function (q) {
        return '<button class="chip" data-act="nudge-quick" data-note="' + esc(q) + '">' + esc(q) + '</button>';
      }).join('') + '</div>' +
      '<input class="memo-input" id="nudgeNote" maxlength="20" placeholder="한마디 (안 써도 돼요)">' +
      '<button class="cta" data-act="nudge-send">' + ic('zap', 16) + ' 찌르기 보내기</button>'
    );
  }

  /* ---------------- 하트 · 칭찬 스티커 (v2.5) ---------------- */
  /* v3.0 : 학년별 칭찬 문구 (아이 나이에 맞는 말투) */
  var CHEER_BY_AGE = {
    elem: ['우와, 진짜 잘했어!', '오늘도 해냈네!', '엄지척! 내일도 같이 하자'],
    teen: ['끝까지 해내는 게 멋져', '오늘 것도 깔끔했어', '내일은 조금 더 가볍게 해보자'],
    univ: ['스스로 챙기는 게 제일 어려운 건데 잘하고 있어', '페이스 좋아, 그대로 가자', '힘든 날도 해낸 게 제일 크다'],
    work: ['오늘도 지켰네, 대단해', '바쁜데 해낸 게 제일 크지', '이 페이스 그대로 가자']
  };
  function cheerAgeOf(rs) {
    var g = (rs && rs.cfg && rs.cfg.goal) || '';
    if (/중|고등|오답|달리기|23시|휴대폰/.test(g)) return 'teen';
    if (/받아쓰기|장난감|줄넘기 100|물 1컵|스스로 가방/.test(g)) return 'elem';
    if (/안부|명상|미라클|운동|수면|수면|물 8잔|집안일/.test(g)) return 'work';
    return 'teen';
  }
  function cheerPhrases(rs) {
    var age = cheerAgeOf(rs);
    return (CHEER_BY_AGE[age] || CHEER_BY_AGE.teen);
  }

  function cheerSheet(date) {
    var rs = roomState(); if (!rs || !date) return;
    var who = nameOf('challenger');
    var day = (rs.days.filter(function (x) { return x.date === date; })[0] || { i: diffDays(rs.start, date) + 1 }).i;
    var cur = rs.cheers[date] || {};
    var st = cur.st || '';
    openSheet(
      '<div class="sheet-head"><h3>' + esc(who) + '의 ' + day + '일차 사진 칭찬</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<p class="slead">스티커와 한마디는 ' + esc(who) + ' 화면에 바로 보여요.</p>' +
      '<div class="stk-row" role="group" aria-label="칭찬 스티커">' + STICKERS.map(function (s) {
        return '<button class="stk-chip st-' + s.k + (st === s.k ? ' on' : '') + '" data-act="cheer-sticker" data-st="' + s.k + '" aria-pressed="' + (st === s.k) + '">' +
          '<span class="stk-dot">' + ic('heart', 13) + '</span>' + s.label + '</button>';
      }).join('') + '</div>' +
      '<div class="chips" style="margin-top:10px" aria-label="학년에 맞춘 칭찬 문구">' + cheerPhrases(rs).map(function (q) {
        return '<button class="chip" data-act="cheer-quick" data-note="' + esc(q) + '">' + esc(q) + '</button>';
      }).join('') + '</div>' +
      '<input class="memo-input" id="cheerNote" maxlength="20" value="' + esc(cur.note || '') + '" placeholder="한마디 (선택)">' +
      '<button class="cta" data-act="cheer-save" data-date="' + date + '">' + ic('heart', 16) + ' 칭찬 보내기</button>' +
      (cur.t ? '<p class="fineprint">' + ago(cur.t) + '에 보낸 칭찬이 있어요 · 다시 보내면 바뀌어요</p>' : '')
    );
    App.cheerSticker = st;
  }

  /* ---------------- 부분 보상 ---------------- */
  function partialSheet() {
    var rs = roomState(); if (!rs) return;
    openSheet(
      '<div class="sheet-head"><h3>부분 보상</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<p class="slead">못 채웠어도 해낸 만큼 남겨 둘 수 있어요.</p>' +
      '<div class="amount-line">약속 <b>' + won(rs.saved) + '원</b> · ' + rs.done + '일 인증</div>' +
      '<input class="input" id="partialAmt" type="number" inputmode="numeric" min="0" max="10000000" value="' + (rs.saved || '') + '" placeholder="실제로 건넬 금액" aria-label="실제 지급 금액">' +
      '<p class="form-note" id="partialWarn" aria-live="polite"></p>' +
      '<input class="memo-input" id="partialNote" maxlength="24" placeholder="사유 한 줄 · 예: 24일 채워서 10만원">' +
      '<button class="cta" data-act="partial-save">지급 기록 남기기</button>' +
      '<p class="fineprint">정산 합계는 그대로 두고, 실제로 건넨 금액을 따로 남깁니다.</p>'
    );
    var pa = document.getElementById('partialAmt');
    if (pa) pa.addEventListener('input', function () {
      var v = parseInt(String(pa.value).replace(/[^0-9]/g, ''), 10);
      var w = document.getElementById('partialWarn');
      if (!w) return;
      w.textContent = (!isNaN(v) && v > rs.saved) ? '약속한 ' + won(rs.saved) + '원보다 ' + won(v - rs.saved) + '원 많아요.' : '';
      w.classList.toggle('warn', !isNaN(v) && v > rs.saved);
    });
  }

  /* ---------------- 회차 기록 (v2.5) ---------------- */
  function roundHistory(rs) {
    if (!rs.prevRounds || !rs.prevRounds.length) return '';
    var rows = rs.prevRounds.slice().reverse().map(function (r, i) {
      var pass = Number(r.passDays) || 27;
      var ok = Number(r.done) >= pass;
      return '<div class="rh-row"><span class="rh-n">' + (Number(r.round) || (rs.round - 1 - i)) + '회차</span>' +
        '<span class="rh-goal">' + esc(r.goal || '지난 계약') + '</span>' +
        '<span class="rh-d">' + (Number(r.done) || 0) + '/' + pass + '일 · ' + (ok ? '성공' : '미달') + '</span></div>';
    }).join('');
    return '<div class="section-h"><h3>회차 기록</h3><span>지금 ' + rs.round + '회차</span></div>' +
      '<div class="card round-hist">' + rows + '</div>';
  }

  /* ---------------- 15초 사용법 · 링크 보관 (v2.5) ---------------- */
  function helpSheet() {
    var child = App.route !== 'home' && App.role === 'challenger';
    var steps = child
      ? [['link', '링크로 들어왔어요', '카톡으로 받은 링크를 열면 내 화면이에요. 약속을 읽고 서명하면 시작돼요.'],
         ['camera', '매일 5초', '오늘 탭의 큰 버튼을 누르고 사진 한 장(또는 체크)이면 끝!'],
         ['bell', '잊지 않게', '‘알림 설정’에서 시각을 정하면 매일 알려 줘요.'],
         ['receipt', '30일 뒤', '‘받을 돈’ 탭에서 받을 금액을 볼 수 있어요. 부모님이 보상을 주면 도장이 찍혀요.']]
      : [['pen', '계약서 30초', '조건을 정해 서명하고 아이에게 링크를 보내요.'],
         ['heart', '매일 저녁 30초', '오늘 탭에서 아이 사진을 바로 보고 칭찬 스티커를 남겨요. 아직이면 찌르기 한 번.'],
         ['bell', '확인 알림', '정한 시각까지 인증이 없으면 알려 드려요.'],
         ['gift', '30일 뒤 정산', '인증일수 × 하루 금액으로 정산하고 도장을 찍어요.']];
    openSheet(
      '<div class="sheet-head"><h3>15초 사용법</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<div class="help-steps">' + steps.map(function (s, i) {
        return '<div class="hs-row"><span class="hs-n">' + (i + 1) + '</span><span class="hs-ico">' + ic(s[0], 16) + '</span>' +
          '<div><b>' + s[1] + '</b><em>' + s[2] + '</em></div></div>';
      }).join('') + '</div>' +
      '<div class="help-lost">' + ic('link', 14) + '<div><b>링크를 잃어버렸다면</b>' +
        '<em>① 받은 카톡 링크를 다시 열기 ② 화면 위 ‘내 링크 저장’ → 카톡 ‘나에게 보내기’ ③ 홈 화면에 추가하면 다음부터 한 번에 열려요.</em></div></div>' +
      '<button class="cta" data-act="my-link">' + ic('link', 16) + ' 내 링크 보관하기</button>' +
      '<button class="gbtn" data-act="install-guide">' + ic('plus', 15) + ' 홈 화면에 추가하는 법</button>' +
      '<div class="help-foot">' +
        (child ? '' : '<button class="gbtn sm" data-act="whatsnew">' + ic('spark', 14) + ' 새 기능</button>') +
        '<button class="gbtn sm" data-act="more">' + ic('type', 14) + ' 글자 크기 · 낮/밤 화면</button>' +
        (child ? '' : '<button class="gbtn sm" data-act="tpl">' + ic('receipt', 14) + ' 인쇄용 계약서 3종</button>') +
        (child || !/[?&]debug=1/.test(location.search) ? '' : '<button class="gbtn sm" data-act="funnel">' + ic('spark', 14) + ' 이 기기 퍼널</button>') +
      '</div>' +
      '<button class="gbtn" data-act="support"><span aria-hidden="true">🛠️</span> 1:1 오류 문의</button>' +
      '<p class="fineprint">작심삼공일' + (child ? '' : ' v' + V30.VERSION) + ' · ' + privacyLink() + ' · ' + termsLink() + '</p>'
    );
  }

  /* ---------------- 1:1 오류 문의 (공통 Supabase RPC · support_*) -------------
     · 문의 열쇠 = SHA-256('jaksim301|방 번호|이 기기의 문의 코드')
       문의 코드는 이 기기에만 있으므로, 같은 열쇠로 보낸 문의와 운영자 답변만 보인다.
     · 사진은 가로 1000px 이하 · JPEG 0.72 · 300KB 이하로 줄여 최대 2장
     · 보낸 문의·사진은 서버가 30일 뒤 자동으로 지운다 (support_purge)
     · 안심핑과 같은 Supabase 프로젝트의 같은 함수를 p_app='jaksim' 으로 부른다 */
  var Support = {
    CATS: [['screen', '화면 오류'], ['notify', '알림'], ['tree', '나무·편지'], ['witness', '증인·공유'], ['other', '기타']],
    cat: 'screen', photos: [], busy: false, view: 'form', no: '', items: null, item: null,
    err: '', _title: '', _body: '',

    /* 이 기기의 문의 코드 (32자리 hex · 앱을 지우면 사라진다) */
    code: function () {
      try {
        var c = localStorage.getItem('jaksim301:supportcode') || '';
        if (/^[0-9a-f]{32}$/.test(c)) return c;
        var a = new Uint8Array(16);
        crypto.getRandomValues(a);
        c = Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
        localStorage.setItem('jaksim301:supportcode', c);
        return c;
      } catch (e) { return ''; }
    },
    base: function () { return String(App.room || 'none').split('~')[0]; },
    hash: async function () {
      var t = 'jaksim301|' + this.base() + '|' + (this.code() || 'nocode');
      var buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t));
      return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
    },
    /* 함께 보내는 환경 — 사람을 알아볼 수 있는 값은 넣지 않는다 */
    metaObj: function () {
      return {
        ver: 'v' + V30.VERSION,
        role: App.role === 'sponsor' ? 'sponsor' : (App.role === 'witness' ? 'witness' : 'challenger'),
        theme: App.theme + (App.theme === 'photo' && V30.day() ? '-day' : ''),
        fs: V30.fs(),
        px: (window.innerWidth || 0) + 'x' + (window.innerHeight || 0),
        lang: String(navigator.language || 'ko').slice(0, 8),
        ua: String(navigator.userAgent || '').slice(0, 160)
      };
    },
    /* 사진 → 가로 1000px 이하 · JPEG 0.72 · 300KB 이하 (넘으면 화질·크기를 더 낮춘다) */
    compress: function (file, cb) {
      var MAXW = 1000, MAXB = 300 * 1024;
      function bytesOf(du) { var i = String(du).indexOf(','); return Math.max(0, Math.floor((String(du).length - i - 1) * 3 / 4)); }
      function encode(cv) {
        var q = 0.72, out = cv.toDataURL('image/jpeg', q);
        while (bytesOf(out) > MAXB && q > 0.46) { q -= 0.06; out = cv.toDataURL('image/jpeg', q); }
        return out;
      }
      function draw(src, w, h) {
        var sc = Math.min(1, MAXW / Math.max(1, w || 1));
        var cw = Math.max(1, Math.round((w || 1) * sc)), ch = Math.max(1, Math.round((h || 1) * sc));
        var cv = document.createElement('canvas');
        cv.width = cw; cv.height = ch;
        var ctx = cv.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cw, ch);
        ctx.drawImage(src, 0, 0, cw, ch);
        var out = encode(cv);
        if (bytesOf(out) > MAXB && cw > 320) {
          var cv2 = document.createElement('canvas');
          cv2.width = Math.max(1, Math.round(cw * 0.7)); cv2.height = Math.max(1, Math.round(ch * 0.7));
          var c2 = cv2.getContext('2d');
          c2.fillStyle = '#fff'; c2.fillRect(0, 0, cv2.width, cv2.height);
          c2.drawImage(cv, 0, 0, cv2.width, cv2.height);
          out = encode(cv2);
          cv2.width = cv2.height = 0;
        }
        cv.width = cv.height = 0;
        return out;
      }
      function viaUrl() {
        var url;
        try { url = URL.createObjectURL(file); } catch (e) { cb(null); return; }
        var img = new Image();
        img.onerror = function () { try { URL.revokeObjectURL(url); } catch (e) {} cb(null); };
        img.onload = function () {
          var out = null;
          try { out = draw(img, img.naturalWidth || img.width, img.naturalHeight || img.height); } catch (e) { out = null; }
          try { URL.revokeObjectURL(url); } catch (e) {}
          cb(out);
        };
        img.src = url;
      }
      if (typeof createImageBitmap === 'function') {
        createImageBitmap(file, { imageOrientation: 'from-image' }).then(function (bm) {
          var out = null;
          try { out = draw(bm, bm.width, bm.height); } catch (e) { out = null; }
          if (bm.close) bm.close();
          if (out) cb(out); else viaUrl();
        }).catch(viaUrl);
      } else {
        viaUrl();
      }
    },

    grab: function () {
      var t = document.getElementById('spTitle'), b = document.getElementById('spBody');
      if (t) this._title = t.value;
      if (b) this._body = b.value;
    },
    open: function (view) {
      this.view = view || 'form';
      this.err = '';
      this.render();
    },
    render: function () {
      if (this.view === 'list') { this.listSheet(); return; }
      if (this.view === 'item') { this.itemSheet(this.no); return; }
      if (this.view === 'done') { this.doneSheet(); return; }
      this.formSheet();
    },

    formSheet: function () {
      var self = this;
      var cats = this.CATS.map(function (c) {
        var on = self.cat === c[0];
        return '<button class="chip sm sp-cat' + (on ? ' on' : '') + '" data-act="sp-cat" data-c="' + c[0] + '" aria-pressed="' + on + '">' + esc(c[1]) + '</button>';
      }).join('');
      var thumbs = this.photos.map(function (p, i) {
        return '<div class="sp-thumb"><img src="' + p + '" alt="첨부 사진 ' + (i + 1) + ' · ' + dataSize(p) + '">' +
          '<button class="sp-del" data-act="sp-photo-del" data-i="' + i + '" aria-label="사진 ' + (i + 1) + ' 빼기"><span>✕</span></button></div>';
      }).join('');
      var add = this.photos.length < 2
        ? '<label class="sp-add"><input type="file" accept="image/*" id="spPhoto" aria-label="사진 붙이기">' +
            ic('camera', 18) + '<span>사진 붙이기</span><em>' + (this.photos.length ? '1장 더' : '최대 2장') + '</em></label>'
        : '';
      var m = this.metaObj();
      openSheet(
        '<div class="sheet-head"><h3><span aria-hidden="true">🛠️</span> 1:1 오류 문의</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
        '<p class="slead">이상한 점을 알려 주세요. 사진이 있으면 더 빨라요.</p>' +
        '<div class="sp-label" id="spCatLabel">어떤 문제인가요?</div>' +
        '<div class="chips sp-cats" role="group" aria-labelledby="spCatLabel">' + cats + '</div>' +
        '<label class="sp-label" for="spTitle">제목</label>' +
        '<input class="input" id="spTitle" maxlength="80" autocomplete="off" placeholder="예) 인증 사진이 안 올라가요" value="' + esc(this._title) + '">' +
        '<label class="sp-label" for="spBody">내용</label>' +
        '<textarea class="input sp-body" id="spBody" maxlength="2000" rows="5" placeholder="무엇을 하다가, 어느 화면에서, 어떻게 됐는지 적어 주세요 (5자 이상)">' + esc(this._body) + '</textarea>' +
        '<div class="sp-label">사진 (선택)</div>' +
        '<div class="sp-photos">' + thumbs + add + '</div>' +
        '<details class="sp-auto"><summary>함께 보내는 정보</summary>' +
          '<p>앱 ' + esc(m.ver) + ' · ' + (m.role === 'sponsor' ? '부모' : m.role === 'witness' ? '증인' : '아이') + ' 화면 · ' +
          esc(m.theme) + ' 테마 · 화면 ' + esc(m.px) + '</p></details>' +
        (this.err ? '<p class="field-err" role="alert">' + ic('help', 12) + ' ' + esc(this.err) + '</p>' : '') +
        '<button class="cta" data-act="sp-send"' + (this.busy ? ' disabled' : '') + '>' + (this.busy ? '보내는 중…' : '문의 보내기') + '</button>' +
        '<button class="gbtn" data-act="sp-list">' + ic('list', 15) + ' 내 문의 내역</button>' +
        '<p class="fineprint">' + ic('shield', 12) + ' 캡처 사진·문의 내역은 30일 후 자동 삭제됩니다 · 이름·전화번호는 보내지 않아요</p>'
      );
      var inp = document.getElementById('spPhoto');
      /* 고치기 시작하면 지난 안내는 바로 지운다 (화면을 다시 그리지 않아 커서가 튀지 않게) */
      ['spTitle', 'spBody'].forEach(function (id) {
        var f = document.getElementById(id);
        if (!f || f.dataset.cleared) return;
        f.dataset.cleared = '1';
        f.addEventListener('input', function () {
          self.err = '';
          var fe = document.querySelector('#sheet .field-err');
          if (fe) fe.remove();
        });
      });
      if (inp && !inp.dataset.wired) {
        inp.dataset.wired = '1';
        inp.addEventListener('change', function () {
          var f = inp.files && inp.files[0];
          if (!f) return;
          if (f.type && !/^image\//.test(f.type)) { toast('사진 파일만 붙일 수 있어요'); return; }
          if (f.size > 25 * 1024 * 1024) { toast('사진이 너무 커요 · 25MB 이하로 골라 주세요'); return; }
          self.grab();
          self.err = '';
          toast('사진을 줄이는 중…');
          self.compress(f, function (du) {
            if (!du) {
              var heic = /heic|heif/i.test(f.type || '') || /\.hei[cf]$/i.test(f.name || '');
              toast(heic ? '이 브라우저가 HEIC 사진을 못 읽어요 · JPEG로 골라 주세요'
                : '사진을 읽지 못했어요 · 다른 사진으로 해보세요', false, 'error');
              return;
            }
            self.photos = self.photos.concat([du]).slice(0, 2);
            self.render();
          });
        });
      }
    },

    send: async function () {
      if (this.busy) return;
      this.grab();
      var title = String(this._title || '').trim();
      var body = String(this._body || '').trim();
      this.err = '';
      if (title.length < 2) { this.err = '제목을 2자 이상 적어 주세요'; this.render(); return; }
      if (body.length < 5) { this.err = '내용을 5자 이상 적어 주세요'; this.render(); return; }
      if (!(window.crypto && crypto.subtle)) { toast('이 브라우저에서는 문의를 보낼 수 없어요'); return; }
      this.busy = true;
      this.render();
      var h = '';
      try { h = await this.hash(); } catch (e) { h = ''; }
      if (!h) {
        this.busy = false;
        this.err = '문의를 못 보냈어요 · 잠시 뒤 다시 해 주세요';
        this.render();
        return;
      }
      var res = await rpc('support_submit', {
        p_app: 'jaksim', p_room: this.base(), p_lookup_hash: h,
        p_category: this.cat, p_title: title.slice(0, 80), p_body: body.slice(0, 2000),
        p_photos: this.photos, p_meta: this.metaObj()
      });
      this.busy = false;
      if (res && res.ok === true) {
        this.no = String(res.no || '');
        this._title = ''; this._body = ''; this.photos = []; this.items = null;
        track('support_send');
        this.view = 'done';
        this.render();
        return;
      }
      var e = (res && res.err) || '';
      this.err = e === 'nofunc' ? '문의 서버 준비 중이에요 · 잠시 뒤 다시 해 주세요'
        : e === 'slow_down' ? '문의가 너무 잦았어요 · 1시간 뒤에 다시 보내 주세요'
        : e === 'photos' ? '사진이 너무 커요 · 사진을 빼거나 한 장만 붙여 주세요'
        : e === 'title' ? '제목을 2~80자로 적어 주세요'
        : e === 'body' ? '내용을 5~2,000자로 적어 주세요'
        : '보내지 못했어요 · 연결을 확인하고 다시 시도해 주세요';
      this.render();
    },

    doneSheet: function () {
      openSheet(
        '<div class="sheet-head"><h3><span aria-hidden="true">🛠️</span> 문의를 보냈어요</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
        '<div class="sp-done">' + ic('check', 26) + '</div>' +
        '<p class="slead">답변은 <b>내 문의 내역</b>에 남겨 드릴게요.</p>' +
        (this.no ? '<div class="code-box" aria-label="접수번호">' + esc(this.no) + '</div>' : '') +
        '<button class="cta" data-act="sp-list">' + ic('list', 16) + ' 내 문의 내역 보기</button>' +
        '<button class="gbtn" data-act="support">새 문의 보내기</button>' +
        '<p class="fineprint">사진과 문의 내역은 30일 뒤 자동으로 지워져요.</p>'
      );
    },

    listSheet: async function () {
      this.view = 'list';
      openSheet(
        '<div class="sheet-head"><h3>내 문의 내역</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
        '<p class="slead">이 기기에서 보낸 문의만 보여요. 30일이 지난 문의는 자동으로 지워집니다.</p>' +
        '<p class="hint" id="spListWait">불러오는 중…</p>'
      );
      var h = '';
      try { h = await this.hash(); } catch (e) { h = ''; }
      var res = h ? await rpc('support_my_list', { p_app: 'jaksim', p_lookup_hash: h }) : null;
      if (!document.getElementById('spListWait')) return;   /* 기다리는 동안 닫거나 다른 화면으로 갔으면 그대로 둔다 */
      if (!res || res.ok !== true) {
        var e = (res && res.err) || '';
        openSheet(
          '<div class="sheet-head"><h3>내 문의 내역</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
          '<p class="slead">' + (e === 'nofunc' ? '문의 서버가 아직 준비 중이에요 · 잠시 뒤 다시 열어 주세요'
            : e === 'slow_down' ? '잠시 뒤에 다시 불러와 주세요'
            : '내역을 불러오지 못했어요 · 연결을 확인해 주세요') + '</p>' +
          '<button class="gbtn" data-act="support">문의 화면으로</button>'
        );
        return;
      }
      this.items = Array.isArray(res.list) ? res.list : [];
      var rows = this.items.map(function (t) {
        var ans = t.status === 'answered' && t.answer;
        return '<button class="sp-item" data-act="sp-item" data-no="' + esc(t.no) + '">' +
          '<span class="sp-item-top"><b>' + esc(t.title) + '</b>' +
          '<span class="sp-badge' + (ans ? ' on' : '') + '">' + (ans ? '답변 완료' : '접수됨') + '</span></span>' +
          '<span class="sp-item-sub">' + esc(t.no) + ' · ' + fmtMD(dateKey(new Date(Number(t.at) || Date.now()))) +
          (Number(t.photos) ? ' · 사진 ' + Number(t.photos) + '장' : '') + '</span>' +
          (ans ? '<span class="sp-item-ans">' + esc(String(t.answer).slice(0, 60)) + '</span>' : '') +
          '</button>';
      }).join('');
      openSheet(
        '<div class="sheet-head"><h3>내 문의 내역</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
        '<p class="slead">이 기기에서 보낸 문의만 보여요. 30일이 지난 문의는 자동으로 지워집니다.</p>' +
        (this.items.length ? '<div class="sp-list">' + rows + '</div>'
          : '<p class="soft-note">' + ic('list', 14) + ' 아직 보낸 문의가 없어요</p>') +
        '<button class="cta" data-act="support">' + ic('pen', 16) + ' 새 문의 보내기</button>' +
        '<button class="gbtn" data-act="close">닫기</button>'
      );
    },

    itemSheet: async function (no) {
      no = String(no || '').trim();
      if (!/^(JS|AN)-[A-Z0-9]{8}$/.test(no)) { this.view = 'list'; this.listSheet(); return; }
      this.view = 'item'; this.no = no;
      openSheet(
        '<div class="sheet-head"><h3>' + esc(no) + '</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
        '<p class="hint" id="spItemWait">불러오는 중…</p>'
      );
      var h = '';
      try { h = await this.hash(); } catch (e) { h = ''; }
      var res = h ? await rpc('support_ticket_get', { p_app: 'jaksim', p_lookup_hash: h, p_no: no }) : null;
      if (!document.getElementById('spItemWait')) return;   /* 기다리는 동안 닫았으면 다시 띄우지 않는다 */
      var t = res && res.ok === true ? res.ticket : null;
      if (!t) {
        openSheet(
          '<div class="sheet-head"><h3>' + esc(no) + '</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
          '<p class="slead">' + ((res && res.err === 'not_found') ? '이 문의를 찾을 수 없어요 · 30일이 지났거나 다른 기기에서 보낸 문의예요'
            : '문의를 불러오지 못했어요 · 연결을 확인해 주세요') + '</p>' +
          '<button class="gbtn" data-act="sp-list">내 문의 내역</button>'
        );
        return;
      }
      var cat = (this.CATS.filter(function (c) { return c[0] === t.cat; })[0] || ['other', '기타'])[1];
      var photos = (Array.isArray(t.photos) ? t.photos : []).map(function (p, i) {
        return '<img class="sp-full" src="' + safeImg(p) + '" alt="보낸 사진 ' + (i + 1) + '">';
      }).join('');
      openSheet(
        '<div class="sheet-head"><h3>' + esc(no) + '</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
        '<div class="sp-item-top"><b>' + esc(t.title) + '</b>' +
          '<span class="sp-badge' + (t.status === 'answered' ? ' on' : '') + '">' + (t.status === 'answered' ? '답변 완료' : '접수됨') + '</span></div>' +
        '<p class="sp-item-sub">' + esc(cat) + ' · ' + fmtMD(dateKey(new Date(Number(t.at) || Date.now()))) + '</p>' +
        '<div class="sp-body-view">' + esc(t.body) + '</div>' +
        (photos ? '<div class="sp-full-wrap">' + photos + '</div>' : '') +
        (t.answer ? '<div class="sp-answer"><b>' + ic('check', 13) + ' 운영자 답변</b><p>' + esc(t.answer) + '</p></div>'
          : '<p class="soft-note">' + ic('help', 14) + ' 아직 답변 전이에요</p>') +
        '<button class="gbtn" data-act="sp-list">내 문의 내역</button>' +
        '<p class="fineprint">이 문의와 사진은 ' + (t.expAt ? fmtMD(dateKey(new Date(Number(t.expAt)))) : '30일 뒤') + '에 자동으로 지워져요.</p>'
      );
    }
  };

  function installGuideSheet() {
    openSheet(
      '<div class="sheet-head"><h3>홈 화면에 추가 · 1분</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<p class="slead">홈 화면에 두면 앱처럼 바로 열려요.</p>' +
      '<div class="help-steps">' +
        '<div class="hs-row"><span class="hs-ico">' + ic('home', 16) + '</span><div><b>Android · 크롬</b><em>오른쪽 위 ⋮ → ‘앱 설치’ 또는 ‘홈 화면에 추가’</em></div></div>' +
        '<div class="hs-row"><span class="hs-ico">' + ic('share', 16) + '</span><div><b>iPhone · 사파리</b><em>아래 공유 버튼 → ‘홈 화면에 추가’</em></div></div>' +
        '<div class="hs-row"><span class="hs-ico">' + ic('link', 16) + '</span><div><b>카카오톡 안에서 열렸다면</b><em>⋯ → ‘다른 브라우저로 열기’ 후 추가해 주세요</em></div></div>' +
      '</div>' +
      (App.installEvent ? '<button class="cta" data-act="install">지금 추가하기</button>' : '<p class="fineprint">위 순서대로 추가해 주세요</p>') +
      '<button class="gbtn" data-act="close">닫기</button>'
    );
  }

  /* 내(이 기기 역할)의 링크 — 카톡 ‘나에게 보내기’로 보관 */
  function myLinkSheet() {
    var rs = roomState(); if (!rs) return;
    var own = ownRole(App.room) || App.role;
    var link = inviteLink(App.room, own, App.theme);
    App.myLink = link;
    openSheet(
      '<div class="sheet-head"><h3>내 화면 링크</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<p class="slead">카톡 ‘나에게 보내기’로 보내 두면 언제든 이 화면으로 돌아올 수 있어요.</p>' +
      (App.role === 'challenger' ? '' : '<div class="link-box">' + esc(link) + '</div>') +
      '<button class="cta" data-act="my-link-share">' + ic('share', 16) + ' 카톡 · 문자로 보내기</button>' +
      '<button class="gbtn" data-act="my-link-copy">링크 복사</button>' +
      '<button class="gbtn" data-act="install-guide">' + ic('plus', 15) + ' 홈 화면에 추가하는 법</button>' +
      '<p class="fineprint">이 링크는 나만 가져요 · 친구에게 보내지 마세요</p>'
    );
  }

  /* ---------------- 보관용 내보내기 (v2.5) ---------------- */
  function exportData() {
    var rs = roomState(); if (!rs) return null;
    var cfg = rs.cfg;
    return {
      app: '작심삼공일', version: '3.2', exportedAt: new Date().toISOString(),
      room: App.room, round: rs.round, theme: App.theme,
      contract: {
        goal: cfg.goal, perDay: cfg.perDay, passDays: cfg.passDays, verify: cfg.verify,
        bonus: cfg.bonus || '', start: rs.start, end: rs.end, names: cfg.names || {},
        creator: cfg.creator || '', round: rs.round, prevRounds: rs.prevRounds || []
      },
      summary: {
        done: rs.done, skipped: rs.skipped, missed: rs.missed, saved: rs.saved, total: rs.total,
        success: rs.success, maxPossible: rs.maxPossible, streak: rs.bestStreak,
        cheers: rs.cheerCount, stickers: rs.stickerCount,
        /* V32-183 : 사진 원본은 파일에 빠지므로 몇 장이 있었는지 숫자로 남긴다 */
        photos: rs.days.filter(function (d) { return !!(d.rec && d.rec.check && d.rec.check.hasPhoto); }).length
      },
      days: ((App.st && App.st.rec) ? Object.keys(App.st.rec).sort() : []).map(function (date) {
        var r = App.st.rec[date];
        var idx = -1;
        for (var di = 0; di < rs.days.length; di++) if (rs.days[di].date === date) { idx = di; break; }
        var day = idx >= 0 ? idx + 1 : diffDays(rs.start, date) + 1;
        var ch = (rs.cheers && rs.cheers[date]) || null;
        return { date: date, day: day, check: !!(r && r.check), skip: !!(r && r.skip),
          memo: (r && r.check && r.check.memo) || '', photo: !!(r && r.check && r.check.hasPhoto),
          photoSource: (r && r.check && r.check.src) || '', at: (r && r.check && r.check.t) || null,
          cheer: ch ? { sticker: ch.st || '', note: ch.note || '', at: ch.t || null } : null };
      }),
      cheers: rs.cheers || {},
      reward: rs.reward || null,
      received: rs.received || null,
      consent: rs.consent || null,
      /* v3.0 : 쉼표·인증 요청·신고·학원 반 정보도 파일에 담는다 */
      pauses: (rs.pauseAccepted ? (App.st && App.st.pauses || []).filter(function (p) { return p.dec && p.dec.kind === 'ok'; }).map(function (p) { return { from: p.from, days: p.days, at: p.t }; }) : []),
      pings: (rs.pings || []).map(function (p) { return { from: p.from, note: p.note, at: p.t }; }),
      reports: (rs.reports || []).map(function (r) { return { date: r.date, reason: r.reason, at: r.t, by: r.by }; }),
      classInfo: (rs.cfg.className ? { name: rs.cfg.className, teacher: rs.cfg.classTeacher || '' } : null),
      amendments: (rs.amend && rs.amend.list ? rs.amend.list.map(function (a) {
        return { at: a.t, by: a.by, goal: a.v && a.v.goal, perDay: a.v && a.v.perDay, passDays: a.v && a.v.passDays,
          bonus: a.v && a.v.bonus, note: a.v && a.v.note, decision: a.dec ? a.dec.kind : 'pending', decidedAt: a.dec ? a.dec.t : null };
      }) : []),
      amendmentCount: (rs.amend && rs.amend.accepted) || 0,
      reminder: (function () { var v = Remind.get(App.room); return v ? { on: !!v.on, time: v.time, role: v.role } : null; })(),
      signed: { challenger: !!(rs.signs && rs.signs.challenger), sponsor: !!(rs.signs && rs.signs.sponsor) },
      notice: '사진 원본은 파일에 들어가지 않습니다. 작심삼공일은 금액을 보관·송금하지 않습니다.'
    };
  }

  function exportJSON() {
    var data = exportData(); if (!data) return;
    try {
      var blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = '작심삼공일_' + fileNameSafe(data.contract.goal) + '_' + App.todayKey + '.json';
      document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 2000);
      toast('기록을 파일로 저장했어요', true);
    } catch (e) { toast('파일 저장이 안 돼요 · 요약 복사를 써 주세요'); }
  }

  /* v2.8 : 엑셀·스프레드시트에서 바로 열리는 CSV (UTF-8 BOM) */
  function exportCSV() {
    var rs = roomState(); if (!rs) return;
    var cfg = rs.cfg;
    var q = function (v) {
      var t = String(v == null ? '' : v).replace(/\r?\n/g, ' ');
      /* V32-029 : 엑셀 수식으로 실행되지 않게 =,+,-,@ 로 시작하면 앞에 ' */
      if (/^[=+\-@\t]/.test(t)) t = "'" + t;
      return '"' + t.replace(/"/g, '""') + '"';
    };
    var rows = [['일차', '날짜', '상태', '메모', '사진', '사진 출처', '인증 시각', '칭찬 스티커', '칭찬 한마디', '금액(원)']];
    rs.days.forEach(function (d) {
      if (!(d.rec && (d.rec.check || d.rec.skip))) return;
      var ch = d.rec.check, cg = rs.cheers[d.date] || null;
      var st = cg && cg.st ? (stickerOf(cg.st) ? stickerOf(cg.st).label : cg.st) : '';
      var at = ch && ch.t ? new Date(ch.t) : null;
      rows.push([d.i, d.date, ch ? '인증' : '건너뜀', ch ? (ch.memo || '') : '쉬어간 날',
        ch && ch.hasPhoto ? '있음' : '', ch ? (ch.src === 'album' ? '앨범' : ch.src === 'camera' ? '카메라' : '') : '',
        at ? pad(at.getHours()) + ':' + pad(at.getMinutes()) : '', st, cg ? (cg.note || '') : '', ch ? cfg.perDay : 0]);
    });
    rows.push([]);
    rows.push(['합계', '', rs.done + '일 인증 (' + rs.skipped + '일 건너뜀)', '', '', '', '', '', '', rs.saved]);
    rows.push(['계약', cfg.goal, '성공 기준 ' + cfg.passDays + '일', '기간 ' + rs.start + ' ~ ' + rs.end]);
    var csv = '\ufeff' + rows.map(function (r) { return r.map(q).join(','); }).join('\r\n');
    try {
      var blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      var url = URL.createObjectURL(blob), a = document.createElement('a');
      a.href = url; a.download = '작심삼공일_기록_' + fileNameSafe(cfg.goal) + '_' + App.todayKey + '.csv';
      document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 2000);
      toast('CSV 파일을 저장했어요', true);
      track('export_csv');
    } catch (e) { toast('이 브라우저에서는 파일 저장이 안 돼요', false, 'error'); }
  }

  /* v2.8 : 계약서를 인쇄하거나 PDF로 저장 — 화면의 계약서 카드만 인쇄한다 */
  function printContract() {
    var card = document.querySelector('.contract-card');
    if (!card) { toast('계약서 화면에서 다시 눌러 주세요', false, 'error'); return; }
    var old = document.getElementById('printArea');
    if (old) old.remove();
    var area = document.createElement('div');
    area.id = 'printArea';
    var clone = card.cloneNode(true);
    clone.querySelectorAll('img').forEach(function (im) { if (!im.getAttribute('alt')) im.setAttribute('alt', '서명'); });
    area.appendChild(clone);
    document.body.appendChild(area);
    document.body.classList.add('printing');
    var done = function () {
      document.body.classList.remove('printing');
      var a = document.getElementById('printArea'); if (a) a.remove();
      window.removeEventListener('afterprint', done);
    };
    window.addEventListener('afterprint', done);
    track('print_contract');
    setTimeout(function () { try { window.print(); } catch (e) { toast('이 브라우저에서는 인쇄를 열 수 없어요', false, 'error'); done(); } }, 120);
  }

  function fileNameSafe(t) { return String(t || '계약').normalize('NFC').replace(/[^\w가-힣]/g, '').slice(0, 20) || '계약'; }

  function exportText() {
    var rs = roomState(); if (!rs) return;
    var cfg = rs.cfg, d = exportData();
    var lines = [
      '작심삼공일 · 30일 계약 기록',
      '약속: ' + cfg.goal,
      '도전자 ' + nameOf('challenger') + ' · 응원자 ' + nameOf('sponsor'),
      '기간: ' + fmtDot(rs.start) + ' — ' + fmtDot(rs.end) + ' (30일)' + (rs.round > 1 ? ' · ' + rs.round + '회차' : ''),
      '인증 ' + rs.paidDays + '일 · 건너뜀 ' + rs.skipped + '일 · ' + (isTicket(rs) ? '보상 「' + ticketOf(cfg) + '」 ' + rs.done + '/' + cfg.passDays : '정산 ' + won(rs.saved) + '원') + ' (성공 기준 ' + cfg.passDays + '일)',
      ''
    ];
    (d.days || []).forEach(function (x) {
      if (!x.check && !x.skip) return;
      lines.push(fmtDot(x.date) + '  ' + (x.check ? '인증 ' + stepText(rs, true) : '건너뜀') + (x.memo ? '  “' + x.memo + '”' : ''));
    });
    var text = lines.join('\n');
    try {
      copyText(text, '요약을 복사했어요');
    } catch (e) { toast('복사하지 못했어요'); }
  }

  /* ---------------- 축하 confetti (v2.5) ---------------- */
  function confetti(n) {
    try {
      if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    } catch (e) {}
    var layer = document.createElement('div');
    layer.className = 'confetti-layer';
    layer.setAttribute('aria-hidden', 'true');
    var colors = ['#C8FF00', '#3182F6', '#FFFFFF', '#FF7A59', '#9EC900'];
    var count = n || 26;
    /* V32-172 : 메모리가 적은 기기(2~3GB)에서는 조각 수를 줄인다 */
    try { if (navigator.deviceMemory && navigator.deviceMemory <= 4) count = Math.min(count, 12); } catch (e) {}
    for (var i = 0; i < count; i++) {
      var p = document.createElement('i');
      p.className = 'cf';
      p.style.left = (6 + Math.random() * 88) + '%';
      p.style.background = colors[i % colors.length];
      p.style.animationDelay = (Math.random() * 0.18).toFixed(2) + 's';
      p.style.animationDuration = (0.9 + Math.random() * 0.5).toFixed(2) + 's';
      p.style.setProperty('--dx', (Math.random() * 60 - 30).toFixed(0) + 'px');
      p.style.width = (5 + Math.random() * 5).toFixed(1) + 'px';
      p.style.height = (8 + Math.random() * 8).toFixed(1) + 'px';
      layer.appendChild(p);
    }
    document.body.appendChild(layer);
    setTimeout(function () { try { layer.remove(); } catch (e) {} }, 1700);
  }

  /* ---------------- 중간 자랑 카드 · 영수증 PNG (v2.5 · v3.8.2 J1) ---------------- */
  /* v3.9c 킥3 : 이번 주 우리 집 1장 — 단톡방에 올릴 주간 카드 (이번 주 n/7 · 연속 · 사진 1장 · QR ?ref=week).
     makeProgressCard 의 그리기 부품(배경·글자·사진·QR 띠)을 그대로 쓴다 */
  async function makeWeekCard(share) {
    var rs = roomState(); if (!rs) return;
    var cfg = rs.cfg;
    toast('이번 주 카드를 그리는 중…');
    try { await document.fonts.ready; } catch (e) {}
    try { await qrReady('week'); } catch (e) {}
    var imgs = await collectPhotos(rs);
    var W = 1080, H = 1350;
    var c = document.createElement('canvas'); c.width = W; c.height = H;
    var x = c.getContext('2d');
    var R = isR();
    var ink = R ? '#15120E' : '#F5F7FA', sub = R ? '#7A7164' : '#8A94A6', accent = R ? '#B5342A' : '#C8FF00';
    if (R) { x.fillStyle = '#E7E1D4'; x.fillRect(0, 0, W, H); x.fillStyle = '#FBF8F0'; x.fillRect(54, 48, W - 108, H - 96); }
    else {
      x.fillStyle = '#07080B'; x.fillRect(0, 0, W, H);
      var g = x.createRadialGradient(900, 90, 20, 900, 90, 640);
      g.addColorStop(0, 'rgba(49,130,246,0.32)'); g.addColorStop(1, 'rgba(49,130,246,0)');
      x.fillStyle = g; x.fillRect(0, 0, W, H);
    }
    spaced(x, R ? 'THIS WEEK' : '이번 주 우리 집', W / 2, 140, R ? 10 : 12, '800 30px ' + (R ? MONO : FONT), accent);
    x.textAlign = 'center';
    x.fillStyle = ink; x.font = '900 52px ' + FONT;
    var lines = wrapLines(x, cfg.goal, 860);
    lines.slice(0, 2).forEach(function (l, i) { x.fillText(l, W / 2, 226 + i * 62); });
    var ty = 226 + (Math.min(2, lines.length) - 1) * 62;
    x.fillStyle = sub; x.font = '700 28px ' + FONT;
    x.fillText(nameOf2(cfg, 'challenger') + '의 30일 약속 · ' + rs.dLabel, W / 2, ty + 58);

    /* 이번 주 7칸 */
    var week = [];
    for (var i = 6; i >= 0; i--) {
      var k = addDays(rs.today, -i), d = null;
      for (var j = 0; j < rs.days.length; j++) if (rs.days[j].date === k) { d = rs.days[j]; break; }
      week.push({ date: k, d: d });
    }
    var cell = 120, gap = 14, gx = (W - (7 * cell + 6 * gap)) / 2, gy = ty + 110;
    var photoDay = null;
    week.forEach(function (w, n) {
      var X = gx + n * (cell + gap), d = w.d;
      var ok = d && d.rec && d.rec.check, sk = d && d.rec && d.rec.skip;
      if (ok && imgs[d.date]) photoDay = d;
      x.save(); roundRect(x, X, gy, cell, cell, R ? 6 : 18); x.clip();
      x.fillStyle = ok ? (R ? '#EDE6D7' : '#242B14') : (R ? '#F3EEE2' : '#12151B'); x.fillRect(X, gy, cell, cell);
      x.restore();
      x.fillStyle = ok ? accent : sub; x.font = '900 44px ' + FONT;
      x.fillText(ok ? (d.rec.check.n === 2 ? '2' : '✓') : sk ? '–' : !d ? '·' : (w.date < rs.today ? '✕' : '·'), X + cell / 2, gy + 70);
      x.fillStyle = sub; x.font = '700 22px ' + FONT;
      x.fillText(DOW[parseKey(w.date).getDay()], X + cell / 2, gy + cell + 34);
    });

    /* 큰 숫자 3개 */
    var sy = gy + cell + 130;
    [[rs.weekDone + '/' + (rs.weekTotal || 7), '이번 주 인증'], [rs.streak + '일', '지금 연속'], [rs.done + '/' + cfg.passDays, '30일 중 채운 날']].forEach(function (s2, n) {
      var cx = [W * 0.2, W * 0.5, W * 0.8][n];
      x.fillStyle = n === 0 ? accent : ink; x.font = '900 56px ' + FONT; x.fillText(s2[0], cx, sy);
      x.fillStyle = sub; x.font = '700 24px ' + FONT; x.fillText(s2[1], cx, sy + 40);
    });

    /* 이번 주 사진 1장 (가장 최근) — 없으면 응원 문구 */
    var py = sy + 86, ph = H - 230 - py;
    if (photoDay) {
      x.save(); roundRect(x, 120, py, W - 240, ph, R ? 6 : 24); x.clip();
      drawCover(x, imgs[photoDay.date], 120, py, W - 240, ph);
      /* 밝은 사진에서도 날짜·물건 글자가 읽히게 아래쪽만 어둡게 */
      var gr = x.createLinearGradient(0, py + ph - 110, 0, py + ph);
      gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,0.6)');
      x.fillStyle = gr; x.fillRect(120, py + ph - 110, W - 240, 110);
      x.restore();
      x.textAlign = 'left'; x.fillStyle = '#FFFFFF'; x.font = '800 24px ' + FONT;
      x.fillText(fmtMD(photoDay.date) + (photoDay.rec.check.item ? ' · 오늘의 물건 ' + photoDay.rec.check.item : ''), 144, py + ph - 24);
      x.textAlign = 'center';
    } else {
      x.fillStyle = sub; x.font = '700 30px ' + FONT;
      x.fillText(clipText(x, summaryLine(rs), 860), W / 2, py + ph / 2);
    }
    drawProofFooter(x, { W: W, y: H - 186, qr: 120, dark: !R, ref: 'week', note: '우리 집도 30일 계약서 · ' + PROOF_NOTE });
    var fname = '작심삼공일_이번주_' + fileNameSafe(cfg.goal) + '_' + App.todayKey + '.png';
    track('week_card');
    if (share) shareCanvas(c, fname);
    else downloadCanvas(c, fname);
  }

  async function makeProgressCard(share, ref) {
    var rs = roomState(); if (!rs) return;
    var cfg = rs.cfg;
    var kind = ref === 'receipt' ? 'receipt' : 'brag';   /* v3.8.2 J1 : 자랑 카드와 영수증 QR을 나눔 */
    toast('자랑 카드를 그리는 중…');
    try { await document.fonts.ready; } catch (e) {}
    try { await qrReady(kind); } catch (e) {}
    var imgs = await collectPhotos(rs);
    var W = 1080, H = 1350;
    var c = document.createElement('canvas'); c.width = W; c.height = H;
    var x = c.getContext('2d');
    var R = isR();
    var ink = R ? '#15120E' : '#F5F7FA';
    var sub = R ? '#7A7164' : '#8A94A6';
    var accent = R ? '#B5342A' : '#C8FF00';

    if (R) {
      x.fillStyle = '#E7E1D4'; x.fillRect(0, 0, W, H);
      x.fillStyle = '#FBF8F0'; x.fillRect(54, 48, W - 108, H - 96);
      x.fillStyle = '#FBF8F0';
      for (var sx = 54; sx < W - 54; sx += 30) {
        x.beginPath(); x.moveTo(sx, 48); x.lineTo(sx + 15, 22); x.lineTo(sx + 30, 48); x.fill();
        x.beginPath(); x.moveTo(sx, H - 48); x.lineTo(sx + 15, H - 22); x.lineTo(sx + 30, H - 48); x.fill();
      }
    } else {
      x.fillStyle = '#07080B'; x.fillRect(0, 0, W, H);
      var g = x.createRadialGradient(900, 90, 20, 900, 90, 640);
      g.addColorStop(0, 'rgba(49,130,246,0.32)'); g.addColorStop(1, 'rgba(49,130,246,0)');
      x.fillStyle = g; x.fillRect(0, 0, W, H);
      var g2 = x.createRadialGradient(120, H - 80, 20, 120, H - 80, 560);
      g2.addColorStop(0, 'rgba(200,255,0,0.14)'); g2.addColorStop(1, 'rgba(200,255,0,0)');
      x.fillStyle = g2; x.fillRect(0, 0, W, H);
    }

    spaced(x, R ? 'JAKSIM 301' : '작심삼공일', W / 2, 148, R ? 10 : 12, '800 30px ' + (R ? MONO : FONT), accent);
    x.textAlign = 'center';
    x.fillStyle = sub; x.font = '700 24px ' + MONO;
    x.fillText('30-DAY CONTRACT · ' + (rs.round > 1 ? rs.round + 'ROUND' : 'IN PROGRESS'), W / 2, 186);

    x.fillStyle = ink; x.font = '900 54px ' + FONT;
    var lines = wrapLines(x, cfg.goal, 860);
    lines.slice(0, 2).forEach(function (l, i) { x.fillText(l, W / 2, 272 + i * 66); });
    var ty = 272 + (Math.min(2, lines.length) - 1) * 66;

    x.fillStyle = sub; x.font = '700 30px ' + FONT;
    x.fillText(nameOf2(cfg, 'challenger') + '의 ' + (rs.done >= 1 ? '30일 중 ' + Math.min(30, rs.elapsed + 1) + '일째' : '시작하는 날'), W / 2, ty + 74);

    /* 큰 숫자 */
    var stats = [[rs.done + '일', '채운 날'], isTicket(rs) ? [goalPct(rs.done, cfg.passDays) + '%', '보상 완성'] : [won(rs.saved) + '원', '쌓인 금액'], [cfg.passDays + '일', '성공 기준']];
    var sy = ty + 176;
    stats.forEach(function (s, i) {
      var cx = [W * 0.22, W * 0.5, W * 0.78][i];
      x.fillStyle = i === 1 ? accent : ink; x.font = '900 54px ' + FONT;
      x.fillText(s[0], cx, sy);
      x.fillStyle = sub; x.font = '700 26px ' + FONT;
      x.fillText(s[1], cx, sy + 40);
    });

    /* 30칸 (10×3) */
    var cols = 10, cell = 88, gap = 8;
    var gx = (W - (cols * cell + (cols - 1) * gap)) / 2;
    var gy = sy + 82;
    for (var k = 0; k < 30; k++) {
      var dd = rs.days[k];
      var X = gx + (k % cols) * (cell + gap), Y = gy + Math.floor(k / cols) * (cell + gap);
      var done = dd.rec && dd.rec.check;
      x.save();
      roundRect(x, X, Y, cell, cell, R ? 6 : 14); x.clip();
      if (done && imgs[dd.date]) drawCover(x, imgs[dd.date], X, Y, cell, cell);
      else if (done) { x.fillStyle = R ? '#EDE6D7' : '#242B14'; x.fillRect(X, Y, cell, cell); x.fillStyle = accent; x.font = '900 30px ' + FONT; x.fillText('✓', X + cell / 2, Y + cell / 2 + 10); }
      else { x.fillStyle = R ? '#F3EEE2' : '#12151B'; x.fillRect(X, Y, cell, cell); x.fillStyle = sub; x.font = '700 24px ' + MONO; x.fillText(pad(dd.i), X + cell / 2, Y + cell / 2 + 8); }
      x.restore();
      if (dd.date === rs.today) { x.strokeStyle = accent; x.lineWidth = 3; roundRect(x, X + 1.5, Y + 1.5, cell - 3, cell - 3, R ? 5 : 12); x.stroke(); }
    }
    var gyEnd = gy + 3 * (cell + gap) - gap;

    /* 마일스톤 */
    var msY = gyEnd + 62;
    x.textAlign = 'left'; x.fillStyle = sub; x.font = '700 22px ' + MONO;
    x.fillText('MILESTONES', 76, msY - 22);
    rs.badges.forEach(function (b, i) {
      var bx = 76 + i * 190;
      x.beginPath(); x.arc(bx + 26, msY + 22, 22, 0, Math.PI * 2);
      x.fillStyle = b.got ? accent : (R ? '#E4DCCA' : '#1B1F27'); x.fill();
      x.textAlign = 'center'; x.fillStyle = b.got ? (R ? '#FBF8F0' : '#0A0B0E') : sub; x.font = '800 20px ' + MONO;
      x.fillText(b.got ? '✓' : String(b.d), bx + 26, msY + 29);
      x.textAlign = 'left'; x.fillStyle = b.got ? ink : sub; x.font = '700 25px ' + FONT;
      x.fillText(b.label, bx + 58, msY + 20);
      x.fillStyle = sub; x.font = '600 20px ' + FONT;
      x.fillText(b.got ? '달성' : '예정', bx + 58, msY + 46);
    });

    x.textAlign = 'center';
    x.fillStyle = sub; x.font = '600 26px ' + FONT;
    x.fillText(clipText(x, summaryLine(rs), 900), W / 2, msY + 110);
    drawProofFooter(x, { W: W, y: H - 186, qr: 120, dark: !R, ref: kind, note: '받은 사람도 30일 계약서를 쓸 수 있어요' });

    var fname = '작심삼공일_자랑_' + fileNameSafe(cfg.goal) + '_' + rs.done + '일_' + App.todayKey + '.png';
    track('share');
    if (share) shareCanvas(c, fname);
    else downloadCanvas(c, fname);
  }

  /* ---------------- 성공 기준 통과 축하 (하루 1번) ---------------- */
  function celebrate(rs) {
    var key = 'jaksim301:cele:' + App.room + ':' + rs.done;
    try { if (localStorage.getItem(key)) return; localStorage.setItem(key, '1'); } catch (e) {}
    var perfect = rs.done >= 30;
    openSheet(
      '<div class="celebrate">' +
        '<div class="cb-seal">' + (perfect ? '30' : '✓') + '</div>' +
        '<h3>' + (perfect ? '30칸을 모두 채웠어요' : '성공 기준을 넘었어요') + '</h3>' +
        '<p>' + rs.done + '일 인증 · ' + (isTicket(rs) ? '「' + esc(ticketOf(rs.cfg)) + '」 열림' : won(rs.saved) + '원') + '<br>' + (perfect ? '한 칸도 안 남기고 채운 30일이에요.' : (isTicket(rs) ? rs.cfg.passDays + '일 목표를 넘었어요. 이제 보상을 받아요!' : rs.cfg.passDays + '일 목표를 넘었어요. 이제 완주 도장' + (rs.cfg.bonus ? '과 완주 보너스' : '') + '를 챙겨요!')) + '</p>' +
        '<button class="cta" data-act="cert">증명서 만들기</button>' +
        '<button class="gbtn" data-act="share-invite">' + esc(nameOf('sponsor')) + '에게 보여주기</button>' +
        '<button class="gbtn" data-act="close">나중에</button>' +
      '</div>'
    );
  }

  /* ---------------- 상태 띠 ---------------- */
  function failBar() {
    if (!App.syncError) return '';
    var msg = App.syncError === 'role'
      ? '서버가 이 기록을 받지 않았어요 · 권한을 확인해 주세요'
      : App.syncError === 'dropped'
        ? '일부 기록이 서버에 안 갔어요'
        : App.syncError === 'photo'
          ? '사진은 연결되면 다시 보낼게요'
          : '서버에 저장하지 못했어요 · 지금은 이 기기에만 있어요';
    var btn = (App.syncError === 'dropped' || App.syncError === 'photo') ? '<button data-act="dismiss-fail">닫기</button>' : '<button data-act="retry-sync">다시</button>';
    return '<div class="fail-bar" role="alert"><span>' + ic('shield', 14) + ' ' + msg + '</span>' + btn + '</div>';
  }
  /* v3.9.3 (킬러 테스트 P0-1) : 카톡 인앱은 얇은 줄 대신 첫 화면을 덮는 카드를 먼저 띄운다.
     카톡 안에서는 기록·사진이 카톡 브라우저에만 남고 알림도 안 와서, 인증은 브라우저로 연 뒤에만 받는다.
     '둘러보기만'을 고르면 이번 세션 동안 카드를 접고 얇은 줄만 남긴다 (인증 버튼은 계속 잠김) */
  function kakaoLocked() { return !!App.kakao && App.room !== 'demo301'; }
  function kakaoStayed() { try { return sessionStorage.getItem('jaksim301:kakao-stay') === '1'; } catch (e) { return !!App.kakaoStay; } }
  function kakaoBar() {
    if (!App.kakao) return '';
    var ios = /iPhone|iPad|iPod/.test(navigator.userAgent || '');
    if (!kakaoStayed()) {
      return '<div class="kakao-gate" role="dialog" aria-modal="true" aria-labelledby="kgT">' +
        '<div class="kg-card">' +
          '<span class="kg-ico">' + ic('link', 22) + '</span>' +
          '<h2 id="kgT">브라우저로 열어 주세요</h2>' +
          '<p>지금은 카카오톡 안에서 열린 화면이에요. 여기서 인증하면 기록·사진이 카톡 안에만 남고 알림도 오지 않아요.</p>' +
          '<p class="kg-easy">열고 나서 3번만 누르면 끝나요.</p>' +
          '<button class="cta" data-act="open-external">' + ic('link', 16) + ' ' + (ios ? '사파리로 열기' : '브라우저로 열기') + '</button>' +
          '<button class="gbtn" data-act="kakao-copy">' + ic('url', 15) + ' 주소 복사</button>' +
          '<button class="linkbtn" data-act="kakao-stay">카톡에서 둘러보기만 할게요</button>' +
          '<p class="kg-fine">둘러보기는 되지만, 인증은 브라우저에서 열어야 할 수 있어요.</p>' +
        '</div></div>';
    }
    return '<div class="kakao-bar">' + ic('link', 13) + ' 카카오톡 안에서는 둘러보기만 돼요 · <button class="linkbtn" data-act="kakao-gate">브라우저로 열기</button></div>';
  }
  /* v3.7.4 : 아이폰 사파리는 '설치' 이벤트가 없어서 홈 화면 추가 안내가 한 번도 안 보였다 (실기기 근접 테스트 D6).
     알림(iOS 16.4+)은 홈 화면 앱에서만 오므로, 사파리에서 열었을 때만 방법 안내를 보여 준다. 인앱 브라우저·이미 설치한 앱은 제외 */
  function iosAddable() {
    var ua = navigator.userAgent || '';
    if (!/iPhone|iPad|iPod/.test(ua) || /KAKAOTALK|NAVER|Instagram|FBAN|FBAV|Line\//i.test(ua)) return false;
    var standalone = navigator.standalone === true;
    try { standalone = standalone || matchMedia('(display-mode: standalone)').matches; } catch (e) {}
    return !standalone;
  }
  function installClosed() {
    if (App.installClosed) return true;
    try { return localStorage.getItem('jaksim301:install-x') === '1'; } catch (e) { return false; }
  }
  function installBar() {
    var ios = !App.installEvent && iosAddable();
    if ((!App.installEvent && !ios) || installClosed()) return '';
    var n = 0;
    try { n = Number(localStorage.getItem('jaksim301:checks') || '0'); } catch (e) {}
    if (n < 3) return '';
    return '<div class="install-bar"><span>' + ic('plus', 13) + ' 홈 화면에 추가하면 앱처럼 열려요' + (ios ? ' · 알림도 와요' : '') + '</span>' +
      (ios ? '<button class="ib-add" data-act="install-guide">방법</button>' : '<button class="ib-add" data-act="install">추가</button>') +
      '<button class="ib-x" data-act="install-close" aria-label="닫기">✕</button></div>';
  }
  function signPrompt(rs) {
    if (rs.over || (rs.signs && rs.signs[App.role]) || !canWrite() || App.signSkipped) return '';
    if (App.role === 'challenger') {
      return '<div class="soft-note sign-note">' + ic('pen', 13) + '<span>' + esc(josa(nameOf('sponsor'), '이', '가')) + ' 보낸 약속, 아직 서명 전이에요</span><button class="sign-go" data-act="sign-open">서명하기</button></div>';
    }
    return '';
  }

  function takeoverSheet() {
    var own = ownRole(App.room) || '';
    var target = App.role;
    openSheet(
      '<div class="sheet-head"><h3>이 기기를 ' + esc(nameOf(target)) + ' 기기로 바꿀까요?</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<p class="slead">바꾸면 이 기기에서 ' + roleLabel(target) + '(' + esc(nameOf(target)) + ')로 기록할 수 있어요. ' +
        (own ? '지금 쓰던 ' + roleLabel(own) + ' 권한은 이 기기에서만 사라져요.' : '') + '</p>' +
      '<button class="cta" data-act="takeover-yes">이 기기를 ' + esc(nameOf(target)) + ' 기기로</button>' +
      '<button class="gbtn" data-act="close">그냥 미리보기만</button>'
    );
  }

  /* ---------------- 완주 후 이어가기 · 기록 삭제 ---------------- */
  function startNext(passOverride) {
    var rs = roomState(); if (!rs) return;
    var c = rs.cfg;
    var pass = Number(passOverride) || c.passDays;
    var hist = (rs.prevRounds || []).concat([{
      round: rs.round || 1, done: rs.done, passDays: c.passDays, saved: rs.saved,
      start: rs.start, end: rs.end, goal: c.goal, ok: rs.done >= c.passDays
    }]).slice(-4);
    try {
      localStorage.setItem('jaksim301:next', JSON.stringify({
        preset: c.preset, goal: c.goal, perDay: c.perDay, verify: c.verify,
        passDays: clamp(pass, 1, 30), bonus: c.bonus || '', theme: c.theme || App.theme,
        allowAlbum: c.allowAlbum !== false,
        names: c.names, sig: c.sig || null,
        round: Math.max(1, (Number(c.round) || 1) + 1),
        prevRounds: hist
      }));
    } catch (e) {}
    location.href = location.pathname + '?new=1&next=1&theme=' + App.theme;
  }

  function flash(msg) { try { sessionStorage.setItem('jaksim301:flash', msg); } catch (e) {} }

  function resetSheet() {
    openSheet(
      '<div class="sheet-head"><h3>기록 삭제 / 방 초기화</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<p class="slead">지우면 되돌릴 수 없어요.</p>' +
      '<button class="gbtn danger" data-act="reset-confirm"><b>인증 기록만 지우기</b><span>사진·메모·도장을 지우고 같은 계약을 다시 시작</span></button>' +
      '<button class="gbtn danger" data-act="delete-confirm"><b>방 삭제 (계약까지)</b><span>이 계약과 모든 기록·사진을 지우고 나가기</span></button>' +
      '<p class="fineprint">' + privacyLink() + '에서 보관·삭제를 같이 확인해 주세요.</p>'
    );
  }

  /* v2.8 : 삭제는 한 번 더 확인 — 사진·서버 사본까지 지워지는 범위를 알린다 */
  function resetConfirmSheet() {
    openSheet(
      '<div class="sheet-head"><h3>인증 기록을 지울까요?</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<div class="danger-scope"><p><b>지워지는 것</b> 인증 기록 · 메모 · 사진 · 칭찬 · 보상 도장</p>' +
      '<p><b>남는 것</b> 계약 조건(약속·금액·이름·서명)과 회차</p></div>' +
      '<p class="slead">사진은 이 기기에서 바로 지우고, 서버 사진 삭제를 요청해요. 서버 응답이 실패하면 사본이 남을 수 있어요. 되돌릴 수 없어요.</p>' +
      '<button class="cta danger" data-act="reset-records">기록 지우기</button>' +
      '<button class="gbtn" data-act="close">취소</button>'
    );
  }
  function deleteConfirmSheet() {
    var rs = roomState();
    openSheet(
      '<div class="sheet-head"><h3>방을 삭제할까요?</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<div class="danger-scope"><p><b>지워지는 것</b> ' + esc(rs ? rs.cfg.goal : '이 계약') + '의 계약서 · 모든 인증 기록 · 사진 · 초대 열쇠</p>' +
      '<p><b>남는 것</b> 없어요. 같은 링크로 다시 열 수 없어요.</p></div>' +
      '<p class="slead">서버의 계약과 사진도 삭제를 요청해요. 서버 응답이 실패하면 사진 사본이 남을 수 있어요. 되돌릴 수 없어요.</p>' +
      '<button class="cta danger" data-act="delete-room">방 삭제</button>' +
      '<button class="gbtn" data-act="close">취소</button>'
    );
  }

  async function resetRecords() {
    var rs = roomState(); if (!rs) return;
    var dates = rs.days.map(function (d) { return d.date; });
    closeSheet();
    Sync.send({ k: 'reset' });
    Photos.forget(dates);
    /* V32-019 : 다시 채울 때 예전 대기 사진이 다시 올라가지 않게 */
    Photos.pending = {}; Photos.savePending();
    var res = await Cloud.deletePhotos(App.room, Sync.token);
    if (res && res.ok) toast('기록을 지웠어요', true);
    else toast('기록을 지웠어요 \u00b7 서버 사진 원본은 남아 있을 수 있어요', true);
  }

  async function deleteRoom() {
    if (!App.room || App.route !== 'room') { closeSheet(); return; }
    var room = App.room;
    var rs = roomState();
    var dates = rs ? rs.days.map(function (d) { return d.date; }) : [];
    var tok = pickToken(room, App.role);
    closeSheet();
    var res = await Cloud.deleteRoom(room, tok);
    try { localStorage.removeItem('jaksim301:ops:' + room); } catch (e) {}
    try { localStorage.removeItem('jaksim301:tk:' + room); } catch (e) {}
    /* V32-017 : 홈 '내 계약서'에 지운 방이 남아 다시 열리지 않게 */
    forgetMine(room);
    /* V32-018 : 이 방의 알림 설정도 함께 지운다 (없는 방 알림이 계속 울리지 않게) */
    try { localStorage.removeItem('jaksim301:remind:' + room); } catch (e) {}
    try { localStorage.removeItem('jaksim301:remind-skip:' + room); } catch (e) {}
    try { if (Sync.bc) Sync.bc.close(); } catch (e) {}
    Photos.forget(dates);
    flash(res && res.ok ? '방을 삭제했어요' : '이 기기에서 방을 지웠어요 · 서버 기록은 남아 있어요');
    location.href = location.pathname + '?theme=' + App.theme;
  }

  /* ---------------- 토스트 ---------------- */
  var toastTimer = null, toastLast = { msg: '', at: 0 };
  function toast(msg, big, kind) {
    var el = document.getElementById('toast');
    if (!el) return;
    if (App.route !== 'home' && typeof msg === 'string') msg = vWords(msg);
    /* v3.0 : 같은 문구가 1.2초 안에 반복되면 다시 띄우지 않는다 */
    var now = Date.now();
    if (toastLast.msg === msg && now - toastLast.at < 1200) return;
    toastLast = { msg: msg, at: now };
    /* A1 : '못했어요·실패·오류' 문구는 kind 를 빠뜨려도 오류로 (빨간 표시·바로 읽기·더 오래) */
    if (!kind && /못했어요|못 했어요|실패|오류가/.test(String(msg))) kind = 'error';
    el.textContent = msg;
    el.className = 'toast show' + (big ? ' big' : '');
    /* v2.8 : 오류는 화면 읽기 프로그램이 바로 읽도록 assertive */
    if (kind === 'error') { el.setAttribute('role', 'alert'); el.setAttribute('aria-live', 'assertive'); el.dataset.kind = 'error'; }
    else { el.setAttribute('role', 'status'); el.setAttribute('aria-live', 'polite'); delete el.dataset.kind; }
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.className = 'toast'; el.removeAttribute('data-kind'); }, Math.min(6000, Math.max(kind === 'error' ? 3600 : 2400, 1200 + String(msg).length * 70)));
  }

  /* ---------------- 초대 링크 ---------------- */
  async function copyInvite() {
    var p = invitePayload();
    if (!p) return;
    var ok = false;
    try { await navigator.clipboard.writeText(p.msg); ok = true; } catch (e) { ok = false; }
    if (!ok) {
      try {
        var ta = document.createElement('textarea');
        ta.value = p.msg; ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select(); document.execCommand('copy'); document.body.removeChild(ta);
        ok = true;
      } catch (e) { ok = false; }
    }
    if (ok) {
      toast(p.selfLink ? '내 화면 링크를 복사했어요' : '초대 문구와 링크를 복사했어요', true);
      if (!p.selfLink) track('invite_copy');
    } else {
      openSheet('<div class="sheet-head"><h3>초대 링크</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div><div class="invite-msg">' + esc(p.msg) + '</div>');
    }
  }

  /* 카카오톡·문자 등 폰의 공유 시트로 바로 보내기 */
  async function shareInvite() {
    var p = invitePayload();
    if (!p) return;
    if (navigator.share) {
      try {
        await navigator.share({ title: '작심삼공일 · 30일 계약서', text: p.msg });
        track('share');
        return;
      } catch (e) {
        if (e && (e.name === 'AbortError' || e.name === 'NotAllowedError')) return;
      }
    }
    copyInvite();
  }

  /* v2.8 : 완주한 부모가 친구 부모에게 서비스 자체를 소개
     v3.8.2 J3·J4 : 증인·부모 공유도 같은 문구로 보내되 유입 꼬리표만 다르게 */
  async function shareApp(ref) {
    var tag = /^[a-z0-9_-]{1,16}$/.test(ref || '') ? ref : 'share';
    var url = location.origin + location.pathname + '?ref=' + tag;
    var msg = '[작심삼공일] 부모와 아이가 30일 보상 계약서를 쓰고, 매일 5초 인증하는 웹앱이에요.\n' +
      '회원가입·광고·결제 없이 링크로 시작하고, 30칸 보드와 정산표·증명서가 남아요.\n' + url;
    var ttl = '작심삼공일 · 30일 보상 계약';
    /* v3.9.4 P2 : 둘의 내기에서 보내는 '소개 링크'는 /pair/ — 카톡 미리보기(OG)가 커플·성인용으로 뜬다.
       (?pair=1 쿼리로는 OG 를 바꿀 수 없어서 정적 페이지를 따로 둔다 · 방 초대 링크는 그대로) */
    if (App.heroFlavor === 'pair' || (App.route === 'room' && kindOf() === 'pair')) {
      url = location.origin + location.pathname.replace(/[^/]*$/, '') + 'pair/?ref=' + tag;
      msg = '[작심삼공일] 둘이 거는 30일 내기 — 한 사람이 매일 인증하고 상대가 확인 도장을 찍어요.\n' +
        '회원가입·광고·결제 없이 링크로 시작하고, 30일 뒤 결과가 한 장으로 남아요.\n' + url;
      ttl = '작심삼공일 · 둘의 30일 내기';
    }
    if (navigator.share) {
      try { await navigator.share({ title: ttl, text: msg }); track('share'); return; }
      catch (e) { if (e && (e.name === 'AbortError' || e.name === 'NotAllowedError')) return; }
    }
    if (await copyText(msg, '소개 문구를 복사했어요 · 카톡에 붙여 넣어 주세요')) track('share');
  }
  /* v3.8.2 J3 : 조부모(가족 증인) 화면에서 다른 손주에게 선물하기 — 손주 여러 명이면 하나 더 */
  async function shareToGrandchild() {
    var url = location.origin + location.pathname + '?ref=share-witness';
    var msg = '[작심삼공일] 30일 약속 계약서를 쓰는 무료 웹앱이에요.\n' +
      '매일 5초씩 인증하고, 30일이 끝나면 증명서가 남아요. 회원가입도 결제도 없이 링크로 시작해요.\n' + url;
    if (navigator.share) {
      try { await navigator.share({ title: '작심삼공일 · 30일 약속 계약', text: msg }); track('share'); return; }
      catch (e) { if (e && (e.name === 'AbortError' || e.name === 'NotAllowedError')) return; }
    }
    if (await copyText(msg, '소개 문구를 복사했어요 · 보내고 싶은 분께 붙여 넣어 주세요')) track('share');
  }
  /* v3.8.2 J4 : 7일 연속을 채운 부모에게 한 번만 — 같은 반 친구 부모에게 */
  function sevenDayInvite(rs) {
    if (!rs || App.role !== 'sponsor' || !canWrite()) return '';
    if (rs.over || rs.beforeStart || (rs.streak || 0) < 7) return '';
    try { if (localStorage.getItem('jaksim301:sp7:' + App.room) === '1') return ''; } catch (e) {}
    return '<section class="card share-card fade-up">' +
      '<div class="share-head"><b>' + ic('users', 15) + ' 7일 연속이에요</b><span>한 번만 보여 드려요</span></div>' +
      '<p class="share-d">' + esc(josa(nameOf('challenger'), '이', '가')) + ' 일주일을 채웠어요. 같은 반 친구 부모에게도 알려 주면 그 집도 30일 계약서를 써 볼 수 있어요.</p>' +
      '<button class="gbtn" data-act="share-parent">' + ic('share', 15) + ' 같은 반 친구 부모에게 알려주기</button>' +
      '<button class="linkbtn" data-act="share-parent-off">그만 보기</button></section>';
  }

  function invitePayload() {
    var rs = roomState();
    var roomId = App.route === 'new' && App.created ? App.created.id : App.room;
    var own = App.route === 'new' && App.created ? App.created.own : (ownRole(App.room) || App.role);
    var role = otherRole(own);
    /* 상대 열쇠가 이 기기에 없으면(초대받아 들어온 기기) 내 링크를 복사 — 다른 기기로 옮길 때 */
    var selfLink = App.route !== 'new' && !exactToken(roomId, role) && !!exactToken(roomId, own);
    if (selfLink) role = own;
    var cfg = App.route === 'new' && App.created ? App.created.cfg : (rs && rs.cfg);
    if (!roomId || !cfg) return null;
    var link = inviteLink(roomId, role, cfg.theme || App.theme, App.route === 'new' && App.created ? App.created.tokens : null);
    /* v2.8 : 공유로 들어온 유입을 구분 (개인정보 없이 횟수만) */
    link = link.indexOf('#k=') >= 0 ? link.replace('#k=', '&ref=share#k=') : link + '&ref=share';
    var who = role === 'sponsor' ? nameOf2(cfg, 'sponsor') : nameOf2(cfg, 'challenger');
    var msg = selfLink
      ? '[작심삼공일] ' + who + '의 화면 링크 (다른 기기에서 열 때)\n' + link
      : who + '에게 30일 계약서를 보냅니다.\n\n「' + cfg.goal + '」\n' +
        (Number(cfg.perDay) > 0
          ? '30일 중 ' + cfg.passDays + '일 인증하면, 하루 ' + won(cfg.perDay) + '원씩 정산해요.\n'
          : '30일 중 ' + cfg.passDays + '일 인증하면, 「' + ticketOf(cfg) + '」 보상이 열려요.\n') +
        /* V32-027 : 초대만 보고도 기간을 알 수 있게 */
        '기간: ' + fmtDot(cfg.start || App.todayKey) + ' — ' + fmtDot(addDays(cfg.start || App.todayKey, 29)) + ' (30일)\n\n' +
        '아래 링크에서 ' + roleLabel(role) + ' 화면으로 들어와 주세요.\n' + link;
    return { roomId: roomId, role: role, link: link, who: who, msg: msg, selfLink: selfLink, cfg: cfg };
  }

  /* ---------------- 이미지 저장 ---------------- */
  function roundRect(x, X, Y, W, H, R) {
    x.beginPath();
    x.moveTo(X + R, Y);
    x.arcTo(X + W, Y, X + W, Y + H, R);
    x.arcTo(X + W, Y + H, X, Y + H, R);
    x.arcTo(X, Y + H, X, Y, R);
    x.arcTo(X, Y, X + W, Y, R);
    x.closePath();
  }
  function spaced(x, text, cx, y, sp, font, color) {
    x.font = font; x.fillStyle = color; x.textAlign = 'left';
    var chars = String(text).split('');
    var total = 0, i;
    var widths = chars.map(function (c) { var w = x.measureText(c).width; total += w; return w; });
    total += sp * (chars.length - 1);
    var px = cx - total / 2;
    for (i = 0; i < chars.length; i++) { x.fillText(chars[i], px, y); px += widths[i] + sp; }
  }
  function clipText(x, text, maxW) {
    var t = String(text);
    if (x.measureText(t).width <= maxW) return t;
    while (t.length > 1 && x.measureText(t + '…').width > maxW) t = t.slice(0, -1);
    return t + '…';
  }
  function wrapLines(x, text, maxW) {
    var words = String(text).split(' ');
    var lines = [], cur = '';
    for (var i = 0; i < words.length; i++) {
      var t = cur ? cur + ' ' + words[i] : words[i];
      if (x.measureText(t).width > maxW && cur) { lines.push(cur); cur = words[i]; }
      else cur = t;
    }
    if (cur) lines.push(cur);
    /* v3.7.3 : 두 줄인데 마지막 줄이 한 단어만 남으면('… 오디션 / 지원') 고르게 다시 나눈다. '→' 뒤에서 끊는 것을 먼저 */
    if (lines.length === 2 && x.measureText(lines[1]).width < maxW * 0.4 && words.length > 2) {
      var best = null, bestScore = Infinity;
      for (var k = 1; k < words.length; k++) {
        var a = words.slice(0, k).join(' '), b = words.slice(k).join(' ');
        var wa = x.measureText(a).width, wb = x.measureText(b).width;
        if (wa > maxW || wb > maxW) continue;
        var score = Math.max(wa, wb) - (/→$/.test(words[k - 1]) ? maxW * 0.25 : 0);
        if (score < bestScore) { bestScore = score; best = [a, b]; }
      }
      if (best) lines = best;
    }
    return lines;
  }
  function drawCover(x, img, X, Y, W, H) {
    var s = Math.max(W / img.width, H / img.height);
    var dw = img.width * s, dh = img.height * s;
    x.drawImage(img, X + (W - dw) / 2, Y + (H - dh) / 2, dw, dh);
  }
  function downloadCanvas(canvas, filename) {
    canvas.toBlob(function (blob) {
      if (!blob) { toast('이미지를 만들지 못했어요'); return; }
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url; a.download = filename;
      document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 2000);
      toast('이미지를 저장했어요', true);
    }, 'image/png');
  }

  /* 공유 시트로 이미지 파일 보내기 (미지원이면 저장) */
  function shareCanvas(canvas, filename) {
    canvas.toBlob(async function (blob) {
      if (!blob) { toast('이미지를 만들지 못했어요'); return; }
      try {
        var file = new File([blob], filename, { type: 'image/png' });
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], title: '작심삼공일' });
          track('share');
          return;
        }
      } catch (e) {
        if (e && (e.name === 'AbortError' || e.name === 'NotAllowedError')) return;
      }
      downloadCanvas(canvas, filename);
    }, 'image/png');
  }

  async function collectPhotos(rs) {
    var out = {};
    for (var i = 0; i < rs.days.length; i++) {
      var d = rs.days[i];
      if (!(d.rec && d.rec.check)) continue;
      var src = photoSrc(d);
      if (!src && d.rec.check.hasPhoto) { try { src = await Photos.get(d.date); } catch (e) {} }
      out[d.date] = src ? await loadImg(src) : null;
      /* V32-067 : 30장을 한 번에 디코딩하며 화면이 멈추지 않게 4장마다 양보 */
      if (i % 4 === 3) await sleep(0);
    }
    return out;
  }

  /* 서비스 QR — 같은 오리진 정적 파일(qr-*.png)이라 canvas가 오염되지 않는다 */
  /* v3.8.2 J1 : 이미지 종류마다 다른 유입 꼬리표 — 증명서·영수증·자랑 카드·계약서 중
     어느 카드가 새 계약을 데려오는지 따로 센다 (모두 ?ref=cert 같은 정적 QR) */
  var PROOF_REFS = { cert: 1, receipt: 1, brag: 1, contract: 1, week: 1 };   /* v3.9c : 이번 주 1장 ?ref=week */
  var QR_IMGS = {}, QR_LOADS = {};
  function qrReady(ref) {
    var k = PROOF_REFS[ref] ? ref : 'cert';
    if (!QR_LOADS[k]) {
      QR_LOADS[k] = loadImg('qr-' + k + '.png').then(function (im) { QR_IMGS[k] = im; return im; });
    }
    return QR_LOADS[k];
  }
  /* 증명서·계약서 하단 띠 : 워터마크 + 서비스 URL QR */
  function drawProofFooter(x, opt) {
    opt = opt || {};
    var W = opt.W || 1080;
    var y = opt.y || (W - 180);
    var qs = opt.qr || 110;
    var pad = 9;
    var dark = !!opt.dark;
    var ref = PROOF_REFS[opt.ref] ? opt.ref : 'cert';
    var qim = QR_IMGS[ref];
    var ink = dark ? '#F5F7FA' : '#15120E';
    var sub = dark ? '#A3ACBB' : '#6F675B';
    var line = dark ? 'rgba(255,255,255,0.14)' : '#C9C0AE';

    x.strokeStyle = line; x.lineWidth = 2;
    x.beginPath(); x.moveTo(64, y - 20); x.lineTo(W - 64, y - 20); x.stroke();

    var qx = W - 64 - qs, qy = y;
    x.fillStyle = '#FFFFFF';
    roundRect(x, qx - pad, qy - pad, qs + pad * 2, qs + pad * 2, 10); x.fill();
    if (qim) {
      x.drawImage(qim, qx, qy, qs, qs);
    } else {
      x.fillStyle = dark ? '#3B434F' : '#B6AD9C';
      x.font = '700 12px ' + MONO; x.textAlign = 'center';
      x.fillText('QR', qx + qs / 2, qy + qs / 2); x.textAlign = 'left';
    }
    /* v3.8.2 J1 : QR 아래 한 줄 — QR 폭에 맞춰 글자를 줄여 잘리지 않게 */
    x.textAlign = 'right'; x.fillStyle = sub;
    var cap = '찍으면 무료 계약서', capFs = 16;
    x.font = '600 ' + capFs + 'px ' + FONT;
    while (capFs > 10 && x.measureText(cap).width > qs) {
      capFs--; x.font = '600 ' + capFs + 'px ' + FONT;
    }
    x.fillText(cap, qx + qs, qy + qs + pad + 22);
    x.textAlign = 'left';

    var ty0 = y + Math.round(qs * 0.3);
    x.fillStyle = ink; x.font = '800 28px ' + FONT;
    x.fillText('작심삼공일 · 30일 약속 계약서', 64, ty0);
    x.fillStyle = sub; x.font = '600 20px ' + MONO;
    x.fillText('angelsanho-cpu.github.io/jaksim301', 64, ty0 + 36);
    x.fillStyle = sub; x.font = '600 20px ' + FONT;
    x.fillText(opt.note || '부모와 아이가 30일 동안 지키는 보상 계약', 64, ty0 + 66);
    /* v3.9a P0-1 : 부모가 아직 서명하지 않은 계약은 증명서에 작게 표시 (빨강 아닌 회색) */
    if (opt.mark) {
      x.fillStyle = sub; x.font = '700 20px ' + FONT; x.textAlign = 'right';
      x.fillText(opt.mark, W - 64, y - 34);
      x.textAlign = 'left';
    }
  }

  /* ---------------- 증명서 PNG ---------------- */
  async function makeCertificate(share) {
    var rs = roomState(); if (!rs) return;
    var cfg = rs.cfg;
    toast('증명서를 그리는 중…');
    try { await document.fonts.ready; } catch (e) {}
    try { await qrReady('cert'); } catch (e) {}
    var imgs = await collectPhotos(rs);
    var W = 1080, H = 1920;
    var c = document.createElement('canvas'); c.width = W; c.height = H;
    var x = c.getContext('2d');

    if (isR()) {
      /* --- 영수증 증명서 --- */
      var paper = '#FBF8F0';
      x.fillStyle = '#E7E1D4'; x.fillRect(0, 0, W, H);
      x.fillStyle = paper; x.fillRect(70, 60, W - 140, H - 120);
      x.fillStyle = paper;
      for (var sx = 70; sx < W - 70; sx += 28) {
        x.beginPath(); x.moveTo(sx, 60); x.lineTo(sx + 14, 34); x.lineTo(sx + 28, 60); x.fill();
        x.beginPath(); x.moveTo(sx, H - 60); x.lineTo(sx + 14, H - 34); x.lineTo(sx + 28, H - 60); x.fill();
      }
      spaced(x, 'JAKSIM 301', W / 2, 156, 10, '700 44px ' + MONO, '#15120E');
      x.textAlign = 'center';
      x.fillStyle = '#8B8376'; x.font = '400 19px ' + MONO;
      x.fillText('30-DAY CONTRACT PROOF', W / 2, 196);
      x.strokeStyle = '#C9C0AE'; x.lineWidth = 2; x.setLineDash([10, 8]);
      x.beginPath(); x.moveTo(120, 230); x.lineTo(W - 120, 230); x.stroke(); x.setLineDash([]);

      x.fillStyle = '#5A5349'; x.font = '400 26px ' + MONO;
      x.fillText(fmtDot(rs.start) + '  —  ' + fmtDot(rs.end) + '   ·   ' + Math.min(30, rs.elapsed + 1) + ' / 30일', W / 2, 272);

      x.fillStyle = '#15120E'; x.font = '700 54px ' + FONT;
      var tl = wrapLines(x, cfg.goal, 810);
      tl.slice(0, 2).forEach(function (l, i) { x.fillText(l, W / 2, 352 + i * 68); });
      var gy = 352 + (Math.min(2, tl.length) - 1) * 68 + 70;

      var cols = 5, cw = 100, gap = 20;
      var gx = (W - (cols * cw + (cols - 1) * gap)) / 2;
      for (var k = 0; k < 30; k++) {
        var d = rs.days[k];
        var col = k % cols, row = Math.floor(k / cols);
        var X = gx + col * (cw + gap), Y = gy + row * (cw + gap);
        var isDone = d.rec && d.rec.check;
        x.strokeStyle = isDone ? '#B5342A' : '#D4CBB9';
        x.lineWidth = isDone ? 5 : 2;
        x.beginPath(); x.arc(X + cw / 2, Y + cw / 2, cw / 2 - 6, 0, Math.PI * 2); x.stroke();
        x.fillStyle = isDone ? 'rgba(181,52,42,0.9)' : '#B6AD9C';
        x.textAlign = 'center';
        x.font = '700 ' + (isDone ? '21px' : '26px') + ' ' + MONO;
        x.fillText(isDone ? 'DONE' : String(d.i), X + cw / 2, Y + cw / 2 + (isDone ? 0 : 8));
        if (isDone && !isTicket(rs)) {
          x.font = '400 17px ' + MONO;
          x.fillText(won(cfg.perDay), X + cw / 2, Y + cw / 2 + 24);
        }
      }
      var gyEnd = gy + 6 * (cw + gap) - gap;

      x.strokeStyle = '#C9C0AE'; x.lineWidth = 2; x.setLineDash([10, 8]);
      x.beginPath(); x.moveTo(120, gyEnd + 46); x.lineTo(W - 120, gyEnd + 46); x.stroke(); x.setLineDash([]);

      var items = isTicket(rs) ? [
        ['인증 칸', rs.done + ' / ' + cfg.passDays + ' (' + goalPct(rs.done, cfg.passDays) + '%)'],
        ['보상 티켓', ticketOf(cfg)],
        ['보상 방향', nameOf2(cfg, 'sponsor') + ' → ' + nameOf2(cfg, 'challenger')]
      ] : [
        ['인증 일수', rs.done + '일'],
        ['하루 금액', won(cfg.perDay) + '원'],
        ['정산 방향', nameOf2(cfg, 'sponsor') + ' → ' + nameOf2(cfg, 'challenger')]
      ];
      var iy = gyEnd + 96;
      items.forEach(function (it) {
        x.textAlign = 'left'; x.fillStyle = '#5A5349'; x.font = '400 24px ' + MONO;
        x.fillText(it[0], 150, iy);
        x.textAlign = 'right'; x.fillStyle = '#15120E'; x.font = '700 24px ' + MONO;
        x.fillText(it[1], W - 150, iy);
        iy += 46;
      });
      x.strokeStyle = '#15120E'; x.lineWidth = 4;
      x.beginPath(); x.moveTo(150, iy - 2); x.lineTo(W - 150, iy - 2); x.stroke();
      x.textAlign = 'left'; x.fillStyle = '#15120E'; x.font = '700 28px ' + MONO;
      x.fillText(isTicket(rs) ? (rs.success ? '보상 열림' : '보상까지') : '정산 합계', 150, iy + 56);
      x.textAlign = 'right'; x.font = '700 76px ' + MONO;
      x.fillText(isTicket(rs) ? (rs.success ? '🔓' : Math.max(0, cfg.passDays - rs.done) + '칸') : won(rs.saved) + '원', W - 150, iy + 60);

      x.save();
      x.translate(W - 200, iy + 150); x.rotate(-0.14);
      x.strokeStyle = 'rgba(181,52,42,0.8)'; x.lineWidth = 5;
      x.beginPath(); x.arc(0, 0, 64, 0, Math.PI * 2); x.stroke();
      x.fillStyle = 'rgba(181,52,42,0.9)'; x.textAlign = 'center';
      x.font = '700 25px ' + MONO; x.fillText('증명', 0, -2);
      x.font = '400 17px ' + MONO; x.fillText(rs.done >= cfg.passDays ? 'PASSED' : 'ON GOING', 0, 26);
      x.restore();

      var by = H - 380;
      for (var q = 0; q < 110; q++) {
        var ww = (q % 3 === 0) ? 5 : (q % 4 === 0 ? 3 : 7);
        if (q % 5 !== 0) { x.fillStyle = '#15120E'; x.fillRect(150 + q * ((W - 300) / 110), by, ww, 50); }
      }
      x.textAlign = 'center'; x.fillStyle = '#6F675B'; x.font = '400 20px ' + MONO;
      x.fillText('301 ' + rs.done + ' 30   ' + fmtDot(rs.start).replace(/\./g, ''), W / 2, by + 64);
      drawProofFooter(x, { W: W, y: H - 280, qr: 130, dark: false, ref: 'cert', mark: signedRole(rs, 'sponsor') ? '' : vWords('부모 서명 전'), note: vProof() });

    } else {
      /* --- 포토 보드 증명서 --- */
      x.fillStyle = '#07080B'; x.fillRect(0, 0, W, H);
      var g1 = x.createRadialGradient(900, 120, 20, 900, 120, 620);
      g1.addColorStop(0, 'rgba(49,130,246,0.30)'); g1.addColorStop(1, 'rgba(49,130,246,0)');
      x.fillStyle = g1; x.fillRect(0, 0, W, 900);
      var g2 = x.createRadialGradient(120, 1500, 20, 120, 1500, 600);
      g2.addColorStop(0, 'rgba(200,255,0,0.16)'); g2.addColorStop(1, 'rgba(200,255,0,0)');
      x.fillStyle = g2; x.fillRect(0, 900, W, 1020);

      spaced(x, '작심삼공일', W / 2, 120, 12, '800 30px ' + MONO, '#C8FF00');
      x.textAlign = 'center';
      x.fillStyle = '#9AA4B4'; x.font = '700 24px ' + MONO;
      x.fillText('30-DAY CONTRACT PROOF', W / 2, 160);

      x.fillStyle = '#FFFFFF'; x.font = '900 76px ' + FONT;
      var lines = wrapLines(x, cfg.goal, 840);
      lines.slice(0, 2).forEach(function (l, i) { x.fillText(l, W / 2, 260 + i * 72); });
      var ty = 260 + (Math.min(2, lines.length) - 1) * 72;

      x.fillStyle = '#A3ACBB'; x.font = '700 28px ' + MONO;
      x.fillText(fmtDot(rs.start) + '  —  ' + fmtDot(rs.end) + '  ·  ' + Math.min(30, rs.elapsed + 1) + '일째', W / 2, ty + 70);

      /* 포토 모자이크 5×6 */
      var cw2 = 144, gap2 = 12;
      var gx2 = (W - (5 * cw2 + 4 * gap2)) / 2;
      var gy2 = ty + 116;
      for (var k2 = 0; k2 < 30; k2++) {
        var dd = rs.days[k2];
        var cc = k2 % 5, rr = Math.floor(k2 / 5);
        var X2 = gx2 + cc * (cw2 + gap2), Y2 = gy2 + rr * (cw2 + gap2);
        var done2 = dd.rec && dd.rec.check;
        x.save();
        roundRect(x, X2, Y2, cw2, cw2, 16); x.clip();
        if (done2 && imgs[dd.date]) {
          drawCover(x, imgs[dd.date], X2, Y2, cw2, cw2);
        } else if (done2) {
          var lg = x.createLinearGradient(X2, Y2, X2 + cw2, Y2 + cw2);
          lg.addColorStop(0, '#2B3A12'); lg.addColorStop(1, '#0E1209');
          x.fillStyle = lg; x.fillRect(X2, Y2, cw2, cw2);
          x.fillStyle = 'rgba(200,255,0,0.85)'; x.font = '900 34px ' + FONT; x.textAlign = 'center';
          x.fillText('✓', X2 + cw2 / 2, Y2 + cw2 / 2 + 12);
        } else if (dd.rec && dd.rec.skip) {
          x.fillStyle = '#14171D'; x.fillRect(X2, Y2, cw2, cw2);
          x.strokeStyle = '#2E353F'; x.lineWidth = 2;
          x.beginPath(); x.moveTo(X2 + 24, Y2 + cw2 / 2); x.lineTo(X2 + cw2 - 24, Y2 + cw2 / 2); x.stroke();
        } else if (dd.date === rs.today) {
          x.fillStyle = '#101319'; x.fillRect(X2, Y2, cw2, cw2);
          x.strokeStyle = '#C8FF00'; x.lineWidth = 3;
          roundRect(x, X2 + 2, Y2 + 2, cw2 - 4, cw2 - 4, 14); x.stroke();
        } else {
          x.fillStyle = '#12151B'; x.fillRect(X2, Y2, cw2, cw2);
        }
        x.restore();
        if (!done2) {
          x.fillStyle = '#5C6676'; x.font = '800 26px ' + MONO; x.textAlign = 'center';
          x.fillText(pad(dd.i), X2 + cw2 / 2, Y2 + cw2 / 2 + 9);
        }
      }
      var endY = gy2 + 6 * (cw2 + gap2) - gap2;

      /* 숫자 */
      var stats = isTicket(rs)
        ? [[rs.done + '일', '인증'], [goalPct(rs.done, cfg.passDays) + '%', '보상 완성'], [cfg.passDays + '일', '성공 기준']]
        : [[rs.done + '일', '인증'], [won(rs.saved) + '원', '정산 예정'], [cfg.passDays + '일', '성공 기준']];
      var sy2 = endY + 92;
      stats.forEach(function (s, idx) {
        var cx = [W * 0.22, W * 0.5, W * 0.78][idx];
        x.textAlign = 'center'; x.fillStyle = '#FFFFFF'; x.font = '900 54px ' + FONT;
        x.fillText(s[0], cx, sy2);
        x.fillStyle = '#9AA4B4'; x.font = '700 26px ' + FONT;
        x.fillText(s[1], cx, sy2 + 40);
      });

      x.fillStyle = '#A3ACBB'; x.font = '700 27px ' + FONT; x.textAlign = 'center';
      x.fillText(clipText(x, summaryLine(rs), 900), W / 2, sy2 + 92);

      /* 씰 — 오른쪽 여백 */
      x.save(); x.translate(W - 104, gy2 - 66); x.rotate(-0.12);   /* v3.7.3 : 사진 칸을 덮지 않게 날짜 줄 오른쪽 위로 */
      x.strokeStyle = 'rgba(200,255,0,0.8)'; x.lineWidth = 3;
      x.beginPath(); x.arc(0, 0, 62, 0, Math.PI * 2); x.stroke();
      x.fillStyle = '#C8FF00'; x.textAlign = 'center';
      x.font = '900 28px ' + FONT; x.fillText(rs.done >= cfg.passDays ? '완주' : '진행', 0, 0);
      x.font = '700 19px ' + MONO; x.fillText(rs.done + '/30', 0, 28);
      x.restore();

      /* 서명 */
      x.textAlign = 'left'; x.fillStyle = '#9AA4B4'; x.font = '700 22px ' + FONT;
      x.fillText('도전자 ' + nameOf2(cfg, 'challenger'), 90, H - 300);
      x.fillText('응원자 ' + nameOf2(cfg, 'sponsor'), 430, H - 300);
      if (cfg.sig) {
        var sgi = await loadImg(cfg.sig);
        if (sgi) {
          var sc2 = Math.min(220 / sgi.width, 30 / sgi.height);
          x.save(); x.filter = 'invert(1)'; x.globalAlpha = 0.9;
          x.drawImage(sgi, cfg.sigBy === 'sponsor' ? 430 : 90, H - 290, sgi.width * sc2, sgi.height * sc2);
          x.restore();
        }
      }
      drawProofFooter(x, { W: W, y: H - 232, qr: 176, dark: true, ref: 'cert', mark: signedRole(rs, 'sponsor') ? '' : vWords('부모 서명 전'), note: vProof() });
    }

    var fname = '작심삼공일_증명서_' + fileNameSafe(cfg.goal) + '_' + App.todayKey + '.png';
    if (share) shareCanvas(c, fname);
    else downloadCanvas(c, fname);
  }

  /* ---------------- 계약서 카드 PNG ---------------- */
  async function makeContractCard() {
    var cfg = App.route === 'new' && App.created ? App.created.cfg : (roomState() && roomState().cfg);
    if (!cfg) return;
    toast('계약서 카드를 그리는 중…');
    try { await document.fonts.ready; } catch (e) {}
    try { await qrReady('contract'); } catch (e) {}
    var W = 1080, H = 1350;
    var c = document.createElement('canvas'); c.width = W; c.height = H;
    var x = c.getContext('2d');
    var P = PRESETS[cfg.preset] || PRESETS.parent;
    var R = isR();

    if (R) {
      x.fillStyle = '#E7E1D4'; x.fillRect(0, 0, W, H);
      x.fillStyle = '#FBF8F0'; x.fillRect(60, 56, W - 120, H - 112);
      x.fillStyle = '#FBF8F0';
      for (var sx = 60; sx < W - 60; sx += 30) {
        x.beginPath(); x.moveTo(sx, 56); x.lineTo(sx + 15, 30); x.lineTo(sx + 30, 56); x.fill();
        x.beginPath(); x.moveTo(sx, H - 56); x.lineTo(sx + 15, H - 30); x.lineTo(sx + 30, H - 56); x.fill();
      }
      x.textAlign = 'center';
      spaced(x, 'JAKSIM 301', W / 2, 150, 10, '700 40px ' + MONO, '#15120E');
      x.textAlign = 'center';
      x.fillStyle = '#8B8376'; x.font = '400 18px ' + MONO;
      x.fillText('30-DAY CONTRACT', W / 2, 186);
      x.strokeStyle = '#C9C0AE'; x.lineWidth = 2; x.setLineDash([9, 7]);
      x.beginPath(); x.moveTo(110, 218); x.lineTo(W - 110, 218); x.stroke(); x.setLineDash([]);

      x.fillStyle = '#15120E'; x.font = '700 52px ' + FONT;
      var lines = wrapLines(x, cfg.goal, 820);
      lines.slice(0, 3).forEach(function (l, i) { x.fillText(l, W / 2, 300 + i * 66); });
      var baseY = 300 + (Math.min(3, lines.length) - 1) * 66;

      x.textAlign = 'left'; x.fillStyle = '#5A5349'; x.font = '400 24px ' + MONO;
      x.fillText('도전자  ' + nameOf2(cfg, 'challenger') + (relOf(P, 'challenger') ? '   (' + relOf(P, 'challenger') + ')' : ''), 120, baseY + 84);
      x.fillText('응원자  ' + nameOf2(cfg, 'sponsor') + (relOf(P, 'sponsor') ? '   (' + relOf(P, 'sponsor') + ')' : ''), 120, baseY + 122);

      var rows = [
        ['기간', fmtDot(cfg.start) + ' — ' + fmtDot(addDays(cfg.start, 29))],
        ['인증', (cfg.verify === 'photo' ? '사진 1장' : '체크 1번') + (Number(cfg.perDay) > 0 ? ' · 하루 ' + won(cfg.perDay) + '원' : '')],
        ['성공', '30일 중 ' + cfg.passDays + '일 이상'],
        ['정산', (Number(cfg.perDay) > 0 ? '인증일수 × ' + won(cfg.perDay) + '원' : '보상 「' + ticketOf(cfg) + '」') + ' · ' + nameOf2(cfg, 'sponsor') + ' → ' + nameOf2(cfg, 'challenger')]
      ];
      var ry = baseY + 200;
      rows.forEach(function (r) {
        x.fillStyle = '#8B8376'; x.font = '400 22px ' + MONO; x.textAlign = 'left';
        x.fillText(r[0], 120, ry);
        x.fillStyle = '#15120E'; x.font = '700 25px ' + FONT;
        x.fillText(r[1], 300, ry);
        x.strokeStyle = '#DDD5C6'; x.lineWidth = 1;
        x.beginPath(); x.moveTo(120, ry + 26); x.lineTo(W - 120, ry + 26); x.stroke();
        ry += 78;
      });

      x.fillStyle = '#F3EEE2'; x.fillRect(120, ry + 4, W - 240, 108);
      x.fillStyle = '#5A5349'; x.font = '400 19px ' + MONO; x.textAlign = 'left';
      wrapLines(x, '이 계약의 금액은 두 사람이 직접 주고받습니다. 작심삼공일은 금액을 보관하지 않습니다.', W - 300)
        .forEach(function (l, i) { x.fillText(l, 150, ry + 42 + i * 28); });

      var sy = H - 380;
      x.fillStyle = '#8B8376'; x.font = '400 20px ' + MONO;
      x.fillText('도전자  ' + nameOf2(cfg, 'challenger'), 120, sy);
      x.fillText('응원자  ' + nameOf2(cfg, 'sponsor'), 580, sy);
      if (cfg.sig) {
        var im = await loadImg(cfg.sig);
        if (im) { var sc = Math.min(230 / im.width, 70 / im.height); x.drawImage(im, cfg.sigBy === 'sponsor' ? 580 : 120, sy + 10, im.width * sc, im.height * sc); }
      }
      x.strokeStyle = '#B6AD9C'; x.lineWidth = 2;
      x.beginPath(); x.moveTo(120, sy + 90); x.lineTo(430, sy + 90); x.stroke();
      x.beginPath(); x.moveTo(580, sy + 90); x.lineTo(890, sy + 90); x.stroke();
      drawProofFooter(x, { W: W, y: H - 246, qr: 132, dark: false, ref: 'contract', note: '우리 아이도 30일 계약 · ' + PROOF_NOTE });
    } else {
      x.fillStyle = '#07080B'; x.fillRect(0, 0, W, H);
      var g = x.createRadialGradient(940, 80, 10, 940, 80, 700);
      g.addColorStop(0, 'rgba(49,130,246,0.35)'); g.addColorStop(1, 'rgba(49,130,246,0)');
      x.fillStyle = g; x.fillRect(0, 0, W, H);
      var g2 = x.createRadialGradient(100, H - 60, 10, 100, H - 60, 600);
      g2.addColorStop(0, 'rgba(200,255,0,0.16)'); g2.addColorStop(1, 'rgba(200,255,0,0)');
      x.fillStyle = g2; x.fillRect(0, 0, W, H);

      x.textAlign = 'left'; x.fillStyle = '#C8FF00'; x.font = '800 20px ' + MONO;
      x.fillText('30-DAY CONTRACT', 90, 120);
      x.textAlign = 'right'; x.fillStyle = '#4B5464'; x.font = '700 18px ' + MONO;
      x.fillText('NO. 0301', W - 90, 120);

      x.textAlign = 'left'; x.fillStyle = '#FFFFFF'; x.font = '900 58px ' + FONT;
      var ls = wrapLines(x, cfg.goal, 860);
      ls.slice(0, 3).forEach(function (l, i) { x.fillText(l, 90, 220 + i * 72); });
      var by = 220 + (Math.min(3, ls.length) - 1) * 72;

      x.fillStyle = '#A2AAB8'; x.font = '700 22px ' + MONO;
      x.fillText('도전자 ' + nameOf2(cfg, 'challenger') + relTail(P, 'challenger', '  ·  '), 90, by + 76);
      x.fillText('응원자 ' + nameOf2(cfg, 'sponsor') + relTail(P, 'sponsor', '  ·  '), 90, by + 112);

      x.strokeStyle = 'rgba(255,255,255,0.10)'; x.lineWidth = 2;
      x.beginPath(); x.moveTo(90, by + 152); x.lineTo(W - 90, by + 152); x.stroke();

      var rr2 = [
        ['01', '기간', fmtDot(cfg.start) + ' — ' + fmtDot(addDays(cfg.start, 29)) + ' · 30일'],
        ['02', '인증', (cfg.verify === 'photo' ? '사진 1장' : '체크 1번') + (Number(cfg.perDay) > 0 ? ' · 하루 ' + won(cfg.perDay) + '원' : '')],
        ['03', '성공', '30일 중 ' + cfg.passDays + '일 이상'],
        ['04', '정산', (Number(cfg.perDay) > 0 ? '인증일수 × ' + won(cfg.perDay) + '원' : '보상 「' + ticketOf(cfg) + '」') + ' · ' + nameOf2(cfg, 'sponsor') + ' → ' + nameOf2(cfg, 'challenger')]
      ];
      var y2 = by + 226;
      rr2.forEach(function (r) {
        x.fillStyle = '#C8FF00'; x.font = '800 18px ' + MONO; x.textAlign = 'left';
        x.fillText(r[0], 90, y2);
        x.fillStyle = '#626B7B'; x.font = '800 18px ' + FONT;
        x.fillText(r[1], 150, y2);
        x.fillStyle = '#F5F7FA'; x.font = '700 24px ' + FONT;
        x.fillText(r[2], 240, y2);
        y2 += 66;
      });

      x.fillStyle = 'rgba(255,255,255,0.045)';
      roundRect(x, 90, y2 + 6, W - 180, 108, 16); x.fill();
      x.fillStyle = '#8A94A6'; x.font = '700 18px ' + FONT;
      wrapLines(x, '돈은 앱이 보관하지 않습니다. 두 사람이 직접 주고받고, 작심삼공일은 기록과 계산만 합니다.', W - 240)
        .forEach(function (l, i) { x.fillText(l, 120, y2 + 44 + i * 30); });

      var sy3 = H - 380;
      x.fillStyle = '#8A94A6'; x.font = '700 18px ' + MONO;
      x.fillText('도전자  ' + nameOf2(cfg, 'challenger'), 90, sy3);
      x.fillText('응원자  ' + nameOf2(cfg, 'sponsor'), 560, sy3);
      if (cfg.sig) {
        var im2 = await loadImg(cfg.sig);
        if (im2) {
          var sc3 = Math.min(240 / im2.width, 60 / im2.height);
          x.save(); x.filter = 'invert(1)'; x.globalAlpha = 0.92;
          x.drawImage(im2, cfg.sigBy === 'sponsor' ? 560 : 90, sy3 + 10, im2.width * sc3, im2.height * sc3);
          x.restore();
        }
      }
      x.strokeStyle = 'rgba(255,255,255,0.18)'; x.lineWidth = 1.5;
      x.beginPath(); x.moveTo(90, sy3 + 86); x.lineTo(430, sy3 + 86); x.stroke();
      x.beginPath(); x.moveTo(560, sy3 + 86); x.lineTo(900, sy3 + 86); x.stroke();
      drawProofFooter(x, { W: W, y: H - 246, qr: 132, dark: true, ref: 'contract', note: '우리 아이도 30일 계약 · ' + PROOF_NOTE });

      /* v3.7.3 : 서명 전이면 'SEALED' 대신 '서명 대기' · 도장이 QR과 겹치지 않게 서명 줄 위로 */
      var rsC = App.route === 'new' ? null : roomState();
      var signedAny = !!cfg.sig || !!(rsC && rsC.signs && ((rsC.signs.challenger && rsC.signs.challenger.sig) || (rsC.signs.sponsor && rsC.signs.sponsor.sig)));
      x.save(); x.translate(W - 130, sy3 - 40); x.rotate(-0.12);
      x.strokeStyle = signedAny ? 'rgba(200,255,0,0.75)' : 'rgba(163,172,187,0.6)'; x.lineWidth = 3;
      x.beginPath(); x.arc(0, 0, 58, 0, Math.PI * 2); x.stroke();
      x.fillStyle = signedAny ? '#C8FF00' : '#A3ACBB'; x.textAlign = 'center'; x.font = '900 22px ' + FONT;
      if (signedAny) { x.fillText('약속', 0, -2); x.font = '700 16px ' + MONO; x.fillText('SEALED', 0, 24); }
      else { x.fillText('서명', 0, -4); x.fillText('대기', 0, 24); }
      x.restore();
    }

    downloadCanvas(c, '작심삼공일_계약서_' + fileNameSafe(cfg.goal) + '_' + App.todayKey + '.png');
  }

  function summaryLine(rs) {
    var cfg = rs.cfg;
    var dayNo = Math.min(30, rs.elapsed + 1);
    if (rs.done >= cfg.passDays) return dayNo + '일 만에 ' + rs.done + '일을 채워, 성공 기준 ' + cfg.passDays + '일을 넘었어요.';
    if (rs.elapsedRaw >= 30) return '30일 동안 ' + rs.done + '일을 채웠어요. 기록은 남았습니다.';
    if (rs.done === 0) return dayNo + '일째, 오늘이 시작이에요. 한 칸부터 채워봐요.';
    if (rs.impossible) return dayNo + '일째, ' + rs.done + '일을 채웠어요. 남은 날도 끝까지 기록해요.';
    return dayNo + '일째, ' + rs.done + '일을 채웠어요. 남은 날을 채우면 ' + cfg.passDays + '일에 닿아요.';
  }

  /* ---------------- 액션 ---------------- */
  /* 기록을 남기는 행동 — 미리보기(상대 화면)에서는 막고, 역할에 맞는지 확인 */
  var WRITE_ACTS = { check: 'challenger', 'submit-check': 'challenger', skip: 'challenger', defer: 'challenger', undo: 'challenger',
    nudge: '*', 'nudge-send': '*', reward: 'sponsor', 'reward-undo': 'sponsor', consent: 'sponsor',
    cheer: 'sponsor', 'cheer-save': 'sponsor', partial: 'sponsor', 'partial-save': 'sponsor',
    received: 'challenger', 'sign-save': '*', 'first-sign-save': '*',
    /* v3.0 */ 'ping-send': 'sponsor', 'pause-send': '*', 'pause-ok': '*', 'pause-no': '*', 'rep-send': '*', 'reward-photo': 'sponsor',
    'amend-send': '*', 'amend-accept': '*', 'amend-reject': '*', 'amend-cancel': '*',
    /* v3.2 */ approve: 'sponsor', 'approve-undo': 'sponsor', 'approve-resend': 'sponsor', 'wish-use': 'sponsor',
    'witness-note': 'witness', 'letter-save': 'challenger',
    'undo-yes': 'challenger', 'skip-yes': 'challenger', 'defer-yes': 'challenger', 'hold-send': 'challenger', 'holdoff-send': 'sponsor', 'reset-room': 'sponsor', 'reset-records': 'sponsor', 'delete-room': 'sponsor' };

  async function act(name, el) {
    var d = el ? el.dataset : {};
    if (App.route === 'new' && !App.created && DRAFT_ACTS[name]) { App.draftTouched = true; App.draftDirty = true; saveDraftSoon(); }
    if (App.route === 'room' && WRITE_ACTS[name]) {
      if (!canWrite()) { toast('미리보기에선 기록할 수 없어요'); return; }
      var need = WRITE_ACTS[name];
      if (need !== '*' && App.role !== need) {
        toast(need === 'sponsor' ? '응원자(보호자) 화면에서 할 수 있어요' : (need === 'witness' ? '가족 증인 화면에서만 할 수 있어요' : '도전자 화면에서 할 수 있어요'));
        return;
      }
    }
    switch (name) {
      case 'creator':
        if (App.draft) { App.draft.creator = d.who === 'challenger' ? 'challenger' : 'sponsor'; render(); }
        break;
      /* v3.11.7 (UX 3단계 축약) : 다음 단계로 — 지난 단계는 요약 한 줄로 접고 다음 단계 머리로 이동 */
      case 'step-next': {
        App.cstep = clamp(Number(d.step) || 2, 1, 3);
        render();
        scrollToCreateStep(App.cstep);
        break;
      }
      /* 접힌 단계의 「바꾸기」 — 그 단계를 다시 펼치고 그 자리로 */
      case 'step-edit': {
        App.cstep = clamp(Number(d.step) || 1, 1, 3);
        render();
        scrollToCreateStep(App.cstep);
        break;
      }
      /* 초안을 이어 왔을 때 「처음부터」 — 입력값을 비우고 1단계로 */
      case 'draft-reset': {
        var keepAd = !!(App.draft && App.draft.adult), keepPr = !!(App.draft && App.draft.pair);
        App.draft = newDraft((App.draft && App.draft.preset) || 'parent', App.theme);
        if (keepAd) App.draft.adult = true;
        if (keepPr) App.draft.pair = true;
        if (App.draft.adult) vDraftNames(App.draft);
        App.cstep = 1; App.draftResumed = false; App.draftTouched = false; App.draftDirty = false; App.sigData = null; App.sigDrawn = false;
        clearDraft();
        render();
        window.scrollTo(0, 0);
        toast('처음부터 새로 써요');
        break;
      }
      case 'consent-toggle':
        if (App.draft) {
          App.draft.consent = !App.draft.consent;
          /* v3.9.6 : 체크하는 순간 남아 있던 '동의해 주세요' 오류 문구를 거둔다 */
          if (App.draft.consent) clearFormErr('consent');
          render();
        }
        break;
      case 'consent':
        Sync.send({ k: 'consent', ver: 'v' + V30.VERSION });
        track('consent');
        /* v3.9.6 : 체크 인증 계약에는 '사진 인증이 열렸어요'라고 하지 않는다 */
        toast(roomState() && roomState().cfg.verify === 'photo' ? '동의 완료 · 사진 인증이 열렸어요' : '동의 완료 · 이제 인증할 수 있어요', true);
        break;
      /* v2.6 : 승인 전 조건 수정 제안 */
      case 'amend-open': {
        var rsAm = roomState();
        if (!rsAm || !rsAm.amend) break;
        if (rsAm.amend.locked) { toast('계약이 확정되어 조건을 바꿀 수 없어요'); break; }
        if (rsAm.amend.pending) { toast('보낸 제안에 먼저 답해 주세요'); break; }
        App.amendDraft = {
          goal: rsAm.cfg.goal, perDay: rsAm.cfg.perDay, passDays: rsAm.cfg.passDays,
          bonus: rsAm.cfg.bonus || '', note: ''
        };
        openAmendSheet();
        break;
      }
      case 'amend-amt': {
        var dAm = App.amendDraft; if (!dAm) break;
        var amt = Number(d.amt);
        if (amt >= 1000) { dAm.perDay = clamp(amt, 1000, 100000); openAmendSheet(); }
        break;
      }
      case 'amend-pass': {
        var dAp = App.amendDraft; if (!dAp) break;
        var ps = Number(d.pass);
        if (ps >= 1 && ps <= 30) { dAp.passDays = ps; openAmendSheet(); }
        break;
      }
      case 'amend-send': {
        var dAs = App.amendDraft, rsAs = roomState();
        if (!dAs || !rsAs) break;
        var gAs = String(dAs.goal || '').trim().slice(0, 20);
        if (!gAs) { toast('아이와 지킬 약속을 적어 주세요'); break; }
        if (!isTicket(rsAs) && !(dAs.perDay >= 1000)) { toast('하루 보상 금액은 1,000원 이상으로 정해 주세요'); break; }
        var vAs = {
          goal: gAs, perDay: isTicket(rsAs) ? 0 : clamp(Number(dAs.perDay) || 0, 1000, 100000),
          passDays: clamp(Number(dAs.passDays) || 27, 1, 30),
          bonus: String(dAs.bonus || '').trim().slice(0, 14),
          note: String(dAs.note || '').trim().slice(0, 40)
        };
        var sameAs = vAs.goal === rsAs.cfg.goal && vAs.perDay === rsAs.cfg.perDay &&
          vAs.passDays === rsAs.cfg.passDays && (vAs.bonus || '') === (rsAs.cfg.bonus || '');
        if (sameAs) { toast('바꿀 값을 하나 이상 골라 주세요'); break; }
        Sync.send({ k: 'amend_propose', by: App.role, v: vAs });
        App.amendDraft = null;
        closeSheet();
        track('amend_propose');
        toast('수정 제안을 보냈어요', true);
        break;
      }
      case 'amend-accept': {
        var rsAc = roomState();
        var pAc = rsAc && rsAc.amend && rsAc.amend.pending;
        if (!pAc || pAc.by === App.role) break;
        Sync.send({ k: 'amend_accept', ref: pAc.id, by: App.role });
        track('amend_accept');
        toast('조건을 바꿨어요', true);
        break;
      }
      case 'amend-reject': {
        var rsRj = roomState();
        var pRj = rsRj && rsRj.amend && rsRj.amend.pending;
        if (!pRj || pRj.by === App.role) break;
        Sync.send({ k: 'amend_reject', ref: pRj.id, by: App.role });
        toast('원래 조건 그대로 두었어요');
        break;
      }
      case 'amend-cancel': {
        var rsCn = roomState();
        var pCn = rsCn && rsCn.amend && rsCn.amend.pending;
        if (!pCn || pCn.by !== App.role) break;
        Sync.send({ k: 'amend_reject', ref: pCn.id, by: App.role });
        toast('수정 제안을 취소했어요');
        break;
      }
      case 'preview-exit': {
        var own = ownRole(App.room) || 'challenger';
        App.role = own;
        try { history.replaceState(null, '', location.pathname + '?room=' + App.room + '&role=' + own + '&theme=' + App.theme); } catch (e) {}
        render(); window.scrollTo(0, 0);
        break;
      }
      case 'home': location.href = location.pathname + '?theme=' + App.theme; break;
      case 'tools': App.toolsOpen = !App.toolsOpen; render(); break;
      /* v3.8 : 정산 탭 접이식 묶음 — 누른 것만 펼친다 */
      case 'fold': {
        var fk = d.fold || '';
        if (fk) App.folds[fk] = !App.folds[fk];
        render();
        break;
      }
      case 'more': moreSheet(); break;
      case 'fs': if (App.role === 'witness') { try { localStorage.setItem('jaksim301:wfs-asked', '1'); } catch (e) {} } V30.setFs(d.fs); if (App.role !== 'witness') moreSheet(); break;
      /* v3.8 : 낮/밤 화면 — 누구나 언제든 (잠금 없음) */
      case 'day-mode': V30.setDayMode(d.mode); moreSheet(); break;
      case 'guide': guideSheet(); break;
      case 'mine-search': mineSearchSheet(); break;
      case 'week-card': weekSheet(); break;
      case 'week-close': {
        var wrs = roomState();
        try { localStorage.setItem('jaksim301:week-closed:' + App.room + ':' + (wrs ? wrs.today : App.todayKey), '1'); } catch (e) {}
        closeSheet(); render();
        break;
      }
      case 'ping': pingSheet(); break;
      case 'ping-care': pingSheet(true); break;
      case 'ping-quick': {
        var pq = document.getElementById('pingNote');
        if (pq) { pq.value = el.getAttribute('data-note') || ''; pq.focus(); }
        break;
      }
      case 'ping-send': {
        var pn2 = document.getElementById('pingNote');
        Sync.send({ k: 'ping', note: V30.clean(pn2 ? pn2.value : '', 40), kind: 'check', from: App.role });
        track('ping');
        closeSheet();
        toast('오늘 인증 요청을 보냈어요', true);
        break;
      }
      case 'ping-close': App.pingClosedId = el.getAttribute('data-id') || ''; render(); break;
      case 'pause-open': pauseSheet(); break;
      case 'pause-send': {
        Sync.send({ k: 'pause_req', from: App.todayKey, days: 3, by: App.role });
        track('pause_req');
        closeSheet();
        toast('3일 쉼표를 제안했어요', true);
        break;
      }
      case 'pause-ok': {
        var prs = roomState();
        var pp = prs && prs.pausePending;
        if (!pp || pp.by === App.role) break;
        Sync.send({ k: 'pause_ok', ref: pp.id });
        track('pause_ok');
        toast('3일 쉼표를 시작해요 · 계약 끝이 3일 미뤄져요', true);
        break;
      }
      case 'pause-no': {
        var prs2 = roomState();
        var pp2 = prs2 && prs2.pausePending;
        if (!pp2) break;
        Sync.send({ k: 'pause_no', ref: pp2.id });
        toast(pp2.by === App.role ? '쉼표 제안을 취소했어요' : '지금은 계속하기로 했어요');
        break;
      }
      case 'report-open': reportSheet(); break;
      case 'rep-reason': {
        App.repReason = el.getAttribute('data-r') || '';
        var ri = document.getElementById('repReason');
        if (ri) ri.value = App.repReason;
        $$('#sheet .chip[data-r]').forEach(function (c) { c.classList.toggle('on', c.getAttribute('data-r') === App.repReason); });
        break;
      }
      case 'rep-send': {
        var rd = document.getElementById('repDate');
        var rr = document.getElementById('repReason');
        var reason = V30.clean(rr ? rr.value : '', 80);
        if (!reason) { toast('이유를 적어 주세요', false, 'error'); break; }
        Sync.send({ k: 'report', date: rd ? rd.value : '', reason: reason, kind: 'photo' });
        track('report');
        closeSheet();
        toast('신고·삭제 요청을 남겼어요 · 상대 화면에도 보여요', true);
        break;
      }
      case 'reward-photo': rewardPhotoSheet(); break;
      case 'album': albumSheet(); break;
      case 'album-print': printAlbum(); break;
      case 'notebook': notebookSheet(); break;   /* v3.9.5 : 인증 수첩 */
      case 'cardnews': cardNews(); break;
      case 'save-card': {
        var ci2 = Number(d.i) || 0;
        var cu = (App.cards || [])[ci2];
        if (!cu) break;
        var ca = document.createElement('a');
        ca.href = cu; ca.download = '작심삼공일_카드뉴스_' + (ci2 + 1) + '.png';
        document.body.appendChild(ca); ca.click(); ca.remove();
        toast((ci2 + 1) + '장을 저장했어요', true);
        break;
      }
      case 'funnel': funnelSheet(); break;
      case 'plan': planSheet(); break;
      case 'class-share': copyText(classShareText(), '반 단톡방에 붙일 문구를 복사했어요'); break;
      case 'class-report': {
        var crs = roomState();
        if (crs) copyText(classReportText(crs), '선생님께 보낼 완주 현황을 복사했어요');
        break;
      }
      case 'class-card': classCard(); break;
      case 'class-clear': clearClassInfo(); render(); toast('반 링크를 해제했어요'); break;
      case 'tpl': printTemplatesSheet(); break;
      case 'tpl-print': printTemplate(d.k); break;
      case 'whatsnew': whatsNewSheet(); break;
      case 'copy-summary': {
        var srs = roomState();
        if (srs) copyText(contractSummaryText(srs), '계약 요약을 복사했어요');
        break;
      }
      case 'ms-copy': {
        var mrs = roomState();
        if (mrs) {
          var dd = el.getAttribute('data-d') || '';
          copyText('[작심삼공일] ' + nameOf('challenger') + ' ' + dd + '일 채웠어요\n' +
            '「' + mrs.cfg.goal + '」 · 30일 중 ' + mrs.done + '일째\n' +
            '작심삼공일 · ' + vTitle() + ' ' + location.origin + location.pathname + '?ref=share', '축하 문구를 복사했어요');
        }
        break;
      }
      case 'memo-emoji': {
        var mi2 = document.getElementById('memoInput');
        if (mi2) {
          var e2 = el.getAttribute('data-e') || '';
          mi2.value = (mi2.value + ' ' + e2).trim().slice(0, 40);
          mi2.focus();
        }
        break;
      }
      case 'memo-quick': {
        var mq = document.getElementById('memoInput');
        if (mq) { mq.value = el.getAttribute('data-note') || ''; mq.focus(); }
        break;
      }
      case 'new': location.href = location.pathname + '?new=1' + (App.heroFlavor === 'pair' ? '&adult=1&pair=1' : (App.heroFlavor === 'adult' ? '&adult=1' : '')) + '&theme=' + App.theme; break;
      case 'new-with': {
        var gp = d.goal ? '&goal=' + encodeURIComponent(d.goal) : '';
        var ap = d.amt ? '&amt=' + Number(d.amt) : '';
        var pp = d.pass ? '&pass=' + Number(d.pass) : '';
        var tp = el.getAttribute('data-tk') ? '&tk=' + encodeURIComponent(el.getAttribute('data-tk')) : '';
        var adp = el.getAttribute('data-adult') === '1' ? '&adult=1' : '';
        var agp = App.packAge ? '&age=' + encodeURIComponent(App.packAge) : '';
        var cnp = el.getAttribute('data-cn') ? '&cn=' + encodeURIComponent(el.getAttribute('data-cn')) + '&sn=' + encodeURIComponent(el.getAttribute('data-sn') || '') : '';
        location.href = location.pathname + '?new=1&p=' + (d.preset || 'parent') + gp + ap + pp + tp + adp + cnp + agp + '&theme=' + App.theme;
        break;
      }
      case 'pack-age': App.packAge = AGE_KEYS.indexOf(d.age) >= 0 ? d.age : 'elem';
        if (adultAge(App.packAge)) track('pack_adult');   /* track 이 이 기기 퍼널도 함께 센다 */
        render(); break;
      case 'home-tab': setHomeTab(d.tab, false); break;
      /* v3.11 : 계정 로그인 · 내 계정 */
      case 'auth-open': {
        var aOpt = { tab: el.getAttribute('data-method') === 'email' ? 'email' : 'kakao' };
        /* 로그인 전에 만든 초안 화면에서 누르면 → 로그인 뒤 그 계약을 내 계정으로 올린다 */
        if (App.created && !App.created.ok && App.route === 'new') { aOpt.next = 'upload'; aOpt.room = App.created.id; }
        authSheetOpen(aOpt);
        break;
      }
      case 'auth-account': accountSheet(); break;
      case 'auth-consent': authSheetCollect(); App.authConsent = !App.authConsent; renderAuthSheet(); break;
      case 'auth-email-tab':
        authSheetCollect();
        if (!App.authConsent) { toast('동의에 체크해 주세요', false, 'error'); break; }
        App.authSheet.tab = 'email'; App.authSheet.msg = ''; renderAuthSheet();
        setTimeout(function () { var e = document.getElementById('authEmail'); if (e) { try { e.focus(); } catch (x) {} } }, 30);
        break;
      case 'auth-kakao': await authStartKakao(); break;
      case 'auth-email-go': await authDoEmail(); break;
      case 'auth-try-inapp': App.authSheet.tryInApp = true; renderAuthSheet(); break;
      case 'auth-claim': await authClaim(); break;
      case 'auth-leave': await authLeave(); break;
      case 'auth-logout': await authLogout(); break;
      case 'auth-myrooms-refresh': await Auth.refreshMyRooms(); accountSheet(); toast('목록을 새로고쳤어요'); break;
      case 'acct-delete-open': openDeleteSheet(); break;
      case 'acct-del-choice': if (App.delSheet) { App.delSheet.choice = el.getAttribute('data-v') === 'detach' ? 'detach' : 'delete'; renderDeleteSheet(); } break;
      case 'acct-del-next': if (App.delSheet) { App.delSheet.step = 2; App.delSheet.msg = ''; renderDeleteSheet(); } break;
      case 'acct-del-back': if (App.delSheet) { App.delSheet.step = 1; App.delSheet.msg = ''; renderDeleteSheet(); } break;
      case 'acct-del-back0': App.delSheet = null; try { closeSheet(); } catch (e) {} break;
      case 'acct-del-go': await doAccountDelete(); break;
      case 'open-myroom': {
        var mrRoom = el.getAttribute('data-room') || '';
        var mr = Auth.roomEntry(mrRoom);
        if (!mr) { toast('계약을 찾지 못했어요 — 목록을 새로고쳐 주세요', false, 'error'); break; }
        Auth.adoptKeys(mr);
        location.href = location.pathname + '?room=' + encodeURIComponent(mrRoom) + '&role=' + (mr.role === 'challenger' ? 'challenger' : 'sponsor') + '&theme=' + (mr.theme === 'receipt' ? 'receipt' : App.theme);
        break;
      }
      case 'pack-adult': App.adultAgesOpen = true; track('adult_open'); render();
        setTimeout(function () { var c = document.querySelector('[data-act="pack-age"][data-age="univ"]'); if (c) c.focus(); }, 30); break;
      case 'pack-cat': App.packCat = PACK_CATS.some(function (c) { return c.key === d.cat; }) ? d.cat : 'study'; render(); break;
      case 'mine-filter': App.mineFilter = d.filter === 'run' || d.filter === 'end' ? d.filter : 'all'; render(); break;
      case 'mine-manage': mineManageSheet(); break;
      case 'mine-forget':
        forgetMine(el.getAttribute('data-room'));
        closeSheet();
        render();
        toast('목록에서만 지웠어요');
        break;
      case 'banner-close': App.bannerClosed = true; render(); break;
      case 'help': App.lastHelp = Date.now(); helpSheet(); break;
      /* v3.5 : 1:1 오류 문의 (공통 support_* RPC) */
      /* v3.9.7 한 줄 후기 (첫 화면 후기 벽 · 모달 · 성공 순간 1회 부탁) */
      case 'rv-open': rvOpen(); break;
      case 'rv-reload': {
        var rvS0 = rvState(); rvS0.list = null; rvS0.err = '';
        rvWallPaint(); rvLoad();
        break;
      }
      case 'rv-star': {
        rvCollect();
        var rvS1 = rvState();
        rvS1.stars = Math.max(1, Math.min(5, Number(d.v) || 0));
        rvS1.sendErr = '';
        rvRenderSheet();
        break;
      }
      case 'rv-role': {
        rvCollect();
        rvState().role = String(d.v || '');
        rvState().sendErr = '';
        rvRenderSheet();
        break;
      }
      case 'rv-consent': {
        rvCollect();
        rvState().consent = (d.v === '1' || d.v === '0') ? d.v : '';
        rvState().sendErr = '';
        rvRenderSheet();
        break;
      }
      case 'rv-send': rvSend(); break;
      case 'rv-ask-go': {
        App.rvAsk = null;
        lsSetRV(RV_ASK_KEY);
        var rvA0 = document.getElementById('rvAsk'); if (rvA0 && rvA0.parentNode) rvA0.parentNode.removeChild(rvA0);
        rvOpen();
        break;
      }
      case 'rv-ask-close': {
        lsSetRV(RV_ASK_KEY);   /* 닫으면 다시 안 문습니다 */
        App.rvAsk = null;
        var rvA1 = document.getElementById('rvAsk'); if (rvA1 && rvA1.parentNode) rvA1.parentNode.removeChild(rvA1);
        break;
      }
      case 'support': Support.open('form'); break;
      case 'sp-cat':
        if (d.c) { Support.grab(); Support.cat = d.c; Support.render(); }
        break;
      case 'sp-photo-del':
        Support.grab();
        Support.err = '';
        Support.photos.splice(Math.max(0, Number(d.i) || 0), 1);
        Support.render();
        break;
      case 'sp-send': Support.send(); break;
      case 'sp-list': Support.grab(); Support.listSheet(); break;
      case 'sp-item': Support.itemSheet(d.no); break;
      case 'install-guide': installGuideSheet(); break;
      case 'my-link': myLinkSheet(); break;
      case 'my-link-copy': {
        var ml = App.myLink || '';
        if (!ml) break;
        await copyText(ml, '내 링크를 복사했어요');
        break;
      }
      case 'my-link-share': {
        var ml2 = App.myLink || '';
        if (!ml2) break;
        if (navigator.share) {
          try { await navigator.share({ title: '작심삼공일 · 내 화면 링크', text: '[작심삼공일] 내 화면 링크\n' + ml2 }); return; }
          catch (e) { if (e && e.name === 'AbortError') return; }
        }
        await copyText(ml2, '공유가 안 돼서 링크를 복사했어요');
        break;
      }
      case 'export-json': exportJSON(); break;
      case 'export-csv': exportCSV(); break;
      case 'print-contract': printContract(); break;
      case 'qr-print': printQrCard(d.k); break;
      case 'export-text': exportText(); break;
      case 'share-card': makeProgressCard(true); break;
      case 'share-card-save': makeProgressCard(false, el.getAttribute('data-ref') || 'brag'); break;
      case 'cheer-sticker': {
        var sk = el.getAttribute('data-st') || '';
        App.cheerSticker = App.cheerSticker === sk ? '' : sk;
        renderCheerStickerState();
        break;
      }
      case 'nudge-close':
        App.nudgeClosedId = el.getAttribute('data-id') || '';
        render();
        break;
      case 'nudge-reply': {
        var back = roomState();
        var toFrom = el.getAttribute('data-to');
        var txt = toFrom === 'sponsor' ? replyNote(back) : '고마워요, 오늘도 할게요!';
        Sync.send({ k: 'nudge', from: App.role, note: txt.slice(0, 20) });
        toast('답장을 보냈어요 · ' + txt, true);
        try { navigator.vibrate && navigator.vibrate(25); } catch (e) {}
        var st2 = App.st;
        if (st2 && st2.nudges && st2.nudges.length) App.lastNudgeId = st2.nudges[st2.nudges.length - 1].id;
        render();
        break;
      }
      case 'pledge-next': {
        if (App.pledgeStep === 2 && !App.pledgeAgree) { toast('위 네모를 눌러 체크해 주세요'); break; }
        var pnRs = roomState();
        var pnLetter = needLetterStep(pnRs);
        if (pnLetter && App.pledgeStep === 3) {
          /* v3.4 : 편지 단계 — 200자를 채워야 서명으로 */
          var pnT = document.getElementById('pledgeLetter');
          var pnV = cleanLetter(pnT ? pnT.value : App.letterDraft);
          if (!letterOk(pnV)) { letterNudge('pledgeLetter'); break; }
          Sync.send({ k: 'letter', text: pnV });
          track('letter');
          App.letterDraft = '';
          letterDraftSet('');
          App.letterSentInPledge = true;
        }
        App.pledgeStep = Math.min(pnLetter || App.letterSentInPledge ? 4 : 3, (App.pledgeStep || 1) + 1);
        signSheet();
        break;
      }
      case 'pledge-back':
        App.pledgeStep = Math.max(1, (App.pledgeStep || 1) - 1);
        signSheet();
        break;
      case 'pledge-agree':
        App.pledgeAgree = !App.pledgeAgree;
        signSheet();
        break;
      case 'rec-fill':
        if (App.draft) { App.draft.perDay = 5000; App.draft.passDays = 27; App.draft.custom = false; }
        render();
        toast('추천값으로 맞췄어요');
        break;
      case 'demo':
        location.href = location.pathname + '?room=demo301&role=challenger&theme=' + App.theme;
        break;
      case 'theme': setTheme(d.theme); break;
      case 'pick-theme': {
        if (App.draft) App.draft.theme = d.theme;
        setTheme(d.theme);
        break;
      }
      case 'pick-preset': {
        var prevP = PRESETS[(App.draft && App.draft.preset) || 'parent'] || PRESETS.parent;
        var nk = d.preset;
        var dd0 = App.draft || (App.draft = newDraft(nk));
        var wasDefaultGoal = !dd0.goal || dd0.goal === prevP.examples[0];
        dd0.preset = nk;
        if (wasDefaultGoal) dd0.goal = PRESETS[nk].examples[0];
        vDraftNames(dd0);        /* v3.9.6 : 성인·내기는 이름도 비워 두고 placeholder 로 */
        render();
        break;
      }
      case 'amount':
        App.draft.ticket = '';
        if (d.amt === 'custom') { App.draft.custom = true; if (!App.draft.perDay) App.draft.perDay = 30000; }
        else { App.draft.custom = false; App.draft.perDay = Number(d.amt); }
        render();
        if (App.draft.custom) { var ci = document.getElementById('customAmt'); if (ci) { ci.focus(); ci.select(); } }
        break;
      case 'ticket-toggle': {
        if (!App.draft) break;
        var tOn = !(Number(App.draft.perDay) === 0);
        App.draft.ticket = tOn ? (App.draft.ticket || '') : '';
        App.draft.perDay = tOn ? 0 : 5000;
        App.draft.custom = tOn;
        render();
        var ti = document.getElementById('ticketInput');
        if (ti) ti.focus();
        break;
      }
      case 'verify': App.draft.verify = d.verify; render(); break;
      case 'pass': App.draft.passDays = Number(d.pass); render(); break;
      case 'example':
        App.draft.goal = el.getAttribute('data-ex');
        App.draft.adult = adultAge(App.packAge);
        vDraftNames(App.draft);
        if (el.getAttribute('data-tk')) { App.draft.ticket = el.getAttribute('data-tk'); App.draft.perDay = 0; App.draft.custom = true; }
        else if (el.getAttribute('data-amt')) { App.draft.ticket = ''; App.draft.perDay = Number(el.getAttribute('data-amt')); App.draft.custom = false; }
        if (el.getAttribute('data-pass')) App.draft.passDays = Number(el.getAttribute('data-pass'));
        if (el.getAttribute('data-cn')) {
          App.draft.names.challenger = el.getAttribute('data-cn');
          App.draft.names.sponsor = el.getAttribute('data-sn') || '';
        }
        render();
        break;
      case 'sigclear': {
        var sc = document.getElementById('sig');
        if (sc) {
          var ctx = sc.getContext('2d');
          ctx.clearRect(0, 0, sc.width, sc.height);
          var box = document.getElementById('signBox');
          if (box) box.classList.remove('has-ink');
          App.sigDrawn = false; App.sigData = null;
        }
        break;
      }
      case 'create': createContract(true); break;
      case 'create-nosig': createContract(false); break;
      case 'copy-invite': copyInvite(); break;
      case 'save-contract': track('card_save'); makeContractCard(); break;
      case 'retry-create': retryCreate(true); break;
      case 'enter-room':
        if (App.created) location.href = location.pathname + '?room=' + App.created.id + '&role=' + (App.created.own || 'challenger') + '&theme=' + App.theme;
        break;
      case 'tab': App.tab = d.tab; App.toolsOpen = false; App.folds = {}; render(); window.scrollTo(0, 0); break;   /* v3.9.3 : 탭을 옮기면 더보기 메뉴는 접는다 */
      case 'day': daySheet(Number(d.day)); break;
      case 'check':
        if (kakaoLocked()) { try { sessionStorage.removeItem('jaksim301:kakao-stay'); } catch (e) {} App.kakaoStay = false; render(); toast('인증은 브라우저로 연 뒤에 할 수 있어요', true); break; }
        checkSheet(); break;
      case 'kakao-stay': try { sessionStorage.setItem('jaksim301:kakao-stay', '1'); } catch (e) {} App.kakaoStay = true; render(); break;
      case 'kakao-gate': try { sessionStorage.removeItem('jaksim301:kakao-stay'); } catch (e) {} App.kakaoStay = false; render(); break;
      case 'kakao-copy': { try { await navigator.clipboard.writeText(location.href); toast('주소를 복사했어요 · 사파리·크롬 주소창에 붙여 넣어 주세요', true); } catch (e) { toast('주소창의 주소를 길게 눌러 복사해 주세요'); } break; }
      case 'skip': skipConfirm(); break;
      case 'defer': deferConfirm(); break;
      case 'hold-open': holdSheet(); break;
      case 'hold-send': sendHold(); break;
      case 'holdoff-open': holdOffSheet(); break;
      case 'holdoff-quick': { var hq = document.getElementById('holdOffNote'); if (hq) { hq.value = el.getAttribute('data-note') || ''; hq.focus(); } break; }
      case 'holdoff-send': sendHoldOff(); break;
      case 'week-card-save': makeWeekCard(false); break;
      case 'week-card-share': makeWeekCard(true); break;
      case 'defer-yes': closeSheet(); deferToday(); break;
      case 'skip-yes': closeSheet(); skipToday(); break;
      case 'undo': undoConfirm(); break;
      case 'undo-yes': undoToday(); break;
      case 'nudge': nudgeSheet(); break;
      case 'nudge-quick': {
        var nq = document.getElementById('nudgeNote');
        if (nq) { nq.value = el.getAttribute('data-note') || ''; nq.focus(); }
        break;
      }
      case 'nudge-send': {
        var ne = document.getElementById('nudgeNote');
        sendNudge(ne ? ne.value : '');
        break;
      }
      case 'cheer-open': cheerSheet(el.getAttribute('data-date')); break;
      case 'cheer-quick': {
        var cq = document.getElementById('cheerNote');
        if (cq) { cq.value = el.getAttribute('data-note') || ''; cq.focus(); }
        break;
      }
      case 'cheer-save': {
        var ce = document.getElementById('cheerNote');
        sendCheer(el.getAttribute('data-date'), ce ? ce.value : '');
        break;
      }
      case 'sign-open': App.pledgeStep = 1; App.pledgeAgree = false; App.letterSentInPledge = false; signSheet(); break;
      case 'sign-later': App.signSkipped = true; closeSheet(); render(); break;
      case 'sign-save': saveSign(); break;
      case 'first-sign-agree': {
        App.pledgeAgree = !App.pledgeAgree;
        el.classList.toggle('on', App.pledgeAgree);
        el.setAttribute('aria-checked', App.pledgeAgree ? 'true' : 'false');
        var fsBox = el.querySelector('.cbox');
        if (fsBox) fsBox.innerHTML = App.pledgeAgree ? ic('check', 14) : '';   /* 다시 그리지 않는다 — 그린 서명이 지워지지 않게 */
        break;
      }
      case 'first-sign-save': saveFirstSign(); break;
      case 'first-sign-later':
        /* 서명 없이는 인증·도장을 남기지 않는다 — 고른 사진·메모는 버리고 오늘 카드로 */
        App.pendingCheck = false; App.pendingPhoto = null; App.pendingSrc = ''; App.pendingMemo = ''; App.pendingApprove = '';
        App.pledgeAgree = false;
        closeSheet(); render();
        toast(App.role === 'sponsor' ? '서명하면 확인 도장을 찍을 수 있어요' : '서명하면 인증할 수 있어요');
        break;
      case 'sigclear2': {
        var sc2 = document.getElementById('sig2');
        if (sc2) {
          sc2.getContext('2d').clearRect(0, 0, sc2.width, sc2.height);
          var b2 = document.getElementById('signBox2');
          if (b2) b2.classList.remove('has-ink');
        }
        break;
      }
      case 'received': {
        var rrs = roomState(); if (!rrs) break;
        openSheet(
          '<div class="sheet-head"><h3>보상을 받았나요?</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
          '<p class="slead">' + esc(josa(nameOf('sponsor'), '이', '가')) + ' 준 ' + won(extraPay(rrs).total) + '원을 받았다면 눌러 주세요. ' + esc(nameOf('sponsor')) + ' 화면에도 보여요.</p>' +
          (!rrs.reward && !rrs.over ? '<p class="soft-note">' + ic('clock', 14) + ' 아직 30일이 안 끝났어요. 정말 받았을 때만 눌러요.</p>' : '') +
          '<button class="cta" data-act="received-save">' + ic('check', 16) + ' 받았어요</button>' +
          '<button class="gbtn" data-act="close">아직이에요</button>'
        );
        break;
      }
      case 'received-save': {
        var rrs2 = roomState();
        Sync.send({ k: 'received', amount: rrs2 ? extraPay(rrs2).total : 0 });   /* 화면에 보인 금액(추가 보상 포함)과 같은 값 */
        closeSheet();
        toast('받았다고 표시했어요', true);
        track('received');
        break;
      }
      case 'partial': partialSheet(); break;
      case 'partial-save': {
        var pa = document.getElementById('partialAmt');
        var pn = document.getElementById('partialNote');
        var amt = parseInt(String(pa ? pa.value : '').replace(/[^0-9]/g, ''), 10);
        if (isNaN(amt) || amt < 0) { toast('실제로 건넨 금액을 적어주세요', false, 'error'); return; }
        if (amt > 10000000) { toast('1,000만원 이하로 적어 주세요', false, 'error'); return; }
        var prs = roomState();
        if (prs && amt > prs.saved) toast('약속 금액보다 ' + won(amt - prs.saved) + '원 많아요 · 그래도 기록할게요');
        Sync.send({ k: 'reward', kind: 'partial', amount: amt, note: (pn ? pn.value : '').trim().slice(0, 24) });
        track('partial');
        closeSheet();
        toast('부분 보상을 기록했어요', true);
        break;
      }
      case 'cam-open': Cam.open(); break;
      case 'cam-close': Cam.close(); break;
      case 'cam-shot': Cam.shot(); break;
      case 'cam-flip': Cam.flip(); break;
      case 'remind': remindSheet(); break;
      case 'remind-skip': try { localStorage.setItem('jaksim301:remind-skip:' + App.room, '1'); } catch (e) {} render(); break;
      case 'remind-time': saveRemind({ time: d.time }); remindSheet(); break;
      case 'remind-ics': saveRemind({}); Remind.ics(); break;
      case 'nob-push': {
        /* 권한을 받은 뒤에만 켠다 — 거부면 시트를 닫지 않고 그 자리에서 캘린더로 안내 */
        var okn = await Remind.askPermission(true);
        if (okn) { saveRemind({ on: true }); toast('기기 알림을 켰어요 · ' + (Remind.get(App.room).time) + '에 확인해요', true); }
        else { App.notifyDenied = true; toast('이 폰에선 알림이 안 돼요 · 캘린더에 넣어 주세요', true); }
        notifyOnboardSheet(false);
        break;
      }
      case 'notify-onboard': notifyOnboardSheet(false); break;
      case 'open-external': {
        /* 카톡 인앱 → 기본 브라우저(사파리·크롬)로 같은 주소 열기 */
        /* v3.10.6 (P0 · 폴드7 실기기) : 진입 때 #k= 열쇠를 주소창에서 지우므로 location.href 에는 열쇠가 없다.
           이 방에 저장한 내 역할 열쇠를 다시 붙여 넘긴다 — 안 붙이면 바깥 브라우저에서 「이 링크로는 열 수 없어요」 */
        var exUrl = location.href.split('#')[0];
        try {
          var exTk = App.room && App.room !== 'demo301' ? tokenStore(App.room)[App.role] : '';
          if (exTk && /^[A-Za-z0-9_-]{16,200}$/.test(exTk)) exUrl += '#k=' + exTk;
        } catch (e) {}
        if (App.kakao) location.href = 'kakaotalk://web/openExternal?url=' + encodeURIComponent(exUrl);
        else { try { navigator.clipboard.writeText(exUrl); } catch (e) {} toast('주소를 복사했어요 · ⋮ 메뉴에서 다른 브라우저로 열어 주세요', true); }
        break;
      }
      case 'remind-on': {
        var okp = await Remind.askPermission(true);
        if (okp) { saveRemind({ on: true }); toast('기기 알림을 켰어요 · ' + (Remind.get(App.room).time) + '에 확인해요', true); }
        else { App.notifyDenied = true; toast('이 폰에선 알림이 안 돼요 · 캘린더에 넣어 주세요', true); }
        remindSheet();
        break;
      }
      case 'remind-late': { var lv = Remind.get(App.room) || {}; saveRemind({ late: lv.late === false }); remindSheet(); break; }
      case 'remind-freq': saveRemind({ freq: d.freq === 'two' ? 'two' : 'daily' }); remindSheet(); break;
      case 'remind-quiet': { var qv = Remind.get(App.room) || {}; saveRemind({ quiet: qv.quiet !== true }); remindSheet(); break; }
      case 'remind-hide': { var hv = Remind.get(App.room); saveRemind({ hide: !Remind.hidden(hv) }); remindSheet(); break; }
      case 'remind-off': saveRemind({ on: false }); toast('기기 알림을 껐어요'); remindSheet(); break;
      case 'retry-open':
        Sync._retryN = 0; Sync.status = 'init'; render(); Sync.retry();
        break;
      case 'dismiss-fail':
        App.syncError = null;
        if (Sync.status === 'error') Sync.status = 'live';
        render();
        break;
      case 'retry-sync': {
        App.syncError = null;
        if (Sync.status === 'error') Sync.status = 'local';
        render();
        Sync.push();
        toast('다시 보내는 중…');
        break;
      }
      case 'takeover': takeoverSheet(); break;
      case 'takeover-yes': {
        var tr = App.role;
        if (setOwn(App.room, tr)) {
          App.signSkipped = false;
          closeSheet();
          Sync.token = pickToken(App.room, tr);
          render(); window.scrollTo(0, 0);
          toast('이 기기를 ' + nameOf(tr) + ' 기기로 바꿨어요', true);
        } else { closeSheet(); toast('이 역할의 열쇠가 없어서 바꿀 수 없어요'); }
        break;
      }
      case 'lower-goal': {
        var lrs = roomState(); if (!lrs) break;
        startNext(Math.max(1, Math.min(30, lrs.maxPossible)));
        break;
      }
      case 'open-mine': {
        var mRoom = el.getAttribute('data-room');
        var mRole = normalizeRole(el.getAttribute('data-role'));
        if (mRoom) location.href = location.pathname + '?room=' + encodeURIComponent(mRoom) + '&role=' + mRole + '&theme=' + App.theme;
        break;
      }
      case 'share-invite': shareInvite(); break;
      case 'share-app': shareApp(); break;
      /* v3.8.2 J3·J4 */
      case 'share-witness': shareToGrandchild(); break;
      case 'share-parent':
        try { localStorage.setItem('jaksim301:sp7:' + App.room, '1'); } catch (e) {}
        await shareApp('share-parent');
        render();
        break;
      case 'share-parent-off':
        try { localStorage.setItem('jaksim301:sp7:' + App.room, '1'); } catch (e) {}
        render();
        toast('알겠어요 · 다시 보여 드리지 않아요');
        break;
      case 'install': {
        if (App.installEvent) {
          App.installEvent.prompt();
          App.installEvent = null;
          try { localStorage.setItem('jaksim301:installed', '1'); } catch (e) {}
          render();
        }
        break;
      }
      case 'install-close': App.installClosed = true; try { localStorage.setItem('jaksim301:install-x', '1'); } catch (e) {} render(); break;
      case 'reload-app':
        /* 안심핑#112 : 새 워커가 실제로 넘겨받은 뒤(controllerchange) 한 번만 새로고침 — 1.5초 안전장치 */
        var reloaded = false;
        var reloadOnce = function () { if (reloaded) return; reloaded = true; location.reload(); };
        try {
          if (navigator.serviceWorker) {
            navigator.serviceWorker.addEventListener('controllerchange', reloadOnce);
            navigator.serviceWorker.getRegistration().then(function (r) { if (r && r.waiting) r.waiting.postMessage({ type: 'SKIP_WAITING' }); else reloadOnce(); });
          }
        } catch (e) {}
        setTimeout(reloadOnce, 1500);
        break;
      case 'allow-album':
        if (App.draft) { App.draft.allowAlbum = !App.draft.allowAlbum; render(); }
        break;
      case 'startday':
        if (App.draft) { App.draft.startTomorrow = el.getAttribute('data-start') === '1'; render(); }
        break;
      case 'role': roleSheet(); break;
      case 'set-role': {
        App.role = d.role;
        try { history.replaceState(null, '', location.pathname + '?room=' + App.room + '&role=' + App.role + '&theme=' + App.theme); } catch (e) {}
        closeSheet(); render(); window.scrollTo(0, 0);
        break;
      }
      case 'switch-role': {
        App.role = App.role === 'sponsor' ? 'challenger' : 'sponsor';
        try { history.replaceState(null, '', location.pathname + '?room=' + App.room + '&role=' + App.role + '&theme=' + App.theme); } catch (e) {}
        render(); window.scrollTo(0, 0);
        break;
      }
      case 'switch-to-challenger':
        App.role = 'challenger';
        try { history.replaceState(null, '', location.pathname + '?room=' + App.room + '&role=challenger&theme=' + App.theme); } catch (e) {}
        render(); window.scrollTo(0, 0);
        break;
      case 'submit-check': if (kakaoLocked()) { toast('인증은 브라우저로 연 뒤에 할 수 있어요', true); break; } submitCheck(); break;
      case 'close': closeSheet(); break;
      case 'pay': paySheet(d.method); break;
      case 'copy-amount': {
        if (!(await copyText(String(d.amt), '금액을 복사했어요'))) toast(won(d.amt) + '원');
        break;
      }
      case 'open-app': {
        var scheme = String(el.getAttribute('data-scheme') || '');
        /* V32-012 : 앱 열기는 토스·카카오페이 두 가지 주소만 */
        if (!/^(supertoss:\/\/send\?amount=\d{1,8}|kakaopay:\/\/)$/.test(scheme)) { toast('이 링크로는 앱을 열 수 없어요'); break; }
        try { location.href = scheme; } catch (e) {}
        setTimeout(function () { toast('앱이 없다면 스토어에서 설치해 주세요'); }, 1200);
        break;
      }
      case 'bonus':
        App.draft.bonus = (App.draft.bonus === d.bonus) ? '' : d.bonus;
        render();
        break;
      case 'tiers-toggle': App.draft.tiers = !App.draft.tiers; render(); break;
      case 'match': App.draft.match = Number(d.match) || 0; render(); break;
      case 'split-set': {
        var spv = String(d.split || '').split('-').map(Number);
        if (spv.length === 3) { try { localStorage.setItem('jaksim301:split:' + App.room, spv.join('-')); } catch (e) {} track('split_set'); }
        render();
        break;
      }
      case 'cert': track('cert_save'); makeCertificate(false); break;
      case 'cert-share': track('share'); makeCertificate(true); break;
      /* v3.5 : 인쇄물 — 인증서·미달 영수증·소원권 */
      case 'cert-print': printCertificate(); break;
      case 'miss-print': printMissReceipt(); break;
      case 'wish-print': printWishes(); break;
      case 'reward':
        Sync.send({ k: 'reward', by: App.role });
        track('reward');
        toast('보상 도장을 찍었어요', true);
        try { navigator.vibrate && navigator.vibrate([12, 40, 18]); } catch (e) {}
        break;
      case 'reward-undo': {
        var rus = roomState();
        openSheet(
          '<div class="sheet-head"><h3>보상 도장을 취소할까요?</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
          '<p class="slead">도장 기록은 지워지지만, 아이가 남긴 ‘받았어요’ 표시는 그대로 남아요.' + (rus && rus.received ? ' 지금 받았어요 표시가 있어요.' : '') + '</p>' +
          '<button class="cta danger" data-act="reward-undo-yes">도장 취소</button>' +
          '<button class="gbtn" data-act="close">그대로 두기</button>'
        );
        break;
      }
      case 'reward-undo-yes':
        Sync.send({ k: 'reward-undo' });
        closeSheet();
        toast('보상 도장을 취소했어요');
        break;
      case 'next30': track('next30'); startNext(); break;
      /* V32-106~111 : 부모 확인 도장 */
      case 'approve': sendApprove(el.getAttribute('data-date'), false); break;
      case 'approve-undo': sendApprove(el.getAttribute('data-date'), true); break;
      case 'approve-resend': Sync.resendFailed(); toast('다시 보내 볼게요'); break;   /* v3.9.4 P0-2 */
      /* V32-121~122 : 소원권 사용 */
      case 'wish-use': {
        var wrs0 = roomState();
        if (!wrs0 || (wrs0.wishLeft || 0) < 1) { toast('쓸 수 있는 소원권이 없어요'); break; }
        Sync.send({ k: 'wish_used', n: 1 });
        track('wish_used');
        toast('소원권 1장 사용 · 남은 ' + Math.max(0, (wrs0.wishLeft || 0) - 1) + '장', true);
        break;
      }
      /* V32-117~120 : 형제·자매 팀 */
      case 'team-open': teamSheet(); break;
      case 'team-link': {
        var tp = el.getAttribute('data-room');
        if (tp && tp !== App.room) {
          setTeamLink(App.room, tp);
          closeSheet();
          render();
          toast('형제 계약과 이었어요', true);
        }
        break;
      }
      case 'team-unlink': clearTeamLink(App.room); render(); toast('형제 팀 이어 두기를 해제했어요'); break;
      /* V32-112~116 : 가족 증인 */
      case 'witness-open': V34.witnessSheet(); break;
      /* v3.4 : 증인 링크 여러 개 · 복구 코드 · 서버 알림 */
      case 'wl-add': V34.addWitness(); break;
      case 'wl-revoke': V34.revokeAsk(d.id); break;
      case 'wl-revoke-yes': V34.revokeWitness(d.id); break;
      case 'wl-extend': V34.extendWitness(d.id); break;
      case 'wl-copy': { var wlT = (tokenStore(App.room).wlinks || {})[d.id]; if (wlT) openSheet(witnessShareHtml(wlT, true)); break; }
      case 'recovery-open': V34.recoverySheet(); break;
      case 'recovery-make-yes': V34.makeRecovery(); break;
      case 'recovery-copy': copyText(App.recoveryText || '', '복구 코드를 복사했어요 · 안전한 곳에 보관하세요'); break;
      case 'recover-open': V34.recoverOpen(); break;
      case 'recover-go': V34.recoverGo(); break;
      case 'promo-off': try { localStorage.setItem('jaksim301:promo-off', '1'); } catch (e) {} var pl = document.querySelector('.promo-line'); if (pl) pl.remove(); break;
      case 'spush-on': V34.subscribe(false).then(function () { V34.fillPushBox(); if (isWitness()) render(); }); break;
      case 'spush-off': V34.unsubscribe().then(function () { V34.fillPushBox(); if (isWitness()) render(); }); break;
      case 'witness-copy': {
        var wtxt = witnessSummaryText();
        if (App.witnessLink) wtxt += '\n\n증인 링크: ' + App.witnessLink;
        copyText(wtxt, '증인에게 보낼 요약을 복사했어요');
        break;
      }
      case 'witness-share': {
        var wmsg = witnessSummaryText();
        if (App.witnessLink) wmsg += '\n\n증인 링크: ' + App.witnessLink;
        if (navigator.share) { try { await navigator.share({ title: '작심삼공일 · 가족 증인 초대', text: wmsg }); break; } catch (e) { if (e && e.name === 'AbortError') break; } }
        copyText(wmsg, '초대 문구를 복사했어요');
        break;
      }
      case 'witness-note': sendWitnessNote(); break;
      case 'witness-chip': {
        var wnEl = document.getElementById('witnessNote');
        if (wnEl) wnEl.value = d.note || '';
        sendWitnessNote();
        break;
      }
      case 'calm-share': {
        var crs = roomState(); if (!crs) break;
        var ct = calmText(crs);
        track('calm_share');
        if (navigator.share) { try { await navigator.share({ text: ct }); break; } catch (e) { if (e && e.name === 'AbortError') break; } }
        await copyText(ct, '자랑 글을 복사했어요');
        break;
      }
      case 'witness-brag': {
        var brs = roomState(); if (!brs) break;
        var bt = bragText(brs);
        track('witness_brag');
        if (navigator.share) { try { await navigator.share({ text: bt }); break; } catch (e) { if (e && e.name === 'AbortError') break; } }
        await copyText(bt, '자랑 글을 복사했어요 · 가족 단톡방에 붙여 넣어 보세요');
        break;
      }
      /* V32-129~130 : 30일 뒤 편지 */
      case 'letter-open': letterSheet(); break;
      case 'letter-save': {
        var lt0 = document.getElementById('letterText');
        var ltxt = cleanLetter(lt0 ? lt0.value : '');
        if (!letterOk(ltxt)) { letterNudge('letterText'); break; }
        Sync.send({ k: 'letter', text: ltxt });
        track('letter');
        App.letterDraft = '';
        letterDraftSet('');
        closeSheet();
        toast('편지를 잠갔어요 · 30일이 끝나는 날 열려요', true);
        break;
      }
      case 'letter-prompt': {
        var lpT = document.getElementById(el.dataset.for);
        var lpP = LETTER_PROMPTS[Number(el.dataset.i)];
        if (!lpT || !lpP) break;
        var lpAdd = lpT.value ? lpP[1] : lpP[1].replace(/^\n/, '');
        lpT.value = (lpT.value + lpAdd).slice(0, LETTER_MAX);
        lpT.dispatchEvent(new Event('input'));
        try { lpT.focus(); lpT.setSelectionRange(lpT.value.length, lpT.value.length); } catch (e) {}
        break;
      }
      /* V32-059 : 겨울방학 챌린지 띠 닫기 */
      case 'challenge-close': App.challengeClosed = true; try { localStorage.setItem('jaksim301:challenge-close', App.todayKey); } catch (e) {} render(); break;
      case 'reset-room': resetSheet(); break;
      case 'reset-confirm': resetConfirmSheet(); break;
      case 'delete-confirm': deleteConfirmSheet(); break;
      case 'reset-records': resetRecords(); break;
      case 'delete-room': deleteRoom(); break;
    }
  }

  /* A1 : 건너뛰기는 인증 버튼 바로 아래라 잘못 누르기 쉽다 — 한 번 묻는다 */
  function skipConfirm() {
    if (v394syncDay()) { closeSheet(); return; }   /* v3.9.4 P0-1 */
    var rs = roomState(); if (!rs || !rs.todayDay) return;
    if (rs.over || rs.skipLeft <= 0) { skipToday(); return; }
    openSheet(
      '<div class="sheet-head"><h3>오늘 건너뛸까요?</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<p class="slead">건너뛰면 남는 횟수: ' + Math.max(0, rs.skipLeft - 1) + '번.' + (rs.streak > 0 ? ' 연속 ' + rs.streak + '일 기록은 여기서 끊겨요.' : '') + ' 오늘 알림도 더 오지 않아요.</p>' +
      '<button class="cta" data-act="skip-yes">오늘 건너뛰기</button>' +
      '<button class="ghost" data-act="close">아니요, 인증할게요</button>'
    );
  }
  /* v3.9b 킥1 : 오늘 미루기 — 내일(~3일 안) 2칸 */
  function deferConfirm() {
    if (v394syncDay()) { closeSheet(); return; }   /* v3.9.4 P0-1 */
    var rs = roomState(); if (!rs || !rs.todayDay) return;
    if (rs.deferUsed && !rs.pendingDefer) { toast('미루기는 계약에 한 번만 쓸 수 있어요'); return; }   /* v3.9.4 P0-3 */
    if (rs.pendingDefer || rs.skipLeft <= 0 || rs.todayDay.i >= 30) { skipConfirm(); return; }
    var due = addDays(rs.todayDay.date, 3);
    openSheet(
      '<div class="sheet-head"><h3>오늘은 미루고 내일 2칸?</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<ul class="defer-rules">' +
        '<li><b>내일 2칸</b><span>' + fmtMD(addDays(rs.todayDay.date, 1)) + '~' + fmtMD(due) + ' 중 하루, 인증 한 번으로 오늘 몫까지 2칸</span></li>' +
        '<li><b>갚으면</b><span>연속 ' + rs.streak + '일 그대로 · 건너뛰기 ' + rs.skipLeft + '번 그대로</span></li>' +
        '<li><b>못 갚으면</b><span>' + fmtMD(due) + '이 지나면 건너뛰기 1번이 쓰이고 연속이 끊겨요</span></li>' +
      '</ul>' +
      /* v3.9.3 (킬러 테스트 P1) : 버전 안내·'그냥 건너뛰기' 도피처를 뺐다 — 미루기 아니면 오늘 하기, 둘 중 하나 */
      '<p class="fineprint">미루기는 계약에 한 번만 쓸 수 있어요 · 정산은 실제 인증한 날만큼이에요</p>' +
      '<button class="cta" data-act="defer-yes">오늘 미루기 · 내일 2칸</button>' +
      '<button class="ghost" data-act="close">아니요, 오늘 할게요</button>'
    );
  }
  function deferToday() {
    if (v394syncDay()) { closeSheet(); return; }   /* v3.9.4 P0-1 : 확인 시트를 연 채 자정이 넘은 경우 */
    var rs = roomState(); if (!rs || !rs.todayDay) return;
    if (rs.over) { toast('종료된 계약에는 기록을 더할 수 없어요'); return; }
    if (rs.pendingDefer) { toast('갚을 미룬 날이 이미 있어요'); return; }
    if (rs.deferUsed) { toast('미루기는 계약에 한 번만 쓸 수 있어요'); return; }   /* v3.9.4 P0-3 */
    if (rs.skipLeft <= 0 || rs.todayDay.i >= 30) { toast('오늘은 미룰 수 없어요'); return; }
    var d = rs.todayDay.date;
    Sync.send({ k: 'skip', date: d, defer: 1, due: addDays(d, 3) });
    Remind.markDone();
    toast('오늘은 미뤘어요 · 내일 2칸이면 그대로 이어져요', true);
    try { navigator.vibrate && navigator.vibrate(20); } catch (e) {}
  }
  function skipToday() {
    if (v394syncDay()) { closeSheet(); return; }   /* v3.9.4 P0-1 */
    var rs = roomState(); if (!rs) return;
    if (rs.over) { toast('종료된 계약에는 기록을 더할 수 없어요'); return; }
    var allowance = 30 - rs.cfg.passDays;
    if (allowance <= 0) { toast('30일 모두 하는 약속이에요'); return; }
    if (rs.skipLeft <= 0) { toast('건너뛰기를 다 썼어요'); return; }
    Sync.send({ k: 'skip', date: rs.todayDay.date });
    Remind.markDone();
    toast('오늘은 건너뛰었어요 · 건너뛰기 ' + (rs.skipLeft - 1) + '번 남았어요');
    try { navigator.vibrate && navigator.vibrate(20); } catch (e) {}
  }

  /* v2.7 : 기록 취소는 사진까지 지우므로 한 번 더 묻는다 (실수로 누르면 되돌릴 수 없었다) */
  function undoConfirm() {
    var rs = roomState(); if (!rs || !rs.todayDay) return;
    var rec = rs.todayDay.rec || {};
    var isSkip = !!rec.skip, hasPh = !!(rec.check && rec.check.hasPhoto);
    openSheet(
      '<div class="sheet-head"><h3>' + (isSkip ? '건너뛰기를 취소할까요?' : '오늘 인증을 지울까요?') + '</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<p class="slead">' + (isSkip ? '오늘 다시 인증할 수 있게 돼요.' : (hasPh ? '오늘 사진과 메모가 지워지고, ' : '오늘 인증이 지워지고, ') + (isTicket(rs) ? '보상 칸 1칸이 빠져요.' : won(rs.cfg.perDay) + '원이 빠져요.') + ' 상대 화면에서도 사라져요.') + '</p>' +
      '<button class="cta danger" data-act="undo-yes">' + (isSkip ? '건너뛰기 취소' : '지우기') + '</button>' +
      '<button class="ghost" data-act="close">그대로 두기</button>'
    );
  }

  async function undoToday() {
    var rs = roomState(); if (!rs) return;
    if (rs.over) { toast('종료된 계약에는 기록을 바꿀 수 없어요'); return; }
    var date = rs.todayDay ? rs.todayDay.date : null;
    if (!date) return;
    Sync.send({ k: 'undo', date: date });
    closeSheet();
    toast('오늘 기록을 지웠어요');
    var res = await Photos.remove(date);
    if (!(res && res.ok)) toast('기록은 지웠지만 서버 사진은 남아 있을 수 있어요');
  }

  function sendNudge(note) {
    var now = Date.now();
    if (now - App.nudgeCooldown < 15000) {
      var left = Math.max(1, Math.ceil((15000 - (now - App.nudgeCooldown)) / 1000));
      toast(left + '초 뒤에 다시 보내요', false, 'error'); return;
    }
    var sendBtn = document.querySelector('[data-act="nudge-send"]');
    if (sendBtn && sendBtn.disabled) return;
    if (sendBtn) sendBtn.disabled = true;
    App.nudgeCooldown = now;
    var text = String(note || '').trim().slice(0, 20);
    if (!text) text = App.role === 'sponsor' ? nameOf('challenger') + ' 오늘도 화이팅!' : nameOf('sponsor') + ', 같이 가요!';
    Sync.send({ k: 'nudge', from: App.role, note: text });
    closeSheet();
    toast('찌르기를 보냈어요', true);
    try { navigator.vibrate && navigator.vibrate(25); } catch (e) {}
    var st = App.st;
    if (st && st.nudges && st.nudges.length) App.lastNudgeId = st.nudges[st.nudges.length - 1].id;
  }

  function renderCheerStickerState() {
    $$('.stk-chip').forEach(function (b) {
      var on = b.getAttribute('data-st') === App.cheerSticker;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  function sendCheer(date, note) {
    if (!date) return;
    var sendBtn = document.querySelector('[data-act="cheer-save"]');
    if (sendBtn && sendBtn.disabled) return;
    if (sendBtn) sendBtn.disabled = true;
    var st = App.cheerSticker || '';
    Sync.send({ k: 'cheer', date: date, note: String(note || '').trim().slice(0, 20), st: st });
    track('cheer');
    App.cheerSticker = '';
    closeSheet();
    toast(st ? stickerOf(st).label + ' · 칭찬을 보냈어요' : '하트를 보냈어요', true);
    try { navigator.vibrate && navigator.vibrate(25); } catch (e) {}
  }

  function saveSign() {
    var c = document.getElementById('sig2');
    var sig = c ? trimSignature(c) : null;
    if (!sig) { toast('네모 칸에 손가락으로 이름을 써 주세요'); return; }
    Sync.send({ k: 'sign', role: App.role, sig: sig });
    track('sign');
    App.signSkipped = false;
    App.pledgeStep = 1;
    App.pledgeAgree = false;
    App.letterSentInPledge = false;
    closeSheet();
    toast(App.role === 'challenger' ? '서명 완료! 이제 약속 시작이에요' : '서명을 남겼어요 · 계약이 한 걸음 더 완성됐어요', true);
    confetti(26);
    try { navigator.vibrate && navigator.vibrate([12, 40, 18]); } catch (e) {}
  }

  /* ---------------- 이벤트 ---------------- */
  /* v3.10.1 : 계약서 폼의 접는 항목 — 다시 그려도 펼친 상태를 기억한다 (toggle 은 버블링이 없어 capture) */
  document.addEventListener('toggle', function (e) {
    var t = e.target;
    if (!t || !t.getAttribute || !t.getAttribute('data-det')) return;
    App.det = App.det || {};
    App.det[t.getAttribute('data-det')] = t.open;
  }, true);
  document.addEventListener('click', function (e) {
    /* 펼친 항목 안에서 고르면(앨범 허용 끄기 등) 다시 그려도 펼친 채로 둔다 */
    try {
      var dt = e.target && e.target.closest && e.target.closest('details[data-det]');
      if (dt && dt.open && !(e.target.closest('summary'))) { App.det = App.det || {}; App.det[dt.getAttribute('data-det')] = true; }
    } catch (er) {}
  }, true);
  document.addEventListener('click', function (e) {
    var el = e.target.closest ? e.target.closest('[data-act]') : null;
    /* v3.7.3 : 나무 잎은 투명 판이 서로 겹친다 — 누른 점에서 가장 가까운 잎 몸통을 고른다 */
    if (el && el.classList && el.classList.contains('tl') && e.clientX) el = nearestLeaf(el, e.clientX, e.clientY);
    if (el) {
      e.preventDefault();
      act(el.dataset.act, el);
      return;
    }
    /* v3.9b P0-4 : 생태계 링크 — 횟수만 남기고 이동 (같은 창 이동은 통계가 나갈 시간을 잠깐 준다) */
    var eco = e.target.closest ? e.target.closest('a[data-eco]') : null;
    if (eco) {
      track('eco_' + eco.getAttribute('data-eco'));
      if (eco.target !== '_blank') {
        e.preventDefault();
        var to = eco.href;
        setTimeout(function () { location.href = to; }, 180);
      }
      return;
    }
    if (e.target && e.target.id === 'sheet') closeSheet();
  });

  /* v3.10.4 : 첫 화면 탭 — 왼쪽·오른쪽 화살표, Home·End 로 이동 (WAI-ARIA 탭 패턴) */
  document.addEventListener('keydown', function (e) {
    var t = e.target && e.target.closest && e.target.closest('.home-tabs [role="tab"]');
    if (!t) return;
    var keys = HOME_TABS.map(function (x) { return x.key; });
    var i = keys.indexOf(t.getAttribute('data-tab')), j = -1;
    if (e.key === 'ArrowRight') j = (i + 1) % keys.length;
    else if (e.key === 'ArrowLeft') j = (i + keys.length - 1) % keys.length;
    else if (e.key === 'Home') j = 0;
    else if (e.key === 'End') j = keys.length - 1;
    if (j < 0) return;
    e.preventDefault();
    setHomeTab(keys[j], true);
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { if (Cam.stream || (document.getElementById('camLayer') && !document.getElementById('camLayer').hidden)) Cam.close(); else closeSheet(); return; }
    /* V32-034 : div 로 만든 체크박스(앨범 허용)도 스페이스·엔터로 누를 수 있게 */
    if (e.key === ' ' || e.key === 'Enter') {
      var t = e.target;
      var cb = t && t.closest ? t.closest('[role="checkbox"][data-act]') : null;
      if (cb && cb.tagName !== 'BUTTON' && cb.getAttribute('tabindex') === '0') {
        e.preventDefault();
        act(cb.dataset.act, cb);
      } else {
        /* v3.5 : 나무 잎처럼 tabindex 로 누를 수 있게 만든 것도 Enter·Space 로 동작 */
        var kb = t && t.closest ? t.closest('[data-act][tabindex="0"]') : null;
        if (kb && kb.tagName !== 'BUTTON' && kb.tagName !== 'A' && !/^(INPUT|TEXTAREA|SELECT)$/.test(kb.tagName)) {
          e.preventDefault();
          act(kb.dataset.act, kb);
        }
      }
    }
  });

  /* ============================================================
     v3.0 — 화면·흐름·학원 B2B·보안 보완
     각 항목은 docs/V30_CHANGES.md 의 V30-xx 번호와 짝을 이룬다.
     ============================================================ */
  var V30 = {
    VERSION: '3.11.8',
    POLICY_REV: 'v3.11.6',   /* v3.11.8 : 방침·약관 문서의 개정 번호 — 내용이 바뀔 때만 올라간다(앱 버전과 별개) */
    CLASS_KEY: 'jaksim301:class',
    fs: function () {
      /* v3.3 : '아주 크게'(xlarge) 추가 — 조부모(증인) 화면용 (안심핑 어르신 모드 2단계) */
      /* v3.7.3 : 고른 적이 없으면 '크게'가 기본 — 보통(13px)이 오늘 탭 글자의 64%라 아이·부모 모두 읽기 힘들었다 */
      try { var f = localStorage.getItem('jaksim301:fs'); return f === 'normal' || f === 'xlarge' ? f : 'large'; } catch (e) { return 'large'; }
    },
    setFs: function (v) {
      var nv = v === 'large' || v === 'xlarge' ? v : 'normal';
      try { localStorage.setItem('jaksim301:fs', nv); } catch (e) {}
      V30.applyDom();
      render();
      toast(nv === 'xlarge' ? '글자를 아주 크게 했어요' : nv === 'large' ? '글자를 크게 했어요' : '글자를 보통으로 했어요');
    },
    /* v3.8 : 낮/밤 화면 — 잠금 없이 누구나 설정에서 바꾼다.
       v3.8.3 : 기기 설정 자동 따라가기를 되돌림 — 고른 적이 없으면 예전처럼 어두운 밤 화면. */
    dayMode: function () {
      try { return localStorage.getItem('jaksim301:day') === '1' ? 'on' : 'off'; } catch (e) { return 'off'; }
    },
    day: function () {
      return V30.dayMode() === 'on';
    },
    setDayMode: function (m) {
      var on = m === 'on';
      try { localStorage.setItem('jaksim301:day', on ? '1' : '0'); } catch (e) {}
      V30.applyDom();
      render();
      toast(on ? '밝은 낮 화면으로 했어요' : '어두운 밤 화면으로 했어요');
    },
    /* 옛 호출 호환 — 켜기/끄기 */
    setDay: function (on) { V30.setDayMode(on ? 'on' : 'off'); },
    /* 테마·글자 크기·낮 테마를 한 곳에서 DOM에 반영 */
    applyDom: function () {
      var h = document.documentElement;
      h.setAttribute('data-fs', V30.fs());
      var day = App.theme === 'photo' && V30.day();
      h.setAttribute('data-day', day ? '1' : '0');
      var m = document.querySelector('meta[name="theme-color"]');
      if (m) m.setAttribute('content', App.theme === 'receipt' ? '#E7E1D4' : (day ? '#F4F1EA' : '#07080B'));
    },
    /* 텍스트 길이 제한 (서버·화면 모두 같은 기준) */
    clean: function (s, n) {
      return String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, n || 40);
    }
  };

  /* ---------------- 학원 B2B : 반 단위 링크 ---------------- */
  function classInfo() {
    try {
      var c = JSON.parse(localStorage.getItem(V30.CLASS_KEY) || 'null');
      if (c && c.name) return c;
    } catch (e) {}
    return null;
  }
  function classFromQuery() {
    var q;
    try { q = new URLSearchParams(location.search); } catch (e) { return null; }
    var name = q.get('class');
    if (!name) return null;
    name = V30.clean(name, 20).replace(/[^\w가-힣 _-]/g, '');
    if (!name) return null;
    var teacher = V30.clean(q.get('teacher') || '', 12).replace(/[^\w가-힣 _-]/g, '');
    var c = { name: name, teacher: teacher, at: Date.now() };
    try { localStorage.setItem(V30.CLASS_KEY, JSON.stringify(c)); } catch (e) {}
    return c;
  }
  function clearClassInfo() {
    try { localStorage.removeItem(V30.CLASS_KEY); } catch (e) {}
  }

  /* ---------------- 내 계약서 : 아이별 묶음 + 검색 ---------------- */
  function mineGroups() {
    var list = mineList(), groups = [], byKey = {};
    list.forEach(function (m) {
      var key = (m.names && m.names.challenger) || '이름 없음';
      if (!byKey[key]) { byKey[key] = { name: key, items: [] }; groups.push(byKey[key]); }
      byKey[key].items.push(m);
    });
    return groups;
  }
  function mineSearchSheet() {
    var list = mineList();
    var body = list.length
      ? list.map(function (m) {
        var who = (m.names && m.names.challenger) || '';
        var hay = (m.goal || '') + ' ' + who + ' ' + (m.id || '');
        return '<button class="mine-item" data-search="' + esc(hay) + '" data-act="open-mine" data-room="' + esc(m.id) + '" data-role="' + esc(m.role || 'challenger') + '">' +
          '<span class="mi-top"><span class="mi-goal">' + esc(m.goal || '계약') + '</span><span class="mi-day">' + esc(m.id || '') + '</span></span>' +
          '<span class="mi-meta">' + esc(who) + ' · ' + (Number(m.perDay) > 0 ? '하루 ' + won(m.perDay) + '원' : '보상 티켓') + '</span></button>';
      }).join('')
      : '<p class="empty-note">이 기기에 저장된 계약이 없어요.</p>';
    openSheet(
      '<div class="sheet-head"><h3>' + ic('book', 17) + ' 내 계약서 찾기</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<input class="memo-input" id="mineSearch" type="search" maxlength="30" placeholder="예: 지우, 책 20분, c4f2a1" aria-label="계약서 검색">' +
      '<div id="mineSearchList">' + body + '</div>'
    );
    var q = document.getElementById('mineSearch');
    if (q) q.addEventListener('input', function () {
      var t = q.value.trim().toLowerCase();
      $$('#mineSearchList [data-search]').forEach(function (el) {
        el.hidden = !!t && el.getAttribute('data-search').toLowerCase().indexOf(t) < 0;
      });
    });
  }

  /* ---------------- 홈 첫 문장 A/B + 시즌 랜딩 (v3.0 #58 · #65) ---------------- */
  function seasonParam() {
    try {
      var s = new URLSearchParams(location.search).get('season');
      return (s === 'winter' || s === 'summer' || s === 'spring' || s === 'lunar') ? s : '';
    } catch (e) { return ''; }
  }
  function abVariant() {
    try {
      var v = localStorage.getItem('jaksim301:ab');
      if (v !== 'a' && v !== 'b') {
        v = Math.random() < 0.5 ? 'a' : 'b';
        localStorage.setItem('jaksim301:ab', v);
        if (v === 'b') funnelBump('ab_b');
      }
      return v;
    } catch (e) { return 'a'; }
  }
  /* v3.11.5 : 첫 화면 제목 아래 성인·가족 결심 브릿지 한 줄 — 아이 습관 랜딩에서 어른의 30일 결심(금연·운동)도 가족과 계약할 수 있다고 잇는다.
     문구는 하나(시즌·A/B 모두 같은 문장). 성인(?adult=1)·내기(?pair=1) 홈은 이미 성인용이라 붙이지 않는다. */
  var HERO_BRIDGE = '아이 습관만이 아니라, 금연·운동 같은 어른의 30일 결심도 가족과 계약할 수 있어요.';
  function heroCopy(T) {
    var season = V30.season || seasonParam();
    var v = abVariant();
    if (season === 'winter') {
      return {
        season: true, bridge: HERO_BRIDGE,
        eyebrow: '겨울방학 · 30일 숙제 계약',
        title: T ? '방학 30일,<br><em>영수증</em> 한 장으로' : '겨울방학 30일,<br><em>계약서</em>로 남기세요',
        sub: '매일 5초 인증,<br>방학 끝에 증명서가 남아요.',
        cta: '무료 계약서 만들기'
      };
    }
    if (season === 'lunar') {
      return {
        season: true, bridge: HERO_BRIDGE,
        eyebrow: '설맞이 · 세뱃돈 대신 30일 계약서', cta: '설맞이 30일 계약서 쓰기',
        title: T ? '세뱃돈 봉투 대신,<br><em>영수증</em> 한 장' : '세뱃돈 대신,<br>아이와 <em>30일 계약서</em>',
        sub: '세뱃돈을 30일 약속으로 나눠 주세요.<br>매일 5초면 돼요.'
      };
    }
    if (App.heroFlavor === 'pair') {
      return {
        eyebrow: '둘의 30일 내기', cta: '30일 내기 계약서 쓰기',
        title: '30일 뒤,<br><em>내기 결과</em> 한 장',
        sub: '매일 5초 인증.<br>30일 뒤 누가 이겼는지 종이로 남아요.'
      };
    }
    if (App.heroFlavor === 'adult') {
      return {
        eyebrow: '도전자 ↔ 응원자 · 30일 보상 계약', cta: '30일 보상 계약서 쓰기',
        title: '30일 뒤,<br>내가 나에게 주는 <em>보상</em>',
        sub: '매일 5초 인증.<br>채운 날만큼 보상이 쌓여요.'
      };
    }
    if (v === 'b') {
      return {
        bridge: HERO_BRIDGE,
        eyebrow: '부모 ↔ 자녀 · 30일 보상 계약',
        title: T ? '30일 뒤,<br><em>영수증</em> 한 장' : '30일 뒤,<br>아이 손에 <em>계약서</em> 한 장',
        sub: T ? '매일 도장 하나.<br>30일 뒤 약속이 종이로 남아요.' : '매일 5초 인증.<br>30일 뒤 보상으로 남아요.'
      };
    }
    return {
      bridge: HERO_BRIDGE,
      eyebrow: '부모 ↔ 자녀 · 30일 보상 계약',
      title: T ? '작심삼일을 열 번,<br><em>영수증</em> 한 장이 됩니다' : '아이와 30일,<br><em>보상</em>으로 남는 약속',
      sub: T ? '매일 도장 하나.<br>30일 뒤 약속이 종이 한 장으로 남아요.' : '매일 5초 인증.<br>채운 날만큼 보상이 쌓여요.'
    };
  }

  /* ---------------- v3.0 : 시작 전 확인·오늘 요청 ---------------- */
  function weekCard(rs) {
    if (!rs || rs.beforeStart || rs.over || rs.pausedNow) return '';
    if (new Date(nowMs() + KST).getUTCDay() !== 0) return ''; /* v3.7.4 : 일요일도 한국 시각 기준 */
    var key = 'jaksim301:week-closed:' + App.room + ':' + rs.today;
    try { if (localStorage.getItem(key)) return ''; } catch (e) {}
    return '<section class="card week-card fade-up">' +
      '<div class="wc-head"><span class="wc-k">' + ic('calendar', 13) + ' 이번 주 카드</span>' +
        '<button class="nb-x" data-act="week-close" aria-label="이번 주 카드 닫기">✕</button></div>' +
      '<p class="wc-t">이번 주 ' + rs.weekDone + '일 채웠어요</p>' +
      '<p class="wc-d">' + esc(rs.cfg.goal) + ' · ' + rs.weekDone + '/' + rs.weekTotal + '일 · ' + (isTicket(rs) ? '보상 칸 ' + rs.done + '/' + rs.cfg.passDays : '이번 주 <span class="nw">' + won(rs.weekPaid * rs.cfg.perDay) + '원</span>') +
        (rs.streak ? '<br>' + rs.streak + '일 연속 이어가는 중이에요.' : '') + '</p>' +
      '<div class="wc-acts"><button class="gbtn sm" data-act="share-card-save">' + ic('save', 14) + ' 자랑 카드 저장</button>' +
        '<button class="gbtn sm" data-act="week-close">닫기</button></div>' +
    '</section>';
  }

  /* 완주 결과로 다음 약속 3개 추천 */
  function nextRecs(rs) {
    if (!rs) return [];
    var ratio = rs.done / 30;
    var age = ratio >= 0.5 ? 'teen' : 'elem';
    if (rs.cfg.preset === 'dream') age = 'univ';
    var out = [], seen = {};
    seen[rs.cfg.goal] = 1;
    PACK_ITEMS.slice().sort(function (a, b) {
      var da = Math.abs((a.perDay || 3000) - rs.cfg.perDay) + Math.abs((a.passDays || 27) - rs.cfg.passDays);
      var db = Math.abs((b.perDay || 3000) - rs.cfg.perDay) + Math.abs((b.passDays || 27) - rs.cfg.passDays);
      return da - db;
    }).forEach(function (it) {
      if (out.length >= 3 || seen[it.goal]) return;
      if (it.ages.indexOf(age) < 0) return;
      seen[it.goal] = 1;
      out.push(it);
    });
    return out;
  }
  function nextRecBlock(rs) {
    if (!(rs.over || rs.success)) return '';
    var recs = nextRecs(rs);
    if (!recs.length) return '';
    return '<section class="card next-card fade-up">' +
      '<div class="section-h"><h3>' + ic('spark', 15) + ' 다음 30일 추천</h3><span>완주 기록으로 골랐어요</span></div>' +
      '<p class="nc-d2">' + rs.done + '일 기록에 맞춘 다음 약속이에요.</p>' +
      '<div class="next-list">' + recs.map(function (it) {
        return '<button class="next-item" data-act="new-with" data-goal="' + esc(it.goal) + '"' +
          (it.ticket ? ' data-tk="' + esc(it.ticket) + '"' : ' data-amt="' + (it.perDay || 5000) + '"') +
          ' data-pass="' + (it.passDays || 27) + '"' + (it.cn ? ' data-cn="' + esc(it.cn) + '" data-sn="' + esc(it.sn) + '"' : '') + '>' +
          '<span class="ni-ico">' + ic(it.icon || 'book', 15) + '</span><span><b>' + esc(it.goal) + '</b><em>' + (it.ticket ? '보상 티켓 · ' : '하루 ' + won(it.perDay || 5000) + '원 · ') + (it.passDays || 27) + '일 기준</em></span>' + ic('arrow', 13) + '</button>';
      }).join('') + '</div>' +
    '</section>';
  }

  /* 부모 → 아이 '오늘 인증 요청' */
  function pingBanner(rs) {
    if (!rs || rs.over || rs.beforeStart || rs.pausedNow) return '';
    var list = (rs.pings || []).filter(function (p) { return p.t && Date.now() - p.t < 24 * 3600e3; });
    if (!list.length) return '';
    var p = list[list.length - 1];
    if (App.pingClosedId === p.id) return '';
    var fromOther = p.from !== App.role;
    if (!fromOther) return '';
    var who = p.from === 'sponsor' ? nameOf('sponsor') : nameOf('challenger');
    return '<div class="ping-banner fade-up" role="status">' +
      '<div class="pb-top"><span class="pb-ico">' + ic('bell', 14) + '</span><b>' + esc(josa(who, '이', '가')) + ' 오늘 인증을 기다려요</b>' +
        '<span class="ago">' + ago(p.t) + '</span><button class="nb-x" data-act="ping-close" data-id="' + esc(p.id) + '" aria-label="요청 닫기">✕</button></div>' +
      (p.note ? '<p class="pb-note">“' + esc(p.note) + '”</p>' : '<p class="pb-note">오늘 한 칸 채워 주세요.</p>') +
      (App.role === 'challenger' && canWrite() && !(rs.todayDay && rs.todayDay.rec && rs.todayDay.rec.check) ? '<button class="cta sm" data-act="check">' + ic('camera', 15) + ' 지금 인증하기</button>' : '') +
    '</div>';
  }
  function pingSheet(care) {
    var rs = roomState(); if (!rs) return;
    var to = nameOf('challenger');
    var quick = care ? ['괜찮아, 오늘 한 칸이면 돼', '같이 해 볼까?', '늘 응원하고 있어'] : ['오늘 인증 아직이야', '10분만 하고 자자', '자정 전에 부탁해'];
    openSheet(
      '<div class="sheet-head"><h3>' + esc(to) + '에게 인증 요청</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<p class="slead">잔소리 대신 짧은 요청 한 장을 보내요. ' + esc(to) + ' 화면 위에 카드로 떠요.</p>' +
      '<div class="chips">' + quick.map(function (q) {
        return '<button class="chip" data-act="ping-quick" data-note="' + esc(q) + '">' + esc(q) + '</button>';
      }).join('') + '</div>' +
      '<input class="memo-input" id="pingNote" maxlength="40" placeholder="한마디 (선택)">' +
      '<button class="cta" data-act="ping-send">' + ic('bell', 16) + ' 오늘 인증 요청 보내기</button>' +
      '<p class="fineprint">여러 번 보내도 가장 최근 한 장만 보여요.</p>'
    );
  }

  /* ---------------- 3일 쉼표 (양쪽 동의) ---------------- */
  function pauseBlock(rs) {
    if (!rs || rs.over || rs.beforeStart) return '';
    var p = rs.pausePending;
    if (p && p.by !== App.role) {
      return '<section class="card pause-card fade-up">' +
        '<p class="pz-k">' + ic('moon', 14) + ' 3일 쉼표 제안</p>' +
        '<p class="pz-t">' + esc(nameOf(p.by === 'sponsor' ? 'sponsor' : 'challenger')) + '님이 ' + fmtMD(p.from || rs.today) + '부터 3일 쉬자고 해요</p>' +
        '<p class="pz-d">동의하면 계약 끝이 3일 밀려요. 기록은 그대로예요.</p>' +
        '<div class="pz-acts"><button class="cta sm" data-act="pause-ok">동의해요 · 3일 쉬기</button>' +
          '<button class="gbtn sm" data-act="pause-no">지금은 계속할래요</button></div>' +
      '</section>';
    }
    if (p) {
      return '<section class="card pause-card soft fade-up"><p class="pz-k">' + ic('clock', 13) + ' 쉼표 제안을 보냈어요</p>' +
        '<p class="pz-d">' + esc(nameOf(p.by === 'sponsor' ? 'challenger' : 'sponsor')) + '님의 답을 기다려요.</p>' +
        '<button class="linkbtn" data-act="pause-no">제안 취소</button></section>';
    }
    if (rs.pausedNow) {
      return '<section class="card pause-card now fade-up"><p class="pz-k">' + ic('moon', 14) + ' 쉼표 중</p>' +
        '<p class="pz-t">오늘은 쉼표예요</p>' +
        '<p class="pz-d">끝나는 날이 ' + fmtDot(rs.end) + '로 3일 미뤄졌어요.</p></section>';
    }
    return '';
  }
  function pauseSheet() {
    var rs = roomState(); if (!rs) return;
    openSheet(
      '<div class="sheet-head"><h3>' + ic('moon', 17) + ' 3일 쉼표</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<p class="slead">여행 가거나 아픈 날, 약속을 멈추지 않고 3일만 쉬어요. 둘 다 "좋아요" 해야 해요.</p>' +
      '<div class="pause-rule">' +
        '<div><b>1</b><span>오늘부터 3일은 인증하지 않아도 돼요.</span></div>' +
        '<div><b>2</b><span>계약 끝이 3일 뒤로 밀려요.</span></div>' +
        '<div><b>3</b><span>지금까지 한 건 그대로 남아요. 쉼표는 한 번만 쓸 수 있어요.</span></div>' +
      '</div>' +
      '<button class="cta" data-act="pause-send">' + esc(nameOf(otherRole(App.role))) + '에게 쉼표 제안 보내기</button>' +
      '<button class="gbtn" data-act="close">지금은 괜찮아요</button>'
    );
  }

  /* ---------------- 이렇게 찍어요 -------------------------------- */
  function guideSteps(rs) {
    var g = (rs && rs.cfg && rs.cfg.goal) || '';
    var rows;
    if (/책|독서|읽/.test(g)) rows = ['책을 펼친 두 페이지가 다 보이게', '오늘 읽은 마지막 문장이 보이면 더 좋아요', '책상·조명은 밝게, 얼굴은 안 나와도 돼요'];
    else if (/단어|영어|단어장/.test(g)) rows = ['단어장 한 페이지와 오늘 날짜가 함께', '틀린 단어는 동그라미로 표시', '10개씩 나눠 찍어도 좋아요'];
    else if (/숙제|문제|공부|오답/.test(g)) rows = ['푼 문제와 채점이 한눈에', '틀린 문제는 고친 흔적까지', '교재 이름이 보이면 나중에 알아보기 쉬워요'];
    else if (/정리|청소|방|장난감/.test(g)) rows = ['정리 전·후를 같은 자리에서', '바닥이 보이게 한 장', '옷장·책상 위가 보이면 충분해요'];
    else if (/운동|줄넘기|달리기|스트레칭|춤|댄스/.test(g)) rows = ['운동한 자리에서 한 장', '기록(횟수·시간)이 보이면 더 좋아요', '거울·창문 앞에서 밝게'];
    else if (/양치|씻|물/.test(g)) rows = ['세면대·물컵이 보이게', '얼굴은 안 나와도 괜찮아요', '거울에 오늘 날짜가 비치면 좋아요'];
    else if (/일기|쓰기|글/.test(g)) rows = ['오늘 쓴 글의 마지막 줄', '노트 전체가 보이게 한 장', '손이 가리지 않게 위에서'];
    else rows = ['오늘 한 일이 한눈에 보이게', '날짜·시각이 사진에 남아요', '밝은 곳에서 한 장이면 충분해요'];
    /* v3.9c 킥2 : 오늘의 물건을 첫 줄에 */
    var it = itemToday(rs);
    if (it) rows = [josa(it, '이', '가') + ' 사진에 함께 보이게'].concat(rows.slice(0, 2));
    return rows;
  }
  function guideSheet() {
    var rs = roomState(); if (!rs) return;
    var rows = guideSteps(rs);
    openSheet(
      '<div class="sheet-head"><h3>' + ic('camera', 17) + ' 이렇게 찍어요</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<p class="slead">「' + esc(rs.cfg.goal) + '」' + josaOnly(rs.cfg.goal, '은', '는') + ' 이렇게 찍으면 알아보기 쉬워요.</p>' +
      '<div class="guide-fig" aria-hidden="true"><i></i><i></i><i></i></div>' +
      '<ol class="guide-list">' + rows.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ol>' +
      '<p class="soft-note">' + ic('shield', 13) + ' 얼굴·집 구조는 안 나와도 돼요. 두 사람만 봐요.</p>' +
      '<button class="cta" data-act="close">알겠어요</button>'
    );
  }

  /* 아이 메모 이모지 빠른 선택 */
  var MEMO_EMOJI = ['😊', '💪', '🔥', '📚', '✅', '😅', '🎯', '🌙'];
  function memoEmojiRow() {
    return '<div class="memo-emoji" role="group" aria-label="메모에 이모지 넣기">' + MEMO_EMOJI.map(function (e) {
      return '<button type="button" data-act="memo-emoji" data-e="' + e + '" aria-label="' + e + ' 넣기">' + e + '</button>';
    }).join('') + '</div>';
  }

  /* ---------------- 신고·삭제 요청 ---------------- */
  function reportBlock(rs) {
    var mine = (rs.reports || []).slice().reverse();
    return '<section class="card report-card fade-up">' +
      '<div class="share-head"><b>' + ic('shield', 15) + (App.role === 'challenger' ? ' 사진 지우기 부탁' : ' 사진 신고 · 삭제 요청') + '</b><span>두 사람 모두</span></div>' +
      '<p class="share-d">' + (App.role === 'challenger' ? '지우고 싶은 사진이 있으면 여기서 말해요.' : '사진에 얼굴·집 구조·다른 사람이 찍혔거나, 지우고 싶은 날이 있으면 여기서 요청해요. 보호자는 사진만 지우거나 방 전체를 삭제할 수도 있어요.') + '</p>' +
      '<button class="gbtn" data-act="report-open">' + ic('pen', 15) + (App.role === 'challenger' ? ' 지워 달라고 말하기' : ' 신고·삭제 요청 남기기') + '</button>' +
      (mine.length ? '<div class="rep-list">' + mine.slice(0, 3).map(function (r) {
        return '<p class="rep-row">' + ic('check', 12) + ' ' + (r.date ? fmtDot(r.date) + ' 사진 · ' : '') + esc(r.reason || '요청') + '<em>' + ago(r.t) + '</em></p>';
      }).join('') + '</div>' : '') +
      '<p class="fineprint">상대 화면에도 바로 보여요. 급하면 <a class="mail-link" href="privacy.html#contact" target="_blank" rel="noopener noreferrer">문의처로</a> 방 번호와 함께 보내 주세요.</p>' +
    '</section>';
  }
  function reportSheet() {
    var rs = roomState(); if (!rs) return;
    var reasons = ['다른 사람이 찍혔어요', '우리 집이나 내 정보가 보여요', '지우고 싶은 날이 있어요', '기타'];
    openSheet(
      '<div class="sheet-head"><h3>사진 신고 · 삭제 요청</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<p class="slead">지우고 싶은 사진을 알려 주세요.</p>' +
      '<div class="field"><label>어떤 날인가요? <span class="counter">선택</span></label>' +
        '<select class="input" id="repDate"><option value="">날짜 전체</option>' +
          rs.days.filter(function (d) { return d.rec && d.rec.check && d.rec.check.hasPhoto; }).map(function (d) {
            return '<option value="' + d.date + '">' + d.i + '일차 · ' + fmtMD(d.date) + '</option>';
          }).join('') + '</select></div>' +
      '<div class="field"><label>이유</label><div class="chips">' + reasons.map(function (r) {
        return '<button class="chip" data-act="rep-reason" data-r="' + esc(r) + '">' + esc(r) + '</button>';
      }).join('') + '</div>' +
        '<input class="memo-input" id="repReason" maxlength="80" placeholder="이유를 적어 주세요 (80자)"></div>' +
      '<button class="cta danger" data-act="rep-send">요청 남기기</button>' +
      '<p class="fineprint">사진만 지우려면 ' + esc(nameOf('sponsor')) + ' 화면에서 그날 기록을 취소해 주세요. 이 기기의 사진은 바로 지워지고, 서버 사진도 삭제를 요청해요(서버 응답이 실패하면 남아 있을 수 있어요).</p>'
    );
  }

  /* ---------------- 보상 전달 사진 (선택) ---------------- */
  function rewardPhotoSheet() {
    var rs = roomState(); if (!rs) return;
    openSheet(
      '<div class="sheet-head"><h3>' + ic('gift', 17) + ' 보상 전달 사진</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<p class="slead">보상을 건넨 순간을 한 장 남겨요. 안 남겨도 돼요.</p>' +
      '<div class="photo-pick one"><label class="photo-drop"><input type="file" accept="image/*" id="rewardPhotoInput" capture="environment">' +
        '<div class="pd-empty"><span class="cam">' + ic('camera', 24) + '</span><b>사진 찍기 · 앨범</b><span>작게 줄여 저장해요</span></div></label></div>' +
      '<p class="fineprint">' + esc(nameOf('challenger')) + '도 볼 수 있어요. 둘만 보는 사진이에요.</p>'
    );
    var input = document.getElementById('rewardPhotoInput');
    if (input) input.addEventListener('change', function () {
      var f = input.files && input.files[0];
      if (!f) return;
      if (f.size > 25 * 1024 * 1024) { toast('사진이 너무 커요 (25MB 이하)'); return; }
      if (f.type && !/^image\//.test(f.type)) { toast('사진 파일만 올릴 수 있어요'); return; }
      toast('사진을 줄이는 중…');
      compressImage(f, function (dataUrl) {
        if (!dataUrl) { toast('사진을 읽지 못했어요'); return; }
        Sync.send({ k: 'reward_photo', photo: dataUrl });
        closeSheet();
        toast('보상 전달 사진을 남겼어요', true);
        track('reward_photo');
      }, stampLabel('album'));
    });
  }

  /* ---------------- 30일 앨범 ---------------- */
  async function albumSheet() {
    var rs = roomState(); if (!rs) return;
    openSheet('<div class="sheet-head"><h3>30일 앨범</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div><p class="slead">사진을 모으는 중…</p>');
    var items = [];
    for (var i = 0; i < rs.days.length; i++) {
      var d = rs.days[i];
      if (!(d.rec && d.rec.check && d.rec.check.hasPhoto)) continue;
      var src = photoSrc(d);
      if (!src) { try { src = await Photos.get(d.date) || ''; } catch (e) { src = ''; } }
      src = safeImg(src);
      if (src) items.push({ d: d, src: src });
    }
    if (document.getElementById('sheet').hidden) return;   /* 사진을 모으는 동안 닫았으면 다시 띄우지 않는다 */
    var html = '<div class="sheet-head"><h3>' + ic('image', 17) + ' 30일 앨범</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<p class="slead">' + esc(rs.cfg.goal) + ' · 사진 ' + items.length + '장 · ' + rs.done + '일 인증</p>' +
      (items.length
        ? '<div class="album-grid">' + items.map(function (x) {
          return '<figure class="album-cell"><img src="' + esc(x.src) + '" alt="' + x.d.i + '일차 인증 사진" loading="lazy">' +
            '<figcaption><b>' + x.d.i + '일차</b><span>' + fmtMD(x.d.date) + '</span>' + (x.d.rec.check.memo ? '<em>' + esc(cut(x.d.rec.check.memo, 30)) + '</em>' : '') + '</figcaption></figure>';
        }).join('') + '</div>'
        : '<p class="empty-note">사진으로 인증하면 여기에 모여요.</p>') +
      '<button class="cta" data-act="album-print"' + (items.length ? '' : ' disabled') + '>' + ic('save', 16) + ' 앨범 인쇄 · PDF 저장</button>' +
      '<p class="fineprint">인쇄 창에서 ‘PDF로 저장’을 고르세요. 저장한 PDF는 앱 밖에 남아 오래 보관할 수 있어요.</p>';
    openSheet(html);
    App.albumItems = items;
  }
  function printAlbum() {
    var rs = roomState(); if (!rs) return;
    var items = App.albumItems || [];
    if (!items.length) { toast('인쇄할 사진이 없어요'); return; }
    var old = document.getElementById('printArea'); if (old) old.remove();
    var area = document.createElement('div');
    area.id = 'printArea'; area.className = 'print-album';
    area.innerHTML = '<h1>' + esc(rs.cfg.goal) + '</h1><p class="pa-sub">' + esc(nameOf('challenger')) + ' · ' + esc(nameOf('sponsor')) + ' · ' + fmtDot(rs.start) + ' — ' + fmtDot(rs.end) + '</p>' +
      '<div class="pa-grid">' + items.map(function (x) {
        return '<figure><img src="' + esc(x.src) + '" alt=""><figcaption>' + x.d.i + '일차 · ' + fmtMD(x.d.date) + (x.d.rec.check.memo ? ' · ' + esc(cut(x.d.rec.check.memo, 24)) : '') + '</figcaption></figure>';
      }).join('') + '</div>' +
      '<p class="pa-foot">작심삼공일 · 30일 인증 ' + rs.done + '일' + (isTicket(rs) ? '' : ' · ' + won(rs.saved) + '원') + '</p>';
    document.body.appendChild(area);
    document.body.classList.add('printing');
    closeSheet();
    var done = function () {
      document.body.classList.remove('printing');
      var a = document.getElementById('printArea'); if (a) a.remove();
      window.removeEventListener('afterprint', done);
    };
    window.addEventListener('afterprint', done);
    setTimeout(function () { try { window.print(); } catch (e) { toast('이 브라우저에서는 인쇄를 열 수 없어요', false, 'error'); done(); } }, 200);
    track('album_print');
  }

  /* ---------------- 카드뉴스 4장 ---------------- */
  async function cardNews() {
    var rs = roomState(); if (!rs) return;
    toast('카드뉴스 4장을 그리는 중…');
    try { await document.fonts.ready; } catch (e) {}
    var cfg = rs.cfg, R = isR();
    var bg = R ? '#FBF8F0' : '#0B0D12';
    var ink = R ? '#15120E' : '#F5F7FA';
    var sub = R ? '#564E43' : '#B6BECB';
    var accent = R ? '#B5342A' : '#C8FF00';
    var W = 1080, H = 1080;
    var titles = ['30일, 같이 해보자', rs.done + '일째 이어가는 중', rs.done + '일 · ' + (isTicket(rs) ? goalPct(rs.done, rs.cfg.passDays) + '%' : won(rs.saved) + '원'), '우리 집 30일 계약'];
    var subs = [esc(cfg.goal), rs.done + '/30일 · ' + cfg.passDays + '일이면 성공', nameOf('challenger') + '의 기록', '작심삼공일 · ' + vTitle()];
    var out = [];
    for (var i = 0; i < 4; i++) {
      var c = document.createElement('canvas'); c.width = W; c.height = H;
      var x = c.getContext('2d');
      x.fillStyle = bg; x.fillRect(0, 0, W, H);
      if (!R) {
        var g = x.createRadialGradient(880, 90, 20, 880, 90, 620);
        g.addColorStop(0, 'rgba(49,130,246,0.30)'); g.addColorStop(1, 'rgba(49,130,246,0)');
        x.fillStyle = g; x.fillRect(0, 0, W, H);
      }
      x.strokeStyle = R ? 'rgba(20,17,13,.2)' : 'rgba(255,255,255,.16)';
      x.lineWidth = 3; x.strokeRect(54, 54, W - 108, H - 108);
      x.fillStyle = accent; x.font = '800 26px ' + FONT;
      x.fillText('JAKSIM 301 · ' + (i + 1) + '/4', 96, 150);
      x.fillStyle = ink; x.font = '900 74px ' + FONT;
      var tl = wrapLines(x, titles[i], W - 200);
      tl.forEach(function (l, n) { x.fillText(l, 96, 320 + n * 92); });
      x.fillStyle = sub; x.font = '600 34px ' + FONT;
      var sl = wrapLines(x, subs[i], W - 200);
      sl.slice(0, 3).forEach(function (l, n) { x.fillText(l, 96, 320 + tl.length * 92 + 50 + n * 48); });
      x.fillStyle = accent; x.fillRect(96, H - 220, 120, 8);
      x.fillStyle = sub; x.font = '600 26px ' + FONT;
      x.fillText('회원가입·광고·결제 없이 · 두 사람만 보는 기록', 96, H - 160);
      if (i === 1) {
        for (var k = 0; k < 10; k++) { x.strokeStyle = R ? 'rgba(20,17,13,.25)' : 'rgba(255,255,255,.22)'; x.strokeRect(96 + k * 88, 620, 74, 74); }
      }
      out.push(c.toDataURL('image/png'));
    }
    App.cards = out;
    openSheet(
      '<div class="sheet-head"><h3>' + ic('share', 17) + ' 카드뉴스 4장</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<p class="slead">인스타에 올리기 좋은 4장이에요.</p>' +
      '<div class="news-grid">' + out.map(function (u, i) {
        return '<figure><img src="' + u + '" alt="카드뉴스 ' + (i + 1) + '장"><button class="gbtn sm" data-act="save-card" data-i="' + i + '">' + ic('save', 14) + ' ' + (i + 1) + '장 저장</button></figure>';
      }).join('') + '</div>' +
      '<p class="fineprint">사진 없이 글과 숫자만 담았어요.</p>'
    );
    track('cardnews');
  }

  /* ---------------- 퍼널 대시보드 (이 기기 기준의 익명 횟수) ---------------- */
  function funnelBump(ev) {
    try {
      var k = 'jaksim301:fn:' + ev;
      localStorage.setItem(k, String(Number(localStorage.getItem(k) || 0) + 1));
    } catch (e) {}
  }
  function funnelGet(ev) {
    try { return Number(localStorage.getItem('jaksim301:fn:' + ev) || 0); } catch (e) { return 0; }
  }
  function funnelSheet() {
    var steps = [
      ['home_view', '홈 방문'], ['create_start', '계약서 시작'], ['room_create', '계약 완성'],
      ['invite_open', '초대 열기'], ['check', '첫 인증'], ['reward_photo', '보상 사진'], ['album_print', '앨범 인쇄']
    ];
    var first = Math.max(1, funnelGet('home_view'));
    var rows = steps.map(function (s, i) {
      var n = funnelGet(s[0]);
      var pct = Math.round((n / first) * 100);
      var prev = i ? funnelGet(steps[i - 1][0]) : n;
      var rate = i ? Math.round((n / Math.max(1, prev)) * 100) : 100;
      return '<div class="fn-row"><span class="fn-k">' + s[1] + '</span><span class="fn-bar"><i style="width:' + clamp(pct, 0, 100) + '%"></i></span>' +
        '<span class="fn-n">' + n + '</span><span class="fn-r">' + (i ? rate + '%' : '') + '</span></div>';
    }).join('');
    var checks = Number((function () { try { return localStorage.getItem('jaksim301:checks') || '0'; } catch (e) { return '0'; } })());
    var mine = mineList();
    var done7 = mine.filter(function (m) { return (Number(m.done) || 0) >= 7; }).length;
    openSheet(
      '<div class="sheet-head"><h3>' + ic('spark', 17) + ' 이 기기 퍼널</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<p class="slead">이 휴대폰에서 있었던 횟수만 세요. 사람·이름은 저장하지 않고, 서버 통계와 별개예요.</p>' +
      '<div class="fn-box">' + rows + '</div>' +
      '<div class="fn-sum"><div><b>' + checks + '</b><span>인증 횟수</span></div><div><b>' + mine.length + '</b><span>이 기기 계약</span></div><div><b>' + done7 + '</b><span>7일 넘긴 계약</span></div></div>' +
      '<p class="fineprint">숫자가 적은 것은 이 기기에서만 센 결과예요. 전체 퍼널은 Supabase의 익명 통계 표에서 봐요.</p>'
    );
  }

  /* ---------------- 무료/프리미엄 경계 안내 ---------------- */
  function planBlock() {
    var running = mineList().filter(function (m) { return !m.over; }).length;
    if (running < 2) return '';
    /* V32-106 : '무료는 1개까지'라고 해 놓고 여러 개를 보여 주던 모순을 바로잡는다 */
    return '<div class="plan-note">' + ic('spark', 13) + '<span>진행 중인 계약 <b>' + running + '개</b> · 모두 무료예요.' +
      ' <button class="linkbtn" data-act="plan">앞으로의 유료 기능 보기</button></span></div>';
  }
  function planSheet() {
    openSheet(
      '<div class="sheet-head"><h3>' + ic('spark', 17) + ' 무료 · 프리미엄</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<p class="slead">지금은 모든 기능이 무료예요.</p>' +
      '<div class="plan-grid">' +
        '<div class="plan-card"><b>지금 무료</b><ul><li>계약 여러 개(아이별)</li><li>30칸 보드·정산·증명서</li><li>사진 인증·앨범 보기</li><li>확인 도장·가족 증인</li><li>광고 없음</li></ul></div>' +
        '<div class="plan-card pro"><b>유료 후보 <em>아직 안 정함</em></b><ul><li>도달 보장 알림(문자/알림톡)</li><li>30일 이후 아카이브 보관 연장</li><li>다자녀·학급 한 화면 현황(B2B)</li></ul></div>' +
      '</div>' +
      '<p class="fineprint">지금은 결제를 받지 않아요.</p>' +
      '<button class="cta" data-act="close">알겠어요</button>'
    );
  }

  /* ---------------- 학원 반 단위 ---------------- */
  function classBanner() {
    var c = classInfo();
    if (!c) return '';
    return '<div class="class-banner fade-up">' +
      '<span class="cb-ico">' + ic('users', 16) + '</span>' +
      '<div><b>' + esc(c.name) + '</b><span>' + (c.teacher ? esc(c.teacher) + ' 선생님 · ' : '') + '30일 숙제 계약 링크로 들어왔어요</span></div>' +
      '<button class="linkbtn" data-act="class-clear" aria-label="반 링크 해제">✕</button></div>';
  }
  function classBlock(rs) {
    var c = (rs.cfg && (rs.cfg.className || rs.cfg.classTeacher)) ? { name: rs.cfg.className, teacher: rs.cfg.classTeacher } : classInfo();
    if (!c || !c.name || App.role === 'challenger') return '';
    return '<section class="card class-card fade-up">' +
      '<div class="share-head"><b>' + ic('users', 15) + ' 학원 반 계약</b><span>' + esc(c.name) + '</span></div>' +
      '<p class="share-d">' + (c.teacher ? esc(c.teacher) + ' 선생님 · ' : '') + '선생님께는 완주 현황만 보내요. 사진·점수는 보내지 않아요.</p>' +
      '<div class="class-acts">' +
        '<button class="gbtn sm" data-act="class-share">' + ic('link', 14) + ' 반 단톡방 링크 복사</button>' +
        '<button class="gbtn sm" data-act="class-report">' + ic('receipt', 14) + ' 완주 현황 복사</button>' +
        '<button class="gbtn sm" data-act="class-card">' + ic('image', 14) + ' 안내 카드 저장</button>' +
      '</div></section>';
  }
  function classShareText() {
    var c = classInfo() || {};
    var link = location.origin + location.pathname + '?class=' + encodeURIComponent(c.name || '우리반') + (c.teacher ? '&teacher=' + encodeURIComponent(c.teacher) : '') + '&ref=class';
    return (c.name ? '[' + c.name + '] ' : '') + '30일 숙제 계약서\n\n' +
      '아이가 매일 5초 인증하면 30칸이 채워지고, 끝나면 정산표·증명서가 남아요.\n' +
      '학부모님이 각자 아래 링크에서 계약서를 만들면 돼요.\n' + link;
  }
  function classReportText(rs) {
    var c = classInfo() || {};
    var name = rs.cfg.className || c.name || '우리반';
    return '[' + name + '] 30일 숙제 계약 현황\n' +
      '· 오늘 기준: ' + rs.done + '/30일 인증, ' + (rs.success ? '성공 기준 통과' : '성공까지 ' + Math.max(0, rs.cfg.passDays - rs.done) + '일') + '\n' +
      /* V32-127 : 선생님께 보내는 한 줄에 이번 주 숫자도 */
      '· 이번 주: ' + rs.weekDone + '/' + rs.weekTotal + '일 인증\n' +
      '· 기간: ' + fmtDot(rs.start) + ' — ' + fmtDot(rs.end) + '\n' +
      '· 대상: ' + nameOf('challenger') + ' (' + rs.cfg.goal + ')\n' +
      '※ 점수·사진은 포함하지 않아요. 학부모님이 보낸 요약이에요.';
  }
  async function copyText(text, okMsg) {
    try { await navigator.clipboard.writeText(text); toast(okMsg || '복사했어요', true); return true; }
    catch (e) {
      try {
        var ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
        toast(okMsg || '복사했어요', true); return true;
      } catch (e2) { toast('복사하지 못했어요 · 길게 눌러 복사해 주세요'); return false; }
    }
  }
  async function classCard() {
    var c = classInfo() || {};
    try { await document.fonts.ready; } catch (e) {}
    var W = 1080, H = 1350;
    var cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    var x = cv.getContext('2d');
    x.fillStyle = '#FBF8F0'; x.fillRect(0, 0, W, H);
    x.fillStyle = '#15120E'; x.fillRect(0, 0, W, 18);
    x.fillStyle = '#B5342A'; x.font = '800 30px ' + FONT;
    x.fillText('학원 · 30일 숙제 계약', 90, 150);
    x.fillStyle = '#15120E'; x.font = '900 68px ' + FONT;
    var lines = wrapLines(x, c.name || '우리 반', W - 180);
    lines.slice(0, 2).forEach(function (l, i) { x.fillText(l, 90, 280 + i * 84); });
    x.fillStyle = '#453E34'; x.font = '600 34px ' + FONT;
    ['매일 5초 인증 · 30칸 보드', '끝나면 정산표·증명서', '학부모가 각자 계약 · 관리자 화면 없음'].forEach(function (t, i) { x.fillText('· ' + t, 90, 460 + i * 56); });
    x.fillStyle = '#F3EEE2'; x.fillRect(90, 700, W - 180, 300);
    x.fillStyle = '#15120E'; x.font = '700 30px ' + FONT;
    x.fillText('참여 방법', 130, 770);
    x.fillStyle = '#453E34'; x.font = '500 28px ' + FONT;
    wrapLines(x, location.origin + location.pathname + '?class=' + encodeURIComponent(c.name || '우리반'), W - 260).slice(0, 3).forEach(function (l, i) { x.fillText(l, 130, 830 + i * 46); });
    x.fillStyle = '#8A8172'; x.font = '500 24px ' + FONT;
    x.fillText('작심삼공일 · ' + vTitle(), 90, H - 100);
    downloadCanvas(cv, '작심삼공일_반안내_' + fileNameSafe(c.name || '우리반') + '.png');
    track('class_card');
  }

  /* ---------------- v3.0 : 계약서 인쇄 템플릿 3종 ---------------- */
  function seasonTemplates() {
    return [
      { key: 'winter', title: '겨울방학 30일 계약', goal: '겨울방학 숙제 매일 20분', perDay: 3000, pass: 27 },
      { key: 'reading', title: '독서 30일 계약', goal: '매일 책 30분 읽기', perDay: 3000, pass: 27 },
      { key: 'habit', title: '생활습관 30일 계약', goal: '스스로 방 정리하기', perDay: 3000, pass: 25 }
    ];
  }
  function printTemplatesSheet() {
    var list = seasonTemplates();
    openSheet(
      '<div class="sheet-head"><h3>' + ic('receipt', 17) + ' 계약서 인쇄 템플릿</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<p class="slead">빈칸으로 인쇄하거나 앱에서 바로 만들어요.</p>' +
      list.map(function (t) {
        return '<div class="tpl-row"><span><b>' + t.title + '</b><em>' + t.goal + ' · 하루 ' + won(t.perDay) + '원 · ' + t.pass + '일 기준</em></span>' +
          '<button class="gbtn sm" data-act="tpl-print" data-k="' + t.key + '">인쇄</button>' +
          '<button class="gbtn sm" data-act="new-with" data-goal="' + esc(t.goal) + '" data-amt="' + t.perDay + '" data-pass="' + t.pass + '">앱으로</button></div>';
      }).join('') +
      /* v3.3 : QR 카드 3종 — 냉장고 자석 · 약국 봉투 · 학원 안내문 (열쇠 없는 주소라 인쇄해도 안전) */
      '<div class="section-h" style="margin-top:16px"><h3>QR 카드</h3><span>A4 한 장에 4장</span></div>' +
      QR_CARDS.filter(function (q) { return App.route === 'home' || App.role !== 'challenger' || q.key === 'fridge'; }).map(function (q) {
        return '<div class="tpl-row qr-row"><span><b>' + q.title + '</b><em>' + q.sub + '</em></span>' +
          '<button class="gbtn sm" data-act="qr-print" data-k="' + q.key + '">인쇄</button></div>';
      }).join('') +
      '<p class="fineprint">인쇄 창에서 ‘PDF로 저장’을 고르면 파일이 돼요.</p>'
    );
  }
  var QR_CARDS = [
    { key: 'fridge', img: 'qr-fridge.png', title: '냉장고 QR 자석', sub: '찍으면 이 기기 계약서의 오늘 인증이 바로 열려요',
      head: '오늘 인증하기', body: '휴대폰 카메라로 찍으면<br>오늘 인증 화면이 열려요', foot: '작심삼공일 · 30일 보상 계약' },
    { key: 'pharmacy', img: 'qr-pharmacy.png', title: '약국 봉투 인서트', sub: '약 봉투에 넣는 작은 카드',
      head: '방학 30일 습관 계약서', body: '아이와 약속 하나, 하루 5초 인증<br>회원가입·광고·결제 없이 무료', foot: '약사가 권하는 30일 습관' },
    { key: 'academy', img: 'qr-academy.png', title: '학원 안내문', sub: '학부모 단톡·알림장에 붙이는 안내',
      head: '이번 달 숙제는 계약서로', body: '아이와 30일 약속을 정하고<br>매일 인증하면 부모님이 보상해요', foot: '선생님이 권하는 30일 약속' }
  ];
  function printQrCard(k) {
    var q = null;
    QR_CARDS.forEach(function (x) { if (x.key === k) q = x; });
    if (!q) return;
    var old = document.getElementById('printArea'); if (old) old.remove();
    var area = document.createElement('div');
    area.id = 'printArea'; area.className = 'print-contract print-qr';
    var one = '<div class="pq-card"><p class="pq-h">' + q.head + '</p><img src="' + esc(q.img) + '" alt="' + esc(q.title) + ' QR 코드" width="160" height="160">' +
      '<p class="pq-b">' + q.body + '</p><p class="pq-f">' + q.foot + '</p></div>';
    area.innerHTML = '<div class="pq-grid">' + one + one + one + one + '</div>';
    document.body.appendChild(area);
    document.body.classList.add('printing');
    var done = function () {
      document.body.classList.remove('printing');
      var a = document.getElementById('printArea'); if (a) a.remove();
      window.removeEventListener('afterprint', done);
    };
    window.addEventListener('afterprint', done);
    track('qr_print');
    var im = area.querySelector('img');
    var go = function () { setTimeout(function () { try { window.print(); } catch (e) { done(); } }, 120); };
    if (im && !im.complete) { im.onload = go; im.onerror = go; } else go();
  }
  function printTemplate(k) {
    var t = null;
    seasonTemplates().forEach(function (x) { if (x.key === k) t = x; });
    if (!t) return;
    var old = document.getElementById('printArea'); if (old) old.remove();
    var area = document.createElement('div');
    area.id = 'printArea'; area.className = 'print-contract blank';
    area.innerHTML = '<h1>' + t.title + '</h1><p class="pc-sub">작심삼공일 · 30일 보상 계약서</p>' +
      '<table class="pc-table">' +
        '<tr><th>도전자(아이)</th><td></td><th>응원자(부모)</th><td></td></tr>' +
        '<tr><th>약속</th><td colspan="3">' + t.goal + '  /  ______________________</td></tr>' +
        '<tr><th>기간</th><td colspan="3">20__년 __월 __일 — 30일 뒤</td></tr>' +
        '<tr><th>하루 보상</th><td>' + won(t.perDay) + '원</td><th>성공 기준</th><td>30일 중 ' + t.pass + '일</td></tr>' +
        '<tr><th>완주 보너스</th><td colspan="3"></td></tr>' +
      '</table>' +
      '<div class="pc-30">' + Array.from({ length: 30 }, function (_, i) { return '<i>' + (i + 1) + '</i>'; }).join('') + '</div>' +
      '<div class="pc-sign"><div>도전자 서명<br><span></span></div><div>응원자 서명<br><span></span></div></div>' +
      '<p class="pc-foot">매일 인증하면 한 칸씩 채워집니다. 돈은 앱이 보관하지 않아요.</p>';
    document.body.appendChild(area);
    document.body.classList.add('printing');
    var done = function () {
      document.body.classList.remove('printing');
      var a = document.getElementById('printArea'); if (a) a.remove();
      window.removeEventListener('afterprint', done);
    };
    window.addEventListener('afterprint', done);
    setTimeout(function () { try { window.print(); } catch (e) { done(); } }, 200);
  }

  /* ============================================================
     v3.5 — 인쇄물 마감 : 30일 완주 인증서 · 미달 영수증 · 소원권 종이
     인쇄는 흰 종이에 검은 글자만 (다크 테마에서도 잉크를 아끼고 읽기 쉽게)
     ============================================================ */
  function printChrome(html, cls) {
    var old = document.getElementById('printArea'); if (old) old.remove();
    var area = document.createElement('div');
    area.id = 'printArea';
    area.className = 'print-contract ' + (cls || '');
    area.innerHTML = html;
    document.body.appendChild(area);
    document.body.classList.add('printing');
    var done = function () {
      document.body.classList.remove('printing');
      var a = document.getElementById('printArea'); if (a) a.remove();
      window.removeEventListener('afterprint', done);
    };
    window.addEventListener('afterprint', done);
    setTimeout(function () { try { window.print(); } catch (e) { done(); } }, 260);
  }
  function certCells(rs, cls) {
    return '<div class="pc-30 ' + (cls || '') + '">' + rs.days.map(function (d) {
      var ok = d.rec && d.rec.check, sk = d.rec && d.rec.skip;
      return '<i class="' + (ok ? 'on' : sk ? 'sk' : '') + '">' + d.i + '<b>' + (ok ? '✓' : sk ? '–' : '') + '</b></i>';
    }).join('') + '</div>';
  }
  /* v3.8.2 J1 : 인쇄물 QR은 이미 받아 둔 그림을 data URL로 넣어, 오프라인·인쇄 순간에도 비지 않게 */
  function qrDataUrl(ref) {
    return qrReady(ref).then(function (im) {
      var c = document.createElement('canvas');
      c.width = im.naturalWidth || im.width; c.height = im.naturalHeight || im.height;
      c.getContext('2d').drawImage(im, 0, 0);
      try { return c.toDataURL('image/png'); } catch (e) { return ''; }
    }).catch(function () { return ''; });
  }
  async function printCertificate() {
    var rs = roomState(); if (!rs) return;
    var cfg = rs.cfg;
    var kid = nameOf2(cfg, 'challenger'), par = nameOf2(cfg, 'sponsor');
    var certQr = await qrDataUrl('cert');
    var pass = rs.done >= cfg.passDays;
    var live = !rs.over;                       /* v3.7.3 : 진행 중이면 끝난 계약 문구를 쓰지 않는다 */
    var dayNo = Math.min(30, rs.elapsed + 1);
    var rows = [
      ['도전자', kid], ['응원자', par],
      ['약속', cfg.goal],
      ['기간', fmtDot(rs.start) + ' — ' + fmtDot(rs.end) + ' (30일)'],
      ['인증한 날', rs.done + '일 · 성공 기준 ' + cfg.passDays + '일'],
      ['최고 연속', rs.bestStreak + '일'],
      ['부모 확인 도장', rs.approvalCount + '일 · 확인 없이 인증 ' + Math.max(0, rs.done - rs.approvalCount) + '일'],
      (rs.over || rs.reward || rs.received) ? ['보상 주고받기', payStateLine(rs, true)] : null,
      signedRole(rs, 'sponsor') ? null : ['부모 서명', '부모 서명 전'],
      ['가족 한마디', (rs.witnessNotes || []).length + '개'],
      (isTicket(rs) ? ['보상 티켓', ticketOf(cfg) + ' · ' + rs.done + ' / ' + cfg.passDays + ' (' + goalPct(rs.done, cfg.passDays) + '%)']
                    : [live ? '지금까지 쌓인 금액' : '주고받은 금액', won(rs.saved) + '원 (하루 ' + won(cfg.perDay) + '원 × ' + rs.done + '일)' + (live ? ' · 적립 중' : '')])
    ];
    var certMsg = live
      ? dayNo + '일째 진행 중이에요. 지금까지 ' + rs.done + '일을 채웠어요. 30일이 끝나면 최종 증명서를 다시 뽑아 주세요.'
      : (pass ? '정해 둔 성공 기준을 채웠어요. 매일의 작은 기록이 이 약속을 끝까지 데려다줬습니다.' : '성공 기준에는 닿지 못했지만, ' + rs.done + '일을 채운 기록은 남습니다. 다음 30일은 이 기록에서 이어가면 돼요.');
    printChrome('<div class="cert-sheet">' +
      '<p class="cert-k">JAKSIM 301 · 30-DAY PROMISE</p>' +
      '<h1>' + (live ? '30일 약속 중간 기록' : pass ? '30일 약속 증명서' : '30일 약속 기록증') + '</h1>' +
      '<p class="cert-lead">' + esc(kid) + ' · ' + esc(cfg.goal) + '</p>' +
      '<p class="pc-sub">' + fmtDot(rs.start) + ' — ' + fmtDot(rs.end) + ' · 제 ' + rs.round + '호</p>' +
      certCells(rs, 'cert-30') +
      '<table class="pc-table cert-table">' + rows.filter(Boolean).map(function (r) {
        return '<tr><th>' + esc(r[0]) + '</th><td>' + esc(r[1]) + '</td></tr>';
      }).join('') + '</table>' +
      '<p class="cert-msg">' + certMsg + '</p>' +
      '<div class="pc-sign"><div>' + esc(par) + ' (응원자)<span></span></div><div>' + esc(kid) + ' (도전자)<span></span></div></div>' +
      '<div class="pc-qr"><img src="' + esc(certQr || 'qr-cert.png') + '" alt="작심삼공일 QR"><p>찍으면 무료 계약서<br>공유는 보호자 로그인 · 아이는 링크로 시작</p></div>' +
      '<p class="pc-foot">작심삼공일은 돈을 보관하지 않아요. 이 증명서는 두 사람이 함께 확인한 기록입니다. · ' + fmtDot(rs.today) + ' 출력</p>' +
      '</div>', 'print-cert');
    track('cert_print');
  }
  async function printMissReceipt() {
    var rs = roomState(); if (!rs) return;
    var cfg = rs.cfg;
    var kid = nameOf2(cfg, 'challenger'), par = nameOf2(cfg, 'sponsor');
    var missQr = await qrDataUrl('receipt');
    printChrome('<div class="receipt-sheet">' +
      '<p class="cert-k">JAKSIM 301 · 30-DAY RECEIPT</p>' +
      '<h1>30일 영수증</h1>' +
      '<p class="pc-sub">' + fmtDot(rs.start) + ' — ' + fmtDot(rs.end) + ' · ' + esc(kid) + ' · ' + esc(par) + '</p>' +
      '<p class="cert-lead">' + esc(cfg.goal) + '</p>' +
      '<table class="pc-table receipt-table">' +
        '<tr><th>인증한 날</th><td>' + rs.done + '일</td><th>건너뛰기</th><td>' + rs.skipped + '일</td></tr>' +
        '<tr><th>최고 연속</th><td>' + rs.bestStreak + '일</td><th>놓친 날</th><td>' + rs.missed + '일</td></tr>' +
        '<tr><th>' + (isTicket(rs) ? '보상 칸' : '모은 금액') + '</th><td>' + (isTicket(rs) ? rs.done + ' / ' + cfg.passDays : won(rs.saved) + '원') + '</td><th>성공 기준</th><td>' + cfg.passDays + '일</td></tr>' +
      '</table>' +
      certCells(rs, 'receipt-30') +
      '<p class="cert-msg">성공 기준에는 닿지 못했지만, ' + rs.done + '일을 채운 기록은 남습니다. 이 영수증을 보며 다음 30일에 무엇을 바꿀지 한 가지만 정해 보세요.</p>' +
      '<div class="pc-sign"><div>' + esc(par) + ' (응원자)<span></span></div><div>' + esc(kid) + ' (도전자)<span></span></div></div>' +
      '<div class="pc-qr"><img src="' + esc(missQr || 'qr-receipt.png') + '" alt="작심삼공일 QR"><p>찍으면 무료 계약서<br>공유는 보호자 로그인 · 아이는 링크로 시작</p></div>' +
      '<p class="pc-foot">작심삼공일 · 이 영수증은 보여 주는 용도이고, 돈을 보내는 일은 두 사람이 직접 해요.</p>' +
      '</div>', 'print-miss');
    track('miss_print');
  }
  function printWishes() {
    var rs = roomState(); if (!rs) return;
    var cfg = rs.cfg, n = Math.min(8, Math.max(0, rs.wishLeft || 0));
    if (!n) { toast('아직 남은 소원권이 없어요'); return; }
    var kid = nameOf2(cfg, 'challenger');
    printChrome('<div class="wish-sheet"><h1>소원권</h1>' +
      '<p class="pc-sub">7일 연속마다 한 장 · ' + esc(kid) + ' · ' + esc(cfg.goal) + '</p>' +
      '<div class="wish-grid">' + Array.from({ length: n }, function (_, i) {
        return '<div class="wish-ticket"><p class="wt-k">소원권 · ' + (i + 1) + ' / ' + n + '</p>' +
          '<p class="wt-t">한 가지 소원</p><p class="wt-d">' + esc(josa(kid, '이', '가')) + ' 말하면 한 번 들어주기</p>' +
          '<p class="wt-f">JAKSIM 301 · ' + fmtDot(rs.today) + '</p></div>';
      }).join('') + '</div>' +
      '<p class="pc-foot">잘라서 보관하세요. 돈이나 쿠폰으로 바꿀 수는 없어요.</p></div>', 'print-wish');
    track('wish_print');
  }

  /* ---------------- v3.0 : 새 기능 안내 ---------------- */
  function whatsNewSheet() {
    var rows = [
      /* v3.9.6 */
      ['check', '체크 인증엔 사진 안내 없이', '체크로 만든 계약은 인증 창에 카메라 대신 버튼 한 번만 보여요'],
      ['receipt', '최대 금액 한눈에', '하루 금액 × 30일 + 완주 보너스 = 최대 ○○원 · 정하기 화면에서 바로'],
      ['pen', '이름은 직접 적어요', '성함 칸은 비워 두고 예시(지우·엄마)만 보여 줘요 · 동의 오류도 체크하면 바로 사라져요'],
      /* v3.5 */
      ['leaf', '나무 잎 하나하나 누를 수 있게', '잎을 누르면 그날 기록 · 키보드와 화면 낭독기에서도 열려요'],
      ['receipt', '인쇄용 증명서 · 미달 영수증', '30일 완주 증명서와 미달 영수증을 A4로 인쇄해 냉장고에 붙여요'],
      ['gift', '소원권 종이', '남은 소원권을 잘라 쓰는 종이로 인쇄해요'],
      ['users', '증인 링크 기한 연장', '60일이 지나기 전에 기한을 60일 더 늘릴 수 있어요'],
      ['pen', '편지 쓰다 만 것 저장', '앱을 닫아도 이어 쓰고, 전화번호·주소가 보이면 알려 줘요'],
      ['key', '복구 코드 새로 만들기 안내', '새 코드를 만들면 예전 코드가 꺼진다는 걸 먼저 알려요'],
      ['check', '낮 테마 숫자·칸 대비', '밝은 낮 테마에서 날짜 숫자와 건너뛴 칸이 잘 보이게'],
      ['shield', '확인 창 없이 앱 안에서', '증인 링크 해제도 앱 화면에서 한 번 더 확인해요'],
      /* v3.4 */
      ['leaf', '새 30일 나무', '씨앗 → 새싹 → 큰 나무 · 금빛 잎·열매·꽃·무지개까지 · 잎을 누르면 그날 기록'],
      ['pen', '30일 뒤 편지 200자', '시작 전에 아이가 질문 칩을 골라 200자 이상 · 끝나는 날 자동으로 열려요'],
      ['bell', '서버 알림 (선택)', '앱을 닫아 둬도 정한 시각에 휴대폰으로 · 끄면 구독이 바로 지워져요'],
      ['users', '증인마다 따로 링크', '할머니·삼촌 링크를 따로 만들고 기간이 지나면 저절로 닫혀요 · 누가 봤는지도 보여요'],
      ['lock', '부모 복구 코드', '휴대폰을 바꿔도 복구 코드 하나로 부모 화면을 다시 열어요'],
      /* v3.3 */
      ['spark', '달성률 보너스 · 저축 매칭', '27일 넘기면 +10%, 30일 모두면 +20% · 모은 돈에 부모가 얹어 주는 매칭(선택)'],
      ['pie', '돈 나눠 보기', '모으기·쓰기·나누기 비율을 정해 두면 정산할 때 금액이 나뉘어 보여요'],
      ['pen', '부모의 약속 한 줄', '아이만 약속하지 않게 — 부모도 한 줄 약속을 계약서에 남겨요'],
      ['users', '증인 호칭 · 가족 자랑', '할머니·삼촌이 호칭을 남기고, 이번 주 기록을 자랑하기로 공유해요'],
      ['bell', '밤 11시 한 번 더', '아이가 아직 인증 전이면 자정 1시간 전에 한 번 더 알려요'],
      ['home', '인쇄용 QR 카드', '냉장고·약국·학원에 붙이는 QR 카드 4장을 A4 한 장에'],
      ['leaf', '자라는 나무', '인증할 때마다 잎이 하나씩 — 30장이면 나무가 완성돼요'],
      /* v3.2 */
      ['check', '부모 확인 도장', '아이가 인증한 날 부모가 한 번 누르면 아이 화면에 ‘봤어요’가 떠요'],
      ['users', '가족 증인', '할머니·삼촌을 읽기 전용으로 초대해 응원 한마디만 받아요'],
      ['team', '형제·자매 팀 도장', '같은 기기의 두 계약이 둘 다 인증한 날 팀 도장이 붙어요'],
      ['gift', '소원권 사용 표시', '7일마다 받은 소원권을 부모가 ‘썼어요’로 남겨요'],
      ['pen', '30일 뒤 편지', '시작 전에 200자 이상 쓴 편지가 30일이 끝나는 날 열려요'],
      ['receipt', '미달 영수증', '성공하지 못해도 채운 날·최고 연속·금액이 영수증으로 남아요'],
      ['shield', '보안 강화', '기록이 함부로 바뀌지 않게 점검을 더 꼼꼼히 해요'],
      /* v3.1 */
      ['gift', '소원권', '7일 연속이면 소원권 1장 · 30일을 기다리지 않는 중간 보상'],
      ['shield', '잠금 화면에 약속 숨기기', '아이 휴대폰 알림·캘린더에는 \'30일 약속\'으로만 보여요'],
      ['camera', '저사양 휴대폰 사진', '키즈폰에서도 큰 사진을 가볍게 줄여요 · 카메라 권한 푸는 방법 안내'],
      ['home', '냉장고 QR', '냉장고에 붙인 QR을 찍으면 바로 오늘 인증 화면이 열려요'],
      ['moon', '3일 쉼표', '여행·시험·아픈 날, 둘 다 동의하면 3일 쉬고 계약 끝이 밀려요']
    ];
    rows = [
      /* v3.9.5 */
      ['book', '인증 수첩', '아이가 올린 사진·메모를 날짜별로 한곳에 모아 봐요 · 포토 보드에서 [인증 수첩]'],
      ['flame', '30일 여정 미리보기', '7일차 소원권 · 15일차 반환점 · 보상 달성선에 무슨 일이 생기는지 미리 보여요'],
      /* v3.7.4 */
      ['clock', '하루는 한국 시각 기준', '해외에 있거나 시간대가 다른 폰에서도 부모·아이가 같은 날짜를 봐요'],
      ['plus', '아이폰 홈 화면 추가 안내', '사파리에서 열면 홈 화면에 추가하는 방법을 알려 드려요 · 알림은 홈 화면 앱에서 와요'],
      /* v3.7.3 */
      ['sun', '기본 글자 크게 · 할 일 먼저', '오늘 인증·찌르기 버튼이 첫 화면에 보여요 · 글자 크기는 설정에서 바꿀 수 있어요'],
      /* v3.7.2 */
      ['share', '자랑 카드·증명서 글씨 크게', '저장한 이미지의 날짜·라벨·주소가 폰에서도 또렷하게 보여요'],
      /* v3.7 */
      ['shield', '보호자 확인 먼저', '아이가 만든 계약도 보호자가 체크해야 서버에 저장돼요'],
      ['check', '저장 실패하면 다시 저장', '인터넷이 끊겨도 링크 대신 [다시 저장하기] · 연결되면 자동으로'],
      ['pen', '편지 칸 안내 깔끔하게', '200자 전에는 빨간 창 대신 칸 안에 몇 자 남았는지만'],
      ['spark', '말은 짧게, 글자는 크게', '아이 화면 문구를 줄이고 작은 글자를 13px 이상으로'],
      /* v3.6 */
      ['users', '대상 4개', '초등 · 청소년 · 대학생·취준 · 직장인·부모 — 역방향(자녀→부모) 계약도 있어요'],
      ['gift', '보상 티켓 해금형', '하루 0원 계약이면 돈 대신 「놀이공원 하루」 같은 보상이 30일 뒤 열려요'],
      ['image', '포토 보드 크게', '휴대폰에서 30칸이 화면 폭에 가깝게 커졌어요']
    ].concat(rows);
    openSheet(
      '<div class="sheet-head"><h3>' + ic('spark', 17) + ' 새 기능</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<p class="slead">2026년 12월 · 더 쉽고 안전하게 다듬었어요.</p>' +
      '<div class="help-steps">' + rows.slice(0, 10).map(function (r, i) {
        return '<div class="hs-row"><span class="hs-n">' + (i + 1) + '</span><span class="hs-ico">' + ic(r[0], 16) + '</span>' +
          '<div><b>' + r[1] + '</b><em>' + r[2] + '</em></div></div>';
      }).join('') + '</div>' +
      '<button class="gbtn" data-act="tpl">' + ic('receipt', 15) + ' 인쇄용 계약서 3종 보기</button>' +
      '<button class="cta" data-act="close">알겠어요</button>'
    );
  }

  /* 쉼표 이력 (정산 탭) */
  function pauseHistory(rs) {
    var list = ((App.st && App.st.pauses) || []).filter(function (p) { return p.dec && p.dec.kind === 'ok'; });
    if (!list.length) return '';
    return '<section class="card pause-hist fade-up"><div class="share-head"><b>' + ic('moon', 15) + ' 쉼표 기록</b><span>' + list.length + '회</span></div>' +
      list.map(function (p) {
        return '<p class="ph-row">' + fmtMD(p.from) + '부터 ' + p.days + '일 · 계약 끝이 ' + p.days + '일 밀렸어요</p>';
      }).join('') + '</section>';
  }

  function contractSummaryText(rs) {
    return '[작심삼공일] 30일 보상 계약\n' +
      '· 약속: ' + rs.cfg.goal + '\n' +
      '· 도전자: ' + nameOf('challenger') + ' / 응원자: ' + nameOf('sponsor') + '\n' +
      '· 기간: ' + fmtDot(rs.start) + ' — ' + fmtDot(rs.end) + ' (30일' + (rs.pauseAccepted ? ' + 쉼표 ' + rs.pauseAccepted * 3 + '일' : '') + ')\n' +
      (isTicket(rs) ? '· 보상 티켓: ' + ticketOf(rs.cfg) + ' · 30일 중 ' + rs.cfg.passDays + '일 성공 기준\n'
                    : '· 하루 ' + won(rs.cfg.perDay) + '원 · 30일 중 ' + rs.cfg.passDays + '일 성공 기준\n') +
      '· 지금 ' + rs.done + '일 인증 · ' + (isTicket(rs) ? rs.done + '/' + rs.cfg.passDays + ' 보상 칸' : won(rs.saved) + '원 적립') + '\n' +
      (rs.cfg.className ? '· ' + rs.cfg.className + ' 반 계약\n' : '') +
      (isTicket(rs) ? '보상은 앱이 보관하지 않고, 초대받은 두 사람만 볼 수 있어요.' : '돈은 앱이 보관하지 않고, 초대받은 두 사람만 볼 수 있어요.');
  }

  /* ---------------- 상단 칩 : 기본 2개 + 더보기 (v3.0 #13) ---------------- */
  function toolsBlock(rs, demo) {
    var r = Remind.get(App.room) || {};
    var open = !!App.toolsOpen;
    var out = '<button class="pill" data-act="my-link">' + ic('link', 13) + ' 내 링크 저장</button>';
    if (!demo) out += '<button class="pill' + (Remind.devOn(r) ? ' on' : '') + '" data-act="remind">' + ic('bell', 13) + ' ' + (Remind.devOn(r) ? (r.time + ' 알림') : '알림 설정') + '</button>';
    out += '<button class="pill more" data-act="tools" aria-expanded="' + open + '" aria-label="' + (open ? '메뉴 접기' : '메뉴 더보기') + '">' + (open ? '접기' : '더보기') + ic(open ? 'back' : 'chev', 12) + '</button>';
    if (open) {
      if (rs.round > 1) out += '<span class="pill static">' + rs.round + '회차</span>';
      if ((App.installEvent || iosAddable()) && !installClosed()) out += '<button class="pill" data-act="install-guide">' + ic('plus', 13) + ' 홈 화면 추가</button>';
      out += '<button class="pill" data-act="more">' + ic('type', 13) + ' 설정·기능</button>';
      out += '<button class="pill" data-act="album">' + ic('image', 13) + ' 30일 앨범</button>';
      out += '<button class="pill" data-act="notebook">' + ic('book', 13) + ' 인증 수첩</button>';
      if (rs.verifyEff === 'photo') {
        out += '<button class="pill" data-act="guide">' + ic('camera', 13) + ' 이렇게 찍어요</button>';
        out += '<button class="pill" data-act="report-open">' + ic('shield', 13) + ' 사진 지우기 요청</button>';
      }
      out += '<button class="pill" data-act="support">' + ic('help', 13) + ' 1:1 오류 문의</button>';
      out += '<a class="pill" href="qa.html" target="_blank" rel="noopener">' + ic('shield', 13) + ' 내 폰 점검</a>';   /* v3.7.4 : 실기기 점검 페이지 */
      if (!demo && ownRole(App.room) === 'sponsor' && App.role === 'sponsor') {
        out += '<button class="pill" data-act="witness-open">' + ic('users', 13) + ' 가족 증인</button>';
        out += '<button class="pill" data-act="recovery-open">' + ic('key', 13) + ' 복구 코드</button>';
      }
    }
    return out;
  }

  function weekSheet() {
    var rs = roomState(); if (!rs) return;
    var days = rs.days.filter(function (d) { var x = diffDays(d.date, rs.today); return x >= 0 && x <= 6; });
    var rows = days.map(function (d) {
      var ok = d.rec && d.rec.check, skip = d.rec && d.rec.skip;
      return '<div class="week-row"><span>' + fmtMDDOW(d.date) + '</span><b class="' + (ok ? 'ok' : skip ? 'sk' : (diffDays(d.date, rs.today) > 0 ? 'no' : '')) + '">' +
        (ok ? '인증 ' + stepText(rs, true) : skip ? '건너뜀' : diffDays(d.date, rs.today) > 0 ? '미인증' : '오늘') + '</b></div>';
    }).join('');
    openSheet(
      '<div class="sheet-head"><h3>' + ic('calendar', 17) + ' 이번 주 카드</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<p class="slead">' + esc(rs.cfg.goal) + ' · ' + rs.weekDone + '/' + rs.weekTotal + '일 · ' + (isTicket(rs) ? '보상 칸 ' + rs.done + '/' + rs.cfg.passDays : '이번 주 <span class="nw">' + won(rs.weekPaid * rs.cfg.perDay) + '원</span>') + '</p>' +
      '<div class="week-box">' + rows + '</div>' +
      '<button class="cta" data-act="week-card-share">' + ic('share', 16) + ' 이번 주 우리 집 1장 · 카톡 공유</button>' +
      '<button class="gbtn" data-act="week-card-save">' + ic('save', 15) + ' 이미지로 저장</button>' +
      '<button class="linkbtn" data-act="share-card-save">' + ic('save', 13) + ' 30일 자랑 카드로 저장</button>' +
      '<p class="fineprint">일요일마다 오늘 탭 위에 이 카드가 떠요.</p>'
    );
  }

  /* ---------------- v3.0 : 화면·글자 시트 ---------------- */
  function moreSheet() {
    var rs = roomState();
    var fs = V30.fs(), dm = V30.dayMode();
    var canPause = rs && !rs.over && !rs.beforeStart && !rs.pausedNow && !rs.pausePending && !rs.pauseUsed && canWrite();
    openSheet(
      '<div class="sheet-head"><h3>' + ic('type', 17) + ' 설정 · 기능</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<div class="opt-row"><div><b>글자 크기</b><span>글자가 작으면 크게</span></div>' +
        '<div class="seg sm"><button class="' + (fs === 'normal' ? 'on' : '') + '" data-act="fs" data-fs="normal" aria-pressed="' + (fs === 'normal') + '">보통</button>' +
        '<button class="' + (fs === 'large' ? 'on' : '') + '" data-act="fs" data-fs="large" aria-pressed="' + (fs === 'large') + '">크게</button>' +
        '<button class="' + (fs === 'xlarge' ? 'on' : '') + '" data-act="fs" data-fs="xlarge" aria-pressed="' + (fs === 'xlarge') + '">아주 크게</button></div></div>' +
      '<div class="opt-row"><div><b>낮 / 밤 화면</b><span>' +
          (dm === 'on' ? '밝은 낮 화면이에요' : '어두운 밤 화면이에요') +
          (App.theme === 'receipt' ? ' · 영수증 테마는 종이색' : '') + '</span></div>' +
        '<div class="seg sm" role="group" aria-label="낮밤 화면">' +
          '<button class="' + (dm === 'off' ? 'on' : '') + '" data-act="day-mode" data-mode="off" aria-pressed="' + (dm === 'off') + '">밤</button>' +
          '<button class="' + (dm === 'on' ? 'on' : '') + '" data-act="day-mode" data-mode="on" aria-pressed="' + (dm === 'on') + '">낮</button></div></div>' +
      (rs && !rs.over ? '<div class="opt-row"><div><b>3일 쉼표</b><span>여행·아플 때 둘 다 좋다고 하면 3일 쉬기</span></div>' +
        (rs.pausePending ? '<span class="pill static">답 기다리는 중</span>' : rs.pauseUsed ? '<span class="pill static">사용함</span>' : '<button class="gbtn sm" data-act="pause-open"' + (canPause ? '' : ' disabled') + '>쉬자고 하기</button>') + '</div>' : '') +
      '<div class="opt-row"><div><b>이번 주 카드</b><span>일요일에 이번 주를 한 장으로</span></div><button class="gbtn sm" data-act="week-card">보기</button></div>' +
      '<div class="opt-row"><div><b>30일 앨범</b><span>사진을 모아 인쇄·PDF로</span></div><button class="gbtn sm" data-act="album">열기</button></div>' +
      '<div class="opt-row"><div><b>인증 수첩</b><span>인증 사진·메모를 날짜별로</span></div><button class="gbtn sm" data-act="notebook">열기</button></div>' +
      (App.role === 'challenger' ? '' : '<div class="opt-row"><div><b>빈 계약서 템플릿</b><span>인쇄해서 쓰는 3종</span></div><button class="gbtn sm" data-act="tpl">보기</button></div>') +
      '<div class="opt-row"><div><b>' + ic('lock', 14) + ' 내 계정</b><span>' + (Auth.isLoggedIn() ? esc(Auth.label()) + ' · ' + esc(Auth.providerLabel()) : '폰을 바꿔도 내 계약을 다시 열 수 있어요') + '</span></div>' +
        '<button class="gbtn sm" data-act="' + (Auth.isLoggedIn() ? 'auth-account' : 'auth-open') + '">' + (Auth.isLoggedIn() ? '내 계정' : '로그인') + '</button></div>' +
      '<button class="gbtn" data-act="help" style="margin-top:8px">' + ic('help', 15) + (App.role === 'challenger' ? ' 사용법' : ' 사용법 · 버전 ' + V30.VERSION) + '</button>' +
      (App.role === 'challenger' ? '' : promoLine())
    );
  }
  /* v3.4 : 같은 운영자의 다른 서비스 소개 한 줄 — 끄면 다시 안 보임 (안심핑 #55) */
  function promoLine() {
    try { if (localStorage.getItem('jaksim301:promo-off') === '1') return ''; } catch (e) {}
    return '<div class="promo-line"><span>' + ic('heart', 13) + ' 부모님 약 챙기기는 <a href="https://angelsanho-cpu.github.io/ansim-ping/?ref=jaksim" target="_blank" rel="noopener">안심핑</a> (같은 운영자)</span>' +
      '<button class="linkbtn" data-act="promo-off">그만 보기</button></div>';
  }

  /* ============================================================
     v3.11 : 계정 로그인 · 내 계정 UI
     - 첫 화면 로그인 버튼(카카오 기본 · 이메일 보조) · 로그인 시트
     - 내 계정에 연결된 계약 목록(jaksim_my_rooms) → 로그인만으로 방 열기
     - 방 화면 「내 계정에 연결」 배너(jaksim_claim_room) · 연결 해제 · 로그아웃 · 회원탈퇴
     ============================================================ */
  /* 지금 주소에 표시를 붙인다(같은 사이트 안 주소) — 콜백이 /jaksim301/ 안 경로만 허용해 복귀 */
  function withFlags(flags) {
    var q = new URLSearchParams(location.search);
    Object.keys(flags || {}).forEach(function (k) { q.set(k, flags[k]); });
    return location.pathname + '?' + q.toString();
  }
  /* 로그인(카카오는 페이지를 떠났다가 돌아옴) 후 돌아올 주소 */
  function authNextUrl(kind, room) {
    if (kind === 'claim' && room) return withFlags({ authlogin: '1', authclaim: '1' });
    if (kind === 'upload' && room) {
      var t = tokenStore(room);
      return location.pathname + '?room=' + encodeURIComponent(room) + '&role=' + (t.own === 'challenger' ? 'challenger' : 'sponsor') + '&theme=' + App.theme + '&authlogin=1';
    }
    return withFlags({ authlogin: '1' });
  }
  /* v3.11.1 : 상단 헤더 오른쪽 로그인 버튼 — 로그인 전 「로그인」 · 로그인 뒤 「계정」
     기존 로그인 시트(auth-open) · 내 계정 시트(auth-account)를 그대로 연다.
     홈 머리글 전용이라 초대 링크(?room=…#k=)로 들어온 방 화면(아이·부모·증인)에는 나오지 않는다. */
  function authTopBtn() {
    if (Auth.isLoggedIn()) {
      return '<button class="top-auth on" type="button" data-act="auth-account" aria-label="내 계정">계정</button>';
    }
    return '<button class="top-auth" type="button" data-act="auth-open" data-method="kakao" aria-label="로그인">로그인</button>';
  }
  /* 홈 '진행 중인 약속' 칸 — 로그인한 계정에 연결된 계약(서버 목록) */
  function authRoomsBlock() {
    if (!Auth.isLoggedIn()) return '';
    var list = Array.isArray(App.myRooms) ? App.myRooms : [];
    var html = '<div class="auth-rooms"><div class="ar-h">' + ic('lock', 14) + ' <b>' + esc(Auth.label()) + '</b> 님의 계정에 연결된 약속 <span>' + list.length + '개</span></div>';
    if (!list.length) html += '<p class="ar-empty">계약을 열고 「내 계정에 연결」을 누르면 여기에 모여요. 폰을 바꿔도 로그인만으로 다시 열 수 있어요.</p>';
    list.slice(0, 8).forEach(function (m) {
      if (!m || !m.room) return;
      html += '<button class="ar-open" data-act="open-myroom" data-room="' + esc(m.room) + '"><b>' + esc(m.goal || '계약') + '</b><span>' + esc((m.names && m.names.challenger) || '') + ' · ' + (m.role === 'challenger' ? '도전자' : '응원자') + '로 참여</span></button>';
    });
    return html + '</div>';
  }
  /* 방 화면 — 이 계약을 내 계정에 연결(claim)하는 배너 */
  function authClaimBanner() {
    if (App.room === 'demo301') return '';
    if (Sync.status === 'denied' || Sync.status === 'unclaimed') return '';
    if (App.role === 'witness') return '';
    var own = ownRole(App.room);
    if (own !== 'challenger' && own !== 'sponsor') return '';
    if (Auth.roomEntry(App.room)) return '';          /* 이미 내 계정에 연결된 계약 */
    return '<div class="auth-band" role="note"><span>' + ic('lock', 14) + ' 이 방을 내 계정에 연결하면 폰을 바꾸거나 링크를 잃어도 <b>로그인만으로</b> 열 수 있어요</span>' +
      '<button class="ab-b" data-act="auth-claim">' + (Auth.isLoggedIn() ? '내 계정에 연결' : '계정에 연결') + '</button></div>';
  }
  /* 새 계약서 화면 맨 위 — 로그인 안내(서버에 올리기·링크 받기는 로그인 필요) */
  function authCreateNotice() {
    if (Auth.isLoggedIn()) return '';
    if (App.kakao) return '';   /* 카톡 인앱은 위에서 브라우저로 열기를 크게 안내한다 */
    return '<div class="auth-note" role="note">' + ic('lock', 15) +
      '<div><b>공유 링크를 만들려면 로그인이 필요해요</b>' +
      '<span>무료로 쓰고 미리 봐요 · 지금 쓴 내용은 이 기기에만 저장돼요</span></div>' +
      '<button class="gbtn sm" data-act="auth-open" data-method="kakao">카카오 로그인</button></div>';
  }

  /* ---------- 로그인 시트 ---------- */
  function authSheetOpen(opts) {
    opts = opts || {};
    App.authSheet = { next: opts.next || '', room: opts.room || '', tab: opts.tab === 'email' ? 'email' : 'kakao', msg: '', busy: false, email: '', tryInApp: false };
    App.authConsent = false;
    renderAuthSheet();
  }
  function authSheetCollect() {
    var a = App.authSheet; if (!a) return;
    var e = document.getElementById('authEmail'); if (e) a.email = String(e.value || '');
  }
  function renderAuthSheet() {
    var a = App.authSheet || {};
    var consent = !!App.authConsent;
    var inApp = App.kakao && !a.tryInApp;
    var html = '<div class="sheet-head"><h3>' + ic('lock', 17) + ' 계정 로그인</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<p class="slead">' + (a.next === 'upload' ? '새 계약서를 서버에 올리고 링크를 받으려면 로그인이 필요해요. '
        : a.next === 'claim' ? '계약을 내 계정에 연결하면 폰을 바꾸거나 링크를 잃어도 로그인만으로 열 수 있어요. '
        : '로그인하면 폰을 바꾸거나 링크를 잃어도 <b>내 계약</b>을 다시 열 수 있어요. ') +
        '초대 링크로 들어온 화면은 <b>로그인 없이</b> 그대로 쓸 수 있어요.</p>';
    if (inApp) {
      html += '<div class="auth-inapp">' + ic('link', 16) + ' <b>카카오톡 안에서는 로그인이 안 되거나 매번 풀려요.</b>' +
        '<span>크롬·사파리 같은 바깥 브라우저에서 로그인해 주세요. 초대 링크로 들어온 화면은 여기서도 그대로 열려요.</span>' +
        '<button class="cta" data-act="open-external">브라우저로 열기</button>' +
        '<button class="gbtn" data-act="auth-try-inapp">여기서 한 번 시도</button></div>';
      openSheet(html);
      return;
    }
    html += '<div class="consent-row auth-consent' + (consent ? ' on' : '') + '" data-act="auth-consent" role="checkbox" tabindex="0" aria-checked="' + (consent ? 'true' : 'false') + '">' +
        '<span class="cbox">' + (consent ? ic('check', 14) : '') + '</span>' +
        '<span><b>(필수) 계정 정보 수집·이용에 동의해요</b><em>로그인 수단(카카오 회원번호 또는 이메일)·닉네임·프로필 사진을 방 소유 확인과 기기 변경 시 복구 목적으로 씁니다. <a href="privacy.html" target="_blank" rel="noopener noreferrer">개인정보처리방침</a></em></span></div>';
    html += '<button class="cta auth-kakao" data-act="auth-kakao"' + (consent ? '' : ' disabled') + '>카카오로 로그인</button>';
    if (a.tab === 'email') {
      html += '<div class="auth-email">' +
        '<div class="field"><label for="authEmail">이메일</label><input class="input" id="authEmail" type="email" inputmode="email" autocomplete="email" maxlength="120" placeholder="name@example.com" value="' + esc(a.email || '') + '"></div>' +
        '<div class="field"><label for="authPw">비밀번호 (8자 이상)</label><input class="input" id="authPw" type="password" autocomplete="current-password" maxlength="100" placeholder="8자 이상"></div>' +
        '<button class="cta" data-act="auth-email-go"' + (consent ? '' : ' disabled') + '>이메일로 계속</button>' +
        '<p class="fineprint" style="text-align:left">처음이면 자동으로 가입돼요. 비밀번호 찾기는 아직 준비 중이라 잊었다면 카카오 로그인을 써 주세요. 이메일 계정과 카카오 계정은 따로 관리돼요.</p></div>';
    } else {
      html += '<button class="ghost" data-act="auth-email-tab"' + (consent ? '' : ' disabled') + '>이메일로 로그인·가입</button>';
    }
    html += '<p class="fineprint" style="text-align:left">동의하지 않으면 로그인과 새 계약서를 서버에 올리기는 쓸 수 없어요. 초대 링크로 들어온 화면은 로그인 없이 그대로 쓸 수 있어요.</p>';
    if (a.msg) html += '<div class="auth-msg" role="alert">' + esc(a.msg) + '</div>';
    openSheet(html);
  }
  async function authStartKakao() {
    var a = App.authSheet || {};
    if (!App.authConsent) { toast('동의에 체크해 주세요', false, 'error'); return; }
    await Auth.startKakao(authNextUrl(a.next, a.room));
  }
  async function authDoEmail() {
    var a = App.authSheet; if (!a || a.busy) return;
    if (!App.authConsent) { toast('동의에 체크해 주세요', false, 'error'); return; }
    var em = document.getElementById('authEmail'), pw = document.getElementById('authPw');
    a.email = String(em ? em.value : '');
    a.busy = true; a.msg = '';
    var r = await Auth.signInEmail(a.email, String(pw ? pw.value : ''));
    a.busy = false;
    if (!r.ok) { a.msg = r.msg || '로그인하지 못했어요.'; renderAuthSheet(); return; }
    await authAfterLogin();
  }
  /* 로그인 직후(시트 안 이메일 로그인) — 원래 하려던 일을 이어 간다 */
  async function authAfterLogin() {
    var a = App.authSheet || {};
    var next = a.next || '', room = a.room || '';
    App.authSheet = null; App.myRooms = null;
    try { closeSheet(); } catch (e) {}
    Auth.broadcast('login');
    toast('로그인했어요 · ' + Auth.label(), true);
    if (next === 'upload' && room) {
      var up = await uploadOwnedRoom(room);
      if (up && up.ok) {
        var t = tokenStore(room);
        location.href = location.pathname + '?room=' + encodeURIComponent(room) + '&role=' + (t.own === 'challenger' ? 'challenger' : 'sponsor') + '&theme=' + App.theme;
        return;
      }
      toast(up && up.err === 'nofunc' ? '서버 업데이트가 아직 안 됐어요 — 잠시 뒤 다시 시도해 주세요' : '서버에 올리지 못했어요 — 잠시 뒤 다시 시도해 주세요', false, 'error');
      await Auth.refreshMyRooms();
      render();
      return;
    }
    await Auth.refreshMyRooms();
    if (next === 'claim' && room) { render(); await authClaim(room); return; }
    if (App.route === 'room' && App.room && App.room !== 'demo301') { Sync.wake(); if (Sync.adapter === 'local') Sync.retry(); else Sync.pullOnce(); }
    render();
    /* 로그인 전에 만든 초안 화면이면 → 바로 내 계정으로 서버에 올린다 */
    if (App.route === 'new' && App.created && !App.created.ok) { await retryCreate(false); }
  }
  /* 기존 계약을 내 계정에 연결(claim) — 계약의 역할 토큰 보유를 서버가 확인 */
  async function authClaim(room) {
    room = room || (App.room !== 'demo301' ? App.room : '');
    if (!room) return;
    if (!Auth.isLoggedIn()) { authSheetOpen({ next: 'claim', room: room }); return; }
    try { closeSheet(); } catch (e) {}
    var tk = exactToken(room, ownRole(room) || App.role);
    if (!tk) { toast('이 방의 초대 열쇠가 이 기기에 없어요 — 초대 링크로 열어 주세요', true); return; }
    toast('계정에 연결하는 중…');
    var r = await rpc('jaksim_claim_room', { p_room: room, p_token: tk });
    if (r && r.ok === true) {
      toast('이제 내 계정의 계약이에요 — 폰을 바꿔도 로그인만으로 열 수 있어요', true);
      await Auth.refreshMyRooms();
      render();
      return;
    }
    if (r && r.ok === false && r.reason === 'already_owned') { toast('이미 다른 계정이 소유자예요 — 그 계정으로 로그인하거나 초대 링크로 계속 써 주세요', true); return; }
    if (r && r.ok === false && r.reason === 'need_link') { toast('계약에 준 초대 링크(도전자·응원자 열쇠)로 연 화면에서만 연결할 수 있어요', true); return; }
    if (r && r.err === 'nofunc') { toast('서버 업데이트(v3.11 SQL)가 아직 안 됐어요 — 잠시 뒤 다시 시도해 주세요', true); return; }
    toast('연결하지 못했어요 — 인터넷 연결을 확인해 주세요', false, 'error');
  }
  async function authLeave(room) {
    room = room || App.room;
    if (!room || !Auth.isLoggedIn()) return;
    var r = await rpc('jaksim_leave_room', { p_room: room });
    if (r && r.ok === true) {
      toast('계정 연결을 해제했어요 — 계약과 초대 링크는 그대로예요', true);
      await Auth.refreshMyRooms();
      try { closeSheet(); } catch (e) {}
      render();
      return;
    }
    toast('연결을 해제하지 못했어요 — 잠시 뒤 다시 눌러 주세요', false, 'error');
  }
  async function authLogout() {
    await Auth.logout();
    try { closeSheet(); } catch (e) {}
    toast('로그아웃했어요 — 이 기기의 방 열쇠는 그대로 남아 있어요', true);
    if (App.route === 'room' && App.room && App.room !== 'demo301') { Sync.wake(); if (Sync.adapter === 'local') Sync.retry(); else Sync.pullOnce(); }
    render();
  }
  /* ---------- 내 계정 시트 ---------- */
  function accountSheet() {
    if (!Auth.isLoggedIn()) { authSheetOpen({}); return; }
    var room = App.room && App.room !== 'demo301' ? App.room : '';
    var entry = room ? Auth.roomEntry(room) : null;
    var list = Array.isArray(App.myRooms) ? App.myRooms : [];
    var html = '<div class="sheet-head"><h3>' + ic('lock', 17) + ' 내 계정</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<div class="acct-kv"><span>로그인</span><b>' + esc(Auth.label()) + '</b></div>' +
      '<div class="acct-kv"><span>방식</span><b>' + esc(Auth.providerLabel()) + '</b></div>' +
      (room ? '<div class="acct-kv"><span>이 계약</span><b>' + (entry ? '내 계정에 연결돼 있어요' : (ownRole(room) ? '아직 연결 안 됨' : '이 기기에 열쇠 없음')) + '</b></div>' : '') +
      (room && ownRole(room) && !entry ? '<button class="cta" data-act="auth-claim">이 계약을 내 계정에 연결</button>' : '') +
      (room && entry ? '<button class="gbtn" data-act="auth-leave">이 계약 계정 연결 해제</button>' : '') +
      '<div class="acct-h"><h3>내 계정에 연결된 약속 <span>' + list.length + '개</span></h3></div>' +
      (list.length ? list.slice(0, 10).map(function (m) {
        return '<button class="acct-room" data-act="open-myroom" data-room="' + esc(m.room || '') + '"><b>' + esc(m.goal || '계약') + '</b><span>' + esc((m.names && m.names.challenger) || '') + ' · ' + (m.role === 'challenger' ? '도전자' : '응원자') + '</span></button>';
      }).join('') : '<p class="slead">계약을 열고 「내 계정에 연결」을 누르면 여기에 모여요. 폰을 바꿔도 로그인만으로 다시 열 수 있어요.</p>') +
      '<button class="gbtn" data-act="auth-myrooms-refresh">목록 새로고침</button>' +
      '<div class="acct-btns"><button class="gbtn" data-act="auth-logout">로그아웃</button><button class="gbtn danger" data-act="acct-delete-open">회원탈퇴</button></div>' +
      '<p class="fineprint">로그아웃하면 이 기기의 로그인만 풀려요(방 열쇠는 그대로 남아 링크로는 계속 보여요). 회원탈퇴는 되돌릴 수 없어요.</p>';
    openSheet(html);
  }
  /* ---------- 회원탈퇴 — 2단 확인 + 계약 처리 선택(모두 삭제 / 연결만 해제) ---------- */
  function clearLocalRoom(v) {
    if (!v) return;
    ['jaksim301:ops:', 'jaksim301:tk:', 'jaksim301:theme:', 'jaksim301:remind:', 'jaksim301:remind-skip:', 'jaksim301:retry:', 'jaksim301:seen:', 'jaksim301:split:', 'jaksim301:sp7:'].forEach(function (p) {
      try { localStorage.removeItem(p + v); } catch (e) {}
    });
    forgetMine(v);
  }
  function openDeleteSheet() {
    if (!Auth.isLoggedIn()) { authSheetOpen({}); return; }
    App.delSheet = { step: 1, choice: 'delete', msg: '', busy: false };
    renderDeleteSheet();
  }
  function renderDeleteSheet() {
    var d = App.delSheet || { step: 1, choice: 'delete' };
    var n = Auth.myRoomCount();
    var html = '<div class="sheet-head"><h3>회원탈퇴</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>';
    if (d.step === 1) {
      html += '<p class="slead">탈퇴하면 <b>로그인 계정과 카카오 연결</b>이 끊기고 되돌릴 수 없어요. 내 계정에 연결된 계약 ' + n + '개는 어떻게 할까요?</p>' +
        '<div class="consent-row' + (d.choice === 'delete' ? ' on' : '') + '" data-act="acct-del-choice" data-v="delete" role="checkbox" tabindex="0" aria-checked="' + (d.choice === 'delete' ? 'true' : 'false') + '">' +
          '<span class="cbox">' + (d.choice === 'delete' ? ic('check', 14) : '') + '</span>' +
          '<span><b>계약 데이터도 모두 삭제</b><em>내가 연결한 계약 ' + n + '개의 기록·사진 삭제를 서버에 요청해요. 서버 응답이 실패하면 사본이 남을 수 있어요.</em></span></div>' +
        '<div class="consent-row' + (d.choice === 'detach' ? ' on' : '') + '" data-act="acct-del-choice" data-v="detach" role="checkbox" tabindex="0" aria-checked="' + (d.choice === 'detach' ? 'true' : 'false') + '">' +
          '<span class="cbox">' + (d.choice === 'detach' ? ic('check', 14) : '') + '</span>' +
          '<span><b>계약은 남기고 내 계정 연결만 해제</b><em>초대 링크를 가진 사람은 계속 볼 수 있어요.</em></span></div>' +
        '<button class="cta" data-act="acct-del-next">다음</button>' +
        '<button class="gbtn" data-act="acct-del-back0">취소</button>';
    } else {
      html += '<p class="slead">정말 탈퇴하시겠어요? 아래에 <b>탈퇴</b>라고 적어 주세요.</p>' +
        '<div class="auth-msg" role="note">' + (d.choice === 'delete'
          ? '내 계정에 연결된 계약 ' + n + '개와 기록·사진의 서버 삭제를 요청하고, 카카오 연결을 끊어요.'
          : '계정과 카카오 연결은 지워지고, 계약과 기록은 초대 링크로 계속 볼 수 있어요.') + '</div>' +
        '<div class="field"><label for="acctDelWord">확인 문구</label><input class="input" id="acctDelWord" type="text" autocomplete="off" maxlength="10" placeholder="탈퇴"></div>' +
        '<button class="cta danger" data-act="acct-del-go"' + (d.busy ? ' disabled' : '') + '>' + (d.busy ? '탈퇴 처리 중…' : '정말 탈퇴합니다') + '</button>' +
        '<button class="gbtn" data-act="acct-del-back">뒤로</button>';
    }
    if (d.msg) html += '<div class="auth-msg" role="alert">' + esc(d.msg) + '</div>';
    openSheet(html);
  }
  async function doAccountDelete() {
    var d = App.delSheet; if (!d || d.busy) return;
    var inp = document.getElementById('acctDelWord');
    if (String((inp && inp.value) || '').trim() !== '탈퇴') { d.msg = '"탈퇴"라고 정확히 적어 주세요.'; renderDeleteSheet(); return; }
    var t = await Auth.fresh();
    if (!t) { d.msg = '로그인이 풀렸어요 — 다시 로그인해 주세요.'; renderDeleteSheet(); return; }
    d.busy = true; d.msg = ''; renderDeleteSheet();
    var res = null, st = 0;
    try {
      var r = await fetch(SUPA.url + '/functions/v1/jaksim-account-delete', {
        method: 'POST', headers: { apikey: SUPA.key, Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' },
        body: JSON.stringify({ rooms: d.choice })
      });
      st = r.status; res = await r.json().catch(function () { return null; });
    } catch (e) { st = 0; }
    d.busy = false;
    if (!(st === 200 && res && res.ok)) {
      d.msg = st === 0 ? '인터넷 연결을 확인해 주세요.' : (st === 404 ? '회원탈퇴 기능이 아직 서버에 배포되지 않았어요.' : '탈퇴하지 못했어요 — 잠시 뒤 다시 시도해 주세요.' + (res && res.error ? ' (' + res.error + ')' : ''));
      renderDeleteSheet();
      return;
    }
    var owned = [];
    if (d.choice === 'delete') {
      (Array.isArray(App.myRooms) ? App.myRooms : []).forEach(function (x) { if (x && x.room && /^[a-z0-9]{4,64}$/.test(String(x.room))) owned.push(String(x.room)); });
      if (Sync.room && Sync.room !== 'demo301' && owned.indexOf(Sync.room) < 0 && ownRole(Sync.room)) owned.push(Sync.room);
    }
    Auth.clear();
    App.myRooms = null; App.delSheet = null;
    try { closeSheet(); } catch (e2) {}
    Auth.broadcast('logout');
    if (d.choice === 'delete') {
      owned.forEach(function (rm) { clearLocalRoom(rm); });
      toast('탈퇴했어요 — 계정과 계약 기록을 지웠습니다', true);
      if (Sync.room && owned.indexOf(Sync.room) >= 0) { location.href = location.pathname; return; }
      render();
      return;
    }
    toast('탈퇴했어요 — 계약과 기록은 초대 링크로 계속 볼 수 있어요', true);
    render();
  }

  /* ---------------- v3.0 : 보안·안정성 ---------------- */
  function validateRoomId(id) {
    /* 방 번호는 서버 규칙(^[a-z0-9]{4,64}$)과 데모만 허용 — 주소에 넣는 값을 좁힌다 */
    return id === 'demo301' || /^[a-z0-9]{4,64}$/.test(String(id || ''));
  }
  function opSizeOk(ops) {
    try { return JSON.stringify(ops || []).length <= 300000; } catch (e) { return false; }
  }
  function errorBar() {
    if (!(App.errorCount >= 2) || App.errorShown) return '';
    App.errorShown = true;
    return '<div class="fail-bar soft" role="status"><span>' + ic('shield', 14) + ' 잠시 문제가 생겼어요 · 기록은 남아 있어요</span><button class="linkbtn" data-act="reload-app">새로고침</button></div>';
  }

  /* ============================================================
     v3.0 끝
     ============================================================ */

  /* ---------------- 시작 ---------------- */
  /* 방·계약서 화면은 검색에 나오지 않게 (홈만 색인) */
  function noIndex() {
    try {
      var m = document.querySelector('meta[name="robots"]');
      if (!m) { m = document.createElement('meta'); m.setAttribute('name', 'robots'); document.head.appendChild(m); }
      m.setAttribute('content', 'noindex, nofollow');
    } catch (e) {}
  }

  /* V32-010 : ?act=check · ?day=N 은 계약서 상태가 준비된 뒤에 연다 (최대 8초) */
  function openWhenReady(kind, day) {
    var tries = 0;
    (function tick() {
      if (App.route !== 'room' || App.role === 'witness') return;
      tries++;
      var rs = roomState();
      if (rs) {
        if (kind === 'check') checkSheet();
        else if (kind === 'day' && day) daySheet(day);
        return;
      }
      if (tries < 16) setTimeout(tick, 500);
      else toast('계약서를 못 불러왔어요 · 다시 열어 주세요');
    })();
  }

  function boot() {
    var q = new URLSearchParams(location.search);
    /* v3.0 : 반 단위 링크·시즌 랜딩·초대 보상 */
    classFromQuery();
    V30.season = seasonParam();
    /* v3.8 : 낮 테마 잠금 해제 — 초대 링크(?ref=invite)는 더 이상 해금 통로가 아니다.
       v3.8.3 : 기기 설정 자동 따라가기를 되돌림 — 기본은 밤 화면, 설정 → 낮/밤 화면에서 바꾼다. */
    V30.applyDom();
    /* 홈 화면 바로가기 '오늘 인증' → 마지막으로 연 계약서 */
    if (q.get('last') && !q.get('room') && !q.get('new')) {
      var first = mineList()[0];
      if (first && first.id) {
        /* v3.1 : 냉장고 QR(?last=1&act=check) — 열쇠 없는 주소라 인쇄해도 안전, 찍으면 이 기기의 계약서로 바로 인증 */
        location.replace(location.pathname + '?room=' + encodeURIComponent(first.id) + '&role=' + (first.role || 'challenger') + (q.get('act') === 'check' ? '&act=check' : ''));
        return;
      }
      /* V32-011 : 저장된 계약이 없는 기기에서 냉장고 QR 을 찍었을 때의 안내 */
      setTimeout(function () { toast('이 기기에 계약서가 없어요', true); }, 650);
    }
    var qt = q.get('theme');
    var inRoom = !!q.get('room');
    if (qt === 'photo' || qt === 'receipt') {
      App.theme = qt;
      App.urlTheme = qt;
      /* 초대 링크의 테마는 첫 진입 기본값일 뿐 — 방 설정이 이긴다 */
      if (!inRoom) { themeLocked = true; try { localStorage.setItem('jaksim301:theme', qt); } catch (e) {} }
    } else {
      try {
        var st = localStorage.getItem('jaksim301:theme');
        if (st === 'photo' || st === 'receipt') { App.theme = st; themeLocked = !inRoom; }
      } catch (e) {}
    }
    applyThemeDom();

    if (q.get('room')) {
      App.route = 'room';
      App.room = q.get('room');
      /* v3.0 : 방 번호는 서버 규칙(영소문자·숫자)만 — 이상한 주소는 홈으로 */
      if (!validateRoomId(App.room)) {
        location.replace(location.pathname);
        return;
      }
      App.role = normalizeRole(q.get('role'));
      /* 초대 열쇠: ?room=…#k=… → 방별로 저장한 뒤 주소창에서 지운다 */
      var hashTok = null;
      try {
        var mk = /(?:^#|&)k=([A-Za-z0-9_-]{16,200})/.exec(location.hash || '');
        if (mk) hashTok = mk[1];
      } catch (e) {}
      if (hashTok) {
        var tks = tokenStore(App.room);
        var fresh = tks[App.role] !== hashTok;
        var hadOwn = tks.own === 'challenger' || tks.own === 'sponsor';
        tks[App.role] = hashTok;
        /* 이미 이 방의 '내 역할'이 있으면 덮지 않는다 — 부모가 아이 링크를 열어도 미리보기만 */
        if (!hadOwn || tks.own === App.role) tks.own = App.role;
        saveTokens(App.room, tks);
        if (fresh) track('invite_open');
      } else if (App.room !== 'demo301' && !q.get('role')) {
        var ownR = ownRole(App.room);
        if (ownR) App.role = ownR;
      }
      if (App.room === 'demo301') track('demo_open');
      noIndex();
      if (location.hash) {
        try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
      }
      var qTab = q.get('tab');
      if (qTab === 'settle' || qTab === 'contract' || qTab === 'today') App.tab = qTab;
      if (!qt) {
        /* 이 기기에 저장된 방 기록에서 테마만 먼저 맞춘다 (서버 응답 전 깜빡임 방지) */
        var cfgTheme = null;
        try {
          var raw = localStorage.getItem('jaksim301:ops:' + App.room);
          if (raw) {
            var ops = JSON.parse(raw);
            for (var i = 0; i < ops.length; i++) if (ops[i].k === 'config' && ops[i].v && ops[i].v.theme) cfgTheme = ops[i].v.theme;
          }
        } catch (e) {}
        var roomPick = null;
        try { roomPick = localStorage.getItem(roomThemeKey(App.room)); } catch (e) {}
        var pick = (roomPick === 'photo' || roomPick === 'receipt') ? roomPick : cfgTheme;
        if (pick === 'photo' || pick === 'receipt') { App.theme = pick; applyThemeDom(); }
      }
      render();
      /* v3.11 : 로그인만으로 이 방 열기 — 이 기기에 초대 열쇠가 없고 계정에 연결된 계약이면 서버가 준 열쇠를 채택 */
      if (Auth.isLoggedIn() && App.room !== 'demo301' && !ownRole(App.room)) {
        Auth.refreshMyRooms().then(function () {
          var mm = Auth.roomEntry(App.room);
          if (mm) { Auth.adoptKeys(mm); App.role = mm.role === 'challenger' ? 'challenger' : 'sponsor'; }
          Sync.open(App.room);
        }).catch(function () { Sync.open(App.room); });
      } else {
        /* 이미 열쇠가 있는 방도 내 계약 목록을 받아 두어야 연결 배너·내 계정 상태가 맞다 */
        if (Auth.isLoggedIn() && App.room !== 'demo301') Auth.refreshMyRooms().then(function () { if (App.route === 'room' && App.room) render(); }).catch(function () {});
        Sync.open(App.room);
      }
      /* v3.4 : 열람 기록 · 최근 증인 열람 · 복구 후 안내 */
      setTimeout(function () { V34.seen(); V34.loadViews(); if (isWitness()) V34.info().then(function () { render(); }); }, 1500);
      try {
        if (localStorage.getItem('jaksim301:recovered') === App.room) {
          localStorage.removeItem('jaksim301:recovered');
          setTimeout(function () { toast('부모 화면을 되찾았어요 · 새 복구 코드를 만들어 두세요', true); }, 1200);
        }
      } catch (e) {}
      /* V32-010 : 계약서를 불러오기 전에 시트를 열면 아무 반응이 없었다 — 준비되면 연다 */
      var wantAct = q.get('act') === 'check' ? 'check' : (q.get('day') ? 'day' : '');
      var wantDay = Number(q.get('day')) || 0;
      if (wantAct) openWhenReady(wantAct, wantDay);
    } else if (q.get('new') !== null) {
      App.route = 'new';
      noIndex();
      track('create_start');
      var key = PRESETS[q.get('p')] ? q.get('p') : 'parent';
      App.draft = newDraft(key);
      App.cstep = 1; App.draftResumed = false;
      if (q.get('next')) {
        try {
          var nx = JSON.parse(localStorage.getItem('jaksim301:next') || 'null');
          if (nx && nx.goal) {
            App.draft = Object.assign(App.draft, {
              preset: PRESETS[nx.preset] ? nx.preset : 'parent',
              goal: String(nx.goal).slice(0, 20),
              perDay: clamp(Number(nx.perDay) || 5000, 1000, 100000),
              verify: nx.verify === 'check' ? 'check' : 'photo',
              passDays: Number(nx.passDays) || 27,
              bonus: String(nx.bonus || '').slice(0, 14),
              allowAlbum: nx.allowAlbum !== false,
              round: Math.max(1, Number(nx.round) || 1),
              prevRounds: Array.isArray(nx.prevRounds) ? nx.prevRounds : [],
              names: {
                challenger: (nx.names && nx.names.challenger) || '',
                sponsor: (nx.names && nx.names.sponsor) || ''
              }
            });
            App.draft.custom = !AMOUNTS.some(function (a) { return a.v === App.draft.perDay; });
            if (nx.sig) { App.sigData = nx.sig; App.sigDrawn = true; }
          }
          localStorage.removeItem('jaksim301:next');
        } catch (e) {}
      }
      if (q.get('goal')) { App.draft.goal = String(q.get('goal')).slice(0, 20); }
      if (q.get('amt')) App.draft.perDay = clamp(Number(q.get('amt')) || 5000, 1000, 100000);
      if (q.get('pass')) App.draft.passDays = clamp(Number(q.get('pass')) || 27, 1, 30);
      /* v3.6 : 보상 티켓(비금전) · 성인·역방향 계약 */
      if (q.get('tk')) { App.draft.ticket = String(q.get('tk')).slice(0, 20); App.draft.perDay = 0; App.draft.custom = true; }
      if (q.get('adult') === '1') App.draft.adult = true;
      if (q.get('pair') === '1') { App.draft.adult = true; App.draft.pair = true; }
      if (App.draft.adult) vDraftNames(App.draft);
      if (AGE_KEYS.indexOf(q.get('age')) >= 0) App.packAge = q.get('age');
      if (q.get('cn')) App.draft.names.challenger = String(q.get('cn')).slice(0, 8);
      if (q.get('sn')) App.draft.names.sponsor = String(q.get('sn')).slice(0, 8);
      /* v3.0 : 작성하던 계약서가 12시간 안에 있으면 이어 쓴다 */
      try {
        var savedDraft = JSON.parse(localStorage.getItem('jaksim301:draft') || 'null');
        /* v3.8.3 : 성인 계약 링크(?adult=1)는 작성 중이던 초안보다 우선한다 — 초안이 adult=false를 덮지 않게 */
        if (savedDraft && savedDraft.d && savedDraft.d.goal && Date.now() - (savedDraft.at || 0) < 12 * 3600e3 &&
            !q.get('next') && !q.get('goal') && !q.get('amt') && !q.get('pass') && !q.get('tk') && !q.get('adult') && !q.get('pair')) {
          App.draft = Object.assign(App.draft, savedDraft.d);
          App.draftTouched = true;
          App.cstep = clamp(Number(savedDraft.step) || 1, 1, 3);
          App.draftResumed = true;
          setTimeout(function () { toast('작성하던 계약서를 이어 왔어요'); }, 650);
          setTimeout(function () { if (App.route === 'new' && !App.created && App.cstep > 1) scrollToCreateStep(App.cstep, true); }, 120);
        }
      } catch (e) {}
      App.draft.custom = !AMOUNTS.some(function (a) { return a.v === App.draft.perDay; });
      render();
    } else {
      App.route = 'home';
      /* v3.9a : 성인(?adult=1)·둘의 내기(?pair=1) 링크로 온 사람에게는 홈 문구를 바꾼다 (랜딩 메타는 그대로) */
      App.heroFlavor = q.get('pair') === '1' ? 'pair' : (q.get('adult') === '1' ? 'adult' : '');
      /* v3.10.1 : ?age=univ|work 로 홈에 오면 그 대상을 고른 채(어른 칩 펼침) */
      if (AGE_KEYS.indexOf(q.get('age')) >= 0) App.packAge = q.get('age');
      /* v3.10.4 : ?tab=make|mine|info 로 첫 화면 칸을 고른 채 · 어른 계약 링크는 만들기 칸 */
      if (['make', 'mine', 'info'].indexOf(q.get('tab')) >= 0) App.homeTab = q.get('tab');
      else if (App.heroFlavor || q.get('age')) App.homeTab = 'make';
      track('home_view');
      render();
    }

    /* ---- v3.11 : 로그인 세션 준비 · 로그인 콜백 복귀 처리 ---- */
    function cleanAuthFlags() {
      try {
        var cq = new URLSearchParams(location.search);
        ['authlogin', 'authclaim', 'authopen'].forEach(function (k) { cq.delete(k); });
        var qs = cq.toString();
        history.replaceState(null, '', location.pathname + (qs ? '?' + qs : ''));
      } catch (e) {}
    }
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        var authBc = new BroadcastChannel('jaksim301-auth');
        authBc.onmessage = function (ev) {
          var ty = ev && ev.data && ev.data.type;
          if (ty !== 'login' && ty !== 'logout') return;
          if (ty === 'logout') App.myRooms = null;
          if (Auth.isLoggedIn()) Auth.refreshMyRooms().then(function () { render(); });
          else render();
        };
      } catch (e) {}
    }
    if (Auth.isLoggedIn()) {
      /* 액세스 토큰이 곰 만료되면 미리 갱신하고, 내 계약 목록을 받아 둔다 */
      Auth.fresh().then(function () { return App.route === 'home' ? Auth.refreshMyRooms() : null; }).then(function () { if (App.route === 'home') render(); }).catch(function () {});
    }
    if (q.get('authlogin') === '1') {
      var wantClaim = q.get('authclaim') === '1' && App.route === 'room';
      cleanAuthFlags();
      if (Auth.isLoggedIn()) {
        Auth.broadcast('login');
        setTimeout(function () { toast('로그인했어요 · ' + Auth.label(), true); }, 400);
        Auth.refreshMyRooms().then(function () { render(); });
        if (wantClaim) setTimeout(function () { authClaim(App.room); }, 1400);
      }
    } else if (q.get('authopen') === '1') {
      cleanAuthFlags();
      setTimeout(function () { authSheetOpen({}); }, 300);
    }

    setInterval(function () {
      v394syncDay();
      paintCountdown();
      Remind.check();
      if (App.route === 'room' && document.visibilityState === 'visible') Photos.retry();
    }, 30000);
    /* v3.9.4 P0-1 : 자정 10분 전 ~ 자정 사이엔 1초마다 남은 시간을 다시 그리고, 자정이 넘으면 바로 날짜를 바꾼다 */
    setInterval(function () {
      if (msToMidnight() < 600000 || todayKey() !== App.todayKey) { if (!v394syncDay()) paintCountdown(); }
    }, 1000);

    if (App.route === 'room' && Sync.room && Sync.room !== 'demo301') { Photos.loadPending(); setTimeout(function () { Remind.check(); }, 3000); }

    /* 방을 지우고 홈으로 돌아올 때 안내 */
    try {
      var fl = sessionStorage.getItem('jaksim301:flash');
      if (fl) {
        sessionStorage.removeItem('jaksim301:flash');
        setTimeout(function () { toast(fl, true); }, 350);
      }
    } catch (e) {}

    /* v3.0 : 화면 오류가 있던 날은 한 번만 익명으로 센다 (운영자가 오류를 알 수 있게) */
    try {
      if ((window.__errCount || 0) > 0) {
        var errDay = localStorage.getItem('jaksim301:errday') || '';
        if (errDay !== App.todayKey) { localStorage.setItem('jaksim301:errday', App.todayKey); track('js_error'); }
      }
    } catch (e) {}

    /* v3.0 : 만들던 계약서가 있으면 창을 닫기 전에 확인 */
    window.addEventListener('beforeunload', function (e) {
      /* V32-194 : 초안이 이미 기기에 저장됐으면 경고하지 않는다 (0.4초 안에 닫을 때만) */
      if (App.route === 'new' && !App.created && App.draftDirty === true) { e.preventDefault(); e.returnValue = ''; return ''; }
    });

    /* v3.0 : 사진을 기기에 오래 보관하도록 한 번 요청 (브라우저가 지원하면) */
    try {
      if (navigator.storage && navigator.storage.persist && !localStorage.getItem('jaksim301:persist')) {
        navigator.storage.persisted().then(function (p) {
          return p ? true : navigator.storage.persist();
        }).then(function (ok) {
          if (ok) { try { localStorage.setItem('jaksim301:persist', '1'); } catch (e) {} }
        }).catch(function () {});
      }
    } catch (e) {}

    /* 홈 화면 설치 · 오프라인 셸 (C25) */
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
      try {
        /* 안심핑#113 : sw.js?v= 는 앱 버전(VERSION)과 같이 올린다 — 캐시 이름 'jaksim301-v<버전>-<자원번호>' 와 짝 */
        /* v3.9.4 : 새 워커는 설치 즉시 넘겨받는다(skipWaiting) — 'installed'·waiting 을 못 보고 지나가도
           옛 워커가 이 화면을 맡고 있었다면 교체 순간(controllerchange)에 안내한다. 첫 설치는 안내하지 않는다 */
        var hadCtl = !!navigator.serviceWorker.controller;
        /* 새로고침 도중에 교체가 끝나 버리면 이벤트를 하나도 못 본다 — 이 화면의 파일 번호(app.js?v=)보다
           새 캐시가 있으면 새 버전이 준비된 것 */
        var newerCache = function () {
          try {
            var sc = document.querySelector('script[src*="app.js?v="]');
            var mine = sc ? +((sc.getAttribute('src').match(/app\.js\?v=(\d+)/) || [])[1] || 0) : 0;
            if (!mine || !window.caches) return;
            caches.keys().then(function (ks) {
              var newer = ks.some(function (k) { var m = k.match(/^jaksim301-v[0-9a-z]+-(\d+)(.*)$/); return m && (+m[1] > mine || (+m[1] === mine && m[2])); });
              if (newer && !App.updateReady) { App.updateReady = true; render(); }
            }).catch(function () {});
          } catch (e) {}
        };
        navigator.serviceWorker.addEventListener('controllerchange', function () {
          if (hadCtl && !App.updateReady) { App.updateReady = true; render(); }
          newerCache();
        });
        setTimeout(newerCache, 1500);
        navigator.serviceWorker.register('sw.js?v=84').then(function (reg) {
          function watch(nw) {
            if (!nw) return;
            nw.addEventListener('statechange', function () {
              if (nw.state === 'installed' && navigator.serviceWorker.controller) { App.updateReady = true; render(); }
            });
          }
          /* v3.9.4 : 새로고침 도중 브라우저가 먼저 새 워커를 받아 두면 updatefound 를 놓친다 — 이미 기다리는(설치 중인) 워커도 본다 */
          if (reg.waiting && navigator.serviceWorker.controller) { App.updateReady = true; render(); }
          else watch(reg.installing);
          reg.addEventListener('updatefound', function () { watch(reg.installing); });
        }).catch(function () {});
      } catch (e) {}
    }
  }

  /* 화면이 돌아오면 폴링을 기다리지 않고 즉시 한 번 동기화 */
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState !== 'visible') return;
    if (App.route === 'room' && Sync.room) { Sync.wake(); Sync.pullOnce(); }
    Photos.retry();
    if (typeof Remind !== 'undefined') Remind.check();
  });
  /* v2.7 : 오프라인 → 온라인이 되면 바로 받기·보내기·사진 재전송 */
  window.addEventListener('online', function () {
    if (App.route === 'room' && Sync.room && Sync.room !== 'demo301') {
      Sync.wake();
      if (Sync.adapter === 'local') Sync.retry(); else Sync.pullOnce();
      Sync.push();
      if (App.syncError || Sync.status === 'offline') toast('다시 연결됐어요', true);
    }
    Photos.retry();
  });
  /* V32-088 : 뒤로 가기로 돌아온 화면(bfcache)에서도 바로 동기화 */
  window.addEventListener('pageshow', function (e) {
    if (!e.persisted) return;
    if (App.route === 'room' && Sync.room && Sync.room !== 'demo301') { Sync.wake(); Sync.pullOnce(); Sync.push(); }
    Photos.retry();
  });
  window.addEventListener('offline', function () {
    if (App.route === 'room' && Sync.room && Sync.room !== 'demo301' && Sync.status !== 'denied') {
      Sync.status = 'offline'; render();
    }
  });

  /* v3.0 : 키보드로 탭 이동 (1 오늘 · 2 정산 · 3 계약서) — 입력 중·시트 열림 때는 빼고 */
  document.addEventListener('keydown', function (e) {
    if (App.route !== 'room') return;
    var sh = document.getElementById('sheet');
    if (sh && !sh.hidden) return;
    var t = e.target;
    if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === '1' || e.key === '2' || e.key === '3') {
      App.tab = e.key === '1' ? 'today' : e.key === '2' ? 'settle' : 'contract';
      render();
      window.scrollTo(0, 0);
    }
  });
  /* v3.0 : 오류가 겹치면 한 번만 짧게 알린다 (기록은 그대로) */
  window.addEventListener('error', function () {
    App.errorCount = Math.max(App.errorCount || 0, window.__errCount || 1);
    if (App.errorCount >= 2 && !App.errorShown && App.route === 'room') render();
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  window.__jaksim = { App: App, Sync: Sync, derive: derive, roomState: roomState, stampLabel: stampLabel, v394syncDay: v394syncDay, growCard: growCard, PRESETS: PRESETS, setTheme: setTheme, render: render, Photos: Photos, Cloud: Cloud };
})();
