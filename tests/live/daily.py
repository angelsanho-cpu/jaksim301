"""작심삼공일 — 라이브 매일 점검 (GitHub Actions 가 하루 1번 실행)

라이브 사이트(GitHub Pages) + 실서버(Supabase)를 사람 순서 그대로 한 바퀴 돈다.
  1) 첫 화면 · 데모 방 : 스크립트 오류 0, 가로 넘침 0, 파일 번호(app.js?v=)와 캐시 이름 짝
  2) 우리 집안일 맞춤도
  3) 새 계약서 로그인 게이트 (v3.11.0 부터 서버 방 생성은 로그인한 사람만):
     「로그인하고 서버에 올려요」 화면 · 링크 안 나옴 · 서버 방 생성 요청 없음 · 로그인 시트(카카오·이메일)
  4) 실서버 응답 : 없는 방·가짜 열쇠 읽기를 서버가 거절하는지 (서버에 아무것도 쓰지 않음)
  로그인 뒤 전체 루프(계약서 → 아이 서명·사진 → 확인 도장 → 시험 방 삭제)는 테스트 계정·CI 시크릿이
  준비되면 별도 점검으로 분리한다 (v3.11 이전 루프는 로그인 없이 방을 만들어 .link-box 타임아웃으로 실패했음).
결과는 한국어로 출력하고, 하나라도 실패하면 종료 코드 1 (GitHub 가 실패 메일을 보낸다).
키는 코드에 없다 — 앱이 원래 쓰는 공개 anon 키를 앱이 직접 쓴다.

  pip install playwright && python -m playwright install --with-deps chromium
  python3 tests/live/daily.py [결과폴더]
"""
import os, re, sys, time, urllib.request
from playwright.sync_api import sync_playwright

LIVE = os.environ.get("LIVE", "https://angelsanho-cpu.github.io/jaksim301/")
OUT = sys.argv[1] if len(sys.argv) > 1 else "live-out"
os.makedirs(OUT, exist_ok=True)
IMG = os.path.join(os.path.dirname(__file__), "..", "..", "demo", "sample-3.jpg")
R = []


def check(name, ok, detail=""):
    R.append((name, bool(ok), str(detail)[:200]))
    print(("  ✓ " if ok else "  ✗ ") + name + (" — " + str(detail)[:200] if detail and not ok else ""), flush=True)
    return bool(ok)


def get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers={"Cache-Control": "no-cache"}), timeout=30) as f:
        return f.read().decode("utf-8", "replace")


# 서명 시트(첫 기록 전 1번)가 뜨면 사람처럼 동의 → 획 → 저장. tests/mobile/sign.js 와 같은 순서
SIGN_JS = """() => {
  var save = document.querySelector('[data-act="first-sign-save"]');
  if (!save) return false;
  var ag = document.querySelector('[data-act="first-sign-agree"]');
  if (ag && ag.getAttribute('aria-checked') !== 'true') ag.click();
  var c = document.getElementById('sig2');
  if (c) {
    var r = c.getBoundingClientRect();
    var ev = function (t, x, y) { c.dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: r.left + x, clientY: r.top + y })); };
    ev('pointerdown', 20, 30);
    for (var i = 1; i <= 12; i++) ev('pointermove', 20 + i * 15, 30 + Math.round(Math.sin(i / 2) * 20));
    ev('pointerup', 200, 30);
  }
  save.click();
  return true;
}"""
CLOSE_JS = "() => { const x = document.querySelector('#sheet:not([hidden]) [data-act=\"close\"]'); if (x) x.click(); }"
LAYOUT_JS = "() => document.documentElement.scrollWidth - innerWidth"


