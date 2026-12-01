/* =========================================================================
   작심삼공일 — 30일 계약 로그 (프로토타입 v1)
   -------------------------------------------------------------------------
   · 하루 5초 인증 → 30칸 저금통 → 30일 정산표 · 증명서
   · 이벤트 소싱: 방 1개 = Supabase 행 1개(public.jaksim301_rooms) · ops 배열
   · 동기화: Supabase(4초 폴링) → 기기 저장(localStorage) → BroadcastChannel
   · 사진은 480px JPEG로 줄여 '사진 행'(room~p~날짜)에 따로 저장한다.
     (본문 ops가 커지면 폴링이 무거워지기 때문)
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
      key: 'parent', emoji: '👨‍👩‍👧', name: '부모·자녀 설득', tag: '허락', short: '허락받고 싶은 게 있을 때',
      examples: ['30일 춤 연습하고 오디션 지원받기', '강아지 입양 준비 30일', '시험 D-30, 매일 6시간 순공'],
      roles: { challenger: '자녀', sponsor: '부모' },
      defNames: { challenger: '나', sponsor: '엄마' },
      invite: '부모님께 계약서를 보내보세요'
    },
    couple: {
      key: 'couple', emoji: '💑', name: '연인·친구 내기', tag: '내기', short: '같이 지킬 약속이 있을 때',
      examples: ['야식 금지 30일', '커플 여행비 30일 모으기', '매일 30분 같이 운동'],
      roles: { challenger: '나', sponsor: '파트너' },
      defNames: { challenger: '나', sponsor: '너' },
      invite: '파트너에게 계약서를 보내보세요'
    },
    dream: {
      key: 'dream', emoji: '🔥', name: '나만의 꿈·목표', tag: '혼자', short: '혼자서도 끝까지 가고 싶을 때',
      examples: ['공시생 30일 출석', '다이어트 30일 식단', '매일 책 20쪽 읽기'],
      roles: { challenger: '나', sponsor: '응원단' },
      defNames: { challenger: '나', sponsor: '친구' },
      invite: '응원해줄 사람에게 링크를 보내보세요'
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
      dLabel: 'D+' + Math.max(0, Math.min(30, elapsedRaw)),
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
        render();
        this.poll();
        if (this.room === 'demo301' && this.ops.size === 0) this.seedDemo();
        return;
      } catch (e) {
        this.adapter = 'local';
        this.status = 'local';
        render();
        // 잠시 뒤 한 번 더 시도 (첫 접속 네트워크 흔들림 대비)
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
        names: { challenger: '산호', sponsor: '엄마' },
        start: start, createdAt: now - 13 * 864e5, demo: true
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
          ops.push({ id: 'demo-chk-' + i, t: now - (13 - i) * 864e5, k: 'check', date: date, memo: memos[i], hasPhoto: false });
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
    lsKey: function (date) { return 'jaksim301:ph:' + Sync.room + ':' + date; },
    get: async function (date) {
      if (this.cache[date]) return this.cache[date];
      try {
        var raw = localStorage.getItem(this.lsKey(date));
        if (raw) { this.cache[date] = raw; return raw; }
      } catch (e) {}
      try {
        var row = await supaGetRow(this.rowId(date));
        var p = row && Array.isArray(row.ops) && row.ops[0] && row.ops[0].p;
        if (p) { this.cache[date] = p; return p; }
      } catch (e) {}
      return null;
    },
    put: async function (date, dataUrl) {
      this.cache[date] = dataUrl;
      try { localStorage.setItem(this.lsKey(date), dataUrl); } catch (e) {}
      try {
        await supaUpsertOps(this.rowId(date), [{ id: 'ph-' + date, t: Date.now(), p: dataUrl }]);
      } catch (e) {}
    }
  };

  /* ---------------- 앱 상태 ---------------- */
  var App = {
    route: 'home', room: '', role: 'challenger', tab: 'today',
    step: 0, draft: null, st: null, created: null, creating: false,
    todayKey: todayKey(), sheet: null, pendingPhoto: null,
    sigDrawn: false, sigData: null, scrollY: 0,
    lastNudgeId: null, nudgeCooldown: 0
  };

  function preset() { return PRESETS[(App.st && App.st.cfg && App.st.cfg.preset) || 'parent'] || PRESETS.parent; }
  function cfgOf() { return (App.st && App.st.cfg) || null; }
  function nameOf(role) {
    var cfg = cfgOf(); if (!cfg) return role === 'sponsor' ? '상대' : '나';
    var p = PRESETS[cfg.preset] || PRESETS.parent;
    return (cfg.names && cfg.names[role]) || p.defNames[role];
  }

  /* ---------------- 홈 ---------------- */
  function renderHome() {
    var dots = '';
    for (var i = 0; i < 30; i++) {
      var cls = i < 10 ? 'on' : (i === 10 ? 'today' : (i < 17 ? 'soft' : ''));
      dots += '<i class="' + cls + '"></i>';
    }
    var minis = Object.keys(PRESETS).map(function (k, idx) {
      var p = PRESETS[k];
      return '<div class="preset-mini">' +
        '<div class="emoji">' + p.emoji + '</div>' +
        '<div style="min-width:0"><b>' + p.name + '</b><span>' + p.examples[0] + '</span></div>' +
        '<div class="idx">0' + (idx + 1) + '</div>' +
      '</div>';
    }).join('');

    return '<div class="app fade-up">' +
      '<header class="topbar">' +
        '<div class="brand"><span class="brand-mark">30</span><span class="brand-name">작심삼공일</span></div>' +
        '<div class="spacer"></div>' +
        '<button class="tiny-link" data-act="demo">데모 방</button>' +
      '</header>' +
      '<section class="hero">' +
        '<span class="eyebrow">30일 계약 로그</span>' +
        '<h1 class="hero-title">작심삼일을 <em>열 번</em> 이으면,<br>한 달이 됩니다</h1>' +
        '<p class="hero-sub">하고 싶은 걸 허락받고,<br>지키고 싶은 걸 30일로 증명하는 계약서</p>' +
        '<div class="hero-art">' + dots + '</div>' +
        '<button class="cta" data-act="new">30일 계약서 쓰기 <span aria-hidden="true">→</span></button>' +
        '<button class="cta-ghost" data-act="demo">데모 방 구경하기</button>' +
        '<p class="fineprint">돈은 앱이 보관하지 않습니다 · 기록과 계산만 해요</p>' +
      '</section>' +
      '<section class="preset-row">' + minis + '</section>' +
      '<section class="how">' +
        '<h3>이렇게 굴러갑니다</h3>' +
        '<ol>' +
          '<li><span class="n">1</span><div><b>계약서 30초.</b> 유형 고르고 금액·성공 기준 정하고 서명하면 끝.</div></li>' +
          '<li><span class="n">2</span><div><b>하루 5초 인증.</b> 사진 한 장 또는 체크 한 번. 30칸이 하나씩 채워져요.</div></li>' +
          '<li><span class="n">3</span><div><b>30일 뒤 증명서.</b> 인증일수 × 하루 금액으로 정산표가 자동으로 나와요.</div></li>' +
        '</ol>' +
      '</section>' +
      '<p class="fineprint" style="margin-top:26px">작심삼공일 v1 프로토타입 · 기록은 두 사람만 볼 수 있어요</p>' +
    '</div>';
  }

  /* ---------------- 만들기 ---------------- */
  function newDraft(key) {
    var p = PRESETS[key] || PRESETS.parent;
    return {
      preset: key, goal: p.examples[0], perDay: 5000, verify: 'photo', passDays: 27,
      custom: false, names: { challenger: p.defNames.challenger, sponsor: p.defNames.sponsor }
    };
  }

  function createTop() {
    return '<header class="topbar">' +
      '<button class="icon-btn" data-act="home">←</button>' +
      '<div class="brand" style="margin-left:2px"><span class="brand-name">새 계약서</span></div>' +
      '<div class="spacer"></div>' +
      '<button class="tiny-link" data-act="home">닫기</button>' +
    '</header>';
  }

  function renderCreate() {
    var d = App.draft || (App.draft = newDraft('parent'));
    var p = PRESETS[d.preset] || PRESETS.parent;

    var presets = Object.keys(PRESETS).map(function (k) {
      var pp = PRESETS[k];
      var on = d.preset === k;
      return '<button class="preset-card ' + (on ? 'sel' : '') + '" data-act="pick-preset" data-preset="' + k + '">' +
        '<div class="pc-top"><span class="pc-emoji">' + pp.emoji + '</span><span class="pc-name">' + pp.name + '</span>' +
          (on ? '<span class="pc-tag">선택</span>' : '<span class="pc-tag off">' + pp.tag + '</span>') + '</div>' +
        '<div class="pc-ex"><span>' + esc(pp.examples[0]) + '</span></div>' +
      '</button>';
    }).join('');

    var amounts = AMOUNTS.map(function (a) {
      return '<button class="chip-op ' + (!d.custom && d.perDay === a.v ? 'sel' : '') + '" data-act="amount" data-amt="' + a.v + '">' +
        '<b>' + a.label + '</b><span>' + a.sub + '</span></button>';
    }).join('');

    var passBtns = PASS_OPTS.map(function (o) {
      return '<button class="chip-op ' + (d.passDays === o.v ? 'sel' : '') + '" data-act="pass" data-pass="' + o.v + '">' +
        '<b>' + o.label + '</b><span>' + o.sub + '</span></button>';
    }).join('');

    var exChips = p.examples.map(function (e) {
      return '<button data-act="example" data-ex="' + esc(e) + '">' + esc(e) + '</button>';
    }).join('');

    return '<div class="app create fade-up">' + createTop() +
      '<h2>30일 계약서 쓰기</h2>' +
      '<p class="lead">무엇을, 얼마로, 어떻게 증명할지만 정하면 돼요.<br>서명까지 30초면 충분해요.</p>' +

      '<div class="field" style="margin-top:20px">' +
        '<label>누구와의 계약인가요?</label>' +
        '<div class="preset-list" style="margin-top:0">' + presets + '</div>' +
      '</div>' +

      '<div class="field">' +
        '<label>하루에 쌓을 금액</label>' +
        '<div class="chips two">' + amounts +
          '<button class="chip-op ' + (d.custom ? 'sel' : '') + '" data-act="amount" data-amt="custom"><b>직접 입력</b><span>원하는 만큼</span></button>' +
        '</div>' +
        (d.custom ? '<input class="input" id="customAmt" type="number" inputmode="numeric" step="1000" min="1000" max="100000" value="' + (d.perDay || '') + '" placeholder="예: 30000" style="margin-top:10px">' : '') +
        '<div class="amount-line">하루 <b>' + won(d.perDay) + '원</b> × 30일 = <b>' + won(d.perDay * 30) + '원</b></div>' +
      '</div>' +

      '<div class="field">' +
        '<label>무엇을 증명할까요? <span class="counter" id="goalCount">' + d.goal.length + '/20</span></label>' +
        '<input class="input" id="goalInput" maxlength="20" value="' + esc(d.goal) + '" placeholder="' + esc(p.examples[0]) + '">' +
        '<div class="example-chips">' + exChips + '</div>' +
      '</div>' +

      '<div class="field">' +
        '<label>매일 무엇으로 인증할까요?</label>' +
        '<div class="seg">' +
          '<button data-act="verify" data-verify="photo" class="' + (d.verify === 'photo' ? 'sel' : '') + '">📷 사진 1장</button>' +
          '<button data-act="verify" data-verify="check" class="' + (d.verify === 'check' ? 'sel' : '') + '">✅ 체크 1번</button>' +
        '</div>' +
        '<p class="hint">사진은 480px로 줄여 저장하고, 계약한 두 사람만 볼 수 있어요.</p>' +
      '</div>' +

      '<div class="field">' +
        '<label>성공 기준</label>' +
        '<div class="chips">' + passBtns + '</div>' +
        '<p class="hint">30일 중 ' + d.passDays + '일을 채우면 성공. 남은 ' + (30 - d.passDays) + '일은 숨 고르기예요.</p>' +
      '</div>' +

      '<div class="field">' +
        '<label>두 사람의 이름</label>' +
        '<div class="two-col">' +
          '<input class="input" id="nameChallenger" maxlength="8" value="' + esc(d.names.challenger) + '" placeholder="' + p.roles.challenger + '">' +
          '<input class="input" id="nameSponsor" maxlength="8" value="' + esc(d.names.sponsor) + '" placeholder="' + p.roles.sponsor + '">' +
        '</div>' +
        '<p class="hint">왼쪽이 증명하는 사람(을), 오른쪽이 확인하는 사람(갑)이에요.</p>' +
      '</div>' +

      '<div class="field">' +
        '<label>서명 <span class="counter">손가락으로 그려주세요</span></label>' +
        '<div class="sign-box" id="signBox"><canvas id="sig"></canvas><div class="ph">여기에 서명</div></div>' +
        '<div class="sign-tools"><span class="hint">서명은 계약서 카드에 그대로 들어가요.</span>' +
          '<button class="linkbtn" data-act="sigclear" style="padding:6px 2px">지우기</button></div>' +
      '</div>' +

      '<div class="create-actions">' +
        '<button class="cta" data-act="create">' + (App.creating ? '계약서 저장 중…' : '서명하고 계약서 만들기') + '</button>' +
        '<button class="cta-ghost" data-act="create-nosig">서명 없이 시작하기</button>' +
      '</div>' +
      '<p class="fineprint">작심삼공일은 송금·예치를 하지 않습니다 · 정산표만 계산해 드려요</p>' +
    '</div>';
  }

  /* 계약 완성 화면 */
  function renderCreated() {
    var cr = App.created;
    if (!cr) return renderHome();
    var cfg = cr.cfg;
    var link = location.origin + location.pathname + '?room=' + cr.id + '&role=sponsor';
    var p = PRESETS[cfg.preset] || PRESETS.parent;
    var end = addDays(cfg.start, 29);
    return '<div class="app create fade-up">' +
      '<header class="topbar">' +
        '<div class="brand"><span class="brand-mark">30</span><span class="brand-name">계약 완성</span></div>' +
        '<div class="spacer"></div>' +
        (cr.ok ? '<span class="tiny-link" style="background:var(--green-soft);color:var(--green)">저장됨</span>' :
          '<span class="tiny-link" style="background:#FFF0E0;color:#B26A20">이 기기에만</span>') +
      '</header>' +
      '<div class="done-hero"><div class="big-check">✓</div>' +
        '<h2>계약서가 완성됐어요</h2>' +
        '<p>' + (cr.ok ? '초대 링크를 ' + esc(nameOf2(cfg, 'sponsor')) + '에게 보내면 시작이에요.' : '지금은 기기에만 저장됐어요. 연결되면 자동으로 올라가요.') + '</p>' +
      '</div>' +
      '<div class="paper">' +
        '<div class="paper-head"><div class="doc-title">30-DAY CONTRACT</div><div class="stamp2">작심<br>삼공일</div></div>' +
        '<h4>' + esc(cfg.goal) + '</h4>' +
        '<div class="parties">' +
          '<span>갑 · ' + esc(nameOf2(cfg, 'sponsor')) + ' <span style="color:var(--ink-3)">(' + p.roles.sponsor + ')</span></span>' +
          '<span>을 · ' + esc(nameOf2(cfg, 'challenger')) + ' <span style="color:var(--ink-3)">(' + p.roles.challenger + ')</span></span>' +
        '</div>' +
        '<div class="clause">' +
          '<div><em>1</em><span><b>기간</b> ' + fmtDot(cfg.start) + ' — ' + fmtDot(end) + ' (30일)</span></div>' +
          '<div><em>2</em><span><b>매일 인증</b> ' + (cfg.verify === 'photo' ? '사진 1장' : '체크 1번') + ', 하루 ' + won(cfg.perDay) + '원</span></div>' +
          '<div><em>3</em><span><b>성공 기준</b> 30일 중 ' + cfg.passDays + '일 이상</span></div>' +
          '<div><em>4</em><span><b>정산</b> 인증일수 × ' + won(cfg.perDay) + '원, 갑 → 을</span></div>' +
        '</div>' +
        '<div class="money-note">이 계약의 금액은 두 사람이 직접 주고받습니다. 작심삼공일은 금액을 보관하지 않고 기록과 계산만 합니다.</div>' +
        '<div class="signs">' +
          '<div class="s"><span>을 ' + esc(nameOf2(cfg, 'challenger')) + '</span><div class="sigimg">' + (cfg.sig ? '<img src="' + cfg.sig + '" alt="서명">' : '') + '</div><i></i></div>' +
          '<div class="s"><span>갑 ' + esc(nameOf2(cfg, 'sponsor')) + '</span><div class="sigimg"></div><i></i></div>' +
        '</div>' +
      '</div>' +
      '<div class="contract-actions">' +
        '<button class="cta" data-act="copy-invite">초대 링크 복사</button>' +
        '<button class="gbtn" data-act="save-contract">계약서 카드 이미지 저장</button>' +
        '<button class="gbtn coral" data-act="enter-room">내 화면으로 들어가기</button>' +
      '</div>' +
      '<div class="link-box" style="margin-top:14px">' + esc(link) + '</div>' +
      '<p class="fineprint">링크를 받은 사람은 <b>확인하는 화면</b>으로 들어옵니다 · 돈은 직접 주고받아요</p>' +
    '</div>';
  }
  function nameOf2(cfg, role) {
    var p = PRESETS[cfg.preset] || PRESETS.parent;
    return (cfg.names && cfg.names[role]) || p.defNames[role];
  }

  /* ---------------- 방 ---------------- */
  function syncText() {
    if (Sync.status === 'live') return '실시간 공유';
    if (Sync.status === 'local') return '이 기기에 저장';
    return '연결 중';
  }

  function renderRoom() {
    var rs = roomState();
    if (!rs) {
      return '<div class="app">' +
        '<header class="topbar"><button class="icon-btn" data-act="home">←</button>' +
        '<div class="brand"><span class="brand-mark">30</span><span class="brand-name">작심삼공일</span></div></header>' +
        (Sync.status === 'local'
          ? '<div class="card" style="margin-top:40px;text-align:center"><p style="font-size:15px;font-weight:800">계약서를 찾지 못했어요</p><p style="font-size:12.5px;color:var(--ink-2);margin-top:8px;line-height:1.6">방 번호가 맞는지 확인해 주세요.<br>새 계약서를 쓰면 바로 시작할 수 있어요.</p><button class="cta" style="margin-top:16px" data-act="new">새 계약서 쓰기</button></div>'
          : '<div class="card" style="margin-top:40px;text-align:center;color:var(--ink-3);font-size:13px">계약서를 불러오는 중…</div>') +
        '</div>';
    }
    var cfg = rs.cfg;
    var me = App.role;

    return '<div class="app room">' +
      '<header class="topbar sticky room-top">' +
        '<button class="icon-btn" data-act="home">←</button>' +
        '<div class="room-name"><b>' + esc(cfg.goal) + '</b><span>' + rs.dLabel + ' / 30 · ' + syncText() + '</span></div>' +
        '<button class="role-pill" data-act="role"><i></i>' + esc(nameOf(me)) + ' · ' + (me === 'sponsor' ? '갑' : '을') + '</button>' +
      '</header>' +
      (App.tab === 'today' ? progressCard(rs) : miniSummary(rs)) +
      (App.tab === 'today' ? todaySection(rs) + nudgeBanner(rs) : App.tab === 'settle' ? settleSection(rs) : contractSection(rs)) +
      tabbar() +
    '</div>';
  }

  function progressCard(rs) {
    var cells = rs.days.map(function (d) {
      var cls = d.status;
      var label = d.status === 'skip' || d.status === 'skip-today' ? '' : (d.status === 'future' ? '' : d.i);
      return '<button class="cell ' + cls + '" data-act="day" data-day="' + d.i + '">' + label + '</button>';
    }).join('');
    var pct = Math.round((rs.saved / Math.max(1, rs.total)) * 100);
    return '<section class="progress-card card fade-up">' +
      '<div class="pc-head">' +
        '<div><p class="pc-label">우리의 저금통</p>' +
          '<p class="pc-amount"><b>' + won(rs.saved) + '</b><span>/ ' + won(rs.total) + '원</span></p></div>' +
        '<div class="pc-days"><b>' + rs.done + '</b><span>일 인증</span></div>' +
      '</div>' +
      '<div class="gauge"><i style="width:' + pct + '%"></i></div>' +
      '<div class="grid">' + cells + '</div>' +
      '<div class="legend"><span><i class="done"></i>인증</span><span><i class="skip"></i>건너뜀</span><span><i class="today"></i>오늘</span></div>' +
    '</section>';
  }

  function miniSummary(rs) {
    var pct = Math.round((rs.saved / Math.max(1, rs.total)) * 100);
    return '<section class="mini-sum card fade-up">' +
      '<div class="ms-left"><p class="ms-label">우리의 저금통</p>' +
        '<p class="ms-amt"><b>' + won(rs.saved) + '</b><span> / ' + won(rs.total) + '원</span></p>' +
        '<div class="ms-gauge"><i style="width:' + pct + '%"></i></div>' +
      '</div>' +
      '<div class="ms-right"><b>' + rs.done + '일</b><span>인증 · ' + rs.dLabel + '</span></div>' +
    '</section>';
  }

  function nudgeBanner(rs) {
    var list = (rs && App.st && App.st.nudges) ? App.st.nudges : [];
    var received = list.filter(function (n) { return n.from !== App.role && Date.now() - n.t < 12 * 3600e3; });
    if (!received.length) return '';
    var n = received[received.length - 1];
    var who = n.from === 'sponsor' ? nameOf('sponsor') : nameOf('challenger');
    return '<div class="nudge-banner"><span class="nb-main">🤙 <b>' + esc(who) + '</b>님이 찔렀어요' +
      (n.note ? ' · ' + esc(n.note) : '') + '</span><span class="ago">' + ago(n.t) + '</span></div>';
  }

  function todaySection(rs) {
    var cfg = rs.cfg;
    var t = rs.todayDay;
    var isDone = t.rec && t.rec.check;
    var isSkip = t.rec && t.rec.skip;
    var label = '{n}원'.replace('{n}', won(cfg.perDay));

    if (App.role === 'sponsor') return sponsorSection(rs, isDone, isSkip);

    if (isDone) {
      var hasPhoto = !!(t.rec.check && t.rec.check.hasPhoto);
      return '<div class="done-card fade-up">' +
        '<div class="done-badge">✓ 오늘 인증 완료</div>' +
        (hasPhoto
          ? '<div class="done-photo" id="todayPhoto" data-date="' + t.date + '"><span class="noimg">📷</span></div>'
          : '<div class="check-band"><span class="cb-ico">✓</span><div><b>체크로 인증했어요</b><span>' + (cfg.verify === 'check' ? '체크 1번 · 5초' : '사진 없이 인증') + '</span></div></div>') +
        '<p class="done-memo ' + (t.rec.check.memo ? '' : 'empty') + '">' +
          (t.rec.check.memo ? '“' + esc(t.rec.check.memo) + '”' : '한 줄 메모는 없어도 괜찮아요') + '</p>' +
        '<div class="done-foot"><span class="plus">+' + won(cfg.perDay) + '원</span>' +
          '<span class="day">' + (t.i) + '일차 · ' + fmtMDDOW(t.date) + '</span></div>' +
        '<div style="display:flex;justify-content:space-between;align-items:center;padding:0 10px 10px">' +
          '<button class="linkbtn" data-act="nudge">🤙 ' + esc(nameOf('sponsor')) + ' 찌르기</button>' +
          '<button class="linkbtn" data-act="undo">취소하고 다시 하기</button>' +
        '</div>' +
      '</div>';
    }

    if (isSkip) {
      return '<div class="check-card fade-up" style="text-align:center">' +
        '<p class="check-kicker">오늘은 쉬어가요</p>' +
        '<p class="check-title" style="margin-top:6px">오늘은 건너뛰었어요</p>' +
        '<p class="check-sub" style="margin-top:8px;line-height:1.6">30일 중 ' + (30 - cfg.passDays) + '일까지는 괜찮아요.<br>그래도 채우고 싶다면 지금 눌러도 돼요.</p>' +
        '<button class="bigbtn" style="margin-top:18px" data-act="check"><span class="bb-main">📷 오늘 ' + label + ' 채우기</span><span class="bb-sub">다시 시작해도 괜찮아요</span></button>' +
        '<div class="skiprow"><button class="linkbtn" data-act="undo">건너뛰기 취소</button><button class="nudge-mini" data-act="nudge">🤙 찌르기</button></div>' +
      '</div>';
    }

    return '<div class="check-card fade-up">' +
      '<p class="check-kicker">오늘의 인증 · ' + (t.i) + '일차</p>' +
      '<p class="check-title">' + (cfg.verify === 'photo' ? '사진 한 장이면 충분해요' : '버튼 한 번이면 끝나요') + '</p>' +
      '<p class="check-sub">' + (cfg.verify === 'photo' ? '찍어두면 30일 뒤에 다 모여요' : '오늘도 채우면 ' + won(cfg.perDay) + '원') + '</p>' +
      '<button class="bigbtn" data-act="check">' +
        '<span class="bb-main">' + (cfg.verify === 'photo' ? '📷' : '✓') + ' 오늘 ' + label + ' 채우기</span>' +
        '<span class="bb-sub">' + (cfg.verify === 'photo' ? '사진 1장 · 5초' : '체크 1번 · 2초') + '</span>' +
      '</button>' +
      '<div class="skiprow"><button class="skipbtn" data-act="skip">오늘은 건너뛰기</button>' +
        '<button class="nudge-mini" data-act="nudge">🤙 찌르기</button></div>' +
    '</div>';
  }

  function sponsorSection(rs, isDone, isSkip) {
    var cfg = rs.cfg;
    var t = rs.todayDay;
    var who = nameOf('challenger');
    var body = isDone
      ? '<p class="sp-status ok">오늘 인증 완료</p>' +
        '<p class="sp-desc">' + esc(t.rec.check.memo || '사진을 남겼어요') + '<br>+' + won(cfg.perDay) + '원이 쌓였어요.</p>'
      : isSkip
        ? '<p class="sp-status">오늘은 건너뜀</p><p class="sp-desc">숨 고르는 날이에요.<br>찌르기로 살짝 응원해 주세요.</p>'
        : '<p class="sp-status">아직 인증 전이에요</p><p class="sp-desc">' + esc(who) + '의 오늘 기록을 기다리는 중이에요.<br>찌르기 한 번이면 다시 떠올라요.</p>';

    return '<div class="sponsor-card fade-up">' +
      '<p class="sp-kicker">' + esc(who) + '의 오늘 · ' + (t.i) + '일차</p>' +
      '<div class="sp-avatar">' + (isDone ? '🙌' : isSkip ? '🌙' : '⏳') + '</div>' + body +
      '<button class="bigbtn ' + (isDone ? 'soft' : '') + '" style="margin-top:16px" data-act="nudge">' +
        '<span class="bb-main">🤙 ' + (isDone ? '칭찬 찌르기 보내기' : '찌르기 보내기') + '</span>' +
        '<span class="bb-sub">' + (isDone ? '오늘도 해냈어요' : '한 번만 살짝') + '</span></button>' +
      '<div class="skiprow" style="justify-content:center"><button class="linkbtn" data-act="switch-to-challenger">인증하는 화면 보기</button></div>' +
    '</div>' +
    '<div class="section-title"><h3>지금까지</h3><span>' + rs.dLabel + '</span></div>' +
    '<div class="table">' +
      '<div class="tr"><span>인증한 날</span><b>' + rs.done + '일</b></div>' +
      '<div class="tr"><span>건너뛴 날</span><b>' + rs.skipped + '일</b></div>' +
      '<div class="tr"><span>쌓인 금액</span><b class="strong">' + won(rs.saved) + '원</b></div>' +
      '<div class="tr"><span>목표</span><b>30일 중 ' + cfg.passDays + '일</b></div>' +
    '</div>';
  }

  function settleSection(rs) {
    var cfg = rs.cfg;
    var settle = rs.saved;
    var need = Math.max(0, cfg.passDays - rs.done);
    var remain = Math.max(0, 30 - (rs.elapsed + 1));
    var successNow = rs.done >= cfg.passDays;

    var rows = [
      ['인증 일수', rs.done + '일'],
      ['1일 금액', won(cfg.perDay) + '원'],
      ['정산 금액', won(settle) + '원'],
      ['방향', esc(nameOf('sponsor')) + ' → ' + esc(nameOf('challenger'))],
      ['성공 기준', '30일 중 ' + cfg.passDays + '일']
    ].map(function (r, i) {
      return '<div class="tr"><span>' + r[0] + '</span><b class="' + (i === 2 ? 'strong' : '') + '">' + r[1] + '</b></div>';
    }).join('');

    var timeline = rs.days.filter(function (d) { return (d.rec && d.rec.check) || (d.rec && d.rec.skip); })
      .slice().reverse().map(function (d) {
        var isCheck = d.rec && d.rec.check;
        return '<div class="tl-row">' +
          '<div class="tl-dot ' + (isCheck ? 'done' : '') + '">' + d.i + '</div>' +
          '<div class="tl-main"><b>' + (isCheck ? '인증' : '건너뜀') + ' · ' + fmtMDDOW(d.date) + '</b>' +
            '<span>' + (isCheck ? esc(d.rec.check.memo || '메모 없음') : '쉬어간 날') + '</span></div>' +
          '<div class="tl-amt">' + (isCheck ? '+' + won(cfg.perDay) : '—') + '</div>' +
        '</div>';
      }).join('') || '<p class="fineprint" style="text-align:left">아직 기록이 없어요.</p>';

    var cert = {
      brand: '작심삼공일',
      title: cfg.goal,
      meta: fmtDot(rs.start) + ' — ' + fmtDot(rs.end) + ' · 30일 중 ' + Math.min(30, rs.elapsed + 1) + '일째',
      cells: rs.days.map(function (d) {
        var cls = d.rec && d.rec.check ? 'on' : (d.rec && d.rec.skip ? 'sk' : (d.date === rs.today ? 'td' : ''));
        return '<i class="' + cls + '"></i>';
      }).join(''),
      stats: [
        [rs.done + '일', '인증'],
        [won(settle) + '원', '정산 예정'],
        [cfg.passDays + '일', '성공 기준']
      ].map(function (s) { return '<div><b>' + s[0] + '</b><span>' + s[1] + '</span></div>'; }).join(''),
      line: summaryLine(rs)
    };

    return '<div class="fade-up">' +
      '<div class="settle-top">' +
        '<p class="kicker">30일 정산표</p>' +
        '<p class="settle-amount">' + won(settle) + '<small>원</small></p>' +
        '<p class="settle-sub">' + rs.done + '일 인증 × ' + won(cfg.perDay) + '원</p>' +
        '<span class="pass-badge ' + (successNow ? '' : 'warn') + '">' +
          (successNow ? '✓ 성공 기준을 넘었어요' : (rs.onTrack ? '이 속도면 성공 기준에 닿아요' : '조금 더 채워야 해요')) +
        '</span>' +
      '</div>' +
      '<div class="table">' + rows + '</div>' +
      '<button class="paybtn toss" data-act="pay" data-method="toss">💙 토스로 정산하기</button>' +
      '<button class="paybtn kakao" data-act="pay" data-method="kakao">💛 카카오페이로 정산하기</button>' +
      '<p class="fineprint">앱은 돈을 보내지 않아요 · 두 분이 직접 주고받는 금액이에요</p>' +

      '<div class="section-title"><h3>30일 타임라인</h3><span>' + rs.done + '일 기록</span></div>' +
      '<div class="timeline">' + timeline + '</div>' +

      '<div class="section-title"><h3>증명서</h3><span>1080×1920 저장</span></div>' +
      '<div class="cert-preview"><div class="cp-inner">' +
        '<div class="cp-brand">' + cert.brand + '</div>' +
        '<div class="cp-title">' + esc(cert.title) + '</div>' +
        '<div class="cp-meta">' + cert.meta + '</div>' +
        '<div class="cp-grid">' + cert.cells + '</div>' +
        '<div class="cp-stats">' + cert.stats + '</div>' +
        '<div class="cp-line">' + esc(cert.line) + '</div>' +
      '</div></div>' +
      '<button class="gbtn coral" style="margin-top:12px" data-act="cert">증명서 이미지 저장</button>' +
      '<p class="fineprint">인스타 스토리·카톡에 그대로 올릴 수 있어요</p>' +
    '</div>';
  }

  function summaryLine(rs) {
    var cfg = rs.cfg;
    var dayNo = Math.min(30, rs.elapsed + 1);
    if (rs.done >= cfg.passDays) return dayNo + '일 만에 ' + rs.done + '일을 채워, 성공 기준 ' + cfg.passDays + '일을 넘었어요.';
    if (rs.elapsedRaw >= 30) return '30일 동안 ' + rs.done + '일을 채웠어요. 기록은 남았습니다.';
    if (rs.done === 0) return dayNo + '일째, 오늘이 시작이에요. 한 칸부터 채워봐요.';
    return dayNo + '일째, ' + rs.done + '일을 채웠어요. 이 속도면 ' + cfg.passDays + '일, 충분히 갈 수 있어요.';
  }

  function contractSection(rs) {
    var cfg = rs.cfg;
    var p = PRESETS[cfg.preset] || PRESETS.parent;
    var link = location.origin + location.pathname + '?room=' + App.room + '&role=' + (App.role === 'sponsor' ? 'challenger' : 'sponsor');
    return '<div class="fade-up">' +
      '<div class="paper">' +
        '<div class="paper-head"><div class="doc-title">30-DAY CONTRACT</div><div class="stamp2">작심<br>삼공일</div></div>' +
        '<h4>' + esc(cfg.goal) + '</h4>' +
        '<div class="parties">' +
          '<span>갑 · ' + esc(nameOf('sponsor')) + ' <span style="color:var(--ink-3)">(' + p.roles.sponsor + ')</span></span>' +
          '<span>을 · ' + esc(nameOf('challenger')) + ' <span style="color:var(--ink-3)">(' + p.roles.challenger + ')</span></span>' +
        '</div>' +
        '<div class="clause">' +
          '<div><em>1</em><span><b>기간</b> ' + fmtDot(rs.start) + ' — ' + fmtDot(rs.end) + ' (30일)</span></div>' +
          '<div><em>2</em><span><b>매일 인증</b> ' + (cfg.verify === 'photo' ? '사진 1장' : '체크 1번') + ', 하루 ' + won(cfg.perDay) + '원</span></div>' +
          '<div><em>3</em><span><b>성공 기준</b> 30일 중 ' + cfg.passDays + '일 이상</span></div>' +
          '<div><em>4</em><span><b>정산</b> 인증일수 × ' + won(cfg.perDay) + '원, ' + esc(nameOf('sponsor')) + ' → ' + esc(nameOf('challenger')) + '</span></div>' +
        '</div>' +
        '<div class="money-note">이 계약의 금액은 두 사람이 직접 주고받습니다. 작심삼공일은 금액을 보관하지 않고 기록과 계산만 합니다.</div>' +
        '<div class="signs">' +
          '<div class="s"><span>을 ' + esc(nameOf('challenger')) + '</span><div class="sigimg">' + (cfg.sig ? '<img src="' + cfg.sig + '" alt="서명">' : '') + '</div><i></i></div>' +
          '<div class="s"><span>갑 ' + esc(nameOf('sponsor')) + '</span><div class="sigimg"></div><i></i></div>' +
        '</div>' +
      '</div>' +
      '<div class="contract-actions">' +
        '<button class="cta" data-act="copy-invite">' + (App.role === 'sponsor' ? '내 화면 링크 복사' : esc(nameOf('sponsor')) + '에게 초대 링크 보내기') + '</button>' +
        '<button class="gbtn" data-act="switch-role">' + (App.role === 'sponsor' ? '인증하는 화면으로 보기' : '확인하는 화면으로 보기') + '</button>' +
        '<button class="gbtn" data-act="save-contract">계약서 카드 이미지 저장</button>' +
        '<button class="gbtn" data-act="new">새 계약 만들기</button>' +
      '</div>' +
      '<div class="link-box">' + esc(link) + '</div>' +
      '<p class="fineprint">이 링크를 받은 사람은 ' + (App.role === 'sponsor' ? '인증하는' : '확인하는') + ' 화면으로 들어옵니다</p>' +
    '</div>';
  }

  function tabbar() {
    var tabs = [['today', '☀️', '오늘'], ['settle', '🧾', '정산'], ['contract', '📄', '계약서']];
    return '<nav class="tabbar"><div class="inner">' + tabs.map(function (t) {
      return '<button class="' + (App.tab === t[0] ? 'on' : '') + '" data-act="tab" data-tab="' + t[0] + '">' +
        '<span class="tico">' + t[1] + '</span>' + t[2] + '</button>';
    }).join('') + '</div></nav>';
  }

  /* ---------------- 렌더 ---------------- */
  function render() {
    var y = window.scrollY || 0;
    var app = document.getElementById('app');
    if (!app) return;
    preserveSig();
    if (App.route === 'home') app.innerHTML = renderHome();
    else if (App.route === 'new') app.innerHTML = App.created ? renderCreated() : renderCreate();
    else app.innerHTML = renderRoom();
    window.scrollTo(0, y);

    if (App.route === 'new' && !App.created) { bindCreateInputs(); initSig(); }
    if (App.route === 'room' && App.tab === 'today') loadTodayPhoto();
    detectNudgeToast();
  }

  /* 다시 그리기 전에 서명을 캔버스에서 건져둔다 (칩 선택 시 서명이 날아가지 않게) */
  function preserveSig() {
    var c = document.getElementById('sig');
    if (!c || !App.sigDrawn) return;
    var t = trimSignature(c);
    if (t) App.sigData = t;
  }

  function loadTodayPhoto() {
    var rs = roomState();
    if (!rs || !rs.todayDay || !rs.todayDay.rec || !rs.todayDay.rec.check) return;
    if (!rs.todayDay.rec.check.hasPhoto) return;
    var box = document.getElementById('todayPhoto');
    if (!box) return;
    Photos.get(rs.todayDay.date).then(function (p) {
      if (!p) return;
      var el = document.getElementById('todayPhoto');
      if (!el) return;
      el.innerHTML = '<img src="' + p + '" alt="오늘 인증 사진">';
    });
  }

  function detectNudgeToast() {
    if (!App.st) return;
    var mine = App.st.nudges.filter(function (n) { return n.from !== App.role; });
    if (!mine.length) return;
    var last = mine[mine.length - 1];
    if (Date.now() - last.t > 5 * 60000) return;
    if (App.lastNudgeId === last.id) return;
    if (App.lastNudgeId === null) { App.lastNudgeId = last.id; return; }
    App.lastNudgeId = last.id;
    var who = last.from === 'sponsor' ? nameOf('sponsor') : nameOf('challenger');
    toast('🤙 ' + who + '님이 찔렀어요' + (last.note ? ' · ' + last.note : ''), true);
    try { navigator.vibrate && navigator.vibrate(30); } catch (e) {}
  }

  /* ---------------- 만들기 입력 바인딩 ---------------- */
  function bindCreateInputs() {
    var d = App.draft; if (!d) return;
    var g = document.getElementById('goalInput');
    if (g) {
      g.addEventListener('input', function () {
        d.goal = g.value.slice(0, 20);
        var c = document.getElementById('goalCount');
        if (c) c.textContent = d.goal.length + '/20';
      });
    }
    var ca = document.getElementById('customAmt');
    if (ca) {
      ca.addEventListener('input', function () {
        var v = parseInt(String(ca.value).replace(/[^0-9]/g, ''), 10);
        d.perDay = isNaN(v) ? 0 : clamp(v, 1000, 100000);
        var line = document.querySelector('.amount-line');
        if (line) line.innerHTML = '하루 <b>' + won(d.perDay) + '원</b> × 30일 = <b>' + won(d.perDay * 30) + '원</b>';
      });
    }
    var me = document.getElementById('nameChallenger');
    if (me) me.addEventListener('input', function () { d.names.challenger = me.value.slice(0, 8); });
    var you = document.getElementById('nameSponsor');
    if (you) you.addEventListener('input', function () { d.names.sponsor = you.value.slice(0, 8); });
  }

  /* ---------------- 서명 ---------------- */
  function initSig() {
    var c = document.getElementById('sig');
    if (!c || c.dataset.ready) return;
    c.dataset.ready = '1';
    var rect = c.getBoundingClientRect();
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var W = Math.max(260, Math.round(rect.width)), H = Math.max(140, Math.round(rect.height));
    c.width = W * dpr; c.height = H * dpr;
    var ctx = c.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.lineWidth = 2.6; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#241B14';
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
        ctx.drawImage(img, 12, (H - dh) / 2, dw, dh);
        App.sigDrawn = true;
        var b2 = document.getElementById('signBox');
        if (b2) b2.classList.add('has-ink');
      };
      img.src = App.sigData;
    }
  }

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
      var outW = 360, outH = Math.round(ch * (outW / cw));
      var out = document.createElement('canvas');
      out.width = outW; out.height = outH;
      var o = out.getContext('2d');
      o.fillStyle = '#fff'; o.fillRect(0, 0, outW, outH);
      o.drawImage(canvas, minX, minY, cw, ch, 0, 0, outW, outH);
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
      names: { challenger: (d.names.challenger || '').trim() || PRESETS[d.preset].defNames.challenger,
               sponsor: (d.names.sponsor || '').trim() || PRESETS[d.preset].defNames.sponsor },
      start: App.todayKey, createdAt: Date.now(), sig: sig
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
    App.step = 2;
    render();
    window.scrollTo(0, 0);
    toast('계약서가 만들어졌어요', true);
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
    App.sheet = null;
    App.daySheet = null;
  }

  function checkSheet() {
    var rs = roomState(); if (!rs) return;
    var cfg = rs.cfg;
    var needPhoto = cfg.verify === 'photo';
    openSheet(
      '<div class="sheet-head"><h3>오늘의 인증</h3><button class="x" data-act="close">✕</button></div>' +
      '<p class="slead">' + (needPhoto ? '사진 한 장을 남기면 ' + won(cfg.perDay) + '원이 쌓여요.' : '누르면 바로 ' + won(cfg.perDay) + '원이 쌓여요.') + '</p>' +
      '<label class="photo-drop" id="photoDrop">' +
        '<input type="file" accept="image/*" id="photoInput">' +
        '<div class="pd-empty" id="pdEmpty"><span class="cam">📷</span><b>' + (needPhoto ? '사진 찍기 · 고르기' : '사진은 선택이에요') + '</b>' +
        '<span>' + (needPhoto ? '오늘의 순간을 한 장' : '남기고 싶으면 한 장') + '</span></div>' +
      '</label>' +
      '<input class="memo-input" id="memoInput" maxlength="24" placeholder="한 줄 메모 (선택) · 예: 기본 스텝 30분">' +
      '<button class="cta" id="submitCheck" data-act="submit-check">' + won(cfg.perDay) + '원 채우기</button>' +
      '<p class="fineprint">사진은 480px로 줄여 저장되고, 계약한 두 사람만 볼 수 있어요</p>'
    );
    App.pendingPhoto = null;
    wirePhotoInput();
  }

  /* 사진 선택 → 480px JPEG로 줄여 미리보기 */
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
    var status = d.rec && d.rec.check ? 'done' : d.rec && d.rec.skip ? 'skip' : d.status;
    var html = '<div class="sheet-head"><h3>' + d.i + '일차 · ' + fmtMDDOW(d.date) + '</h3><button class="x" data-act="close">✕</button></div>';
    if (status === 'done') {
      var hasPh = !!d.rec.check.hasPhoto;
      html += (hasPh
          ? '<div class="done-photo" id="dayPhoto"><span class="noimg">📷</span></div>'
          : '<div class="check-band"><span class="cb-ico">✓</span><div><b>' + (cfg.verify === 'check' ? '체크로 인증했어요' : '사진 없이 인증했어요') + '</b><span>' + (cfg.verify === 'check' ? '체크 1번 · 5초' : '메모만 남긴 날') + '</span></div></div>') +
        '<p class="done-memo ' + (d.rec.check.memo ? '' : 'empty') + '">' + (d.rec.check.memo ? '“' + esc(d.rec.check.memo) + '”' : '한 줄 메모가 없어요') + '</p>' +
        '<div class="done-foot"><span class="plus">+' + won(cfg.perDay) + '원</span><span class="day">' + (hasPh ? '사진 인증' : '체크 인증') + '</span></div>' +
        (d.date === rs.today ? '<button class="gbtn" data-act="undo">이 기록 취소하기</button>' : '');
      openSheet(html);
      if (hasPh) {
        Photos.get(d.date).then(function (p) {
          var el = document.getElementById('dayPhoto');
          if (el && p) el.innerHTML = '<img src="' + p + '" alt="">';
          else if (el) el.innerHTML = '<span class="noimg" style="font-size:12px;color:var(--ink-3)">사진을 불러오지 못했어요</span>';
        });
      }
    } else if (status === 'skip') {
      html += '<p class="slead">이 날은 건너뛰기로 했어요. ' + (30 - cfg.passDays) + '일까지는 괜찮아요.</p>' +
        (d.date === rs.today ? '<button class="gbtn" data-act="undo">건너뛰기 취소</button>' : '');
      openSheet(html);
    } else if (status === 'today') {
      closeSheet();
      checkSheet();
    } else {
      html += '<p class="slead">' + (status === 'miss' ? '기록 없이 지나간 날이에요. 지나간 날은 채울 수 없어요.' : '아직 오지 않은 날이에요.') + '</p>' +
        '<button class="cta" data-act="close" style="margin-top:16px">알겠어요</button>';
      openSheet(html);
    }
  }

  function paySheet(method) {
    var rs = roomState(); if (!rs) return;
    var cfg = rs.cfg;
    var amt = rs.saved;
    var sec = rs.days.filter(function (d) { return d.rec && d.rec.check; }).length;
    openSheet(
      '<div class="sheet-head"><h3>' + (method === 'toss' ? '토스로 정산' : '카카오페이로 정산') + '</h3><button class="x" data-act="close">✕</button></div>' +
      '<p class="slead">' + esc(nameOf('sponsor')) + ' → ' + esc(nameOf('challenger')) + ' · ' + sec + '일 인증</p>' +
      '<div class="settle-top" style="box-shadow:none;background:#fff;margin-top:14px">' +
        '<p class="kicker">보낼 금액</p><p class="settle-amount">' + won(amt) + '<small>원</small></p>' +
        '<p class="settle-sub">' + won(cfg.perDay) + '원 × ' + sec + '일</p></div>' +
      '<p class="slead" style="margin-top:14px">금액을 복사한 뒤 토스·카카오페이 앱에서 보내주세요. 작심삼공일은 송금을 대신하지 않아요.</p>' +
      '<button class="gbtn coral" data-act="copy-amount" data-amt="' + amt + '">금액 복사 · ' + won(amt) + '원</button>' +
      '<button class="paybtn toss" data-act="open-app" data-scheme="supertoss://send?amount=' + amt + '">토스 앱 열기</button>' +
      '<button class="paybtn kakao" data-act="open-app" data-scheme="kakaopay://">카카오페이 앱 열기</button>' +
      '<p class="fineprint">정산은 두 분이 직접 하는 거예요 · 앱은 계산만</p>'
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
        '<span class="ro-ico">✍️</span><div><b>' + esc(nameOf('challenger')) + ' · 인증하는 사람</b><span>' + p.roles.challenger + ' · 을</span></div>' +
        '<span class="ro-check">' + (App.role === 'challenger' ? '✓' : '') + '</span></button>' +
      '<button class="role-opt ' + (App.role === 'sponsor' ? 'on' : '') + '" data-act="set-role" data-role="sponsor">' +
        '<span class="ro-ico">👀</span><div><b>' + esc(nameOf('sponsor')) + ' · 확인하는 사람</b><span>' + p.roles.sponsor + ' · 갑</span></div>' +
        '<span class="ro-check">' + (App.role === 'sponsor' ? '✓' : '') + '</span></button>' +
      '<button class="gbtn" style="margin-top:14px" data-act="copy-invite">' + (App.role === 'sponsor' ? '내 화면 링크 복사' : '상대 초대 링크 복사') + '</button>' +
      '<p class="fineprint">링크로 들어오면 그 사람의 역할 화면이 열립니다</p>'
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
    var link = location.origin + location.pathname + '?room=' + roomId + '&role=' + role;
    var who = role === 'sponsor' ? nameOf2(cfg, 'sponsor') : nameOf2(cfg, 'challenger');
    var target = role === 'sponsor' ? nameOf2(cfg, 'challenger') : nameOf2(cfg, 'sponsor');
    var msg = who + '님, 30일 계약서를 보냅니다.\n\n「' + cfg.goal + '」\n' +
      '30일 중 ' + cfg.passDays + '일 인증하면, 하루 ' + won(cfg.perDay) + '원씩 정산해요.\n\n' +
      '아래 링크에서 ' + (role === 'sponsor' ? '확인하는' : '인증하는') + ' 화면으로 들어와 주세요.\n' + link;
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
    else { openSheet('<div class="sheet-head"><h3>초대 링크</h3><button class="x" data-act="close">✕</button></div><div class="invite-msg">' + esc(msg) + '</div>'); }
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

  async function makeCertificate() {
    var rs = roomState(); if (!rs) return;
    var cfg = rs.cfg;
    toast('증명서를 만드는 중…');
    try { await document.fonts.ready; } catch (e) {}
    var W = 1080, H = 1920;
    var c = document.createElement('canvas'); c.width = W; c.height = H;
    var x = c.getContext('2d');

    var bg = x.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, '#FFFDF8'); bg.addColorStop(0.5, '#FFF6EA'); bg.addColorStop(1, '#FFECDB');
    x.fillStyle = bg; x.fillRect(0, 0, W, H);

    var glow = x.createRadialGradient(880, 90, 10, 880, 90, 480);
    glow.addColorStop(0, 'rgba(255,150,105,0.45)'); glow.addColorStop(1, 'rgba(255,150,105,0)');
    x.fillStyle = glow; x.fillRect(400, 0, 680, 620);

    spaced(x, '작심삼공일', W / 2, 128, 9, '800 30px ' + FONT, '#B39A85');
    x.strokeStyle = 'rgba(36,27,20,0.12)'; x.lineWidth = 2;
    x.beginPath(); x.moveTo(200, 168); x.lineTo(W - 200, 168); x.stroke();

    spaced(x, '30일 계약 증명서', W / 2, 238, 5, '700 26px ' + FONT, '#8B7462');

    /* 목표 */
    x.textAlign = 'center'; x.fillStyle = '#241B14'; x.font = '900 66px ' + FONT;
    var lines = wrapLines(x, cfg.goal, 860);
    var ty = 340;
    if (lines.length > 2) x.font = '900 54px ' + FONT;
    for (var i = 0; i < lines.length; i++) { x.fillText(lines[i], W / 2, ty + i * 82); }
    ty += (lines.length - 1) * 82;

    x.fillStyle = '#A08C7A'; x.font = '700 27px ' + FONT;
    x.fillText(fmtDot(rs.start) + '  —  ' + fmtDot(rs.end) + '  ·  ' + Math.min(30, rs.elapsed + 1) + '일째', W / 2, ty + 78);

    /* 30칸 — 앱과 같은 6열 × 5줄 */
    var cols = 6, cw = 126, gap = 14;
    var gx = (W - (cols * cw + (cols - 1) * gap)) / 2;
    var gy = ty + 138;
    for (var k = 0; k < 30; k++) {
      var d = rs.days[k];
      var col = k % cols, row = Math.floor(k / cols);
      var X = gx + col * (cw + gap), Y = gy + row * (cw + gap);
      var isDone = d.rec && d.rec.check;
      var isToday = d.date === rs.today;
      if (isDone) {
        var g2 = x.createLinearGradient(X, Y, X + cw, Y + cw);
        g2.addColorStop(0, '#2FD09A'); g2.addColorStop(1, '#0F9E6B');
        x.fillStyle = g2;
      } else if (d.rec && d.rec.skip) {
        x.fillStyle = '#E6D8C8';
      } else if (isToday) {
        x.fillStyle = '#FFFFFF';
      } else {
        x.fillStyle = 'rgba(36,27,20,0.055)';
      }
      roundRect(x, X, Y, cw, cw, 26); x.fill();
      if (isToday && !isDone) {
        x.strokeStyle = '#FF5A38'; x.lineWidth = 4;
        roundRect(x, X + 2, Y + 2, cw - 4, cw - 4, 24); x.stroke();
      }
      x.fillStyle = isDone ? '#FFFFFF' : '#B9A795';
      x.font = '800 26px ' + FONT; x.textAlign = 'center';
      x.fillText(String(d.i), X + cw / 2, Y + cw / 2 + 9);
      if (d.rec && d.rec.skip) {
        x.fillStyle = 'rgba(120,100,80,0.45)';
        roundRect(x, X + cw / 2 - 14, Y + cw - 28, 28, 4, 2); x.fill();
      }
    }
    var gyEnd = gy + 5 * (cw + gap) - gap;

    /* 통계 */
    var stats = [
      [rs.done + '일', '인증한 날'],
      [won(rs.saved) + '원', '정산 예정'],
      [cfg.passDays + '일', '성공 기준']
    ];
    var sy = gyEnd + 130;
    x.strokeStyle = 'rgba(36,27,20,0.10)'; x.lineWidth = 2;
    x.beginPath(); x.moveTo(180, sy - 62); x.lineTo(W - 180, sy - 62); x.stroke();
    stats.forEach(function (s, idx) {
      var cx = [W * 0.22, W * 0.5, W * 0.78][idx];
      x.textAlign = 'center'; x.fillStyle = '#241B14'; x.font = '900 44px ' + FONT;
      x.fillText(s[0], cx, sy);
      x.fillStyle = '#A08C7A'; x.font = '700 22px ' + FONT;
      x.fillText(s[1], cx, sy + 36);
    });

    /* 한 줄 요약 */
    x.fillStyle = '#6E5F52'; x.font = '700 26px ' + FONT; x.textAlign = 'center';
    var sl = wrapLines(x, summaryLine(rs), 800);
    sl.slice(0, 2).forEach(function (line, idx) { x.fillText(line, W / 2, sy + 118 + idx * 38); });

    /* 가장 최근 한 줄 기록 — 빈 아래쪽을 이 기록으로 채운다 */
    var lastMemo = null;
    for (var q = rs.days.length - 1; q >= 0; q--) {
      var dd = rs.days[q];
      if (dd.rec && dd.rec.check && dd.rec.check.memo) { lastMemo = dd; break; }
    }
    if (lastMemo) {
      var qy = sy + 190;
      x.fillStyle = 'rgba(255,255,255,0.78)';
      roundRect(x, 170, qy, W - 340, 92, 24); x.fill();
      x.fillStyle = 'rgba(255,90,56,0.8)';
      roundRect(x, 170, qy + 22, 5, 48, 3); x.fill();
      x.fillStyle = '#5C4B3E'; x.font = '700 27px ' + FONT; x.textAlign = 'left';
      x.fillText(clipText(x, '“' + lastMemo.rec.check.memo + '”', 620), 200, qy + 55);
      x.fillStyle = '#B39A85'; x.font = '800 20px ' + FONT; x.textAlign = 'right';
      x.fillText(lastMemo.i + '일차 기록', W - 200, qy + 55);
    }

    /* 서명 */
    x.textAlign = 'left'; x.fillStyle = '#8B7462'; x.font = '800 24px ' + FONT;
    x.fillText('을  ' + nameOf2(cfg, 'challenger'), 170, H - 214);
    x.fillText('갑  ' + nameOf2(cfg, 'sponsor'), 560, H - 214);
    x.strokeStyle = 'rgba(36,27,20,0.18)'; x.lineWidth = 2;
    x.beginPath(); x.moveTo(170, H - 188); x.lineTo(470, H - 188); x.stroke();
    x.beginPath(); x.moveTo(560, H - 188); x.lineTo(860, H - 188); x.stroke();

    /* 도장 */
    var sealed = rs.done >= cfg.passDays;
    x.save();
    x.translate(W - 178, H - 236); x.rotate(-0.12);
    x.strokeStyle = sealed ? 'rgba(15,158,107,0.75)' : 'rgba(255,90,56,0.55)';
    x.lineWidth = 5; x.beginPath(); x.arc(0, 0, 62, 0, Math.PI * 2); x.stroke();
    x.fillStyle = sealed ? 'rgba(15,158,107,0.85)' : 'rgba(255,90,56,0.7)';
    x.font = '900 26px ' + FONT; x.textAlign = 'center';
    x.fillText(sealed ? '완주' : '진행 중', 0, -2);
    x.font = '700 16px ' + FONT;
    x.fillText(sealed ? '30 DAYS' : 'IN PROGRESS', 0, 26);
    x.restore();

    x.fillStyle = '#B7A491'; x.font = '700 20px ' + FONT; x.textAlign = 'center';
    x.fillText('jaksim301  ·  작심삼일을 열 번 이으면 한 달', W / 2, H - 92);

    downloadCanvas(c, '작심삼공일_증명서_' + cfg.goal.replace(/[^\w가-힣]/g, '') + '.png');
  }

  async function makeContractCard() {
    var cfg = App.route === 'new' && App.created ? App.created.cfg : (roomState() && roomState().cfg);
    if (!cfg) return;
    toast('계약서 카드를 그리는 중…');
    try { await document.fonts.ready; } catch (e) {}
    var W = 1080, H = 1350;
    var c = document.createElement('canvas'); c.width = W; c.height = H;
    var x = c.getContext('2d');
    var bg = x.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, '#FFFDF8'); bg.addColorStop(1, '#FFEFDF');
    x.fillStyle = bg; x.fillRect(0, 0, W, H);
    x.fillStyle = '#FFFFFF';
    roundRect(x, 80, 80, W - 160, H - 160, 44); x.fill();

    x.textAlign = 'left'; x.fillStyle = '#B39A85'; x.font = '800 22px ' + FONT;
    x.fillText('30-DAY CONTRACT', 140, 170);
    spaced(x, '작심삼공일', 860, 170, 8, '800 22px ' + FONT, '#C9B6A4');

    x.fillStyle = '#241B14'; x.font = '900 54px ' + FONT;
    var lines = wrapLines(x, cfg.goal, 800);
    lines.slice(0, 3).forEach(function (l, i) { x.fillText(l, 140, 260 + i * 66); });
    var baseY = 260 + (Math.min(3, lines.length) - 1) * 66;

    var y = baseY + 84;
    x.fillStyle = '#6E5F52'; x.font = '700 26px ' + FONT;
    x.fillText('갑 · ' + nameOf2(cfg, 'sponsor'), 140, y);
    x.fillText('을 · ' + nameOf2(cfg, 'challenger'), 560, y);

    x.strokeStyle = 'rgba(36,27,20,0.10)'; x.lineWidth = 2;
    x.beginPath(); x.moveTo(140, y + 40); x.lineTo(W - 140, y + 40); x.stroke();

    var rows = [
      ['1', '기간', fmtDot(cfg.start) + ' — ' + fmtDot(addDays(cfg.start, 29)) + ' (30일)'],
      ['2', '매일 인증', (cfg.verify === 'photo' ? '사진 1장' : '체크 1번') + ' · 하루 ' + won(cfg.perDay) + '원'],
      ['3', '성공 기준', '30일 중 ' + cfg.passDays + '일 이상'],
      ['4', '정산', '인증일수 × ' + won(cfg.perDay) + '원 · 갑 → 을']
    ];
    var ry = y + 110;
    rows.forEach(function (r) {
      x.fillStyle = '#FF5A38'; x.font = '900 24px ' + FONT; x.textAlign = 'left';
      x.fillText(r[0], 140, ry);
      x.fillStyle = '#A08C7A'; x.font = '800 24px ' + FONT;
      x.fillText(r[1], 185, ry);
      x.fillStyle = '#241B14'; x.font = '700 25px ' + FONT;
      x.fillText(r[2], 360, ry);
      ry += 56;
    });

    x.fillStyle = '#FFF4E9';
    roundRect(x, 140, ry + 6, W - 280, 96, 20); x.fill();
    x.fillStyle = '#96603E'; x.font = '700 21px ' + FONT;
    wrapLines(x, '이 계약의 금액은 두 사람이 직접 주고받습니다. 작심삼공일은 금액을 보관하지 않습니다.', W - 330)
      .forEach(function (l, i) { x.fillText(l, 168, ry + 44 + i * 30); });

    var sy = H - 280;
    x.fillStyle = '#8B7462'; x.font = '800 22px ' + FONT;
    x.fillText('을  ' + nameOf2(cfg, 'challenger'), 140, sy);
    x.fillText('갑  ' + nameOf2(cfg, 'sponsor'), 580, sy);

    if (cfg.sig) {
      try {
        var img = await new Promise(function (res, rej) { var im = new Image(); im.onload = function () { res(im); }; im.onerror = rej; im.src = cfg.sig; });
        var iw = 250, ih = img.height * (iw / img.width);
        x.drawImage(img, 140, sy + 12, iw, Math.min(80, ih));
      } catch (e) {}
    }
    x.strokeStyle = 'rgba(36,27,20,0.2)'; x.lineWidth = 2;
    x.beginPath(); x.moveTo(140, sy + 96); x.lineTo(430, sy + 96); x.stroke();
    x.beginPath(); x.moveTo(580, sy + 96); x.lineTo(870, sy + 96); x.stroke();

    x.fillStyle = '#B7A491'; x.font = '700 20px ' + FONT; x.textAlign = 'center';
    x.fillText('작심삼공일 · 30일 계약 로그', W / 2, H - 118);

    downloadCanvas(c, '작심삼공일_계약서_' + cfg.goal.replace(/[^\w가-힣]/g, '') + '.png');
  }

  /* ---------------- 액션 ---------------- */
  async function act(name, el) {
    var d = el ? el.dataset : {};
    switch (name) {
      case 'home': location.href = location.pathname; break;
      case 'new':
        location.href = location.pathname + '?new=1';
        break;
      case 'demo':
        location.href = location.pathname + '?room=demo301&role=challenger';
        break;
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
        window.scrollTo(0, 0);
        break;
      }
      case 'prev':
        location.href = location.pathname;
        break;
      case 'next': {
        var g0 = document.getElementById('goalInput');
        if (g0) { g0.scrollIntoView({ behavior: 'smooth', block: 'center' }); g0.focus(); }
        break;
      }
      case 'amount':
        if (d.amt === 'custom') { App.draft.custom = true; if (!App.draft.perDay) App.draft.perDay = 30000; }
        else { App.draft.custom = false; App.draft.perDay = Number(d.amt); }
        render();
        if (App.draft.custom) { var ci = document.getElementById('customAmt'); if (ci) { ci.focus(); ci.select(); } }
        break;
      case 'verify':
        App.draft.verify = d.verify; render();
        break;
      case 'pass':
        App.draft.passDays = Number(d.pass); render();
        break;
      case 'example': {
        var ex = el.getAttribute('data-ex');
        App.draft.goal = ex; render();
        break;
      }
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
        if (App.created) location.href = location.pathname + '?room=' + App.created.id + '&role=challenger';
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
        try { history.replaceState(null, '', location.pathname + '?room=' + App.room + '&role=' + App.role); } catch (e) {}
        closeSheet(); render(); window.scrollTo(0, 0);
        break;
      }
      case 'switch-role': {
        App.role = App.role === 'sponsor' ? 'challenger' : 'sponsor';
        try { history.replaceState(null, '', location.pathname + '?room=' + App.room + '&role=' + App.role); } catch (e) {}
        render(); window.scrollTo(0, 0);
        break;
      }
      case 'switch-to-challenger':
        App.role = 'challenger';
        try { history.replaceState(null, '', location.pathname + '?room=' + App.room + '&role=challenger'); } catch (e) {}
        render(); window.scrollTo(0, 0);
        break;
      case 'pick-photo': break;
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
    var used = rs.skipped;
    var allowance = 30 - rs.cfg.passDays;
    if (used >= allowance) {
      toast('건너뛸 수 있는 ' + allowance + '일을 다 썼어요');
      return;
    }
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
    var note = App.role === 'sponsor' ? '오늘도 화이팅!' : '같이 가자!';
    Sync.send({ k: 'nudge', from: App.role, note: note });
    toast('🤙 찌르기를 보냈어요', true);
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
    // 시트 바깥(스크림) 누르면 닫기
    if (e.target && e.target.id === 'sheet') closeSheet();
  });

  document.addEventListener('change', function (e) {
    if (e.target && e.target.id === 'photoInput') {
      // change는 checkSheet 안에서 직접 처리
    }
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeSheet();
  });

  /* ---------------- 시작 ---------------- */
  function boot() {
    var q = new URLSearchParams(location.search);
    if (q.get('room')) {
      App.route = 'room';
      App.room = q.get('room');
      App.role = q.get('role') === 'sponsor' ? 'sponsor' : 'challenger';
      Sync.open(App.room);
    } else if (q.get('new') !== null) {
      App.route = 'new';
      App.draft = newDraft('parent');
      render();
    } else {
      App.route = 'home';
      render();
    }

    // 날짜가 넘어가면 다시 그리기 (자정)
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

  /* 디버그용(검증 스크립트에서 사용) */
  window.__jaksim = { App: App, Sync: Sync, derive: derive, roomState: roomState, PRESETS: PRESETS };
})();
