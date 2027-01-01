#!/usr/bin/env python3
"""작심삼공일 v3.11 검사 — 보호자 로그인(카카오 PKCE 기본 · 이메일 보조) · 방 소유자(owner) · 내 계정

  python3 tests/v311/features.py

① 첫 화면 로그인 버튼(카카오 기본 · 이메일 보조)과 로그인 시트(동의 체크 분리 · 이메일 검증) · 카톡 인앱 안내
② 401 → 토큰 갱신 → 한 번 더 부르기 · 모든 RPC 에 사용자 JWT 를 싣는다(로그인 전에는 예전 공개키)
③ 로그인한 새 계약 → jaksim_create_room_owned · 실패해도 익명 생성(jaksim_create_room_v32)으로 폴백 없음
④ 로그인만으로 방 열기(jaksim_my_rooms → 열쇠 채택) · 홈 내 계약 목록 → 방 열기
⑤ 기존 계약 「내 계정에 연결」(jaksim_claim_room) 배너 · already_owned 안내 · 연결 뒤 배너 사라짐
⑥ 내 계정 시트 · 로그아웃 · 회원탈퇴 2단 확인(Eddge Function 호출)
⑦ auth/callback.html — PKCE 코드 교환 · 같은 사이트(/jaksim301/) 안 주소만 복귀 · 오류 안내
⑧ 로그인 전(비로그인) 회귀 — 초대 링크·데모·로컬 초안 생성이 예전처럼 동작
⑨ 버전 번호 짝(3.11.0) · 자바스크립트 오류 0 · 넘침 0 · 글씨 14px 이상
"""
import functools
import http.server
import json
import os
import socketserver
import sys
import threading
import time
import urllib.parse

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from version_pair import version_checks  # noqa: E402

OUT = os.path.normpath(os.path.join(REPO, "..", "reports", "jaksim-v311"))
os.makedirs(OUT, exist_ok=True)
PORT = int(os.environ.get("PORT", 8841))
BASE = "http://127.0.0.1:%d/index.html" % PORT
CALLBACK = "http://127.0.0.1:%d/auth/callback.html" % PORT
SUPA_HOST = "dvguhjohruxjlynysams.supabase.co"
OK = BAD = 0

JWT1 = "eyJhbGciOiJub25lIn0.eyJzdWIiOiJ1c2VyLTEifQ.sig1"
JWT2 = "eyJhbGciOiJub25lIn0.eyJzdWIiOiJ1c2VyLTEifQ.sig2"
JWT3 = "eyJhbGciOiJub25lIn0.eyJzdWIiOiJ1c2VyLTkifQ.sig3"
NOW = int(time.time())


def check(name, cond, detail=""):
    global OK, BAD
    OK += bool(cond)
    BAD += not cond
    print(("  ✓ " if cond else "  ✗ ") + name + ("" if cond or not detail else " — " + str(detail)[:260]), flush=True)


def session(jwt=JWT1, email="parent@example.com"):
    return json.dumps({"access_token": jwt, "refresh_token": "refresh-1", "expires_at": NOW + 7200,
                       "user": {"id": "user-1", "email": email, "name": "엄마", "provider": "kakao"}, "at": NOW * 1000})


def cfg_op(room, goal="매일 책 20분 읽기", theme="photo"):
    return {"id": "cfg-" + room, "k": "config", "t": 1700000000000,
            "v": {"goal": goal, "perDay": 3000, "passDays": 27, "days": 30, "verify": "check",
                  "start": "2026-12-20", "names": {"challenger": "지우", "sponsor": "엄마"},
                  "theme": theme, "v23": True, "creator": "sponsor", "sigBy": "",
                  "consent": {"t": 1700000000000, "by": "sponsor", "ver": "v3.11.0"},
                  "createdAt": 1700000000000}}


