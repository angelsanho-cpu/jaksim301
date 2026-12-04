#!/usr/bin/env python3
"""v3.3 구현 목록(200+)과 실제 코드·SQL·테스트 1:1 대조.

    python3 tests/v33/verify_manifest.py
"""
import json
import os
import sys

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
MAN = os.path.join(REPO, "tests", "v33", "manifest.json")


def main():
    with open(MAN, encoding="utf-8") as f:
        data = json.load(f)
    items = data["items"]
    ids = [x["id"] for x in items]
    ok = True
    if len(items) < 200:
        print(f"FAIL 항목이 {len(items)}개 — 200개 이상이어야 한다")
        ok = False
    if len(set(ids)) != len(ids):
        dup = sorted({i for i in ids if ids.count(i) > 1})
        print("FAIL 중복 id:", dup)
        ok = False
    missing = []
    for it in items:
        fp = os.path.join(REPO, it["file"])
        if not os.path.exists(fp):
            missing.append((it["id"], it["file"], "파일 없음"))
            continue
        src = open(fp, encoding="utf-8").read()
        if it["probe"] not in src:
            missing.append((it["id"], it["file"], it["probe"][:60]))
    if missing:
        ok = False
        print(f"FAIL {len(missing)}개 항목이 코드와 맞지 않음")
        for m in missing:
            print("  ✗", m[0], m[1], "—", m[2])
    areas = {}
    for it in items:
        areas[it["area"]] = areas.get(it["area"], 0) + 1
    print(f"항목 {len(items)}개 · 고유 id {len(set(ids))}개 · 영역 {len(areas)}개")
    print(" · ".join(f"{k} {v}" for k, v in sorted(areas.items())))
    if ok:
        print("PASS 모든 항목이 실제 파일과 1:1로 맞는다")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
