"""작심삼공일 — 실기기 점검 (BrowserStack 진짜 아이폰 · 갤럭시)

우리 자동 검사는 크롬 엔진으로 폰을 흉내만 낸다. 이 스크립트는 BrowserStack 의 진짜 기기에서
라이브 사이트를 사람 순서대로 한 바퀴 돈다. 점검표: docs/REAL_PHONE_CHECK.md

  진짜 기기 = 부모 폰 , 이 컴퓨터의 크롬(Playwright) = 아이 폰 (다른 기기)
  A1 첫 화면 · 데모 아이/부모 화면 : 가로 넘침 0 · 스크립트 오류 0 · 스크린샷
  A2 새 계약서 작성 → 실서버에 방 저장 → 아이 링크
  A3 아이 폰(다른 기기)이 링크로 입장 → 서명 → 사진 인증
  A4 진짜 기기에서 아이 인증이 보임 → 확인 도장 (서명 시트 손가락 획 포함)
  A5 아이 폰(다른 기기)에 확인 도장이 보임
  A6 시험 방 삭제 (중간에 실패해도 반드시)

키는 코드에 없다 — 환경의 network secret(hub-cloud.browserstack.com)을 프록시가 넣는다.
  pip install selenium playwright
  python3 tests/realdevice/bs_flow.py [iphone|galaxy|local] [결과폴더]
  (local = 진짜 기기 대신 이 컴퓨터 크롬으로 같은 순서를 돌려 화면 선택자가 맞는지 먼저 확인)
"""
import os, re, sys, time, json

LIVE = os.environ.get("LIVE", "https://angelsanho-cpu.github.io/jaksim301/")
HUB = "https://hub-cloud.browserstack.com/wd/hub"
CA = "/root/.ccr/ca-bundle.crt"
IMG = os.path.join(os.path.dirname(__file__), "..", "..", "demo", "sample-3.jpg")
DEVICES = {
    "iphone": {"browserName": "safari", "bstack:options": {"deviceName": "iPhone 15", "osVersion": "17", "realMobile": "true"}},
    "galaxy": {"browserName": "chrome", "bstack:options": {"deviceName": "Samsung Galaxy S23", "osVersion": "13.0", "realMobile": "true"}},
}
SIGN_JS = """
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
"""
CLOSE_JS = "var x = document.querySelector('#sheet:not([hidden]) [data-act=\"close\"]'); if (x) x.click(); return true;"
LAYOUT_JS = "return document.documentElement.scrollWidth - window.innerWidth;"
TEXT_JS = "return (document.getElementById('app') || document.body).innerText;"
# 페이지가 뜬 뒤 오류 모으기 (Safari 는 로드 전 오류를 밖에서 못 읽는다 — 그래서 화면마다 손 동작 뒤에 다시 읽는다)
ERR_HOOK = """if (!window.__rdErr) { window.__rdErr = [];
  window.addEventListener('error', function (e) { window.__rdErr.push(String(e.message || e)); });
  window.addEventListener('unhandledrejection', function (e) { window.__rdErr.push('promise: ' + String(e.reason && e.reason.message || e.reason)); }); }
  return true;"""


