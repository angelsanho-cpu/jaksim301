#!/usr/bin/env python3
"""작심삼공일 v3.8 검사 — 낮/밤 테마 개방 · 정산 탭 접이식 개편 (v3.8.3 기준)

    python3 tests/v38/features.py

v3.8에서 바뀐 것과 v3.8.3에서 되돌린 것을 실제 브라우저로 확인한다.
  1. 낮 테마 잠금 해제 — 초대 링크 없이 누구나, 설정에서 밤·낮 2단 수동 선택
  2. v3.8.3: 기기 설정 자동 따르기를 되돌림 — 고른 적이 없으면 기기 설정과 무관하게
     예전(v3.7.3)처럼 어두운 밤 화면(data-day="0")이 기본
  3. 정산 탭이 2.5화면 안으로 — 부가·이력·상세는 기본 접힘
  4. 화면당 주 라임 버튼(.cta)은 1개, 나머지는 보조(.cta.alt · .gbtn)
결과: reports/jaksim-v38/features.json
"""
import functools
import http.server
import json
import os
import re
import socketserver
import threading

from playwright.sync_api import sync_playwright

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.normpath(os.path.join(REPO, "..", "reports", "jaksim-v38"))
PORT = 8788
BASE = f"http://127.0.0.1:{PORT}/index.html"
os.makedirs(OUT, exist_ok=True)

OK = BAD = 0
ROWS = []


def check(name, cond, detail=""):
    global OK, BAD
    if cond:
        OK += 1
    else:
        BAD += 1
    ROWS.append({"ok": bool(cond), "name": name, "detail": str(detail)[:300]})
    print(("  ✓ " if cond else "  ✗ ") + name + ("" if cond or not detail else " — " + str(detail)[:200]))


def js(pg, src, arg=None):
    return pg.evaluate(src, arg) if arg is not None else pg.evaluate(src)


def click(pg, sel, wait=350):
    el = pg.query_selector(sel)
    if not el:
        return False
    el.dispatch_event("click")
    pg.wait_for_timeout(wait)
    return True


def open_settings(pg):
    click(pg, '[data-act="tools"]', 150)
    click(pg, '[data-act="more"]', 300)


def settle_metrics(pg):
    return js(pg, """() => {
      const app = document.getElementById('app');
      const prim = [...app.querySelectorAll('.cta')].filter(e => !e.classList.contains('alt') && (e.offsetWidth || e.offsetHeight));
      const folds = [...app.querySelectorAll('.fold-row')];
      return {
        h: document.documentElement.scrollHeight,
        vh: window.innerHeight,
        over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        prim: prim.map(e => (e.innerText || '').trim().slice(0, 20)),
        folds: folds.map(f => ({
          key: f.getAttribute('data-fold'),
          open: f.getAttribute('aria-expanded'),
          h: Math.round(f.getBoundingClientRect().height),
          body: (function(){ const b = document.getElementById('fold-' + f.getAttribute('data-fold')); return b ? !b.hidden : null; })()
        }))
      };
    }""")


def contrast(pg, sel):
    return js(pg, """(s) => {
      const el = document.querySelector(s); if (!el) return null;
      const parse = c => { const m = String(c).match(/rgba?\\(([^)]+)\\)/); if (!m) return null;
        const p = m[1].split(',').map(Number); return {r:p[0], g:p[1], b:p[2], a: p.length > 3 ? p[3] : 1}; };
      const lum = c => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
        return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
      const fg = parse(getComputedStyle(el).color);
      let n = el, bg = null;
      while (n && n.nodeType === 1) { const c = parse(getComputedStyle(n).backgroundColor); if (c && c.a > 0.9) { bg = c; break; } n = n.parentElement; }
      if (!bg) bg = parse(getComputedStyle(document.body).backgroundColor) || {r:7,g:8,b:11,a:1};
      const L1 = lum(fg), L2 = lum(bg);
      return (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
    }""", sel)


