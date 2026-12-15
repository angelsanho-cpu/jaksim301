#!/usr/bin/env python3
"""우리 집안일 맞춤도(chores/) 검사 — 같은 사이트 안의 작은 앱. 맞춤도 코드는 건드리지 않고 화면만 본다.

    python3 tests/chores/features.py

① 시작 화면 : 제목 · 16문항 안내 · 가로 넘침 0 · 스크립트 오류 0 (390 · 320)
② A 16문항 → 상대에게 보낼 링크(#t3-…) · 기다리는 동안 작심삼공일 링크(ref=chores-wait)
③ B 가 그 링크로 16문항 → 결과(#r3-…-…) · 커플 유형 카드 · '이걸로 30일 약속 만들기'(ref=chores · goal 20자)
④ 그 링크의 주소(같은 매개변수)로 작심삼공일을 열면 성인 계약서가 약속이 채워진 채 열린다
⑤ 예전 25문항 링크(#t2-…)는 결과를 지어내지 않고 안내 화면
"""
import functools
import http.server
import os
import re
import socketserver
import threading
import urllib.parse

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
PORT = int(os.environ.get("PORT", 8807))
BASE = f"http://127.0.0.1:{PORT}/"
JAK = "https://angelsanho-cpu.github.io/jaksim301/"
OK = BAD = 0
FAILS = []


def check(name, cond, detail=""):
    global OK, BAD
    OK += bool(cond)
    BAD += not cond
    if not cond:
        FAILS.append((name, str(detail)[:240]))
    print(("  ✓ " if cond else "  ✗ ") + name + ("" if cond or not detail else " — " + str(detail)[:220]))


def static_checks():
    src = open(os.path.join(REPO, "chores", "index.html"), encoding="utf-8").read()
    print("[정적]")
    check("작심삼공일 주소가 라이브 주소", "const JAK = '" + JAK + "';" in src)
    check("약속 링크 : 새 성인 계약서 + ref + 약속 20자", "'?new=1&adult=1&ref=' + ref" in src and "slice(0, 20)" in src)
    check("답은 서버에 저장하지 않는다(주소에 숫자만)", "fetch(" not in src and "XMLHttpRequest" not in src)


def answer_all(pg, pick):
    for i in range(40):
        if pg.query_selector("#lk") or "#r3-" in pg.url:
            return True
        btns = pg.query_selector_all(".opts button")
        if not btns:
            fin = pg.query_selector("#fin")
            if fin:
                fin.click(); pg.wait_for_timeout(250); continue
            return False
        btns[pick(i) % len(btns)].click()
        pg.wait_for_timeout(200)
    return pg.query_selector("#lk") is not None or "#r3-" in pg.url


def overflow(pg):
    return pg.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")


