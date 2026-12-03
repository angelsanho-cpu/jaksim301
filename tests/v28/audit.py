"""작심삼공일 v2.7 정밀 점검 — 부모·아이 2모드 × 5회 이상, 포토·영수증 테마, 390·360 화면.

실행:
    LD_LIBRARY_PATH=/workspace/.local/sysroot/usr/lib/x86_64-linux-gnu \
      python3 tests/v28/audit.py

· 로컬 정적 서버(8781) + Supabase 목 서버(v2.7 SQL 규칙: 토큰·역할·ts·소급 범위)
· 각 화면마다: JS 오류, 12px 미만 글자, input 16px, 터치 44px, 가로 넘침,
  잘린 글자, 대비 4.5:1, 접근 이름, 중복 id, 이미지 alt, 하단 탭 가림
· 결과: reports/jaksim-v28/audit/report.json + 화면 캡처
"""
import json, os, re, sys, time, threading, http.server, socketserver, functools, datetime as dt

def dkey(offset=0):
    return (dt.date.today() + dt.timedelta(days=offset)).isoformat()
from playwright.sync_api import sync_playwright

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.normpath(os.path.join(REPO, '..', 'reports', 'jaksim-v28', 'audit'))
PORT = 8781
BASE = f'http://127.0.0.1:{PORT}/index.html'
ORIGIN = f'http://127.0.0.1:{PORT}/'
os.makedirs(OUT, exist_ok=True)

OK = 0
BAD = 0
ISSUES = {}          # key -> {count, where[], sample}
CHECKS = []


def check(cond, msg, issue=None, where='', sample=''):
    global OK, BAD
    if cond:
        OK += 1
    else:
        BAD += 1
        if issue:
            it = ISSUES.setdefault(issue, {'count': 0, 'where': [], 'sample': ''})
            it['count'] += 1
            if where and where not in it['where'] and len(it['where']) < 8:
                it['where'].append(where)
            if sample and not it['sample']:
                it['sample'] = sample
        print('  ✗', msg, flush=True)
    CHECKS.append((bool(cond), msg))


def log(*a):
    print(*a, flush=True)


# ------------------------------------------------------------------ 목 서버
ROOMS = {}
PHOTOS = {}
REQ = []
CH = {'check', 'skip', 'undo', 'nudge', 'sign', 'received', 'amend_propose', 'amend_accept', 'amend_reject'}
SP = {'reward', 'reward-undo', 'consent', 'reset', 'nudge', 'sign', 'cheer', 'amend_propose', 'amend_accept', 'amend_reject'}
NOW_OFFSET = {'ms': 0}


def stamp(ops):
    now = int(time.time() * 1000)
    for o in ops or []:
        if isinstance(o, dict) and not o.get('ts'):
            o['ts'] = now + NOW_OFFSET['ms']
    return ops


def mock_push(room, token, ops):
    base = str(room).split('~')[0]
    r = ROOMS.get(base)
    if not r:
        return {'ok': False, 'err': 'missing'}
    if '~p~' in str(room):
        if token not in (r['c'], r['s']):
            return {'ok': False, 'err': 'token'}
        PHOTOS[str(room)] = ops
        return {'ok': True, 'added': len(ops or []), 'dropped': 0}
    role = 'challenger' if token == r['c'] else ('sponsor' if token == r['s'] else None)
    if role is None:
        return {'ok': False, 'err': 'token'}
    v_ops = list(r['ops'])
    add = []
    dropped = 0
    signed = len({o.get('role') for o in v_ops if o.get('k') == 'sign'})
    for o in (ops or []):
        if not isinstance(o, dict) or not o.get('id'):
            dropped += 1
            continue
        if any(x.get('id') == o['id'] for x in v_ops) or any(x.get('id') == o['id'] for x in add):
            continue
        k = o.get('k')
        if k not in (CH if role == 'challenger' else SP):
            dropped += 1
            continue
        o = dict(o)
        o['r'] = role
        if o.get('t') and o['t'] > 1e12:
            o['t'] = int(o['t'])
        if k in ('check', 'skip', 'undo', 'cheer') and o.get('date'):
            try:
                od = dt.date.fromisoformat(str(o['date']))
                if not (dt.date.today() - dt.timedelta(days=1) <= od <= dt.date.today() + dt.timedelta(days=1)):
                    dropped += 1
                    continue
            except Exception:
                dropped += 1
                continue
        o['ts'] = int(time.time() * 1000) + NOW_OFFSET['ms']
        add.append(o)
    r['ops'].extend(add)
    return {'ok': True, 'added': len(add), 'dropped': dropped}


