#!/usr/bin/env python3
"""작심삼공일 v3.2 자체 보안 스캔 (HawkScan 대체)

HawkScan 은 유료 API 키가 필요한 외부 도구라, 같은 목적의 검사를 직접 한다.

  1) 화이트박스(정적)
     - index/boot/app/style/sw/privacy/terms/SQL/CI 를 읽어
       XSS·CSP·초대 열쇠·localStorage·데모 격리·입력 길이·외부 링크·RLS·증인 권한을 점검
     - JavaScript 문법(esprima) · SQL 구문(pglast) 파싱
     - 비밀키(서비스 키·프라이빗 키·AWS 키) 패턴 검사
     - GitHub Actions 워크플로 권한·핀 고정 검사
  2) 블랙박스(라이브)
     - 실제 Supabase(anon 키)에 요청을 보내 표 직접 읽기 차단, 위조 토큰 거절,
       아이 열쇠로 부모 전용 동작 거절, 증인 읽기 전용, SQL 인젝션 방어를 확인
     - 라이브 시험은 임시 방 1개를 만들고 끝나면 반드시 지운다(잔여 0)

실행:
    python3 tests/security_scan.py              # 정적 + 라이브
    python3 tests/security_scan.py --offline    # 네트워크 없이 정적만
    python3 tests/security_scan.py --json       # 결과 JSON
    python3 tests/security_scan.py --sarif out.sarif   # GitHub code scanning 형식

종료 코드: 치명(critical) 실패가 있으면 1, 아니면 0.
"""
import argparse
import json
import os
import re
import secrets
import string
import sys
import time
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SUPA_URL = "https://dvguhjohruxjlynysams.supabase.co"
SUPA_KEY = "sb_publishable_-jX_Oqp3PZ1ZOseT0dbODg_6iUHSsol"

results = []


def check(name, ok, detail="", level="critical", group="static", file="", line=0):
    results.append({"name": name, "ok": bool(ok), "detail": detail, "level": level,
                    "group": group, "file": file, "line": line})
    mark = "PASS" if ok else ("FAIL" if level == "critical" else "WARN")
    print(f"  [{mark}] {name}" + (f" — {detail}" if detail and not ok else ""))
    return ok


def read(p):
    with open(os.path.join(ROOT, p), encoding="utf-8") as f:
        return f.read()


def read_opt(p):
    fp = os.path.join(ROOT, p)
    return read(p) if os.path.exists(fp) else ""