class Real:
    """BrowserStack 진짜 기기 (Selenium)"""

    def __init__(self, key, run):
        from selenium import webdriver
        from selenium.webdriver.remote.client_config import ClientConfig
        from selenium.webdriver.remote.remote_connection import RemoteConnection
        caps = json.loads(json.dumps(DEVICES[key]))
        caps["bstack:options"].update({"projectName": "jaksim301", "buildName": "jaksim301 실기기 " + run,
                                       "sessionName": key + " 핵심 흐름", "consoleLogs": "errors",
                                       "networkLogs": "false", "idleTimeout": "180"})
        opts = webdriver.ChromeOptions() if caps["browserName"] == "chrome" else webdriver.SafariOptions()
        opts.set_capability("browserName", caps["browserName"])
        opts.set_capability("bstack:options", caps["bstack:options"])
        cfg = ClientConfig(remote_server_addr=HUB, ca_certs=CA if os.path.exists(CA) else None, timeout=300,
                           proxy=None)
        self.d = webdriver.Remote(command_executor=RemoteConnection(client_config=cfg), options=opts)
        self.d.set_page_load_timeout(90)
        self.errs = []

    def goto(self, url):
        self.collect()
        self.d.get(url); time.sleep(2.5); self.js(ERR_HOOK)

    def reload(self):
        self.collect()
        self.d.refresh(); time.sleep(2.5); self.js(ERR_HOOK)

    def js(self, src, *a):
        return self.d.execute_script(src, *a)

    def collect(self):
        try:
            e = self.js("var e = window.__rdErr || []; window.__rdErr = []; return e;") or []
            self.errs += e
        except Exception:
            pass

    def wait(self, css, t=30):
        end = time.time() + t
        while time.time() < end:
            if self.js("return !!document.querySelector(arguments[0]);", css):
                return True
            time.sleep(0.5)
        raise TimeoutError("안 보임: " + css)

    def click(self, css):
        from selenium.webdriver.common.by import By
        self.wait(css, 10)
        el = self.d.find_element(By.CSS_SELECTOR, css)
        self.js("arguments[0].scrollIntoView({block:'center'});", el); time.sleep(0.4)
        try:
            el.click()  # 진짜 손가락 탭 (WebDriver)
        except Exception:
            self.js("arguments[0].click();", el)
        time.sleep(0.8)

    def fill(self, css, v):
        from selenium.webdriver.common.by import By
        self.wait(css, 10)
        el = self.d.find_element(By.CSS_SELECTOR, css)
        self.js("arguments[0].scrollIntoView({block:'center'});", el)
        el.click(); el.clear(); el.send_keys(v); time.sleep(0.4)
        # 사람처럼 키보드를 내린 뒤 다음 버튼을 누른다 — 키보드가 닫히며 화면이 움직이는 중에 탭하면
        # 좌표가 빗나간다 (2026-12-15 갤럭시 S23 에서 확인: 키보드 내린 뒤 탭은 정상)
        self.js("if (document.activeElement) document.activeElement.blur(); return 1;"); time.sleep(1.5)

    def text(self):
        return self.js(TEXT_JS) or ""

    def shot(self, path):
        self.d.get_screenshot_as_file(path)

    def status(self, ok, why):
        try:
            self.js('browserstack_executor: ' + json.dumps({"action": "setSessionStatus", "arguments": {"status": "passed" if ok else "failed", "reason": why[:250]}}))
        except Exception:
            pass

    def close(self):
        self.collect()
        try:
            self.d.quit()
        except Exception:
            pass


class Local:
    """같은 순서를 이 컴퓨터 크롬으로 (선택자 미리 확인용) — 오류는 pageerror 로 전부 잡는다"""

    def __init__(self, browser, w=390, h=844):
        c = browser.new_context(viewport={"width": w, "height": h}, is_mobile=True, has_touch=True,
                                timezone_id="Asia/Seoul", locale="ko-KR", device_scale_factor=2)
        self.p = c.new_page(); self.errs = []
        self.p.on("pageerror", lambda e: self.errs.append(str(e)))

    def goto(self, url):
        self.p.goto(url, wait_until="networkidle"); self.p.wait_for_timeout(1200)

    def reload(self):
        self.p.reload(wait_until="networkidle"); self.p.wait_for_timeout(1200)

    def js(self, src, *a):
        return self.p.evaluate("(a) => { const arguments_ = a; return (function () {" + src + "}).apply(null, a); }", list(a))

    def wait(self, css, t=30):
        self.p.wait_for_selector(css, timeout=t * 1000)

    def click(self, css):
        self.p.click(css, timeout=10000); self.p.wait_for_timeout(800)

    def fill(self, css, v):
        self.p.fill(css, v)

    def text(self):
        return self.js(TEXT_JS)

    def shot(self, path):
        self.p.screenshot(path=path)

    def status(self, ok, why):
        pass

    def close(self):
        self.p.context.close()


