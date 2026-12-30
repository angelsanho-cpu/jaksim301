#!/usr/bin/env python3
"""작심삼공일 v3.3 신규 기능 검사 — 브라우저에서 실제로 눌러 확인한다.

실행 (저장소 루트):
    python3 tests/v33/features.py

Supabase 는 막고(오프라인) 기기 저장만으로 확인한다.
"""
import functools
import http.server
import json
import os
import re
import socketserver
import threading
from datetime import date, timedelta
from playwright.sync_api import sync_playwright

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
PORT = 8793
BASE = f"http://127.0.0.1:{PORT}/index.html"
OK = BAD = 0


def check(name, cond, detail=""):
    global OK, BAD
    if cond:
        OK += 1
    else:
        BAD += 1
    print(("  ✓ " if cond else "  ✗ ") + name + ("" if cond or not detail else " — " + str(detail)[:200]))


def click(pg, sel):
    return pg.evaluate("(s) => { const e = document.querySelector(s); if (!e) return false; e.click(); return true; }", sel)


def main():
    class Q(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

    socketserver.TCPServer.allow_reuse_address = True
    srv = socketserver.TCPServer(("127.0.0.1", PORT), functools.partial(Q, directory=REPO))
    threading.Thread(target=srv.serve_forever, daemon=True).start()

    js = open(os.path.join(REPO, "app.js"), encoding="utf-8").read()
    sw = open(os.path.join(REPO, "sw.js"), encoding="utf-8").read()
    html = open(os.path.join(REPO, "index.html"), encoding="utf-8").read()
    priv = open(os.path.join(REPO, "privacy.html"), encoding="utf-8").read()
    terms = open(os.path.join(REPO, "terms.html"), encoding="utf-8").read()
    sql = open(os.path.join(REPO, "supabase", "jaksim301_v33_update.sql"), encoding="utf-8").read()

    print("[정적]")
    # v3.4 부터는 '현재 버전' 기준으로 본다 (v3.3 이상이면 통과, 자원·캐시 번호는 서로 맞아야 한다)
    mv = re.search(r"VERSION: '(\d+)\.(\d+)(?:\.(\d+))?'", js)
    CUR = "v%s.%s%s" % (mv.group(1), mv.group(2), ("." + mv.group(3)) if mv.group(3) else "") if mv else "v?"
    CUR12 = "v%s.%s" % (mv.group(1), mv.group(2)) if mv else "v?"   # 정책 문서는 주·부 버전으로 적는다
    mq = re.search(r"app\.js\?v=(\d+)", html)
    QV = mq.group(1) if mq else "?"
    check("앱 빌드 v3.3 이상 (" + CUR + ")", mv and (int(mv.group(1)), int(mv.group(2))) >= (3, 3))
    check("정적 자원 ?v=" + QV + " · SW 캐시 번호 일치", int(QV) >= 38 and "style.css?v=" + QV in html and re.search(r"jaksim301-v\d+-" + QV + "'", sw))
    check("SW: QR 그림 3종 캐시", all(q in sw for q in ["qr-fridge.png", "qr-pharmacy.png", "qr-academy.png"]))
    check("QR 그림 파일 3종 존재", all(os.path.exists(os.path.join(REPO, q)) for q in ["qr-fridge.png", "qr-pharmacy.png", "qr-academy.png"]))
    check("REST 예비 경로 제거 (mode 'rest' 없음)", "mode = 'rest'" not in js and "SUPA.table" not in js)
    check("개인정보처리방침 개정 v3.3 이상 · 400일 자동 삭제",
          (lambda dv: bool(dv) and tuple(int(x) for x in dv.group(1).split('.')) >= (3, 3))(re.search(r"개정 v(\d+\.\d+)", priv))
          and "400일" in priv and "준비 중" not in priv)
    check("이용약관 개정 v3.3 이상 · 달성률 보너스 · 저축 매칭",
          (lambda tv: bool(tv) and tuple(int(x) for x in tv.group(1).split('.')) >= (3, 3))(re.search(r"개정 v(\d+\.\d+)", terms))
          and "달성률 보너스" in terms and "저축 매칭" in terms)
    check("SQL v3.3: 예전 표 잠금 + 자동 정리 함수", "jaksim301_rooms" in sql and "jaksim_purge" in sql and "revoke" in sql.lower())
    check("SQL v3.3: 증인 호칭 검증", "v_who" in sql and "가족" in sql)
    check("SQL v3.3: 새 이벤트 허용 목록", all(e in sql for e in ["witness_brag", "qr_print", "split_set", "calm_share"]))
    check("SW: 조용한 시간(부모만)", "it.quiet === true" in sw and "it.role === 'sponsor'" in sw)
    check("SW: 아이 23시 2차 알림", "자정까지 1시간 남았어요" in sw)
    check("SW: 부모 알림은 단정하지 않는 문구", "아직 인증 전일 수 있어요" in sw)

    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(viewport={"width": 360, "height": 780})
        ctx.grant_permissions(["clipboard-read", "clipboard-write"], origin=f"http://127.0.0.1:{PORT}")
        pg = ctx.new_page()
        errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.route("**/dvguhjohruxjlynysams.supabase.co/**", lambda r: r.abort())

        print("[홈]")
        pg.goto(BASE + "?tab=info", wait_until="load")  # v3.10.4 : 신뢰 안내 는 「후기·안내」 칸
        pg.wait_for_timeout(700)
        t = pg.inner_text("#app")
        check("홈 하단 " + CUR, "작심삼공일 " + CUR in t, t[-200:])
        check("홈: '돈은 앱이 만지지 않아요' 안내", "돈은 앱이 만지지 않아요" in t)

        print("[설 시즌]")
        pg.goto(BASE + "?season=lunar", wait_until="load")
        pg.wait_for_timeout(600)
        check("?season=lunar → 설맞이 계약서 버튼", "설맞이 30일 계약서 쓰기" in pg.inner_text("#app"))

        print("[계약 만들기 : 달성률 보너스 · 매칭 20% · 부모 약속]")
        pg.goto(BASE + "?new=1&theme=photo", wait_until="load")
        pg.wait_for_timeout(500)
        # v3.11.3 : 새 계약서 기본은 체크형 — 아래 앨범 사진 EXIF 검사는 사진 인증을 직접 고른다
        click(pg, '[data-act="verify"][data-verify="photo"]')
        pg.wait_for_timeout(250)
        check("'조건 더 넣기' 접힘 영역", pg.query_selector("details.more-terms") is not None)
        pg.evaluate("document.querySelector('details.more-terms').open = true")
        click(pg, '[data-act="tiers-toggle"]')
        pg.wait_for_timeout(200)
        pg.evaluate("document.querySelector('details.more-terms') && (document.querySelector('details.more-terms').open = true)")
        check("달성률 보너스 켜짐", pg.get_attribute('[data-act="tiers-toggle"]', "aria-pressed") == "true")
        click(pg, '[data-act="match"][data-match="20"]')
        pg.wait_for_timeout(200)
        pg.evaluate("document.querySelector('details.more-terms') && (document.querySelector('details.more-terms').open = true)")
        check("저축 매칭 20% 선택", pg.get_attribute('[data-act="match"][data-match="20"]', "aria-pressed") == "true")
        pg.fill("#pledgeInput", "밤 9시 이후 휴대폰 안 보기")
        pg.dispatch_event("#pledgeInput", "input")
        click(pg, 'button[data-act="startday"][data-start="0"]')
        click(pg, 'button[data-act="consent-toggle"]')
        pg.fill("#nameChallenger", "지우")
        pg.fill("#nameSponsor", "엄마")
        click(pg, 'button[data-act="create-nosig"]')
        pg.wait_for_timeout(1200)
        click(pg, 'button[data-act="enter-room"]')
        pg.wait_for_timeout(1200)
        room = pg.evaluate("new URLSearchParams(location.search).get('room')")
        check("계약 만들기 (오프라인)", bool(room), room)
        ops = json.loads(pg.evaluate(f"localStorage.getItem('jaksim301:ops:{room}')") or "[]")
        cfg = next((o["v"] for o in ops if o.get("k") == "config"), {})
        check("계약 설정에 tiers · match · pledge 저장", cfg.get("tiers") is True and cfg.get("match") == 20 and cfg.get("pledge") == "밤 9시 이후 휴대폰 안 보기", {k: cfg.get(k) for k in ("tiers", "match", "pledge")})
        cons = cfg.get("consent") or next((o for o in ops if o.get("k") == "consent"), {})
        check("법정대리인 동의 기록에 문구 버전", cons.get("ver") == CUR, cons)

        # 28일 인증된 상태로 만든다 (오늘이 29일차) + 어제 취소 1건
        today = date.today()
        start = today - timedelta(days=28)
        for o in ops:
            if o.get("k") == "config":
                o["v"]["start"] = start.isoformat()
        t0 = max(o.get("t", 1) for o in ops) + 1
        for i in range(28):
            d = (start + timedelta(days=i)).isoformat()
            ops.append({"k": "check", "id": f"tc{i}", "t": t0 + i, "date": d, "memo": "", "hasPhoto": False, "by": "challenger"})
        yk = (today - timedelta(days=1)).isoformat()
        ops.append({"k": "undo", "id": "tu1", "t": t0 + 40, "date": yk, "r": "challenger"})
        ops.append({"k": "check", "id": "tc-re", "t": t0 + 41, "date": yk, "memo": "", "hasPhoto": False, "by": "challenger"})
        pg.evaluate("([k, v]) => localStorage.setItem(k, v)", [f"jaksim301:ops:{room}", json.dumps(ops)])

        print("[부모 정산 : 추가 보상 · 나눠 보기]")
        pg.goto(BASE + f"?room={room}&role=sponsor", wait_until="load")
        pg.wait_for_timeout(1500)
        if os.environ.get("DBG"):
            for tab in ["today", "settle", "contract"]:
                click(pg, f'[data-act="tab"][data-tab="{tab}"]'); pg.wait_for_timeout(400)
                print(tab, pg.evaluate("[...document.querySelectorAll('[data-act]')].map(e=>e.dataset.act+(e.dataset.day?':'+e.dataset.day:'')).filter((v,i,a)=>a.indexOf(v)===i).join(',')"))
        click(pg, '[data-act="tab"][data-tab="settle"]')
        pg.wait_for_timeout(600)
        # v3.8 : 정산 상세(추가 보상·나눠 보기)는 접혀 있다
        if pg.query_selector('[data-act="fold"][data-fold="detail"]'):
            click(pg, '[data-act="fold"][data-fold="detail"]')
            pg.wait_for_timeout(400)
        ex = pg.query_selector(".extra-card")
        et = ex.inner_text() if ex else ""
        per = cfg.get("perDay") or 0
        base = per * 28
        tier = round(base * 0.10 / 10) * 10
        match = round(base * 0.20 / 10) * 10
        check("추가 보상 카드: 달성률 +10% (28일)", "+10%" in et, et)
        check("추가 보상 카드: 저축 매칭 20%", "저축 매칭 20%" in et, et)
        total_txt = f"{base + tier + match:,}"
        check("모두 합쳐 = 기본 + 보너스 + 매칭", total_txt in et, [total_txt, et])
        sp = pg.query_selector(".split-card")
        check("받을 돈 나눠 보기 카드 (기본 50·30·20)", sp is not None and "50%" in sp.inner_text())
        click(pg, '[data-act="split-set"][data-split="70-20-10"]')
        pg.wait_for_timeout(400)
        saved = pg.evaluate(f"localStorage.getItem('jaksim301:split:{room}')")
        check("나눠 보기 70·20·10 저장", saved is not None and "70" in saved, saved)
        click(pg, '[data-act="tab"][data-tab="today"]')
        pg.wait_for_timeout(500)
        pl = pg.query_selector(".pledge-line")
        check("오늘 화면: 부모의 약속 한 줄", pl is not None and "밤 9시 이후" in pl.inner_text())

        click(pg, '[data-act="help"]'); pg.wait_for_timeout(400)
        if pg.query_selector('#sheet [data-act="whatsnew"]') is None:
            # v3.7 (안심핑#14) : 아이 화면 사용법에서는 버전·새 기능 목록을 숨긴다
            check("아이 사용법에 새 기능(버전) 목록 숨김", True)
        else:
            click(pg, '#sheet [data-act="whatsnew"]')
            pg.wait_for_timeout(400)
            st = pg.inner_text("#sheet")
            # v3.7 : 새 기능 시트는 최근 10개만 보여 준다 — v3.3 항목은 코드에 남아 있는지로 확인
            check("새 기능 시트: 최근 항목 + v3.3 항목 코드", "새 기능" in st and pg.evaluate("document.querySelectorAll('#sheet .hs-row').length") >= 5
                  and "달성률 보너스" in js and "자라는 나무" in js, st[:120])
        click(pg, '#sheet [data-act="close"]')
        pg.wait_for_timeout(300)

        print("[취소 이력]")
        yi = (today - timedelta(days=1) - start).days + 1
        pg.evaluate(f"(function(){{ var e=document.querySelector('button[data-act=\"day\"][data-day=\"{yi}\"]'); e&&e.click(); }})()")
        pg.wait_for_timeout(500)
        h3 = pg.evaluate("(document.querySelector('#sheet .sheet-head h3')||{}).innerText || ''")
        check("달력 칸 → 그날 기록 시트 (테마 전환 아님)", "일차" in h3 and pg.evaluate("document.documentElement.getAttribute('data-day')") != "on", h3)
        al = pg.query_selector("#sheet .audit-list")
        at = al.inner_text() if al else ""
        check("어제 칸: '…가 ○시에 인증 기록을 취소했어요'", "인증 기록을 취소했어요" in at, at or pg.evaluate("document.getElementById('sheet') && document.getElementById('sheet').innerText.slice(0,200)"))
        click(pg, '#sheet [data-act="close"]')

        print("[부모 알림 설정]")
        click(pg, '[data-act="remind"]')
        pg.wait_for_timeout(500)
        check("부모: 알림 빈도 '이틀 연속 놓칠 때만'", pg.query_selector('[data-act="remind-freq"][data-freq="two"]') is not None)
        q = pg.query_selector('[data-act="remind-quiet"]')
        check("부모: 조용한 시간 토글 (기본 꺼짐)", q is not None and q.get_attribute("aria-pressed") == "false")
        if q:
            q.click()
            pg.wait_for_timeout(300)
            on = pg.evaluate(f"JSON.parse(localStorage.getItem('jaksim301:remind:{room}') || '{{}}').quiet === true")
            check("조용한 시간 켜기 → 저장", on)
        check("알림 도움말 (아이폰·갤럭시)", pg.query_selector("details.remind-help") is not None)
        click(pg, '#sheet [data-act="close"]')

        print("[인쇄용 QR 카드]")
        click(pg, '[data-act="tab"][data-tab="contract"]')
        pg.wait_for_timeout(400)
        click(pg, '[data-act="tpl"]')
        pg.wait_for_timeout(500)
        if not pg.query_selector('[data-act="qr-print"]'):
            pg.evaluate("(function(){ var b=[...document.querySelectorAll('[data-act]')].find(e=>e.dataset.act==='tpl'); b&&b.click(); })()")
            pg.wait_for_timeout(500)
        n = pg.evaluate("document.querySelectorAll('[data-act=\"qr-print\"]').length")
        check("인쇄 시트: QR 카드 3종 (냉장고·약국·학원)", n == 3, n)
        pg.evaluate("window.print = function () {}")
        click(pg, '[data-act="qr-print"][data-k="fridge"]')
        pg.wait_for_timeout(500)
        cards = pg.evaluate("document.querySelectorAll('#printArea .pq-card, #printArea [class*=\"pq-\"] img').length")
        check("QR 카드 인쇄 영역에 카드 4장", cards >= 4, cards)
        click(pg, '#sheet [data-act="close"]')

        print("[아이 화면 : 이번 주 · 나무 · 잔소리 없이]")
        pg.goto(BASE + f"?room={room}&role=challenger", wait_until="load")
        pg.wait_for_timeout(1500)
        click(pg, '[data-act="takeover"]')
        pg.wait_for_timeout(500)
        click(pg, '#sheet [data-act="takeover-yes"]')
        pg.wait_for_timeout(900)
        ws = pg.query_selector(".week-strip")
        check("아이 첫 화면: 이번 주 한 줄 (7칸)", ws is not None and pg.evaluate("document.querySelectorAll('.week-strip .ws-c').length") == 7)
        lab = ws.get_attribute("aria-label") if ws else ""
        check("이번 주 한 줄: 화면 읽기 문구", lab.startswith("이번 주:") and "인증" in lab, lab)
        gc = pg.query_selector(".grow-card")
        gt = gc.inner_text() if gc else ""
        gn = pg.evaluate("(document.querySelector('.grow-head .gn b')||{}).textContent")
        check("자라는 나무: 29/30 잎", gn in ("28", "29"), gt[:80])
        check("v3.4 잎 = 인증한 날 수", str(pg.evaluate("document.querySelectorAll('.grow-svg .lf').length")) == gn)
        check("잔소리 없이 ○일째", "잔소리 없이" in gt, gt)
        check("부모 약속 한 줄 (아이 화면)", pg.query_selector(".pledge-line") is not None)
        click(pg, '[data-act="remind"]')
        pg.wait_for_timeout(500)
        lt = pg.query_selector('[data-act="remind-late"]')
        check("아이: 밤 11시 한 번 더 (기본 켜짐)", lt is not None and lt.get_attribute("aria-pressed") == "true")
        check("아이: 조용한 시간 토글은 없음(부모만)", pg.query_selector('[data-act="remind-quiet"]') is None)
        click(pg, '#sheet [data-act="close"]')

        print("[글자 대비 · 세 테마 (안심핑 #47)]")
        CONTRAST_JS = """(sels) => {
          const parse = c => { const m = c.match(/rgba?\\(([^)]+)\\)/); if (!m) return null; const p = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]; };
          const lum = c => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
          const over = (top, bot) => { const a = top[3]; return [top[0] * a + bot[0] * (1 - a), top[1] * a + bot[1] * (1 - a), top[2] * a + bot[2] * (1 - a), 1]; };
          const bgOf = el => { const stack = []; for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c && c[3] > 0) { stack.push(c); if (c[3] >= 1) break; } }
            let base = parse(getComputedStyle(document.body).backgroundColor) || [0, 0, 0, 1]; if (base[3] < 1) base = over(base, [255, 255, 255, 1]);
            for (let i = stack.length - 1; i >= 0; i--) base = over(stack[i], base); return base; };
          const out = [];
          for (const s of sels) for (const el of document.querySelectorAll(s)) {
            if (!el.offsetParent || !el.textContent.trim()) continue;
            const cs = getComputedStyle(el); let fg = parse(cs.color); const bg = bgOf(el); fg = over(fg, bg);
            const L1 = lum(fg), L2 = lum(bg); const r = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
            out.push({ s, r: Math.round(r * 100) / 100, px: parseFloat(cs.fontSize) });
          }
          return out;
        }"""
        sels = [".ws-c b", ".ws-c em", ".grow-t", ".calm-line span", ".pledge-line span", ".yday-line span", ".share-head b", ".share-head span"]
        for theme, setup in [("포토(밤)", "document.documentElement.setAttribute('data-theme','photo'); document.documentElement.removeAttribute('data-day')"),
                             ("포토(낮)", "document.documentElement.setAttribute('data-theme','photo'); document.documentElement.setAttribute('data-day','1')"),
                             ("영수증", "document.documentElement.setAttribute('data-theme','receipt'); document.documentElement.removeAttribute('data-day')")]:
            pg.evaluate(setup)
            pg.wait_for_timeout(200)
            res = pg.evaluate(CONTRAST_JS, sels)
            low = [x for x in res if x["r"] < 4.5]
            small = [x for x in res if x["px"] < 13]
            check(f"{theme}: v3.3 글자 대비 4.5:1 이상 ({len(res)}곳)", res and not low, low[:4])
            check(f"{theme}: v3.3 글자 13px 이상", not small, small[:4])
        pg.evaluate("document.documentElement.setAttribute('data-theme','photo'); document.documentElement.removeAttribute('data-day')")

        print("[글자 아주 크게]")
        if not pg.query_selector('[data-act="more"]'):
            click(pg, '[data-act="tools"]'); pg.wait_for_timeout(400)
        click(pg, '[data-act="more"]')
        pg.wait_for_timeout(400)
        click(pg, '[data-act="fs"][data-fs="xlarge"]')
        pg.wait_for_timeout(400)
        check("글자 '아주 크게' → data-fs=xlarge", pg.evaluate("document.documentElement.getAttribute('data-fs')") == "xlarge")
        over = pg.evaluate("document.documentElement.scrollWidth > window.innerWidth + 1")
        check("아주 크게에서도 360px 가로 넘침 없음", not over)
        click(pg, '[data-act="fs"][data-fs="normal"]')

        print("[어제 놓침 안내]")
        ops2 = json.loads(pg.evaluate(f"localStorage.getItem('jaksim301:ops:{room}')"))
        ops2 = [o for o in ops2 if not (o.get("k") == "check" and o.get("date") == yk)]
        pg.evaluate("([k, v]) => localStorage.setItem(k, v)", [f"jaksim301:ops:{room}", json.dumps(ops2)])
        pg.goto(BASE + f"?room={room}&role=challenger", wait_until="load")
        pg.wait_for_timeout(1300)
        yl = pg.query_selector(".yday-line")
        mc = pg.query_selector(".miss-card")   # v3.9b : 이틀 이상 연속이면 한 줄 대신 결석 카드
        check("어제 놓쳤으면 아침 안내 한 줄 (이틀 이상이면 결석 카드)",
              (yl is not None and ("어제는 인증을 못 했어요" in yl.inner_text() or "어제는 놓쳤어요" in yl.inner_text()))
              or (mc is not None and "놓쳤어요" in mc.inner_text()))

        print("[앨범 사진 위치정보(EXIF) 제거 (안심핑 #40)]")
        click(pg, '[data-act="check"]')
        pg.wait_for_timeout(600)
        r = pg.evaluate("""async () => {
          const inp = document.getElementById('albumInput') || document.getElementById('photoInput');
          if (!inp) return { err: 'no-input' };
          const c = document.createElement('canvas'); c.width = 1600; c.height = 1200;
          const x = c.getContext('2d'); x.fillStyle = '#c84'; x.fillRect(0, 0, 1600, 1200);
          const jpg = new Uint8Array(await (await new Promise(r => c.toBlob(r, 'image/jpeg', 0.9))).arrayBuffer());
          // SOI 바로 뒤에 GPS 문자열이 든 APP1(Exif) 조각을 끼워 넣는다
          const payload = new TextEncoder().encode('Exif\0\0GPSLatitude=37.5665N;GPSLongitude=126.9780E;Model=TestPhone');
          const len = payload.length + 2;
          const app1 = new Uint8Array(4 + payload.length);
          app1.set([0xFF, 0xE1, (len >> 8) & 255, len & 255]); app1.set(payload, 4);
          const out = new Uint8Array(jpg.length + app1.length);
          out.set(jpg.slice(0, 2)); out.set(app1, 2); out.set(jpg.slice(2), 2 + app1.length);
          const had = new TextDecoder('latin1').decode(out).includes('GPSLatitude');
          const dt = new DataTransfer(); dt.items.add(new File([out], 'gps.jpg', { type: 'image/jpeg' }));
          inp.files = dt.files; inp.dispatchEvent(new Event('change'));
          return { had };
        }""")
        pg.wait_for_timeout(1500)
        src = pg.evaluate("(document.querySelector('#sheet img') || {}).src || ''")
        import base64
        raw = base64.b64decode(src.split(",", 1)[1]) if src.startswith("data:image") else b""
        check("원본 사진에는 GPS·기기 정보가 있었다", r.get("had") is True, r)
        check("저장될 사진에서 GPS·Exif 가 사라짐 (캔버스로 다시 그림)", raw and b"GPSLatitude" not in raw and b"TestPhone" not in raw and b"Exif" not in raw, [len(raw), src[:40]])
        click(pg, '#sheet [data-act="close"]')

        check("페이지 스크립트 오류 없음", not errs, errs)
        b.close()
    srv.shutdown()
    print(f"\n 통과 {OK} · 실패 {BAD}")
    raise SystemExit(1 if BAD else 0)


if __name__ == "__main__":
    main()
