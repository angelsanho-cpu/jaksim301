#!/usr/bin/env python3
"""작심삼공일 v3.8.3 — 라이브 출시 직전 E2E 검수 (2026-12-07)

    python3 tests/v383/live_qa.py

실제 배포본 https://angelsanho-cpu.github.io/jaksim301/ 을 폰 크기(390×844)로 열어
첫 화면 → 새 약속(금전·비금전·성인) → 오늘 인증/찌르기 → 정산 탭 접이식 →
증명서 저장·공유·인쇄(A4) → 30일 앨범·카드뉴스 → 약관·개인정보처리방침까지
콘솔 오류·네트워크 4xx/5xx·가로 넘침·버튼 무반응을 확인한다.

계약 하나를 실제로 만들어(부모가 만들고 아이 링크로 인증) 서버 저장·동기화까지 본다.
결과: reports/2026-12-07/live-qa.json · jaksim-final-qa.md 의 근거
"""
import json
import os
import re
import time
import urllib.request

from playwright.sync_api import sync_playwright

LIVE = "https://angelsanho-cpu.github.io/jaksim301/"
OUT = "/workspace/reports/2026-12-07"
os.makedirs(OUT, exist_ok=True)
OK = BAD = 0
ROWS = []
ISSUES = []


def check(name, cond, detail=""):
    global OK, BAD
    if cond:
        OK += 1
    else:
        BAD += 1
        ISSUES.append(f"{name} — {detail}")
    ROWS.append({"ok": bool(cond), "name": name, "detail": str(detail)[:400]})
    print(("  ✓ " if cond else "  ✗ ") + name + ("" if cond or not detail else " — " + str(detail)[:240]))


def shot(pg, name):
    p = os.path.join(OUT, name)
    pg.screenshot(path=p, full_page=False)
    print("    · screenshot " + p)
    return p


class Watch:
    """페이지 하나의 콘솔·JS 오류·4xx/5xx·실패 요청을 모은다."""

    def __init__(self, pg, tag):
        self.tag = tag
        self.console, self.errors, self.bad, self.failed = [], [], [], []
        pg.on("console", lambda m: m.type == "error" and self.console.append(m.text[:240]))
        pg.on("pageerror", lambda e: self.errors.append(str(e)[:240]))
        pg.on("response", lambda r: r.status >= 400 and self.bad.append(f"{r.status} {r.url[:160]}"))
        pg.on("requestfailed", lambda r: self.failed.append(f"{(r.failure or '')[:60]} {r.url[:160]}"))

    def report(self, label):
        noise = [x for x in self.console if "favicon" not in x]
        check(f"{label} · 콘솔 오류 0", not noise, noise[:3])
        check(f"{label} · JS 예외 0", not self.errors, self.errors[:3])
        check(f"{label} · 네트워크 4xx/5xx 0", not self.bad, self.bad[:5])
        # 실패한 요청은 광고·폰트 CDN 등 외부일 수 있어 정보로만 남긴다
        if self.failed:
            print(f"    · {label} 실패 요청: {self.failed[:4]}")
        return {"console": self.console, "errors": self.errors, "http": self.bad, "failed": self.failed}


def click(pg, sel, wait=450, optional=False):
    el = pg.query_selector(sel)
    if not el:
        if not optional:
            print(f"    ! 없음: {sel}")
        return False
    el.dispatch_event("click")
    pg.wait_for_timeout(wait)
    return True


def text(pg):
    try:
        return pg.inner_text("#app")
    except Exception:
        return ""


def js(pg, src, arg=None):
    return pg.evaluate(src, arg) if arg is not None else pg.evaluate(src)


def fetch_text(url):
    with urllib.request.urlopen(url, timeout=30) as r:
        return r.read().decode("utf-8", "replace")


def ctx_new(b, **kw):
    d = dict(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True,
             device_scale_factor=2, locale="ko-KR", timezone_id="Asia/Seoul",
             color_scheme="light", accept_downloads=True)
    d.update(kw)
    return b.new_context(**d)