def mock_rpc(name, body):
    if name == 'jaksim_create_room':
        room = body.get('p_room')
        if room in ROOMS:
            return {'ok': False, 'err': 'exists'}
        ROOMS[room] = {'c': body.get('p_c'), 's': body.get('p_s'), 'ops': stamp(list(body.get('p_ops') or []))}
        return {'ok': True}
    if name == 'jaksim_pull_since':
        room = str(body.get('p_room')).split('~')[0]
        r = ROOMS.get(room)
        if not r:
            return {'ok': False, 'err': 'missing'}
        if body.get('p_token') not in (r['c'], r['s']):
            return {'ok': False, 'err': 'token'}
        since = int(body.get('p_since') or 0)
        out = [o for o in r['ops'] if int(o.get('ts') or 0) > since]
        at = max([int(o.get('ts') or 0) for o in r['ops']] or [0])
        if not out:
            return {'ok': True, 'unchanged': True, 'now': int(time.time() * 1000) + NOW_OFFSET['ms'], 'at': at}
        return {'ok': True, 'ops': out, 'now': int(time.time() * 1000) + NOW_OFFSET['ms'], 'at': at}
    if name == 'jaksim_pull':
        rid = str(body.get('p_room'))
        room = rid.split('~')[0]
        r = ROOMS.get(room)
        if not r:
            return {'ok': False, 'err': 'missing'}
        if body.get('p_token') not in (r['c'], r['s']):
            return {'ok': False, 'err': 'token'}
        if '~p~' in rid:
            return {'ok': True, 'ops': PHOTOS.get(rid, []), 'now': int(time.time() * 1000) + NOW_OFFSET['ms']}
        return {'ok': True, 'ops': r['ops'], 'now': int(time.time() * 1000) + NOW_OFFSET['ms']}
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
        REQ.append((m.group(1), body.get('p_room')))
        res = mock_rpc(m.group(1), body)
        return route.fulfill(status=200, headers={**hdr, 'content-type': 'application/json'},
                             body=json.dumps(res))
    if '/rest/v1/' in u:
        mm = re.search(r'id=eq\.([^&]+)', u)
        rid = (mm.group(1) if mm else '').replace('%7E', '~')
        if req.method == 'GET':
            rows = []
            if rid in ROOMS:
                rows = [{'ops': ROOMS[rid]['ops']}]
            return route.fulfill(status=200, headers={**hdr, 'content-type': 'application/json'}, body=json.dumps(rows))
        if req.method == 'PATCH':
            try:
                b = json.loads(req.post_data or '{}')
            except Exception:
                b = {}
            if rid in ROOMS:
                ROOMS[rid]['ops'] = b.get('ops', [])
            return route.fulfill(status=200, headers=hdr, body='')
        if req.method == 'POST':
            try:
                b = json.loads(req.post_data or '{}')
            except Exception:
                b = {}
            ROOMS[b.get('id')] = {'c': '', 's': '', 'ops': b.get('ops', [])}
            return route.fulfill(status=201, headers=hdr, body='')
    return route.fulfill(status=401, headers={**hdr, 'content-type': 'application/json'}, body='{}')


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def serve():
    socketserver.TCPServer.allow_reuse_address = True
    httpd = socketserver.TCPServer(('127.0.0.1', PORT), functools.partial(Quiet, directory=REPO))
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd


# ------------------------------------------------------------------ 진단
AUDIT_JS = r"""
() => {
  const vis = el => {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const ownText = el => Array.from(el.childNodes).some(n => n.nodeType === 3 && n.textContent.trim());
  const path = el => {
    let p = el.tagName.toLowerCase();
    if (el.id) p += '#' + el.id;
    if (el.className && typeof el.className === 'string') p += '.' + el.className.trim().split(/\s+/).slice(0,2).join('.');
    return p;
  };
  const out = {small: [], inputs: [], tap: [], clip: [], contrast: [], noName: [], noAlt: [],
               dupIds: [], over: [], headings: [], scrollW: 0, docW: document.documentElement.clientWidth,
               tabbarTop: null, lastBottom: null, count: 0, texts: 0};

  out.scrollW = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth);
  const seen = {};
  document.querySelectorAll('[id]').forEach(el => { seen[el.id] = (seen[el.id] || 0) + 1; });
  Object.keys(seen).forEach(k => { if (seen[k] > 1) out.dupIds.push(k + '×' + seen[k]); });

  const parse = c => {
    const m = String(c).match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/);
    if (!m) return null;
    return [ +m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4] ];
  };
  const lum = rgb => {
    const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
  };
  const bgOf = el => {
    let n = el, stack = [];
    while (n && n.nodeType === 1) {
      const cs = getComputedStyle(n);
      if (cs.backgroundImage && cs.backgroundImage !== 'none') return null;
      const c = parse(cs.backgroundColor);
      if (c && c[3] >= 0.85) {
        // 위에 반투명 레이어가 있으면 합성
        for (let i = stack.length - 1; i >= 0; i--) {
          const t = stack[i];
          c[0] = c[0] * (1 - t[3]) + t[0] * t[3];
          c[1] = c[1] * (1 - t[3]) + t[1] * t[3];
          c[2] = c[2] * (1 - t[3]) + t[2] * t[3];
        }
        return c;
      }
      if (c && c[3] > 0.05) stack.push(c);
      n = n.parentElement;
    }
    return null;
  };
  const ratio = (a, b) => {
    const l1 = lum(a), l2 = lum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };

  document.querySelectorAll('body *').forEach(el => {
    if (!vis(el)) return;
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    out.count++;
    // 글자 크기 (<12px) — 실제 글자를 가진 요소만
    if (ownText(el)) {
      out.texts++;
      const fs = parseFloat(cs.fontSize);
      const txt = el.textContent.trim().slice(0, 30);
      if (fs < 12) out.small.push({el: path(el), fs: fs, text: txt});
      // 대비
      const fg = parse(cs.color), bg = bgOf(el);
      if (fg && bg && fg[3] > 0.5 && txt) {
        const cr = ratio([fg[0], fg[1], fg[2]], [bg[0], bg[1], bg[2]]);
        const large = fs >= 24 || (fs >= 18.66 && parseInt(cs.fontWeight) >= 700) || (fs >= 18 && parseInt(cs.fontWeight) >= 700);
        if (cr < (large ? 3.0 : 4.5)) out.contrast.push({el: path(el), r: Math.round(cr*100)/100, fs: fs, text: txt});
      }
    }
    // 입력칸 16px
    if (el.matches('input, textarea, select')) {
      if (el.type !== 'checkbox' && el.type !== 'radio' && el.type !== 'hidden') {
        const fs = parseFloat(cs.fontSize);
        if (fs < 16) out.inputs.push({el: path(el), fs: fs, type: el.type});
      }
    }
    // 터치 44px
    if (el.matches('button, a[href], [data-act], [role="button"], [role="checkbox"], select, input[type="checkbox"], input[type="radio"]')) {
      if (r.width < 44 || r.height < 44) {
        const label = (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 24);
        out.tap.push({el: path(el), w: Math.round(r.width), h: Math.round(r.height), label: label});
      }
    }
    // 잘린 글자 (nowrap/hidden)
    if (ownText(el) && el.scrollWidth > el.clientWidth + 1 && /hidden|clip/.test(cs.overflowX)
        && cs.textOverflow !== 'ellipsis' && !el.classList.contains('sr-only')) {
      out.clip.push({el: path(el), sw: el.scrollWidth, cw: el.clientWidth, text: el.textContent.trim().slice(0, 30)});
    }
    // 접근 이름 없는 버튼/링크
    if (el.matches('button, a[href], [role="button"]')) {
      const nm = (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || '').trim();
      if (!nm) out.noName.push(path(el));
      const img = el.querySelector('img');
      if (img && img.getAttribute('alt') === null) out.noAlt.push(path(el) + ' img');
    }
    if (el.matches('img') && !el.hasAttribute('alt')) out.noAlt.push(path(el));
  });
  const h = Array.from(document.querySelectorAll('h1,h2,h3,h4')).map(x => x.tagName + ':' + x.textContent.trim().slice(0, 20));
  out.headings = h;
  const tb = document.querySelector('.tabbar');
  if (tb) out.tabbarTop = Math.round(tb.getBoundingClientRect().top);
  const last = document.querySelector('.tabbar') ? document.querySelector('.tabbar').previousElementSibling : null;
  if (last) out.lastBottom = Math.round(last.getBoundingClientRect().bottom + window.scrollY);
  return out;
}
"""


def diagnose(pg, label, shot=True, ignore_tap=()):
    r = pg.evaluate(AUDIT_JS)
    errs = pg.evaluate('window.__errs || []')
    if shot:
        pg.screenshot(path=os.path.join(OUT, slug(label) + '.png'))
    check(not errs, f'{label}: JS 오류 0', 'js-error', label, str(errs[:2]))
    small = [x for x in r['small'] if not any(s in x['el'] for s in ())][:8]
    check(not small, f'{label}: 12px 미만 글자 0', 'small-font', label, str(small))
    check(not r['inputs'], f'{label}: 입력칸 16px 이상', 'input-font', label, str(r['inputs'][:4]))
    taps = [x for x in r['tap'] if not any(s in x['label'] for s in ignore_tap)]
    check(not taps, f'{label}: 터치 44px 이상', 'tap-target', label, str(taps[:6]))
    check(r['scrollW'] <= r['docW'] + 1, f'{label}: 가로 넘침 없음 ({r["scrollW"]}/{r["docW"]})', 'h-overflow', label,
          f'{r["scrollW"]}>{r["docW"]}')
    clips = r['clip'][:6]
    check(not clips, f'{label}: 잘린 글자 0', 'text-clip', label, str(clips))
    cons = r['contrast'][:8]
    check(not cons, f'{label}: 대비 4.5:1 이상', 'contrast', label, str(cons))
    check(not r['noName'], f'{label}: 버튼 접근 이름', 'no-name', label, str(r['noName'][:4]))
    check(not r['noAlt'], f'{label}: 이미지 alt', 'no-alt', label, str(r['noAlt'][:4]))
    check(not r['dupIds'], f'{label}: id 중복 없음', 'dup-id', label, str(r['dupIds'][:4]))
    return r


