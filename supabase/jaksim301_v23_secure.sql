-- ============================================================
-- 작심삼공일 v2.3 — 초대 토큰 · 역할 권한 · 속도 제한 · 익명 통계
-- ------------------------------------------------------------
-- · jaksim301_v22_rls.sql 을 대신합니다. (v2.2 SQL을 실행하지 않았다면 이 파일만 실행)
--   v2.2 SQL을 이미 실행했어도 이 파일을 그대로 실행하면 됩니다. (전부 재실행 가능)
-- · 실행 위치: Supabase 대시보드 → SQL Editor → 전체 붙여넣고 Run
--   프로젝트: gamsung-portal (앱의 SUPA.url 과 같은 프로젝트)
-- · portal_*, ansim_ping_rooms 등 다른 표는 건드리지 않습니다.
--
-- v2.2 대비 바뀐 점
--   1) 역할 권한 : 토큰으로 역할을 정하고, 이벤트 종류마다 쓸 수 있는 역할을 서버가 검사
--        도전자(아이)  : check · skip · undo · nudge · 사진
--        응원자(부모)  : reward · reward-undo · consent · reset · nudge · 방/사진 삭제
--        아무도 못 씀  : config (계약 조건은 방을 만들 때만)
--   2) 한 번에 보내는 이벤트 수 제한(50)은 유지하되, 앱이 '서버에 없는 것만' 나눠 보냄
--   3) 방 생성 : 전체 2만 개 상한 대신 IP당 시간당 20개 · 전체 시간당 600개
--   4) 없는 방 / 틀린 토큰 → 같은 오류(denied)
--   5) 찌르기는 방당 200개까지만 저장 (방이 찌르기로 가득 차 인증을 못 하는 일 방지)
--   6) 예전(v2.1) 표의 방을 새 표로 옮기고, 처음 만든 기기가 토큰으로 '되찾기'
--   7) 익명 통계(날짜·이벤트·유입경로별 횟수만) — 개인정보 없음
-- ============================================================

