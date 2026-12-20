"""버전 번호 짝 검사 (여러 버전 검사가 같이 씀)

정확한 숫자를 박아 두면 다음 버전에서 옛 검사가 전부 깨진다. 대신
  · 지금 VERSION 이 그 검사를 만든 버전 이상이고
  · index.html 의 app.js?v= 2곳 · style.css?v= 가 같은 번호 N (그 검사 때 번호 이상)
  · sw.js CACHE = 'jaksim301-v<VERSION 숫자만>-N' · 프리캐시 ?v=N · 머리 주석 v<VERSION>
  · app.js 의 sw.js?v= 등록 번호가 그 검사 때 번호 이상
  · README 제목이 지금 VERSION
인지만 본다.
"""
import os
import re

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _read(name):
    return open(os.path.join(REPO, name), encoding="utf-8").read()


def _t(v):
    return tuple(int(x) for x in v.split("."))


def version_checks(check, since, min_v, min_sw):
    js, idx, sw, rdm = _read("app.js"), _read("index.html"), _read("sw.js"), _read("README.md")
    m = re.search(r"VERSION: '(\d+\.\d+\.\d+)',", js)
    cur = m.group(1) if m else "0.0.0"
    check("VERSION %s 이상 (지금 %s)" % (since, cur), _t(cur) >= _t(since))
    app_v = re.findall(r"app\.js\?v=(\d+)", idx)
    css_v = re.findall(r"style\.css\?v=(\d+)", idx)
    n = app_v[0] if app_v else "0"
    check("index ?v= 짝 (app 2곳 · css 같은 번호 · %d 이상)" % min_v,
          len(app_v) == 2 and len(set(app_v)) == 1 and css_v == [n] and int(n) >= min_v, (app_v, css_v))
    cache = "jaksim301-v%s-%s" % (cur.replace(".", ""), n)
    check("sw CACHE %s · 프리캐시 ?v=%s · 머리 주석 v%s" % (cache, n, cur),
          ("var CACHE = '%s'" % cache) in sw and ("'./app.js?v=%s'" % n) in sw and ("'./style.css?v=%s'" % n) in sw
          and sw.startswith("/* 작심삼공일 v%s" % cur))
    r = re.search(r"serviceWorker\.register\('sw\.js\?v=(\d+)'\)", js)
    check("sw.js?v= 등록 %d 이상" % min_sw, bool(r) and int(r.group(1)) >= min_sw, r and r.group(1))
    check("README 제목 v%s" % cur, rdm.startswith("# 작심삼공일 (jaksim301) — v%s" % cur))
    return cur, n
