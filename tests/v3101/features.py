#!/usr/bin/env python3
"""작심삼공일 v3.10.1 검사 — 초등 집중 : 어른 계약 칩 접기 · 계약서 폼 줄이기

    python3 tests/v3101/features.py             # 정적 검사(+ 가능하면 화면 검사)
    SHOTS=/경로 python3 tests/v3101/features.py  # 390×844 캡처도 저장

① 홈 대상 칩은 초등·청소년만, '어른 계약 보기 ›'로 펼친다. 성인·둘의 내기·?age=univ 링크는 처음부터 펼침.
② 계약서 폼 1단계가 첫 화면에서 시작하고, 전체 길이가 3,300px 이하(이전 3,944px).
③ 미리보기 티켓은 서명 바로 위, 선택 항목(사진 옵션·완주 보너스·화면 스타일·30일 여정)은 접힘, 펼친 상태는 다시 그려도 유지.
④ 접어 둔 칸에 값을 넣어도 계약서가 그대로 만들어진다(성공 기준 25일 · 보너스).
크로미움이 없는 환경(로컬 파이썬만 있는 경우)에서는 화면 검사를 건너뛰고 정적 검사만 합니다.
"""
import sys as _s, os as _o; _s.path.insert(0, _o.path.dirname(_o.path.dirname(_o.path.abspath(__file__))))
from version_pair import version_checks  # v3.10.4 : 정확한 번호 대신 짝 검사
import re
import datetime
import functools
import http.server
import os
import re
import socketserver
import threading
import time

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
PORT = int(os.environ.get("PORT", 8806))
BASE = f"http://127.0.0.1:{PORT}/index.html"
SHOTS = os.environ.get("SHOTS", "")
KST = datetime.timezone(datetime.timedelta(hours=9))
OK = BAD = SKIP = 0
FAILS = []


def check(name, cond, detail=""):
    global OK, BAD
    OK += bool(cond)
    BAD += not cond
    if not cond:
        FAILS.append((name, str(detail)[:260]))
    print(("  ✓ " if cond else "  ✗ ") + name + ("" if cond or not detail else " — " + str(detail)[:240]))


def kst_ms(y, mo, d, h, mi, s=0):
    return int(datetime.datetime(y, mo, d, h, mi, s, tzinfo=KST).timestamp() * 1000)


def clock_script(target_ms):
    off = target_ms - int(time.time() * 1000)
    return """
      (function(){ var RD = Date; window.__off = %d;
        function FD(a,b,c,d,e,f,g){ if (!(this instanceof FD)) return new RD(RD.now() + window.__off).toString();
          var n = arguments.length; if (n === 0) return new RD(RD.now() + window.__off);
          return n === 1 ? new RD(a) : new RD(a,b,c===undefined?1:c,d||0,e||0,f||0,g||0); }
        FD.prototype = RD.prototype; FD.now = function(){ return RD.now() + window.__off; };
        FD.UTC = RD.UTC; FD.parse = RD.parse; window.Date = FD;
      })();
    """ % off


def static_checks():
    js = open(os.path.join(REPO, "app.js"), encoding="utf-8").read()
    css = open(os.path.join(REPO, "style.css"), encoding="utf-8").read()
    sql = open(os.path.join(REPO, "supabase", "jaksim301_v3101_track.sql"), encoding="utf-8").read()
    print("[정적]")
    version_checks(check, "3.10.1", 69, 57)
    check("pack-adult 동작 + 이벤트 2개", "case 'pack-adult':" in js and "track('adult_open')" in js and "track('pack_adult')" in js)
    check("어른 칩 펼침 조건(성인·둘의 내기 링크)", "App.heroFlavor === 'adult' || App.heroFlavor === 'pair'" in js)
    check("AGE_KEYS 4개 그대로(링크 호환)", "var AGE_KEYS = ['elem', 'teen', 'univ', 'work']" in js)
    check("접힘 상태 기억(toggle capture)", "document.addEventListener('toggle'" in js)
    check("CSS 금액 3칸 · 성공 기준 한 줄", ".field .chips.amt-grid" in css and ".pass-det > summary" in css)
    check("SQL 허용 목록에 adult_open·pack_adult", "'adult_open', 'pack_adult'" in sql and "'eco_blog'," in sql)


