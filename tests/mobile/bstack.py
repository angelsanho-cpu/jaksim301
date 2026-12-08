"""작심삼공일 — 클라우드 실기기 점검 (BrowserStack Automate, W3C WebDriver)

키는 코드에 넣지 않는다. 실행 환경의 프록시가 hub-cloud.browserstack.com 요청에 인증을 넣어 준다.
라이브 사이트(GitHub Pages)를 실제 폰 브라우저로 연다. (사용자 승인) 실서버에 시험 방 1개를 만들고, 끝나면 부모 열쇠로 삭제한다.
  흐름: 아이폰 15(부모)가 계약서 생성 → 갤럭시 S24(아이)가 링크로 입장·인증 화면 → 아이폰 13(부모 링크)로 부모 화면 → 삭제

  python3 tests/mobile/bstack.py <결과폴더> [기기번호...]

기기마다:
  1) 첫 화면·데모 방(아이)·부모 화면·받을 돈 탭·영수증 테마 → 가로 넘침 0, 스크립트 오류 0, 버전 확인
  2) 아이폰: 홈 화면 추가 안내('방법') 보임
  3) qa.html(내 폰 점검) 자동 결과 수집
  4) 화면 캡처
세션은 idleTimeout 90초, 끝나면 반드시 닫는다.
"""
import base64, json, os, sys, time, urllib.request, urllib.error

HUB = "https://hub-cloud.browserstack.com/wd/hub"
LIVE = "https://angelsanho-cpu.github.io/jaksim301/"
OUT = sys.argv[1] if len(sys.argv) > 1 else "bstack-out"
os.makedirs(OUT, exist_ok=True)

DEVICES = [
    {"name": "iPhone 15 · Safari", "caps": {"browserName": "safari", "bstack:options": {"deviceName": "iPhone 15", "osVersion": "17", "realMobile": "true"}}, "ios": True, "flow": "create"},
    {"name": "Galaxy S24 · Chrome", "caps": {"browserName": "chrome", "bstack:options": {"deviceName": "Samsung Galaxy S24", "osVersion": "14.0", "realMobile": "true"}}, "ios": False, "flow": "kid"},
    {"name": "iPhone 13 · Safari (iOS 16)", "caps": {"browserName": "safari", "bstack:options": {"deviceName": "iPhone 13", "osVersion": "16", "realMobile": "true"}}, "ios": True, "flow": "parent"},
]
PAGES = [("첫 화면", ""), ("아이 화면(데모)", "?room=demo301"), ("부모 화면(데모)", "?room=demo301&role=sponsor"),
         ("받을 돈 탭", "?room=demo301&tab=settle"), ("영수증 테마", "?room=demo301&theme=receipt")]


