#!/bin/bash
# 출시 전 모바일 1회전: DB 초기화 → 서버 → Chromium 12기기(85점) + WebKit(15점) + 심화(20점) → 100점 환산
# v3.7.4 : 실패 주입 관문(G, fault.js) — 점수와 별도로 전부 통과해야 출시 가능
# 사용: tests/mobile/round.sh <결과폴더> <DB초기화 스크립트>
OUT=${1:-/tmp/mob/r}; RESET=${2:-}
cd "$(dirname "$0")/../.."
export LANG=C.UTF-8 LC_ALL=C.UTF-8 DISPLAY=${DISPLAY:-:99}
[ -n "$RESET" ] && $RESET mob >/dev/null 2>&1
pgrep -f "Xvfb :99" >/dev/null || { rm -f /tmp/.X99-lock /tmp/.X11-unix/X99; (Xvfb :99 -screen 0 1280x1000x24 >/dev/null 2>&1 &); sleep 1; }  # 컨테이너 재시작 뒤 남은 잠금 파일 정리
pkill -f "tests/mobile/server.js"; pkill -f WebKitWebDriver; pkill -f "MiniBrowser --automation"; sleep 0.5
(node tests/mobile/server.js 8770 mob > "$OUT.server.log" 2>&1 &) ; sleep 1
mkdir -p "$OUT"
timeout 900 node tests/mobile/run.js "$OUT" > "$OUT/chromium.log" 2>&1
timeout 300 node tests/mobile/webkit.js "$OUT" > "$OUT/webkit.log" 2>&1
timeout 600 node tests/mobile/deep.js "$OUT" > "$OUT/deep.log" 2>&1
timeout 400 node tests/mobile/fault.js "$OUT" 8770 mob > "$OUT/fault.log" 2>&1
node -e '
const fs=require("fs"),o=process.argv[1];const ld=(f,c,m)=>fs.existsSync(o+"/"+f)?JSON.parse(fs.readFileSync(o+"/"+f)):{score:0,max:m,lines:[c+" 실행 실패"],fails:[{c,n:f+" 실행 실패"}]};
const a=ld("chromium.json","M~T",85),b=ld("webkit.json","W",15),c=ld("deep.json","D",20);
/* 85 + 15 + 20 = 120점 → 100점으로 환산 */
const t=Math.round((a.score+b.score+c.score)/120*1000)/10; console.log("총점 "+t+" / 100  (원점수 "+Math.round((a.score+b.score+c.score)*10)/10+" / 120)"); console.log("  "+a.lines.concat(b.lines,c.lines).join("\n  "));
const g=fs.existsSync(o+"/fault.json")?JSON.parse(fs.readFileSync(o+"/fault.json")):{pass:0,total:16,fails:[{c:"G",n:"fault.js 실행 실패"}]}; console.log("  G 실패 주입 관문 "+g.pass+"/"+g.total+(g.fails.length?" ✗":" ✓"));
const f=a.fails.concat(b.fails,c.fails,g.fails); console.log("실패 "+f.length+"건"); f.forEach(x=>console.log("  ✗ ["+x.c+"] "+x.n+(x.d?" — "+x.d:"")));
fs.writeFileSync(o+"/total.json",JSON.stringify({total:t,gate:g.pass+"/"+g.total,raw:a.score+b.score+c.score,lines:a.lines.concat(b.lines,c.lines),fails:f,all:(a.all||[]).concat(b.all||[],c.all||[])},null,1));' "$OUT"
