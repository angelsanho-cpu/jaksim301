#!/usr/bin/env python3
"""작심삼공일 v3.10.3 검사 — 한 줄 후기 비공개 '전달완료' 배지 (공개 동의에 따라 내 카드 문구 분리)

    python3 tests/v3103/features.py

Supabase 는 가로채서 흉내 냅니다(실제 DB에 쓰지 않음).
  · '네, 공개해도 돼요'(1) → 저장값 consent '1' → '내가 남긴 후기 · 확인 중' · '확인 후 첫 화면에 올라가요'
  · '아니요, 참고만 해주세요'(0) → 저장값 consent '0' → '내가 남긴 후기 · 전달완료' · '후기는 공개되지 않아요'
  · consent 필드가 없는 예전 저장값은 공개 동의('1')로 취급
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
PORT = int(os.environ.get("PORT", "8833"))
BASE = f"http://127.0.0.1:{PORT}/index.html"
SHOTS = os.environ.get("SHOTS", "")
OK = BAD = 0
FAILS = []

EMPTY = '아직 첫 후기를 기다리고 있어요. 써보신 분의 한 줄이 이 자리의 첫 번째가 됩니다.'
MINE_KEY = 'jaksim301:review:mine'
PUB_BADGE = '내가 남긴 후기 · 확인 중'
PUB_PENDING = '확인 후 첫 화면에 올라가요'
PRIV_BADGE = '내가 남긴 후기 · 전달완료'
PRIV_PENDING = '후기는 공개되지 않아요'
ROW_PRIV = {
    'id': 'bbbbbbbb-1111-2222-3333-444444444444', 'app_id': 'jaksim301', 'stars': 4,
    'content': '비공개로 남긴 후기예요', 'role': '초등 자녀 부모', 'display_month': '2026년 12월',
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


def new_page(b, width=390, state=None, mine=None):
    ctx = b.new_context(viewport={"width": width, "height": 844}, timezone_id="Asia/Seoul")
    ctx.add_init_script(day_clock_js())
    if mine is not None:
        ctx.add_init_script("try { localStorage.setItem(%s, %s); } catch (e) {}" % (json.dumps(MINE_KEY), json.dumps(json.dumps(mine))))
    st = state if state is not None else {'rows': []}
    pg = ctx.new_page()
    pg.errs = []
    pg.on("pageerror", lambda e: pg.errs.append(str(e)))
    pg.on("console", lambda m: pg.errs.append('console: ' + m.text)
          if m.type == "error" and 'Failed to load resource' not in m.text else None)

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
        empty: ((document.querySelector('#review-wall .rv-empty') || {}).textContent || '').trim(),
        wall: (document.getElementById('review-wall') || {}).innerText || '',
        stored: stored,
        who: !!document.querySelector('#review-wall .rv-who')
      };
    }""")


def open_review(pg):
    pg.goto(BASE, wait_until="load")
    pg.wait_for_timeout(1100)


