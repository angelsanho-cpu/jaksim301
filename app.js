/* =========================================================================
   작심삼공일 v2.1 — 30일 계약 로그
   -------------------------------------------------------------------------
   · 두 가지 스킨 : photo(딥블랙 포토캘린더) / receipt(아날로그 영수증)
   · 이벤트 소싱 : 방 1개 = Supabase 행 1개(public.jaksim301_rooms) · ops 배열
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
  var clamp = function (n, a, b) { return Math.max(a, Math.min(b, n)); };
  var FONT = '"Pretendard Variable", "Pretendard", -apple-system, "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", "Noto Sans CJK KR", sans-serif';
  var MONO = '"IBM Plex Mono", "Nanum Gothic Coding", ui-monospace, "SF Mono", Menlo, monospace';

  var DOW = ['일', '월', '화', '수', '목', '금', '토'];

  function dateKey(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function parseKey(k) { var p = String(k).split('-').map(Number); return new Date(p[0], p[1] - 1, p[2]); }
  function addDays(k, n) { var d = parseKey(k); d.setDate(d.getDate() + n); return dateKey(d); }
  function diffDays(a, b) { return Math.round((parseKey(b) - parseKey(a)) / 86400000); }
  function todayKey() { return dateKey(new Date()); }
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

  /* 폰 사진 → 가로 480px · JPEG 0.72 (수십 KB) */
  function compressImage(file, cb) {
    var reader = new FileReader();
    reader.onerror = function () { cb(null); };
    reader.onload = function () {
      var img = new Image();
      img.onerror = function () { cb(null); };
      img.onload = function () {
        try {
          var MAX = 480;
          var w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
          if (!w || !h) { cb(null); return; }
          var sc = Math.min(1, MAX / Math.max(w, h));
          var cw = Math.max(1, Math.round(w * sc)), ch = Math.max(1, Math.round(h * sc));
          var cv = document.createElement('canvas');
          cv.width = cw; cv.height = ch;
          var ctx = cv.getContext('2d');
          ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cw, ch);
          ctx.drawImage(img, 0, 0, cw, ch);
          cb(cv.toDataURL('image/jpeg', 0.72));
        } catch (e) { cb(null); }
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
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
    back: '<path d="M14.5 5.5L8 12l6.5 6.5"/>',
    arrow: '<path d="M4.5 12h15M13.5 6l6 6-6 6"/>'
  };
  function ic(name, size) {
    return '<svg class="ic" width="' + (size || 16) + '" height="' + (size || 16) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICONS[name] || '') + '</svg>';
  }

  /* ---------------- 정의 ---------------- */
  var SUPA = {
    url: 'https://dvguhjohruxjlynysams.supabase.co',
    key: 'sb_publishable_-jX_Oqp3PZ1ZOseT0dbODg_6iUHSsol',
    table: 'jaksim301_rooms'
  };
  var H = function () { return { apikey: SUPA.key, Authorization: 'Bearer ' + SUPA.key }; };
  var HJ = function () { return { apikey: SUPA.key, Authorization: 'Bearer ' + SUPA.key, 'Content-Type': 'application/json' }; };

  var PRESETS = {
    parent: {
      key: 'parent', icon: 'users', emoji: '👨‍👩‍👧', name: '부모·자녀', tag: '허락', short: '허락받고 싶은 게 있을 때',
      examples: ['30일 춤 연습하고 오디션 지원', '강아지 입양 준비 30일', '시험 D-30 매일 6시간 순공'],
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
  var AMOUNTS = [
    { v: 5000, label: '5,000원', sub: '총 15만' },
    { v: 10000, label: '10,000원', sub: '총 30만' },
    { v: 20000, label: '20,000원', sub: '총 60만' }
  ];
  var PASS_OPTS = [
    { v: 27, label: '27일', sub: '3일 유예' },
    { v: 25, label: '25일', sub: '5일 유예' },
    { v: 30, label: '30일', sub: '완벽주의' }
  ];
  /* 데모 방 10일 인증 ↔ 샘플 썸네일 */
  var SAMPLE_DAY = { 1: 1, 2: 2, 3: 3, 4: 4, 6: 5, 7: 6, 8: 7, 10: 8, 11: 9, 12: 10 };

  /* ---------------- 상태 계산 (이벤트 소싱) ---------------- */
  function derive(ops) {
    var st = { cfg: null, rec: {}, nudges: [] };
    var list = (ops || []).slice().sort(function (a, b) {
      return ((a.t || 0) - (b.t || 0)) || (String(a.id) < String(b.id) ? -1 : 1);
    });
    for (var i = 0; i < list.length; i++) {
      var op = list[i];
      if (!op || !op.k) continue;
      if (op.k === 'config') {
        st.cfg = Object.assign({}, st.cfg || {}, op.v || {});
        if (op.v && op.v.names) st.cfg.names = Object.assign({}, op.v.names);
      } else if (op.k === 'check') {
        st.rec[op.date] = { check: { id: op.id, t: op.t, memo: op.memo || '', hasPhoto: !!op.hasPhoto } };
      } else if (op.k === 'skip') {
        st.rec[op.date] = { skip: true };
      } else if (op.k === 'undo') {
        delete st.rec[op.date];
      } else if (op.k === 'nudge') {
        st.nudges.push({ id: op.id, from: op.from, t: op.t, note: op.note || '' });
      }
    }
    return st;
  }

  function roomState() {
    var st = App.st;
    if (!st || !st.cfg) return null;
    var cfg = st.cfg;
    var today = App.todayKey;
    var start = cfg.start || today;
    var elapsedRaw = diffDays(start, today);
    var elapsed = clamp(elapsedRaw, 0, 29);
    var days = [], done = 0, skipped = 0;
    for (var i = 1; i <= 30; i++) {
      var date = addDays(start, i - 1);
      var rec = st.rec[date] || null;
      var status;
      if (rec && rec.check) { status = 'done'; done++; }
      else if (rec && rec.skip) { status = 'skip'; skipped++; }
      else if (i - 1 < elapsedRaw) { status = 'miss'; }
      else { status = 'future'; }
      if (date === today) {
        if (status === 'done') status = 'done-today';
        else if (status === 'skip') status = 'skip-today';
        else status = 'today';
      }
      days.push({ i: i, date: date, status: status, rec: rec });
    }
    var todayDay = null;
    for (var j = 0; j < days.length; j++) if (days[j].date === today) { todayDay = days[j]; break; }
    if (!todayDay) todayDay = days[days.length - 1];

    var total = cfg.perDay * 30;
    var saved = done * cfg.perDay;
    var remainingAfterToday = Math.max(0, 30 - (elapsed + 1));
    return {
      cfg: cfg, start: start, end: addDays(start, 29), today: today,
      elapsed: elapsed, elapsedRaw: elapsedRaw, days: days,
      done: done, skipped: skipped, missed: Math.max(0, elapsedRaw - done - skipped),
      saved: saved, total: total, todayDay: todayDay,
      dLabel: 'D+' + Math.max(1, Math.min(30, elapsedRaw + 1)),
      onTrack: (done + remainingAfterToday) >= (cfg.passDays || 27),
      roles: (PRESETS[cfg.preset] || PRESETS.parent).roles
    };
  }

  /* ---------------- Supabase ---------------- */
  async function supaGetRow(id) {
    var r = await fetch(SUPA.url + '/rest/v1/' + SUPA.table + '?select=ops&id=eq.' + encodeURIComponent(id), {
      headers: H(), cache: 'no-store'
    });
    if (!r.ok) throw new Error('get ' + r.status);
    var rows = await r.json();
    return (Array.isArray(rows) && rows[0]) ? rows[0] : null;
  }
  async function supaUpsertOps(id, ops) {
    var row = await supaGetRow(id);
    if (row) {
      var server = Array.isArray(row.ops) ? row.ops : [];
      var seen = {};
      server.forEach(function (o) { if (o && o.id) seen[o.id] = 1; });
      var add = (ops || []).filter(function (o) { return o && o.id && !seen[o.id]; });
      if (!add.length) return true;
      var r = await fetch(SUPA.url + '/rest/v1/' + SUPA.table + '?id=eq.' + encodeURIComponent(id), {
        method: 'PATCH',
        headers: Object.assign({ Prefer: 'return=minimal' }, HJ()),
        body: JSON.stringify({ ops: server.concat(add), updated_at: new Date().toISOString() })
      });
      return r.ok;
    }
    var r2 = await fetch(SUPA.url + '/rest/v1/' + SUPA.table, {
      method: 'POST',
      headers: Object.assign({ Prefer: 'return=minimal' }, HJ()),
      body: JSON.stringify({ id: id, ops: ops || [] })
    });
    return r2.ok;
  }

  /* ---------------- Sync ---------------- */
  var Sync = {
    room: '', ops: new Map(), status: 'init', adapter: 'local',
    bc: null, _timer: null, _pushing: false, _dirty: false, _lastErr: 0,

    storeKey: function () { return 'jaksim301:ops:' + this.room; },

    load: function () {
      try {
        var raw = localStorage.getItem(this.storeKey());
        if (raw) {
          JSON.parse(raw).forEach(function (o) {
            if (o && o.id && !Sync.ops.has(o.id)) Sync.ops.set(o.id, o);
          });
        }
      } catch (e) {}
    },
    persist: function () {
      try { localStorage.setItem(this.storeKey(), JSON.stringify(Array.from(this.ops.values()))); } catch (e) {}
    },
    add: function (op) {
      if (!op || !op.id || this.ops.has(op.id)) return false;
      this.ops.set(op.id, op);
      return true;
    },
    setStatus: function (s) { if (this.status !== s) { this.status = s; render(); } },

    open: async function (room) {
      this.room = room;
      this.ops = new Map();
      this.load();
      if (typeof BroadcastChannel !== 'undefined') {
        try {
          this.bc = new BroadcastChannel('jaksim301:' + room);
          this.bc.onmessage = function (e) {
            if (Sync.add(e.data)) { Sync.persist(); Sync.changed(); }
          };
        } catch (e) {}
      }
      App.st = derive(Array.from(this.ops.values()));
      render();
      await this.startCloud();
    },

    startCloud: async function () {
      try {
        var row = await supaGetRow(this.room);
        if (row && Array.isArray(row.ops)) {
          row.ops.forEach(function (o) { Sync.add(o); });
          this.persist();
        }
        this.adapter = 'supabase';
        this.status = 'live';
        App.st = derive(Array.from(this.ops.values()));
        adoptRoomTheme();
        render();
        this.poll();
        if (this.room === 'demo301' && this.ops.size === 0) this.seedDemo();
        return;
      } catch (e) {
        this.adapter = 'local';
        this.status = 'local';
        render();
        setTimeout(function () { if (Sync.adapter === 'local') Sync.retry(); }, 5000);
      }
    },

    retry: async function () {
      try {
        var row = await supaGetRow(this.room);
        if (row && Array.isArray(row.ops)) row.ops.forEach(function (o) { Sync.add(o); });
        this.adapter = 'supabase';
        this.status = 'live';
        App.st = derive(Array.from(this.ops.values()));
        adoptRoomTheme();
        render();
        this.poll();
        if (this.room === 'demo301' && this.ops.size === 0) this.seedDemo();
      } catch (e) { this.status = 'local'; render(); }
    },

    poll: async function () {
      var self = this;
      if (this._polling) return;
      this._polling = true;
      while (this.room) {
        try {
          var row = await supaGetRow(this.room);
          var n = 0;
          if (row && Array.isArray(row.ops)) row.ops.forEach(function (o) { if (self.add(o)) n++; });
          if (n) { this.persist(); this.changed(); }
          if (this.status !== 'live') { this.status = 'live'; this.changed(); }
        } catch (e) {
          if (Date.now() - this._lastErr > 15000) { this._lastErr = Date.now(); if (this.status !== 'local') { this.status = 'local'; this.changed(); } }
        }
        await sleep(4000);
      }
      this._polling = false;
    },

    push: async function () {
      if (this.adapter !== 'supabase' && this.adapter !== 'local') return;
      if (this._pushing) { this._dirty = true; return; }
      this._pushing = true;
      try {
        var ok = await supaUpsertOps(this.room, Array.from(this.ops.values()));
        if (ok) {
          if (this.adapter !== 'supabase') { this.adapter = 'supabase'; this.status = 'live'; render(); }
        } else if (this.status !== 'local') { this.status = 'local'; render(); }
      } catch (e) {
        if (this.status !== 'local') { this.status = 'local'; render(); }
      }
      this._pushing = false;
      if (this._dirty) { this._dirty = false; this.push(); }
    },

    send: function (op) {
      if (!op.id) op.id = uid();
      if (!op.t) op.t = Date.now();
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
      App.st = derive(Array.from(this.ops.values()));
      if (immediate) { render(); return; }
      if (this._timer) return;
      this._timer = setTimeout(function () { self._timer = null; render(); }, 40);
    },

    /* 데모 방: 30일 춤 연습 → 오디션 지원 (10,000원 × 30일 = 30만) */
    seedDemo: function () {
      var today = App.todayKey;
      var start = addDays(today, -12);
      var now = Date.now();
      var cfg = {
        preset: 'parent',
        goal: '30일 춤 연습 → 오디션 지원',
        perDay: 10000, days: 30, verify: 'photo', passDays: 27,
        names: { challenger: '지우', sponsor: '엄마' },
        start: start, createdAt: now - 13 * 864e5, demo: true, theme: 'photo'
      };
      var ops = [{ id: 'demo-cfg', t: now - 13 * 864e5, k: 'config', v: cfg }];
      var memos = {
        1: '학원 첫날 · 워밍업 20분',
        2: '기본 스텝 30분',
        3: '거울 보면서 8카운트',
        4: '몸이 무거워서 15분만',
        6: '새 안무 1절 외우기',
        7: '영상으로 내 폼 체크',
        8: '스트레칭 + 30분 연습',
        10: '오디션 곡으로 처음부터',
        11: '친구 앞에서 한 번',
        12: '촬영해서 엄마한테 보여줌'
      };
      var skippedDays = { 5: 1, 9: 1 };
      for (var i = 1; i <= 12; i++) {
        var date = addDays(start, i - 1);
        if (memos[i]) {
          ops.push({ id: 'demo-chk-' + i, t: now - (13 - i) * 864e5, k: 'check', date: date, memo: memos[i], hasPhoto: true });
        } else if (skippedDays[i]) {
          ops.push({ id: 'demo-skip-' + i, t: now - (13 - i) * 864e5, k: 'skip', date: date });
        }
      }
      ops.push({ id: 'demo-nudge-1', t: now - 2 * 3600e3, k: 'nudge', from: 'sponsor', note: '오늘도 화이팅!' });
      this.sendMany(ops);
    }
  };

  /* ---------------- 사진 (별도 행) ---------------- */
  var Photos = {
    cache: {},
    rowId: function (date) { return Sync.room + '~p~' + date; },
    key: function (date) { return 'jaksim301:ph:' + Sync.room + ':' + date; },
    get: async function (date) {
      var k = this.key(date);
      if (this.cache[k]) return this.cache[k];
      try {
        var raw = localStorage.getItem(k);
        if (raw) { this.cache[k] = raw; return raw; }
      } catch (e) {}
      try {
        var row = await supaGetRow(this.rowId(date));
        var p = row && Array.isArray(row.ops) && row.ops[0] && row.ops[0].p;
        if (p) { this.cache[k] = p; return p; }
      } catch (e) {}
      return null;
    },
    put: async function (date, dataUrl) {
      var k = this.key(date);
      this.cache[k] = dataUrl;
      try { localStorage.setItem(k, dataUrl); } catch (e) {}
      try {
        await supaUpsertOps(this.rowId(date), [{ id: 'ph-' + date, t: Date.now(), p: dataUrl }]);
      } catch (e) {}
    }
  };

  /* ---------------- 앱 상태 ---------------- */
  var App = {
    route: 'home', room: '', role: 'challenger', tab: 'today', theme: 'photo',
    draft: null, st: null, created: null, creating: false,
    todayKey: todayKey(), pendingPhoto: null,
    sigDrawn: false, sigData: null,
    lastNudgeId: null, nudgeCooldown: 0
  };
  var photoBusy = {};
  var themeLocked = false;

  function isR() { return App.theme === 'receipt'; }
  function preset() { return PRESETS[(App.st && App.st.cfg && App.st.cfg.preset) || 'parent'] || PRESETS.parent; }
  function cfgOf() { return (App.st && App.st.cfg) || null; }
  function nameOf(role) {
    var cfg = cfgOf(); if (!cfg) return role === 'sponsor' ? '상대' : '나';
    var p = PRESETS[cfg.preset] || PRESETS.parent;
    return (cfg.names && cfg.names[role]) || p.defNames[role];
  }
  function nameOf2(cfg, role) {
    var p = PRESETS[cfg.preset] || PRESETS.parent;
    return (cfg.names && cfg.names[role]) || p.defNames[role];
  }

  /* 역할 이름 — 도전자(인증하는 사람) / 응원자(확인하는 사람) */
  var ROLE_ALIAS = {
    challenger: 'challenger', challenge: 'challenger', a: 'challenger',
    sponsor: 'sponsor', supporter: 'sponsor', partner: 'sponsor', cheer: 'sponsor', b: 'sponsor'
  };
  function normalizeRole(v) {
    return ROLE_ALIAS[String(v == null ? '' : v).trim().toLowerCase()] || 'challenger';
  }
  function roleLabel(role) { return role === 'sponsor' ? '응원자' : '도전자'; }
  function roleDesc(role) { return role === 'sponsor' ? '확인하는 사람' : '인증하는 사람'; }
  function otherRole(role) { return role === 'sponsor' ? 'challenger' : 'sponsor'; }
  /* 유형별 관계어(자녀·부모 등) — 없으면 빈 문자열 */
  function relOf(p, role) {
    p = p || PRESETS.parent;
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
  function adoptRoomTheme() {
    var t = App.st && App.st.cfg && App.st.cfg.theme;
    if (!themeLocked && (t === 'photo' || t === 'receipt') && t !== App.theme) {
      App.theme = t;
      applyThemeDom();
    }
  }
  function applyThemeDom() {
    document.documentElement.dataset.theme = App.theme;
    var m = document.querySelector('meta[name="theme-color"]');
    if (m) m.setAttribute('content', App.theme === 'photo' ? '#07080B' : '#E7E1D4');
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
    try { localStorage.setItem('jaksim301:theme', t); } catch (e) {}
    applyThemeDom();
    syncUrlTheme();
    render();
  }
  function themeSwitch() {
    return '<div class="theme-sw" role="group" aria-label="테마 전환">' +
      '<button class="' + (App.theme === 'photo' ? 'on' : '') + '" data-act="theme" data-theme="photo" aria-label="포토캘린더 테마"><span class="em">' + ic('camera', 13) + '</span>포토</button>' +
      '<button class="' + (App.theme === 'receipt' ? 'on' : '') + '" data-act="theme" data-theme="receipt" aria-label="영수증 테마"><span class="em">' + ic('receipt', 13) + '</span>영수증</button>' +
      '</div>';
  }
  function brand() {
    return '<div class="brand"><span class="brand-mark">30</span><span class="brand-name">작심삼공일</span></div>';
  }

  /* ---------------- 사진 소스 ---------------- */
  function demoPhotoFor(d) {
    if (App.room !== 'demo301') return '';
    var n = SAMPLE_DAY[d.i];
    return n ? 'demo/sample-' + n + '.jpg' : '';
  }
  function photoSrc(d) {
    var real = Photos.cache[Photos.key(d.date)];
    if (real) return real;
    return demoPhotoFor(d) || '';
  }

  /* ---------------- 홈 ---------------- */
  function homeBoard() {
    var cells = '';
    for (var i = 1; i <= 30; i++) {
      var n = SAMPLE_DAY[i];
      var cls = 'hb' + (n ? ' on' : '') + (i === 13 ? ' today' : '');
      cells += '<div class="' + cls + '">' + (n ? '<img src="demo/sample-' + n + '.jpg" alt="" loading="lazy">' : (i === 13 ? '<span class="hb-today">13</span>' : '')) + '</div>';
    }
    return '<div class="hero-board-cap"><span>' + (isR() ? 'STAMP CARD · 30' : '30일 포토 보드') + '</span><span>' + (isR() ? '10 / 30' : 'DEMO 10 / 30') + '</span></div>' +
      '<div class="hero-board">' + cells + '</div>';
  }

  function renderHome() {
    var T = isR();
    var presets = Object.keys(PRESETS).map(function (k, idx) {
      var p = PRESETS[k];
      return '<button class="preset-card" data-act="new-with" data-preset="' + k + '">' +
        '<span class="em">' + ic(p.icon || 'check', 19) + '</span>' +
        '<span style="min-width:0"><b>' + p.name + '</b><span>' + esc(p.examples[0]) + '</span></span>' +
        '<span class="idx">0' + (idx + 1) + '</span>' +
      '</button>';
    }).join('');

    return '<div class="app fade-up">' +
      '<header class="topbar">' + brand() + '<div class="spacer"></div>' + themeSwitch() + '</header>' +
      '<section class="hero">' +
        '<span class="hero-eyebrow">30-DAY CONTRACT</span>' +
        '<h1 class="hero-title">' + (T
          ? '작심삼일을 열 번,<br><em>영수증</em> 한 장이 됩니다'
          : '작심삼일을 <em>열 번</em>,<br>한 달이 됩니다') + '</h1>' +
        '<p class="hero-sub">' + (T
          ? '매일 도장 하나. 30일 뒤엔 두 사람이 주고받은<br>약속이 종이 한 장으로 남습니다.'
          : '하고 싶은 걸 허락받고, 지키고 싶은 걸<br>30일의 사진으로 증명하는 계약서') + '</p>' +
        homeBoard() +
        '<button class="cta" data-act="new">30일 계약서 쓰기 <span aria-hidden="true">↗</span></button>' +
        '<button class="ghost" data-act="demo">데모 방 구경하기</button>' +
        '<p class="fineprint">돈은 앱이 보관하지 않습니다 · 기록과 계산만 해요</p>' +
      '</section>' +
      '<div class="preset-list">' + presets + '</div>' +
      '<section class="how">' +
        '<h3>HOW IT WORKS</h3>' +
        '<ol>' +
          '<li><span class="n">01</span><div><b>계약서 30초.</b> 유형·금액·성공 기준을 고르고 서명하면 약속 티켓이 나옵니다.</div></li>' +
          '<li><span class="n">02</span><div><b>하루 5초 인증.</b> 사진 한 장 또는 체크 한 번. 30칸이 하나씩 채워집니다.</div></li>' +
          '<li><span class="n">03</span><div><b>30일 뒤 정산.</b> 인증일수 × 하루 금액으로 정산표와 증명서가 자동으로 나옵니다.</div></li>' +
        '</ol>' +
      '</section>' +
      '<p class="fineprint" style="margin-top:22px">작심삼공일 v2.1 · 두 가지 스킨 · 기록은 두 사람만 볼 수 있어요</p>' +
    '</div>';
  }

  /* ---------------- 약속 티켓 (미리보기) ---------------- */
  function ticketPreview(cfg, opt) {
    opt = opt || {};
    var p = PRESETS[cfg.preset] || PRESETS.parent;
    var goal = (cfg.goal || '').trim();
    var names = cfg.names || {};
    var mini = '';
    for (var i = 1; i <= 30; i++) mini += '<i class="' + (i <= (cfg.passDays || 27) ? 'a' : '') + '"></i>';
    var serial = opt.serial || 'NO. 0301-' + pad(Math.min(30, 13));
    return '<div class="ticket-preview" id="ticketPreview">' +
      '<div class="tp-top"><span class="tp-tag">' + (isR() ? 'JAKSIM 301 · CONTRACT' : '30-DAY CONTRACT') + '</span><span class="tp-serial">' + serial + '</span></div>' +
      '<div class="tp-title" id="tpTitle">' + (goal ? esc(goal) : '<span style="color:var(--ink-3)">무엇을 증명할까요?</span>') + '</div>' +
      '<div class="tp-meta">' +
        '<span>' + p.name + '</span>' +
        '<span id="tpPerDay">매일 ' + won(cfg.perDay) + '원</span>' +
        '<span id="tpPass">30일 중 ' + cfg.passDays + '일</span>' +
      '</div>' +
      '<div class="tp-mini">' + mini + '</div>' +
      '<div class="tp-bottom">' +
        '<div class="tp-names"><span class="tp-role">도전자</span> <b id="tpChallenger">' + esc(names.challenger || p.defNames.challenger) + '</b><br><span class="tp-role">응원자</span> <b id="tpSponsor">' + esc(names.sponsor || p.defNames.sponsor) + '</b></div>' +
        '<div class="tp-amount"><b id="tpAmount">' + won((cfg.perDay || 0) * 30) + '</b><span>최대 정산액</span></div>' +
      '</div>' +
    '</div>';
  }

  /* ---------------- 만들기 ---------------- */
  function newDraft(key, theme) {
    var p = PRESETS[key] || PRESETS.parent;
    return {
      preset: key, goal: p.examples[0], perDay: 10000, verify: 'photo', passDays: 27,
      custom: false, theme: theme || App.theme,
      names: { challenger: p.defNames.challenger, sponsor: p.defNames.sponsor }
    };
  }

  function renderCreate() {
    var d = App.draft;
    var p = PRESETS[d.preset] || PRESETS.parent;

    var presets = Object.keys(PRESETS).map(function (k) {
      var pp = PRESETS[k];
      return '<button class="chip ' + (d.preset === k ? 'on' : '') + '" data-act="pick-preset" data-preset="' + k + '">' +
        ic(pp.icon || 'check', 14) + ' ' + pp.name + '</button>';
    }).join('');

    var amounts = AMOUNTS.map(function (a) {
      return '<button class="chip ' + (!d.custom && d.perDay === a.v ? 'on' : '') + '" data-act="amount" data-amt="' + a.v + '">' +
        a.label + '<small>' + a.sub + '</small></button>';
    }).join('') +
      '<button class="chip ' + (d.custom ? 'on' : '') + '" data-act="amount" data-amt="custom">직접 입력<small>원하는 만큼</small></button>';

    var passes = PASS_OPTS.map(function (o) {
      return '<button class="chip ' + (d.passDays === o.v ? 'on' : '') + '" data-act="pass" data-pass="' + o.v + '">' +
        o.label + '<small>' + o.sub + '</small></button>';
    }).join('');

    var exChips = p.examples.map(function (e) {
      return '<button class="chip" data-act="example" data-ex="' + esc(e) + '">' + esc(e) + '</button>';
    }).join('');

    return '<div class="app create fade-up">' +
      '<header class="topbar">' +
        '<button class="icon-btn" data-act="home" aria-label="닫기">' + ic('back', 18) + '</button>' +
        '<div class="brand" style="margin-left:2px"><span class="brand-name">새 계약서</span></div>' +
        '<div class="spacer"></div>' + themeSwitch() +
      '</header>' +
      '<div class="create-head">' +
        '<h2>약속 티켓 만들기</h2>' +
        '<p>무엇을, 얼마로, 어떻게 증명할지만 정하면 돼요.<br>위에서 고른 스킨대로 티켓이 바로 완성됩니다.</p>' +
      '</div>' +
      ticketPreview(d, { serial: 'DRAFT' }) +
      '<div class="theme-pick">' +
        '<button class="' + (App.theme === 'photo' ? 'on' : '') + '" data-act="pick-theme" data-theme="photo">' +
          '<span class="sw p">' + ic('camera', 15) + '</span><span><b>포토캘린더</b><em>딥블랙 사진 보드</em></span></button>' +
        '<button class="' + (App.theme === 'receipt' ? 'on' : '') + '" data-act="pick-theme" data-theme="receipt">' +
          '<span class="sw r">' + ic('receipt', 15) + '</span><span><b>영수증·티켓</b><em>아날로그 도장</em></span></button>' +
      '</div>' +

      '<div class="field">' +
        '<label>누구와의 약속인가요?</label>' +
        '<div class="chips">' + presets + '</div>' +
      '</div>' +

      '<div class="field">' +
        '<label>하루에 쌓을 금액</label>' +
        '<div class="chips">' + amounts + '</div>' +
        (d.custom ? '<input class="input" id="customAmt" type="number" inputmode="numeric" step="1000" min="1000" max="100000" value="' + (d.perDay || '') + '" placeholder="예: 30000">' : '') +
        '<div class="amount-line">하루 <b>' + won(d.perDay) + '원</b> × 30일 = <b>' + won(d.perDay * 30) + '원</b></div>' +
      '</div>' +

      '<div class="field">' +
        '<label>무엇을 증명할까요? <span class="counter" id="goalCount">' + d.goal.length + '/20</span></label>' +
        '<input class="input" id="goalInput" maxlength="20" value="' + esc(d.goal) + '" placeholder="' + esc(p.examples[0]) + '">' +
        '<div class="chips" style="margin-top:8px">' + exChips + '</div>' +
      '</div>' +

      '<div class="field">' +
        '<label>매일 무엇으로 인증할까요?</label>' +
        '<div class="seg">' +
          '<button class="' + (d.verify === 'photo' ? 'on' : '') + '" data-act="verify" data-verify="photo">' + ic('camera', 15) + ' 사진 1장</button>' +
          '<button class="' + (d.verify === 'check' ? 'on' : '') + '" data-act="verify" data-verify="check">' + ic('check', 15) + ' 체크 1번</button>' +
        '</div>' +
        '<p class="hint">사진은 480px로 줄여 저장하고, 계약한 두 사람만 볼 수 있어요.</p>' +
      '</div>' +

      '<div class="field">' +
        '<label>성공 기준</label>' +
        '<div class="chips">' + passes + '</div>' +
        '<p class="hint">30일 중 ' + d.passDays + '일을 채우면 성공. 남은 ' + (30 - d.passDays) + '일은 숨 고르기예요.</p>' +
      '</div>' +

      '<div class="field">' +
        '<label>두 사람의 이름 <span class="counter">직접 정할 수 있어요</span></label>' +
        '<div class="name-grid">' +
          '<div class="name-cell"><span class="name-role">' + ic('flame', 12) + ' 도전자' + roleNote(p, 'challenger') + '</span>' +
            '<input class="input" id="nameChallenger" maxlength="8" value="' + esc(d.names.challenger) + '" placeholder="예: ' + esc(p.defNames.challenger) + '" aria-label="도전자 이름"></div>' +
          '<div class="name-cell"><span class="name-role">' + ic('heart', 12) + ' 응원자' + roleNote(p, 'sponsor') + '</span>' +
            '<input class="input" id="nameSponsor" maxlength="8" value="' + esc(d.names.sponsor) + '" placeholder="예: ' + esc(p.defNames.sponsor) + '" aria-label="응원자 이름"></div>' +
        '</div>' +
        '<p class="hint">도전자는 매일 인증하는 사람, 응원자는 확인하고 응원하는 사람이에요. 여기 적은 이름이 티켓·영수증·계약서·증명서에 그대로 표시됩니다.</p>' +
      '</div>' +

      '<div class="field">' +
        '<label>서명 <span class="counter">손가락으로 그려주세요</span></label>' +
        '<div class="sign-box" id="signBox"><canvas id="sig"></canvas><div class="ph">여기에 서명</div></div>' +
        '<div class="sign-tools"><span class="hint">서명은 계약서 카드에 그대로 들어가요.</span>' +
          '<button class="linkbtn" data-act="sigclear">지우기</button></div>' +
      '</div>' +

      '<div class="create-actions">' +
        '<button class="cta" data-act="create">' + (App.creating ? '계약서 저장 중…' : '서명하고 계약 시작하기') + '</button>' +
        '<button class="ghost" data-act="create-nosig">서명 없이 시작하기</button>' +
      '</div>' +
      '<p class="fineprint">작심삼공일은 송금·예치를 하지 않습니다 · 정산표만 계산해 드려요</p>' +
    '</div>';
  }

  function renderCreated() {
    var cr = App.created;
    if (!cr) return renderHome();
    var cfg = cr.cfg;
    var link = location.origin + location.pathname + '?room=' + cr.id + '&role=sponsor&theme=' + (cfg.theme || App.theme);
    return '<div class="app create fade-up">' +
      '<header class="topbar">' +
        brand() + '<div class="spacer"></div>' +
        '<button class="tiny-link" data-act="home">홈</button>' +
        themeSwitch() +
      '</header>' +
      '<div class="done-hero">' +
        '<div class="mark">✓</div>' +
        '<h2>약속 티켓이 완성됐어요</h2>' +
        '<p>' + (cr.ok ? esc(nameOf2(cfg, 'sponsor')) + '에게 링크를 보내면 시작이에요.' : '지금은 이 기기에만 저장됐어요. 연결되면 자동으로 올라가요.') + '</p>' +
      '</div>' +
      ticketPreview(cfg, { serial: 'NO. 0301-NEW' }) +
      '<div class="contract-actions">' +
        '<button class="cta" data-act="copy-invite">초대 링크 복사</button>' +
        '<button class="ghost" data-act="save-contract">계약서 카드 이미지 저장</button>' +
        '<button class="ghost" data-act="enter-room">내 화면으로 들어가기</button>' +
      '</div>' +
      '<div class="link-box">' + esc(link) + '</div>' +
      '<p class="fineprint">링크를 받은 사람은 응원자 화면으로 들어옵니다 · 돈은 직접 주고받아요</p>' +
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
          body += '<img data-photo="' + d.date + '" src="' + src + '" class="loaded" alt="">';
        } else {
          cls += ' done-ph';
          body += '<img data-photo="' + d.date + '" alt="">';
        }
        if (hasPhoto) body += '<span class="cam">▣</span>';
        else body += '<span class="check">✓</span>';
      } else if (isSkip) {
        cls += ' skip';
        if (isToday) cls += ' today';
      } else if (isToday) {
        cls += ' today';
        body += '<span class="today-txt">TODAY</span>';
      } else if (d.status === 'miss') {
        cls += ' miss';
      } else {
        cls += ' future';
      }
      body += '<span class="num">' + pad(d.i) + '</span>';
      return '<button class="' + cls + '" data-act="day" data-day="' + d.i + '" aria-label="' + d.i + '일차 ' + d.date + '">' + body + '</button>';
    }).join('');
    return '<div class="mosaic">' + cells + '</div>';
  }

  function boardLegend() {
    return '<div class="board-legend"><span><i class="d"></i>인증</span><span><i class="s"></i>건너뜀</span><span><i class="t"></i>오늘</span></div>';
  }

  /* ---------------- 방 : 공통 ---------------- */
  function syncText() {
    if (Sync.status === 'live') return '실시간 공유';
    if (Sync.status === 'local') return '기기에 저장';
    return '연결 중';
  }

  function potBlock(rs) {
    var pct = Math.round((rs.saved / Math.max(1, rs.total)) * 100);
    if (isR()) return '';
    return '<section class="card pot fade-up">' +
      '<div class="pot-head">' +
        '<div><p class="pot-label">30일 저금통</p>' +
          '<p class="pot-amount">' + won(rs.saved) + '<small>원</small></p></div>' +
        '<div class="pot-right"><b>' + rs.dLabel + '</b><span>' + rs.done + '일 인증</span></div>' +
      '</div>' +
      '<div class="pot-bar"><i style="width:' + pct + '%"></i></div>' +
      '<div class="pot-foot"><span>최대 ' + won(rs.total) + '원</span><span class="r">' + rs.done + '/' + rs.cfg.passDays + '일 · 성공 기준</span></div>' +
    '</section>';
  }

  function photoBoardCard(rs) {
    return '<section class="card board-card fade-up">' +
      '<div class="board-top"><span class="t">' + (isR() ? 'STAMP CARD' : '포토 보드') + '</span><span class="c">' + rs.done + ' / 30</span></div>' +
      mosaic(rs) +
      boardLegend() +
    '</section>';
  }

  function receiptToday(rs) {
    var cfg = rs.cfg;
    var no = '0301-' + pad(Math.min(30, rs.elapsed + 1));
    var remaining = Math.max(0, 30 - rs.done);
    return '<div class="rcpt-wrap fade-up"><div class="rcpt-paper">' +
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
      '<div class="rc-line"><span class="k">1일 금액</span><span class="v">' + won(cfg.perDay) + '원</span></div>' +
      '<hr class="rc-hr">' +
      '<div class="rc-line"><span class="k">인증 ' + rs.done + '일</span><span class="v">' + won(rs.saved) + '</span></div>' +
      '<div class="rc-line"><span class="k">남은 ' + remaining + '일</span><span class="v">최대 ' + won(remaining * cfg.perDay) + '</span></div>' +
      '<div class="rc-total"><span class="k">적립 합계</span><span class="v">' + won(rs.saved) + '<small>원</small></span></div>' +
      '<div class="board-top" style="margin-top:16px"><span class="t">STAMP CARD</span><span class="c">' + rs.done + ' / 30</span></div>' +
      mosaic(rs) +
      '<div class="barcode"></div>' +
      '<div class="barcode-num">301 ' + no.replace('-', ' ') + ' 30</div>' +
      '<div class="rc-note">돈은 앱이 보관하지 않습니다 · 두 분이 직접 주고받아요</div>' +
    '</div></div>';
  }

  function nudgeBanner(rs) {
    var list = (rs && App.st && App.st.nudges) ? App.st.nudges : [];
    var received = list.filter(function (n) { return n.from !== App.role && Date.now() - n.t < 12 * 3600e3; });
    if (!received.length) return '';
    var n = received[received.length - 1];
    var who = n.from === 'sponsor' ? nameOf('sponsor') : nameOf('challenger');
    return '<div class="nudge-banner"><span>' + ic('zap', 14) + ' <b>' + esc(who) + '</b>의 찌르기' + (n.note ? ' · ' + esc(n.note) : '') + '</span><span class="ago">' + ago(n.t) + '</span></div>';
  }

  /* ---------------- 오늘 ---------------- */
  function todayBlock(rs) {
    if (App.role === 'sponsor') return sponsorBlock(rs);
    var t = rs.todayDay;
    var isDone = t.rec && t.rec.check;
    var isSkip = t.rec && t.rec.skip;
    if (isDone) return doneTodayCard(rs, t);
    if (isSkip) return skipTodayCard(rs, t);
    return emptyTodayCard(rs, t);
  }

  function emptyTodayCard(rs, t) {
    var cfg = rs.cfg;
    var amt = won(cfg.perDay);
    var R = isR();
    return '<section class="card today-card fade-up">' +
      '<p class="tc-kicker">' + (R ? 'TODAY · NO.' + pad(t.i) : '오늘의 인증 · ' + t.i + '일차') + '</p>' +
      '<p class="tc-title">' + (R ? '오늘 도장을 찍어 주세요' : (cfg.verify === 'photo' ? '사진 한 장이면 충분해요' : '버튼 한 번이면 끝나요')) + '</p>' +
      '<p class="tc-sub">' + (R
        ? '인증하면 이 영수증에 ' + amt + '원이 한 줄 더 쌓입니다.'
        : (cfg.verify === 'photo' ? '찍어두면 30일 뒤에 한 장의 포토 보드가 됩니다.' : '오늘도 채우면 ' + amt + '원이 쌓여요.')) + '</p>' +
      '<button class="big-btn" data-act="check">' +
        '<span class="m">' + (R ? ic('receipt', 17) : (cfg.verify === 'photo' ? ic('camera', 18) : ic('check', 18))) + ' 오늘 ' + amt + '원 ' + (R ? '도장 찍기' : '채우기') + '</span>' +
        '<span class="s">' + (cfg.verify === 'photo' ? '사진 1장 · 5초' : '체크 1번 · 2초') + '</span>' +
      '</button>' +
      '<div class="tc-row">' +
        '<button class="skipbtn" data-act="skip">오늘은 건너뛰기</button>' +
        '<button class="nudgebtn" data-act="nudge">' + ic('zap', 14) + ' 찌르기</button>' +
      '</div>' +
    '</section>';
  }

  function doneTodayCard(rs, t) {
    var cfg = rs.cfg;
    var hasPhoto = !!(t.rec.check.hasPhoto || demoPhotoFor(t));
    var R = isR();
    return '<section class="card today-card done-today fade-up">' +
      (hasPhoto
        ? '<div class="photo-hero" id="todayPhoto" data-date="' + t.date + '"><span class="glass">오늘의 사진</span></div>'
        : '') +
      '<span class="done-badge">' + (R ? '✓ 오늘 인증 · ' + won(cfg.perDay) + '원' : '✓ 오늘 인증 완료') + '</span>' +
      (t.rec.check.memo
        ? '<p class="done-memo">“' + esc(t.rec.check.memo) + '”</p>'
        : '<p class="done-memo empty">' + (R ? '메모 없이 도장만 찍었어요' : '한 줄 메모는 없어도 괜찮아요') + '</p>') +
      '<div class="done-foot"><span class="plus">+' + won(cfg.perDay) + '원</span>' +
        '<span class="day">' + t.i + '일차 · ' + fmtMDDOW(t.date) + '</span></div>' +
      '<div class="tc-row" style="margin-top:10px">' +
        '<button class="nudgebtn" data-act="nudge">' + ic('zap', 14) + ' ' + esc(nameOf('sponsor')) + ' 찌르기</button>' +
        '<button class="skipbtn" data-act="undo">기록 취소</button>' +
      '</div>' +
    '</section>';
  }

  function skipTodayCard(rs, t) {
    var R = isR();
    return '<section class="card today-card fade-up">' +
      '<p class="tc-kicker">' + (R ? 'SKIPPED · NO.' + pad(t.i) : '오늘은 쉬어가요') + '</p>' +
      '<p class="tc-title">' + (R ? '이 날은 건너뛰었습니다' : '오늘은 건너뛰었어요') + '</p>' +
      '<p class="tc-sub">30일 중 ' + (30 - rs.cfg.passDays) + '일까지는 괜찮아요. 그래도 채우고 싶다면 지금 눌러도 돼요.</p>' +
      '<button class="big-btn" data-act="check"><span class="m">' + (R ? ic('receipt', 17) : ic('camera', 18)) + ' 오늘 ' + won(rs.cfg.perDay) + '원 채우기</span><span class="s">다시 시작해도 괜찮아요</span></button>' +
      '<div class="tc-row"><button class="skipbtn" data-act="undo">건너뛰기 취소</button><button class="nudgebtn" data-act="nudge">' + ic('zap', 14) + ' 찌르기</button></div>' +
    '</section>';
  }

  function sponsorBlock(rs) {
    var cfg = rs.cfg;
    var t = rs.todayDay;
    var isDone = t.rec && t.rec.check;
    var isSkip = t.rec && t.rec.skip;
    var who = nameOf('challenger');
    var body = isDone
      ? '<p class="sp-status ok">오늘 인증 완료</p><p class="sp-desc">' + esc(t.rec.check.memo || '사진을 남겼어요') + '<br>+' + won(cfg.perDay) + '원이 쌓였어요.</p>'
      : isSkip
        ? '<p class="sp-status">오늘은 건너뜀</p><p class="sp-desc">숨 고르는 날이에요.<br>찌르기로 살짝 응원해 주세요.</p>'
        : '<p class="sp-status">아직 인증 전이에요</p><p class="sp-desc">' + esc(who) + '의 오늘 기록을 기다리는 중이에요.<br>찌르기 한 번이면 다시 떠올라요.</p>';
    return '<section class="card sp-card fade-up">' +
      '<p class="sp-kicker">' + esc(who) + '의 오늘 · ' + t.i + '일차 · ' + fmtMDDOW(t.date) + '</p>' +
      '<div class="sp-ico">' + (isDone ? ic('check', 24) : isSkip ? ic('moon', 22) : ic('clock', 22)) + '</div>' + body +
      '<button class="big-btn" style="margin-top:14px" data-act="nudge"><span class="m">' + ic('zap', 17) + ' ' + (isDone ? '칭찬 찌르기' : '찌르기 보내기') + '</span><span class="s">' + (isDone ? '오늘도 해냈어요' : '한 번만 살짝') + '</span></button>' +
      '<div class="tc-row"><button class="skipbtn" data-act="switch-to-challenger">' + esc(who) + ' 화면 보기</button></div>' +
      '<div class="sp-stats">' +
        '<div><b>' + rs.done + '일</b><span>인증</span></div>' +
        '<div><b>' + rs.skipped + '일</b><span>건너뜀</span></div>' +
        '<div><b>' + won(rs.saved) + '</b><span>쌓인 금액</span></div>' +
      '</div>' +
    '</section>';
  }

  /* ---------------- 정산 ---------------- */
  function timeline(rs) {
    var rows = rs.days.filter(function (d) { return (d.rec && d.rec.check) || (d.rec && d.rec.skip); })
      .slice().reverse().map(function (d) {
        var isCheck = d.rec && d.rec.check;
        var dt = parseKey(d.date);
        return '<div class="tl-item">' +
          '<div class="tl-date"><b>' + pad(dt.getDate()) + '</b>' + (dt.getMonth() + 1) + '월</div>' +
          '<div class="tl-body"><b>' + (isCheck ? '인증' : '건너뜀') + ' · ' + DOW[dt.getDay()] + '요일</b>' +
            '<span>' + (isCheck ? esc(d.rec.check.memo || '메모 없음') : '쉬어간 날') + '</span></div>' +
          '<div class="tl-amt ' + (isCheck ? 'plus' : '') + '">' + (isCheck ? '+' + won(rs.cfg.perDay) : '—') + '</div>' +
        '</div>';
      }).join('');
    return rows ? '<div class="timeline">' + rows + '</div>' : '<p class="empty-note">아직 기록이 없어요.</p>';
  }

  function settleSection(rs) {
    var cfg = rs.cfg;
    var need = Math.max(0, cfg.passDays - rs.done);
    var successNow = rs.done >= cfg.passDays;

    var payButtons = '<div class="pay-row">' +
      '<button class="pay-btn" data-act="pay" data-method="toss">토스로 정산</button>' +
      '<button class="pay-btn" data-act="pay" data-method="kakao">카카오페이</button>' +
    '</div><p class="fineprint">앱은 돈을 보내지 않아요 · 두 분이 직접 주고받는 금액이에요</p>';

    if (isR()) {
      return '<div class="fade-up">' +
        '<div class="rcpt-wrap"><div class="rcpt-paper">' +
          '<div class="rc-head"><div class="rc-brand">SETTLEMENT</div><div class="rc-sub">30-DAY CONTRACT RECEIPT</div></div>' +
          '<div class="rc-meta">' +
            '<div><span>FROM</span><span>응원자 ' + esc(nameOf('sponsor')) + '</span></div>' +
            '<div><span>TO</span><span>도전자 ' + esc(nameOf('challenger')) + '</span></div>' +
            '<div><span>PERIOD</span><span>' + fmtDot(rs.start) + ' — ' + fmtDot(rs.end) + '</span></div>' +
          '</div>' +
          '<hr class="rc-hr">' +
          '<div class="rc-line"><span class="k">계약</span><span class="v" style="max-width:60%;text-align:right">' + esc(cfg.goal) + '</span></div>' +
          '<div class="rc-line"><span class="k">1일 금액</span><span class="v">' + won(cfg.perDay) + '원</span></div>' +
          '<hr class="rc-hr">' +
          '<div class="rc-line"><span class="k">인증 ' + rs.done + '일 × ' + won(cfg.perDay) + '</span><span class="v">' + won(rs.saved) + '</span></div>' +
          '<div class="rc-line"><span class="k">미인증 · 건너뜀 ' + (rs.skipped + rs.missed) + '일</span><span class="v">—</span></div>' +
          '<div class="rc-total"><span class="k">정산 예정</span><span class="v">' + won(rs.saved) + '<small>원</small></span></div>' +
          '<div style="margin-top:12px;font-family:var(--mono);font-size:10px;line-height:1.9">' +
            '<div class="rc-line" style="padding:2px;">성공 기준 <b>' + cfg.passDays + '일</b></div>' +
            '<div class="rc-line" style="padding:2px;">현재 <b>' + (successNow ? '기준 통과' : (rs.onTrack ? '페이스 정상' : '조금 더 필요')) + '</b></div>' +
          '</div>' +
          '<div class="board-top" style="margin-top:14px"><span class="t">STAMP CARD · 30</span><span class="c">' + rs.done + ' / 30</span></div>' +
          mosaic(rs) +
          '<div class="rc-stamp"><b>' + (successNow ? '성공' : '진행중') + '</b><span>' + (successNow ? 'PASSED' : 'ON TRACK') + '</span></div>' +
          '<div class="barcode"></div><div class="barcode-num">301 SETTLE ' + rs.done + ' 30</div>' +
          '<div class="rc-note">이 영수증은 정산 안내용입니다 · 실제 송금은 두 분이 직접</div>' +
        '</div></div>' +
        payButtons +
        '<div class="section-h"><h3>DAILY LOG</h3><span>' + rs.done + '건</span></div>' + timeline(rs) +
        '<div class="section-h"><h3>PROOF</h3><span>1080×1920</span></div>' +
        '<button class="cta" data-act="cert">증명서 이미지 저장</button>' +
        '<p class="fineprint">스토리·카톡에 그대로 올릴 수 있어요</p>' +
      '</div>';
    }

    var rows = [
      ['인증 일수', rs.done + '일', ''],
      ['1일 금액', won(cfg.perDay) + '원', ''],
      ['정산 예정', won(rs.saved) + '원', 'big'],
      ['정산 방향', nameOf('sponsor') + ' → ' + nameOf('challenger'), ''],
      ['성공 기준', '30일 중 ' + cfg.passDays + '일', '']
    ].map(function (r) {
      return '<div class="row"><span>' + r[0] + '</span><b class="' + r[2] + '">' + esc(r[1]) + '</b></div>';
    }).join('');

    return '<div class="fade-up">' +
      '<section class="card settle-top glow-card">' +
        '<p class="set-label">30일 정산 예정</p>' +
        '<p class="set-amount">' + won(rs.saved) + '<small>원</small></p>' +
        '<p class="set-sub">' + rs.done + '일 × ' + won(cfg.perDay) + '원 · ' + esc(nameOf('sponsor')) + ' → ' + esc(nameOf('challenger')) + '</p>' +
        '<span class="pass-badge">' + (successNow ? '✓ 성공 기준을 넘었어요' : (rs.onTrack ? '이 속도면 성공 기준에 닿아요' : '조금 더 채워야 해요')) + '</span>' +
      '</section>' +
      '<div class="card ledger">' + rows + '</div>' +
      payButtons +
      '<div class="section-h"><h3>30일 보드</h3><span>' + rs.done + '/30</span></div>' +
      '<div class="card board-card">' + mosaic(rs) + boardLegend() + '</div>' +
      '<div class="section-h"><h3>데일리 로그</h3><span>' + rs.done + '건</span></div>' + timeline(rs) +
      '<div class="section-h"><h3>증명서</h3><span>1080×1920</span></div>' +
      '<button class="cta" data-act="cert">증명서 이미지 저장</button>' +
      '<p class="fineprint">스토리·카톡에 그대로 올릴 수 있어요</p>' +
    '</div>';
  }

  /* ---------------- 계약서 ---------------- */
  function contractSection(rs) {
    var cfg = rs.cfg;
    var p = PRESETS[cfg.preset] || PRESETS.parent;
    var link = location.origin + location.pathname + '?room=' + App.room + '&role=' + (App.role === 'sponsor' ? 'challenger' : 'sponsor') + '&theme=' + (cfg.theme || App.theme);
    var sig = cfg.sig ? '<img src="' + cfg.sig + '" alt="서명">' : '';

    var card =
      '<div class="contract-card ' + (isR() ? 'rcpt-paper' : 'card') + '">' +
        '<div class="cc-head">' +
          '<span class="cc-doc">' + (isR() ? 'CONTRACT NO. 0301' : '30-DAY CONTRACT') + '</span>' +
          '<span class="cc-seal">작심<br>삼공일</span>' +
        '</div>' +
        '<h2 class="cc-title">' + esc(cfg.goal) + '</h2>' +
        '<div class="cc-parties">' +
          '<span>도전자 <b>' + esc(nameOf('challenger')) + '</b>' + relTail(p, 'challenger', ' · ') + '</span>' +
          '<span>응원자 <b>' + esc(nameOf('sponsor')) + '</b>' + relTail(p, 'sponsor', ' · ') + '</span>' +
        '</div>' +
        '<div class="cc-clauses">' +
          '<div><em>1</em><span><b>기간</b> ' + fmtDot(rs.start) + ' — ' + fmtDot(rs.end) + ' (30일)</span></div>' +
          '<div><em>2</em><span><b>매일 인증</b> ' + (cfg.verify === 'photo' ? '사진 1장' : '체크 1번') + ' · 하루 ' + won(cfg.perDay) + '원</span></div>' +
          '<div><em>3</em><span><b>성공 기준</b> 30일 중 ' + cfg.passDays + '일 이상</span></div>' +
          '<div><em>4</em><span><b>정산</b> 인증일수 × ' + won(cfg.perDay) + '원, ' + esc(nameOf('sponsor')) + ' → ' + esc(nameOf('challenger')) + '</span></div>' +
        '</div>' +
        '<div class="cc-note">이 계약의 금액은 두 사람이 직접 주고받습니다. 작심삼공일은 금액을 보관하지 않고 기록과 계산만 합니다.</div>' +
        '<div class="cc-signs">' +
          '<div class="cc-sign"><span>도전자 ' + esc(nameOf('challenger')) + '</span><div class="line">' + sig + '</div></div>' +
          '<div class="cc-sign"><span>응원자 ' + esc(nameOf('sponsor')) + '</span><div class="line"></div></div>' +
        '</div>' +
      '</div>';

    return '<div class="fade-up">' +
      (isR() ? '<div class="rcpt-wrap">' + card + '</div>' : card) +
      '<div class="contract-actions">' +
        '<button class="cta" data-act="copy-invite">' + (App.role === 'sponsor' ? '내 화면 링크 복사' : esc(nameOf('sponsor')) + '에게 초대 링크 보내기') + '</button>' +
        '<button class="ghost" data-act="switch-role">' + esc(nameOf(otherRole(App.role))) + ' 화면 보기</button>' +
        '<button class="ghost" data-act="save-contract">계약서 카드 이미지 저장</button>' +
        '<button class="ghost" data-act="new">새 계약 만들기</button>' +
      '</div>' +
      '<div class="link-box">' + esc(link) + '</div>' +
      '<p class="fineprint">이 링크를 받은 사람은 ' + (App.role === 'sponsor' ? '도전자' : '응원자') + ' 화면으로 들어옵니다</p>' +
    '</div>';
  }

  /* ---------------- 방 전체 ---------------- */
  function renderRoom() {
    var rs = roomState();
    if (!rs) {
      return '<div class="app">' +
        '<header class="topbar"><button class="icon-btn" data-act="home" aria-label="홈">' + ic('back', 18) + '</button>' + brand() + '<div class="spacer"></div>' + themeSwitch() + '</header>' +
        (Sync.status === 'local'
          ? '<div class="card" style="margin-top:36px;text-align:center"><p style="font-size:14px;font-weight:800">계약서를 찾지 못했어요</p><p style="font-size:11.5px;color:var(--ink-2);margin-top:8px;line-height:1.7">방 번호가 맞는지 확인해 주세요.<br>새 계약서를 쓰면 바로 시작할 수 있어요.</p><button class="cta" style="margin-top:16px" data-act="new">새 계약서 쓰기</button></div>'
          : '<div class="card" style="margin-top:36px;text-align:center;color:var(--ink-3);font-size:12px">계약서를 불러오는 중…</div>') +
        '</div>';
    }

    var me = App.role;
    return '<div class="app room">' +
      '<header class="topbar sticky">' +
        '<button class="icon-btn" data-act="home" aria-label="홈">' + ic('back', 18) + '</button>' +
        '<div class="room-name"><b>' + esc(rs.cfg.goal) + '</b><span>' + rs.dLabel + ' / 30 · ' + syncText() + '</span></div>' +
        themeSwitch() +
      '</header>' +
      '<div class="role-row">' +
        '<button class="role-chip" data-act="role" aria-label="역할 바꾸기"><i>' + roleLabel(me) + '</i>' + esc(nameOf(me)) + ' · ' + roleDesc(me) + '</button>' +
        '<button class="switch" data-act="switch-role" aria-label="' + esc(nameOf(otherRole(me))) + ' 화면으로 전환">' + esc(nameOf(otherRole(me))) + ' 화면 ⇄</button>' +
      '</div>' +
      (App.tab === 'today'
        ? (isR() ? receiptToday(rs) : potBlock(rs) + photoBoardCard(rs)) +
          nudgeBanner(rs) + todayBlock(rs)
        : App.tab === 'settle' ? settleSection(rs) : contractSection(rs)) +
      tabbar() +
    '</div>';
  }

  function tabbar() {
    var tabs = [['today', '◉', '오늘'], ['settle', '▤', '정산'], ['contract', '✎', '계약서']];
    return '<nav class="tabbar"><div class="inner">' + tabs.map(function (t) {
      return '<button class="' + (App.tab === t[0] ? 'on' : '') + '" data-act="tab" data-tab="' + t[0] + '">' +
        '<span class="ti">' + t[1] + '</span>' + t[2] + '</button>';
    }).join('') + '</div></nav>';
  }

  /* ---------------- 렌더 ---------------- */
  function render() {
    var y = window.scrollY || 0;
    var app = document.getElementById('app');
    if (!app) return;
    preserveSig();
    applyThemeDom();
    if (App.route === 'home') app.innerHTML = renderHome();
    else if (App.route === 'new') app.innerHTML = App.created ? renderCreated() : renderCreate();
    else app.innerHTML = renderRoom();
    window.scrollTo(0, y);

    if (App.route === 'new' && !App.created) { bindCreateInputs(); initSig(); }
    if (App.route === 'room') { hydratePhotos(); hydrateTodayHero(); }
    detectNudgeToast();
  }

  function preserveSig() {
    var c = document.getElementById('sig');
    if (!c || !App.sigDrawn) return;
    var t = trimSignature(c);
    if (t) App.sigData = t;
  }

  function pkeyOf(date) { return Photos.key(date); }

  function hydratePhotos() {
    var rs = roomState();
    if (!rs) return;
    rs.days.forEach(function (d) {
      if (!(d.rec && d.rec.check && d.rec.check.hasPhoto)) return;
      var k = pkeyOf(d.date);
      if (Photos.cache[k]) return;
      if (photoBusy[k]) return;
      photoBusy[k] = 1;
      Photos.get(d.date).then(function (p) {
        photoBusy[k] = 0;
        if (!p) return;
        $$('[data-photo="' + d.date + '"]').forEach(function (im) {
          im.src = p; im.classList.add('loaded');
          var cell = im.closest('.mcell');
          if (cell) cell.classList.remove('done-ph');
        });
      });
    });
  }

  function hydrateTodayHero() {
    var rs = roomState();
    if (!rs || !rs.todayDay || !rs.todayDay.rec || !rs.todayDay.rec.check) return;
    var hero = document.getElementById('todayPhoto');
    if (!hero) return;
    var src = photoSrc(rs.todayDay);
    if (src) { hero.innerHTML = '<img src="' + src + '" alt="오늘 인증 사진"><span class="glass">오늘의 사진</span>'; return; }
    if (rs.todayDay.rec.check.hasPhoto) {
      Photos.get(rs.todayDay.date).then(function (p) {
        var el = document.getElementById('todayPhoto');
        if (el && p) el.innerHTML = '<img src="' + p + '" alt="오늘 인증 사진"><span class="glass">오늘의 사진</span>';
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

  /* ---------------- 만들기 입력 ---------------- */
  function patchPreview() {
    var d = App.draft; if (!d) return;
    var t = document.getElementById('tpTitle');
    if (t) t.innerHTML = (d.goal || '').trim() ? esc(d.goal) : '<span style="color:var(--ink-3)">무엇을 증명할까요?</span>';
    var a = document.getElementById('tpAmount'); if (a) a.textContent = won(d.perDay * 30);
    var pd = document.getElementById('tpPerDay'); if (pd) pd.textContent = '매일 ' + won(d.perDay) + '원';
    var ps = document.getElementById('tpPass'); if (ps) ps.textContent = '30일 중 ' + d.passDays + '일';
    var n1 = document.getElementById('tpChallenger'); if (n1) n1.textContent = d.names.challenger || '';
    var n2 = document.getElementById('tpSponsor'); if (n2) n2.textContent = d.names.sponsor || '';
  }

  function bindCreateInputs() {
    var d = App.draft; if (!d) return;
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
      d.perDay = isNaN(v) ? 0 : clamp(v, 1000, 100000);
      var line = document.querySelector('.amount-line');
      if (line) line.innerHTML = '하루 <b>' + won(d.perDay) + '원</b> × 30일 = <b>' + won(d.perDay * 30) + '원</b>';
      patchPreview();
    });
    var me = document.getElementById('nameChallenger');
    if (me) me.addEventListener('input', function () { d.names.challenger = me.value.slice(0, 8); patchPreview(); });
    var you = document.getElementById('nameSponsor');
    if (you) you.addEventListener('input', function () { d.names.sponsor = you.value.slice(0, 8); patchPreview(); });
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
    if (!d.goal || !d.goal.trim()) { toast('목표를 먼저 적어주세요'); return; }
    if (!d.perDay || d.perDay < 1000) { toast('하루 금액을 1,000원 이상으로 정해주세요'); return; }

    var sig = null;
    if (useSig) {
      var c = document.getElementById('sig');
      if (c) sig = trimSignature(c);
      if (!sig) { toast('서명을 먼저 해주세요 · 서명 없이 시작할 수 있어요'); return; }
    }
    App.sigData = sig;

    App.creating = true; render();
    var id = 'c' + Math.random().toString(36).slice(2, 8);
    var cfg = {
      preset: d.preset,
      goal: d.goal.trim().slice(0, 20),
      perDay: d.perDay, days: 30, verify: d.verify, passDays: d.passDays,
      names: {
        challenger: (d.names.challenger || '').trim() || PRESETS[d.preset].defNames.challenger,
        sponsor: (d.names.sponsor || '').trim() || PRESETS[d.preset].defNames.sponsor
      },
      start: App.todayKey, createdAt: Date.now(), sig: sig, theme: d.theme || App.theme
    };
    Sync.room = id;
    Sync.ops = new Map();
    Sync.bc = null;
    var op = { id: 'cfg-' + id, t: Date.now(), k: 'config', v: cfg };
    Sync.add(op);
    Sync.persist();
    var ok = false;
    try { ok = await supaUpsertOps(id, [op]); } catch (e) { ok = false; }

    App.creating = false;
    App.created = { id: id, cfg: cfg, ok: ok };
    App.theme = cfg.theme;
    applyThemeDom();
    render();
    window.scrollTo(0, 0);
    toast('약속 티켓이 만들어졌어요', true);
  }

  /* ---------------- 시트 ---------------- */
  function openSheet(html) {
    var s = document.getElementById('sheet');
    s.innerHTML = '<div class="sheet-panel"><div class="sheet-grab"></div>' + html + '</div>';
    s.hidden = false;
    document.body.style.overflow = 'hidden';
  }
  function closeSheet() {
    var s = document.getElementById('sheet');
    s.hidden = true; s.innerHTML = '';
    document.body.style.overflow = '';
  }

  function checkSheet() {
    var rs = roomState(); if (!rs) return;
    var cfg = rs.cfg;
    var needPhoto = cfg.verify === 'photo';
    openSheet(
      '<div class="sheet-head"><h3>' + (isR() ? 'TODAY · 도장 찍기' : '오늘의 인증') + '</h3><button class="x" data-act="close" aria-label="닫기">✕</button></div>' +
      '<p class="slead">' + (needPhoto ? '사진 한 장을 남기면 ' + won(cfg.perDay) + '원이 쌓여요.' : '누르면 바로 ' + won(cfg.perDay) + '원이 쌓여요.') + '</p>' +
      '<label class="photo-drop" id="photoDrop">' +
        '<input type="file" accept="image/*" id="photoInput">' +
        '<div class="pd-empty" id="pdEmpty"><span class="cam">' + ic('camera', 26) + '</span><b>' + (needPhoto ? '사진 찍기 · 고르기' : '사진은 선택이에요') + '</b>' +
        '<span>' + (needPhoto ? '오늘의 순간을 한 장' : '남기고 싶으면 한 장') + '</span></div>' +
      '</label>' +
      '<input class="memo-input" id="memoInput" maxlength="24" placeholder="한 줄 메모 (선택) · 예: 기본 스텝 30분">' +
      '<button class="cta" id="submitCheck" data-act="submit-check">' + won(cfg.perDay) + '원 채우기</button>' +
      '<p class="fineprint">사진은 480px로 줄여 저장되고, 계약한 두 사람만 볼 수 있어요</p>'
    );
    App.pendingPhoto = null;
    wirePhotoInput();
  }

  function wirePhotoInput() {
    var input = document.getElementById('photoInput');
    if (!input) return;
    input.addEventListener('change', function () {
      var f = input.files && input.files[0];
      if (!f) return;
      toast('사진을 줄이는 중…');
      compressImage(f, function (dataUrl) {
        if (!dataUrl) { toast('사진을 읽지 못했어요. 다른 사진으로 해보세요'); return; }
        App.pendingPhoto = dataUrl;
        var drop = document.getElementById('photoDrop');
        if (!drop) return;
        drop.innerHTML = '<input type="file" accept="image/*" id="photoInput" style="display:none">' +
          '<img src="' + dataUrl + '" alt="인증 사진"><span class="pd-change">다시 고르기</span>';
        wirePhotoInput();
      });
    });
  }

  async function submitCheck() {
    var rs = roomState(); if (!rs) return;
    var cfg = rs.cfg;
    var memoEl = document.getElementById('memoInput');
    var memo = memoEl ? memoEl.value.trim().slice(0, 24) : '';
    if (cfg.verify === 'photo' && !App.pendingPhoto) { toast('사진을 한 장 올려주세요'); return; }
    var btn = document.getElementById('submitCheck');
    if (btn) { btn.disabled = true; btn.textContent = '채우는 중…'; }
    var date = rs.todayDay.date;
    if (App.pendingPhoto) await Photos.put(date, App.pendingPhoto);
    Sync.send({ k: 'check', date: date, memo: memo, hasPhoto: !!App.pendingPhoto });
    App.pendingPhoto = null;
    closeSheet();
    toast('+' + won(cfg.perDay) + '원 채웠어요', true);
    try { navigator.vibrate && navigator.vibrate([12, 40, 18]); } catch (e) {}
  }

  function daySheet(i) {
    var rs = roomState(); if (!rs) return;
    var d = rs.days[i - 1]; if (!d) return;
    var cfg = rs.cfg;
    var isCheck = d.rec && d.rec.check;
    var isSkip = d.rec && d.rec.skip;
    var html = '<div class="sheet-head"><h3>' + d.i + '일차 · ' + fmtMDDOW(d.date) + '</h3><button class="x" data-act="close">✕</button></div>';

    if (isCheck) {
      var src = photoSrc(d);
      html += (src
          ? '<div class="day-photo" id="dayPhoto"><img src="' + src + '" alt="인증 사진"></div>'
          : (d.rec.check.hasPhoto ? '<div class="day-photo" id="dayPhoto"><span class="noimg">불러오는 중…</span></div>'
            : '<div class="day-photo" style="min-height:90px"><span class="noimg">✓ 체크 인증</span></div>')) +
        '<p class="done-memo ' + (d.rec.check.memo ? '' : 'empty') + '" style="margin-top:12px">' +
          (d.rec.check.memo ? '“' + esc(d.rec.check.memo) + '”' : '한 줄 메모가 없어요') + '</p>' +
        '<div class="done-foot"><span class="plus">+' + won(cfg.perDay) + '원</span><span class="day">' + (d.rec.check.hasPhoto || demoPhotoFor(d) ? '사진 인증' : '체크 인증') + '</span></div>' +
        (d.date === rs.today ? '<button class="gbtn" data-act="undo">이 기록 취소하기</button>' : '');
      openSheet(html);
      if (!src && d.rec.check.hasPhoto) {
        Photos.get(d.date).then(function (p) {
          var el = document.getElementById('dayPhoto');
          if (el) el.innerHTML = p ? '<img src="' + p + '" alt="">' : '<span class="noimg">사진을 불러오지 못했어요</span>';
        });
      }
    } else if (isSkip) {
      html += '<p class="slead">이 날은 건너뛰기로 했어요. ' + (30 - cfg.passDays) + '일까지는 괜찮아요.</p>' +
        (d.date === rs.today ? '<button class="gbtn" data-act="undo">건너뛰기 취소</button>' : '');
      openSheet(html);
    } else if (d.date === rs.today) {
      closeSheet(); checkSheet();
    } else {
      html += '<p class="slead">' + (d.status === 'miss' ? '기록 없이 지나간 날이에요. 지나간 날은 채울 수 없어요.' : '아직 오지 않은 날이에요.') + '</p>' +
        '<button class="cta" data-act="close" style="margin-top:14px">알겠어요</button>';
      openSheet(html);
    }
  }

  function paySheet(method) {
    var rs = roomState(); if (!rs) return;
    var cfg = rs.cfg;
    var amt = rs.saved;
    openSheet(
      '<div class="sheet-head"><h3>' + (method === 'toss' ? '토스로 정산' : '카카오페이로 정산') + '</h3><button class="x" data-act="close">✕</button></div>' +
      '<p class="slead">' + esc(nameOf('sponsor')) + ' → ' + esc(nameOf('challenger')) + ' · ' + rs.done + '일 인증</p>' +
      '<div class="card" style="text-align:center"><p class="set-label">보낼 금액</p><p class="set-amount" style="font-size:34px">' + won(amt) + '<small>원</small></p>' +
        '<p class="set-sub">' + won(cfg.perDay) + '원 × ' + rs.done + '일</p></div>' +
      '<p class="slead" style="margin-top:12px">금액을 복사한 뒤 토스·카카오페이 앱에서 보내주세요. 작심삼공일은 송금을 대신하지 않아요.</p>' +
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
      '<div class="sheet-head"><h3>화면 바꾸기</h3><button class="x" data-act="close">✕</button></div>' +
      '<p class="slead">계약서에 적힌 두 사람의 화면을 오가며 볼 수 있어요.</p>' +
      '<button class="role-opt ' + (App.role === 'challenger' ? 'on' : '') + '" data-act="set-role" data-role="challenger">' +
        '<span class="ro-ico">' + ic('flame', 16) + '</span><div><b>도전자 · ' + esc(nameOf('challenger')) + '</b><span>매일 인증하는 사람' + relTail(p, 'challenger', ' · ') + '</span></div>' +
        '<span style="margin-left:auto">' + (App.role === 'challenger' ? '✓' : '') + '</span></button>' +
      '<button class="role-opt ' + (App.role === 'sponsor' ? 'on' : '') + '" data-act="set-role" data-role="sponsor">' +
        '<span class="ro-ico">' + ic('heart', 16) + '</span><div><b>응원자 · ' + esc(nameOf('sponsor')) + '</b><span>확인하고 응원하는 사람' + relTail(p, 'sponsor', ' · ') + '</span></div>' +
        '<span style="margin-left:auto">' + (App.role === 'sponsor' ? '✓' : '') + '</span></button>' +
      '<button class="gbtn" style="margin-top:14px" data-act="copy-invite">' + (App.role === 'sponsor' ? '내 화면 링크 복사' : '상대 초대 링크 복사') + '</button>'
    );
  }

  /* ---------------- 토스트 ---------------- */
  var toastTimer = null;
  function toast(msg, big) {
    var el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.className = 'toast show' + (big ? ' big' : '');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.className = 'toast'; }, 2400);
  }

  /* ---------------- 초대 링크 ---------------- */
  async function copyInvite() {
    var rs = roomState();
    var role = App.route === 'new' ? 'sponsor' : (App.role === 'sponsor' ? 'challenger' : 'sponsor');
    var roomId = App.route === 'new' && App.created ? App.created.id : App.room;
    var cfg = App.route === 'new' && App.created ? App.created.cfg : (rs && rs.cfg);
    if (!roomId || !cfg) return;
    var link = location.origin + location.pathname + '?room=' + roomId + '&role=' + role + '&theme=' + (cfg.theme || App.theme);
    var who = role === 'sponsor' ? nameOf2(cfg, 'sponsor') : nameOf2(cfg, 'challenger');
    var msg = who + '님, 30일 계약서를 보냅니다.\n\n「' + cfg.goal + '」\n' +
      '30일 중 ' + cfg.passDays + '일 인증하면, 하루 ' + won(cfg.perDay) + '원씩 정산해요.\n\n' +
      '아래 링크에서 ' + roleLabel(role) + ' 화면으로 들어와 주세요.\n' + link;
    var ok = false;
    try { await navigator.clipboard.writeText(msg); ok = true; } catch (e) { ok = false; }
    if (!ok) {
      try {
        var ta = document.createElement('textarea');
        ta.value = msg; ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select(); document.execCommand('copy'); document.body.removeChild(ta);
        ok = true;
      } catch (e) { ok = false; }
    }
    if (ok) toast('초대 문구와 링크를 복사했어요', true);
    else openSheet('<div class="sheet-head"><h3>초대 링크</h3><button class="x" data-act="close">✕</button></div><div class="invite-msg">' + esc(msg) + '</div>');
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

  async function collectPhotos(rs) {
    var out = {};
    for (var i = 0; i < rs.days.length; i++) {
      var d = rs.days[i];
      if (!(d.rec && d.rec.check)) continue;
      var src = photoSrc(d);
      if (!src && d.rec.check.hasPhoto) { try { src = await Photos.get(d.date); } catch (e) {} }
      out[d.date] = src ? await loadImg(src) : null;
    }
    return out;
  }

  /* ---------------- 증명서 PNG ---------------- */
  async function makeCertificate() {
    var rs = roomState(); if (!rs) return;
    var cfg = rs.cfg;
    toast('증명서를 그리는 중…');
    try { await document.fonts.ready; } catch (e) {}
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

      x.fillStyle = '#5A5349'; x.font = '400 21px ' + MONO;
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
        x.font = '700 ' + (isDone ? '19px' : '23px') + ' ' + MONO;
        x.fillText(isDone ? 'DONE' : String(d.i), X + cw / 2, Y + cw / 2 + (isDone ? 0 : 8));
        if (isDone) {
          x.font = '400 12px ' + MONO;
          x.fillText(won(cfg.perDay), X + cw / 2, Y + cw / 2 + 20);
        }
      }
      var gyEnd = gy + 6 * (cw + gap) - gap;

      x.strokeStyle = '#C9C0AE'; x.lineWidth = 2; x.setLineDash([10, 8]);
      x.beginPath(); x.moveTo(120, gyEnd + 46); x.lineTo(W - 120, gyEnd + 46); x.stroke(); x.setLineDash([]);

      var items = [
        ['인증 일수', rs.done + '일'],
        ['1일 금액', won(cfg.perDay) + '원'],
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
      x.fillText('정산 합계', 150, iy + 56);
      x.textAlign = 'right'; x.font = '700 58px ' + MONO;
      x.fillText(won(rs.saved) + '원', W - 150, iy + 60);

      x.save();
      x.translate(W - 200, iy + 186); x.rotate(-0.14);
      x.strokeStyle = 'rgba(181,52,42,0.8)'; x.lineWidth = 5;
      x.beginPath(); x.arc(0, 0, 64, 0, Math.PI * 2); x.stroke();
      x.fillStyle = 'rgba(181,52,42,0.9)'; x.textAlign = 'center';
      x.font = '700 25px ' + MONO; x.fillText('증명', 0, -2);
      x.font = '400 12px ' + MONO; x.fillText(rs.done >= cfg.passDays ? 'PASSED' : 'ON GOING', 0, 22);
      x.restore();

      var by = H - 196;
      for (var q = 0; q < 110; q++) {
        var ww = (q % 3 === 0) ? 5 : (q % 4 === 0 ? 3 : 7);
        if (q % 5 !== 0) { x.fillStyle = '#15120E'; x.fillRect(150 + q * ((W - 300) / 110), by, ww, 50); }
      }
      x.textAlign = 'center'; x.fillStyle = '#8B8376'; x.font = '400 16px ' + MONO;
      x.fillText('301 ' + rs.done + ' 30   ' + fmtDot(rs.start).replace(/\./g, ''), W / 2, by + 78);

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
      x.fillStyle = '#7C8697'; x.font = '700 19px ' + MONO;
      x.fillText('30-DAY CONTRACT PROOF', W / 2, 156);

      x.fillStyle = '#FFFFFF'; x.font = '900 58px ' + FONT;
      var lines = wrapLines(x, cfg.goal, 840);
      lines.slice(0, 2).forEach(function (l, i) { x.fillText(l, W / 2, 260 + i * 72); });
      var ty = 260 + (Math.min(2, lines.length) - 1) * 72;

      x.fillStyle = '#8A94A6'; x.font = '700 22px ' + MONO;
      x.fillText(fmtDot(rs.start) + '  —  ' + fmtDot(rs.end) + '  ·  ' + Math.min(30, rs.elapsed + 1) + '일째', W / 2, ty + 70);

      /* 포토 모자이크 5×6 */
      var cw2 = 150, gap2 = 12;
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
          x.fillStyle = '#3B434F'; x.font = '800 17px ' + MONO; x.textAlign = 'center';
          x.fillText(pad(dd.i), X2 + cw2 / 2, Y2 + cw2 / 2 + 6);
        }
      }
      var endY = gy2 + 6 * (cw2 + gap2) - gap2;

      /* 숫자 */
      var stats = [[rs.done + '일', '인증'], [won(rs.saved) + '원', '정산 예정'], [cfg.passDays + '일', '성공 기준']];
      var sy2 = endY + 92;
      stats.forEach(function (s, idx) {
        var cx = [W * 0.22, W * 0.5, W * 0.78][idx];
        x.textAlign = 'center'; x.fillStyle = '#FFFFFF'; x.font = '900 42px ' + FONT;
        x.fillText(s[0], cx, sy2);
        x.fillStyle = '#717B8B'; x.font = '700 18px ' + MONO;
        x.fillText(s[1], cx, sy2 + 30);
      });

      x.fillStyle = '#8A94A6'; x.font = '700 20px ' + FONT; x.textAlign = 'center';
      var sl = wrapLines(x, summaryLine(rs), 820);
      sl.slice(0, 2).forEach(function (line, idx) { x.fillText(line, W / 2, sy2 + 92 + idx * 32); });

      x.fillStyle = '#4B5464'; x.font = '700 15px ' + MONO;
      x.fillText('JAKSIM 301 — 30 DAYS, ONE BOARD', W / 2, H - 96);

      /* 씰 */
      x.save(); x.translate(W - 150, H - 250); x.rotate(-0.12);
      x.strokeStyle = 'rgba(200,255,0,0.8)'; x.lineWidth = 3;
      x.beginPath(); x.arc(0, 0, 62, 0, Math.PI * 2); x.stroke();
      x.fillStyle = '#C8FF00'; x.textAlign = 'center';
      x.font = '900 26px ' + FONT; x.fillText(rs.done >= cfg.passDays ? '완주' : '진행', 0, -2);
      x.font = '700 12px ' + MONO; x.fillText(rs.done + '/30', 0, 24);
      x.restore();

      /* 서명 */
      x.textAlign = 'left'; x.fillStyle = '#717B8B'; x.font = '700 17px ' + MONO;
      x.fillText('도전자 ' + nameOf2(cfg, 'challenger'), 90, H - 150);
      x.fillText('응원자 ' + nameOf2(cfg, 'sponsor'), 430, H - 150);
      if (cfg.sig) {
        var sgi = await loadImg(cfg.sig);
        if (sgi) {
          var sc2 = Math.min(220 / sgi.width, 54 / sgi.height);
          x.save(); x.filter = 'invert(1)'; x.globalAlpha = 0.9;
          x.drawImage(sgi, 90, H - 138, sgi.width * sc2, sgi.height * sc2);
          x.restore();
        }
      }
    }

    downloadCanvas(c, '작심삼공일_증명서_' + cfg.goal.replace(/[^\w가-힣]/g, '') + '.png');
  }

  /* ---------------- 계약서 카드 PNG ---------------- */
  async function makeContractCard() {
    var cfg = App.route === 'new' && App.created ? App.created.cfg : (roomState() && roomState().cfg);
    if (!cfg) return;
    toast('계약서 카드를 그리는 중…');
    try { await document.fonts.ready; } catch (e) {}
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
        ['인증', (cfg.verify === 'photo' ? '사진 1장' : '체크 1번') + ' · 하루 ' + won(cfg.perDay) + '원'],
        ['성공', '30일 중 ' + cfg.passDays + '일 이상'],
        ['정산', '인증일수 × ' + won(cfg.perDay) + '원 · ' + nameOf2(cfg, 'sponsor') + ' → ' + nameOf2(cfg, 'challenger')]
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

      var sy = H - 250;
      x.fillStyle = '#8B8376'; x.font = '400 20px ' + MONO;
      x.fillText('도전자  ' + nameOf2(cfg, 'challenger'), 120, sy);
      x.fillText('응원자  ' + nameOf2(cfg, 'sponsor'), 580, sy);
      if (cfg.sig) {
        var im = await loadImg(cfg.sig);
        if (im) { var sc = Math.min(230 / im.width, 70 / im.height); x.drawImage(im, 120, sy + 10, im.width * sc, im.height * sc); }
      }
      x.strokeStyle = '#B6AD9C'; x.lineWidth = 2;
      x.beginPath(); x.moveTo(120, sy + 90); x.lineTo(430, sy + 90); x.stroke();
      x.beginPath(); x.moveTo(580, sy + 90); x.lineTo(890, sy + 90); x.stroke();
      x.textAlign = 'center'; x.fillStyle = '#A69D8C'; x.font = '400 17px ' + MONO;
      x.fillText('301  ' + fmtDot(cfg.start).replace(/\./g, '') + '  30', W / 2, H - 96);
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
        ['02', '인증', (cfg.verify === 'photo' ? '사진 1장' : '체크 1번') + ' · 하루 ' + won(cfg.perDay) + '원'],
        ['03', '성공', '30일 중 ' + cfg.passDays + '일 이상'],
        ['04', '정산', '인증일수 × ' + won(cfg.perDay) + '원 · ' + nameOf2(cfg, 'sponsor') + ' → ' + nameOf2(cfg, 'challenger')]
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

      var sy3 = H - 236;
      x.fillStyle = '#8A94A6'; x.font = '700 18px ' + MONO;
      x.fillText('도전자  ' + nameOf2(cfg, 'challenger'), 90, sy3);
      x.fillText('응원자  ' + nameOf2(cfg, 'sponsor'), 560, sy3);
      if (cfg.sig) {
        var im2 = await loadImg(cfg.sig);
        if (im2) {
          var sc3 = Math.min(240 / im2.width, 60 / im2.height);
          x.save(); x.filter = 'invert(1)'; x.globalAlpha = 0.92;
          x.drawImage(im2, 90, sy3 + 10, im2.width * sc3, im2.height * sc3);
          x.restore();
        }
      }
      x.strokeStyle = 'rgba(255,255,255,0.18)'; x.lineWidth = 1.5;
      x.beginPath(); x.moveTo(90, sy3 + 86); x.lineTo(430, sy3 + 86); x.stroke();
      x.beginPath(); x.moveTo(560, sy3 + 86); x.lineTo(900, sy3 + 86); x.stroke();

      x.textAlign = 'center'; x.fillStyle = '#3B434F'; x.font = '700 16px ' + MONO;
      x.fillText('JAKSIM 301 — 30 DAYS, ONE PROMISE', W / 2, H - 84);

      x.save(); x.translate(W - 168, 1040); x.rotate(-0.12);
      x.strokeStyle = 'rgba(200,255,0,0.75)'; x.lineWidth = 3;
      x.beginPath(); x.arc(0, 0, 58, 0, Math.PI * 2); x.stroke();
      x.fillStyle = '#C8FF00'; x.textAlign = 'center'; x.font = '900 20px ' + FONT;
      x.fillText('약속', 0, -2); x.font = '700 12px ' + MONO; x.fillText('SEALED', 0, 22);
      x.restore();
    }

    downloadCanvas(c, '작심삼공일_계약서_' + cfg.goal.replace(/[^\w가-힣]/g, '') + '.png');
  }

  function summaryLine(rs) {
    var cfg = rs.cfg;
    var dayNo = Math.min(30, rs.elapsed + 1);
    if (rs.done >= cfg.passDays) return dayNo + '일 만에 ' + rs.done + '일을 채워, 성공 기준 ' + cfg.passDays + '일을 넘었어요.';
    if (rs.elapsedRaw >= 30) return '30일 동안 ' + rs.done + '일을 채웠어요. 기록은 남았습니다.';
    if (rs.done === 0) return dayNo + '일째, 오늘이 시작이에요. 한 칸부터 채워봐요.';
    return dayNo + '일째, ' + rs.done + '일을 채웠어요. 이 속도면 ' + cfg.passDays + '일, 충분히 갈 수 있어요.';
  }

  /* ---------------- 액션 ---------------- */
  async function act(name, el) {
    var d = el ? el.dataset : {};
    switch (name) {
      case 'home': location.href = location.pathname + '?theme=' + App.theme; break;
      case 'new': location.href = location.pathname + '?new=1&theme=' + App.theme; break;
      case 'new-with':
        location.href = location.pathname + '?new=1&p=' + (d.preset || 'parent') + '&theme=' + App.theme;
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
        if (!dd0.names.challenger || dd0.names.challenger === prevP.defNames.challenger) dd0.names.challenger = PRESETS[nk].defNames.challenger;
        if (!dd0.names.sponsor || dd0.names.sponsor === prevP.defNames.sponsor) dd0.names.sponsor = PRESETS[nk].defNames.sponsor;
        render();
        break;
      }
      case 'amount':
        if (d.amt === 'custom') { App.draft.custom = true; if (!App.draft.perDay) App.draft.perDay = 30000; }
        else { App.draft.custom = false; App.draft.perDay = Number(d.amt); }
        render();
        if (App.draft.custom) { var ci = document.getElementById('customAmt'); if (ci) { ci.focus(); ci.select(); } }
        break;
      case 'verify': App.draft.verify = d.verify; render(); break;
      case 'pass': App.draft.passDays = Number(d.pass); render(); break;
      case 'example':
        App.draft.goal = el.getAttribute('data-ex'); render();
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
      case 'save-contract': makeContractCard(); break;
      case 'enter-room':
        if (App.created) location.href = location.pathname + '?room=' + App.created.id + '&role=challenger&theme=' + App.theme;
        break;
      case 'tab': App.tab = d.tab; render(); window.scrollTo(0, 0); break;
      case 'day': daySheet(Number(d.day)); break;
      case 'check': checkSheet(); break;
      case 'skip': skipToday(); break;
      case 'undo': undoToday(); break;
      case 'nudge': sendNudge(); break;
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
      case 'submit-check': submitCheck(); break;
      case 'close': closeSheet(); break;
      case 'pay': paySheet(d.method); break;
      case 'copy-amount': {
        try { await navigator.clipboard.writeText(String(d.amt)); toast('금액을 복사했어요'); }
        catch (e) { toast(won(d.amt) + '원'); }
        break;
      }
      case 'open-app': {
        try { location.href = el.getAttribute('data-scheme'); } catch (e) {}
        setTimeout(function () { toast('앱이 없다면 스토어에서 설치해 주세요'); }, 1200);
        break;
      }
      case 'cert': makeCertificate(); break;
    }
  }

  function skipToday() {
    var rs = roomState(); if (!rs) return;
    var allowance = 30 - rs.cfg.passDays;
    if (rs.skipped >= allowance) { toast('건너뛸 수 있는 ' + allowance + '일을 다 썼어요'); return; }
    Sync.send({ k: 'skip', date: rs.todayDay.date });
    toast('오늘은 건너뛰었어요 · 내일 다시 만나요');
    try { navigator.vibrate && navigator.vibrate(20); } catch (e) {}
  }

  function undoToday() {
    var rs = roomState(); if (!rs) return;
    Sync.send({ k: 'undo', date: rs.todayDay.date });
    closeSheet();
    toast('오늘 기록을 지웠어요');
  }

  function sendNudge() {
    var now = Date.now();
    if (now - App.nudgeCooldown < 15000) { toast('조금 뒤에 다시 보낼 수 있어요'); return; }
    App.nudgeCooldown = now;
    var note = App.role === 'sponsor' ? nameOf('challenger') + ' 오늘도 화이팅!' : nameOf('sponsor') + ', 같이 가요!';
    Sync.send({ k: 'nudge', from: App.role, note: note });
    toast('찌르기를 보냈어요', true);
    try { navigator.vibrate && navigator.vibrate(25); } catch (e) {}
    var st = App.st;
    if (st && st.nudges && st.nudges.length) App.lastNudgeId = st.nudges[st.nudges.length - 1].id;
  }

  /* ---------------- 이벤트 ---------------- */
  document.addEventListener('click', function (e) {
    var el = e.target.closest ? e.target.closest('[data-act]') : null;
    if (el) {
      e.preventDefault();
      act(el.dataset.act, el);
      return;
    }
    if (e.target && e.target.id === 'sheet') closeSheet();
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeSheet();
  });

  /* ---------------- 시작 ---------------- */
  function boot() {
    var q = new URLSearchParams(location.search);
    var qt = q.get('theme');
    if (qt === 'photo' || qt === 'receipt') {
      App.theme = qt;
      themeLocked = true;
      try { localStorage.setItem('jaksim301:theme', qt); } catch (e) {}
    } else {
      try {
        var st = localStorage.getItem('jaksim301:theme');
        if (st === 'photo' || st === 'receipt') { App.theme = st; themeLocked = true; }
      } catch (e) {}
    }
    applyThemeDom();

    if (q.get('room')) {
      App.route = 'room';
      App.room = q.get('room');
      App.role = normalizeRole(q.get('role'));
      var qTab = q.get('tab');
      if (qTab === 'settle' || qTab === 'contract' || qTab === 'today') App.tab = qTab;
      if (!qt) {
        var cfgTheme = null;
        try {
          var raw = localStorage.getItem('jaksim301:ops:' + App.room);
          if (raw) {
            var ops = JSON.parse(raw);
            for (var i = 0; i < ops.length; i++) if (ops[i].k === 'config' && ops[i].v && ops[i].v.theme) cfgTheme = ops[i].v.theme;
          }
        } catch (e) {}
        if (cfgTheme === 'receipt') { App.theme = 'receipt'; applyThemeDom(); }
      }
      render();
      Sync.open(App.room);
    } else if (q.get('new') !== null) {
      App.route = 'new';
      var key = PRESETS[q.get('p')] ? q.get('p') : 'parent';
      App.draft = newDraft(key);
      render();
    } else {
      App.route = 'home';
      render();
    }

    setInterval(function () {
      var t = todayKey();
      if (t !== App.todayKey) {
        App.todayKey = t;
        if (App.route === 'room') { App.st = derive(Array.from(Sync.ops.values())); render(); }
      }
    }, 30000);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  window.__jaksim = { App: App, Sync: Sync, derive: derive, roomState: roomState, PRESETS: PRESETS, setTheme: setTheme, render: render };
})();