def browser_checks():
    from playwright.sync_api import sync_playwright

    class Q(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

    socketserver.TCPServer.allow_reuse_address = True
    srv = socketserver.TCPServer(("127.0.0.1", PORT), functools.partial(Q, directory=REPO))
    threading.Thread(target=srv.serve_forever, daemon=True).start()

    def new_page(b, w=390):
        ctx = b.new_context(viewport={"width": w, "height": 844}, timezone_id="Asia/Seoul", locale="ko-KR")
        pg = ctx.new_page()
        pg.errs = []
        pg.on("pageerror", lambda e: pg.errs.append(str(e)))
        pg.route(re.compile(r"https://(fonts\.googleapis\.com|fonts\.gstatic\.com|dvguhjohruxjlynysams\.supabase\.co)/.*"), lambda r: r.abort())
        return pg

    with sync_playwright() as p:
        b = p.chromium.launch()
        for w in (390, 320):
            print(f"[시작 화면 · {w}]")
            pg = new_page(b, w)
            pg.goto(BASE + "chores/", wait_until="load"); pg.wait_for_timeout(600)
            h1 = pg.inner_text("h1")
            check(f"{w} · 제목 '우리 집안일 맞춤도'", "맞춤도" in h1, h1)
            check(f"{w} · 시작하기 버튼", pg.query_selector("#go") is not None)
            check(f"{w} · 가로 넘침 0", overflow(pg) <= 0, overflow(pg))
            check(f"{w} · 스크립트 오류 0", not pg.errs, pg.errs)
            pg.context.close()

        print("[A 16문항 → 상대 링크]")
        pa = new_page(b)
        pa.goto(BASE + "chores/", wait_until="load"); pa.wait_for_timeout(500)
        pa.click("#go"); pa.wait_for_timeout(300)
        n = pa.evaluate("() => window.CHORES && window.CHORES.N")
        check("문항 16개", n == 16, n)
        check("A 답 끝까지", answer_all(pa, lambda i: i))
        lk = pa.input_value("#lk") if pa.query_selector("#lk") else ""
        check("상대 링크 #t3-(16자리)", re.search(r"#t3-[0-4]{16}$", lk) is not None, lk)
        wait = pa.query_selector('a[href*="ref=chores-wait"]')
        check("기다리는 동안 작심삼공일 링크(ref=chores-wait)", wait is not None and wait.get_attribute("href").startswith(JAK + "?new=1&adult=1"))
        check("A · 가로 넘침 0 · 오류 0", overflow(pa) <= 0 and not pa.errs, pa.errs)
        pa.context.close()

        print("[B 그 링크로 16문항 → 결과]")
        pb = new_page(b)
        pb.goto(lk, wait_until="load"); pb.wait_for_timeout(500)
        check("B 는 바로 질문(상대가 먼저 답했어요)", "상대가 먼저 답했어요" in pb.inner_text("#app"))
        check("B 답 끝까지", answer_all(pb, lambda i: (i * 2 + 1)))
        pb.wait_for_timeout(500)
        check("결과 주소 #r3-…-…", re.search(r"#r3-[0-4]{16}-[0-4]{16}$", pb.url) is not None, pb.url)
        check("커플 유형 카드", pb.query_selector("#typeCard") is not None)
        jak = pb.query_selector("#jak")
        href = jak.get_attribute("href") if jak else ""
        check("'30일 약속 만들기' → 작심삼공일 새 성인 계약서(ref=chores)", href.startswith(JAK + "?new=1&adult=1&ref=chores"), href)
        q = urllib.parse.parse_qs(urllib.parse.urlparse(href).query)
        goal = (q.get("goal") or [""])[0]
        check("약속은 20자 이하", len(goal) <= 20, goal)
        check("결과 · 가로 넘침 0 · 오류 0", overflow(pb) <= 0 and not pb.errs, pb.errs)
        pb.context.close()

        print("[작심삼공일로 이어지기]")
        pj = new_page(b)
        pj.goto(href.replace(JAK, BASE + "index.html"), wait_until="load"); pj.wait_for_timeout(1300)
        d = pj.evaluate("() => { const d = window.__jaksim && __jaksim.App.draft; return d ? [__jaksim.App.route, !!d.adult, d.goal] : null; }")
        check("새 계약서 화면 · 성인 계약", d and d[0] == "new" and d[1], d)
        check("맞춤도에서 고른 약속이 채워짐", d and (not goal or d[2] == goal), (d, goal))
        check("작심삼공일 · 오류 0", not pj.errs, pj.errs)
        pj.context.close()

        print("[예전 25문항 링크]")
        pl = new_page(b)
        pl.goto(BASE + "chores/#t2-" + "0" * 25, wait_until="load"); pl.wait_for_timeout(500)
        check("안내 화면(결과를 지어내지 않음)", "링크가 조금 바뀌었어요" in pl.inner_text("h1") and pl.query_selector("#lg") is not None)
        check("예전 링크 · 오류 0", not pl.errs, pl.errs)
        pl.context.close()
        b.close()
    srv.shutdown()


def main():
    static_checks()
    browser_checks()
    print("\n== 맞춤도 점검: %d개 중 실패 %d" % (OK + BAD, BAD))
    for n, dd in FAILS:
        print("  ✗", n, "—", dd)
    return 0 if BAD == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
