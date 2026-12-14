#!/usr/bin/env python3
"""작심삼공일 v3.5 화면 전수 점검 — 부모·아이·증인 × 포토(밤/낮)·영수증 × 360·390·1024.

    python3 tests/v35/audit.py            # 전체
    python3 tests/v35/audit.py --quick    # 390 만 (빠른 확인)

v3.2 audit 보다 넓게 본다.
  · 누를 수 있는 모든 것(button·a·[data-act]·input·select·textarea·[role=button]) 44×44
  · 화면에 보이는 모든 글자의 대비 4.5:1 (큰 글자 3:1) — 세 스킨 모두
  · 12px 미만 글자 0 · JS 오류 0 · 콘솔 오류 0 · 가로 넘침 0 · 중복 id 0
  · alert/confirm/prompt 0 (실행 중 가로채서 기록)
  · 시트(모달)를 연 화면까지 점검
결과: reports/jaksim-v35/audit/report.json + 화면 캡처
"""
import functools
import http.server
import json
import os
import socketserver
import sys
import threading

from playwright.sync_api import sync_playwright

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.normpath(os.path.join(REPO, "..", "reports", "jaksim-v35", "audit"))
PORT = 8795
BASE = f"http://127.0.0.1:{PORT}/index.html"
os.makedirs(OUT, exist_ok=True)

OK = BAD = 0
ISSUES = {}
SHOTS = []
QUICK = "--quick" in sys.argv


def fail(key, where="", sample=""):
    global BAD
    BAD += 1
    it = ISSUES.setdefault(key, {"count": 0, "where": [], "sample": ""})
    it["count"] += 1
    if where and where not in it["where"] and len(it["where"]) < 10:
        it["where"].append(where)
    if sample and not it["sample"]:
        it["sample"] = sample


def check(cond, key, where="", sample=""):
    global OK
    if cond:
        OK += 1
    else:
        fail(key, where, sample)


AUDIT_JS = r"""
() => {
  const out = {overflow: [], small: [], tap: [], dupIds: [], noAlt: [], noName: [], clipped: [],
               contrast: [], hiddenFocus: [], dialogs: []};
  const vw = document.documentElement.clientWidth;
  if (document.documentElement.scrollWidth > vw + 1) out.overflow.push('document ' + document.documentElement.scrollWidth + '>' + vw);
  const seen = {};
  document.querySelectorAll('[id]').forEach(el => { if (seen[el.id]) out.dupIds.push(el.id); seen[el.id] = 1; });
  const vis = el => {
    const r = el.getBoundingClientRect(); const s = getComputedStyle(el);
    if (r.width <= 0 || r.height <= 0 || s.visibility === 'hidden' || s.display === 'none') return false;
    if (r.bottom < -8) return false;
    const op = parseFloat(s.opacity); if (op === 0) return false;
    return true;
  };
  const parse = c => { const m = String(c).match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(',').map(Number); return {r:p[0],g:p[1],b:p[2],a:p.length>3?p[3]:1}; };
  const blend = (fg, bg) => ({ r: fg.r*fg.a + bg.r*(1-fg.a), g: fg.g*fg.a + bg.g*(1-fg.a), b: fg.b*fg.a + bg.b*(1-fg.a), a: 1 });
  const lum = c => { const f = v => { v /= 255; return v <= 0.03928 ? v/12.92 : Math.pow((v+0.055)/1.055, 2.4); }; return 0.2126*f(c.r)+0.7152*f(c.g)+0.0722*f(c.b); };
  const base = () => {
    const h = document.documentElement;
    if (h.dataset.theme === 'receipt') return { r: 251, g: 248, b: 240, a: 1 };
    if (h.dataset.day === '1') return { r: 244, g: 241, b: 234, a: 1 };
    return { r: 7, g: 8, b: 11, a: 1 };
  };
  const bgOf = el => {
    let stack = [], n = el;
    while (n && n.nodeType === 1) {
      const s = getComputedStyle(n);
      if (s.backgroundImage && s.backgroundImage !== 'none') return null;   /* 사진·그라데이션 위 글자는 계산하지 않는다 */
      const c = parse(s.backgroundColor);
      if (c && c.a > 0) { stack.push(c); if (c.a > 0.94) break; }
      n = n.parentElement;
    }
    let out = base();
    for (let i = stack.length - 1; i >= 0; i--) out = blend(stack[i], out);
    return out;
  };
  const textNodes = el => {
    let t = '';
    el.childNodes.forEach(n => { if (n.nodeType === 3) t += n.textContent; });
    return t.trim();
  };
  document.querySelectorAll('body *').forEach(el => {
    if (!vis(el)) return;
    const tag = el.tagName;
    if (['SCRIPT', 'STYLE', 'svg', 'path', 'circle', 'ellipse', 'defs', 'linearGradient', 'stop', 'rect'].includes(tag)) return;
    const r = el.getBoundingClientRect();
    if (r.right > vw + 2 || r.left < -2) out.overflow.push((el.className || tag) + ' ' + Math.round(r.left) + '~' + Math.round(r.right));
    const txt = textNodes(el);
    if (txt) {
      const s = getComputedStyle(el);
      const fs = parseFloat(s.fontSize);
      if (fs < 12) out.small.push(txt.slice(0, 14) + ' ' + fs + 'px');
      if (el.scrollWidth > el.clientWidth + 2 && s.overflow === 'visible' && s.whiteSpace === 'nowrap') out.clipped.push(txt.slice(0, 14));
      const fg0 = parse(s.color);
      if (fg0 && s.visibility !== 'hidden') {
        const bg = bgOf(el);
        if (bg) {
          const fg = blend(fg0, bg);
          const L1 = lum(fg), L2 = lum(bg);
          const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
          const bold = parseInt(s.fontWeight) >= 700;
          const need = (fs >= 24 || (fs >= 18.66 && bold)) ? 3 : 4.5;
          if (ratio < need) out.contrast.push((el.className || tag) + ' ' + ratio.toFixed(2) + '<' + need + ' "' + txt.slice(0, 16) + '"');
        }
      }
    }
  });
  document.querySelectorAll('button, a[href], [data-act], input, select, textarea, [role="button"], [role="checkbox"], [tabindex="0"]').forEach(el => {
    if (!vis(el)) return;
    const tag = el.tagName;
    const r = el.getBoundingClientRect();
    const label = (el.getAttribute('aria-label') || el.textContent || el.value || el.tagName).trim().slice(0, 20);
    if (el.getAttribute('aria-hidden') === 'true') return;
    if (r.height > 0 && (r.height < 44 || r.width < 44)) out.tap.push(tag + ' "' + label + '" ' + Math.round(r.width) + 'x' + Math.round(r.height));
    if (tag === 'BUTTON' || tag === 'A') { if (!label) out.noName.push(el.outerHTML.slice(0, 70)); }
  });
  document.querySelectorAll('img').forEach(im => { if (!im.hasAttribute('alt')) out.noAlt.push(im.src.slice(0, 40)); });
  return out;
}
"""


