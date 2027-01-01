#!/usr/bin/env python3
"""작심삼공일 v3.7.1 — 출시 직전 마감 수정 회귀 검사

    python3 tests/v37/features.py

v3.7.1 에서 고친 것만 다시 확인한다 (앱을 실제로 띄워서 본다).
  1. 「약속」 뒤 조사 — 받침에 따라 은/는 (「…지원」은 / 「…모닝」는)
  2. 30일 뒤 편지 글자 수 — 이모지는 1자, 같은 글자 3번 이상은 2자로 접힘
  3. 이번 주 카드 금액 — '50,000원'이 줄 끝에서 갈라지지 않는다 (360px)
  4. 건너뛰기 확인 시트 — 연속 기록이 '끊긴다'고 알린다 (0일부터 다시 세요 → 없음)
  5. 홈 FAQ — 연속 기록은 끊기고 지난 기록·배지는 남는다고 적혀 있다
  6. 계약서 문의 안내 — '문의처로' (조사가 링크 안에 붙어 '문의처 로'로 벌어지지 않음)
  7. 나무 목표 — '…까지 잎 2장' (단위가 빠지지 않음)
  8. 배지 안내 — '15일 인증 배지까지' (13일차와 헷갈리지 않게)
  9. 버전·캐시 — VERSION 3.7.1 · ?v=45 · SW 캐시 v37-45 가 서로 맞는다
"""
import functools
import http.server
import os
import re
import socketserver
import sys
import threading

from playwright.sync_api import sync_playwright

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
PORT = 8799
BASE = f"http://127.0.0.1:{PORT}/index.html"
OK = BAD = 0


def check(name, cond, detail=""):
    global OK, BAD
    if cond:
        OK += 1
        print("  ✓", name)
    else:
        BAD += 1
        print("  ✗", name, "—", str(detail)[:120])


def click(pg, sel, wait=350):
    el = pg.query_selector(sel)
    if not el:
        return False
    el.dispatch_event("click")
    pg.wait_for_timeout(wait)
    return True


