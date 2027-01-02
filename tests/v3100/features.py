#!/usr/bin/env python3
"""작심삼공일 v3.10.0 검사 — 데모 시드 정합 · 서명 전 상태 · 보관 400일 · FAQ 접근성

    python3 tests/v3100/features.py             # 정적 검사(+ 가능하면 화면 검사)
    SHOTS=/경로 python3 tests/v3100/features.py  # 390×844 캡처도 저장

① 데모 방(demo301)이 제품과 같은 설정을 쓴다 — 초등 프리셋(매일 책 20분 · 하루 3,000원 · 27일),
   13일차 · 10일 인증 · 두 사람 서명 완료. 춤 연습 때 남은 칭찬 문구도 책 읽기로.
② 서명 전에는 인증·확인 도장이 막히고, '서명 없이 만들기' 결과 화면도 그 상태를 숨기지 않는다.
③ 보관 기간은 400일 하나 — '계약 종료 후 1년'·'서버 자동 삭제 설정 적용 후' 같은 다른 표기가 없다.
④ FAQ 열림/닫힘 표시(+ · −)는 aria-hidden 장식 — 접근성 트리에 '＋＋＋…'로 읽히지 않는다.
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
PORT = int(os.environ.get("PORT", 8805))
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
    idx = open(os.path.join(REPO, "index.html"), encoding="utf-8").read()
    sw = open(os.path.join(REPO, "sw.js"), encoding="utf-8").read()
    css = open(os.path.join(REPO, "style.css"), encoding="utf-8").read()
    readme = open(os.path.join(REPO, "README.md"), encoding="utf-8").read()
    privacy = open(os.path.join(REPO, "privacy.html"), encoding="utf-8").read()
    terms = open(os.path.join(REPO, "terms.html"), encoding="utf-8").read()

    print("[정적 · 버전]")
    version_checks(check, "3.10.0", 68, 56)
    check("README v3.10.0 (이번 절 + 지난 절)", readme.startswith("# 작심삼공일 (jaksim301) — v3.")
          and "## v3.10.0 — 데모 시드 정합" in readme and "## v3.9.9 — 보상 규칙 한 문장" in readme)
    check("구현 기록 docs/V3100_CHANGES.md", os.path.getsize(os.path.join(REPO, "docs", "V3100_CHANGES.md")) > 1000)

    print("[정적 · ① 데모 시드]")
    seed = js[js.find("seedDemo: function"):]
    seed = seed[:seed.find("function deriveNow")]
    check("목표·금액이 초등 프리셋 그대로", "goal: '매일 책 20분 읽기'" in seed and "perDay: 3000" in seed
          and "passDays: 27" in seed and "days: 30" in seed)
    check("두 사람 서명을 미리 넣는다",
          "k: 'sign', role: 'challenger', sig: 'demo/sign-1.png'" in seed
          and "k: 'sign', role: 'sponsor', sig: 'demo/sign-2.png'" in seed)
    check("13일차(오늘) · 인증 10일 · 건너뜀 2일", "addDays(today, -12)" in seed and "i <= 12" in seed
          and "10: '새 책 첫 장'" in seed and "skippedDays = { 5: 1, 9: 1 }" in seed)
    check("춤 연습 잔재가 없다", "춤 연습" not in js and "폼 체크" not in js and "새 안무" not in js)
    check("시드 버전이 다르면 같은 날에도 다시 시드", "var SEED_V = 'v3.11.6'" in js
          and "seedV !== seedTag" in js and "'jaksim301:demo:v'" in js)
    # v3.11.6 : 기본 데모는 체크형, 사진형은 &demo=photo — 시드 종류까지 버전에 붙인다
    check("데모 시드 종류(체크/사진)도 다시 시드 조건에 들어간다", "SEED_V + ':' + (isPhotoDemo() ? 'photo' : 'check')" in js
          and "verify: photoDemo ? 'photo' : 'check'" in js)
    check("칭찬 문구도 책 읽기", "도서관 책 골라 온 것 멋졌어" in seed and "친구 앞에서도 소리 내어 읽었구나" in seed)

    print("[정적 · ② 서명 전 상태]")
    check("아이 인증은 서명 전에 막힌다 (firstSignSheet)",
          "if (App.role === 'challenger' && !signedRole(rs, 'challenger')) {" in js
          and "App.pendingCheck = true;\n      firstSignSheet();" in js)
    check("부모 확인 도장도 서명 전에 막힌다",
          "App.role === 'sponsor' && !signedRole(rs, 'sponsor')" in js and "firstSignSheet(); return; }" in js)
    check("서명 전에는 사진·메모를 버린다", "서명 없이는 인증·도장을 남기지 않는다" in js)
    check("'서명 없이 만들기' 결과가 서명 전임을 밝힌다",
          "unsigned: !useSig" in js and "'계약서를 만들었어요 · 아직 서명 전'" in js
          and "서명은 두 사람이 첫 인증·첫 확인 도장 바로 전에 해요. 그때까지는 기록이 쌓이지 않아요." in js)
    check("만들기 화면 버튼 아래 같은 안내 한 줄", 'class="fineprint nosig-note"' in js)

    print("[정적 · ③ 보관 400일]")
    check("privacy : '계약 종료 후 1년' 없음", "계약 종료 후 1년" not in privacy and "약 계약 종료 후 1년" not in privacy)
    check("privacy : '서버 자동 삭제 설정 적용 후' 없음", "서버 자동 삭제 설정 적용 후" not in privacy)
    check("privacy : '마지막 기록 뒤 400일' · 매일 자동 삭제", "마지막 기록 뒤 400일" in privacy
          and "400일이 지난 계약과 그 사진은 서버가 매일 자동으로 지웁니다" in privacy)
    check("terms : '400일' + '서버 설정 적용 후' 없음", "마지막 기록 뒤 400일이 지나면" in terms
          and "서버 설정 적용 후" not in terms)
    check("앱 동의 요약도 400일 · '지우면 바로 삭제' 단정 없음", "마지막 기록 뒤 최대 400일" in js and "지우면 바로 삭제" not in js)
    check("1년·365일 같은 다른 기간 표기가 없다", "1년" not in privacy and "1년" not in terms and "365일" not in privacy)

    print("[정적 · ④ FAQ 접근성]")
    check("FAQ 가상 요소 '+' 표시를 없앴다", '.faq summary::after' not in css and '.faq .faq-list > details > summary::after' not in css)
    check("장식은 aria-hidden span", 'function faqMark()' in js and 'class="fx" aria-hidden="true"' in js)
    check("모든 FAQ summary 가 faqMark() 를 쓴다", js.count("faqMark()") >= 10)
    check("CSS : .fx 열림/닫힘 전환", ".faq summary .fx-m { display: none; }" in css
          and ".faq details[open] > summary .fx-m { display: inline; }" in css)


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

        print("[화면 · 데모 방 390]")
        pg = new_page(b, 390, kst_ms(2026, 12, 15, 9, 0))
        pg.goto(BASE + "?room=demo301&theme=photo", wait_until="load")
        pg.wait_for_timeout(1800)
        body = pg.evaluate("() => document.body.innerText")
        check("목표가 '매일 책 20분 읽기'", "매일 책 20분 읽기" in body, body[:120])
        check("'아직 서명 전'·'부모 서명 전'이 없다", "서명 전" not in body)
        check("오늘 3,000원 채우기", "3,000원" in body and "10,000원" not in body)
        foot = pg.evaluate("() => (document.querySelector('.pot .pot-foot') || {}).innerText || ''")
        calc = pg.evaluate("() => (document.querySelector('.pot .pot-calc') || {}).innerText || ''")
        check("저금통 최대 84,000원 (남은 18일 모두 채우면)", "최대 84,000원" in foot and "(남은 18일 모두 채우면)" in foot, foot)
        check("계산식 '지금 30,000원 + 남은 18일 × 하루 3,000원'",
              calc.strip() == "지금 30,000원 + 남은 18일 × 하루 3,000원", calc)
        check("13일차 · 목표 27일 중 10일", "13일차" in body and "목표 27일 중 10일" in foot, foot)
        check("넘침 0 · JS 오류 0", pg.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth") <= 0 and not pg.errs,
              pg.errs)
        shot(pg, "v3100-demo")
        pg.context.close()

        print("[화면 · FAQ 접근성 390]")
        pg2 = new_page(b, 390, kst_ms(2026, 12, 15, 9, 0))
        pg2.goto(BASE + "?tab=info&theme=photo", wait_until="load")  # v3.10.4 : FAQ 는 「후기·안내」 칸
        pg2.wait_for_timeout(1600)
        # 화면 글자(innerText)에는 장식 '+'가 보이는 게 맞다 — 낭독기가 읽는 접근성 트리(aria snapshot)로 본다 (접힘·펼침 둘 다)
        snap1 = pg2.locator(".faq-acc").aria_snapshot()
        pg2.click(".faq-acc > summary"); pg2.wait_for_timeout(300)
        snap2 = pg2.locator(".faq-acc").aria_snapshot()
        names = [l.strip() for l in (snap1 + "\n" + snap2).splitlines() if l.strip()]
        check("FAQ summary 이름에 '+'·'−'가 없다 (접근성 트리 · 바깥 줄 + 질문 8개)",
              len([n for n in names if n.startswith("- group:")]) >= 9 and all("+" not in n and "−" not in n for n in names), names[:4])
        fx = pg2.evaluate("""() => [...document.querySelectorAll('.faq summary .fx')].map(e => e.getAttribute('aria-hidden'))""")
        check("장식 10개가 모두 aria-hidden", len(fx) == 10 and set(fx) == {"true"}, fx)  # v3.11.8 : FAQ 9가지(+ 요약 1)
        check("화면에는 + 가 그대로 보인다", pg2.evaluate("""() => [...document.querySelectorAll('.faq summary .fx-p')].filter(e => e.offsetParent !== null).length""") >= 1)
        shot(pg2, "v3100-faq")
        pg2.context.close()

        print("[화면 · 서명 없이 만들기]")
        pg3 = new_page(b, 390, kst_ms(2026, 12, 15, 9, 0))
        pg3.goto(BASE + "?new=1&theme=photo", wait_until="load")
        pg3.wait_for_timeout(1500)
        note = pg3.evaluate("() => (document.querySelector('.nosig-note') || {}).innerText || ''")
        check("만들기 화면에 서명 전 안내", "첫 인증·첫 확인 도장 때 서명" in note, note)
        shot(pg3, "v3100-nosig-note")
        pg3.context.close()
        b.close()


def main():
    static_checks()
    browser_checks()
    print("\n== v3.10.0 점검: %d개 중 실패 %d%s" % (OK + BAD, BAD, " · 건너뜀 %d" % SKIP if SKIP else ""))
    if FAILS:
        for n, d in FAILS:
            print("  ✗", n, "—", d)
    return 0 if BAD == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
