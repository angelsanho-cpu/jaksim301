#!/usr/bin/env python3
"""작심삼공일 v3.11.6 검사 — P1 3건 (단계 요약 즉시 갱신 · 삭제/편지 문구 정합 · 체크형 데모)

  python3 tests/v3116/features.py

① 만들기 화면의 단계 요약(약속·보상·이름)이 입력 즉시 미리보기와 같은 값으로 바뀐다.
   · 직접 입력 1,000원 → 「2 보상」 요약 '하루 1,000원' · 미리보기 '매일 1,000원' · 최대 30,000
   · 약속·이름/호칭·완주 보너스·보상 티켓도 즉시 반영 · JS 오류 0
② 삭제 문구 충돌 0 — 약관·방침·FAQ·앱 시트의 일괄 삭제 단정 제거, '서버 삭제를 요청 + 실패 시 사본 잔존 가능' 예외 통일
   · 편지 「그 전엔 아무도 못 읽어요」 같은 절대 비공개 단정 제거 → 화면 공개 시점 기준 표현 · 실제 화면에서 확인
③ 데모 기본은 체크형 — ?room=demo301 오늘 인증 「체크 1번 · 2초」 · 체크 시트에 사진 입력칸 없음 · 실제 인증 성공
   · 사진형 데모는 &demo=photo (사진 10장 · 「사진 1장 · 5초」) · 상단 링크로 오간다
④ 버전 짝(3.11.6 · ?v=82 · sw 캐시)
"""
import functools
import http.server
import os
import re
import socketserver
import sys
import threading

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from version_pair import version_checks  # noqa: E402

OUT = os.path.normpath(os.path.join(REPO, "..", "reports", "jaksim-v3116"))
os.makedirs(OUT, exist_ok=True)
PORT = int(os.environ.get("PORT", 8856))
BASE = "http://127.0.0.1:%d/index.html" % PORT
OK = BAD = 0


def check(name, cond, detail=""):
    global OK, BAD
    OK += bool(cond)
    BAD += not cond
    print(("  ✓ " if cond else "  ✗ ") + name + ("" if cond or not detail else " — " + str(detail)[:260]), flush=True)


def read(name):
    return open(os.path.join(REPO, name), encoding="utf-8").read()


