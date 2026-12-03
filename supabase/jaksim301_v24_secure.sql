-- ============================================================
-- 작심삼공일 v2.4 — 초대 토큰 · 역할 권한 · 속도 제한 · 익명 통계
--                    + 아이 서명 · 하트 · 받았어요 · 부분 보상
--                    + 하루 사진 삭제 · 계약 기간 밖 기록 차단
-- ------------------------------------------------------------
-- · jaksim301_v22_rls.sql / jaksim301_v23_secure.sql 을 대신합니다.
--   v2.2·v2.3 SQL을 이미 실행했어도 이 파일만 그대로 실행하면 됩니다.
--   (전부 재실행 가능 · 두 번 실행해도 안전)
-- · 실행 위치: Supabase 대시보드 → SQL Editor → 전체 붙여넣고 Run
--   프로젝트: gamsung-portal (앱의 SUPA.url 과 같은 프로젝트)
-- · portal_*, ansim_ping_* 등 다른 표는 건드리지 않습니다.
--
-- v2.4.1 (2026-12-03): 정규식의 백슬래시 두 개(\\d)를 하나(\d)로 수정 — 수정 전에는 인증·사진이 전부 거절됐음
-- v2.6   (2026-12-03): 승인 전 조건 수정 제안·수락 이벤트(amend_propose · amend_accept · amend_reject) 추가
-- v2.8.1 (2026-12-03): 방 만들기 전체 상한이 통계 기록까지 세던 문제 수정 (홈 방문 600번이면 모든 계약 생성이 막혔음)
-- v2.7   (2026-12-03): 서버 안정성
--          · jaksim_pull_since : 바뀐 게 없으면 ops 를 다시 보내지 않는다 (4초 폴링 데이터량 ↓)
--          · 모든 이벤트에 서버 시각 ts 도장 → 두 기기 시계가 달라도 기록 순서가 같다
--          · 조건 수정 잠금 기준을 앱과 같게 (계약서 안의 서명·보호자 동의까지 계산)
--          · 서버 시각(now)을 함께 돌려줘 휴대폰 시계가 틀리면 앱이 알려 준다
--          · 인증·건너뛰기·취소·사진은 '오늘(한국 시간) ±1일' 날짜만 받는다
--            (휴대폰 날짜를 바꿔 지난날을 소급 인증하는 것을 막는다 · ±1일은 자정 직전 전송 지연 여유)
--          · 서명·동의가 끝나거나 인증이 시작되기 전에만 받는다 (그 뒤에는 서버가 거절)
--          · 수정 항목은 약속·하루 금액·성공 기준·완주 보너스·한마디만, 값 범위를 서버가 다시 검사
--
-- v2.3 대비 바뀐 점
--   1) 이벤트 종류 추가
--        도전자(아이)  : check · skip · undo · nudge · sign · received
--        응원자(부모)  : reward · reward-undo · consent · reset · nudge · sign · cheer
--      · sign 은 자기 역할의 서명만 남길 수 있고, 서버가 role 을 도장 찍습니다.
--      · cheer 는 응원자만, 하루(날짜)당 1개로 덮어씁니다.
--   2) 하루 사진 삭제 RPC (jaksim_delete_photo) — 기록 취소 시 그날 사진 행 삭제
--   3) 계약 기간 밖 날짜의 check·skip·undo 는 서버가 거절 (정산 조작 방지)
--   4) 사진 행은 계약 기간(30일) 안의 날짜만, 방당 30개까지만
--   5) 되찾기(claim)에 '만든 기기만 아는 createdAt' 확인 + IP당 시간당 10회 제한
--   6) 찌르기가 150개를 넘으면 오래된 것부터 정리 (방이 찌르기로 가득 차지 않게)
--   7) 익명 통계 이벤트 목록에 sign·cheer·received·partial·share 추가
--   8) 운영용 jaksim_prune(days) — 90일 넘게 열리지 않은 방 정리(관리자만)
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
  if p_base is null or p_token is null or p_token !~ '^[A-Za-z0-9_-]{24,64}$' then
    return null;
  end if;
  select c_token, s_token into v_c, v_s from public.jaksim_room where id = p_base;
  if v_c is not null and p_token = v_c then return 'challenger'; end if;
  if v_s is not null and p_token = v_s then return 'sponsor'; end if;
  return null;