class Mock:
    """Supabase(인증·RPC·함수) 응답을 흉내 낸다 — 요청 기록(calls)으로 헤더·본문을 확인한다."""

    def __init__(self):
        self.calls = []          # [(name, body, auth)]
        self.rooms = {}          # room -> {ops, role}
        self.my_rooms = []       # jaksim_my_rooms 응답
        self.claim = {"ok": True, "role": "sponsor"}
        self.create_owned = {"ok": True, "witness": True, "own": "sponsor"}
        self.create_status = 200
        self.first_401 = {}      # name -> 남은 401 횟수
        self.refresh_jwt = JWT2
        self.acct = {"ok": True, "rooms": "delete", "rooms_deleted": 1, "detached": 0, "kakao": "unlinked", "user_deleted": True}
        self.new_room_id = None  # create_owned 성공 시 옵스 보관용
        self.pkce_user = {"id": "user-9", "email": "new@example.com", "user_metadata": {"name": "산호"},
                          "app_metadata": {"provider": "kakao"}}
        self.enabled = True

    # ---- 응답 ----
    def fulfil(self, route, status, obj):
        route.fulfill(status=status, content_type="application/json", body=json.dumps(obj, ensure_ascii=False),
                      headers={"Access-Control-Allow-Origin": "*",
                               "Access-Control-Allow-Headers": "*",
                               "Access-Control-Allow-Methods": "POST, GET, OPTIONS"})

    def rpc(self, route, name, body, auth):
        self.calls.append((name, body, auth))
        if self.first_401.get(name, 0) > 0:
            self.first_401[name] -= 1
            return self.fulfil(route, 401, {"message": "JWT expired"})
        if name == "jaksim_my_rooms":
            return self.fulfil(route, 200, self.my_rooms)
        if name == "jaksim_create_room_owned":
            if self.create_status != 200:
                return self.fulfil(route, self.create_status, {"message": "nope"})
            if self.create_owned.get("ok"):
                room = body.get("p_room")
                self.rooms.setdefault(room, {"ops": body.get("p_ops") or [], "role": body.get("p_own") or "sponsor"})
                self.new_room_id = room
            return self.fulfil(route, 200, self.create_owned)
        if name == "jaksim_claim_room":
            if self.claim.get("ok"):
                room = body.get("p_room")
                self.my_rooms.append({"room": room, "role": self.claim.get("role", "sponsor"),
                                      "goal": "새로 연결한 계약", "names": {"challenger": "지우"},
                                      "c": "c" * 32, "s": "s" * 32, "w": "w" * 32, "theme": "photo"})
            return self.fulfil(route, 200, self.claim)
        if name == "jaksim_leave_room":
            return self.fulfil(route, 200, {"ok": True, "removed": 1})
        if name in ("jaksim_pull", "jaksim_pull_since"):
            room = str(body.get("p_room") or "").split("~")[0]
            r = self.rooms.get(room)
            if not r:
                return self.fulfil(route, 200, {"ok": False, "err": "denied"})
            if name == "jaksim_pull_since":
                return self.fulfil(route, 200, {"ok": True, "role": r.get("role", "sponsor"), "ops": r["ops"],
                                                "at": int(time.time() * 1000), "now": int(time.time() * 1000)})
            return self.fulfil(route, 200, {"ok": True, "role": r.get("role", "sponsor"), "ops": r["ops"]})
        if name in ("jaksim_push", "jaksim_push_v32"):
            return self.fulfil(route, 200, {"ok": True, "added": 0, "dropped": 0})
        if name in ("jaksim_seen", "jaksim_views"):
            return self.fulfil(route, 200, {"ok": True, "list": []})
        if name == "jaksim_track":
            return self.fulfil(route, 200, {"ok": True})
        return self.fulfil(route, 200, {"ok": True})

    def handle(self, route):
        req = route.request
        if not self.enabled:
            return route.abort()
        if req.method == "OPTIONS":
            return self.fulfil(route, 204, {})
        url = urllib.parse.urlparse(req.url)
        auth = req.headers.get("authorization", "")
        if url.path.startswith("/auth/v1/token"):
            q = urllib.parse.parse_qs(url.query)
            grant = (q.get("grant_type") or [""])[0]
            if grant == "refresh_token":
                self.calls.append(("auth:refresh", {}, auth))
                return self.fulfil(route, 200, {"access_token": self.refresh_jwt, "refresh_token": "refresh-2",
                                                "expires_in": 3600, "user": {"id": "user-1", "email": "parent@example.com",
                                                                             "user_metadata": {"name": "엄마"},
                                                                             "app_metadata": {"provider": "kakao"}}})
            if grant == "pkce":
                body = json.loads(req.post_data or "{}")
                self.calls.append(("auth:pkce", body, auth))
                if body.get("auth_code") == "good-code" and body.get("code_verifier"):
                    return self.fulfil(route, 200, {"access_token": JWT3, "refresh_token": "refresh-9", "expires_in": 3600,
                                                    "user": self.pkce_user})
                return self.fulfil(route, 400, {"error_description": "invalid_grant"})
            return self.fulfil(route, 400, {"error": "unsupported"})
        if url.path.startswith("/auth/v1/logout"):
            self.calls.append(("auth:logout", {}, auth))
            return self.fulfil(route, 204, {})
        if url.path.startswith("/auth/v1/user"):
            self.calls.append(("auth:user", {}, auth))
            return self.fulfil(route, 200, {"id": "user-1"})
        if url.path.startswith("/rest/v1/rpc/"):
            name = url.path.rsplit("/", 1)[-1]
            try:
                body = json.loads(req.post_data or "{}")
            except Exception:
                body = {}
            return self.rpc(route, name, body, auth)
        if url.path.startswith("/functions/v1/jaksim-account-delete"):
            body = json.loads(req.post_data or "{}")
            self.calls.append(("fn:account-delete", body, auth))
            return self.fulfil(route, 200, self.acct)
        return route.abort()

    def called(self, name):
        return [c for c in self.calls if c[0] == name]


