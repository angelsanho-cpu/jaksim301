#!/usr/bin/env python3
"""작심삼공일 v3.2 화면 전수 점검 — 부모·아이·증인 × 포토/영수증 × 390·360.

    python3 tests/v32/audit.py

점검: JS 오류 0 · 가로 넘침 0 · 12px 미만 글자 0 · 누를 수 있는 것 44px ·
      중복 id 0 · 이미지 alt · 접근 이름 · 글자 잘림 0 · 주요 글자 대비 4.5:1
결과: reports/jaksim-v32/audit/report.json + 화면 캡처
"""
import functools
import http.server
import json
import os
import socketserver
import sys
import threading
from datetime import date, timedelta
from playwright.sync_api import sync_playwright

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.normpath(os.path.join(REPO, "..", "reports", "jaksim-v32", "audit"))
PORT = 8797
BASE = f"http://127.0.0.1:{PORT}/index.html"
os.makedirs(OUT, exist_ok=True)

OK = BAD = 0
ISSUES = {}
SHOTS = []


def check(cond, msg, where="", sample=""):
    global OK, BAD
    if cond:
        OK += 1
    else:
        BAD += 1
        it = ISSUES.setdefault(msg.split(" — ")[0], {"count": 0, "where": [], "sample": ""})
        it["count"] += 1
        if where and where not in it["where"] and len(it["where"]) < 8:
            it["where"].append(where)
        if sample and not it["sample"]:
            it["sample"] = sample


AUDIT_JS = r"""
() => {
  const out = {overflow: [], small: [], tap: [], dupIds: [], noAlt: [], noName: [], clipped: [], contrast: [], layout: []};
  const vw = document.documentElement.clientWidth;
  if (document.documentElement.scrollWidth > vw + 1) out.overflow.push('document ' + document.documentElement.scrollWidth + '>' + vw);
  const seen = {};
  document.querySelectorAll('[id]').forEach(el => { if (seen[el.id]) out.dupIds.push(el.id); seen[el.id] = 1; });
  const vis = el => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && r.bottom > -5; };
  document.querySelectorAll('body *').forEach(el => {
    if (!vis(el)) return;
    const r = el.getBoundingClientRect();
    if (r.right > vw + 2 || r.left < -2) out.overflow.push((el.className || el.tagName) + ' ' + Math.round(r.left) + '~' + Math.round(r.right));
    const txt = (el.childNodes.length === 1 && el.firstChild.nodeType === 3) ? (el.textContent || '').trim() : '';
    if (txt) {
      const fs = parseFloat(getComputedStyle(el).fontSize);
      if (fs < 12) out.small.push(txt.slice(0, 14) + ' ' + fs + 'px');
      if (el.scrollWidth > el.clientWidth + 2 && getComputedStyle(el).overflow === 'visible') out.clipped.push(txt.slice(0, 14));
    }
  });
  document.querySelectorAll('button, a[href], input, select, textarea, [role="checkbox"], [role="button"]').forEach(el => {
    if (!vis(el)) return;
    const r = el.getBoundingClientRect();
    const label = (el.getAttribute('aria-label') || el.textContent || el.value || el.tagName).trim().slice(0, 16);
    if ((el.tagName === 'BUTTON' || el.tagName === 'A') && r.height > 0 && r.height < 44) out.tap.push(label + ' ' + Math.round(r.height) + 'px');
    if (el.tagName === 'BUTTON' || el.tagName === 'A') { if (!label) out.noName.push(el.outerHTML.slice(0, 60)); }
  });
  document.querySelectorAll('img').forEach(im => { if (!im.hasAttribute('alt')) out.noAlt.push(im.src.slice(0, 40)); });
  document.querySelectorAll('.challenge-bar').forEach(b => {
    const body = b.querySelector('.cb2-body');
    if (!body || body.getBoundingClientRect().width < b.getBoundingClientRect().width * 0.55) out.layout.push('challenge-bar text squeezed');
  });

  const parse = c => { const m = String(c).match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(',').map(Number); return {r:p[0],g:p[1],b:p[2],a:p.length>3?p[3]:1}; };
  const blend = (fg, bg) => ({ r: fg.r*fg.a + bg.r*(1-fg.a), g: fg.g*fg.a + bg.g*(1-fg.a), b: fg.b*fg.a + bg.b*(1-fg.a), a: 1 });
  const lum = c => { const f = v => { v /= 255; return v <= 0.03928 ? v/12.92 : Math.pow((v+0.055)/1.055, 2.4); }; return 0.2126*f(c.r)+0.7152*f(c.g)+0.0722*f(c.b); };
  const bgOf = el => {
    let stack = [], n = el;
    while (n && n.nodeType === 1) {
      const s = getComputedStyle(n);
      const c = parse(s.backgroundColor);
      if (c && c.a > 0) { stack.push(c); if (c.a > 0.94) break; }
      n = n.parentElement;
    }
    let base = { r: 7, g: 8, b: 11, a: 1 };
    const html = getComputedStyle(document.documentElement);
    if (document.documentElement.dataset.theme === 'receipt') base = { r: 251, g: 248, b: 240, a: 1 };
    if (document.documentElement.dataset.day === '1') base = { r: 244, g: 241, b: 234, a: 1 };
    let out = base;
    for (let i = stack.length - 1; i >= 0; i--) out = blend(stack[i], out);
    return out;
  };
  const targets = '.fineprint, .hint, .set-sub, .cf-d, .wn-d, .sync-health, .pot-foot .r, .hero-eyebrow, .tabbar button, .tabbar button.on, .chip, .gbtn, .menu-item .mi-t, .slead, .wish-line, .letter-sealed';
  document.querySelectorAll(targets).forEach(el => {
    if (!vis(el)) return;
    const s = getComputedStyle(el);
    if (s.backgroundImage && s.backgroundImage !== 'none') return;
    const fg = parse(s.color); if (!fg) return;
    const bg = bgOf(el);
    const c = blend(fg, bg);
    const L1 = lum(c), L2 = lum(bg);
    const ratio = (Math.max(L1,L2)+0.05)/(Math.min(L1,L2)+0.05);
    const fs = parseFloat(s.fontSize), bold = parseInt(s.fontWeight) >= 700;
    const need = (fs >= 24 || (fs >= 18.66 && bold)) ? 3 : 4.5;
    if (ratio < need) out.contrast.push((el.className || el.tagName) + ' ' + ratio.toFixed(2) + '<' + need + ' ' + (el.textContent||'').trim().slice(0, 12));
  });
  return out;
}
"""

