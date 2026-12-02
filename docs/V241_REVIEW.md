# v2.4 검토 → v2.4.1 수정

> v2.4 커밋 `427517d`를 받아 검토했습니다. v2.4 리포트에 "SQL은 실제 실행 못 함(파싱만)"이라고 적혀 있어서, 이번에는 **로컬 PostgreSQL 16에 실제로 실행**하고 앱을 그 DB에 연결해 끝까지 돌려 봤습니다.

## 1. v2.4에서 좋았던 점 (그대로 유지)

- 계약 종료 후 소급 차단을 **앱과 서버 둘 다**에서 막은 것
- 부모 기기에서 아이 링크를 열어도 `own`을 덮지 않고 미리보기로 처리한 것
- 아이 서명·받았어요·하트·부분 보상을 **역할별 이벤트**로 설계하고 서버가 `role`을 덮어쓰게 한 것 (아이가 `role:"sponsor"`로 서명을 위조해도 `challenger`로 저장됨을 확인)
- 되찾기(`jaksim_claim`)에 만든 기기만 아는 `createdAt` 확인 + IP 제한
- 운영용 `jaksim_prune`을 anon이 못 부르게 막은 것 (확인: `permission denied`)
- 데모 방 서버 요청 0, 저장 실패 띠, IndexedDB 사진 저장

## 2. 찾은 문제와 수정

| 심각도 | 문제 | 재현 | 수정 |
|---|---|---|---|
| 🔴 치명 | SQL 정규식이 `'\\d'`(백슬래시 2개). Supabase 기본값(`standard_conforming_strings = on`)에서는 '숫자'가 아니라 '백슬래시 문자'를 찾음 | v2.4 SQL 적용 후 계약 기간 안 인증 → `{"added":0,"dropped":1}`, 사진 저장 → `bad_room`, 하루 사진 삭제 → `denied` | 4줄 모두 `'\d'`로. 수정 후 인증 `added:1`, 기간 밖 `dropped`, 사진 저장·삭제 정상 |
| 🟠 | 서버가 일부 기록을 걸러 내도(`ok:true, dropped>0`) 앱은 성공 처리 → 아이 화면엔 인증, 부모 화면엔 없음 | 위 치명 버그가 화면에 전혀 드러나지 않았던 이유 | `Cloud.lastDropped` 집계 → 빨간 띠 "서버가 기록 일부를 받지 않았어요" + 닫기 |
| 🟠 | 익명 통계를 첫 RPC 성공 뒤에만 기록 → 홈·데모·새 계약서 화면은 RPC가 없어 **퍼널 첫 단계(home_view·demo_open·create_start·invite_open)가 0** | 종단 테스트 통계: `check, consent, room_create`만 남음 | 함수가 없다고 확인된 세션만 멈춤(`sessionStorage`). 수정 후 7개 이벤트 모두 기록 |
| 🟡 | 데모 방에 `?theme=receipt`로 들어가도 방 설정(photo)으로 바뀜 → 홈에서 영수증을 골라도 데모는 포토 | 영수증 데모 캡처가 딥블랙 | 데모 방은 주소의 테마를 따름 |
| 🟡 | `received` 이벤트는 SQL 통계 목록에 있는데 앱이 `track('received')`를 안 부름 | 코드 검색 | 추가 |
| ℹ️ | `robots.txt`가 `/jaksim301/robots.txt`에 있음 — 검색엔진은 도메인 루트(`angelsanho-cpu.github.io/robots.txt`)만 읽어서 효과 없음 | GitHub Pages 프로젝트 사이트 구조 | 방 화면은 이미 JS `noindex`로 막혀 있어 실제 피해 없음. 루트 저장소(`angelsanho-cpu.github.io`)를 만들 때 옮기면 됨 |

## 3. 검증

| 검증 | 결과 |
|---|---|
| v2.4.1 SQL을 빈 DB · 예전 표가 있는 DB에 실행 | 오류 없음 |
| 서버 이벤트 직접 시험 (anon 권한) | 기간 안 인증 저장 · 기간 밖 거절 · 사진 저장/기간 밖 사진 거절/하루 삭제 · 아이의 하트 거절 · 부모 하트 저장 · 위조 서명 역할 덮어쓰기 · 받았어요 금액 정리 · prune 권한 없음 |
| `tests/e2e-local-db.js` (실제 SQL + 앱, 부모·아이 두 기기) | **26/26 통과** — v2.4 규칙에 맞춰 테스트 2곳 갱신(기간 안 날짜, 되찾기 createdAt) + "createdAt 없이 되찾기 거절" 추가 |
| `tests/ui-smoke.js` (10화면) | 10/10 · 스크립트 오류 0 · 11px 미만 0 · 나눔고딕코딩 0 · 데모 서버 쓰기 0 |

## 4. 여전히 남은 것 (v2.4 리포트와 같음)

1. **SQL 실행** — 이제 `supabase/jaksim301_v24_secure.sql`(v2.4.1 수정본)을 실행하면 됩니다. **수정 전 파일을 따로 보관하고 있다면 그 파일은 실행하지 마세요.**
2. 웹 푸시 · 사진 Storage 이전 · 계약 조건 정정(amend) · 가격 · Supabase 리전 확인 후 국외 이전 고지
