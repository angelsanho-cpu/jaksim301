-- ============================================================
-- 작심삼공일 v3.4 — 서버 기능 시나리오 SQL 테스트
--   편지 1000자 · 증인 링크 여러 개(기한·해제·5개) · 열람 기록 · 부모 복구 코드 ·
--   웹 푸시(구독 검증·5대 상한·알림 판단·중복 방지·실패 정리·함수 버전) · 하루 상태(쉼표·취소·초기화) · 파기
-- 실행 (빈 DB 에 v24 → v30 → v31 → v32 → v33 → v34 를 적용한 뒤):
--   psql -v ON_ERROR_STOP=1 -d <db> -f tests/v34/sql_scenario.sql
-- 끝까지 가면 'V34 SCENARIO PASS'.
-- ============================================================
\set QUIET on
set client_min_messages = warning;
create temp table _t (k text primary key, v text);
grant all on _t to anon;

set role anon;
-- 1) 방 만들기 (시작일 = 서울 기준 7일 전)
do $$
declare r jsonb; st text := to_char((now() at time zone 'Asia/Seoul')::date - 7, 'YYYY-MM-DD');
begin
  r := public.jaksim_create_room_v32('zv4room01', 'C_tok_v34_00000000000000000001', 'S_tok_v34_00000000000000000001', null,
         jsonb_build_array(jsonb_build_object('id', 'cfg-zv4', 'k', 'config', 't', 1,
           'v', jsonb_build_object('goal', '줄넘기 100번', 'perDay', 1000, 'passDays', 27, 'start', st,
                 'names', jsonb_build_object('challenger', '지우', 'sponsor', '엄마'), 'v23', true))));
  if not coalesce((r->>'ok')::boolean, false) then raise exception '1 create: %', r; end if;
end $$;

-- 2) 편지 : 1000자는 받고 1001자는 버린다 · 부모는 못 쓴다
do $$
declare r jsonb;
begin
  r := public.jaksim_push_v32('zv4room01', 'S_tok_v34_00000000000000000001',
         jsonb_build_array(jsonb_build_object('id', 'lt-s', 'k', 'letter', 'text', repeat('가', 300), 't', 2)));
  if coalesce((r->>'added')::int, 0) <> 0 then raise exception '2a sponsor letter accepted'; end if;
  r := public.jaksim_push_v32('zv4room01', 'C_tok_v34_00000000000000000001',
         jsonb_build_array(jsonb_build_object('id', 'lt-x', 'k', 'letter', 'text', repeat('나', 1001), 't', 3)));
  if coalesce((r->>'added')::int, 0) <> 0 then raise exception '2b 1001 letter accepted'; end if;
  r := public.jaksim_push_v32('zv4room01', 'C_tok_v34_00000000000000000001',
         jsonb_build_array(jsonb_build_object('id', 'lt-1', 'k', 'letter', 'text', repeat('다', 1000), 't', 4)));
  if coalesce((r->>'added')::int, 0) <> 1 then raise exception '2c 1000 letter rejected: %', r; end if;
end $$;

