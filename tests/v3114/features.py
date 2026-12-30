#!/usr/bin/env python3
"""작심삼공일 v3.11.4 검사 — P2 폴리시 : 테마/인증 구분 보조문구 · 펼친 화면 미리보기 2열

  python3 tests/v3114/features.py

① 홈 상단 테마 스위치 아래 한 줄 보조문구 — 「화면 테마만 바뀌어요 · 인증은 체크 1번이 기본」
   · 390px 에서 한 줄(≤ 1 line) · 14px 이상 · 대비 ≥ 4.5:1 (photo · receipt · 낮 포토)
② 홈 예시 보드 아래 체크 기본 안내 — 실제 인증은 체크 1번이 기본
③ 테마 전환(포토 ↔ 영수증)이 그대로 동작하고 보조문구는 유지
④ 새 계약서 390px — 단일 열 그대로(폼 → 미리보기 → 서명 순서, 좌우 2열 아님)
⑤ 새 계약서 1280·1968px — 미리보기 카드만 폼 옆 2열, 폼 순서(1 약속 → 2 보상 → 3 이름·서명 → 서명)는 위→아래 선형
⑥ 버전 짝(3.11.4 · ?v=80 · sw 캐시) · JS 오류 0 · 가로 넘침 0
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

OUT = os.path.normpath(os.path.join(REPO, "..", "reports", "jaksim-v3114"))
os.makedirs(OUT, exist_ok=True)
PORT = int(os.environ.get("PORT", 8854))
BASE = "http://127.0.0.1:%d/index.html" % PORT
OK = BAD = 0

NOTE_TEXT = "화면 테마만 바뀌어요 · 인증은 체크 1번이 기본"
BOARD_NOTE = "예시 화면이에요 · 실제 인증은 체크 1번이 기본"


def check(name, cond, detail=""):
    global OK, BAD
    OK += bool(cond)
    BAD += not cond
    print(("  ✓ " if cond else "  ✗ ") + name + ("" if cond or not detail else " — " + str(detail)[:260]), flush=True)


CONTRAST_JS = r"""(sel) => {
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
  return { text: (el.innerText || '').trim(), fs: parseFloat(s.fontSize), ratio: Math.round(ratio * 100) / 100,
           lines: Math.max(1, Math.round(r.height / lh)), w: Math.round(r.width), h: Math.round(r.height),
           visible: r.width > 0 && r.height > 0 };
}"""

LAYOUT_JS = r"""() => {
  const q = s => document.querySelector(s);
  const R = e => { const r = e.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y + scrollY), w: Math.round(r.width), h: Math.round(r.height), r: Math.round(r.right), b: Math.round(r.bottom + scrollY) }; };
  const g = q('.create-grid'), form = q('.create-form'), side = q('.create-side'), sign = q('.create-sign');
  if (!g || !form || !side || !sign) return null;
  return {
    disp: getComputedStyle(g).display, cols: getComputedStyle(g).gridTemplateColumns,
    grid: R(g), form: R(form), side: R(side), sign: R(sign),
    steps: [...document.querySelectorAll('.step-h')].map(e => R(e).y),
    preview: R(q('.pre-sign .ticket-preview')), sig: R(q('#signBox')),
    goal: R(q('#goalInput')), overflow: document.documentElement.scrollWidth - innerWidth
  };
}"""


def static_checks():
    js = open(os.path.join(REPO, "app.js"), encoding="utf-8").read()
    css = open(os.path.join(REPO, "style.css"), encoding="utf-8").read()
    print("[정적]")
    version_checks(check, "3.11.4", 80, 80)
    check("테마 보조문구 문구", NOTE_TEXT in js)
    check("홈 예시 보드 안내 문구", BOARD_NOTE in js and "hero-board-note" in js)
    check("만들기 화면 미리보기 2열 래퍼(create-grid/create-form/create-side/create-sign)",
          all(k in js for k in ('class="create-grid"', 'class="create-form"', 'class="create-side"', 'class="create-sign"')))
    check("CSS 펼친 화면(≥900px) 미리보기 2열 규칙", "@media (min-width: 900px)" in css and ".create-side" in css and ".create-grid { display: grid" in css)
    check("CSS 테마 보조문구 14px · 색 변수(대비 기준) 사용",
          bool(re.search(r"\.theme-note\s*\{[^}]*font-size:\s*14px", css)) and "var(--ink-2)" in css)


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

            # ---------- ① 홈 상단 테마 보조문구 (390 · 테마 3종) ----------
            print("[① 홈 테마 보조문구 — 390px 한 줄 · 대비 ≥ 4.5]")
            for label, theme, day in (("포토", "photo", False), ("영수증", "receipt", False), ("낮 포토", "photo", True)):
                c, pg = page(q="?tab=make&theme=%s" % theme, init=("localStorage.setItem('jaksim301:day','1');" if day else None))
                m = pg.evaluate(CONTRAST_JS, ".theme-note")
                check("%s : 보조문구 보임 · 문구 일치" % label, bool(m) and m["visible"] and m["text"] == NOTE_TEXT, m)
                check("%s : 한 줄(≤ 1 line) · 14px 이상" % label, bool(m) and m["lines"] <= 1 and m["fs"] >= 14, m)
                check("%s : 대비 ≥ 4.5:1 (실측 %.2f)" % (label, m["ratio"] if m else 0), bool(m) and m["ratio"] >= 4.5, m)
                bm = pg.evaluate(CONTRAST_JS, ".hero-board-note")
                check("%s : 예시 보드 아래 체크 기본 안내 보임 · 문구" % label,
                      bool(bm) and bm["visible"] and BOARD_NOTE in bm["text"] and bm["fs"] >= 14 and bm["ratio"] >= 4.5, bm)
                check("%s : 가로 넘침 0" % label, pg.evaluate("() => document.documentElement.scrollWidth - innerWidth") <= 0)
                check("%s : JS 오류 0" % label, not pg.errs, pg.errs[:2])
                if label == "포토":
                    pg.screenshot(path=os.path.join(OUT, "home-390-photo.png"))
                if label == "영수증":
                    pg.screenshot(path=os.path.join(OUT, "home-390-receipt.png"))
                c.close()

            # ---------- ② 테마 전환 그대로 동작 ----------
            print("[② 테마 전환(포토 → 영수증)]")
            c, pg = page()
            pg.click('.theme-sw [data-theme="receipt"]')
            pg.wait_for_timeout(500)
            st = pg.evaluate("""() => ({ theme: document.documentElement.dataset.theme,
              cap: document.querySelector('.hero-board-cap').innerText,
              note: (document.querySelector('.theme-note') || {}).innerText || '',
              bn: (document.querySelector('.hero-board-note') || {}).innerText || '',
              pressed: document.querySelector('.theme-sw [data-theme="receipt"]').getAttribute('aria-pressed') })""")
            check("테마가 영수증으로 바뀐다", st["theme"] == "receipt" and st["pressed"] == "true", st)
            check("예시 보드 캡션이 '30일 도장 카드'로 바뀐다", "30일 도장 카드" in st["cap"], st)
            check("테마를 바꿔도 보조문구·체크 기본 안내 유지", st["note"] == NOTE_TEXT and BOARD_NOTE in st["bn"], st)
            check("전환 중 JS 오류 0", not pg.errs, pg.errs[:2])
            c.close()

            # ---------- ③ 펼친 홈(1280) 보조문구 한 줄 ----------
            print("[③ 홈 1280px]")
            c, pg = page(w=1280, h=900, mobile=False)
            m = pg.evaluate(CONTRAST_JS, ".theme-note")
            check("1280 : 보조문구 한 줄 · 14px 이상 · 대비 ≥ 4.5", bool(m) and m["lines"] <= 1 and m["fs"] >= 14 and m["ratio"] >= 4.5, m)
            check("1280 : 가로 넘침 0 · JS 오류 0", pg.evaluate("() => document.documentElement.scrollWidth - innerWidth") <= 0 and not pg.errs, pg.errs[:2])
            c.close()

            # ---------- ④ 새 계약서 390 — 단일 열 그대로 ----------
            print("[④ 새 계약서 390px — 단일 열 · 순서 그대로]")
            c, pg = page(q="?new=1&theme=photo")
            L = pg.evaluate(LAYOUT_JS)
            check("래퍼 존재 · display:block(단일 열)", bool(L) and L["disp"] == "block", L and L["disp"])
            check("미리보기가 폼 아래 · 서명 위 (세로 순서 유지)",
                  bool(L) and L["form"]["b"] <= L["side"]["y"] + 2 and L["side"]["b"] <= L["sign"]["y"] + 2, L)
            check("미리보기 카드가 서명칸보다 위 · 가깝다 (≤ 600px)",
                  bool(L) and 0 < L["preview"]["y"] < L["sig"]["y"] and L["sig"]["y"] - L["preview"]["y"] < 600, L and (L["preview"]["y"], L["sig"]["y"]))
            check("단일 열 : 폼·미리보기·서명 칸의 좌우 폭이 같다 (2열 아님)",
                  bool(L) and L["form"]["x"] == L["side"]["x"] == L["sign"]["x"] and L["form"]["w"] == L["side"]["w"] == L["sign"]["w"], L)
            check("390 : 가로 넘침 0 · JS 오류 0", bool(L) and L["overflow"] <= 0 and not pg.errs, pg.errs[:2])
            pg.screenshot(path=os.path.join(OUT, "create-390.png"))
            # 화면 스타일 접이식 안내
            pg.click('details[data-det="theme"] > summary')
            pg.wait_for_timeout(250)
            pn = pg.evaluate("() => { const e = document.querySelector('.theme-pick-note'); if (!e) return null; const r = e.getBoundingClientRect(); return { t: e.innerText, fs: parseFloat(getComputedStyle(e).fontSize), vis: r.width > 0 && r.height > 0 }; }")
            check("화면 스타일 아래 '스타일만 바뀐다' 안내 · 14px 이상", bool(pn) and pn["vis"] and "화면 스타일만" in pn["t"] and pn["fs"] >= 14, pn)
            c.close()

            # ---------- ⑤ 새 계약서 1280 · 1968 — 미리보기 카드만 옆 2열 ----------
            for w, h in ((1280, 900), (1968, 1200)):
                print("[⑤ 새 계약서 %dpx — 미리보기 카드만 폼 옆 2열]" % w)
                c, pg = page(w=w, h=h, q="?new=1&theme=photo", mobile=False)
                L = pg.evaluate(LAYOUT_JS)
                check("%d : display:grid 2열" % w, bool(L) and L["disp"] == "grid" and len(L["cols"].split()) == 2, L and (L["disp"], L["cols"]))
                check("%d : 미리보기 카드가 폼 오른쪽 옆 (side.x ≥ form.right)" % w,
                      bool(L) and L["side"]["x"] >= L["form"]["r"] + 12, L and (L["form"]["r"], L["side"]["x"]))
                check("%d : 미리보기 카드가 첫 화면 안에 보인다 (top < viewport)" % w,
                      bool(L) and L["side"]["y"] < h, L and L["side"]["y"])
                check("%d : 폼 칸과 서명 칸이 같은 왼쪽 열 (x·w 같음) — 좌우로 흐트러지지 않음" % w,
                      bool(L) and L["form"]["x"] == L["sign"]["x"] and L["form"]["w"] == L["sign"]["w"],
                      L and (L["form"]["x"], L["sign"]["x"], L["form"]["w"], L["sign"]["w"]))
                check("%d : 폼은 위→아래 선형 (약속 → 보상 → 이름·서명 → 서명칸)" % w,
                      bool(L) and L["steps"] == sorted(L["steps"]) and L["steps"][0] < L["steps"][1] < L["steps"][2] < L["sig"]["y"]
                      and L["form"]["y"] < L["sign"]["y"], L and (L["steps"], L["sig"]["y"]))
                check("%d : 서명 칸이 폼 아래(같은 열) · 미리보기는 서명 옆이 아님" % w,
                      bool(L) and L["sign"]["y"] >= L["form"]["b"] - 2 and not (L["side"]["x"] <= L["sig"]["x"] < L["side"]["r"]),
                      L and (L["form"]["b"], L["sign"]["y"]))
                check("%d : 가로 넘침 0 · JS 오류 0" % w, bool(L) and L["overflow"] <= 0 and not pg.errs, pg.errs[:2])
                st = pg.evaluate("() => { const a = document.querySelector('.app.create').getBoundingClientRect(); return { w: Math.round(a.width), left: Math.round(a.x) }; }")
                check("%d : 앱 폭 900px 이상 (모바일 430px 고정 아님)" % w, st["w"] >= 900, st)
                pg.screenshot(path=os.path.join(OUT, "create-%d.png" % w))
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
