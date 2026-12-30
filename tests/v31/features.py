#!/usr/bin/env python3
"""작심삼공일 v3.1 신규·수정 기능 검사 — 브라우저에서 실제로 눌러 확인한다.

실행 (저장소 루트):
    python3 tests/v31/features.py

Supabase는 막고(오프라인) 기기 저장만으로 확인한다.
"""
import functools
import http.server
import json
import os
import socketserver
import threading
from datetime import date, datetime, timedelta, timezone
from playwright.sync_api import sync_playwright

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
PORT = 8792
BASE = f"http://127.0.0.1:{PORT}/index.html"
OK = BAD = 0


def check(name, cond, detail=""):
    global OK, BAD
    if cond:
        OK += 1
    else:
        BAD += 1
    print(("  ✓ " if cond else "  ✗ ") + name + ("" if cond or not detail else " — " + str(detail)[:160]))


def main():
    class Q(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

    socketserver.TCPServer.allow_reuse_address = True
    srv = socketserver.TCPServer(("127.0.0.1", PORT), functools.partial(Q, directory=REPO))
    threading.Thread(target=srv.serve_forever, daemon=True).start()

    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(viewport={"width": 360, "height": 780})
        # v3.9.3 : '기기 알림 켜기'는 알림 권한이 있어야 보인다 — 허용한 폰으로 본다
        ctx.add_init_script("(function(){function N(t,o){};N.requestPermission=function(){return Promise.resolve('granted')};Object.defineProperty(N,'permission',{get:function(){return 'granted'}});window.Notification=N;})();")
        pg = ctx.new_page()
        errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.route("**/dvguhjohruxjlynysams.supabase.co/**", lambda r: r.abort())

        # ---------- 홈 ----------
        pg.goto(BASE + "?tab=info", wait_until="load")  # v3.10.4 : 신뢰 안내·표 는 「후기·안내」 칸
        pg.wait_for_timeout(700)
        html = pg.content()
        check("코드에 개인 이메일 없음 (문의처는 개인정보처리방침으로)", "@gmail" not in open(os.path.join(REPO, "app.js"), encoding="utf-8").read())
        check("홈: '저장하는 정보 · 저장하지 않는 정보' 표", pg.query_selector("details.data-table table") is not None)
        pg.click("details.data-table summary")
        t = pg.inner_text("details.data-table")
        check("표 내용: 실명·전화번호 저장 안 함 · 서울 리전", "실명·전화번호" in t and "서울" in t, t[:80])
        check("FAQ: 냉장고 QR (열쇠 없는 주소)", "?last=1&amp;act=check" in html)
        check("홈 하단 버전 v3.1 이상", bool(__import__('re').search(r"작심삼공일 v3\.[1-9]", pg.inner_text("#app"))))
        over = pg.evaluate("document.documentElement.scrollWidth > window.innerWidth + 1")
        check("360px 가로 넘침 없음", not over)

        # ---------- 동의 미체크 → 안내 (v3.0 회귀 수정) ----------
        pg.goto(BASE + "?new=1&theme=photo", wait_until="load")
        pg.wait_for_timeout(500)
        # v3.11.3 : 새 계약서 기본은 체크형 — 아래 사진 줄이기 검사는 사진 인증을 직접 고른다
        pg.click('button[data-act="verify"][data-verify="photo"]')
        pg.wait_for_timeout(250)
        pg.click('button[data-act="startday"][data-start="0"]')
        pg.fill("#nameChallenger", "지우")
        pg.fill("#nameSponsor", "엄마")
        pg.click('button[data-act="create-nosig"]')
        pg.wait_for_timeout(500)
        check("동의 없이 시작 → 동의 칸 아래 빨간 안내", pg.query_selector("#errConsent") is not None)
        foc = pg.evaluate("document.activeElement && document.activeElement.getAttribute('data-act')")
        check("동의 칸으로 초점 이동", foc == "consent-toggle", foc)
        pg.click('button[data-act="consent-toggle"]')
        pg.fill("#nameChallenger", "지우")
        pg.fill("#nameSponsor", "엄마")
        pg.click('button[data-act="create-nosig"]')
        pg.wait_for_timeout(1200)
        pg.click('button[data-act="enter-room"]')
        pg.wait_for_timeout(1200)
        room = pg.evaluate("new URLSearchParams(location.search).get('room')")
        check("계약 만들기 (오프라인 · 이 기기 저장)", bool(room), room)

        # ---------- 소원권 : 8일 연속 → 1장 · 다음까지 6일 ----------
        today = datetime.now(timezone(timedelta(hours=9))).date()   # 앱은 한국 날짜 기준 (v3.7.4)
        start = today - timedelta(days=8)          # 오늘이 9일차
        ops = json.loads(pg.evaluate(f"localStorage.getItem('jaksim301:ops:{room}')"))
        for o in ops:
            if o.get("k") == "config":
                o["v"]["start"] = start.isoformat()
        t0 = ops[-1].get("t", 1) + 1
        for i in range(8):
            d = (start + timedelta(days=i)).isoformat()
            ops.append({"k": "check", "id": f"tc{i}", "t": t0 + i, "date": d, "memo": "", "hasPhoto": False, "by": "challenger"})
        pg.evaluate("([k, v]) => localStorage.setItem(k, v)", [f"jaksim301:ops:{room}", json.dumps(ops)])
        pg.goto(BASE + f"?room={room}&role=sponsor", wait_until="load")
        pg.wait_for_timeout(1500)
        wl = pg.query_selector(".wish-line")
        wt = wl.inner_text() if wl else ""
        check("8일 연속 → 소원권 1장", "소원권 1장" in wt, wt)
        check("다음 소원권까지 6일", "다음 소원권까지 6일" in wt, wt)
        check("부모 화면 탭 이름 '정산'", "정산" in pg.inner_text(".tabbar"))

        # ---------- 아이 화면 ----------
        pg.goto(BASE + f"?room={room}&role=challenger", wait_until="load")
        pg.wait_for_timeout(1500)
        check("아이 화면 탭 이름 '받을 돈'", "받을 돈" in pg.inner_text(".tabbar"))
        wt2 = (pg.query_selector(".wish-line") or pg.query_selector("body")).inner_text()
        check("아이 화면 소원권 문구", "부모님께" in wt2, wt2[:80])

        # ---------- 잠금 화면 숨기기 ----------
        pg.evaluate("document.querySelector('[data-act=\"remind\"]') && document.querySelector('[data-act=\"remind\"]').click()")
        pg.wait_for_timeout(500)
        hb = pg.query_selector('button[data-act="remind-hide"]')
        check("알림 시트: 잠금 화면 숨기기 (아이 기본 켜짐)", hb is not None and hb.get_attribute("aria-pressed") == "true")
        if hb:
            hb.click()
            pg.wait_for_timeout(300)
            hb2 = pg.query_selector('button[data-act="remind-hide"]')
            check("숨기기 끄기 → 저장", hb2.get_attribute("aria-pressed") == "false" and pg.evaluate(f"JSON.parse(localStorage.getItem('jaksim301:remind:{room}')).hide === false"))
            hb2.click()
            pg.wait_for_timeout(300)
        pg.click('button[data-act="remind-on"]')
        pg.wait_for_timeout(2600)   # v3.9.3 : 권한 확인 + 서비스 워커 준비(최대 1.5초) 뒤에 저장된다
        meta = pg.evaluate("caches.open('jaksim301-meta').then(c => c.match('./remind.json')).then(r => r ? r.json() : null)")
        it = (meta or {}).get("list", [{}])[0] if meta else {}
        check("서비스 워커 요약: 숨김이면 약속 내용을 넣지 않음", it.get("hide") is True and it.get("goal") == "", it)

        # ---------- 냉장고 QR : ?last=1&act=check ----------
        pg.goto(BASE + "?last=1&act=check&ref=fridge", wait_until="load")
        pg.wait_for_timeout(2200)
        u = pg.url
        check("냉장고 QR → 이 기기 계약서로 이동 + act=check 유지", f"room={room}" in u and "act=check" in u, u)

        # ---------- 사진 줄이기 (createImageBitmap 경로) ----------
        res = pg.evaluate("""async () => {
          const c = document.createElement('canvas'); c.width = 4000; c.height = 3000;
          const x = c.getContext('2d'); x.fillStyle = '#3a6'; x.fillRect(0, 0, 4000, 3000);
          const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.9));
          const f = new File([blob], 'big.jpg', { type: 'image/jpeg' });
          const dt = new DataTransfer(); dt.items.add(f);
          return { size: blob.size };
        }""")
        check("큰 사진(4000×3000) 준비", res and res["size"] > 0)
        pg.goto(BASE + f"?room={room}&role=challenger", wait_until="load")
        pg.wait_for_timeout(1500)
        # 이 기기는 부모 역할이라 아이 화면은 미리보기 — '이 기기로' 눌러 아이로 쓰기
        pg.evaluate("document.querySelector('[data-act=\"takeover\"]') && document.querySelector('[data-act=\"takeover\"]').click()")
        pg.wait_for_timeout(800)
        pg.evaluate("document.querySelector('#sheet [data-act=\"takeover-yes\"]') && document.querySelector('#sheet [data-act=\"takeover-yes\"]').click()")
        pg.wait_for_timeout(800)
        # 오늘 인증 시트 열고 앨범 입력에 큰 사진 넣기
        pg.evaluate("document.querySelector('[data-act=\"check\"]') && document.querySelector('[data-act=\"check\"]').click()")
        pg.wait_for_timeout(600)
        ok = pg.evaluate("""async () => {
          const inp = document.getElementById('albumInput') || document.getElementById('photoInput');
          if (!inp) return 'no-input';
          const c = document.createElement('canvas'); c.width = 4000; c.height = 3000;
          const x = c.getContext('2d'); x.fillStyle = '#3a6'; x.fillRect(0, 0, 4000, 3000);
          const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.9));
          const dt = new DataTransfer(); dt.items.add(new File([blob], 'big.jpg', { type: 'image/jpeg' }));
          inp.files = dt.files; inp.dispatchEvent(new Event('change'));
          return 'ok';
        }""")
        pg.wait_for_timeout(1500)
        img = pg.query_selector(".photo-drop img, #photoPreview img, .pd-img img, img.pd-img")
        dims = pg.evaluate("""() => { const i = document.querySelector('#sheet img'); return i ? [i.naturalWidth, i.naturalHeight] : null; }""")
        check("큰 사진 → 긴 쪽 720px로 줄임", ok == "ok" and dims and max(dims) == 720, [ok, dims, pg.evaluate("[...document.querySelectorAll('#sheet img, #sheet input')].map(e => e.id || e.className).join(',')")])

        check("페이지 스크립트 오류 없음", not errs, errs)
        b.close()
    srv.shutdown()
    print(f"\n 통과 {OK} · 실패 {BAD}")
    raise SystemExit(1 if BAD else 0)


if __name__ == "__main__":
    main()
