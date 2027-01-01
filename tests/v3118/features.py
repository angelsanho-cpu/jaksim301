#!/usr/bin/env python3
"""작심삼공일 v3.11.8 검사 — 2차 수정 6건 (키뚜기 v2 평가 후속)

  python3 tests/v3118/features.py

① 겨울방학 배너에 상태 줄 「지금 바로 체험 가능 · 무료」 — D-n·오픈일 모두 · cb2-t 문구·D-day 계산은 그대로 · 390 넘침 0
② 버전 표기 정합 — 앱 v3.11.8 / 방침·약관 개정 v3.11.6 구분 표기(privacy·terms 머리 + .ver-note) · POLICY_REV 일치
③ 약속 입력 20자 안내 — .goal-hint · aria-describedby=goalHint · 폼 길이 ≤3,300px
④ 하위 페이지 발견성 — 첫 화면 푸터에 minggi-test/?ref=home · chores/?ref=home · 기존 ?ref=cert·settle·유입 배너 유지 · 첫 화면 ≤2,290px
⑤ 안드로이드 알림 FAQ(9가지) + index.html FAQPage JSON-LD 같은 항목
⑥ 접근성 — 보이는 버튼·링크 접근성 이름 빈 것 0 (홈·만들기·데모 아이/부모·낮/밤) · 낮 테마 대비 4.5:1 이상 · 서명 캔버스 이름
⑦ 버전 짝(3.11.8 · ?v=84 · sw 캐시 jaksim301-v3118-84)
"""
import functools
import http.server
import os
import re
import socketserver
import sys
import threading

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from version_pair import version_checks  # noqa: E402

OUT = os.path.normpath(os.path.join(REPO, "..", "reports", "jaksim-v3118"))
os.makedirs(OUT, exist_ok=True)
PORT = int(os.environ.get("PORT", 8858))
BASE = "http://127.0.0.1:%d/index.html" % PORT
OK = BAD = 0
ANDROID_Q = "안드로이드에서도 알림이 오나요?"


def check(name, cond, detail=""):
    global OK, BAD
    OK += bool(cond)
    BAD += not cond
    print(("  ✓ " if cond else "  ✗ ") + name + ("" if cond or not detail else " — " + str(detail)[:260]), flush=True)


def read(name):
    return open(os.path.join(REPO, name), encoding="utf-8").read()


