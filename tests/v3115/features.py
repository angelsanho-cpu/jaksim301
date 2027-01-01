#!/usr/bin/env python3
"""작심삼공일 v3.11.5 검사 — 첫 화면 제목 아래 성인·가족 결심 브릿지 한 줄

  python3 tests/v3115/features.py

① 홈 첫 화면(390px) 제목 바로 아래 한 줄 — 「아이 습관만이 아니라, 금연·운동 같은 어른의 30일 결심도 가족과 계약할 수 있어요.」
   · 제목 아래 · 부제 위 · CTA 와 겹치지 않음 · 14px · 대비 ≥ 4.5 (포토 · 영수증 · 낮 포토)
   · 390px 에서 두 줄 이하 · 가로 넘침 0 · JS 오류 0
② A/B 두 문장 모두 · 시즌(?season=winter) 홈에도 붙는다
③ 성인(?adult=1) · 내기(?pair=1) 홈에는 붙이지 않는다 (이미 성인용 문구)
④ 테마 전환(포토 → 영수증) 뒤에도 그대로
⑤ 320px 에서도 겹침 · 넘침 없음
⑥ 버전 짝(3.11.5 · ?v=81 · sw 캐시)
"""
import functools
import http.server
import os
import re
import socketserver
import sys
import threading

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from version_pair import version_checks  # noqa: E402

OUT = os.path.normpath(os.path.join(REPO, "..", "reports", "jaksim-v3115"))
os.makedirs(OUT, exist_ok=True)
PORT = int(os.environ.get("PORT", 8855))
BASE = "http://127.0.0.1:%d/index.html" % PORT
OK = BAD = 0

BRIDGE_TEXT = "아이 습관만이 아니라, 금연·운동 같은 어른의 30일 결심도 가족과 계약할 수 있어요."


def check(name, cond, detail=""):
    global OK, BAD
    OK += bool(cond)
    BAD += not cond
    print(("  ✓ " if cond else "  ✗ ") + name + ("" if cond or not detail else " — " + str(detail)[:260]), flush=True)


GEO_CONTRAST_JS = r"""(sel) => {
  const parse = c => { const m = String(c).match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(',').map(Number); return {r:p[0],g:p[1],b:p[2],a:p.length>3?p[3]:1}; };
  const blend = (fg, bg) => ({ r: fg.r*fg.a + bg.r*(1-fg.a), g: fg.g*fg.a + bg.g*(1-fg.a), b: fg.b*fg.a + bg.b*(1-fg.a), a: 1 });
  const lum = c => { const f = v => { v /= 255; return v <= 0.03928 ? v/12.92 : Math.pow((v+0.055)/1.055, 2.4); }; return 0.2126*f(c.r)+0.7152*f(c.g)+0.0722*f(c.b); };
  const el = document.querySelector(sel); if (!el) return null;
  const s = getComputedStyle(el);
  let stack = [], n = el;
  while (n && n.nodeType === 1) { const c = parse(getComputedStyle(n).backgroundColor); if (c && c.a > 0) { stack.push(c); if (c.a > 0.94) break; } n = n.parentElement; }
  let base = { r: 7, g: 8, b: 11, a: 1 };
  if (document.documentElement.dataset.theme === 'receipt') base = { r: 231, g: 225, b: 212, a: 1 };
  if (document.documentElement.dataset.day === '1') base = { r: 244, g: 241, b: 234, a: 1 };
  let out = base; for (let i = stack.length - 1; i >= 0; i--) out = blend(stack[i], out);
  const fg = blend(parse(s.color), out);
  const L1 = lum(fg), L2 = lum(out);
  const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
  const r = el.getBoundingClientRect();
  const lh = parseFloat(s.lineHeight) || parseFloat(s.fontSize) * 1.4;
  const span = el.querySelector('span');
  const textH = span ? span.getBoundingClientRect().height : r.height;
  const q = x => document.querySelector(x);
  const R = e => e ? Math.round(e.getBoundingClientRect().top + scrollY) : null;
  const Rb = e => e ? Math.round(e.getBoundingClientRect().bottom + scrollY) : null;
  const t = q('.hero-title'), sub = q('.hero-sub'), cta = q('.hero .cta');
  return { text: (el.innerText || '').trim(), fs: parseFloat(s.fontSize), ratio: Math.round(ratio * 100) / 100,
           lines: Math.max(1, Math.round(textH / lh)), w: Math.round(r.width), h: Math.round(r.height),
           visible: r.width > 0 && r.height > 0,
           titleBottom: Rb(t), bridgeTop: R(el), bridgeBottom: Rb(el), subTop: R(sub), ctaTop: R(cta),
           titleW: t ? Math.round(t.getBoundingClientRect().width) : null,
           belowTitle: t ? Rb(t) <= R(el) + 1 : false,
           aboveSub: sub ? Rb(el) <= R(sub) + 1 : false,
           clearOfCta: cta ? Rb(el) <= R(cta) + 1 : false,
           overflow: document.documentElement.scrollWidth - innerWidth };
}"""


