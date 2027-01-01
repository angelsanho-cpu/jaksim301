#!/usr/bin/env python3
"""작심삼공일 v3.9.9 검사 — 보상 규칙 한 문장 · 약관 익명화 · 데모 서명 완료

    python3 tests/v399/features.py             # 결과만
    SHOTS=/경로 python3 tests/v399/features.py  # 390×844 캡처도 저장

PDF 분석표에서 코드와 대조해 확인된 결함 3건
  ① 보상 규칙 문구 통일 — '성공 기준을 채우면 보상이 확정돼요'(거짓)를 없애고
     '채운 날만큼 하루 금액이 쌓이고, 성공 기준을 채우면 완주 도장(+완주 보너스)' 한 문장을 모든 화면이 쓴다
  ② 약관·개인정보 문서의 감성약국·실명 제거 (밍기적약사로 통일)
  ③ 데모 방 — 10일 인증이 쌓였는데 '아직 서명 전이에요'가 뜨던 모순 · 성인 댄스 목표/사진 정리
Supabase 는 막고(오프라인) 기기 저장만으로 확인한다. 시각은 Date 를 덮어써 고정한다.
"""
import datetime
import functools
import http.server
import os
import re
import socketserver
import threading
import time
from playwright.sync_api import sync_playwright

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
PORT = int(os.environ.get("PORT", 8804))
BASE = f"http://127.0.0.1:{PORT}/index.html"
SHOTS = os.environ.get("SHOTS", "")
KST = datetime.timezone(datetime.timedelta(hours=9))
OK = BAD = 0
FAILS = []


def check(name, cond, detail=""):
    global OK, BAD
    OK += bool(cond)
    BAD += not cond
    if not cond:
        FAILS.append((name, str(detail)[:260]))
    print(("  ✓ " if cond else "  ✗ ") + name + ("" if cond or not detail else " — " + str(detail)[:240]))


def shot(pg, name):
    if not SHOTS:
        return
    try:
        os.makedirs(SHOTS, exist_ok=True)
        pg.screenshot(path=os.path.join(SHOTS, name + ".png"), full_page=False)
    except Exception:
        pass


def click(pg, sel):
    return pg.evaluate("(s) => { const e = document.querySelector(s); if (!e) return false;"
                       " e.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true})); return true; }", sel)


def txt(pg, sel):
    return pg.evaluate("(s) => { const e = document.querySelector(s); return e ? e.innerText : ''; }", sel)


def kst_ms(y, mo, d, h, mi, s=0):
    return int(datetime.datetime(y, mo, d, h, mi, s, tzinfo=KST).timestamp() * 1000)


def clock_script(target_ms):
    off = target_ms - int(time.time() * 1000)
    return """
      (function(){ var RD = Date; window.__off = %d;
        function FD(a,b,c,d,e,f,g){ if (!(this instanceof FD)) return new RD(RD.now() + window.__off).toString();
          var n = arguments.length; if (n === 0) return new RD(RD.now() + window.__off);
          return n === 1 ? new RD(a) : new RD(a,b,c===undefined?1:c,d||0,e||0,f||0,g||0); }
        FD.prototype = RD.prototype; FD.now = function(){ return RD.now() + window.__off; };
        FD.UTC = RD.UTC; FD.parse = RD.parse; window.Date = FD;
      })();
    """ % off


def new_page(b, width=390, at=None):
    ctx = b.new_context(viewport={"width": width, "height": 844})
    pg = ctx.new_page()
    pg.errs = []
    pg.on("pageerror", lambda e: pg.errs.append(str(e)))
    pg.route("**/dvguhjohruxjlynysams.supabase.co/**", lambda r: r.abort())
    if at:
        pg.add_init_script(clock_script(at))
    return pg


def drop(pg):
    try:
        pg.context.close()
    except Exception:
        pass


def overflow(pg):
    return pg.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")


def open_tab(pg, key):
    pg.evaluate("(k) => { const e = document.querySelector('[data-act=\"tab\"][data-tab=\"' + k + '\"]');"
                " if (e) e.click(); }", key)
    pg.wait_for_timeout(500)