-- ------------------------------------------------------------
-- 1. 표
-- ------------------------------------------------------------
create table if not exists public.jaksim_room (
  id         text primary key,                   -- 방 번호 / 사진 행(방~p~날짜)
  c_token    text,                               -- 도전자(아이) 토큰  · null = 되찾기 전(예전 방)
  s_token    text,                               -- 응원자(부모) 토큰
  ops        jsonb not null default '[]'::jsonb, -- 이벤트 배열
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- v2.2 SQL로 만든 표였다면 not null 을 풀어 준다 (예전 방 이전용)
alter table public.jaksim_room alter column c_token drop not null;
alter table public.jaksim_room alter column s_token drop not null;

comment on table public.jaksim_room is
  '작심삼공일 계약 방 (토큰 2개, RPC로만 접근. 앱: app.js 의 Cloud)';

alter table public.jaksim_room enable row level security;
drop policy if exists jaksim_room_public on public.jaksim_room;
drop policy if exists jaksim_room_read   on public.jaksim_room;
drop policy if exists jaksim_room_write  on public.jaksim_room;
revoke all on table public.jaksim_room from anon, authenticated;

-- 방 생성 속도 제한 기록 (IP는 해시로만 저장)
create table if not exists public.jaksim_rate (
  k  text not null,
  at timestamptz not null default now()
);
create index if not exists jaksim_rate_k_at on public.jaksim_rate (k, at);
create index if not exists jaksim_rate_at   on public.jaksim_rate (at);
alter table public.jaksim_rate enable row level security;
revoke all on table public.jaksim_rate from anon, authenticated;

-- 익명 통계 : 날짜 × 이벤트 × 유입경로 = 횟수
create table if not exists public.jaksim_stat (
  day date not null,
  ev  text not null,
  ref text not null default '',
  n   integer not null default 0,
  primary key (day, ev, ref)
);
alter table public.jaksim_stat enable row level security;
revoke all on table public.jaksim_stat from anon, authenticated;

-- ------------------------------------------------------------
-- 2. 내부 도우미 : 토큰 → 역할 ('challenger' | 'sponsor' | null)
-- ------------------------------------------------------------
create or replace function public.jaksim__role(p_base text, p_token text)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_c text;
  v_s text;
begin
  if p_base is null or p_token is null or length(p_token) < 24 or length(p_token) > 64 then
    return null;
  end if;
  select c_token, s_token into v_c, v_s from public.jaksim_room where id = p_base;
  if v_c is not null and p_token = v_c then return 'challenger'; end if;
  if v_s is not null and p_token = v_s then return 'sponsor'; end if;
  return null;
end;
$$;
revoke all on function public.jaksim__role(text, text) from public, anon, authenticated;

-- ------------------------------------------------------------
-- 3. 읽기
-- ------------------------------------------------------------
create or replace function public.jaksim_pull(p_room text, p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_base text;
  v_role text;
  v_ops  jsonb;
  v_unclaimed boolean;
begin
  if p_room is null or p_token is null or length(p_room) < 4 or length(p_room) > 64 then
    return jsonb_build_object('ok', false, 'err', 'denied');
  end if;
  v_base := split_part(p_room, '~', 1);

  -- 예전 방(토큰 없음) → 되찾기 필요
  select (c_token is null) into v_unclaimed from public.jaksim_room where id = v_base;
  if v_unclaimed then
    return jsonb_build_object('ok', false, 'err', 'unclaimed');
  end if;

  v_role := public.jaksim__role(v_base, p_token);
  if v_role is null then
    return jsonb_build_object('ok', false, 'err', 'denied');
  end if;

  select ops into v_ops from public.jaksim_room where id = p_room;
  return jsonb_build_object('ok', true, 'role', v_role, 'ops', coalesce(v_ops, '[]'::jsonb));
end;
$$;

-- ------------------------------------------------------------
-- 4. 되찾기 : 예전 표에서 옮겨 온 방(토큰 없음)에 처음 만든 기기의 토큰 2개를 등록
-- ------------------------------------------------------------
create or replace function public.jaksim_claim(p_room text, p_c text, p_s text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_room is null or p_room !~ '^[a-z0-9]{4,24}$'
     or p_c is null or p_s is null
     or p_c !~ '^[A-Za-z0-9_-]{24,64}$' or p_s !~ '^[A-Za-z0-9_-]{24,64}$' or p_c = p_s then
    return jsonb_build_object('ok', false, 'err', 'denied');
  end if;
  update public.jaksim_room
     set c_token = p_c, s_token = p_s, updated_at = now()
   where id = p_room and c_token is null;
  if not found then
    return jsonb_build_object('ok', false, 'err', 'denied');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- ------------------------------------------------------------
-- 5. 쓰기 : 역할 검사 + 크기/건수 제한, 같은 id는 한 번만
-- ------------------------------------------------------------
create or replace function public.jaksim_push(p_room text, p_token text, p_ops jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_base    text;
  v_role    text;
  v_ops     jsonb;
  v_add     jsonb := '[]'::jsonb;
  v_o       jsonb;
  v_k       text;
  v_nudges  int;
  v_dropped int := 0;
begin
  if p_room is null or p_token is null or p_ops is null
     or length(p_room) < 4 or length(p_room) > 64 then
    return jsonb_build_object('ok', false, 'err', 'denied');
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
  v_role := public.jaksim__role(v_base, p_token);
  if v_role is null then
    return jsonb_build_object('ok', false, 'err', 'denied');
  end if;

  -- (1) 사진 행 : 도전자만, '방~p~YYYY-MM-DD', 사진 1장
  if p_room <> v_base then
    if v_role <> 'challenger' then
      return jsonb_build_object('ok', false, 'err', 'role');
    end if;
    if p_room !~ ('^' || v_base || '~p~\d{4}-\d{2}-\d{2}$') then
      return jsonb_build_object('ok', false, 'err', 'bad_room');
    end if;
    if jsonb_array_length(p_ops) <> 1 or octet_length(p_ops::text) > 300000 then
      return jsonb_build_object('ok', false, 'err', 'too_big');
    end if;
    insert into public.jaksim_room (id, c_token, s_token, ops)
    values (p_room, null, null, p_ops)
    on conflict (id) do update set ops = excluded.ops, updated_at = now();
    -- 사진 행은 토큰을 갖지 않는다(읽기·쓰기 모두 기준 방의 토큰으로 검사)
    update public.jaksim_room set c_token = null, s_token = null
     where id = p_room and (c_token is not null or s_token is not null);
    return jsonb_build_object('ok', true);
  end if;

  -- (2) 일반 방
  select ops into v_ops from public.jaksim_room where id = v_base for update;
  if not found then
    return jsonb_build_object('ok', false, 'err', 'denied');
  end if;
  v_ops := coalesce(v_ops, '[]'::jsonb);
  select count(*) into v_nudges from jsonb_array_elements(v_ops) e where e->>'k' = 'nudge';

  for v_o in select * from jsonb_array_elements(p_ops) loop
    -- 모양 검사
    if jsonb_typeof(v_o) <> 'object' or coalesce(length(v_o->>'id'), 0) not between 1 and 64 then
      v_dropped := v_dropped + 1; continue;
    end if;
    -- 이미 있는 id 는 건너뜀 (앱이 다시 보내도 안전)
    if exists (select 1 from jsonb_array_elements(v_ops) e where e->>'id' = v_o->>'id')
       or exists (select 1 from jsonb_array_elements(v_add) e where e->>'id' = v_o->>'id') then
      continue;
    end if;

    v_k := v_o->>'k';
    if not (
         (v_role = 'challenger' and v_k in ('check', 'skip', 'undo', 'nudge'))
      or (v_role = 'sponsor'    and v_k in ('reward', 'reward-undo', 'consent', 'reset', 'nudge'))
    ) then
      v_dropped := v_dropped + 1; continue;
    end if;

    if v_k = 'nudge' then
      if v_nudges >= 200 then v_dropped := v_dropped + 1; continue; end if;
      v_nudges := v_nudges + 1;
      v_o := v_o || jsonb_build_object('from', v_role);
    elsif v_k = 'reward' then
      v_o := v_o || jsonb_build_object('by', v_role);
    end if;

    -- 누가 썼는지 서버가 도장 (앱이 보낸 값은 덮어씀)
    v_add := v_add || jsonb_build_array(v_o || jsonb_build_object('r', v_role));
  end loop;

  if jsonb_array_length(v_add) > 0 then
    if jsonb_array_length(v_ops) + jsonb_array_length(v_add) > 400 then
      return jsonb_build_object('ok', false, 'err', 'too_many');
    end if;
    v_ops := v_ops || v_add;
    if octet_length(v_ops::text) > 1200000 then
      return jsonb_build_object('ok', false, 'err', 'too_big');
    end if;
    update public.jaksim_room set ops = v_ops, updated_at = now() where id = v_base;
  end if;

  return jsonb_build_object('ok', true, 'added', jsonb_array_length(v_add), 'dropped', v_dropped);
end;
$$;

-- ------------------------------------------------------------
-- 6. 방 만들기 : 형식 검사 + IP별 속도 제한
-- ------------------------------------------------------------
create or replace function public.jaksim_create_room(p_room text, p_c text, p_s text, p_ops jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ip   text;
  v_key  text;
  v_mine int;
  v_all  int;
begin
  if p_room is null or p_room !~ '^[a-z0-9]{4,24}$' then
    return jsonb_build_object('ok', false, 'err', 'bad_room');
  end if;
  if p_c is null or p_s is null
     or p_c !~ '^[A-Za-z0-9_-]{24,64}$' or p_s !~ '^[A-Za-z0-9_-]{24,64}$' or p_c = p_s then
    return jsonb_build_object('ok', false, 'err', 'bad_token');
  end if;
  if p_ops is null or jsonb_typeof(p_ops) <> 'array' or jsonb_array_length(p_ops) > 40 then
    return jsonb_build_object('ok', false, 'err', 'shape');
  end if;
  if octet_length(p_ops::text) > 300000 then
    return jsonb_build_object('ok', false, 'err', 'too_big');
  end if;

  -- 속도 제한 : 같은 IP 시간당 20개, 전체 시간당 600개
  begin
    v_ip := split_part(coalesce(
      current_setting('request.headers', true)::json->>'x-forwarded-for',
      current_setting('request.headers', true)::json->>'x-real-ip', ''), ',', 1);
  exception when others then
    v_ip := '';
  end;
  v_key := 'c:' || md5(coalesce(nullif(trim(v_ip), ''), 'unknown'));
  delete from public.jaksim_rate where at < now() - interval '1 day';
  select count(*) into v_mine from public.jaksim_rate where k = v_key and at > now() - interval '1 hour';
  select count(*) into v_all  from public.jaksim_rate where at > now() - interval '1 hour';
  if v_mine >= 20 or v_all >= 600 then
    return jsonb_build_object('ok', false, 'err', 'slow_down');
  end if;

  insert into public.jaksim_room (id, c_token, s_token, ops)
  values (p_room, p_c, p_s, p_ops)
  on conflict (id) do nothing;
  if not found then
    return jsonb_build_object('ok', false, 'err', 'exists');
  end if;

  insert into public.jaksim_rate (k) values (v_key);
  return jsonb_build_object('ok', true);
end;
$$;

-- ------------------------------------------------------------
-- 7. 삭제 : 응원자(보호자) 토큰만
-- ------------------------------------------------------------
create or replace function public.jaksim_delete_room(p_room text, p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_base text;
  v_n    int;
begin
  if p_room is null or p_token is null or length(p_room) > 64 then
    return jsonb_build_object('ok', false, 'err', 'denied');
  end if;
  v_base := split_part(p_room, '~', 1);
  if public.jaksim__role(v_base, p_token) is distinct from 'sponsor' then
    return jsonb_build_object('ok', false, 'err', 'role');
  end if;
  delete from public.jaksim_room where id = v_base or id like v_base || '~p~%';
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
  v_n    int;
begin
  if p_room is null or p_token is null or length(p_room) > 64 then
    return jsonb_build_object('ok', false, 'err', 'denied');
  end if;
  v_base := split_part(p_room, '~', 1);
  if public.jaksim__role(v_base, p_token) is distinct from 'sponsor' then
    return jsonb_build_object('ok', false, 'err', 'role');
  end if;
  delete from public.jaksim_room where id like v_base || '~p~%';
  get diagnostics v_n = row_count;
  return jsonb_build_object('ok', true, 'deleted', v_n);
end;
$$;

-- ------------------------------------------------------------
-- 8. 익명 통계 : 정해진 이벤트 이름만, 횟수만 센다
-- ------------------------------------------------------------
create or replace function public.jaksim_track(p_ev text, p_ref text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ref text := coalesce(p_ref, '');
begin
  if p_ev is null or p_ev not in (
    'home_view', 'demo_open', 'create_start', 'room_create', 'invite_copy', 'invite_open',
    'check', 'consent', 'reward', 'next30', 'cert_save', 'card_save'
  ) then
    return jsonb_build_object('ok', false);
  end if;
  if v_ref !~ '^[a-z0-9_-]{0,16}$' then v_ref := 'other'; end if;
  insert into public.jaksim_stat (day, ev, ref, n)
  values ((now() at time zone 'Asia/Seoul')::date, p_ev, v_ref, 1)
  on conflict (day, ev, ref) do update set n = public.jaksim_stat.n + 1;
  return jsonb_build_object('ok', true);
end;
$$;

-- ------------------------------------------------------------
-- 9. 함수 실행 권한 (표 권한은 주지 않는다)
-- ------------------------------------------------------------
grant execute on function public.jaksim_pull(text, text)                     to anon, authenticated;
grant execute on function public.jaksim_claim(text, text, text)              to anon, authenticated;
grant execute on function public.jaksim_push(text, text, jsonb)              to anon, authenticated;
grant execute on function public.jaksim_create_room(text, text, text, jsonb) to anon, authenticated;
grant execute on function public.jaksim_delete_room(text, text)              to anon, authenticated;
grant execute on function public.jaksim_delete_photos(text, text)            to anon, authenticated;
grant execute on function public.jaksim_track(text, text)                    to anon, authenticated;

-- ------------------------------------------------------------
-- 10. 예전(v2.1~v2.2 폴백) 표 → 새 표로 옮기고 공개 접근을 닫는다
--     · demo301 은 옮기지 않고, 예전 표에서 '읽기'만 남긴다 (홈 데모용)
--     · 옮긴 방은 토큰이 비어 있어, 처음 만든 기기가 열 때 jaksim_claim 으로 되찾는다
-- ------------------------------------------------------------
do $$
begin
  if exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'jaksim301_rooms'
  ) then
    execute $m$
      insert into public.jaksim_room (id, c_token, s_token, ops, created_at, updated_at)
      select id, null, null, ops, created_at, updated_at
        from public.jaksim301_rooms
       where split_part(id, '~', 1) <> 'demo301'
      on conflict (id) do nothing
    $m$;
    execute 'drop policy if exists jaksim301_public_all on public.jaksim301_rooms';
    execute 'drop policy if exists jaksim301_demo_read  on public.jaksim301_rooms';
    execute 'create policy jaksim301_demo_read on public.jaksim301_rooms
               for select to anon, authenticated using (split_part(id, ''~'', 1) = ''demo301'')';
    execute 'revoke insert, update, delete on public.jaksim301_rooms from anon, authenticated';
  end if;
end $$;

-- ------------------------------------------------------------
-- 11. 적용 확인 (실행 후 아래를 하나씩 돌려 보세요)
-- ------------------------------------------------------------
-- 방 목록이 공개로 보이지 않아야 함 → 앱 공개 키로 /rest/v1/jaksim301_rooms?select=id 가 demo301 만
-- select id, (c_token is null) as unclaimed, jsonb_array_length(ops) as events, updated_at
--   from public.jaksim_room order by updated_at desc limit 20;
-- 최근 7일 지표
-- select day, ev, ref, n from public.jaksim_stat where day > current_date - 7 order by day desc, ev;
