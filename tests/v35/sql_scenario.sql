-- ============================================================
-- 작심삼공일 v3.5 — 서버 기능 시나리오 SQL 테스트
--   증인 링크 기한 연장(권한·한도·해제된 링크) · 복구 코드 상태 확인
-- 실행 (빈 DB 에 v24 → v30 → v31 → v32 → v33 → v34 → v35 를 적용한 뒤):
--   psql -v ON_ERROR_STOP=1 -d <db> -f tests/v35/sql_scenario.sql
-- 끝까지 가면 'V35 SCENARIO PASS'.
-- ============================================================
\set QUIET on
set client_min_messages = warning;
create temp table _t5 (k text primary key, v text);
grant all on _t5 to anon;

set role anon;
-- 1) 방 만들기 ---------------------------------------------------------
do $$
declare r jsonb; st text := to_char((now() at time zone 'Asia/Seoul')::date - 7, 'YYYY-MM-DD');
begin
  r := public.jaksim_create_room_v32('zv5room01', 'C_tok_v35_00000000000000000001', 'S_tok_v35_00000000000000000001', null,
         jsonb_build_array(jsonb_build_object('id', 'cfg-zv5', 'k', 'config', 't', 1,
           'v', jsonb_build_object('goal', '줄넘기 100번', 'perDay', 1000, 'passDays', 27, 'start', st,
                 'names', jsonb_build_object('challenger', '지우', 'sponsor', '엄마'), 'v23', true))));
  if not coalesce((r->>'ok')::boolean, false) then raise exception '1 create: %', r; end if;
end $$;

-- 2) 증인 링크 하나 만들고 기한 연장 -----------------------------------
do $$
declare r jsonb; v_id bigint; v_exp bigint; v_old bigint; v_now bigint := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
begin
  r := public.jaksim_witness_add('zv5room01', 'S_tok_v35_00000000000000000001', 'W_tok_v35_00000000000000000001', '할머니', 30);
  if not coalesce((r->>'ok')::boolean, false) then raise exception '2a add: %', r; end if;
  v_id := (r->>'id')::bigint;

  -- 아이 열쇠로는 못 늘린다
  r := public.jaksim_witness_extend('zv5room01', 'C_tok_v35_00000000000000000001', v_id, 60);
  if coalesce((r->>'ok')::boolean, false) then raise exception '2b child extended link'; end if;

  select (x->>'expires')::bigint into v_old
    from jsonb_array_elements(public.jaksim_witness_list('zv5room01', 'S_tok_v35_00000000000000000001')->'list') x
   where (x->>'id')::bigint = v_id;

  -- 60일 더
  r := public.jaksim_witness_extend('zv5room01', 'S_tok_v35_00000000000000000001', v_id, 60);
  if not coalesce((r->>'ok')::boolean, false) then raise exception '2c extend: %', r; end if;
  v_exp := (r->>'expires')::bigint;
  if not (v_exp > v_old + 59::bigint * 86400000) then raise exception '2d not extended: % -> %', v_old, v_exp; end if;

  -- 400일을 넘기지 않는다
  r := public.jaksim_witness_extend('zv5room01', 'S_tok_v35_00000000000000000001', v_id, 400);
  if not coalesce((r->>'ok')::boolean, false) then raise exception '2f extend 400: %', r; end if;
  v_exp := (r->>'expires')::bigint;
  if v_exp > v_now + 401::bigint * 86400000 then raise exception '2g over 400 days: %', v_exp - v_now; end if;
  if v_exp < v_now + 399::bigint * 86400000 then raise exception '2h cap too short: %', v_exp - v_now; end if;

  -- 해제한 링크는 늘릴 수 없다
  r := public.jaksim_witness_revoke('zv5room01', 'S_tok_v35_00000000000000000001', v_id);
  if not coalesce((r->>'ok')::boolean, false) then raise exception '2i revoke: %', r; end if;
  r := public.jaksim_witness_extend('zv5room01', 'S_tok_v35_00000000000000000001', v_id, 60);
  if coalesce((r->>'ok')::boolean, false) or r->>'err' <> 'not_found' then raise exception '2j revoked extended: %', r; end if;
end $$;

-- 3) 복구 코드 상태 확인 -----------------------------------------------
do $$
declare r jsonb;
begin
  r := public.jaksim_recovery_info('zv5room01', 'S_tok_v35_00000000000000000001');
  if not coalesce((r->>'ok')::boolean, false) or coalesce((r->>'has')::boolean, true) then raise exception '3a before: %', r; end if;

  r := public.jaksim_recovery_set('zv5room01', 'S_tok_v35_00000000000000000001', repeat('a', 64));
  if not coalesce((r->>'ok')::boolean, false) then raise exception '3b set: %', r; end if;

  r := public.jaksim_recovery_info('zv5room01', 'S_tok_v35_00000000000000000001');
  if not coalesce((r->>'has')::boolean, false) then raise exception '3c has: %', r; end if;
  if (r->>'at') is null then raise exception '3d at missing: %', r; end if;
  if r ? 'h' or r ? 'hash' then raise exception '3e hash leaked: %', r; end if;

  -- 코드 해시는 돌려주지 않는다 · 아이·증인은 못 본다
  r := public.jaksim_recovery_info('zv5room01', 'C_tok_v35_00000000000000000001');
  if coalesce((r->>'ok')::boolean, false) then raise exception '3f child read recovery'; end if;
  r := public.jaksim_recovery_info('zv5room01', 'W_tok_v35_00000000000000000001');
  if coalesce((r->>'ok')::boolean, false) then raise exception '3g witness read recovery'; end if;

  -- 잘못된 방 번호
  r := public.jaksim_recovery_info('../etc', 'S_tok_v35_00000000000000000001');
  if coalesce((r->>'ok')::boolean, false) then raise exception '3h bad room accepted'; end if;
end $$;

reset role;
select 'V35 SCENARIO PASS' as result;
