#!/usr/bin/env python3
"""작심삼공일 v3.9c 검사 — 기획안(2026-12-11) 킥2 오늘의 물건 · 킥3 보류권 · 이번 주 우리 집 1장.

    python3 tests/v39c/features.py            # 결과만
    SHOTS=/경로 python3 tests/v39c/features.py  # 390×844 캡처도 저장

Supabase 는 막고(오프라인) 기기 저장만으로 확인한다. 서버 쪽 규칙(hold/hold_off)은
supabase/jaksim301_v39_hold.sql 을 로컬 Postgres 에서 따로 검증한다 (docs/V39_REPORT.md).
"""
import datetime
import functools
import http.server
import json
import os
import re
import socketserver
import threading
from playwright.sync_api import sync_playwright

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
PORT = 8798
BASE = f"http://127.0.0.1:{PORT}/index.html"
SHOTS = os.environ.get("SHOTS", "")
OK = BAD = 0
PLEDGE = "밤 9시 이후 폰 안 보기"
ITEMS = ['숟가락', '신발', '리모컨', '물컵', '시계', '연필', '양말', '베개', '칫솔', '우산',
         '휴지', '지우개', '모자', '젓가락', '수건', '가방', '동전', '빗', '이불', '냄비',
         '공책', '가위', '머리끈', '텀블러', '그릇', '달력', '충전기', '인형', '손톱깎이', '열쇠']
# 사진 인증 흉내 : 320×240 JPEG 을 즉석에서 만든다 (책상 위 물건 느낌의 색 블록)
def _photo():
    import base64, io
    from PIL import Image, ImageDraw
    im = Image.new("RGB", (320, 240), (236, 214, 170))
    d = ImageDraw.Draw(im)
    d.rectangle((40, 60, 200, 200), fill=(90, 120, 170))
    d.ellipse((210, 80, 290, 160), fill=(200, 90, 70))
    b = io.BytesIO()
    im.save(b, "JPEG", quality=70)
    return "data:image/jpeg;base64," + base64.b64encode(b.getvalue()).decode()


PHOTO = _photo()


def check(name, cond, detail=""):
    global OK, BAD
    OK += bool(cond)
    BAD += not cond
    print(("  ✓ " if cond else "  ✗ ") + name + ("" if cond or not detail else " — " + str(detail)[:240]))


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


def kst_today():
    return (datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=9)).date()


def dkey(n):
    return (kst_today() + datetime.timedelta(days=n)).isoformat()


def make_room(pg, verify="photo"):
    pg.goto(BASE + "?new=1&theme=photo", wait_until="load")
    pg.wait_for_timeout(500)
    click(pg, f'[data-act="verify"][data-verify="{verify}"]')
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


def as_role(pg, room, role, theme="photo"):
    pg.evaluate("([r,o]) => { var k = 'jaksim301:tk:' + r; var t = JSON.parse(localStorage.getItem(k) || '{}'); t.own = o; localStorage.setItem(k, JSON.stringify(t)); }", [room, role])
    pg.goto(BASE + f"?room={room}&role={role}&theme={theme}", wait_until="load")
    pg.wait_for_timeout(1300)


def seed(pg, room, start_off, extra, pledge=PLEDGE):
    ops = [o for o in ops_of(pg, room) if o.get("k") in ("config", "consent")]
    for o in ops:
        if o.get("k") == "config" and isinstance(o.get("v"), dict) and "start" in o["v"]:
            o["v"]["start"] = dkey(start_off)
            o["v"]["pledge"] = pledge
    t0 = 1700000000000
    ops.append({"k": "sign", "id": "s-sign", "t": t0, "role": "challenger", "sig": "data:image/png;base64,AAAA"})
    for i, e in enumerate(extra):
        e = dict(e)
        e.setdefault("id", f"s-{i}")
        e.setdefault("t", t0 + 1000 + i)
        ops.append(e)
    set_ops(pg, room, ops)
    pg.evaluate("(r) => localStorage.setItem('jaksim301:notify-onboard:' + r, '1')", room)


def sheet_text(pg):
    return pg.inner_text("#sheet") if pg.query_selector("#sheet") else ""