-- 3) 증인 링크 여러 개
do $$
declare r jsonb; i int; id2 bigint;
begin
  r := public.jaksim_witness_add('zv4room01', 'C_tok_v34_00000000000000000001', 'W_tok_v34_00000000000000000001', '할머니', 60);
  if coalesce((r->>'ok')::boolean, false) then raise exception '3a child could add witness'; end if;
  r := public.jaksim_witness_add('zv4room01', 'S_tok_v34_00000000000000000001', 'W_tok_v34_00000000000000000001', '할머니', 60);
  if not coalesce((r->>'ok')::boolean, false) then raise exception '3b add: %', r; end if;
  r := public.jaksim_witness_add('zv4room01', 'S_tok_v34_00000000000000000001', 'W_tok_v34_00000000000000000002', '<b>이모</b>', 60);
  id2 := (r->>'id')::bigint;
  insert into _t values ('wid2', id2::text);
  r := public.jaksim_pull('zv4room01', 'W_tok_v34_00000000000000000001');
  if not coalesce((r->>'ok')::boolean, false) or r->>'role' <> 'witness' then raise exception '3c witness pull: %', r; end if;
  -- 같은 열쇠 재사용 거절 · 아이 열쇠를 증인으로 등록 거절
  r := public.jaksim_witness_add('zv4room01', 'S_tok_v34_00000000000000000001', 'C_tok_v34_00000000000000000001', '삼촌', 60);
  if coalesce((r->>'ok')::boolean, false) then raise exception '3d child token as witness accepted'; end if;
  -- 5개 상한
  for i in 3..5 loop
    r := public.jaksim_witness_add('zv4room01', 'S_tok_v34_00000000000000000001', 'W_tok_v34_0000000000000000000' || i, '가족' || i, 60);
    if not coalesce((r->>'ok')::boolean, false) then raise exception '3e add %: %', i, r; end if;
  end loop;
  r := public.jaksim_witness_add('zv4room01', 'S_tok_v34_00000000000000000001', 'W_tok_v34_00000000000000000006', '여섯', 60);
  if r->>'err' <> 'too_many' then raise exception '3f sixth witness: %', r; end if;
  -- 목록 : 열쇠는 절대 안 나온다 · 호칭 정리
  r := public.jaksim_witness_list('zv4room01', 'S_tok_v34_00000000000000000001');
  if jsonb_array_length(r->'list') <> 5 then raise exception '3g list count: %', r; end if;
  if position('W_tok' in r::text) > 0 then raise exception '3h list leaks token'; end if;
  if not exists (select 1 from jsonb_array_elements(r->'list') e where e->>'who' = '가족' and (e->>'id')::bigint = id2) then raise exception '3i unsafe who kept: %', r; end if;
  r := public.jaksim_witness_list('zv4room01', 'W_tok_v34_00000000000000000001');
  if coalesce((r->>'ok')::boolean, false) then raise exception '3j witness can list'; end if;
end $$;

-- 4) 열람 기록
do $$
declare r jsonb;
begin
  perform public.jaksim_seen('zv4room01', 'W_tok_v34_00000000000000000001');
  perform public.jaksim_seen('zv4room01', 'W_tok_v34_00000000000000000001');
  perform public.jaksim_seen('zv4room01', 'C_tok_v34_00000000000000000001');
  r := public.jaksim_seen('zv4room01', 'X_bad_v34_00000000000000000001');
  if coalesce((r->>'ok')::boolean, false) then raise exception '4a bad token seen ok'; end if;
  r := public.jaksim_views('zv4room01', 'C_tok_v34_00000000000000000001');
  if jsonb_array_length(r->'list') <> 1 or (r->'list'->0->>'who') <> '할머니' or (r->'list'->0->>'n')::int <> 2 then
    raise exception '4b views: %', r;
  end if;
  r := public.jaksim_views('zv4room01', 'W_tok_v34_00000000000000000001');
  if coalesce((r->>'ok')::boolean, false) then raise exception '4c witness can read views'; end if;
end $$;

-- 5) 증인 해제 → 바로 못 읽음
do $$
declare r jsonb; id2 bigint := (select v from _t where k = 'wid2')::bigint;
begin
  r := public.jaksim_witness_revoke('zv4room01', 'C_tok_v34_00000000000000000001', id2);
  if coalesce((r->>'ok')::boolean, false) then raise exception '5a child revoke'; end if;
  r := public.jaksim_witness_revoke('zv4room01', 'S_tok_v34_00000000000000000001', id2);
  if not coalesce((r->>'ok')::boolean, false) then raise exception '5b revoke: %', r; end if;
  r := public.jaksim_pull('zv4room01', 'W_tok_v34_00000000000000000002');
  if coalesce((r->>'ok')::boolean, false) then raise exception '5c revoked witness still reads'; end if;
