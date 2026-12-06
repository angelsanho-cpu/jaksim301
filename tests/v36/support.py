#!/usr/bin/env python3
"""작심삼공일 v3.6 — 1:1 오류 문의 검사 (브라우저에서 실제로 눌러 확인)

    LD_LIBRARY_PATH=/workspace/.libs/root/usr/lib/x86_64-linux-gnu python3 tests/v36/support.py

서버는 Supabase 응답을 흉내 내어 확인한다(support_submit / support_my_list / support_ticket_get).
실제 함수 동작은 tests/v36/support_sql_check.sh 의 curl 검사가 본다.

- 390px 화면, 세 스킨(딥블랙 포토 · 낮 포토 · 영수증)
- 사진 압축: 가로 1000px 이하 · JPEG · 300KB 이하, 최대 2장
- 44px 터치 타겟 · 본문 대비 4.5:1 · 가로 넘침 0 · JS 오류 0
- alert/confirm/prompt 0 (앱 안 시트)
- 스크린샷: /workspace/reports/jaksim-support/
"""
import functools
import http.server
import io
import json
import os
import re
import socketserver
import threading
from playwright.sync_api import sync_playwright

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.normpath(os.path.join(REPO, "..", "reports", "jaksim-support"))
PORT = 8797
BASE = f"http://127.0.0.1:{PORT}/index.html"
OK = BAD = 0
SUBMITTED = []          # 서버로 간 접수 요청
LIST_CALLS = []


def check(name, cond, detail=""):
    global OK, BAD
    OK += bool(cond)
    BAD += not cond
    print(("  ✓ " if cond else "  ✗ ") + name + ("" if cond or not detail else " — " + str(detail)[:300]))


def click(pg, sel):
    return pg.evaluate("(s) => { const e = document.querySelector(s); if (!e) return false;"
                       " e.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true})); return true; }", sel)


def js(pg, expr, arg=None):
    return pg.evaluate(expr, arg) if arg is not None else pg.evaluate(expr)


def big_photo(path):
    """압축이 필요한 큰 사진 (2400x1600 · 노이즈)"""
    from PIL import Image
    import random
    random.seed(7)
    im = Image.new("RGB", (2400, 1600))
    px = im.load()
    for y in range(0, 1600, 4):
        for x in range(0, 2400, 4):
            c = (random.randrange(256), random.randrange(256), random.randrange(256))
            for dy in range(4):
                for dx in range(4):
                    if x + dx < 2400 and y + dy < 1600:
                        px[x + dx, y + dy] = c
    im.save(path, "JPEG", quality=95)


def contrast(rgba1, rgba2):
    def lum(c):
        v = []
        for x in c[:3]:
            s = x / 255.0
            v.append(s / 12.92 if s <= 0.03928 else ((s + 0.055) / 1.055) ** 2.4)
        return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]
    a, b = lum(rgba1), lum(rgba2)
    hi, lo = max(a, b), min(a, b)
    return (hi + 0.05) / (lo + 0.05)


def parse_rgb(s):
    m = re.findall(r"[\d.]+", s or "")
    if len(m) < 3:
        return None
    return tuple(float(x) for x in m[:4])


