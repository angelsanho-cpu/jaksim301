#!/usr/bin/env python3
"""작심삼공일 v3.10.2 검사 — 한 줄 후기 '내가 남긴 후기 · 확인 중' (이 기기에만 보이는 승인 전 미리보기)

    python3 tests/v3102/features.py

Supabase 는 가로채서 흉내 냅니다(실제 DB에 쓰지 않음).
  · public_app_reviews (GET) → 미리 정한 목록 · app_reviews (POST) → 201, 보낸 내용 검사
  · 보내기 성공 → localStorage jaksim301:review:mine 저장 → 후기 벽에 '확인 중' 카드
  · 공개 목록에 같은 글(별점 포함)이 오면 저장값 삭제 · 중복 카드 없음
"""
import functools
import http.server
import json
import os
import sys as _sys
_sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from kst_clock import day_clock_js  # noqa: E402
import socketserver
import threading
from playwright.sync_api import sync_playwright

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
PORT = int(os.environ.get("PORT", "8832"))
BASE = f"http://127.0.0.1:{PORT}/index.html"
SHOTS = os.environ.get("SHOTS", "")
OK = BAD = 0
FAILS = []

EMPTY = '아직 첫 후기를 기다리고 있어요. 써보신 분의 한 줄이 이 자리의 첫 번째가 됩니다.'
MINE_KEY = 'jaksim301:review:mine'
ROW = {
    'id': 'aaaaaaaa-1111-2222-3333-444444444444', 'app_id': 'jaksim301', 'stars': 5,
    'content': '30일 같이 채우니 아이가 스스로 해요', 'role': '초등 자녀 부모', 'display_month': '2026년 12월',
    'is_event': False, 'created_at': '2026-12-20T01:00:00+00:00'
}


def check(name, cond, detail=""):
    global OK, BAD
    OK += bool(cond)
    BAD += not cond
    if not cond:
        FAILS.append((name, str(detail)[:300]))
    print(("  ✓ " if cond else "  ✗ ") + name + ("" if cond or not detail else " — " + str(detail)[:240]))


def shot(pg, name):
    if not SHOTS:
        return
    try:
        os.makedirs(SHOTS, exist_ok=True)
        pg.screenshot(path=os.path.join(SHOTS, name + ".png"), full_page=False)
    except Exception:
        pass


def click(pg, sel):
    return pg.evaluate("(s) => { const e = document.querySelector(s); if (!e) return false;"
                       " e.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true})); return true; }", sel)


def text(pg, sel):
    el = pg.query_selector(sel)
    return el.inner_text().replace('\n', ' ').strip() if el else ""


def new_page(b, width=390, state=None, mine=None, theme="photo"):
    # 서울 시간대 + 서울 오전 10시 시계 — 새벽에 돌려도 '내일부터 1일차'로 거짓 실패하지 않게 (tests/kst_clock.py)
    ctx = b.new_context(viewport={"width": width, "height": 844}, timezone_id="Asia/Seoul")
    ctx.add_init_script(day_clock_js())
    if mine is not None:
        ctx.add_init_script("try { localStorage.setItem(%s, %s); } catch (e) {}" % (json.dumps(MINE_KEY), json.dumps(json.dumps(mine))))
    st = state if state is not None else {'rows': []}
    pg = ctx.new_page()
    pg.errs = []
    pg.on("pageerror", lambda e: pg.errs.append(str(e)))
    pg.on("console", lambda m: pg.errs.append('console: ' + m.text)
          if m.type == 'error' and 'Failed to load resource' not in m.text else None)

    def handler(r):
        url = r.request.url
        if 'rest/v1/public_app_reviews' in url:
            if st.get('fail_get'):
                r.abort()
            else:
                r.fulfill(status=200, content_type='application/json', body=json.dumps(st.get('rows', []), ensure_ascii=False))
        elif '/rest/v1/app_reviews' in url and r.request.method == 'POST':
            try:
                st.setdefault('posted', []).append(json.loads(r.request.post_data or '{}'))
            except Exception:
                st.setdefault('posted', []).append({'__bad__': r.request.post_data})
            if st.get('fail_post'):
                r.fulfill(status=400, content_type='application/json', body='{"message":"mock fail"}')
            else:
                r.fulfill(status=201, content_type='application/json', body='')
        else:
            r.abort()

    pg.route("**/dvguhjohruxjlynysams.supabase.co/**", lambda r: r.abort())
    pg.route("**/rest/v1/*app_reviews*", handler)
    return pg


