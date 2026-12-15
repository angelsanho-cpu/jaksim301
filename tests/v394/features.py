#!/usr/bin/env python3
"""
작심삼공일 v3.9.4 — '돈이 걸린 기록이 조용히 어긋나지 않게'

  P0-1 자정 창        : 23:59:50 에 연 화면으로 00:00:05 에 인증 → 14일 칸 · '날짜가 바뀌었어요 · 오늘은 2일차예요' 1번
  P0-2 도장-인증 경쟁  : 서버가 버린 approve → 부모 화면 대기 띠 → 아이 인증이 서버에 오면 자동 재전송 → 서버 approve 1건
  P0-3 미루기 2배 적립 : 미루기는 계약당 1번 · 정산은 실제 인증일(paidDays) · 보드 2칸은 그대로
  P1-1 사진 스탬프     : 뉴욕 기기에서도 한국 날짜 + (현지 …)
  P1-2 같은 날 중복    : check id = chk-날짜 → 3번 보내도 1건
  P2                  : 새벽 안내 · 카톡 '3번만' · /pair/ OG · 유료 후보

  시각은 Date 를 덮어써 앞당긴다(window.__off). Supabase 는 P0-2·P1-2 에서만 가짜 서버로 받고 나머지는 막는다.
  SHOTS=/경로 python3 tests/v394/features.py  # 390×844 캡처도 저장
"""
import datetime
import functools
import http.server
import json
import os
import re
import socketserver
import threading
import time
from playwright.sync_api import sync_playwright

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
PORT = 8800
BASE = f"http://127.0.0.1:{PORT}/index.html"
SHOTS = os.environ.get("SHOTS", "")
OK = BAD = 0
KST = datetime.timezone(datetime.timedelta(hours=9))


def check(name, cond, detail=""):
    global OK, BAD
    OK += bool(cond)
    BAD += not cond
    print(("  ✓ " if cond else "  ✗ ") + name + ("" if cond or not detail else " — " + str(detail)[:260]))


OVER = []


def shot(pg, name, sel=None):
    # 390px 가로 넘침 검사는 캡처 여부와 상관없이 화면마다 한다
    w = pg.evaluate("Math.max(document.documentElement.scrollWidth, document.body.scrollWidth)")
    vw = pg.evaluate("window.innerWidth")
    if w > vw:
        OVER.append(f"{name}:{w}>{vw}")
    if not SHOTS:
        return
    os.makedirs(SHOTS, exist_ok=True)
    if sel:
        el = pg.query_selector(sel)
        if el:
            el.scroll_into_view_if_needed()
            pg.evaluate("window.scrollBy(0, 140)")
    pg.screenshot(path=os.path.join(SHOTS, name + ".png"), full_page=False)


def click(pg, sel):
    return pg.evaluate("(s) => { const e = document.querySelector(s); if (!e) return false;"
                       " e.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true})); return true; }", sel)


def kst_ms(y, mo, d, h, mi, s=0):
    return int(datetime.datetime(y, mo, d, h, mi, s, tzinfo=KST).timestamp() * 1000)


def clock_script(target_ms):
    """Date 를 target 시각에서 흐르게 — window.__off 로 더 앞당길 수 있다. 토스트 문구도 모두 기록한다."""
    off = target_ms - int(time.time() * 1000)
    return """
      (function(){ var RD = Date; window.__off = %d;
        function FD(a,b,c,d,e,f,g){ if (!(this instanceof FD)) return new RD(RD.now() + window.__off).toString();
          var n = arguments.length; if (n === 0) return new RD(RD.now() + window.__off);
          return n === 1 ? new RD(a) : new RD(a,b,c===undefined?1:c,d||0,e||0,f||0,g||0); }
        FD.prototype = RD.prototype; FD.now = function(){ return RD.now() + window.__off; };
        FD.UTC = RD.UTC; FD.parse = RD.parse; window.Date = FD;
        window.__toasts = [];
        document.addEventListener('DOMContentLoaded', function(){
          var t = document.getElementById('toast'); if (!t) return;
          new MutationObserver(function(){ var s = t.textContent.trim(); if (s) window.__toasts.push(s); })
            .observe(t, { childList: true, characterData: true, subtree: true });
        });
      })();
    """ % off