def static_checks():
    js, idx, sw, css, readme = read("app.js"), read("index.html"), read("sw.js"), read("style.css"), read("README.md")
    priv, terms = read("privacy.html"), read("terms.html")
    print("[정적 · 버전]")
    cur, n = version_checks(check, "3.11.8", 84, 84)
    check("README 에 v3.11.8 절", "## v3.11.8 —" in readme)
    check("docs/V3118_CHANGES.md 있음", os.path.getsize(os.path.join(REPO, "docs", "V3118_CHANGES.md")) > 500)

    print("[정적 · ① 배너 상태 줄]")
    check("cb2-d 「지금 바로 체험 가능 · 무료」", '<span class="cb2-d">지금 바로 체험 가능 · 무료</span>' in js)
    check("cb2-t 문구·D-day 계산은 그대로", "'새해 30일 약속 · 1/3 정식 오픈 예정' : '새해 30일 약속 · 30일 함께'" in js
          and "var days = Math.ceil((openAt - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);" in js)
    check("CSS .challenge-bar .cb2-d 존재", ".challenge-bar .cb2-d {" in css and "var(--ink-2)" in css[css.index(".challenge-bar .cb2-d {"):css.index(".challenge-bar .cb2-d {") + 160])

    print("[정적 · ② 버전 표기 정합]")
    check("V30.POLICY_REV = 'v3.11.6'", "POLICY_REV: 'v3.11.6'" in js)
    check("privacy : 개정 v3.11.6 + 현재 앱 버전 v3.11.8 + 안내 한 줄",
          "시행일 2027년 1월 1일 · 개정 v3.11.6 · 작심삼공일(30일 보상 계약서) · 현재 앱 버전 v%s" % cur in priv
          and 'class="ver-note"' in priv and "마지막으로 바뀐 번호" in priv)
    check("terms : 개정 v3.11.6 + 현재 앱 버전 v3.11.8 + 안내 한 줄",
          "시행일 2027년 1월 1일 · 개정 v3.11.6 · 작심삼공일(30일 보상 계약서) · 현재 앱 버전 v%s" % cur in terms
          and 'class="ver-note"' in terms and "마지막으로 바뀐 번호" in terms)
    check("방침·약관 개정 번호와 POLICY_REV 일치", ("개정 v%s" % re.search(r"POLICY_REV: 'v([\d.]+)'", js).group(1)) in priv
          and ("개정 v%s" % re.search(r"POLICY_REV: 'v([\d.]+)'", js).group(1)) in terms)
    check("이번 릴리스는 방침·약관 내용 변경 없음(개정 이력 최신 v3.11.6)", "v3.11.6 (2027-01-01) · 문구 정비" in priv
          and "v3.11.7" not in priv and "v3.11.8 (20" not in priv)

    print("[정적 · ③ 약속 20자 안내]")
    check("goalInput 아래 goalHint + aria-describedby", 'id="goalInput" maxlength="20"' in js and 'id="goalHint"' in js
          and "짧게 쓰면 카드에 크게 보여요 (20자까지)" in js
          and "aria-describedby=\"goalHint' + (App.formErr && App.formErr.goal ? ' errGoal' : '') + '\"" in js)
    check("CSS .goal-hint", ".goal-hint {" in css and "color: var(--ink-2)" in css[css.index(".goal-hint {"):css.index(".goal-hint {") + 140])

    print("[정적 · ④ 하위 페이지 링크]")
    check("푸터에 minggi-test/?ref=home · chores/?ref=home", 'href="minggi-test/?ref=home"' in js and 'href="chores/?ref=home"' in js
          and 'class="flink foot-eco"' in js and "밍기적 다이어트 루틴 점검" in js and "집안일 맞춤도" in js)
    check("기존 ECO ?ref=cert·settle 링크 그대로", "test: { href: 'minggi-test/?ref=cert'" in js and "chores: { href: 'chores/?ref=settle'" in js)
    check("기존 ?ref= 유입 배너(REF_COPY) 그대로", "function refBanner()" in js and "REF_COPY" in js and "pharmacy:" in js)

    print("[정적 · ⑤ 안드로이드 알림 FAQ]")
    check("app FAQ : 안드로이드 질문 + 지원 기기 하루 한 번 백그라운드 + 캘린더 알림",
          ANDROID_Q in js and "하루 한 번 백그라운드로 확인해 알려 주고" in js and "지원 기기에서는" in js
          and "‘캘린더에 알림 넣기’가 가장 확실해요" in js and "홈 화면에 추가한 앱(크롬·삼성 인터넷 등)" in js)
    check("FAQ 9가지 표기", '<span class="faq-n">9가지</span>' in js)
    im = re.search(r'<script type="application/ld\+json">\s*\{\s*"@context": "https://schema\.org",\s*"@type": "FAQPage",(.*?)\}\s*</script>', idx, re.S)
    ld = im.group(1) if im else ""
    check("index.html FAQPage JSON-LD : 안드로이드 질문·답", ANDROID_Q in ld
          and "하루 한 번 백그라운드로 확인해 알려 주고" in ld and "지원 기기에서는" in ld
          and "캘린더에 알림 넣기가 가장 확실합니다" in ld and "홈 화면에 추가한 앱(크롬·삼성 인터넷 등)" in ld)
    check("JSON-LD FAQ 항목 수 9 · 아이폰 항목 유지", ld.count('"@type":"Question"') == 9 and "아이폰에서도 알림이 오나요?" in ld)

    print("[정적 · ⑥ 접근성]")
    check("서명 캔버스 #sig·#sig2 접근성 이름", js.count('<canvas id="sig" role="img" aria-label="서명란 — 손가락으로 서명해 주세요">') == 1
          and js.count('<canvas id="sig2" role="img" aria-label="서명란 — 손가락으로 서명해 주세요">') == 2)
    check("낮 테마 대비 보정 : hb-today #9E2A21 · skipbtn em .9 · ended .9 · wl-row.off .8",
          'html[data-theme="receipt"] .hero-board .hb-today { color: #9E2A21; }' in css
          and ".tc-row .skipbtn em { font-style: normal; font-size: var(--fs-xs); opacity: .9;" in css
          and ".mine-item.ended { opacity: 0.9; }" in css and ".wl-row.off { opacity: 0.8; }" in css)


