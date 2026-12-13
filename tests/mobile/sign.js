/* v3.9a~ : 각자 첫 기록(아이 첫 인증 · 부모 첫 확인 도장) 전에 1화면 서명 시트가 뜬다.
   서명 시트가 보이면 동의 체크 → 캔버스에 PointerEvent로 획 → [서명하고 …] 를 누른다.
   Playwright(page.evaluate)와 WebKit(WebDriver s.js) 둘 다 쓰도록 순수 브라우저 JS 문자열로 둔다.
   앱에는 시험용 뒷문을 넣지 않는다 — 사람이 하는 순서 그대로. */
const SIGN_JS = `
  var save = document.querySelector('[data-act="first-sign-save"]');
  if (!save) return false;
  var ag = document.querySelector('[data-act="first-sign-agree"]');
  if (ag && ag.getAttribute('aria-checked') !== 'true') ag.click();
  var c = document.getElementById('sig2');
  if (c) {
    var r = c.getBoundingClientRect();
    var ev = function (t, x, y) { c.dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: r.left + x, clientY: r.top + y })); };
    ev('pointerdown', 20, 30);
    for (var i = 1; i <= 12; i++) ev('pointermove', 20 + i * 15, 30 + Math.round(Math.sin(i / 2) * 20));
    ev('pointerup', 200, 30);
  }
  save.click();
  return true;
`;
/* Playwright 페이지: 서명 시트가 떴으면 서명하고 true */
async function signIfAsked(p, wait = 1200) {
  const did = await p.evaluate(new Function(SIGN_JS)).catch(() => false);
  if (did) await new Promise(r => setTimeout(r, wait));
  return did;
}
/* 첫 인증 뒤 뜨는 알림 안내 시트 등은 닫는다 */
async function closeSheet(p) {
  await p.evaluate(() => { const x = document.querySelector('#sheet:not([hidden]) [data-act="close"]'); if (x) x.click(); }).catch(() => {});
}
module.exports = { SIGN_JS, signIfAsked, closeSheet };