def main():
    jsrc = open(os.path.join(REPO, "app.js"), encoding="utf-8").read()
    html = open(os.path.join(REPO, "index.html"), encoding="utf-8").read()
    sw = open(os.path.join(REPO, "sw.js"), encoding="utf-8").read()

    print("[정적]")
    mv = re.search(r"VERSION: '(\d+)\.(\d+)(?:\.(\d+))?'", jsrc)
    qv = re.search(r"app\.js\?v=(\d+)", html).group(1)
    cm = re.search(r"var CACHE = 'jaksim301-v(\d+)-(\d+)'", sw)
    mvv = tuple(int(x or 0) for x in mv.groups()) if mv else (0, 0, 0)
    check("버전 3.7.1 이상 · 자원 v" + qv + " · SW 캐시 일치",
          bool(mv) and mvv >= (3, 7, 1)
          and int(qv) >= 45 and f"style.css?v={qv}" in html
          and bool(cm) and cm.group(2) == qv and int(cm.group(1)) >= 37
          and f"./app.js?v={qv}" in sw, (mv and mv.group(0), qv))
    check("「…」 뒤 조사는 받침을 본다 (josaOnly)", "josaOnly(" in jsrc and "'」는 이렇게" not in jsrc)
    check("편지 글자 수는 코드 포인트 기준", "Array.from(cleanLetter(s)" in jsrc)
    check("'0일부터 다시 세요' 문구 제거", "0일부터 다시 세요" not in jsrc)
    check("금액 nowrap 유틸(.nw)", ".nw { white-space: nowrap; }" in open(os.path.join(REPO, "style.css"), encoding="utf-8").read())

    class Q(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

    socketserver.TCPServer.allow_reuse_address = True
    srv = socketserver.TCPServer(("127.0.0.1", PORT), functools.partial(Q, directory=REPO))
    threading.Thread(target=srv.serve_forever, daemon=True).start()

    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(viewport={"width": 360, "height": 800})
        pg = ctx.new_page()
        # v3.8 : 이번 주 카드는 일요일에만 뜨므로 날짜를 고정한다 (실행 요일에 상관없이 검사)
        from datetime import datetime as _dt
        pg.clock.set_fixed_time(_dt(2026, 12, 6, 10, 0, 0))
        errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.route("**/dvguhjohruxjlynysams.supabase.co/**", lambda r: r.abort())

        print("[오늘 · 이번 주 카드]")
        pg.goto(BASE + "?room=demo301&demo=photo&role=challenger", wait_until="load")
        pg.wait_for_timeout(800)
        # v3.7.4 : 이번 주 카드는 일요일(KST)에만 보임 — 요일과 상관없이 검사하도록 가장 최근 일요일 정오(KST)로 시계를 맞춘 별도 탭에서 확인
        import datetime as _dt
        _k = _dt.datetime.utcnow() + _dt.timedelta(hours=9)
        _sun = (_k - _dt.timedelta(days=(_k.weekday() + 1) % 7)).replace(hour=12, minute=0, second=0, microsecond=0) - _dt.timedelta(hours=9)
        # 2026-12-27 : Playwright 시계는 컨텍스트 단위라 같은 ctx 에서 wpg 시계를 바꾸면 pg 의 고정 시계(12/6)까지 덮어썼다
        # → 일요일이 지날수록 데모 방(11/24 시작)이 30일을 넘겨 over 가 되고 배지 안내·나무 목표·guide 가 사라졌다. 별도 컨텍스트에서 연다.
        wctx = b.new_context(viewport={"width": 360, "height": 800})
        wpg = wctx.new_page()
        wpg.route("**/dvguhjohruxjlynysams.supabase.co/**", lambda r: r.abort())
        wpg.clock.set_system_time(_sun.strftime("%Y-%m-%dT%H:%M:%SZ"))
        wpg.goto(BASE + "?room=demo301&demo=photo&role=challenger", wait_until="load")
        wpg.wait_for_timeout(800)
        nw = wpg.evaluate("""() => {
          const s = document.querySelector('.wc-d .nw'); if (!s) return null;
          const r = s.getBoundingClientRect();
          return {w: Math.round(r.width), h: Math.round(r.height), ws: getComputedStyle(s).whiteSpace, txt: s.textContent};
        }""")
        check("이번 주 금액이 한 줄 (50,000원)", nw and nw["ws"] == "nowrap" and nw["h"] <= 20, nw)
        wctx.close()
        tip = pg.inner_text(".ms-tip") if pg.query_selector(".ms-tip") else ""
        check("배지 안내 '15일 인증 배지까지'", "인증 배지까지" in tip, tip)
        goal = pg.inner_text(".grow-goals") if pg.query_selector(".grow-goals") else ""
        check("나무 목표 '…까지 잎 N장'", "까지 잎" in goal, goal)

        print("[건너뛰기 시트]")
        click(pg, '[data-act="skip"]', 500)
        st = pg.inner_text("#sheet")
        check("건너뛰기 시트에 '0일부터' 없음", "0일부터" not in st, st[:90])
        check("연속이 끊긴다는 문구가 코드에 있다", "기록은 여기서 끊겨요" in jsrc)
        click(pg, '[data-act="close"]', 300)

        print("[이렇게 찍어요 · 조사]")
        # v3.10.0 : 데모 약속이 '매일 책 20분 읽기'(받침 없음)로 바뀌었다 — 받침 없음 '는' + 받침 있음 '은' 둘 다 본다
        click(pg, '[data-act="guide"]', 500)
        gt = pg.inner_text("#sheet")
        check("「…읽기」는 (받침 없음)", "읽기」는" in gt, gt[:80])
        pg.keyboard.press("Escape")
        pg.wait_for_timeout(300)
        lead = pg.evaluate("""() => { const r = window.__jaksim.roomState(); r.cfg.goal = '한 달 미라클 모닝 지원';
            document.querySelector('[data-act="guide"]').click(); const e = document.querySelector('#sheet .slead'); return e ? e.innerText : ''; }""")
        check("「…지원」은 (받침)", "지원」은" in lead, lead)
        pg.keyboard.press("Escape")
        pg.wait_for_timeout(300)

        print("[계약서 · 문의 안내]")
        pg.goto(BASE + "?room=demo301&demo=photo&role=challenger&tab=contract", wait_until="load")
        pg.wait_for_timeout(700)
        line = pg.evaluate("() => [...document.querySelectorAll('.fineprint')].map(e => e.innerText).filter(t => t.includes('문의처'))[0]")
        check("'문의처로' (조사가 붙어 있음)", bool(line) and "문의처로" in line, line)
        link = pg.evaluate("() => { const a = document.querySelector('a.mail-link'); return a ? a.innerText : null }")
        check("링크 글자도 '문의처로'", link == "문의처로", link)

        print("[편지 글자 수]")
        pg.goto(BASE + "?new=1", wait_until="load")
        pg.wait_for_timeout(700)
        click(pg, '[data-act="creator"][data-who="challenger"]')
        ta = pg.query_selector("#letterInput")
        if ta:
            # 이모지 40개(서로 다르게) + 한글 10자 → 50자
            emo = "".join(chr(0x1F600 + i) for i in range(40))
            pg.fill("#letterInput", emo + "가나다라마바사아자차")
            pg.dispatch_event("#letterInput", "input")
            pg.wait_for_timeout(350)
            cnt = pg.inner_text("#letterInputN")
            check("이모지는 1자로 센다 (50 / 200자)", "50 / 200자" in cnt, cnt)
            pg.fill("#letterInput", "가" * 300)
            pg.dispatch_event("#letterInput", "input")
            pg.wait_for_timeout(350)
            rep = pg.inner_text("#letterInputN")
            check("같은 글자 300번은 2자로 접힘", "2 / 200자" in rep, rep)
        else:
            check("편지 칸이 있다", False, "no #letterInput")

        print("[홈 FAQ]")
        pg.goto(BASE, wait_until="load")
        pg.wait_for_timeout(700)
        faq = pg.evaluate("() => document.querySelector('.faq').textContent")
        check("FAQ: 끊기지만 기록·배지는 남는다", "끊기지만" in faq and "그대로 남아요" in faq, faq[-120:])

        check("페이지 오류 0", not errs, errs[:2])
        b.close()
    srv.shutdown()

    print("\n" + "-" * 56)
    print(f" 통과 {OK} · 실패 {BAD}")
    print("-" * 56)
    return 1 if BAD else 0


if __name__ == "__main__":
    sys.exit(main())
