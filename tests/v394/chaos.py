"""v3.9.4 출시 직전 — 불안정한 인터넷 흉내 (데이터 무결성)

실서버·실계정은 건드리지 않는다. tests/mobile/server.js (로컬 PostgreSQL 에 같은 SQL 함수) 를 쓰고,
Playwright route 로 서버 요청(/sb/rest/v1/rpc/*)을 무작위로 망가뜨린다.
  · 약 30% 끊김(abort) · 15% 500 응답 · 20% 1~4초 지연
  · 10% '서버는 처리했는데 응답이 사라짐' (route.fetch 로 보내고 abort)
  · 중간에 비행기 모드(set_offline) 켜고 끄기 3번
부모·아이 두 기기가 15번 넘게 누른다 (인증 · 취소 · 다시 인증 · 도장 · 도장 취소 · 찌르기 …).
네트워크를 정상으로 돌리고 기다린 뒤 확인:
  ① 서버 최종 상태 = 두 기기 화면 상태 = 새 기기로 처음 연 화면
  ② 서버에 같은 id 중복 0 · 같은 날 유효 인증 1건 이하
  ③ 기기에만 있고 서버에 없는 기록 0
  ④ 저장 대기(서버 미확인) 0 으로 수렴
  ⑤ JS 오류 0
사용 : (tests/mobile/round.sh 처럼 로컬 DB·서버 준비 뒤) python3 tests/v394/chaos.py [시드] [회차]
"""
import json, os, random, sys, time
from playwright.sync_api import sync_playwright

BASE = "http://localhost:8770/index.html"
IMG = os.path.join(os.path.dirname(__file__), "..", "..", "demo", "sample-3.jpg")
SEED = int(sys.argv[1]) if len(sys.argv) > 1 else 394
ROUNDS = int(sys.argv[2]) if len(sys.argv) > 2 else 3
R = []


def check(name, ok, detail=""):
    R.append((name, bool(ok)))
    print(("  ✓ " if ok else "  ✗ ") + name + ("" if ok else " — " + str(detail)[:300]), flush=True)


SIGN_JS = open(os.path.join(os.path.dirname(__file__), "..", "mobile", "sign.js")).read().split("const SIGN_JS = `")[1].split("`;")[0]
SIGN = "() => {" + SIGN_JS + "}"
CLOSE = "() => { const x = document.querySelector('#sheet:not([hidden]) [data-act=\"close\"]'); if (x) x.click(); }"
STATE = """() => { const J = window.__jaksim; const rs = J.roomState(); if (!rs) return null;
  const t = rs.todayDay || {};
  const ap = (J.App.st && J.App.st.approvals) || {};
  return { done: rs.done, today: t.status || '', approved: !!ap[rs.today],
           pending: [...J.Sync.ops.keys()].filter(id => !J.Sync.known.has(id)).length,
           ids: [...J.Sync.ops.keys()].sort() }; }"""


class Chaos:
    def __init__(self, rnd):
        self.rnd, self.on, self.n = rnd, True, {"abort": 0, "500": 0, "delay": 0, "lost": 0, "ok": 0}

    def __call__(self, route):
        if not self.on:
            return route.continue_()
        x = self.rnd.random()
        try:
            if x < 0.30:
                self.n["abort"] += 1; return route.abort()
            if x < 0.45:
                self.n["500"] += 1; return route.fulfill(status=500, body='{"message":"chaos"}', headers={"content-type": "application/json"})
            if x < 0.55:  # 서버는 처리했는데 응답이 사라짐 — 재전송이 같은 id 여야 중복이 안 생긴다
                self.n["lost"] += 1; route.fetch(); return route.abort()
            if x < 0.75:
                self.n["delay"] += 1; time.sleep(self.rnd.uniform(1, 4))
            self.n["ok"] += 1; return route.continue_()
        except Exception:
            pass


