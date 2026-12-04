-- ============================================================
-- 작심삼공일 v3.3 — 실제 이벤트 순서 시나리오 SQL 테스트 (안심핑 검토 #37)
--   계약 생성 → 서명 → 인증 → 확인 도장 → 쉼표 요청·수락 → 기록 취소 → 증인 한마디(호칭)
--   → 역할 위반 거절 → 자동 파기(새 방은 남고 오래된 방·사진은 지워짐) → anon 파기 거절
--
-- 실행 (빈 DB 에 v24 → v30 → v31 → v32 → v33 을 적용한 뒤):
--   psql -v ON_ERROR_STOP=1 -d <db> -f tests/v33/sql_scenario.sql
-- 어떤 단계든 기대와 다르면 RAISE EXCEPTION 으로 멈춘다. 끝까지 가면 'SCENARIO PASS'.
-- 실행 중 만든 방은 마지막에 지운다.
-- ============================================================
\set QUIET on
set client_min_messages = warning;

create temp table _t (k text primary key, v text);
grant all on _t to anon;

-- 1) anon 으로 방 만들기 (v3.2 생성 함수 · 증인 열쇠 포함)
set role anon;
do $$
declare r jsonb; today text := to_char((now() at time zone 'Asia/Seoul')::date, 'YYYY-MM-DD');
begin
  r := public.jaksim_create_room_v32('zsc0scenario', 'C_tok_scenario_0000000000000001', 'S_tok_scenario_0000000000000001',
         'W_tok_scenario_0000000000000001',
         jsonb_build_array(jsonb_build_object('id', 'cfg-zsc0scenario', 'k', 'config', 't', 1,
           'v', jsonb_build_object('goal', '시나리오', 'perDay', 1000, 'passDays', 27, 'start', today,
                 'names', jsonb_build_object('challenger', '아이', 'sponsor', '엄마'), 'v23', true, 'creator', 'sponsor',
                 'tiers', true, 'match', 20, 'pledge', '밤 9시 이후 휴대폰 안 보기',
                 'consent', jsonb_build_object('t', 1, 'by', 'sponsor', 'ver', 'v3.3')))));
  if not coalesce((r->>'ok')::boolean, false) then raise exception '1 create failed: %', r; end if;
  insert into _t values ('today', today);
end $$;

-- 2) 아이 서명 · 오늘 인증 → 부모 서명 · 확인 도장
do $$
declare r jsonb; d text := (select v from _t where k = 'today');
begin
  r := public.jaksim_push_v32('zsc0scenario', 'C_tok_scenario_0000000000000001', jsonb_build_array(
         jsonb_build_object('id', 'sg-c', 'k', 'sign', 'role', 'challenger', 'sig', '', 't', 2),
         jsonb_build_object('id', 'ck-1', 'k', 'check', 'date', d, 'memo', '했다', 'hasPhoto', false, 't', 3)));
  if coalesce((r->>'added')::int, 0) <> 2 then raise exception '2a child push: %', r; end if;
  r := public.jaksim_push_v32('zsc0scenario', 'S_tok_scenario_0000000000000001', jsonb_build_array(
         jsonb_build_object('id', 'sg-s', 'k', 'sign', 'role', 'sponsor', 'sig', '', 't', 4),
         jsonb_build_object('id', 'ap-1', 'k', 'approve', 'date', d, 't', 5)));
  if coalesce((r->>'added')::int, 0) <> 2 then raise exception '2b sponsor push: %', r; end if;
end $$;

-- 3) 역할 위반: 아이가 확인 도장 → 거절 · 부모가 증인 한마디 → 거절 · 인증 안 한 날 도장 → 거절
do $$
declare r jsonb; d text := (select v from _t where k = 'today');
begin
  r := public.jaksim_push_v32('zsc0scenario', 'C_tok_scenario_0000000000000001',
         jsonb_build_array(jsonb_build_object('id', 'ap-bad', 'k', 'approve', 'date', d, 't', 6)));
  if coalesce((r->>'added')::int, 0) <> 0 then raise exception '3a child approve accepted: %', r; end if;
  r := public.jaksim_push_v32('zsc0scenario', 'S_tok_scenario_0000000000000001',
         jsonb_build_array(jsonb_build_object('id', 'wn-bad', 'k', 'witness_note', 'note', '부모가 씀', 't', 7)));
  if coalesce((r->>'added')::int, 0) <> 0 then raise exception '3b sponsor witness_note accepted: %', r; end if;
  r := public.jaksim_push_v32('zsc0scenario', 'S_tok_scenario_0000000000000001',
         jsonb_build_array(jsonb_build_object('id', 'ap-nock', 'k', 'approve',
           'date', to_char((d::date - 1), 'YYYY-MM-DD'), 't', 8)));
  if coalesce((r->>'added')::int, 0) <> 0 then raise exception '3c approve on unchecked day accepted: %', r; end if;
end $$;