def mock_ops():
    from datetime import date, timedelta
    today = date.today().isoformat()
    start = (date.today() - timedelta(days=5)).isoformat()
    return [
        {"id": "cfg-w", "k": "config", "t": 1, "v": {"goal": "매일 책 20분 읽기", "perDay": 5000, "passDays": 27,
         "start": start, "names": {"challenger": "지우", "sponsor": "엄마"},
         "v23": True, "creator": "sponsor", "consent": {"t": 1, "by": "sponsor"}}},
        {"id": "ck-w", "k": "check", "t": 2, "date": today, "memo": "오늘도 완료", "hasPhoto": False},
        {"id": "wn-w", "k": "witness_note", "t": 4, "note": "할머니가 응원한단다", "r": "witness", "who": "할머니"},
    ]


def wire(pg):
    """페이지 하나에 오류 수집기를 한 번만 붙이고, 시나리오마다 그 사이 것만 본다."""
    if not getattr(pg, "_wired", False):
        pg._errs, pg._cons = [], []
        pg.on("pageerror", lambda e: pg._errs.append(str(e)))
        pg.on("console", lambda m: pg._cons.append(m.text) if m.type == "error" else None)
        pg._wired = True


def scenario(pg, name, url, w, h, prep=None, after=None, shot=False):
    pg.set_viewport_size({"width": w, "height": h})
    wire(pg)
    i_e, i_c = len(pg._errs), len(pg._cons)
    pg.goto(url, wait_until="load")
    pg.wait_for_timeout(750)
    if prep:
        try:
            prep(pg)
        except Exception as e:  # noqa: BLE001
            check(False, "동작 실패", name, str(e)[:120])
    pg.wait_for_timeout(250)
    data = pg.evaluate(AUDIT_JS)
    tag = f"{name} {w}x{h}"
    errs, cons = pg._errs[i_e:], pg._cons[i_c:]
    check(not errs, "JS 오류 0", tag, "; ".join(errs[:2]))
    check(not [c for c in cons if "supabase" not in c and "Failed to fetch" not in c and "ERR_" not in c],
          "콘솔 오류 0", tag, "; ".join(cons[:2]))
    check(not data["overflow"], "가로 넘침 0", tag, "; ".join(data["overflow"][:4]))
    check(not data["small"], "12px 미만 글자 0", tag, "; ".join(data["small"][:3]))
    check(not data["tap"], "누를 수 있는 것 44px", tag, "; ".join(data["tap"][:4]))
    check(not data["dupIds"], "중복 id 0", tag, "; ".join(data["dupIds"][:3]))
    check(not data["noAlt"], "이미지 alt", tag, "; ".join(data["noAlt"][:3]))
    check(not data["noName"], "접근 이름", tag, "; ".join(data["noName"][:3]))
    check(not data["clipped"], "글자 잘림 0", tag, "; ".join(data["clipped"][:3]))
    check(not data["contrast"], "글자 대비 4.5:1", tag, "; ".join(data["contrast"][:5]))
    if after:
        after(pg)
    if shot:
        path = os.path.join(OUT, f"{name.replace(' ', '_')}_{w}.png")
        pg.screenshot(path=path, full_page=False)
        SHOTS.append(path)


