/* v3.9.4 P2 : /pair/ → 앱 '둘의 30일 내기'(?pair=1). 붙어 온 쿼리(ref 등)와 해시는 그대로 넘긴다.
   (OG 미리보기는 이 파일이 아니라 index.html 머리말에서 정해진다 — 쿼리스트링으로는 OG 를 바꿀 수 없다) */
(function () {
  var q = (location.search || '').replace(/^\?/, '');
  var to = '../?pair=1' + (q ? '&' + q : '') + (location.hash || '');
  try { location.replace(to); } catch (e) { location.href = to; }
})();