def static_checks():
    print("[정적]")
    js = open(os.path.join(REPO, "app.js"), encoding="utf-8").read()
    sql = open(os.path.join(REPO, "supabase", "jaksim301_v311_auth.sql"), encoding="utf-8").read()
    cb = open(os.path.join(REPO, "auth", "callback.html"), encoding="utf-8").read()
    cbjs = open(os.path.join(REPO, "auth", "callback.js"), encoding="utf-8").read()
    sw = open(os.path.join(REPO, "sw.js"), encoding="utf-8").read()
    priv = open(os.path.join(REPO, "privacy.html"), encoding="utf-8").read()
    terms = open(os.path.join(REPO, "terms.html"), encoding="utf-8").read()
    fn = open(os.path.join(REPO, "supabase", "functions", "jaksim-account-delete", "index.ts"), encoding="utf-8").read()

    version_checks(check, "3.11.0", 75, 75)
    check("SQL : jaksim_room_members · 한 방에 소유자 1명 유니크",
          "create table if not exists public.jaksim_room_members" in sql and "jaksim_room_members_one_owner" in sql)
    check("SQL : 함수 5개(역할 확장 · 멤버십 · 생성 · 연결 · 목록 · 해제)",
          all(f in sql for f in ("create or replace function public.jaksim__role(p_base text, p_token text)",
                                 "public.jaksim__member_role(p_base text)", "public.jaksim_create_room_owned(",
                                 "public.jaksim_claim_room(p_room text, p_token text)", "public.jaksim_my_rooms()",
                                 "public.jaksim_leave_room(p_room text)")))
    check("SQL : 토큰이 먼저 · 없거나 틀리면 로그인 멤버십",
          sql.find("v_c is not null and p_token = v_c") < sql.find("v_m := public.jaksim__member_role(p_base)") > 0)
    check("SQL : 백업·롤백·스모크 안내가 주석에 있다", "■ [백업]" in sql and "■ [되돌리기]" in sql and "notify pgrst" in sql)
    check("SQL : 소유자에게만 RLS SELECT · anon 권한 추가 없음",
          "create policy jaksim_room_owner_read on public.jaksim_room" in sql and "to anon" not in sql.split("create policy")[1].split(";")[0])
    check("콜백 : 인라인 스크립트 없음 · CSP self", "script-src 'self'" in cb and "callback.js" in cb and "<script>" not in cb)
    check("콜백 : PKCE · 같은 사이트(/jaksim301/)만 복귀 · 카톡 인앱 브라우저로", "grant_type=pkce" in cbjs and "indexOf(BASE) !== 0" in cbjs and "kakaotalk://web/openExternal" in cbjs)
    check("SW : /auth/ 캐시 우회", "indexOf('/auth/') >= 0" in sw)
    check("앱 : 카카오 PKCE authorize · 세션 키 · 계정 RPC 5개",
          all(s in js for s in ("/auth/v1/authorize?provider=kakao", "code_challenge_method=s256", "jaksim301:auth",
                                "jaksim_create_room_owned", "jaksim_claim_room", "jaksim_my_rooms", "jaksim_leave_room",
                                "jaksim-account-delete", "jaksim301-auth")))
    check("앱 : 익명 생성으로 폴백하는 문구가 없다 (createOwned 만)",
          "Cloud.createOwned" in js and "await Cloud.createWithWitness" not in js and "await Cloud.create(" not in js)
    check("함수 : 사용자 JWT 검증 · 계약/사진 삭제 · 카카오 unlink · 계정 삭제",
          "/auth/v1/user" in fn and "~p~*" in fn and "kapi.kakao.com/v1/user/unlink" in fn and "admin/users/" in fn)
    check("처리방침 v3.11 : 계정 정보 · Supabase Auth · Kakao · 회원탈퇴 · 만 14세",
          "개정 v3.11" in priv and "Supabase Auth" in priv and "Kakao Corp." in priv and "회원탈퇴" in priv and "만 14세" in priv and "angelsanho@gmail.com" in priv)
    check("약관 v3.11 : 계정 로그인 · 회원탈퇴 · 만 14세 · 기존 문구 유지",
          "개정 v3.11" in terms and "계정 로그인" in terms and "회원탈퇴" in terms and "만 14세" in terms and "가족 증인" in terms)


