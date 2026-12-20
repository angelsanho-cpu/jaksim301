#!/usr/bin/env python3
"""작심삼공일 v3.9.7 검사 — 한 줄 후기 벽 · 후기 모달 · 첫 인증 1회 부탁

    python3 tests/v397/features.py

Supabase 는 가로채서 흉내 냅니다(실제 DB에 쓰지 않음).
  · public_app_reviews (GET) → 미리 정한 목록 · app_reviews (POST) → 201, 보낸 내용 검사
  · 가짜 후기·가짜 숫자가 화면에 나오지 않는지(0건이면 정직한 빈 상태)도 함께 본다.
"""
import functools
import http.server
import json
import os
import sys as _sys
_sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from kst_clock import day_clock_js  # noqa: E402
import socketserver
import threading
from playwright.sync_api import sync_playwright

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
PORT = int(os.environ.get("PORT", 8801))
BASE = f"http://127.0.0.1:{PORT}/index.html"
SHOTS = os.environ.get("SHOTS", "")
OK = BAD = 0
FAILS = []

EMPTY = '아직 첫 후기를 기다리고 있어요. 써오신 분의 한 줄이 이 자리의 첫 번째가 됩니다.'
EMPTY = EMPTY.replace('써오신', '써보신')

ROW = {
    'id': 'aaaaaaaa-1111-2222-3333-444444444444',
    'app_id': 'jaksim301',
    'stars': 5,
    'content': '30일 같이 채우니 아이가 스스로 해요',
    'role': '초등 자녀 부모',
    'display_month': '2026년 12월',
    'is_event': False,
    'created_at': '2026-12-14T01:00:00+00:00'
}
ROWS = [
    ROW,
    dict(ROW, id='bbbbbbbb-1111-2222-3333-444444444444', stars=4, content='부모 확인 도장이 좋아요',
         role='중·고등 자녀 부모', display_month='2026년 11월', is_event=True,
         created_at='2026-12-13T01:00:00+00:00'),
    dict(ROW, id='cccccccc-1111-2222-3333-444444444444', stars=3, content='증인으로 한마디 남기기 좋네요',
         role='가족·지인', display_month='2026년 11월', created_at='2026-12-12T01:00:00+00:00'),
    dict(ROW, id='dddddddd-1111-2222-3333-444444444444', stars=5, content='네 번째 후기 — 화면에는 안 나와야 함',
         created_at='2026-12-11T01:00:00+00:00'),
]


def check(name, cond, detail=""):
    global OK, BAD
    OK += bool(cond)
    BAD += not cond
    if not cond:
        FAILS.append((name, str(detail)[:300]))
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


def text(pg, sel):
    el = pg.query_selector(sel)
    return el.inner_text().replace('\n', ' ').strip() if el else ""


def new_page(b, width=390, rows=None, posted=None):
    # 서울 시간대 + 서울 오전 10시 시계 — 새벽에 돌려도 '내일부터 1일차'로 거짓 실패하지 않게 (tests/kst_clock.py)
    ctx = b.new_context(viewport={"width": width, "height": 844}, timezone_id="Asia/Seoul")
    ctx.add_init_script(day_clock_js())
    pg = ctx.new_page()
    pg.errs = []
    pg.on("pageerror", lambda e: pg.errs.append(str(e)))
    pg.on("console", lambda m: pg.errs.append('console: ' + m.text)
          if m.type == 'error' and 'Failed to load resource' not in m.text else None)
    body = [] if rows is None else rows

    def handler(r):
        url = r.request.url
        if 'rest/v1/public_app_reviews' in url:
            r.fulfill(status=200, content_type='application/json', body=json.dumps(body, ensure_ascii=False))
        elif '/rest/v1/app_reviews' in url and r.request.method == 'POST':
            if posted is not None:
                try:
                    posted.append(json.loads(r.request.post_data or '{}'))
                except Exception:
                    posted.append({'__bad__': r.request.post_data})
            r.fulfill(status=201, content_type='application/json', body='')
        else:
            r.abort()

    pg.route("**/dvguhjohruxjlynysams.supabase.co/**", lambda r: r.abort())
    pg.route("**/rest/v1/*app_reviews*", handler)
    return pg


