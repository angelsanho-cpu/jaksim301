#!/usr/bin/env python3
"""작심삼공일 v3.2 기능 검사 — 브라우저에서 실제로 눌러 확인한다.

    python3 tests/v32/features.py

Supabase 는 막고(오프라인) 기기 저장만으로 확인한다.
증인 화면만 RPC 응답을 가짜로 주어(역할 witness) 렌더·한마디를 확인한다.
결과: reports/jaksim-v32/features.json
"""
import functools
import http.server
import datetime
import json
import os
import socketserver
import threading
from datetime import date, timedelta
from playwright.sync_api import sync_playwright

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.normpath(os.path.join(REPO, "..", "reports", "jaksim-v32"))
PORT = 8796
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
    ROWS.append({"ok": bool(cond), "name": name, "detail": str(detail)[:200]})
    print(("  ✓ " if cond else "  ✗ ") + name + ("" if cond or not detail else " — " + str(detail)[:160]))


LONG_LETTER = "30일 뒤의 나야, 매일 조금씩 해낸 게 자랑스러워. 처음 시작할 때는 귀찮아서 그만두고 싶을 것 같았는데 엄마랑 같이 정한 약속이라 끝까지 해 보기로 했어. 힘든 날엔 조금만 해도 괜찮다고 나에게 말해 줄게. 이 편지를 읽을 때 나는 어떤 사람이 되어 있을까? 다 끝나면 받은 돈으로 서점에 가서 읽고 싶던 책을 살 거야. 포기하고 싶어지는 날에는 오늘 쓴 이 마음을 꼭 기억하자. 할 수 있어!"  # v3.4 : 아이가 만들 때 편지 200자 필수


def new_room(pg, creator="challenger", letter="", goal="매일 책 20분 읽기"):
    """오프라인으로 계약을 만들고 방 번호를 돌려준다 (verify=check)."""
    pg.goto(BASE + "?new=1&theme=photo", wait_until="load")
    pg.wait_for_timeout(450)
    if creator == "challenger":
        pg.click('[data-act="creator"][data-who="challenger"]')
    # v3.7 : 아이가 만들 때도 보호자 확인 체크 (안심핑#2)
    pg.click('[data-act="consent-toggle"]')
    pg.click('[data-act="verify"][data-verify="check"]')
    pg.click('[data-act="startday"][data-start="0"]')
    g = pg.query_selector("#goalInput")
    g.fill(goal)
    if creator == "challenger":
        pg.fill("#letterInput", letter or LONG_LETTER)
        pg.dispatch_event("#letterInput", "input")
    pg.fill("#nameChallenger", "지우")
    pg.fill("#nameSponsor", "엄마")
    pg.click('[data-act="create-nosig"]')
    pg.wait_for_timeout(900)
    room = pg.evaluate("window.__jaksim && window.__jaksim.App.created && window.__jaksim.App.created.id")
    pg.click('[data-act="enter-room"]')
    pg.wait_for_timeout(900)
    return room


def switch_to(pg, room, role):
    pg.goto(BASE + f"?room={room}&role={role}", wait_until="load")
    pg.wait_for_timeout(700)
    own = pg.evaluate("(function(){try{return (JSON.parse(localStorage.getItem('jaksim301:tk:'+window.__jaksim.App.room))||{}).own||''}catch(e){return ''}})()")
    if own and own != role:
        btn = pg.query_selector('[data-act="takeover"]')
        if btn:
            btn.click()
            pg.wait_for_timeout(200)
            pg.click('[data-act="takeover-yes"]')
            pg.wait_for_timeout(700)


def sign_first(pg):
    """v3.9a : 서명 전 아이가 인증하면 1화면 서명 시트가 먼저 뜬다 — 체크 · 서명 · [서명하고 인증하기]"""
    if not pg.query_selector('[data-act="first-sign-save"]'):
        return False
    pg.click('[data-act="first-sign-agree"]')
    box = pg.query_selector("#sig2").bounding_box()
    pg.mouse.move(box["x"] + 20, box["y"] + 30)
    pg.mouse.down()
    pg.mouse.move(box["x"] + 120, box["y"] + 60, steps=8)
    pg.mouse.move(box["x"] + 200, box["y"] + 25, steps=8)
    pg.mouse.up()
    pg.click('[data-act="first-sign-save"]')
    pg.wait_for_timeout(700)
    return True


def do_check(pg):
    pg.click('[data-act="check"]')
    pg.wait_for_timeout(300)
    pg.click('[data-act="submit-check"]')
    pg.wait_for_timeout(600)
    sign_first(pg)
    close_onboard(pg)