AUDIT_JS = r"""
() => {
  function accName(el) {
    const al = el.getAttribute('aria-label'); if (al && al.trim()) return al.trim();
    const lb = el.getAttribute('aria-labelledby'); if (lb) {
      const t = lb.split(/\s+/).map(id => { const e = document.getElementById(id); return e ? (e.textContent || '') : ''; }).join(' ').trim();
      if (t) return t;
    }
    const txt = (el.textContent || '').replace(/\s+/g, ' ').trim(); if (txt) return txt;
    const ti = el.getAttribute('title'); if (ti && ti.trim()) return ti;
    return '';
  }
  function vis(el) {
    const r = el.getBoundingClientRect(); const cs = getComputedStyle(el);
    if (r.width <= 0 || r.height <= 0) return false;
    if (cs.visibility === 'hidden' || cs.display === 'none') return false;
    let e = el; while (e) { if (e.hidden) return false; e = e.parentElement; }
    return true;
  }
  const unnamed = [];
  document.querySelectorAll('button, a[href], [role=button], [role=tab], [role=checkbox]').forEach(el => {
    if (!vis(el)) return;
    if (!accName(el)) unnamed.push((el.className || el.tagName) + ' act=' + (el.getAttribute('data-act') || '') + ' ' + el.outerHTML.replace(/\s+/g, ' ').slice(0, 90));
  });
  const canvasNoName = [...document.querySelectorAll('canvas')].filter(c => vis(c) && !accName(c)).length;
  return { unnamed, canvasNoName, overflow: document.documentElement.scrollWidth - innerWidth };
}
"""

CONTRAST_JS = r"""
(sel) => {
  function parse(c) { const m = String(c).match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(',').map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; }
  function lum(c) { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); }
  function bgOf(el) {
    let layers = [];
    for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c && c.a > 0) { layers.push(c); if (c.a >= 0.999) break; } }
    const hb = parse(getComputedStyle(document.documentElement).backgroundColor);
    let out = (hb && hb.a > 0.9) ? hb : { r: 7, g: 8, b: 11, a: 1 };
    for (let i = layers.length - 1; i >= 0; i--) { const c = layers[i]; out = { r: c.r * c.a + out.r * (1 - c.a), g: c.g * c.a + out.g * (1 - c.a), b: c.b * c.a + out.b * (1 - c.a), a: 1 }; }
    return out;
  }
  function opOf(el) { let o = 1; for (let e = el; e; e = e.parentElement) o *= parseFloat(getComputedStyle(e).opacity); return o; }
  const el = document.querySelector(sel); if (!el) return null;
  const cs = getComputedStyle(el); const fg = parse(cs.color); const bg = bgOf(el); const op = opOf(el);
  const f = { r: fg.r * op + bg.r * (1 - op), g: fg.g * op + bg.g * (1 - op), b: fg.b * op + bg.b * (1 - op) };
  const L1 = lum(f), L2 = lum(bg);
  return { ratio: Math.round(((Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05)) * 100) / 100, op: Math.round(op * 100) / 100, fs: parseFloat(cs.fontSize),
    text: (el.textContent || '').trim().slice(0, 20) };
}
"""


