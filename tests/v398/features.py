#!/usr/bin/env python3
"""작심삼공일 v3.9.8 검사 — 최대 금액 산출 괄호·계산식 · 마감 시각 '오늘 밤 12시까지'

    python3 tests/v398/features.py             # 결과만
    SHOTS=/경로 python3 tests/v398/features.py  # 390×844 캡처도 저장

드림보트 리뷰 2건(@withdaeng · @chia) 반영 확인
  · 저금통 '최대 84,000원' 옆에 (남은 18일 모두 채우면) — 숫자가 어디서 나왔는지
  · 그 아래 계산식 '지금 30,000원 + 남은 18일 × 하루 3,000원' — 합이 실제 최대 금액과 같다
  · 서명 요약 2단계 '최대 금액' 도 같은 괄호 (새 계약은 '남은 30일 모두 채우면')
  · 하루 0원 보상 티켓 계약에는 금액 괄호가 붙지 않는다
  · 영수증 스킨 '남은 18일 최대 54,000 (18일 × 3,000원)'
  · 카운트다운 '오늘 인증 마감까지 6시간 35분' 옆에 '(오늘 밤 12시까지)' (자정 직전에도 유지)
Supabase 는 막고(오프라인) 기기 저장만으로 확인한다. 시각은 Date 를 덮어써 앞당긴다(window.__off).
"""
import datetime
import functools
import http.server
import os
import re
import socketserver
import threading
import time
from playwright.sync_api import sync_playwright

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
PORT = int(os.environ.get("PORT", 8803))
BASE = f"http://127.0.0.1:{PORT}/index.html"
SHOTS = os.environ.get("SHOTS", "")
KST = datetime.timezone(datetime.timedelta(hours=9))
OK = BAD = 0
FAILS = []


def check(name, cond, detail=""):
    global OK, BAD
    OK += bool(cond)
    BAD += not cond
    if not cond:
        FAILS.append((name, str(detail)[:260]))
    print(("  ✓ " if cond else "  ✗ ") + name + ("" if cond or not detail else " — " + str(detail)[:240]))


def shot(pg, name):
    if not SHOTS:
        return
    try:
        os.makedirs(SHOTS, exist_ok=True)
        pg.screenshot(path=os.path.join(SHOTS, name + ".png"), full_page=False)
    except Exception:
        pass


def click(pg, sel):
    return pg.evaluate("(s) => { const e = document.querySelector(s); if (!e) return false;"
                       " e.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true})); return true; }", sel)


def txt(pg, sel):
    return pg.evaluate("(s) => { const e = document.querySelector(s); return e ? e.innerText : ''; }", sel)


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


def new_page(b, width=390, at=None):
    ctx = b.new_context(viewport={"width": width, "height": 844})
    pg = ctx.new_page()
    pg.errs = []
    pg.on("pageerror", lambda e: pg.errs.append(str(e)))
    pg.route("**/dvguhjohruxjlynysams.supabase.co/**", lambda r: r.abort())
    if at:
        pg.add_init_script(clock_script(at))
    return pg


def drop(pg):
    """샌드박스에서 컨텍스트를 쌓아 두면 브라우저가 죽는다 — 화면 하나 끝나면 닫는다."""
    try:
        pg.context.close()
    except Exception:
        pass


def overflow(pg):
    return pg.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")


def money(s):
    """'280,000' → 280000 · '10,000' → 10000"""
    return int(re.sub(r"[^0-9]", "", s))


def make_room(pg, ticket=None):
    """체크 인증 계약을 만들고 방 번호를 돌려준다 (기본 하루 5,000원 · 서명 없이)."""
    pg.goto(BASE + "?new=1&theme=photo", wait_until="load")
    pg.evaluate("() => { try { localStorage.removeItem('jaksim301:draft'); } catch (e) {} }")
    pg.goto(BASE + "?new=1&theme=photo", wait_until="load")
    pg.wait_for_timeout(500)
    click(pg, '[data-act="verify"][data-verify="check"]')
    pg.wait_for_timeout(150)
    click(pg, 'button[data-act="startday"][data-start="0"]')
    click(pg, 'button[data-act="consent-toggle"]')
    pg.wait_for_timeout(150)
    if ticket:
        click(pg, '[data-act="ticket-toggle"]')
        pg.wait_for_timeout(200)
        pg.fill("#ticketInput", ticket)
        pg.wait_for_timeout(100)
    pg.fill("#nameChallenger", "지우")
    pg.fill("#nameSponsor", "엄마")
    click(pg, 'button[data-act="create-nosig"]')
    pg.wait_for_timeout(1100)
    # 서버를 막아 두었으니 '기기에 저장'된 방 번호를 앱에서 직접 받는다
    return pg.evaluate("window.__jaksim.App.created && window.__jaksim.App.created.id")


