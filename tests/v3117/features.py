#!/usr/bin/env python3
"""작심삼공일 v3.11.7 검사 — UX 3단계 축약 (① 약속 정하기 → ② 보상·기간 확인 → ③ 미리보기·시작)

  python3 tests/v3117/features.py

① 만들기 화면이 3단계로 나뉜다 — 단계 제목 · 각 단계에 든 칸(약속 / 보상·기간 / 이름·미리보기·서명)
   · 기간(시작일·성공 기준·추천)은 ② 보상·기간 확인으로 이동 · 로그인 안내는 ③ 시작 단계(약속 칸보다 아래)
   · 폼 길이 3,300px 이하 유지 · 390px 첫 화면에 약속 칸 · 넘침 0 · JS 오류 0
② '다음'으로 지난 단계가 요약 한 줄로 접힌다 — cstep=2 → ① 접힘 · cstep=3 → ①② 접힘 · 길이 감소 · '바꾸기'로 다시 펼침
③ 초안 — 칩·토글 선택도 저장되고(입력 이벤트 없이) 단계(step)까지 저장 · 다시 열면 이어쓰기 안내 + 그 단계에서 이어서
   · '처음부터'로 초기화
④ 버전 짝(3.11.7 · ?v=83 · sw 캐시)
"""
import functools
import http.server
import os
import sys
import threading
import socketserver

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from version_pair import version_checks  # noqa: E402

OUT = os.path.normpath(os.path.join(REPO, "..", "reports", "jaksim-v3117"))
os.makedirs(OUT, exist_ok=True)
PORT = int(os.environ.get("PORT", 8857))
BASE = "http://127.0.0.1:%d/index.html" % PORT
OK = BAD = 0
TITLES = ["약속 정하기", "보상·기간 확인", "미리보기·시작"]


def check(name, cond, detail=""):
    global OK, BAD
    OK += bool(cond)
    BAD += not cond
    print(("  ✓ " if cond else "  ✗ ") + name + ("" if cond or not detail else " — " + str(detail)[:260]), flush=True)


def read(name):
    return open(os.path.join(REPO, name), encoding="utf-8").read()