def req(method, path, body=None, timeout=120):
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(HUB + path, data=data, method=method, headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(r, timeout=timeout) as f:
            return json.loads(f.read() or b"{}")
    except urllib.error.HTTPError as e:
        return {"value": {"error": "http %d" % e.code, "message": e.read().decode(errors="replace")[:300]}}


R = []
STATE = {}
SUPA = "https://dvguhjohruxjlynysams.supabase.co/rest/v1/rpc/"
PUBKEY = "sb_publishable_-jX_Oqp3PZ1ZOseT0dbODg_6iUHSsol"  # 앱에 들어 있는 공개 키 (service_role 아님)


def delete_room(room, token):
    r = urllib.request.Request(SUPA + "jaksim_delete_room", data=json.dumps({"p_room": room, "p_token": token}).encode(), method="POST",
                               headers={"Content-Type": "application/json", "apikey": PUBKEY, "Authorization": "Bearer " + PUBKEY})
    try:
        with urllib.request.urlopen(r, timeout=30) as f:
            return json.loads(f.read() or b"{}")
    except urllib.error.HTTPError as e:
        return {"ok": False, "err": "http %d" % e.code}
def check(dev, ok, name, detail=""):
    R.append({"dev": dev, "ok": bool(ok), "n": name, "d": str(detail)[:200]})
    print(("  ✓ " if ok else "  ✗ ") + name + (" — " + str(detail)[:160] if detail else ""), flush=True)


PROBE = """
var de=document.documentElement, vw=window.innerWidth;
var over=[].slice.call(document.querySelectorAll('body *')).filter(function(e){var r=e.getBoundingClientRect();return r.width>0&&r.right>vw+2&&getComputedStyle(e).position!=='fixed';}).length;
return {sw:de.scrollWidth, vw:vw, over:over, errs:(window.__bsErr||[]).slice(0,3), ver:(window.__jaksim&&window.__jaksim.V30&&window.__jaksim.V30.VERSION)||'', txt:(document.body&&document.body.innerText||'').slice(0,160)};
"""
HOOK = "window.__bsErr=[];window.addEventListener('error',function(e){window.__bsErr.push(String(e.message))});"


FILL = """
function setv(sel,v){var e=document.querySelector(sel); if(!e) return false; var d=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e),'value'); d.set.call(e,v); e.dispatchEvent(new Event('input',{bubbles:true})); e.dispatchEvent(new Event('change',{bubbles:true})); return true;}
function tap(sel){var e=document.querySelector(sel); if(!e) return false; e.click(); return true;}
"""


def flow(dev, name, js, go):
    step = dev.get("flow")
    if step == "create":
        go(LIVE + "?new=1&theme=photo"); time.sleep(5)
        js(FILL + "tap('button[data-act=\"startday\"][data-start=\"0\"]'); return true"); time.sleep(1)
        js(FILL + "tap('button[data-act=\"consent-toggle\"]'); return true"); time.sleep(1)
        ok = js(FILL + "return setv('#nameChallenger','실기기아이') && setv('#nameSponsor','실기기엄마')"); time.sleep(1)
        js(FILL + "tap('button[data-act=\"create-nosig\"]'); return true")
        link = ""
        for _ in range(20):
            time.sleep(1.5)
            link = js("var b=document.querySelector('.link-box'); return b? b.innerText.trim() : ''") or ""
            if link: break
        info = js("var k=Object.keys(localStorage).filter(function(k){return /^jaksim301:tk:/.test(k)})[0]||''; return {id:k.split(':').pop(), t:JSON.parse(localStorage.getItem(k)||'{}')}") or {}
        STATE.update({"link": link, "room": info.get("id"), "tok": (info.get("t") or {})})
        check(name, bool(ok) and link.startswith(LIVE) and "#k=" in link, "실서버에 계약서 생성 → 아이 초대 링크", (info.get("id") or "") + " " + link[:60])
    elif step == "kid" and STATE.get("link"):
        go(STATE["link"]); time.sleep(6)
        t = js("return document.body.innerText.slice(0,400)") or ""
        check(name, "실기기아이의 화면" in t, "아이 폰에서 링크로 입장 (서버에서 계약 받아옴)", t[:80].replace("\n", " "))
        js(FILL + "tap('button[data-act=\"check\"]'); return true"); time.sleep(2)
        has = js("return !!document.querySelector('#submitCheck, #photoInput, [data-act=\"cam-open\"]')")
        check(name, has, "아이 폰 오늘 인증 화면 열림 (카메라·사진 선택)")
    elif step == "parent" and STATE.get("room") and STATE["tok"].get("sponsor"):
        # 안심핑 실기기에서 나온 함정: 같은 폰에서 아이 링크 → 부모 링크로 바꿔 열기
        go(STATE["link"]); time.sleep(5)
        t0 = js("return document.body.innerText.slice(0,300)") or ""
        check(name, "실기기아이의 화면" in t0, "같은 폰 1단계: 아이 링크로 아이 화면", t0[:60].replace("\n", " "))
        go(LIVE + "?room=%s&role=sponsor#k=%s" % (STATE["room"], STATE["tok"]["sponsor"])); time.sleep(6)
        t = js("return document.body.innerText.slice(0,500)") or ""
        check(name, "실기기엄마의 화면" in t and "열쇠가 맞지 않아요" not in t, "다른 폰에서 부모 링크로 부모 화면 (서버 동기화)", t[:80].replace("\n", " "))


def run(dev):
    name = dev["name"]
    print("\n== " + name, flush=True)
    caps = json.loads(json.dumps(dev["caps"]))
    caps["bstack:options"].update({"sessionName": "jaksim301 " + name, "buildName": "jaksim301 v3.8.4 실기기", "idleTimeout": 90, "local": "false"})
    t0 = time.time()
    s = req("POST", "/session", {"capabilities": {"alwaysMatch": caps}}, timeout=300)
    sid = (s.get("value") or {}).get("sessionId") or s.get("sessionId")
    if not sid:
        check(name, False, "세션 시작", s.get("value"))
        return
    check(name, True, "실기기 세션 시작", "%.0fs" % (time.time() - t0))
    js = lambda src: (req("POST", "/session/%s/execute/sync" % sid, {"script": src, "args": []}).get("value"))
    go = lambda url: req("POST", "/session/%s/url" % sid, {"url": url}, timeout=180)
    try:
        for label, q in ([] if ONLY_IOS else PAGES):
            go(LIVE + q); time.sleep(3); js(HOOK); time.sleep(2)
            p = js(PROBE) or {}
            ok = isinstance(p, dict) and p.get("sw", 9999) <= p.get("vw", 0) + 1 and p.get("over", 1) == 0 and not p.get("errs")
            check(name, ok, label + " 가로 넘침·오류 0", {k: p.get(k) for k in ("sw", "vw", "over", "errs")} if isinstance(p, dict) else p)
            if label == "아이 화면(데모)":
                shot = req("GET", "/session/%s/screenshot" % sid).get("value")
                if isinstance(shot, str):
                    open(os.path.join(OUT, name.split(" ·")[0].replace(" ", "_") + "_kid.png"), "wb").write(base64.b64decode(shot))
        go(LIVE); time.sleep(3)
        src = js("return (document.querySelector('script[src*=\"app.js\"]')||{}).src||''") or ''
        check(name, "v=55" in src, "라이브 자원 v55", src[-20:])
        if dev["ios"]:
            go(LIVE + "?room=demo301"); time.sleep(4)
            # 처음 쓰는 폰: 상단 띠는 인증 3회 뒤에 나오고, 그 전에는 '더보기' 안의 '홈 화면 추가' 버튼
            js("var b=document.querySelector('[data-act=\"tools\"]'); if(b) b.click(); return true"); time.sleep(2)
            has = js("return !!document.querySelector('[data-act=\"install-guide\"]')")
            check(name, has, "아이폰 사파리: 더보기 안 '홈 화면 추가' 안내 보임")
            if has:
                js("document.querySelector('[data-act=\"install-guide\"]').click(); return true"); time.sleep(2)
                g = js("return document.body.innerText") or ""
                check(name, "공유" in g and "홈 화면에 추가" in g, "안내 열면 '공유 → 홈 화면에 추가' 순서 표시")
                shot = req("GET", "/session/%s/screenshot" % sid).get("value")
                if isinstance(shot, str):
                    open(os.path.join(OUT, name.split(" ·")[0].replace(" ", "_") + "_install.png"), "wb").write(base64.b64decode(shot))
        if not ONLY_IOS: flow(dev, name, js, go)
        if ONLY_IOS: return
        go(LIVE + "qa.html"); time.sleep(6)
        qa = js("return (document.body&&document.body.innerText||'').slice(0,1500)") or ''
        open(os.path.join(OUT, name.split(" ·")[0].replace(" ", "_") + "_qa.txt"), "w", encoding="utf-8").write(qa)
        check(name, len(qa) > 200, "내 폰 점검(qa.html) 자동 결과 수집", "%d자" % len(qa))
        shot = req("GET", "/session/%s/screenshot" % sid).get("value")
        if isinstance(shot, str):
            open(os.path.join(OUT, name.split(" ·")[0].replace(" ", "_") + "_qa.png"), "wb").write(base64.b64decode(shot))
    finally:
        req("DELETE", "/session/%s" % sid)
        print("  (세션 닫음 · %.1f분)" % ((time.time() - t0) / 60), flush=True)


ONLY_IOS = "--ios-hint" in sys.argv
picks = [int(x) for x in sys.argv[2:] if x.isdigit()] or list(range(len(DEVICES)))
for i in picks:
    run(DEVICES[i])
if STATE.get("room") and STATE.get("tok", {}).get("sponsor"):
    d = delete_room(STATE["room"], STATE["tok"]["sponsor"])
    check("정리", d.get("ok") is True, "시험 방 실서버에서 삭제", STATE["room"] + " " + json.dumps(d))
p = sum(r["ok"] for r in R)
json.dump({"pass": p, "total": len(R), "results": R}, open(os.path.join(OUT, "bstack.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print("\n결과: %d/%d" % (p, len(R)))
