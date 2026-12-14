#!/usr/bin/env python3
"""작심삼공일 v3.4 신규 기능 검사 — 브라우저에서 실제로 눌러 확인한다.

    python3 tests/v34/features.py

Supabase 는 막고(오프라인) 기기 저장만으로 확인한다. 서버 쪽(증인 링크·복구·푸시)은
tests/v34/sql_scenario.sql · push_crypto.js · push_e2e.js 가 따로 본다.
"""
import functools
import http.server
import json
import os
import socketserver
import threading
from playwright.sync_api import sync_playwright

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
PORT = 8794
BASE = f"http://127.0.0.1:{PORT}/index.html"
OK = BAD = 0
FILLER_OK = ("30일 뒤의 나에게. 지금 나는 매일 책을 읽기로 약속했어. 솔직히 첫 주는 귀찮을 것 같아서 걱정돼. "
             "그래도 엄마랑 같이 정한 약속이니까 끝까지 해 보고 싶어. 힘든 날에는 딱 한 쪽만 읽어도 괜찮다고 나에게 말해 줄게. "
             "이 편지를 읽을 때 나는 어떤 책을 제일 좋아하게 됐을까? 다 끝나면 받은 돈으로 사고 싶은 책을 사러 서점에 갈 거야. "
             "포기하고 싶을 때 이 마음을 기억하자. 할 수 있어!")
REPEAT = "가" * 260
SHORT = "열심히 할게요. 30일 동안 매일 책 읽기!"


def check(name, cond, detail=""):
    global OK, BAD
    OK += bool(cond)
    BAD += not cond
    print(("  ✓ " if cond else "  ✗ ") + name + ("" if cond or not detail else " — " + str(detail)[:220]))


def click(pg, sel):
    return pg.evaluate("(s) => { const e = document.querySelector(s); if (!e) return false;"
                       " e.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true})); return true; }", sel)


def overflow(pg):
    return pg.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")


def typed(pg, sel, text):
    pg.fill(sel, text)
    pg.dispatch_event(sel, "input")
    pg.wait_for_timeout(120)


def make_room(pg, creator="sponsor", letter=None):
    pg.goto(BASE + "?new=1&theme=photo", wait_until="load")
    pg.wait_for_timeout(500)
    if creator == "challenger":
        click(pg, '[data-act="creator"][data-who="challenger"]')
        pg.wait_for_timeout(300)
        if letter is not None:
            typed(pg, "#letterInput", letter)
    click(pg, 'button[data-act="startday"][data-start="0"]')
    # v3.7 : 아이가 만들 때도 보호자 확인 체크가 필요하다 (안심핑#2)
    click(pg, 'button[data-act="consent-toggle"]')
    pg.fill("#nameChallenger", "지우")
    pg.fill("#nameSponsor", "엄마")
    click(pg, 'button[data-act="create-nosig"]')
    pg.wait_for_timeout(1200)
    click(pg, 'button[data-act="enter-room"]')
    pg.wait_for_timeout(1200)
    return pg.evaluate("new URLSearchParams(location.search).get('room')")


def ops_of(pg, room):
    return json.loads(pg.evaluate(f"localStorage.getItem('jaksim301:ops:{room}')") or "[]")