WITNESS_OPS = None


def mock_ops():
    today = date.today().isoformat()
    return [
        {"id": "cfg-w", "k": "config", "t": 1, "v": {"goal": "매일 책 20분 읽기", "perDay": 5000, "passDays": 27,
         "start": (date.today() - timedelta(days=5)).isoformat(), "names": {"challenger": "지우", "sponsor": "엄마"},
         "v23": True, "creator": "sponsor", "consent": {"t": 1, "by": "sponsor"}}},
        {"id": "ck-w", "k": "check", "t": 2, "date": today, "memo": "오늘도 완료", "hasPhoto": False},
        {"id": "ap-w", "k": "approve", "t": 3, "date": today, "r": "sponsor"},
        {"id": "wn-w", "k": "witness_note", "t": 4, "note": "할머니가 응원한단다", "r": "witness"},
    ]


def run_scenario(pg, name, url, w, h, actions=None, shot=False, witness=False):
    pg.set_viewport_size({"width": w, "height": h})
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(url, wait_until="load")
    pg.wait_for_timeout(900)
    if actions:
        try:
            actions(pg)
        except Exception as e:  # noqa: BLE001
            check(False, f"{name} — 동작 실패", sample=str(e)[:80])
    pg.wait_for_timeout(350)
    data = pg.evaluate(AUDIT_JS)
    tag = f"{name} {w}x{h}"
    check(pg.evaluate("window.__errCount || 0") == 0 and not errs, "JS 오류 — 0", tag, "; ".join(errs[:2]))
    check(not data["overflow"], "가로 넘침 — 0", tag, "; ".join(data["overflow"][:3]))
    check(not data["small"], "12px 미만 글자 — 0", tag, "; ".join(data["small"][:3]))
    check(not data["tap"], "누를 수 있는 것 44px", tag, "; ".join(data["tap"][:3]))
    check(not data["dupIds"], "중복 id — 0", tag, "; ".join(data["dupIds"][:3]))
    check(not data["noAlt"], "이미지 alt", tag, "; ".join(data["noAlt"][:3]))
    check(not data["noName"], "접근 이름", tag, "; ".join(data["noName"][:3]))
    check(not data["clipped"], "글자 잘림 — 0", tag, "; ".join(data["clipped"][:3]))
    check(not data["contrast"], "주요 글자 대비 4.5:1", tag, "; ".join(data["contrast"][:4]))
    check(not data["layout"], "새 카드 레이아웃", tag, "; ".join(data["layout"][:3]))
    if shot:
        path = os.path.join(OUT, f"{name.replace(' ', '_')}_{w}.png")
        pg.screenshot(path=path)
        SHOTS.append(path)
    pg.remove_listener("pageerror", lambda e: None) if False else None


