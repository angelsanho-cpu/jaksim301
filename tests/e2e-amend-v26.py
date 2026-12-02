"""작심삼공일 v2.6 검증 — 부모·아이 두 기기로 조건 수정 제안 → 비교 카드 → 수락/취소 → 잠금.

준비: pip install playwright (Chromium 설치) · 실행:
    python3 tests/e2e-amend-v26.py                 # 로컬 정적 서버(8771)로
    JAKSIM_LIVE=1 python3 tests/e2e-amend-v26.py   # 배포된 GitHub Pages로 (같은 파일)
node 가 없는 환경에서도 돌도록 Python Playwright 로 썼다. 스크린샷은 reports/jaksim-v26/.

· 390×844 · ko-KR · demo301 은 건드리지 않는다 (목 서버가 demo301 요청을 거절/기록)
· 목 서버는 supabase/jaksim301_v24_secure.sql 의 jaksim_push 규칙(역할·승인 전 조건·항목 범위)을 그대로 옮겨
  앱이 서버 규칙과 함께 동작하는지 본다.
"""
import json, os, re, sys, time, threading, http.server, socketserver, functools
from playwright.sync_api import sync_playwright

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.normpath(os.path.join(REPO, '..', 'reports', 'jaksim-v26'))
PORT = 8771
LIVE = os.environ.get('JAKSIM_LIVE') == '1'
BASE = 'https://angelsanho-cpu.github.io/jaksim301/index.html' if LIVE else f'http://127.0.0.1:{PORT}/index.html'
ORIGIN = 'https://angelsanho-cpu.github.io/jaksim301/' if LIVE else f'http://127.0.0.1:{PORT}/'
os.makedirs(OUT, exist_ok=True)

LOG = []
OK = 0
BAD = 0
def check(cond, msg):
    global OK, BAD
    if cond:
        OK += 1; print('  ✓', msg, flush=True)
    else:
        BAD += 1; print('  ✗', msg, flush=True)
def log(*a): print(*a, flush=True)

# ---------------------------------------------------------------- 목 서버 (SQL 규칙 이식)
ROOMS = {}          # id -> {'c':token,'s':token,'ops':[...]}
RESTROOMS = {}      # SQL 미적용(테이블 폴백) 방 -> ops 리스트
REST_MODE = {'on': False}
REQUESTS = []       # (method, path, body)

CH = {'check','skip','undo','nudge','sign','received','amend_propose','amend_accept','amend_reject'}
SP = {'reward','reward-undo','consent','reset','nudge','sign','cheer','amend_propose','amend_accept','amend_reject'}

def mock_push(room, token, ops):
    base = str(room).split('~')[0]
    r = ROOMS.get(base)
    if not r: return {'ok': False, 'err': 'denied'}
    role = 'challenger' if token == r['c'] else ('sponsor' if token == r['s'] else None)
    if role is None: return {'ok': False, 'err': 'denied'}
    v_ops = list(r['ops']); add = []; dropped = 0
    signed = len({o.get('role') for o in v_ops if o.get('k') == 'sign'})
    hasrec = any(o.get('k') in ('check', 'skip') for o in v_ops)
    for o in (ops or []):
        if not isinstance(o, dict) or not o.get('id'): dropped += 1; continue
        if any(x.get('id') == o['id'] for x in v_ops) or any(x.get('id') == o['id'] for x in add): continue
        k = o.get('k')
        if k not in (CH if role == 'challenger' else SP): dropped += 1; continue
        o = dict(o)
        if k in ('amend_propose', 'amend_accept', 'amend_reject'):
            if hasrec or signed >= 2: dropped += 1; continue
            if k == 'amend_propose':
                n = sum(1 for x in v_ops if x.get('k') == 'amend_propose')
                if n >= 12: dropped += 1; continue
                v = o.get('v')
                if not isinstance(v, dict): dropped += 1; continue
                goal = str(v.get('goal', '')); bonus = str(v.get('bonus', '')); note = str(v.get('note', ''))
                if not (1 <= len(goal) <= 40) or len(bonus) > 30 or len(note) > 60: dropped += 1; continue
                if not re.fullmatch(r'[0-9]{1,6}', str(v.get('perDay', ''))) or not re.fullmatch(r'[0-9]{1,2}', str(v.get('passDays', ''))): dropped += 1; continue
                if not (1000 <= int(v['perDay']) <= 100000) or not (1 <= int(v['passDays']) <= 30): dropped += 1; continue
                o['by'] = role
                o['v'] = {'goal': goal, 'perDay': int(v['perDay']), 'passDays': int(v['passDays']),
                          'bonus': bonus, 'note': note}
            else:
                ref = str(o.get('ref', ''))
                prop = next((x for x in v_ops if x.get('k') == 'amend_propose' and x.get('id') == ref), None)
                if not prop: dropped += 1; continue
                if any(x.get('k') in ('amend_accept', 'amend_reject') and x.get('ref') == ref for x in v_ops): dropped += 1; continue
                if k == 'amend_accept' and (prop.get('by') or prop.get('r')) == role: dropped += 1; continue
                o['ref'] = ref; o['by'] = role
        o['r'] = role
        add.append(o)
    r['ops'].extend(add)
    return {'ok': True, 'added': len(add), 'dropped': dropped}