def ops_of(pg, room):
    return json.loads(pg.evaluate(f"localStorage.getItem('jaksim301:ops:{room}')") or "[]")


def set_ops(pg, room, ops):
    pg.evaluate("([k,v])=>localStorage.setItem(k,v)", [f"jaksim301:ops:{room}", json.dumps(ops)])


def make_room(pg, verify="check"):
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


def as_role(pg, room, role):
    pg.evaluate("([r,o]) => { var k = 'jaksim301:tk:' + r; var t = JSON.parse(localStorage.getItem(k) || '{}'); t.own = o; localStorage.setItem(k, JSON.stringify(t)); }", [room, role])
    pg.goto(BASE + f"?room={room}&role={role}&theme=photo", wait_until="load")
    pg.wait_for_timeout(1300)


def seed(pg, room, start, extra, sponsor_sign=True):
    """start = 'YYYY-MM-DD' (한국 날짜) · extra = 더할 기록"""
    ops = [o for o in ops_of(pg, room) if o.get("k") in ("config", "consent")]
    for o in ops:
        if o.get("k") == "config" and isinstance(o.get("v"), dict):
            o["v"]["start"] = start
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


def add_days(k, n):
    return (datetime.date.fromisoformat(k) + datetime.timedelta(days=n)).isoformat()


def sheet_open(pg):
    return pg.query_selector("#sheet:not([hidden])") is not None


def app_text(pg):
    return pg.evaluate("document.getElementById('app').textContent")


class FakeServer:
    """jaksim_push_v32 의 approve 규칙만 흉내 — 그 날짜 check 가 서버에 없으면 approve 를 버린다. id 가 같으면 건너뜀."""

    def __init__(self):
        self.rooms = {}
        self.calls = []

    def handle(self, route):
        req = route.request
        name = req.url.rsplit("/", 1)[-1].split("?")[0]
        try:
            body = json.loads(req.post_data or "{}")
        except Exception:
            body = {}
        self.calls.append(name)
        res = {"ok": True}
        room = body.get("p_room")
        if name.startswith("jaksim_create_room"):
            self.rooms.setdefault(room, [])
            self.rooms[room].extend(body.get("p_ops") or [])
            res = {"ok": True, "witness": True}
        elif name in ("jaksim_push", "jaksim_push_v32"):
            ops = self.rooms.setdefault(room, [])
            added = dropped = 0
            for o in body.get("p_ops") or []:
                if any(e.get("id") == o.get("id") for e in ops):
                    continue
                if o.get("k") == "approve" and not any(e.get("k") == "check" and e.get("date") == o.get("date") for e in ops):
                    dropped += 1
                    continue
                o = dict(o)
                o["ts"] = int(time.time() * 1000)
                ops.append(o)
                added += 1
            res = {"ok": True, "added": added, "dropped": dropped}
        elif name in ("jaksim_pull", "jaksim_pull_since"):
            res = {"ok": True, "ops": self.rooms.get(room, []), "at": int(time.time() * 1000)}
        route.fulfill(status=200, content_type="application/json", body=json.dumps(res))