end;
$$;
revoke all on function public.jaksim__role(text, text) from public, anon, authenticated;

-- 요청 IP (해시용, 없으면 unknown)
create or replace function public.jaksim__ip()
returns text
language plpgsql
stable
set search_path = public
as $$
declare
  v_ip text;
begin
  begin
    v_ip := split_part(coalesce(
      current_setting('request.headers', true)::json->>'x-forwarded-for',
      current_setting('request.headers', true)::json->>'x-real-ip', ''), ',', 1);
  exception when others then
    v_ip := '';
  end;
  return coalesce(nullif(trim(v_ip), ''), 'unknown');
end;
$$;
revoke all on function public.jaksim__ip() from public, anon, authenticated;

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
  if p_room is null or p_token is null
     or p_room !~ '^[a-z0-9]{4,64}(~p~[0-9]{4}-[0-9]{2}-[0-9]{2})?$' then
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

-- 읽기(변경분 확인) : p_since(ms) 이후 바뀐 게 없으면 ops 없이 unchanged 만 돌려준다
create or replace function public.jaksim_pull_since(p_room text, p_token text, p_since bigint default 0)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_base text;
  v_role text;
  v_ops  jsonb;
  v_at   bigint;
  v_now  bigint := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  v_unclaimed boolean;
begin
  if p_room is null or p_token is null
     or p_room !~ '^[a-z0-9]{4,64}(~p~[0-9]{4}-[0-9]{2}-[0-9]{2})?$' then
    return jsonb_build_object('ok', false, 'err', 'denied');
  end if;
  v_base := split_part(p_room, '~', 1);
  select (c_token is null) into v_unclaimed from public.jaksim_room where id = v_base;
  if v_unclaimed then
    return jsonb_build_object('ok', false, 'err', 'unclaimed');
  end if;
  v_role := public.jaksim__role(v_base, p_token);
  if v_role is null then
    return jsonb_build_object('ok', false, 'err', 'denied');
  end if;
  select ops, floor(extract(epoch from updated_at) * 1000)::bigint into v_ops, v_at
    from public.jaksim_room where id = p_room;
  if v_at is not null and p_since is not null and p_since >= v_at then
    return jsonb_build_object('ok', true, 'role', v_role, 'unchanged', true, 'at', v_at, 'now', v_now);
  end if;
  return jsonb_build_object('ok', true, 'role', v_role, 'at', coalesce(v_at, 0), 'now', v_now,
                            'ops', coalesce(v_ops, '[]'::jsonb));
end;
$$;