def enter(pg, room, role="challenger"):
    pg.goto(BASE + f"?room={room}&role={role}&theme=photo", wait_until="load")
    pg.wait_for_timeout(1300)
    if pg.query_selector('[data-act="takeover"]'):
        click(pg, '[data-act="takeover"]')
        pg.wait_for_timeout(250)
        click(pg, '[data-act="takeover-yes"]')
        pg.wait_for_timeout(900)


def main():
    class Q(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

    socketserver.TCPServer.allow_reuse_address = True
    srv = socketserver.TCPServer(("127.0.0.1", PORT), functools.partial(Q, directory=REPO))
    threading.Thread(target=srv.serve_forever, daemon=True).start()

    js = open(os.path.join(REPO, "app.js"), encoding="utf-8").read()
    idx = open(os.path.join(REPO, "index.html"), encoding="utf-8").read()
    sw = open(os.path.join(REPO, "sw.js"), encoding="utf-8").read()
    readme = open(os.path.join(REPO, "README.md"), encoding="utf-8").read()
    css = open(os.path.join(REPO, "style.css"), encoding="utf-8").read()

    print("[정적 · 버전]")
    check("VERSION 3.9.9 이상 · index ?v= 두 곳 · CSS 같은 번호",
          tuple(map(int, re.search(r"VERSION: '([\d.]+)'", js).group(1).split("."))) >= (3, 9, 9)
          and (lambda q: idx.count("app.js?v=" + q) == 2 and "style.css?v=" + q in idx)(re.search(r"app\.js\?v=(\d+)", idx).group(1)))
    check("sw : CACHE · 프리캐시 번호가 index 와 같다",
          (lambda q: re.search(r"var CACHE = 'jaksim301-v3\d+-" + q + "'", sw) is not None and "'./app.js?v=" + q + "'" in sw
           and "'./style.css?v=" + q + "'" in sw)(re.search(r"app\.js\?v=(\d+)", idx).group(1)))
    check("README v3.9.9 · 이번 절 + 지난 절",
          readme.startswith("# 작심삼공일 (jaksim301) — v3.")
          and "## v3.9.9 — 보상 규칙 한 문장" in readme
          and "## v3.9.7 — 한 줄 후기 벽 · 후기 모달" in readme)

    print("[정적 · 코드]")
    check("최대 금액 헬퍼 maxMoney · maxNote · maxCalc",
          "function maxMoney(" in js and "function maxNote(" in js and "function maxCalc(" in js)
    check("저금통 : 최대 금액 옆 괄호 + 계산식 줄",
          'maxNote(rs) ? \' <em class="mx-note">(' in js and 'class="pot-calc"' in js and "maxCalc(rs)" in js)
    check("서명 요약 : '최대 금액' 줄도 같은 괄호",
          "<span>최대 금액</span>" in js and "maxNote(rs)" in js)
    check("카운트다운 : cd-when '(오늘 밤 12시까지)' (cd-txt 만 초마다 갱신)",
          'class="cd-when">(오늘 밤 12시까지)' in js
          and "el.textContent = (urgent ? '자정까지 ' : '오늘 인증 마감까지 ') + fmtDur(ms);" in js)
    check("보상 티켓(하루 0원)은 저금통 금액 줄을 쓰지 않는다",
          "if (isTicket(rs)) {" in js.split("function potBlock(rs)")[1][:400])
    check("CSS : .mx-note · .pot-calc · .cd-when", ".mx-note {" in css and ".pot-calc {" in css and ".cd-when {" in css)
    check("영수증 스킨도 같은 괄호 (rc-line)", "remaining + '일 × ' + won(cfg.perDay) + '원" in js)

    with sync_playwright() as p:
        b = p.chromium.launch()

        # ---------- 1. 데모 방(13일차 · 10일 인증 · 하루 3,000원) : 84,000원 ----------
        print("[데모 방 · 저금통 최대 금액]")
        pg = new_page(b, 390, kst_ms(2026, 12, 15, 9, 0))
        pg.goto(BASE + "?room=demo301&theme=photo", wait_until="load")
        pg.wait_for_timeout(1600)
        foot = txt(pg, ".pot .pot-foot")
        calc = txt(pg, ".pot .pot-calc")
        check("저금통 최대 84,000원 (남은 18일 모두 채우면)",
              "최대 84,000원" in foot and "(남은 18일 모두 채우면)" in foot, foot)
        check("계산식 '지금 30,000원 + 남은 18일 × 하루 3,000원'",
              calc.strip() == "지금 30,000원 + 남은 18일 × 하루 3,000원", calc)
        mx = re.search(r"최대 ([\d,]+)원", foot)
        m = re.search(r"지금 ([\d,]+)원 \+ 남은 (\d+)일 × 하루 ([\d,]+)원", calc)
        check("계산이 맞는다 — 지금 + 남은 날 × 하루 금액 = 최대",
              bool(mx and m) and money(mx.group(1)) == money(m.group(1)) + int(m.group(2)) * money(m.group(3)),
              (mx.group(1) if mx else None, m.groups() if m else None))
        check("13일차 · 10일 인증 표시 그대로", "목표 27일 중 10일" in foot, foot)
        shot(pg, "p01-pot-demo")

        print("[마감 시각 병기]")
        cd = txt(pg, ".countdown")
        when = txt(pg, ".countdown .cd-when")
        check("'오늘 인증 마감까지 …' 남은 시간", re.search(r"오늘 인증 마감까지 \d+시간", cd) is not None, cd)
        check("옆에 '(오늘 밤 12시까지)'", when.strip() == "(오늘 밤 12시까지)", when)
        check("390 · 넘침 0 · JS 오류 0", overflow(pg) <= 0 and not pg.errs, (overflow(pg), pg.errs))
        shot(pg, "p02-countdown")
        drop(pg)

        # 응원자(엄마) 화면에도 같은 문구
        pg2 = new_page(b, 390, kst_ms(2026, 12, 15, 9, 0))
        enter(pg2, "demo301", "sponsor")
        check("엄마 화면도 '오늘 밤 12시까지'", "오늘 밤 12시까지" in txt(pg2, ".countdown"), txt(pg2, ".countdown"))
        drop(pg2)

        # 자정 직전에도 남은 초와 함께 유지
        pg3 = new_page(b, 390, kst_ms(2026, 12, 15, 23, 59, 18))
        pg3.goto(BASE + "?room=demo301&theme=photo", wait_until="load")
        pg3.wait_for_timeout(1800)
        u = pg3.evaluate("(document.querySelector('[data-countdown] .cd-txt') || {}).textContent || ''")
        check("자정 직전 '자정까지 00:00:3x' 그대로", re.search(r"자정까지 00:00:[34]\d", u) is not None, u)
        check("자정 직전에도 '오늘 밤 12시까지'", "오늘 밤 12시까지" in txt(pg3, ".countdown"), txt(pg3, ".countdown"))
        check("JS 오류 0 (390)", not pg3.errs, pg3.errs)
        drop(pg3)

        # ---------- 2. 새 계약 (하루 5,000원) : 150,000원 ----------
        print("[새 계약 · 저금통 + 서명 요약]")
        pg4 = new_page(b, 390, kst_ms(2026, 12, 15, 9, 0))
        room = make_room(pg4)
        enter(pg4, room, "challenger")
        foot4 = txt(pg4, ".pot .pot-foot")
        calc4 = txt(pg4, ".pot .pot-calc")
        check("새 계약 최대 150,000원 (남은 30일 모두 채우면)",
              "최대 150,000원" in foot4 and "(남은 30일 모두 채우면)" in foot4, foot4)
        check("아직 모은 돈이 없으면 '지금 0원'을 넣지 않는다", calc4.strip() == "남은 30일 × 하루 5,000원", calc4)
        pg4.evaluate("() => { const e = document.querySelector('[data-act=\"sign-open\"]'); if (e) e.click(); }")
        pg4.wait_for_timeout(500)
        click(pg4, '[data-act="pledge-next"]')
        pg4.wait_for_timeout(500)
        ss = txt(pg4, "#sheet .sign-sum")
        check("서명 2단계 '최대 금액 150,000원 (남은 30일 모두 채우면)'",
              "최대 금액" in ss and "150,000원 (남은 30일 모두 채우면)" in ss, ss)
        check("저금통과 서명 요약 금액이 같다",
              re.findall(r"150,000원", foot4) and "150,000원 (남은 30일 모두 채우면)" in ss)
        check("390 · 서명 시트 넘침 0 · JS 오류 0", overflow(pg4) <= 0 and not pg4.errs, (overflow(pg4), pg4.errs))
        shot(pg4, "p03-pledge")
        drop(pg4)

        # ---------- 3. 보상 티켓(하루 0원) ----------
        print("[보상 티켓]")
        pg5 = new_page(b, 390, kst_ms(2026, 12, 15, 9, 0))
        room5 = make_room(pg5, ticket="새 자전거 타기")
        enter(pg5, room5, "challenger")
        body5 = txt(pg5, ".pot")
        check("보상 티켓 카드 · '보상 티켓'", "보상 티켓" in body5, body5)
        check("금액 괄호가 붙지 않는다", "(남은" not in body5 and "최대" not in body5, body5)
        check("JS 오류 0 (티켓)", not pg5.errs, pg5.errs)
        drop(pg5)

        # ---------- 4. 영수증 스킨 ----------
        print("[영수증 스킨]")
        pg7 = new_page(b, 390, kst_ms(2026, 12, 15, 9, 0))
        pg7.goto(BASE + "?room=demo301&theme=receipt", wait_until="load")
        pg7.wait_for_timeout(1600)
        rc = pg7.evaluate("""() => { const e = [...document.querySelectorAll('.rc-line')].find(x => x.innerText.includes('최대')); return e ? e.innerText : ''; }""").replace("\n", " ")
        check("영수증 '남은 18일 최대 54,000 (18일 × 3,000원)'",
              "남은 18일" in rc and "최대 54,000" in rc and "(18일 × 3,000원)" in rc, rc)
        check("영수증 스킨도 '(오늘 밤 12시까지)'", "(오늘 밤 12시까지)" in txt(pg7, ".countdown"), txt(pg7, ".countdown"))
        check("영수증 스킨 넘침 0 · JS 오류 0", overflow(pg7) <= 0 and not pg7.errs, (overflow(pg7), pg7.errs))
        shot(pg7, "p05-receipt")
        drop(pg7)

        # ---------- 5. 360px ----------
        print("[360px]")
        pg6 = new_page(b, 360, kst_ms(2026, 12, 15, 9, 0))
        pg6.goto(BASE + "?room=demo301&theme=photo", wait_until="load")
        pg6.wait_for_timeout(1600)
        over6 = overflow(pg6)
        wide = pg6.evaluate("""() => {
          const vw = document.documentElement.clientWidth, out = [];
          document.querySelectorAll('.pot-foot, .pot-calc, .countdown, .countdown .cd-when').forEach(el => {
            const r = el.getBoundingClientRect();
            if (r.right > vw + 2 || r.left < -2) out.push((el.className || el.tagName) + ' ' + Math.round(r.left) + '~' + Math.round(r.right));
          });
          return out;
        }""")
        check("360 · 홈 가로 넘침 0", over6 <= 0, over6)
        check("360 · 저금통 괄호·계산식·마감 문구가 화면 안", wide == [], wide)
        check("360 · 여전히 최대 84,000원 + 오늘 밤 12시까지",
              "최대 84,000원" in txt(pg6, ".pot .pot-foot") and "오늘 밤 12시까지" in txt(pg6, ".countdown"))
        check("360 · JS 오류 0", not pg6.errs, pg6.errs)
        shot(pg6, "p04-360")
        drop(pg6)

        b.close()

    print("\n== v3.9.8 점검: %d개 중 실패 %d" % (OK + BAD, BAD))
    if FAILS:
        for n, d in FAILS:
            print("   - " + n + (" — " + d if d else ""))
        raise SystemExit(1)


if __name__ == "__main__":
    main()