def wall_state(pg):
    return pg.evaluate("""() => {
      const cards = Array.from(document.querySelectorAll('#review-wall .rv-card'));
      const mine = document.getElementById('rvMineCard');
      let stored = null;
      try { stored = localStorage.getItem('jaksim301:review:mine'); } catch (e) {}
      return {
        n: cards.length,
        mineN: cards.filter(c => c.classList.contains('rv-card-mine')).length,
        mineText: mine ? mine.innerText.replace(/\\s+/g, ' ').trim() : '',
        mineBadge: mine ? ((mine.querySelector('.rv-mine-badge') || {}).textContent || '').trim() : '',
        minePending: mine ? ((mine.querySelector('.rv-pending') || {}).textContent || '').trim() : '',
        mineStars: mine ? ((mine.querySelector('.rv-stars') || {}).textContent || '') : '',
        mineLabel: mine ? ((mine.querySelector('.rv-stars') || {}).getAttribute('aria-label') || null) : null,
        empty: ((document.querySelector('#review-wall .rv-empty') || {}).textContent || '').trim(),
        wall: (document.getElementById('review-wall') || {}).innerText || '',
        stored: stored,
        who: !!document.querySelector('#review-wall .rv-who')
      };
    }""")


def open_review(pg):
    pg.goto(BASE, wait_until="load")
    pg.wait_for_timeout(1100)


def send_review(pg, stars, content, role):
    click(pg, '[data-act="rv-open"]')
    pg.wait_for_timeout(450)
    click(pg, '[data-act="rv-star"][data-v="%d"]' % stars)
    pg.wait_for_timeout(200)
    pg.fill('#rvText', content)
    pg.wait_for_timeout(120)
    click(pg, '[data-act="rv-role"][data-v="%s"]' % role)
    pg.wait_for_timeout(200)
    click(pg, '[data-act="rv-consent"][data-v="1"]')
    pg.wait_for_timeout(200)
    click(pg, '[data-act="rv-send"]')
    pg.wait_for_timeout(750)


def static_checks():
    print("[정적]")
    js = open(os.path.join(REPO, "app.js"), encoding="utf-8").read()
    css = open(os.path.join(REPO, "style.css"), encoding="utf-8").read()
    idx = open(os.path.join(REPO, "index.html"), encoding="utf-8").read()
    sw = open(os.path.join(REPO, "sw.js"), encoding="utf-8").read()
    rdm = open(os.path.join(REPO, "README.md"), encoding="utf-8").read()
    check("VERSION 3.10.3", "VERSION: '3.10.3'," in js)
    check("index ?v=71 (app 2곳 · css)", idx.count("app.js?v=71") == 2 and "style.css?v=71" in idx and "?v=70" not in idx)
    check("sw CACHE jaksim301-v3103-71 · 자산 ?v=71",
          "var CACHE = 'jaksim301-v3103-71'" in sw and "'./app.js?v=71'" in sw and "'./style.css?v=71'" in sw
          and sw.startswith("/* 작심삼공일 v3.10.3"))
    check("sw.js?v=59 등록", "serviceWorker.register('sw.js?v=59')" in js)
    check("README v3.10.2 절", rdm.startswith("# 작심삼공일 (jaksim301) — v3.10.3") and "## v3.10.2 — 한 줄 후기" in rdm
          and "## v3.10.3 — 한 줄 후기 비공개" in rdm and "jaksim301-v3103-71" in rdm)
    check("docs/V3102_CHANGES.md 있음", os.path.exists(os.path.join(REPO, "docs", "V3102_CHANGES.md")))
    check("저장 키 jaksim301:review:mine", "var RV_MINE_KEY = 'jaksim301:review:mine';" in js)
    check("성공 자리에서 저장", "rvMineSet({ stars: Number(s.stars), content: text, role: String(s.role), consent: s.consent === '0' ? '0' : '1', at: Date.now() })" in js)
    check("공개 목록에서 중복 제거", "rvMineInList(mineNow, s.list)) rvMineDrop();" in js)
    check("내 카드 함수 · 문구", "function rvMineCardHtml(m)" in js and "내가 남긴 후기 · 확인 중" in js and "확인 후 첫 화면에 올라가요" in js)
    check("CSS: 내 카드 스타일 · 중괄호 균형", ".rv-card-mine" in css and ".rv-mine-badge" in css and css.count('{') == css.count('}'))
    check("빈 상태 문구 유지", EMPTY in js)


