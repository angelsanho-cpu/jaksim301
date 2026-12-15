#!/usr/bin/env python3
"""작심삼공일 v3.9.6 검사 — 체크 인증 문구 · 이름 빈칸 · 최대 금액 계산식

    python3 tests/v396/features.py            # 결과만
    SHOTS=/경로 python3 tests/v396/features.py  # 390×844 캡처도 저장

Supabase 는 막고(오프라인) 기기 저장만으로 확인한다.
  · 체크 인증 : 인증 창·동의 카드·수첩·계약서에 카메라·사진 문구 0건 (사진 계약은 그대로)
  · 동의      : 체크하는 즉시 '동의해 주세요' 오류가 사라진다
  · 이름      : value 가 아닌 placeholder · 비운 채 만들면 그 칸에서 막고 초점
  · 계산식    : 하루 금액 × 30일 + 완주 보너스 = 최대 ○○원 (미리보기와 같은 금액)
  · 서명 안내 : 링크를 연 아이 화면 위에 '아직 서명 전' 안내 (v3.9.0 규칙 그대로)
  · 레이아웃  : 390 · 360 가로 넘침 0 · 누를 수 있는 것 44px
"""
import functools
import http.server
import json
import os
import sys as _sys
_sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from kst_clock import day_clock_js  # noqa: E402
import re
import socketserver
import threading
from playwright.sync_api import sync_playwright

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
PORT = int(os.environ.get("PORT", 8798))
BASE = f"http://127.0.0.1:{PORT}/index.html"
SHOTS = os.environ.get("SHOTS", "")
OK = BAD = 0

PHOTO_WORDS = ("사진", "카메라", "찍")

ROWS = []


def check(name, cond, detail=""):
    global OK, BAD
    OK += bool(cond)
    BAD += not cond
    ROWS.append({"ok": bool(cond), "name": name, "detail": str(detail)[:240]})
    print(("  ✓ " if cond else "  ✗ ") + name + ("" if cond or not detail else " — " + str(detail)[:240]))


def shot(pg, name):
    if not SHOTS:
        return
    try:
        os.makedirs(SHOTS, exist_ok=True)
        pg.screenshot(path=os.path.join(SHOTS, name + ".png"), full_page=False)
    except Exception:
        pass   # 캡처는 참고용 — 실패해도 검사는 계속한다


def click(pg, sel):
    return pg.evaluate("(s) => { const e = document.querySelector(s); if (!e) return false;"
                       " e.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true})); return true; }", sel)


def text(pg, sel):
    el = pg.query_selector(sel)
    return el.inner_text() if el else ""


def has_words(s):
    return [w for w in PHOTO_WORDS if w in s]


def new_page(b, width=390):
    # 서울 시간대 + 서울 오전 10시 시계 — 새벽에 돌려도 '내일부터 1일차'로 거짓 실패하지 않게 (tests/kst_clock.py)
    ctx = b.new_context(viewport={"width": width, "height": 844}, timezone_id="Asia/Seoul")
    ctx.add_init_script(day_clock_js())
    pg = ctx.new_page()
    pg.errs = []
    pg.on("pageerror", lambda e: pg.errs.append(str(e)))
    pg.route("**/dvguhjohruxjlynysams.supabase.co/**", lambda r: r.abort())
    return pg


def to_create(pg):
    """작성 중이던 초안(12시간 보관)을 지우고 빈 만들기 화면을 연다."""
    pg.goto(BASE + "?new=1&theme=photo", wait_until="load")
    pg.evaluate("() => { try { localStorage.removeItem('jaksim301:draft'); } catch (e) {} }")
    pg.goto(BASE + "?new=1&theme=photo", wait_until="load")
    pg.wait_for_timeout(550)


def fill_names(pg, c="지우", s="엄마"):
    pg.fill("#nameChallenger", c)
    pg.fill("#nameSponsor", s)
    pg.wait_for_timeout(120)


def make_room(pg, verify="check", names=("지우", "엄마")):
    """체크/사진 계약을 만들고 방 번호를 돌려준다 (아이 화면)."""
    to_create(pg)
    click(pg, '[data-act="creator"][data-who="challenger"]')
    pg.wait_for_timeout(150)
    click(pg, '[data-act="consent-toggle"]')
    pg.wait_for_timeout(150)
    click(pg, f'[data-act="verify"][data-verify="{verify}"]')
    pg.wait_for_timeout(150)
    pg.fill("#goalInput", "매일 책 20분 읽기")
    fill_names(pg, *names)
    click(pg, '[data-act="create-nosig"]')
    pg.wait_for_timeout(900)
    room = pg.evaluate("window.__jaksim.App.created && window.__jaksim.App.created.id")
    click(pg, '[data-act="enter-room"]')
    pg.wait_for_timeout(900)
    return room