def main():
    class Q(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

    socketserver.TCPServer.allow_reuse_address = True
    srv = socketserver.TCPServer(("127.0.0.1", PORT), functools.partial(Q, directory=REPO))
    threading.Thread(target=srv.serve_forever, daemon=True).start()

    js = open(os.path.join(REPO, "app.js"), encoding="utf-8").read()
    idx = open(os.path.join(REPO, "index.html"), encoding="utf-8").read()
    sw = open(os.path.join(REPO, "sw.js"), encoding="utf-8").read()
    readme = open(os.path.join(REPO, "README.md"), encoding="utf-8").read()
    privacy = open(os.path.join(REPO, "privacy.html"), encoding="utf-8").read()
    terms = open(os.path.join(REPO, "terms.html"), encoding="utf-8").read()

    print("[정적 · 버전]")
    check("VERSION 3.9.9 이상 · index ?v= 두 곳 · CSS 같은 번호",
          tuple(map(int, re.search(r"VERSION: '([\d.]+)'", js).group(1).split("."))) >= (3, 9, 9)
          and (lambda q: idx.count("app.js?v=" + q) == 2 and "style.css?v=" + q in idx)(re.search(r"app\.js\?v=(\d+)", idx).group(1)))
    check("sw : CACHE · 프리캐시 번호가 index 와 같다",
          (lambda q: re.search(r"var CACHE = 'jaksim301-v3\d+-" + q + "'", sw) is not None and "'./app.js?v=" + q + "'" in sw
           and "'./style.css?v=" + q + "'" in sw)(re.search(r"app\.js\?v=(\d+)", idx).group(1)))
    check("README v3.9.9 · 이번 절 + 지난 절",
          readme.startswith("# 작심삼공일 (jaksim301) — v3.")
          and "## v3.9.9 — 보상 규칙 한 문장" in readme
          and "## v3.9.8 — 최대 금액 산출 괄호·계산식 · 마감 시각" in readme)

    print("[정적 · ① 보상 규칙 한 문장]")
    check("ruleLine() 한 곳에서 문장을 만든다",
          "function ruleLine(cfg) {" in js and "채운 날만큼 하루 ' + won(per) + '원이 쌓여요" in js)
    check("'성공 기준을 채우면 보상이 확정' 거짓 문구가 없다",
          "보상이 확정" not in js and "보상도 확정" not in js)
    check("여정 띠 캡션도 ruleLine()", "7일 연속이면 소원권, ' + ruleLine() + '</p>'" in js)
    check("받을 돈 탭 규칙 줄도 ruleLine(cfg)", "'<p class=\"set-rule\">' + ruleLine(cfg) + '</p>'" in js)
    check("약속 요약 4단계도 ruleLine(cfg)", re.search(r"esc\(nameOf\('sponsor'\)\) \+ ' → ' \+ esc\(nameOf\('challenger'\)\) \+ ' · ' \+ ruleLine\(cfg\)", js) is not None)
    check("옛 두 갈래 문구('못 채워도 채운 날만큼')가 남아 있지 않다",
          "못 채워도 채운 날만큼" not in js)
    check("28·30일 칸도 '보상 확정' 대신 완주 도장·더 쌓임",
          "완주 도장을 찍는 날" in js and "일도 채우면 그만큼 더 쌓여요" in js)
    check("보상 티켓은 성공 기준에서만 열린다고 밝힌다",
          "보상이 열려요 · 못 채우면 열리지 않아요" in js)

    print("[정적 · ② 약관 익명화]")
    check("privacy·terms 에 '감성약국' 없음", "감성약국" not in privacy and "감성약국" not in terms)
    check("privacy·terms 에 실명 없음", "최산호" not in privacy and "최산호" not in terms)
    check("'밍기적약사'로 운영자 표기", "운영 밍기적약사 · 작심삼공일" in privacy
          and "서비스 운영: 밍기적약사 · 작심삼공일" in terms)

    print("[정적 · ③ 데모 일관성]")
    check("데모 시드가 두 사람 서명을 넣는다",
          "k: 'sign', role: 'challenger', sig: 'demo/sign-1.png'" in js
          and "k: 'sign', role: 'sponsor', sig: 'demo/sign-2.png'" in js)
    check("safeImg 가 데모 서명 파일을 허용", "/^demo\\/sign-\\d+\\.png$/" in js)
    check("서명 PNG 두 장이 있다",
          os.path.getsize(os.path.join(REPO, "demo", "sign-1.png")) > 1000
          and os.path.getsize(os.path.join(REPO, "demo", "sign-2.png")) > 1000)
    check("데모 목표가 부모–아이 (책 읽기 · 초등 프리셋 3,000원) · 완주 보너스",
          "goal: '매일 책 20분 읽기'" in js and "bonus: '가족 영화 보기'" in js and "perDay: 3000" in js)
    check("성인 댄스 목표·메모가 남아 있지 않다",
          "춤 연습" not in js and "오디션 지원'" not in js and "새 안무" not in js)

    with sync_playwright() as p:
        b = p.chromium.launch()

        # ---------- 첫 화면(랜딩) : 여정 띠 캡션 · 포토 보드 ----------
        print("[랜딩 · 390]")
        pg0 = new_page(b, 390, kst_ms(2026, 12, 15, 9, 0))
        pg0.goto(BASE + "?theme=photo", wait_until="load")
        pg0.wait_for_timeout(1500)
        cap = txt(pg0, ".jstrip-cap")
        check("여정 띠 캡션 = 새 규칙 문장 (보상 확정 아님)",
              "채운 날만큼 하루 금액이 쌓이고" in cap and "보상이 확정" not in cap, cap)
        hero = pg0.evaluate("() => [...document.querySelectorAll('.hero-board img')].map(i => [i.getAttribute('src'), i.naturalWidth])")
        check("랜딩 보드 사진 10장이 모두 로드된다", len(hero) == 10 and all(w and w > 0 for _, w in hero), hero[:3])
        check("랜딩 사진은 demo/sample-1..10", sorted(set(re.search(r"sample-(\d+)\.jpg", s).group(1) for s, _ in hero)) ==
              sorted(str(i) for i in range(1, 11)), [s for s, _ in hero])
        check("랜딩 · 넘침 0 · JS 오류 0", overflow(pg0) <= 0 and not pg0.errs, (overflow(pg0), pg0.errs))
        shot(pg0, "p00-landing")
        drop(pg0)

        # ---------- 데모 방 : 서명 완료 · 아이 목표 ----------
        print("[데모 방 · 390]")
        pg = new_page(b, 390, kst_ms(2026, 12, 15, 9, 0))
        pg.goto(BASE + "?room=demo301&demo=photo&theme=photo", wait_until="load")
        pg.wait_for_timeout(1800)
        body = pg.evaluate("() => document.body.innerText")
        check("상단에 '아직 서명 전이에요'가 없다", "아직 서명 전" not in body)
        check("'부모 서명 전'도 없다", "부모 서명 전" not in body)
        check("계약 목표가 '매일 책 20분 읽기' (v3.10.0 프리셋 문구)", "매일 책 20분 읽기" in body)

        open_tab(pg, "contract")
        sigs = pg.evaluate("() => [...document.querySelectorAll('.cc-sign img')].map(i => [i.getAttribute('src'), i.naturalWidth])")
        check("계약서에 두 사람 서명 이미지가 보인다",
              len(sigs) == 2 and all(w and w > 0 for _, w in sigs) and all("demo/sign" in s for s, _ in sigs), sigs)
        check("계약서에 '서명 전' 빈칸이 없다", "서명 전" not in pg.evaluate("() => document.body.innerText"))
        shot(pg, "p01-demo-contract")

        open_tab(pg, "settle")
        rule = txt(pg, ".set-rule")
        check("받을 돈 탭 규칙 줄 = 채운 날만큼 쌓임 + 완주 도장/보너스",
              rule.strip() == "채운 날만큼 하루 3,000원이 쌓여요. 성공 기준 27일을 채우면 완주 도장과 완주 보너스도 함께예요.", rule)
        check("저금통 금액은 3,000원 × 10일 = 30,000원", "30,000" in pg.evaluate("() => document.body.innerText"))
        check("390 · 넘침 0 · JS 오류 0", overflow(pg) <= 0 and not pg.errs, (overflow(pg), pg.errs))
        shot(pg, "p02-demo-settle")
        drop(pg)

        # ---------- 응원자(엄마) 화면 : 같은 규칙 문장 ----------
        print("[데모 방 · 응원자]")
        pg2 = new_page(b, 390, kst_ms(2026, 12, 15, 9, 0))
        pg2.goto(BASE + "?room=demo301&demo=photo&role=sponsor&theme=photo", wait_until="load")
        pg2.wait_for_timeout(1600)
        if pg2.query_selector('[data-act="takeover"]'):
            click(pg2, '[data-act="takeover"]')
            pg2.wait_for_timeout(250)
            click(pg2, '[data-act="takeover-yes"]')
            pg2.wait_for_timeout(900)
        open_tab(pg2, "settle")
        check("엄마 화면도 같은 문장", "채운 날만큼 하루 3,000원이 쌓여요" in txt(pg2, ".set-rule"), txt(pg2, ".set-rule"))
        check("엄마 화면에도 '부모 서명 전'이 없다", "부모 서명 전" not in pg2.evaluate("() => document.body.innerText"))
        check("JS 오류 0 (응원자)", not pg2.errs, pg2.errs)
        drop(pg2)

        # ---------- 데모 사진이 아이 책 읽기 세트로 바뀌었다 ----------
        print("[데모 사진]")
        pg3 = new_page(b, 390, kst_ms(2026, 12, 15, 9, 0))
        pg3.goto(BASE + "?room=demo301&demo=photo&theme=photo", wait_until="load")
        pg3.wait_for_timeout(1800)
        imgs = pg3.evaluate("() => [...document.querySelectorAll('.mosaic img')].map(i => [i.getAttribute('src'), i.naturalWidth])")
        check("보드 사진 10장이 모두 로드된다", len(imgs) >= 10 and all(w and w > 0 for _, w in imgs), imgs[:3])
        check("데모 사진은 demo/sample-1..10", set(re.search(r"sample-(\d+)\.jpg", s).group(1) for s, _ in imgs) ==
              set(str(i) for i in range(1, 11)), [s for s, _ in imgs])
        check("JS 오류 0 (사진)", not pg3.errs, pg3.errs)
        drop(pg3)

        # ---------- 360px ----------
        print("[360px]")
        pg4 = new_page(b, 360, kst_ms(2026, 12, 15, 9, 0))
        pg4.goto(BASE + "?room=demo301&demo=photo&theme=photo", wait_until="load")
        pg4.wait_for_timeout(1700)
        open_tab(pg4, "settle")
        wide = pg4.evaluate("""() => {
          const vw = document.documentElement.clientWidth, out = [];
          document.querySelectorAll('.set-rule, .jstrip-cap').forEach(el => {
            const r = el.getBoundingClientRect();
            if (r.right > vw + 2 || r.left < -2) out.push((el.className || el.tagName) + ' ' + Math.round(r.left) + '~' + Math.round(r.right));
          });
          return out;
        }""")
        check("360 · 홈 가로 넘침 0", overflow(pg4) <= 0, overflow(pg4))
        check("360 · 규칙 줄·캡션이 화면 안", wide == [], wide)
        check("360 · 규칙 문장 그대로", "채운 날만큼 하루 3,000원이 쌓여요" in txt(pg4, ".set-rule"), txt(pg4, ".set-rule"))
        check("360 · JS 오류 0", not pg4.errs, pg4.errs)
        shot(pg4, "p03-360")
        drop(pg4)

        b.close()

    print("\n== v3.9.9 점검: %d개 중 실패 %d" % (OK + BAD, BAD))
    if FAILS:
        for n, d in FAILS:
            print("   - " + n + (" — " + d if d else ""))
        raise SystemExit(1)


if __name__ == "__main__":
    main()