def mock_rpc(route):
    """support_* 만 흉내 낸다. 그 밖의 서버 호출은 끊는다(오프라인 시험)."""
    req = route.request
    if "support_submit" in req.url:
        body = json.loads(req.post_data or "{}")
        SUBMITTED.append(body)
        route.fulfill(status=200, content_type="application/json",
                      body=json.dumps({"ok": True, "no": "JS-9A1B2C3D", "at": 1796500000000,
                                       "expires": 1799092000000, "photos": len(body.get("p_photos") or [])}))
        return
    if "support_my_list" in req.url:
        body = json.loads(req.post_data or "{}")
        LIST_CALLS.append(body)
        route.fulfill(status=200, content_type="application/json", body=json.dumps({
            "ok": True, "now": 1796500000000,
            "list": [
                {"no": "JS-9A1B2C3D", "cat": "screen", "title": "인증 사진이 안 올라가요",
                 "body": "사진을 고르면 아무 반응이 없어요.", "photos": 1, "status": "answered",
                 "answer": "사진을 다시 올려 주시면 바로 확인할게요.", "at": 1796400000000,
                 "ansAt": 1796410000000, "expAt": 1798992000000},
                {"no": "JS-11112222", "cat": "notify", "title": "알림이 안 와요",
                 "body": "저녁 9시로 맞췄는데 알림이 안 옵니다.", "photos": 0, "status": "open",
                 "answer": None, "at": 1796300000000, "ansAt": None, "expAt": 1798892000000}
            ]}))
        return
    if "support_ticket_get" in req.url:
        route.fulfill(status=200, content_type="application/json", body=json.dumps({
            "ok": True, "ticket": {"no": "JS-9A1B2C3D", "cat": "screen", "title": "인증 사진이 안 올라가요",
                                   "body": "사진을 고르면 아무 반응이 없어요.", "photos": [],
                                   "meta": {"ver": "v3.6", "role": "challenger", "theme": "photo", "px": "390x844"},
                                   "status": "answered", "answer": "사진을 다시 올려 주시면 바로 확인할게요.",
                                   "at": 1796400000000, "ansAt": 1796410000000, "expAt": 1798992000000}}))
        return
    route.abort()