def send_review(pg, stars, content, role, consent="1"):
    click(pg, '[data-act="rv-open"]')
    pg.wait_for_timeout(450)
    click(pg, '[data-act="rv-star"][data-v="%d"]' % stars)
    pg.wait_for_timeout(200)
    pg.fill('#rvText', content)
    pg.wait_for_timeout(120)
    click(pg, '[data-act="rv-role"][data-v="%s"]' % role)
    pg.wait_for_timeout(200)
    click(pg, '[data-act="rv-consent"][data-v="%s"]' % consent)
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
    check("README v3.10.3 절", rdm.startswith("# 작심삼공일 (jaksim301) — v3.10.3")
          and "## v3.10.3 — 한 줄 후기 비공개" in rdm and "jaksim301-v3103-71" in rdm)
    check("docs/V3103_CHANGES.md 있음", os.path.exists(os.path.join(REPO, "docs", "V3103_CHANGES.md")))
    check("저장 키 jaksim301:review:mine", "var RV_MINE_KEY = 'jaksim301:review:mine';" in js)
    check("성공 자리에서 공개 동의 함께 저장",
          "rvMineSet({ stars: Number(s.stars), content: text, role: String(s.role), consent: s.consent === '0' ? '0' : '1', at: Date.now() })" in js)
    check("읽을 때 consent 없음 → 공개 동의(하위 호환)",
          "m.consent === '0' || m.consent === 0 || m.consent === false || m.publicConsent === false" in js)
    check("공개 동의 후기만 승인 중복 제거", "mineNow.consent === '1' && rvMineInList(mineNow, s.list)) rvMineDrop();" in js)
    check("내 카드 함수 · 문구 분리",
          "function rvMineCardHtml(m)" in js and "내가 남긴 후기 · 전달완료" in js and "후기는 공개되지 않아요" in js
          and "내가 남긴 후기 · 확인 중" in js and "확인 후 첫 화면에 올라가요" in js)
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

        # 1) 공개 동의('1') — 기존 그대로
        print("[공개 동의 → 확인 중]")
        state = {'rows': []}
        pg = new_page(b, 390, state)
        open_review(pg)
        send_review(pg, 4, "아이가 스스로 인증해요", "초등 자녀 부모", "1")
        posted = state.get('posted', [])
        check("공개: 1건 저장 요청 · consent_public true", len(posted) == 1 and posted[0].get('consent_public') is True, posted)
        stored = pg.evaluate("(k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }", MINE_KEY)
        check("공개: 저장값 consent = 1 · 다섯 칸",
              isinstance(stored, dict) and stored.get('consent') == '1'
              and sorted(stored.keys()) == ['at', 'consent', 'content', 'role', 'stars'], stored)
        click(pg, '#sheet [data-act="close"]')
        pg.wait_for_timeout(350)
        st = wall_state(pg)
        check("공개: 배지 · 안내는 기존 그대로", st['mineN'] == 1 and st['mineBadge'] == PUB_BADGE and st['minePending'] == PUB_PENDING, st)
        check("공개: JS 오류 없음", not pg.errs, pg.errs[:3])
        pg.context.close()

        # 2) 비공개('0') — 전달완료 · 공개되지 않아요
        print("[비공개 동의 → 전달완료]")
        state = {'rows': []}
        pg = new_page(b, 390, state)
        open_review(pg)
        send_review(pg, 4, "비공개로 남긴 후기예요", "초등 자녀 부모", "0")
        posted = state.get('posted', [])
        check("비공개: 1건 저장 요청 · consent_public false", len(posted) == 1 and posted[0].get('consent_public') is False, posted)
        stored = pg.evaluate("(k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }", MINE_KEY)
        check("비공개: 저장값 consent = 0 · 다섯 칸",
              isinstance(stored, dict) and stored.get('consent') == '0'
              and sorted(stored.keys()) == ['at', 'consent', 'content', 'role', 'stars'], stored)
        click(pg, '#sheet [data-act="close"]')
        pg.wait_for_timeout(350)
        st = wall_state(pg)
        check("비공개: 후기 벽에 내 카드 1장", st['mineN'] == 1 and st['n'] == 1, st)
        check("비공개: 배지 = 내가 남긴 후기 · 전달완료", st['mineBadge'] == PRIV_BADGE, st['mineBadge'])
        check("비공개: 안내 = 후기는 공개되지 않아요", st['minePending'] == PRIV_PENDING, st['minePending'])
        check("비공개: 한 줄·역할·별점 표시", "비공개로 남긴 후기예요" in st['mineText'] and "초등 자녀 부모" in st['mineText'] and st['mineStars'] == '★★★★☆', st)
        check("비공개: 0건이어도 빈 상태 문장 유지", st['empty'] == EMPTY, st['empty'])
        check("비공개: JS 오류 없음", not pg.errs, pg.errs[:3])
        shot(pg, "v3103-private")

        state['rows'] = [ROW_PRIV]
        pg.reload(wait_until="load")
        pg.wait_for_timeout(1100)
        st = wall_state(pg)
        check("비공개: 새로고침 뒤에도 저장값 · 전달완료 카드 유지",
              st['stored'] is not None and st['mineN'] == 1 and st['mineBadge'] == PRIV_BADGE and st['minePending'] == PRIV_PENDING, st)
        check("비공개: 공개 목록에 같은 글이 있어도 저장값을 지우지 않는다",
              (lambda x: isinstance(x, dict) and x.get('consent') == '0')(json.loads(st['stored'] or 'null')), st['stored'])
        check("비공개: 목록 카드와 내 카드가 함께 보인다", st['n'] == 2, st)
        check("비공개: 새로고침 뒤 JS 오류 없음", not pg.errs, pg.errs[:3])

        for theme in ('photo', 'receipt'):
            pg2 = new_page(b, 360, {'rows': []}, mine={'stars': 4, 'content': '비공개로 남긴 후기예요', 'role': '기타', 'at': 1766000000000, 'consent': '0'})
            pg2.goto(BASE + '?theme=' + theme, wait_until="load")
            pg2.evaluate("(t) => { try { document.documentElement.setAttribute('data-theme', t); } catch (e) {} }", theme)
            pg2.wait_for_timeout(1100)
            r = pg2.evaluate("""() => {
              const ov = document.documentElement.scrollWidth - document.documentElement.clientWidth;
              const m = document.getElementById('rvMineCard');
              const small = m ? Array.from(m.querySelectorAll('*')).filter(e => e.offsetParent && parseFloat(getComputedStyle(e).fontSize) < 12.9).length : -1;
              return { ov, has: !!m, small, w: m ? Math.round(m.getBoundingClientRect().width) : 0,
                       badge: m ? (m.querySelector('.rv-mine-badge') || {}).textContent : '' };
            }""")
            check("360px(%s) 가로 넘침 0 · 전달완료 카드 보임" % theme,
                  r['ov'] <= 0 and r['has'] and r['w'] > 200 and r['badge'] == PRIV_BADGE, r)
            check("360px(%s) 내 카드 글씨 13px 이상" % theme, r['small'] == 0, r)
            pg2.context.close()
        pg.context.close()

        # 3) 예전 저장값(consent 없음) → 공개 동의로 취급
        print("[예전 저장값 → 공개 동의]")
        mine = {'stars': 5, 'content': '예전에 저장된 내 후기', 'role': '초등 자녀 부모', 'at': 1766000000000}
        pg = new_page(b, 390, {'rows': []}, mine=mine)
        open_review(pg)
        st = wall_state(pg)
        check("예전 저장값(필드 없음): 공개 동의로 취급 → 확인 중 문구",
              st['mineN'] == 1 and st['mineBadge'] == PUB_BADGE and st['minePending'] == PUB_PENDING, st)
        check("예전 저장값: JS 오류 없음", not pg.errs, pg.errs[:3])
        pg.context.close()

        # publicConsent: false 형태로 저장된 값도 비공개로 읽는다
        mine = {'stars': 4, 'content': '공개 동의 거짓으로 저장된 후기', 'role': '기타', 'at': 1766000000000, 'publicConsent': False}
        pg = new_page(b, 390, {'rows': []}, mine=mine)
        open_review(pg)
        st = wall_state(pg)
        check("publicConsent:false 저장값도 비공개 → 전달완료 문구",
              st['mineN'] == 1 and st['mineBadge'] == PRIV_BADGE and st['minePending'] == PRIV_PENDING, st)
        pg.context.close()

        # 4) 공개 저장값 → 비공개로 다시 보내면 덮어쓰기
        print("[다시 보내기 → 비공개 덮어쓰기]")
        mine = {'stars': 4, 'content': '아이가 스스로 인증해요', 'role': '초등 자녀 부모', 'at': 1, 'consent': '1'}
        pg = new_page(b, 390, {'rows': []}, mine=mine)
        open_review(pg)
        check("공개 저장값으로 시작: 확인 중 문구", wall_state(pg)['mineBadge'] == PUB_BADGE, wall_state(pg))
        send_review(pg, 3, "이번엔 참고만 해주세요", "기타", "0")
        stored = pg.evaluate("(k) => JSON.parse(localStorage.getItem(k) || 'null')", MINE_KEY)
        check("다시 보낸 비공개 값으로 덮어쓴다",
              isinstance(stored, dict) and stored.get('consent') == '0' and stored.get('content') == "이번엔 참고만 해주세요" and stored.get('stars') == 3, stored)
        st = wall_state(pg)
        check("카드도 전달완료 문구로 바뀐다", st['mineBadge'] == PRIV_BADGE and st['minePending'] == PRIV_PENDING, st)
        pg.context.close()

        b.close()
    srv.shutdown()


def main():
    static_checks()
    browser_checks()
    print("\n== v3.10.3 점검: %d개 중 실패 %d ==" % (OK + BAD, BAD))
    for n, d in FAILS:
        print("  -", n, "|", d)
    return 1 if BAD else 0


if __name__ == "__main__":
    raise SystemExit(main())
