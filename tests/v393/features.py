#!/usr/bin/env python3
"""작심삼공일 v3.9.3 검사 — v3.9.1 라이브 킬러 테스트 4묶음을 브라우저에서 눌러 확인한다.

    python3 tests/v393/features.py            # 결과만
    SHOTS=/경로 python3 tests/v393/features.py  # 390×844 캡처도 저장

  P0-1 알림 거짓 '켜짐' · 개발자 문구 · 카톡 인앱 덮개
  P0-2 성인·둘의 내기 어휘 · 체크 계약 '찍는 법' · 증인 화면
  P1   미루기 시트 도피처 · 서명/편지 규칙
  P2   외부 테스트 링크(완료 후만) · 탭 전환 시 메뉴 접기
Supabase 는 막고(오프라인) 기기 저장만으로 확인한다.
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
PORT = 8799
BASE = f"http://127.0.0.1:{PORT}/index.html"
SHOTS = os.environ.get("SHOTS", "")
OK = BAD = 0
UA_KAKAO = ("Mozilla/5.0 (Linux; Android 14; SM-S921N) AppleWebKit/537.36 (KHTML, like Gecko) "
            "Chrome/124.0.0.0 Mobile Safari/537.36 KAKAOTALK 10.8.0")
KID_WORDS = re.compile(r"부모|보호자|자녀|형제|자매|아이(?!콘|폰|디|템|패드|클라우드)")


def perm_script(state):
    """Notification.permission 을 원하는 값으로 고정 (granted · denied · default)."""
    return """
      (function(){ var st = '%s';
        function N(){}; N.requestPermission = function(){ return Promise.resolve(st === 'default' ? 'denied' : st); };
        Object.defineProperty(N, 'permission', { get: function(){ return st; } });
        window.Notification = N; })();
    """ % state


def check(name, cond, detail=""):
    global OK, BAD
    OK += bool(cond)
    BAD += not cond
    print(("  ✓ " if cond else "  ✗ ") + name + ("" if cond or not detail else " — " + str(detail)[:260]))


def shot(pg, name, sel=None):
    if not SHOTS:
        return
    os.makedirs(SHOTS, exist_ok=True)
    if sel:
        el = pg.query_selector(sel)
        if el:
            el.scroll_into_view_if_needed()
            pg.evaluate("window.scrollBy(0, 120)")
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


def make_room(pg, q="", verify="check", goal=None):
    pg.goto(BASE + "?new=1&theme=photo" + q, wait_until="load")
    pg.wait_for_timeout(500)
    if goal:
        pg.fill("#goalInput", goal)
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


def seed(pg, room, start_off, extra, sponsor_sign=False):
    ops = [o for o in ops_of(pg, room) if o.get("k") in ("config", "consent")]
    for o in ops:
        if o.get("k") == "config" and isinstance(o.get("v"), dict) and "start" in o["v"]:
            o["v"]["start"] = dkey(start_off)
    t0 = 1700000000000
    ops.append({"k": "sign", "id": "s-sign", "t": t0, "role": "challenger", "sig": "data:image/png;base64,AAAA"})
    if sponsor_sign:
        ops.append({"k": "sign", "id": "s-sign2", "t": t0 + 1, "role": "sponsor", "sig": "data:image/png;base64,AAAA"})
    for i, e in enumerate(extra):
        e = dict(e)
        e.setdefault("id", f"s-{i}")
        e.setdefault("t", t0 + 1000 + i)
        ops.append(e)
    set_ops(pg, room, ops)
    pg.evaluate("(r) => localStorage.setItem('jaksim301:notify-onboard:' + r, '1')", room)


def app_text(pg):
    return pg.evaluate("document.getElementById('app').textContent")


def sheet_text(pg):
    return pg.inner_text("#sheet") if pg.query_selector("#sheet:not([hidden])") else ""


def kid_hits(t, keep=()):
    for k in keep:
        t = t.replace(k, "")
    return sorted(set(t[max(0, m.start() - 10):m.end() + 6].replace("\n", " ") for m in KID_WORDS.finditer(t)))


def main():
    class Q(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

    socketserver.TCPServer.allow_reuse_address = True
    srv = socketserver.TCPServer(("127.0.0.1", PORT), functools.partial(Q, directory=REPO))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    js = open(os.path.join(REPO, "app.js"), encoding="utf-8").read()

    print("[정적]")
    check("버전 3.9.3 이상", tuple(map(int, re.search(r"VERSION: '([\d.]+)'", js).group(1).split("."))) >= (3, 9, 3))
    check("nob-push / remind-on : 권한을 받은 뒤에만 on:true", js.count("if (okn) { saveRemind({ on: true })") == 1 and js.count("if (okp) { saveRemind({ on: true })") == 1)
    check("서버 알림 기기·함수 버전 줄은 ?debug=1 에서만", re.search(r"debug=1/\.test\(location\.search\)\s*\n\s*\? '<span class=\"spush-meta\">", js) is not None)
    check("미루기 시트에 버전 안내·그냥 건너뛰기 없음", "두 폰 모두 새 버전(3.9)" not in js and "그냥 건너뛰기 (" not in js)
    check("증인 빠른 응원에 '우리 강아지' 없음", "우리 강아지" not in js)

    with sync_playwright() as p:
        b = p.chromium.launch()

        def new_page(ua=None, perm=None, w=390, h=844):
            kw = {"viewport": {"width": w, "height": h}, "device_scale_factor": 2}
            if ua:
                kw["user_agent"] = ua
            ctx = b.new_context(**kw)
            if perm:
                ctx.add_init_script(perm_script(perm))
            pg = ctx.new_page()
            errs = []
            pg.on("pageerror", lambda e: errs.append(str(e)))
            pg.route("**/dvguhjohruxjlynysams.supabase.co/**", lambda r: r.abort())
            return pg, errs

        # ---------------- P0-1 알림 ----------------
        print("[P0-1 알림 : 권한 거부면 '켜짐' 아님 · 시트 유지]")
        pg, errs = new_page(perm="denied")
        room = make_room(pg)
        seed(pg, room, -1, [{"k": "check", "date": dkey(-1)}])
        pg.evaluate("(r) => localStorage.removeItem('jaksim301:notify-onboard:' + r)", room)
        as_role(pg, room, "challenger")
        click(pg, '[data-act="check"]'); pg.wait_for_timeout(350)
        click(pg, '[data-act="submit-check"]'); pg.wait_for_timeout(1400)
        st = sheet_text(pg)
        check("첫 인증 알림 시트 : '이 폰에선 알림이 안 돼요' + 캘린더에 넣기", "이 폰에선 알림이 안 돼요" in st and pg.query_selector('#sheet .nob-row [data-act="remind-ics"]') is not None, st[:200])
        check("거부 상태에서 '켜짐' 표시 없음", "켜짐" not in st)
        check("개발자 문구(기기 0/5대 · 알림 함수) 없음", "알림 함수" not in st and "/5대" not in st)
        shot(pg, "n01-onboard-denied")
        click(pg, '#sheet [data-act="close"]'); pg.wait_for_timeout(250)
        click(pg, '[data-act="remind"]'); pg.wait_for_timeout(400)
        st = sheet_text(pg)
        check("알림 설정 시트 : 거부 안내 + 캘린더 버튼, '기기 알림 켜기' 없음", "이 폰에선 알림이 안 돼요" in st and pg.query_selector('#sheet [data-act="remind-on"]') is None, st[:300])
        shot(pg, "n02-remind-denied")
        # 예전 기기에 on:true 가 남아 있어도 권한이 없으면 '켜짐' 아님
        pg.evaluate("(r) => { var k='jaksim301:remind:'+r; var v=JSON.parse(localStorage.getItem(k)||'{}'); v.on=true; v.time=v.time||'20:00'; localStorage.setItem(k, JSON.stringify(v)); }", room)
        as_role(pg, room, "challenger")
        click(pg, '[data-act="remind"]'); pg.wait_for_timeout(400)
        check("저장값 on:true 라도 권한 거부면 '켜짐' 없음", "켜짐" not in sheet_text(pg).split("잠금 화면")[0])
        pill = pg.query_selector('[data-act="remind"].pill')
        check("상단 알림 칩도 '알림 설정' (시각 표시 안 함)", pill is None or "알림 설정" in pill.inner_text(), pill and pill.inner_text())

        print("[P0-1 알림 : 권한 기본값 → 거부 응답이면 저장 안 함]")
        pgd, _ = new_page(perm="default")
        roomd = make_room(pgd)
        seed(pgd, roomd, -1, [{"k": "check", "date": dkey(-1)}])
        as_role(pgd, roomd, "challenger")
        click(pgd, '[data-act="remind"]'); pgd.wait_for_timeout(400)
        click(pgd, '#sheet [data-act="remind-on"]'); pgd.wait_for_timeout(600)
        rv = json.loads(pgd.evaluate(f"localStorage.getItem('jaksim301:remind:{roomd}')") or "{}")
        check("거부 응답 → on 저장 안 함 · 시트 그대로 · 안내", not rv.get("on") and pgd.query_selector("#sheet:not([hidden])") is not None and "이 폰에선 알림이 안 돼요" in sheet_text(pgd), (rv, sheet_text(pgd)[:160]))

        print("[P0-1 알림 : 허용이면 켜짐]")
        pgg, _ = new_page(perm="granted")
        roomg = make_room(pgg)
        seed(pgg, roomg, -1, [{"k": "check", "date": dkey(-1)}])
        as_role(pgg, roomg, "challenger")
        click(pgg, '[data-act="remind"]'); pgg.wait_for_timeout(400)
        click(pgg, '#sheet [data-act="remind-on"]'); pgg.wait_for_timeout(2200)
        check("허용 → '켜짐' · 끄기 버튼", "켜짐" in sheet_text(pgg) and pgg.query_selector('#sheet [data-act="remind-off"]') is not None, sheet_text(pgg)[:200])

        print("[P0-1 카톡 인앱 덮개]")
        pgk, errs_k = new_page(ua=UA_KAKAO)
        roomk = make_room(pgk)
        seed(pgk, roomk, -1, [{"k": "check", "date": dkey(-1)}])
        pgk.evaluate("sessionStorage.clear()")
        as_role(pgk, roomk, "challenger")
        g = pgk.query_selector(".kakao-gate")
        check("첫 화면을 덮는 카드 (dialog · 전체 화면)", g is not None and pgk.evaluate("(() => { var r = document.querySelector('.kakao-gate').getBoundingClientRect(); return r.width >= innerWidth - 1 && r.height >= innerHeight - 1; })()"))
        check("[브라우저로 열기] [주소 복사] [둘러보기만]", all(pgk.query_selector(f'.kakao-gate [data-act="{a}"]') for a in ("open-external", "kakao-copy", "kakao-stay")))
        shot(pgk, "n03-kakao-gate")
        click(pgk, '[data-act="kakao-stay"]'); pgk.wait_for_timeout(300)
        shot(pgk, "n04-kakao-bar")
        click(pgk, '[data-act="check"]'); pgk.wait_for_timeout(400)
        check("둘러보기 뒤에도 인증은 잠김 (덮개 다시)", pgk.query_selector(".kakao-gate") is not None and not any(o.get("k") == "check" and o.get("date") == dkey(0) for o in ops_of(pgk, roomk)))
        check("카톡 화면 오류 없음", not errs_k, errs_k[:2])

        # ---------------- P0-2 어휘 ----------------
        print("[P0-2 둘의 내기(?pair=1) 어휘]")
        goal = "부모님께 매일 전화"
        # v3.9.6 : 이름은 빈칸 + placeholder — 내기 모드의 기본 호칭('상대')은 예시로만 보인다
        pg.goto(BASE + "?new=1&theme=photo&adult=1&pair=1", wait_until="load")
        pg.wait_for_timeout(400)
        pg.evaluate("() => { try { localStorage.removeItem('jaksim301:draft'); } catch (e) {} }")
        pg.goto(BASE + "?new=1&theme=photo&adult=1&pair=1", wait_until="load")
        pg.wait_for_timeout(600)
        check("내기 · 이름 칸은 예시만 (예: 친구)",
              pg.input_value("#nameSponsor") == "" and pg.get_attribute("#nameSponsor", "placeholder") == "예: 친구",
              [pg.input_value("#nameSponsor"), pg.get_attribute("#nameSponsor", "placeholder")])
        check("내기 · 만들기 안내가 '상대'", "상대에게 보낼 링크" in app_text(pg), app_text(pg)[:120])
        roomp = make_room(pg, "&adult=1&pair=1", goal=goal)
        seed(pg, roomp, -2, [{"k": "check", "date": dkey(-2)}, {"k": "check", "date": dkey(-1)}])
        for role in ("challenger", "sponsor"):
            as_role(pg, roomp, role)
            for tab in ("today", "settle", "contract"):
                click(pg, f'[data-act="tab"][data-tab="{tab}"]'); pg.wait_for_timeout(450)
                hits = kid_hits(app_text(pg), keep=(goal,))
                check(f"내기 · {role} · {tab} : 부모/보호자/자녀/아이/형제 없음", not hits, hits)
                if role == "sponsor" and tab in ("contract", "settle"):
                    shot(pg, f"n05-pair-{tab}")
        check("사용자가 쓴 목표는 그대로 ('부모님께 매일 전화')", goal in app_text(pg))
        check("문서 제목 : 둘의 30일 내기", "둘의 30일 내기" in pg.title(), pg.title())
        as_role(pg, roomp, "sponsor")
        check("내기 · 화면 이름은 사용자가 적은 이름", "엄마의 화면" in app_text(pg), app_text(pg)[:120])
        check("형제·자매 팀 도장 없음", pg.query_selector(".team-card") is None)

        print("[P0-2 성인 계약 어휘]")
        rooma = make_room(pg, "&adult=1")
        seed(pg, rooma, -1, [{"k": "check", "date": dkey(-1)}])
        bad = []
        for role in ("challenger", "sponsor"):
            as_role(pg, rooma, role)
            for tab in ("today", "settle", "contract"):
                click(pg, f'[data-act="tab"][data-tab="{tab}"]'); pg.wait_for_timeout(450)
                bad += kid_hits(app_text(pg))
        check("성인 · 두 역할 · 세 탭 : 아이·부모 어휘 없음", not bad, bad[:6])

        print("[P0-2 아이 계약은 그대로]")
        roomkid = make_room(pg)
        seed(pg, roomkid, -1, [{"k": "check", "date": dkey(-1)}])
        as_role(pg, roomkid, "sponsor")
        click(pg, '[data-act="tab"][data-tab="contract"]'); pg.wait_for_timeout(450)
        check("아이 계약 계약서엔 '자녀 · 부모' 그대로", "자녀" in app_text(pg) and "부모" in app_text(pg))

        print("[P0-2 '찍는 법 알려주기'는 사진 계약만]")
        as_role(pg, roomkid, "sponsor")
        check("체크 계약 부모 화면 : 찍는 법 버튼 없음", pg.query_selector('[data-act="guide"]') is None)
        roomph = make_room(pg, verify="photo")
        seed(pg, roomph, -1, [{"k": "check", "date": dkey(-1)}])
        as_role(pg, roomph, "sponsor")
        check("사진 계약 부모 화면 : 찍는 법 버튼 있음", pg.query_selector('[data-act="guide"]') is not None)

        print("[P0-2 증인 화면]")
        pgw, errs_w = new_page()
        pgw.goto(BASE + "?room=demo301&role=witness", wait_until="load"); pgw.wait_for_timeout(1000)
        first = pgw.evaluate("(() => { var a = document.querySelector('.app.witness'); var h = a && a.querySelector('header'); var n = h && h.nextElementSibling; return n ? n.className : ''; })()")
        check("첫 블록이 글자 크기 선택이 아님", "wfs-ask" not in first and pgw.query_selector(".wfs-ask") is None, first)
        ws = pgw.query_selector(".wset")
        check("글자 크기는 아래 설정 한 줄 (보통·크게·아주 크게)", ws is not None and all(pgw.query_selector(f'.wset [data-fs="{k}"]') for k in ("normal", "large", "xlarge")))
        wt = app_text(pgw)
        check("고정 호칭 문구 없음 (할머니 · 우리 강아지 · 손주)", not any(w in wt for w in ("할머니", "우리 강아지", "손주")), [w for w in ("할머니", "우리 강아지", "손주") if w in wt])
        shot(pgw, "n06-witness-top")
        shot(pgw, "n07-witness-bottom", ".wset")
        click(pgw, '.wset [data-fs="large"]'); pgw.wait_for_timeout(400)
        check("글자 크기 바꾸기 동작", pgw.evaluate("document.documentElement.getAttribute('data-fs') || document.documentElement.className").find("large") >= 0 or pgw.query_selector('.wset [data-fs="large"].on') is not None)
        check("증인 화면 오류 없음", not errs_w, errs_w[:2])

        # ---------------- P1 ----------------
        print("[P1 미루기 시트]")
        roomdf = make_room(pg)
        seed(pg, roomdf, -1, [{"k": "check", "date": dkey(-1)}])
        as_role(pg, roomdf, "challenger")
        click(pg, '.today-card [data-act="defer"]'); pg.wait_for_timeout(350)
        st = sheet_text(pg)
        check("미루기 시트 : 버전 안내 없음 · 그냥 건너뛰기 없음", "3.9" not in st and pg.query_selector('#sheet [data-act="skip"]') is None, st[:300])
        check("미루기 시트 : [미루기] [오늘 할게요] 두 갈래만", pg.query_selector('#sheet [data-act="defer-yes"]') is not None and len(pg.query_selector_all("#sheet button.cta, #sheet button.ghost, #sheet button.linkbtn")) == 2)
        shot(pg, "n08-defer-sheet")
        click(pg, '#sheet [data-act="close"]'); pg.wait_for_timeout(200)

        print("[P1 서명 · 편지 규칙]")
        pg.goto(BASE + "?new=1&theme=photo", wait_until="load"); pg.wait_for_timeout(500)
        hint = app_text(pg)
        check("부모 작성 화면 : 편지는 '선택' 안내 (200자 필수 아님)", "편지</b>는 선택" in pg.content() or "는 선택이에요" in hint, re.findall(r".{20}편지.{40}", hint)[:2])
        # 부모 첫 도장 → 서명 시트 → 서명 + 도장
        roomsg = make_room(pg)
        seed(pg, roomsg, -1, [{"k": "check", "date": dkey(-1)}, {"k": "check", "date": dkey(0)}])
        as_role(pg, roomsg, "sponsor")
        click(pg, '.confirm-card [data-act="approve"]'); pg.wait_for_timeout(500)
        st = sheet_text(pg)
        check("부모 첫 확인 도장 → 1화면 서명 시트", "확인 도장 전에" in st and pg.query_selector('#sheet [data-act="first-sign-save"]') is not None, st[:160])
        check("서명 전엔 도장 기록 없음", not any(o.get("k") == "approve" for o in ops_of(pg, roomsg)))
        shot(pg, "n09-sponsor-sign")
        click(pg, '#sheet [data-act="first-sign-agree"]')
        box = pg.query_selector("#sig2").bounding_box()
        pg.mouse.move(box["x"] + 20, box["y"] + 30); pg.mouse.down()
        pg.mouse.move(box["x"] + 140, box["y"] + 60, steps=8); pg.mouse.move(box["x"] + 210, box["y"] + 25, steps=8); pg.mouse.up()
        click(pg, '#sheet [data-act="first-sign-save"]'); pg.wait_for_timeout(700)
        ks = [o.get("k") + ":" + str(o.get("role", "")) for o in ops_of(pg, roomsg)]
        check("서명하면 sign:sponsor + approve 기록", "sign:sponsor" in ks and "approve:" in ks, ks)
        # 이미 서명한 부모는 바로 도장
        roomsg2 = make_room(pg)
        seed(pg, roomsg2, -1, [{"k": "check", "date": dkey(-1)}, {"k": "check", "date": dkey(0)}], sponsor_sign=True)
        as_role(pg, roomsg2, "sponsor")
        click(pg, '.confirm-card [data-act="approve"]'); pg.wait_for_timeout(500)
        check("서명한 부모는 시트 없이 바로 도장", any(o.get("k") == "approve" for o in ops_of(pg, roomsg2)) and not sheet_text(pg))
        # 아이 서명 시트에도 편지 안내 (선택)
        roomc = make_room(pg)
        as_role(pg, roomc, "challenger")
        pg.evaluate("(r) => localStorage.setItem('jaksim301:notify-onboard:' + r, '1')", roomc)
        click(pg, '[data-act="check"]'); pg.wait_for_timeout(350)
        click(pg, '[data-act="submit-check"]'); pg.wait_for_timeout(600)
        check("아이 서명 시트 : 편지는 선택 안내", "편지는 선택" in sheet_text(pg), sheet_text(pg)[:240])
        shot(pg, "n10-child-sign")

        # ---------------- P2 ----------------
        print("[P2 탭 전환 시 메뉴 접기]")
        as_role(pg, roomkid, "sponsor")
        click(pg, '[data-act="tools"]'); pg.wait_for_timeout(300)
        check("더보기 열림", pg.query_selector(".room-tools.open") is not None)
        click(pg, '[data-act="tab"][data-tab="settle"]'); pg.wait_for_timeout(400)
        check("탭 옮기면 더보기 접힘", pg.query_selector(".room-tools.open") is None)
        fr = pg.query_selector('[data-act="fold"]')
        if fr:
            k = fr.get_attribute("data-fold")
            click(pg, f'[data-act="fold"][data-fold="{k}"]'); pg.wait_for_timeout(300)
            click(pg, '[data-act="tab"][data-tab="contract"]'); pg.wait_for_timeout(300)
            click(pg, '[data-act="tab"][data-tab="settle"]'); pg.wait_for_timeout(300)
            check("접는 묶음도 탭 이동 뒤 닫힘", pg.query_selector(f'[data-act="fold"][data-fold="{k}"][aria-expanded="true"]') is None)

        print("[좁은 화면]")
        pgn, errs_n = new_page(ua=UA_KAKAO, w=320, h=640)
        roomn = make_room(pgn, "&adult=1&pair=1")
        pgn.evaluate("sessionStorage.clear()")
        as_role(pgn, roomn, "challenger", theme="receipt")
        ov = pgn.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
        check("320px 영수증 : 카톡 덮개 가로 넘침 없음", ov <= 0 and pgn.query_selector(".kakao-gate") is not None, ov)
        shot(pgn, "n11-kakao-320-receipt")
        check("화면 오류 없음", not errs and not errs_n, (errs + errs_n)[:3])
        b.close()
    srv.shutdown()
    print("-" * 60)
    print(f" 통과 {OK} · 실패 {BAD}")
    raise SystemExit(1 if BAD else 0)


if __name__ == "__main__":
    main()