def browser_checks():
    global SKIP
    try:
        from playwright.sync_api import sync_playwright
    except Exception as e:
        SKIP += 1
        print("[화면 검사 건너뜀] playwright 없음 — %s" % str(e)[:120])
        return
    try:
        with sync_playwright() as p:
            b = p.chromium.launch()
            b.close()
    except Exception as e:
        SKIP += 1
        print("[화면 검사 건너뜀] 크로미움을 띄울 수 없음 — %s" % str(e)[:160])
        return

    class Q(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

    socketserver.TCPServer.allow_reuse_address = True
    srv = socketserver.TCPServer(("127.0.0.1", PORT), functools.partial(Q, directory=REPO))
    threading.Thread(target=srv.serve_forever, daemon=True).start()

    def new_page(b, width=390, at=None):
        ctx = b.new_context(viewport={"width": width, "height": 844})
        pg = ctx.new_page()
        pg.errs = []
        pg.on("pageerror", lambda e: pg.errs.append(str(e)))
        pg.route("**/dvguhjohruxjlynysams.supabase.co/**", lambda r: r.abort())
        if at:
            pg.add_init_script(clock_script(at))
        return pg

    def shot(pg, name):
        if not SHOTS:
            return
        try:
            os.makedirs(SHOTS, exist_ok=True)
            pg.screenshot(path=os.path.join(SHOTS, name + ".png"))
        except Exception:
            pass

    with sync_playwright() as p:
        b = p.chromium.launch()
        at = kst_ms(2026, 12, 15, 10, 0)

        print("[홈 · 대상 칩]")
        pg = new_page(b, 390, at)
        pg.goto(BASE + "?theme=photo", wait_until="load"); pg.wait_for_timeout(1500)
        ages = pg.evaluate("() => [...document.querySelectorAll('[data-act=pack-age]')].map(e => e.dataset.age)")
        check("처음엔 초등·청소년만", ages == ["elem", "teen"], ages)
        check("'어른 계약 보기 ›' 버튼", pg.locator('[data-act="pack-adult"]').count() == 1)
        pg.click('[data-act="pack-adult"]'); pg.wait_for_timeout(300)
        ages = pg.evaluate("() => [...document.querySelectorAll('[data-act=pack-age]')].map(e => e.dataset.age)")
        check("누르면 4개 모두", ages == ["elem", "teen", "univ", "work"], ages)
        check("펼친 뒤 버튼 사라짐", pg.locator('[data-act="pack-adult"]').count() == 0)
        pg.click('[data-act="pack-age"][data-age="work"]'); pg.wait_for_timeout(300)
        check("직장인·부모 추천에 '부모가' 카드", pg.locator('.pack-list [data-adult="1"]').count() >= 2)
        fn = pg.evaluate("() => [localStorage.getItem('jaksim301:fn:adult_open'), localStorage.getItem('jaksim301:fn:pack_adult')]")
        check("이 기기 퍼널에 adult_open·pack_adult", fn == ["1", "1"], fn)
        shot(pg, "v3101-home-open")
        check("JS 오류 0", not pg.errs, pg.errs)
        pg.context.close()
        for q, name in (("?adult=1", "성인 링크"), ("?adult=1&pair=1", "둘의 내기 링크"), ("?age=univ", "?age=univ")):
            pg = new_page(b, 390, at)
            pg.goto(BASE + q + "&theme=photo", wait_until="load"); pg.wait_for_timeout(1300)
            n = pg.locator('[data-act="pack-age"]').count()
            check(name + " → 처음부터 4개 펼침", n == 4 and pg.locator('[data-act="pack-adult"]').count() == 0, n)
            pg.context.close()

        print("[계약서 폼 길이 · 순서]")
        pg = new_page(b, 390, at)
        pg.goto(BASE + "?new=1&theme=photo", wait_until="load"); pg.wait_for_timeout(1500)
        m = pg.evaluate("""() => { const a = document.querySelector('.app.create'), t = a.getBoundingClientRect().top + scrollY;
          const y = s => { const e = document.querySelector(s); return e ? Math.round(e.getBoundingClientRect().top + scrollY - t) : -1; };
          return { total: a.scrollHeight, step1: y('.step-h'), prev: y('.pre-sign .ticket-preview'), sig: y('#signBox'), goal: y('#goalInput') }; }""")
        check("전체 길이 3,300px 이하 (이전 3,944)", m["total"] <= 3300, m)
        check("1단계·약속 입력칸이 첫 화면 안", 0 <= m["step1"] < 844 and 0 <= m["goal"] < 844, m)
        check("미리보기 티켓이 서명 바로 위", 0 < m["prev"] < m["sig"] and m["sig"] - m["prev"] < 600, m)
        closed = pg.evaluate("() => [...document.querySelectorAll('details[data-det]')].filter(d => !d.open).map(d => d.dataset.det).sort()")
        check("새 계약서 기본은 체크형 (v3.11.3) · 사진 옵션은 사진을 고를 때만", closed == ["bonus", "journey", "pass", "theme"] and pg.locator('[data-act="verify"][data-verify="check"]').get_attribute("aria-pressed") == "true" and pg.locator('details[data-det="album"]').count() == 0, closed)
        check("단계 요약(약속 · 체크 · 27일)", "체크 · 27일" in pg.inner_text(".step-h"), pg.inner_text(".step-h"))
        check("추천값이면 추천 상자 숨김", pg.locator(".rec-box").count() == 0)
        check("넘침 0", pg.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth") <= 0)
        shot(pg, "v3101-form-top")
        # 사진 옵션(앨범 허용) 검사는 사진 인증을 직접 고른 뒤에 한다 — 기본이 체크형이라 사진을 골라야 앨범 옵션이 생긴다
        pg.click('[data-act="verify"][data-verify="photo"]'); pg.wait_for_timeout(300)
        check("사진 선택 시 주의 경고 + 앨범 옵션", pg.locator('.warn-note').count() >= 1 and pg.locator('details[data-det="album"]').count() == 1)

        print("[접힌 칸 펼치기 · 값 넣기]")
        pg.click('details[data-det="pass"] > summary'); pg.wait_for_timeout(200)
        pg.click('[data-act="pass"][data-pass="25"]'); pg.wait_for_timeout(300)
        check("성공 기준 25일 고른 뒤에도 펼친 채", pg.evaluate("() => document.querySelector('details[data-det=pass]').open"))
        check("요약 줄 '30일 중 25일'", "30일 중 25일" in pg.inner_text('details[data-det="pass"] > summary'))
        check("추천과 달라지면 추천 상자 보임", pg.locator(".rec-box").count() == 1)
        pg.click('details[data-det="bonus"] > summary'); pg.wait_for_timeout(200)
        pg.click('[data-act="bonus"]'); pg.wait_for_timeout(300)
        check("보너스 고른 뒤에도 펼친 채 · 요약에 보너스", pg.evaluate("() => document.querySelector('details[data-det=bonus]').open") and "보너스" in pg.inner_text(".step-h >> nth=1"))
        pg.click('details[data-det="album"] > summary'); pg.wait_for_timeout(200)
        pg.click('[data-act="allow-album"]'); pg.wait_for_timeout(200)
        pg.click('[data-act="allow-album"]'); pg.wait_for_timeout(200)
        check("앨범 허용 켰다 끄도 펼친 채", pg.evaluate("() => document.querySelector('details[data-det=album]').open"))
        pg.click('[data-act="amount"][data-amt="10000"]'); pg.wait_for_timeout(300)
        d = pg.evaluate("() => { const d = __jaksim.App.draft; return [d.passDays, d.perDay, !!d.bonus, d.allowAlbum]; }")
        check("draft : 25일 · 1만원 · 보너스 · 앨범 꺼짐", d == [25, 10000, True, False], d)
        check("금액 칩 3칸", pg.evaluate("() => getComputedStyle(document.querySelector('.amt-grid')).gridTemplateColumns.split(' ').length") == 3)
        pg.click('details[data-det="journey"] > summary'); pg.wait_for_timeout(200)
        check("30일 여정 펼치면 보임", pg.locator('details[data-det="journey"] .j-card').is_visible())
        shot(pg, "v3101-form-open")
        check("JS 오류 0", not pg.errs, pg.errs)
        pg.context.close()

        print("[티켓 · 성인 폼]")
        pg = new_page(b, 390, at)
        pg.goto(BASE + "?new=1&adult=1&tk=" + "오디션 지원권" + "&theme=receipt", wait_until="load"); pg.wait_for_timeout(1500)
        h = pg.inner_text(".step-h >> nth=1")
        check("보상 단계 요약에 티켓 이름", "오디션 지원권" in h, h)
        check("성인 폼도 미리보기가 서명 위", pg.locator(".pre-sign .ticket-preview").count() == 1)
        check("영수증 테마 요약 '영수증'", "영수증" in pg.inner_text('details[data-det="theme"] > summary'))
        check("JS 오류 0", not pg.errs, pg.errs)
        pg.context.close()
        b.close()


def main():
    static_checks()
    browser_checks()
    print("\n== v3.10.1 점검: %d개 중 실패 %d%s" % (OK + BAD, BAD, " · 건너뜀 %d" % SKIP if SKIP else ""))
    if FAILS:
        for n, d in FAILS:
            print("  ✗", n, "—", d)
    return 0 if BAD == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