def main():
    static_checks()

    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

    socketserver.ThreadingTCPServer.allow_reuse_address = True
    srv = socketserver.ThreadingTCPServer(("127.0.0.1", PORT), functools.partial(Quiet, directory=REPO))
    srv.daemon_threads = True
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    from playwright.sync_api import sync_playwright
    errs = []

    def new_ctx(b, mock, sess=None, ua=None, init=None):
        kw = {"viewport": {"width": 390, "height": 844}}
        if ua:
            kw["user_agent"] = ua
        ctx = b.new_context(**kw)
        script = ""
        if sess is not None:
            script += "try{localStorage.setItem('jaksim301:auth', %s);}catch(e){}" % json.dumps(sess)
        if init:
            script += init
        if script:
            ctx.add_init_script(script)
        pg = ctx.new_page()
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.route("**/%s/**" % SUPA_HOST, mock.handle)
        return ctx, pg

    with sync_playwright() as p:
        b = p.chromium.launch()

        # ---------------- ① 로그인 전 첫 화면 · 로그인 시트 ----------------
        print("[① 첫 화면 로그인 · 시트]")
        m = Mock()
        m.enabled = False
        ctx, pg = new_ctx(b, m)
        pg.goto(BASE, wait_until="load")
        pg.wait_for_timeout(1000)
        check("첫 화면 헤더에 「로그인」 버튼이 보인다", pg.is_visible(".topbar .top-auth") and pg.inner_text(".topbar .top-auth").strip() == "로그인", pg.inner_text(".topbar")[:60] if pg.query_selector(".topbar") else "")
        st = pg.evaluate("""() => { const a = document.querySelector('.topbar .top-auth'); const h = document.querySelector('.topbar');
          const r = a ? a.getBoundingClientRect() : null;
          const small = [...h.querySelectorAll('*')].filter(e => e.childNodes.length === 1 && e.firstChild.nodeType === 3 && e.textContent.trim() && e.offsetParent).map(e => parseFloat(getComputedStyle(e).fontSize)).filter(x => x < 14);
          return { ow: document.documentElement.scrollWidth - innerWidth, small, h: document.documentElement.scrollHeight,
            top: r ? Math.round(r.top) : -1, bottom: r ? Math.round(r.bottom) : -1, bw: r ? Math.round(r.width) : 0, bh: r ? Math.round(r.height) : 0,
            fs: a ? parseFloat(getComputedStyle(a).fontSize) : 0,
            loginBtns: [...document.querySelectorAll('button,a')].filter(e => e.offsetParent && /^(로그인|계정)$/.test((e.innerText || '').trim())).length,
            oldCard: !!document.querySelector('.auth-home') }; }""")
        check("헤더 로그인 버튼 : 44px · 14px · 첫 화면 안 · 가로 넘침 0", st["bh"] >= 44 and st["bw"] >= 44 and st["bw"] <= 90 and st["fs"] >= 14 and 0 <= st["top"] and st["bottom"] <= 120 and st["small"] == [] and st["ow"] <= 0, st)
        check("첫 화면 로그인 진입 버튼은 헤더 1개뿐 (큰 계정 로그인 카드 제거)", st["loginBtns"] == 1 and not st["oldCard"], st)
        check("첫 화면 길이 ≤ 2,290px", st["h"] <= 2290, st["h"])
        pg.click('.topbar .top-auth')
        pg.wait_for_timeout(300)
        sh = pg.inner_text("#sheet")
        check("로그인 시트가 열린다 (계정 로그인)", "계정 로그인" in sh, sh[:60])
        check("시트 : 카카오 기본 · 이메일 보조 버튼", pg.query_selector('#sheet [data-act="auth-kakao"]') is not None and pg.query_selector('#sheet [data-act="auth-email-tab"]') is not None)
        check("필수 동의 체크가 따로 있다", pg.query_selector('#sheet [data-act="auth-consent"][role="checkbox"]') is not None and "계정 정보 수집" in sh)
        check("동의 전에는 카카오 버튼 잠김", pg.get_attribute('#sheet [data-act="auth-kakao"]', "disabled") is not None)
        pg.click('#sheet [data-act="auth-consent"]')
        pg.wait_for_timeout(200)
        check("동의 체크 → 카카오 버튼 열림", pg.get_attribute('#sheet [data-act="auth-kakao"]', "disabled") is None)
        pg.click('#sheet [data-act="auth-email-tab"]')
        pg.wait_for_timeout(250)
        check("이메일 보조 : 이메일·비밀번호 칸", pg.query_selector("#authEmail") is not None and pg.query_selector("#authPw") is not None)
        pg.fill("#authEmail", "not-an-email")
        pg.fill("#authPw", "12345678")
        pg.click('#sheet [data-act="auth-email-go"]')
        pg.wait_for_timeout(300)
        check("이메일 형식 오류 안내", "이메일 주소를 확인해 주세요" in pg.inner_text("#sheet"), pg.inner_text("#sheet")[-80:])
        pg.fill("#authEmail", "parent@example.com")
        pg.fill("#authPw", "1234")
        pg.click('#sheet [data-act="auth-email-go"]')
        pg.wait_for_timeout(300)
        check("비밀번호 8자 미만 안내", "8자 이상" in pg.inner_text("#sheet"), pg.inner_text("#sheet")[-80:])
        check("로그인 전 첫 화면 오류 0", not errs, errs[:2])
        pg.screenshot(path=os.path.join(OUT, "login-sheet.png"))
        ctx.close()

        # ---------------- ①-2 카톡 인앱 ----------------
        print("[①-2 카톡 인앱 — 브라우저로 열기]")
        ctx, pg = new_ctx(b, m, ua="Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0 Mobile Safari/537.36 KAKAOTALK 11.0.0")
        pg.goto(BASE, wait_until="load")
        pg.wait_for_timeout(900)
        if pg.query_selector('[data-act="kakao-stay"]'):
            pg.click('[data-act="kakao-stay"]')
            pg.wait_for_timeout(300)
        pg.click('.topbar .top-auth')
        pg.wait_for_timeout(300)
        sh = pg.inner_text("#sheet")
        check("인앱 : 카카오톡 안에서는 로그인이 안 된다는 안내", "카카오톡 안에서는 로그인" in sh, sh[:80])
        check("인앱 : 「브라우저로 열기」 버튼(open-external)", pg.query_selector('#sheet [data-act="open-external"]') is not None)
        check("인앱 : 여기서 한 번 시도 버튼", pg.query_selector('#sheet [data-act="auth-try-inapp"]') is not None)
        ctx.close()

        # ---------------- ② 로그인한 첫 화면 · 내 계약 목록 → 열기(로그인만으로) ----------------
        print("[② 로그인한 첫 화면 · 내 계약 목록 → 방 열기]")
        m = Mock()
        room = "zzmine0001"
        m.rooms[room] = {"ops": [cfg_op(room)], "role": "sponsor"}
        m.my_rooms = [{"room": room, "role": "sponsor", "goal": "매일 책 20분 읽기", "names": {"challenger": "지우"},
                       "c": "c" * 32, "s": "s" * 32, "w": "w" * 32, "theme": "photo", "updated_at": 1700000000000}]
        ctx, pg = new_ctx(b, m, sess=session())
        pg.goto(BASE, wait_until="load")
        pg.wait_for_timeout(1200)
        check("로그인 상태 표시 · 헤더 버튼이 「계정」(내 계정)", pg.inner_text(".topbar .top-auth").strip() == "계정" and pg.query_selector('.topbar [data-act="auth-account"]') is not None,
              pg.inner_text(".topbar")[:80])
        calls = m.called("jaksim_my_rooms")
        check("jaksim_my_rooms 를 부른다", len(calls) >= 1)
        check("로그인 세션은 Authorization: Bearer <사용자 JWT>", bool(calls) and calls[0][2] == "Bearer " + JWT1, calls[0][2] if calls else "")
        pg.click('.home-tabs [data-tab="mine"]')
        pg.wait_for_timeout(300)
        check("'진행 중인 약속' 칸에 내 계약(서버) 목록", pg.query_selector('.auth-rooms [data-act="open-myroom"][data-room="%s"]' % room) is not None,
              pg.inner_text("#hp-mine")[:120])
        pg.click('.auth-rooms [data-act="open-myroom"][data-room="%s"]' % room)
        pg.wait_for_timeout(1300)
        tk = pg.evaluate("r => JSON.parse(localStorage.getItem('jaksim301:tk:' + r) || '{}')", room)
        check("목록에서 열면 계정 열쇠를 채택한다(own=sponsor)", tk.get("own") == "sponsor" and tk.get("sponsor") == "s" * 32 and tk.get("challenger") == "c" * 32, tk)
        check("방 화면이 열린다(로그인만으로)", "매일 책 20분 읽기" in pg.inner_text("#app"), pg.inner_text("#app")[:80])
        check("이미 연결된 계약에는 연결 배너가 없다", not pg.is_visible(".auth-band"))
        check("로그인한 화면 오류 0", not errs, errs[:2])
        ctx.close()

        # ---------------- ②-2 로그인만으로 방 주소 열기 (초대 열쇠 없음) ----------------
        print("[②-2 로그인만으로 ?room= 열기 — 이 기기에 열쇠 없음]")
        ctx, pg = new_ctx(b, m, sess=session())
        pg.goto(BASE + "?room=%s&role=sponsor" % room, wait_until="load")
        pg.wait_for_timeout(1500)
        tk = pg.evaluate("r => JSON.parse(localStorage.getItem('jaksim301:tk:' + r) || '{}')", room)
        check("로그인만으로 열면 서버 목록에서 열쇠를 채택", tk.get("own") == "sponsor" and tk.get("sponsor") == "s" * 32, tk)
        check("로그인만으로 방 화면이 열린다", "매일 책 20분 읽기" in pg.inner_text("#app"), pg.inner_text("#app")[:80])
        ctx.close()

        # ---------------- ②-3 401 → 토큰 갱신 → 재시도 ----------------
        print("[②-3 401 → 갱신 → 한 번 더]")
        m2 = Mock()
        m2.rooms[room] = {"ops": [cfg_op(room)], "role": "sponsor"}
        m2.my_rooms = []
        m2.first_401["jaksim_my_rooms"] = 1
        ctx, pg = new_ctx(b, m2, sess=session())
        pg.goto(BASE, wait_until="load")
        pg.wait_for_timeout(1500)
        ref = m2.called("auth:refresh")
        my = m2.called("jaksim_my_rooms")
        check("401 이면 refresh_token 으로 한 번 갱신한다", len(ref) == 1, ref[:1])
        check("갱신한 새 JWT 로 다시 부른다", len(my) == 2 and my[0][2] == "Bearer " + JWT1 and my[-1][2] == "Bearer " + JWT2, [c[2] for c in my])
        s2 = pg.evaluate("() => JSON.parse(localStorage.getItem('jaksim301:auth') || '{}').access_token")
        check("새 세션을 저장한다", s2 == JWT2, s2)
        ctx.close()

        # ---------------- ③ 로그인한 새 계약 = jaksim_create_room_owned (폴백 없음) ----------------
        print("[③ 로그인한 새 계약 — create_room_owned · 폴백 없음]")
        def fill_create(pg):
            pg.goto(BASE + "?new=1&theme=photo", wait_until="load")
            pg.wait_for_timeout(600)
            pg.click('[data-act="consent-toggle"]')
            pg.click('[data-act="verify"][data-verify="check"]')
            pg.click('[data-act="startday"][data-start="0"]')
            pg.fill("#nameChallenger", "지우")
            pg.fill("#nameSponsor", "엄마")
            pg.click('[data-act="create-nosig"]')
            pg.wait_for_timeout(900)

        m3 = Mock()
        m3.create_owned = {"ok": True, "witness": True, "own": "sponsor"}
        ctx, pg = new_ctx(b, m3, sess=session())
        fill_create(pg)
        co = m3.called("jaksim_create_room_owned")
        check("jaksim_create_room_owned 를 부른다", len(co) == 1, [c[0] for c in m3.calls][:8])
        check("p_own = 만든 사람의 역할(sponsor)", bool(co) and co[0][1].get("p_own") == "sponsor", co[0][1].get("p_own") if co else "")
        check("사용자 JWT 로 부른다", bool(co) and co[0][2] == "Bearer " + JWT1)
        check("익명 생성(jaksim_create_room_v32 / create_room)은 부르지 않는다",
              not m3.called("jaksim_create_room_v32") and not m3.called("jaksim_create_room"))
        created = pg.evaluate("() => { const c = window.__jaksim.App.created; return c ? { ok: c.ok, own: c.own } : null; }")
        check("App.created.ok · own=sponsor (역할이 저장)", created == {"ok": True, "own": "sponsor"}, created)
        check("계약서 완성 화면 — 링크 보내기", "보낼 링크 복사" in pg.inner_text("#app"), pg.inner_text("#app")[:120])
        ctx.close()

        # ③-2 실패해도 익명 생성으로 넘어가지 않는다
        print("[③-2 실패 — 미등록 폴백 없음]")
        m4 = Mock()
        m4.create_owned = {"ok": False, "err": "slow_down"}
        ctx, pg = new_ctx(b, m4, sess=session())
        fill_create(pg)
        pg.wait_for_timeout(400)
        check("실패 시에도 익명 생성은 부르지 않는다",
              not m4.called("jaksim_create_room_v32") and not m4.called("jaksim_create_room"), [c[0] for c in m4.calls][:8])
        cr = pg.evaluate("() => { const c = window.__jaksim.App.created; return c ? { ok: c.ok, need: c.loginNeeded } : null; }")
        check("서버에 못 올림 · 로그인 문제 아님", cr == {"ok": False, "need": False}, cr)
        check("'거의 다 됐어요' + 다시 저장하기", "거의 다 됐어요" in pg.inner_text("#app") and pg.query_selector('[data-act="retry-create"]') is not None)
        pg.screenshot(path=os.path.join(OUT, "create-fail.png"))
        ctx.close()

        # ---------------- ④ 로그인 전 ?new=1 — 로컬 초안 + 로그인 안내 ----------------
        print("[④ 로그인 전 새 계약 — 이 기기에만 · 로그인 안내]")
        mz = Mock()
        mz.enabled = False
        ctx, pg = new_ctx(b, mz)
        pg.goto(BASE + "?new=1&theme=photo", wait_until="load")
        pg.wait_for_timeout(800)
        check("로그인 안내는 시작 단계(③ 미리보기·시작)에 — 첫 약속 칸보다 아래", pg.is_visible(".auth-note") and "로그인이 필요해요" in pg.inner_text(".auth-note")
              and pg.evaluate("""() => { const a = document.querySelector('.auth-note'), g = document.querySelector('#goalInput');
                  return !!a && !!g && a.getBoundingClientRect().top > g.getBoundingClientRect().top; }"""))
        hm = pg.evaluate("""() => { const a = document.querySelector('.app.create'), t = a.getBoundingClientRect().top + scrollY;
          const y = s => { const e = document.querySelector(s); return e ? Math.round(e.getBoundingClientRect().top + scrollY - t) : -1; };
          return { total: a.scrollHeight, goal: y('#goalInput') }; }""")
        check("폼 길이 3,300px 이하 · 약속 칸이 첫 화면 안", hm["total"] <= 3300 and 0 <= hm["goal"] < 844, hm)
        fill_create(pg)
        txt = pg.inner_text("#app")
        check("만든 뒤 : '계약서 완성 — 로그인하고 서버에 올려요'", "로그인하고 서버에 올려요" in txt and pg.query_selector('[data-act="auth-open"]') is not None, txt[:80])
        check("'이 기기에서 먼저 보기' 로 들어가면 방 화면", pg.query_selector('[data-act="enter-room"]') is not None)
        pg.click('[data-act="enter-room"]')
        pg.wait_for_timeout(1200)
        check("방 화면에 「계정에 연결」 배너", pg.is_visible(".auth-band") and "계정에 연결" in pg.inner_text(".auth-band"), pg.inner_text(".auth-band") if pg.query_selector(".auth-band") else "")
        pg.screenshot(path=os.path.join(OUT, "room-banner.png"))
        check("로그인 전 오류 0", not errs, errs[:2])
        ctx.close()

        # ---------------- ⑤ 기존 계약 내 계정에 연결(claim) ----------------
        print("[⑤ 기존 계약 「내 계정에 연결」]")
        m5 = Mock()
        croom = "zzclaim001"
        CT, ST = "c" * 32, "s" * 32
        m5.rooms[croom] = {"ops": [cfg_op(croom)], "role": "sponsor"}
        m5.my_rooms = []
        m5.claim = {"ok": True, "role": "sponsor"}
        ctx, pg = new_ctx(b, m5, sess=session())
        pg.goto(BASE + "?room=%s&role=sponsor#k=%s" % (croom, ST), wait_until="load")
        pg.wait_for_timeout(1400)
        check("연결 전에는 배너가 보인다", pg.is_visible(".auth-band") and "내 계정에 연결" in pg.inner_text(".auth-band"), pg.inner_text(".auth-band") if pg.query_selector(".auth-band") else "")
        pg.click('.auth-band [data-act="auth-claim"]')
        pg.wait_for_timeout(1200)
        cl = m5.called("jaksim_claim_room")
        check("jaksim_claim_room(p_room, p_token) 호출", len(cl) == 1 and cl[0][1].get("p_room") == croom and cl[0][1].get("p_token") == ST, cl[:1])
        check("연결 뒤 배너가 사라진다", not pg.is_visible(".auth-band"))
        check("연결 뒤에는 내 계약 목록에 들어간다", any(x.get("room") == croom for x in (pg.evaluate("() => window.__jaksim.App.myRooms") or [])))
        ctx.close()

        print("[⑤-2 이미 다른 계정이 소유 — already_owned]")
        m6 = Mock()
        m6.rooms[croom] = {"ops": [cfg_op(croom)], "role": "sponsor"}
        m6.my_rooms = []
        m6.claim = {"ok": False, "reason": "already_owned"}
        ctx, pg = new_ctx(b, m6, sess=session())
        pg.goto(BASE + "?room=%s&role=sponsor#k=%s" % (croom, ST), wait_until="load")
        pg.wait_for_timeout(1400)
        pg.click('.auth-band [data-act="auth-claim"]')
        pg.wait_for_timeout(900)
        check("already_owned 안내(이미 다른 계정이 소유자)", "이미 다른 계정이 소유자" in pg.inner_text("#toast"), pg.inner_text("#toast"))
        check("배너는 그대로 남는다(권한 상승 없음)", pg.is_visible(".auth-band"))
        ctx.close()

        # ---------------- ⑥ 내 계정 · 로그아웃 · 회원탈퇴 ----------------
        print("[⑥ 내 계정 · 로그아웃 · 회원탈퇴]")
        m7 = Mock()
        m7.my_rooms = [{"room": room, "role": "sponsor", "goal": "매일 책 20분 읽기", "names": {"challenger": "지우"},
                        "c": "c" * 32, "s": "s" * 32, "w": "w" * 32, "theme": "photo"}]
        ctx, pg = new_ctx(b, m7, sess=session())
        pg.goto(BASE, wait_until="load")
        pg.wait_for_timeout(1000)
        pg.click('.topbar .top-auth')
        pg.wait_for_timeout(300)
        sh = pg.inner_text("#sheet")
        check("내 계정 시트 : 로그인·방식·목록", "parent@example.com" in sh and "카카오 로그인" in sh and "내 계정에 연결된 약속" in sh, sh[:90])
        check("회원탈퇴·로그아웃 버튼", pg.query_selector('#sheet [data-act="acct-delete-open"]') is not None and pg.query_selector('#sheet [data-act="auth-logout"]') is not None)
        lay = pg.evaluate("""() => {
          const row = document.querySelector('#sheet .acct-btns');
          const [a, b] = row ? [...row.querySelectorAll('.gbtn')] : [];
          const info = el => { const r = el.getBoundingClientRect(), c = getComputedStyle(el), rng = document.createRange();
            rng.selectNodeContents(el); const tr = rng.getBoundingClientRect();
            return { x: r.x, w: r.width, h: r.height, left: r.left, right: r.right, display: c.display, align: c.textAlign,
              lg: tr.left - r.left, rg: r.right - tr.right, color: c.color }; };
          const panel = document.querySelector('#sheet .sheet-panel').getBoundingClientRect();
          const ref = document.querySelector('#sheet [data-act="auth-myrooms-refresh"]');
          return row && a && b ? { a: info(a), b: info(b), row: info(row), ref: ref ? info(ref) : null,
            gapL: row.getBoundingClientRect().left, gapR: innerWidth - row.getBoundingClientRect().right,
            panelL: panel.left, panelR: innerWidth - panel.right } : null; }""")
        check("내 계정 버튼 : 로그아웃·회원탈퇴 같은 폭·높이 · 가운데 정렬 · 좌우 여백 같음",
              bool(lay) and abs(lay["a"]["w"] - lay["b"]["w"]) <= 1 and abs(lay["a"]["h"] - lay["b"]["h"]) <= 1
              and lay["a"]["display"] == "flex" and lay["b"]["display"] == "flex"
              and lay["a"]["align"] == "center" and lay["b"]["align"] == "center"
              and abs(lay["a"]["lg"] - lay["a"]["rg"]) <= 1 and abs(lay["b"]["lg"] - lay["b"]["rg"]) <= 1, lay)
        check("내 계정 시트 좌우 여백 : 버튼 줄 = 목록 새로고침 폭 · 시트 패널 좌우 대칭 · 회원탈퇴 위험 색",
              bool(lay) and lay["ref"] is not None and abs(lay["row"]["left"] - lay["ref"]["left"]) <= 1
              and abs(lay["row"]["right"] - lay["ref"]["right"]) <= 1 and abs(lay["gapL"] - lay["gapR"]) <= 1
              and abs(lay["panelL"] - lay["panelR"]) <= 1
              and lay["b"]["color"] != lay["a"]["color"] and lay["b"]["color"] in ("rgb(255, 122, 89)", "rgb(181, 52, 42)"), lay)
        pg.click('#sheet [data-act="acct-delete-open"]')
        pg.wait_for_timeout(250)
        sh = pg.inner_text("#sheet")
        check("회원탈퇴 1단 : 계약 처리 두 가지 선택", "계약 데이터도 모두 삭제" in sh and "연결만 해제" in sh and pg.query_selector('#sheet [data-act="acct-del-choice"][data-v="detach"]') is not None)
        pg.click('#sheet [data-act="acct-del-next"]')
        pg.wait_for_timeout(250)
        check("회원탈퇴 2단 : 확인 문구 입력", pg.query_selector("#acctDelWord") is not None)
        pg.fill("#acctDelWord", "아니오")
        pg.click('#sheet [data-act="acct-del-go"]')
        pg.wait_for_timeout(250)
        check("확인 문구가 다르면 막고 안내", '"탈퇴"라고 정확히 적어 주세요' in pg.inner_text("#sheet"), pg.inner_text("#sheet")[-80:])
        check("그때 함수는 부르지 않는다", not m7.called("fn:account-delete"))
        pg.fill("#acctDelWord", "탈퇴")
        pg.click('#sheet [data-act="acct-del-go"]')
        pg.wait_for_timeout(700)
        fnc = m7.called("fn:account-delete")
        check("탈퇴 : jaksim-account-delete 를 사용자 JWT 로 부른다", len(fnc) == 1 and fnc[0][1].get("rooms") == "delete" and fnc[0][2] == "Bearer " + JWT1, fnc[:1])
        check("탈퇴 뒤 세션이 지워진다", pg.evaluate("() => localStorage.getItem('jaksim301:auth')") is None)
        check("탈퇴 안내", "탈퇴했어요" in pg.inner_text("#toast"), pg.inner_text("#toast"))
        ctx.close()

        print("[⑥-2 로그아웃]")
        m8 = Mock()
        m8.my_rooms = []
        ctx, pg = new_ctx(b, m8, sess=session())
        pg.goto(BASE, wait_until="load")
        pg.wait_for_timeout(1000)
        pg.click('.topbar .top-auth')
        pg.wait_for_timeout(250)
        pg.click('#sheet [data-act="auth-logout"]')
        pg.wait_for_timeout(600)
        check("로그아웃 : /auth/v1/logout 호출 · 세션 삭제", len(m8.called("auth:logout")) == 1 and pg.evaluate("() => localStorage.getItem('jaksim301:auth')") is None)
        check("로그아웃 뒤 첫 화면은 로그인 버튼 그대로", pg.is_visible(".topbar .top-auth") and pg.inner_text(".topbar .top-auth").strip() == "로그인", pg.inner_text(".topbar")[:60])
        ctx.close()

        # ---------------- ⑦ auth/callback.html ----------------
        print("[⑦ 로그인 콜백 (PKCE 코드 교환)]")
        m9 = Mock()
        init = ("try{if(!sessionStorage.getItem('v311seeded')){sessionStorage.setItem('v311seeded','1');"
                "localStorage.setItem('jaksim301:auth:pkce','verifier-abc-123456789012345678901234567890');"
                "sessionStorage.setItem('jaksim301:authnext','/index.html?room=zzcb0001&authlogin=1');}}catch(e){}")
        ctx, pg = new_ctx(b, m9, init=init)
        pg.goto(CALLBACK + "?code=good-code", wait_until="load")
        pg.wait_for_timeout(1200)
        pk = m9.called("auth:pkce")
        check("PKCE 교환 : auth_code + code_verifier", bool(pk) and pk[0][1].get("auth_code") == "good-code" and pk[0][1].get("code_verifier", "").startswith("verifier-abc"), pk[:1])
        saved = pg.evaluate("() => JSON.parse(localStorage.getItem('jaksim301:auth') || 'null')")
        check("세션 저장(jaksim301:auth) — 토큰·이메일·카카오", bool(saved) and saved.get("access_token") == JWT3 and saved["user"]["email"] == "new@example.com" and saved["user"]["provider"] == "kakao", saved and {k: saved[k] for k in ("access_token",)})
        check("안전한 같은 사이트 주소로 돌아간다", "room=zzcb0001" in pg.url and pg.url.startswith("http://127.0.0.1:%d/" % PORT) and "authlogin=1" not in pg.url, pg.url)
        check("PKCE verifier 는 지운다", pg.evaluate("() => localStorage.getItem('jaksim301:auth:pkce')") is None)
        ctx.close()

        print("[⑦-2 외부 주소 복귀 차단 · 오류 안내]")
        init2 = ("try{if(!sessionStorage.getItem('v311seeded')){sessionStorage.setItem('v311seeded','1');"
                 "localStorage.setItem('jaksim301:auth:pkce','verifier-abc-123456789012345678901234567890');"
                 "sessionStorage.setItem('jaksim301:authnext','//evil.example/x');}}catch(e){}")
        m10 = Mock()
        ctx, pg = new_ctx(b, m10, init=init2)
        pg.goto(CALLBACK + "?code=good-code", wait_until="load")
        pg.wait_for_timeout(1200)
        check("외부 주소(next=//evil…)는 거부하고 폴더로 돌아간다", "evil.example" not in pg.url, pg.url)
        ctx.close()
        m11 = Mock()
        ctx, pg = new_ctx(b, m11)
        pg.goto(CALLBACK + "?error=access_denied", wait_until="load")
        pg.wait_for_timeout(500)
        check("취소 오류 안내", "취소" in pg.inner_text("#cbTitle") or "취소" in pg.inner_text("#cbError"), pg.inner_text("#cbTitle"))
        pg.goto(CALLBACK, wait_until="load")
        pg.wait_for_timeout(400)
        check("코드 없음 안내 · 다시 로그인 링크", pg.is_visible("#cbError") and pg.query_selector("#cbRetry") is not None and "비어 있어요" in pg.inner_text("#cbTitle"), pg.inner_text("#cbTitle"))
        ctx.close()

        # ---------------- ⑧ 비로그인 회귀 — 데모 방 그대로 ----------------
        print("[⑧ 비로그인 회귀 — 데모 방]")
        mz2 = Mock()
        mz2.enabled = False
        ctx, pg = new_ctx(b, mz2)
        pg.goto(BASE + "?room=demo301", wait_until="load")
        pg.wait_for_timeout(1200)
        check("데모 방은 로그인 없이 그대로 열린다", "오늘" in pg.inner_text("#app") and pg.query_selector('[data-act="check"]') is not None)
        check("데모 방에는 연결 배너가 없다", not pg.is_visible(".auth-band"))
        ctx.close()

        # ---------------- ⑨ 글씨·넘침 (로그인 시트) ----------------
        print("[⑨ 화면 품질 — 시트 글씨 14px 이상 · 넘침 0]")
        ctx, pg = new_ctx(b, mz2)
        pg.goto(BASE + "?tab=make", wait_until="load")
        pg.wait_for_timeout(900)
        pg.click('.topbar .top-auth')
        pg.wait_for_timeout(300)
        pg.click('#sheet [data-act="auth-consent"]')
        pg.wait_for_timeout(200)
        pg.click('#sheet [data-act="auth-email-tab"]')
        pg.wait_for_timeout(250)
        st = pg.evaluate("""() => {
          const panel = document.querySelector('#sheet .sheet-panel');
          const small = [...panel.querySelectorAll('*')].filter(e => e.childNodes.length === 1 && e.firstChild.nodeType === 3 && e.textContent.trim()).map(e => parseFloat(getComputedStyle(e).fontSize)).filter(x => x < 14);
          const tap = [...panel.querySelectorAll('button')].filter(e => e.getBoundingClientRect().height > 0 && e.getBoundingClientRect().height < 44).map(e => (e.innerText || '').trim().slice(0, 10) + ' ' + Math.round(e.getBoundingClientRect().height));
          return { small, tap, ow: document.documentElement.scrollWidth - innerWidth }; }""")
        check("시트 글씨 14px 이상 · 버튼 44px 이상 · 넘침 0", not st["small"] and not st["tap"] and st["ow"] <= 0, st)
        check("자바스크립트 오류 0 (전체)", not errs, errs[:3])
        ctx.close()
        b.close()
    srv.shutdown()
    print("\n결과: %d 통과 · %d 실패" % (OK, BAD))
    sys.exit(1 if BAD else 0)


if __name__ == "__main__":
    main()