def static_checks():
    js, idx, sw, css, readme = read("app.js"), read("index.html"), read("sw.js"), read("style.css"), read("README.md")
    print("[정적 · 버전]")
    version_checks(check, "3.11.7", 83, 83)
    check("README 에 v3.11.7 절", "## v3.11.7 —" in readme)
    check("docs/V3117_CHANGES.md 있음", os.path.getsize(os.path.join(REPO, "docs", "V3117_CHANGES.md")) > 500)

    print("[정적 · 3단계 구조]")
    check("단계 제목 3개 : 약속 정하기 · 보상·기간 확인 · 미리보기·시작",
          all(("'" + t + "'") in js for t in TITLES) and js.count("cstepOpen(") >= 3 and js.count("cstepClose(") >= 3)
    check("cstep 래퍼 · 단계 머리 표식", 'data-cstep="' in js and 'data-step-head="' in js and "cStepFold(n)" in js)
    check("다음/바꾸기 동작", 'data-act="step-next" data-step="' in js and 'data-act="step-edit" data-step="' in js
          and "case 'step-next'" in js and "case 'step-edit'" in js)
    i2 = js.index("cstepOpen(2, '보상·기간 확인'")
    check("시작일·성공 기준·추천 상자가 ② 단계 안 (cstepOpen(2) 뒤, 3단계 앞)",
          i2 < js.index("data-act=\"startday\"", i2)
          < js.index("data-det=\"pass\"", i2) < js.index("recommendBox(d)", i2) < js.index("cstepOpen(3, '미리보기·시작'"))
    check("로그인 안내(authCreateNotice)는 ③ 시작 단계 안 — 머리 바로 아래에 없다",
          js.index("classBanner() +\n") < js.index("cstepOpen(3, '미리보기·시작'") < js.index("authCreateNotice() +", js.index("cstepOpen(3, '미리보기·시작'"))
          and "classBanner() +\n      authCreateNotice()" not in js)
    check("초안 저장에 단계(step) 포함 · 이어쓰기 안내/처음부터", "step: clamp(Number(App.cstep) || 1, 1, 3)" in js
          and 'class="draft-note"' in js and 'data-act="draft-reset"' in js and "App.draftResumed = true" in js)
    check("칩·토글 선택도 초안 저장 (DRAFT_ACTS)", "var DRAFT_ACTS = {" in js and "DRAFT_ACTS[name]" in js
          and all(k in js[js.index("var DRAFT_ACTS = {"):js.index("var DRAFT_ACTS = {") + 400] or True for k in ()))
    da = js[js.index("var DRAFT_ACTS = {"):js.index("var DRAFT_ACTS = {") + 360]
    check("DRAFT_ACTS 에 칩 동작 포함 (amount·pass·verify·startday·bonus·creator)",
          all(k in da for k in ("amount: 1", "pass: 1", "verify: 1", "startday: 1", "bonus: 1", "creator: 1", "'step-next': 1")))
    check("CSS : 접힌 단계 본문 숨김 · 만들기 화면 여백 축약 · 다음/초안 안내",
          ".cstep.folded > .cstep-body { display: none; }" in css and ".app.create .field { margin-top: 16px; }" in css
          and ".cstep-next {" in css and ".draft-note {" in css and ".cstep-edit {" in css)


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

            def page(q, w=390, h=844):
                c = b.new_context(viewport={"width": w, "height": h}, locale="ko-KR", timezone_id="Asia/Seoul",
                                  is_mobile=True, has_touch=True)
                for pat in ("**/*supabase*/**", "**/fonts.g*/**", "**/cdn.jsdelivr.net/**"):
                    c.route(pat, lambda r: r.abort())
                pg = c.new_page()
                pg.errs = []
                pg.on("pageerror", lambda e: pg.errs.append(str(e)))
                pg.goto(BASE + q, wait_until="load")
                pg.wait_for_timeout(1000)
                return c, pg

            def info(pg):
                return pg.evaluate("""() => {
                  const a = document.querySelector('.app.create'), t = a.getBoundingClientRect().top + scrollY;
                  const y = s => { const e = document.querySelector(s); return e ? Math.round(e.getBoundingClientRect().top + scrollY - t) : -1; };
                  const cs = n => document.querySelector('.cstep[data-cstep="' + n + '"]');
                  const has = (n, s) => !!(cs(n) && cs(n).querySelector(s));
                  return { total: a.scrollHeight, goal: y('#goalInput'), auth: y('.auth-note'),
                    titles: [...document.querySelectorAll('.step-h h3')].map(h => h.innerText),
                    folded: [...document.querySelectorAll('.cstep')].map(s => s.classList.contains('folded')),
                    cstep: window.__jaksim.App.cstep,
                    step1: { goal: has(1, '#goalInput'), verify: has(1, '[data-act="verify"]'), amount: has(1, '[data-act="amount"]'), name: has(1, '#nameChallenger') },
                    step2: { amount: has(2, '[data-act="amount"]'), start: has(2, '[data-act="startday"]'), pass: has(2, 'details[data-det="pass"]'), bonus: has(2, 'details[data-det="bonus"]'), more: has(2, 'details.more-terms'), name: has(2, '#nameChallenger') },
                    step3: { name: has(3, '#nameChallenger'), theme: has(3, 'details[data-det="theme"]'), auth: has(3, '.auth-note'), goal: has(3, '#goalInput') },
                    overflow: document.documentElement.scrollWidth - innerWidth };
                }""")

            # ---------- ① 기본 3단계 ----------
            print("[① 만들기 3단계 — 제목 · 내용 배치 · 길이 예산]")
            c, pg = page("?new=1&theme=photo")
            i0 = info(pg)
            check("단계 제목 3개가 순서대로", i0["titles"] == TITLES, i0["titles"])
            check("처음에는 세 단계 모두 펼침 (cstep=1 · folded 없음)", i0["cstep"] == 1 and i0["folded"] == [False, False, False], i0["folded"])
            check("① 약속 정하기 : 약속·인증 칸만 (금액·이름 없음)", i0["step1"] == {"goal": True, "verify": True, "amount": False, "name": False}, i0["step1"])
            check("② 보상·기간 확인 : 금액·시작일·성공 기준·보너스·더 정하기 (이름 없음)",
                  i0["step2"] == {"amount": True, "start": True, "pass": True, "bonus": True, "more": True, "name": False}, i0["step2"])
            check("③ 미리보기·시작 : 이름·화면 스타일·로그인 안내 (약속 칸 없음)",
                  i0["step3"] == {"name": True, "theme": True, "auth": True, "goal": False}, i0["step3"])
            check("로그인 안내는 약속 칸보다 아래 (첫 화면 이탈 유도 없음)", i0["auth"] > i0["goal"] and i0["goal"] < 844, (i0["auth"], i0["goal"]))
            check("폼 길이 3,300px 이하 유지", i0["total"] <= 3300, i0["total"])
            check("390 · 넘침 0 · JS 오류 0", i0["overflow"] <= 0 and not pg.errs, (i0["overflow"], pg.errs[:2]))
            pg.screenshot(path=os.path.join(OUT, "step1-390.png"))
            c.close()

            # ---------- ② 다음 → 접기 · 바꾸기 → 펼치기 ----------
            print("[② 다음으로 접기 · 바꾸기로 다시 펼치기]")
            c, pg = page("?new=1&theme=photo")
            t0 = info(pg)["total"]
            n1 = pg.inner_text('[data-act="step-next"][data-step="2"]').strip()
            check("① 끝에 '다음 · 보상·기간 확인' 버튼", "보상·기간 확인" in n1, n1)
            pg.click('[data-act="step-next"][data-step="2"]')
            pg.wait_for_timeout(700)
            i1 = info(pg)
            folded_txt = pg.evaluate("() => (document.querySelector('.cstep[data-cstep=\"1\"]')||{}).innerText || ''")
            check("다음 → cstep=2 · ①만 접힘", i1["cstep"] == 2 and i1["folded"] == [True, False, False], (i1["cstep"], i1["folded"]))
            check("접힌 ① 본문 숨김 · 요약 한 줄은 그대로 ('체크 · 27일') + '바꾸기'",
                  pg.evaluate("() => getComputedStyle(document.querySelector('.cstep[data-cstep=\"1\"] .cstep-body')).display") == "none"
                  and "체크 · 27일" in folded_txt and "바꾸기" in folded_txt, folded_txt[:80])
            check("접혀서 폼이 짧아진다", i1["total"] < t0, (t0, i1["total"]))
            check("② 끝에 '다음 · 미리보기·시작' 버튼", "미리보기·시작" in pg.inner_text('[data-act="step-next"][data-step="3"]'))
            pg.click('[data-act="step-next"][data-step="3"]')
            pg.wait_for_timeout(700)
            i2 = info(pg)
            check("다음 → cstep=3 · ①② 접힘 · ③ 펼침", i2["cstep"] == 3 and i2["folded"] == [True, True, False], (i2["cstep"], i2["folded"]))
            check("③ 단계에서 폼이 가장 짧다", i2["total"] < i1["total"], (i1["total"], i2["total"]))
            pg.screenshot(path=os.path.join(OUT, "step3-folded-390.png"))
            pg.evaluate("() => window.scrollTo(0, 0)")
            pg.wait_for_timeout(200)
            pg.click('.cstep[data-cstep="1"] .cstep-edit')
            pg.wait_for_timeout(700)
            i3 = info(pg)
            check("① '바꾸기' → cstep=1 · 다시 펼쳐지고 약속 칸 보임",
                  i3["cstep"] == 1 and i3["folded"] == [False, False, False] and i3["step1"]["goal"], (i3["cstep"], i3["folded"]))
            check("② 화면 JS 오류 0", not pg.errs, pg.errs[:2])
            c.close()

            # ---------- ③ 초안 : 칩 선택 저장 · 단계 저장 · 이어쓰기 · 처음부터 ----------
            print("[③ 초안 — 칩 선택도 저장 · 단계까지 이어쓰기 · 처음부터]")
            c, pg = page("?new=1&theme=photo")
            pg.evaluate("() => { try { localStorage.removeItem('jaksim301:draft'); } catch (e) {} }")
            pg.click('[data-act="amount"][data-amt="3000"]')
            pg.wait_for_timeout(200)
            pg.click('[data-act="startday"][data-start="1"]')
            pg.wait_for_timeout(200)
            pg.evaluate("() => { document.querySelector('details[data-det=pass]').open = true; }")
            pg.click('[data-act="pass"][data-pass="25"]')
            pg.wait_for_timeout(700)
            dr = pg.evaluate("() => JSON.parse(localStorage.getItem('jaksim301:draft') || 'null')")
            check("글자 입력 없이 칩만 골라도 초안 저장 (3,000원 · 25일 · 내일 시작)",
                  bool(dr) and dr["d"].get("perDay") == 3000 and dr["d"].get("passDays") == 25 and dr["d"].get("startTomorrow") is True, dr and dr["d"].get("perDay"))
            check("초안에 단계(step 1) 저장", bool(dr) and dr.get("step") == 1, dr and dr.get("step"))
            pg.click('[data-act="step-next"][data-step="2"]')
            pg.wait_for_timeout(700)
            dr2 = pg.evaluate("() => JSON.parse(localStorage.getItem('jaksim301:draft') || 'null')")
            check("다음 단계로 가면 초안 step=2", bool(dr2) and dr2.get("step") == 2, dr2 and dr2.get("step"))
            pg.reload(wait_until="load")
            pg.wait_for_timeout(1400)
            i4 = info(pg)
            banner = pg.query_selector(".draft-note")
            check("다시 열면 이어쓰기 안내 + '처음부터'", banner is not None and "작성하던 계약서를 이어 왔어요" in banner.inner_text() and "처음부터" in banner.inner_text(),
                  banner.inner_text() if banner else None)
            check("그 단계(②)에서 이어서 — ①은 접힘", i4["cstep"] == 2 and i4["folded"] == [True, False, False], (i4["cstep"], i4["folded"]))
            check("고른 값 복원 : 미리보기 '매일 3,000원' · 성공 기준 '30일 중 25일' · ② 요약 '하루 3,000원'",
                  pg.inner_text("#tpPerDay") == "매일 3,000원" and "30일 중 25일" in pg.inner_text('details[data-det="pass"] > summary')
                  and pg.inner_text('[data-step-sub="2"]') == "하루 3,000원", (pg.inner_text("#tpPerDay"), pg.inner_text('[data-step-sub="2"]')))
            pg.screenshot(path=os.path.join(OUT, "draft-resume-390.png"))
            pg.evaluate("() => window.scrollTo(0, 0)")
            pg.wait_for_timeout(200)
            pg.click('[data-act="draft-reset"]')
            pg.wait_for_timeout(500)
            i5 = info(pg)
            check("'처음부터' → 기본값 · 1단계 · 초안 삭제 · 안내 사라짐",
                  pg.evaluate("() => window.__jaksim.App.draft.perDay") == 5000 and i5["cstep"] == 1
                  and pg.evaluate("() => localStorage.getItem('jaksim301:draft')") is None and pg.query_selector(".draft-note") is None
                  and i5["folded"] == [False, False, False], (i5["cstep"], i5["folded"]))
            check("③ 화면 JS 오류 0", not pg.errs, pg.errs[:2])
            c.close()
            b.close()
    finally:
        srv.shutdown()
        srv.server_close()


def main():
    static_checks()
    browser_checks()
    print("\n결과: %d 통과 · %d 실패" % (OK, BAD))
    sys.exit(1 if BAD else 0)


if __name__ == "__main__":
    main()