def main():
    os.makedirs(OUT, exist_ok=True)
    photo_path = os.path.join(OUT, "_src_photo.jpg")
    big_photo(photo_path)

    class Q(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

    socketserver.TCPServer.allow_reuse_address = True
    srv = socketserver.TCPServer(("127.0.0.1", PORT), functools.partial(Q, directory=REPO))
    threading.Thread(target=srv.serve_forever, daemon=True).start()

    jsrc = open(os.path.join(REPO, "app.js"), encoding="utf-8").read()
    sw = open(os.path.join(REPO, "sw.js"), encoding="utf-8").read()
    html = open(os.path.join(REPO, "index.html"), encoding="utf-8").read()
    css = open(os.path.join(REPO, "style.css"), encoding="utf-8").read()
    priv = open(os.path.join(REPO, "privacy.html"), encoding="utf-8").read()
    terms = open(os.path.join(REPO, "terms.html"), encoding="utf-8").read()
    sql = open(os.path.join(REPO, "supabase", "support_1to1.sql"), encoding="utf-8").read()

    print("[정적]")
    qv = re.search(r"app\.js\?v=(\d+)", html).group(1)
    check(f"자원 v{qv} · SW 캐시 v36-{qv}", int(qv) >= 43 and re.search(r"jaksim301-v3\d-" + qv + "'", sw) is not None
          and f"style.css?v={qv}" in html, qv)
    check("alert/confirm/prompt 0", not re.search(r"(^|[^.\w])(confirm|alert|prompt)\(", jsrc),
          re.findall(r"(?:confirm|alert|prompt)\(", jsrc)[:3])
    csp = re.search(r'http-equiv="Content-Security-Policy" content="([^"]+)"', html).group(1)
    check("CSP 그대로 (connect-src Supabase 만",
          "connect-src 'self' https://dvguhjohruxjlynysams.supabase.co" in csp
          and "unsafe-inline" not in re.search(r"script-src[^;]*", csp).group(0), csp[:90])
    check("CSP img-src data: 허용 (사진 미리보기)", "img-src 'self' data: blob:" in html)
    check("sw.js 가 Supabase 응답을 캐시하지 않음", "/rest/v1/" in sw and "캐시 금지" in sw)
    check("클라이언트가 부르는 RPC 이름", all(f"'{n}'" in jsrc for n in
          ["support_submit", "support_my_list", "support_ticket_get"]))
    check("RPC 인자 이름이 브리프와 같음", all(f"p_{k}:" in jsrc for k in
          ["app", "room", "lookup_hash", "category", "title", "body", "photos", "meta"]))
    check("문의 열쇠 = SHA-256 + 기기 코드", "crypto.subtle.digest('SHA-256'" in jsrc
          and "jaksim301:supportcode" in jsrc and "/^[0-9a-f]{32}$/" in jsrc)
    check("사진 압축 상수 (1000px · 0.72 · 300KB)", "MAXW = 1000" in jsrc and "q = 0.72" in jsrc
          and "MAXB = 300 * 1024" in jsrc)
    check("앱 버전·역할·테마·화면 크기 자동 첨부", all(f"{k}:" in jsrc for k in ["ver", "role", "theme", "px"])
          and "v' + V30.VERSION" in jsrc)
    check("30일 안내 문구 (화면)", "30일 후 자동 삭제" in jsrc)
    check("처리방침: 문의·사진 30일 + SHA-256", "1:1 오류 문의" in priv and "30일 뒤 서버가 자동으로 지웁니다" in priv
          and "SHA-256" in priv)
    check("약관: 문의 30일 + 문의 창구", "30일 뒤 서버에서 자동으로 지워집니다" in terms and "1:1 오류 문의" in terms)
    check("처리방침·약관에 '확인 중' 빈칸 없음", "확인 중" not in priv and "확인 중" not in terms
          and "angelsanho@gmail.com" in priv and "앞으로 채울" not in priv)
      # noqa
    check("리전 ap-northeast-2 (서울) 유지", "ap-northeast-2" in priv and "서울" in priv)
    check("SQL: 함수 6종 + 표 권한 회수 + 30일 만료", all(f"public.{n}" in sql for n in
          ["support_ticket", "support_submit", "support_my_list", "support_ticket_get", "support_answer", "support_purge"])
          and "revoke all on table public.support_ticket from public, anon, authenticated" in sql
          and "now() + interval '30 days'" in sql)
    check("SQL: 앱에 답변 함수를 열지 않음", "grant execute on function public.support_answer" not in sql)
    check("CSS: 문의 시트 스킨별 스타일", ".sp-cats" in css and 'html[data-theme="receipt"] .sp-item' in css
          and 'html[data-theme="photo"][data-day="1"] .sp-badge' in css)

    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(viewport={"width": 390, "height": 844})
        pg = ctx.new_page()
        errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.route("**/dvguhjohruxjlynysams.supabase.co/**", mock_rpc)

        def goto(theme="photo", day=False, role="challenger"):
            pg.goto(BASE + f"?room=demo301&role={role}&theme={theme}", wait_until="load")
            pg.evaluate("(d) => localStorage.setItem('jaksim301:day', d ? '1' : '0')", day)
            if day:
                pg.evaluate("() => { localStorage.setItem('jaksim301:unlock:day','1'); }")
            pg.goto(BASE + f"?room=demo301&role={role}&theme={theme}", wait_until="load")
            pg.wait_for_timeout(1200)

        print("[더보기 · 도움말 진입]")
        goto()
        click(pg, '[data-act="tools"]')
        pg.wait_for_timeout(400)
        pill = js(pg, """() => { const b=[...document.querySelectorAll('.pill[data-act="support"]')][0];
              if (!b) return null; const r=b.getBoundingClientRect();
              return { txt: b.innerText.trim(), h: Math.round(r.height), w: Math.round(r.width) }; }""")
        check("더보기 메뉴에 🛠️ 1:1 오류 문의 (44px 이상)", pill and "1:1 오류 문의" in pill["txt"]
              and pill["h"] >= 44, pill)
        click(pg, '.pill[data-act="support"]')
        pg.wait_for_timeout(500)
        head = js(pg, "(document.querySelector('#sheet .sheet-head h3')||{}).innerText || ''")
        check("문의 시트 열림 (창 아닌 시트)", "1:1 오류 문의" in head, head)
        check("분류 5개", js(pg, "() => document.querySelectorAll('.sp-cats .chip').length") == 5)
        chips = js(pg, """() => [...document.querySelectorAll('.sp-cats .chip')].map(c => {
              const r = c.getBoundingClientRect(); return { h: Math.round(r.height), w: Math.round(r.width),
                label: c.innerText.trim(), pressed: c.getAttribute('aria-pressed') }; })""")
        check("분류 칩 44px 이상 · aria-pressed", all(c["h"] >= 44 and c["w"] >= 44 and c["pressed"] in ("true", "false")
                                                    for c in chips), chips)
        check("분류 이름 (화면 오류·알림·나무/편지·증인/공유·기타)",
              [c["label"] for c in chips] == ["화면 오류", "알림", "나무·편지", "증인·공유", "기타"],
              [c["label"] for c in chips])
        check("사진 첨부 자리 · 30일 안내",
              js(pg, "() => !!document.getElementById('spPhoto')")
              and "30일 후 자동 삭제" in js(pg, "() => document.getElementById('sheet').innerText"))
        check("이름·전화번호는 보내지 않는다고 안내",
              "이름·전화번호는 보내지 않아요" in js(pg, "() => document.getElementById('sheet').innerText"))

        print("[입력 검사 — 빈 제목·짧은 내용은 서버로 가지 않는다]")
        n0 = len(SUBMITTED)
        click(pg, '[data-act="sp-cat"][data-c="notify"]')
        pg.wait_for_timeout(200)
        check("분류를 바꾸면 선택 표시", js(pg, """() => {
              const c = document.querySelector('[data-act="sp-cat"][data-c="notify"]');
              return c.classList.contains('on') && c.getAttribute('aria-pressed') === 'true'; }"""))
        click(pg, '[data-act="sp-send"]')
        pg.wait_for_timeout(300)
        err = js(pg, "(document.querySelector('#sheet .field-err')||{}).innerText || ''")
        check("빈 제목 → 앱 안 안내 (서버 호출 0)", "제목" in err and len(SUBMITTED) == n0, err)
        pg.fill("#spTitle", "알림이 안 와요")
        pg.fill("#spBody", "안녕")
        click(pg, '[data-act="sp-send"]')
        pg.wait_for_timeout(300)
        err = js(pg, "(document.querySelector('#sheet .field-err')||{}).innerText || ''")
        check("짧은 내용 → 앱 안 안내 (서버 호출 0)", "내용" in err and len(SUBMITTED) == n0, err)
        pg.type("#spBody", "습니다")
        pg.wait_for_timeout(250)
        check("고치기 시작하면 지난 안내는 사라짐",
              not js(pg, "() => !!document.querySelector('#sheet .field-err')"))

        print("[사진 — 압축·2장 제한]")
        pg.fill("#spBody", "저녁 9시로 알림을 맞췄는데 사흘째 알림이 오지 않습니다. 화면에는 알림 켜짐으로 보여요.")
        pg.set_input_files("#spPhoto", photo_path)
        pg.wait_for_timeout(1800)
        ph = js(pg, """() => { const im = document.querySelector('.sp-thumb img');
              if (!im) return null; const src = im.getAttribute('src');
              const b = Math.floor((src.length - src.indexOf(',') - 1) * 3 / 4);
              return { kb: Math.round(b / 1024), head: src.slice(0, 23), w: im.naturalWidth, h: im.naturalHeight,
                alt: im.getAttribute('alt'), del: (() => { const d=document.querySelector('.sp-del'); if(!d) return null;
                  const r=d.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) }; })() }; }""")
        check("사진 1장 첨부 · 미리보기", ph is not None, ph)
        check("압축 결과 300KB 이하 · JPEG", ph and ph["kb"] <= 300 and ph["head"].startswith("data:image/jpeg"), ph)
        check("가로 1000px 이하", ph and ph["w"] <= 1000, ph)
        check("사진 빼기 단추 44px", ph and ph["del"] and ph["del"]["w"] >= 44 and ph["del"]["h"] >= 44, ph and ph["del"])
        pg.set_input_files("#spPhoto", photo_path)
        pg.wait_for_timeout(1800)
        check("사진 2장까지", js(pg, "() => document.querySelectorAll('.sp-thumb').length") == 2)
        check("3장째는 자리 없음", not js(pg, "() => !!document.getElementById('spPhoto')"))
        click(pg, '[data-act="sp-photo-del"][data-i="1"]')
        pg.wait_for_timeout(300)
        check("사진 빼기 → 1장 남음 · 다시 첨부 가능",
              js(pg, "() => document.querySelectorAll('.sp-thumb').length") == 1
              and js(pg, "() => !!document.getElementById('spPhoto')"))

        print("[접수 — 서버로 가는 값]")
        pg.screenshot(path=os.path.join(OUT, "01-form-photo-dark-390.png"))
        click(pg, '[data-act="sp-send"]')
        pg.wait_for_timeout(1500)
        sent = SUBMITTED[-1] if SUBMITTED else {}
        check("support_submit 호출", len(SUBMITTED) == n0 + 1, len(SUBMITTED))
        check("p_app='jaksim' · p_room · p_category", sent.get("p_app") == "jaksim" and sent.get("p_room") == "demo301"
              and sent.get("p_category") == "notify", {k: sent.get(k) for k in ("p_app", "p_room", "p_category")})
        check("p_lookup_hash = SHA-256 64자리", re.fullmatch(r"[0-9a-f]{64}", str(sent.get("p_lookup_hash") or "")) is not None,
              sent.get("p_lookup_hash"))
        check("사진이 함께 전송 (1장)", len(sent.get("p_photos") or []) == 1)
        meta = sent.get("p_meta") or {}
        check("환경 자동 첨부 (버전·역할·테마·화면)",
              re.match(r"v3\.[6-9](?:\.\d+)?$", str(meta.get("ver") or "")) and meta.get("role") == "challenger" and meta.get("theme", "").startswith("photo")
              and "x" in str(meta.get("px")), meta)
        done = js(pg, "() => document.getElementById('sheet').innerText")
        check("접수 완료 · 접수번호 표시", "문의를 보냈어요" in done and "JS-9A1B2C3D" in done, done[:80])

        print("[내 문의 내역 · 운영자 답변]")
        click(pg, '[data-act="sp-list"]')
        pg.wait_for_timeout(900)
        lst = js(pg, """() => { const s=document.getElementById('sheet');
              return { items: s.querySelectorAll('.sp-item').length, txt: s.innerText,
                badges: [...s.querySelectorAll('.sp-badge')].map(b => b.innerText.trim()),
                h: [...s.querySelectorAll('.sp-item')].map(b => Math.round(b.getBoundingClientRect().height)) }; }""")
        check("내 문의 2건", lst and lst["items"] == 2, lst and lst["items"])
        check("답변 완료 · 접수됨 구분", lst and "답변 완료" in lst["badges"] and "접수됨" in lst["badges"], lst and lst["badges"])
        check("목록 항목 44px 이상", lst and all(h >= 44 for h in lst["h"]), lst and lst["h"])
        check("목록에 접수번호·사진 장수", lst and "JS-9A1B2C3D" in lst["txt"] and "사진 1장" in lst["txt"])
        pg.screenshot(path=os.path.join(OUT, "02-list-photo-dark-390.png"))
        click(pg, '[data-act="sp-item"][data-no="JS-9A1B2C3D"]')
        pg.wait_for_timeout(900)
        det = js(pg, "() => document.getElementById('sheet').innerText")
        check("문의 상세 — 내용·답변", "사진을 고르면 아무 반응이 없어요" in det and "운영자 답변" in det
              and "다시 올려 주시면" in det, det[:100])
        check("상세 — 30일 뒤 자동 삭제일 안내", "자동으로 지워져요" in det)
        pg.screenshot(path=os.path.join(OUT, "03-detail-answer-photo-dark-390.png"))
        click(pg, '#sheet [data-act="close"]')
        pg.wait_for_timeout(300)

        print("[세 스킨 — 대비·44px·가로 넘침]")
        for theme, day, tag in [("photo", False, "아두운포토"), ("photo", True, "낮포토"), ("receipt", False, "영수증")]:
            goto(theme, day)
            click(pg, '[data-act="tools"]')
            pg.wait_for_timeout(300)
            click(pg, '.pill[data-act="support"]')
            pg.wait_for_timeout(500)
            res = js(pg, """() => {
                const panel = document.querySelector('#sheet .sheet-panel');
                const bg = getComputedStyle(panel).backgroundColor;
                const pick = (sel) => { const e = document.querySelector(sel); if (!e) return null;
                  const s = getComputedStyle(e); const r = e.getBoundingClientRect();
                  return { color: s.color, size: Math.round(r.height), w: Math.round(r.width) }; };
                return {
                  bg,
                  lead: pick('.sheet-head h3'),
                  slead: pick('.slead'),
                  label: pick('.sp-label'),
                  chip: pick('.sp-cats .chip:not(.on)'),
                  fine: pick('#sheet .fineprint'),
                  cta: pick('#sheet .cta'),
                  gbtn: pick('#sheet .gbtn'),
                  docW: document.documentElement.scrollWidth,
                  winW: window.innerWidth,
                  sheetW: Math.round(panel.getBoundingClientRect().width)
                }; }""")
            bgc = parse_rgb(res["bg"]) or (0, 0, 0)
            # 시트 바탕이 투명이면 body 바탕색을 쓴다
            if bgc and (len(bgc) == 4 and bgc[3] == 0):
                bgc = parse_rgb(js(pg, "() => getComputedStyle(document.body).backgroundColor")) or (7, 8, 11)
            for key in ("lead", "slead", "label", "chip", "fine"):
                el = res.get(key)
                col = parse_rgb(el["color"]) if el else None
                ratio = contrast(col, bgc) if col else 0
                check(f"{tag}: {key} 대비 4.5:1", ratio >= 4.5, f"{ratio:.2f} vs {res['bg']}")
            check(f"{tag}: 가로 넘침 0", res["docW"] <= res["winW"] + 1, f"{res['docW']} > {res['winW']}")
            check(f"{tag}: 제목·본문 단추 44px",
                  all((res[k] or {}).get("size", 0) >= 44 for k in ("chip", "cta", "gbtn")),
                  {k: (res[k] or {}).get("size") for k in ("chip", "cta", "gbtn")})
            pg.screenshot(path=os.path.join(OUT, f"04-form-{tag}-390.png"))
            pg.fill("#spTitle", "알림이 안 와요")
            pg.fill("#spBody", "저녁 9시 알림이 사흘째 오지 않습니다.")
            pg.wait_for_timeout(200)
            pg.screenshot(path=os.path.join(OUT, f"05-form-filled-{tag}-390.png"))
            click(pg, '#sheet [data-act="close"]')
            pg.wait_for_timeout(300)

        print("[도움말 시트 · 계약서 메뉴]")
        goto()
        click(pg, '[data-act="help"]')
        pg.wait_for_timeout(500)
        check("도움말에 🛠️ 1:1 오류 문의 단추",
              js(pg, "() => [...document.querySelectorAll('#sheet [data-act=\\\"support\\\"]')].some(b => b.innerText.includes('1:1 오류 문의'))"))
        click(pg, '#sheet [data-act="close"]')
        pg.wait_for_timeout(200)
        click(pg, '[data-act="tab"][data-tab="contract"]')
        pg.wait_for_timeout(600)
        check("계약서 메뉴에도 1:1 오류 문의",
              js(pg, "() => [...document.querySelectorAll('.menu-item[data-act=\\\"support\\\"]')].length === 1"))

        print("[문의 열쇠 — 기기마다 다름]")
        code1 = js(pg, "() => localStorage.getItem('jaksim301:supportcode') || ''")
        check("기기 문의 코드 = 32자리 hex", re.fullmatch(r"[0-9a-f]{32}", code1 or "") is not None, code1)
        h1 = SUBMITTED[-1].get("p_lookup_hash") if SUBMITTED else ""
        pg.evaluate("() => localStorage.removeItem('jaksim301:supportcode')")
        goto()
        click(pg, '[data-act="tools"]')
        pg.wait_for_timeout(300)
        click(pg, '.pill[data-act="support"]')
        pg.wait_for_timeout(400)
        check("코드를 지우면 문의 화면을 열 때 새로 만들지 않는다 (보낼 때 만든다)",
              not js(pg, "() => localStorage.getItem('jaksim301:supportcode')"))
        pg.fill("#spTitle", "새 기기에서 보내는 문의")
        pg.fill("#spBody", "기기 문의 코드가 새로 만들어지는지 확인합니다.")
        click(pg, '[data-act="sp-send"]')
        pg.wait_for_timeout(1500)
        code2 = js(pg, "() => localStorage.getItem('jaksim301:supportcode') || ''")
        h2 = SUBMITTED[-1].get("p_lookup_hash") if SUBMITTED else ""
        check("코드가 없으면 보낼 때 새 32자리 코드를 만든다",
              re.fullmatch(r"[0-9a-f]{32}", code2 or "") is not None and code2 != code1, (code1[:6], code2[:6]))
        check("다른 기기의 문의 열쇠는 다른 hash", h1 and h2 and h1 != h2, (h1[:8], h2[:8]))

        check("페이지 오류 없음", not errs, errs[:2])
        b.close()

    srv.shutdown()
    print(f"\n 통과 {OK} · 실패 {BAD}")
    print(" 스크린샷:", OUT)
    return 0 if BAD == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