def static_checks():
    js, idx, sw, css = read("app.js"), read("index.html"), read("sw.js"), read("style.css")
    terms, priv, readme = read("terms.html"), read("privacy.html"), read("README.md")
    print("[정적 · 버전]")
    version_checks(check, "3.11.6", 82, 82)
    check("README 에 v3.11.6 절", "## v3.11.6 — P1 3건" in readme)
    check("docs/V3116_CHANGES.md 있음", os.path.getsize(os.path.join(REPO, "docs", "V3116_CHANGES.md")) > 500)

    print("[정적 · ① 단계 요약 단일 소스]")
    check("stepSubs(d) 한곳에서 요약 3개를 계산", "function stepSubs(d)" in js and "return [s1, s2, s3];" in js)
    check("renderCreate 와 patchPreview 가 같은 stepSubs 를 읽는다", js.count("stepSubs(d)") >= 3)
    check("단계 요약에 data-step-sub 표식", 'class="step-sub" data-step-sub="' in js)
    check("patchPreview 가 단계 요약을 다시 쓴다", "se.innerHTML = subs[si];" in js)

    print("[정적 · ② 삭제·편지 문구 정합]")
    # 옛 문구를 인용한 개정 이력 줄과, 푸시 구독 정리(FK cascade)를 말하는 알림 줄은 사진 삭제 문단이 아니라 제외
    all_txt = js + terms + idx + "\n".join(l for l in priv.splitlines() if "v3.11.3 (2026-12-31)" not in l and "알림" not in l)
    for bad in ("아무도 못 읽어요", "그 전엔 아무도", "나도 부모님도 못 봐요", "영구히 사라져요", "영구히 지워지고", "함께 지워집니다", "지우면 바로 삭제"):
        check("단정 문구 없음: 「%s」" % bad, bad not in all_txt)
    check("terms 방 삭제 : 서버 삭제를 요청 + 실패 시 사본 잔존", "서버의 계약·사진 삭제를 요청합니다. 서버 응답이 실패하면 사진 사본이 남을 수 있습니다." in terms)
    check("terms 회원탈퇴 : 함께 지워집니다 → 서버 삭제 요청·중단 안내", "기록·사진의 서버 삭제를 요청합니다" in terms and "이 경우 탈퇴 처리는 중단됩니다" in terms)
    check("privacy 방 삭제 : 실패 시 사본 잔존", "서버의 계약과 사진도 함께 삭제를 요청합니다. 서버 응답이 실패하면 사진 사본이 남을 수 있어요." in priv)
    check("privacy 회원탈퇴 ① : 서버 삭제 요청 + 실패 시 잔존", "①을 고른 경우 계약과 기록·사진의 서버 삭제를 요청하며, 서버 응답이 실패하면 사진 사본이 남을 수 있습니다" in priv)
    check("privacy 사진 보관 줄 : 실패 시 사본 잔존", "서버 사본도 삭제를 요청합니다(서버 응답이 실패하면 사본이 남을 수 있어요)" in priv)
    check("privacy 400일 자동 정리 : 실패 예외 한 줄", "자동 정리가 실패한 경우에는 남아 있을 수 있으며" in priv)
    check("index FAQ : 실패 시 사진 사본 잔존", "서버의 사진 삭제를 요청합니다. 서버 응답이 실패하면 사진 사본이 남을 수 있습니다." in idx)
    check("app FAQ : 실패 시 사진 사본 잔존", "서버의 사진 삭제를 요청해요. 서버 응답이 실패하면 사진 사본이 남을 수 있어요." in js)
    check("app 기록 초기화 확인 시트 : 실패 예외", "서버 사진 삭제를 요청해요. 서버 응답이 실패하면 사본이 남을 수 있어요. 되돌릴 수 없어요." in js)
    check("app 방 삭제 확인 시트 : 실패 예외", "서버의 계약과 사진도 삭제를 요청해요. 서버 응답이 실패하면 사진 사본이 남을 수 있어요. 되돌릴 수 없어요." in js)
    check("app 동의 요약 : 실패 예외", "기록 취소·방 삭제 때 서버 삭제를 요청해요(서버 응답이 실패하면 남을 수 있어요)" in js)
    check("app 회원탈퇴 시트 : 서버 삭제 요청 + 실패 예외", "기록·사진 삭제를 서버에 요청해요. 서버 응답이 실패하면 사본이 남을 수 있어요." in js and "서버 삭제를 요청하고, 카카오 연결을 끊어요" in js)
    check("편지 문구 4곳 : 화면 기준으로 정확히", js.count("그 전에는 앱 화면에 보여 주지 않아요") == 3
          and "그날 전에는 앱 화면에서 나도 부모님도 볼 수 없어요. 고칠 수도 없어요." in js
          and "30일이 끝나는 날 화면에서 열려요" in js)
    check("privacy : 편지 화면에서 열림 + 서버 저장 명시", "30일이 끝나는 날 화면에서 열림 — 내용은 다른 기록처럼 서버에 저장됨" in priv)
    check("terms : 편지 화면에서 열림 + 서버 저장 명시", "30일이 끝나는 날 화면에서 열립니다(내용은 다른 기록처럼 서버에 저장됩니다)" in terms)
    check("privacy : 개정 v3.11.6 · 시행일 2027-01-01", "시행일 2027년 1월 1일 · 개정 v3.11.6" in priv and "v3.11.6 (2027-01-01) · 문구 정비" in priv)
    check("terms : 개정 v3.11.6 · 시행일 2027-01-01", "시행일 2027년 1월 1일 · 개정 v3.11.6" in terms)

    print("[정적 · ③ 체크형 데모]")
    check("기본 데모는 체크형 · 사진형은 &demo=photo", "function isPhotoDemo()" in js and "get('demo') === 'photo'" in js
          and "verify: photoDemo ? 'photo' : 'check'" in js and "hasPhoto: photoDemo }" in js)
    check("사진 샘플은 사진형 데모에서만", "if (App.room !== 'demo301' || !isPhotoDemo()) return '';" in js)
    check("시드 버전 v3.11.6 · 체크/사진 종류 포함", "var SEED_V = 'v3.11.6'" in js and "SEED_V + ':' + (isPhotoDemo() ? 'photo' : 'check')" in js)
    check("데모 상단에 사진형/체크형 전환 링크", "사진형 데모 보기" in js and "체크형 데모로 보기" in js and "&demo=photo" in js)
    check("CSS 변경 없음(style.css 에 v3116 흔적 없음)", "v3116" not in css)