def main():
    class Q(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

    socketserver.TCPServer.allow_reuse_address = True
    srv = socketserver.TCPServer(("127.0.0.1", PORT), functools.partial(Q, directory=REPO))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    js = open(os.path.join(REPO, "app.js"), encoding="utf-8").read()
    html = open(os.path.join(REPO, "index.html"), encoding="utf-8").read()
    sw = open(os.path.join(REPO, "sw.js"), encoding="utf-8").read()
    readme = open(os.path.join(REPO, "README.md"), encoding="utf-8").read()
    sql = open(os.path.join(REPO, "supabase", "jaksim301_v39_hold.sql"), encoding="utf-8").read()

    print("[정적 · 버전 · QR · SQL]")
    ver = re.search(r"VERSION: '([\d.]+)'", js).group(1)
    qv = re.search(r"app\.js\?v=(\d+)", html).group(1)
    check("버전 3.9.2 이상", tuple(map(int, ver.split("."))) >= (3, 9, 2), ver)
    check("index ?v= 와 SW 캐시 번호 일치", re.search(r"jaksim301-v3\d+-" + qv + "'", sw) is not None and f"./app.js?v={qv}" in sw and f"style.css?v={qv}" in html, qv)
    check("README 제목 · SW 머리말 같은 버전", f"— v{ver}" in readme.splitlines()[0] and f"v{ver}" in sw.splitlines()[0])
    check("SW 등록 번호 ?v=52 이상", int(re.search(r"sw\.js\?v=(\d+)", js).group(1)) >= 52)
    check("qr-week.png 있음 · 프리캐시", os.path.exists(os.path.join(REPO, "qr-week.png")) and "'./qr-week.png'" in sw)
    check("PROOF_REFS 에 week", re.search(r"PROOF_REFS = \{[^}]*week: 1", js) is not None)
    check("SQL : 허용 목록 hold(아이) · hold_off(부모)", "/* v3.9c */ 'hold'))" in sql and "/* v3.9c */ 'hold_off'))" in sql)
    check("SQL : hold 날짜 검사 · 계약당 1번 · pledge 필요", "('check', 'skip', 'undo', 'hold')" in sql and "e->>'k' = 'hold')" in sql and "'pledge'" in sql)
    check("SQL : track 에 hold · hold_off · week_card + 기존 eco_*", all(f"'{e}'" in sql for e in ("hold", "hold_off", "week_card", "eco_test", "tree_leaf")))

    with sync_playwright() as p:
        b = p.chromium.launch()

        def new_page():
            ctx = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, accept_downloads=True)
            pg = ctx.new_page()
            errs = []
            pg.on("pageerror", lambda e: errs.append(str(e)))
            pg.route("**/dvguhjohruxjlynysams.supabase.co/**", lambda r: r.abort())
            return pg, errs

        pg, errs = new_page()

        # ---------------- 킥2 오늘의 물건 ----------------
        print("[킥2 오늘의 물건]")
        room = make_room(pg, "photo")
        seed(pg, room, -2, [{"k": "check", "date": dkey(-2)}, {"k": "check", "date": dkey(-1)}])
        as_role(pg, room, "challenger")
        item = ITEMS[2 % 30]   # 3일차 (i = 2)
        click(pg, '[data-act="check"]'); pg.wait_for_timeout(500)
        st = sheet_text(pg)
        chip = pg.query_selector("#sheet .item-chip")
        check(f"인증 시트 맨 위 칩 : 오늘의 물건 · {item}", chip is not None and item in chip.inner_text(), st[:200])
        check("찍는 법 1줄 : '…이/가 사진에 함께 보이게'", re.search(re.escape(item) + "[이가] 사진에 함께 보이게", st) is not None, st[:300])
        shot(pg, "c01-item-chip")
        pg.evaluate("(d) => { window.__jaksim.App.pendingPhoto = d; window.__jaksim.App.pendingSrc = 'camera'; }", PHOTO)
        click(pg, '[data-act="submit-check"]'); pg.wait_for_timeout(1500)
        ck = [o for o in ops_of(pg, room) if o.get("k") == "check" and o.get("date") == dkey(0)]
        check(f"check op 에 item='{item}'", len(ck) == 1 and ck[0].get("item") == item, ck)
        as_role(pg, room, "sponsor")
        lab = pg.inner_text(".photo-hero .glass") if pg.query_selector(".photo-hero .glass") else ""
        check("부모 사진 라벨 '· 물건 X'", f"물건 {item}" in lab, lab)
        cf = pg.inner_text(".confirm-card") if pg.query_selector(".confirm-card") else ""
        check("부모 확인 카드 : '오늘의 물건 X이/가 사진에 보이나요?'", re.search(re.escape(item) + "[이가] 사진에 보이나요", cf) is not None, cf)
        el = pg.query_selector(".confirm-card")
        if el:
            el.scroll_into_view_if_needed()
            pg.evaluate("window.scrollBy(0, 120)")
        shot(pg, "c02-item-parent")
        # 체크 인증 계약에는 칩이 없다
        roomc = make_room(pg, "check")
        seed(pg, roomc, -1, [{"k": "check", "date": dkey(-1)}])
        as_role(pg, roomc, "challenger")
        click(pg, '[data-act="check"]'); pg.wait_for_timeout(400)
        check("체크 인증 계약엔 물건 칩 없음", pg.query_selector("#sheet .item-chip") is None)
        click(pg, '#sheet [data-act="close"]'); pg.wait_for_timeout(200)

        # ---------------- 킥3 보류권 ----------------
        print("[킥3 보류권 : 제안 → 보류 → 부모 카드 → 사과 → 도장]")
        room2 = make_room(pg, "check")
        seed(pg, room2, -1, [{"k": "check", "date": dkey(-1)}])
        as_role(pg, room2, "challenger")
        check("인증 전엔 보류 제안 없음", pg.query_selector('[data-act="hold-open"]') is None)
        click(pg, '[data-act="check"]'); pg.wait_for_timeout(350)
        click(pg, '[data-act="submit-check"]'); pg.wait_for_timeout(1300)
        click(pg, '#sheet [data-act="close"]'); pg.wait_for_timeout(250)
        off = pg.query_selector('.hold-offer [data-act="hold-open"]')
        check("인증 뒤 : '오늘 도장 보류 · 계약에 1번' 링크", off is not None and "계약에 1번" in off.inner_text())
        if off:
            off.scroll_into_view_if_needed()
        shot(pg, "c03-hold-offer")
        click(pg, '[data-act="hold-open"]'); pg.wait_for_timeout(350)
        st = sheet_text(pg)
        check("보류 시트 : 부모 약속 · 풀리면/그대로/한 번만", PLEDGE in st and "풀리면" in st and "그대로" in st and "한 번만" in st, st[:300])
        check("보류 시트 : 조사 (약속 “…”를)", "”를 오늘 못 지켰다면" in st, st[:200])
        shot(pg, "c04-hold-sheet")
        pg.fill("#holdNote", "9시 넘어서 폰 봤어요")
        click(pg, '#sheet [data-act="hold-send"]'); pg.wait_for_timeout(600)
        hd = [o for o in ops_of(pg, room2) if o.get("k") == "hold"]
        check("op : {k:'hold', date:오늘, note}", len(hd) == 1 and hd[0].get("date") == dkey(0) and hd[0].get("note") == "9시 넘어서 폰 봤어요", hd)
        hc = pg.inner_text(".hold-card") if pg.query_selector(".hold-card") else ""
        check("아이 화면 : 보류 상태 카드", "도장을 보류했어요" in hc and "사과 한마디" in hc, hc)
        check("보류 뒤엔 다시 보류 링크 없음", pg.query_selector('[data-act="hold-open"]') is None)
        el = pg.query_selector(".hold-card")
        if el:
            el.scroll_into_view_if_needed()
            pg.evaluate("window.scrollBy(0, 120)")
        shot(pg, "c05-hold-child")

        as_role(pg, room2, "sponsor")
        hc = pg.inner_text(".hold-card") if pg.query_selector(".hold-card") else ""
        check("부모 화면 : 보류 카드 + 이유(약속 · 메모)", "도장을 보류했어요" in hc and PLEDGE in hc and "9시 넘어서" in hc, hc)
        check("보류 중엔 확인 도장 카드 없음", pg.query_selector('.confirm-card [data-act="approve"]') is None)
        el = pg.query_selector(".hold-card")
        if el:
            el.scroll_into_view_if_needed()
            pg.evaluate("window.scrollBy(0, 120)")
        shot(pg, "c06-hold-parent")
        click(pg, '[data-act="holdoff-open"]'); pg.wait_for_timeout(350)
        check("사과 시트 열림 · 빠른 문구", pg.query_selector('#sheet [data-act="holdoff-quick"]') is not None, sheet_text(pg)[:200])
        click(pg, '#sheet [data-act="holdoff-send"]'); pg.wait_for_timeout(400)
        check("빈 사과는 안 보냄", not any(o.get("k") == "hold_off" for o in ops_of(pg, room2)))
        shot(pg, "c07-holdoff-sheet")
        pg.fill("#holdOffNote", "미안해, 내일부터 9시에 폰 내려놓을게")
        click(pg, '#sheet [data-act="holdoff-send"]'); pg.wait_for_timeout(600)
        ho = [o for o in ops_of(pg, room2) if o.get("k") == "hold_off"]
        check("op : {k:'hold_off', date:보류한 날, note}", len(ho) == 1 and ho[0].get("date") == dkey(0) and ho[0].get("note").startswith("미안해"), ho)
        check("풀린 뒤 확인 도장 버튼 다시 보임", pg.query_selector('.confirm-card [data-act="approve"]') is not None)
        hdn = pg.inner_text(".hold-done") if pg.query_selector(".hold-done") else ""
        check("사과 한마디 줄 (보류 풀림)", "미안해" in hdn and "보류 풀림" in hdn, hdn)
        el = pg.query_selector(".hold-done")
        if el:
            el.scroll_into_view_if_needed()
            pg.evaluate("window.scrollBy(0, 120)")
        shot(pg, "c08-holdoff-done")
        as_role(pg, room2, "challenger")
        check("아이 화면에도 사과 한마디", "미안해" in (pg.inner_text(".hold-done") if pg.query_selector(".hold-done") else ""))
        click(pg, '[data-act="tab"][data-tab="settle"]'); pg.wait_for_timeout(500)
        tset = pg.inner_text("#app")
        check("정산 기록 : '보류 1회 · 해제 1회'", re.search(r"보류\s*1회\s*·\s*해제\s*1회", tset) is not None, tset[:400])
        tl = pg.evaluate("(document.querySelector('.timeline') || {}).textContent || ''")
        check("기록 줄 : '보류 → 풀림'", "보류 → 풀림" in tl, tl[:300])

        print("[킥3 보류권 : 1회 · 조건]")
        # 이미 쓴 계약 (다음 날) → 제안 없음
        ops = ops_of(pg, room2)
        for o in ops:
            if o.get("k") == "config" and isinstance(o.get("v"), dict) and "start" in o["v"]:
                o["v"]["start"] = dkey(-2)
            if o.get("date"):
                o["date"] = (datetime.date.fromisoformat(o["date"]) - datetime.timedelta(days=1)).isoformat()
        ops.append({"k": "check", "id": "c-next", "t": 1700000009000, "date": dkey(0)})
        set_ops(pg, room2, ops)
        as_role(pg, room2, "challenger")
        check("한 번 쓰면 다음 날엔 보류 링크 없음", pg.query_selector('[data-act="hold-open"]') is None)
        # 두 번째 hold op 가 들어와도 첫 번째만
        ops = ops_of(pg, room2)
        ops.append({"k": "hold", "id": "h-2", "t": int(datetime.datetime.now().timestamp() * 1000) + 60000, "date": dkey(0), "note": "또"})
        set_ops(pg, room2, ops)
        as_role(pg, room2, "sponsor")
        st2 = pg.evaluate("(() => { var rs = window.__jaksim.roomState(); return {hold: rs.hold, on: rs.holdOn, today: rs.todayDay && rs.todayDay.date, ck: !!(rs.todayDay && rs.todayDay.rec && rs.todayDay.rec.check), appr: rs.todayApproved}; })()")
        check("두 번째 hold op 무시 (오늘 확인 도장 그대로)", pg.query_selector('.confirm-card [data-act="approve"]') is not None and pg.query_selector(".hold-card") is None, st2)
        # 부모 약속이 없는 계약엔 보류권 없음
        room3 = make_room(pg, "check")
        seed(pg, room3, -1, [{"k": "check", "date": dkey(-1)}, {"k": "check", "date": dkey(0)}], pledge="")
        as_role(pg, room3, "challenger")
        check("부모 약속 없는 계약엔 보류 링크 없음", pg.query_selector('[data-act="hold-open"]') is None)
        # 이미 도장 찍힌 날엔 보류 제안 없음
        room4 = make_room(pg, "check")
        seed(pg, room4, -1, [{"k": "check", "date": dkey(-1)}, {"k": "check", "date": dkey(0)}, {"k": "approve", "date": dkey(0), "r": "sponsor"}])
        as_role(pg, room4, "challenger")
        check("이미 도장 찍힌 날엔 보류 링크 없음", pg.query_selector('[data-act="hold-open"]') is None)
        # 보류 중 approve op 가 들어와도 도장 막기 (앱)
        room5 = make_room(pg, "check")
        seed(pg, room5, -1, [{"k": "check", "date": dkey(-1)}, {"k": "check", "date": dkey(0)},
                             {"k": "hold", "date": dkey(0), "note": "", "r": "challenger"}])
        as_role(pg, room5, "sponsor")
        pg.evaluate("(d) => { var b = document.createElement('button'); b.setAttribute('data-act','approve'); b.setAttribute('data-date', d); b.id='fakeApprove'; document.body.appendChild(b); }", dkey(0))
        click(pg, "#fakeApprove"); pg.wait_for_timeout(500)
        check("보류 중 도장 시도 → 기록 안 됨", not any(o.get("k") == "approve" for o in ops_of(pg, room5)))
        click(pg, '[data-act="tab"][data-tab="settle"]'); pg.wait_for_timeout(500)
        check("정산 기록 : '보류 1회 · 해제 0회'", re.search(r"보류\s*1회\s*·\s*해제\s*0회", pg.inner_text("#app")) is not None)

        # ---------------- 이번 주 우리 집 1장 ----------------
        print("[이번 주 우리 집 1장]")
        as_role(pg, room, "sponsor")
        wb = pg.query_selector('.sp-card [data-act="week-card-share"]')
        check("부모 오늘 화면 : [이번 주 우리 집 1장 n/7]", wb is not None and "이번 주 우리 집 1장" in wb.inner_text(), wb and wb.inner_text())
        if wb:
            wb.scroll_into_view_if_needed()
        shot(pg, "c09-week-button")
        # 이번 주 시트 (일요일 카드·메뉴에서 여는 시트) 를 직접 연다
        pg.evaluate("() => { var b = document.createElement('button'); b.setAttribute('data-act','week-card'); b.id='wko'; document.body.appendChild(b); }")
        click(pg, "#wko"); pg.wait_for_timeout(400)
        check("이번 주 시트에 공유·저장 버튼", pg.query_selector('#sheet [data-act="week-card-save"]') is not None and pg.query_selector('#sheet [data-act="week-card-share"]') is not None)
        shot(pg, "c10-week-sheet")
        with pg.expect_download(timeout=20000) as dl:
            click(pg, '#sheet [data-act="week-card-save"]')
        d = dl.value
        path = os.path.join(SHOTS or "/tmp", "c11-week-card.png")
        d.save_as(path)
        from PIL import Image
        im = Image.open(path)
        check("이번 주 카드 PNG 1080×1350", im.size == (1080, 1350), im.size)
        check("파일 이름 '작심삼공일_이번주_'", d.suggested_filename.startswith("작심삼공일_이번주_"), d.suggested_filename)
        check("week_card 퍼널 기록", pg.evaluate("Number(localStorage.getItem('jaksim301:fn:week_card') || 0)") >= 1)
        as_role(pg, room, "challenger")
        check("아이 오늘 화면엔 주간 카드 버튼 없음", pg.query_selector('.sp-card [data-act="week-card-share"]') is None)

        print("[테마 · 좁은 화면]")
        pg.set_viewport_size({"width": 320, "height": 700})
        as_role(pg, room5, "sponsor", theme="receipt")
        ov = pg.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
        check("영수증 320px : 보류 카드 가로 넘침 없음", ov <= 0 and pg.query_selector(".hold-card") is not None, ov)
        shot(pg, "c12-hold-receipt-320")
        as_role(pg, room, "challenger", theme="receipt")
        click(pg, '[data-act="check"]'); pg.wait_for_timeout(300)
        ov = pg.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
        check("영수증 320px : 화면 가로 넘침 없음", ov <= 0, ov)
        check("화면 오류 없음", not errs, errs[:3])
        b.close()
    srv.shutdown()
    print("-" * 60)
    print(f" 통과 {OK} · 실패 {BAD}")
    raise SystemExit(1 if BAD else 0)


if __name__ == "__main__":
    main()