def browser_checks():
    from playwright.sync_api import sync_playwright

    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

    socketserver.TCPServer.allow_reuse_address = True
    srv = socketserver.TCPServer(("127.0.0.1", PORT), functools.partial(Quiet, directory=REPO))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    try:
        with sync_playwright() as p:
            b = p.chromium.launch()

            def page(q, w=390, h=844, fixed=None):
                c = b.new_context(viewport={"width": w, "height": h}, locale="ko-KR", timezone_id="Asia/Seoul",
                                  is_mobile=True, has_touch=True)
                for pat in ("**/*supabase*/**", "**/fonts.g*/**", "**/cdn.jsdelivr.net/**"):
                    c.route(pat, lambda r: r.abort())
                pg = c.new_page()
                pg.errs = []
                pg.on("pageerror", lambda e: pg.errs.append(str(e)))
                if fixed:
                    pg.clock.set_fixed_time(fixed)
                pg.goto(BASE + q, wait_until="load")
                pg.wait_for_timeout(900)
                return c, pg

            def audit(pg, label, shot=None):
                r = pg.evaluate(AUDIT_JS)
                check("%s : 넘침 0 · JS 오류 0" % label, r["overflow"] <= 0 and not pg.errs, (r["overflow"], pg.errs[:2]))
                check("%s : 접근성 이름 빈 버튼·링크 0 · 캔버스 이름 있음" % label, not r["unnamed"] and r["canvasNoName"] == 0,
                      (r["unnamed"][:4], r["canvasNoName"]))
                if shot:
                    pg.screenshot(path=os.path.join(OUT, shot))

            # ---------- ① 배너 상태 줄 ----------
            print("[① 겨울방학 배너 — 지금 바로 체험 가능]")
            c, pg = page("?tab=make", fixed="2027-01-02T08:30:00+09:00")
            bn = pg.evaluate("""() => { const b = document.querySelector('.challenge-bar'); if (!b) return null;
              const t = s => (b.querySelector(s) || {}).textContent || '';
              return { k: t('.cb2-k'), t: t('.cb2-t'), d: t('.cb2-d'), h: Math.round(b.getBoundingClientRect().height),
                vis: !!b && b.getBoundingClientRect().height > 0 }; }""")
            check("D-1 · 상태 줄 「지금 바로 체험 가능 · 무료」 보임", bn and bn["vis"] and bn["d"] == "지금 바로 체험 가능 · 무료", bn)
            check("cb2-k 「겨울방학 공식 챌린지 · D-1」 · cb2-t 「새해 30일 약속 · 1/3 정식 오픈 예정」 그대로",
                  bn and bn["k"] == "겨울방학 공식 챌린지 · D-1" and bn["t"] == "새해 30일 약속 · 1/3 정식 오픈 예정", bn)
            check("배너 높이 92px 이하 (상태 줄 포함해도 첫 화면 예산 안)", bn and bn["h"] <= 92, bn and bn["h"])
            audit(pg, "홈(약속 만들기) 390", "01-home-390-banner.png")
            c.close()
            c, pg = page("?tab=make", fixed="2027-01-04T08:30:00+09:00")
            bn2 = pg.evaluate("""() => { const b = document.querySelector('.challenge-bar');
              return b ? { k: b.querySelector('.cb2-k').textContent, t: b.querySelector('.cb2-t').textContent, d: b.querySelector('.cb2-d').textContent } : null; }""")
            check("오픈일(1/4) : 「오픈했어요」·「30일 함께」 + 상태 줄 유지", bn2 and "오픈했어요" in bn2["k"] and bn2["t"] == "새해 30일 약속 · 30일 함께" and bn2["d"] == "지금 바로 체험 가능 · 무료", bn2)
            c.close()

            # ---------- ③ 약속 20자 안내 ----------
            print("[③ 약속 입력 20자 안내]")
            c, pg = page("?new=1&theme=photo")
            g = pg.evaluate("""() => { const i = document.getElementById('goalInput'), h = document.getElementById('goalHint'),
                a = document.querySelector('.app.create');
              return { max: i && i.getAttribute('maxlength'), desc: i && i.getAttribute('aria-describedby'),
                hint: h ? h.textContent : '', hintFs: h ? parseFloat(getComputedStyle(h).fontSize) : 0,
                total: a ? a.scrollHeight : 0, doc: document.documentElement.scrollHeight }; }""")
            check("goalInput maxlength=20 유지 · 안내 「짧게 쓰면 카드에 크게 보여요 (20자까지)」",
                  g["max"] == "20" and "짧게 쓰면 카드에 크게 보여요" in g["hint"] and g["hintFs"] >= 14, g)
            check("aria-describedby 가 goalHint 를 가리킨다", g["desc"] and "goalHint" in g["desc"] and "errGoal" not in g["desc"], g["desc"])
            check("폼 길이 ≤ 3,300px", g["total"] <= 3300, g["total"])
            audit(pg, "새 계약서 390", "02-create-390-goal-hint.png")
            c.close()

            # ---------- ④ 푸터 하위 페이지 링크 ----------
            print("[④ 첫 화면 푸터 — 하위 페이지 링크]")
            c, pg = page("?tab=make", fixed="2027-01-02T08:30:00+09:00")
            ft = pg.evaluate("""() => { const l = document.querySelector('.app > p.fineprint');
              const links = [...l.querySelectorAll('a')].map(a => ({ href: a.getAttribute('href'), t: a.textContent.trim(), vis: a.getBoundingClientRect().height > 0 }));
              return { h: document.documentElement.scrollHeight, links, txt: l.textContent }; }""")
            hrefs = {x["href"]: x for x in ft["links"]}
            check("푸터 링크 : minggi-test/?ref=home · chores/?ref=home (보임)", "minggi-test/?ref=home" in hrefs and "chores/?ref=home" in hrefs
                  and hrefs["minggi-test/?ref=home"]["vis"] and hrefs["chores/?ref=home"]["vis"], ft["links"])
            check("첫 화면 길이 ≤ 2,290px", ft["h"] <= 2290, ft["h"])
            check("푸터에 앱 버전 v3.11.8 표기", "작심삼공일 v3.11.8" in ft["txt"], ft["txt"][:80])
            pg.screenshot(path=os.path.join(OUT, "03-home-footer-390.png"), full_page=True)
            pg.click('a.foot-eco[href="minggi-test/?ref=home"]')
            pg.wait_for_url("**/minggi-test/**", timeout=8000)
            pg.wait_for_timeout(400)
            check("밍기적 테스트 링크 → /minggi-test/?ref=home 도착", "/minggi-test/" in pg.url and "ref=home" in pg.url, pg.url)
            c.close()
            c, pg = page("?tab=make", fixed="2027-01-02T08:30:00+09:00")
            pg.click('a.foot-eco[href="chores/?ref=home"]')
            pg.wait_for_url("**/chores/**", timeout=8000)
            pg.wait_for_timeout(400)
            check("집안일 맞춤도 링크 → /chores/?ref=home 도착", "/chores/" in pg.url and "ref=home" in pg.url, pg.url)
            c.close()
            c, pg = page("?ref=pharmacy")
            rb = pg.evaluate("""() => { const b = document.querySelector('.ref-banner'); const f = document.querySelector('.app > p.fineprint');
              return { txt: b ? b.textContent : '', foot: f ? !!f.querySelector('a.foot-eco[href="minggi-test/?ref=home"]') : false, h: document.documentElement.scrollHeight }; }""")
            check("?ref=pharmacy 유입 배너 유지 + 푸터 링크 유지", "약국에서 받은 링크예요" in rb["txt"] and rb["foot"], rb)
            c.close()

            # ---------- ⑤ 안드로이드 FAQ (화면) ----------
            print("[⑤ 안드로이드 알림 FAQ — 화면]")
            c, pg = page("?tab=info", fixed="2027-01-02T08:30:00+09:00")
            pg.click(".faq details.faq-acc > summary")
            pg.wait_for_timeout(350)
            fq = pg.evaluate("""() => { const acc = document.querySelector('.faq details.faq-acc');
              const items = [...acc.querySelectorAll('.faq-list details')].map(d => ({ q: d.querySelector('summary').textContent.replace(/[+−]/g, '').trim(), a: (d.querySelector('p') || {}).textContent || '' }));
              const it = items.find(x => x.q.indexOf('안드로이드에서도 알림이 오나요?') >= 0);
              return { n: items.length, sum: acc.querySelector('summary').textContent, it }; }""")
            check("FAQ 9가지 · 요약 바 「9가지」", fq["n"] == 9 and "9가지" in fq["sum"], (fq["n"], fq["sum"]))
            check("안드로이드 질문·답 : 홈 화면 앱 + 지원 기기 하루 한 번 백그라운드 + 캘린더 알림",
                  fq["it"] and "홈 화면에 추가한 앱(크롬·삼성 인터넷 등)" in fq["it"]["a"] and "지원 기기에서는 하루 한 번 백그라운드로 확인해 알려 주고" in fq["it"]["a"]
                  and "‘캘린더에 알림 넣기’가 가장 확실해요" in fq["it"]["a"], fq["it"])
            pg.locator(".faq details.faq-acc .faq-list details", has_text="안드로이드에서도").locator("summary").first.click()
            pg.wait_for_timeout(300)
            pg.locator(".faq details.faq-acc .faq-list details", has_text="안드로이드에서도").scroll_into_view_if_needed()
            pg.wait_for_timeout(200)
            pg.screenshot(path=os.path.join(OUT, "04-faq-android-390.png"))
            c.close()

            # ---------- ⑥ 접근성 감사 ----------
            print("[⑥ 접근성 — 접근성 이름 · 대비]")
            for label, q in (("홈·후기안내 390", "?tab=info"), ("새 계약서 390", "?new=1&theme=photo"),
                             ("데모 아이(체크) 390", "?room=demo301&role=challenger&theme=photo"),
                             ("데모 부모(체크) 390", "?room=demo301&role=sponsor&theme=photo"),
                             ("데모 아이(영수증) 390", "?room=demo301&role=challenger&theme=receipt")):
                c, pg = page(q, fixed="2027-01-02T08:30:00+09:00")
                audit(pg, label)
                c.close()
            c, pg = page("?tab=make&theme=receipt", fixed="2027-01-02T08:30:00+09:00")
            hb = pg.evaluate(CONTRAST_JS, ".hero-board .hb-today")
            check("낮 테마 예시 보드 오늘 숫자 대비 ≥ 4.5", hb and hb["ratio"] >= 4.5, hb)
            c.close()
            c, pg = page("?room=demo301&role=challenger&theme=receipt", fixed="2027-01-02T08:30:00+09:00")
            sk = pg.evaluate(CONTRAST_JS, ".tc-row .skipbtn em")
            check("낮 테마 「오늘 미루기」 캡션 대비 ≥ 4.5", (sk is None) or sk["ratio"] >= 4.5, sk)
            c.close()
            c, pg = page("?new=1&theme=photo", fixed="2027-01-02T08:30:00+09:00")
            pg.evaluate("() => { const b = document.querySelector('[data-act=\"step-next\"]'); if (b) b.click(); }")
            pg.wait_for_timeout(300)
            audit(pg, "만들기 ② 단계 접힘 뒤 390")
            c.close()
            b.close()
    finally:
        srv.shutdown()


def main():
    static_checks()
    browser_checks()
    print("\n결과: %d 통과 · %d 실패" % (OK, BAD))
    sys.exit(1 if BAD else 0)


if __name__ == "__main__":
    main()
