# 작심삼공일 v3.11 — 보호자 로그인 · 방 소유자(owner) 계정 연결·복구

- 기준: `origin/main` = `7c7e752` (v3.10.6) → 브랜치 `v3.11-login`
- 라이브: https://angelsanho-cpu.github.io/jaksim301/ · 2027-01-03 신년 오픈 전, 기존 링크·계약은 그대로 동작

## 1. 무엇을 바꿨나

| 영역 | 내용 | 파일 |
|---|---|---|
| DB (가산) | `jaksim_room_members` · `jaksim__member_role` · `jaksim__role` 확장(토큰 우선 → 로그인 멤버십) · `jaksim_create_room_owned` · `jaksim_claim_room` · `jaksim_my_rooms` · `jaksim_leave_room` · 소유자 한정 `jaksim_room` SELECT RLS | `supabase/jaksim301_v311_auth.sql` |
| 회원탈퇴 | `POST /functions/v1/jaksim-account-delete` — 사용자 JWT 검증 → 계약(사진 행 포함) 삭제 또는 연결만 해제 → 카카오 unlink(`KAKAO_ADMIN_KEY`) → `auth.users` 삭제 | `supabase/functions/jaksim-account-delete/index.ts` |
| 로그인 콜백 | `auth/callback.html` + `auth/callback.js` — PKCE `?code=` 교환, `/jaksim301/` 안 주소로만 복귀, 오류 안내·카톡 인앱 브라우저로 열기 | `auth/` |
| 앱 | `Auth` 모듈(세션 `jaksim301:auth`·자동 갱신·401 refresh 재시도·이메일 가입/로그인·로그아웃) · 로그인 시트(동의 체크 분리 · 카카오 기본 · 이메일 보조 · 인앱 안내) · 첫 화면 로그인 칸 · 홈 「진행 중인 약속」의 내 계약 목록 · 방 화면 「내 계정에 연결」 배너 · 내 계정 시트(연결/해제·로그아웃·회원탈퇴 2단 확인) · 새 계약서 상단 로그인 안내 · 로그인 전 초안은 기기에만 저장 후 「로그인하고 서버에 올리기」 | `app.js`, `style.css` |
| 요청 헤더 | 로그인 시 `Authorization: Bearer <사용자 JWT>`, 아니면 공개키. `jaksim_create_room_owned` 실패 시 익명 생성으로 **폴백 없음** | `app.js` |
| 캐시·SW | `/auth/` 캐시 우회 · `?v=75` · `jaksim301-v3110-75` · `sw.js?v=75` · `VERSION: '3.11.0'` | `index.html`, `sw.js`, `app.js` |
| 약관 | 계정 정보(로그인 수단·카카오 회원번호/이메일·닉네임·프로필 사진·가입·로그인 시각·계약 소유·연결 정보) · 수탁자 Supabase Auth·Kakao Corp. · 회원탈퇴 시 즉시 파기(계약 데이터 선택) · 만 14세 미만 계정 불가 · 초대 링크 사용자는 가입 없음 | `privacy.html`, `terms.html` |
| 검사 | 새 묶음 `tests/v311/features.py`(89항목) · 보안 스캔 v3.11 점검 14개 추가 · v3100/v36/manifest 기대값 갱신 | `tests/` |

## 2. 서버 규칙 요약 (SQL)

- `jaksim__role(p_base, p_token)` — **시그니처·반환 그대로**.
  1. `p_token` 이 24~64자이고 `c_token`·`s_token`·`w_token`·유효한 증인 링크 표와 같으면 그 역할(현행과 완전히 동일)
  2. 아니면 `auth.uid()` 가 그 방의 활성 멤버(`jaksim_room_members.status='active'`)면 `stored_role`(challenger|sponsor)
  3. 둘 다 없으면 `null`
- anon 요청은 `auth.uid()` 가 NULL → 멤버십 분기를 타지 않아 **현행과 같다**.
- 기존 RPC(`jaksim_pull`, `jaksim_pull_since`, `jaksim_push`, `jaksim_push_v32`, `jaksim_seen`, `jaksim_views`, `jaksim_recovery_*`, `jaksim_witness_*`, `jaksim_push_*`, `jaksim_delete_room/photos/photo`, `jaksim_set_witness`)는 본문 수정 없음.
  - 이 RPC 들은 `p_token is null` 이면 거절하므로 앱은 로그인만 한 기기에서도 소유자 열쇠(`my_rooms` 로 받은 열쇠)를 채택해 보낸다. 빈 문자열 토큰도 멤버십으로 판정된다.