def main():
    key = sys.argv[1] if len(sys.argv) > 1 else "local"
    run = time.strftime("%m%d-%H%M")
    out = sys.argv[2] if len(sys.argv) > 2 else "realdevice-out/" + key
    os.makedirs(out, exist_ok=True)
    R = []

    def check(name, ok, detail=""):
        R.append((name, bool(ok), str(detail)[:200]))
        print(("  ✓ " if ok else "  ✗ ") + name + (" — " + str(detail)[:200] if detail and not ok else ""), flush=True)
        return bool(ok)

    from playwright.sync_api import sync_playwright
    room, tok, dev = "", {}, None
    with sync_playwright() as p:
        b = p.chromium.launch()
        try:
            print("[연결] " + key)
            t0 = time.time()
            dev = Local(b) if key == "local" else Real(key, run)
            check("기기 연결 (%ds)" % (time.time() - t0), True)
            size = dev.js("return [window.innerWidth, window.innerHeight, navigator.userAgent];") if key != "local" else None
            if size: print("    화면 %sx%s · %s" % (size[0], size[1], size[2][:90]))

            print("[A1] 첫 화면 · 데모 화면")
            for i, (name, q) in enumerate((("첫 화면", ""), ("데모 아이 화면", "?room=demo301&theme=photo"),
                                           ("데모 부모 화면", "?room=demo301&role=sponsor&theme=photo"))):
                dev.goto(LIVE + q)
                ov = dev.js(LAYOUT_JS)
                check(name + " : 가로 넘침 0", ov is not None and ov <= 1, ov)
                dev.shot(os.path.join(out, "a1-%d.png" % i))
            # v3.10.4 : 첫 화면 탭 3개 — 진짜 손가락 탭으로 칸을 바꾸고, 칸마다 넘침 0 · 고른 칸만 보임
            dev.goto(LIVE)
            for t in ("info", "mine", "make"):
                dev.click('[data-act="home-tab"][data-tab="%s"]' % t)
                st = dev.js("return [...document.querySelectorAll('.home-panel')].filter(function (p) { return !p.hidden; }).map(function (p) { return p.id; }).join(',');")
                ov = dev.js(LAYOUT_JS)
                small = dev.js("""var n = 0; document.querySelectorAll('#hp-%s *').forEach(function (el) {
                    if (!el.offsetParent) return; var has = [].some.call(el.childNodes, function (c) { return c.nodeType === 3 && c.textContent.trim(); });
                    if (has && parseFloat(getComputedStyle(el).fontSize) < 14) n++; }); return n;""" % t)
                check("첫 화면 '%s' 칸 : 그 칸만 보임 · 가로 넘침 0 · 14px 미만 글씨 0" % t,
                      st == "hp-" + t and ov is not None and ov <= 1 and small == 0, (st, ov, small))
                dev.shot(os.path.join(out, "a1-tab-%s.png" % t))
            dev.collect() if hasattr(dev, "collect") else None
            check("첫 화면 · 데모 : 스크립트 오류 0", not dev.errs, dev.errs[:2])

            print("[A2] 진짜 기기(부모) : 계약서 작성 → 실서버 저장")
            dev.goto(LIVE + "?new=1&theme=photo")
            ov = dev.js(LAYOUT_JS)
            check("새 계약서 화면 : 가로 넘침 0", ov is not None and ov <= 1, ov)
            dev.click('button[data-act="startday"][data-start="0"]')
            dev.click('button[data-act="consent-toggle"]')
            dev.fill("#nameChallenger", "점검아이"); dev.fill("#nameSponsor", "점검부모")
            dev.shot(os.path.join(out, "a2-form.png"))
            dev.click('button[data-act="create-nosig"]')
            dev.wait(".link-box", 40)
            link = dev.js("return document.querySelector('.link-box').innerText.trim();")
            m = re.search(r"room=([\w-]+)", link or "")
            room = m.group(1) if m else ""
            check("실서버에 방 저장 · 아이 링크 받음", bool(room) and "#k=" in link, (link or "")[:60])
            tok = json.loads(dev.js("return localStorage.getItem('jaksim301:tk:' + arguments[0]) || '{}';", room) or "{}") if room else {}
            dev.shot(os.path.join(out, "a2-link.png"))
            dev.click('button[data-act="enter-room"]'); time.sleep(1.5)

            print("[A3] 다른 기기(아이) : 입장 → 서명 → 사진 인증")
            kid = Local(b)
            kid.goto(link)
            check("아이 화면 입장 · 주소창 열쇠 지움", "점검아이의 화면" in kid.text() and "#k=" not in kid.p.url, kid.p.url[-40:])
            kid.click('button[data-act="check"]')
            kid.p.set_input_files("#photoInput", IMG); kid.p.wait_for_timeout(1200)
            kid.click("#submitCheck"); kid.p.wait_for_timeout(1500)
            if kid.js(SIGN_JS): kid.p.wait_for_timeout(2500)
            kid.js(CLOSE_JS); kid.p.wait_for_timeout(300)
            check("아이 : 오늘 인증 완료", "오늘 인증 완료" in kid.text(), kid.text()[:120])

            print("[A4] 진짜 기기(부모) : 아이 인증 보임 → 확인 도장")
            seen = False
            for _ in range(10):
                dev.reload()
                if "오늘 인증 완료" in dev.text(): seen = True; break
            check("다른 기기의 인증이 진짜 기기에 보임", seen, dev.text()[:120])
            dev.shot(os.path.join(out, "a4-seen.png"))
            has_ap = dev.js("return !!document.querySelector('button[data-act=\"approve\"]');")
            if has_ap:
                dev.click('button[data-act="approve"]'); time.sleep(1.2)
                if dev.js(SIGN_JS): time.sleep(3)
            time.sleep(1.5)
            check("진짜 기기 : 서명 → 확인 도장 찍힘", bool(has_ap) and "확인했어요" in dev.text(), dev.text()[:120])
            ov = dev.js(LAYOUT_JS)
            check("부모 방 화면 : 가로 넘침 0", ov is not None and ov <= 1, ov)
            dev.shot(os.path.join(out, "a4-stamp.png"))

            print("[A5] 다른 기기(아이) : 확인 도장 보임")
            ok = False
            for _ in range(10):
                kid.reload(); kid.js(CLOSE_JS)
                if kid.js("return !!document.querySelector('.confirm-badge');"): ok = True; break
            check("진짜 기기가 찍은 도장이 다른 기기에 보임", ok)
            kid.shot(os.path.join(out, "a5-kid.png"))
            dev.collect() if hasattr(dev, "collect") else None
            check("진짜 기기 · 아이 : 스크립트 오류 0", not dev.errs and not kid.errs, (dev.errs + kid.errs)[:2])
        except Exception as e:
            check("흐름 중단 없음", False, repr(e)[:200])
            try:
                dev and dev.shot(os.path.join(out, "stop.png"))
            except Exception:
                pass
        finally:
            bad = [r for r in R if not r[1]]
            if dev:
                dev.status(not bad, "; ".join(n for n, _, _ in bad) or "모두 통과")
                dev.close()
            print("[A6] 시험 방 삭제")
            if room and tok.get("sponsor"):
                x = Local(b)
                x.goto(LIVE + "?room=demo301")
                res = x.p.evaluate("async ([r, t]) => await window.__jaksim.Cloud.deleteRoom(r, t)", [room, tok["sponsor"]])
                check("시험 방 삭제", bool(res and res.get("ok")), res)
                gone = x.p.evaluate("async ([r, t]) => { try { const v = await window.__jaksim.Cloud.pull(r, t); return JSON.stringify(v).slice(0, 120); } catch (e) { return 'ERR ' + (e.code || e.message); } }", [room, tok.get("challenger", "")])
                check("삭제 뒤 다시 열리지 않음", "ops" not in gone or "ERR" in gone or '"ops":[]' in gone or "not_found" in gone, gone)
            elif room:
                check("시험 방 삭제", False, "부모 열쇠를 못 찾음 — 방 " + room + " 을 손으로 지워 주세요")
            b.close()

    bad = [r for r in R if not r[1]]
    lines = ["## 실기기 점검 · " + key, "", "통과 %d · 실패 %d" % (len(R) - len(bad), len(bad)), ""]
    lines += [("- ✓ " if ok else "- ✗ ") + n + ("" if ok else " — " + d) for n, ok, d in R]
    print("\n" + "\n".join(lines))
    with open(os.path.join(out, "result.md"), "w") as f:
        f.write("\n".join(lines) + "\n")
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
