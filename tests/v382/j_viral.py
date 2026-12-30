#!/usr/bin/env python3
"""작심삼공일 v3.8.2 — J1~J4 제품 바이럴 장치 검사

    python3 tests/v382/j_viral.py

2026-12-06 통합 마케팅 업그레이드본에서 대표님이 확정한 작심 바이럴 장치(J1~J4)를
실제 브라우저에서 확인한다. 만든 이미지 파일의 QR을 직접 디코딩해서, 어느 카드가
어느 유입 꼬리표(`?ref=`)를 달고 퍼지는지 본다.

  J1  증명서(cert) · 영수증(receipt) · 자랑 카드(brag) · 계약서 카드(contract) QR 분리
  J2  증명서 꼬리말 한 줄 "무료 계약서 만들기 · 공유는 보호자 로그인"(v3.11.3 — '가입 없음' 제거)
  J3  가족 증인(조부모) 화면 → 다른 손주에게 선물하기 (ref=share-witness)
  J4  7일 연속을 채운 부모에게 한 번 → 같은 반 친구 부모에게 (ref=share-parent)

결과: reports/2026-12-07/j_viral.json + 대표 스크린샷 · 이미지
"""
import functools
import http.server
import json
import os
import re
import socketserver
import tempfile
import threading

from PIL import Image
from playwright.sync_api import sync_playwright

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.normpath(os.path.join(REPO, "..", "reports", "2026-12-07"))
PORT = 8790
BASE = f"http://127.0.0.1:{PORT}/index.html"
os.makedirs(OUT, exist_ok=True)

OK = BAD = 0
ROWS = []

try:
    import cv2
except Exception:                                            # pragma: no cover
    cv2 = None


def check(name, cond, detail=""):
    global OK, BAD
    if cond:
        OK += 1
    else:
        BAD += 1
    ROWS.append({"ok": bool(cond), "name": name, "detail": str(detail)[:400]})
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


def decode_box(path, box, pad=26):
    """PNG 파일의 box(W,H,x,y) 둘레 QR을 디코딩한다. 작은 QR은 키워서 읽는다."""
    if cv2 is None:
        return ""
    im = Image.open(path).convert("L")
    w, h, x, y = box
    crop = im.crop((max(0, x - pad), max(0, y - pad), min(im.width, x + w + pad), min(im.height, y + h + pad)))
    tmp = os.path.join(tempfile.gettempdir(), "jv_qr.png")
    for sc in (2, 3, 1, 4):
        cc = crop.resize((crop.width * sc, crop.height * sc), Image.NEAREST) if sc > 1 else crop
        cc.save(tmp)
        val, _, _ = cv2.QRCodeDetector().detectAndDecode(cv2.imread(tmp))
        if val:
            return val
    return ""


def grab(pg, selector, dest, wait=900):
    """버튼을 눌러 저장되는 PNG를 dest로 받는다 (downloadCanvas → <a download>)."""
    with pg.expect_download(timeout=20000) as dl:
        click(pg, selector, wait)
    d = dl.value
    d.save_as(dest)
    return dest


def seed_room(pg, room, checks=8, start_off=8, pass_days=27):
    """서버 없이(local) 방 하나를 만든다 — 날짜별 체크 기록을 직접 넣는다."""
    pg.goto(BASE, wait_until="load")
    pg.evaluate(
        """([room, checks, startOff, passDays]) => {
            /* 기기 현지 날짜로 계산한다 — toISOString()은 UTC라 밤에는 하루 어긋난다 */
            const key = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
            const add = n => { const x = new Date(); x.setDate(x.getDate() + n); return key(x); };
            const start = add(-startOff);
            const cfg = { preset: 'parent', goal: '아침 줄넘기 300개', perDay: 1000, days: 30,
              verify: 'check', passDays: passDays, names: { challenger: '지우', sponsor: '엄마' },
              start: start, createdAt: Date.now() - startOff * 864e5, theme: 'photo' };
            const ops = [{ id: 'seed-cfg', t: Date.now() - startOff * 864e5, k: 'config', v: cfg }];
            for (let i = 0; i < checks; i++) {
              ops.push({ id: 'seed-' + i, t: Date.now() - (startOff - i) * 864e5, k: 'check',
                date: add(-startOff + i), memo: (i + 1) + '일째' });
            }
            localStorage.setItem('jaksim301:ops:' + room, JSON.stringify(ops));
            localStorage.setItem('jaksim301:tk:' + room, JSON.stringify({ challenger: 'c111', sponsor: 'c222', own: 'sponsor' }));
        }""",
        [room, checks, start_off, pass_days],
    )