def overflow(pg):
    return pg.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")


def small_fonts(pg, sel):
    return pg.evaluate("""(s) => Array.from(document.querySelectorAll(s))
        .filter(el => el.offsetParent).map(el => parseFloat(getComputedStyle(el).fontSize)).filter(f => f < 12.9)""", sel)


def to_create(pg):
    pg.goto(BASE + "?new=1&theme=photo", wait_until="load")
    pg.evaluate("() => { try { localStorage.removeItem('jaksim301:draft'); } catch (e) {} }")
    pg.goto(BASE + "?new=1&theme=photo", wait_until="load")
    pg.wait_for_timeout(550)


def make_room(pg):
    to_create(pg)
    click(pg, '[data-act="creator"][data-who="challenger"]')
    pg.wait_for_timeout(150)
    click(pg, '[data-act="consent-toggle"]')
    pg.wait_for_timeout(150)
    click(pg, '[data-act="verify"][data-verify="check"]')
    pg.wait_for_timeout(150)
    pg.fill("#goalInput", "매일 책 20분 읽기")
    pg.fill("#nameChallenger", "지우")
    pg.fill("#nameSponsor", "엄마")
    pg.wait_for_timeout(150)
    click(pg, '[data-act="create-nosig"]')
    pg.wait_for_timeout(900)
    room = pg.evaluate("() => window.__jaksim.App.created && window.__jaksim.App.created.id")
    click(pg, '[data-act="enter-room"]')
    pg.wait_for_timeout(900)
    return room


