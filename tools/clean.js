/* 임시 QA 정리 스크립트 — 검증 중 만든 테스트 방의 ops를 비운다. 확인 후 삭제한다. */
(function () {
  var SUPA = 'https://dvguhohruxjlynysams.supabase.co';
  var KEY = 'sb_publishable_-jX_Oqp3PZ1ZOseT0dbODg_6iUHSsol';
  var GOALS = ['매일 책 20분 읽기', '영단어 20개 외우기', '방 정리 · 할 일 끝내기'];
  function out(s) {
    var el = document.getElementById('out');
    el.textContent += s + '\n';
  }
  var h = { apikey: KEY, Authorization: 'Bearer ' + KEY };
  fetch(SUPA + '/rest/v1/jaksim301_rooms?select=id,ops,updated_at&order=updated_at.desc&limit=80', { headers: h })
    .then(function (r) { if (!r.ok) throw new Error('get ' + r.status); return r.json(); })
    .then(function (rows) {
      out('rows: ' + rows.length);
      var mine = rows.filter(function (x) {
        if (x.id === 'demo301') return false;
        var cfg = (x.ops || []).filter(function (o) { return o.k === 'config'; })[0];
        var g = cfg && cfg.v && cfg.v.goal;
        return g && GOALS.indexOf(g) >= 0;
      });
      out('targets: ' + mine.map(function (x) { return x.id + '(' + (x.ops || []).length + ')'; }).join(', '));
      return mine.reduce(function (p, x) {
        return p.then(function () {
          return fetch(SUPA + '/rest/v1/jaksim301_rooms?id=eq.' + x.id, {
            method: 'PATCH',
            headers: { apikey: KEY, Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
            body: JSON.stringify({ ops: [], updated_at: new Date().toISOString() })
          }).then(function (rr) { out('cleared ' + x.id + ' → ' + rr.status); });
        });
      }, Promise.resolve());
    })
    .then(function () {
      return fetch(SUPA + '/rest/v1/jaksim301_rooms?select=id,ops&id=eq.demo301', { headers: h })
        .then(function (r) { return r.json(); })
        .then(function (j) { out('demo301 ops: ' + ((j[0] && j[0].ops) || []).length); });
    })
    .catch(function (e) { out('ERR ' + e); })
    .then(function () { out('DONE'); document.title = 'done'; });
})();
