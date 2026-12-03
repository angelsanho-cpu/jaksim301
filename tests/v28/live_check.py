"""배포된 라이브 사이트 2모드 재검증 + 필수 스크린샷.

python3 tests/v28/live_check.py
"""
import os, sys, json
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import audit
from audit import check, log, AUDIT_JS
from playwright.sync_api import sync_playwright

LIVE = 'https://angelsanho-cpu.github.io/jaksim301/'
OUT = os.path.normpath(os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), '..', 'reports', 'jaksim-v28'))
os.makedirs(OUT, exist_ok=True)


def run():
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, locale='ko-KR', device_scale_factor=2,
                            timezone_id='Asia/Seoul', color_scheme='dark')
        pg = ctx.new_page()
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' and 'Failed to load resource' not in m.text else None)

        # 1) 홈
        pg.goto(LIVE, wait_until='networkidle')
        pg.wait_for_timeout(1200)
        r = pg.evaluate(AUDIT_JS)
        check(not errs, '라이브 홈: JS 오류 0', 'live-js', 'home', str(errs[:2]))
        check('v2.8' in pg.inner_text('body'), '라이브 홈: v2.8 표기', 'live-ver', 'home')
        check(r['scrollW'] <= r['docW'] + 1, '라이브 홈: 가로 넘침 없음', 'live-over', 'home', f"{r['scrollW']}>{r['docW']}")
        check(not [x for x in r['small']], '라이브 홈: 12px 미만 0', 'live-small', 'home', str(r['small'][:4]))
        check(not [x for x in r['tap']], '라이브 홈: 터치 44px', 'live-tap', 'home', str(r['tap'][:4]))
        pg.screenshot(path=os.path.join(OUT, 'v28-parent-home.png'))
        # FAQ 영역
        pg.evaluate('document.querySelector(".faq") && document.querySelector(".faq").scrollIntoView()')
        pg.wait_for_timeout(400)
        pg.screenshot(path=os.path.join(OUT, 'v28-home-faq.png'))

        # 2) 아이 화면 (포토) — 데모
        pg.goto(LIVE + '?room=demo301&theme=photo&role=challenger', wait_until='networkidle')
        pg.wait_for_timeout(1800)
        r = pg.evaluate(AUDIT_JS)
        check(not pg.evaluate('window.__errs'), '라이브 아이 포토: JS 오류 0', 'live-js', 'child', str(pg.evaluate('window.__errs'))[:100])
        check(r['scrollW'] <= r['docW'] + 1, '라이브 아이 포토: 가로 넘침 없음', 'live-over', 'child')
        check(not r['small'], '라이브 아이 포토: 12px 미만 0', 'live-small', 'child', str(r['small'][:4]))
        check(not r['tap'], '라이브 아이 포토: 터치 44px', 'live-tap', 'child', str(r['tap'][:4]))
        check(not r['contrast'], '라이브 아이 포토: 대비 4.5:1', 'live-contrast', 'child', str(r['contrast'][:3]))
        pg.screenshot(path=os.path.join(OUT, 'v28-child-home.png'))

        # 3) 영수증 테마 - 부모/아이
        pg.goto(LIVE + '?room=demo301&theme=receipt&role=sponsor', wait_until='networkidle')
        pg.wait_for_timeout(1800)
        r = pg.evaluate(AUDIT_JS)
        check(r['scrollW'] <= r['docW'] + 1, '라이브 영수증: 가로 넘침 없음', 'live-over', 'receipt')
        check(not r['small'], '라이브 영수증: 12px 미만 0', 'live-small', 'receipt', str(r['small'][:4]))
        check(not r['tap'], '라이브 영수증: 터치 44px', 'live-tap', 'receipt', str(r['tap'][:4]))
        check(not r['contrast'], '라이브 영수증: 대비 4.5:1', 'live-contrast', 'receipt', str(r['contrast'][:3]))
        pg.screenshot(path=os.path.join(OUT, 'v28-receipt-theme.png'))

        # 4) 정산/계약서 탭
        for t in ('settle', 'contract'):
            pg.click(f'[data-act="tab"][data-tab="{t}"]')
            pg.wait_for_timeout(600)
            r = pg.evaluate(AUDIT_JS)
            check(not r['small'] and not r['contrast'] and r['scrollW'] <= r['docW'] + 1,
                  f'라이브 영수증 {t}: 글자·대비·넘침', 'live-tab', t, str((r['small'][:2], r['contrast'][:2])))
        pg.screenshot(path=os.path.join(OUT, 'v28-receipt-contract.png'))

        # 5) 약관·개인정보
        for f in ('terms.html', 'privacy.html'):
            resp = pg.goto(LIVE + f, wait_until='domcontentloaded')
            check(resp is not None and resp.ok, f'라이브 {f} 200', 'live-page', f)
        # 6) 버전 파일
        pg.goto(LIVE + 'index.html', wait_until='domcontentloaded')
        html = pg.content()
        check('app.js?v=32' in html and 'style.css?v=32' in html, '라이브 index: ?v=32', 'live-bundle', 'index')
        sw = pg.goto(LIVE + 'sw.js', wait_until='domcontentloaded')
        txt = pg.inner_text('body')
        check('jaksim301-v28-31' in txt, '라이브 SW: v28-31 캐시', 'live-sw', 'sw')

        ctx.close()
        b.close()
    log('\n결과:', audit.OK, '통과 /', audit.BAD, '실패')
    json.dump({'ok': audit.OK, 'bad': audit.BAD, 'issues': audit.ISSUES, 'checks': audit.CHECKS},
              open(os.path.join(OUT, 'live-check.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    return 0


if __name__ == '__main__':
    sys.exit(run())