def slug(s):
    s = re.sub(r'[^0-9A-Za-z가-힣]+', '-', s).strip('-')
    return s[:80]


def body(pg):
    return pg.inner_text('body')


def mk_room(rid, cfg_extra=None, records=(), skips=(), cheers=(), nudges=(), rewards=(), signs=(), consents=(),
            amends=(), start_offset=0, per_day=10000, pass_days=27, verify='photo', theme='photo',
            names=('지우', '엄마'), goal='매일 책 30분 읽기', preset='parent', received=None, rounds=1):
    c = ('c_' + rid + '_' + 'x' * 24)[:40]
    s = ('s_' + rid + '_' + 'y' * 24)[:40]
    start = dkey(-start_offset)
    t0 = int(time.time() * 1000) - (start_offset + 1) * 86400000
    cfg = {'preset': preset, 'goal': goal, 'perDay': per_day, 'days': 30, 'verify': verify, 'passDays': pass_days,
           'bonus': '치킨 한 마리', 'names': {'challenger': names[0], 'sponsor': names[1]}, 'start': start,
           'createdAt': t0, 'theme': theme, 'v23': True, 'creator': 'sponsor', 'liveOnly': True, 'round': rounds,
           'allowAlbum': verify == 'photo', 'sigBy': '', 'sig': '', 'consent': {'t': t0, 'by': 'sponsor'}}
    if cfg_extra:
        cfg.update(cfg_extra)
    ops = [{'id': 'cfg-' + rid, 't': t0, 'ts': t0, 'k': 'config', 'v': cfg}]
    for i in records:
        d = dkey(-start_offset + (i - 1))
        ops.append({'id': f'{rid}-chk-{i}', 't': t0 + i * 86400000, 'ts': t0 + i * 86400000, 'k': 'check', 'date': d,
                    'memo': f'{i}일차 기록', 'hasPhoto': verify == 'photo', 'r': 'challenger'})
    for i in skips:
        d = dkey(-start_offset + (i - 1))
        ops.append({'id': f'{rid}-skip-{i}', 't': t0 + i * 86400000, 'ts': t0 + i * 86400000, 'k': 'skip', 'date': d, 'r': 'challenger'})
    for ci, (d, st, note) in enumerate(cheers):
        ops.append({'id': f'{rid}-cheer-{d}', 't': t0 + (10 + ci) * 3600000 + 20 * 86400000, 'ts': t0 + (10 + ci) * 3600000 + 20 * 86400000, 'k': 'cheer',
                    'date': d, 'st': st, 'note': note, 'r': 'sponsor'})
    for note in nudges:
        ops.append({'id': f'{rid}-nudge-{len(ops)}', 't': t0 + 3600000, 'ts': t0 + 3600000, 'k': 'nudge',
                    'from': 'sponsor', 'note': note, 'r': 'sponsor'})
    for kind, amt, note in rewards:
        ops.append({'id': f'{rid}-rew-{len(ops)}', 't': t0 + 20 * 86400000, 'ts': t0 + 20 * 86400000, 'k': 'reward',
                    'kind': kind, 'amount': amt, 'note': note, 'r': 'sponsor'})
    for role, sig in signs:
        ops.append({'id': f'{rid}-sign-{role}', 't': t0 + 5, 'ts': t0 + 5, 'k': 'sign', 'role': role, 'sig': sig, 'r': role})
    for t in consents:
        ops.append({'id': f'{rid}-consent', 't': t, 'ts': t, 'k': 'consent', 'r': 'sponsor'})
    if received:
        ops.append({'id': f'{rid}-received', 't': t0 + 21 * 86400000, 'ts': t0 + 21 * 86400000, 'k': 'received',
                    'amount': received, 'r': 'challenger'})
    ROOMS[rid] = {'c': c, 's': s, 'ops': ops}
    return c, s


def link(rid, role, tok, theme='photo'):
    return BASE + f'?room={rid}&role={role}&theme={theme}#k={tok}'