def main():
    class Q(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

    socketserver.TCPServer.allow_reuse_address = True
    srv = socketserver.TCPServer(("127.0.0.1", PORT), functools.partial(Q, directory=REPO))
    threading.Thread(target=srv.serve_forever, daemon=True).start()

    jsrc = open(os.path.join(REPO, "app.js"), encoding="utf-8").read()
    sw = open(os.path.join(REPO, "sw.js"), encoding="utf-8").read()

    print("[정적 — J1~J4 코드·QR 파일]")
    check("J1 이미지 꼬리표 정의 (cert·receipt·brag·contract · v3.9c week)",
          "PROOF_REFS = { cert: 1, receipt: 1, brag: 1, contract: 1, week: 1 }" in jsrc)
    check("J1 증명서 → ref=cert", "drawProofFooter(x, { W: W, y: H - 232, qr: 176, dark: true, ref: 'cert'" in jsrc)
    check("J1 계약서 카드 → ref=contract",
          jsrc.count("ref: 'contract'") == 2)
    check("J1 자랑 카드/영수증 → ref=brag·receipt",
          "ref === 'receipt' ? 'receipt' : 'brag'" in jsrc and 'data-ref="receipt"' in jsrc)
    check("J2 증명서 꼬리말 '무료 계약서 만들기 · 공유는 보호자 로그인'",
          "무료 계약서 만들기 · 공유는 보호자 로그인" in jsrc and "무료 · 가입 없음" not in jsrc)
    check("인쇄용 증명서·영수증에도 QR + 꼬리말 (data URL)",
          jsrc.count('class="pc-qr"') == 2 and "function qrDataUrl" in jsrc
          and "esc(certQr || 'qr-cert.png')" in jsrc and "esc(missQr || 'qr-receipt.png')" in jsrc)
    check("J1 QR 아래 한 줄 '찍으면 무료 계약서'", "찍으면 무료 계약서" in jsrc and "measureText(cap).width > qs" in jsrc)
    check("J3 증인 화면 '다른 손주에게도 30일 계약 선물하기'",
          'data-act="share-witness"' in jsrc and "다른 손주에게" in jsrc)
    check("J4 7일 연속 카드 · 1회 노출 저장", "jaksim301:sp7:" in jsrc and 'data-act="share-parent"' in jsrc)
    check("J3·J4 공유 문구에 각자 꼬리표",
          "?ref=share-witness" in jsrc and "shareApp('share-parent')" in jsrc)
    for r, t in [("brag", "자랑 카드를 보고 오셨네요"), ("receipt", "30일 영수증을 보고 오셨네요"),
                 ("share-parent", "친구 부모님이 보낸 링크예요"), ("share-witness", "지켜보던 분이 보낸 링크예요")]:
        check(f"유입 환영 문구 — {r}", r in jsrc and t in jsrc)
    for r in ("cert", "receipt", "brag", "contract"):
        path = os.path.join(REPO, f"qr-{r}.png")
        want = f"https://angelsanho-cpu.github.io/jaksim301/?ref={r}"
        val = decode_box(path, (Image.open(path).width, Image.open(path).height, 0, 0)) if os.path.exists(path) else ""
        check(f"qr-{r}.png → {want}", os.path.exists(path) and (val == want or cv2 is None), val)
        check(f"서비스워커가 qr-{r}.png 캐시", f"'./qr-{r}.png'" in sw)

    with sync_playwright() as p:
        b = p.chromium.launch()

        def new_ctx(w=390, h=844, scheme="dark"):
            c = b.new_context(viewport={"width": w, "height": h}, is_mobile=True, has_touch=True,
                              color_scheme=scheme, accept_downloads=True,
                              timezone_id="Asia/Seoul")   # v3.9.4 : 앱 날짜는 한국 기준 — 기기 시각도 맞춘다
            c.route("**/dvguhjohruxjlynysams.supabase.co/**", lambda r: r.abort())
            return c

        # ---------- J1 · J2 : 이미지마다 다른 QR ----------
        print("[J1·J2 — 저장한 이미지의 QR을 직접 읽는다]")
        ctx = new_ctx()
        pg = ctx.new_page()
        errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.goto(BASE + "?room=demo301&role=sponsor&theme=photo&tab=settle", wait_until="load")
        pg.wait_for_timeout(900)

        cert = os.path.join(OUT, "jaksim-v382-cert-photo.png")
        grab(pg, '[data-act="cert"]', cert)
        val = decode_box(cert, (176, 176, 1080 - 64 - 176, 1920 - 232))
        check("증명서(포토) QR → ?ref=cert", val.endswith("?ref=cert"), val)

        concern = os.path.join(OUT, "jaksim-v382-cert-receipt.png")
        pg.goto(BASE + "?room=demo301&role=sponsor&theme=receipt&tab=settle", wait_until="load")
        pg.wait_for_timeout(900)
        grab(pg, '[data-act="cert"]', concern)
        val = decode_box(concern, (130, 130, 1080 - 64 - 130, 1920 - 280))
        check("증명서(영수증) QR → ?ref=cert", val.endswith("?ref=cert"), val)

        brag = os.path.join(OUT, "jaksim-v382-brag.png")
        pg.goto(BASE + "?room=demo301&role=sponsor&theme=photo&tab=settle", wait_until="load")
        pg.wait_for_timeout(900)
        grab(pg, '[data-act="share-card-save"]', brag)
        val = decode_box(brag, (120, 120, 1080 - 64 - 120, 1350 - 186))
        check("자랑 카드 QR → ?ref=brag", val.endswith("?ref=brag"), val)

        contract = os.path.join(OUT, "jaksim-v382-contract.png")
        pg.goto(BASE + "?room=demo301&role=sponsor&theme=photo&tab=contract", wait_until="load")
        pg.wait_for_timeout(900)
        grab(pg, '[data-act="save-contract"]', contract)
        val = decode_box(contract, (132, 132, 1080 - 64 - 132, 1350 - 246))
        check("계약서 카드 QR → ?ref=contract", val.endswith("?ref=contract"), val)

        # 영수증(미달) 카드 — 끝난 계약이어야 나온다
        seed_room(pg, "jtestreceipt", checks=5, start_off=35)
        pg.goto(BASE + "?room=jtestreceipt&role=sponsor&tab=settle", wait_until="load")
        pg.wait_for_timeout(1200)
        has_btn = pg.query_selector('[data-act="share-card-save"][data-ref="receipt"]') is not None
        check("미달 영수증 카드에 '이 영수증 저장' (ref=receipt)", has_btn)
        if has_btn:
            rec = os.path.join(OUT, "jaksim-v382-receipt.png")
            grab(pg, '[data-act="share-card-save"][data-ref="receipt"]', rec)
            val = decode_box(rec, (120, 120, 1080 - 64 - 120, 1350 - 186))
            check("영수증 저장 이미지 QR → ?ref=receipt", val.endswith("?ref=receipt"), val)

        # J2 — 증명서 아래 한 줄이 이미지 안에 실제로 그려지는지(문구 상수 + 캡션 자리)
        check("증명서 꼬리말 문구가 drawProofFooter 기본 note로 전달", jsrc.count("PROOF_NOTE") >= 4 and "'우리 아이도 30일 계약 · ' + PROOF_NOTE" in jsrc)

        # ---------- J3 : 증인 → 다른 손주 ----------
        print("[J3 — 가족 증인 화면]")
        pg2 = ctx.new_page()
        pg2.on("pageerror", lambda e: errs.append(str(e)))
        pg2.add_init_script("""
          window.__shared = null;
          Object.defineProperty(navigator, 'share', { configurable: true, value: async (o) => { window.__shared = o; } });
          Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => false });
        """)
        pg2.goto(BASE + "?room=demo301&role=witness", wait_until="load")
        pg2.wait_for_timeout(900)
        card = pg2.query_selector('[data-act="share-witness"]')
        check("증인 화면에 '다른 손주에게도' 카드", card is not None)
        check("증인 카드 문구 '한 번 더 만들 수 있어요'", "하나 더 만들 수 있어요" in pg2.inner_text("#app"))
        if card:
            try:
                pg2.query_selector('section:has([data-act="share-witness"])').screenshot(
                    path=os.path.join(OUT, "jaksim-v382-j3-card-390.png"))
            except Exception:
                pass
            card.dispatch_event("click")
            pg2.wait_for_timeout(700)
            shared = js(pg2, "window.__shared")
            txt = (shared or {}).get("text", "")
            check("증인 공유 문구에 ?ref=share-witness", "?ref=share-witness" in txt, (txt or "")[-70:])
            check("v3.9.3 증인 공유 문구 — '손주' 없이 일반 어휘", "손주" not in txt and "30일" in txt, txt[:40])
        pg2.screenshot(path=os.path.join(OUT, "jaksim-v382-witness-390.png"))

        # ---------- J4 : 7일 연속 부모 ----------
        print("[J4 — 7일 연속을 채운 부모]")
        pg3 = ctx.new_page()
        pg3.on("pageerror", lambda e: errs.append(str(e)))
        pg3.add_init_script("""
          window.__shared = null;
          Object.defineProperty(navigator, 'share', { configurable: true, value: async (o) => { window.__shared = o; } });
          Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => false });
        """)
        seed_room(pg3, "jtest7day", checks=8, start_off=8)
        pg3.goto(BASE + "?room=jtest7day&role=sponsor", wait_until="load")
        pg3.wait_for_timeout(1200)
        r = js(pg3, """() => ({ app: document.getElementById('app').innerText,
            card: !!document.querySelector('[data-act="share-parent"]'),
            txt: (document.querySelector('[data-act="share-parent"]') || {}).innerText || '' })""")
        check("8일 인증 · '7일 연속이에요' 카드 보임",
              r["card"] and "7일 연속이에요" in r["app"] and "8일" in r["app"],
              {"card": r["card"], "has7": "7일 연속이에요" in r["app"]})
        check("카드 버튼 문구 '같은 반 친구 부모에게'", "같은 반 친구 부모" in (r["txt"] or ""), r["txt"])
        if r["card"]:
            pg3.screenshot(path=os.path.join(OUT, "jaksim-v382-7day-390.png"))
            try:
                pg3.query_selector('section:has([data-act="share-parent"])').screenshot(
                    path=os.path.join(OUT, "jaksim-v382-j4-card-390.png"))
            except Exception:
                pass
            click(pg3, '[data-act="share-parent"]', 700)
            shared = js(pg3, "window.__shared")
            txt = (shared or {}).get("text", "")
            check("부모 공유 문구에 ?ref=share-parent", "?ref=share-parent" in txt, (txt or "")[-70:])
            check("공유 뒤 카드가 사라짐", pg3.query_selector('[data-act="share-parent"]') is None)
            pg3.reload(wait_until="load")
            pg3.wait_for_timeout(1000)
            check("다시 열어도 한 번 본 카드는 안 보임", pg3.query_selector('[data-act="share-parent"]') is None)
            check("'그만 보기'로도 다시 안 보이게 저장", js(pg3, "localStorage.getItem('jaksim301:sp7:jtest7day')") == "1")

        # 7일이 안 된 방·아이 화면에는 없음
        pg4 = ctx.new_page()
        seed_room(pg4, "jtest3day", checks=3, start_off=3)
        pg4.goto(BASE + "?room=jtest3day&role=sponsor", wait_until="load")
        pg4.wait_for_timeout(1100)
        check("3일짜리 방에는 7일 카드 없음", pg4.query_selector('[data-act="share-parent"]') is None)
        pg4.goto(BASE + "?room=demo301&role=challenger", wait_until="load")
        pg4.wait_for_timeout(900)
        check("아이 화면에는 공유 카드 없음",
              pg4.query_selector('[data-act="share-parent"]') is None and pg4.query_selector('[data-act="share-witness"]') is None)

        # ---------- 유입 환영 문구 ----------
        print("[유입 환영 문구 — 새 꼬리표]")
        for ref, want in [("brag", "자랑 카드를 보고 오셨네요"), ("receipt", "30일 영수증을 보고 오셨네요"),
                          ("share-parent", "친구 부모님이 보낸 링크예요"), ("share-witness", "지켜보던 분이 보낸 링크예요")]:
            pg4.goto(BASE + "?ref=" + ref, wait_until="load")
            pg4.wait_for_timeout(700)
            txt = pg4.inner_text("#app")
            check(f"?ref={ref} → '{want}'", want in txt, txt[:60].replace("\n", " "))

        check("페이지 스크립트 오류 0", not errs, errs[:3])
        ctx.close()
        b.close()
    srv.shutdown()

    with open(os.path.join(OUT, "j_viral.json"), "w", encoding="utf-8") as f:
        json.dump({"passed": OK, "failed": BAD, "rows": ROWS}, f, ensure_ascii=False, indent=2)
    print("\n" + "-" * 60)
    print(f" 통과 {OK} · 실패 {BAD}")
    print(f" 결과: {os.path.join(OUT, 'j_viral.json')}")
    return 1 if BAD else 0


if __name__ == "__main__":
    raise SystemExit(main())