-- ------------------------------------------------------------
-- 4. 되찾기 : 예전 표에서 옮겨 온 방(토큰 없음)에 처음 만든 기기의 토큰 2개를 등록
--    · 만든 기기만 아는 cfg.createdAt 을 함께 보내야 한다 (방 번호만 아는 사람 차단)
--    · IP당 시간당 10회
-- ------------------------------------------------------------
drop function if exists public.jaksim_claim(text, text, text);
create or replace function public.jaksim_claim(p_room text, p_c text, p_s text, p_created text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_created text;
  v_key     text;
  v_n       int;
begin
  if p_room is null or p_room !~ '^[a-z0-9]{4,24}$'
     or p_c is null or p_s is null
     or p_c !~ '^[A-Za-z0-9_-]{24,64}$' or p_s !~ '^[A-Za-z0-9_-]{24,64}$' or p_c = p_s then
    return jsonb_build_object('ok', false, 'err', 'denied');
  end if;

  -- 그 방 config 의 createdAt (만든 기기만 아는 값)
  select (e->'v'->>'createdAt') into v_created
    from public.jaksim_room r, jsonb_array_elements(r.ops) e
   where r.id = p_room and e->>'k' = 'config'
   order by coalesce((e->>'t')::bigint, 0) asc
   limit 1;
  if v_created is null or p_created is null or v_created <> p_created then
    return jsonb_build_object('ok', false, 'err', 'denied');
  end if;

  v_key := 'cl:' || md5(public.jaksim__ip());
  delete from public.jaksim_rate where at < now() - interval '1 day';
  select count(*) into v_n from public.jaksim_rate where k = v_key and at > now() - interval '1 hour';
  if v_n >= 10 then
    return jsonb_build_object('ok', false, 'err', 'slow_down');
  end if;
  insert into public.jaksim_rate (k) values (v_key);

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
  v_date    text;
  v_start   text;
  v_nudges  int;
  v_photos  int;
  v_dropped int := 0;
  v_trimmed boolean := false;
  v_amend   jsonb;
  v_amend_n int;
  v_prop    jsonb;
  v_ref     text;
  v_signed  int;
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

  -- (1) 사진 행 : 도전자만, '방~p~YYYY-MM-DD', 계약 기간 안, 사진 1장, 방당 30개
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

    v_date := split_part(p_room, '~p~', 2);
    select (e->'v'->>'start') into v_start
      from jsonb_array_elements(coalesce((select ops from public.jaksim_room where id = v_base), '[]'::jsonb)) e
     where e->>'k' = 'config'
     order by coalesce((e->>'t')::bigint, 0) asc
     limit 1;
    begin
      if v_start is not null and (v_date::date < v_start::date or v_date::date > (v_start::date + 29)) then
        return jsonb_build_object('ok', false, 'err', 'bad_date');
      end if;
      if abs(v_date::date - (now() at time zone 'Asia/Seoul')::date) > 1 then
        return jsonb_build_object('ok', false, 'err', 'bad_date');
      end if;
    exception when others then
      return jsonb_build_object('ok', false, 'err', 'bad_date');
    end;

    select count(*) into v_photos from public.jaksim_room where id like v_base || '~p~%';
    if v_photos >= 30 and not exists (select 1 from public.jaksim_room where id = p_room) then
      return jsonb_build_object('ok', false, 'err', 'too_many');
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

  -- 계약 기간(가장 처음 config 의 start)
  select (e->'v'->>'start') into v_start
    from jsonb_array_elements(v_ops) e
   where e->>'k' = 'config' and e->'v' ? 'start'
   order by coalesce((e->>'t')::bigint, 0) asc
   limit 1;

  select count(*) into v_nudges from jsonb_array_elements(v_ops) e where e->>'k' = 'nudge';

  -- 찌르기가 너무 많으면 최근 60개만 남긴다
  if v_nudges > 150 then
    select coalesce(jsonb_agg(x), '[]'::jsonb) into v_ops from (
      select e as x from jsonb_array_elements(v_ops) e where e->>'k' <> 'nudge'
      union all
      select e from (
        select e from jsonb_array_elements(v_ops) e
         where e->>'k' = 'nudge'
         order by coalesce((e->>'t')::bigint, 0) desc
         limit 60
      ) nn
    ) z;
    v_nudges := 60;
    v_trimmed := true;
  end if;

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
         (v_role = 'challenger' and v_k in ('check', 'skip', 'undo', 'nudge', 'sign', 'received',
                                            'amend_propose', 'amend_accept', 'amend_reject'))
      or (v_role = 'sponsor'    and v_k in ('reward', 'reward-undo', 'consent', 'reset', 'nudge', 'sign', 'cheer',
                                            'amend_propose', 'amend_accept', 'amend_reject'))
    ) then
      v_dropped := v_dropped + 1; continue;
    end if;

    -- 날짜가 있는 기록은 계약 기간(30일) 안이어야 한다
    if v_k in ('check', 'skip', 'undo') then
      v_date := v_o->>'date';
      if v_date is null or v_date !~ '^\d{4}-\d{2}-\d{2}$' then
        v_dropped := v_dropped + 1; continue;
      end if;
      begin
        if v_start is not null
           and (v_date::date < v_start::date or v_date::date > (v_start::date + 29)) then
          v_dropped := v_dropped + 1; continue;
        end if;
        if abs(v_date::date - (now() at time zone 'Asia/Seoul')::date) > 1 then
          v_dropped := v_dropped + 1; continue;
        end if;
      exception when others then
        v_dropped := v_dropped + 1; continue;
      end;
    end if;

    if v_k = 'cheer' then
      v_date := v_o->>'date';
      if v_date is null or v_date !~ '^\d{4}-\d{2}-\d{2}$' then
        v_dropped := v_dropped + 1; continue;
      end if;
      -- 하루에 하나만 (같은 날짜의 이전 cheer 는 앱이 덮어써서 화면에 마지막만 보인다)
    end if;

    if v_k in ('amend_propose', 'amend_accept', 'amend_reject') then
      -- (a) 승인 전에만 : 인증 기록이 없고, 두 사람 서명이 다 차지 않았을 때
      -- 서명한 역할 : sign 이벤트 + 계약서를 만들 때 넣은 서명(config.sigBy) — 앱의 잠금 기준과 같게
      select count(distinct rl) into v_signed from (
        select e->>'role' as rl from jsonb_array_elements(v_ops) e where e->>'k' = 'sign'
        union
        select e->'v'->>'sigBy' from jsonb_array_elements(v_ops) e
         where e->>'k' = 'config' and coalesce(e->'v'->>'sig', '') <> '' and e->'v'->>'sigBy' in ('challenger', 'sponsor')
      ) z where rl is not null;
      if exists (select 1 from jsonb_array_elements(v_ops) e where e->>'k' in ('check', 'skip'))
         or coalesce(v_signed, 0) >= 2
         or (
           -- 보호자 동의 + 아이 서명이면 승인된 것으로 본다 (앱 amendStateOf 와 같음)
           (exists (select 1 from jsonb_array_elements(v_ops) e where e->>'k' = 'consent')
            or exists (select 1 from jsonb_array_elements(v_ops) e where e->>'k' = 'config' and jsonb_typeof(e->'v'->'consent') = 'object'))
           and (exists (select 1 from jsonb_array_elements(v_ops) e where e->>'k' = 'sign' and e->>'role' = 'challenger')
                or exists (select 1 from jsonb_array_elements(v_ops) e where e->>'k' = 'config' and e->'v'->>'sigBy' = 'challenger' and coalesce(e->'v'->>'sig', '') <> ''))
         ) then
        v_dropped := v_dropped + 1; continue;
      end if;

      if v_k = 'amend_propose' then
        -- (b) 제안 개수 상한 (같은 방에서 12번까지)
        select count(*) into v_amend_n from jsonb_array_elements(v_ops) e where e->>'k' = 'amend_propose';
        if coalesce(v_amend_n, 0) >= 12 then v_dropped := v_dropped + 1; continue; end if;
        v_amend := v_o->'v';
        if v_amend is null or jsonb_typeof(v_amend) <> 'object'
           or length(coalesce(v_amend->>'goal', '')) not between 1 and 40
           or length(coalesce(v_amend->>'bonus', '')) > 30
           or length(coalesce(v_amend->>'note', '')) > 60 then
          v_dropped := v_dropped + 1; continue;
        end if;
        if coalesce(v_amend->>'perDay', '') !~ '^[0-9]{1,6}$'
           or coalesce(v_amend->>'passDays', '') !~ '^[0-9]{1,2}$' then
          v_dropped := v_dropped + 1; continue;
        end if;
        if (v_amend->>'perDay')::int not between 1000 and 100000
           or (v_amend->>'passDays')::int not between 1 and 30 then
          v_dropped := v_dropped + 1; continue;
        end if;
        -- (c) 정해진 다섯 항목만 남긴다 (모르는 키는 버림)
        v_o := v_o || jsonb_build_object('by', v_role);
        v_o := jsonb_set(v_o, '{v}', jsonb_build_object(
          'goal', (v_amend->>'goal'),
          'perDay', (v_amend->>'perDay')::int,
          'passDays', (v_amend->>'passDays')::int,
          'bonus', coalesce(v_amend->>'bonus', ''),
          'note', coalesce(v_amend->>'note', '')
        ));
      else
        -- (d) 답 : 아직 답이 없는 제안에만, 수락은 제안한 사람이 아닌 쪽만
        v_ref := v_o->>'ref';
        if v_ref is null or length(v_ref) not between 1 and 64 then
          v_dropped := v_dropped + 1; continue;
        end if;
        select e into v_prop
          from jsonb_array_elements(v_ops) e
         where e->>'k' = 'amend_propose' and e->>'id' = v_ref
         limit 1;
        if v_prop is null then v_dropped := v_dropped + 1; continue; end if;
        if exists (select 1 from jsonb_array_elements(v_ops) e
                    where e->>'k' in ('amend_accept', 'amend_reject') and e->>'ref' = v_ref) then
          v_dropped := v_dropped + 1; continue;
        end if;
        if v_k = 'amend_accept' and coalesce(v_prop->>'by', v_prop->>'r', '') = v_role then
          v_dropped := v_dropped + 1; continue;
        end if;
        v_o := v_o || jsonb_build_object('ref', v_ref, 'by', v_role);
      end if;
    end if;

    if v_k = 'nudge' then
      if v_nudges >= 200 then v_dropped := v_dropped + 1; continue; end if;
      v_nudges := v_nudges + 1;
      v_o := v_o || jsonb_build_object('from', v_role);
    elsif v_k = 'reward' then
      v_o := v_o || jsonb_build_object('by', v_role);
    elsif v_k = 'sign' then
      -- 자기 역할의 서명만 남긴다
      v_o := v_o || jsonb_build_object('role', v_role);
      if octet_length(coalesce(v_o->>'sig', '')) > 300000 then
        v_dropped := v_dropped + 1; continue;
      end if;
    elsif v_k = 'received' then
      if (v_o->>'amount') ~ '^[0-9]{1,9}$' then
        v_o := v_o || jsonb_build_object('amount', (v_o->>'amount')::numeric);
      else
        v_o := v_o || jsonb_build_object('amount', 0);
      end if;
    end if;

    -- 누가 썼는지 서버가 도장 (앱이 보낸 값은 덮어씀)
    v_add := v_add || jsonb_build_array(v_o || jsonb_build_object('r', v_role,
               'ts', floor(extract(epoch from clock_timestamp()) * 1000)::bigint));
  end loop;

  if jsonb_array_length(v_add) > 0 or v_trimmed then
    if jsonb_array_length(v_ops) + jsonb_array_length(v_add) > 400 and not v_trimmed then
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
  if p_room is null or p_room !~ '^[a-z0-9]{4,64}$'
     or p_c is null or p_s is null
     or p_c !~ '^[A-Za-z0-9_-]{24,64}$' or p_s !~ '^[A-Za-z0-9_-]{24,64}$' then
    return jsonb_build_object('ok', false, 'err', 'denied');
  end if;
  if p_ops is null or jsonb_typeof(p_ops) <> 'array' or jsonb_array_length(p_ops) > 40 then
    return jsonb_build_object('ok', false, 'err', 'shape');
  end if;
  if octet_length(p_ops::text) > 300000 then
    return jsonb_build_object('ok', false, 'err', 'too_big');
  end if;

  -- 속도 제한 : 같은 IP 시간당 20개, 전체 시간당 600개
  v_key := 'c:' || md5(public.jaksim__ip());
  delete from public.jaksim_rate where at < now() - interval '1 day';
  select count(*) into v_mine from public.jaksim_rate where k = v_key and at > now() - interval '1 hour';
  /* v2.8.1 : 전체 상한은 '방 만들기' 기록(c:)만 센다 — 통계(t:)·되찾기(cl:) 기록까지 세면
     홈 방문 600번만으로 모든 사람의 계약 만들기가 막혔다 */
  select count(*) into v_all  from public.jaksim_rate where k like 'c:%' and at > now() - interval '1 hour';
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
  if p_room is null or p_token is null or p_room !~ '^[a-z0-9]{4,64}$' then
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
  if p_room is null or p_token is null or p_room !~ '^[a-z0-9]{4,64}$' then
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