def main():
    print("[1] 배포 파일")
    html = get(LIVE + "?nocache=" + str(int(time.time())))
    sw = get(LIVE + "sw.js?nocache=" + str(int(time.time())))
    v = re.findall(r"app\.js\?v=(\d+)", html)
    cache = re.search(r"jaksim301-v[\w]+-(\d+)", sw)
    check("index.html 의 app.js 번호 2곳이 같음", len(v) >= 2 and len(set(v)) == 1, v)
    check("sw.js 캐시 번호 = app.js 번호", bool(v and cache) and cache.group(1) == v[0], (v[:1], cache and cache.group(0)))

    with sync_playwright() as p:
        b = p.chromium.launch(**({"executable_path": os.environ["PW_CHROMIUM"]} if os.environ.get("PW_CHROMIUM") else {}))

        def phone(w=390, h=844):
            c = b.new_context(viewport={"width": w, "height": h}, is_mobile=True, has_touch=True,
                              timezone_id="Asia/Seoul", locale="ko-KR", device_scale_factor=2)
            pg = c.new_page(); pg.errs = []
            pg.on("pageerror", lambda e: pg.errs.append(str(e)))
            return pg

        def txt(pg):
            return pg.evaluate("() => (document.getElementById('app') || document.body).innerText")

        try:
            print("[2] 첫 화면 · 데모 방")
            d = phone()
            for name, q in (("첫 화면", ""), ("데모 아이 화면", "?room=demo301&theme=photo"), ("데모 부모 화면", "?room=demo301&role=sponsor&theme=photo")):
                d.goto(LIVE + q, wait_until="networkidle"); d.wait_for_timeout(800)
                check(name + " : 가로 넘침 0", d.evaluate(LAYOUT_JS) <= 1, d.evaluate(LAYOUT_JS))
            check("첫 화면 · 데모 : 스크립트 오류 0", not d.errs, d.errs[:2])

            print("[2b] 우리 집안일 맞춤도 (chores/)")
            ch = phone()
            ch.goto(LIVE + "chores/", wait_until="networkidle"); ch.wait_for_timeout(800)
            ch_ok = "맞춤도" in ch.inner_text("h1") and ch.query_selector("#go") is not None
            if ch_ok:
                ch.click("#go"); ch.wait_for_timeout(300)
                ch_ok = ch.query_selector(".opts button") is not None
            check("맞춤도 : 열림 · 첫 질문 · 가로 넘침 0 · 오류 0", ch_ok and ch.evaluate(LAYOUT_JS) <= 1 and not ch.errs,
                  (ch_ok, ch.evaluate(LAYOUT_JS), ch.errs[:2]))
            ch.context.close()

            print("[3] 새 계약서 : 로그인 게이트 (v3.11 부터 서버 방 생성은 로그인한 사람만)")
            mom = phone()
            mom.reqs = []
            mom.on("request", lambda r: mom.reqs.append(r.url) if "supabase.co" in r.url else None)
            mom.goto(LIVE + "?new=1&theme=photo", wait_until="networkidle")
            mom.click('button[data-act="startday"][data-start="0"]', timeout=5000)
            mom.click('button[data-act="consent-toggle"]')
            mom.fill("#nameChallenger", "점검아이"); mom.fill("#nameSponsor", "점검부모")
            mom.click('button[data-act="create-nosig"]'); mom.wait_for_timeout(2500)
            t = txt(mom)
            check("로그인 전 : 「로그인하고 서버에 올려요」 화면", "로그인하고 서버에 올려요" in t, t[:120])
            check("로그인 전 : 링크(.link-box) 안 나옴", mom.query_selector(".link-box") is None)
            created = [u for u in mom.reqs if "/rpc/jaksim_create" in u]
            check("로그인 전 : 서버에 방 생성 요청 없음", not created, created[:2])
            mom.click('button[data-act="auth-open"]', timeout=5000); mom.wait_for_timeout(1200)
            sheet = mom.evaluate("() => { const s = document.querySelector('#sheet:not([hidden])'); return s ? s.innerText : ''; }")
            check("로그인 시트 : 카카오 · 이메일 버튼", "카카오로 로그인" in sheet and "이메일로 로그인" in sheet, sheet[:120])
            mom.screenshot(path=os.path.join(OUT, "login-gate.png"))
            mom.evaluate(CLOSE_JS)
            check("새 계약서 · 로그인 시트 : 스크립트 오류 0", not mom.errs, mom.errs[:2])

            print("[4] 실서버 응답 (쓰기 없음)")
            # 없는 방·가짜 열쇠로 읽기 → 서버가 거절(token/denied/not_found)하면 서버·RPC 가 살아 있는 것
            sv = phone()
            sv.goto(LIVE + "?room=demo301", wait_until="networkidle")
            res = sv.evaluate("async () => { try { const v = await window.__jaksim.Cloud.pull('zzzzzzzzzzzzz', 'x'.repeat(24)); return 'OK ' + JSON.stringify(v).slice(0, 80); } catch (e) { return 'ERR ' + (e.code || '') + ' ' + (e.message || ''); } }")
            check("실서버 : 가짜 열쇠는 거절 (서버 응답 정상)", bool(re.match(r"ERR (token|denied|not_found)", res)), res)
            check("실서버 확인 : 스크립트 오류 0", not sv.errs, sv.errs[:2])
            # 로그인 뒤 전체 루프(계약서 → 아이 서명·사진 → 확인 도장 → 방 삭제)는 테스트 계정·CI 시크릿이 생기면 별도 점검으로 분리한다
        except Exception as e:
            check("흐름 중단 없음", False, repr(e)[:200])
        finally:
            b.close()

    bad = [r for r in R if not r[1]]
    lines = ["## 작심삼공일 라이브 매일 점검", "", "통과 %d · 실패 %d" % (len(R) - len(bad), len(bad)), ""]
    lines += [("- ✓ " if ok else "- ✗ ") + n + ("" if ok else " — " + d) for n, ok, d in R]
    summary = "\n".join(lines)
    print("\n" + summary)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as f:
            f.write(summary + "\n")
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