end $$;
reset role;
-- 기한 지난 증인 링크는 서버가 거절 (안심핑 #34)
update public.jaksim_witness set expires_at = now() - interval '1 minute' where token = 'W_tok_v34_00000000000000000003';
set role anon;
do $$
declare r jsonb;
begin
  r := public.jaksim_pull('zv4room01', 'W_tok_v34_00000000000000000003');
  if coalesce((r->>'ok')::boolean, false) then raise exception '5d expired witness reads'; end if;
end $$;

-- 6) 부모 복구 코드
do $$
declare r jsonb; code text := 'ABCDE12345FGHIJ67890';
begin
  r := public.jaksim_recovery_set('zv4room01', 'C_tok_v34_00000000000000000001', encode(sha256(convert_to(code, 'UTF8')), 'hex'));
  if coalesce((r->>'ok')::boolean, false) then raise exception '6a child set recovery'; end if;
  r := public.jaksim_recovery_set('zv4room01', 'S_tok_v34_00000000000000000001', encode(sha256(convert_to(code, 'UTF8')), 'hex'));
  if not coalesce((r->>'ok')::boolean, false) then raise exception '6b set: %', r; end if;
  r := public.jaksim_recover('zv4room01', 'ZZZZZ12345FGHIJ67890');
  if coalesce((r->>'ok')::boolean, false) then raise exception '6c wrong code ok'; end if;
  r := public.jaksim_recover('zv4room01', code);
  if not coalesce((r->>'ok')::boolean, false) or r->>'token' <> 'S_tok_v34_00000000000000000001' then raise exception '6d recover: %', r; end if;
  r := public.jaksim_recover('zv4room01', code);
  if coalesce((r->>'ok')::boolean, false) then raise exception '6e code reused'; end if;
end $$;

-- 7) 웹 푸시 구독
do $$
declare r jsonb; i int;
  k text := 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM';
  a text := 'tBHItJI5svbpez7KI4CCXg';
begin
  r := public.jaksim_push_subscribe('zv4room01', 'C_tok_v34_00000000000000000001', 'https://evil.example.com/x', k, a, '{}');
  if r->>'err' <> 'bad_endpoint' then raise exception '7a non-push host accepted: %', r; end if;
  r := public.jaksim_push_subscribe('zv4room01', 'C_tok_v34_00000000000000000001', 'https://fcm.googleapis.com.evil.com/x', k, a, '{}');
  if r->>'err' <> 'bad_endpoint' then raise exception '7b lookalike host accepted: %', r; end if;
  r := public.jaksim_push_subscribe('zv4room01', 'C_tok_v34_00000000000000000001', 'https://fcm.googleapis.com/fcm/send/c1', k, 'short', '{}');
  if r->>'err' <> 'bad_key' then raise exception '7c bad auth accepted: %', r; end if;
  r := public.jaksim_push_subscribe('zv4room01', 'C_tok_v34_00000000000000000001', 'https://fcm.googleapis.com/fcm/send/c1', k, a,
         '{"time":"25:99","late":true,"evil":"x"}');
  if not coalesce((r->>'ok')::boolean, false) then raise exception '7d subscribe: %', r; end if;
  -- 부모 6대 → 5대만 남음 (안심핑 #16)
  for i in 1..6 loop
    r := public.jaksim_push_subscribe('zv4room01', 'S_tok_v34_00000000000000000001', 'https://web.push.apple.com/s' || i, k, a,
           '{"time":"00:00","freq":"daily","quiet":false}');
  end loop;
  if (r->>'devices')::int <> 5 then raise exception '7e cap: %', r; end if;
  r := public.jaksim_push_subscribe('zv4room01', 'W_tok_v34_00000000000000000001', 'https://updates.push.services.mozilla.com/w1', k, a, '{}');
  if not coalesce((r->>'ok')::boolean, false) then raise exception '7f witness subscribe: %', r; end if;
  r := public.jaksim_push_info('zv4room01', 'S_tok_v34_00000000000000000001');
  if (r->>'devices')::int <> 5 or r ? 'vapid' and r->>'vapid' is not null then raise exception '7g info: %', r; end if;
  r := public.jaksim_push_info('zv4room01', 'X_bad_v34_00000000000000000001');
  if coalesce((r->>'ok')::boolean, false) then raise exception '7g2 info without key'; end if;
  -- anon 은 발송 함수를 못 부른다
  begin
    perform * from public.jaksim_push_due(now());
    raise exception '7h anon could call push_due';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- 시간 설정이 이상하면 기본값(아이 19:00)으로
do $$
begin
  if (select prefs->>'time' from public.jaksim_push_sub where endpoint like '%/c1') <> '19:00' then raise exception '7i prefs not cleaned'; end if;
  if (select prefs ? 'evil' from public.jaksim_push_sub where endpoint like '%/c1') then raise exception '7j extra pref kept'; end if;
end $$;

-- 8) 하루 상태 (app derive 와 같은 규칙)
do $$
declare
  d0 date := '2026-03-01';
  ops jsonb := jsonb_build_array(
    jsonb_build_object('id', 'c', 'k', 'config', 't', 1, 'v', jsonb_build_object('start', '2026-03-01', 'goal', 'A')),
    jsonb_build_object('id', 'k1', 'k', 'check', 'date', '2026-03-01', 't', 2),
    jsonb_build_object('id', 'k2', 'k', 'check', 'date', '2026-03-02', 't', 3),
    jsonb_build_object('id', 'u2', 'k', 'undo', 'date', '2026-03-02', 't', 4),
    jsonb_build_object('id', 'p1', 'k', 'pause_req', 'from', '2026-03-03', 'days', 2, 't', 5),
    jsonb_build_object('id', 'p1ok', 'k', 'pause_ok', 'ref', 'p1', 't', 6),
    jsonb_build_object('id', 'p1no', 'k', 'pause_no', 'ref', 'p1', 't', 7),       -- 두 번째 답은 무시
    jsonb_build_object('id', 'p2', 'k', 'pause_req', 'from', '2026-03-10', 'days', 3, 't', 8),   -- 답 없음 = 반영 안 됨
    jsonb_build_object('id', 'k5', 'k', 'check', 'date', '2026-03-05', 't', 9),
    jsonb_build_object('id', 'k6', 'k', 'skip', 'date', '2026-03-06', 't', 10),
    -- 시각 순서 : ts 가 있으면 ts — 늦게 도착했지만 먼저 일어난 취소
    jsonb_build_object('id', 'u7', 'k', 'undo', 'date', '2026-03-07', 't', 99, 'ts', 11),
    jsonb_build_object('id', 'k7', 'k', 'check', 'date', '2026-03-07', 't', 12));
  r jsonb;
