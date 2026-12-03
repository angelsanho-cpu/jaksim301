# Supabase SQL 적용 가이드 (v2.8)

> 대상: 작심삼공일 실제 서비스 (`https://dvguhjohruxjlynysams.supabase.co`)  
> 파일: [`supabase/jaksim301_v24_secure.sql`](../supabase/jaksim301_v24_secure.sql) — v2.8 보안 규칙 포함, **이 파일 하나만 실행**  
> 소요: 1~2분 · 두 번 실행해도 안전(idempotent)

## 왜 필요한가

지금 라이브 앱은 보안 SQL이 없어 **예전 테이블(`jaksim301_rooms`) 폴백**으로 동작합니다. 이 상태에서는:

- 초대 열쇠가 맞는지 서버가 확인하지 않습니다.
- 아이 열쇠로 보상 도장·삭제를 못 하게 막는 **역할 권한**이 서버에 없습니다.
- 휴대폰 날짜를 바꿔 지난날을 채우는 **소급 인증**을 서버가 막지 못합니다.
- 방 목록이 공개 키로 보일 수 있습니다.

SQL을 실행하면 `jaksim_room` 테이블과 `jaksim_*` 함수가 생기고, 앱이 자동으로 RPC 모드로 전환됩니다.

## 실행 순서

1. Supabase 대시보드 → 프로젝트 `dvguhjohruxjlynysams` → **SQL Editor** → New query
2. [`supabase/jaksim301_v24_secure.sql`](../supabase/jaksim301_v24_secure.sql) **전체**를 붙여 넣고 Run
3. 아래 확인 쿼리를 차례로 실행

```sql
-- 1) 함수가 모두 생겼는가 (12개 이상)
select proname from pg_proc where proname like 'jaksim%' order by 1;

-- 2) 방 테이블·RLS
select relname, relrowsecurity from pg_class where relname in ('jaksim_room','jaksim301_rooms','jaksim_stat','jaksim_rate');

-- 3) 공개 키(anon)로 방 목록이 보이지 않는가 — 앱의 publishable 키로 확인
--    Supabase REST 콘솔 또는 앱에서 아래가 401/빈 배열이면 정상
--    GET /rest/v1/jaksim_room?select=id
```

4. 앱에서 새 계약을 만들고 `jaksim_pull_since`가 200으로 응답하는지 확인 (개발자 도구 Network)
5. 기존에 만든 방은 첫 열기 때 `unclaimed` → 만든 기기가 `jaksim_claim`으로 이전합니다. 안 되면 그 방은 새로 만드는 것이 가장 확실합니다.

## 실행 후 앱이 하는 일

- `Cloud.mode`가 `rpc`로 바뀌고, `jaksim_pull_since`(변경분만) → 없으면 `jaksim_pull` → 없으면 예전 표 순서로 내려갑니다.
- 서버가 역할 밖 기록을 걸러 내면(`dropped`) 앱에 빨간 띠가 뜹니다.
- 사진은 `방~p~YYYY-MM-DD` 행으로 저장되고, 하루 1장·300KB·계약 기간 ±1일만 허용됩니다.

## v2.8에서 추가된 서버 규칙

| 규칙 | 내용 |
|---|---|
| 방 번호 | `^[a-z0-9]{4,64}(~p~YYYY-MM-DD)?$` |
| 초대 열쇠 | `^[A-Za-z0-9_-]{24,64}$` |
| 통계 남용 | IP당 시간당 600회 (`jaksim_rate`) |
| 통계 이벤트 | 화이트리스트 + `export_csv`·`print_contract`·`faq_open` |
| 삭제 | `delete_room`·`delete_photos`도 방 번호 형식 확인 |
| 푸시 | 1회 50개·400KB, 사진 1장 300KB |
| 함수 | 모든 `security definer`에 `search_path = public` |

## 실패했을 때

- `function already exists` → 정상(덮어쓰기). 계속 진행.
- `permission denied` → SQL Editor가 `postgres` 역할인지 확인.
- `relation "jaksim_room" already exists` → 정상.
- 실행 뒤 앱이 `denied`로만 뜨면: 브라우저에서 그 방의 옛 초대 링크(`#k=`)로 다시 열거나, 새 계약을 만드세요. 토큰이 24자 미만인 옛 방은 서버가 거절합니다.

## 되돌리기

SQL은 함수와 테이블을 새로 만들 뿐 기존 `jaksim301_rooms` 데이터를 지우지 않습니다. 문제가 생기면:

```sql
drop function if exists public.jaksim_push(text,text,jsonb);
-- 앱은 함수가 없으면 자동으로 예전 표 폴백으로 돌아갑니다.
```

전체를 되돌리려면 `jaksim_*` 함수를 지우면 됩니다. `jaksim_room` 테이블은 남아도 앱은 함수가 없으면 쓰지 않습니다.

## 아직 외부에서 해야 하는 것

- 사진을 DB base64에서 **Supabase Storage**로 이전 + 리전 확정 후 국외 이전 고지
- `pg_cron`으로 보관 기간(종료 후 1년) 자동 삭제
- 백업 주기·장애 알림
- 카카오 알림톡/VAPID 푸시 발송 서버(선택)