def main():
    class Q(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

    socketserver.TCPServer.allow_reuse_address = True
    srv = socketserver.TCPServer(("127.0.0.1", PORT), functools.partial(Q, directory=REPO))
    threading.Thread(target=srv.serve_forever, daemon=True).start()

    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(viewport={"width": 390, "height": 844})
        pg = ctx.new_page()
        pg.route("**/dvguhjohruxjlynysams.supabase.co/**", lambda r: r.abort())

        for w, h in [(390, 844), (360, 800)]:
            for theme in ["photo", "receipt"]:
                run_scenario(pg, f"home {theme}", f"{BASE}?theme={theme}", w, h, shot=(w == 390))
                run_scenario(pg, f"create {theme}", f"{BASE}?new=1&theme={theme}", w, h)
                run_scenario(pg, f"demo child {theme}", f"{BASE}?room=demo301&role=challenger&theme={theme}", w, h, shot=(w == 390))
                run_scenario(pg, f"demo sponsor {theme}", f"{BASE}?room=demo301&role=sponsor&theme={theme}", w, h)
                run_scenario(pg, f"settle {theme}", f"{BASE}?room=demo301&role=challenger&theme={theme}&tab=settle", w, h, shot=(w == 390))
                run_scenario(pg, f"contract {theme}", f"{BASE}?room=demo301&role=challenger&theme={theme}&tab=contract", w, h)

        # 시트·큰 글자
        for w, h in [(390, 844), (360, 800)]:
            def open_more(pg):
                pg.evaluate("document.documentElement.dataset.fs='large'")
                pg.click('[data-act="tools"]')
                pg.wait_for_timeout(150)
                pg.click('[data-act="more"]')
                pg.wait_for_timeout(300)
            run_scenario(pg, "sheet more large", f"{BASE}?room=demo301&role=challenger", w, h, open_more)

            def open_check(pg):
                pg.click('[data-act="check"]')
                pg.wait_for_timeout(400)
            run_scenario(pg, "sheet check", f"{BASE}?room=demo301&role=challenger", w, h, open_check, shot=(w == 390))

            def open_album(pg):
                pg.goto(f"{BASE}?room=demo301&role=challenger&tab=settle", wait_until="load")
                pg.wait_for_timeout(700)
                pg.click('[data-act="album"]')
                pg.wait_for_timeout(1000)
            run_scenario(pg, "sheet album", f"{BASE}?room=demo301&role=challenger&tab=settle", w, h, open_album)

            # 새 계약(아이) → 오늘 화면
            def make_room(pg):
                pg.click('[data-act="creator"][data-who="challenger"]')
                pg.fill("#letterInput", "30일 뒤의 나야, 매일 조금씩 해낸 게 자랑스러워. 처음 시작할 때는 귀찮아서 그만두고 싶을 것 같았는데 엄마랑 같이 정한 약속이라 끝까지 해 보기로 했어. 힘든 날엔 조금만 해도 괜찮다고 나에게 말해 줄게. 이 편지를 읽을 때 나는 어떤 사람이 되어 있을까? 다 끝나면 받은 돈으로 서점에 가서 읽고 싶던 책을 살 거야. 포기하고 싶어지는 날에는 오늘 쓴 이 마음을 꼭 기억하자. 할 수 있어!")  # v3.4 : 편지 200자 필수
                pg.dispatch_event("#letterInput", "input")
                pg.click('[data-act="startday"][data-start="0"]')
                pg.click('[data-act="verify"][data-verify="check"]')
                pg.click('[data-act="consent-toggle"]')  # v3.7 보호자 확인
                pg.fill("#nameChallenger", "지우")
                pg.fill("#nameSponsor", "엄마")
                pg.click('[data-act="create-nosig"]')
                pg.wait_for_timeout(700)
                pg.click('[data-act="enter-room"]')
                pg.wait_for_timeout(900)
            run_scenario(pg, "new room child", f"{BASE}?new=1", w, h, make_room, shot=(w == 390))

        # 가족 증인 화면 (RPC 가짜 응답)
        ctx2 = b.new_context(viewport={"width": 390, "height": 844})
        wpg = ctx2.new_page()
        wops = mock_ops()

        def mock(route):
            if "/rpc/jaksim_pull" in route.request.url:
                route.fulfill(status=200, content_type="application/json", body=json.dumps({"ok": True, "role": "witness", "ops": wops}))
            else:
                route.fulfill(status=200, content_type="application/json", body=json.dumps({"ok": True, "added": 1}))
        wpg.route("**/dvguhjohruxjlynysams.supabase.co/**", mock)
        wpg.goto(BASE + "?theme=photo", wait_until="load")
        wpg.evaluate("localStorage.setItem('jaksim301:tk:cwitness1234', JSON.stringify({witness:'" + "w" * 32 + "', own:'witness'}))")
        for w, h in [(390, 844), (360, 800)]:
            for theme in ["photo", "receipt"]:
                run_scenario(wpg, f"witness {theme}", BASE + "?room=cwitness1234&role=witness&theme=" + theme + "#k=" + "w" * 32, w, h, shot=(w == 390))

        b.close()
    srv.shutdown()

    report = {"passed": OK, "failed": BAD, "issues": ISSUES, "shots": SHOTS}
    with open(os.path.join(OUT, "report.json"), "w", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=2)
    print("\n" + "-" * 60)
    print(f" 통과 {OK} · 실패 {BAD}")
    if ISSUES:
        for k, v in ISSUES.items():
            print(f"  ✗ {k} ×{v['count']} — {v['sample']} ({', '.join(v['where'][:3])})")
    print(f" 결과: {os.path.join(OUT, 'report.json')}")
    print("-" * 60)
    return 1 if BAD else 0


if __name__ == "__main__":
    sys.exit(main())