def device(b, name, w=390, h=844, dpr=2, offline=None, delay=None, skew_ms=None, color_scheme='dark'):
    ctx = b.new_context(viewport={'width': w, 'height': h}, locale='ko-KR', device_scale_factor=dpr,
                        permissions=['clipboard-read', 'clipboard-write'], timezone_id='Asia/Seoul',
                        color_scheme=color_scheme)
    ctx.route('**supabase.co/**', handle_route)
    if skew_ms:
        ctx.add_init_script(f"""
          (() => {{ const off = {skew_ms}; const D = Date; 
            function Fake(...a) {{ return a.length ? new D(...a) : new D(D.now() + off); }}
            Fake.prototype = D.prototype; Fake.now = () => D.now() + off; Fake.parse = D.parse; Fake.UTC = D.UTC;
            Fake.prototype.constructor = Fake;
            window.Date = Fake; }})();
        """)
    pg = ctx.new_page()
    pg.errs = []
    pg.on('pageerror', lambda e: pg.errs.append(f'{name} pageerror: {e}'))
    pg.on('console', lambda m: pg.errs.append(f'{name} console: {m.text}')
          if (m.type == 'error' and 'Failed to load resource' not in m.text) else None)
    return ctx, pg


def go(pg, url, wait=1200):
    pg.goto(url, wait_until='load')
    pg.wait_for_timeout(wait)
    return pg


def tab(pg, name):
    pg.click(f'button[data-act="tab"][data-tab="{name}"]')
    pg.wait_for_timeout(450)


def scroll_bottom(pg):
    pg.evaluate('window.scrollTo(0, document.body.scrollHeight)')
    pg.wait_for_timeout(300)


