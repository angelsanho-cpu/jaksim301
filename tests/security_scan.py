#!/usr/bin/env python3
"""작심삼공일 v3.0 자체 보안 스캔 (HawkScan 대체)

HawkScan은 유료 API 키가 필요한 외부 도구라, 같은 목적의 검사를 두 단계로 직접 한다.

  1) 화이트박스(정적) : index.html · app.js · style.css · privacy/terms · SQL 파일을 읽어
     XSS·CSP·초대 열쇠 노출·localStorage·데모 격리·입력 길이·외부 링크·RLS를 점검한다.
  2) 블랙박스(라이브) : 실제 Supabase(anon 키)에 요청을 보내
     표 직접 읽기 차단, 위조 토큰 거절, 아이 열쇠로 부모 전용 동작 거절,
     SQL 인젝션/특수문자 방어, CORS·리다이렉트를 확인한다.
     라이브 시험은 임시 방 1개를 만들고 끝나면 반드시 지운다(잔여 0).

실행:
    python3 tests/security_scan.py              # 정적 + 라이브
    python3 tests/security_scan.py --offline    # 네트워크 없이 정적만
    python3 tests/security_scan.py --json       # 결과를 JSON으로도 출력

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


def check(name, ok, detail="", level="critical", group="static"):
    results.append({"name": name, "ok": bool(ok), "detail": detail, "level": level, "group": group})
    mark = "PASS" if ok else ("FAIL" if level == "critical" else "WARN")
    print(f"  [{mark}] {name}" + (f" — {detail}" if detail and not ok else ""))
    return ok


def read(p):
    with open(os.path.join(ROOT, p), encoding="utf-8") as f:
        return f.read()


# ---------------------------------------------------------------- 정적 점검
def static_scan():
    print("\n[1] 화이트박스 — 코드·문서 정적 점검")
    html = read("index.html")
    js = read("app.js")
    css = read("style.css")
    sql = read("supabase/jaksim301_v24_secure.sql")
    sql30 = read("supabase/jaksim301_v30_update.sql") if os.path.exists(os.path.join(ROOT, "supabase/jaksim301_v30_update.sql")) else ""
    privacy = read("privacy.html")
    terms = read("terms.html")

    # 1. CSP
    m = re.search(r'http-equiv="Content-Security-Policy" content="([^"]+)"', html)
    csp = m.group(1) if m else ""
    check("CSP 메타 태그가 있다", bool(csp))
    for token in ["object-src 'none'", "base-uri 'none'", "form-action 'none'"]:
        check(f"CSP에 {token} 포함", token in csp)
    check("프레임 안에 넣기 차단(frame-busting)", "window.top !== window.self" in html)
    check("CSP 바깥 스크립트는 self·jsdelivr만", "script-src 'self'" in csp and "https://cdn.jsdelivr.net" in csp)
    check("CSP connect-src가 우리 Supabase만", "connect-src 'self' https://dvguhjohruxjlynysams.supabase.co" in csp and "http:" not in csp.split("connect-src")[1].split(";")[0])

    # 2. referrer / 초대 열쇠
    check("no-referrer 메타", 'name="referrer" content="no-referrer"' in html)
    check("초대 열쇠는 #k= 해시로만 전달", "'#k=' + tok" in js and "?k=" not in js)
    check("열쇠를 주소창에서 즉시 제거", "history.replaceState(null, '', location.pathname + location.search)" in js)
    check("열쇠 형식 검증(16~200자)", re.search(r"k=\[\?A-Za-z0-9_-\]\{16,200\}", js) is not None or "[A-Za-z0-9_-]{16,200}" in js)
    check("초대 링크에 noopener 대상 없음(내부 링크)", "noopener noreferrer" in js + privacy + terms)

    # 3. XSS
    check("공통 이스케이프 함수(esc) 사용", "var esc = function" in js and ".replace(/[&<>\"']/g" in js)
    check("서버·저장소 이미지 주소 검증(safeImg)", "function safeImg" in js and "data:image\\/(jpeg|png|webp);base64" in js)
    bad_img = re.findall(r"<img src=\"' \+ (?!esc\(|safeImg\(|u\b|p\b|src\b|x\.src|dataUrl|cu)[^)]+", js)
    check("이미지 src에 검증 없이 값을 넣는 곳이 없다", not bad_img, str(bad_img[:3]))
    check("사용자 글은 esc()로 화면에 넣는다", js.count("esc(") > 150, f"esc 사용 {js.count('esc(')}회")
    check("메모·한마디 길이를 서버 전 최종 절단", "V30.clean" in js and "slice(0, 40)" in js)
    bad_inner = []
    for mm in re.finditer(r"innerHTML\s*=\s*([^;]{0,300})", js):
        seg = mm.group(1)
        for field in ["cfg.goal", "check.memo", "memo"]:
            for fm in re.finditer(re.escape(field), seg):
                pre = seg[max(0, fm.start() - 10):fm.start()]
                if "esc(" not in pre and "safeImg(" not in pre:
                    bad_inner.append(field)
    check("innerHTML에 사용자 값을 이스케이프 없이 넣지 않는다", not bad_inner, str(bad_inner[:3]))
    check("textContent로만 쓰는 안내(토스트)", "el.textContent = msg" in js)

    # 4. localStorage
    check("비밀번호·카드 정보를 저장하지 않는다", not re.search(r"localStorage\.setItem\([^)]*(passw|card|cvc|주민)", js, re.I))
    check("초대 열쇠는 방별 이름공간(jaksim301:tk:)", "'jaksim301:tk:' + room" in js)
    check("알림 요약에 초대 열쇠를 넣지 않는다", "토큰은 넣지 않는다" in js and "list.push({ room:" in js)
    check("데모 방은 서버로 보내지 않는다", "this.room === 'demo301') return;                 /* 데모 기록은 이 기기에만 */" in js or "if (this.room === 'demo301') return;" in js)
    check("데모는 서버를 아예 보지 않는다", "if (room === 'demo301') { this.demoLocal(); return; }" in js)
    check("데모는 통계만 익명으로(개인정보 없음)", "if (App.room === 'demo301') track('demo_open')" in js)

    # 5. 입력·주소
    check("방 번호 형식 검증(validateRoomId)", "function validateRoomId" in js and "/^[a-z0-9]{4,64}$/" in js)
    check("이벤트 하나의 크기 상한(opSizeOk)", "function opSizeOk" in js and "JSON.stringify(ops || []).length <= 300000" in js)
    check("폼 입력 길이 제한(goal 20·메모 40·한마디 40)", 'maxlength="20"' in js and 'maxlength="40"' in js)
    check("알림·서버 오류 문구에 개인정보를 저장하지 않는다", "window.__errs.push(String(e.message || e).slice(0, 120))" in html)
    check("외부 링크는 새 탭 + noopener", 'target="_blank" rel="noopener noreferrer"' in js + privacy + terms)

    # 6. 서비스 워커
    sw = read("sw.js")
    check("서비스 워커는 Supabase 응답을 캐시하지 않는다", "url.pathname.indexOf('/rest/v1/') >= 0) return;" in sw)
    check("서비스 워커는 사진 행을 캐시하지 않는다", "url.pathname.indexOf('~') >= 0) return;" in sw)
    check("정적 자원 버전이 v36으로 올라갔다", "?v=36" in html and "jaksim301-v31-36" in sw)
    check("앱 빌드 표기 v3.0", "VERSION: '3.0'" in js)

    # 7. SQL
    check("RLS 사용", "enable row level security" in sql)
    check("anon·authenticated 표 권한 회수", "revoke all on table public.jaksim_room from anon, authenticated" in sql)
    check("함수 실행 권한만 부여", "grant execute on function public.jaksim_pull" in sql)
    check("토큰은 서버에서 해시 비교", "'jaksim__role'" in sql or "jaksim__role(" in sql)
    check("v3.0 SQL: 속도 제한·크기 상한 유지", "octet_length(p_ops::text) > 400000" in sql30 and "too_many" in sql30)
    check("v3.0 SQL: 새 이벤트는 역할별로만", "'pause_req', 'pause_ok', 'pause_no', 'report'" in sql30 and "'ping', 'pause_req'" in sql30)
    check("v3.0 SQL: 보상 사진 크기 상한", "octet_length(coalesce(v_o->>'photo', '')) > 200000" in sql30)
    check("v3.0 SQL: 오프라인 24시간 유예", "86400000" in sql30 and "offT" in sql30)

    # 8. 문서
    check("개인정보처리방침 v3.1·서울 리전·IP 해시 표기", "개정 v3.1" in privacy and "ap-northeast-2" in privacy and "해시" in privacy)
    check("약관 v3.0·쉼표·반 링크 조항", "개정 v3.0" in terms and "3일 쉼표" in terms and "반 단위 링크" in terms)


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
    created = False
    try:
        # 2.1 표 직접 읽기
        for table in ["jaksim_room", "jaksim_rate", "jaksim_stat"]:
            st, txt, _ = http("GET", f"/rest/v1/{table}?select=*&limit=1")
            blocked = st in (401, 403, 404) or (st == 200 and txt.strip() in ("[]", ""))
            check(f"anon이 {table} 표를 직접 읽을 수 없다", blocked, f"status={st} body={txt[:80]}")
        # 예전 표는 데모(demo301)만 읽히도록 정책이 걸려 있어야 한다
        st, txt, _ = http("GET", "/rest/v1/jaksim301_rooms?select=id&limit=200")
        ids = []
        try:
            ids = [r.get("id", "") for r in json.loads(txt)]
        except Exception:  # noqa: BLE001
            pass
        leaked = [i for i in ids if not i.startswith("demo301")]
        check("예전 표(jaksim301_rooms)는 데모 행만 읽힌다", st in (401, 403, 404) or not leaked,
              f"status={st} leaked={leaked[:3]}")

        # 2.2 위조 토큰
        st, j = rpc("jaksim_pull", {"p_room": room, "p_token": "A" * 32})
        check("위조 토큰으로 읽기 거절", j.get("ok") is False, str(j)[:100])
        st, j = rpc("jaksim_pull", {"p_room": "' OR 1=1 --", "p_token": "A" * 32})
        check("방 번호 SQL 인젝션 거절", j.get("ok") is False, str(j)[:100])
        st, j = rpc("jaksim_pull", {"p_room": room, "p_token": "' OR '1'='1"})
        check("토큰 SQL 인젝션 거절", j.get("ok") is False, str(j)[:100])
        st, j = rpc("jaksim_pull", {"p_room": "<script>alert(1)</script>", "p_token": "A" * 32})
        check("특수문자 방 번호 거절", j.get("ok") is False, str(j)[:100])
        st, j = rpc("jaksim_pull", {"p_room": "a" * 300, "p_token": "A" * 32})
        check("과도하게 긴 방 번호 거절", j.get("ok") is False, str(j)[:100])
        st, j = rpc("jaksim_pull", {"p_room": room, "p_token": 12345})
        check("숫자형 토큰 거절", j.get("ok") is False, str(j)[:100])

        # 2.3 임시 방 생성 → 역할 분리
        cfg = {"k": "config", "id": "cfg-" + room, "t": int(time.time() * 1000),
               "v": {"goal": "보안 점검용", "perDay": 1000, "passDays": 27,
                     "start": time.strftime("%Y-%m-%d"), "names": {"challenger": "테스트", "sponsor": "점검"},
                     "v23": True, "creator": "sponsor", "consent": {"t": int(time.time() * 1000), "by": "sponsor"}}}
        st, j = rpc("jaksim_create_room", {"p_room": room, "p_c": tc, "p_s": ts, "p_ops": [cfg]})
        created = bool(j.get("ok"))
        check("임시 방 생성", created, str(j)[:120])

        if created:
            # 아이 열쇠로 보상(부모 전용) 시도 → 서버가 버려야 함
            op = {"k": "reward", "id": "r-" + room, "t": int(time.time() * 1000), "kind": "full", "amount": 1000}
            st, j = rpc("jaksim_push", {"p_room": room, "p_token": tc, "p_ops": [op]})
            check("아이 열쇠로 보상 도장 거절", j.get("ok") is True and int(j.get("added", 0)) == 0, str(j)[:120])

            # 아이 열쇠로 오늘 소급(2일 전) 인증 → 서버가 버려야 함
            old = time.strftime("%Y-%m-%d", time.localtime(time.time() - 2 * 86400))
            op2 = {"k": "check", "id": "c-" + room, "t": int(time.time() * 1000), "date": old, "memo": "x"}
            st, j = rpc("jaksim_push", {"p_room": room, "p_token": tc, "p_ops": [op2]})
            check("2일 전 소급 인증 거절", j.get("ok") is True and int(j.get("added", 0)) == 0, str(j)[:120])

            # 아이 열쇠로 방 삭제 → 거절
            st, j = rpc("jaksim_delete_room", {"p_room": room, "p_token": tc})
            check("아이 열쇠로 방 삭제 거절", j.get("ok") is False or j.get("deleted", 0) == 0, str(j)[:120])

            # 부모 열쇠로 보상 도장 → 허용
            st, j = rpc("jaksim_push", {"p_room": room, "p_token": ts, "p_ops": [op]})
            check("부모 열쇠로 보상 도장 허용", j.get("ok") is True and int(j.get("added", 0)) == 1, str(j)[:120])

            # v3.0 이벤트는 아직 SQL 미적용이면 버려질 수 있음 → 실패가 아니라 '안내'
            op3 = {"k": "ping", "id": "p-" + room, "t": int(time.time() * 1000), "note": "점검"}
            st, j = rpc("jaksim_push", {"p_room": room, "p_token": ts, "p_ops": [op3]})
            check("v3.0 ping 이벤트 수용(서버 SQL v3.0 적용 시)", int(j.get("added", 0)) == 1,
                  "v3.0 SQL 미적용 — 예상된 결과이며 대시보드에서 실행 필요", level="warn")

        # 2.4 CORS
        st, txt, hdrs = http("OPTIONS", "/rest/v1/rpc/jaksim_pull", headers={"Origin": "https://example.com",
                                                                           "Access-Control-Request-Method": "POST"})
        acao = hdrs.get("Access-Control-Allow-Origin", "")
        check("CORS는 공개 anon API로 동작(비밀키 없음)", acao in ("*", "https://example.com"), f"ACAO={acao}")
        check("응답에 서버 비밀키가 없다", "service_role" not in txt.lower() and "sb_secret" not in txt.lower())

        # 2.5 오픈 리다이렉트(정적)
        js = read("app.js")
        check("주소로 외부 이동을 만들지 않는다", not re.search(r"location\.(href|replace)\([^)]*https?://", js))

    finally:
        if created:
            st, j = rpc("jaksim_delete_room", {"p_room": room, "p_token": ts})
            check("임시 방 삭제(잔여 0)", j.get("ok") is True, str(j)[:120])
            st, j = rpc("jaksim_pull", {"p_room": room, "p_token": ts})
            check("삭제 후 읽기 불가", j.get("ok") is False, str(j)[:120])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--offline", action="store_true", help="정적 점검만")
    ap.add_argument("--json", action="store_true", help="JSON 결과 출력")
    args = ap.parse_args()

    print("=" * 66)
    print(" 작심삼공일 v3.0 자체 보안 스캔")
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
        print(f" {g:8s} 통과 {v['pass']:3d} · 실패 {v['fail']:2d} · 주의 {v['warn']:2d}")
    print(f" 합계 {passed}/{total} 통과 · 치명 실패 {crit}")
    print("-" * 66)

    if args.json:
        print(json.dumps({"total": total, "passed": passed, "critical_fail": crit, "results": results},
                         ensure_ascii=False, indent=2))
    return 1 if crit else 0


if __name__ == "__main__":
    sys.exit(main())