-- 하루치 사진 행 삭제 — 기록 취소(undo) 때 앱이 호출한다 (두 사람 모두)
create or replace function public.jaksim_delete_photo(p_room text, p_token text, p_date text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_base text;
  v_n    int;
begin
  if p_room is null or p_token is null or p_date is null
     or length(p_room) > 64 or p_date !~ '^\d{4}-\d{2}-\d{2}$' then
    return jsonb_build_object('ok', false, 'err', 'denied');
  end if;
  v_base := split_part(p_room, '~', 1);
  if public.jaksim__role(v_base, p_token) is null then
    return jsonb_build_object('ok', false, 'err', 'role');
  end if;
  delete from public.jaksim_room where id = v_base || '~p~' || p_date;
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
  v_key text;
  v_n   int;
begin
  if p_ev is null or p_ev not in (
    'home_view', 'demo_open', 'create_start', 'room_create', 'invite_copy', 'invite_open',
    'check', 'consent', 'reward', 'next30', 'cert_save', 'card_save',
    'sign', 'cheer', 'received', 'partial', 'share',
    'amend_propose', 'amend_accept', 'export_csv', 'print_contract', 'faq_open'
  ) then
    return jsonb_build_object('ok', false);
  end if;
  if v_ref !~ '^[a-z0-9_-]{0,16}$' then v_ref := 'other'; end if;
  /* v2.8 : 통계 요청 남용 방지 — IP당 시간당 600회 */
  v_key := 't:' || md5(public.jaksim__ip());
  delete from public.jaksim_rate where at < now() - interval '1 day';
  select count(*) into v_n from public.jaksim_rate where k = v_key and at > now() - interval '1 hour';
  if v_n >= 600 then return jsonb_build_object('ok', false, 'err', 'slow_down'); end if;
  insert into public.jaksim_rate (k) values (v_key);
  insert into public.jaksim_stat (day, ev, ref, n)
  values ((now() at time zone 'Asia/Seoul')::date, p_ev, v_ref, 1)
  on conflict (day, ev, ref) do update set n = public.jaksim_stat.n + 1;
  return jsonb_build_object('ok', true);
end;
$$;

-- ------------------------------------------------------------
-- 9. 운영용 : 오래 열리지 않은 방 정리 (관리자만 실행 · anon 권한 없음)
--    select public.jaksim_prune(90);
-- ------------------------------------------------------------
create or replace function public.jaksim_prune(p_days int default 90)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n int;
begin
  if p_days is null or p_days < 30 then
    return jsonb_build_object('ok', false, 'err', 'bad_days');
  end if;
  delete from public.jaksim_room
   where id <> 'demo301'
     and updated_at < now() - (p_days || ' days')::interval;
  get diagnostics v_n = row_count;
  delete from public.jaksim_rate where at < now() - interval '7 days';
  return jsonb_build_object('ok', true, 'deleted', v_n);
end;
$$;
revoke all on function public.jaksim_prune(int) from public, anon, authenticated;

-- ------------------------------------------------------------
-- 10. 함수 실행 권한 (표 권한은 주지 않는다)
-- ------------------------------------------------------------
grant execute on function public.jaksim_pull(text, text)                     to anon, authenticated;
grant execute on function public.jaksim_pull_since(text, text, bigint)       to anon, authenticated;
grant execute on function public.jaksim_claim(text, text, text, text)         to anon, authenticated;
grant execute on function public.jaksim_push(text, text, jsonb)               to anon, authenticated;
grant execute on function public.jaksim_create_room(text, text, text, jsonb)  to anon, authenticated;
grant execute on function public.jaksim_delete_room(text, text)               to anon, authenticated;
grant execute on function public.jaksim_delete_photos(text, text)             to anon, authenticated;
grant execute on function public.jaksim_delete_photo(text, text, text)        to anon, authenticated;
grant execute on function public.jaksim_track(text, text)                     to anon, authenticated;

-- ------------------------------------------------------------
-- 11. 예전(v2.1~v2.2 폴백) 표 → 새 표로 옮기고 공개 접근을 닫는다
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
-- 12. 적용 확인 (실행 후 아래를 하나씩 돌려 보세요)
-- ------------------------------------------------------------
-- ① 예전 표가 공개로 보이지 않아야 함 → 앱 공개 키로 아래가 demo301 만
--    curl "https://dvguhjohruxjlynysams.supabase.co/rest/v1/jaksim301_rooms?select=id" \
--      -H "apikey: sb_publishable_-jX_Oqp3PZ1ZOseT0dbODg_6iUHSsol"
-- ② 방 목록
--    select id, (c_token is null) as unclaimed, jsonb_array_length(ops) as events, updated_at
--      from public.jaksim_room order by updated_at desc limit 20;
-- ③ 최근 7일 지표
--    select day, ev, ref, n from public.jaksim_stat where day > current_date - 7 order by day desc, ev;
-- ④ 함수 확인
--    select proname, pronargs from pg_proc where proname like 'jaksim_%' order by proname;