def browser_checks():
    global OK
    try:
        from playwright.sync_api import sync_playwright as _sp  # noqa: F401
    except Exception as e:
        print("[화면 검사 건너뜀] playwright 없음 — %s" % str(e)[:120])
        return

    class Q(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

    handler = functools.partial(Q, directory=REPO)
    socketserver.TCPServer.allow_reuse_address = True
    srv = socketserver.TCPServer(("127.0.0.1", PORT), handler)
    srv.daemon_threads = True
    threading.Thread(target=srv.serve_forever, daemon=True).start()

    with sync_playwright() as p:
        b = p.chromium.launch()

        # 1) 보내기 성공 → 저장 → 카드 → 새로고침 유지
        print("[보내기 → 내 카드]")
        state = {'rows': []}
        pg = new_page(b, 390, state)
        open_review(pg)
        st0 = wall_state(pg)
        check("보내기 전: 빈 상태 문장만", st0['n'] == 0 and st0['empty'] == EMPTY, st0)
        check("보내기 전: 저장값 없음", st0['stored'] is None, st0['stored'])

        send_review(pg, 4, "아이가 스스로 인증해요", "초등 자녀 부모")
        check("보내면 1건 저장 요청", len(state.get('posted', [])) == 1, state.get('posted'))
        stored = pg.evaluate("(k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }", MINE_KEY)
        check("성공하면 localStorage에 {stars, content, role, consent, at} 저장",
              isinstance(stored, dict) and stored.get('stars') == 4 and stored.get('content') == "아이가 스스로 인증해요"
              and stored.get('role') == "초등 자녀 부모" and stored.get('consent') == '1'
              and isinstance(stored.get('at'), (int, float)) and stored.get('at') > 0, stored)
        check("저장값은 다섯 칸(별점·한 줄·역할·공개 동의·시각)", sorted((stored or {}).keys()) == ['at', 'consent', 'content', 'role', 'stars'], stored)
        click(pg, '#sheet [data-act="close"]')
        pg.wait_for_timeout(350)
        st = wall_state(pg)
        check("시트를 닫으면 후기 벽에 내 카드 1장", st['mineN'] == 1 and st['n'] == 1, st)
        check("라벨: 내가 남긴 후기 · 확인 중", st['mineBadge'] == '내가 남긴 후기 · 확인 중', st['mineBadge'])
        check("안내: 확인 후 첫 화면에 올라가요", st['minePending'] == '확인 후 첫 화면에 올라가요', st['minePending'])
        check("별점 표기·낭독기 이름", st['mineStars'] == '★★★★☆' and st['mineLabel'] == '별점 5점 중 4점', st)
        check("한 줄·역할 표시", "아이가 스스로 인증해요" in st['mineText'] and "초등 자녀 부모" in st['mineText'], st['mineText'])
        check("0건이어도 빈 상태 문장 유지", st['empty'] == EMPTY, st['empty'])
        check("내 카드가 빈 상태 문장보다 위", st['wall'].index('내가 남긴 후기') < st['wall'].index(EMPTY), st['wall'][:160])
        check("공개 후기 없으면 '확인 후 올라온 후기' 표기 없음", st['who'] is False, st)
        check("JS 오류 없음", not pg.errs, pg.errs[:3])
        shot(pg, "v3102-mine")

        pg.reload(wait_until="load")
        pg.wait_for_timeout(1100)
        st_re = wall_state(pg)
        check("새로고침 뒤에도 내 카드·빈 상태 문장", st_re['mineN'] == 1 and "아이가 스스로 인증해요" in st_re['mineText'] and st_re['empty'] == EMPTY, st_re)
        check("새로고침 뒤 JS 오류 없음", not pg.errs, pg.errs[:3])
        pg.context.close()

        # 2) 승인되어 공개 목록에 오면 저장값 삭제·중복 제거
        print("[승인되면 중복 제거]")
        state = {'rows': []}
        mine = {'stars': 5, 'content': '30일 같이 채우니 아이가 스스로 해요', 'role': '초등 자녀 부모', 'at': 1766000000000}
        pg = new_page(b, 390, state, mine=mine)
        open_review(pg)
        st = wall_state(pg)
        check("승인 전: 저장된 내 카드 1장", st['mineN'] == 1 and st['n'] == 1, st)
        state['rows'] = [ROW]
        pg.evaluate("() => { window.__jaksim.App.rv.list = null; window.__jaksim.render(); }")
        pg.wait_for_timeout(1000)
        st = wall_state(pg)
        check("공개 목록에 같은 글(별점 포함)이 오면 저장값 삭제", st['stored'] is None, st['stored'])
        check("확인 중 카드 없이 목록 카드 1장만", st['mineN'] == 0 and st['n'] == 1, st)
        check("내용이 목록 카드로 보인다", "30일 같이 채우니 아이가 스스로 해요" in st['wall'] and "내가 남긴 후기" not in st['wall'], st['wall'][:160])
        check("후기가 있으면 빈 상태 없음·확인 후 올라온 후기 표기", st['empty'] == '' and st['who'] is True, st)
        check("JS 오류 없음", not pg.errs, pg.errs[:3])
        pg.context.close()

        # 3) 별점이 다르면 승인으로 보지 않는다
        print("[별점이 다르면 유지]")
        state = {'rows': [ROW]}
        mine4 = {'stars': 4, 'content': '30일 같이 채우니 아이가 스스로 해요', 'role': '초등 자녀 부모', 'at': 1766000000000}
        pg = new_page(b, 390, state, mine=mine4)
        open_review(pg)
        st = wall_state(pg)
        check("별점이 다르면 저장값 유지 + 내 카드·목록 카드", st['stored'] is not None and st['mineN'] == 1 and st['n'] == 2, st)
        pg.context.close()

        # 4) 다시 보내면 덮어쓰기 · 실패하면 저장하지 않음
        print("[덮어쓰기 · 실패]")
        state = {'rows': []}
        pg = new_page(b, 390, state, mine={'stars': 3, 'content': '예전에 남긴 후기', 'role': '기타', 'at': 1})
        open_review(pg)
        send_review(pg, 5, "다시 남긴 새 후기예요", "가족·지인")
        stored = pg.evaluate("(k) => JSON.parse(localStorage.getItem(k) || 'null')", MINE_KEY)
        check("다시 보내면 새 값으로 덮어쓴다", isinstance(stored, dict) and stored.get('content') == "다시 남긴 새 후기예요"
              and stored.get('stars') == 5 and stored.get('role') == "가족·지인", stored)
        check("다시 보낸 값으로 카드도 바뀐다", "다시 남긴 새 후기예요" in (pg.evaluate("() => (document.getElementById('rvMineCard') || {}).innerText || ''")))
        pg.context.close()

        state = {'rows': [], 'fail_post': True}
        pg = new_page(b, 390, state)
        open_review(pg)
        send_review(pg, 4, "실패하면 저장되면 안 돼요", "기타")
        st = wall_state(pg)
        check("보내기 실패 때는 저장하지 않는다", len(state.get('posted', [])) == 1 and st['stored'] is None and st['mineN'] == 0, st)
        check("실패 안내는 그대로", "보내지 못했어요" in text(pg, "#sheet"), text(pg, "#sheet")[:100])
        pg.context.close()

        # 5) 목록 오류·로딩 중에도 내 카드
        print("[오류 · 로딩 중]")
        state = {'rows': [], 'fail_get': True}
        mine = {'stars': 4, 'content': '저장된 내 후기', 'role': '스스로 기록', 'at': 1766000000000}
        pg = new_page(b, 390, state, mine=mine)
        open_review(pg)
        st = wall_state(pg)
        check("목록을 못 불러와도 내 카드 1장", st['mineN'] == 1 and "저장된 내 후기" in st['mineText'], st)
        check("오류 안내(빈 상태 자리)는 그대로", "후기를 불러오지 못했어요" in st['empty'], st['empty'])
        check("다시 불러오기 버튼 그대로", pg.query_selector('[data-act="rv-reload"]') is not None)
        check("JS 오류 없음(네트워크 실패 제외)", not pg.errs, pg.errs[:3])
        state['fail_get'] = False
        loading_txt = pg.evaluate("""() => {
          window.__jaksim.App.rv.list = null; window.__jaksim.App.rv.err = ''; window.__jaksim.render();
          const w = document.getElementById('review-wall');
          return w ? w.innerText.replace(/\\s+/g, ' ').trim() : '';
        }""")
        check("로딩 중에도 내 카드 + 불러오는 중 문구", '내가 남긴 후기 · 확인 중' in loading_txt and '후기를 불러오는 중' in loading_txt, loading_txt[:200])
        pg.wait_for_timeout(1000)
        pg.context.close()

        # 6) 360px · 영수증 스킨 · 글씨 크기
        print("[360px · 스킨]")
        for theme in ('photo', 'receipt'):
            state = {'rows': [ROW]}
            pg = new_page(b, 360, state, mine=mine, theme=theme)
            pg.goto(BASE + '?theme=' + theme, wait_until="load")
            pg.evaluate("(t) => { try { document.documentElement.setAttribute('data-theme', t); } catch (e) {} }", theme)
            pg.wait_for_timeout(1100)
            r = pg.evaluate("""() => {
              const ov = document.documentElement.scrollWidth - document.documentElement.clientWidth;
              const m = document.getElementById('rvMineCard');
              const small = m ? Array.from(m.querySelectorAll('*')).filter(e => e.offsetParent && parseFloat(getComputedStyle(e).fontSize) < 12.9).length : -1;
              return { ov, has: !!m, small, w: m ? Math.round(m.getBoundingClientRect().width) : 0 };
            }""")
            check("360px(%s) 가로 넘침 0 · 내 카드 보임" % theme, r['ov'] <= 0 and r['has'] and r['w'] > 200, r)
            check("360px(%s) 내 카드 글씨 13px 이상" % theme, r['small'] == 0, r)
            pg.context.close()

        b.close()
    srv.shutdown()


def main():
    static_checks()
    browser_checks()
    print("\n== v3.10.2 점검: %d개 중 실패 %d ==" % (OK + BAD, BAD))
    for n, d in FAILS:
        print("  -", n, "|", d)
    return 1 if BAD else 0


if __name__ == "__main__":
    raise SystemExit(main())
