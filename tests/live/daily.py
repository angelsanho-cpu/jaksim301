"""작심삼공일 — 라이브 매일 점검 (GitHub Actions 가 하루 1번 실행)

라이브 사이트(GitHub Pages) + 실서버(Supabase)를 사람 순서 그대로 한 바퀴 돈다.
  1) 첫 화면 · 데모 방 : 스크립트 오류 0, 가로 넘침 0, 파일 번호(app.js?v=)와 캐시 이름 짝
  2) 부모 폰이 계약서 생성 → 아이 링크
  3) 아이 폰이 링크로 입장 → 서명 → 사진 인증
  4) 부모 화면에 인증 반영 → 서명 → 확인 도장
  5) 아이 폰에 확인 도장 표시
  6) 시험 방 삭제 (실패·중단돼도 마지막에 반드시 삭제 시도) → 삭제 뒤 다시 열 수 없음 확인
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

    room, tok = "", {}
    with sync_playwright() as p:
        b = p.chromium.launch()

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

            print("[3] 부모 폰 : 계약서 생성")
            mom = phone()
            mom.goto(LIVE + "?new=1&theme=photo", wait_until="networkidle")
            mom.click('button[data-act="startday"][data-start="0"]', timeout=5000)
            mom.click('button[data-act="consent-toggle"]')
            mom.fill("#nameChallenger", "점검아이"); mom.fill("#nameSponsor", "점검부모")
            mom.click('button[data-act="create-nosig"]')
            mom.wait_for_selector(".link-box", timeout=30000)
            link = mom.inner_text(".link-box").strip()
            m = re.search(r"room=([\w-]+)", link)
            room = m.group(1) if m else ""
            check("실서버에 방 생성 · 아이 링크 받음", bool(room) and "#k=" in link, link[:60])
            tok = mom.evaluate("(r) => JSON.parse(localStorage.getItem('jaksim301:tk:' + r) || '{}')", room) if room else {}
            mom.click('button[data-act="enter-room"]'); mom.wait_for_timeout(1500)

            print("[4] 아이 폰 : 입장 → 서명 → 사진 인증")
            kid = phone()
            kid.goto(link, wait_until="networkidle"); kid.wait_for_timeout(1500)
            check("아이 화면으로 입장 · 주소창 열쇠 지움", "점검아이의 화면" in txt(kid) and "#k=" not in kid.url, kid.url[-40:])
            kid.click('button[data-act="check"]'); kid.wait_for_timeout(500)
            kid.set_input_files("#photoInput", IMG); kid.wait_for_timeout(1200)
            kid.click("#submitCheck"); kid.wait_for_timeout(1500)
            if kid.evaluate(SIGN_JS): kid.wait_for_timeout(2500)
            kid.evaluate(CLOSE_JS); kid.wait_for_timeout(300)
            check("아이 : 오늘 인증 완료", "오늘 인증 완료" in txt(kid), txt(kid)[:120])
            kid.screenshot(path=os.path.join(OUT, "kid.png"))

            print("[5] 부모 폰 : 인증 반영 → 확인 도장")
            ok = False
            for _ in range(10):
                mom.reload(wait_until="networkidle"); mom.wait_for_timeout(1500)
                if "오늘 인증 완료" in txt(mom): ok = True; break
            check("부모 화면에 아이 인증 반영", ok, txt(mom)[:120])
            ap = mom.query_selector('button[data-act="approve"]')
            if ap:
                ap.click(); mom.wait_for_timeout(1200)
                if mom.evaluate(SIGN_JS): mom.wait_for_timeout(2500)
            mom.wait_for_timeout(1500)
            check("부모 : 확인 도장 찍힘", bool(ap) and "확인했어요" in txt(mom), txt(mom)[:120])
            mom.screenshot(path=os.path.join(OUT, "mom.png"))

            print("[6] 아이 폰 : 확인 도장 표시")
            seen = False
            for _ in range(10):
                kid.reload(wait_until="networkidle"); kid.wait_for_timeout(1500)
                kid.evaluate(CLOSE_JS)
                if kid.query_selector(".confirm-badge"): seen = True; break
            check("아이 폰에 확인 도장 보임", seen)
            check("부모 · 아이 : 스크립트 오류 0", not mom.errs and not kid.errs, (mom.errs + kid.errs)[:2])
        except Exception as e:  # 중간에 막혀도 아래에서 방은 지운다
            check("흐름 중단 없음", False, repr(e)[:200])
        finally:
            print("[7] 시험 방 삭제")
            if room and tok.get("sponsor"):
                x = phone()
                x.goto(LIVE + "privacy.html", wait_until="load")  # 같은 출처에서 앱 함수를 쓰려면 앱을 연다
                x.goto(LIVE + "?room=demo301", wait_until="networkidle")
                res = x.evaluate("async ([r, t]) => await window.__jaksim.Cloud.deleteRoom(r, t)", [room, tok["sponsor"]])
                check("시험 방 삭제", bool(res and res.get("ok")), res)
                gone = x.evaluate("async ([r, t]) => { try { const v = await window.__jaksim.Cloud.pull(r, t); return JSON.stringify(v).slice(0, 120); } catch (e) { return 'ERR ' + (e.code || e.message); } }", [room, tok["challenger"]])
                check("삭제 뒤 아이 열쇠로 다시 열리지 않음", "ops" not in gone or "ERR" in gone or '"ops":[]' in gone or "not_found" in gone, gone)
            elif room:
                check("시험 방 삭제", False, "부모 열쇠를 못 찾음 — 방 " + room + " 을 손으로 지워 주세요")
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