# ------------------------------------------------------------------ 세션
def main():
    serve()
    rep = {}
    with sync_playwright() as p:
        b = p.chromium.launch()

        # ============ 부모 모드 ============
        log('\n[P1] 부모 — 홈 · 계약 만들기(프리셋·직접 입력·보상) · 서명 · 초대 링크')
        ctx, pg = device(b, 'P1')
        go(pg, BASE + '?theme=photo')
        diagnose(pg, 'P1-01-부모홈-포토')
        pg.click('[data-act="new"]')
        pg.wait_for_timeout(500)
        diagnose(pg, 'P1-02-계약만들기-기본')
        # 직접 입력 금액
        pg.click('[data-act="amount"][data-amt="custom"]')
        pg.wait_for_timeout(300)
        if pg.query_selector('#customAmt'):
            pg.fill('#customAmt', '15000')
        pg.fill('#goalInput', '매일 책 30분 읽기')
        pg.fill('#nameChallenger', '지우')
        pg.fill('#nameSponsor', '엄마')
        pg.fill('#bonusInput', '치킨 한 마리')
        pg.wait_for_timeout(200)
        diagnose(pg, 'P1-03-계약만들기-입력후')
        # 서명 캔버스
        if pg.query_selector('#sig'):
            box = pg.query_selector('#sig').bounding_box()
            if box:
                pg.mouse.move(box['x'] + 20, box['y'] + box['height'] / 2)
                pg.mouse.down()
                for i in range(8):
                    pg.mouse.move(box['x'] + 20 + i * 18, box['y'] + box['height'] / 2 + (10 if i % 2 else -10))
                pg.mouse.up()
        pg.click('[data-act="consent-toggle"]')
        pg.wait_for_timeout(200)
        pg.click('[data-act="create"]')
        pg.wait_for_timeout(1500)
        if not pg.query_selector('.link-box'):
            pg.click('[data-act="create-nosig"]')
            pg.wait_for_timeout(2000)
        diagnose(pg, 'P1-04-계약생성-링크')
        room1 = None
        mm = re.search(r'room=([^&#\s]+)', body(pg))
        if mm:
            room1 = mm.group(1)
        log('   방:', room1)
        ctx.close()

        # 공통 방들
        c12, s12 = mk_room('rday12', records=list(range(1, 12)), skips=[5, 9], start_offset=12,
                           cheers=[(dkey(-2), 'best', '집중력 최고!')],
                           nudges=['오늘도 화이팅'], goal='매일 책 30분 읽기')
        cfin, sfin = mk_room('rfin', records=list(range(1, 31)), start_offset=30, rewards=[('full', 300000, '수고했어')],
                             received=300000, goal='30일 줄넘기 1000개', per_day=10000)
        cpart, spart = mk_room('rpart', records=list(range(1, 13)), skips=[4], start_offset=20,
                               pass_days=25, goal='매일 영단어 20개 외우기', per_day=5000)
        crcp, srcp = mk_room('rreceipt', records=list(range(1, 8)), skips=[3], start_offset=7, theme='receipt',
                             goal='아침 7시 기상', per_day=5000, verify='check')

        log('\n[P2] 부모 — 12일차 포토: 오늘 카드 · 하루 상세 · 응원 · 30칸 보드 · 알림')
        ctx, pg = device(b, 'P2')
        go(pg, link('rday12', 'sponsor', s12, 'photo'), 1800)
        diagnose(pg, 'P2-01-부모12일차-오늘')
        pg.click('[data-act="cheer-open"]') if pg.query_selector('[data-act="cheer-open"]') else None
        pg.wait_for_timeout(500)
        if pg.query_selector('#sheet:not([hidden])'):
            diagnose(pg, 'P2-02-응원시트')
            pg.click('[data-act="close"]')
        # 30칸 보드 — 날짜 칸 클릭
        pg.click('[data-act="day"][data-day="5"]')
        pg.wait_for_timeout(500)
        if pg.query_selector('#sheet:not([hidden])'):
            diagnose(pg, 'P2-03-날짜상세')
            pg.click('[data-act="close"]')
        scroll_bottom(pg)
        diagnose(pg, 'P2-04-부모12일차-하단')
        pg.evaluate('window.scrollTo(0,0)')
        tab(pg, 'contract')
        diagnose(pg, 'P2-05-부모-계약서')
        tab(pg, 'settle')
        diagnose(pg, 'P2-06-부모-정산')
        # 알림 시트
        pg.click('[data-act="remind"]')
        pg.wait_for_timeout(500)
        diagnose(pg, 'P2-07-알림설정시트')
        dl = None
        try:
            with pg.expect_download(timeout=5000) as d:
                pg.click('[data-act="remind-ics"]')
            dl = d.value
        except Exception:
            pass
        if dl:
            path = os.path.join(OUT, 'from-remind.ics')
            dl.save_as(path)
            ics = open(path, encoding='utf-8', errors='ignore').read()
            import re as _re
            mm2 = _re.search(r'RRULE:FREQ=DAILY;COUNT=(\d+)', ics)
            check('BEGIN:VCALENDAR' in ics and mm2 is not None and 1 <= int(mm2.group(1)) <= 30,
                  'P2: 캘린더 알림 남은 일수 생성 (COUNT=' + (mm2.group(1) if mm2 else '?') + ')', 'ics', 'P2')
            check('#k=' not in ics and 'k=' not in ics.replace('DESCRIPTION', ''), 'P2: .ics에 초대 열쇠 없음', 'ics-key', 'P2')
        pg.keyboard.press('Escape')
        pg.wait_for_timeout(400)
        ctx.close()

        log('\n[P3] 부모 — 30일 완주(포토): 정산·보상 도장·증명서·자랑 카드')
        ctx, pg = device(b, 'P3')
        go(pg, link('rfin', 'sponsor', sfin, 'photo'), 1800)
        diagnose(pg, 'P3-01-부모-종료카드')
        tab(pg, 'settle')
        diagnose(pg, 'P3-02-부모-완주정산')
        scroll_bottom(pg)
        diagnose(pg, 'P3-03-부모-완주정산-하단')
        for act, nm in (('cert', 'P3-04-증명서'), ('share-card', 'P3-05-자랑카드')):
            el = pg.query_selector(f'[data-act="{act}"]')
            if el:
                try:
                    with pg.expect_download(timeout=6000) as d:
                        el.click()
                    dl = d.value
                    fn = os.path.join(OUT, f'{nm}.png')
                    dl.save_as(fn)
                    check(os.path.getsize(fn) > 20000, f'{nm}: 이미지 생성', 'download', 'P3')
                except Exception as e:
                    check(False, f'{nm}: 다운로드 실패 {e}', 'download-fail', 'P3')
                pg.wait_for_timeout(600)
        ctx.close()

        log('\n[P4] 부모 — 20일차 부분 정산(360×800) · 다음 30일 이어가기')
        ctx, pg = device(b, 'P4', w=360, h=800)
        go(pg, link('rpart', 'sponsor', spart, 'photo'), 1800)
        diagnose(pg, 'P4-01-부모20일-360')
        tab(pg, 'settle')
        diagnose(pg, 'P4-02-부모-부분정산-360')
        if pg.query_selector('[data-act="partial"]'):
            pg.click('[data-act="partial"]')
            pg.wait_for_timeout(500)
            diagnose(pg, 'P4-03-부분보상시트')
            pg.click('[data-act="close"]')
        # 다음 30일
        pg.evaluate('window.scrollTo(0,0)')
        tab(pg, 'today')
        if pg.query_selector('[data-act="next30"]'):
            pg.click('[data-act="next30"]')
            pg.wait_for_timeout(800)
            diagnose(pg, 'P4-04-다음30일-시트')
            pg.click('[data-act="close"]') if pg.query_selector('[data-act="close"]') else None
        ctx.close()

        log('\n[P5] 부모 — 영수증 테마 7일차 · 대비/가독성 · 하단')
        ctx, pg = device(b, 'P5', color_scheme='light')
        go(pg, link('rreceipt', 'sponsor', srcp, 'receipt'), 1800)
        diagnose(pg, 'P5-01-부모-영수증-오늘')
        scroll_bottom(pg)
        diagnose(pg, 'P5-02-부모-영수증-하단')
        tab(pg, 'settle')
        diagnose(pg, 'P5-03-부모-영수증-정산')
        tab(pg, 'contract')
        diagnose(pg, 'P5-04-부모-영수증-계약서')
        ctx.close()

        log('\n[P6] 부모 — 홈(내 계약서 목록) · 오프라인 · 서버 오류 · 시계 3시간 차이')
        ctx, pg = device(b, 'P6')
        go(pg, link('rday12', 'sponsor', s12, 'photo'), 1200)
        go(pg, BASE, 800)
        diagnose(pg, 'P6-01-부모-홈-내계약')
        ctx.close()
        # 오프라인으로 열기
        ctx, pg = device(b, 'P6b')
        pg.route('**supabase.co/**', lambda r: r.abort('internetdisconnected'))
        go(pg, link('rday12', 'sponsor', s12, 'photo'), 2200)
        diagnose(pg, 'P6-02-서버오류-계약열기')
        ctx.close()
        # 시계 3시간 차이
        ctx, pg = device(b, 'P6c', skew_ms=-3 * 3600000)
        go(pg, link('rday12', 'sponsor', s12, 'photo'), 2000)
        diagnose(pg, 'P6-03-시계3시간차')
        ctx.close()

        # ============ 아이 모드 ============
        log('\n[C1] 아이 — 처음 계약 만들기 · 초대 링크 · 서명 · 체크 인증 · 메모 · 취소')
        ctxp, mom = device(b, 'momC1')
        go(mom, BASE + '?new=1&theme=photo')
        mom.click('[data-act="verify"][data-verify="check"]')
        mom.click('[data-act="startday"][data-start="0"]')
        mom.click('[data-act="consent-toggle"]')
        mom.fill('#goalInput', '매일 줄넘기 300개')
        mom.fill('#nameChallenger', '민준')
        mom.fill('#nameSponsor', '아빠')
        mom.click('[data-act="create-nosig"]')
        mom.wait_for_timeout(2000)
        linktxt = mom.inner_text('.link-box').strip()
        roomc = re.search(r'room=([^&#\s]+)', linktxt).group(1)
        ktok = re.search(r'#k=([^\s]+)', linktxt).group(1)
        log('   방:', roomc)
        ctx, kid = device(b, 'C1')
        go(kid, linktxt.replace(ORIGIN.rstrip('/'), ORIGIN.rstrip('/')), 2000)
        diagnose(kid, 'C1-01-아이-첫화면')
        # 서명 유도 → 서명
        if kid.query_selector('[data-act="sign-open"]'):
            kid.click('[data-act="sign-open"]')
            kid.wait_for_timeout(500)
            diagnose(kid, 'C1-02-아이-서명시트')
            kid.click('[data-act="close"]') if kid.query_selector('[data-act="close"]') else None
        kid.click('[data-act="check"]')
        kid.wait_for_timeout(500)
        if kid.query_selector('#memo'):
            kid.fill('#memo', '오늘 300개 완료!')
        diagnose(kid, 'C1-03-아이-인증시트')
        if kid.query_selector('#submitCheck'):
            kid.click('#submitCheck')
        kid.wait_for_timeout(1500)
        diagnose(kid, 'C1-04-아이-인증후')
        # 취소 → 확인창
        if kid.query_selector('[data-act="undo"]'):
            kid.click('[data-act="undo"]')
            kid.wait_for_timeout(500)
            diagnose(kid, 'C1-05-아이-취소확인')
            if kid.query_selector('[data-act="undo-yes"]'):
                kid.click('[data-act="undo-yes"]')
            kid.wait_for_timeout(1000)
        # 건너뛰기
        if kid.query_selector('[data-act="skip"]'):
            kid.click('[data-act="skip"]')
            kid.wait_for_timeout(800)
        diagnose(kid, 'C1-06-아이-건너뛰기')
        tab(kid, 'contract')
        diagnose(kid, 'C1-07-아이-계약서')
        ctx.close()
        ctxp.close()

        log('\n[C2] 아이 — 12일차 포토: 연속·배지·보드·날짜 상세·응원 확인')
        ctx, kid = device(b, 'C2')
        go(kid, link('rday12', 'challenger', c12, 'photo'), 1800)
        diagnose(kid, 'C2-01-아이12일-오늘')
        scroll_bottom(kid)
        diagnose(kid, 'C2-02-아이12일-하단')
        kid.evaluate('window.scrollTo(0,0)')
        kid.click('[data-act="day"][data-day="3"]')
        kid.wait_for_timeout(500)
        if kid.query_selector('#sheet:not([hidden])'):
            diagnose(kid, 'C2-03-아이-날짜상세')
            kid.click('[data-act="close"]')
        tab(kid, 'settle')
        diagnose(kid, 'C2-04-아이-정산')
        ctx.close()

        log('\n[C3] 아이 — 360×800 · 긴 이름/약속 · 영수증 테마')
        c3, s3 = mk_room('rlong', records=[1, 2, 3], start_offset=4, theme='receipt', verify='check',
                         goal='매일 아침 7시에 일어나서 줄넘기 1000개 하기', names=('김민준이', '김엄마아빠'))
        ctx, kid = device(b, 'C3', w=360, h=800, color_scheme='light')
        go(kid, link('rlong', 'challenger', c3, 'receipt'), 1800)
        diagnose(kid, 'C3-01-아이-영수증-긴이름-360')
        tab(kid, 'contract')
        diagnose(kid, 'C3-02-아이-영수증-계약서-360')
        ctx.close()

        log('\n[C4] 아이 — 30일 완주: 지급 확인 · 증명서 · 다음 30일')
        ctx, kid = device(b, 'C4')
        go(kid, link('rfin', 'challenger', cfin, 'photo'), 1800)
        diagnose(kid, 'C4-01-아이-종료')
        tab(kid, 'settle')
        diagnose(kid, 'C4-02-아이-완주정산')
        ctx.close()

        log('\n[C5] 아이 — 사진 인증(업로드) · 사진 출처 · 부모 화면 확인')
        c5, s5 = mk_room('rphoto', records=[], start_offset=0, verify='photo', goal='매일 스트레칭 10분')
        ctx, kid = device(b, 'C5')
        go(kid, link('rphoto', 'challenger', c5, 'photo'), 1800)
        diagnose(kid, 'C5-01-아이-사진인증-전')
        # 사진 파일 선택 (숨은 input)
        inp = kid.query_selector('input[type="file"][accept*="image"]') or kid.query_selector('input[type="file"]')
        if kid.query_selector('[data-act="check"]'):
            kid.click('[data-act="check"]')
            kid.wait_for_timeout(500)
            inp = kid.query_selector('#shot') or kid.query_selector('input[type="file"]')
        if inp:
            png = os.path.join(OUT, 'photo-test.png')
            from PIL import Image, ImageDraw
            im = Image.new('RGB', (720, 720), (30, 60, 90))
            d = ImageDraw.Draw(im)
            d.rectangle([100, 100, 620, 620], fill=(230, 200, 30))
            im.save(png)
            inp.set_input_files(png)
            kid.wait_for_timeout(1200)
            diagnose(kid, 'C5-02-아이-사진선택')
            if kid.query_selector('#submitCheck'):
                kid.click('#submitCheck')
            kid.wait_for_timeout(1500)
        diagnose(kid, 'C5-03-아이-사진인증-후')
        ctx.close()
        ctxp, mom = device(b, 'momC5')
        go(mom, link('rphoto', 'sponsor', s5, 'photo'), 1800)
        diagnose(mom, 'C5-04-부모-사진확인')
        ctxp.close()

        log('\n[C6] 아이 — 승인 전 조건 수정 제안 · 서명 후 잠금 · 미리보기')
        c6, s6 = mk_room('ramend', records=[], start_offset=0, goal='매일 책 20분')
        ctx, kid = device(b, 'C6')
        go(kid, link('ramend', 'challenger', c6, 'photo'), 1800)
        tab(kid, 'contract')
        if kid.query_selector('[data-act="amend-open"]'):
            kid.click('[data-act="amend-open"]')
            kid.wait_for_timeout(500)
            diagnose(kid, 'C6-01-수정제안시트')
            kid.click('[data-act="close"]')
        ctx.close()

        b.close()

    rep['ok'] = OK
    rep['bad'] = BAD
    rep['issues'] = ISSUES
    rep['checks'] = CHECKS
    with open(os.path.join(OUT, 'report.json'), 'w', encoding='utf-8') as f:
        json.dump(rep, f, ensure_ascii=False, indent=1)
    log('\n결과:', OK, '통과 /', BAD, '실패')
    log('문제 묶음:')
    for k, v in sorted(ISSUES.items(), key=lambda x: -x[1]['count']):
        log(f"  - {k}: {v['count']}건 {v['where'][:4]} {v['sample'][:180]}")
    return 0 if BAD == 0 else 1


if __name__ == '__main__':
    sys.exit(main())