def static_checks():
    js = open(os.path.join(REPO, "app.js"), encoding="utf-8").read()
    css = open(os.path.join(REPO, "style.css"), encoding="utf-8").read()
    print("[정적]")
    version_checks(check, "3.11.5", 81, 81)
    check("브릿지 문구가 app.js 에 그대로", BRIDGE_TEXT in js)
    check("heroCopy 가 kid 문장에만 bridge 를 붙인다",
          len(re.findall(r"bridge: HERO_BRIDGE", js)) == 4 and "hero.bridge ? '<p class=\"hero-bridge\">'" in js)
    check("CSS .hero-bridge 14px · var(--ink-2) · keep-all",
          bool(re.search(r"\.hero-bridge\s*\{[^}]*font-size:\s*14px", css)) and "var(--ink-2)" in css
          and bool(re.search(r"\.hero-bridge\s*\{[^}]*word-break:\s*keep-all", css)))


def browser_checks():
    from playwright.sync_api import sync_playwright

    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

    socketserver.TCPServer.allow_reuse_address = True
    srv = socketserver.TCPServer(("127.0.0.1", PORT), functools.partial(Quiet, directory=REPO))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    try:
        with sync_playwright() as p:
            b = p.chromium.launch()

            def page(w=390, h=844, q="?tab=make&theme=photo", init=None, mobile=True):
                kw = dict(viewport={"width": w, "height": h}, locale="ko-KR", timezone_id="Asia/Seoul")
                if mobile:
                    kw.update(is_mobile=True, has_touch=True)
                c = b.new_context(**kw)
                for pat in ("**/*supabase*/**", "**/fonts.g*/**", "**/cdn.jsdelivr.net/**"):
                    c.route(pat, lambda r: r.abort())
                if init:
                    c.add_init_script(init)
                pg = c.new_page()
                pg.errs = []
                pg.on("pageerror", lambda e: pg.errs.append(str(e)))
                pg.goto(BASE + q, wait_until="load")
                pg.wait_for_timeout(1100)
                return c, pg

            AB_A = "localStorage.setItem('jaksim301:ab','a');"

            # ---------- ① 390 · 테마 3종 ----------
            print("[① 홈 첫 화면 브릿지 — 390px · 제목 아래 · 부제 위 · 대비 ≥ 4.5]")
            for label, theme, day in (("포토", "photo", False), ("영수증", "receipt", False), ("낮 포토", "photo", True)):
                init = AB_A + ("localStorage.setItem('jaksim301:day','1');" if day else "")
                c, pg = page(q="?tab=make&theme=%s" % theme, init=init)
                m = pg.evaluate(GEO_CONTRAST_JS, ".hero-bridge")
                check("%s : 보임 · 문구 일치" % label, bool(m) and m["visible"] and m["text"] == BRIDGE_TEXT, m and m["text"])
                check("%s : 14px 이상 · 390px 두 줄 이하" % label, bool(m) and m["fs"] >= 14 and m["lines"] <= 2, m and (m["fs"], m["lines"]))
                check("%s : 대비 ≥ 4.5:1 (실측 %.2f)" % (label, m["ratio"] if m else 0), bool(m) and m["ratio"] >= 4.5, m)
                check("%s : 제목 아래 · 부제 위 (겹치지 않음)" % label, bool(m) and m["belowTitle"] and m["aboveSub"] and m["bridgeTop"] >= m["titleBottom"] - 1, m and (m["titleBottom"], m["bridgeTop"], m["bridgeBottom"], m["subTop"]))
                check("%s : CTA 와 겹치지 않음 · 제목과 같은 폭" % label, bool(m) and m["clearOfCta"] and m["w"] == m["titleW"], m and (m["bridgeBottom"], m["ctaTop"], m["w"], m["titleW"]))
                check("%s : 가로 넘침 0 · JS 오류 0" % label, bool(m) and m["overflow"] <= 0 and not pg.errs, pg.errs[:2])
                if label == "포토":
                    pg.screenshot(path=os.path.join(OUT, "home-390-photo.png"))
                if label == "영수증":
                    pg.screenshot(path=os.path.join(OUT, "home-390-receipt.png"))
                c.close()

            # ---------- ② A/B · 시즌 ----------
            print("[② A/B 두 문장 · 시즌 홈]")
            c, pg = page(init="localStorage.setItem('jaksim301:ab','b');")
            m = pg.evaluate(GEO_CONTRAST_JS, ".hero-bridge")
            check("B안 문장에도 브릿지 (제목 아래 · 문구 같음)", bool(m) and m["text"] == BRIDGE_TEXT and m["belowTitle"] and m["aboveSub"], m)
            c.close()
            c, pg = page(q="?tab=make&theme=photo&season=winter", init=AB_A)
            m = pg.evaluate(GEO_CONTRAST_JS, ".hero-bridge")
            check("시즌(?season=winter) 홈에도 브릿지 (제목 아래 · 부제 위)",
                  bool(m) and m["text"] == BRIDGE_TEXT and m["belowTitle"] and m["aboveSub"] and m["lines"] <= 2, m)
            c.close()

            # ---------- ③ 성인 · 내기 홈에는 없음 ----------
            print("[③ 성인(?adult=1) · 내기(?pair=1) 홈에는 붙이지 않음]")
            for qname, q in (("성인", "?tab=make&theme=photo&adult=1"), ("내기", "?tab=make&theme=photo&pair=1")):
                c, pg = page(q=q, init=AB_A)
                n = pg.evaluate("() => document.querySelectorAll('.hero-bridge').length")
                h = pg.inner_text(".hero")
                check("%s 홈 : 브릿지 없음 · 기존 문구 그대로" % qname, n == 0 and BRIDGE_TEXT not in h, (n, h[:60]))
                check("%s 홈 : JS 오류 0" % qname, not pg.errs, pg.errs[:2])
                c.close()

            # ---------- ④ 테마 전환 ----------
            print("[④ 테마 전환(포토 → 영수증)]")
            c, pg = page(init=AB_A)
            pg.click('.theme-sw [data-theme="receipt"]')
            pg.wait_for_timeout(500)
            m = pg.evaluate(GEO_CONTRAST_JS, ".hero-bridge")
            check("테마를 바꿔도 브릿지 그대로 (문구 · 제목 아래 · 대비 ≥ 4.5)",
                  bool(m) and m["text"] == BRIDGE_TEXT and m["belowTitle"] and m["aboveSub"] and m["ratio"] >= 4.5, m)
            check("전환 중 JS 오류 0", not pg.errs, pg.errs[:2])
            c.close()

            # ---------- ⑤ 320px ----------
            print("[⑤ 320px — 겹침 · 넘침 없음]")
            c, pg = page(w=320, h=720, init=AB_A)
            m = pg.evaluate(GEO_CONTRAST_JS, ".hero-bridge")
            check("320 : 보임 · 제목 아래 · 부제 위 · CTA 와 겹치지 않음",
                  bool(m) and m["visible"] and m["belowTitle"] and m["aboveSub"] and m["clearOfCta"], m)
            check("320 : 가로 넘침 0 · JS 오류 0", bool(m) and m["overflow"] <= 0 and not pg.errs, pg.errs[:2])
            pg.screenshot(path=os.path.join(OUT, "home-320-photo.png"))
            c.close()

            b.close()
    finally:
        srv.shutdown()
        srv.server_close()


def main():
    static_checks()
    browser_checks()
    print("\n결과: %d 통과 · %d 실패" % (OK, BAD))
    sys.exit(1 if BAD else 0)


if __name__ == "__main__":
    main()
