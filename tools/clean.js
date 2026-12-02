/* 임시 QA 정리 스크립트 v2 — 요청 모양별 동작 확인 후 테스트 방 정리 */
(function () {
  var SUPA = 'https://dvguhohruxjlynysams.supabase.co';
  var KEY = 'sb_publishable_-jX_Oqp3PZ1ZOseT0dbODg_6iUHSsol';
  var H = { apikey: KEY, Authorization: 'Bearer ' + KEY };
  var GOALS = ['매일 책 20분 읽기', '영단어 20개 외우기', '방 정리 · 할 일 끝내기'];
  var el = document.getElementById('out');
  function out(s) { el.textContent += s + '\n'; }

  async function probe(name, url, opts) {
    try {
      var r = await fetch(url, opts || { headers: H });
      var t = await r.text();
      out(name + ' → ' + r.status + ' ' + t.slice(0, 120).replace(/\n/g, ' '));
      return { ok: r.ok, status: r.status, text: t };
    } catch (e) { out(name + ' → ERR ' + e); return null; }
  }

  (async function () {
    await probe('simple demo', SUPA + '/rest/v1/jaksim301_rooms?select=ops&id=eq.demo301');
    await probe('simple demo nostore', SUPA + '/rest/v1/jaksim301_rooms?select=ops&id=eq.demo301', { headers: H, cache: 'no-store' });
    await probe('list 3', SUPA + '/rest/v1/jaksim301_rooms?select=id&limit=3');
    await probe('list order', SUPA + '/rest/v1/jaksim301_rooms?select=id,ops&order=updated_at.desc&limit=5');
    var list = await probe('list all', SUPA + '/rest/v1/jaksim301_rooms?select=id,ops');
    if (!list || !list.ok) { out('STOP'); document.title = 'done'; return; }
    var rows = JSON.parse(list.text);
    var mine = rows.filter(function (x) {
      if (x.id === 'demo301') return false;
      var cfg = (x.ops || []).filter(function (o) { return o.k === 'config'; })[0];
      var g = cfg && cfg.v && cfg.v.goal;
      return g && GOALS.indexOf(g) >= 0;
    });
    out('targets: ' + mine.map(function (x) { return x.id + '(' + (x.ops || []).length + ')'; }).join(', '));
    for (var i = 0; i < mine.length; i++) {
      var x = mine[i];
      try {
        var rr = await fetch(SUPA + '/rest/v1/jaksim301_rooms?id=eq.' + x.id, {
          method: 'PATCH',
          headers: { apikey: KEY, Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
          body: JSON.stringify({ ops: [] })
        });
        out('cleared ' + x.id + ' → ' + rr.status);
      } catch (e) { out('clear ' + x.id + ' → ERR ' + e); }
    }
    await probe('verify demo', SUPA + '/rest/v1/jaksim301_rooms?select=ops&id=eq.demo301');
    out('DONE');
    document.title = 'done';
  })();
})();
