#!/usr/bin/env python3
"""작심삼공일 v3.10.6 검사 — 알림 시각 직접 입력 시 칩 강조

  python3 tests/v3106/features.py

① 알림 설정에서 시각 칸에 칩에 없는 시각(01:00)을 넣으면 칩 강조가 모두 풀리고 저장값도 01:00.
② 칩에 있는 시각(20:00)을 넣으면 그 칩만 강조.
③ 칩을 누르면 시각 칸도 같은 값.
④ 버전 번호 짝(3.10.6 이상) · 자바스크립트 오류 0.
"""
import functools, http.server, json, os, socketserver, sys, threading

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from version_pair import version_checks  # noqa: E402

PORT = int(os.environ.get("PORT", 8839))
OK = BAD = 0


def check(name, cond, detail=""):
    global OK, BAD
    OK += bool(cond); BAD += not cond
    print(("  ✓ " if cond else "  ✗ ") + name + ("" if cond or not detail else " — " + str(detail)[:240]), flush=True)


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


CHIPS = """() => [...document.querySelectorAll('[data-act="remind-time"]')].filter(c => c.classList.contains('on') || c.getAttribute('aria-pressed') === 'true').map(c => c.dataset.time)"""


def main():
    print("[정적]")
    version_checks(check, "3.10.6", 74, 62)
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
        room = "demo301"
        pg.goto("http://127.0.0.1:%d/index.html?room=%s&role=challenger" % (PORT, room), wait_until="load")
        pg.wait_for_timeout(1500)
        # 데모 방은 알림 버튼을 숨기므로, 같은 동작 버튼을 하나 붙여 눌러 알림 설정 창을 연다
        pg.evaluate("() => { const b = document.createElement('button'); b.setAttribute('data-act', 'remind'); b.id = 't-remind'; b.textContent = '알림'; document.getElementById('app').appendChild(b); }")
        pg.evaluate("document.getElementById('t-remind').click()")
        pg.wait_for_selector("#remindTime", timeout=5000)
        print("[알림 시각]")
        check("처음엔 칩 하나만 강조", len(pg.evaluate(CHIPS)) == 1, pg.evaluate(CHIPS))
        def put(v):
            pg.evaluate("v => { const t = document.getElementById('remindTime'); t.value = v; t.dispatchEvent(new Event('change', {bubbles: true})); }", v)
            pg.wait_for_timeout(200)
        def saved():
            raw = pg.evaluate("r => localStorage.getItem('jaksim301:remind:' + r)", room)
            return (json.loads(raw) if raw else {}).get("time")
        put("01:00")
        check("칩에 없는 01:00 → 칩 강조 0개", pg.evaluate(CHIPS) == [], pg.evaluate(CHIPS))
        check("01:00 저장", saved() == "01:00", saved())
        put("20:00")
        check("칩에 있는 20:00 → 20:00 칩만 강조", pg.evaluate(CHIPS) == ["20:00"], pg.evaluate(CHIPS))
        pg.click('[data-act="remind-time"][data-time="07:30"]')
        pg.wait_for_timeout(300)
        check("07:30 칩 누름 → 시각 칸 07:30 · 칩 07:30", pg.input_value("#remindTime") == "07:30" and pg.evaluate(CHIPS) == ["07:30"], (pg.input_value("#remindTime"), pg.evaluate(CHIPS)))
        check("07:30 저장", saved() == "07:30", saved())
        check("자바스크립트 오류 0", not errs, errs[:3])
        b.close()
    srv.shutdown()
    print("\n결과: %d 통과 · %d 실패" % (OK, BAD))
    sys.exit(1 if BAD else 0)


if __name__ == "__main__":
    main()
