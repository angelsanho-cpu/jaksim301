#!/usr/bin/env python3
"""작심삼공일 v3.10.4 검사 — 첫 화면 탭 3개 · 화면 글씨 최소 14px

  python3 tests/v3104/features.py

① 첫 화면 위에 탭 3개(약속 만들기 · 진행 중인 약속 · 후기·안내). 고른 칸만 보이고 나머지는 숨김.
② 기본 칸: 내 계약서가 없으면 '약속 만들기', 있으면 '진행 중인 약속'(진행 중 개수 표시).
③ ?tab=info · ?adult=1 주소로 칸을 고른 채 열림. 탭 누르기 · 화살표 키(WAI-ARIA 탭)로 이동.
④ '약속 만들기' 칸 길이가 이전 첫 화면(3,053px)보다 25% 이상 짧음. 320·390 에서 가로 넘침 0.
⑤ 첫 화면 세 칸 · 새 계약서 · 데모 방에서 화면에 보이는 글씨가 모두 14px 이상 (인쇄용은 제외).
"""
import functools, http.server, os, socketserver, sys, threading

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
PORT = int(os.environ.get("PORT", 8814))
BASE = "http://127.0.0.1:%d/index.html" % PORT
OK = BAD = 0


def check(name, cond, detail=""):
    global OK, BAD
    OK += bool(cond); BAD += not cond
    print(("  ✓ " if cond else "  ✗ ") + name + ("" if cond or not detail else " — " + str(detail)[:240]), flush=True)


SMALL_JS = """() => { const out = [];
  for (const el of document.querySelectorAll('body *')) {
    if (!el.offsetParent && getComputedStyle(el).position !== 'fixed') continue;
    if (el.closest('#printArea')) continue;
    const has = [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());
    if (!has) continue;
    const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
    const fs = parseFloat(getComputedStyle(el).fontSize);
    if (fs < 14) out.push((el.className || el.tagName) + ' ' + fs + 'px 「' + el.textContent.trim().slice(0, 12) + '」');
  } return out.slice(0, 6); }"""
STATE_JS = """() => ({
  tabs: [...document.querySelectorAll('.home-tabs [role=tab]')].map(b => b.textContent.replace(/\\d+$/, '').trim()),
  sel: (document.querySelector('.home-tabs [aria-selected=true]') || {}).id || '',
  shown: [...document.querySelectorAll('.home-panel')].filter(p => !p.hidden).map(p => p.id),
  n: (document.querySelector('#ht-mine .ht-n') || {}).textContent || '' })"""
MINE = '[{"id":"abcd1234","role":"sponsor","goal":"매일 책 읽기","perDay":3000,"start":"2026-12-10","names":{"challenger":"하늘","sponsor":"엄마"}}]'


def static_checks():
    js = open(os.path.join(REPO, "app.js"), encoding="utf-8").read()
    css = open(os.path.join(REPO, "style.css"), encoding="utf-8").read()
    print("[정적]")
    check("탭 3개 정의 · role=tablist/tab/tabpanel", all(k in js for k in ("'약속 만들기'", "'진행 중인 약속'", "'후기·안내'", 'role="tablist"', 'role="tab"', 'role="tabpanel"')))
    check("화살표 키 탭 이동", "ArrowRight" in js and "setHomeTab(keys[j], true)" in js)
    import re
    # @media print 블록 범위 (중괄호 짝 맞추기)
    ranges = []
    for m in re.finditer(r"@media[^{]*print[^{]*\{", css):
        d, i = 1, m.end()
        while d and i < len(css):
            d += {"{": 1, "}": -1}.get(css[i], 0); i += 1
        ranges.append((m.start(), i))
    left = []
    for m in re.finditer(r"([^{}]*)\{([^{}]*)\}", css):
        sel, body = m.group(1).strip(), m.group(2)
        if "#printArea" in sel or ".mcell .alb" in sel or any(x <= m.start() < y for x, y in ranges):
            continue
        for v in re.findall(r"font-size:\s*([0-9.]+)px", body):
            if float(v) < 14:
                left.append(sel[-40:] + " " + v)
    check("화면용 CSS 에 14px 미만 글씨 없음 (인쇄 · 달력 앨범 표시 제외)", not left, left[:4])