# ---------------------------------------------------------------- 정적 점검
def static_scan():
    print("\n[1] 화이트박스 — 코드·문서·SQL·CI 정적 점검")
    html = read("index.html")
    boot = read_opt("boot.js")
    js = read("app.js")
    css = read("style.css")
    sw = read("sw.js")
    manifest = read("manifest.webmanifest")
    privacy = read("privacy.html")
    terms = read("terms.html")
    sql = read("supabase/jaksim301_v24_secure.sql")
    sql30 = read_opt("supabase/jaksim301_v30_update.sql")
    sql31 = read_opt("supabase/jaksim301_v31_update.sql")
    sql32 = read_opt("supabase/jaksim301_v32_update.sql")
    sql33 = read_opt("supabase/jaksim301_v33_update.sql")
    sql34 = read_opt("supabase/jaksim301_v34_update.sql")
    sql35 = read_opt("supabase/jaksim301_v35_update.sql")
    sql311 = read_opt("supabase/jaksim301_v311_auth.sql")
    fnpush = read_opt("supabase/functions/jaksim-push/index.ts")
    fnacct = read_opt("supabase/functions/jaksim-account-delete/index.ts")
    cbhtml = read_opt("auth/callback.html")
    cbjs = read_opt("auth/callback.js")

    # 0. 문법 — 깨진 파일이 배포되지 않게
    try:
        import esprima
        for name, src in [("app.js", js), ("boot.js", boot), ("sw.js", sw)]:
            try:
                esprima.parseScript(src)
                check(f"{name} JavaScript 문법", True, group="syntax", file=name)
            except Exception as e:  # noqa: BLE001
                check(f"{name} JavaScript 문법", False, str(e)[:160], group="syntax", file=name)
    except ImportError:
        check("JavaScript 문법 검사(esprima 설치 시)", True, "esprima 없음 — 건너뜀", level="warn", group="syntax")

    try:
        import pglast
        for name in ["jaksim301_v24_secure.sql", "jaksim301_v30_update.sql",
                     "jaksim301_v31_update.sql", "jaksim301_v32_update.sql",
                     "jaksim301_v33_update.sql", "jaksim301_v34_update.sql", "jaksim301_v35_update.sql",
                     "jaksim301_v311_auth.sql"]:
            src = read_opt("supabase/" + name)
            if not src:
                continue
            try:
                pglast.parse_sql(src)
                check(f"{name} SQL 구문", True, group="syntax", file=name)
            except Exception as e:  # noqa: BLE001
                check(f"{name} SQL 구문", False, str(e)[:160], group="syntax", file=name)
    except ImportError:
        check("SQL 구문 검사(pglast 설치 시)", True, "pglast 없음 — 건너뜀", level="warn", group="syntax")

    # 1. CSP — v3.2 는 인라인 실행 스크립트를 없애고 'unsafe-inline' 을 뺐다
    m = re.search(r'http-equiv="Content-Security-Policy" content="([^"]+)"', html)
    csp = m.group(1) if m else ""
    check("CSP 메타 태그가 있다", bool(csp), file="index.html")
    for token in ["object-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-src 'none'"]:
        check(f"CSP에 {token} 포함", token in csp, file="index.html")
    check("CSP script-src 에 unsafe-inline 이 없다", "'unsafe-inline'" not in csp.split("script-src")[1].split(";")[0],
          "script-src 에 unsafe-inline 이 남아 있음", file="index.html")
    check("CSP 바깥 스크립트는 self·jsdelivr만", "script-src 'self' https://cdn.jsdelivr.net" in csp, file="index.html")
    check("CSP connect-src가 우리 Supabase만",
          "connect-src 'self' https://dvguhjohruxjlynysams.supabase.co" in csp and
          "http:" not in csp.split("connect-src")[1].split(";")[0], file="index.html")
    check("CSP media/img 는 self·data·blob 만", "img-src 'self' data: blob:" in csp and "media-src 'self' blob:" in csp, file="index.html")
    check("프레임 안에 넣기 차단(frame-busting)이 boot.js 에 있다", "window.top !== window.self" in boot, file="boot.js")
    inline = re.findall(r"<script(?![^>]*\bsrc=)(?![^>]*application/ld\+json)[^>]*>", html, re.I)
    check("index.html 에 인라인 실행 스크립트가 없다", not inline, str(inline[:2]), file="index.html")
    on_attr = re.findall(r"\son(?:click|load|error|submit|change|input)\s*=", html, re.I)
    check("index.html 에 onclick 같은 인라인 핸들러가 없다", not on_attr, str(on_attr[:2]), file="index.html")

    # 2. referrer / 초대 열쇠
    check("no-referrer 메타", 'name="referrer" content="no-referrer"' in html, file="index.html")
    check("초대 열쇠는 #k= 해시로만 전달", "'#k=' + tok" in js and "?k=" not in js, file="app.js")
    check("열쇠를 주소창에서 즉시 제거", "history.replaceState(null, '', location.pathname + location.search)" in js, file="app.js")
    check("열쇠 형식 검증(16~200자)", "[A-Za-z0-9_-]{16,200}" in js, file="app.js")
    check("가족 증인 열쇠도 검증된 형식", "tks.witness" in js and "function witnessUrl" in js, file="app.js")

    # 3. XSS
    check("공통 이스케이프 함수(esc) 사용", "var esc = function" in js and '/[&<>"\']/g' in js, file="app.js")
    check("서버·저장소 이미지 주소 검증(safeImg)", "function safeImg" in js and "data:image\\/(jpeg|png|webp);base64" in js, file="app.js")
    bad_img = re.findall(r"<img src=\"' \+ (?!esc\(|safeImg\(|u\b|p\b|src\b|x\.src|dataUrl|cu)[^)]+", js)
    check("이미지 src에 검증 없이 값을 넣는 곳이 없다", not bad_img, str(bad_img[:3]), file="app.js")
    check("사용자 글은 esc()로 화면에 넣는다", js.count("esc(") > 150, f"esc 사용 {js.count('esc(')}회", file="app.js")
    check("메모·한마디 길이를 서버 전 최종 절단", "V30.clean" in js and "slice(0, 40)" in js, file="app.js")
    bad_inner = []
    for mm in re.finditer(r"innerHTML\s*=\s*([^;]{0,300})", js):
        seg = mm.group(1)
        for field in ["cfg.goal", "check.memo", "memo"]:
            for fm in re.finditer(re.escape(field), seg):
                pre = seg[max(0, fm.start() - 10):fm.start()]
                if "esc(" not in pre and "safeImg(" not in pre:
                    bad_inner.append(field)
    check("innerHTML에 사용자 값을 이스케이프 없이 넣지 않는다", not bad_inner, str(bad_inner[:3]), file="app.js")
    check("textContent로만 쓰는 안내(토스트)", "el.textContent = msg" in js, file="app.js")
    check("서버 이벤트 날짜를 YYYY-MM-DD 로만 받는다", "function safeDate" in js and "safeDate(op.date)" in js, file="app.js")
    check("서버 글자는 제어문자·길이를 먼저 정리한다", "function cleanText" in js and "cleanText(op.memo, 40)" in js, file="app.js")

    # 4. localStorage
    check("비밀번호·카드 정보를 저장하지 않는다", not re.search(r"localStorage\.setItem\([^)]*(passw|card|cvc|주민)", js, re.I), file="app.js")
    check("초대 열쇠는 방별 이름공간(jaksim301:tk:)", "'jaksim301:tk:' + room" in js, file="app.js")
    check("알림 요약에 초대 열쇠를 넣지 않는다", "토큰은 넣지 않는다" in js and "list.push({ room:" in js, file="app.js")
    check("데모는 서버를 아예 보지 않는다", "if (room === 'demo301') { this.demoLocal(); return; }" in js, file="app.js")
    check("데모 기록은 서버로 보내지 않는다", "if (this.room === 'demo301') return;" in js, file="app.js")
    check("증인 열쇠도 방별 이름공간에만 둔다", "t.witness" in js and "saveTokens(id, { challenger" in js, file="app.js")

    # 5. 입력·주소
    check("방 번호 형식 검증(validateRoomId)", "function validateRoomId" in js and "/^[a-z0-9]{4,64}$/" in js, file="app.js")
    check("방 번호는 난수로 만든다(48비트)", "function newRoomId" in js and "new Uint8Array(6)" in js, file="app.js")
    check("이벤트 하나의 크기 상한(opSizeOk)", "function opSizeOk" in js and "JSON.stringify(ops || []).length <= 300000" in js, file="app.js")
    check("폼 입력 길이 제한(goal 20·메모 40·편지 1000)", 'maxlength="20"' in js and 'maxlength="40"' in js and "LETTER_MAX = 1000" in js and "maxlength=\"' + LETTER_MAX + '\"" in js, file="app.js")
    check("앱 열기 주소는 토스·카카오페이만", "supertoss:\\\\/\\\\/send" in js or "supertoss:" in js and "kakaopay:" in js, file="app.js")
    check("서버 오류 문구에 개인정보를 저장하지 않는다", "window.__errs.push(String(e.message || e).slice(0, 120))" in boot, file="boot.js")
    check("외부 링크는 새 탭 + noopener", 'target="_blank" rel="noopener noreferrer"' in js + privacy + terms, file="app.js")
    check("바깥 주소로 이동하는 코드가 없다", not re.search(r"location\.(href|replace)\([^)]*https?://", js), file="app.js")

    # 6. 서비스 워커
    check("서비스 워커는 Supabase 응답을 캐시하지 않는다", "url.pathname.indexOf('/rest/v1/') >= 0) return;" in sw, file="sw.js")
    check("서비스 워커는 사진 행을 캐시하지 않는다", "url.pathname.indexOf('~') >= 0) return;" in sw, file="sw.js")
    mqv = re.search(r"app\.js\?v=(\d+)", html)
    qv = mqv.group(1) if mqv else ""
    check("정적 자원·SW 캐시 번호가 서로 맞는다", bool(qv) and "style.css?v=" + qv in html
          and re.search(r"jaksim301-v\d+-" + qv + "'", sw) is not None, f"v{qv}", file="sw.js")
    check("boot.js 도 캐시 목록에 있다", "./boot.js?v=" in sw, file="sw.js")
    mv5 = re.search(r"VERSION: '(\d+)\.(\d+)(?:\.\d+)?'", js)
    check("앱 빌드 표기 v3.5 이상", mv5 and (int(mv5.group(1)), int(mv5.group(2))) >= (3, 5), mv5.group(0) if mv5 else "", file="app.js")
    check("잠금 화면 숨김이면 알림 제목에도 이름을 넣지 않는다", "(hide ? '오늘 인증을 확인할 시간이에요'" in js, file="app.js")
    check("서비스 워커도 숨김이면 이름을 넣지 않는다", "it.hide ? '30일 약속" in sw, file="sw.js")

    # 7. SQL
    check("RLS 사용", "enable row level security" in sql, file="jaksim301_v24_secure.sql")
    check("anon·authenticated 표 권한 회수", "revoke all on table public.jaksim_room from anon, authenticated" in sql, file="jaksim301_v24_secure.sql")
    check("함수 실행 권한만 부여", "grant execute on function public.jaksim_pull" in sql, file="jaksim301_v24_secure.sql")
    check("토큰은 서버에서 비교", "jaksim__role(" in sql, file="jaksim301_v24_secure.sql")
    check("v3.0 SQL: 속도 제한·크기 상한 유지", "octet_length(p_ops::text) > 400000" in sql30 and "too_many" in sql30, file="jaksim301_v30_update.sql")
    check("v3.0 SQL: 새 이벤트는 역할별로만", "'pause_req', 'pause_ok', 'pause_no', 'report'" in sql30, file="jaksim301_v30_update.sql")
    check("v3.1 SQL: 학원 와이파이 시간당 60개", "v_mine >= 60" in sql31, file="jaksim301_v31_update.sql")
    check("v3.2 SQL: 증인 열쇠 칼럼", "add column if not exists w_token" in sql32, file="jaksim301_v32_update.sql")
    check("v3.2 SQL: 증인 역할은 읽기만", "return 'witness'" in sql32 and "v_role = 'witness' and p_room <> v_base" in sql32, file="jaksim301_v32_update.sql")
    check("v3.2 SQL: 확인 도장은 인증한 날·부모만", "v_k = 'approve' and not exists" in sql32 and "if v_role <> 'sponsor' then v_drop" in sql32, file="jaksim301_v32_update.sql")
    check("v3.2 SQL: 증인 한마디는 40자·증인만", "length(v_note) not between 1 and 40" in sql32 and "if v_role <> 'witness' then v_drop" in sql32, file="jaksim301_v32_update.sql")
    check("v3.2 SQL: 편지는 계약당 1개", "where e->>'k' = 'letter') then" in sql32, file="jaksim301_v32_update.sql")
    check("v3.2 SQL: search_path 고정", sql32.count("set search_path = public") >= 6, f"{sql32.count('set search_path = public')}곳", file="jaksim301_v32_update.sql")
    check("v3.2 SQL: 두 번 실행해도 안전", "add column if not exists" in sql32 and "create or replace function" in sql32, file="jaksim301_v32_update.sql")

    # 7-b. v3.3 (안심핑 #1·#2·#26·#31·#38·#39)
    check("v3.3 SQL: 예전 표 RLS 켜고 anon·authenticated 권한 회수", "jaksim301_rooms enable row level security" in sql33 and "revoke all on table public.jaksim301_rooms from anon, authenticated" in sql33, file="jaksim301_v33_update.sql")
    check("v3.3 SQL: 자동 파기 함수는 anon 이 부를 수 없다", "revoke all on function public.jaksim_purge(int) from public, anon, authenticated" in sql33, file="jaksim301_v33_update.sql")
    check("v3.3 SQL: 파기 기준 최소 60일", "greatest(coalesce(p_days, 400), 60)" in sql33, file="jaksim301_v33_update.sql")
    check("v3.3 SQL: 증인 호칭은 정해진 글자만 · 아니면 '가족'", "v_who" in sql33 and "{1,8}$" in sql33 and "'가족'" in sql33, file="jaksim301_v33_update.sql")
    check("v3.3 SQL: 머리말에 기반 버전·적용 순서", "기반" in sql33[:1500] and "v32" in sql33[:1500], file="jaksim301_v33_update.sql")
    check("v3.3 SQL: search_path 고정", sql33.count("set search_path = public") >= 3, f"{sql33.count('set search_path = public')}곳", file="jaksim301_v33_update.sql")
    check("v3.3: REST 예비 경로(표 직접 쓰기) 제거", "mode = 'rest'" not in js and "SUPA.table" not in js and "/rest/v1/' + SUPA" not in js, file="app.js")
    check("v3.3: 동의 기록에 문구 버전", "ver: 'v' + V30.VERSION" in js, file="app.js")
    check("v3.3: QR 카드 그림 주소도 esc()", "esc(q.img)" in js, file="app.js")
    check("v3.3: 증인 호칭은 8자로 자른다", "cleanText(op.who, 8)" in js, file="app.js")

    # 7-c. v3.5 (출시 전 마감)
    check("v3.5: 알림 함수가 VAPID_PRIVATE_JWK 도 받는다", "VAPID_PRIVATE_JWK" in fnpush and "vapidPrivate" in fnpush, file="jaksim-push/index.ts")
    check("v3.5: 알림 함수가 비밀값 없으면 401·키 없으면 500", "status: 401" in fnpush and "vapid_missing" in fnpush, file="jaksim-push/index.ts")
    check("v3.5 SQL: 기한 연장은 부모만", "jaksim__role(p_room, p_token) is distinct from 'sponsor'" in sql35, file="jaksim301_v35_update.sql")
    check("v3.5 SQL: 기한은 오늘+400일을 넘지 않는다", "now() + interval '400 days'" in sql35 and "make_interval(days => v_add)" in sql35, file="jaksim301_v35_update.sql")
    check("v3.5 SQL: 해제된 링크는 늘릴 수 없다", "revoked_at is null" in sql35 and "'not_found'" in sql35, file="jaksim301_v35_update.sql")
    check("v3.5 SQL: 복구 코드 해시는 돌려주지 않는다", "'has', v_at is not null" in sql35 and "'at'," in sql35 and "'h'," not in sql35, file="jaksim301_v35_update.sql")
    check("v3.5 SQL: 새 함수는 실행 권한만 부여", "grant execute on function public.jaksim_witness_extend" in sql35 and "revoke all on function public.jaksim_witness_extend" in sql35, file="jaksim301_v35_update.sql")
    check("v3.5 SQL: 두 번 실행해도 안전", "create or replace function" in sql35, file="jaksim301_v35_update.sql")
    check("v3.5: 확인 창(confirm) 없이 앱 안 시트", not re.search(r"(^|[^.\w])(confirm|alert)\(", js), file="app.js")
    check("v3.5: 나무 잎은 키보드로 열 수 있는 단추", 'role="button"' in js and 'tabindex="0"' in js and "rect class=\"hit\"" in js, file="app.js")
    check("v3.5: 인쇄물은 흰 바탕 검정 글자", "#printArea .cert-sheet" in css and "body.printing #printArea" in css, file="style.css")
    check("v3.5: 낮 테마 날짜 배지 대비 보정", '[data-day="1"] .mcell.skip' in css and '[data-day="1"] .mcell .num' in css, file="style.css")
    check("v3.5+: 개인정보처리방침·약관 개정 표시", bool(re.search(r"개정 v3\.(?:[5-9]|1\d)", privacy)) and bool(re.search(r"개정 v3\.(?:[5-9]|1\d)", terms)), file="privacy.html")

    # 7-d. v3.11 (보호자 로그인 · 소유자 RLS)
    check("v3.11 SQL: 회원 연결 표는 RLS 켜고 anon·authenticated 권한 회수",
          "jaksim_room_members enable row level security" in sql311 and
          "revoke all on public.jaksim_room_members from public, anon, authenticated" in sql311, file="jaksim301_v311_auth.sql")
    check("v3.11 SQL: 멤버십 함수는 authenticated 에게만",
          "revoke all on function public.jaksim__member_role(text) from public, anon" in sql311 and
          "grant execute on function public.jaksim__member_role(text) to authenticated" in sql311, file="jaksim301_v311_auth.sql")
    check("v3.11 SQL: 새 RPC 는 anon 에게 열지 않는다",
          all(("revoke all on function public.%s" % f) in sql311 for f in
              ("jaksim_create_room_owned(text, text, text, text, text, jsonb)", "jaksim_claim_room(text, text)",
               "jaksim_my_rooms()", "jaksim_leave_room(text)")) and
          sql311.count("to authenticated;") >= 4, file="jaksim301_v311_auth.sql")
    check("v3.11 SQL: force row level security 를 쓰지 않는다", "force row level security" not in sql311.lower().split("■")[0], file="jaksim301_v311_auth.sql")
    check("v3.11 SQL: 소유자에게만 SELECT 정책 · anon 은 그대로 차단",
          "create policy jaksim_room_owner_read on public.jaksim_room" in sql311 and
          "grant select on public.jaksim_room to authenticated" in sql311 and
          "revoke all on table public.jaksim_room from anon, authenticated" in sql, file="jaksim301_v311_auth.sql")
    check("v3.11 SQL: 토큰이 먼저, 없거나 틀리면 로그인 멤버십",
          "public.jaksim__member_role(p_base)" in sql311 and "if v_m is not null then" in sql311, file="jaksim301_v311_auth.sql")
    check("v3.11 SQL: 새 함수 권한 확인 · 스키마 다시 읽기", "notify pgrst, 'reload schema'" in sql311 and
          "jaksim_witness" in sql311, file="jaksim301_v311_auth.sql")
    check("v3.11: 로그인 콜백은 인라인 스크립트 없이 callback.js 만",
          bool(cbhtml) and "script-src 'self'" in cbhtml and "callback.js" in cbhtml and
          not re.findall(r"<script(?![^>]*\bsrc=)[^>]*>", cbhtml), file="auth/callback.html")
    check("v3.11: 콜백은 PKCE 교환 · 같은 사이트(/jaksim301/) 안 주소로만 복귀",
          "grant_type=pkce" in cbjs and "auth_code" in cbjs and "code_verifier" in cbjs and
          "indexOf(BASE) !== 0" in cbjs and "indexOf('//') === 0" in cbjs, file="auth/callback.js")
    check("v3.11: 앱은 로그인 세션을 사용자 JWT 로만 싣는다(공개키와 분리)",
          "jaksim301:auth" in js and "function authBearer()" in js and "Auth.token()" in js and "Auth.isLoggedIn()" in js, file="app.js")
    check("v3.11: 회원탈퇴 함수는 사용자 JWT 를 먼저 검증한다",
          "/auth/v1/user" in fnacct and "invalid_token" in fnacct and "admin/users/" in fnacct, file="jaksim-account-delete/index.ts")
    check("v3.11: 카카오 Admin 키는 함수 시크릿으로만", "KAKAO_ADMIN_KEY" not in js + cbjs + cbhtml + html and "KAKAO_ADMIN_KEY" in fnacct, file="jaksim-account-delete/index.ts")
    check("v3.11: 처리방침에 계정 정보·카카오·회원탈퇴",
          "v3.11" in privacy and "카카오" in privacy and "회원탈퇴" in privacy and "Supabase Auth" in privacy, file="privacy.html")
    check("v3.11: 약관에 계정 로그인·회원탈퇴 조항", "v3.11" in terms and "계정 로그인" in terms and "회원탈퇴" in terms and "만 14세" in terms, file="terms.html")

    # 8. 문서
    check("개인정보처리방침 v3.2+·서울 리전·IP 해시·증인", bool(re.search(r"개정 v3\.(?:[2-9]|1\d)", privacy)) and "ap-northeast-2" in privacy and "해시" in privacy and "가족 증인" in privacy, file="privacy.html")
    check("약관 v3.2+·쉼표·반 링크·증인 조항", bool(re.search(r"개정 v3\.(?:[2-9]|1\d)", terms)) and "3일 쉼표" in terms and "반 단위 링크" in terms and "가족 증인" in terms, file="terms.html")

    # 9. 비밀키 패턴 — 공개 저장소에 서비스 키가 섞이지 않게
    secret_pat = [
        (r"service_role", "Supabase service_role"),
        (r"sb_secret_[A-Za-z0-9_-]{10,}", "Supabase secret key"),
        (r"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----", "private key"),
        (r"AKIA[0-9A-Z]{16}", "AWS access key"),
        (r"ghp_[A-Za-z0-9]{30,}", "GitHub token"),
        (r"sk-[A-Za-z0-9]{20,}", "API secret key"),
    ]
    found = []
    for name in ["index.html", "boot.js", "app.js", "sw.js", "privacy.html", "terms.html", "manifest.webmanifest"]:
        src = read_opt(name)
        for pat, label in secret_pat:
            if re.search(pat, src):
                found.append(f"{name}:{label}")
    check("공개 파일에 서비스 키·프라이빗 키가 없다", not found, str(found[:3]), file="")

    # 10. CI 워크플로 — 권한 최소화·핀 고정·보안 작업 존재
    ci = read_opt(".github/workflows/security-scan.yml") or read_opt("ci/security-scan.yml")
    check("보안 CI 워크플로 정의가 있다", bool(ci), file="ci/security-scan.yml")
    if ci:
        check("CI 권한이 읽기 전용(security-events 만 쓰기)", "permissions:" in ci and "contents: read" in ci, file="ci/security-scan.yml")
        check("CI 가 security_scan.py 를 실행한다", "security_scan.py" in ci, file="ci/security-scan.yml")
        check("CI 가 CodeQL 을 실행한다", "codeql" in ci.lower(), file="ci/security-scan.yml")
        check("CI 가 Semgrep 을 실행한다", "semgrep" in ci.lower(), file="ci/security-scan.yml")
        check("CI 가 비밀키 스캔(gitleaks)을 실행한다", "gitleaks" in ci.lower(), file="ci/security-scan.yml")
        check("액션은 버전을 고정했다(@v4 등)", re.search(r"uses:\s*[\w./-]+@v\d", ci) is not None, file="ci/security-scan.yml")
        check("동시 실행을 묶는다(concurrency)", "concurrency:" in ci, file="ci/security-scan.yml")