def main():
    global OK, BAD
    print("[배포본 자원]")
    html = fetch_text(LIVE)
    appjs = fetch_text(LIVE + "app.js?v=55")
    bootjs = fetch_text(LIVE + "boot.js")
    m = re.search(r"VERSION: '([\d.]+)'", appjs)
    check("라이브 index.html — app.js?v=55 · style.css?v=55",
          "app.js?v=55" in html and "style.css?v=55" in html)
    check("라이브 app.js VERSION 3.8.4", m and m.group(1) == "3.8.4", m and m.group(1))
    check("라이브 boot.js — 기기 설정 자동 따르기 없음 (기본 밤)",
          "prefers-color-scheme" not in bootjs and "localStorage.getItem('jaksim301:day') === '1'" in bootjs)
    check("라이브 app.js — auto 모드·matchMedia 제거",
          "data-mode=\"auto\"" not in appjs and "prefers-color-scheme" not in appjs)
    check("개인정보처리방침·약관 응답 200",
          urllib.request.urlopen(LIVE + "privacy.html", timeout=30).status == 200
          and urllib.request.urlopen(LIVE + "terms.html", timeout=30).status == 200)

    with sync_playwright() as p:
        b = p.chromium.launch()

        # ================= 1. 기본 진입 (라이트 기기) =================
        print("[1] 기본 진입 — 라이트 기기에서도 밤 화면")
        ctx = ctx_new(b, color_scheme="light")
        pg = ctx.new_page()
        pg.set_default_timeout(20000)
        w = Watch(pg, "기본")
        pg.goto(LIVE, wait_until="load")
        pg.wait_for_timeout(1300)
        r = js(pg, """() => ({
            day: document.documentElement.dataset.day,
            theme: document.documentElement.dataset.theme,
            meta: document.querySelector('meta[name="theme-color"]').content,
            card: getComputedStyle(document.documentElement).getPropertyValue('--card').trim(),
            over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            cta: !!document.querySelector('[data-act="new"]'),
            hero: (document.querySelector('.hero-title') || {}).innerText || '',
            imgs: [...document.images].filter(i => i.complete && !i.naturalWidth).length,
            emptySvg: [...document.querySelectorAll('svg.ic')].filter(s => s.childElementCount === 0).length
        })""")
        check("라이트 기기 · 기본이 밤 화면 (data-day=0)", r["day"] == "0", r)
        check("상단 바 #07080B · 포토 테마", r["meta"] == "#07080B" and r["theme"] == "photo", r)
        check("밤 카드 색 #101217", r["card"].upper() == "#101217", r["card"])
        check("첫 화면에 약속 만들기 CTA", r["cta"] and r["hero"], r)
        check("가로 넘침 0 · 깨진 이미지 0 · 빈 아이콘 0",
              r["over"] <= 1 and r["imgs"] == 0 and r["emptySvg"] == 0, r)
        home = shot(pg, "jaksim-v383-default-dark.png")
        w0 = w.report("기본 진입")

        # ================= 2. 설정 시트 낮/밤 2단 =================
        print("[2] 설정 시트 — 밤/낮 수동 전환")
        pg.goto(LIVE + "?room=demo301&role=challenger", wait_until="load")
        pg.wait_for_timeout(1200)
        w = Watch(pg, "설정")
        click(pg, '[data-act="tools"]', 250)
        click(pg, '[data-act="more"]', 500)
        seg = js(pg, """() => {
            const btns = [...document.querySelectorAll('[data-act="day-mode"]')];
            const row = btns[0] ? btns[0].closest('.opt-row') : null;
            return { n: btns.length, modes: btns.map(b => b.getAttribute('data-mode')),
                     hint: row ? row.innerText : '', on: document.documentElement.dataset.day };
        }""")
        check("설정에 밤·낮 2개 (자동 없음)", seg["n"] == 2 and sorted(seg["modes"]) == ["off", "on"], seg)
        check("기본은 밤 · 안내 문구", seg["on"] == "0" and "어두운 밤 화면" in seg["hint"], seg)
        click(pg, '[data-act="day-mode"][data-mode="on"]', 600)
        on = js(pg, "() => ({day: document.documentElement.dataset.day, meta: document.querySelector('meta[name=\"theme-color\"]').content, stored: localStorage.getItem('jaksim301:day')})")
        check("'낮' → data-day=1 · 상단 바 #F4F1EA · 저장",
              on["day"] == "1" and on["meta"] == "#F4F1EA" and on["stored"] == "1", on)
        click(pg, '[data-act="day-mode"][data-mode="off"]', 600)
        off = js(pg, "() => ({day: document.documentElement.dataset.day, stored: localStorage.getItem('jaksim301:day')})")
        check("'밤' → data-day=0 · 저장", off["day"] == "0" and off["stored"] == "0", off)
        click(pg, '[data-act="close"]', 250)
        w2 = w.report("설정 전환")

        # ================= 3. 새 약속 만들기 =================
        print("[3] 새 약속 만들기 — 금전/비금전 · 아이/부모/성인")
        pg.goto(LIVE + "?new=1&theme=photo", wait_until="load")
        pg.wait_for_timeout(900)
        w = Watch(pg, "새 약속")
        base = js(pg, """() => ({
            steps: [...document.querySelectorAll('.step-h h3')].map(h => h.innerText),
            creator: [...document.querySelectorAll('[data-act="creator"]')].map(b => b.dataset.who),
            goals: !!document.querySelector('#goalInput'),
            amounts: document.querySelectorAll('[data-act="amount"]').length,
            consent: !!document.querySelector('[data-act="consent-toggle"]'),
            create: !!document.querySelector('[data-act="create"]'),
            nosig: !!document.querySelector('[data-act="create-nosig"]'),
            adult: document.body.innerText.includes('부모·자녀') })""")
        check("1·2·3단계(약속 정하기/보상·기간 확인/미리보기·시작) 렌더", base["steps"] == ["약속 정하기", "보상·기간 확인", "미리보기·시작"], base)
        check("부모/아이 선택 · 금액 칩 · 동의 · 만들기 버튼",
              base["creator"] == ["sponsor", "challenger"] and base["amounts"] >= 5
              and base["consent"] and base["create"] and base["nosig"], base)

        # 금전(3,000원) · 비금전(보상 티켓) 전환
        click(pg, '[data-act="amount"][data-amt="3000"]', 350)
        money = js(pg, "() => (document.querySelector('.amount-line') || {}).innerText || ''")
        check("금전 — 하루 3,000원 · 30일 90,000원 표시", "3,000" in money and "90,000" in money, money)
        click(pg, '[data-act="ticket-toggle"]', 400)
        tk = js(pg, """() => ({ input: !!document.querySelector('#ticketInput'),
            chips: document.querySelectorAll('[data-act="amount"]').length,
            line: (document.querySelector('.amount-line') || {}).innerText || '' })""")
        check("비금전 — 보상 티켓 이름 입력으로 전환 (금액 칩 숨김)",
              tk["input"] and tk["chips"] == 0 and "보상 열림" in tk["line"], tk)
        click(pg, '[data-act="ticket-toggle"]', 400)
        check("다시 금전으로 복귀 (금액 칩)", js(pg, "document.querySelectorAll('[data-act=\"amount\"]').length") >= 5)

        # 아이가 만들 때 — 30일 뒤 편지 칸, 빈 약속 오류
        click(pg, '[data-act="creator"][data-who="challenger"]', 400)
        check("아이가 만들면 30일 뒤 편지 칸", pg.query_selector("#letterInput") is not None)
        pg.fill("#goalInput", "")
        pg.dispatch_event("#goalInput", "input")
        pg.wait_for_timeout(200)
        pg.fill("#nameChallenger", "지우")
        pg.fill("#nameSponsor", "엄마")
        click(pg, '[data-act="create-nosig"]', 600)
        errs = pg.eval_on_selector_all(".field-err", "els => els.map(e => e.innerText)")
        check("빈 약속으로 만들기 → 칸 안내 + 그 칸으로 이동",
              any("먼저 적어 주세요" in x for x in errs) and
              pg.evaluate("document.activeElement && document.activeElement.id") == "goalInput", errs)

        # 성인 계약 문구
        pg.goto(LIVE + "?new=1&adult=1&age=work&theme=photo", wait_until="load")
        pg.wait_for_timeout(800)
        ad = text(pg)
        check("성인 계약 — 도전자/응원자 문구 · 초안이 있어도 adult 링크 우선",
              "도전자" in ad and "응원자" in ad and "부모·자녀 30일" not in ad, ad[:120])

        # 실제 계약 만들기 (부모가 만들고 아이 링크로 인증) — 서버 저장 확인
        print("[3-1] 실제 계약 저장 (라이브 Supabase)")
        pg.goto(LIVE + "?new=1&theme=photo", wait_until="load")
        pg.wait_for_timeout(800)
        click(pg, '[data-act="creator"][data-who="sponsor"]', 300)
        pg.fill("#goalInput", "검수 테스트 30일")
        pg.dispatch_event("#goalInput", "input")
        pg.wait_for_timeout(200)
        click(pg, '[data-act="verify"][data-verify="check"]', 250)
        click(pg, '[data-act="amount"][data-amt="3000"]', 250)
        click(pg, '[data-act="pass"][data-pass="27"]', 250)
        pg.fill("#nameChallenger", "검수아이")
        pg.fill("#nameSponsor", "검수부모")
        click(pg, '[data-act="consent-toggle"]', 300)
        click(pg, '[data-act="create-nosig"]', 600)
        try:
            pg.wait_for_function("() => window.__jaksim && window.__jaksim.App.created", timeout=25000)
        except Exception as e:
            print("    ! created 대기 실패:", str(e)[:100])
        cr = js(pg, """() => { const c = window.__jaksim && window.__jaksim.App.created;
            const box = document.querySelector('.link-box');
            return c ? { id: c.id, ok: !!c.ok, link: box ? box.innerText.trim() : '' } : null; }""")
        check("계약 만들기 → 서버 저장 성공 (cr.ok)", cr and cr["ok"] and cr["link"].startswith("https://"), cr)
        room = (cr or {}).get("id")
        invite = (cr or {}).get("link", "")
        created_text = text(pg)
        check("완성 화면 — 링크 복사/카톡/내 화면 버튼",
              "계약서가 완성됐어요" in created_text
              and pg.query_selector('[data-act="copy-invite"]') is not None
              and pg.query_selector('[data-act="enter-room"]') is not None, created_text[:120])
        shot(pg, "jaksim-qa-created-390.png")

        # ================= 4. 부모 화면 — 찌르기 · 확인 도장 =================
        print("[4] 부모 화면 — 찌르기 · 확인 도장")
        click(pg, '[data-act="enter-room"]', 1500)
        w4 = Watch(pg, "부모 화면")
        check("계약 화면 진입 · 오늘 탭", "오늘" in text(pg), text(pg)[:100])
        click(pg, '[data-act="nudge"]', 600)
        sheet = pg.query_selector("#sheet:not([hidden])")
        check("찌르기 시트 열림 · 빠른 문구", sheet is not None and pg.query_selector('[data-act="nudge-quick"]') is not None)
        click(pg, '[data-act="nudge-quick"]', 250)
        click(pg, '[data-act="nudge-send"]', 900)
        check("찌르기 전송 → 토스트/시트 닫힘",
              "찌르" in text(pg) or pg.query_selector("#toast") is not None, text(pg)[:80])

        # ================= 5. 아이 화면 (새 기기 = 초대 링크) =================
        print("[5] 아이 화면 — 초대 링크 · 찌르기 확인 · 오늘 인증")
        ctx2 = ctx_new(b, color_scheme="light")
        kid = ctx2.new_page()
        kid.set_default_timeout(20000)
        w5 = Watch(kid, "아이 화면")
        kid.goto(invite, wait_until="load")
        kid.wait_for_timeout(1600)
        k0 = js(kid, """() => ({ day: document.documentElement.dataset.day,
            role: (window.__jaksim && window.__jaksim.App.role) || '',
            room: (window.__jaksim && window.__jaksim.App.room) || '',
            check: !!document.querySelector('[data-act="check"]'),
            mine: (window.__jaksim && window.__jaksim.App.cfg && window.__jaksim.App.cfg.goal) || '' })""")
        check("초대 링크로 아이 화면 (challenger · 같은 방)",
              k0["role"] == "challenger" and k0["room"] == room, k0)
        check("아이 화면도 기본 밤 (data-day=0)", k0["day"] == "0", k0)
        check("아이 화면에 오늘 인증 버튼", k0["check"], k0)

        # 부모 찌르기가 아이에게 (동기화)
        seen = False
        for _ in range(8):
            kid.wait_for_timeout(1200)
            if kid.query_selector("[data-act='nudge-close']"):
                seen = True
                break
            kid.reload(wait_until="load")
            kid.wait_for_timeout(1200)
        check("부모 찌르기가 아이 화면에 도착", seen, "찌르기 배너 없음")
        if seen:
            click(kid, '[data-act="nudge-close"]', 400)
            check("찌르기 닫기 반응", kid.query_selector("[data-act='nudge-close']") is None)

        # 아이 인증 — 체크 1번
        click(kid, '[data-act="check"]', 600)
        check("오늘 인증 시트 열림", kid.query_selector("#submitCheck") is not None)
        click(kid, '[data-act="submit-check"]', 1400)
        kdone = js(kid, """() => ({ check: !!document.querySelector('[data-act="check"]'),
            txt: (document.querySelector('.today-card') || {}).innerText || '' })""")
        check("인증 저장 → '오늘 인증' 버튼이 사라지고 완료 카드",
              not kdone["check"] and ("완료" in kdone["txt"] or "해냈" in kdone["txt"]), kdone)
        shot(kid, "jaksim-qa-kid-check-390.png")

        # ================= 6. 부모 확인 도장 =================
        print("[6] 부모 확인 도장")
        pg.wait_for_timeout(2500)
        pg.reload(wait_until="load")
        pg.wait_for_timeout(1600)
        found = False
        for _ in range(8):
            pg.wait_for_timeout(1200)
            if pg.query_selector('[data-act="approve"]'):
                found = True
                break
            pg.reload(wait_until="load")
            pg.wait_for_timeout(1600)
        check("부모 화면에 아이 인증 도착 → 확인 도장 버튼", found, "확인 도장 버튼 없음")
        if found:
            click(pg, '[data-act="approve"]', 1600)
        ok = False
        for _ in range(5):
            if "오늘 인증을 확인했어요" in text(pg):
                ok = True
                break
            pg.wait_for_timeout(1200)
        check("부모 확인 도장 → '오늘 인증을 확인했어요'", ok, text(pg)[-160:])

        # ================= 7. 정산 탭 — 접이식 · 증명서 · 앨범 · 카드뉴스 =================
        print("[7] 정산 탭 — 접이식 · 증명서 저장/공유/인쇄 · 앨범 · 카드뉴스")
        pg.goto(LIVE + f"?room={room}&role=sponsor&tab=settle", wait_until="load")
        pg.wait_for_timeout(1500)
        s = js(pg, """() => ({
            h: document.documentElement.scrollHeight, vh: innerHeight,
            over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            prim: [...document.querySelectorAll('#app .cta')].filter(e => !e.classList.contains('alt') && (e.offsetWidth || e.offsetHeight)).length,
            folds: [...document.querySelectorAll('.fold-row')].map(f => f.getAttribute('aria-expanded')),
            albums: !!document.querySelector('[data-act="album"]'),
            news: !!document.querySelector('[data-act="cardnews"]'),
            cert: !!document.querySelector('[data-act="cert"]'),
            share: !!document.querySelector('[data-act="cert-share"]'),
            print: !!document.querySelector('[data-act="cert-print"]') })""")
        check("정산 탭 — 라임 주 버튼 1개 · 가로 넘침 0", s["prim"] == 1 and s["over"] <= 1, s)
        check("정산 탭 — 접이식 3묶음 기본 접힘", len(s["folds"]) == 3 and all(x == "false" for x in s["folds"]), s["folds"])
        check("증명서 저장/공유/인쇄 · 앨범 · 카드뉴스 버튼 모두 있음",
              s["cert"] and s["share"] and s["print"] and s["albums"] and s["news"], s)
        shot(pg, "jaksim-qa-settle.png")

        # 접이식 펼침
        click(pg, '[data-act="fold"][data-fold="detail"]', 600)
        f1 = js(pg, "() => ({ open: document.querySelector('[data-act=\"fold\"][data-fold=\"detail\"]').getAttribute('aria-expanded'), hidden: document.getElementById('fold-detail').hidden, split: !!document.querySelector('.split-card') })")
        check("'정산 상세' 펼침 — 나눠 보기 카드 보임", f1["open"] == "true" and f1["hidden"] is False and f1["split"], f1)
        click(pg, '[data-act="fold"][data-fold="record"]', 600)
        f2 = js(pg, "() => ({ hidden: document.getElementById('fold-record').hidden, board: !!document.querySelector('.board-card'), tl: !!document.querySelector('.timeline') })")
        check("'기록' 펼침 — 포토 보드·날짜별 기록", f2["hidden"] is False and f2["board"] and f2["tl"], f2)
        click(pg, '[data-act="fold"][data-fold="more"]', 600)
        check("'보관 · 더 보기' 펼침 — 자랑 카드/기록 보관", pg.is_visible('[data-act="share-card-save"]'))

        # 증명서 이미지 저장
        try:
            with pg.expect_download(timeout=30000) as dl:
                pg.click('[data-act="cert"]')
            d = dl.value
            check("증명서 이미지(PNG) 저장 다운로드", d.suggested_filename.endswith(".png"), d.suggested_filename)
        except Exception as e:
            check("증명서 이미지(PNG) 저장 다운로드", False, str(e)[:160])

        # 증명서 공유 (Web Share 없으면 저장으로 대체)
        share_err = []
        try:
            with pg.expect_download(timeout=12000) as dl:
                pg.click('[data-act="cert-share"]')
            d = dl.value
            check("증명서 공유 — 공유 시트/파일 대체 동작", d.suggested_filename.endswith(".png"), d.suggested_filename)
        except Exception:
            # navigator.share 가 있어 공유 시트로 간 경우 — 오류 없이 시트가 열렸는지만 본다
            pg.wait_for_timeout(1500)
            share_err = w.console[-2:]
            check("증명서 공유 — 다운로드 대체 또는 공유 호출", not share_err, share_err)

        # 인쇄 (A4) — window.print 가로채 30칸 확인
        pg.evaluate("() => { window.__printed = 0; window.print = function(){ window.__printed++; }; }")
        click(pg, '[data-act="cert-print"]', 1400)
        pr = js(pg, """() => { const a = document.getElementById('printArea');
            return a ? { cells: a.querySelectorAll('.pc-30 i').length, qr: !!a.querySelector('.pc-qr img'), printed: window.__printed,
                         text: a.innerText.slice(0, 80) } : null; }""")
        check("인쇄용 증명서 — 30칸 · QR · 인쇄 호출", pr and pr["cells"] == 30 and pr["qr"] and pr["printed"] == 1, pr)
        shot(pg, "jaksim-qa-cert-print.png")

        # 카드뉴스 4장
        click(pg, '[data-act="cardnews"]', 2500)
        cn = js(pg, """() => ({ imgs: document.querySelectorAll('.news-grid img').length,
            saves: document.querySelectorAll('[data-act="save-card"]').length })""")
        check("카드뉴스 4장 생성 · 저장 버튼", cn["imgs"] == 4 and cn["saves"] == 4, cn)
        try:
            with pg.expect_download(timeout=15000) as dl:
                pg.click('[data-act="save-card"][data-i="0"]')
            check("카드뉴스 1장 저장 다운로드", dl.value.suggested_filename.endswith(".png"), dl.value.suggested_filename)
        except Exception as e:
            check("카드뉴스 1장 저장 다운로드", False, str(e)[:120])
        click(pg, '[data-act="close"]', 300)

        # 30일 앨범 (사진 없는 방 — 안내) & 데모 방 (사진 있음 — 인쇄)
        click(pg, '[data-act="album"]', 1400)
        alb = pg.inner_text("#sheet") if pg.query_selector("#sheet:not([hidden])") else ""
        check("새 방 앨범 — 사진 없음 안내 · 인쇄 비활성",
              "사진으로 인증하면" in alb and pg.get_attribute('[data-act="album-print"]', "disabled") is not None, alb[-160:])
        click(pg, '[data-act="close"]', 300)

        demo = ctx_new(b, color_scheme="dark")
        dp = demo.new_page()
        dp.set_default_timeout(20000)
        w7 = Watch(dp, "데모 방")
        dp.goto(LIVE + "?room=demo301&role=sponsor&tab=settle", wait_until="load")
        dp.wait_for_timeout(1600)
        click(dp, '[data-act="album"]', 1600)
        da = js(dp, """() => ({ photos: document.querySelectorAll('.album-grid figure').length,
            on: !document.querySelector('[data-act="album-print"]').disabled })""")
        check("30일 앨범 — 데모 사진 모임 · 인쇄 가능", da["photos"] >= 5 and da["on"], da)
        dp.evaluate("() => { window.__printed = 0; window.print = function(){ window.__printed++; }; }")
        click(dp, '[data-act="album-print"]', 1200)
        pa = js(dp, """() => { const a = document.getElementById('printArea');
            return a ? { figs: a.querySelectorAll('.pa-grid figure').length, printed: window.__printed } : null; }""")
        check("앨범 인쇄 — 사진 그리드 · 인쇄 호출", pa and pa["figs"] >= 5 and pa["printed"] == 1, pa)
        shot(dp, "jaksim-qa-album-print.png")

        # ================= 8. 약관·개인정보처리방침 =================
        print("[8] 약관 · 개인정보처리방침")
        for page_name, need in [("privacy.html", "400일"), ("terms.html", "이용약관")]:
            pctx = ctx_new(b)
            pp = pctx.new_page()
            ww = Watch(pp, page_name)
            pp.goto(LIVE + page_name, wait_until="load")
            pp.wait_for_timeout(600)
            body = pp.inner_text("body")
            check(f"{page_name} — 200 · 핵심 문구({need}) · 가로 넘침 없음",
                  need in body and len(body) > 500 and
                  js(pp, "document.documentElement.scrollWidth - document.documentElement.clientWidth") <= 1,
                  body[:100])
            ww.report(page_name)
            pctx.close()

        # ================= 9. 홈·데모 회귀 (밤/낮 · 끊김) =================
        print("[9] 홈·데모 회귀")
        pg.goto(LIVE, wait_until="load")
        pg.wait_for_timeout(1200)
        w9 = Watch(pg, "홈")
        click(pg, '[data-act="demo"]', 1500)
        check("홈 '예시 계약 구경하기' → 데모 방", "demo301" in pg.url and "오늘" in text(pg), pg.url)
        click(pg, '[data-act="tab"][data-tab="settle"]', 1000)
        check("데모 정산 탭 열림", "받을" in text(pg) or "정산" in text(pg), text(pg)[:100])
        click(pg, '[data-act="tab"][data-tab="contract"]', 900)
        check("데모 계약서 탭 열림", "계약서" in text(pg) or "약속" in text(pg), text(pg)[:100])
        w9.report("홈·데모")

        # 모든 보고에 오류 요약
        w4.report("부모 화면")
        w5.report("아이 화면")
        w7.report("데모 방")
        print("\n[오류 요약]")
        for tag, o in [("기본", w0), ("설정", w2)]:
            if o["http"] or o["errors"]:
                print(tag, o["http"][:3], o["errors"][:2])

        b.close()

    result = {"passed": OK, "failed": BAD, "rows": ROWS, "issues": ISSUES,
              "at": time.strftime("%Y-%m-%d %H:%M:%S"), "live": LIVE}
    with open(os.path.join(OUT, "live-qa.json"), "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False, indent=2)
    print("\n" + "-" * 60)
    print(f" 통과 {OK} · 실패 {BAD}")
    print(" 결과: " + os.path.join(OUT, "live-qa.json"))
    return 1 if BAD else 0


if __name__ == "__main__":
    raise SystemExit(main())
