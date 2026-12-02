-- ⚠️ v2.3부터는 jaksim301_v23_secure.sql 을 실행하세요. (이 파일은 기록용으로 남겨 둡니다)
--    v2.3 SQL은 이 파일의 내용을 모두 포함하고, 역할 권한·속도 제한·예전 방 이전을 더했습니다.
-- ============================================================
-- 작심삼공일 v2.2 — 초대 토큰 + RLS (공개 조회 차단)
-- ------------------------------------------------------------
-- · 지금까지(프로토타입 v1~v2.1)는 public.jaksim301_rooms 에
--   `using (true)` 공개 정책이 있어서, 방 번호만 알면 누구나 읽고 쓸 수 있었습니다.
-- · v2.2는 방마다 초대 토큰 2개(도전자 c / 응원자 s)를 두고,
--   표에는 직접 접근하지 못하게 막은 뒤 security definer 함수(RPC)로만
--   토큰을 확인하고 읽고 씁니다.
-- · 앱은 이 SQL을 실행하기 전에도 예전 REST 경로로 그대로 동작하고,
--   실행한 뒤에는 자동으로 RPC 경로를 씁니다. (앱 안에서 자동 전환)
-- · 실행 위치: Supabase 대시보드 → SQL Editor → 전체 붙여넣고 Run
--   프로젝트: gamsung-portal (앱의 SUPA.url 과 같은 프로젝트)
-- · 이 파일은 portal_*, ansim_ping_rooms 등 다른 표는 건드리지 않습니다.
-- ============================================================