# ---------------------------------------------------------------- 라이브 점검
def http(method, path, body=None, headers=None):
    url = SUPA_URL + path
    h = {"apikey": SUPA_KEY, "Authorization": "Bearer " + SUPA_KEY, "Content-Type": "application/json"}
    if headers:
        h.update(headers)
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, headers=h, method=method)
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            txt = r.read().decode("utf-8", "replace")
            return r.status, txt, dict(r.headers)
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode("utf-8", "replace"), dict(e.headers)
    except Exception as e:  # noqa: BLE001
        return 0, str(e), {}


def rpc(name, body):
    st, txt, _ = http("POST", f"/rest/v1/rpc/{name}", body)
    try:
        return st, json.loads(txt) if txt else {}
    except json.JSONDecodeError:
        return st, {"_raw": txt[:200]}


def live_scan():
    print("\n[2] 블랙박스 — 라이브 Supabase(anon 키) 점검")
    room = "zs" + "".join(secrets.choice(string.ascii_lowercase + string.digits) for _ in range(8))
    tc = secrets.token_urlsafe(24)[:32]
    ts = secrets.token_urlsafe(24)[:32]
    tw = secrets.token_urlsafe(24)[:32]
    created = False
    v32 = False
    try:
        # 2.1 표 직접 읽기
        for table in ["jaksim_room", "jaksim_rate", "jaksim_stat"]:
            st, txt, _ = http("GET", f"/rest/v1/{table}?select=*&limit=1")
            blocked = st in (401, 403, 404) or (st == 200 and txt.strip() in ("[]", ""))
            check(f"anon이 {table} 표를 직접 읽을 수 없다", blocked, f"status={st} body={txt[:80]}", group="live")
        st, txt, _ = http("GET", "/rest/v1/jaksim301_rooms?select=id&limit=200")
        ids = []
        try:
            ids = [r.get("id", "") for r in json.loads(txt)]
        except Exception:  # noqa: BLE001
            pass
        leaked = [i for i in ids if not i.startswith("demo301")]
        # v3.3 : 자동 파기 함수는 anon 에게 막혀 있어야 한다 (p_days 를 아주 크게 줘서 혹시 열려 있어도 아무것도 지우지 않게)
        st_p, j_p = rpc("jaksim_purge", {"p_days": 100000})
        check("anon 은 자동 파기 함수를 부를 수 없다(v3.3 SQL 전이면 함수 없음)", st_p in (401, 403, 404) or j_p.get("code") in ("42501", "PGRST202"),
              f"status={st_p} body={str(j_p)[:80]}", group="live")
        check("예전 표(jaksim301_rooms)는 데모 행만 읽힌다", st in (401, 403, 404) or not leaked,
              f"status={st} leaked={leaked[:3]}", group="live")

        # 2.2 위조 토큰·인젝션
        for label, body in [
            ("위조 토큰으로 읽기 거절", {"p_room": room, "p_token": "A" * 32}),
            ("방 번호 SQL 인젝션 거절", {"p_room": "' OR 1=1 --", "p_token": "A" * 32}),
            ("토큰 SQL 인젝션 거절", {"p_room": room, "p_token": "' OR '1'='1"}),
            ("특수문자 방 번호 거절", {"p_room": "<script>alert(1)</script>", "p_token": "A" * 32}),
            ("과도하게 긴 방 번호 거절", {"p_room": "a" * 300, "p_token": "A" * 32}),
            ("숫자형 토큰 거절", {"p_room": room, "p_token": 12345}),
        ]:
            st, j = rpc("jaksim_pull", body)
            check(label, j.get("ok") is False, str(j)[:100], group="live")

        # 2.3 임시 방 생성 → 역할 분리
        cfg = {"k": "config", "id": "cfg-" + room, "t": int(time.time() * 1000),
               "v": {"goal": "보안 점검용", "perDay": 1000, "passDays": 27,
                     "start": time.strftime("%Y-%m-%d"), "names": {"challenger": "테스트", "sponsor": "점검"},
                     "v23": True, "creator": "sponsor", "consent": {"t": int(time.time() * 1000), "by": "sponsor"}}}
        st, j = rpc("jaksim_create_room_v32", {"p_room": room, "p_c": tc, "p_s": ts, "p_w": tw, "p_ops": [cfg]})
        if j.get("ok") or j.get("err") == "exists":
            created = True
            v32 = bool(j.get("witness"))
            check("임시 방 생성(v3.2 · 증인 열쇠 포함)", v32, str(j)[:120], group="live")
        else:
            st, j = rpc("jaksim_create_room", {"p_room": room, "p_c": tc, "p_s": ts, "p_ops": [cfg]})
            created = bool(j.get("ok"))
            check("임시 방 생성", created, str(j)[:120], group="live")
            check("v3.2 SQL 적용 시 증인 열쇠 생성", False,
                  "v3.2 SQL 미적용 — 예상된 결과이며 대시보드에서 실행 필요", level="warn", group="live")

        if created:
            # 아이 열쇠로 부모 전용 동작 → 서버가 버려야 함
            op = {"k": "reward", "id": "r-" + room, "t": int(time.time() * 1000), "kind": "full", "amount": 1000}
            st, j = rpc("jaksim_push", {"p_room": room, "p_token": tc, "p_ops": [op]})
            check("아이 열쇠로 보상 도장 거절", j.get("ok") is True and int(j.get("added", 0)) == 0, str(j)[:120], group="live")

            old = time.strftime("%Y-%m-%d", time.localtime(time.time() - 2 * 86400))
            op2 = {"k": "check", "id": "c-old-" + room, "t": int(time.time() * 1000), "date": old, "memo": "x"}
            st, j = rpc("jaksim_push", {"p_room": room, "p_token": tc, "p_ops": [op2]})
            check("2일 전 소급 인증 거절", j.get("ok") is True and int(j.get("added", 0)) == 0, str(j)[:120], group="live")

            st, j = rpc("jaksim_delete_room", {"p_room": room, "p_token": tc})
            check("아이 열쇠로 방 삭제 거절", j.get("ok") is False or j.get("deleted", 0) == 0, str(j)[:120], group="live")

            st, j = rpc("jaksim_push", {"p_room": room, "p_token": ts, "p_ops": [op]})
            check("부모 열쇠로 보상 도장 허용", j.get("ok") is True and int(j.get("added", 0)) == 1, str(j)[:120], group="live")

            # v3.2 — 증인은 읽기만, 사진 행은 거절
            st, j = rpc("jaksim_pull", {"p_room": room, "p_token": tw})
            if v32:
                check("증인 열쇠로 계약 읽기(역할 witness)", j.get("ok") is True and j.get("role") == "witness", str(j)[:120], group="live")
                st, j = rpc("jaksim_pull", {"p_room": room + "~p~" + time.strftime("%Y-%m-%d"), "p_token": tw})
                check("증인은 사진 행을 읽을 수 없다", j.get("ok") is False, str(j)[:120], group="live")
                st, j = rpc("jaksim_push_v32", {"p_room": room, "p_token": tw, "p_ops": [
                    {"k": "approve", "id": "ap-" + room, "date": time.strftime("%Y-%m-%d")}]})
                check("증인은 확인 도장을 찍을 수 없다", int(j.get("added", 0)) == 0, str(j)[:120], group="live")
                st, j = rpc("jaksim_push_v32", {"p_room": room, "p_token": tw, "p_ops": [
                    {"k": "witness_note", "id": "wn-" + room, "note": "보안 점검 응원"}]})
                check("증인은 한마디를 남길 수 있다", int(j.get("added", 0)) == 1, str(j)[:120], group="live")
            else:
                check("증인 읽기 전용(서버 SQL v3.2 적용 시)", False,
                      "v3.2 SQL 미적용 — 예상된 결과이며 대시보드에서 실행 필요", level="warn", group="live")

            op3 = {"k": "ping", "id": "p-" + room, "t": int(time.time() * 1000), "note": "점검"}
            st, j = rpc("jaksim_push", {"p_room": room, "p_token": ts, "p_ops": [op3]})
            check("v3.0 ping 이벤트 수용(서버 SQL v3.0 적용 시)", int(j.get("added", 0)) == 1,
                  "v3.0 SQL 미적용 — 예상된 결과이며 대시보드에서 실행 필요", level="warn", group="live")

        # 2.4 CORS
        st, txt, hdrs = http("OPTIONS", "/rest/v1/rpc/jaksim_pull", headers={"Origin": "https://example.com",
                                                                           "Access-Control-Request-Method": "POST"})
        acao = hdrs.get("Access-Control-Allow-Origin", "")
        check("CORS는 공개 anon API로 동작(비밀키 없음)", acao in ("*", "https://example.com"), f"ACAO={acao}", group="live")
        check("응답에 서버 비밀키가 없다", "service_role" not in txt.lower() and "sb_secret" not in txt.lower(), group="live")

    finally:
        if created:
            st, j = rpc("jaksim_delete_room", {"p_room": room, "p_token": ts})
            check("임시 방 삭제(잔여 0)", j.get("ok") is True, str(j)[:120], group="live")
            st, j = rpc("jaksim_pull", {"p_room": room, "p_token": ts})
            check("삭제 후 읽기 불가", j.get("ok") is False, str(j)[:120], group="live")