def close_onboard(pg):
    """v3.9b : 방의 첫 인증 뒤 1회 뜨는 알림 온보딩 시트를 닫는다 (다음 단계 버튼을 가리지 않게)."""
    pg.wait_for_timeout(800)
    if pg.query_selector(".nob-list, .nob-warn"):
        pg.evaluate("() => { const b = document.querySelector('#sheet [data-act=\"close\"]'); if (b) b.click(); }")
        pg.wait_for_timeout(300)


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

        # ---------- 정적 · 홈 ----------
        pg.goto(BASE, wait_until="load")
        pg.wait_for_timeout(700)
        html = pg.content()
        js = open(os.path.join(REPO, "app.js"), encoding="utf-8").read()
        boot = open(os.path.join(REPO, "boot.js"), encoding="utf-8").read()
        csp = pg.get_attribute('meta[http-equiv="Content-Security-Policy"]', "content") or ""
        check("CSP script-src 에 unsafe-inline 없음", "'unsafe-inline'" not in csp.split("script-src")[1].split(";")[0], csp[:80])
        check("인라인 실행 스크립트 없음(boot.js 로 이동)", "window.top !== window.self" in boot and "<script src=\"boot.js" in html)
        check("홈 하단 v3.2 이상 표기", bool(__import__("re").search(r"작심삼공일 v3\.(?:[2-9]|1\d)", pg.inner_text("#app"))))
        check("앱 빌드 v3.2 이상", bool(__import__("re").search(r"VERSION: '3\.(?:[2-9]|1\d)", js)))
        check("1월 1일 겨울방학 챌린지 띠", pg.query_selector(".challenge-bar") is not None)
        pg.click('[data-act="challenge-close"]')
        pg.wait_for_timeout(250)
        check("챌린지 띠 닫기 저장", pg.query_selector(".challenge-bar") is None)
        svg_empty = pg.evaluate("Array.from(document.querySelectorAll('.trust-box svg.ic')).filter(s=>s.childElementCount===0).length")
        check("빈 아이콘 0개(key/list 정의)", svg_empty == 0, f"빈 svg {svg_empty}")

        # ---------- 새 계약서 ----------
        pg.goto(BASE + "?new=1&theme=photo", wait_until="load")
        pg.wait_for_timeout(450)
        pg.click('[data-act="creator"][data-who="challenger"]')
        pg.wait_for_timeout(200)
        check("30일 뒤 편지 입력칸 (아이가 만들 때)", pg.query_selector("#letterInput") is not None)
        pg.click('[data-act="creator"][data-who="sponsor"]')
        pg.wait_for_timeout(200)
        pg.fill("#nameChallenger", "지우")
        pg.fill("#nameSponsor", "엄마")
        pg.click('[data-act="create-nosig"]')
        pg.wait_for_timeout(300)
        check("보호자 동의 없이 시작 → 안내 + 초점", pg.query_selector("#errConsent") is not None and
              pg.evaluate("document.activeElement.getAttribute('data-act')") == "consent-toggle")
        pg.click('[data-act="amount"][data-amt="custom"]')
        pg.wait_for_timeout(250)
        check("금액 오류 칸 aria-describedby", pg.get_attribute("#customAmt", "aria-describedby") in (None, "errAmt"))
        check("이름 입력에 label for", pg.query_selector('label[for="nameChallenger"]') is not None)
        check("금액 칩 aria-pressed", pg.get_attribute('[data-act="amount"][data-amt="custom"]', "aria-pressed") == "true")

        # 편지 포함 계약 (아이)
        room = new_room(pg, "challenger", letter=LONG_LETTER)
        check("새 방 번호는 난수 16진수(c+12자)", bool(room) and len(room) == 13 and room.startswith("c"), room)
        check("증인 열쇠도 기기에 저장", pg.evaluate("!!(JSON.parse(localStorage.getItem('jaksim301:tk:'+window.__jaksim.App.room)||'{}').witness)"))
        check("편지가 계약 이벤트로 저장", pg.evaluate("JSON.parse(localStorage.getItem('jaksim301:ops:'+window.__jaksim.App.room)||'[]').some(o=>o.k==='letter')"))

        # 오늘 인증 → (v3.9a 서명 시트) → 부모 확인 도장
        pg.click('[data-act="check"]')
        pg.wait_for_timeout(300)
        pg.click('[data-act="submit-check"]')
        pg.wait_for_timeout(600)
        check("v3.9a 서명 전 인증 → 1화면 서명 시트", pg.query_selector('[data-act="first-sign-save"]') is not None)
        check("v3.9a 서명 시트에 편지 칸 없음", pg.query_selector("#pledgeLetter") is None)
        sign_first(pg)
        ops = pg.evaluate("JSON.parse(localStorage.getItem('jaksim301:ops:'+window.__jaksim.App.room)||'[]').map(o=>o.k)")
        check("v3.9a 서명 → 인증 두 기록 (sign · check)", "sign" in ops and "check" in ops, ops)
        check("아이 오늘 인증 완료", "오늘 인증 완료" in pg.inner_text("#app"))
        check("v3.9a 서명 후 '아직 서명 전' 띠 없음", "아직 서명 전" not in pg.inner_text("#app"))
        switch_to(pg, room, "sponsor")
        check("부모 화면 확인 도장 카드", pg.query_selector('button[data-act="approve"]') is not None)
        pg.click('button[data-act="approve"]')
        pg.wait_for_timeout(450)
        # v3.9.3 : 부모도 첫 확인 도장 전에 한 번 서명 (아이 첫 인증 전 서명과 같은 규칙)
        check("v3.9.3 부모 첫 도장 전 → 1화면 서명 시트", "확인 도장 전에" in (pg.inner_text("#sheet") if pg.query_selector("#sheet") else ""))
        sign_first(pg)
        ops = pg.evaluate("JSON.parse(localStorage.getItem('jaksim301:ops:'+window.__jaksim.App.room)||'[]').map(o=>o.k+':'+(o.role||''))")
        check("v3.9.3 부모 서명 → 도장 (sign:sponsor · approve)", "sign:sponsor" in ops and any(o.startswith("approve") for o in ops), ops)
        check("확인 도장 후 '확인했어요' 문구", "확인했어요" in pg.inner_text("#app"))
        switch_to(pg, room, "challenger")
        check("아이 화면 '엄마가 봤어요' 배지", pg.query_selector(".confirm-badge") is not None)
        switch_to(pg, room, "sponsor")
        pg.click('button[data-act="approve-undo"]')
        pg.wait_for_timeout(350)
        check("확인 도장 취소", pg.query_selector('button[data-act="approve"]') is not None)

        # ---------- 소원권 사용 ----------
        ops = json.loads(pg.evaluate("localStorage.getItem('jaksim301:ops:'+window.__jaksim.App.room)"))
        start = date.today() - timedelta(days=8)
        for o in ops:
            if o.get("k") == "config":
                o["v"]["start"] = start.isoformat()
        t0 = max([o.get("t", 1) for o in ops] or [1]) + 1
        for i in range(8):
            d = (start + timedelta(days=i)).isoformat()
            ops.append({"k": "check", "id": f"wish{i}", "t": t0 + i, "date": d, "memo": "", "hasPhoto": False})
        pg.evaluate("([k,v])=>localStorage.setItem(k,v)", [f"jaksim301:ops:{room}", json.dumps(ops)])
        pg.goto(BASE + f"?room={room}&role=sponsor", wait_until="load")
        pg.wait_for_timeout(900)
        check("8일 연속 → 소원권 1장", "소원권 1장" in pg.inner_text("#app"))
        btn = pg.query_selector('[data-act="wish-use"]')
        check("부모 소원권 '썼어요' 버튼", btn is not None)
        if btn:
            btn.click()
            pg.wait_for_timeout(400)
            check("소원권 사용 표시", "쓴 1장" in pg.inner_text("#app"))

        # ---------- 형제 팀 ----------
        room2 = new_room(pg, "challenger", goal="영단어 20개 외우기")
        do_check(pg)
        pg.wait_for_timeout(400)
        check("형제 팀 카드(같은 기기 두 계약)", pg.query_selector('.team-card') is not None)
        pg.click('[data-act="team-open"]')
        pg.wait_for_timeout(300)
        link = pg.query_selector(f'[data-act="team-link"][data-room="{room}"]')
        check("형제 계약 선택 목록", link is not None)
        if link:
            link.click()
            pg.wait_for_timeout(450)
            check("둘 다 인증 → 팀 도장", pg.query_selector(".team-stamp") is not None)
            check("팀 도장 문구", "팀 도장" in pg.inner_text("#app"))

        # ---------- 미달 영수증 · 편지 열림 ----------
        pg.goto(BASE + f"?room={room}&role=challenger&tab=settle", wait_until="load")
        pg.wait_for_timeout(900)
        check("편지 봉인 상태", "봉인" in pg.inner_text("#app") or "잠김" in pg.inner_text("#app"))
        ops = json.loads(pg.evaluate("localStorage.getItem('jaksim301:ops:'+window.__jaksim.App.room)"))
        for o in ops:
            if o.get("k") == "config":
                o["v"]["start"] = (date.today() - timedelta(days=30)).isoformat()
                o["v"]["passDays"] = 30
        pg.evaluate("([k,v])=>localStorage.setItem(k,v)", [f"jaksim301:ops:{room}", json.dumps(ops)])
        pg.goto(BASE + f"?room={room}&role=challenger&tab=settle", wait_until="load")
        pg.wait_for_timeout(900)
        check("30일이 끝나면 편지 열림", "30일 뒤의 나야" in pg.inner_text("#app"))
        check("계약 종료 미달 영수증", "이번 계약 영수증" in pg.inner_text("#app") or "이번 계약은 여기까지예요" in pg.inner_text("#app"))

        # ---------- CSV 수식 인젝션 ----------
        ops = json.loads(pg.evaluate("localStorage.getItem('jaksim301:ops:'+window.__jaksim.App.room)"))
        for o in ops:
            if o.get("k") == "check":
                o["memo"] = "=1+1"
        pg.evaluate("([k,v])=>localStorage.setItem(k,v)", [f"jaksim301:ops:{room}", json.dumps(ops)])
        # v3.7 (안심핑#13) : 기록 파일·엑셀 저장은 부모 화면에만
        pg.goto(BASE + f"?room={room}&role=sponsor&tab=settle", wait_until="load")
        pg.wait_for_timeout(800)
        # v3.8 : 기록 보관은 '보관 · 더 보기' 묶음 안 — 펼친 뒤 내려받기
        if pg.query_selector('[data-act="fold"][data-fold="more"]'):
            pg.click('[data-act="fold"][data-fold="more"]')
            pg.wait_for_timeout(350)
        try:
            with pg.expect_download(timeout=5000) as dl:
                pg.click('[data-act="export-csv"]')
            path = dl.value.path()
            csv = open(path, encoding="utf-8-sig").read()
            check("CSV: = 시작 메모에 ' 붙임", "'=1+1" in csv, csv[:80])
        except Exception as e:  # noqa: BLE001
            check("CSV 내보내기", False, str(e)[:120])

        # ---------- 포커스 복원 ----------
        pg.goto(BASE + f"?room={room}&role=challenger", wait_until="load")
        pg.wait_for_timeout(700)
        pg.focus('[data-act="tab"][data-tab="settle"]')
        pg.keyboard.press("Enter")
        pg.wait_for_timeout(400)
        foc = pg.evaluate("document.activeElement && document.activeElement.getAttribute('data-tab')")
        check("다시 그린 뒤 키보드 초점 유지", foc == "settle", foc)

        # ---------- 두 번 눌러도 한 번만 ----------
        room3 = new_room(pg, "challenger", goal="줄넘기 300개")
        pg.wait_for_timeout(500)
        # 오늘을 비운 뒤 두 번 연속 누른다
        ops = json.loads(pg.evaluate("localStorage.getItem('jaksim301:ops:'+window.__jaksim.App.room)"))
        # v3.8.4 : 앱의 하루는 한국 시각(KST) 기준 — CI(UTC)에서도 같은 날짜를 쓰도록
        today = (datetime.datetime.utcnow() + datetime.timedelta(hours=9)).date().isoformat()
        ops = [o for o in ops if not (o.get("k") == "check" and o.get("date") == today)]
        # v3.9a : 서명 게이트가 두 번 누르기 검사를 가리지 않게 — 아이 서명을 미리 넣어 둔다
        if not any(o.get("k") == "sign" and o.get("role") == "challenger" for o in ops):
            ops.append({"k": "sign", "role": "challenger", "sig": "data:image/png;base64,iVBORw0KGgo=", "id": "t-sign-dbl", "t": 1})
        pg.evaluate("([k,v])=>localStorage.setItem(k,v)", [f"jaksim301:ops:{room3}", json.dumps(ops)])
        pg.goto(BASE + f"?room={room3}&role=challenger", wait_until="load")
        pg.wait_for_timeout(700)
        pg.click('[data-act="check"]')
        pg.wait_for_timeout(250)
        pg.evaluate("(function(){var b=document.getElementById('submitCheck'); b.click(); b.click();})()")
        pg.wait_for_timeout(600)
        n = pg.evaluate("JSON.parse(localStorage.getItem('jaksim301:ops:'+window.__jaksim.App.room)||'[]').filter(o=>o.k==='check'&&o.date==='%s').length" % today)
        check("두 번 눌러도 오늘 기록 1개", n == 1, n)

        # ---------- 냉장고 QR ----------
        # 오늘 기록을 다시 비우고 연다 (이미 인증한 날에는 인증 시트 대신 완료 안내)
        ops = json.loads(pg.evaluate("localStorage.getItem('jaksim301:ops:'+window.__jaksim.App.room)"))
        ops = [o for o in ops if not (o.get("k") == "check" and o.get("date") == today)]
        pg.evaluate("([k,v])=>localStorage.setItem(k,v)", [f"jaksim301:ops:{room3}", json.dumps(ops)])
        pg.goto(BASE + f"?room={room3}&role=challenger&act=check", wait_until="load")
        pg.wait_for_timeout(1300)
        check("냉장고 QR → 상태 준비 뒤 인증 시트", pg.query_selector("#submitCheck") is not None)

        # ---------- 가족 증인 (RPC 가짜 응답) ----------
        ctx2 = b.new_context(viewport={"width": 390, "height": 844})
        w = ctx2.new_page()
        werrs = []
        w.on("pageerror", lambda e: werrs.append(str(e)))
        today_s = date.today().isoformat()
        wops = [
            {"id": "cfg-w", "k": "config", "t": 1, "v": {"goal": "매일 책 20분 읽기", "perDay": 5000, "passDays": 27,
             "start": (date.today() - timedelta(days=5)).isoformat(), "names": {"challenger": "지우", "sponsor": "엄마"},
             "v23": True, "creator": "sponsor", "consent": {"t": 1, "by": "sponsor"}}},
            {"id": "ck-w", "k": "check", "t": 2, "date": today_s, "memo": "오늘도 완료", "hasPhoto": False},
            {"id": "ap-w", "k": "approve", "t": 3, "date": today_s, "r": "sponsor"},
            {"id": "wn-w", "k": "witness_note", "t": 4, "note": "할머니가 응원한단다", "r": "witness"},
        ]

        def mock(route):
            u = route.request.url
            if "/rpc/jaksim_pull" in u:
                route.fulfill(status=200, content_type="application/json", body=json.dumps({"ok": True, "role": "witness", "ops": wops}))
            else:
                route.fulfill(status=200, content_type="application/json", body=json.dumps({"ok": True, "added": 1}))
        w.route("**/dvguhjohruxjlynysams.supabase.co/**", mock)
        # 토큰을 먼저 심는다
        w.goto(BASE + "?theme=photo", wait_until="load")
        w.evaluate("localStorage.setItem('jaksim301:tk:cwitness1234', JSON.stringify({witness:'" + "w" * 32 + "', own:'witness'}))")
        w.goto(BASE + "?room=cwitness1234&role=witness&theme=photo#k=" + "w" * 32, wait_until="load")
        w.wait_for_timeout(1200)
        check("증인 화면 진입", "가족 증인" in w.inner_text("#app"), w.inner_text("#app")[:80])
        check("증인 화면은 읽기 전용(인증 버튼 없음)", w.query_selector('[data-act="check"]') is None)
        check("증인에게 기존 한마디 보임", "할머니가 응원한단다" in w.inner_text("#app"))
        check("증인은 사진 영역 없음", w.query_selector(".mosaic") is None)
        w.fill("#witnessNote", "우리 지우 최고!")
        w.click('[data-act="witness-note"]')
        w.wait_for_timeout(500)
        check("증인 한마디 남기기", "한마디를 남겼어요" in w.inner_text("#app") or w.query_selector(".toast.show") is not None)
        check("증인 화면 JS 오류 없음", not werrs, "; ".join(werrs[:2]))

        # ---------- 오류 ----------
        check("페이지 스크립트 오류 없음", not errs, "; ".join(errs[:3]))
        b.close()
    srv.shutdown()

    with open(os.path.join(OUT, "features.json"), "w", encoding="utf-8") as f:
        json.dump({"passed": OK, "failed": BAD, "rows": ROWS}, f, ensure_ascii=False, indent=2)
    print("\n" + "-" * 60)
    print(f" 통과 {OK} · 실패 {BAD}")
    print(f" 결과: {os.path.join(OUT, 'features.json')}")
    return 1 if BAD else 0


if __name__ == "__main__":
    import sys
    sys.exit(main())