def mock_rpc(name, body):
    if REST_MODE['on']:
        return {'__nofunc': True}
    if name == 'jaksim_create_room':
        room = body.get('p_room')
        if room in ROOMS: return {'ok': False, 'err': 'exists'}
        ROOMS[room] = {'c': body.get('p_c'), 's': body.get('p_s'), 'ops': list(body.get('p_ops') or [])}
        return {'ok': True}
    if name == 'jaksim_pull':
        room = str(body.get('p_room')).split('~')[0]
        r = ROOMS.get(room)
        if not r: return {'ok': False, 'err': 'missing'}
        tk = body.get('p_token')
        if tk not in (r['c'], r['s']): return {'ok': False, 'err': 'token'}
        return {'ok': True, 'ops': r['ops']}
    if name == 'jaksim_push':
        return mock_push(body.get('p_room'), body.get('p_token'), body.get('p_ops'))
    if name == 'jaksim_track':
        return {'ok': True}
    if name in ('jaksim_delete_photo', 'jaksim_delete_photos', 'jaksim_delete_room', 'jaksim_claim'):
        return {'ok': True}
    return {'ok': False, 'err': 'nofunc'}

def handle_route(route):
    req = route.request
    u = req.url
    hdr = {'access-control-allow-origin': '*'}
    if req.method == 'OPTIONS':
        return route.fulfill(status=200, headers={**hdr, 'access-control-allow-headers': '*',
                                                  'access-control-allow-methods': '*'}, body='')
    m = re.search(r'/rest/v1/rpc/(\w+)', u)
    if m:
        try:
            body = json.loads(req.post_data or '{}')
        except Exception:
            body = {}
        REQUESTS.append((m.group(1), body.get('p_room')))
        res = mock_rpc(m.group(1), body)
        if res.get('__nofunc'):
            return route.fulfill(status=404, headers={**hdr, 'content-type': 'application/json'},
                                 body=json.dumps({'code': 'PGRST202', 'message': 'Could not find the function'}))
        return route.fulfill(status=200, headers={**hdr, 'content-type': 'application/json'},
                             body=json.dumps(res))
    # 예전 표(테이블) REST 폴백
    t = re.search(r'/rest/v1/jaksim301_rooms', u)
    if t:
        if req.method == 'GET':
            mm = re.search(r'id=eq\.([^&]+)', u)
            rid = mm.group(1) if mm else ''
            rid = rid.replace('%7E', '~')
            return route.fulfill(status=200, headers={**hdr, 'content-type': 'application/json'},
                                 body=json.dumps([{'ops': RESTROOMS[rid]}] if rid in RESTROOMS else []))
        if req.method == 'PATCH':
            mm = re.search(r'id=eq\.([^&]+)', u)
            rid = (mm.group(1) if mm else '').replace('%7E', '~')
            body = json.loads(req.post_data or '{}')
            RESTROOMS[rid] = body.get('ops', [])
            return route.fulfill(status=200, headers=hdr, body='')
        if req.method == 'POST':
            body = json.loads(req.post_data or '{}')
            RESTROOMS[body.get('id')] = body.get('ops', [])
            return route.fulfill(status=201, headers=hdr, body='')
    return route.fulfill(status=401, headers={**hdr, 'content-type': 'application/json'},
                         body=json.dumps({'message': 'mocked'}))