def main():
    rnd = random.Random(SEED)
    with sync_playwright() as p:
        b = p.chromium.launch()

        def dev(chaos):
            c = b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, timezone_id="Asia/Seoul")
            pg = c.new_page(); pg.errs = []
            pg.on("pageerror", lambda e: pg.errs.append(str(e)))
            if chaos: pg.route("**/sb/rest/v1/rpc/**", chaos)
            return c, pg

        for rd in range(ROUNDS):
            print(f"[회차 {rd + 1} · 시드 {SEED + rd}]")
            rnd.seed(SEED + rd)
            cm, ck = Chaos(rnd), Chaos(rnd)
            mc, mom = dev(cm); kc, kid = dev(ck)
            cm.on = ck.on = False   # 방 만들기·입장은 깨끗하게 (만들기 재시도는 fault.js G1 이 따로 본다)
            mom.goto(BASE + "?new=1", wait_until="networkidle")
            mom.click('button[data-act="startday"][data-start="0"]', timeout=4000)
            mom.click('button[data-act="consent-toggle"]')
            mom.fill("#nameChallenger", "하루"); mom.fill("#nameSponsor", "엄마")
            mom.click('button[data-act="create-nosig"]'); mom.wait_for_selector(".link-box", timeout=20000)
            link = mom.inner_text(".link-box").strip().replace("https://angelsanho-cpu.github.io/jaksim301/", BASE)
            room = link.split("room=")[1].split("&")[0]
            tok = mom.evaluate("(r) => JSON.parse(localStorage.getItem('jaksim301:tk:' + r) || '{}')", room)
            mom.click('button[data-act="enter-room"]'); mom.wait_for_timeout(1000)
            kid.goto(link, wait_until="networkidle"); kid.wait_for_timeout(1200)
            # 서명은 깨끗한 상태에서 미리 (서명 시트 자체는 다른 검사가 본다)
            cm.on = ck.on = True

            def act(pg, sel, label):
                el = pg.query_selector(sel)
                if not el: return label + "(없음)"
                try: el.click(timeout=3000)
                except Exception: return label + "(못 누름)"
                pg.wait_for_timeout(400)
                if pg.query_selector("#photoInput"):
                    try: pg.set_input_files("#photoInput", IMG); pg.wait_for_timeout(900)
                    except Exception: pass
                if pg.evaluate(SIGN): pg.wait_for_timeout(800)
                for y in ('[data-act="undo-yes"]', '#submitCheck', '[data-act="nudge-send"]'):
                    e2 = pg.query_selector(y)
                    if e2:
                        try: e2.click(timeout=3000); pg.wait_for_timeout(500)
                        except Exception: pass
                        if pg.evaluate(SIGN): pg.wait_for_timeout(800)
                pg.evaluate(CLOSE)
                return label

            plan = []
            for i in range(18):
                who = rnd.choice(["kid", "kid", "mom"])
                if who == "kid":
                    plan.append((kid, rnd.choice(['[data-act="check"]', '[data-act="undo"]', '[data-act="check"]', '[data-act="nudge"]']), "아이"))
                else:
                    plan.append((mom, rnd.choice(['[data-act="approve"]', '[data-act="approve-undo"]', '[data-act="approve"]', '[data-act="nudge"]']), "부모"))
            off_at = sorted(rnd.sample(range(2, 16), 3))
            done = []
            for i, (pg, sel, who) in enumerate(plan):
                if i in off_at:
                    ctx = kc if rnd.random() < 0.6 else mc
                    ctx.set_offline(True); done.append("✈on")
                    pg.wait_for_timeout(rnd.randint(500, 2500))
                    ctx.set_offline(False); done.append("✈off")
                    (kid if ctx is kc else mom).evaluate("() => window.dispatchEvent(new Event('online'))")
                done.append(act(pg, sel, who + sel.split('"')[1]))
                pg.wait_for_timeout(rnd.randint(100, 900))
            print("    동작 :", " ".join(done))
            print("    망가뜨린 요청 :", {"부모": cm.n, "아이": ck.n})

            # 정상화 → 수렴 대기
            cm.on = ck.on = False
            for pg in (mom, kid):
                pg.context.set_offline(False)
                pg.evaluate("() => window.dispatchEvent(new Event('online'))")
            st = {}
            t0 = time.time()
            while time.time() - t0 < 200:
                for pg in (mom, kid):
                    pg.evaluate("() => { const S = window.__jaksim.Sync; try { S._fullAt = 0; S.pullOnce(); S.push(); } catch (e) {} }")
                mom.wait_for_timeout(3000)
                st = {"mom": mom.evaluate(STATE), "kid": kid.evaluate(STATE)}
                if st["mom"] and st["kid"] and st["mom"]["pending"] == 0 and st["kid"]["pending"] == 0 and st["mom"]["ids"] == st["kid"]["ids"]:
                    break
            print("    수렴 %.0f초" % (time.time() - t0))

            # 서버가 가진 것 (새 기기, 망가뜨림 없음)
            fc, fresh = dev(None)
            fresh.goto(BASE, wait_until="load")
            srv = fresh.evaluate("async ([r, t]) => { const v = await window.__jaksim.Cloud.pull(r, t); return v; }", [room, tok["sponsor"]])
            ops = (srv or {}).get("ops") or []
            sid = [o["id"] for o in ops]
            fresh.goto(f"{BASE}?room={room}&role=sponsor#k={tok['sponsor']}", wait_until="networkidle"); fresh.wait_for_timeout(2500)
            fs = fresh.evaluate(STATE)
            m, k = st.get("mom") or {}, st.get("kid") or {}
            view = lambda s: (s.get("done"), s.get("today"), s.get("approved"))
            print("    최종 (인증일, 오늘, 도장) :", view(m), view(k), view(fs or {}), "· 서버 기록", len(sid), "건")
            check("① 서버 = 부모 화면 = 아이 화면 = 새 기기 화면 (인증일 · 오늘 상태 · 도장)",
                  fs and view(m) == view(k) == view(fs), {"부모": view(m), "아이": view(k), "새 기기": view(fs or {})})
            check("② 서버에 같은 id 중복 0", len(sid) == len(set(sid)), len(sid) - len(set(sid)))
            live_checks = fresh.evaluate("() => { const rs = window.__jaksim.roomState(); return rs ? rs.done : -1 }")
            check("② 같은 날 유효 인증 1건 이하 (오늘만 누름)", 0 <= live_checks <= 1, live_checks)
            miss = sorted(set(m.get("ids", [])) | set(k.get("ids", [])) - set(sid))
            miss = [i for i in miss if i not in set(sid)]
            check("③ 기기에만 있고 서버에 없는 기록 0", not miss, miss[:5])
            check("④ 저장 대기 0 으로 수렴", m.get("pending") == 0 and k.get("pending") == 0, (m.get("pending"), k.get("pending")))
            errs = mom.errs + kid.errs + fresh.errs
            check("⑤ JS 오류 0", not errs, errs[:3])
            fresh.evaluate("async ([r, t]) => await window.__jaksim.Cloud.deleteRoom(r, t)", [room, tok["sponsor"]])
            for c in (mc, kc, fc): c.close()
        b.close()
    bad = [r for r in R if not r[1]]
    print(f"\n통과 {len(R) - len(bad)} · 실패 {len(bad)}")
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
