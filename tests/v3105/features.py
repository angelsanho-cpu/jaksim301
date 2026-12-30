#!/usr/bin/env python3
"""작심삼공일 v3.10.5 검사 — 겨울방학 배너 문구 · 점수 테스트 결과 유형별 한 줄

  python3 tests/v3105/features.py

① 겨울방학 배너: 「새해 30일 약속 · 1/3 정식 오픈 예정」 (v3.11.2 — 1/1 선행 이벤트 없음에 맞춰 1/3 기준 D-day).
② 점수 테스트 결과: 직장 유형 4개마다 책 안내 칸 가격 바로 위에 유형별 한 줄이 보임.
   효과 약속 표현(빠져요 · 보장) 없음. 시작·문항 화면에서는 숨김.
③ 점수 테스트 제목의 접근성 이름이 「밍기적 다이어트 점수」로 띄어 읽힘.
④ 버전 번호 짝(3.10.5 이상).
"""
import functools, http.server, os, socketserver, sys, threading

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from version_pair import version_checks  # noqa: E402

PORT = int(os.environ.get("PORT", 8837))
OK = BAD = 0


def check(name, cond, detail=""):
    global OK, BAD
    OK += bool(cond); BAD += not cond
    print(("  ✓ " if cond else "  ✗ ") + name + ("" if cond or not detail else " — " + str(detail)[:240]), flush=True)


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def main():
    js = open(os.path.join(REPO, "app.js"), encoding="utf-8").read()
    mt = open(os.path.join(REPO, "minggi-test", "index.html"), encoding="utf-8").read()
    print("[정적]")
    check("배너 「1/3 정식 오픈 예정」", "새해 30일 약속 · 1/3 정식 오픈 예정" in js and "1/1 시작 · 30일 함께" not in js)
    check("유형별 한 줄 4개 정의", mt.count("《기적 말고, 밍기적으로》") >= 4 and "TYPE_LINES" in mt)
    seg = mt[mt.find("var TYPE_LINES"):mt.find("var TYPES")]
    check("유형별 한 줄에 효과 약속 표현 없음", not any(w in seg for w in ("빠져", "보장", "확실히", "무조건")))
    version_checks(check, "3.10.5", 73, 61)

    socketserver.ThreadingTCPServer.allow_reuse_address = True
    srv = socketserver.ThreadingTCPServer(("127.0.0.1", PORT), functools.partial(Quiet, directory=REPO))
    srv.daemon_threads = True
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    from playwright.sync_api import sync_playwright
    errs = []
    with sync_playwright() as p:
        b = p.chromium.launch()
        pg = b.new_page(viewport={"width": 390, "height": 844})
        pg.on("pageerror", lambda e: errs.append(str(e)))
        url = "http://127.0.0.1:%d/minggi-test/index.html" % PORT
        print("[점수 테스트]")
        pg.goto(url); pg.wait_for_selector("#start")
        name = pg.evaluate("() => document.querySelector('#app h1').textContent")
        check("제목 이름 「밍기적 다이어트 점수」", name.replace("\n", "") == "밍기적 다이어트 점수", name)
        check("시작 화면에서 유형 한 줄 숨김", pg.evaluate("() => { const e = document.getElementById('cta-type'); return !e || e.hidden || !e.offsetParent; }"))
        want = {0: "사무직 기본형", 1: "교대·야간형", 2: "재택근무형", 3: "영업·외근형"}
        for i, nm in want.items():
            pg.evaluate("() => { try { localStorage.clear(); } catch (e) {} }")
            pg.goto(url); pg.wait_for_selector("#start"); pg.click("#start")
            for q in range(10):
                pg.wait_for_selector(".opt")
                opts = pg.locator(".opt")
                opts.nth(i if q == 0 else 0).click()
                pg.wait_for_timeout(450)
            pg.wait_for_selector("#cta-type:not([hidden])", timeout=5000)
            st = pg.evaluate("""() => { const t = document.getElementById('cta-type'), pr = document.querySelector('#book-cta .price');
              return { txt: t.textContent, vis: !!t.offsetParent, before: !!(t.compareDocumentPosition(pr) & 4),
                       fs: parseFloat(getComputedStyle(t).fontSize), ow: document.documentElement.scrollWidth - innerWidth }; }""")
            check(nm + " 결과 — 유형 한 줄이 가격 위에 보임",
                  st["vis"] and st["before"] and st["txt"].startswith(nm + " — ") and "《기적 말고, 밍기적으로》" in st["txt"], st)
            check(nm + " 결과 — 글씨 14px 이상 · 가로 넘침 0", st["fs"] >= 14 and st["ow"] <= 0, st)
        print("[작심 첫 화면 배너]")
        pg2 = b.new_page(viewport={"width": 390, "height": 844})
        pg2.on("pageerror", lambda e: errs.append(str(e)))
        pg2.clock.set_fixed_time("2026-12-21T18:50:00+09:00")
        pg2.goto("http://127.0.0.1:%d/index.html?tab=make" % PORT)
        pg2.wait_for_timeout(1200)
        t = pg2.evaluate("() => (document.querySelector('.challenge-bar .cb2-t') || {}).textContent || ''")
        check("배너 문구 「새해 30일 약속 · 1/3 정식 오픈 예정」", t == "새해 30일 약속 · 1/3 정식 오픈 예정", t)
        check("자바스크립트 오류 0", not errs, errs[:3])
        b.close()
    srv.shutdown()
    print("\n결과: %d 통과 · %d 실패" % (OK, BAD))
    sys.exit(1 if BAD else 0)


if __name__ == "__main__":
    main()
