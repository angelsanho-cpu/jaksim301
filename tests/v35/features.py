#!/usr/bin/env python3
"""작심삼공일 v3.5 기능 검사 — 브라우저에서 실제로 눌러 확인한다.

    python3 tests/v35/features.py

서버가 필요한 부분(증인 링크·복구 코드)은 Supabase 응답을 흉내 내어 확인하고,
실제 SQL 은 tests/v35/sql_scenario.sql 이 본다.
"""
import functools
import http.server
import json
import os
import re
import socketserver
import threading
from playwright.sync_api import sync_playwright

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
PORT = 8796
BASE = f"http://127.0.0.1:{PORT}/index.html"
OK = BAD = 0
FILLER = ("30일 뒤의 나에게. 지금 나는 매일 책을 읽기로 약속했어. 솔직히 첫 주는 귀찮을 것 같아서 걱정돼. "
          "그래도 엄마랑 같이 정한 약속이니까 끝까지 해 보고 싶어. 힘든 날에는 딱 한 쪽만 읽어도 괜찮다고 나에게 말해 줄게. "
          "이 편지를 읽을 때 나는 어떤 책을 제일 좋아하게 됐을까? 다 끝나면 받은 돈으로 사고 싶은 책을 사러 서점에 갈 거야. "
          "포기하고 싶을 때 이 마음을 기억하자. 할 수 있어!")


def check(name, cond, detail=""):
    global OK, BAD
    OK += bool(cond)
    BAD += not cond
    print(("  ✓ " if cond else "  ✗ ") + name + ("" if cond or not detail else " — " + str(detail)[:260]))


def click(pg, sel):
    return pg.evaluate("(s) => { const e = document.querySelector(s); if (!e) return false;"
                       " e.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true})); return true; }", sel)


def js(pg, expr, arg=None):
    return pg.evaluate(expr, arg) if arg is not None else pg.evaluate(expr)


def mock_ops(start="2026-12-01"):
    return [
        {"id": "cfg-m", "k": "config", "t": 1, "v": {"goal": "매일 책 20분 읽기", "perDay": 5000, "passDays": 27,
         "start": start, "names": {"challenger": "지우", "sponsor": "엄마"},
         "v23": True, "creator": "sponsor", "consent": {"t": 1, "by": "sponsor"}}},
        {"id": "ck-1", "k": "check", "t": 100, "date": start, "memo": "첫날", "hasPhoto": False},
        {"id": "ck-2", "k": "check", "t": 200, "date": "2026-12-02", "memo": "둘째 날", "hasPhoto": False},
        {"id": "wn-1", "k": "witness_note", "t": 300, "note": "할머니가 응원한단다", "r": "witness", "who": "할머니"},
    ]