def browser_checks():
    from playwright.sync_api import sync_playwright

    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

    socketserver.TCPServer.allow_reuse_address = True
    srv = socketserver.TCPServer(("127.0.0.1", PORT), functools.partial(Quiet, directory=REPO))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    try:
        with sync_playwright() as p:
            b = p.chromium.launch()

            def page(q, w=390, h=844):
                c = b.new_context(viewport={"width": w, "height": h}, locale="ko-KR", timezone_id="Asia/Seoul",
                                  is_mobile=True, has_touch=True)
                for pat in ("**/*supabase*/**", "**/fonts.g*/**", "**/cdn.jsdelivr.net/**"):
                    c.route(pat, lambda r: r.abort())
                pg = c.new_page()
                pg.errs = []
                pg.on("pageerror", lambda e: pg.errs.append(str(e)))
                pg.goto(BASE + q, wait_until="load")
                pg.wait_for_timeout(900)
                return c, pg

            def subs(pg):
                return pg.evaluate("() => Array.from(document.querySelectorAll('.step-sub')).map(e => e.innerText)")

            # ---------- ① 단계 요약 즉시 갱신 ----------
            print("[① 만들기 — 금액·호칭·약속 요약이 입력 즉시 미리보기와 같아진다]")
            c, pg = page("?new=1")
            s0 = subs(pg)
            check("처음 요약 3개 : 약속 · 하루 5,000원 · 호칭 안내",
                  s0[0].endswith("체크 · 27일") and s0[1] == "하루 5,000원" and s0[2] == "실명 대신 호칭도 좋아요", s0)
            pg.fill("#goalInput", "매일 스마트폰 30분만")
            pg.wait_for_timeout(200)
            s1 = subs(pg)
            check("약속 입력 → 1 약속 요약 즉시 갱신", s1[0].startswith("매일 스마트폰 3…") and "체크 · 27일" in s1[0], s1[0])
            check("미리보기 제목도 같은 약속", pg.inner_text("#tpTitle") == "매일 스마트폰 30분만", pg.inner_text("#tpTitle"))
            pg.click('[data-act="amount"][data-amt="custom"]')
            pg.wait_for_timeout(250)
            pg.fill("#customAmt", "1000")
            pg.wait_for_timeout(250)
            s2 = subs(pg)
            check("직접 입력 1,000원 → 2 보상 요약 '하루 1,000원' (stale 5,000원 아님)", s2[1] == "하루 1,000원", s2)
            check("미리보기 '매일 1,000원' · 최대 30,000 (같은 값)",
                  pg.inner_text("#tpPerDay") == "매일 1,000원" and pg.inner_text("#tpAmount").strip() == "30,000",
                  (pg.inner_text("#tpPerDay"), pg.inner_text("#tpAmount")))
            check("최대 금액 안내 줄도 30,000원", "최대" in pg.inner_text("#amountLine") and "30,000원" in pg.inner_text("#amountLine"),
                  pg.inner_text("#amountLine"))
            pg.fill("#nameChallenger", "민준")
            pg.fill("#nameSponsor", "엄마")
            pg.wait_for_timeout(250)
            s3 = subs(pg)
            check("이름·호칭 입력 → 3 이름 요약 '민준 · 엄마'", s3[2] == "민준 · 엄마", s3)
            check("미리보기 이름도 민준 · 엄마", pg.inner_text("#tpChallenger").strip() == "민준" and pg.inner_text("#tpSponsor").strip() == "엄마")
            check("금액 요약은 그대로 하루 1,000원", s3[1] == "하루 1,000원", s3[1])
            pg.evaluate("() => { const d = document.querySelector('details[data-det=\"bonus\"]'); if (d) d.open = true; }")
            pg.wait_for_timeout(200)
            pg.click('.chip[data-act="bonus"]:not(.on)')
            pg.wait_for_timeout(300)
            s4 = subs(pg)
            check("완주 보너스 고르면 2 보상 요약에 ' + 보너스'", s4[1] == "하루 1,000원 + 보너스", s4[1])
            pg.click('[data-act="ticket-toggle"]')
            pg.wait_for_timeout(300)
            check("보상 티켓으로 바꾸면 2 보상 요약 '보상 티켓 1장'", subs(pg)[1] == "보상 티켓 1장", subs(pg)[1])
            pg.fill("#ticketInput", "놀이공원 하루")
            pg.wait_for_timeout(200)
            check("티켓 이름 입력 → 2 보상 요약 '놀이공원 하루' · 미리보기도 같은 이름",
                  subs(pg)[1] == "놀이공원 하루" and "놀이공원 하루" in pg.inner_text("#tpTicket"), (subs(pg)[1], pg.inner_text("#tpTicket")))
            check("① 화면 JS 오류 0 · 넘침 0", not pg.errs and pg.evaluate("() => document.documentElement.scrollWidth - innerWidth") <= 0, pg.errs[:2])
            c.close()

            # ---------- ② 편지 문구 (화면) ----------
            print("[② 편지 — 절대 비공개 단정이 화면에서 사라졌다]")
            c, pg = page("?new=1")
            pg.click('[data-act="creator"][data-who="challenger"]')
            pg.wait_for_timeout(350)
            hint = pg.inner_text("#letterFieldWrap .hint")
            check("만들기(아이) 편지 안내 : 화면 기준 표현", "30일이 끝나는 날 화면에서 열려요. 그 전에는 앱 화면에 보여 주지 않아요." in hint and "아무도 못 읽어요" not in hint, hint)
            c.close()

            c, pg = page("?room=demo301")
            pg.click('[data-act="letter-open"]')
            pg.wait_for_timeout(400)
            lead = pg.inner_text("#sheet .slead")
            check("편지 쓰기 시트 : 「그 전에는 앱 화면에 보여 주지 않아요」", "앱 화면에 보여 주지 않아요" in lead and "아무도 못 읽어요" not in pg.inner_text("#sheet"), lead)
            pg.click("#sheet [data-act=close]")
            pg.wait_for_timeout(200)
            # 봉인한 뒤 시트
            pg.evaluate("""() => window.__jaksim.Sync.send({ k: 'letter', text: '30일 뒤의 나에게. 오늘도 해냈어. 내일도 한 쪽만 읽어도 괜찮아. 천천히 가자.' })""")
            pg.wait_for_timeout(500)
            pg.reload(wait_until="load")
            pg.wait_for_timeout(900)
            card = pg.query_selector(".letter-card.sealed")
            check("편지 봉인 카드가 오늘 화면에 보인다", card is not None and "열려요" in card.inner_text(), card.inner_text()[:60] if card else None)
            if card:
                card.click()
                pg.wait_for_timeout(400)
                sh = pg.inner_text("#sheet")
                check("봉인 시트 : 「그날 전에는 앱 화면에서 나도 부모님도 볼 수 없어요」", "앱 화면에서 나도 부모님도 볼 수 없어요" in sh and "못 봐요" not in sh, sh[-90:])
                pg.click("#sheet [data-act=close]")
                pg.wait_for_timeout(150)
            check("② 편지 화면 JS 오류 0", not pg.errs, pg.errs[:2])
            c.close()

            # ---------- ③ 데모 : 기본 체크형 ----------
            print("[③ 데모 기본 — 체크형으로 바로 체험]")
            c, pg = page("?room=demo301&role=challenger&theme=photo")
            btn = pg.inner_text(".today-card .big-btn").replace("\n", " / ")
            check("데모 오늘 카드 : 「체크 1번 · 2초」 (사진 1장 아님)", "체크 1번 · 2초" in btn and "사진 1장" not in btn, btn)
            body = pg.inner_text("#app")
            check("데모 오늘 안내 : '버튼 한 번이면 끝나요'", "버튼 한 번이면 끝나요" in body and "사진 한 장이면 충분해요" not in body)
            check("데모 보드 샘플 사진 없음 · 수첩 '기록 10일'", pg.evaluate("() => Array.from(document.querySelectorAll('.mosaic img')).filter(i => i.getAttribute('src')).length") == 0
                  and "기록 10일" in pg.inner_text(".nb-open"), pg.inner_text(".nb-open"))
            link = pg.query_selector(".role-row a.switch")
            check("데모 상단에 '사진형 데모 보기' 링크(&demo=photo)", link is not None and link.inner_text().strip() == "사진형 데모 보기" and "demo=photo" in (link.get_attribute("href") or ""),
                  link.get_attribute("href") if link else None)
            pg.click(".today-card .big-btn")
            pg.wait_for_timeout(400)
            sh = pg.inner_text("#sheet")
            check("체크 시트 : '버튼 한 번이면 인증돼요' · 사진 입력칸 없음",
                  "오늘은 버튼 한 번이면 인증돼요" in sh and pg.query_selector("#sheet #photoInput") is None and "인증 기록은 두 사람만 볼 수 있어요" in sh, sh[:80])
            pg.click("#sheet #submitCheck")
            pg.wait_for_timeout(700)
            body2 = pg.inner_text("#app")
            check("체크 인증 완료 → 오늘 인증 완료 · 보드 11/30", "오늘 인증 완료" in body2 and "11 / 30" in body2 and "+3,000원" in body2, body2[:80])
            pg.screenshot(path=os.path.join(OUT, "demo-check-390.png"))
            check("③ 기본 데모 JS 오류 0 · 넘침 0", not pg.errs and pg.evaluate("() => document.documentElement.scrollWidth - innerWidth") <= 0, pg.errs[:2])
            c.close()

            c, pg = page("?room=demo301&role=challenger&theme=photo&tab=contract")
            cc = pg.inner_text("#app")
            check("데모 계약서 조항 : '매일 인증 체크 1번'", "체크 1번" in cc and "사진 1장" not in cc.split("계약서")[0][:1200] + cc[:1200], None)
            check("계약 조항에 사진 1장 없음", not re.search(r"매일 인증\s*사진", cc))
            c.close()

            # ---------- ③ 데모 : 사진형은 선택 ----------
            print("[③ 사진형 데모 — &demo=photo 로 열고 링크로 오간다]")
            c, pg = page("?room=demo301&demo=photo&role=challenger&theme=photo")
            btn = pg.inner_text(".today-card .big-btn").replace("\n", " / ")
            check("사진형 데모 오늘 카드 : 「사진 1장 · 5초」", "사진 1장 · 5초" in btn, btn)
            imgs = pg.evaluate("() => Array.from(document.querySelectorAll('.mosaic img')).filter(i => i.getAttribute('src')).length")
            check("사진형 데모 보드 사진 10장 · 수첩 '사진 10장'", imgs == 10 and "사진 10장" in pg.inner_text(".nb-open"), (imgs, pg.inner_text(".nb-open")))
            link = pg.query_selector(".role-row a.switch")
            check("데모 상단에 '체크형 데모로 보기' 링크", link is not None and link.inner_text().strip() == "체크형 데모로 보기", link.inner_text() if link else None)
            check("사진형 데모 JS 오류 0", not pg.errs, pg.errs[:2])
            pg.screenshot(path=os.path.join(OUT, "demo-photo-390.png"))
            if link:
                link.click()
                pg.wait_for_timeout(1000)
                check("링크 누르면 체크형 데모로 이동 (&demo=photo 없음)",
                      "demo=photo" not in pg.url and "체크 1번 · 2초" in pg.inner_text(".today-card .big-btn").replace("\n", " "), pg.url)
            c.close()

            # ---------- ④ 만들기 화면 캡처 (요약 동기화) ----------
            c, pg = page("?new=1")
            pg.fill("#goalInput", "매일 스마트폰 30분만")
            pg.click('[data-act="amount"][data-amt="custom"]')
            pg.wait_for_timeout(250)
            pg.fill("#customAmt", "1000")
            pg.fill("#nameChallenger", "민준")
            pg.fill("#nameSponsor", "엄마")
            pg.wait_for_timeout(250)
            pg.click('[data-act="creator"][data-who="sponsor"]')
            pg.wait_for_timeout(300)
            # 다시 값 채워 요약이 유지되는지 확인 후 캡처
            pg.fill("#goalInput", "매일 스마트폰 30분만")
            pg.wait_for_timeout(150)
            pg.fill("#customAmt", "1000")
            pg.fill("#nameChallenger", "민준")
            pg.fill("#nameSponsor", "엄마")
            pg.wait_for_timeout(250)
            pg.screenshot(path=os.path.join(OUT, "create-summary-sync-390.png"))
            check("④ 캡처 화면 요약 : 하루 1,000원 · 민준 · 엄마", subs(pg)[1] == "하루 1,000원" and subs(pg)[2] == "민준 · 엄마", subs(pg))
            c.close()
            b.close()
    finally:
        srv.shutdown()
        srv.server_close()


def main():
    static_checks()
    browser_checks()
    print("\n결과: %d 통과 · %d 실패" % (OK, BAD))
    sys.exit(1 if BAD else 0)


if __name__ == "__main__":
    main()