def main():
    class Q(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

    socketserver.TCPServer.allow_reuse_address = True
    srv = socketserver.TCPServer(("127.0.0.1", PORT), functools.partial(Q, directory=REPO))
    threading.Thread(target=srv.serve_forever, daemon=True).start()

    js = open(os.path.join(REPO, "app.js"), encoding="utf-8").read()
    sw = open(os.path.join(REPO, "sw.js"), encoding="utf-8").read()
    priv = open(os.path.join(REPO, "privacy.html"), encoding="utf-8").read()
    fn = open(os.path.join(REPO, "supabase", "functions", "jaksim-push", "index.ts"), encoding="utf-8").read()

    print("[정적]")
    # v3.5 부터는 '현재 버전' 기준 (v3.4 이상이면 통과 · 자원 번호와 SW 캐시는 서로 맞아야 한다)
    import re as _re
    _mv = _re.search(r"VERSION: '(\d+)\.(\d+)(?:\.(\d+))?'", js)
    CUR = "v%s.%s" % (_mv.group(1), _mv.group(2)) if _mv else "v?"
    _mq = _re.search(r"app\.js\?v=(\d+)", open(os.path.join(REPO, "index.html"), encoding="utf-8").read())
    QV = _mq.group(1) if _mq else "?"
    check("앱 v3.4 이상 (" + CUR + ") · 자원 v" + QV + " · SW 캐시 일치",
          _mv and (int(_mv.group(1)), int(_mv.group(2))) >= (3, 4)
          and "app.js?v=" + QV in open(os.path.join(REPO, "index.html"), encoding="utf-8").read()
          and _re.search(r"jaksim301-v\d+-" + QV + "'", sw) is not None)
    check("SW: push 수신 → 알림 + 기록", "addEventListener('push'" in sw and "showNotification" in sw and "pushlog.json" in sw)
    check("함수: 크론 비밀값 없으면 401 · JWT 검사 끔 안내", "x-cron-secret" in fn and "status: 401" in fn and "--no-verify-jwt" in fn)
    check("함수: 구독 주소를 로그에 남기지 않음", "console.error('push error', d.kind" in fn and "d.endpoint" not in fn.split("console.error")[1][:80])
    check("개인정보처리방침: 국외 이전(푸시 서비스) 표", "국외" in priv and "푸시" in priv)

    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(viewport={"width": 360, "height": 780})
        pg = ctx.new_page()
        errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.route("**/dvguhjohruxjlynysams.supabase.co/**", lambda r: r.abort())

        print("[나무 : 데모방 · 역할 · 테마 모두]")
        for role in ["challenger", "sponsor"]:
            for theme in ["photo", "receipt"]:
                pg.goto(BASE + f"?room=demo301&role={role}&theme={theme}", wait_until="load")
                pg.wait_for_timeout(1300)
                gc = pg.query_selector(".grow-card")
                n_head = pg.evaluate("(document.querySelector('.grow-head .gn b')||{}).textContent || ''")
                n_leaf = pg.evaluate("document.querySelectorAll('.grow-svg .lf').length")
                check(f"{role}/{theme}: 30일 나무 카드 보임", gc is not None and gc.is_visible())
                check(f"{role}/{theme}: 머리 숫자 = 잎 수 ({n_leaf})", n_head.strip() == str(n_leaf), [n_head, n_leaf])
                check(f"{role}/{theme}: 가로 넘침 없음", overflow(pg) <= 0, overflow(pg))
        title = pg.evaluate("(document.querySelector('.grow-card .grow-head .gk')||{}).textContent || ''")
        check("부모 화면 제목은 'X의 30일 나무'", "의 30일 나무" in title, title)
        stage = pg.evaluate("(document.querySelector('.grow-head .gt')||{}).textContent || ''")
        check("단계 표시 (씨앗~완성)", any(s in stage for s in ["씨앗", "새싹", "어린 나무", "무성한 나무", "큰 나무", "완성"]), stage)

        pg.goto(BASE + "?room=demo301&role=challenger&theme=photo", wait_until="load")
        pg.wait_for_timeout(1300)
        t2 = pg.evaluate("(document.querySelector('.grow-card .grow-head .gk')||{}).textContent || ''")
        check("아이 화면 제목은 '내 30일 나무'", "내 30일 나무" in t2, t2)
        day = pg.evaluate("(document.querySelector('.grow-svg g.tl')||{dataset:{}}).dataset.day || ''")
        click(pg, ".grow-svg g.tl")
        pg.wait_for_timeout(500)
        h3 = pg.evaluate("(document.querySelector('#sheet .sheet-head h3')||{}).innerText || ''")
        check("잎을 누르면 그날 기록 시트", bool(day) and (day + "일차") in h3, [day, h3])
        click(pg, '#sheet [data-act="close"]')
        pg.wait_for_timeout(300)

        # 단계별 그림이 깨지지 않는지 (0·1·5·12·21·30장)
        for n in [0, 1, 5, 12, 21, 30]:
            r = pg.evaluate("""(n) => { var J = window.__jaksim; if (!J || !J.growCard) return null;
                var rs = {done: n, passDays: 27, wishes: Math.floor(n / 7), days: [], cfg: {goal: '책 읽기'}, start: '2026-12-01', end: '2026-12-30'};
                for (var i = 1; i <= 30; i++) rs.days.push({i: i, st: i <= n ? 'done' : 'todo', date: '2026-12-' + String(i).padStart(2, '0')});
                try { var h = J.growCard(rs); var d = document.createElement('div'); d.innerHTML = h;
                  return {leaf: d.querySelectorAll('.lf').length, svg: !!d.querySelector('svg.grow-svg'), nan: /NaN|undefined/.test(h)}; }
                catch (e) { return {err: String(e)}; } }""", n)
            check(f"나무 {n}장: 그림 생성 · NaN 없음", r and r.get("svg") and not r.get("nan") and not r.get("err"), r)

        print("[증인 화면 : 나무]")
        pg.goto(BASE + "?room=demo301&role=witness&theme=photo", wait_until="load")
        pg.wait_for_timeout(1300)
        if pg.evaluate("window.__jaksim && window.__jaksim.App && window.__jaksim.App.role") == "witness":
            check("증인 화면에도 나무", pg.query_selector(".grow-card") is not None)
        else:
            print("  · 데모방은 증인 역할로 열리지 않음 — 코드 경로만 확인")
            check("증인 화면 코드에 growCard", "growCard(rs)" in js.split("function witnessScreen")[1][:6000])

        print("[편지 200자 : 아이가 직접 만들 때]")
        make_room(pg, "challenger", SHORT)
        check("짧은 편지(" + str(len(SHORT)) + "자) → 만들기 막힘", pg.evaluate("new URLSearchParams(location.search).get('new')") == "1"
              or pg.query_selector("#letterFieldWrap.err") is not None)
        check("오류 문구 표시", pg.query_selector("#letterFieldWrap .err-msg") is not None)
        typed(pg, "#letterInput", REPEAT)
        cnt = pg.evaluate("(document.querySelector('#letterInputN, .lf-count')||{}).textContent || ''")
        check("같은 글자 반복은 글자 수로 안 쳐 줌", "200" in cnt and "260" not in cnt, cnt)
        pg.fill("#nameChallenger", "지우")
        pg.fill("#nameSponsor", "엄마")
        click(pg, 'button[data-act="create-nosig"]')
        pg.wait_for_timeout(600)
        check("반복 글자 편지 → 여전히 막힘", pg.query_selector("#letterFieldWrap.err") is not None)
        click(pg, '[data-act="letter-prompt"]')
        pg.wait_for_timeout(200)
        pv = pg.evaluate("document.getElementById('letterInput').value")
        check("질문 칩 → 첫 문장이 들어감", len(pv) > 3, pv)
        typed(pg, "#letterInput", FILLER_OK)
        pg.fill("#nameChallenger", "지우")
        pg.fill("#nameSponsor", "엄마")
        click(pg, 'button[data-act="create-nosig"]')
        pg.wait_for_timeout(1200)
        click(pg, 'button[data-act="enter-room"]')
        pg.wait_for_timeout(1200)
        room = pg.evaluate("new URLSearchParams(location.search).get('room')")
        lt = [o for o in ops_of(pg, room) if o.get("k") == "letter"]
        check("200자 넘는 편지 → 계약 만들어지고 편지 기록 1건 (아이)", bool(room) and len(lt) == 1 and lt[0].get("r") == "challenger", lt[:1])
        click(pg, '[data-act="tab"][data-tab="settle"]')
        pg.wait_for_timeout(500)
        sealed = pg.query_selector(".letter-card.sealed")
        check("정산 탭에 봉인된 편지 카드 (내용은 안 보임)", sealed is not None and FILLER_OK[:15] not in (sealed.inner_text() if sealed else ""))

        print("[편지 200자 : 부모가 만든 계약에 아이가 서명할 때]")
        room2 = make_room(pg, "sponsor")
        check("부모 계약 만들기 (오프라인)", bool(room2), room2)
        # 아이 휴대폰처럼 : 이 기기의 주인 역할을 아이로 바꾼다
        pg.evaluate("(r) => { var k = 'jaksim301:tk:' + r; var t = JSON.parse(localStorage.getItem(k) || '{}'); t.own = 'challenger'; localStorage.setItem(k, JSON.stringify(t)); }", room2)
        pg.goto(BASE + f"?room={room2}&role=challenger&theme=photo", wait_until="load")
        pg.wait_for_timeout(600)
        # v3.9a : 편지는 서명의 필수 단계가 아니다 — 서명 전 오늘 화면에 편지 숙제 카드가 없고, 선서는 3단계
        need = pg.query_selector(".letter-card.need")
        check("v3.9a 서명 전 아이 오늘 화면: 편지 숙제 카드 없음", need is None)
        pg.wait_for_timeout(1300)
        click(pg, '[data-act="sign-open"]')
        pg.wait_for_timeout(400)
        step = pg.evaluate("(document.querySelector('.pledge-step')||{}).textContent || ''")
        check("v3.9a 선서 단계가 3단계 (편지 없음)", "/ 3" in step, step)
        click(pg, '#sheet [data-act="pledge-next"]'); pg.wait_for_timeout(250)
        click(pg, '#sheet [data-act="pledge-agree"]'); pg.wait_for_timeout(250)
        click(pg, '#sheet [data-act="pledge-next"]'); pg.wait_for_timeout(350)
        check("v3.9a 3단계 = 서명 칸 (편지 칸 없음)", pg.query_selector("#sig2") is not None and pg.query_selector("#pledgeLetter") is None)
        click(pg, '#sheet [data-act="close"]'); pg.wait_for_timeout(300)
        # 쓰고 싶을 때 쓰는 편지도 200자 기준은 그대로 (정산 탭의 편지 카드에서)
        click(pg, '[data-act="tab"][data-tab="settle"]'); pg.wait_for_timeout(450)
        check("v3.9a 정산 탭 편지 카드는 '안 써도 돼요'", "안 써도 돼요" in pg.inner_text("#app"))
        click(pg, '[data-act="letter-open"]'); pg.wait_for_timeout(350)
        gate = pg.query_selector('[data-letter-gate="letterText"]')
        check("200자 전에는 버튼이 흐림", gate is not None and "dim" in (gate.get_attribute("class") or ""))
        typed(pg, "#letterText", SHORT)
        click(pg, '#sheet [data-act="letter-save"]'); pg.wait_for_timeout(350)
        check("짧은 편지 → 잠기지 않음", pg.query_selector("#letterText") is not None)
        typed(pg, "#letterText", FILLER_OK)
        gate = pg.query_selector('[data-letter-gate="letterText"]')
        check("200자 넘으면 버튼이 살아남", gate is not None and "dim" not in (gate.get_attribute("class") or ""))
        click(pg, '#sheet [data-act="letter-save"]'); pg.wait_for_timeout(500)
        lt2 = [o for o in ops_of(pg, room2) if o.get("k") == "letter"]
        check("편지 기록 1건 저장", len(lt2) == 1 and len(lt2[0].get("text", "")) >= 200, lt2[:1])
        click(pg, '#sheet [data-act="close"]'); pg.wait_for_timeout(300)

        print("[부모 화면 : 서버 없을 때]")
        pg.evaluate("(r) => { var k = 'jaksim301:tk:' + r; var t = JSON.parse(localStorage.getItem(k) || '{}'); t.own = 'sponsor'; localStorage.setItem(k, JSON.stringify(t)); }", room2)
        pg.goto(BASE + f"?room={room2}&role=sponsor&theme=photo", wait_until="load")
        pg.wait_for_timeout(1500)
        click(pg, '[data-act="remind"]'); pg.wait_for_timeout(700)
        box = pg.evaluate("(function(){var b=document.getElementById('spushBox'); return b ? {t: b.innerText.trim(), btn: !!b.querySelector('[data-act=\"spush-on\"]')} : null})()")
        check("알림 시트에 서버 알림 자리", box is not None)
        check("서버(VAPID) 없으면 '켜기' 버튼 안 보임", box is not None and not box["btn"], box)
        click(pg, '#sheet [data-act="close"]'); pg.wait_for_timeout(300)
        click(pg, '[data-act="tools"]'); pg.wait_for_timeout(400)
        check("부모 더보기: '가족 증인' · '복구 코드' 알약", pg.query_selector('.pill[data-act="witness-open"]') is not None and pg.query_selector('.pill[data-act="recovery-open"]') is not None)
        click(pg, '[data-act="recovery-open"]'); pg.wait_for_timeout(900)
        st = pg.evaluate("(document.getElementById('toast')||{}).innerText || ''")
        check("복구 코드: 서버 없으면 만들지 않고 안내", "복구 코드를 만들지 못했어요" in st and pg.query_selector("#sheet .code-box") is None, st[:160])
        click(pg, '#sheet [data-act="close"]'); pg.wait_for_timeout(300)
        click(pg, '[data-act="witness-open"]'); pg.wait_for_timeout(900)
        st = pg.evaluate("(document.getElementById('toast')||{}).innerText || ''")
        check("가족 증인: 서버 없으면 목록 대신 안내", "증인 목록을 불러오지 못했어요" in st, st[:160])
        click(pg, '#sheet [data-act="close"]'); pg.wait_for_timeout(300)
        check("부모 화면 가로 넘침 없음", overflow(pg) <= 0, overflow(pg))

        print("[홈 : 복구 코드로 열기]")
        pg.goto(BASE, wait_until="load")
        pg.wait_for_timeout(700)
        check("홈에 '복구 코드로 열기' 링크", pg.query_selector('[data-act="recover-open"]') is not None)
        click(pg, '[data-act="recover-open"]'); pg.wait_for_timeout(500)
        inp = pg.query_selector("#sheet input")
        check("복구 코드 입력 칸", inp is not None)
        if inp:
            inp.fill("room-abc")
            click(pg, '#sheet [data-act="recover-go"]'); pg.wait_for_timeout(500)
            check("잘못된 형식은 서버에 보내기 전에 막음", pg.evaluate("new URLSearchParams(location.search).get('room')") is None)

        check("페이지 오류 없음", not errs, errs[:3])
        b.close()
    srv.shutdown()
    print(f"\n 통과 {OK} · 실패 {BAD}")
    return 1 if BAD else 0


if __name__ == "__main__":
    raise SystemExit(main())
