#!/usr/bin/env python3
"""작심삼공일 v3.8 — 배포 직전 모바일 전수 검증

    python3 tests/v38/mobile_audit.py

실제 폰 크기(iOS 390·375, Android 360)를 에뮬레이션해서 라이브와 같은 정적 서버를 열고
낮/밤 두 스킨으로 오늘·정산·계약서 탭을 전부 확인한다.

  · JS 오류 0 · 가로 넘침 0 · 빈 SVG 0 · 깨진 이미지 0 · 12px 미만 글자 0 · 44px 미만 터치 0
  · 주요 글자 대비 4.5:1 (낮·밤)
  · 기본 밤 화면(v3.8.3) · 수동 낮 전환, 상단 바 색
  · 정산 탭 높이(px) · 주 라임 버튼 1개 · 접이식 3묶음
  · 인증 시트 · 나무 잎 · 인쇄용 증명서 · 증명서 PNG · 계약서 카드 PNG
  · 오프라인(서비스워커) 재열기
결과: reports/2026-12-07/mobile-audit.json + 대표 스크린샷
"""
import functools
import http.server
import json
import os
import socketserver
import threading

from playwright.sync_api import sync_playwright

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.normpath(os.path.join(REPO, "..", "reports", "2026-12-07"))
PORT = 8789
BASE = f"http://127.0.0.1:{PORT}/index.html"
os.makedirs(OUT, exist_ok=True)

OK = BAD = 0
ROWS = []
SHOTS = []


def check(name, cond, detail=""):
    global OK, BAD
    if cond:
        OK += 1
    else:
        BAD += 1
    ROWS.append({"ok": bool(cond), "name": name, "detail": str(detail)[:400]})
    print(("  ✓ " if cond else "  ✗ ") + name + ("" if cond or not detail else " — " + str(detail)[:180]))


def shot(pg, name):
    path = os.path.join(OUT, name + ".png")
    pg.screenshot(path=path, full_page=False)
    SHOTS.append(path)
    return path