begin
  r := public.jaksim__day_info(ops, '2026-03-02');
  if r->>'s' <> 'none' or r->>'y' <> 'done' or (r->>'idx')::int <> 2 then raise exception '8a %', r; end if;
  r := public.jaksim__day_info(ops, '2026-03-03');
  if r->>'s' <> 'off' then raise exception '8b pause day not off: %', r; end if;
  r := public.jaksim__day_info(ops, '2026-03-05');
  if r->>'s' <> 'done' or (r->>'idx')::int <> 3 or r->>'y' <> 'off' then raise exception '8c %', r; end if;
  r := public.jaksim__day_info(ops, '2026-03-06');
  if r->>'s' <> 'skip' then raise exception '8d %', r; end if;
  r := public.jaksim__day_info(ops, '2026-03-07');
  if r->>'s' <> 'done' or (r->>'week')::int <> 3 then raise exception '8e ts order / week: %', r; end if;
  r := public.jaksim__day_info(ops, '2026-03-10');
  if r->>'s' <> 'none' then raise exception '8f unanswered pause applied: %', r; end if;
  -- 30일 + 쉼표 2일 = 4월 1일까지, 4월 2일은 끝
  r := public.jaksim__day_info(ops, '2026-04-01');
  if (r->>'idx')::int <> 30 then raise exception '8g last day: %', r; end if;
  r := public.jaksim__day_info(ops, '2026-04-02');
  if r->>'s' <> 'off' then raise exception '8h after end: %', r; end if;
  r := public.jaksim__day_info(ops || jsonb_build_array(jsonb_build_object('id', 'rs', 'k', 'reset', 't', 200)), '2026-03-07');
  if r->>'s' <> 'none' then raise exception '8i reset: %', r; end if;
  r := public.jaksim__day_info('[{"id":"c","k":"config","t":1,"v":{"goal":"x"}}]', '2026-03-07');
  if r->>'s' <> 'off' then raise exception '8j no start: %', r; end if;
end $$;

-- 9) 알림 판단 · 중복 방지 · 실패 정리 · 함수 버전
do $$
declare
  n int; r jsonb;
  t19 timestamptz := ((now() at time zone 'Asia/Seoul')::date + time '19:30') at time zone 'Asia/Seoul';
  t23 timestamptz := ((now() at time zone 'Asia/Seoul')::date + time '23:10') at time zone 'Asia/Seoul';
  t08 timestamptz := ((now() at time zone 'Asia/Seoul')::date + time '08:00') at time zone 'Asia/Seoul';
