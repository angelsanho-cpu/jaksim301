#!/usr/bin/env python3
"""작심삼공일 v3.6 기능 검사 — 대상 4개 · FAQ 접힘 · 보드 확대 · 보상 티켓 해금형

    LD_LIBRARY_PATH=/workspace/.libs/root/usr/lib/x86_64-linux-gnu python3 tests/v36/features.py

서버는 Supabase 응답을 끊고(오프라인), 계약 방은 localStorage 에 직접 만들어 확인한다.

- 추천 팩: 초등 / 청소년 / 대학생·취준 / 직장인·부모 4개 칩이 360px 에서 한 줄
- 직장인·부모 예시 3종(안부 인사 · 엄마 운동 → 자녀 용돈 · 미라클 모닝 → 전공 찬성)
- 자주 묻는 질문: 첫 화면 기본 접힘 → 누르면 8가지 펼쳐짐
- 포토 보드 · 도장 카드: 360·390px 에서 칸이 커지고 가로 넘침 0
- 비금전 계약(하루 0원): '✓ 오늘 인증 · 보상 +1칸' · '13 / 27 완성 (48%)' · 진행 바 ·
  탭 '받을 보상' · 해금 카드(티켓 이름 · N/목표일 · XX% · 🔓 보상 열림!)
- 금전 계약(하루 5,000원 이상)은 기존 표기 그대로 (회귀 없음)
- 스크린샷: /workspace/reports/jaksim-v36/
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
OUT = os.path.normpath(os.path.join(REPO, "..", "reports", "jaksim-v36"))
PORT = 8798
BASE = f"http://127.0.0.1:{PORT}/index.html"
OK = BAD = 0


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


def scroll_to(pg, sel):
    """스크린샷 전에 그 요소를 화면 가운데로 (없으면 그냥 넘어간다)"""
    pg.evaluate("(s) => { const e = document.querySelector(s); if (e) e.scrollIntoView({block: 'center'}); }", sel)
    pg.wait_for_timeout(250)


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


# 방 만들기 — 오늘이 n일차가 되도록 시작일을 뒤로 민다
MAKE_ROOM = """(o) => {
  const pad = (n) => String(n).padStart(2, '0');
  const key = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (o.day - 1));
  const cfg = { goal: o.goal, perDay: o.perDay, passDays: o.passDays, start: key(start),
    names: { challenger: o.cn, sponsor: o.sn }, v23: true, creator: 'sponsor',
    consent: { t: 1, by: 'sponsor' }, theme: o.theme };
  if (o.ticket) cfg.ticket = o.ticket;
  const ops = [{ id: 'cfg-' + o.id, k: 'config', t: 1, v: cfg }];
  for (let i = 0; i < o.checks; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    ops.push({ id: 'ck-' + o.id + i, k: 'check', t: 10 + i, date: key(d), memo: '', hasPhoto: false });
  }
  localStorage.setItem('jaksim301:ops:' + o.id, JSON.stringify(ops));
  localStorage.setItem('jaksim301:tk:' + o.id, JSON.stringify({ challenger: 'c'.repeat(24), sponsor: 's'.repeat(24), own: 'challenger' }));
  return o.id;
}"""


def main():
    os.makedirs(OUT, exist_ok=True)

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

    print("[정적]")
    mv = re.search(r"VERSION: '(\d+)\.(\d+)(?:\.(\d+))?'", jsrc)
    qv = re.search(r"app\.js\?v=(\d+)", html).group(1)
    check(f"앱 v3.6 · 자원 v{qv} · SW 캐시 v36-{qv}",
          mv and mv.group(1) == "3" and int(mv.group(2)) >= 6 and int(qv) >= 43
          and re.search(r"jaksim301-v3\d+-" + qv + "'", sw) is not None and f"style.css?v={qv}" in html
          and f"./app.js?v={qv}" in sw, (mv and mv.group(0), qv))
    check("추천 팩 4개 대상 (초등·청소년·대학생·취준·직장인·부모)",
          "var AGE_KEYS = ['elem', 'teen', 'univ', 'work']" in jsrc
          and "elem: '초등'" in jsrc and "teen: '청소년'" in jsrc
          and "univ: '대학생·취준'" in jsrc and "work: '직장인·부모'" in jsrc
          and "low: '초등 저학년'" not in jsrc)
    check("사용자 지정 예시 3종 (역방향 · 보상 티켓)",
          all(s in jsrc for s in ["부모님께 하루 1번 안부 인사 드리기", "엄마 매일 30분 운동", "한 달 미라클 모닝"])
          and "자녀가 용돈 보내드리기" in jsrc and "전공 도전 찬성" in jsrc)
    check("비금전 보상 티켓 로직 (0원 · 해금)",
          "function isTicket(rs)" in jsrc and "보상 +1칸" in jsrc and "완성 (" in jsrc
          and "🔓 보상 열림!" in jsrc and "받을 보상" in jsrc)
    check("FAQ 기본 접힘 구조", "class=\"faq-acc\"" in jsrc and "faq-list" in jsrc
          and "자주 묻는 질문" in jsrc)
    check("CSS: 보드 확대 · FAQ · 해금 카드", "v3.6" in css and ".board-card {" in css
          and ".uc-cells" in css and ".faq > details.faq-acc" in css)
    check("개인정보처리방침: 보상 티켓 이름 (돈 아님)", "보상 티켓 이름" in priv and re.search(r"개정 v3\.(?:[6-9]|1\d)", priv)

          and "카드·결제 정보는 받지 않습니다" in priv)
    check("alert/confirm/prompt 창 0", not re.search(r"(^|[^.\w])(confirm|alert|prompt)\(", jsrc),
          re.findall(r"(?:confirm|alert|prompt)\(", jsrc)[:3])

    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(viewport={"width": 390, "height": 844}, timezone_id="Asia/Seoul")   # 시드 날짜를 앱(한국 날짜)과 맞춘다
        pg = ctx.new_page()
        errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.route("**/dvguhjohruxjlynysams.supabase.co/**", lambda r: r.abort())

        print("[홈 : 자주 묻는 질문 기본 접힘]")
        pg.goto(BASE + "?tab=info", wait_until="load")  # v3.10.4 : FAQ 는 「후기·안내」 칸
        pg.wait_for_timeout(700)
        faq = js(pg, """() => { const acc = document.querySelector('.faq details.faq-acc');
            if (!acc) return null;
            const items = [...acc.querySelectorAll('.faq-list details')];
            const r = acc.getBoundingClientRect();
            return { open: acc.open, h: Math.round(r.height), n: items.length,
                     sumH: Math.round(acc.querySelector('summary').getBoundingClientRect().height),
                     txt: acc.querySelector('summary').textContent }; }""")
        check("FAQ 요약 바 (접힘 · 8가지 · 높이 120 미만)", faq and faq["open"] is False and faq["n"] == 8
              and faq["h"] < 120 and "자주 묻는 질문" in faq["txt"] and "8가지" in faq["txt"], faq)
        check("요약 바 높이 44px 이상 (52)", faq and faq["sumH"] >= 44 and faq["h"] < 120, faq)
        scroll_to(pg, ".faq details.faq-acc")
        pg.screenshot(path=os.path.join(OUT, "01-home-faq-closed-390.png"))
        click(pg, ".faq details.faq-acc > summary")
        pg.wait_for_timeout(400)
        opened = js(pg, """() => { const acc = document.querySelector('.faq details.faq-acc');
            const items = [...acc.querySelectorAll('.faq-list details')];
            return { open: acc.open, n: items.length,
                     h: Math.round(acc.getBoundingClientRect().height),
                     firstH: Math.round(items[0].getBoundingClientRect().height) }; }""")
        check("누르면 8가지가 펼쳐진다", opened and opened["open"] and opened["n"] == 8
              and opened["h"] > 400 and opened["firstH"] >= 40, opened)
        click(pg, ".faq details.faq-acc .faq-list details:first-of-type > summary")
        pg.wait_for_timeout(250)
        one = js(pg, """() => { const d = document.querySelector('.faq details.faq-acc .faq-list details');
            return { itself: d.open, head: d.querySelector('summary').textContent,
                     text: d.querySelector('p').textContent.slice(0, 30) }; }""")
        check("각 질문은 그대로 아코디언", one and one["itself"] and "돈은 앱이" in one["head"]
              and one["text"].startswith("아니요"), one)
        scroll_to(pg, ".faq details.faq-acc")
        pg.screenshot(path=os.path.join(OUT, "02-home-faq-open-390.png"))

        print("[추천 팩 : 4개 칩 한 줄 · 직장인·부모 예시]")
        pg.goto(BASE, wait_until="load")
        pg.wait_for_timeout(700)
        # v3.10.1 : 홈에는 초등·청소년만 — '어른 계약 보기 ›'를 눌러 4개를 펼친 뒤 검사
        if pg.query_selector('[data-act="pack-adult"]'):
            click(pg, '[data-act="pack-adult"]')
            pg.wait_for_timeout(300)
        rows = js(pg, """() => { const g = document.querySelectorAll('.pack-chips')[0];
            const bs = [...g.querySelectorAll('.chip')];
            return { labels: bs.map(x => x.innerText.trim()),
                     tops: bs.map(x => Math.round(x.getBoundingClientRect().top)),
                     h: bs.map(x => Math.round(x.getBoundingClientRect().height)),
                     w: Math.round(g.getBoundingClientRect().width),
                     docW: document.documentElement.scrollWidth, winW: innerWidth }; }""")
        check("칩 4개 = 초등 · 청소년 · 대학생·취준 · 직장인·부모",
              rows and rows["labels"] == ["초등", "청소년", "대학생·취준", "직장인·부모"], rows and rows["labels"])
        check("390px 에서 한 줄 (top 모두 같음)", rows and len(set(rows["tops"])) == 1, rows and rows["tops"])
        check("칩 44px · 가로 넘침 0", rows and all(h >= 44 for h in rows["h"])
              and rows["docW"] <= rows["winW"] + 1, rows)
        pg.set_viewport_size({"width": 360, "height": 800})
        pg.wait_for_timeout(300)
        rows360 = js(pg, """() => { const g = document.querySelectorAll('.pack-chips')[0];
            const bs = [...g.querySelectorAll('.chip')];
            return { tops: bs.map(x => Math.round(x.getBoundingClientRect().top)),
                     docW: document.documentElement.scrollWidth, winW: innerWidth }; }""")
        check("360px 에서도 한 줄", rows360 and len(set(rows360["tops"])) == 1
              and rows360["docW"] <= rows360["winW"] + 1, rows360)
        pg.set_viewport_size({"width": 390, "height": 844})
        pg.wait_for_timeout(250)

        click(pg, '.chip[data-act="pack-age"][data-age="work"]')
        pg.wait_for_timeout(500)
        work = js(pg, """() => {
            const cards = [...document.querySelectorAll('.pack-list .preset-card')].map(c => ({
              goal: c.getAttribute('data-goal'), tk: c.getAttribute('data-tk'),
              amt: c.getAttribute('data-amt'), cn: c.getAttribute('data-cn'), sn: c.getAttribute('data-sn'),
              txt: c.innerText.replace(/\\n/g, ' ') }));
            return { cards, head: document.querySelector('.section-h span').innerText,
                     docW: document.documentElement.scrollWidth, winW: innerWidth }; }""")
        goals = [c["goal"] for c in (work["cards"] or [])]
        check("직장인·부모 · 공부 팩에 '한 달 미라클 모닝' + 보상 티켓", work and "한 달 미라클 모닝" in goals
              and any(c["tk"] == "전공 도전 찬성권" and c["amt"] is None for c in work["cards"]), work and goals)
        check("보상 티켓 카드는 금액 대신 '보상 티켓' 표기",
              work and any("보상 티켓" in c["txt"] and "추천 하루" not in c["txt"] for c in work["cards"]), work and work["cards"])
        scroll_to(pg, ".pack-chips")
        pg.screenshot(path=os.path.join(OUT, "03-pack-work-390.png"))
        click(pg, '.chip[data-act="pack-cat"][data-cat="life"]')
        pg.wait_for_timeout(400)
        life = js(pg, """() => [...document.querySelectorAll('.pack-list .preset-card')].map(c => ({
              goal: c.getAttribute('data-goal'), cn: c.getAttribute('data-cn'), tk: c.getAttribute('data-tk') }))""")
        check("생활습관 팩에 '부모님께 하루 1번 안부'", any(c["goal"].startswith("부모님께 하루 1번 안부") for c in life), life)
        click(pg, '.chip[data-act="pack-cat"][data-cat="health"]')
        pg.wait_for_timeout(400)
        health = js(pg, """() => [...document.querySelectorAll('.pack-list .preset-card')].map(c => ({
              goal: c.getAttribute('data-goal'), cn: c.getAttribute('data-cn'), sn: c.getAttribute('data-sn'),
              amt: c.getAttribute('data-amt') }))""")
        rev = [c for c in health if c["goal"] == "엄마 매일 30분 운동"]
        check("역방향 계약 (엄마 운동 → 자녀 용돈)", rev and rev[0]["cn"] == "엄마" and rev[0]["sn"] == "자녀"
              and rev[0]["amt"] == "5000", rev)

        print("[계약 만들기 : 보상 티켓 · 역방향 이름]")
        click(pg, '.chip[data-act="pack-cat"][data-cat="study"]')
        pg.wait_for_timeout(400)
        click(pg, '.pack-list .preset-card[data-goal="한 달 미라클 모닝"]')
        pg.wait_for_timeout(1200)
        draft = js(pg, """() => { const t = document.getElementById('ticketInput');
            return { url: location.search, ticket: t ? t.value : null,
                     amount: document.getElementById('tpPerDay') ? document.getElementById('tpPerDay').innerText : '',
                     preview: (document.getElementById('tpTicket') || {}).innerText || '',
                     nameC: (document.getElementById('nameChallenger') || {}).value,
                     nameS: (document.getElementById('nameSponsor') || {}).value,
                     chips: [...document.querySelectorAll('.chips .chip[data-act=\\"example\\"]')].map(c => c.innerText.trim()),
                     hasAmountChips: !!document.querySelector('.chip[data-act=\\"amount\\"]') }; }""")
        check("보상 티켓 카드 → 만들기 (tk · 하루 0원)", draft and "tk=" in draft["url"] and draft["ticket"] == "전공 도전 찬성권"
              and draft["amount"] == "매일 +1칸" and not draft["hasAmountChips"], draft and draft["url"])
        check("미리보기에 보상 티켓 이름", draft and "전공 도전 찬성권" in draft["preview"], draft and draft["preview"])
        check("성인 계약 이름 (나 / 부모님)", draft and draft["nameC"] == "나" and draft["nameS"] == "부모님", draft)
        check("계약 만들기 예시에 사용자 지정 3종",
              # v3.7 : 입력칸에 이미 들어간 약속(미라클 모닝)은 칩에서 빠진다
              draft and all(any(k in c for c in draft["chips"]) for k in ["안부", "엄마 매일 30분 운동"]),
              draft and draft["chips"])
        pg.screenshot(path=os.path.join(OUT, "04-create-ticket-390.png"))
        pg.fill("#ticketInput", "오디션 지원권")
        pg.wait_for_timeout(300)
        pre = js(pg, "() => (document.getElementById('tpTicket') || {}).innerText || ''")
        check("티켓 이름을 고치면 미리보기도 바뀐다", "오디션 지원권" in pre, pre)
        click(pg, '.consent-row[data-act="consent-toggle"]')
        pg.wait_for_timeout(200)
        pg.fill("#nameChallenger", "지우")
        pg.fill("#nameSponsor", "엄마")
        click(pg, 'button[data-act="create-nosig"]')
        pg.wait_for_timeout(1500)
        click(pg, 'button[data-act="enter-room"]')
        pg.wait_for_timeout(1400)
        made = js(pg, """() => ({ url: location.search, tab: (document.querySelector('.tabbar') || {}).innerText || '',
             pot: (document.querySelector('.ticket-pot') || {}).innerText || '',
             title: (document.querySelector('.room-name b') || {}).innerText || '' })""")
        check("만든 계약이 비금전으로 열린다 (보상 티켓 카드 · 금액 탭 아님)",
              made and "보상 티켓" in made["pot"] and "오디션 지원권" in made["pot"]
              and "받을 돈" not in made["tab"] and "0 / 27" in made["pot"], made)

        print("[보상 티켓 : 오늘 화면 (13 / 27 완성 48%)]")
        room = js(pg, MAKE_ROOM, {"id": "troom13", "goal": "미라클 모닝", "perDay": 0, "passDays": 27,
                                  "day": 13, "checks": 13, "ticket": "오디션 지원권",
                                  "cn": "지우", "sn": "엄마", "theme": "photo"})
        pg.goto(BASE + f"?room={room}&role=challenger&theme=photo", wait_until="load")
        pg.wait_for_timeout(1400)
        td = js(pg, """() => { const f = document.querySelector('.done-foot .plus');
            const bar = document.querySelector('.unlock-bar');
            const b = document.querySelector('.done-badge');
            const txt = document.body.innerText;
            return { badge: b && b.innerText.trim(), plus: f && f.innerText.trim(),
                     bar: !!bar, pct: bar ? bar.getAttribute('aria-valuenow') : null,
                     tab: (document.querySelector('.tabbar') || {}).innerText || '',
                     hasMoney: /[+]?[\\d,]+원/.test(txt),
                     docW: document.documentElement.scrollWidth, winW: innerWidth }; }""")
        check("배지 · '보상 +1칸'", td and td["badge"] == "✓ 오늘 인증 · 보상 +1칸", td and td["badge"])
        check("'13 / 27 완성 (48%)'", td and td["plus"] == "13 / 27 완성 (48%)", td and td["plus"])
        check("얇은 진행 바 1줄 (aria 48)", td and td["bar"] and td["pct"] in ("48", 48), td and td["pct"])
        check("아래 탭 '받을 보상'", td and "받을 보상" in td["tab"] and "받을 돈" not in td["tab"], td and td["tab"])
        check("화면 어디에도 '…원' 금액 없음", td and not td["hasMoney"], td and td["hasMoney"])
        scroll_to(pg, ".done-foot")
        pg.screenshot(path=os.path.join(OUT, "05-ticket-today-done-390.png"))

        room2 = js(pg, MAKE_ROOM, {"id": "troom13b", "goal": "미라클 모닝", "perDay": 0, "passDays": 27,
                                   "day": 14, "checks": 13, "ticket": "오디션 지원권",
                                   "cn": "지우", "sn": "엄마", "theme": "photo"})
        pg.goto(BASE + f"?room={room2}&role=challenger&theme=photo", wait_until="load")
        pg.wait_for_timeout(1300)
        emp = js(pg, """() => ({ btn: (document.querySelector('.big-btn') || {}).innerText || '',
             sub: (document.querySelector('.tc-sub') || {}).innerText || '',
             plus: !!document.querySelector('.unlock-bar') })""")
        check("인증 전 화면도 금액 대신 '보상 +1칸'", emp and "보상 +1칸" in emp["btn"]
              and "미라클 모닝" not in emp["sub"] and "오디션 지원권" in emp["sub"], emp)
        scroll_to(pg, ".big-btn")
        pg.screenshot(path=os.path.join(OUT, "06-ticket-today-empty-390.png"))

        print("[보상 티켓 : 받을 보상 탭 (해금 카드)]")
        pg.goto(BASE + f"?room={room}&role=challenger&theme=photo&tab=settle", wait_until="load")
        pg.wait_for_timeout(1400)
        if not js(pg, "() => !!document.querySelector('.unlock-card')"):
            click(pg, '[data-act="tab"][data-tab="settle"]')
            pg.wait_for_timeout(600)
        uc = js(pg, """() => { const c = document.querySelector('.unlock-card');
            if (!c) return null;
            const cells = [...c.querySelectorAll('.uc-cells i')];
            return { name: (c.querySelector('.uc-name') || {}).innerText,
                     line: (c.querySelector('.uc-line') || {}).innerText.replace(/\\n/g, ' '),
                     status: (c.querySelector('.uc-status') || {}).innerText,
                     cells: cells.length, on: cells.filter(x => x.classList.contains('on')).length,
                     bar: c.querySelector('.uc-bar') ? c.querySelector('.uc-bar').getAttribute('aria-valuenow') : null,
                     tab: (document.querySelector('.tabbar') || {}).innerText || '',
                     hasMoney: /[+]?[\\d,]{3,}원/.test(c.innerText),
                     docW: document.documentElement.scrollWidth, winW: innerWidth }; }""")
        check("티켓 이름이 크게 (오디션 지원권)", uc and uc["name"] == "오디션 지원권", uc and uc["name"])
        check("도장 칸 27개 중 13칸 · '13 / 27' · 48%", uc and uc["cells"] == 27 and uc["on"] == 13
              and "13 / 27" in uc["line"] and "48%" in uc["line"], uc)
        check("아직 잠김 안내 (14칸 남음)", uc and "🔒" in uc["status"] and "14" in uc["status"], uc and uc["status"])
        check("해금 카드에 금액 없음 · 가로 넘침 0", uc and not uc["hasMoney"]
              and uc["docW"] <= uc["winW"] + 1, uc)
        scroll_to(pg, ".unlock-card")
        pg.screenshot(path=os.path.join(OUT, "07-ticket-settle-locked-390.png"))

        room3 = js(pg, MAKE_ROOM, {"id": "troomopen", "goal": "미라클 모닝", "perDay": 0, "passDays": 13,
                                   "day": 13, "checks": 13, "ticket": "전공 도전 찬성권",
                                   "cn": "나", "sn": "부모님", "theme": "photo"})
        pg.goto(BASE + f"?room={room3}&role=challenger&theme=photo&tab=settle", wait_until="load")
        pg.wait_for_timeout(1400)
        if not js(pg, "() => !!document.querySelector('.unlock-card')"):
            click(pg, '[data-act="tab"][data-tab="settle"]')
            pg.wait_for_timeout(600)
        op = js(pg, """() => { const c = document.querySelector('.unlock-card');
            return { open: c.classList.contains('open'),
                     status: (c.querySelector('.uc-status') || {}).innerText,
                     line: (c.querySelector('.uc-line') || {}).innerText.replace(/\\n/g, ' ') }; }""")
        check("목표를 채우면 '🔓 보상 열림!'", op and "🔓 보상 열림!" in op["status"] and "13 / 13" in op["line"], op)
        scroll_to(pg, ".unlock-card")
        pg.screenshot(path=os.path.join(OUT, "08-ticket-settle-open-390.png"))

        print("[포토 보드 · 도장 카드 : 360·390 확대 · 넘침 0]")
        for w, theme, tag, extra in [(390, "photo", "밤", ""),
                                     (360, "photo", "밤", ""),
                                     (390, "photo", "낮", ""),
                                     (390, "receipt", "영수증", "")]:
            pg.set_viewport_size({"width": w, "height": 844})
            if tag == "낮":
                pg.goto(BASE, wait_until="load")
                pg.evaluate("() => { localStorage.setItem('jaksim301:day','1'); localStorage.setItem('jaksim301:unlock:day','1'); }")
            pg.goto(BASE + f"?room=demo301&role=challenger&theme={theme}", wait_until="load")
            pg.wait_for_timeout(1300)
            m = js(pg, """() => { const c = document.querySelector('.mosaic');
                const cell = c && c.querySelector('.mcell');
                const board = document.querySelector('.board-card') || document.querySelector('.today-rcpt');
                const r = cell && cell.getBoundingClientRect();
                const br = board && board.getBoundingClientRect();
                const num = cell && cell.querySelector('.num');
                return { cell: r ? +r.width.toFixed(1) : null, gap: c ? getComputedStyle(c).gap : null,
                         boardW: br ? +br.width.toFixed(1) : null, docW: document.documentElement.scrollWidth,
                         winW: innerWidth, numPx: num ? getComputedStyle(num).fontSize : null }; }""")
            need = 69 if w == 390 else 63
            check(f"{w}px {tag}: 칸 {m and m['cell']}px ≥ {need} · gap {m and m['gap']}",
                  m and m["cell"] and m["cell"] >= need and m["gap"] == "4px", m)
            check(f"{w}px {tag}: 보드 폭 {m and m['boardW']} ≈ 화면 폭 · 가로 넘침 0",
                  m and m["boardW"] and m["boardW"] >= w - 2 and m["docW"] <= m["winW"] + 1, m)
            check(f"{w}px {tag}: 날짜 숫자 14px 이상", m and m["numPx"] and float(m["numPx"].replace("px", "")) >= 14, m and m["numPx"])
            scroll_to(pg, ".mosaic")
            if tag == "밤" and w == 390:
                pg.screenshot(path=os.path.join(OUT, "09-board-dark-390.png"))
            if tag == "밤" and w == 360:
                pg.screenshot(path=os.path.join(OUT, "10-board-dark-360.png"))
            if tag == "낮":
                pg.screenshot(path=os.path.join(OUT, "11-board-day-390.png"))
                pg.evaluate("() => localStorage.setItem('jaksim301:day','0')")
            if tag == "영수증":
                pg.screenshot(path=os.path.join(OUT, "12-board-receipt-390.png"))
        pg.set_viewport_size({"width": 390, "height": 844})

        print("[금전 계약 회귀 없음 (데모 · 5,000원)]")
        pg.goto(BASE + "?room=demo301&role=challenger&theme=photo", wait_until="load")
        pg.wait_for_timeout(1200)
        money = js(pg, """() => ({ tab: (document.querySelector('.tabbar') || {}).innerText || '',
            pot: (document.querySelector('.pot-label') || {}).innerText || '',
            badge: (document.querySelector('.done-badge') || {}).innerText || '',
            plus: (document.querySelector('.done-foot .plus') || {}).innerText || '',
            unit: (document.querySelector('.pot-amount') || {}).innerText || '' })""")
        check("데모(금전): 탭 '받을 돈' · 저금통 금액 그대로", "받을 돈" in money["tab"]
              and "30일 저금통" in money["pot"] and "원" in money["unit"], money)
        scroll_to(pg, ".done-foot")
        pg.screenshot(path=os.path.join(OUT, "13-money-today-390.png"))
        click(pg, '[data-act="tab"][data-tab="settle"]')
        pg.wait_for_timeout(600)
        st = js(pg, """() => ({ top: (document.querySelector('.set-amount') || {}).innerText || '',
             split: !!document.querySelector('.split-card'), unlock: !!document.querySelector('.unlock-card') })""")
        check("데모(금전): 정산 금액 카드 유지 · 해금 카드 없음", "원" in st["top"] and not st["unlock"], st)
        scroll_to(pg, ".set-amount")
        pg.screenshot(path=os.path.join(OUT, "14-money-settle-390.png"))

        print("[보상 티켓 : 영수증 스킨]")
        pg.goto(BASE + f"?room={room}&role=challenger&theme=receipt", wait_until="load")
        pg.wait_for_timeout(1400)
        rc = js(pg, """() => { const t = document.body.innerText;
            const tot = document.querySelector('.rc-total');
            return { badge: (document.querySelector('.done-badge') || {}).innerText || '',
                     total: tot ? tot.innerText.replace(/\\n/g, ' ') : '',
                     hasMoney: /[\\d,]{3,}원/.test(t),
                     docW: document.documentElement.scrollWidth, winW: innerWidth }; }""")
        check("영수증: 배지 '보상 +1칸' · 합계는 %", rc and rc["badge"] == "✓ 오늘 인증 · 보상 +1칸"
              and "48%" in rc["total"], rc)
        check("영수증: 금액 표기 없음 · 가로 넘침 0", rc and not rc["hasMoney"]
              and rc["docW"] <= rc["winW"] + 1, rc)
        scroll_to(pg, ".mosaic")
        pg.screenshot(path=os.path.join(OUT, "15-ticket-receipt-today-390.png"))

        print("[대비 · 44px — 새 요소 (세 스킨)]")
        cases = [(f"?room={room}&role=challenger&theme=photo&tab=settle", (11, 14, 20), "밤", False),
                 (f"?room={room}&role=challenger&theme=receipt&tab=settle", (251, 248, 240), "영수증", False),
                 (f"?room={room}&role=challenger&theme=photo&tab=settle", (255, 255, 255), "낮", True)]
        for url, bg, tag, day in cases:
            pg.goto(BASE, wait_until="load")
            pg.evaluate("(d) => { localStorage.setItem('jaksim301:day', d ? '1' : '0');"
                        " localStorage.setItem('jaksim301:unlock:day','1'); }", day)
            pg.goto(BASE + url, wait_until="load")
            pg.wait_for_timeout(1300)
            if not js(pg, "() => !!document.querySelector('.unlock-card')"):
                click(pg, '[data-act="tab"][data-tab="settle"]')
                pg.wait_for_timeout(600)
            res = js(pg, """() => { const g = (s) => { const e = document.querySelector(s); if (!e) return null;
                  const c = getComputedStyle(e); return { color: c.color, size: Math.round(e.getBoundingClientRect().height) }; };
                return { name: g('.uc-name'), line: g('.uc-line b'), status: g('.uc-status'), note: g('.uc-note'),
                         tab: document.querySelector('.tabbar button.on') ? { color: getComputedStyle(document.querySelector('.tabbar button.on')).color, size: 44 } : null }; }""")
            for key in ("name", "line", "status", "note"):
                el = res.get(key)
                col = parse_rgb(el["color"]) if el else None
                ratio = contrast(col, bg) if col else 0
                check(f"{tag}: {key} 대비 4.5:1", ratio >= 4.5, f"{ratio:.2f} vs {bg} · {res.get(key)}")
            mode = js(pg, "() => document.documentElement.getAttribute('data-day')")
            check(f"{tag}: 실제 스킨 확인 (data-day={mode})", (mode == "1") == day, mode)
        pg.evaluate("() => localStorage.setItem('jaksim301:day','0')")

        print("[접근성 · 글자 크기 아주 크게에서도 넘침 0]")
        pg.goto(BASE + f"?room={room}&role=challenger&theme=photo", wait_until="load")
        pg.wait_for_timeout(1200)
        big = js(pg, """() => { document.documentElement.setAttribute('data-fs', 'xlarge');
            const out = { docW: document.documentElement.scrollWidth, winW: innerWidth,
                          plus: (document.querySelector('.done-foot .plus') || {}).innerText || '' };
            return out; }""")
        check("아주 크게: 가로 넘침 0 · 완성 줄 유지", big and big["docW"] <= big["winW"] + 1
              and "완성" in big["plus"], big)

        check("페이지 오류 없음", not errs, errs[:3])
        b.close()
    srv.shutdown()
    print(f"\n 통과 {OK} · 실패 {BAD}")
    print(" 스크린샷:", OUT)
    return 1 if BAD else 0


if __name__ == "__main__":
    raise SystemExit(main())