def main():
    class Q(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

    socketserver.TCPServer.allow_reuse_address = True
    srv = socketserver.TCPServer(("127.0.0.1", PORT), functools.partial(Q, directory=REPO))
    threading.Thread(target=srv.serve_forever, daemon=True).start()

    sizes = [(390, 844), (360, 800)] if QUICK else [(390, 844), (360, 800), (1024, 900)]
    skins = [("photo", ""), ("photo-day", "day"), ("receipt", "")]

    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(viewport={"width": 390, "height": 844})
        pg = ctx.new_page()
        pg.route("**/dvguhjohruxjlynysams.supabase.co/**", lambda r: r.abort())
        # alert/confirm/prompt 를 쓰면 기록만 하고 창은 띄우지 않는다
        pg.add_init_script("window.__dialogs=[];['alert','confirm','prompt'].forEach(function(k){var o=window[k];window[k]=function(){window.__dialogs.push(k+':'+String(arguments[0]||'').slice(0,40));return k==='confirm'?true:null;};});")

        for w, h in sizes:
            for skin, day in skins:
                def prep_day(pg, day=day):
                    if day:
                        pg.evaluate("localStorage.setItem('jaksim301:day','1');localStorage.setItem('jaksim301:unlock:day','1')")
                        pg.goto(f"{BASE}?theme=photo", wait_until="load")
                        pg.wait_for_timeout(600)
                if day:
                    pg.goto(f"{BASE}?theme=photo", wait_until="load")
                    pg.wait_for_timeout(300)
                    prep_day(pg)
                q = "&theme=photo" if skin.startswith("photo") else "&theme=receipt"
                scenario(pg, f"home {skin}", BASE + "?" + q.lstrip("&"), w, h, shot=(w == 390))
                scenario(pg, f"create {skin}", BASE + "?new=1" + q, w, h)
                scenario(pg, f"child {skin}", BASE + "?room=demo301&role=challenger" + q, w, h, shot=(w == 390))
                scenario(pg, f"sponsor {skin}", BASE + "?room=demo301&role=sponsor" + q, w, h, shot=(w == 390))
                scenario(pg, f"settle {skin}", BASE + "?room=demo301&role=challenger" + q + "&tab=settle", w, h)
                scenario(pg, f"contract {skin}", BASE + "?room=demo301&role=challenger" + q + "&tab=contract", w, h)

                def open_tools(pg):
                    pg.evaluate("void 0")
                    el = pg.query_selector('[data-act="tools"]')
                    if el:
                        el.dispatch_event("click")
                    pg.wait_for_timeout(250)
                    el = pg.query_selector('[data-act="more"]')
                    if el:
                        el.dispatch_event("click")
                    pg.wait_for_timeout(300)
                scenario(pg, f"sheet more {skin}", BASE + "?room=demo301&role=challenger" + q, w, h, prep=open_tools)

                def open_check(pg):
                    el = pg.query_selector('[data-act="check"]')
                    if el:
                        el.dispatch_event("click")
                    pg.wait_for_timeout(400)
                scenario(pg, f"sheet check {skin}", BASE + "?room=demo301&role=challenger" + q, w, h, prep=open_check)

                def open_letter(pg):
                    el = pg.query_selector('[data-act="letter-open"]')
                    if el:
                        el.dispatch_event("click")
                    pg.wait_for_timeout(400)
                scenario(pg, f"sheet letter {skin}", BASE + "?room=demo301&role=challenger" + q, w, h, prep=open_letter)

                def open_album(pg):
                    el = pg.query_selector('[data-act="album"]')
                    if el:
                        el.dispatch_event("click")
                    pg.wait_for_timeout(700)
                scenario(pg, f"sheet album {skin}", BASE + "?room=demo301&role=challenger" + q + "&tab=settle", w, h, prep=open_album)

                # 새 계약 만들기 (아이) → 오늘 화면
                def make_room(pg):
                    pg.goto(f"{BASE}?new=1" + q, wait_until="load")
                    pg.wait_for_timeout(500)
                    el = pg.query_selector('[data-act="creator"][data-who="challenger"]')
                    if el:
                        el.dispatch_event("click")
                    pg.wait_for_timeout(300)
                    long = ("30일 뒤의 나에게. 지금 나는 매일 책을 읽기로 약속했어. 솔직히 첫 주는 귀찮을 것 같아서 걱정돼. "
                            "그래도 엄마랑 같이 정한 약속이니까 끝까지 해 보고 싶어. 힘든 날에는 딱 한 쪽만 읽어도 괜찮다고 나에게 말해 줄게. "
                            "이 편지를 읽을 때 나는 어떤 책을 제일 좋아하게 됐을까? 다 끝나면 받은 돈으로 사고 싶은 책을 사러 서점에 갈 거야. "
                            "포기하고 싶을 때 이 마음을 기억하자. 할 수 있어!")
                    pg.fill("#letterInput", long)
                    pg.dispatch_event("#letterInput", "input")
                    el = pg.query_selector('button[data-act="startday"][data-start="0"]')
                    if el:
                        el.dispatch_event("click")
                    pg.fill("#nameChallenger", "지우")
                    pg.fill("#nameSponsor", "엄마")
                    el = pg.query_selector('button[data-act="create-nosig"]')
                    if el:
                        el.dispatch_event("click")
                    pg.wait_for_timeout(900)
                    el = pg.query_selector('button[data-act="enter-room"]')
                    if el:
                        el.dispatch_event("click")
                    pg.wait_for_timeout(900)
                scenario(pg, f"new room {skin}", BASE, w, h, prep=make_room)

        # 증인 화면 (서버 응답 흉내)
        ctx2 = b.new_context(viewport={"width": 390, "height": 844})
        wpg = ctx2.new_page()
        wops = mock_ops()

        def mock(route):
            if "/rpc/jaksim_pull" in route.request.url:
                route.fulfill(status=200, content_type="application/json", body=json.dumps({"ok": True, "role": "witness", "ops": wops}))
            else:
                route.fulfill(status=200, content_type="application/json", body=json.dumps({"ok": True, "added": 1}))
        wpg.route("**/dvguhjohruxjlynysams.supabase.co/**", mock)
        wpg.add_init_script("window.__dialogs=[];")
        for w, h in sizes:
            for skin, day in skins:
                q = "&theme=photo" if skin.startswith("photo") else "&theme=receipt"
                if day:
                    wpg.goto(BASE + "?theme=photo", wait_until="load")
                    wpg.evaluate("localStorage.setItem('jaksim301:day','1');localStorage.setItem('jaksim301:unlock:day','1')")
                scenario(wpg, f"witness {skin}", BASE + "?room=cwitness1234&role=witness" + q + "#k=" + "w" * 32, w, h, shot=(w == 390))

        # 대화상자를 실제로 썼는지 (마지막 페이지들)
        used = pg.evaluate("window.__dialogs || []")
        check(not used, "alert/confirm/prompt 0", "all", "; ".join(used[:3]))

        b.close()
    srv.shutdown()

    report = {"passed": OK, "failed": BAD, "issues": ISSUES, "shots": SHOTS}
    with open(os.path.join(OUT, "report.json"), "w", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=2)
    print("\n" + "-" * 64)
    print(f" 통과 {OK} · 실패 {BAD}")
    for k, v in sorted(ISSUES.items(), key=lambda x: -x[1]["count"]):
        print(f"  ✗ {k} ×{v['count']} — {v['sample']}")
        print(f"     {', '.join(v['where'][:4])}")
    print(f" 결과: {os.path.join(OUT, 'report.json')}")
    print("-" * 64)
    return 1 if BAD else 0


if __name__ == "__main__":
    sys.exit(main())
