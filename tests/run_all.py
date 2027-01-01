#!/usr/bin/env python3
"""작심삼공일 전체 검사 — 명령 하나로 돌리고, 하나라도 실패하면 종료 코드 1.

    python3 tests/run_all.py            # 화면 검사 + 매니페스트 + 보안(오프라인)
    python3 tests/run_all.py --quick    # 정적 검사만 빨리 (매니페스트 + 보안)
    MOBILE=1 python3 tests/run_all.py   # 모바일 실기기 재현 1회전까지 (로컬 Postgres·WebKit 필요)

- 시간대는 서울(Asia/Seoul)로 고정한다. 새벽에 실제 시계를 쓰는 검사는 tests/kst_clock.py 로 브라우저 시계를 옮긴다.
- 결과 표는 화면에 찍고, GitHub Actions 에서는 작업 요약(Summary)에도 쓴다.
- 앱 코드는 건드리지 않는다. 라이브 사이트도 건드리지 않는다(라이브는 tests/live/daily.py · live-daily 워크플로).
"""
import os
import re
import subprocess
import sys
import time

os.environ["TZ"] = "Asia/Seoul"
try:
    time.tzset()
except AttributeError:
    pass

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SUITES = [
    "v30/features", "v30/audit", "v31/features", "v32/features", "v32/audit", "v33/features",
    "v34/features", "v35/features", "v36/features", "v37/features", "v38/features", "v39/features",
    "v39b/features", "v39c/features", "v393/features", "v394/features", "v395/features", "v396/features",
    "v397/features", "v398/features", "v399/features", "v3100/features", "v3101/features", "v3102/features", "v3103/features", "v3104/features", "v3105/features", "v3106/features", "v311/features", "v3114/features", "v3115/features", "v3116/features", "v3117/features", "v3118/features", "v382/j_viral",
    "chores/features",   # 우리 집안일 맞춤도 (같은 사이트의 작은 앱)
]
STATIC = [
    ("매니페스트 v32", ["tests/v32/verify_manifest.py"]),
    ("매니페스트 v33", ["tests/v33/verify_manifest.py"]),
    ("매니페스트 v35", ["tests/v35/verify_manifest.py"]),
    ("보안 검사(오프라인)", ["tests/security_scan.py", "--offline"]),
]
COUNT = [
    re.compile(r"통과\s*(\d+)\s*·\s*실패\s*(\d+)"),
    re.compile(r"(\d+)개 중 실패\s*(\d+)"),
    re.compile(r"(\d+)/(\d+)\s*통과"),
    re.compile(r"합계\s*(\d+)/(\d+)\s*통과"),
]


def summary(out):
    """마지막에 나온 '통과 N · 실패 M' 류 한 줄을 사람이 읽을 말로."""
    for line in reversed(out.splitlines()):
        for i, rx in enumerate(COUNT):
            m = rx.search(line)
            if m:
                a, b = int(m.group(1)), int(m.group(2))
                if i == 0:
                    return "통과 %d · 실패 %d" % (a, b)
                if i == 1:
                    return "%d개 중 실패 %d" % (a, b)
                return "%d/%d 통과" % (a, b)
    m = re.search(r"항목 (\d+)개 · 고유 id", out)
    if m and "PASS" in out:
        return "항목 %s개 모두 맞음" % m.group(1)
    return ""


def run(name, cmd, timeout):
    t0 = time.time()
    try:
        p = subprocess.run([sys.executable] + cmd, cwd=REPO, capture_output=True, text=True, timeout=timeout,
                           env=dict(os.environ, PYTHONUNBUFFERED="1"))
        out, code = (p.stdout or "") + (p.stderr or ""), p.returncode
    except subprocess.TimeoutExpired as e:
        out, code = ((e.stdout or b"").decode("utf-8", "replace") if isinstance(e.stdout, bytes) else (e.stdout or "")), 124
    fails = [l.strip() for l in out.splitlines() if l.strip().startswith("✗")]
    if "Traceback (most recent call last)" in out and code == 0:
        code = 1
    ok = code == 0
    sec = time.time() - t0
    print(("  ✓ " if ok else "  ✗ ") + "%-22s %-22s %5.0f초" % (name, summary(out) or ("종료 코드 %d" % code), sec), flush=True)
    if not ok:
        for f in list(dict.fromkeys(fails))[:8]:
            print("      " + f[:200])
        if not fails:
            print("      " + "\n      ".join(out.strip().splitlines()[-6:]))
    return {"name": name, "ok": ok, "sum": summary(out), "code": code, "fails": list(dict.fromkeys(fails))[:8], "sec": sec}


def main():
    quick = "--quick" in sys.argv
    print("작심삼공일 전체 검사 · 서울 시각 %s" % time.strftime("%Y-%m-%d %H:%M"))
    rows = []
    print("[정적]")
    for name, cmd in STATIC:
        rows.append(run(name, cmd, 300))
    if not quick:
        print("[화면 검사]")
        for s in SUITES:
            rows.append(run(s, ["tests/%s.py" % s], 900))
    if os.environ.get("MOBILE") == "1":
        print("[모바일 1회전]")
        out = os.path.join(os.environ.get("MOBILE_OUT", "/tmp/jaksim-mobile"), "r")
        p = subprocess.run(["bash", "tests/mobile/round.sh", out, os.environ.get("MOBILE_RESET", "")], cwd=REPO,
                           capture_output=True, text=True, timeout=3600)
        txt = p.stdout + p.stderr
        m = re.search(r"총점 ([\d.]+) / 100", txt)
        g = re.search(r"G 실패 주입 관문 (\d+)/(\d+)", txt)
        ok = bool(m and float(m.group(1)) >= 100 and g and g.group(1) == g.group(2))
        print(("  ✓ " if ok else "  ✗ ") + "모바일 %s · 관문 %s" % (m and m.group(1), g and g.group(0)))
        rows.append({"name": "모바일 1회전", "ok": ok, "sum": (m and m.group(0)) or "", "code": 0 if ok else 1, "fails": [], "sec": 0})
    bad = [r for r in rows if not r["ok"]]
    print("\n== 전체 %d개 묶음 중 실패 %d개 (%s)" % (len(rows), len(bad), "통과 — 올려도 돼요" if not bad else "실패 — 올리지 마세요"))
    step = os.environ.get("GITHUB_STEP_SUMMARY")
    if step:
        with open(step, "a", encoding="utf-8") as f:
            f.write("## 작심삼공일 전체 검사\n\n**%s** · 묶음 %d개 중 실패 %d개\n\n| 묶음 | 결과 | 시간 |\n|---|---|---|\n"
                    % ("통과" if not bad else "실패", len(rows), len(bad)))
            for r in rows:
                f.write("| %s %s | %s | %.0f초 |\n" % ("✅" if r["ok"] else "❌", r["name"], r["sum"] or ("종료 코드 %d" % r["code"]), r["sec"]))
            for r in bad:
                f.write("\n**%s**\n\n" % r["name"] + "".join("- %s\n" % x for x in r["fails"]))
    return 1 if bad else 0


if __name__ == "__main__":
    raise SystemExit(main())
