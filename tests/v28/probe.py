"""v2.8 작업용 진단 프로브 — 특정 화면의 터치/대비/글자 문제를 전부 출력한다."""
import sys, os, json
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import audit
from playwright.sync_api import sync_playwright

audit.serve()
c12, s12 = audit.mk_room('rday12', records=list(range(1, 12)), skips=[5, 9], start_offset=12,
                         cheers=[(audit.dkey(-2), 'best', '집중력 최고!')], nudges=['오늘도 화이팅'])
crcp, srcp = audit.mk_room('rreceipt', records=list(range(1, 8)), skips=[3], start_offset=7, theme='receipt',
                           goal='아침 7시 기상', per_day=5000, verify='check')


def show(pg, label):
    r = pg.evaluate(audit.AUDIT_JS)
    print('\n==', label)
    for key in ('tap', 'small', 'contrast', 'clip', 'inputs'):
        items = r[key]
        print(f'-- {key}: {len(items)}')
        seen = set()
        for x in items:
            k = (x.get('el'), x.get('label') or x.get('text'), x.get('fs'), x.get('r'), x.get('w'), x.get('h'))
            if k in seen:
                continue
            seen.add(k)
            print('   ', json.dumps(x, ensure_ascii=False))
    print('scroll', r['scrollW'], r['docW'], 'dup', r['dupIds'], 'noName', r['noName'], 'noAlt', r['noAlt'][:5])


with sync_playwright() as p:
    b = p.chromium.launch()
    for name, url, w, h in [
        ('home', audit.BASE, 390, 844),
        ('parent-today', audit.link('rday12', 'sponsor', s12), 390, 844),
        ('child-today', audit.link('rday12', 'challenger', c12), 390, 844),
        ('receipt', audit.link('rreceipt', 'sponsor', srcp, 'receipt'), 390, 844),
        ('receipt-360', audit.link('rreceipt', 'sponsor', srcp, 'receipt'), 360, 800),
    ]:
        ctx = b.new_context(viewport={'width': w, 'height': h}, locale='ko-KR', device_scale_factor=2,
                            has_touch=True, is_mobile=True, timezone_id='Asia/Seoul')
        ctx.route('**supabase.co/**', audit.handle_route)
        pg = ctx.new_page()
        pg.goto(url, wait_until='load')
        pg.wait_for_timeout(1500)
        show(pg, name)
        for t in ('settle', 'contract'):
            if pg.query_selector(f'[data-act="tab"][data-tab="{t}"]'):
                pg.click(f'[data-act="tab"][data-tab="{t}"]')
                pg.wait_for_timeout(500)
                show(pg, name + '-' + t)
        ctx.close()
    b.close()