def goto_role(pg, room, role):
    pg.goto(BASE + f"?room={room}&role={role}&theme=photo", wait_until="load")
    pg.wait_for_timeout(800)
    if pg.query_selector('[data-act="takeover"]'):
        click(pg, '[data-act="takeover"]')
        pg.wait_for_timeout(250)
        click(pg, '[data-act="takeover-yes"]')
        pg.wait_for_timeout(800)


def give_consent(pg, room):
    goto_role(pg, room, "sponsor")
    if pg.query_selector('[data-act="consent"]'):
        click(pg, '[data-act="consent"]')
        pg.wait_for_timeout(700)


def overflow(pg, extra_sel=""):
    return pg.evaluate("""(extra) => {
      const out = [];
      const vw = document.documentElement.clientWidth;
      if (document.documentElement.scrollWidth > vw + 1) out.push('document');
      document.querySelectorAll('button, a[href], input, [role="button"]' + (extra ? ',' + extra : '')).forEach(el => {
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        if (r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && (r.right > vw + 2 || r.left < -2))
          out.push((el.getAttribute('aria-label') || el.textContent || el.id || el.tagName).trim().slice(0, 16) + ' ' + Math.round(r.left) + '~' + Math.round(r.right));
      });
      return out;
    }""", extra_sel)