def main():
    class Q(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

    handler = functools.partial(Q, directory=REPO)
    socketserver.TCPServer.allow_reuse_address = True
    srv = socketserver.TCPServer(("127.0.0.1", PORT), handler)
    srv.daemon_threads = True
    threading.Thread(target=srv.serve_forever, daemon=True).start()

    with sync_playwright() as p:
        b = p.chromium.launch()

        # ============ 1) 홈 — 후기 0건이면 정직한 빈 상태 ============
        print("[홈 · 후기 0건]")
        pg = new_page(b, 390, rows=[])
        pg.goto(BASE + "?tab=info", wait_until="load")  # v3.10.4 : 후기 벽은 「후기·안내」 칸
        pg.wait_for_timeout(1200)
        check("후기 벽(#review-wall)이 첫 화면에 있다", pg.query_selector("#review-wall") is not None)
        t = text(pg, ".rv-empty")
        check("0건이면 정직한 빈 상태 문장", t == EMPTY, t)
        bt = text(pg, '[data-act="rv-open"]')
        check("[한 줄 후기 남기기 (30초)] 버튼", bt == "한 줄 후기 남기기 (30초)", bt)
        check("빈 상태에서 가짜 후기 카드 0장", pg.evaluate("() => document.querySelectorAll('.rv-card').length") == 0)
        body = text(pg, "#app")
        check("가짜 이용자 수·평균 별점 없음", ("명이 남겼" not in body) and ("평균" not in body) and ("후기 1," not in body), body[:200])
        check("후기 벽이 화면 맨 아래(회원가입 안내 위)", pg.evaluate("""() => {
            const w = document.querySelector('#review-wall'), tl = document.querySelector('.trust-line');
            if (!w || !tl) return false;
            return w.getBoundingClientRect().top < tl.getBoundingClientRect().top;
        }"""))
        check("홈 JS 오류 없음", not pg.errs, pg.errs[:3])
        shot(pg, "home-empty")

        # ============ 2) 후기 모달 — 입력·검증·전송 ============
        print("[후기 모달]")
        posted = []
        pg2 = new_page(b, 390, rows=[], posted=posted)
        pg2.goto(BASE, wait_until="load")
        pg2.wait_for_timeout(1000)
        click(pg2, '[data-act="rv-open"]')
        pg2.wait_for_timeout(500)
        sh = text(pg2, "#sheet")
        check("후기 모달이 열린다", "한 줄 후기" in sh and pg2.query_selector("#rvText") is not None, sh[:60])
        check("별점 버튼 5개", pg2.evaluate("() => document.querySelectorAll('[data-act=\"rv-star\"]').length") == 5)
        check("한 줄 후기 160자 제한", pg2.get_attribute("#rvText", "maxlength") == "160")
        labels = pg2.evaluate("() => Array.from(document.querySelectorAll('[data-act=\"rv-role\"]')).map(e => e.textContent.trim())")
        check("역할 4가지(작심)", labels == ["초등 자녀 부모", "중·고등 자녀 부모", "가족·지인", "기타"], labels)
        cons = pg2.evaluate("() => Array.from(document.querySelectorAll('[data-act=\"rv-consent\"]')).map(e => e.textContent.trim())")
        check("공개 동의 2지선다", cons == ["네, 공개해도 돼요", "아니요, 참고만 해주세요"], cons)
        check("처음엔 공개 여부가 골라져 있지 않다", pg2.evaluate("() => document.querySelectorAll('[data-act=\"rv-consent\"].on').length") == 0)
        check("아쉬운 점(비공개) 칸", pg2.query_selector("#rvNote") is not None)

        click(pg2, '[data-act="rv-send"]')
        pg2.wait_for_timeout(350)
        check("별점 없이 보내면 막고 안내", "별점" in text(pg2, "#sheet"), text(pg2, "#sheet")[:80])
        check("막혔을 때 전송 0건", len(posted) == 0, posted)

        click(pg2, '[data-act="rv-star"][data-v="4"]')
        pg2.wait_for_timeout(250)
        check("별 4개를 고르면 4개가 켜진다", pg2.evaluate("() => document.querySelectorAll('[data-act=\"rv-star\"].on').length") == 4)
        pg2.fill("#rvText", "아이가 스스로 인증해요")
        click(pg2, '[data-act="rv-role"][data-v="초등 자녀 부모"]')
        pg2.wait_for_timeout(250)
        click(pg2, '[data-act="rv-send"]')
        pg2.wait_for_timeout(350)
        check("공개 여부를 안 고르면 막고 안내", "공개" in text(pg2, "#sheet"), text(pg2, "#sheet")[:80])
        check("그때도 전송 0건", len(posted) == 0)

        click(pg2, '[data-act="rv-consent"][data-v="0"]')
        pg2.wait_for_timeout(200)
        pg2.fill("#rvNote", "사진 인증이 조금 느려요")
        click(pg2, '[data-act="rv-send"]')
        pg2.wait_for_timeout(700)
        check("보내면 1건 저장 요청", len(posted) == 1, posted)
        if posted:
            d = posted[0]
            check("보낸 값: app_id", d.get("app_id") == "jaksim301", d.get("app_id"))
            check("보낸 값: 별점 4", d.get("stars") == 4, d.get("stars"))
            check("보낸 값: 한 줄 후기", d.get("content") == "아이가 스스로 인증해요", d.get("content"))
            check("보낸 값: 역할", d.get("role") == "초등 자녀 부모", d.get("role"))
            check("보낸 값: '참고만'은 공개 동의 false", d.get("consent_public") is False, d.get("consent_public"))
            check("보낸 값: 아쉬운 점(비공개)", d.get("improvement_note") == "사진 인증이 조금 느려요", d.get("improvement_note"))
            check("보낸 값: 승인·이벤트는 스스로 켜지 않는다", d.get("approved") is False and d.get("is_event") is False, d)
        check("보낸 뒤 안내 문구", "소중한 한 줄 고맙습니다" in text(pg2, "#sheet"), text(pg2, "#sheet")[:80])
        check("보낸 뒤 이 기기 기억", pg2.evaluate("() => localStorage.getItem('jaksim301:review:done')") == "1")
        click(pg2, "#sheet [data-act=\"close\"]")
        pg2.wait_for_timeout(300)
        check("닫기로 닫힌다", pg2.evaluate("() => document.getElementById('sheet').hidden"))
        mine_card = pg2.evaluate("""() => {
            const cards = Array.from(document.querySelectorAll('.rv-card'));
            return { n: cards.length, mine: cards.filter(c => c.classList.contains('rv-card-mine')).length,
                     text: (document.getElementById('rvMineCard') || {}).innerText || '' };
        }""")
        # v3.10.3: '아니요, 참고만 해주세요'(비공개)로 보냈으므로 이 기기에만 보이는 '전달완료' 미리보기 카드 1장
        check("보낸 뒤 내 기기에만 '내가 남긴 후기 · 전달완료' 카드(공개되지 않아요)", mine_card["n"] == 1 and mine_card["mine"] == 1
              and "내가 남긴 후기 · 전달완료" in mine_card["text"] and "후기는 공개되지 않아요" in mine_card["text"]
              and "아이가 스스로 인증해요" in mine_card["text"], mine_card)
        check("모달 JS 오류 없음", not pg2.errs, pg2.errs[:3])
        shot(pg2, "review-modal")

        # ============ 3) 후기 3장 — 카드·이벤트 표기·최대 3장 ============
        print("[후기 3장]")
        pg3 = new_page(b, 390, rows=ROWS)
        pg3.goto(BASE, wait_until="load")
        pg3.wait_for_timeout(1200)
        check("후기 카드 최대 3장(4건 보내도 3장)", pg3.evaluate("() => document.querySelectorAll('.rv-card').length") == 3,
              pg3.evaluate("() => document.querySelectorAll('.rv-card').length"))
        check("첫 카드 내용", "30일 같이 채우니" in text(pg3, ".rv-card"))
        check("네 번째 후기는 화면에 없다", "네 번째 후기" not in text(pg3, "#review-wall"))
        check("별점 표시", text(pg3, ".rv-card .rv-stars") == "★★★★★", text(pg3, ".rv-card .rv-stars"))
        check("별점 이름표", pg3.get_attribute(".rv-card .rv-stars", "aria-label") == "별점 5점 중 5점",
              pg3.get_attribute(".rv-card .rv-stars", "aria-label"))
        check("보상이 있으면 [이벤트 참여 후기] 표기", pg3.evaluate("() => document.querySelectorAll('.rv-event').length") == 1)
        check("역할·월 표시", "초등 자녀 부모" in text(pg3, "#review-wall") and "2026년 12월" in text(pg3, "#review-wall"))
        check("후기 벽 글씨 13px 이상", not small_fonts(pg3, "#review-wall *"), small_fonts(pg3, "#review-wall *"))
        check("후기 3장일 때도 남기기 버튼", pg3.query_selector('[data-act="rv-open"]') is not None)
        shot(pg3, "home-3")

        # ============ 4) 첫 인증 직후 1회 부탁 ============
        print("[첫 인증 → 한 줄 후기 부탁]")
        pg4 = new_page(b, 390, rows=[])
        pg4.goto(BASE, wait_until="load")
        pg4.wait_for_timeout(700)
        room = make_room(pg4)
        check("시험용 계약이 만들어짐", bool(room), room)
        check("인증 전에는 부탁이 없다", pg4.query_selector("#rvAsk") is None)
        click(pg4, '[data-act="check"]')
        pg4.wait_for_timeout(600)
        click(pg4, '[data-act="submit-check"]')
        pg4.wait_for_timeout(700)
        if pg4.query_selector('[data-act="first-sign-agree"]'):
            click(pg4, '[data-act="first-sign-agree"]')
            pg4.wait_for_timeout(200)
            box = pg4.query_selector("#sig2").bounding_box()
            pg4.mouse.move(box["x"] + 20, box["y"] + 30)
            pg4.mouse.down()
            pg4.mouse.move(box["x"] + 120, box["y"] + 60, steps=8)
            pg4.mouse.move(box["x"] + 200, box["y"] + 25, steps=8)
            pg4.mouse.up()
            click(pg4, '[data-act="first-sign-save"]')
            pg4.wait_for_timeout(1000)
        if pg4.query_selector('.nob-list, .nob-warn'):
            pg4.evaluate("() => { const x = document.querySelector('#sheet [data-act=\"close\"]'); if (x) x.click(); }")
            pg4.wait_for_timeout(400)
        check("첫 인증 직후 후기 부탁이 뜬다", pg4.query_selector("#rvAsk") is not None)
        at = text(pg4, "#rvAsk")
        check("부탁 문구는 '첫 인증 성공했어요 🎉'", "첫 인증 성공했어요" in at, at)
        check("부탁에 [한 줄 남기기]·[나중에]", pg4.query_selector('[data-act="rv-ask-go"]') is not None
              and pg4.query_selector('[data-act="rv-ask-close"]') is not None)
        shot(pg4, "ask-bar")
        click(pg4, '[data-act="rv-ask-close"]')
        pg4.wait_for_timeout(350)
        check("[나중에]를 누르면 사라진다", pg4.query_selector("#rvAsk") is None)
        check("닫으면 이 기기에 기억", pg4.evaluate("() => localStorage.getItem('jaksim301:review:ask')") == "1")
        pg4.reload(wait_until="load")
        pg4.wait_for_timeout(1200)
        check("새로 고쳐도 다시 묻지 않는다", pg4.query_selector("#rvAsk") is None)
        check("인증 기록은 그대로", "오늘" in text(pg4, "#app") or "인증" in text(pg4, "#app"))

        print("[부탁 → 모달]")
        pg5 = new_page(b, 390, rows=[])
        pg5.goto(BASE, wait_until="load")
        pg5.wait_for_timeout(700)
        room5 = make_room(pg5)
        click(pg5, '[data-act="check"]')
        pg5.wait_for_timeout(600)
        click(pg5, '[data-act="submit-check"]')
        pg5.wait_for_timeout(700)
        if pg5.query_selector('[data-act="first-sign-agree"]'):
            click(pg5, '[data-act="first-sign-agree"]')
            pg5.wait_for_timeout(200)
            box = pg5.query_selector("#sig2").bounding_box()
            pg5.mouse.move(box["x"] + 20, box["y"] + 30)
            pg5.mouse.down()
            pg5.mouse.move(box["x"] + 120, box["y"] + 60, steps=8)
            pg5.mouse.move(box["x"] + 200, box["y"] + 25, steps=8)
            pg5.mouse.up()
            click(pg5, '[data-act="first-sign-save"]')
            pg5.wait_for_timeout(1000)
        if pg5.query_selector('.nob-list, .nob-warn'):
            pg5.evaluate("() => { const x = document.querySelector('#sheet [data-act=\"close\"]'); if (x) x.click(); }")
            pg5.wait_for_timeout(400)
        has_ask = pg5.query_selector("#rvAsk") is not None
        check("두 번째 계약에서도 첫 인증에 부탁", has_ask)
        if has_ask:
            click(pg5, '[data-act="rv-ask-go"]')
            pg5.wait_for_timeout(600)
            check("[한 줄 남기기]를 누르면 후기 모달", pg5.query_selector("#rvText") is not None)
            check("부탁 띠는 사라지고 다시 안 뜨게 기억", pg5.query_selector("#rvAsk") is None
                  and pg5.evaluate("() => localStorage.getItem('jaksim301:review:ask')") == "1")

        # ============ 5) 30일 완주 문구 (코드 확인) ============
        print("[30일 완주]")
        src = open(os.path.join(REPO, "app.js"), encoding="utf-8").read()
        check("30일 완주 순간에도 같은 부탁을 쓴다",
              "after.done >= 30" in src and "30일 완주, 정말 대단해요" in src)
        check("닫으면 다시 안 묻는 기억 키가 있다", "jaksim301:review:ask" in src and "jaksim301:review:done" in src)

        # ============ 6) 360px 레이아웃 ============
        print("[360px]")
        pg6 = new_page(b, 360, rows=ROWS)
        pg6.goto(BASE, wait_until="load")
        pg6.wait_for_timeout(1200)
        check("360px 홈 가로 넘침 0", overflow(pg6) == 0, overflow(pg6))
        click(pg6, '[data-act="rv-open"]')
        pg6.wait_for_timeout(600)
        check("360px 후기 모달 가로 넘침 0", overflow(pg6) == 0, overflow(pg6))
        check("모달 별점 버튼 44px 이상", pg6.evaluate("""() => Array.from(document.querySelectorAll('.rv-star'))
            .every(e => e.getBoundingClientRect().height >= 43.5)"""))
        check("360px JS 오류 없음", not pg6.errs, pg6.errs[:3])
        shot(pg6, "modal-360")

        b.close()
    srv.shutdown()
    print("\n== v3.9.7 점검: %d개 중 실패 %d" % (OK + BAD, BAD))
    for n, d in FAILS:
        print("  -", n, "|", d)
    return 1 if BAD else 0


if __name__ == "__main__":
    raise SystemExit(main())