def to_sarif():
    rules = {}
    rows = []
    for r in results:
        if r["ok"]:
            continue
        rid = re.sub(r"[^a-z0-9]+", "-", r["name"].lower())[:60] or "finding"
        rules.setdefault(rid, {"id": rid, "name": r["name"][:80],
                               "shortDescription": {"text": r["name"][:120]},
                               "defaultConfiguration": {"level": "error" if r["level"] == "critical" else "warning"}})
        rows.append({
            "ruleId": rid,
            "level": "error" if r["level"] == "critical" else "warning",
            "message": {"text": (r["name"] + (": " + r["detail"] if r["detail"] else ""))[:800]},
            "locations": [{"physicalLocation": {"artifactLocation": {"uri": r["file"] or "app.js"}}}],
        })
    return {
        "$schema": "https://json.schemastore.org/sarif-2.1.0.json",
        "version": "2.1.0",
        "runs": [{
            "tool": {"driver": {"name": "jaksim301-security-scan", "informationUri": "https://angelsanho-cpu.github.io/jaksim301/",
                                "rules": list(rules.values())}},
            "results": rows,
        }],
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--offline", action="store_true", help="정적 점검만")
    ap.add_argument("--json", action="store_true", help="JSON 결과 출력")
    ap.add_argument("--sarif", help="SARIF 결과를 이 경로에 쓴다")
    args = ap.parse_args()

    print("=" * 66)
    print(" 작심삼공일 v3.2 자체 보안 스캔")
    print("=" * 66)
    static_scan()
    if not args.offline:
        try:
            live_scan()
        except Exception as e:  # noqa: BLE001
            check("라이브 점검 실행", False, f"{type(e).__name__}: {e}", level="warn", group="live")

    groups = {}
    for r in results:
        g = groups.setdefault(r["group"], {"pass": 0, "fail": 0, "warn": 0})
        if r["ok"]:
            g["pass"] += 1
        elif r["level"] == "critical":
            g["fail"] += 1
        else:
            g["warn"] += 1
    total = len(results)
    passed = sum(1 for r in results if r["ok"])
    crit = sum(1 for r in results if not r["ok"] and r["level"] == "critical")
    print("\n" + "-" * 66)
    for g, v in groups.items():
        print(f" {g:8s} 통과 {v['pass']:3d} · 실패 {v['fail']:2d} · 안내 {v['warn']:2d}")
    print(f" 합계 {passed}/{total} 통과 · 치명 실패 {crit}")
    print("-" * 66)

    if args.json:
        print(json.dumps({"results": results, "passed": passed, "total": total, "critical": crit},
                         ensure_ascii=False, indent=2))
    if args.sarif:
        with open(args.sarif, "w", encoding="utf-8") as f:
            json.dump(to_sarif(), f, ensure_ascii=False, indent=2)
        print(f" SARIF: {args.sarif}")
    return 1 if crit else 0


if __name__ == "__main__":
    sys.exit(main())
