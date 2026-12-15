#!/usr/bin/env python3
"""작심삼공일 v3.9a 검사 — 기획안(2026-12-11) §2 P0-1 · P0-2 완료 기준을 브라우저에서 눌러 확인한다.

    python3 tests/v39/features.py            # 결과만
    SHOTS=/경로 python3 tests/v39/features.py  # 390×844 캡처도 저장

Supabase 는 막고(오프라인) 기기 저장만으로 확인한다.
"""
import functools
import http.server
import json
import os
import socketserver
import threading
import time
from playwright.sync_api import sync_playwright

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
PORT = 8796
BASE = f"http://127.0.0.1:{PORT}/index.html"
SHOTS = os.environ.get("SHOTS", "")
OK = BAD = 0


def check(name, cond, detail=""):
    global OK, BAD
    OK += bool(cond)
    BAD += not cond
    print(("  ✓ " if cond else "  ✗ ") + name + ("" if cond or not detail else " — " + str(detail)[:220]))


def shot(pg, name):
    if SHOTS:
        os.makedirs(SHOTS, exist_ok=True)
        pg.screenshot(path=os.path.join(SHOTS, name + ".png"), full_page=False)


def click(pg, sel):
    return pg.evaluate("(s) => { const e = document.querySelector(s); if (!e) return false;"
                       " e.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true})); return true; }", sel)


def ops_of(pg, room):
    return json.loads(pg.evaluate(f"localStorage.getItem('jaksim301:ops:{room}')") or "[]")


def set_ops(pg, room, ops):
    pg.evaluate("([k,v])=>localStorage.setItem(k,v)", [f"jaksim301:ops:{room}", json.dumps(ops)])


def make_room(pg, creator="sponsor", photo=False, album=None):
    pg.goto(BASE + "?new=1&theme=photo", wait_until="load")
    pg.wait_for_timeout(500)
    if creator == "challenger":
        click(pg, '[data-act="creator"][data-who="challenger"]')
        pg.wait_for_timeout(300)
    if not photo:
        click(pg, '[data-act="verify"][data-verify="check"]')
        pg.wait_for_timeout(200)
    if photo:
        click(pg, '[data-act="verify"][data-verify="photo"]')
        pg.wait_for_timeout(250)
        if album:
            click(pg, '[data-act="allow-album"]')
            pg.wait_for_timeout(200)
    click(pg, 'button[data-act="startday"][data-start="0"]')
    click(pg, 'button[data-act="consent-toggle"]')
    pg.fill("#nameChallenger", "지우")
    pg.fill("#nameSponsor", "엄마")
    click(pg, 'button[data-act="create-nosig"]')
    pg.wait_for_timeout(1200)
    click(pg, 'button[data-act="enter-room"]')
    pg.wait_for_timeout(1200)
    return pg.evaluate("new URLSearchParams(location.search).get('room')")


def as_role(pg, room, role):
    pg.evaluate("([r,o]) => { var k = 'jaksim301:tk:' + r; var t = JSON.parse(localStorage.getItem(k) || '{}'); t.own = o; localStorage.setItem(k, JSON.stringify(t)); }", [room, role])
    pg.goto(BASE + f"?room={room}&role={role}&theme=photo", wait_until="load")
    pg.wait_for_timeout(1300)


def draw_sig(pg):
    box = pg.query_selector("#sig2").bounding_box()
    pg.mouse.move(box["x"] + 20, box["y"] + 30)
    pg.mouse.down()
    pg.mouse.move(box["x"] + 120, box["y"] + 60, steps=8)
    pg.mouse.move(box["x"] + 200, box["y"] + 25, steps=8)
    pg.mouse.up()