- RLS: `jaksim_room` 에 `grant select to authenticated` + `jaksim_room_owner_read`(소유자만, `split_part(id,'~',1)` 로 기준 방 멤버십 확인 — 사진 행 포함). 쓰기 정책 없음 · `force row level security` 금지 · anon 은 grant 없음 그대로 차단.
- `jaksim_create_room_owned(p_room, p_c, p_s, p_w, p_own, p_ops)` — v3.2 생성과 같은 속도 제한(IP 시간당 60 · 전체 600) + `p_own ∈ {challenger, sponsor}` + 방 삽입 → 멤버 삽입(실패 시 예외 → 함수 전체 롤백).
- `jaksim_claim_room(p_room, p_token)` — `c_token` 또는 `s_token` 일치만 허용(증인 토큰 불가) → 그 역할을 `stored_role` 로 저장. 다른 사람이 활성 소유면 `already_owned`. 한 방에 활성 소유자 1명(부분 유니크 인덱스).
- `jaksim_my_rooms()` — 계약 요약(goal·names·start·perDay·passDays·theme·round·updated_at)과 소유자 열쇠 c/s/w. 소유자는 RLS 로 이미 자기 방 행을 읽을 수 있어 새로 노출되는 범위는 없다.
- 파일 맨 위 주석에 [백업] · 실행 직후 스모크 · [되돌리기] SQL.

## 3. 배포 순서 (운영 DB·대시보드 작업은 하지 않음)

1. **백업** — `jaksim301_v311_auth.sql` 맨 위 [백업] SQL 1회
2. **SQL** — `supabase/jaksim301_v311_auth.sql` 전체 실행 (`notify pgrst, 'reload schema'` 포함) → 스모크 ①~⑧
3. **Edge Function** — `supabase functions deploy jaksim-account-delete --no-verify-jwt --project-ref dvguhjohruxjlynysams` + 시크릿 `KAKAO_ADMIN_KEY`(카카오 개발자 콘솔 > 앱 설정 > 일반 > 앱 키 > Admin 키)
4. **main 머지·배포** — 브랜치 `v3.11-login` → main (테스트 통과 확인 후)
5. **라이브 확인** — 첫 화면 로그인 칸 → 카카오 로그인 → 콜백 → 새 계약 → 「내 계정에 연결」 → 다른 기기 로그인으로 열기 → 회원탈퇴(두 갈래)

## 4. 검사

- `python3 tests/v311/features.py` — 89 통과 · 0 실패 (로그인 전 화면·시트·카톡 인앱 / 로그인 헤더·401 갱신 / create_room_owned·폴백 없음 / my_rooms 채택 / claim·already_owned / 내 계정·로그아웃·회원탈퇴 / callback PKCE·복귀 제한·오류 / 비로그인 회귀)
- `python3 tests/run_all.py` — 기존 묶음 30개 + v311 전부 통과 (static: 매니페스트 v32·v33·v35 + 보안 검사 120/120)
- 변경에 맞춰 갱신한 기대값: `tests/v3100`(README 제목 `v3.`), `tests/v36`(처리방침 개정 정규식 `v3.(6-9|1d)`), `tests/v32·v33·v35` 매니페스트의 개정·코드 probe(로그인 세션 예외·폴백 없음 반영)

## 5. 미확인 · 한계

- **운영 DB 미적용**: SQL·Edge Function 은 파일로만 준비(지시대로 대시보드·SQL 실행·배포 안 함). 실제 카카오 OAuth 왕복(카카오 콘솔 설정·Supabase Auth Redirect URL)은 라이브에서 확인해야 한다.
- **Edge Function 실행 미검증**: Deno 런타임이 없어 코드 리뷰·정적 점검만 함(테스트는 앱 → 함수 호출 본문·헤더까지 모의 확인).
- **로그인 전 `?new=1` 초안**: 기존 오프라인 회귀 검사(30여 묶음)가 `?new=1` 폼으로 로컬 계약을 만들기 때문에, 로그인 전에는 폼을 열어 두고 **서버에는 올리지 않는다**(이 기기에만 저장 + 「로그인하고 서버에 올리기」). 서버 등록(방 생성)은 로그인한 사람의 `jaksim_create_room_owned` 로만 하며 익명 생성으로 폴백하지 않는다. 첫 화면에서 새 계약으로 들어오는 길은 로그인 안내를 먼저 보여 준다.
- **연결(claim)의 권한 범위**: 계약의 도전자·응원자 토큰 중 어느 것을 가져 와도 연결할 수 있고 그 역할이 `stored_role` 로 저장된다(지시대로). 소유자는 RLS 로 자기 방 행(초대 열쇠 포함)을 읽을 수 있으므로, 도전자 링크로 연결한 사람도 응원자 열쇠를 볼 수 있다(기존에 계약을 만든 기기가 두 열쇠를 함께 갖던 것과 같은 범위). 응원자 전용 동작은 `stored_role` 로 계속 제한된다.
- 비밀번호 재설정(메일)·매직링크는 커스텀 SMTP 가 없어 이번 범위에서 제외(로그인 시트에 안내).