-- 4) 쉼표 요청(아이) → 수락(부모) → 확인 도장 취소(부모) → 기록 취소(아이)
do $$
declare r jsonb; d text := (select v from _t where k = 'today');
begin
  r := public.jaksim_push_v32('zsc0scenario', 'C_tok_scenario_0000000000000001', jsonb_build_array(
         jsonb_build_object('id', 'pz-1', 'k', 'pause_req', 'from', d, 'days', 3, 'by', 'challenger', 't', 9)));
  if coalesce((r->>'added')::int, 0) <> 1 then raise exception '4a pause_req: %', r; end if;
  r := public.jaksim_push_v32('zsc0scenario', 'S_tok_scenario_0000000000000001', jsonb_build_array(
         jsonb_build_object('id', 'pz-1-ok', 'k', 'pause_ok', 'ref', 'pz-1', 't', 10),
         jsonb_build_object('id', 'apu-1', 'k', 'approve_undo', 'date', d, 't', 11)));
  if coalesce((r->>'added')::int, 0) <> 2 then raise exception '4b pause_ok+approve_undo: %', r; end if;
  r := public.jaksim_push_v32('zsc0scenario', 'C_tok_scenario_0000000000000001', jsonb_build_array(
         jsonb_build_object('id', 'un-1', 'k', 'undo', 'date', d, 't', 12)));
  if coalesce((r->>'added')::int, 0) <> 1 then raise exception '4c undo: %', r; end if;
end $$;

-- 5) 증인 한마디 — 호칭 저장 · 이상한 호칭은 '가족' · 증인은 사진 행을 못 읽음
do $$
declare r jsonb; o jsonb; n int;
begin
  r := public.jaksim_push_v32('zsc0scenario', 'W_tok_scenario_0000000000000001', jsonb_build_array(
         jsonb_build_object('id', 'wn-1', 'k', 'witness_note', 'note', '잘했다 우리 강아지', 'who', '할머니', 't', 13),
         jsonb_build_object('id', 'wn-2', 'k', 'witness_note', 'note', '최고야', 'who', '<b>삼촌</b>', 't', 14)));
  if coalesce((r->>'added')::int, 0) <> 2 then raise exception '5a witness push: %', r; end if;
  r := public.jaksim_pull('zsc0scenario', 'W_tok_scenario_0000000000000001');
  if not coalesce((r->>'ok')::boolean, false) then raise exception '5b witness pull: %', r; end if;
  select e into o from jsonb_array_elements(r->'ops') e where e->>'id' = 'wn-1';
  if o->>'who' <> '할머니' or o->>'r' <> 'witness' then raise exception '5c who not stored: %', o; end if;
  select e into o from jsonb_array_elements(r->'ops') e where e->>'id' = 'wn-2';
  if o->>'who' <> '가족' then raise exception '5d unsafe who not replaced: %', o; end if;
  r := public.jaksim_pull('zsc0scenario~p~2026-01-01', 'W_tok_scenario_0000000000000001');
  if coalesce((r->>'ok')::boolean, false) then raise exception '5e witness read photo row: %', r; end if;
end $$;

-- 6) 부모가 받는 최종 순서 — 계약 → 서명 2 → 인증 → 도장 → 쉼표 → 도장 취소 → 기록 취소 → 증인 2
do $$
declare r jsonb; ks text;
begin
  r := public.jaksim_pull('zsc0scenario', 'S_tok_scenario_0000000000000001');
  -- 저장 순서는 묶음 처리에 따라 달라질 수 있다(v3.2 이벤트 먼저) — 앱은 시각(t) 순으로 다시 정렬하므로 t 순서로 본다
  select string_agg(e->>'k', ',' order by (e->>'t')::bigint, ord) into ks from jsonb_array_elements(r->'ops') with ordinality as x(e, ord);
  if ks <> 'config,sign,check,sign,approve,pause_req,pause_ok,approve_undo,undo,witness_note,witness_note' then
    raise exception '6 order mismatch: %', ks;
  end if;
  if (select count(*) from jsonb_array_elements(r->'ops') e where e->>'k' = 'approve_undo' and e->>'r' = 'sponsor' and (e->>'ts') is not null) <> 1 then
    raise exception '6b approve_undo missing server role/time stamp';
  end if;
end $$;

-- 7) anon 은 자동 파기를 부를 수 없다
do $$
begin
  begin
    perform public.jaksim_purge(100000);
    raise exception '7 anon could call jaksim_purge';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- 8) 자동 파기 — 오래된 방과 그 사진만 지우고 새 방은 남긴다
insert into public.jaksim_room (id, c_token, s_token, ops, updated_at)
values ('zsc0oldroom', 'C_old_scenario_00000000000000001', 'S_old_scenario_00000000000000001', '[]'::jsonb, now() - interval '500 days'),
       ('zsc0oldroom~p~2025-01-01', null, null, '"data:image/jpeg;base64,AAAA"'::jsonb, now() - interval '500 days')
on conflict (id) do update set updated_at = excluded.updated_at;
do $$
declare n int;
begin
  n := public.jaksim_purge(0);    -- 0 을 넣어도 60일 아래로는 지우지 않는다 → 500일 된 방만
  if exists (select 1 from public.jaksim_room where id like 'zsc0oldroom%') then raise exception '8a old room survived purge'; end if;
  if not exists (select 1 from public.jaksim_room where id = 'zsc0scenario') then raise exception '8b fresh room was purged'; end if;
end $$;

-- 정리
delete from public.jaksim_room where id like 'zsc0%';
select 'SCENARIO PASS' as result;