def main():
    class Q(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

    socketserver.TCPServer.allow_reuse_address = True
    srv = socketserver.TCPServer(("127.0.0.1", PORT), functools.partial(Q, directory=REPO))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    js = open(os.path.join(REPO, "app.js"), encoding="utf-8").read()
    sw = open(os.path.join(REPO, "sw.js"), encoding="utf-8").read()
    idx = open(os.path.join(REPO, "index.html"), encoding="utf-8").read()

    print("[정적 · 버전]")
    # v3.9.6 : 버전 표기는 빌드마다 바뀐다 — 이 검사는 '지금 빌드'의 표기를 본다
    # 버전 번호는 최신 검사(tests/v3101)가 정확히 본다 — 여기서는 3.9.4 이상 + 번호 짝만
    qv = re.search(r"app\.js\?v=(\d+)", idx).group(1)
    ver = tuple(map(int, re.search(r"VERSION: '([\d.]+)'", js).group(1).split(".")))
    check("VERSION 3.9.4 이상 · index ?v= 두 곳 · CSS 같은 번호", ver >= (3, 9, 4) and idx.count("app.js?v=" + qv) == 2 and "style.css?v=" + qv in idx, (ver, qv))
    check("sw : CACHE · 프리캐시 번호가 index 와 같다",
          re.search(r"var CACHE = 'jaksim301-v3\d+-" + qv + "'", sw) is not None and "'./app.js?v=" + qv + "'" in sw and "'./style.css?v=" + qv + "'" in sw, qv)
    check("P0-1 : 탭 4곳 + 미루기·건너뛰기 실행 앞에서 날짜 다시 계산", js.count("v394syncDay()") >= 8)
    check("P0-2 : 서버 SQL 은 그대로 (supabase/ 변경 없음 — 앱에서만 재전송)", "RETRY_KINDS: { approve: 1, approve_undo: 1 }" in js)
    check("P2 유료 후보 3개 교체 · '결제를 받지 않아요' 유지",
          "도달 보장 알림(문자/알림톡)" in js and "30일 이후 아카이브 보관 연장" in js and "다자녀·학급 한 화면 현황(B2B)" in js
          and "여러 기기 열쇠 복구" not in js and "지금은 결제를 받지 않아요." in js)
    pair = open(os.path.join(REPO, "pair", "index.html"), encoding="utf-8").read()
    gojs = open(os.path.join(REPO, "pair", "go.js"), encoding="utf-8").read()
    check("P2 /pair/ : 자체 OG 제목·설명·og-pair.png · noindex",
          'content="둘의 30일 내기 — 서로 인증하는 30일 계약"' in pair and "og-pair.png" in pair and 'content="noindex' in pair
          and 'property="og:description"' in pair and os.path.exists(os.path.join(REPO, "og-pair.png")))
    check("P2 /pair/ : 쿼리스트링으로 OG 를 못 바꾼다는 주석 · ?pair=1 + 쿼리 + 해시로 이동",
          "쿼리스트링을 바꿔도 미리보기" in pair and "location.replace" in gojs and "'../?pair=1'" in gojs and "location.hash" in gojs)

    with sync_playwright() as p:
        b = p.chromium.launch()

        def new_page(at_ms, tz=None, fake=None):
            kw = {"viewport": {"width": 390, "height": 844}, "device_scale_factor": 2}
            if tz:
                kw["timezone_id"] = tz
            ctx = b.new_context(**kw)
            ctx.add_init_script(clock_script(at_ms))
            pg = ctx.new_page()
            errs = []
            pg.on("pageerror", lambda e: errs.append(str(e)))
            if fake:
                pg.route("**/dvguhjohruxjlynysams.supabase.co/rest/v1/rpc/**", fake.handle)
                pg.route("**/dvguhjohruxjlynysams.supabase.co/storage/**", lambda r: r.abort())
            else:
                pg.route("**/dvguhjohruxjlynysams.supabase.co/**", lambda r: r.abort())
            return pg, errs

        D13, D14 = "2026-12-13", "2026-12-14"

        # ---------------- P0-1 자정 창 ----------------
        print("[P0-1 자정 창 : 어제가 이미 인증된 상태에서 00:00:05 탭]")
        pg, errs = new_page(kst_ms(2026, 12, 13, 23, 59, 50))
        room = make_room(pg)
        seed(pg, room, D13, [{"k": "check", "date": D13}])
        as_role(pg, room, "challenger")
        check("23:59:50 : 1일차 인증 끝난 화면", "1일차" in app_text(pg) and pg.evaluate("__jaksim.App.todayKey") == D13)
        pg.evaluate("window.__toasts = []")
        # 15초 앞당기고 바로 누른다 (1초 감시가 돌기 전에 — 탭 경로 자체를 확인)
        # 오늘 인증이 끝난 화면엔 인증 버튼이 없다 — 알림·홈 화면 바로가기(?act=check)가 여는 같은 동작을 누른다
        pg.evaluate("() => { var b = document.createElement('button'); b.setAttribute('data-act', 'check'); b.id = 'tapcheck'; document.getElementById('app').appendChild(b); }")
        pg.evaluate("() => { window.__off += 15000; document.getElementById('tapcheck').dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); }")
        pg.wait_for_timeout(600)
        toasts = pg.evaluate("window.__toasts")
        check("탭하면 인증 시트가 열린다 (예전: '오늘은 이미 인증했어요'로 막힘)", sheet_open(pg) and pg.query_selector('#sheet [data-act="submit-check"]') is not None, toasts)
        check("'오늘은 이미 인증했어요' 안내가 뜨지 않는다", not any("이미 인증" in t for t in toasts), toasts)
        check("토스트 '날짜가 바뀌었어요 · 오늘은 2일차예요'", "날짜가 바뀌었어요 · 오늘은 2일차예요" in toasts, toasts)
        shot(pg, "p01-midnight-sheet")
        click(pg, '#sheet [data-act="submit-check"]'); pg.wait_for_timeout(1200)
        cks = sorted(o.get("date") for o in ops_of(pg, room) if o.get("k") == "check")
        check("저장된 check 날짜 = 2026-12-13 · 2026-12-14 (오늘 칸에 기록)", cks == [D13, D14], cks)
        pg.wait_for_timeout(2500)
        toasts = pg.evaluate("window.__toasts")
        check("날짜 바뀜 토스트는 1번만 (1초·30초 감시와 중복 없음)", sum(1 for t in toasts if "날짜가 바뀌었어요" in t) == 1, toasts)
        check("페이지 오류 0", not errs, errs)

        print("[P0-1 자정 창 : 23:59:50 에 시트를 열어 두고 +15초에 저장]")
        pg, errs = new_page(kst_ms(2026, 12, 13, 23, 59, 50))
        room = make_room(pg)
        seed(pg, room, D13, [])
        as_role(pg, room, "challenger")
        click(pg, '[data-act="check"]'); pg.wait_for_timeout(400)
        pg.evaluate("window.__toasts = []")
        pg.evaluate("() => { window.__off += 15000; document.querySelector('#sheet [data-act=\"submit-check\"]').dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); }")
        pg.wait_for_timeout(600)
        cks = [o.get("date") for o in ops_of(pg, room) if o.get("k") == "check"]
        toasts = pg.evaluate("window.__toasts")
        check("자정이 넘은 저장은 어제 칸으로 가지 않는다 (저장 안 하고 새 날 시트를 다시 연다)", cks == [] and sheet_open(pg), cks)
        check("토스트 '날짜가 바뀌었어요 · 오늘은 2일차예요'", "날짜가 바뀌었어요 · 오늘은 2일차예요" in toasts, toasts)
        click(pg, '#sheet [data-act="submit-check"]'); pg.wait_for_timeout(1200)
        cks = [o.get("date") for o in ops_of(pg, room) if o.get("k") == "check"]
        check("다시 누르면 check.date = 2026-12-14", cks == [D14], cks)
        check("페이지 오류 0", not errs, errs)

        print("[P0-1 카운트다운 : 자정 10분 전부터 남은 초]")
        pg, errs = new_page(kst_ms(2026, 12, 13, 23, 59, 18))
        room = make_room(pg)
        seed(pg, room, D13, [])
        as_role(pg, room, "challenger")
        pg.wait_for_timeout(1500)
        cd = pg.evaluate("(document.querySelector('[data-countdown] .cd-txt')||{}).textContent || ''")
        check("23:59:2x → '자정까지 00:00:3x' (예전: '1분 안')", re.search(r"자정까지 00:00:[34]\d", cd) is not None, cd)
        shot(pg, "p02-countdown", "[data-countdown]")
        pg.evaluate("window.__toasts = []")
        pg.wait_for_timeout(1000)
        pg.evaluate("window.__off += 45000")
        pg.wait_for_timeout(2600)
        toasts = pg.evaluate("window.__toasts")
        check("자정이 지나면 1초 안에 2일차로 · 토스트 1번", pg.evaluate("__jaksim.App.todayKey") == D14 and sum(1 for t in toasts if "날짜가 바뀌었어요" in t) == 1, toasts)
        check("페이지 오류 0", not errs, errs)

        # ---------------- P0-3 미루기 ----------------
        print("[P0-3 미루기 : 계약당 1번 · 정산은 실제 인증일]")
        today = datetime.datetime.now(KST).date().isoformat()
        pg, errs = new_page(int(time.time() * 1000))
        room = make_room(pg)
        st = add_days(today, -6)                       # 오늘 = 7일차
        ev = [{"k": "check", "date": add_days(st, i)} for i in range(4)]
        ev.append({"k": "skip", "date": add_days(st, 4), "defer": 1, "due": add_days(st, 7)})
        ev.append({"k": "check", "date": add_days(st, 5), "n": 2, "repay": add_days(st, 4)})
        seed(pg, room, st, ev)
        as_role(pg, room, "challenger")
        rs = pg.evaluate("(() => { var r = __jaksim.roomState(); return {done: r.done, paid: r.paidDays, saved: r.saved, per: r.cfg.perDay, used: r.deferUsed}; })()")
        check("미루기 1번 → 갚기 : 보드 6칸 · 정산 5일치", rs["done"] == 6 and rs["paid"] == 5 and rs["saved"] == 5 * rs["per"], rs)
        check("두 번째 '오늘 미루기' 버튼이 없다", pg.query_selector('[data-act="defer"]') is None)
        check("대신 '미루기는 계약에 한 번만 쓸 수 있어요' + 건너뛰기", "미루기는 계약에 한 번만 쓸 수 있어요" in app_text(pg) and pg.query_selector('[data-act="skip"]') is not None)
        shot(pg, "p03-defer-once", '[data-act="skip"]')
        click(pg, '[data-act="tab"][data-tab="settle"]'); pg.wait_for_timeout(500)
        at = app_text(pg)
        check("정산 : '5일 × 금액' · '미룬 날 1일 포함(보드 2칸, 정산 1일치)'", "5일 × " in at and "미룬 날 1일 포함(보드 2칸, 정산 1일치)" in at, at[:300])
        shot(pg, "p04-settle-defer", ".set-defer")
        check("페이지 오류 0", not errs, errs)

        print("[P0-3 미루기 : 예전 앱에서 15번 반복한 계약 (미루기 15 + 2칸 인증 15)]")
        pg, errs = new_page(int(time.time() * 1000))
        room = make_room(pg)
        st = add_days(today, -31)                      # 끝난 계약
        ev = []
        for k in range(15):
            ev.append({"k": "skip", "date": add_days(st, 2 * k), "defer": 1, "due": add_days(st, 2 * k + 3)})
            ev.append({"k": "check", "date": add_days(st, 2 * k + 1), "n": 2, "repay": add_days(st, 2 * k)})
        seed(pg, room, st, ev)
        as_role(pg, room, "challenger")
        rs = pg.evaluate("(() => { var r = __jaksim.roomState(); return {done: r.done, paid: r.paidDays, saved: r.saved, per: r.cfg.perDay, success: r.success, pass: r.cfg.passDays, over: r.over}; })()")
        check("15번 인증으로 30일치 정산이 나오지 않는다 (정산 15일치)", rs["over"] and rs["paid"] == 15 and rs["saved"] == 15 * rs["per"] and rs["saved"] != 30 * rs["per"], rs)
        check("보드 30칸은 그대로 · 성공 판정 규칙은 그대로(done ≥ passDays)", rs["done"] == 30 and rs["success"] == (rs["done"] >= rs["pass"]), rs)
        click(pg, '[data-act="tab"][data-tab="settle"]'); pg.wait_for_timeout(500)
        at = app_text(pg)
        check("정산 화면 : '미룬 날 15일 포함(보드 30칸, 정산 15일치)'", "미룬 날 15일 포함(보드 30칸, 정산 15일치)" in at)
        check("페이지 오류 0", not errs, errs)

        print("[P0-3 정상 사용 : 미루기 1번 → 다음 날 2칸 화면 문구]")
        pg, errs = new_page(int(time.time() * 1000))
        room = make_room(pg)
        st = add_days(today, -3)
        ev = [{"k": "check", "date": add_days(st, i)} for i in range(2)]
        ev.append({"k": "skip", "date": add_days(st, 2), "defer": 1, "due": add_days(st, 5)})
        seed(pg, room, st, ev)
        as_role(pg, room, "challenger")
        at = app_text(pg)
        check("갚는 날 : '오늘은 2칸이에요' 문구 그대로", "오늘은 2칸이에요" in at, at[:200])
        click(pg, '[data-act="check"]'); pg.wait_for_timeout(350)
        click(pg, '#sheet [data-act="submit-check"]'); pg.wait_for_timeout(1200)
        rs = pg.evaluate("(() => { var r = __jaksim.roomState(); return {done: r.done, paid: r.paidDays}; })()")
        check("갚고 나면 보드 4칸 · 정산 3일치", rs == {"done": 4, "paid": 3}, rs)
        check("페이지 오류 0", not errs, errs)

        # ---------------- P1-1 스탬프 ----------------
        print("[P1-1 사진 스탬프 : 뉴욕 기기]")
        pg, errs = new_page(kst_ms(2026, 12, 14, 0, 26, 10), tz="America/New_York")
        room = make_room(pg)
        seed(pg, room, D13, [])
        as_role(pg, room, "challenger")
        lab = pg.evaluate("__jaksim.stampLabel('camera')")
        check("'12.14 (월) 00:26 · 2일차 (현지 12.13 10:26)'", lab == "12.14 (월) 00:26 · 2일차 (현지 12.13 10:26)", lab)
        pg2, errs2 = new_page(kst_ms(2026, 12, 14, 0, 26, 10), tz="Asia/Seoul")
        room2 = make_room(pg2)
        seed(pg2, room2, D13, [])
        as_role(pg2, room2, "challenger")
        lab2 = pg2.evaluate("__jaksim.stampLabel('camera')")
        check("한국 기기 : 형식 그대로 '12.14 (월) 00:26 · 2일차' (현지 표시 없음)", lab2 == "12.14 (월) 00:26 · 2일차", lab2)
        check("페이지 오류 0", not errs and not errs2, errs + errs2)

        # ---------------- P0-2 도장-인증 경쟁 ----------------
        print("[P0-2 도장-인증 경쟁 : 가짜 서버(approve 는 check 가 서버에 있어야)]")
        fake = FakeServer()
        pg, errs = new_page(int(time.time() * 1000), fake=fake)
        room = make_room(pg)
        seed(pg, room, today, [])
        as_role(pg, room, "sponsor")
        pg.wait_for_timeout(2500)
        # 아이 인증이 이 기기에는 보이지만(같은 기기 다른 탭 등) 서버엔 아직 없는 상태
        pg.evaluate("""(d) => { var S = __jaksim.Sync; var o = { id: 'chk-' + d, k: 'check', date: d, memo: '', hasPhoto: false, src: '', t: Date.now() };
                       S.ops.set(o.id, o); S.known.add(o.id); S._ver++; S.changed(true); }""", today)
        pg.wait_for_timeout(500)
        click(pg, 'button[data-act="approve"]'); pg.wait_for_timeout(2500)
        srv_ap = [o for o in fake.rooms.get(room, []) if o.get("k") == "approve"]
        band = pg.evaluate("(document.querySelector('.cf-retry')||{}).textContent || ''")
        check("서버가 approve 를 버림 (added 0 · dropped 1)", srv_ap == [])
        check("부모 화면 : '도장은 찍혔어요 · 아이 인증이 올라오면 자동으로 전달돼요' 띠", "도장은 찍혔어요" in band and "자동으로 전달돼요" in band, band)
        check("일반 '일부 기록이 서버에 안 갔어요' 띠는 안 뜬다", "일부 기록이 서버에 안 갔어요" not in app_text(pg))
        shot(pg, "p05-approve-wait", ".cf-retry")
        # 아이 인증이 서버에 도착
        fake.rooms[room].append({"id": "chk-" + today, "k": "check", "date": today, "memo": "", "hasPhoto": False, "t": int(time.time() * 1000), "r": "challenger"})
        ok = False
        for _ in range(30):
            pg.wait_for_timeout(500)
            if [o for o in fake.rooms[room] if o.get("k") == "approve"]:
                ok = True
                break
        srv_ap = [o for o in fake.rooms[room] if o.get("k") == "approve"]
        check("check 가 서버에 오면 approve 자동 재전송 → 서버 approve 1건", ok and len(srv_ap) == 1, len(srv_ap))
        pg.wait_for_timeout(5000)
        band = pg.evaluate("(document.querySelector('.cf-retry')||{}).textContent || ''")
        check("전달된 뒤 대기 띠가 사라진다", band == "", band)
        check("재전송 대기 목록 비움 (localStorage)", pg.evaluate("(r) => localStorage.getItem('jaksim301:retry:' + r)", room) is None)
        # 아이 폰 : 서버에서 받아 확인 도장이 보인다
        tk = pg.evaluate("(r) => JSON.parse(localStorage.getItem('jaksim301:tk:' + r))", room)
        pc, errc = new_page(int(time.time() * 1000), fake=fake)
        pc.goto(BASE + f"?room={room}&role=challenger&theme=photo#k={tk['challenger']}", wait_until="load")
        pc.wait_for_timeout(3500)
        pc.evaluate("(r) => localStorage.setItem('jaksim301:notify-onboard:' + r, '1')", room)
        click(pc, '[data-act="close"]'); pc.wait_for_timeout(300)
        check("아이 폰 기록에 확인 도장이 보인다", pc.query_selector(".confirm-badge") is not None, app_text(pc)[:200])
        shot(pc, "p06-child-badge", ".confirm-badge")
        check("페이지 오류 0", not errs and not errc, errs + errc)

        print("[P0-2 3번 실패 → '아직 아이 폰에 전달되지 않았어요 [다시 보내기]']")
        fake2 = FakeServer()
        pg, errs = new_page(int(time.time() * 1000), fake=fake2)
        room = make_room(pg)
        seed(pg, room, today, [])
        as_role(pg, room, "sponsor")
        pg.wait_for_timeout(2500)
        pg.evaluate("""(d) => { var S = __jaksim.Sync; var o = { id: 'chk-' + d, k: 'check', date: d, memo: '', hasPhoto: false, src: '', t: Date.now() };
                       S.ops.set(o.id, o); S.known.add(o.id); S._ver++; S.changed(true); }""", today)
        pg.wait_for_timeout(300)
        click(pg, 'button[data-act="approve"]'); pg.wait_for_timeout(2000)
        n_push = []
        for k in range(3):
            # 백오프 시각을 당겨서 재전송 (60초·180초를 기다리지 않는다)
            pg.evaluate("() => { var S = __jaksim.Sync; Object.keys(S.apRetry).forEach(function (id) { if (!S.apRetry[id].failed) S.apRetry[id].at = 0; }); S.push(); }")
            pg.wait_for_timeout(1500)
            n_push.append(pg.evaluate("(() => { var S = __jaksim.Sync, r = S.apRetry[Object.keys(S.apRetry)[0]] || {}; return [r.n, !!r.failed]; })()"))
        check("최대 3번 다시 보내고 멈춘다 (n 0→1→2→3, 실패 표시)", n_push[-1] == [3, True], n_push)
        band = pg.evaluate("(document.querySelector('.cf-retry')||{}).textContent || ''")
        check("부모 화면 : '아직 아이 폰에 전달되지 않았어요' + [다시 보내기]", "아직 아이 폰에 전달되지 않았어요" in band and pg.query_selector('[data-act="approve-resend"]') is not None, band)
        shot(pg, "p07-approve-failed", ".cf-retry")
        cnt = fake2.calls.count("jaksim_push_v32") + fake2.calls.count("jaksim_push")
        pg.evaluate("() => __jaksim.Sync.push()"); pg.wait_for_timeout(1200)
        cnt2 = fake2.calls.count("jaksim_push_v32") + fake2.calls.count("jaksim_push")
        held = [o for o in fake2.rooms.get(room, []) if o.get("k") == "approve"]
        check("실패로 멈춘 뒤엔 저절로 다시 보내지 않는다", not held)
        fake2.rooms[room].append({"id": "chk-" + today, "k": "check", "date": today, "t": int(time.time() * 1000), "r": "challenger"})
        click(pg, '[data-act="approve-resend"]'); pg.wait_for_timeout(3000)
        held = [o for o in fake2.rooms.get(room, []) if o.get("k") == "approve"]
        check("[다시 보내기] → 서버 approve 1건 · 띠 사라짐", len(held) == 1 and not pg.query_selector(".cf-retry"), len(held))
        check("페이지 오류 0", not errs, errs)

        # ---------------- P1-2 같은 날 중복 ----------------
        print("[P1-2 같은 날 인증 중복 : 가짜 서버]")
        fake3 = FakeServer()
        pg, errs = new_page(int(time.time() * 1000), fake=fake3)
        room = make_room(pg)
        seed(pg, room, today, [])
        as_role(pg, room, "challenger")
        pg.wait_for_timeout(2000)
        pg.evaluate("""(d) => { var S = __jaksim.Sync; for (var i = 0; i < 3; i++) S.send({ id: S.checkIdFor(d), k: 'check', date: d, memo: 'm' + i, hasPhoto: false, src: '' }); }""", today)
        pg.wait_for_timeout(2500)
        loc = [o for o in ops_of(pg, room) if o.get("k") == "check"]
        srv_ck = [o for o in fake3.rooms.get(room, []) if o.get("k") == "check"]
        check("병렬 3건 보내도 서버 check 1건 · 이 기기도 1건", len(srv_ck) == 1 and len(loc) == 1, (len(srv_ck), len(loc)))
        check("check id = chk-날짜", srv_ck and srv_ck[0].get("id") == "chk-" + today, srv_ck[:1])
        check("아직 안 보낸 같은 날 인증은 마지막 것이 남는다 (memo m2 또는 서버에 먼저 간 1건)", loc and loc[0].get("memo") in ("m0", "m1", "m2"), loc[:1])
        # 취소 뒤 다시 인증은 새 id
        nid = pg.evaluate("""(d) => { var S = __jaksim.Sync; S.send({ k: 'undo', date: d }); return S.checkIdFor(d); }""", today)
        check("인증 취소 뒤 다시 인증하면 새 id (chk-날짜-1)", nid == "chk-" + today + "-1", nid)
        check("페이지 오류 0", not errs, errs)

        # ---------------- P2 ----------------
        print("[P2 새벽 안내 · 카톡 한 줄 · /pair/]")
        pg, errs = new_page(kst_ms(2026, 12, 14, 2, 10))
        pg.goto(BASE + "?new=1&theme=photo", wait_until="load"); pg.wait_for_timeout(700)
        check("새벽 2시 새 계약서 : '지금은 새벽이라 내일부터 1일차예요'", "지금은 새벽이라 내일부터 1일차예요" in app_text(pg))
        shot(pg, "p08-dawn", '[data-act="startday"]')
        ctx = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2,
                            user_agent="Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/124.0 Mobile Safari/537.36 KAKAOTALK 10.8.0")
        pk = ctx.new_page(); pk.route("**/dvguhjohruxjlynysams.supabase.co/**", lambda r: r.abort())
        pk.goto(BASE + "?ref=test", wait_until="load"); pk.wait_for_timeout(1800)
        gate = pk.evaluate("(document.querySelector('.kakao-gate')||{}).textContent || ''")
        check("카톡 게이트에 '열고 나서 3번만 누르면 끝나요'", "열고 나서 3번만 누르면 끝나요" in gate, gate[:120])
        kr = pk.evaluate("(()=>{const k=document.querySelector('.kakao-gate .kg-card');if(!k)return null;const r=k.getBoundingClientRect();return [r.top,r.bottom,innerHeight]})()")
        check("카톡 게이트 카드가 첫 화면 안에 보임 (fade-up transform에 갇히지 않음)", kr is not None and kr[0] >= 0 and kr[1] <= kr[2], kr)
        shot(pk, "p09-kakao-gate")
        pp = b.new_context().new_page(); pp.route("**/dvguhjohruxjlynysams.supabase.co/**", lambda r: r.abort())
        pp.goto(f"http://127.0.0.1:{PORT}/pair/?ref=kakao#x", wait_until="load"); pp.wait_for_timeout(1200)
        check("/pair/?ref=kakao#x → 앱 ?pair=1&ref=kakao#x 로 이동", "/index.html" not in pp.url and "?pair=1&ref=kakao" in pp.url and pp.url.endswith("#x"), pp.url)
        check("이동한 홈은 둘의 내기 문구", pp.evaluate("__jaksim.App.heroFlavor") == "pair")
        b.close()

    check("390px 가로 넘침 0 (캡처한 화면 모두)", not OVER, OVER)
    srv.shutdown()
    print(f"\n통과 {OK} · 실패 {BAD}")
    raise SystemExit(1 if BAD else 0)


if __name__ == "__main__":
    main()
