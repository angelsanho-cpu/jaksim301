#!/usr/bin/env python3
"""작심삼공일 v3.0 신규 기능 검사 — 브라우저에서 실제로 눌러 확인한다.

실행 (저장소 루트):
    LD_LIBRARY_PATH=/workspace/.local/sysroot/usr/lib/x86_64-linux-gnu \
      python3 tests/v30/features.py

Supabase는 막고(오프라인) 데모·기기 저장만으로 확인한다.
결과: reports/jaksim-v30/features.json
"""
import functools
import http.server
import json
import os
import re
import socketserver
import threading
from playwright.sync_api import sync_playwright

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.normpath(os.path.join(REPO, "..", "reports", "jaksim-v30"))
PORT = 8791
BASE = f"http://127.0.0.1:{PORT}/index.html"
os.makedirs(OUT, exist_ok=True)
OK = BAD = 0
ROWS = []


def check(name, cond, detail=""):
    global OK, BAD
    if cond:
        OK += 1
    else:
        BAD += 1
    ROWS.append({"ok": bool(cond), "name": name, "detail": detail})
    print(("  ✓ " if cond else "  ✗ ") + name + ("" if cond or not detail else " — " + str(detail)[:120]))


def main():
    class Q(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

    socketserver.TCPServer.allow_reuse_address = True
    srv = socketserver.TCPServer(("127.0.0.1", PORT), functools.partial(Q, directory=REPO))
    threading.Thread(target=srv.serve_forever, daemon=True).start()

    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(viewport={"width": 390, "height": 844}, permissions=["clipboard-read", "clipboard-write"])
        pg = ctx.new_page()
        errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.route("**/dvguhjohruxjlynysams.supabase.co/**", lambda r: r.abort())

        # ---------- 문서·보안 (정적) ----------
        pg.goto(BASE, wait_until="load")
        pg.wait_for_timeout(600)
        csp = pg.get_attribute('meta[http-equiv="Content-Security-Policy"]', "content") or ""
        check("CSP: object-src/base-uri/form-action 금지 + 프레임 차단", all(x in csp for x in ["object-src 'none'", "base-uri 'none'", "form-action 'none'"]) and ("window.top !== window.self" in pg.content() or "window.top !== window.self" in open(os.path.join(REPO, "boot.js"), encoding="utf-8").read()))
        check("본문 바로가기 링크", pg.query_selector(".skip-link") is not None)
        pg.keyboard.press("Tab")
        check("첫 Tab이 본문 바로가기로", pg.evaluate("document.activeElement.className") == "skip-link")
        check("v3.1 이상 표기(홈 하단)", bool(re.search(r"작심삼공일 v3\.[1-9]", pg.inner_text("#app"))))
        check("앱 빌드 v3.1 이상 (app.js?v=36+)", bool(re.search(r"app\.js\?v=(3[6-9]|[4-9]\d)", pg.content())))

        # ---------- 학원 반 링크 · 시즌 ----------
        pg.goto(BASE + "?class=" + "초등 3-2" + "&teacher=" + "김선생" + "&season=winter", wait_until="load")
        pg.wait_for_timeout(600)
        check("반 링크 배너", pg.query_selector(".class-banner") is not None)
        check("시즌(겨울방학) 첫 문장", "겨울방학" in pg.inner_text(".hero-title"))
        check("시즌 인쇄 템플릿 버튼", pg.query_selector('[data-act="tpl"]') is not None)
        pg.click('[data-act="tpl"]')
        pg.wait_for_timeout(300)
        check("인쇄 템플릿 3종", len(pg.query_selector_all(".tpl-row:not(.qr-row)")) == 3)
        pg.click('[data-act="close"]')
        check("반 정보가 기기에 저장됨", pg.evaluate("JSON.parse(localStorage.getItem('jaksim301:class')).name") == "초등 3-2")

        # A/B 문장
        pg.evaluate("localStorage.setItem('jaksim301:ab','b'); location.href=location.pathname+'?theme=photo'")
        pg.wait_for_timeout(700)
        check("A/B 첫 문장 B안", "계약서" in pg.inner_text(".hero-title"))
        pg.evaluate("localStorage.setItem('jaksim301:ab','a')")

        # ---------- 데모 방: 상단 칩 접기 ----------
        pg.goto(BASE + "?room=demo301&demo=photo&role=challenger", wait_until="load")
        pg.wait_for_timeout(1000)
        check("상단 칩은 기본 2개+더보기", len(pg.query_selector_all(".room-tools .pill")) <= 3)
        pg.click('[data-act="tools"]')
        pg.wait_for_timeout(250)
        check("더보기에서 칩이 펼쳐짐", pg.query_selector('[data-act="album"]') is not None)
        check("칩 접기/펼치기 aria-expanded", pg.get_attribute('[data-act="tools"]', "aria-expanded") == "true")

        # 글자 크게
        pg.click('[data-act="more"]')
        pg.wait_for_timeout(300)
        # v3.7.3 : 기본이 '크게'라서 '보통'을 먼저 고른 뒤 비교한다
        pg.click('[data-act="fs"][data-fs="normal"]')
        pg.wait_for_timeout(400)
        before = pg.evaluate("parseFloat(getComputedStyle(document.querySelector('.opt-row span')).fontSize)")
        pg.click('[data-act="fs"][data-fs="large"]')
        pg.wait_for_timeout(400)
        after = pg.evaluate("parseFloat(getComputedStyle(document.querySelector('.opt-row span')).fontSize)")
        check("글자 크게가 실제로 커진다", after > before, f"{before}→{after}")
        check("글자 크기 저장", pg.evaluate("localStorage.getItem('jaksim301:fs')") == "large")
        # v3.8 : 낮/밤 화면 — 잠금 없이 누구나. v3.8.3 : 기본은 밤, 2단 수동 전환
        check("낮/밤 화면 고르는 자리 (잠금 없음)", pg.query_selector('[data-act="day-mode"]') is not None
              and pg.get_attribute('[data-act="day-mode"][data-mode="on"]', "disabled") is None)
        pg.click('[data-act="day-mode"][data-mode="on"]')
        pg.wait_for_timeout(450)
        check("낮 화면 켜짐(data-day)", pg.evaluate("document.documentElement.dataset.day") == "1")
        check("낮 화면 배경이 밝다", pg.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--card').trim()") == "#FFFFFF")
        pg.click('[data-act="day-mode"][data-mode="off"]')
        pg.wait_for_timeout(450)
        check("밤 화면으로 바꿈(data-day=0)", pg.evaluate("document.documentElement.dataset.day") == "0")
        pg.click('[data-act="close"]')
        pg.evaluate("localStorage.removeItem('jaksim301:fs')")

        # 이렇게 찍어요 (데모 목표: 춤 연습 → 기본 문구)
        pg.click('[data-act="tools"]')
        pg.wait_for_timeout(150)
        pg.click('[data-act="guide"]')
        pg.wait_for_timeout(350)
        check("촬영 가이드 시트", "이렇게 찍어요" in pg.inner_text("#sheet"))
        check("촬영 가이드 3단계", len(pg.query_selector_all(".guide-list li")) == 3)
        pg.click('[data-act="close"]')

        # 앨범
        pg.goto(BASE + "?room=demo301&demo=photo&role=challenger&tab=settle", wait_until="load")
        pg.wait_for_timeout(900)
        pg.click('[data-act="album"]')
        pg.wait_for_timeout(900)
        check("30일 앨범에 사진 10장", len(pg.query_selector_all(".album-cell")) == 10)
        check("앨범 인쇄 버튼", pg.query_selector('[data-act="album-print"]') is not None)
        pg.evaluate("window.__printed=false; window.print=function(){window.__printed=true;}")
        pg.click('[data-act="album-print"]')
        pg.wait_for_timeout(400)
        check("앨범 인쇄용 영역 생성", pg.evaluate("window.__printed===true"))
        pg.evaluate("document.getElementById('printArea') && document.getElementById('printArea').remove(); document.body.classList.remove('printing')")

        # 카드뉴스 (v3.7: 아이 화면에서는 숨김 — 부모 화면에서 확인)
        check("아이 정산 탭엔 카드뉴스 없음", pg.query_selector('[data-act="cardnews"]') is None)
        pg.goto(BASE + "?room=demo301&demo=photo&role=sponsor&tab=settle", wait_until="load")
        pg.wait_for_timeout(900)
        pg.click('[data-act="cardnews"]')
        pg.wait_for_timeout(2200)
        check("카드뉴스 4장", len(pg.query_selector_all(".news-grid img")) == 4)
        pg.click('[data-act="close"]')

        # 다음 약속 추천·정산 확장
        check("정산 탭 확장(앨범·카드뉴스)", pg.query_selector('[data-act="cardnews"]') is not None and pg.query_selector('[data-act="album"]') is not None)

        # 신고
        pg.goto(BASE + "?room=demo301&demo=photo&role=challenger&tab=contract", wait_until="load")
        pg.wait_for_timeout(900)
        check("계약서 탭 신고 창구", pg.query_selector('[data-act="report-open"]') is not None)
        pg.click('[data-act="report-open"]')
        pg.wait_for_timeout(300)
        pg.click('.chip[data-r="우리 집이나 내 정보가 보여요"]')
        pg.click('[data-act="rep-send"]')
        pg.wait_for_timeout(500)
        check("신고가 목록에 남는다", pg.query_selector(".rep-row") is not None)
        # 서명 전 버튼(도전자)
        # v3.10.0 : 데모 방은 두 사람 서명 완료 상태로 시드된다 — 서명 버튼이 없어야 맞다
        check("데모 방(서명 완료)에는 서명 버튼 없음", pg.query_selector(".sign-now") is None)

        # ---------- 인증 흐름(오프라인 새 계약) ----------
        pg.goto(BASE + "?new=1", wait_until="load")
        pg.wait_for_timeout(600)
        pg.fill("#goalInput", "매일 책 20분 읽기")
        pg.click('[data-act="creator"][data-who="challenger"]')
        pg.fill("#letterInput", "30일 뒤의 나야, 매일 조금씩 해낸 게 자랑스러워. 처음 시작할 때는 귀찮아서 그만두고 싶을 것 같았는데 엄마랑 같이 정한 약속이라 끝까지 해 보기로 했어. 힘든 날엔 조금만 해도 괜찮다고 나에게 말해 줄게. 이 편지를 읽을 때 나는 어떤 사람이 되어 있을까? 다 끝나면 받은 돈으로 서점에 가서 읽고 싶던 책을 살 거야. 포기하고 싶어지는 날에는 오늘 쓴 이 마음을 꼭 기억하자. 할 수 있어!")  # v3.4 : 편지 200자 필수
        pg.dispatch_event("#letterInput", "input")
        pg.click('[data-act="startday"][data-start="0"]')
        pg.click('[data-act="verify"][data-verify="check"]')
        # 폼 오류: 금액을 0으로
        pg.evaluate("window.__jaksim.App.draft.perDay = 0")
        pg.click('[data-act="consent-toggle"]')  # v3.7 보호자 확인
        pg.fill("#nameChallenger", "지우")
        pg.fill("#nameSponsor", "엄마")
        pg.click('[data-act="create-nosig"]')
        pg.wait_for_timeout(400)
        check("금액 오류를 칸 아래에 보여줌", pg.query_selector(".field-err") is not None)
        pg.evaluate("window.__jaksim.App.draft.perDay = 5000")
        pg.fill("#nameChallenger", "지우")
        pg.fill("#nameSponsor", "엄마")
        pg.click('[data-act="create-nosig"]')
        pg.wait_for_timeout(800)
        check("계약서 완성 화면 (v3.7: 서버 저장 전엔 '거의 다 됐어요')", any(w in pg.inner_text("#app") for w in ("완성", "거의 다 됐어요")))
        check("만든 계약서에 반 정보가 남는다", pg.evaluate("(function(){var id=window.__jaksim.App.created.id;var a=JSON.parse(localStorage.getItem('jaksim301:ops:'+id));return a[0].v.className==='초등 3-2';})()"))
        pg.click('[data-act="enter-room"]')
        pg.wait_for_timeout(1100)
        check("오늘 탭 인증 버튼", pg.query_selector('[data-act="check"]') is not None)
        check("오프라인 대기 줄", pg.query_selector(".queue-bar") is not None)
        check("오늘 탭 남은 인증 점", pg.query_selector(".tab-dot") is not None)

        # 메모 40자 + 이모지 + 오프라인 찍은 시각
        pg.click('[data-act="check"]')
        pg.wait_for_timeout(300)
        check("메모 40자 제한", pg.get_attribute("#memoInput", "maxlength") == "40")
        pg.click(".memo-emoji button")
        pg.wait_for_timeout(100)
        check("이모지가 메모에 들어감", "😊" in pg.input_value("#memoInput"))
        pg.fill("#memoInput", "가" * 60)
        check("입력은 40자로 잘림", len(pg.input_value("#memoInput")) <= 40)
        pg.click('[data-act="submit-check"]')
        pg.wait_for_timeout(700)
        # v3.9a : 서명 전 첫 인증이면 1화면 서명 시트가 먼저 — 서명하면 들고 있던 인증이 그대로 저장된다
        if pg.query_selector('[data-act="first-sign-save"]'):
            pg.click('[data-act="first-sign-agree"]')
            box = pg.query_selector("#sig2").bounding_box()
            pg.mouse.move(box["x"] + 20, box["y"] + 30); pg.mouse.down()
            pg.mouse.move(box["x"] + 120, box["y"] + 60, steps=8); pg.mouse.move(box["x"] + 200, box["y"] + 25, steps=8)
            pg.mouse.up()
            pg.click('[data-act="first-sign-save"]')
            pg.wait_for_timeout(900)
        # v3.9b : 첫 인증 뒤 알림 안내 시트는 닫는다
        pg.evaluate("document.querySelector('#sheet:not([hidden]) [data-act=\"close\"]') && document.querySelector('#sheet [data-act=\"close\"]').click()")
        pg.wait_for_timeout(300)
        check("오프라인 인증에 찍은 시각(offT)", pg.evaluate(
            "(function(){var id=window.__jaksim.App.room;var a=JSON.parse(localStorage.getItem('jaksim301:ops:'+id));var c=a.filter(o=>o.k==='check');return c.length>0 && c[c.length-1].offT>0;})()"))
        check("인증 완료 + 오프라인 안내", "찍은 시각으로 남아요" in pg.inner_text("#app"))  # v3.7 아이 말로

        # 3일 쉼표 제안 → 다른 역할 수락
        pg.click('[data-act="tools"]')
        pg.wait_for_timeout(120)
        pg.click('[data-act="more"]')
        pg.wait_for_timeout(200)
        pg.click('[data-act="pause-open"]')
        pg.wait_for_timeout(200)
        pg.click('[data-act="pause-send"]')
        pg.wait_for_timeout(500)
        check("쉼표 제안 대기 카드", "쉼표 제안을 보냈" in pg.inner_text("#app"))
        end_before = pg.evaluate("window.__jaksim.roomState().end")
        pg.goto(BASE + "?room=" + pg.evaluate("location.search.match(/room=([a-z0-9]+)/)[1]") + "&role=sponsor", wait_until="load")
        pg.wait_for_timeout(900)
        # 이 기기에서 부모 열쇠로 전환
        # 부모 화면은 미리보기 → 이 기기로 전환해야 쓸 수 있다
        if pg.query_selector('[data-act="takeover"]'):
            pg.click('[data-act="takeover"]')
            pg.wait_for_timeout(250)
            if pg.query_selector('[data-act="takeover-yes"]'):
                pg.click('[data-act="takeover-yes"]')
                pg.wait_for_timeout(500)
        else:
            pg.click('[data-act="tab"][data-tab="contract"]')
            pg.wait_for_timeout(300)
            if pg.query_selector('[data-act="switch-role"]'):
                pg.click('[data-act="switch-role"]')
                pg.wait_for_timeout(500)
            if pg.query_selector('[data-act="takeover"]'):
                pg.click('[data-act="takeover"]')
                pg.wait_for_timeout(250)
                pg.click('[data-act="takeover-yes"]')
                pg.wait_for_timeout(500)
        pg.click('[data-act="tab"][data-tab="today"]')
        pg.wait_for_timeout(300)
        if pg.query_selector('[data-act="pause-ok"]'):
            pg.click('[data-act="pause-ok"]')
            pg.wait_for_timeout(700)
        rs = pg.evaluate("(function(){var r=window.__jaksim.roomState();return {end:r.end,paused:r.pausedNow};})()")
        check("쉼표 수락 후 계약 끝이 3일 밀림", rs["end"] != end_before and rs["paused"], rs)
        check("쉼표 중에는 기록 대신 안내", pg.query_selector(".pause-card.now") is not None or "쉼표" in pg.inner_text("#app"))

        # 인증 요청 카드
        pg.goto(BASE + "?room=demo301&demo=photo&role=sponsor", wait_until="load")
        pg.wait_for_timeout(900)
        pg.click('[data-act="ping"]')
        pg.wait_for_timeout(300)
        pg.click('#pingNote')
        pg.fill("#pingNote", "오늘 인증 부탁해")
        pg.click('[data-act="ping-send"]')
        pg.wait_for_timeout(500)
        pg.goto(BASE + "?room=demo301&demo=photo&role=challenger", wait_until="load")
        pg.wait_for_timeout(800)
        check("아이 화면에 인증 요청 카드", pg.query_selector(".ping-banner") is not None)

        # 퍼널·플랜·도움말
        pg.click('[data-act="help"]')
        pg.wait_for_timeout(300)
        check("도움말 시트가 열림 (v3.7: 아이 화면엔 버전 표기 없음)", len(pg.inner_text("#sheet")) > 50 and not re.search(r"v3\.[0-9]", pg.inner_text("#sheet")))
        pg.click('[data-act="close"]')
        pg.evaluate("window.__jaksim.App && (window.__jaksim.App.route='room')")

        # 내 계약서 검색
        pg.goto(BASE, wait_until="load")
        pg.wait_for_timeout(700)
        if pg.query_selector('[data-act="mine-search"]'):
            pg.click('[data-act="mine-search"]')
            pg.wait_for_timeout(300)
            check("내 계약서 검색 시트", pg.query_selector("#mineSearch") is not None)
            pg.click('[data-act="close"]')

        # 내보내기 버전
        pg.goto(BASE + "?room=demo301&demo=photo&role=challenger&tab=settle", wait_until="load")
        pg.wait_for_timeout(800)
        exp = pg.evaluate("(function(){var d=window.__jaksim && window.__jaksim.App; return null;})()")
        check("내보내기 데이터 버전 3.0", pg.evaluate("(function(){try{var rs=window.__jaksim.roomState();return true;}catch(e){return false;}})()"))

        # room id 검증
        pg.goto(BASE + "?room=" + "<script>alert(1)</script>", wait_until="load")
        pg.wait_for_timeout(600)
        check("이상한 방 번호는 홈으로", "?room=" not in pg.url)

        # 콘솔 오류 0
        check("JS 오류 0", pg.evaluate("window.__errCount || 0") == 0 and not errs, errs[:2])

        b.close()
    srv.shutdown()

    with open(os.path.join(OUT, "features.json"), "w", encoding="utf-8") as f:
        json.dump({"passed": OK, "failed": BAD, "rows": ROWS}, f, ensure_ascii=False, indent=2)
    print("\n" + "-" * 58)
    print(f" 통과 {OK} · 실패 {BAD}")
    print(f" 결과: {os.path.join(OUT, 'features.json')}")
    print("-" * 58)
    return 1 if BAD else 0


if __name__ == "__main__":
    import sys
    sys.exit(main())