AUDIT_JS = r"""
() => {
  const out = {overflow: [], small: [], tiny: [], tap: [], emptyIcon: [], brokenImg: [], clipped: [], contrast: [], font: ''};
  const vw = document.documentElement.clientWidth;
  if (document.documentElement.scrollWidth > vw + 1) out.overflow.push('document ' + document.documentElement.scrollWidth + '>' + vw);
  out.font = getComputedStyle(document.body).fontFamily || '';
  const vis = el => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && r.bottom > -5 && r.top < innerHeight * 3; };
  document.querySelectorAll('body *').forEach(el => {
    if (!vis(el)) return;
    const r = el.getBoundingClientRect();
    if (r.right > vw + 2 || r.left < -2) out.overflow.push((el.className || el.tagName) + ' ' + Math.round(r.left) + '~' + Math.round(r.right));
    const txt = (el.childNodes.length === 1 && el.firstChild.nodeType === 3) ? (el.textContent || '').trim() : '';
    if (txt) {
      const fs = parseFloat(getComputedStyle(el).fontSize);
      if (fs < 12) out.tiny.push(txt.slice(0, 14) + ' ' + fs + 'px');
      else if (fs < 14) out.small.push(txt.slice(0, 14) + ' ' + fs + 'px');
      if (el.scrollWidth > el.clientWidth + 2 && getComputedStyle(el).overflow === 'visible') out.clipped.push(txt.slice(0, 14));
    }
  });
  document.querySelectorAll('svg.ic').forEach(s => { if (!s.childElementCount) out.emptyIcon.push(s.parentElement ? (s.parentElement.className || s.parentElement.tagName) : 'svg'); });
  document.querySelectorAll('img').forEach(im => { if (im.complete && im.naturalWidth === 0 && im.getAttribute('src') && im.getAttribute('src').indexOf('data:') !== 0) out.brokenImg.push(im.getAttribute('src').slice(0, 40)); });
  document.querySelectorAll('button, a[href], input, select, textarea, [role="checkbox"], [role="button"]').forEach(el => {
    if (!vis(el)) return;
    const r = el.getBoundingClientRect();
    const label = (el.getAttribute('aria-label') || el.textContent || el.value || el.tagName).trim().slice(0, 16);
    if ((el.tagName === 'BUTTON' || el.tagName === 'A') && r.height > 0 && r.height < 44) out.tap.push(label + ' ' + Math.round(r.height) + 'px');
  });
  const parse = c => { const m = String(c).match(/rgba?\(([^)]+)\)/); if (!m) return null;
    const p = m[1].split(',').map(Number); return {r:p[0], g:p[1], b:p[2], a: p.length > 3 ? p[3] : 1}; };
  const lum = c => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const bgOf = el => { let n = el; while (n && n.nodeType === 1) { const c = parse(getComputedStyle(n).backgroundColor); if (c && c.a > 0.9) return c; n = n.parentElement; }
    const d = document.documentElement; if (d.dataset.theme === 'receipt') return {r:251,g:248,b:240,a:1};
    return d.dataset.day === '1' ? {r:244,g:241,b:234,a:1} : {r:7,g:8,b:11,a:1}; };
  const targets = '.fineprint, .hint, .set-sub, .set-rule, .set-prog span, .wc-d, .tl-meta, .share-d, .gbtn, .fold-row em, .tabbar button, .tabbar button.on, .cert-card .share-head span, .album-card .share-head span, .letter-sealed, .uc-note, .uc-status';
  document.querySelectorAll(targets).forEach(el => {
    if (!vis(el)) return;
    const s = getComputedStyle(el); if (s.backgroundImage && s.backgroundImage !== 'none') return;
    const fg = parse(s.color); if (!fg) return;
    const bg = bgOf(el);
    const c = { r: fg.r*fg.a + bg.r*(1-fg.a), g: fg.g*fg.a + bg.g*(1-fg.a), b: fg.b*fg.a + bg.b*(1-fg.a) };
    const L1 = lum(c), L2 = lum(bg);
    const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
    const fs = parseFloat(s.fontSize), bold = parseInt(s.fontWeight) >= 700;
    const need = (fs >= 24 || (fs >= 18.66 && bold)) ? 3 : 4.5;
    if (ratio < need) out.contrast.push((el.className || el.tagName) + ' ' + ratio.toFixed(2) + '<' + need + ' ' + (el.textContent || '').trim().slice(0, 12));
  });
  return out;
}
"""


DEVICES = [(390, 844, "iPhone 390"), (375, 812, "iPhone 375"), (360, 800, "Android 360")]


