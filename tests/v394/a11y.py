"""v3.9.4 출시 직전 — 접근성 자동 검사 (axe-core)

주요 화면 × 밝은/어두운 모드에 axe-core 를 넣고 돌린다. 심각(critical) · 중요(serious) 만 센다.
  (버튼 이름 없음 · 글자 대비 부족 · 이름표 없는 입력 · aria 오류 등)
터치 영역 44px 미만 버튼도 따로 센다 (실패로 치지 않고 숫자만).
  AXE=/경로/axe.min.js python3 tests/v394/a11y.py [포트]
  (npm i axe-core 로 받은 node_modules/axe-core/axe.min.js)
"""
import json, os, sys, threading, http.server, functools
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8820
AXE = os.environ.get("AXE", "")
BASE = f"http://127.0.0.1:{PORT}/"
SCREENS = [
    ("첫 화면", ""),
    ("새 계약서", "?new=1"),
    # v3.10.1 : 접힌 선택 항목을 모두 펼친 폼 · 어른 칩을 펼친 홈
    ("새 계약서 · 접힌 칸 펼침", "?new=1", "document.querySelectorAll('details[data-det]').forEach(d => { d.open = true; })"),
    ("홈 · 어른 계약 펼침", "?adult=1"),
    ("아이 오늘 (데모)", "?room=demo301&theme=photo"),
    ("부모 오늘 (데모)", "?room=demo301&role=sponsor&theme=photo"),
    ("받을 돈 탭", "?room=demo301&theme=photo&tab=settle"),
    ("계약서 탭", "?room=demo301&theme=photo&tab=contract"),
    ("증인 화면", "?room=demo301&role=witness&theme=photo"),
    ("영수증 테마", "?room=demo301&theme=receipt"),
    ("개인정보 처리방침", "privacy.html"),
    ("이용약관", "terms.html"),
]
SMALL_JS = """() => [...document.querySelectorAll('button, a[href], [role=button], input, select, textarea')]
  .filter(e => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && (r.width < 44 || r.height < 44)
      && !(e.tagName === 'A' && s.display === 'inline'); })   /* 문장 속 링크는 제외 (WCAG 2.5.8 예외) */
  .map(e => (e.getAttribute('aria-label') || e.innerText || e.getAttribute('data-act') || e.tagName).trim().slice(0, 18) + ' ' + Math.round(e.getBoundingClientRect().width) + 'x' + Math.round(e.getBoundingClientRect().height))"""


def serve():
    class Q(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a): pass
    h = functools.partial(Q, directory=ROOT)
    s = http.server.ThreadingHTTPServer(("127.0.0.1", PORT), h)
    threading.Thread(target=s.serve_forever, daemon=True).start()


def main():
    if not AXE or not os.path.exists(AXE):
        print("AXE=axe.min.js 경로가 필요해요"); sys.exit(2)
    serve()
    total, small_all, rows = 0, {}, []
    with sync_playwright() as p:
        b = p.chromium.launch()
        for scheme in ("light", "dark"):
            c = b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True,
                              color_scheme=scheme, timezone_id="Asia/Seoul", locale="ko-KR",
                              bypass_csp=True)   # axe 를 넣으려고 CSP 만 끈다 (검사용)
            c.route("**/dvguhjohruxjlynysams.supabase.co/**", lambda r: r.abort())
            c.route("**/cdn.jsdelivr.net/**", lambda r: r.abort())
            pg = c.new_page()
            for item in SCREENS:
                name, q = item[0], item[1]
                pg.goto(BASE + q, wait_until="load"); pg.wait_for_timeout(900)
                if len(item) > 2:
                    pg.evaluate("() => { " + item[2] + " }"); pg.wait_for_timeout(250)
                pg.add_script_tag(path=AXE)
                res = pg.evaluate("""async () => { const r = await axe.run(document, { resultTypes: ['violations'] });
                  return r.violations.filter(v => v.impact === 'critical' || v.impact === 'serious')
                    .map(v => ({ id: v.id, impact: v.impact, n: v.nodes.length, help: v.help,
                                 where: v.nodes.slice(0, 3).map(x => x.target.join(' ')) })); }""")
                small = pg.evaluate(SMALL_JS)
                n = sum(v["n"] for v in res)
                total += n
                small_all[name + " · " + scheme] = small
                rows.append((name, scheme, n, res, len(small)))
                print(("  ✓ " if n == 0 else "  ✗ ") + f"{name} · {'밝게' if scheme == 'light' else '어둡게'} — 심각·중요 {n}건 · 44px 미만 {len(small)}개", flush=True)
                for v in res:
                    print(f"      [{v['impact']}] {v['id']} ×{v['n']} — {v['help']} · {', '.join(v['where'])}")
            c.close()
        b.close()
    print(f"\n화면 {len(rows)}개 · 심각·중요 위반 합계 {total}건 · 44px 미만 합계 {sum(r[4] for r in rows)}개")
    out = os.environ.get("A11Y_OUT")
    if out:
        json.dump({"rows": [{"screen": r[0], "scheme": r[1], "n": r[2], "v": r[3], "small": small_all[r[0] + ' · ' + r[1]]} for r in rows]},
                  open(out, "w"), ensure_ascii=False, indent=1)
    sys.exit(1 if total else 0)


if __name__ == "__main__":
    main()
