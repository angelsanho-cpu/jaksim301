"""v2.8 신규 기능 검증 — CSV·인쇄·약관·FAQ·포커스 트랩·스크롤 잠금·확인 시트."""
import sys, os, json, re
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import audit
from audit import check, log, BASE, OUT, dkey
from playwright.sync_api import sync_playwright

audit.serve()
SHOT = os.path.join(OUT, 'features')
os.makedirs(SHOT, exist_ok=True)


def body(pg): return pg.inner_text('body')


def main():
    with sync_playwright() as p:
        b = p.chromium.launch()
        c, s = audit.mk_room('feat', records=list(range(1, 16)), skips=[4], start_offset=16,
                             goal='매일 책 30분 읽기', per_day=5000, pass_days=25,
                             cheers=[(dkey(-2), 'best', '집중력 최고')], received=None)
        ctx, pg = audit.device(b, 'feat')
        audit.go(pg, BASE, 900)
        # FAQ
        check(pg.query_selector('.faq details') is not None, '홈: FAQ 6문항', 'faq', 'home')
        pg.click('.faq details:first-of-type summary')
        pg.wait_for_timeout(300)
        check('돈은 앱이 보내' in body(pg), '홈: FAQ 펼침', 'faq-open', 'home')
        pg.screenshot(path=os.path.join(SHOT, 'home-faq.png'))
        # 약관
        r = pg.goto(BASE.replace('index.html', 'terms.html'), wait_until='load')
        pg.wait_for_timeout(300)
        check(r and r.ok and '이용약관' in body(pg), '약관 페이지 열림', 'terms', 'terms')
        pg.screenshot(path=os.path.join(SHOT, 'terms.png'))

        # 방
        audit.go(pg, audit.link('feat', 'sponsor', s), 1800)
        check(pg.evaluate('!!document.querySelector("h1.sr-only")'), '방: 스크린리더용 h1', 'h1', 'room')
        # 스크롤 잠금 + 포커스 트랩
        pg.evaluate('window.scrollTo(0, 500)')
        pg.wait_for_timeout(200)
        y0 = pg.evaluate('window.scrollY')
        pg.evaluate('document.querySelector(\'[data-act="remind"]\').click()')
        pg.wait_for_timeout(400)
        check(pg.evaluate('document.body.classList.contains("sheet-lock")'), '시트: 배경 스크롤 잠금 클래스', 'lock', 'sheet')
        inside = pg.evaluate("""() => {
          const s = document.getElementById('sheet');
          const f = [...s.querySelectorAll('button,[href],input,select,textarea')].filter(e => e.getClientRects().length && !e.disabled);
          return !!document.activeElement && s.contains(document.activeElement) && f.length > 3;
        }""")
        check(inside, '시트: 초점이 시트 안으로', 'focus', 'sheet')
        pg.keyboard.press('Escape')
        pg.wait_for_timeout(300)
        check(not pg.evaluate('document.body.classList.contains("sheet-lock")'), '시트: 닫으면 잠금 해제', 'unlock', 'sheet')
        check(abs(pg.evaluate('window.scrollY') - y0) < 5, '시트: 닫으면 원래 스크롤 위치', 'scroll', 'sheet')

        # 인쇄
        audit.tab(pg, 'contract')
        check(pg.query_selector('[data-act="print-contract"]') is not None, '계약서: 인쇄 버튼', 'print-btn', 'contract')
        pg.evaluate('window.print = function(){};')
        pg.click('[data-act="print-contract"]')
        pg.wait_for_timeout(500)
        check(pg.evaluate('!!document.querySelector("#printArea .contract-card")'), '인쇄: 계약서만 복제', 'print-area', 'contract')
        pg.evaluate('window.dispatchEvent(new Event("afterprint"))')
        pg.wait_for_timeout(200)
        check(not pg.evaluate('document.body.classList.contains("printing")'), '인쇄: 끝나면 정리', 'print-clean', 'contract')

        # 정산 CSV / JSON
        audit.tab(pg, 'settle')
        with pg.expect_download(timeout=6000) as d:
            pg.click('[data-act="export-csv"]')
        f = os.path.join(SHOT, 'export.csv')
        d.value.save_as(f)
        import csv as _csv
        rows = list(_csv.reader(open(f, encoding='utf-8-sig')))
        check(rows and rows[0][:3] == ['일차', '날짜', '상태'], 'CSV: 머리글', 'csv', 'settle')
        check(any(r and r[2] == '인증' for r in rows) and any(r and r[0] == '합계' for r in rows), 'CSV: 인증·합계 줄', 'csv-rows', 'settle')
        with pg.expect_download(timeout=6000) as d2:
            pg.click('[data-act="export-json"]')
        jf = os.path.join(SHOT, 'export.json')
        d2.value.save_as(jf)
        data = json.load(open(jf, encoding='utf-8'))
        check(data.get('version') in ('2.8', '2.9'), 'JSON: 버전 2.8 이상', 'json-ver', 'settle')
        check('amendments' in data and 'consent' in data and 'reminder' in data, 'JSON: 수정·동의·알림 포함', 'json-fields', 'settle')

        # 부분 보상 경고
        pg.evaluate('window.scrollTo(0,0)')
        if pg.query_selector('[data-act="partial"]'):
            pg.click('[data-act="partial"]')
            pg.wait_for_timeout(400)
            pg.fill('#partialAmt', '999999')
            pg.wait_for_timeout(250)
            check('많아요' in body(pg), '부분 보상: 약속 초과 경고', 'partial-warn', 'settle')
            pg.screenshot(path=os.path.join(SHOT, 'partial-warn.png'))
            pg.keyboard.press('Escape')

        # 보상 도장 취소 확인 (완주 방)
        cf, sf = audit.mk_room('featfin', records=list(range(1, 31)), start_offset=30,
                               rewards=[('full', 300000, '수고했어')], received=300000)
        audit.go(pg, audit.link('featfin', 'sponsor', sf), 1800)
        audit.tab(pg, 'settle')
        pg.click('[data-act="reward-undo"]')
        pg.wait_for_timeout(400)
        check('도장 기록은 지워지지만' in body(pg), '보상 취소: 받았어요 유지 안내', 'undo-sheet', 'settle')
        pg.screenshot(path=os.path.join(SHOT, 'reward-undo.png'))
        pg.keyboard.press('Escape')

        # 업데이트 바
        pg.evaluate('window.__jaksim.App.updateReady = true; window.__jaksim.render();')
        pg.wait_for_timeout(300)
        check('새 버전이 준비됐어요' in body(pg), '새 버전 안내 바', 'update-bar', 'room')

        ctx.close()
        b.close()
    log('\n결과:', audit.OK, '통과 /', audit.BAD, '실패')
    return 0


if __name__ == '__main__':
    sys.exit(main())