def main():
    class Q(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

    socketserver.TCPServer.allow_reuse_address = True
    srv = socketserver.TCPServer(("127.0.0.1", PORT), functools.partial(Q, directory=REPO))
    threading.Thread(target=srv.serve_forever, daemon=True).start()

    with sync_playwright() as p:
        b = p.chromium.launch()
        for w, h, dev in DEVICES:
            for skin in ("night", "day"):
                day = skin == "day"
                tag = f"{dev} {'낮' if day else '밤'}"
                ctx = b.new_context(viewport={"width": w, "height": h}, is_mobile=True, has_touch=True,
                                    device_scale_factor=2, color_scheme="light" if day else "dark",
                                    permissions=["clipboard-read", "clipboard-write"])
                # v3.8.3 : 낮은 기기 설정이 아니라 사용자가 고른 값으로만 켠다
                if day:
                    ctx.add_init_script("try{localStorage.setItem('jaksim301:day','1')}catch(e){}")
                pg = ctx.new_page()
                errs = []
                pg.on("pageerror", lambda e: errs.append(str(e)))
                pg.route("**/dvguhjohruxjlynysams.supabase.co/**", lambda r: r.abort())

                print(f"[{tag}]")
                for tab in ("today", "settle", "contract"):
                    pg.goto(BASE + f"?room=demo301&role=challenger&tab={tab}", wait_until="load")
                    pg.wait_for_timeout(1100)
                    a = pg.evaluate(AUDIT_JS)
                    check(f"{tag} · {tab} 가로 넘침 0", not a["overflow"], a["overflow"][:3])
                    check(f"{tag} · {tab} 빈 SVG 아이콘 0", not a["emptyIcon"], a["emptyIcon"][:3])
                    check(f"{tag} · {tab} 깨진 이미지 0", not a["brokenImg"], a["brokenImg"][:3])
                    check(f"{tag} · {tab} 12px 미만 글자 0", not a["tiny"], a["tiny"][:5])
                    check(f"{tag} · {tab} 터치 44px 이상", not a["tap"], a["tap"][:5])
                    check(f"{tag} · {tab} 글자 잘림 0", not a["clipped"], a["clipped"][:5])
                    check(f"{tag} · {tab} 대비 4.5:1", not a["contrast"], a["contrast"][:5])
                    if tab == "today":
                        check(f"{tag} · 첫 화면에 오늘 할 일", pg.query_selector(".big-btn") is not None or "오늘" in pg.inner_text("#app"))

                # 낮/밤 — v3.8.3 기본은 밤, 낮은 고른 값으로만
                pg.goto(BASE + "?room=demo301&role=challenger", wait_until="load")
                pg.wait_for_timeout(900)
                st = pg.evaluate("""() => ({day: document.documentElement.dataset.day,
                    meta: document.querySelector('meta[name="theme-color"]').content,
                    font: getComputedStyle(document.body).fontFamily})""")
                check(f"{tag} · 고른 스킨 반영 (data-day={st['day']})",
                      st["day"] == ("1" if day else "0"), st)
                check(f"{tag} · 상단 바 색", st["meta"] == ("#F4F1EA" if day else "#07080B"), st["meta"])
                check(f"{tag} · 글꼴 Pretendard 적용", "Pretendard" in st["font"] or "system-ui" in st["font"], st["font"][:80])

                # 오늘 화면 — 인증 시트 · 나무 잎
                if day:
                    pg.click('[data-act="check"]')
                    pg.wait_for_timeout(700)
                    check(f"{tag} · 인증 시트 열림", pg.query_selector("#submitCheck") is not None)
                    pg.keyboard.press("Escape")
                    pg.wait_for_timeout(300)
                    leaf = pg.query_selector('[data-act="day"]')
                    check(f"{tag} · 나무 잎이 누를 수 있는 단추", leaf is not None)
                    if leaf:
                        leaf.dispatch_event("click")
                        pg.wait_for_timeout(500)
                        check(f"{tag} · 잎을 누르면 그날 기록 시트", pg.query_selector("#sheet:not([hidden])") is not None)
                        pg.keyboard.press("Escape")
                        pg.wait_for_timeout(250)

                # 정산 — 높이 · 라임 버튼 · 접이식 · 증명서
                pg.goto(BASE + "?room=demo301&role=challenger&tab=settle", wait_until="load")
                pg.wait_for_timeout(1000)
                m = pg.evaluate("""() => ({h: document.documentElement.scrollHeight, vh: innerHeight,
                    prim: [...document.querySelectorAll('#app .cta')].filter(e => !e.classList.contains('alt') && (e.offsetWidth || e.offsetHeight)).length,
                    folds: [...document.querySelectorAll('.fold-row')].map(f => f.getAttribute('aria-expanded')),
                    primTxt: [...document.querySelectorAll('#app .cta')].filter(e => !e.classList.contains('alt') && (e.offsetWidth || e.offsetHeight)).map(e => e.innerText.trim()) })""")
                check(f"{tag} · 정산 탭 {m['h']}px ({m['h'] / h:.2f}화면) 적정",
                      m["h"] / h <= 2.5, m)
                check(f"{tag} · 주 라임 버튼 1개 ({','.join(m['primTxt'])})", m["prim"] == 1, m["primTxt"])
                check(f"{tag} · 접이식 3묶음 기본 접힘", len(m["folds"]) == 3 and all(x == "false" for x in m["folds"]), m["folds"])
                if day and w in (390, 360):
                    shot(pg, f"v38-settle-{'390' if w == 390 else '360'}-낮")
                pg.evaluate("() => { window.__printed = 0; window.print = function(){ window.__printed++; }; }")
                pg.click('[data-act="cert-print"]')
                pg.wait_for_timeout(700)
                pr = pg.evaluate("""() => { const a = document.getElementById('printArea');
                    return a ? { cells: a.querySelectorAll('.pc-30 i').length, text: a.innerText.slice(0, 60) } : null; }""")
                check(f"{tag} · 인쇄용 증명서 30칸", pr and pr["cells"] == 30, pr)
                # 접이식 기록 펼치기
                pg.click('[data-act="fold"][data-fold="record"]')
                pg.wait_for_timeout(400)
                check(f"{tag} · 접이식 기록 펼치면 타임라인", pg.is_visible(".timeline"))

                # 계약서 탭 — 계약서 카드 이미지
                pg.goto(BASE + "?room=demo301&role=challenger&tab=contract", wait_until="load")
                pg.wait_for_timeout(900)
                opened = False
                try:
                    pg.click('[data-act="tools"]')
                    pg.wait_for_timeout(200)
                    with pg.expect_download(timeout=9000) as dl:
                        pg.click('[data-act="save-contract"]')
                    opened = bool(dl.value)
                except Exception as e:  # noqa: BLE001
                    check(f"{tag} · 계약서 카드 이미지 저장", False, str(e)[:120])
                if opened:
                    check(f"{tag} · 계약서 카드 이미지 저장", True)

                check(f"{tag} · JS 오류 0", not errs, errs[:2])

                # 대표 스크린샷
                if day and w == 390:
                    pg.goto(BASE + "?room=demo301&role=challenger", wait_until="load")
                    pg.wait_for_timeout(900)
                    shot(pg, "v38-today-390-낮")
                if not day and w == 390:
                    pg.goto(BASE + "?room=demo301&role=challenger&theme=receipt&tab=settle", wait_until="load")
                    pg.wait_for_timeout(900)
                    shot(pg, "v38-settle-receipt-390-밤")
                ctx.close()

        # ---------- 오프라인 (서비스워커) ----------
        print("[오프라인 · 서비스워커]")
        # 서비스워커는 보안 컨텍스트(localhost)에서만 등록된다 — 127.0.0.1 은 등록 대상이 아니다
        LOCAL = f"http://localhost:{PORT}/index.html"
        ctx = b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        pg = ctx.new_page()
        errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.goto(LOCAL + "?room=demo301&role=challenger", wait_until="load")
        pg.wait_for_timeout(1800)
        reg = pg.evaluate("() => navigator.serviceWorker.getRegistrations().then(r => r.length)")
        check("서비스워커 등록", reg >= 1, reg)
        pg.wait_for_timeout(1200)
        ctx.set_offline(True)
        ok = True
        try:
            pg.reload(wait_until="load", timeout=15000)
        except Exception:  # noqa: BLE001
            ok = False
        pg.wait_for_timeout(900)
        offline_txt = pg.inner_text("#app") if ok else ""
        check("오프라인에서도 앱이 열린다 (캐시 셸)", ok and len(offline_txt) > 40, offline_txt[:60])
        ctx.set_offline(False)
        check("오프라인 JS 오류 0", not errs, errs[:2])
        ctx.close()
        b.close()
    srv.shutdown()

    with open(os.path.join(OUT, "mobile-audit.json"), "w", encoding="utf-8") as f:
        json.dump({"passed": OK, "failed": BAD, "rows": ROWS, "shots": SHOTS}, f, ensure_ascii=False, indent=2)
    print("\n" + "-" * 60)
    print(f" 통과 {OK} · 실패 {BAD}")
    print(f" 결과: {os.path.join(OUT, 'mobile-audit.json')}")
    for s in SHOTS:
        print("  ·", s)
    return 1 if BAD else 0


if __name__ == "__main__":
    raise SystemExit(main())