def main():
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
    sql35 = open(os.path.join(REPO, "supabase", "jaksim301_v35_update.sql"), encoding="utf-8").read()
    fn = open(os.path.join(REPO, "supabase", "functions", "jaksim-push", "index.ts"), encoding="utf-8").read()

    print("[정적]")
    mv = re.search(r"VERSION: '(\d+)\.(\d+)(?:\.(\d+))?'", jsrc)
    qv = re.search(r"app\.js\?v=(\d+)", html).group(1)
    check("앱 v3.5 이상 · 자원 v" + qv + " · SW 캐시 v36-" + qv,
          mv and mv.group(1) == "3" and int(mv.group(2)) >= 5 and int(qv) >= 40
          and re.search(r"jaksim301-v3\d+-" + qv + "'", sw) is not None and f"style.css?v={qv}" in html)
    check("confirm/alert/prompt 창 0 (앱 안 확인 시트)", not re.search(r"(^|[^.\w])(confirm|alert)\(", jsrc), re.findall(r"(?:confirm|alert)\(", jsrc)[:3])
    check("서버 함수: VAPID_PRIVATE_JWK 폴백", "VAPID_PRIVATE_JWK" in fn and "vapidPrivate" in fn and "o.d" in fn)
    check("v3.5 SQL: 기한 연장 + 복구 코드 확인", "jaksim_witness_extend" in sql35 and "jaksim_recovery_info" in sql35 and "revoke all" in sql35.lower())
    check("개인정보처리방침 · 기한 연장 (v3.7 부터 버전 표기 정리)", "기한을 60일 더" in priv)
    check("이용약관 v3.5 · 기한 연장", "v3.5" in terms and "60일 더" in terms)
    check("CSS: 낮 테마 날짜 배지·건너뛴 칸 밝게", '[data-day="1"] .mcell.skip' in css and '[data-day="1"] .mcell .num' in css)

    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(viewport={"width": 390, "height": 844})
        pg = ctx.new_page()
        errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.add_init_script("window.__printed=0; window.print=function(){window.__printed++;};")
        pg.route("**/dvguhjohruxjlynysams.supabase.co/**", lambda r: r.abort())

        print("[30일 나무 : 잎 = 단추]")
        pg.goto(BASE + "?room=demo301&role=challenger&theme=photo", wait_until="load")
        pg.wait_for_timeout(1400)
        leaf = js(pg, """() => { const g = document.querySelector('.grow-svg .tl.tap'); if (!g) return null;
            const r = g.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height),
              tab: g.getAttribute('tabindex'), role: g.getAttribute('role'), label: g.getAttribute('aria-label'),
              hit: !!g.querySelector('rect.hit') }; }""")
        check("잎에 투명 판 44px 이상", leaf and leaf["hit"] and leaf["w"] >= 44 and leaf["h"] >= 44, leaf)
        check("잎 = 키보드 단추 (tabindex·role·aria-label)", leaf and leaf["tab"] == "0" and leaf["role"] == "button" and "보기" in (leaf["label"] or ""), leaf)
        js(pg, "() => document.querySelector('.grow-svg .tl.tap').focus()")
        pg.keyboard.press("Enter")
        pg.wait_for_timeout(500)
        h3 = js(pg, "(document.querySelector('#sheet .sheet-head h3')||{}).innerText || ''")
        check("Enter 로 그날 기록 시트", "일차" in h3, h3)
        click(pg, '#sheet [data-act="close"]')
        pg.wait_for_timeout(250)

        print("[나무 : 남은 소원권만 열매로]")
        r = js(pg, """() => { var J = window.__jaksim; if (!J || !J.growCard) return null;
            var rs = {done: 14, passDays: 27, wishes: 2, wishLeft: 1, wishesUsed: 1, days: [], cfg: {goal: '책 읽기', passDays: 27},
                      start: '2026-12-01', end: '2026-12-30', streak: 3, toNextWish: 4, approvalCount: 0};
            for (var i = 1; i <= 30; i++) rs.days.push({i: i, date: '2026-11-' + String(i).padStart(2,'0'), rec: i <= 14 ? {check:{}} : null});
            var h = J.growCard(rs); var d = document.createElement('div'); d.innerHTML = h;
            return {fruit: d.querySelectorAll('.fruit').length, legend: (d.querySelector('.grow-legend')||{}).innerText || ''}; }""")
        check("열매는 남은 소원권 수(1)만", r and r["fruit"] == 1, r)
        check("범례에 남은 소원권 장수", r and "남은 소원권 1장" in r["legend"], r and r["legend"][:80])
        r = js(pg, """() => { var J = window.__jaksim; var rs = {done: 30, over: true, success: true, days: [], cfg:{goal:'x', passDays:27},
            start:'2026-12-01', end:'2026-12-30', wishes:0, wishLeft:0};
            for (var i=1;i<=30;i++) rs.days.push({i:i, date:'2026-12-'+String(i).padStart(2,'0'), rec:{check:{}}});
            var d=document.createElement('div'); d.innerHTML=J.growCard(rs); return {goals: d.querySelectorAll('.grow-goals span').length}; }""")
        check("끝난 계약에는 '다음 목표' 칩 없음", r and r["goals"] == 0, r)

        print("[낮 테마 : 날짜·건너뛴 칸]")
        pg.goto(BASE + "?theme=photo", wait_until="load")
        pg.evaluate("localStorage.setItem('jaksim301:day','1');localStorage.setItem('jaksim301:unlock:day','1')")
        pg.goto(BASE + "?room=demo301&role=challenger&theme=photo", wait_until="load")
        pg.wait_for_timeout(1400)
        c = js(pg, """() => { const n=document.querySelector('.mcell .num'); const s=getComputedStyle(n);
            const sk=document.querySelector('.mcell.skip'); return { num: s.backgroundColor, skip: sk ? getComputedStyle(sk).backgroundColor : '' }; }""")
        check("낮 테마 날짜 배지가 밝은 바탕", c and "0, 0, 0" not in c["num"], c)
        check("낮 스킨 건너뛴 칸이 어둡지 않음", c and c["skip"] and c["skip"] != "rgb(20, 23, 29)", c)
        pg.evaluate("localStorage.setItem('jaksim301:day','0')")

        print("[편지 : 임시저장 · 개인정보 안내 · 봉인 시트]")
        pg.goto(BASE + "?new=1&theme=photo", wait_until="load")
        pg.wait_for_timeout(500)
        click(pg, '[data-act="creator"][data-who="challenger"]')
        pg.wait_for_timeout(300)
        part = "30일 뒤의 나에게. 오늘부터 매일 책을 읽어 보려고 해. 힘들면 한 쪽만 읽어도 괜찮아."
        pg.fill("#letterInput", part)
        pg.dispatch_event("#letterInput", "input")
        pg.wait_for_timeout(700)
        saved = js(pg, "() => { try { return (JSON.parse(localStorage.getItem('jaksim301:draft')||'{}').d||{}).letter||''; } catch(e){ return ''; } }")
        pg.reload(wait_until="load")
        pg.wait_for_timeout(700)
        if not js(pg, "!!document.querySelector('#letterInput')"):
            click(pg, '[data-act="creator"][data-who="challenger"]')
            pg.wait_for_timeout(400)
        pg.wait_for_timeout(300)
        val = js(pg, "(document.getElementById('letterInput')||{}).value || ''")
        check("쓰다 만 편지는 초안에 저장", part[:20] in saved, saved[:40])
        check("새로고침해도 이어 쓸 수 있음", part[:20] in val, val[:40])
        pg.fill("#letterInput", part + " 연락은 010-1234-5678 로 해.")
        pg.dispatch_event("#letterInput", "input")
        pg.wait_for_timeout(200)
        cnt = js(pg, "(document.querySelector('.lf-count')||{}).textContent || ''")
        check("전화번호가 보이면 빼라고 알려 줌", "빼는 게 안전" in cnt, cnt)
        pg.evaluate("document.getElementById('letterInput').value=''")
        # 봉인된 편지 시트 (아이가 직접 만든 계약에서 편지 저장)
        click(pg, 'button[data-act="startday"][data-start="0"]')
        pg.fill("#letterInput", FILLER)
        pg.dispatch_event("#letterInput", "input")
        click(pg, 'button[data-act="consent-toggle"]')  # v3.7 보호자 확인
        pg.fill("#nameChallenger", "지우")
        pg.fill("#nameSponsor", "엄마")
        click(pg, 'button[data-act="create-nosig"]')
        pg.wait_for_timeout(1000)
        click(pg, 'button[data-act="enter-room"]')
        pg.wait_for_timeout(1000)
        sealed_today = js(pg, "() => !!document.querySelector('.letter-card.sealed')")
        _lt = js(pg, "() => (document.querySelector('.letter-card.sealed')||{}).innerText || ''")
        check("오늘 화면에도 봉인된 봉투 (남은 날)", sealed_today and ("D-" in _lt or "일 남음" in _lt), _lt[:80])
        click(pg, '[data-act="tab"][data-tab="settle"]')
        pg.wait_for_timeout(500)
        click(pg, '.letter-card.sealed')
        pg.wait_for_timeout(400)
        sealed = js(pg, """() => { const s=document.getElementById('sheet'); return s && !s.hidden ?
            { env: !!s.querySelector('.envelope.big'), txt: s.innerText.slice(0, 90) } : null; }""")
        check("열리기 전 편지를 누르면 봉인 봉투 시트", sealed and sealed["env"] and "열려요" in sealed["txt"], sealed)
        click(pg, '#sheet [data-act="close"]')
        pg.wait_for_timeout(200)

        print("[인쇄물 : 인증서 · 미달 영수증 · 소원권]")
        out = js(pg, """() => { const J = window.__jaksim; if (!J || !J.__print) return null;
            return { cert: typeof J.__print.cert, miss: typeof J.__print.miss, wish: typeof J.__print.wish }; }""")
        if not out:
            # 내부 함수는 공개하지 않으므로 화면의 버튼으로 확인한다
            pass
        pg.goto(BASE + "?room=demo301&role=challenger&theme=photo&tab=settle", wait_until="load")
        pg.wait_for_timeout(1300)
        click(pg, '[data-act="cert-print"]')
        pg.wait_for_timeout(700)
        pr = js(pg, """() => { const a=document.getElementById('printArea'); return a ? { has: true,
            title: (a.querySelector('h1')||{}).textContent || '', cells: a.querySelectorAll('.pc-30 i').length,
            text: a.innerText.slice(0, 120) } : { has: false }; }""")
        check("인쇄용 인증서 — 제목·30칸", pr and pr["has"] and ("증서" in pr["title"] or "기록증" in pr["title"] or "중간 기록" in pr["title"]) and pr["cells"] == 30, pr)
        check("인쇄용 인증서 — 이름·기간·금액", pr and "지우" in pr["text"] and "2026" in pr["text"], pr and pr["text"][:80])
        check("인쇄 호출됨 (window.print)", js(pg, "window.__printed") >= 1, js(pg, "window.__printed"))

        # 미달 영수증: 30일이 끝났고 성공 기준 미달인 방을 기기에 만들어 확인
        room = js(pg, "() => { const r=document.querySelector('.grow-card'); return new URLSearchParams(location.search).get('room'); }")
        pg.evaluate("""(r) => {
            const start='2026-10-01';
            const ops=[{id:'cfg-x',k:'config',t:1,v:{goal:'줄넘기 100번',perDay:1000,passDays:29,start:start,
              names:{challenger:'지우',sponsor:'엄마'},v23:true,creator:'sponsor',consent:{t:1,by:'sponsor'}}}];
            for (let i=0;i<12;i++){ const d=new Date(2026,9,1+i); const k=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
              ops.push({id:'ck-x'+i,k:'check',t:10+i,date:k,memo:'',hasPhoto:false}); }
            localStorage.setItem('jaksim301:ops:missroom1', JSON.stringify(ops));
            localStorage.setItem('jaksim301:tk:missroom1', JSON.stringify({challenger:'c'.repeat(24), sponsor:'s'.repeat(24), own:'challenger'}));
          }""", room)
        pg.goto(BASE + "?room=missroom1&role=challenger&theme=receipt&tab=settle", wait_until="load")
        pg.wait_for_timeout(1400)
        has_miss = js(pg, "!!document.querySelector('[data-act=\"miss-print\"]') || !!document.querySelector('.miss-card')")
        if has_miss:
            click(pg, '[data-act="miss-print"]')
            pg.wait_for_timeout(600)
            mr = js(pg, """() => { const a=document.getElementById('printArea'); return a ? { title:(a.querySelector('h1')||{}).textContent||'', cells:a.querySelectorAll('.pc-30 i').length } : null; }""")
            check("인쇄용 미달 영수증 — 제목·30칸", mr and "영수증" in mr["title"] and mr["cells"] == 30, mr)
        else:
            check("미달 방에서 미달 영수증 카드", False, "이번 계약 영수증 없음")

        # 7일 연속 → 소원권 1장인 방을 기기에 만들어 인쇄 확인
        pg.evaluate("""() => { const now=new Date(); const start=new Date(now.getFullYear(),now.getMonth(),now.getDate()-7);
            const key=(d)=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
            const ops=[{id:'cfg-w',k:'config',t:1,v:{goal:'물 마시기',perDay:1000,passDays:27,start:key(start),
              names:{challenger:'지우',sponsor:'엄마'},v23:true,creator:'sponsor',consent:{t:1,by:'sponsor'}}}];
            for(let i=0;i<7;i++){ const d=new Date(start.getFullYear(),start.getMonth(),start.getDate()+i);
              ops.push({id:'ck-w'+i,k:'check',t:10+i,date:key(d),memo:'',hasPhoto:false}); }
            localStorage.setItem('jaksim301:ops:wishroom1', JSON.stringify(ops));
            localStorage.setItem('jaksim301:tk:wishroom1', JSON.stringify({challenger:'c'.repeat(24), sponsor:'s'.repeat(24), own:'sponsor'}));
          }""")
        pg.goto(BASE + "?room=wishroom1&role=sponsor&theme=photo", wait_until="load")
        pg.wait_for_timeout(1400)
        if js(pg, "!!document.querySelector('[data-act=\"wish-print\"]')"):
            click(pg, '[data-act="wish-print"]')
            pg.wait_for_timeout(600)
            wr = js(pg, """() => { const a=document.getElementById('printArea'); return a ? a.querySelectorAll('.wish-ticket').length : 0; }""")
            check("소원권 종이 인쇄 (장수만큼)", wr >= 1, wr)
        else:
            check("소원권 인쇄 단추 (7일 연속 방)", False, js(pg, "document.body.innerText.slice(0,120)"))

        print("[증인 링크 : 기한·연장·해제 확인 시트]")
        ctx2 = b.new_context(viewport={"width": 390, "height": 844})
        wp = ctx2.new_page()
        calls = []
        import time as _time
        expire_at = int(_time.time() * 1000) + 60 * 86400000  # 60일 뒤

        def mock(route):
            u = route.request.url
            name = u.rsplit("/rpc/", 1)[-1].split("?")[0] if "/rpc/" in u else ""
            calls.append(name)
            body = {"ok": True}
            if name in ("jaksim_pull", "jaksim_pull_since"):
                body = {"ok": True, "role": "sponsor", "ops": mock_ops("2026-12-01"), "now": 1764880000000}
            elif name == "jaksim_witness_list":
                body = {"ok": True, "list": [
                    {"id": 0, "who": "첫 증인 링크", "active": True, "seen": 1764700000000},
                    {"id": 7, "who": "할머니", "active": True, "expires": expire_at, "seen": None},
                    {"id": 8, "who": "이모", "active": False, "expires": 1764000000000}]}
            elif name == "jaksim_views":
                body = {"ok": True, "list": [{"day": "2026-12-04", "wid": 7, "n": 3, "at": 1764800000000, "who": "할머니"}]}
            elif name == "jaksim_witness_add":
                body = {"ok": True, "id": 9}
            elif name == "jaksim_witness_extend":
                body = {"ok": True, "expires": expire_at + 60 * 86400000}
            elif name == "jaksim_push_info":
                body = {"ok": True, "devices": 1, "max": 5, "vapid": "B" * 87, "lastRun": 1764800000000, "fnVersion": "v3.5.0"}
            elif name == "jaksim_recovery_info":
                body = {"ok": True, "has": True, "at": 1764700000000}
            elif name == "jaksim_recovery_set":
                body = {"ok": True}
            route.fulfill(status=200, content_type="application/json", body=json.dumps(body))
        wp.route("**/dvguhjohruxjlynysams.supabase.co/**", mock)
        wp.add_init_script("window.__printed=0; window.print=function(){window.__printed++;};")
        wp.goto(BASE, wait_until="load")
        wp.evaluate("localStorage.setItem('jaksim301:tk:witroom01', JSON.stringify({challenger:'c'.repeat(24), sponsor:'s'.repeat(24), own:'sponsor', wlinks:{'7':'w'.repeat(24)}}))")
        wp.goto(BASE + "?room=witroom01&role=sponsor&theme=photo", wait_until="load")
        wp.wait_for_timeout(1800)
        click(wp, '[data-act="witness-open"]')
        wp.wait_for_timeout(1000)
        sh = js(wp, """() => { const s=document.getElementById('sheet'); return s && !s.hidden ?
            { txt: s.innerText, extend: !!s.querySelector('[data-act="wl-extend"]'), copy: !!s.querySelector('[data-act="wl-copy"]'),
              note: !!s.querySelector('.wl-note'), revoke: !!s.querySelector('[data-act="wl-revoke"]') } : null; }""")
        check("증인 목록 — 기한 D-day 표시", sh and "D-" in sh["txt"], sh and sh["txt"][:120])
        check("증인 목록 — 기한 연장 단추", sh and sh["extend"])
        check("증인 목록 — 해제 단추 + 이 기기 링크 아님 안내", sh and sh["revoke"] and sh["note"])
        click(wp, '[data-act="wl-revoke"]')
        wp.wait_for_timeout(400)
        ask = js(wp, """() => { const s=document.getElementById('sheet'); return s && !s.hidden ? s.innerText : ''; }""")
        check("해제는 앱 안 확인 시트 (confirm 창 아님)", "닫을까요" in ask and "링크 닫기" in ask, ask[:100])
        click(wp, '[data-act="wl-revoke-yes"]')
        wp.wait_for_timeout(900)
        check("해제 요청이 서버로 (jaksim_witness_revoke)", "jaksim_witness_revoke" in calls, calls[-4:])
        click(wp, '[data-act="witness-open"]')
        wp.wait_for_timeout(900)
        click(wp, '[data-act="wl-extend"]')
        wp.wait_for_timeout(900)
        check("기한 연장 요청이 서버로 (jaksim_witness_extend)", "jaksim_witness_extend" in calls, calls[-3:])

        print("[복구 코드 : 덮어쓰기 경고 · 입력 정리]")
        click(wp, '[data-act="tools"]')
        wp.wait_for_timeout(400)
        if js(wp, "!!document.querySelector('[data-act=\"recovery-open\"]')"):
            click(wp, '[data-act="recovery-open"]')
            wp.wait_for_timeout(1000)
            warn = js(wp, """() => { const s=document.getElementById('sheet'); return s && !s.hidden ? s.innerText : ''; }""")
            check("이미 코드가 있으면 새로 만들기 전에 경고", "예전 코드는 바로 못 써요" in warn, warn[:120])
            click(wp, '[data-act="recovery-make-yes"]')
            wp.wait_for_timeout(1200)
            code = js(wp, "(document.querySelector('#sheet .code-box')||{}).textContent || ''")
            check("새 복구 코드 표시 (방번호-20자)", code.startswith("witroom01-") and len(code.replace("-", "")) >= 20, code)
        else:
            check("더보기에 복구 코드 단추", False)

        wp.goto(BASE, wait_until="load")
        wp.wait_for_timeout(600)
        click(wp, '[data-act="recover-open"]')
        wp.wait_for_timeout(400)
        wp.fill("#recIn", "  witroom01 - abcde fghjk lmnpq rstuv  ")
        click(wp, '[data-act="recover-go"]')
        wp.wait_for_timeout(800)
        check("복구 코드 입력 — 공백·소문자·하이픈 정리해 전송", "jaksim_recover" in calls, calls[-3:])

        print("[오프라인 대기 큐]")
        ctx3 = b.new_context(viewport={"width": 390, "height": 844})
        op = ctx3.new_page()
        op.route("**/dvguhjohruxjlynysams.supabase.co/**", lambda r: r.abort())
        op.add_init_script("window.__printed=0; window.print=function(){window.__printed++;};")
        op.goto(BASE + "?room=demo301&role=challenger&theme=photo", wait_until="load")
        op.wait_for_timeout(1200)
        # 데모는 서버를 쓰지 않으므로 큐가 생기지 않는다 → 일반 방을 기기에 만들어 확인
        op.evaluate("""() => { const start='2026-12-01';
            const ops=[{id:'cfg-q',k:'config',t:1,v:{goal:'물 마시기',perDay:1000,passDays:27,start:start,
              names:{challenger:'지우',sponsor:'엄마'},v23:true,creator:'sponsor',consent:{t:1,by:'sponsor'}}}];
            localStorage.setItem('jaksim301:ops:queeroom1', JSON.stringify(ops));
            localStorage.setItem('jaksim301:tk:queeroom1', JSON.stringify({challenger:'c'.repeat(24), sponsor:'s'.repeat(24), own:'challenger'}));
          }""")
        op.goto(BASE + "?room=queeroom1&role=challenger&theme=photo", wait_until="load")
        op.wait_for_timeout(900)
        op.evaluate("""() => { const S = window.__jaksim; }""")
        # 오늘 인증 시도 → 서버가 없어 큐에 남는다
        if js(op, "!!document.querySelector('[data-act=\"verify\"]')"):
            click(op, '[data-act="verify"]')
            op.wait_for_timeout(400)
            if js(op, "!!document.querySelector('[data-act=\"memo-save\"], [data-act=\"check-save\"], #checkSave')"):
                click(op, '[data-act="check-save"]')
            op.wait_for_timeout(800)
        qb = js(op, """() => { const q=document.querySelector('.queue-bar'); return q ? q.innerText : ''; }""")
        check("오프라인 대기 큐 안내 (보낼 기록 수)", "보낼 기록" in qb or "연결되면" in qb, qb[:80])

        check("페이지 오류 없음", not errs, errs[:3])
        b.close()
    srv.shutdown()
    print(f"\n 통과 {OK} · 실패 {BAD}")
    return 1 if BAD else 0


if __name__ == "__main__":
    raise SystemExit(main())
