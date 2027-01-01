#!/usr/bin/env python3
"""작심삼공일 v3.9.5 검사 — 인증 수첩 · 30일 여정 예고 (v3.9.6 빌드에서 회귀 확인)

    python3 tests/v395/features.py            # 결과만
    SHOTS=/경로 python3 tests/v395/features.py  # 390×844 캡처도 저장

Supabase 는 막고(오프라인) 기기 저장만으로 확인한다.
  · 여정 예고 : 7일차 첫 주 체크 · 15일차 반환점 · 성공 기준일(27/30) 보상 달성선
  · 인증 수첩 : 날짜별 사진·메모 목록 · 사진 불러오기 · 빈 상태 · 체크만 한 기록
  · 접근성   : 44px 버튼 · 이미지 alt · aria-label · 새 카드 대비 4.5:1 · 390/360 넘침 0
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


def check(name, cond, detail=""):
    global OK, BAD
    OK += bool(cond)
    BAD += not cond
    print(("  ✓ " if cond else "  ✗ ") + name + ("" if cond or not detail else " — " + str(detail)[:260]))


def shot(pg, name):
    if not SHOTS:
        return
    try:
        os.makedirs(SHOTS, exist_ok=True)
        pg.screenshot(path=os.path.join(SHOTS, name + ".png"), full_page=False)
    except Exception:
        pass   # 캡처는 참고용 — 스레드 한도가 낮은 환경에서도 검사는 계속한다


def click(pg, sel):
    return pg.evaluate("(s) => { const e = document.querySelector(s); if (!e) return false;"
                       " e.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true})); return true; }", sel)


def text(pg, sel):
    el = pg.query_selector(sel)
    return el.inner_text() if el else ""


def kst_today():
    return (datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=9)).date()


def dkey(n):
    return (kst_today() + datetime.timedelta(days=n)).isoformat()


def ops_of(pg, room):
    return json.loads(pg.evaluate(f"localStorage.getItem('jaksim301:ops:{room}')") or "[]")


def set_ops(pg, room, ops):
    pg.evaluate("([k,v])=>localStorage.setItem(k,v)", [f"jaksim301:ops:{room}", json.dumps(ops)])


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


def as_role(pg, room, role, theme="photo"):
    pg.evaluate("([r,o]) => { var k = 'jaksim301:tk:' + r; var t = JSON.parse(localStorage.getItem(k) || '{}'); t.own = o; localStorage.setItem(k, JSON.stringify(t)); }", [room, role])
    pg.goto(BASE + f"?room={room}&role={role}&theme={theme}", wait_until="load")
    pg.wait_for_timeout(1200)


def seed(pg, room, start_off, extra):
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
    pg.evaluate("(r) => localStorage.setItem('jaksim301:notify-onboard:' + r, '1')", room)


OVERFLOW = []
CONTRAST = []


def audit(pg, name):
    """넘침 · 44px · alt · 접근 이름 · 새 카드 대비"""
    data = pg.evaluate(r"""() => {
      const out = {overflow: [], tap: [], noAlt: [], noName: [], contrast: []};
      const vw = document.documentElement.clientWidth;
      if (document.documentElement.scrollWidth > vw + 1) out.overflow.push('document');
      const vis = el => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el);
        return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && s.display !== 'none'; };
      document.querySelectorAll('button, [role="button"]').forEach(el => {
        if (!vis(el)) return;
        const r = el.getBoundingClientRect();
        /* 서브픽셀 허용 : CI 글꼴에서 43.9px처럼 반올림 44가 되는 값은 통과 (표시 값과 같은 기준) */
        if (Math.round(r.height) < 44 || Math.round(r.width) < 44) out.tap.push((el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 14) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height));
        if (!(el.getAttribute('aria-label') || el.textContent || '').trim()) out.noName.push(el.outerHTML.slice(0, 50));
      });
      document.querySelectorAll('img').forEach(im => { if (!im.hasAttribute('alt')) out.noAlt.push((im.getAttribute('src') || '').slice(0, 30)); });
      document.querySelectorAll('.j-card, .jstrip, .nb-open, .nb-item, .nb-empty').forEach(el => {
        const r = el.getBoundingClientRect();
        if (r.right > vw + 2 || r.left < -2) out.overflow.push((el.className || '') + ' ' + Math.round(r.left) + '~' + Math.round(r.right));
      });
      const parse = c => { const m = String(c).match(/rgba?\(([^)]+)\)/); if (!m) return null;
        const p = m[1].split(',').map(Number); return {r:p[0],g:p[1],b:p[2],a:p.length>3?p[3]:1}; };
      const blend = (fg, bg) => ({r: fg.r*fg.a + bg.r*(1-fg.a), g: fg.g*fg.a + bg.g*(1-fg.a), b: fg.b*fg.a + bg.b*(1-fg.a), a: 1});
      const lum = c => { const f = v => { v /= 255; return v <= 0.03928 ? v/12.92 : Math.pow((v+0.055)/1.055, 2.4); };
        return 0.2126*f(c.r) + 0.7152*f(c.g) + 0.0722*f(c.b); };
      const bgOf = el => {
        let stack = [], n = el;
        while (n && n.nodeType === 1) { const s = getComputedStyle(n); const c = parse(s.backgroundColor);
          if (c && c.a > 0) { stack.push(c); if (c.a > 0.94) break; } n = n.parentElement; }
        let base = {r: 7, g: 8, b: 11, a: 1};
        if (document.documentElement.dataset.theme === 'receipt') base = {r: 251, g: 248, b: 240, a: 1};
        if (document.documentElement.dataset.day === '1') base = {r: 244, g: 241, b: 234, a: 1};
        let out = base;
        for (let i = stack.length - 1; i >= 0; i--) out = blend(stack[i], out);
        return out;
      };
      document.querySelectorAll('.j-t b, .j-sub, .j-when, .jstrip .js-e b, .jstrip .js-e span, .jstrip-cap, .nb-date, .nb-memo, .nb-meta, .nb-open em, .nb-note, .nb-empty-t, .nb-empty-d').forEach(el => {
        if (!vis(el)) return;
        const s = getComputedStyle(el);
        const fg = parse(s.color); if (!fg) return;
        const bg = bgOf(el);
        const c = blend(fg, bg), L1 = lum(c), L2 = lum(bg);
        const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
        const fs = parseFloat(s.fontSize), bold = parseInt(s.fontWeight) >= 700;
        const need = (fs >= 24 || (fs >= 18.66 && bold)) ? 3 : 4.5;
        if (ratio < need) out.contrast.push((el.className || el.tagName) + ' ' + ratio.toFixed(2) + '<' + need + ' ' + (el.textContent || '').trim().slice(0, 12));
      });
      return out;
    }""")
    check(f"{name} · 가로 넘침 0", not data["overflow"], "; ".join(data["overflow"][:3]))
    check(f"{name} · 누를 수 있는 것 44px", not data["tap"], "; ".join(data["tap"][:3]))
    check(f"{name} · 이미지 alt", not data["noAlt"], "; ".join(data["noAlt"][:3]))
    check(f"{name} · 접근 이름", not data["noName"], "; ".join(data["noName"][:2]))
    check(f"{name} · 새 카드 대비 4.5:1", not data["contrast"], "; ".join(data["contrast"][:4]))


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

    print("[정적 · 버전]")
    # v3.9.6 : 버전 표기는 빌드마다 바뀐다 — 이 검사는 '지금 빌드'의 표기를 본다
    check("VERSION 3.9.9 이상 · index ?v= 두 곳 · CSS 같은 번호",
          tuple(map(int, re.search(r"VERSION: '([\d.]+)'", js).group(1).split("."))) >= (3, 9, 9)
          and (lambda q: idx.count("app.js?v=" + q) == 2 and "style.css?v=" + q in idx)(re.search(r"app\.js\?v=(\d+)", idx).group(1)))
    check("sw : CACHE · 프리캐시 번호가 index 와 같다",
          (lambda q: re.search(r"var CACHE = 'jaksim301-v3\d+-" + q + "'", sw) is not None and "'./app.js?v=" + q + "'" in sw
           and "'./style.css?v=" + q + "'" in sw)(re.search(r"app\.js\?v=(\d+)", idx).group(1)))
    check("sw 등록 ?v=56 이상", int((re.search(r"serviceWorker\.register\('sw\.js\?v=(\d+)'\)", js) or [0, 0])[1]) >= 56)
    check("README v3.9.8 · 인증 수첩 · 여정", readme.startswith("# 작심삼공일 (jaksim301) — v3.")
          and "## v3.9.5 — 인증 수첩 · 30일 여정 예고" in readme)

    print("[정적 · 기능]")
    check("여정 : 함수 · 세 칸 이름", "function journeySteps(" in js and "function journeyCard(" in js
          and "function journeyStrip(" in js and "'첫 주 체크'" in js and "'반환점'" in js and "'최종 보상 달성선'" in js)
    check("수첩 : 함수 · 입구 4곳", "function notebookSheet(" in js and "function notebookRow(" in js
          and "function notebookStats(" in js and js.count('data-act="notebook"') >= 4)
    check("수첩 : 새 저장 없음 (기존 Photos.get 만 · 새 표/컬럼 없음)",
          "hydratePhotos();" in js.split("function notebookSheet(")[1][:4000]
          and "insert into" not in js.split("function notebookSheet(")[1][:4000].lower())
    check("수첩 : 빈 상태 문구", "아직 인증 사진이 없어요" in js and "아직 사진은 없어요" in js)

    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(viewport={"width": 390, "height": 844}, timezone_id="Asia/Seoul")
        ctx.route("**/dvguhjohruxjlynysams.supabase.co/**", lambda r: r.abort())
        pg = ctx.new_page()
        errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))

        # ---------- 홈 : 3칸 요약 ----------
        print("[홈 · 30일 여정 요약]")
        for w, h in [(390, 844), (360, 800)]:
            pg.set_viewport_size({"width": w, "height": h})
            pg.goto(BASE + "?theme=photo", wait_until="load")
            pg.wait_for_timeout(800)
            t = text(pg, ".jstrip")
            check(f"홈 {w} : 7 · 15 · 27일차 3칸", pg.eval_on_selector_all(".jstrip .js-e", "e=>e.length") == 3
                  and "7일차" in t and "15일차" in t and "27일차" in t, t)
            check(f"홈 {w} : aria-label", pg.eval_on_selector(".jstrip", "e=>e.getAttribute('aria-label')") == "30일 여정 미리보기")
            audit(pg, f"홈 {w}")
            shot(pg, f"v395_home_{w}")

        # ---------- 새 계약서 : 여정 카드 · 성공 기준을 바꾸면 3번째 칸도 바뀐다 ----------
        print("[새 계약서 · 여정 카드]")
        pg.goto(BASE + "?new=1&theme=photo", wait_until="load")
        pg.wait_for_timeout(800)
        # v3.10.1 : 30일 여정은 서명 위 '30일은 이렇게 흘러가요' 아래 접혀 있다 — 펼쳐서 본다(다시 그려도 펼친 채)
        pg.evaluate("() => { const d = document.querySelector('details[data-det=journey]'); if (d) d.open = true; }")
        pg.wait_for_timeout(200)
        t = text(pg, ".j-card")
        check("새 계약서 : 세 줄", pg.eval_on_selector_all(".j-card .j-row", "e=>e.length") == 3, t)
        check("새 계약서 : 7·15·27일차 · 보상 달성선", "7일차 · 첫 주 체크" in t and "15일차 · 반환점" in t
              and "27일차 · 최종 보상 달성선" in t, t)
        click(pg, '[data-act="pass"][data-pass="30"]')
        pg.wait_for_timeout(400)
        t = text(pg, ".j-card")
        check("성공 기준 30일 → 세 번째 칸도 30일차", "30일차 · 최종 보상 달성선" in t and "27일차" not in t, t)
        click(pg, '[data-act="pass"][data-pass="27"]')
        pg.wait_for_timeout(300)
        audit(pg, "새 계약서")
        shot(pg, "v395_create")

        # ---------- 데모 : 인증 수첩 (사진 10장) ----------
        print("[인증 수첩 · 데모]")
        for w, h in [(390, 844), (360, 800)]:
            pg.set_viewport_size({"width": w, "height": h})
            pg.goto(BASE + "?room=demo301&demo=photo&role=challenger&theme=photo", wait_until="load")
            pg.wait_for_timeout(1000)
            btn = pg.query_selector(".board-card .nb-open")
            check(f"포토 보드 아래 [인증 수첩] ({w})", bool(btn) and "사진 10장" in btn.inner_text(), btn.inner_text() if btn else "없음")
            click(pg, ".board-card .nb-open")
            pg.wait_for_timeout(1200)
            n = pg.eval_on_selector_all(".nb-item", "e=>e.length")
            check(f"수첩 : 기록 10일 ({w})", n == 10, n)
            head = text(pg, "#sheet .sheet-head h3")
            check(f"수첩 제목 · 사진 수", "인증 수첩" in head and "사진 10장" in text(pg, "#sheet .slead"), head + " / " + text(pg, "#sheet .slead"))
            first = text(pg, ".nb-item")
            check("최근 날짜부터 (12일차가 맨 위)", first.startswith("12일차"), first)
            imgs = pg.eval_on_selector_all(".nb-item img", "els=>els.map(i=>({src:i.getAttribute('src')||'', alt:i.getAttribute('alt'), loaded:i.classList.contains('loaded')}))")
            check("수첩 사진 10장 · alt · 불러옴", len(imgs) == 10 and all(i["alt"] == "" and i["loaded"] for i in imgs), imgs[:2])
            memos = pg.eval_on_selector_all(".nb-item .nb-memo", "e=>e.length")
            metas = text(pg, ".nb-item .nb-meta")
            check("메모 10줄 · 메타에 인증 방식", memos == 10 and "사진 인증" in metas, metas)
            audit(pg, f"수첩 {w}")
            shot(pg, f"v395_notebook_{w}")
            # 날짜를 누르면 그날 사진 크게
            click(pg, ".nb-item")
            pg.wait_for_timeout(900)
            check("날짜를 누르면 그날 기록", "12일차" in text(pg, "#sheet .sheet-head h3") and bool(pg.query_selector("#sheet .day-photo img")))
            click(pg, '#sheet [data-act="close"]')
            pg.wait_for_timeout(200)

        # 부모 화면에서도 같은 수첩
        pg.set_viewport_size({"width": 390, "height": 844})
        pg.goto(BASE + "?room=demo301&demo=photo&role=sponsor&theme=photo", wait_until="load")
        pg.wait_for_timeout(1000)
        click(pg, ".board-card .nb-open")
        pg.wait_for_timeout(1000)
        check("부모 화면 : 수첩 10일", pg.eval_on_selector_all(".nb-item", "e=>e.length") == 10)
        click(pg, '#sheet [data-act="close"]')
        pg.wait_for_timeout(200)

        # 영수증 테마 : 계약서 메뉴에서 연다 (보드가 없는 테마)
        pg.goto(BASE + "?room=demo301&demo=photo&role=challenger&theme=receipt&tab=contract", wait_until="load")
        pg.wait_for_timeout(1000)
        check("영수증 테마 : 계약서 메뉴에 수첩", bool(pg.query_selector('.menu-item[data-act="notebook"]')))
        click(pg, '.menu-item[data-act="notebook"]')
        pg.wait_for_timeout(1000)
        check("영수증 테마 : 수첩 10일", pg.eval_on_selector_all(".nb-item", "e=>e.length") == 10)
        audit(pg, "수첩 영수증")
        click(pg, '#sheet [data-act="close"]')
        pg.wait_for_timeout(200)

        # ---------- 증인은 수첩을 못 본다 ----------
        print("[증인 · 읽기 전용]")
        pg.goto(BASE + "?room=demo301&demo=photo&role=witness&theme=photo", wait_until="load")
        pg.wait_for_timeout(900)
        check("증인 화면 : 수첩 버튼 없음", not pg.query_selector('[data-act="notebook"]'))

        # ---------- 빈 상태 · 체크만 한 기록 ----------
        print("[새 계약 · 빈 상태]")
        room = make_room(pg)
        check("계약 하나 만듦", bool(room), room)
        seed(pg, room, 1, [])                     # 내일 시작 · 기록 없음
        as_role(pg, room, "challenger")
        t = text(pg, ".j-card")
        check("시작 전 : 오늘 탭에 여정 카드", "7일차 · 첫 주 체크" in t and "7일 뒤" in t, t)
        pg.goto(BASE + f"?room={room}&role=challenger&theme=photo&tab=contract", wait_until="load")
        pg.wait_for_timeout(1100)
        t = text(pg, ".j-card")
        check("계약서 탭 여정 카드 · 시작 전 표시", "일 뒤" in t and "지났어요" not in t, t)
        audit(pg, "계약서 여정")
        click(pg, '.menu-item[data-act="notebook"]')
        pg.wait_for_timeout(800)
        # v3.9.6 : 체크 인증 계약의 수첩은 '사진' 대신 '기록'으로 말한다
        check("빈 상태 : 안내 문구", "아직 인증 기록이 없어요" in text(pg, "#sheet .nb-empty"), text(pg, "#sheet .nb-empty"))
        check("빈 상태 : 시작 전엔 [오늘 인증하기] 없음", not pg.query_selector('#sheet [data-act="check"]'))
        shot(pg, "v395_empty")
        click(pg, '#sheet [data-act="close"]')
        pg.wait_for_timeout(200)

        print("[체크만 한 기록]")
        seed(pg, room, -3, [
            {"k": "check", "date": dkey(-3), "memo": "첫날 체크", "hasPhoto": False},
            {"k": "check", "date": dkey(-2), "memo": "둘째 날", "hasPhoto": False},
            {"k": "check", "date": dkey(0), "memo": "오늘도 완료", "hasPhoto": False},
            {"k": "approve", "date": dkey(0), "r": "sponsor"},
        ])
        as_role(pg, room, "challenger")
        pg.goto(BASE + f"?room={room}&role=challenger&theme=photo", wait_until="load")
        pg.wait_for_timeout(1100)
        click(pg, '[data-act="tools"]')
        pg.wait_for_timeout(200)
        click(pg, '.pill[data-act="notebook"]')
        pg.wait_for_timeout(800)
        if not pg.query_selector('#sheet .nb-item'):
            pg.goto(BASE + f"?room={room}&role=challenger&theme=photo&tab=contract", wait_until="load")
            pg.wait_for_timeout(1100)
            click(pg, '.menu-item[data-act="notebook"]')
            pg.wait_for_timeout(800)
        n = pg.eval_on_selector_all(".nb-item", "e=>e.length")
        check("체크만 한 기록 3일", n == 3, n)
        # v3.9.6 : 체크 인증 계약에는 '아직 사진은 없어요' 줄을 띄우지 않는다 (v396 에서 사진 계약 쪽을 확인)
        check("사진 없음 안내는 체크 계약에 없음", pg.query_selector("#sheet .nb-note") is None)
        check("메타 · 확인 도장 표시", "체크 인증" in text(pg, ".nb-item .nb-meta") and "엄마 확인" in text(pg, ".nb-item .nb-meta"))
        check("사진 없는 칸은 체크 표시", pg.eval_on_selector_all(".nb-thumb .nb-mark", "e=>e.length") == 3)
        audit(pg, "수첩 체크만")
        shot(pg, "v395_checkonly")
        click(pg, '#sheet [data-act="close"]')
        pg.wait_for_timeout(200)

        # 큰 글자에서도 넘치지 않는다
        pg.evaluate("document.documentElement.dataset.fs='large'")
        pg.goto(BASE + f"?room={room}&role=challenger&theme=photo", wait_until="load")
        pg.wait_for_timeout(1100)
        pg.evaluate("document.documentElement.dataset.fs='large'")
        click(pg, '[data-act="tools"]')
        pg.wait_for_timeout(200)
        click(pg, '.pill[data-act="notebook"]')
        pg.wait_for_timeout(700)
        audit(pg, "수첩 큰 글자")

        check("페이지 스크립트 오류 0", not errs, "; ".join(errs[:3]))
        b.close()
    srv.shutdown()

    print("\n------------------------------------------------------------")
    print(f" 통과 {OK} · 실패 {BAD}")
    print("------------------------------------------------------------")
    return 1 if BAD else 0


if __name__ == "__main__":
    raise SystemExit(main())