# ---------------------------------------------------------------- 정적 서버
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass

def serve():
    socketserver.TCPServer.allow_reuse_address = True
    httpd = socketserver.TCPServer(('127.0.0.1', PORT), functools.partial(Quiet, directory=REPO))
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd

def device(b, name):
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, locale='ko-KR',
                        device_scale_factor=2, permissions=['clipboard-read', 'clipboard-write'])
    ctx.route('**supabase.co/**', handle_route)
    pg = ctx.new_page()
    pg.errs = []
    pg.on('pageerror', lambda e: pg.errs.append(f'{name} pageerror: {e}'))
    pg.on('console', lambda m: pg.errs.append(f'{name} console: {m.text}')
          if (m.type == 'error' and 'Failed to load resource' not in m.text) else None)
    return ctx, pg

def smoke(pg, label):
    r = pg.evaluate("""() => {
      const bad = [];
      const over = [];
      document.querySelectorAll('body *').forEach(el => {
        const cs = getComputedStyle(el);
        if (!el.getClientRects().length) return;
        const fs = parseFloat(cs.fontSize);
        const own = Array.from(el.childNodes).some(n => n.nodeType === 3 && n.textContent.trim());
        if (own && fs < 11) bad.push(el.tagName + '.' + el.className + ' ' + fs + 'px "' + el.textContent.trim().slice(0,16) + '"');
        if (el.scrollWidth - el.clientWidth > 1 && cs.overflowX === 'visible') over.push(el.tagName + '.' + el.className);
      });
      return {bad, over, scrollW: document.documentElement.scrollWidth, errs: window.__errs || []};
    }""")
    check(len(r['bad']) == 0, f'{label}: 11px 미만 글자 0' + ('' if not r['bad'] else ' → ' + str(r['bad'][:4])))
    check(r['scrollW'] <= 390, f'{label}: 문서 가로 넘침 없음 (scrollWidth={r["scrollW"]})')
    check(len(r['errs']) == 0, f'{label}: JS 오류 0' + ('' if not r['errs'] else ' → ' + str(r['errs'][:3])))
    return r

def body(pg): return pg.inner_text('body')

