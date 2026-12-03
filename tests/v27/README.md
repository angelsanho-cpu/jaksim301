# v2.7 검증 스크립트 (실제 SQL + 앱)

로컬 PostgreSQL에 `supabase/jaksim301_rooms.sql` → `supabase/jaksim301_v24_secure.sql` 를 올리고,
앱의 Supabase 요청을 그 DB로 돌려서(anon 역할) 확인합니다. `harness.js`가 연결을 맡습니다.

| 파일 | 확인하는 것 |
|---|---|
| `stability.js` | 변경분 폴링 데이터량 · 서버 장애 중 열기 → 자동 재연결 · 오프라인 인증 → 다시 열면 자동 저장(사진 포함) · 응답 없는 요청 시간 제한 · 휴대폰 시계 3시간 차이 |
| `camera.js` | 앱 카메라 미리보기·앞뒤 전환·촬영·날짜 새김 · 사진 출처 저장 · 앨범 표시 · 부모 화면 사진 · 권한 거부 대체 경로 |
| `remind.js` | 알림 시트 · 캘린더 파일(30일·시각·열쇠 미포함) · 기기 알림 1일 1회 · 서비스 워커 요약 · 인증 시 완료 처리 |

```bash
# 준비 : PostgreSQL 소켓 /var/tmp/pgtest 포트 5499, DB 'e2e' (위 SQL 2개 실행), npm i pg
python3 -m http.server 8765          # 저장소 루트
NODE_PATH=<pg와 playwright가 있는 node_modules> node tests/v27/stability.js
node tests/v27/camera.js /tmp        # 스크린샷 저장 폴더
node tests/v27/remind.js /tmp
```