def main():
    class Q(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

    socketserver.TCPServer.allow_reuse_address = True
    srv = socketserver.TCPServer(("127.0.0.1", PORT), functools.partial(Q, directory=REPO))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    js = open(os.path.join(REPO, "app.js"), encoding="utf-8").read()

    print("[정적]")
    check("서버 조건 잠금 가드는 그대로 (클라 amendStateOf locked = 기록 || 서명)", "locked: anyRecord || signedUp" in js)
    check("편지 최소 글자 200 유지", "LETTER_MIN = 200" in js)
    check("증명서 PNG 에 '부모 서명 전' 표시 연결", js.count("mark: signedRole(rs, 'sponsor') ? '' : vWords('부모 서명 전')") == 2)

    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2)
        pg = ctx.new_page()
        errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.route("**/dvguhjohruxjlynysams.supabase.co/**", lambda r: r.abort())

        print("[P0-1 서명 게이트 : 부모가 만든 계약, 아이 첫 인증]")
        room = make_room(pg, "sponsor")
        check("부모 계약 만들기", bool(room), room)
        as_role(pg, room, "challenger")
        check("서명 전 오늘 화면에 편지 숙제 카드 없음", pg.query_selector(".letter-card.need") is None)
        shot(pg, "01-child-today-unsigned")
        click(pg, '[data-act="check"]'); pg.wait_for_timeout(350)
        click(pg, '[data-act="submit-check"]'); pg.wait_for_timeout(500)
        sheet = pg.query_selector('[data-act="first-sign-save"]')
        check("① 서명 전 인증 → 1화면 서명 시트", sheet is not None)
        txt = pg.inner_text("#sheet") if sheet else ""
        check("시트: 약속·하루 보상·성공 기준·건너뛰기 4줄", all(k in txt for k in ["약속", "하루 보상", "성공 기준", "건너뛰기"]), txt[:160])
        check("시트에 편지 칸 없음", pg.query_selector("#pledgeLetter") is None and pg.query_selector("#letterText") is None)
        shot(pg, "02-first-sign-sheet")
        click(pg, '[data-act="first-sign-save"]'); pg.wait_for_timeout(300)
        check("체크 없이 [서명하고 인증하기] → 막힘", pg.query_selector('[data-act="first-sign-save"]') is not None and
              not any(o.get("k") == "check" for o in ops_of(pg, room)))
        click(pg, '[data-act="first-sign-agree"]'); pg.wait_for_timeout(150)
        check("체크 표시 후에도 서명 칸 그대로(다시 그리지 않음)", pg.query_selector("#sig2") is not None and
              pg.get_attribute('[data-act="first-sign-agree"]', "aria-checked") == "true")
        draw_sig(pg)
        click(pg, '[data-act="first-sign-save"]'); pg.wait_for_timeout(900)
        ks = [o.get("k") for o in ops_of(pg, room)]
        check("② 서명 → 인증: sign · check 두 기록 (편지 없음)", "sign" in ks and "check" in ks and "letter" not in ks, ks)
        check("오늘 인증 완료 화면", "오늘 인증 완료" in pg.inner_text("#app") or pg.query_selector(".done-card, .today-done") is not None)
        check("서명 후 '아직 서명 전' 띠 사라짐", "아직 서명 전" not in pg.inner_text("#app"))
        shot(pg, "03-child-after-sign-check")
        check("③ 편지 없이 서명 완료", "letter" not in ks)

        print("[P0-1 : [나중에 할게요]는 인증도 취소]")
        room_b = make_room(pg, "sponsor")
        as_role(pg, room_b, "challenger")
        click(pg, '[data-act="check"]'); pg.wait_for_timeout(350)
        click(pg, '[data-act="submit-check"]'); pg.wait_for_timeout(500)
        click(pg, '#sheet [data-act="first-sign-later"]'); pg.wait_for_timeout(500)
        check("나중에 → 시트 닫힘 · 인증 기록 없음", pg.query_selector('[data-act="first-sign-save"]') is None and
              not any(o.get("k") in ("check", "sign") for o in ops_of(pg, room_b)))

        print("[P0-1 : 편지 카드는 서명 후 3일차부터]")
        ops = ops_of(pg, room)
        cfg = next(o for o in ops if o.get("k") == "config")
        start = cfg["v"]["start"]
        # 시작일을 2일 앞당겨 오늘을 3일차로 만든다 (기록은 그대로)
        import datetime
        d0 = datetime.date.fromisoformat(start) - datetime.timedelta(days=2)
        for o in ops:
            if o.get("k") == "config":
                o["v"]["start"] = d0.isoformat()
        set_ops(pg, room, ops)
        pg.goto(BASE + f"?room={room}&role=challenger&theme=photo", wait_until="load")
        pg.wait_for_timeout(1300)
        need = pg.query_selector(".letter-card.need")
        check("서명한 아이 · 3일차 → 편지 카드 '안 써도 돼요'", need is not None and "안 써도 돼요" in need.inner_text(),
              pg.evaluate("(window.__jaksim.roomState()||{}).todayDay && window.__jaksim.roomState().todayDay.i"))

        print("[P0-1 : 부모 미서명 표시]")
        click(pg, '[data-act="tab"][data-tab="settle"]'); pg.wait_for_timeout(500)
        audit = pg.query_selector(".settle-audit")
        at = audit.inner_text() if audit else ""
        check("⑤ 정산 맨 위 '부모 서명 전'", "부모 서명 전" in at, at)
        check("아이 정산에는 '확인 없이 인증' 줄 없음", "확인 없이 인증" not in at, at)
        shot(pg, "04-settle-audit-unsigned")

        print("[P0-2 : 부모 확인 도장 → 정산 숫자]")
        as_role(pg, room, "sponsor")
        click(pg, '[data-act="tab"][data-tab="settle"]'); pg.wait_for_timeout(500)
        at = (pg.query_selector(".settle-audit") or pg.query_selector("#app")).inner_text()
        check("부모 정산: 부모 확인 0일 · 확인 없이 인증 1일", "부모 확인 0일" in at and "확인 없이 인증 1일" in at, at)
        click(pg, '[data-act="tab"][data-tab="today"]'); pg.wait_for_timeout(400)
        click(pg, 'button[data-act="approve"]'); pg.wait_for_timeout(500)
        # v3.9.3 : 부모도 첫 확인 도장 전에 1화면 서명 → 서명 후 도장이 이어서 찍힌다
        check("v3.9.3 부모 첫 확인 → 서명 시트", pg.query_selector('[data-act="first-sign-save"]') is not None)
        if pg.query_selector('[data-act="first-sign-save"]'):
            pg.click('[data-act="first-sign-agree"]'); draw_sig(pg)
            pg.click('[data-act="first-sign-save"]'); pg.wait_for_timeout(700)
        click(pg, '[data-act="tab"][data-tab="settle"]'); pg.wait_for_timeout(500)
        at = (pg.query_selector(".settle-audit") or pg.query_selector("#app")).inner_text()
        check("확인 도장 후 '부모 확인 1일 · 확인 없이 인증 0일'", "부모 확인 1일" in at and "확인 없이 인증 0일" in at, at)

        print("[P0-2 : 보냈다고 표시 · 아이 수령 확인 (보상 카드 · 정산 요약)]")
        ops = ops_of(pg, room)
        now = int(time.time() * 1000)
        ops.append({"k": "reward", "id": "t-rw", "t": now, "by": "sponsor", "kind": "full", "r": "sponsor"})
        ops.append({"k": "received", "id": "t-rc", "t": now, "amount": 0, "r": "challenger"})
        set_ops(pg, room, ops)
        pg.goto(BASE + f"?room={room}&role=sponsor&theme=photo", wait_until="load")
        pg.wait_for_timeout(1300)
        click(pg, '[data-act="tab"][data-tab="settle"]'); pg.wait_for_timeout(500)
        at = (pg.query_selector(".settle-audit") or pg.query_selector("#app")).inner_text()
        check("정산 요약: 보냈다고 표시 · 아이 수령 확인 날짜", "보냈다고 표시 " in at and "아이 수령 확인 " in at and "—" not in at.split("보냈다고")[1], at)
        ps = pg.evaluate("Array.from(document.querySelectorAll('.pay-states')).map(e=>e.textContent)")
        check("보상 카드 안에 두 상태 함께", any("보냈다고 표시" in t and "수령 확인" in t for t in ps), ps)
        shot(pg, "05-settle-pay-states")

        print("[P0-2 : 새 계약 앨범 기본 끔 · 기존 방 그대로]")
        pg.goto(BASE + "?new=1&theme=photo", wait_until="load")
        pg.wait_for_timeout(500)
        click(pg, '[data-act="verify"][data-verify="photo"]'); pg.wait_for_timeout(250)
        check("새 계약 폼: 앨범 허용 기본 꺼짐", pg.get_attribute('[data-act="allow-album"]', "aria-checked") == "false")
        # v3.10.1 : 앨범 허용은 '사진 옵션' 아래 접혀 있다 — 펼쳐서 본다
        click(pg, 'details[data-det="album"] > summary'); pg.wait_for_timeout(200)
        check("힌트: 카메라 날짜 · 앨범 '확인 필요'", "확인 필요" in pg.inner_text("#app"))
        room_p = make_room(pg, "sponsor", photo=True)
        ops = ops_of(pg, room_p)
        ops.append({"k": "consent", "id": "t-cs", "t": now, "ver": "v3.9", "r": "sponsor"})
        set_ops(pg, room_p, ops)
        as_role(pg, room_p, "challenger")
        click(pg, '[data-act="check"]'); pg.wait_for_timeout(400)
        check("새 계약 인증 시트: 앨범 버튼 없음", pg.query_selector("#albumInput") is None and pg.query_selector("#photoInput") is not None)
        shot(pg, "06-check-sheet-camera-only")
        click(pg, '#sheet [data-act="close"]'); pg.wait_for_timeout(200)
        # 기존 방 = allowAlbum 이 없는 cfg
        ops = ops_of(pg, room_p)
        for o in ops:
            if o.get("k") == "config":
                o["v"].pop("allowAlbum", None)
        set_ops(pg, room_p, ops)
        pg.goto(BASE + f"?room={room_p}&role=challenger&theme=photo", wait_until="load")
        pg.wait_for_timeout(1300)
        click(pg, '[data-act="check"]'); pg.wait_for_timeout(400)
        check("기존 방(allowAlbum 없음): 앨범 버튼 그대로", pg.query_selector("#albumInput") is not None)
        click(pg, '#sheet [data-act="close"]'); pg.wait_for_timeout(200)

        print("[P0-2 : 앨범 사진 = 확인 필요]")
        today = pg.evaluate("window.__jaksim.App.todayKey")
        ops = ops_of(pg, room_p)
        ops.append({"k": "sign", "id": "t-sg", "t": now, "role": "challenger", "sig": "data:image/png;base64,iVBORw0KGgo=", "r": "challenger"})
        ops.append({"k": "check", "id": "t-ck", "t": now, "date": today, "memo": "", "hasPhoto": True, "src": "album", "r": "challenger"})
        set_ops(pg, room_p, ops)
        as_role(pg, room_p, "sponsor")
        check("부모 오늘 사진 배지 '앨범 · 확인 필요'", "앨범 · 확인 필요" in pg.inner_text("#app"))
        click(pg, '[data-act="tab"][data-tab="settle"]'); pg.wait_for_timeout(500)
        at = (pg.query_selector(".settle-audit") or pg.query_selector("#app")).inner_text()
        check("정산 요약 '앨범 사진 1일'", "앨범 사진 1일" in at, at)

        print("[P0-1 : 성인 · 둘의 내기 홈]")
        pg.goto(BASE + "?adult=1", wait_until="load"); pg.wait_for_timeout(700)
        h = pg.inner_text(".hero")
        check("④ ?adult=1 홈: '내가 나에게 주는 보상' · 도전자↔응원자", "내가 나에게 주는" in h and "도전자" in h, h[:120])
        shot(pg, "07-home-adult")
        pg.goto(BASE + "?pair=1", wait_until="load"); pg.wait_for_timeout(700)
        h = pg.inner_text(".hero")
        check("④ ?pair=1 홈: '둘의 30일 내기'", "둘의 30일 내기" in h and "내기 계약서 쓰기" in h, h[:120])
        shot(pg, "08-home-pair")
        click(pg, '.hero [data-act="new"]'); pg.wait_for_timeout(900)
        check("내기 CTA → 계약서 작성으로 adult·pair 전달", "adult=1" in pg.url and "pair=1" in pg.url and "둘의 30일 내기" in pg.inner_text("#app"), pg.url)
        pg.goto(BASE, wait_until="load"); pg.wait_for_timeout(700)
        check("기본 홈은 부모·자녀 그대로", "부모" in pg.inner_text(".hero"))
        title = pg.title()
        check("랜딩 title 은 부모·자녀 그대로", "부모" in title or "아이" in title or "자녀" in title, title)

        print("[영수증 테마 · 320px]")
        pg.set_viewport_size({"width": 320, "height": 720})
        for role in ["sponsor", "challenger"]:
            pg.goto(BASE + f"?room={room}&role={role}&theme=receipt", wait_until="load")
            pg.wait_for_timeout(1200)
            click(pg, '[data-act="tab"][data-tab="settle"]'); pg.wait_for_timeout(500)
            ov = pg.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
            check(f"영수증 테마 {role} 정산: 확인 요약 보임 · 가로 넘침 없음", pg.query_selector(".settle-audit") is not None and ov <= 0, ov)
            if role == "sponsor":
                shot(pg, "09-receipt-settle-320")
        pg.set_viewport_size({"width": 390, "height": 844})
        check("페이지 스크립트 오류 없음", not errs, errs[:3])
        b.close()
    srv.shutdown()
    print(f"\n 통과 {OK} · 실패 {BAD}")
    raise SystemExit(1 if BAD else 0)


if __name__ == "__main__":
    main()