def small_taps(pg):
    return pg.evaluate("""() => [...document.querySelectorAll('button, [role="button"], input')]
      .filter(e => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e);
        return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && (r.width < 44 || r.height < 44); })
      .map(e => (e.getAttribute('aria-label') || e.textContent || e.id || '').trim().slice(0, 16))""")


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
    check("README v3.9.9 · 이번 절", readme.startswith("# 작심삼공일 (jaksim301) — v3.")
          and "## v3.9.9 — 보상 규칙 한 문장" in readme
          and "## v3.9.6 — 체크 인증 문구 · 이름 빈칸 · 최대 금액 계산식" in readme)

    print("[정적 · 코드]")
    sheet = js.split("function checkSheet(")[1][:3600]
    check("체크 인증 시트는 verifyEff 를 본다", "rs.verifyEff === 'photo'" in sheet, sheet[:80])
    check("체크 인증 시트에 cfg.verify 직접 판정 없음", "cfg.verify === 'photo' && photoOk" not in sheet)
    check("이름 기본값은 value 가 아니라 placeholder", "function nameHints(" in js and "예: 지우" in js and "예: 엄마" in js)
    check("새 초안의 이름은 빈칸", "names: { challenger: '', sponsor: '' }" in js
          and "names: { challenger: p.defNames.challenger" not in js)
    check("이름 필수 검증 · 그 칸으로 초점", "App.formErr = { names:" in js and "nameChallenger" in js and "errNames" in js)
    check("최대 금액 계산식 함수", "function rewardMax(" in js and "function maxLineHtml(" in js and "function bonusMoney(" in js)
    check("계산식 문구", "× 30일 + 완주 보너스" in js and "= 최대" in js)
    check("정의되지 않은 이름 참조 없음", "'이름' :" not in js and js.count("function nameHints(") == 1)
    check("동의 체크하면 오류를 거둔다", "if (App.draft.consent) clearFormErr('consent');" in js)
    check("수첩 이름은 인증 방식에 맞춤", "function notebookLabel(" in js and "날짜별 기록" in js)
    check("CSS : 계산식 강조 · 흐린 이름", ".amount-line .mx" in css and ".tp-names b.tp-ph" in css)

    with sync_playwright() as p:
        b = p.chromium.launch()

        # ---------- 1. 만들기 화면 : 이름 빈칸 · placeholder ----------
        print("[만들기 · 이름]")
        pg = new_page(b)
        to_create(pg)
        check("성함 칸 값이 비어 있다", pg.input_value("#nameChallenger") == "" and pg.input_value("#nameSponsor") == "",
              [pg.input_value("#nameChallenger"), pg.input_value("#nameSponsor")])
        check("성함 칸 placeholder 예: 지우 · 예: 엄마",
              pg.get_attribute("#nameChallenger", "placeholder") == "예: 지우"
              and pg.get_attribute("#nameSponsor", "placeholder") == "예: 엄마",
              [pg.get_attribute("#nameChallenger", "placeholder"), pg.get_attribute("#nameSponsor", "placeholder")])
        check("미리보기 이름은 흐린 '이름'", "이름" in text(pg, ".tp-names") and pg.query_selector(".tp-names b.tp-ph") is not None,
              text(pg, ".tp-names"))

        pg.fill("#goalInput", "매일 책 20분 읽기")
        click(pg, '[data-act="consent-toggle"]')
        pg.wait_for_timeout(150)
        click(pg, '[data-act="create-nosig"]')
        pg.wait_for_timeout(400)
        check("이름 없는 채 만들기 → 칸 아래 안내 + 초점",
              pg.query_selector("#errNames") is not None and pg.evaluate("document.activeElement.id") == "nameChallenger",
              text(pg, "#errNames") or pg.evaluate("document.activeElement.id"))
        check("이름 없는 채 만들면 계약이 만들어지지 않는다", pg.evaluate("!window.__jaksim.App.created"))
        check("빈 칸에 aria-describedby", pg.get_attribute("#nameChallenger", "aria-describedby") == "errNames")
        check("안내 문구가 칸을 가리킨다", "이름" in text(pg, "#errNames"), text(pg, "#errNames"))
        shot(pg, "01-name-empty")

        fill_names(pg, "지우", "")
        check("한 칸만 채우면 안내가 남는다", pg.query_selector("#errNames") is not None)
        pg.fill("#nameSponsor", "엄마")
        pg.wait_for_timeout(250)
        check("두 칸을 다 채우면 안내가 바로 사라진다", pg.query_selector("#errNames") is None)
        check("미리보기 이름이 채워진다", "지우" in text(pg, ".tp-names") and "엄마" in text(pg, ".tp-names"), text(pg, ".tp-names"))

        # ---------- 2. 동의 오류가 체크하면 사라진다 ----------
        print("[만들기 · 동의 오류]")
        to_create(pg)
        pg.fill("#goalInput", "매일 책 20분 읽기")
        fill_names(pg)
        click(pg, '[data-act="create-nosig"]')
        pg.wait_for_timeout(300)
        check("동의 없이 만들기 → 동의 안내", pg.query_selector("#errConsent") is not None, text(pg, "#errConsent"))
        click(pg, '[data-act="consent-toggle"]')
        pg.wait_for_timeout(350)
        check("동의를 체크하면 오류 문구가 바로 사라진다", pg.query_selector("#errConsent") is None)
        check("동의 칸이 켜짐으로 바뀐다", pg.get_attribute('.consent-row[data-act="consent-toggle"]', "aria-checked") == "true")

        # ---------- 3. 최대 금액 계산식 ----------
        print("[만들기 · 계산식]")
        to_create(pg)
        line = text(pg, "#amountLine")
        check("기본 5,000원 → 30일 + 보너스 0원 = 최대 150,000원",
              "5,000" in line and "× 30일" in line and "완주 보너스" in line and "150,000" in line, line)
        # v3.10.1 : 완주 보너스는 접혀 있다 — 펼쳐서 입력
        pg.evaluate("() => { const d = document.querySelector('details[data-det=bonus]'); if (d) d.open = true; }")
        pg.wait_for_timeout(150)
        pg.fill("#bonusInput", "2만원")
        pg.wait_for_timeout(350)
        line = text(pg, "#amountLine")
        check("완주 보너스 2만원이 더해진다 (170,000원)", "20,000" in line and "170,000" in line, line)
        check("미리보기 '30일 최대'와 같은 금액", "170,000" in text(pg, "#tpAmount"), text(pg, "#tpAmount"))
        pg.fill("#bonusInput", "자전거")
        pg.wait_for_timeout(350)
        line = text(pg, "#amountLine")
        check("물건 보너스는 금액에 더하지 않고 이름만", "자전거" in line and "150,000" in line, line)
        click(pg, '[data-act="amount"][data-amt="custom"]')
        pg.wait_for_timeout(250)
        pg.fill("#customAmt", "30000")
        pg.wait_for_timeout(350)
        check("직접 입력 30,000원 → 최대 900,000원", "900,000" in text(pg, "#amountLine"), text(pg, "#amountLine"))
        click(pg, '[data-act="ticket-toggle"]')   # 하루 0원(보상 티켓)이면 금액 계산식이 없다
        pg.wait_for_timeout(350)
        check("보상 티켓(하루 0원)에는 계산식을 띄우지 않는다", pg.query_selector("#amountLine") is None)
        shot(pg, "02-max-line")

        # ---------- 4. 체크 인증 : 카메라·사진 문구 0 ----------
        print("[체크 인증 · 문구]")
        pg = new_page(b)
        room = make_room(pg, "check")
        check("체크 계약이 만들어졌다", bool(room), room)
        give_consent(pg, room)                       # 보호자 동의 뒤에도 체크 계약은 체크
        goto_role(pg, room, "challenger")
        click(pg, '[data-act="check"]')
        pg.wait_for_timeout(650)
        sheet = text(pg, "#sheet")
        check("체크 인증 창에 사진·카메라·찍 0건", not has_words(sheet), has_words(sheet))
        check("체크 인증 창은 '버튼 한 번' 안내", "버튼 한 번이면 인증" in sheet, sheet[:60])
        check("체크 인증 창 하단도 기록 문구", "인증 기록은 두 사람만" in sheet and "사진은 우리 둘만" not in sheet, sheet[-60:])
        check("체크 인증 창에 사진 고르기 칸 없음", pg.query_selector("#photoInput") is None and pg.query_selector("#photoPickWrap") is None)
        check("체크 인증 창에 앱 카메라 단추 없음", pg.query_selector('[data-act="cam-open"]') is None)
        shot(pg, "03-check-sheet")
        click(pg, '#sheet [data-act="close"]')
        pg.wait_for_timeout(300)

        today = text(pg, "#app")
        check("오늘 화면에도 사진·카메라 문구 없음", not has_words(today), has_words(today))
        click(pg, '[data-act="tools"]')
        pg.wait_for_timeout(250)
        tools = text(pg, ".room-tools")
        check("더보기에 '사진 지우기 요청 · 이렇게 찍어요' 없음 (체크 계약)",
              pg.query_selector('[data-act="report-open"]') is None and "이렇게 찍어요" not in tools, tools[:80])
        click(pg, '[data-act="tab"][data-tab="contract"]')
        pg.wait_for_timeout(400)
        ct = text(pg, "#app")
        check("계약서 탭에도 사진·카메라 문구 없음", not has_words(ct), has_words(ct))
        check("계약서 6조는 '기록'", "기록 우리 둘만 봐요" in ct, ct[:0])
        check("수첩 이름이 '날짜별 기록'", "날짜별 기록" in ct and "날짜별 사진" not in ct)

        click(pg, '[data-act="notebook"]')
        pg.wait_for_timeout(600)
        nb = text(pg, "#sheet")
        check("수첩(체크 계약)에 사진 문구 없음", not has_words(nb), has_words(nb))
        check("수첩 빈 상태는 '기록'", "아직 인증 기록이 없어요" in nb or "기록" in nb, nb[:80])
        click(pg, '#sheet [data-act="close"]')
        pg.wait_for_timeout(250)

        # 체크 인증을 실제로 한 번 (오늘 탭으로 돌아와서)
        click(pg, '[data-act="tab"][data-tab="today"]')
        pg.wait_for_timeout(350)
        click(pg, '[data-act="check"]')
        pg.wait_for_timeout(500)
        click(pg, '[data-act="submit-check"]')
        pg.wait_for_timeout(600)
        if pg.query_selector('[data-act="first-sign-agree"]'):
            click(pg, '[data-act="first-sign-agree"]')
            pg.wait_for_timeout(200)
            box = pg.query_selector("#sig2").bounding_box()
            pg.mouse.move(box["x"] + 20, box["y"] + 30)
            pg.mouse.down()
            pg.mouse.move(box["x"] + 120, box["y"] + 60, steps=8)
            pg.mouse.move(box["x"] + 200, box["y"] + 25, steps=8)
            pg.mouse.up()
            click(pg, '[data-act="first-sign-save"]')
            pg.wait_for_timeout(900)
        if pg.query_selector(".nob-list, .nob-warn"):
            pg.evaluate("() => { const x = document.querySelector('#sheet [data-act=\"close\"]'); if (x) x.click(); }")
            pg.wait_for_timeout(300)
        click(pg, '[data-act="notebook"]')
        pg.wait_for_timeout(600)
        nb2 = text(pg, "#sheet")
        check("체크 인증 뒤 수첩은 '체크 인증' 기록", "체크 인증" in nb2 and not has_words(nb2), nb2[:100])
        click(pg, '#sheet [data-act="close"]')
        pg.wait_for_timeout(250)

        # ---------- 5. 사진 인증은 그대로 ----------
        print("[사진 인증 · 회귀]")
        pg2 = new_page(b)
        room2 = make_room(pg2, "photo")
        give_consent(pg2, room2)
        goto_role(pg2, room2, "challenger")
        click(pg2, '[data-act="check"]')
        pg2.wait_for_timeout(650)
        ps = text(pg2, "#sheet")
        check("사진 계약 인증 창은 그대로 사진 안내", "이렇게 찍어요" in ps and "카메라" in ps, ps[:60])
        check("사진 계약 인증 창에 사진 고르기 칸", pg2.query_selector("#photoInput") is not None)
        check("사진 계약 인증 창 하단 '사진은 우리 둘만'", "사진은 우리 둘만" in ps, ps[-40:])
        shot(pg2, "04-photo-sheet")
        click(pg2, '#sheet [data-act="close"]')
        pg2.wait_for_timeout(250)

        # ---------- 6. 서명 안내가 화면 맨 위 ----------
        print("[서명 안내]")
        room3 = make_room(pg2, "check", names=("지우", "엄마"))
        click(pg2, '[data-act="tab"][data-tab="today"]')
        pg2.wait_for_timeout(300)
        note = pg2.query_selector(".sign-note")
        check("링크를 연 아이 화면에 '아직 서명 전' 안내", note is not None, pg2.inner_text("#app")[:60])
        if note:
            check("안내에 약속을 보낸 사람과 서명 단추", "아직 서명 전" in note.inner_text()
                  and note.query_selector('[data-act="sign-open"]') is not None, note.inner_text())
            pos = pg2.evaluate("""() => {
              const n = document.querySelector('.sign-note'); const h = document.querySelector('.topbar');
              if (!n || !h) return null;
              const rn = n.getBoundingClientRect(), rh = h.getBoundingClientRect();
              return Math.round(rn.top - rh.bottom);
            }""")
            check("안내가 머리글 바로 아래 (다른 카드보다 위)", pos is not None and pos < 160, pos)

        # ---------- 7. 390 · 360 레이아웃 ----------
        print("[레이아웃]")
        for w in (390, 360):
            pgw = new_page(b, w)
            to_create(pgw)
            pgw.fill("#goalInput", "매일 책 20분 읽기")
            pgw.evaluate("() => { const d = document.querySelector('details[data-det=bonus]'); if (d) d.open = true; }")   # v3.10.1 : 접힌 칸
            pgw.wait_for_timeout(150)
            pgw.fill("#bonusInput", "2만원")
            pgw.wait_for_timeout(300)
            check(f"{w} · 만들기 화면 가로 넘침 0", not overflow(pgw), overflow(pgw)[:2])
            check(f"{w} · 만들기 화면 44px", not small_taps(pgw), small_taps(pgw)[:3])
            click(pgw, '[data-act="create-nosig"]')
            pgw.wait_for_timeout(350)
            check(f"{w} · 이름 안내 뒤에도 넘침 0", not overflow(pgw), overflow(pgw)[:2])
        pgw = new_page(b, 360)
        r4 = make_room(pgw, "check")
        give_consent(pgw, r4)
        goto_role(pgw, r4, "challenger")
        click(pgw, '[data-act="check"]')
        pgw.wait_for_timeout(650)
        check("360 · 체크 인증 창 넘침 0", not overflow(pgw, ".sheet-panel *"), overflow(pgw, ".sheet-panel *")[:2])
        check("360 · 체크 인증 창 44px", not small_taps(pgw), small_taps(pgw)[:3])

        errs = []
        for x in (pg, pg2, pgw):
            errs += getattr(x, "errs", [])
        check("자바스크립트 오류 0", not errs, errs[:2])
        b.close()

    total = OK + BAD
    print(f"\n{OK}/{total} 통과" + ("" if not BAD else f" · 실패 {BAD}"))
    try:
        out = os.path.join(REPO, "..", "reports", "jaksim-v396")
        os.makedirs(out, exist_ok=True)
        json.dump({"ok": OK, "bad": BAD, "rows": ROWS}, open(os.path.join(out, "features.json"), "w", encoding="utf-8"),
                  ensure_ascii=False, indent=1)
    except Exception:
        pass
    raise SystemExit(1 if BAD else 0)


if __name__ == "__main__":
    main()