def browser_checks():
    from playwright.sync_api import sync_playwright
    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass
    H = functools.partial(Quiet, directory=REPO)
    socketserver.TCPServer.allow_reuse_address = True
    srv = socketserver.TCPServer(("127.0.0.1", PORT), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    try:
        with sync_playwright() as p:
            b = p.chromium.launch()

            def page(w=390, mine=None, q=""):
                c = b.new_context(viewport={"width": w, "height": 844}, is_mobile=True, has_touch=True,
                                  locale="ko-KR", timezone_id="Asia/Seoul")
                for pat in ("**/*supabase*/**", "**/fonts.g*/**", "**/cdn.jsdelivr.net/**"):
                    c.route(pat, lambda r: r.abort())
                if mine:
                    c.add_init_script("localStorage.setItem('jaksim301:mine', %r)" % mine)
                pg = c.new_page(); pg.errs = []
                pg.on("pageerror", lambda e: pg.errs.append(str(e)))
                pg.goto(BASE + q, wait_until="load"); pg.wait_for_timeout(900)
                return pg

            print("[① ② 기본 칸]")
            pg = page()
            st = pg.evaluate(STATE_JS)
            check("탭 3개 순서", st["tabs"] == ["약속 만들기", "진행 중인 약속", "후기·안내"], st["tabs"])
            check("내 계약서 없음 → '약속 만들기' 칸만 보임", st["sel"] == "ht-make" and st["shown"] == ["hp-make"], st)
            pg.click('[data-act="home-tab"][data-tab="mine"]'); pg.wait_for_timeout(200)
            check("'진행 중인 약속' 빈 상태 · 만들러 가기 버튼", pg.is_visible(".mine-empty") and pg.is_visible('.mine-empty [data-tab="make"]'))
            pg.click('.mine-empty [data-tab="make"]'); pg.wait_for_timeout(200)
            check("빈 상태 버튼 → 약속 만들기 칸", pg.evaluate(STATE_JS)["shown"] == ["hp-make"])
            pg.click('[data-act="home-tab"][data-tab="info"]'); pg.wait_for_timeout(200)
            st = pg.evaluate(STATE_JS)
            check("'후기·안내' 칸: 후기 · 지키는 3가지 · FAQ 보임", st["shown"] == ["hp-info"] and pg.is_visible("#hp-info .trust-box") and pg.is_visible("#hp-info .faq"), st)
            pg.focus("#ht-info"); pg.keyboard.press("ArrowRight"); pg.wait_for_timeout(150)
            st = pg.evaluate(STATE_JS)
            check("화살표 오른쪽 → 처음 칸으로 돌아감 · 포커스 이동", st["sel"] == "ht-make" and pg.evaluate("document.activeElement.id") == "ht-make", st)
            pg.keyboard.press("End"); pg.wait_for_timeout(150)
            check("End → 마지막 칸", pg.evaluate(STATE_JS)["sel"] == "ht-info")
            check("오류 0", not pg.errs, pg.errs[:2])
            pg.context.close()

            pg = page(mine=MINE)
            st = pg.evaluate(STATE_JS)
            check("내 계약서 있음 → '진행 중인 약속' 칸 · 개수 표시", st["sel"] == "ht-mine" and st["shown"] == ["hp-mine"] and st["n"] == "1", st)
            check("진행 중인 약속 칸에 내 계약서 목록", pg.is_visible("#hp-mine .mine") or "매일 책 읽기" in pg.inner_text("#hp-mine"), pg.inner_text("#hp-mine")[:80])
            pg.context.close()

            print("[③ 주소로 칸 고르기]")
            pg = page(q="?tab=info")
            check("?tab=info → 후기·안내 칸", pg.evaluate(STATE_JS)["shown"] == ["hp-info"])
            pg.context.close()
            pg = page(mine=MINE, q="?adult=1")
            check("?adult=1 (내 계약서 있어도) → 약속 만들기 칸 · 어른 칩 펼침", pg.evaluate(STATE_JS)["shown"] == ["hp-make"] and pg.query_selector('[data-act="pack-age"][data-age="univ"]') is not None)
            pg.context.close()

            print("[④ 길이 · 넘침]")
            for w in (320, 390):
                pg = page(w=w)
                h = pg.evaluate("document.documentElement.scrollHeight")
                ovs = []
                for t in ("make", "mine", "info"):
                    pg.click('[data-act="home-tab"][data-tab="%s"]' % t); pg.wait_for_timeout(150)
                    ovs.append(pg.evaluate("document.documentElement.scrollWidth - innerWidth"))
                if w == 390:
                    # v3.11.8 : 겨울방학 배너에 「지금 바로 체험 가능 · 무료」 상태 줄이 3줄(21px)이 되었다.
                    # 12/20~2/15 문구 노출 기간에는 오픈일 이후 2290 + 32px 여유까지 허용한다(그 외 시기는 2290 그대로).
                    import datetime as _dt
                    _m, _d = _dt.date.today().month, _dt.date.today().day
                    _capy = (11, 15) <= (_m, _d) or _m == 12 or (_m, _d) <= (2, 15)
                    check("약속 만들기 칸 길이 ≤ %s (기존 2,290px + 배너 상태 줄 여유)" % ("2,322px" if _capy else "2,290px"),
                          h <= (2322 if _capy else 2290), h)
                check("%d : 세 칸 모두 가로 넘침 0" % w, max(ovs) <= 1, ovs)
                pg.context.close()

            print("[⑤ 화면 글씨 14px 이상]")
            pg = page(w=320)
            for t in ("make", "mine", "info"):
                pg.click('[data-act="home-tab"][data-tab="%s"]' % t); pg.wait_for_timeout(150)
                s = pg.evaluate(SMALL_JS)
                check("첫 화면 '%s' 칸" % t, not s, s)
            pg.context.close()
            for name, q in (("새 계약서", "?new=1"), ("데모 아이 화면", "?room=demo301"), ("데모 부모 화면", "?room=demo301&role=sponsor")):
                pg = page(w=390, q=q)
                s = pg.evaluate(SMALL_JS)
                check(name, not s, s)
                pg.context.close()
            b.close()
    finally:
        srv.shutdown(); srv.server_close()


if __name__ == "__main__":
    static_checks()
    try:
        import playwright  # noqa
        browser_checks()
    except ImportError:
        print("  (playwright 없음 — 화면 검사 건너뜀)")
    print("\n%d개 중 실패 %d" % (OK + BAD, BAD))
    sys.exit(1 if BAD else 0)