-- ------------------------------------------------------------
-- 1. 표 : 방 1개 = 행 1개 (사진은 '<방>~p~<날짜>' 행)
-- ------------------------------------------------------------
create table if not exists public.jaksim_room (
  id         text primary key,                 -- 방 번호 / 사진 행 번호(방~p~날짜)
  c_token    text not null,                    -- 도전자(아이) 초대 토큰
  s_token    text not null,                    -- 응원자(부모) 초대 토큰
  ops        jsonb not null default '[]'::jsonb, -- 이벤트 배열
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.jaksim_room is
  '작심삼공일 계약 방 (토큰 2개, RPC로만 접근. 앱: app.js 의 Cloud)';

-- RLS 켜고, 정책은 하나도 만들지 않는다 → anon/authenticated 직접 SELECT/INSERT/UPDATE/DELETE 불가
alter table public.jaksim_room enable row level security;
drop policy if exists jaksim_room_public on public.jaksim_room;
drop policy if exists jaksim_room_read   on public.jaksim_room;
drop policy if exists jaksim_room_write  on public.jaksim_room;

revoke all on table public.jaksim_room from anon, authenticated;

-- ------------------------------------------------------------
-- 2. 읽기 : 토큰이 맞을 때만 ops 반환
--    · 사진 행(방~p~날짜)도 같은 방 토큰으로 읽는다
-- ------------------------------------------------------------
create or replace function public.jaksim_pull(p_room text, p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_base text;
  v_c    text;
  v_s    text;
  v_ops  jsonb;
begin
  if p_room is null or p_token is null
     or length(p_room) < 4 or length(p_room) > 64 then
    return jsonb_build_object('ok', false, 'err', 'bad');
  end if;

  v_base := split_part(p_room, '~', 1);
  select c_token, s_token into v_c, v_s from public.jaksim_room where id = v_base;

  if v_c is null then
    return jsonb_build_object('ok', false, 'err', 'missing');
  end if;
  if p_token <> v_c and p_token <> v_s then
    return jsonb_build_object('ok', false, 'err', 'token');
  end if;

  if p_room = v_base then
    select ops into v_ops from public.jaksim_room where id = v_base;
  else
    select ops into v_ops from public.jaksim_room where id = p_room;
  end if;

  return jsonb_build_object('ok', true, 'ops', coalesce(v_ops, '[]'::jsonb));
end;
$$;

-- ------------------------------------------------------------
-- 3. 쓰기 : 토큰 확인 + 크기/건수 제한, 같은 id는 한 번만
--    · 일반 방 : ops(이벤트) 배열에 덧붙임, 방당 400건·1.2MB 상한
--    · 사진 행 : 사진 1장(≤ 300KB), 덮어쓰기
-- ------------------------------------------------------------
create or replace function public.jaksim_push(p_room text, p_token text, p_ops jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_base text;
  v_c    text;
  v_s    text;
  v_ops  jsonb;
  v_add  jsonb;
begin
  if p_room is null or p_token is null or p_ops is null
     or length(p_room) < 4 or length(p_room) > 64 then
    return jsonb_build_object('ok', false, 'err', 'bad');
  end if;
  if jsonb_typeof(p_ops) <> 'array' then
    return jsonb_build_object('ok', false, 'err', 'shape');
  end if;
  if jsonb_array_length(p_ops) > 50 then
    return jsonb_build_object('ok', false, 'err', 'too_many');
  end if;
  if octet_length(p_ops::text) > 400000 then
    return jsonb_build_object('ok', false, 'err', 'too_big');
  end if;

  v_base := split_part(p_room, '~', 1);
  select c_token, s_token into v_c, v_s from public.jaksim_room where id = v_base;

  if v_c is null then
    return jsonb_build_object('ok', false, 'err', 'missing');
  end if;
  if p_token <> v_c and p_token <> v_s then
    return jsonb_build_object('ok', false, 'err', 'token');
  end if;

  -- (1) 사진 행 : '방~p~YYYY-MM-DD' 만 허용, 사진 1장
  if p_room <> v_base then
    if p_room !~ ('^' || v_base || '~p~\d{4}-\d{2}-\d{2}$') then
      return jsonb_build_object('ok', false, 'err', 'bad_room');
    end if;
    if jsonb_array_length(p_ops) <> 1 or octet_length(p_ops::text) > 300000 then
      return jsonb_build_object('ok', false, 'err', 'too_big');
    end if;
    insert into public.jaksim_room (id, c_token, s_token, ops)
    values (p_room, v_c, v_s, p_ops)
    on conflict (id) do update
      set ops = excluded.ops, updated_at = now();
    return jsonb_build_object('ok', true);
  end if;

  -- (2) 일반 방 : 아직 없는 id만 덧붙인다
  select ops into v_ops from public.jaksim_room where id = v_base for update;
  if not found then
    return jsonb_build_object('ok', false, 'err', 'missing');
  end if;
  v_ops := coalesce(v_ops, '[]'::jsonb);

  select coalesce(jsonb_agg(o), '[]'::jsonb) into v_add
  from jsonb_array_elements(p_ops) as o
  where not exists (
    select 1 from jsonb_array_elements(v_ops) as e
    where e->>'id' = o->>'id'
  );
  v_add := coalesce(v_add, '[]'::jsonb);

  if jsonb_array_length(v_add) > 0 then
    if jsonb_array_length(v_ops) + jsonb_array_length(v_add) > 400 then
      return jsonb_build_object('ok', false, 'err', 'too_many');
    end if;
    v_ops := v_ops || v_add;
    if octet_length(v_ops::text) > 1200000 then
      return jsonb_build_object('ok', false, 'err', 'too_big');
    end if;
    update public.jaksim_room
       set ops = v_ops, updated_at = now()
     where id = v_base;
  end if;

  return jsonb_build_object('ok', true);
end;
$$;

-- ------------------------------------------------------------
-- 4. 방 만들기 : 번호·토큰 형식 검사 + 크기/건수 제한
-- ------------------------------------------------------------
create or replace function public.jaksim_create_room(p_room text, p_c text, p_s text, p_ops jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cnt int;
begin
  if p_room is null or p_room !~ '^[a-z0-9]{4,24}$' then
    return jsonb_build_object('ok', false, 'err', 'bad_room');
  end if;
  if p_c is null or p_s is null
     or p_c !~ '^[A-Za-z0-9_-]{24,64}$'
     or p_s !~ '^[A-Za-z0-9_-]{24,64}$'
     or p_c = p_s then
    return jsonb_build_object('ok', false, 'err', 'bad_token');
  end if;
  if p_ops is null or jsonb_typeof(p_ops) <> 'array' or jsonb_array_length(p_ops) > 40 then
    return jsonb_build_object('ok', false, 'err', 'shape');
  end if;
  if octet_length(p_ops::text) > 300000 then
    return jsonb_build_object('ok', false, 'err', 'too_big');
  end if;

  -- 폭주 방지 : 표 전체 상한 (프로토타입 기준)
  select count(*) into v_cnt from public.jaksim_room;
  if v_cnt > 20000 then
    return jsonb_build_object('ok', false, 'err', 'full');
  end if;

  insert into public.jaksim_room (id, c_token, s_token, ops)
  values (p_room, p_c, p_s, p_ops)
  on conflict (id) do nothing;

  if not found then
    return jsonb_build_object('ok', false, 'err', 'exists');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- ------------------------------------------------------------
-- 5. 삭제 : 방(계약+기록+사진) / 사진만
-- ------------------------------------------------------------
create or replace function public.jaksim_delete_room(p_room text, p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_base text;
  v_c    text;
  v_s    text;
  v_n    int;
begin
  if p_room is null or p_token is null or length(p_room) > 64 then
    return jsonb_build_object('ok', false, 'err', 'bad');
  end if;
  v_base := split_part(p_room, '~', 1);
  select c_token, s_token into v_c, v_s from public.jaksim_room where id = v_base;
  if v_c is null then
    return jsonb_build_object('ok', false, 'err', 'missing');
  end if;
  if p_token <> v_c and p_token <> v_s then
    return jsonb_build_object('ok', false, 'err', 'token');
  end if;

  delete from public.jaksim_room
   where id = v_base or id like v_base || '~p~%';
  get diagnostics v_n = row_count;
  return jsonb_build_object('ok', true, 'deleted', v_n);
end;
$$;

create or replace function public.jaksim_delete_photos(p_room text, p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_base text;
  v_c    text;
  v_s    text;
  v_n    int;
begin
  if p_room is null or p_token is null or length(p_room) > 64 then
    return jsonb_build_object('ok', false, 'err', 'bad');
  end if;
  v_base := split_part(p_room, '~', 1);
  select c_token, s_token into v_c, v_s from public.jaksim_room where id = v_base;
  if v_c is null then
    return jsonb_build_object('ok', false, 'err', 'missing');
  end if;
  if p_token <> v_c and p_token <> v_s then
    return jsonb_build_object('ok', false, 'err', 'token');
  end if;

  delete from public.jaksim_room where id like v_base || '~p~%';
  get diagnostics v_n = row_count;
  return jsonb_build_object('ok', true, 'deleted', v_n);
end;
$$;

-- ------------------------------------------------------------
-- 6. 함수 실행 권한 (표 권한은 주지 않는다)
-- ------------------------------------------------------------
grant execute on function public.jaksim_pull(text, text)              to anon, authenticated;
grant execute on function public.jaksim_push(text, text, jsonb)       to anon, authenticated;
grant execute on function public.jaksim_create_room(text, text, text, jsonb) to anon, authenticated;
grant execute on function public.jaksim_delete_room(text, text)       to anon, authenticated;
grant execute on function public.jaksim_delete_photos(text, text)     to anon, authenticated;

-- ------------------------------------------------------------
-- 7. 레거시 v2.1 표 정리 — 공개 읽기/쓰기 정책을 내린다
--    · 데모 방(demo301)만 '읽기'를 남겨 홈의 데모가 계속 열린다
--    · v2.1 시절 만든 방(demo301 제외)은 이 시점부터 열리지 않는다.
--      필요한 기록이 있으면 먼저 캡처해 두세요. (v2.2 방은 위 jaksim_room 사용)
-- ------------------------------------------------------------
do $$
begin
  if exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'jaksim301_rooms'
  ) then
    execute 'drop policy if exists jaksim301_public_all on public.jaksim301_rooms';
    execute 'drop policy if exists jaksim301_demo_read  on public.jaksim301_rooms';
    execute 'create policy jaksim301_demo_read on public.jaksim301_rooms
               for select to anon, authenticated using (id = ''demo301'')';
    execute 'revoke insert, update, delete on public.jaksim301_rooms from anon, authenticated';
  end if;
end $$;

-- ------------------------------------------------------------
-- 8. 확인용
-- ------------------------------------------------------------
-- select id, jsonb_array_length(ops) as events, updated_at from public.jaksim_room order by updated_at desc limit 10;
-- select count(*) as photo_rows from public.jaksim_room where id like '%~p~%';