def main():
    if not LIVE:
        serve()
    with sync_playwright() as p:
        b = p.chromium.launch()
        errs_all = []

        log('A. 부모(응원자)가 계약서를 만든다 — 하루 10,000원 · 체크 인증')
        mom_ctx, mom = device(b, 'mom')
        mom.goto(BASE + '?new=1&theme=photo', wait_until='load')
        mom.wait_for_timeout(700)
        mom.click('button[data-act="verify"][data-verify="check"]')
        mom.click('button[data-act="startday"][data-start="0"]')
        mom.click('button[data-act="consent-toggle"]')
        mom.fill('#nameChallenger', '지우')
        mom.fill('#nameSponsor', '엄마')
        mom.click('button[data-act="create-nosig"]')
        mom.wait_for_selector('.link-box', timeout=8000)
        link = mom.inner_text('.link-box').strip()
        room = re.search(r'room=([^&#]+)', link).group(1)
        log('   방:', room, '| 초대 링크:', link.replace('#k=', '#k=…')[:90])
        check(room in ROOMS, '목 서버에 방이 만들어짐')
        mom.click('button[data-act="enter-room"]')
        mom.wait_for_timeout(1500)
        check('엄마의 화면' in body(mom), '부모는 응원자 화면으로 입장')

        log('B. 아이가 초대 링크로 들어온다')
        kid_ctx, kid = device(b, 'kid')
        kid.goto(link.replace('https://angelsanho-cpu.github.io/jaksim301/', ORIGIN), wait_until='load')
        kid.wait_for_timeout(1800)
        check('지우의 화면' in body(kid), '아이는 도전자 화면')
        kid.click('button[data-act="tab"][data-tab="contract"]')
        kid.wait_for_timeout(400)
        check(kid.query_selector('[data-act="amend-open"]') is not None, '아이 계약서 탭: [조건 수정 제안하기] 보임')

        log('C. 아이가 조건 수정을 제안한다 (약속·하루 2만원·성공 25일·보너스·한마디)')
        kid.click('[data-act="amend-open"]')
        kid.wait_for_timeout(400)
        check(kid.query_selector('#amGoal') is not None, '제안 시트가 열림')
        kid.fill('#amGoal', '매일 책 30분 읽기')
        kid.click('#sheet .chip[data-act="amend-amt"][data-amt="20000"]')
        kid.wait_for_timeout(250)
        kid.click('#sheet .chip[data-act="amend-pass"][data-pass="25"]')
        kid.wait_for_timeout(250)
        kid.fill('#amBonus', '치킨 한 마리')
        kid.fill('#amNote', '30분으로 늘리면 2만원 줄게')
        kid.wait_for_timeout(150)
        kid.screenshot(path=f'{OUT}/v26-amend-sheet.png')
        kid.click('[data-act="amend-send"]')
        kid.wait_for_timeout(1200)
        check('기다리고 있어요' in body(kid), '보낸 사람 화면: 상대 확인을 기다리는 중')
        kid.click('button[data-act="tab"][data-tab="contract"]')
        kid.wait_for_timeout(400)
        check(kid.query_selector('[data-act="amend-cancel"]') is not None, '보낸 사람: [제안 취소] 버튼')
        kid.locator('.amend-card').screenshot(path=f'{OUT}/v26-amend-waiting.png')
        prop = [o for o in ROOMS[room]['ops'] if o.get('k') == 'amend_propose']
        check(len(prop) == 1 and prop[0]['v']['perDay'] == 20000 and prop[0]['v']['passDays'] == 25
              and prop[0].get('r') == 'challenger', '서버에 제안 1건 저장(작성자=도전자, 2만원·25일)')

        log('D. 부모(엄마) 화면에 비교 카드가 뜬다')
        mom.wait_for_timeout(5000)
        t = body(mom)
        check('계약 수정을 제안했어요' in t, '오늘 탭: "지우가 계약 수정을 제안했어요" 카드')
        check('20,000원' in t and '5,000원' in t, '기존 5천원 → 제안 2만원 비교 표시')
        check('매일 책 30분 읽기' in t and '치킨 한 마리' in t, '약속·보너스 제안값 표시')
        check('30분으로 늘리면 2만원 줄게' in t, '제안 한마디 표시')
        mom.locator('.amend-card').screenshot(path=f'{OUT}/v26-amend-propose-card.png')
        mom.screenshot(path=f'{OUT}/v26-amend-propose.png')
        log('   스크린샷:', f'{OUT}/v26-amend-propose.png')

        log('E. 아이가 제안을 취소하면 부모 카드가 사라진다')
        kid.wait_for_timeout(200)
        kid.click('[data-act="amend-cancel"]')
        kid.wait_for_timeout(800)
        mom.wait_for_timeout(5200)
        check('계약 수정을 제안했어요' not in body(mom), '취소 뒤 부모 화면에서 카드 사라짐')
        rej = [o for o in ROOMS[room]['ops'] if o.get('k') == 'amend_reject']
        check(len(rej) == 1 and rej[0].get('r') == 'challenger', '서버에 취소(amend_reject) 기록')

        log('F. 아이가 다시 제안 → 부모가 수락')
        kid.click('[data-act="amend-open"]')
        kid.wait_for_timeout(300)
        kid.fill('#amGoal', '매일 책 30분 읽기')
        kid.click('#sheet .chip[data-act="amend-amt"][data-amt="20000"]')
        kid.wait_for_timeout(200)
        kid.click('#sheet .chip[data-act="amend-pass"][data-pass="25"]')
        kid.wait_for_timeout(200)
        kid.fill('#amBonus', '치킨 한 마리')
        kid.fill('#amNote', '30분으로 늘리면 2만원 줄게')
        kid.click('[data-act="amend-send"]')
        kid.wait_for_timeout(1000)
        mom.wait_for_timeout(5200)
        check('좋아요, 바꿀게요' in body(mom), '부모 화면에 [좋아요, 바꿀게요] 버튼')
        mom.click('[data-act="amend-accept"]')
        mom.wait_for_timeout(1200)
        mom.click('button[data-act="tab"][data-tab="contract"]')
        mom.wait_for_timeout(500)
        t = body(mom)
        check('조건 수정 1회 반영됨' in t, '계약서 카드: 조건 수정 1회 반영 표시')
        check('매일 책 30분 읽기' in t and '20,000원' in t and '25일' in t and '치킨 한 마리' in t,
              '수락 즉시 부모 화면 계약 조건 반영(약속·금액·성공기준·보너스)')
        check('하루 20,000원' in t and '30일 중 25일' in t, '계약서 조항 2·3번도 새 값')
        acc = [o for o in ROOMS[room]['ops'] if o.get('k') == 'amend_accept']
        check(len(acc) == 1 and acc[0].get('r') == 'sponsor', '서버에 수락 기록(작성자=응원자)')
        mom.screenshot(path=f'{OUT}/v26-amend-accept.png')
        mom.locator('.contract-card').screenshot(path=f'{OUT}/v26-amend-accept-card.png')
        log('   스크린샷:', f'{OUT}/v26-amend-accept.png')

        log('G. 아이 쪽에도 같은 조건이 반영되는가')
        kid.wait_for_timeout(5200)
        kid.click('button[data-act="tab"][data-tab="contract"]')
        kid.wait_for_timeout(400)
        t2 = body(kid)
        check('매일 책 30분 읽기' in t2 and '20,000원' in t2 and '치킨 한 마리' in t2, '아이 화면도 새 조건')

        log('H. 인증이 시작되면 조건 수정은 잠긴다')
        kid.click('button[data-act="tab"][data-tab="contract"]')
        kid.wait_for_timeout(300)
        kid.locator('.theme-sw button[data-theme="receipt"]').click()
        kid.wait_for_timeout(600)
        smoke(kid, '아이 계약서(영수증 테마)')
        kid.locator('.contract-card').screenshot(path=f'{OUT}/v26-amend-receipt.png')
        kid.locator('.theme-sw button[data-theme="photo"]').click()
        kid.wait_for_timeout(500)
        kid.click('button[data-act="tab"][data-tab="today"]')
        kid.wait_for_timeout(300)
        kid.click('[data-act="check"]')
        kid.wait_for_timeout(600)
        if kid.query_selector('#submitCheck'):
            kid.click('#submitCheck')
        kid.wait_for_timeout(1500)
        mom.wait_for_timeout(5200)
        kid.click('button[data-act="tab"][data-tab="contract"]')
        kid.wait_for_timeout(400)
        check(kid.query_selector('[data-act="amend-open"]') is None, '아이 화면: 제안 버튼 잠김')
        check('조건 수정이 잠겼어요' in body(kid), '아이 화면: 잠금 안내 문구')
        kid.locator('.amend-lock').screenshot(path=f'{OUT}/v26-amend-locked.png')
        mom.click('button[data-act="tab"][data-tab="contract"]')
        mom.wait_for_timeout(400)
        check(mom.query_selector('[data-act="amend-open"]') is None, '부모 화면: 제안 버튼 잠김')

        log('I. UI 스모크 · 오염 확인')
        smoke(mom, '부모 계약서')
        smoke(kid, '아이 계약서')
        check('demo301' not in ROOMS, '데모 방(demo301)은 서버에 쓰이지 않음')
        check(all(r != 'demo301' for _, r in REQUESTS), 'demo301 RPC 요청 0건')
        check(all(o.get('k') not in ('amend_propose', 'amend_accept', 'amend_reject')
                  for o in ROOMS[room]['ops'] if o.get('r') is None and o.get('k', '').startswith('amend')),
              '수정 이벤트는 모두 서버가 작성자(r)를 도장 찍음')
        errs_all += mom.errs + kid.errs
        check(len(errs_all) == 0, '브라우저 JS 오류 0' + ('' if not errs_all else ' → ' + str(errs_all[:3])))

        log('J. SQL 미적용(테이블 폴백) 상태에서도 같은 흐름')
        mom_ctx.close(); kid_ctx.close()
        REST_MODE['on'] = True
        m2ctx, m2 = device(b, 'mom2')
        m2.goto(BASE + '?new=1&theme=photo', wait_until='load')
        m2.wait_for_timeout(700)
        m2.click('button[data-act="verify"][data-verify="check"]')
        m2.click('button[data-act="startday"][data-start="0"]')
        m2.click('button[data-act="consent-toggle"]')
        m2.fill('#nameChallenger', '서준')
        m2.fill('#nameSponsor', '아빠')
        m2.click('button[data-act="create-nosig"]')
        m2.wait_for_selector('.link-box', timeout=8000)
        link2 = m2.inner_text('.link-box').strip()
        room2 = re.search(r'room=([^&#]+)', link2).group(1)
        check(room2 in RESTROOMS, 'SQL 없이 방이 표(테이블)에 저장됨')
        m2.click('button[data-act="enter-room"]')
        m2.wait_for_timeout(1500)
        check(m2.evaluate("window.__jaksim.Sync.adapter") == 'supabase', '앱은 폴백 표를 계속 쓴다')
        k2ctx, k2 = device(b, 'kid2')
        k2.goto(link2.replace('https://angelsanho-cpu.github.io/jaksim301/', ORIGIN), wait_until='load')
        k2.wait_for_timeout(1800)
        k2.click('button[data-act="tab"][data-tab="contract"]')
        k2.wait_for_timeout(400)
        k2.click('[data-act="amend-open"]')
        k2.wait_for_timeout(300)
        k2.fill('#amGoal', '영단어 20개 외우기')
        k2.fill('#amNote', '금액은 그대로 두고 약속만 바꿔요')
        k2.click('[data-act="amend-send"]')
        k2.wait_for_timeout(1200)
        m2.wait_for_timeout(5200)
        check('영단어 20개 외우기' in body(m2), '폴백 상태에서도 부모 화면에 제안 도착')
        m2.click('[data-act="amend-accept"]')
        m2.wait_for_timeout(1200)
        m2.click('button[data-act="tab"][data-tab="contract"]')
        m2.wait_for_timeout(400)
        check('영단어 20개 외우기' in body(m2) and '조건 수정 1회 반영됨' in body(m2),
              '폴백 상태에서도 수락 즉시 계약서 반영')
        k2.wait_for_timeout(5200)
        check('영단어 20개 외우기' in body(k2), '폴백 상태에서도 아이 화면에 반영')
        smoke(m2, '폴백 부모 계약서')

        log('K. 데모 방은 그대로 (서버 쓰기 없음 · 잠금 안내)')
        REST_MODE['on'] = False
        dctx, dp = device(b, 'demo')
        dp.goto(BASE + '?room=demo301&theme=photo', wait_until='load')
        dp.wait_for_timeout(2500)
        check('데모' in body(dp), '데모 방이 열린다')
        dp.click('button[data-act="tab"][data-tab="contract"]')
        dp.wait_for_timeout(500)
        check(dp.query_selector('[data-act="amend-open"]') is None, '데모(이미 12일 인증)는 제안 잠김')
        check('조건 수정이 잠겼어요' in body(dp), '데모: 잠금 안내')
        smoke(dp, '데모 계약서')
        check(len([1 for n, r in REQUESTS if r == 'demo301']) == 0, '데모에서 서버 요청 0건')
        errs_all += m2.errs + k2.errs + dp.errs
        check(len(errs_all) == 0, '브라우저 JS 오류 0 (전체)' + ('' if not errs_all else ' → ' + str(errs_all[:3])))

        log('\n결과:', OK, '통과 /', BAD, '실패')
        b.close()
    return 0 if BAD == 0 else 1

if __name__ == '__main__':
    sys.exit(main())
