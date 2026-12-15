#!/usr/bin/env python3
"""작심삼공일 v3.9b 검사 — 기획안(2026-12-11) P0-3 · P0-4 · 킥1 완료 기준을 브라우저에서 눌러 확인한다.

    python3 tests/v39b/features.py            # 결과만
    SHOTS=/경로 python3 tests/v39b/features.py  # 390×844 캡처도 저장

Supabase 는 막고(오프라인) 기기 저장만으로 확인한다. 날짜는 계약 시작일·기록 날짜를 앞당겨 흉내 낸다.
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
PORT = 8797
BASE = f"http://127.0.0.1:{PORT}/index.html"
SHOTS = os.environ.get("SHOTS", "")
OK = BAD = 0
UA_IOS = ("Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 "
          "(KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1")
UA_KAKAO = ("Mozilla/5.0 (Linux; Android 14; SM-S921N) AppleWebKit/537.36 (KHTML, like Gecko) "
            "Chrome/124.0.0.0 Mobile Safari/537.36 KAKAOTALK 10.8.0")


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
    """오늘(한국 시각)에서 n일 뒤 날짜 (n 이 음수면 지난날)."""
    return (kst_today() + datetime.timedelta(days=n)).isoformat()


def make_room(pg):
    pg.goto(BASE + "?new=1&theme=photo", wait_until="load")
    pg.wait_for_timeout(500)
    click(pg, '[data-act="verify"][data-verify="check"]')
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


def seed(pg, room, start_off, extra):
    """계약 시작일을 오늘+start_off 로 옮기고, 아이 서명 + extra 기록만 남긴다."""
    ops = [o for o in ops_of(pg, room) if o.get("k") in ("config", "consent")]
    for o in ops:
        if o.get("k") == "config" and isinstance(o.get("v"), dict) and "start" in o["v"]:
            o["v"]["start"] = dkey(start_off)
    t0 = 1700000000000
    ops.append({"k": "sign", "id": "s-sign", "t": t0, "role": "challenger", "sig": "data:image/png;base64,AAAA"})
    for i, e in enumerate(extra):
        e = dict(e)
        e.setdefault("id", f"s-{i}")
        e.setdefault("t", t0 + 1000 + i)
        ops.append(e)
    set_ops(pg, room, ops)
    # 이 방의 알림 온보딩은 이미 본 것으로 (카드·시트 검사에 방해되지 않게)
    pg.evaluate("(r) => localStorage.setItem('jaksim301:notify-onboard:' + r, '1')", room)


def strip_label(pg):
    el = pg.query_selector(".week-strip")
    return el.get_attribute("aria-label") if el else ""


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
    sitemap = open(os.path.join(REPO, "sitemap.xml"), encoding="utf-8").read()
    mt = open(os.path.join(REPO, "minggi-test", "index.html"), encoding="utf-8").read()
    sql = open(os.path.join(REPO, "supabase", "jaksim301_v39b_track.sql"), encoding="utf-8").read()

    print("[정적 · 버전 4곳 · 사이트맵 · 역링크 · SQL]")
    ver = re.search(r"VERSION: '([\d.]+)'", js).group(1)
    qv = re.search(r"app\.js\?v=(\d+)", html).group(1)
    check("버전 3.9.1 이상", tuple(map(int, ver.split("."))) >= (3, 9, 1), ver)
    check("index ?v= 와 SW 캐시 번호 일치", re.search(r"jaksim301-v3\d+-" + qv + "'", sw) is not None and f"./app.js?v={qv}" in sw and f"style.css?v={qv}" in html, qv)
    check("README 제목에 같은 버전", f"— v{ver}" in readme.splitlines()[0], readme.splitlines()[0])
    check("SW 머리말에 같은 버전", f"v{ver}" in sw.splitlines()[0], sw.splitlines()[0])
    check("SW 등록 번호 ?v=51 이상", int(re.search(r"sw\.js\?v=(\d+)", js).group(1)) >= 51)
    lm = re.search(r"jaksim301/</loc>\s*<lastmod>([\d-]+)</lastmod>", sitemap).group(1)
    check("sitemap '/' lastmod 2026-12-11 이후", lm >= "2026-12-11", lm)
    check("테스트 결과 하단에 작심(성인) 역링크 1줄", mt.count("?new=1&amp;adult=1&amp;ref=test") == 1)
    check("SQL : eco_test · eco_chores · eco_blog 허용 목록", all(f"'{e}'" in sql for e in ("eco_test", "eco_chores", "eco_blog")))
    check("SQL : 기존 이벤트 그대로 (tree_leaf · check · home_view)", all(f"'{e}'" in sql for e in ("tree_leaf", "check", "home_view")))

    with sync_playwright() as p:
        b = p.chromium.launch()

        def new_page(ua=None):
            kw = {"viewport": {"width": 390, "height": 844}, "device_scale_factor": 2}
            if ua:
                kw["user_agent"] = ua
            ctx = b.new_context(**kw)
            pg = ctx.new_page()
            errs = []
            pg.on("pageerror", lambda e: errs.append(str(e)))
            pg.route("**/dvguhjohruxjlynysams.supabase.co/**", lambda r: r.abort())
            return pg, errs

        pg, errs = new_page()

        # ---------------- P0-3 알림 온보딩 ----------------
        print("[P0-3 첫 인증 뒤 알림 온보딩 · 안드로이드/PC]")
        room = make_room(pg)
        as_role(pg, room, "challenger")
        ops = ops_of(pg, room)
        ops.append({"k": "sign", "id": "on-sign", "t": 1700000000000, "role": "challenger", "sig": "data:image/png;base64,AAAA"})
        set_ops(pg, room, ops)
        as_role(pg, room, "challenger")
        click(pg, '[data-act="check"]'); pg.wait_for_timeout(350)
        click(pg, '[data-act="submit-check"]'); pg.wait_for_timeout(1400)
        rows = pg.query_selector_all(".nob-row")
        check("첫 인증 직후 온보딩 시트", len(rows) == 3, len(rows))
        txt = pg.inner_text("#sheet") if pg.query_selector("#sheet") else ""
        check("① 알림 켜기 ② 캘린더 ③ 홈 화면 순서", txt.find("이 폰 알림 켜기") < txt.find("캘린더에 30일") < txt.find("홈 화면에 추가"), txt[:200])
        # v3.9.3 : 권한이 거부된 브라우저(헤드리스 기본)면 ① 줄은 '켜기' 대신 '이 폰에선 알림이 안 돼요 · 캘린더에 넣기'
        check("기존 부품 연결 (nob-push 또는 거부 안내 · remind-ics · install-guide)",
              (pg.query_selector('#sheet [data-act="nob-push"]') is not None or "이 폰에선 알림이 안 돼요" in pg.inner_text("#sheet"))
              and pg.query_selector('#sheet [data-act="remind-ics"]') is not None
              and bool(pg.query_selector('#sheet [data-act="install-guide"], #sheet [data-act="install"]')))
        check("방마다 1회 키 저장", bool(pg.evaluate(f"localStorage.getItem('jaksim301:notify-onboard:{room}')")))
        shot(pg, "b01-onboard-android")
        click(pg, '#sheet [data-act="close"]'); pg.wait_for_timeout(300)
        # 두 번째 인증(취소 후 다시) 에는 뜨지 않는다
        click(pg, '[data-act="undo"]'); pg.wait_for_timeout(300)
        click(pg, '[data-act="undo-yes"]'); pg.wait_for_timeout(500)
        click(pg, '[data-act="check"]'); pg.wait_for_timeout(350)
        click(pg, '[data-act="submit-check"]'); pg.wait_for_timeout(1400)
        check("두 번째 인증엔 온보딩 시트 없음", pg.query_selector(".nob-row") is None)
        check("인증은 정상 기록", any(o.get("k") == "check" for o in ops_of(pg, room)))

        print("[P0-3 아이폰 사파리 · 카톡 인앱]")
        pgi, errs_i = new_page(UA_IOS)
        roomi = make_room(pgi)
        as_role(pgi, roomi, "challenger")
        o2 = ops_of(pgi, roomi)
        o2.append({"k": "sign", "id": "i-sign", "t": 1700000000000, "role": "challenger", "sig": "data:image/png;base64,AAAA"})
        set_ops(pgi, roomi, o2)
        as_role(pgi, roomi, "challenger")
        click(pgi, '[data-act="check"]'); pgi.wait_for_timeout(350)
        click(pgi, '[data-act="submit-check"]'); pgi.wait_for_timeout(1400)
        ti = pgi.inner_text("#sheet") if pgi.query_selector("#sheet") else ""
        check("iOS : 캘린더 → 홈 화면 먼저 (알림 켜기 행 없음)", "캘린더에 30일" in ti and "홈 화면에 추가" in ti and "이 폰 알림 켜기" not in ti and ti.find("캘린더") < ti.find("홈 화면에 추가"), ti[:200])
        check("iOS : 공유 → 홈 화면에 추가 그림 1장", pgi.query_selector("#sheet .nob-fig") is not None)
        shot(pgi, "b02-onboard-ios")
        check("iOS 화면 오류 없음", not errs_i, errs_i[:2])

        pgk, errs_k = new_page(UA_KAKAO)
        roomk = make_room(pgk)
        as_role(pgk, roomk, "challenger")
        o3 = ops_of(pgk, roomk)
        o3.append({"k": "sign", "id": "k-sign", "t": 1700000000000, "role": "challenger", "sig": "data:image/png;base64,AAAA"})
        set_ops(pgk, roomk, o3)
        as_role(pgk, roomk, "challenger")
        # v3.9.3 : 카톡 인앱은 첫 화면을 덮는 [브라우저로 열기] 카드 + 인증 잠금
        gate = pgk.query_selector(".kakao-gate")
        check("카톡 인앱 : 첫 화면 덮개 카드 [브라우저로 열기]", gate is not None and pgk.query_selector('.kakao-gate [data-act="open-external"]') is not None)
        shot(pgk, "b03-kakao-gate")
        click(pgk, '[data-act="kakao-stay"]'); pgk.wait_for_timeout(300)
        check("카톡 인앱 : 둘러보기 → 덮개 접고 얇은 줄", pgk.query_selector(".kakao-gate") is None and pgk.query_selector(".kakao-bar") is not None)
        click(pgk, '[data-act="check"]'); pgk.wait_for_timeout(400)
        check("카톡 인앱 : 인증 잠금 (시트 없음 · 기록 없음 · 덮개 다시)", pgk.query_selector('#sheet [data-act="submit-check"]') is None
              and not any(o.get("k") == "check" for o in ops_of(pgk, roomk)) and pgk.query_selector(".kakao-gate") is not None)

        # ---------------- P0-3 이틀 결석 카드 ----------------
        print("[P0-3 이틀 결석 카드]")
        room2 = make_room(pg)
        seed(pg, room2, -4, [{"k": "check", "date": dkey(-4)}, {"k": "check", "date": dkey(-3)}])
        as_role(pg, room2, "challenger")
        t = pg.inner_text("#app")
        check("아이 : '이틀 놓쳤어요 · 오늘 한 칸이면 다시 이어져요'", "이틀 놓쳤어요" in t and "오늘 한 칸이면 다시 이어져요" in t, t[:300])
        check("아이 : [지금 인증] [3일 쉼표 부탁]", pg.query_selector('.miss-card [data-act="check"]') is not None and pg.query_selector('.miss-card [data-act="pause-open"]') is not None)
        check("한 줄 안내(yday-line)와 겹치지 않음", pg.query_selector(".yday-line") is None)
        shot(pg, "b04-miss-child")
        click(pg, '.miss-card [data-act="pause-open"]'); pg.wait_for_timeout(300)
        check("3일 쉼표 시트 열림", "3일 쉼표" in (pg.inner_text("#sheet") if pg.query_selector("#sheet") else ""))
        click(pg, '#sheet [data-act="close"]'); pg.wait_for_timeout(250)
        as_role(pg, room2, "sponsor")
        t = pg.inner_text("#app")
        check("부모 : '이틀째 조용해요 · 찌르기보다 한마디'", "이틀째 조용해요" in t and "찌르기보다 한마디" in t, t[:300])
        check("부모 : [응원 한마디] [찌르기]", pg.query_selector('.miss-card [data-act="ping-care"]') is not None and pg.query_selector('.miss-card [data-act="nudge"]') is not None)
        click(pg, '.miss-card [data-act="ping-care"]'); pg.wait_for_timeout(300)
        check("응원 한마디 시트 : 따뜻한 빠른 문구", "오늘 한 칸이면 돼" in (pg.inner_text("#sheet") if pg.query_selector("#sheet") else ""))
        click(pg, '#sheet [data-act="close"]'); pg.wait_for_timeout(250)
        shot(pg, "b05-miss-parent")
        # 하루만 놓쳤으면 카드 대신 예전 한 줄
        room3 = make_room(pg)
        seed(pg, room3, -2, [{"k": "check", "date": dkey(-2)}])
        as_role(pg, room3, "challenger")
        check("하루만 놓치면 카드 없음 · 한 줄만", pg.query_selector(".miss-card") is None and pg.query_selector(".yday-line") is not None)
        # 미룬 날은 결석이 아니다
        room3b = make_room(pg)
        seed(pg, room3b, -3, [{"k": "check", "date": dkey(-3)}, {"k": "skip", "date": dkey(-2), "defer": 1, "due": dkey(1)}])
        as_role(pg, room3b, "challenger")
        check("미룬 날 다음 하루 결석은 카드 없음", pg.query_selector(".miss-card") is None)

        # ---------------- 킥1 내일 두 칸 ----------------
        print("[킥1 내일 두 칸 : 미루기 → 상환]")
        room4 = make_room(pg)
        seed(pg, room4, -1, [{"k": "check", "date": dkey(-1)}])
        as_role(pg, room4, "challenger")
        db = pg.query_selector('.today-card [data-act="defer"]')
        check("건너뛰기 자리에 '오늘 미루기 · 내일 2칸'", db is not None and "내일 2칸" in db.inner_text())
        check("예전 건너뛰기 버튼은 숨김", pg.query_selector('.today-card [data-act="skip"]') is None)
        shot(pg, "b06-defer-button")
        click(pg, '.today-card [data-act="defer"]'); pg.wait_for_timeout(300)
        st = pg.inner_text("#sheet") if pg.query_selector("#sheet") else ""
        check("미루기 시트 : 갚으면/못 갚으면 규칙", "갚으면" in st and "못 갚으면" in st and "건너뛰기 1번" in st, st[:200])
        shot(pg, "b07-defer-sheet")
        click(pg, '#sheet [data-act="defer-yes"]'); pg.wait_for_timeout(600)
        sk = [o for o in ops_of(pg, room4) if o.get("k") == "skip"]
        check("op : {k:'skip', defer:1, due:D+3}", len(sk) == 1 and sk[0].get("defer") == 1 and sk[0].get("due") == dkey(3) and sk[0].get("date") == dkey(0), sk)
        t = pg.inner_text("#app")
        check("오늘 카드 : '오늘은 미뤘어요 · 내일 2칸이면 그대로'", "오늘은 미뤘어요" in t and "내일 2칸이면 그대로 이어져요" in t, t[:300])
        check("이번 주 줄 : 미룸", "미룸" in strip_label(pg), strip_label(pg))
        shot(pg, "b08-deferred-today")
        as_role(pg, room4, "sponsor")
        check("부모 : '오늘은 미룸'", "오늘은 미룸" in pg.inner_text("#app"))
        # 하루 뒤로 : 시작일·기록을 하루씩 앞당긴다
        ops = ops_of(pg, room4)
        for o in ops:
            if o.get("k") == "config" and isinstance(o.get("v"), dict) and "start" in o["v"]:
                o["v"]["start"] = dkey(-2)
            if o.get("k") in ("check", "skip") and o.get("date"):
                o["date"] = (datetime.date.fromisoformat(o["date"]) - datetime.timedelta(days=1)).isoformat()
            if o.get("k") == "skip":
                o["due"] = dkey(2)
        set_ops(pg, room4, ops)
        as_role(pg, room4, "challenger")
        t = pg.inner_text("#app")
        check("다음 날 : '오늘은 2칸이에요'", "오늘은 2칸이에요" in t, t[:300])
        bb = pg.query_selector('.today-card .big-btn')
        check("인증 버튼 : '오늘 2칸 채우기'", bb is not None and "2칸 채우기" in bb.inner_text())
        check("미룬 날이 있으면 미루기 버튼 대신 건너뛰기 (1개만)", pg.query_selector('.today-card [data-act="defer"]') is None)
        shot(pg, "b09-repay-today")
        click(pg, '[data-act="check"]'); pg.wait_for_timeout(350)
        click(pg, '[data-act="submit-check"]'); pg.wait_for_timeout(1200)
        ck = [o for o in ops_of(pg, room4) if o.get("k") == "check" and o.get("date") == dkey(0)]
        check("op : {k:'check', n:2, repay:D}", len(ck) == 1 and ck[0].get("n") == 2 and ck[0].get("repay") == dkey(-1), ck)
        t = pg.inner_text("#app")
        check("완료 배지 : '오늘 2칸 · 미룬 날까지'", "오늘 2칸" in t, t[:200])
        shot(pg, "b10-repaid")
        mc = pg.query_selector_all(".mosaic .mcell")
        mtxt = " ".join((c.get_attribute("aria-label") or "") for c in mc)
        check("30칸 보드 : 미룬 날 갚음 · 오늘 인증 2칸", "미룬 날 갚음" in mtxt and "인증 2칸" in mtxt, mtxt[:200])
        as_role(pg, room4, "sponsor")
        lab = strip_label(pg)
        check("이번 주 줄 : 갚음 · 2칸", "갚음" in lab and "2칸" in lab, lab)
        sr = pg.inner_text(".streak-row") if pg.query_selector(".streak-row") else ""
        check("연속 3일 유지 (인증·갚음·2칸)", re.search(r"(^|\D)3일", sr) is not None, sr[:120])
        as_role(pg, room4, "challenger")
        click(pg, '[data-act="tab"][data-tab="settle"]'); pg.wait_for_timeout(500)
        tset = pg.inner_text("#app")
        check("정산 : 3일 인증 (미룬 날 갚음 = 2일치)", re.search(r"(^|\D)3\s*/\s*30|3일 인증|인증 3일", tset) is not None, tset[:300])
        shot(pg, "b11-repaid-settle")

        print("[킥1 내일 두 칸 : 기한 초과 → 건너뜀 확정]")
        room5 = make_room(pg)
        seed(pg, room5, -5, [{"k": "check", "date": dkey(-5)}, {"k": "skip", "date": dkey(-4), "defer": 1, "due": dkey(-1)},
                             {"k": "check", "date": dkey(-3)}, {"k": "check", "date": dkey(-2)}, {"k": "check", "date": dkey(-1)}])
        as_role(pg, room5, "challenger")
        lab = strip_label(pg)
        check("기한 지난 미룸은 '건너뜀'", "건너뜀" in lab and "미룸" not in lab, lab)
        # v3.9.4 P0-3 : 미루기는 계약에 한 번 — 기한 지난 미룸도 1번 쓴 것. 미루기 버튼 대신 건너뛰기 버튼에 남은 횟수
        tc = pg.inner_text(".today-card") if pg.query_selector(".today-card") else ""
        m = re.search(r"(\d+)번 남음", tc)
        check("건너뛰기 1번 차감 (여유 3 → 2)", m is not None and m.group(1) == "2", tc[:240])
        check("미루기 계약당 1번 : 버튼 없음 · 안내 줄", pg.query_selector('.today-card [data-act="defer"]') is None and "한 번만" in tc, tc[:240])
        sr = pg.inner_text(".streak-row") if pg.query_selector(".streak-row") else ""
        check("연속은 미룬 날 뒤부터 (3일)", "3일" in sr, sr[:120])

        print("[킥1 : 미룬 날 기한 안 → 아직 미룸 · 연속 안 끊김]")
        room6 = make_room(pg)
        seed(pg, room6, -3, [{"k": "check", "date": dkey(-3)}, {"k": "skip", "date": dkey(-2), "defer": 1, "due": dkey(1)}, {"k": "check", "date": dkey(-1)}])
        as_role(pg, room6, "challenger")
        lab = strip_label(pg)
        check("기한 안 미룸은 '미룸' 그대로", "미룸" in lab, lab)
        check("오늘 인증은 2칸 (어제 인증했어도 기한 안이면 갚기)", "오늘은 2칸이에요" in pg.inner_text("#app"))

        # ---------------- P0-4 생태계 링크 ----------------
        print("[P0-4 밍기적 생태계 링크]")
        as_role(pg, room4, "sponsor")
        click(pg, '[data-act="tab"][data-tab="settle"]'); pg.wait_for_timeout(500)
        a_test = pg.query_selector('a[data-eco="test"]')
        a_ch = pg.query_selector('a[data-eco="chores"]')
        check("v3.9.3 계약 진행 중엔 외부 테스트 링크 없음", a_test is None)
        check("정산 하단 : chores/?ref=settle", a_ch is not None and a_ch.get_attribute("href") == "chores/?ref=settle")
        if a_test:
            a_test.scroll_into_view_if_needed()
            shot(pg, "b12-eco-cert")
        click(pg, '[data-act="tab"][data-tab="contract"]'); pg.wait_for_timeout(500)
        a_bl = pg.query_selector('a[data-eco="blog"]')
        check("계약서 메뉴 : 블로그 (새 창)", a_bl is not None and a_bl.get_attribute("href") == "https://m.blog.naver.com/mingmiracleyaksa" and a_bl.get_attribute("target") == "_blank")
        if a_bl:
            a_bl.scroll_into_view_if_needed()
            shot(pg, "b13-eco-menu")
        as_role(pg, room4, "challenger")
        click(pg, '[data-act="tab"][data-tab="settle"]'); pg.wait_for_timeout(400)
        n1 = len(pg.query_selector_all("a[data-eco]"))
        click(pg, '[data-act="tab"][data-tab="contract"]'); pg.wait_for_timeout(400)
        n2 = len(pg.query_selector_all("a[data-eco]"))
        check("아이 화면엔 생태계 링크 없음", n1 == 0 and n2 == 0, (n1, n2))
        # 클릭 → 이동 + 이 기기 퍼널에 eco_* 1건
        as_role(pg, room4, "sponsor")
        click(pg, '[data-act="tab"][data-tab="settle"]'); pg.wait_for_timeout(400)
        before = pg.evaluate("Number(localStorage.getItem('jaksim301:fn:eco_chores') || 0)")
        pg.click('a[data-eco="chores"]')
        pg.wait_for_url("**/chores/**", timeout=8000)
        check("정산 링크 → 맞춤도 도착 (ref=settle)", "/chores/?ref=settle" in pg.url, pg.url)
        after = pg.evaluate("Number(localStorage.getItem('jaksim301:fn:eco_chores') || 0)")
        check("eco_chores 1건 기록", after == before + 1, (before, after))
        # 끝난 계약에서만 테스트 링크 (실제 페이지 이름으로)
        pg.goto(BASE + "?theme=photo", wait_until="load"); pg.wait_for_timeout(600)
        room_over = make_room(pg)
        seed(pg, room_over, -31, [{"k": "check", "date": dkey(-31 + i)} for i in range(28)])
        as_role(pg, room_over, "sponsor")
        click(pg, '[data-act="tab"][data-tab="settle"]'); pg.wait_for_timeout(500)
        a_test = pg.query_selector('a[data-eco="test"]')
        check("끝난 계약 : 증명서 아래 minggi-test/?ref=cert (직장인 다이어트 루틴)", a_test is not None and a_test.get_attribute("href") == "minggi-test/?ref=cert" and "다이어트 루틴" in a_test.inner_text(), a_test and a_test.inner_text())
        if a_test:
            a_test.scroll_into_view_if_needed()
            shot(pg, "b12-eco-cert-over")
        pg.click('a[data-eco="test"]')
        pg.wait_for_url("**/minggi-test/**", timeout=8000)
        check("증명서 링크 → 밍기적 테스트 도착 (ref=cert)", "/minggi-test/?ref=cert" in pg.url, pg.url)
        check("eco_test 1건 기록", pg.evaluate("Number(localStorage.getItem('jaksim301:fn:eco_test') || 0)") >= 1)
        back = pg.query_selector("#cta-jaksim")
        check("테스트 페이지에 작심 역링크 (들어온 ref=cert 로 덮지 않고 ref=test 유지)",
              back is not None and (back.get_attribute("href") or "").endswith("?new=1&adult=1&ref=test"), back and back.get_attribute("href"))

        print("[테마 · 좁은 화면]")
        pg.set_viewport_size({"width": 320, "height": 700})
        pg.goto(BASE + f"?room={room2}&role=challenger&theme=receipt", wait_until="load"); pg.wait_for_timeout(1200)
        ov = pg.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
        check("영수증 테마 320px : 결석 카드 가로 넘침 없음", ov <= 0 and pg.query_selector(".miss-card") is not None, ov)
        shot(pg, "b14-miss-receipt-320")
        pg.goto(BASE + f"?room={room6}&role=challenger&theme=receipt", wait_until="load"); pg.wait_for_timeout(1200)
        ov = pg.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
        check("영수증 테마 320px : 2칸 카드 가로 넘침 없음", ov <= 0, ov)
        check("화면 오류 없음", not errs, errs[:3])
        b.close()
    srv.shutdown()
    print("-" * 60)
    print(f" 통과 {OK} · 실패 {BAD}")
    raise SystemExit(1 if BAD else 0)


if __name__ == "__main__":
    main()