begin
  -- 오늘 아직 인증 전 → 19:30 에 아이 1건(c1) + 부모 5건(s1, 설정 00:00)
  select count(*) into n from public.jaksim_push_due(t19) where kind = 'c1';
  if n <> 1 then raise exception '9a c1 count %', n; end if;
  select count(*) into n from public.jaksim_push_due(t19);
  if n <> 0 then raise exception '9b duplicate send %', n; end if;
  -- 23:10 → 아이 c2 한 번
  select count(*) into n from public.jaksim_push_due(t23) where kind = 'c2';
  if n <> 1 then raise exception '9c c2 count %', n; end if;
  -- 잠금 화면 숨김(아이 기본) → 약속 내용 대신 '30일 약속'
  delete from public.jaksim_push_sent;
  select count(*) into n from public.jaksim_push_due(t19) where kind = 'c1' and body like '30일 약속%' and body not like '%줄넘기%';
  if n <> 1 then raise exception '9d hide goal %', n; end if;
  -- 인증하면 더는 보내지 않는다
  delete from public.jaksim_push_sent;
  perform public.jaksim_push_v32('zv4room01', 'C_tok_v34_00000000000000000001', '[]');
  update public.jaksim_room set ops = ops || jsonb_build_array(jsonb_build_object('id', 'ck-today', 'k', 'check',
         'date', to_char((now() at time zone 'Asia/Seoul')::date, 'YYYY-MM-DD'), 't', 50, 'ts', 50))
   where id = 'zv4room01';
  select count(*) into n from public.jaksim_push_due(t19) where kind in ('c1', 's1');
  if n <> 0 then raise exception '9e sent after check %', n; end if;
  -- 아침 8시 : 아무것도 없음
  select count(*) into n from public.jaksim_push_due(t08);
  if n <> 0 then raise exception '9f morning %', n; end if;
  -- 결과 보고 : 410 은 삭제, 500 다섯 번이면 삭제, 버전 기록
  r := public.jaksim_push_report(jsonb_build_array(
         jsonb_build_object('id', (select id from public.jaksim_push_sub where endpoint like '%/s2'), 'code', 410),
         jsonb_build_object('id', (select id from public.jaksim_push_sub where endpoint like '%/c1'), 'code', 201)), 'v3.4.0');
  if exists (select 1 from public.jaksim_push_sub where endpoint like '%/s2') then raise exception '9g 410 kept'; end if;
  for n in 1..5 loop
    perform public.jaksim_push_report(jsonb_build_array(jsonb_build_object('id', (select id from public.jaksim_push_sub where endpoint like '%/s3'), 'code', 500)));
  end loop;
  if exists (select 1 from public.jaksim_push_sub where endpoint like '%/s3') then raise exception '9h failing sub kept'; end if;
  if (select v from public.jaksim_push_meta where k = 'fn_version') <> 'v3.4.0' then raise exception '9i version'; end if;
  perform public.jaksim_push_report('[]', 'v3.4.0', 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM');
  if (select v from public.jaksim_push_meta where k = 'vapid_public') is null then raise exception '9j vapid not stored'; end if;
  perform public.jaksim_push_report('[]', null, 'bad key!');
  if (select v from public.jaksim_push_meta where k = 'vapid_public') like 'bad%' then raise exception '9k bad vapid stored'; end if;
end $$;

-- 10) 증인 해제 → 그 증인 기기 구독도 사라짐 (안심핑 #35)
set role anon;
do $$
declare r jsonb; wid bigint;
begin
  r := public.jaksim_witness_list('zv4room01', 'S_tok_v34_00000000000000000001');
  select (e->>'id')::bigint into wid from jsonb_array_elements(r->'list') e where e->>'who' = '할머니';
  r := public.jaksim_witness_revoke('zv4room01', 'S_tok_v34_00000000000000000001', wid);
end $$;
reset role;
do $$
begin
  if exists (select 1 from public.jaksim_push_sub where role = 'witness') then raise exception '10 witness sub kept after revoke'; end if;
end $$;

-- 11) 파기 : 방이 지워지면 증인·열람·구독·복구 코드도 같이
update public.jaksim_room set updated_at = now() - interval '500 days' where id = 'zv4room01';
do $$
begin
  perform public.jaksim_purge(400);
  if exists (select 1 from public.jaksim_witness where room = 'zv4room01')
     or exists (select 1 from public.jaksim_view where room = 'zv4room01')
     or exists (select 1 from public.jaksim_push_sub where room = 'zv4room01') then
    raise exception '11 cascade failed';
  end if;
end $$;

delete from public.jaksim_room where id like 'zv4%';
select 'V34 SCENARIO PASS' as result;