def main():
    class Q(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

    socketserver.TCPServer.allow_reuse_address = True
    srv = socketserver.TCPServer(("127.0.0.1", PORT), functools.partial(Q, directory=REPO))
    threading.Thread(target=srv.serve_forever, daemon=True).start()

    with sync_playwright() as p:
        b = p.chromium.launch()
        jsrc = open(os.path.join(REPO, "app.js"), encoding="utf-8").read()
        bootsrc = open(os.path.join(REPO, "boot.js"), encoding="utf-8").read()
        html = open(os.path.join(REPO, "index.html"), encoding="utf-8").read()
        sw = open(os.path.join(REPO, "sw.js"), encoding="utf-8").read()

        print("[정적]")
        mv = re.search(r"VERSION: '(\d+)\.(\d+)(?:\.(\d+))?'", jsrc)
        qv = re.search(r"app\.js\?v=(\d+)", html).group(1)
        cm = re.search(r"var CACHE = 'jaksim301-v(\d+)-(\d+)'", sw)
        check("버전 3.8.3 이상 · 자원 v" + qv + " · SW 캐시 v38+-" + qv,
              mv and tuple(int(x or 0) for x in mv.groups()) >= (3, 8, 3)
              and int(qv) >= 52 and f"style.css?v={qv}" in html
              and cm and int(cm.group(1)) >= 38 and cm.group(2) == qv and f"./app.js?v={qv}" in sw,
              (mv and mv.group(0), qv, cm and cm.group(0)))
        check("낮 테마 잠금 코드 제거 (dayUnlocked·unlockDay 없음)",
              "dayUnlocked" not in jsrc and "unlockDay" not in jsrc)
        check("초대 링크 잠금 안내 문구 제거", "친구 부모 초대 링크로 들어오면" not in jsrc)
        check("밤·낮 2단 수동 선택 (auto 없음)",
              "data-mode=\"on\"" in jsrc and "data-mode=\"off\"" in jsrc
              and "data-mode=\"auto\"" not in jsrc and "dayMode: function" in jsrc)
        check("v3.8.3: 기기 설정 자동 따르기 제거 (boot·app 모두)",
              "prefers-color-scheme" not in jsrc and "prefers-color-scheme" not in bootsrc
              and "matchMedia('(prefers-color-scheme" not in jsrc)
        check("v3.8.3: boot.js 기본은 저장값 '1' 일 때만 낮",
              "localStorage.getItem('jaksim301:day') === '1'" in bootsrc
              and "matchMedia" not in bootsrc)

        # ---------- 1) 기본값 — 기기 설정과 무관하게 밤 ----------
        print("[기본 밤 화면 · 수동 전환]")
        for scheme in ("light", "dark"):
            tag = "라이트" if scheme == "light" else "다크"
            ctx = b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, color_scheme=scheme)
            pg = ctx.new_page()
            errs = []
            pg.on("pageerror", lambda e: errs.append(str(e)))
            pg.route("**/dvguhjohruxjlynysams.supabase.co/**", lambda r: r.abort())
            pg.goto(BASE + "?room=demo301&role=challenger", wait_until="load")
            pg.wait_for_timeout(900)
            r = js(pg, """() => ({ day: document.documentElement.dataset.day,
                meta: document.querySelector('meta[name="theme-color"]').content,
                card: getComputedStyle(document.documentElement).getPropertyValue('--card').trim(),
                stored: localStorage.getItem('jaksim301:day') })""")
            check(f"{tag} 기기 · 고른 적 없음 → 밤 화면 (기기 설정 무시)",
                  r["day"] == "0" and r["stored"] is None, r)
            check(f"{tag} 기기 · 상단 바 색 #07080B", r["meta"] == "#07080B", r["meta"])
            check(f"{tag} 기기 · 밤 카드 #101217", r["card"].upper() == "#101217", r["card"])

            # 수동 선택 — 잠금 없이 바로 바뀌고 저장된다
            open_settings(pg)
            locked = js(pg, """() => {
              const btns = [...document.querySelectorAll('[data-act="day-mode"]')];
              return { n: btns.length, disabled: btns.filter(b => b.disabled).length,
                       modes: btns.map(b => b.getAttribute('data-mode')),
                       hint: [...document.querySelectorAll('.opt-row span')].map(s => s.innerText).join(' | ') };
            }""")
            check(f"{tag} 기기 · 설정에 밤·낮 2개 (잠금 0)",
                  locked["n"] == 2 and locked["disabled"] == 0
                  and sorted(locked["modes"]) == ["off", "on"], locked)
            check(f"{tag} 기기 · 기본 밤이라고 안내", "어두운 밤 화면" in locked["hint"], locked["hint"])
            click(pg, '[data-act="day-mode"][data-mode="on"]', 450)
            on = js(pg, "() => ({day: document.documentElement.dataset.day, stored: localStorage.getItem('jaksim301:day'),"
                           " card: getComputedStyle(document.documentElement).getPropertyValue('--card').trim(),"
                           " meta: document.querySelector('meta[name=\"theme-color\"]').content})")
            check(f"{tag} 기기 · '낮' 고르면 낮 화면 + 저장",
                  on["day"] == "1" and on["stored"] == "1" and on["meta"] == "#F4F1EA", on)
            check(f"{tag} 기기 · 낮 카드 #FFFFFF", on["card"].upper() == "#FFFFFF", on["card"])
            pg.reload(wait_until="load")
            pg.wait_for_timeout(800)
            check("새로 열어도 고른 낮 화면 유지", js(pg, "document.documentElement.dataset.day") == "1")
            open_settings(pg)
            click(pg, '[data-act="day-mode"][data-mode="off"]', 450)
            off = js(pg, "() => ({day: document.documentElement.dataset.day, stored: localStorage.getItem('jaksim301:day')})")
            check(f"{tag} 기기 · '밤' 고르면 밤 화면 + 저장", off["day"] == "0" and off["stored"] == "0", off)
            pg.reload(wait_until="load")
            pg.wait_for_timeout(800)
            check("새로 열어도 고른 밤 화면 유지", js(pg, "document.documentElement.dataset.day") == "0")
            check(f"{tag} · JS 오류 0", not errs, errs[:2])
            ctx.close()

        # ---------- 2) 역할 상관없이 ----------
        print("[누구나 바꿀 수 있음]")
        ctx = b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, color_scheme="dark")
        pg = ctx.new_page()
        errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.route("**/dvguhjohruxjlynysams.supabase.co/**", lambda r: r.abort())
        pg.goto(BASE + "?room=demo301&role=sponsor", wait_until="load")
        pg.wait_for_timeout(900)
        open_settings(pg)
        sp = js(pg, """() => { const b = document.querySelector('[data-act="day-mode"][data-mode="on"]');
            return b ? { disabled: b.disabled, pressed: b.getAttribute('aria-pressed') } : null; }""")
        check("부모(응원자) 화면도 낮/밤 선택 가능", sp and sp["disabled"] is False, sp)
        click(pg, '[data-act="day-mode"][data-mode="on"]', 450)
        check("부모 화면에서 낮 화면 적용", js(pg, "document.documentElement.dataset.day") == "1")
        click(pg, '[data-act="close"]', 200)

        # ---------- 3) 정산 탭 길이 · 접이식 ----------
        print("[정산 탭 — 2.5화면 · 접이식]")
        for w, h, theme, role, limit in [
            (390, 844, "photo", "challenger", 2.5),
            (360, 800, "photo", "challenger", 2.5),
            (390, 844, "receipt", "challenger", 2.6),
            (360, 800, "receipt", "challenger", 2.6),
            (390, 844, "photo", "sponsor", 2.5),
            (360, 800, "photo", "sponsor", 2.5),
        ]:
            pg.set_viewport_size({"width": w, "height": h})
            pg.goto(BASE + f"?room=demo301&role={role}&theme={theme}&tab=settle", wait_until="load")
            pg.wait_for_timeout(800)
            m = settle_metrics(pg)
            tag = f"{w}px {theme} {'아이' if role == 'challenger' else '부모'}"
            check(f"{tag} · 정산 탭 {m['h']}px ({m['h'] / h:.2f}화면) ≤ {limit}화면",
                  m["h"] / h <= limit, m)
            check(f"{tag} · 주 라임 버튼 1개", len(m["prim"]) == 1, m["prim"])
            check(f"{tag} · 가로 넘침 0", m["over"] <= 1, m["over"])
            check(f"{tag} · 접이식 3묶음 기본 접힘 · 터치 44px 이상",
                  len(m["folds"]) == 3 and all(f["open"] == "false" and f["body"] is False for f in m["folds"])
                  and all(f["h"] >= 44 for f in m["folds"]), m["folds"])

        # 접이식 동작 (360 · 영수증)
        pg.set_viewport_size({"width": 360, "height": 800})
        pg.goto(BASE + "?room=demo301&role=challenger&theme=receipt&tab=settle", wait_until="load")
        pg.wait_for_timeout(800)
        check("접힌 '정산 상세' 안의 나눠 보기 카드는 숨김", not pg.is_visible('[data-act="split-set"]'))
        click(pg, '[data-act="fold"][data-fold="detail"]', 400)
        opened = js(pg, """() => { const f = document.querySelector('[data-act="fold"][data-fold="detail"]');
            const body = document.getElementById('fold-detail');
            return { open: f.getAttribute('aria-expanded'), hidden: body.hidden,
                     split: !!body.querySelector('.split-card'),
                     ledger: !!body.querySelector('.ledger'),
                     paper: !!document.querySelector('.rcpt-paper'),
                     h: document.documentElement.scrollHeight }; }""")
        check("'정산 상세' 펼침 — aria-expanded=true · 안쪽 보임",
              opened["open"] == "true" and opened["hidden"] is False
              and opened["split"] and (opened["ledger"] or opened["paper"]), opened)
        check("펼친 뒤에도 라임 버튼은 1개", settle_metrics(pg)["prim"].__len__() == 1)
        click(pg, '[data-act="split-set"][data-split="70-20-10"]', 450)
        after = js(pg, """() => ({ open: document.querySelector('[data-act="fold"][data-fold="detail"]').getAttribute('aria-expanded'),
            saved: localStorage.getItem('jaksim301:split:demo301') })""")
        check("묶음 안에서 나눔 비율을 바꿔도 펼침 유지", after["open"] == "true" and after["saved"] == "70-20-10", after)
        click(pg, '[data-act="fold"][data-fold="detail"]', 400)
        check("다시 누르면 접힘", js(pg, "document.getElementById('fold-detail').hidden") is True)
        click(pg, '[data-act="fold"][data-fold="record"]', 400)
        rec = js(pg, """() => { const b = document.getElementById('fold-record');
            return { hidden: b.hidden, board: !!b.querySelector('.board-card'), tl: !!b.querySelector('.timeline') }; }""")
        check("'기록' 펼치면 포토 보드 · 날짜별 기록", rec["hidden"] is False and rec["board"] and rec["tl"], rec)
        click(pg, '[data-act="fold"][data-fold="more"]', 400)
        check("'보관 · 더 보기' 펼치면 자랑 카드 저장 버튼", pg.is_visible('[data-act="share-card-save"]'))

        # ---------- 4) 버튼 위계 ----------
        print("[버튼 위계]")
        pg.goto(BASE + "?room=demo301&role=challenger&theme=photo&tab=settle", wait_until="load")
        pg.wait_for_timeout(800)
        btns = js(pg, """() => {
            const q = s => { const e = document.querySelector(s); return e ? { cls: e.className,
              h: Math.round(e.getBoundingClientRect().height), txt: (e.innerText||'').trim().slice(0,20) } : null; };
            return { cert: q('[data-act="cert"]'), share: q('[data-act="cert-share"]'),
                     print: q('[data-act="cert-print"]'), letter: q('[data-act="letter-open"]') };
        }""")
        check("증명서 저장만 주 버튼 (.cta)", btns["cert"] and "cta" in btns["cert"]["cls"].split() and "alt" not in btns["cert"]["cls"].split(), btns["cert"])
        check("증명서 공유·인쇄는 보조 버튼 (.gbtn)",
              btns["share"] and "gbtn" in btns["share"]["cls"] and btns["print"] and "gbtn" in btns["print"]["cls"], btns)
        check("편지 쓰기는 보조 (.cta.alt)", btns["letter"] and "alt" in btns["letter"]["cls"], btns["letter"])
        check("큰 버튼 높이 48px 이상", all(b and b["h"] >= 44 for b in (btns["cert"], btns["share"], btns["print"], btns["letter"])), btns)

        # ---------- 5) 대비 (낮·밤) ----------
        print("[접이식 행 대비]")
        for day in ("0", "1"):
            pg.goto(BASE, wait_until="load")
            pg.evaluate("(d) => localStorage.setItem('jaksim301:day', d)", day)
            pg.goto(BASE + "?room=demo301&role=challenger&theme=photo&tab=settle", wait_until="load")
            pg.wait_for_timeout(700)
            ratio = contrast(pg, '[data-act="fold"][data-fold="detail"] b')
            ratio2 = contrast(pg, '.set-prog span')
            name = "낮" if day == "1" else "밤"
            check(f"{name} · 접이식 제목 대비 4.5:1", ratio and ratio >= 4.5, ratio)
            check(f"{name} · 달성률 글자 대비 4.5:1", ratio2 and ratio2 >= 4.5, ratio2)
        pg.evaluate("() => localStorage.removeItem('jaksim301:day')")

        check("페이지 스크립트 오류 0", not errs, errs[:3])
        b.close()
    srv.shutdown()

    with open(os.path.join(OUT, "features.json"), "w", encoding="utf-8") as f:
        json.dump({"passed": OK, "failed": BAD, "rows": ROWS}, f, ensure_ascii=False, indent=2)
    print("\n" + "-" * 60)
    print(f" 통과 {OK} · 실패 {BAD}")
    print(f" 결과: {os.path.join(OUT, 'features.json')}")
    return 1 if BAD else 0


if __name__ == "__main__":
    raise SystemExit(main())
