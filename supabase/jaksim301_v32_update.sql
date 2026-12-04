-- ============================================================
-- 작심삼공일 v3.2 — 부모 확인 도장 · 가족 증인 · 소원권 사용 · 30일 뒤 편지
--   실행 순서 : jaksim301_v24_secure.sql → jaksim301_v30_update.sql →
--               jaksim301_v31_update.sql → 이 파일
--   두 번 실행해도 안전합니다 (create or replace / add column if not exists).
--
--   1) jaksim_room.w_token 추가 (가족 증인 열쇠)
--   2) jaksim__role : 증인 열쇠도 역할 'witness' 로 인정 (읽기 전용)
--   3) jaksim_create_room_v32 : 방을 만들 때 증인 열쇠까지 함께 등록
--   4) jaksim_set_witness : 나중에 부모가 증인 열쇠를 등록·교체
--   5) jaksim_push_v32 : 새 이벤트(approve·approve_undo·wish_used·witness_note·letter)를
--      역할별로 검사해 저장하고, 기존 이벤트는 v3.1 의 jaksim_push 에 그대로 맡긴다.
--   6) 통계 이벤트·인덱스 보강
--
--   앱은 SQL 을 아직 실행하지 않았어도 그대로 동작합니다:
--     · 승인·소원권·편지는 이 기기에 먼저 남고, 서버가 받지 않으면 화면에 알립니다.
--     · 가족 증인 링크는 서버 설정 전까지 열리지 않고, 계약 요약 복사로 대신 안내합니다.
-- ============================================================

-- 1) 증인 열쇠 열 -------------------------------------------------
alter table public.jaksim_room add column if not exists w_token text;
comment on column public.jaksim_room.w_token is '가족 증인 읽기 전용 열쇠 (v3.2) — 앱의 ?role=witness#k= 링크로만 전달';

-- 2) 토큰 → 역할 : challenger | sponsor | witness | null --------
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
  v_w text;
begin
  if p_base is null or p_token is null or p_token !~ '^[A-Za-z0-9_-]{24,64}$' then
    return null;
  end if;
  select c_token, s_token, w_token into v_c, v_s, v_w from public.jaksim_room where id = p_base;
  if v_c is not null and p_token = v_c then return 'challenger'; end if;
  if v_s is not null and p_token = v_s then return 'sponsor'; end if;
  if v_w is not null and p_token = v_w then return 'witness'; end if;
  return null;
end;
$$;
revoke all on function public.jaksim__role(text, text) from public, anon, authenticated;

-- 2-1) 읽기 : 증인은 계약서·기록만 보고 사진 행은 읽지 못한다 -------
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
  select (c_token is null) into v_unclaimed from public.jaksim_room where id = v_base;
  if v_unclaimed then
    return jsonb_build_object('ok', false, 'err', 'unclaimed');
  end if;
  v_role := public.jaksim__role(v_base, p_token);
  if v_role is null then
    return jsonb_build_object('ok', false, 'err', 'denied');
  end if;
  /* 증인은 사진을 보지 않는다 (사진 행 읽기 거부) */
  if v_role = 'witness' and p_room <> v_base then
    return jsonb_build_object('ok', false, 'err', 'denied');
  end if;
  select ops into v_ops from public.jaksim_room where id = p_room;
  return jsonb_build_object('ok', true, 'role', v_role, 'ops', coalesce(v_ops, '[]'::jsonb));
end;
$$;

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
  if v_role = 'witness' and p_room <> v_base then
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
grant execute on function public.jaksim_pull(text, text) to anon, authenticated;
grant execute on function public.jaksim_pull_since(text, text, bigint) to anon, authenticated;

-- 3) 방 만들기 + 증인 열쇠 --------------------------------------
create or replace function public.jaksim_create_room_v32(p_room text, p_c text, p_s text, p_w text, p_ops jsonb)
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
  if p_room is null or p_room !~ '^[a-z0-9]{4,64}$' then
    return jsonb_build_object('ok', false, 'err', 'bad_room');
  end if;
  if p_c is null or p_s is null
     or p_c !~ '^[A-Za-z0-9_-]{24,64}$' or p_s !~ '^[A-Za-z0-9_-]{24,64}$' or p_c = p_s then
    return jsonb_build_object('ok', false, 'err', 'bad_token');
  end if;
  if p_w is not null then
    if p_w !~ '^[A-Za-z0-9_-]{24,64}$' or p_w = p_c or p_w = p_s then
      return jsonb_build_object('ok', false, 'err', 'bad_token');
    end if;
  end if;
  if p_ops is null or jsonb_typeof(p_ops) <> 'array' or jsonb_array_length(p_ops) > 40 then
    return jsonb_build_object('ok', false, 'err', 'shape');
  end if;
  if octet_length(p_ops::text) > 300000 then
    return jsonb_build_object('ok', false, 'err', 'too_big');
  end if;

  -- 학원·학교 와이파이: 같은 IP 시간당 60개, 전체 시간당 600개 (v3.1 과 같음)
  v_key := 'c:' || md5(public.jaksim__ip());
  delete from public.jaksim_rate where at < now() - interval '1 day';
  select count(*) into v_mine from public.jaksim_rate where k = v_key and at > now() - interval '1 hour';
  select count(*) into v_all  from public.jaksim_rate where k like 'c:%' and at > now() - interval '1 hour';
  if v_mine >= 60 or v_all >= 600 then
    return jsonb_build_object('ok', false, 'err', 'slow_down');
  end if;

  insert into public.jaksim_room (id, c_token, s_token, w_token, ops)
  values (p_room, p_c, p_s, p_w, p_ops)
  on conflict (id) do nothing;
  if not found then
    return jsonb_build_object('ok', false, 'err', 'exists');
  end if;

  insert into public.jaksim_rate (k) values (v_key);
  return jsonb_build_object('ok', true, 'witness', p_w is not null);
end;
$$;

-- 4) 나중에 증인 열쇠 등록 (부모 열쇠 필요 · IP 시간당 10회) ----
create or replace function public.jaksim_set_witness(p_room text, p_token text, p_w text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_base text;
  v_role text;
  v_key  text;
  v_n    int;
begin
  if p_room is null or p_room !~ '^[a-z0-9]{4,64}$'
     or p_w is null or p_w !~ '^[A-Za-z0-9_-]{24,64}$' then
    return jsonb_build_object('ok', false, 'err', 'denied');
  end if;
  v_base := split_part(p_room, '~', 1);
  v_role := public.jaksim__role(v_base, p_token);
  if v_role is distinct from 'sponsor' then
    return jsonb_build_object('ok', false, 'err', 'denied');
  end if;

  v_key := 's:' || md5(public.jaksim__ip());
  delete from public.jaksim_rate where at < now() - interval '1 day';
  select count(*) into v_n from public.jaksim_rate where k = v_key and at > now() - interval '1 hour';
  if v_n >= 10 then
    return jsonb_build_object('ok', false, 'err', 'slow_down');
  end if;
  insert into public.jaksim_rate (k) values (v_key);

  update public.jaksim_room set w_token = p_w, updated_at = now() where id = v_base;
  if not found then
    return jsonb_build_object('ok', false, 'err', 'denied');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- 5) 새 이벤트 저장 — 기존 push 에 위임 --------------------------
create or replace function public.jaksim_push_v32(p_room text, p_token text, p_ops jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_base   text;
  v_role   text;
  v_ops    jsonb;
  v_new    jsonb := '[]'::jsonb;
  v_old    jsonb := '[]'::jsonb;
  v_o      jsonb;
  v_k      text;
  v_date   text;
  v_note   text;
  v_added  int := 0;
  v_drop   int := 0;
  v_n      int;
  v_now    bigint := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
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

  -- 사진 행·기존 이벤트는 v3.1 push 에 그대로 맡긴다
  if p_room <> v_base then
    return public.jaksim_push(p_room, p_token, p_ops);
  end if;

  for v_o in select * from jsonb_array_elements(p_ops) loop
    if jsonb_typeof(v_o) <> 'object' or coalesce(length(v_o->>'id'), 0) not between 1 and 64 then
      v_drop := v_drop + 1; continue;
    end if;
    v_k := v_o->>'k';
    if v_k is null or v_k not in ('approve', 'approve_undo', 'wish_used', 'witness_note', 'letter') then
      v_old := v_old || jsonb_build_array(v_o);
      continue;
    end if;
    v_new := v_new || jsonb_build_array(v_o);
  end loop;

  if jsonb_array_length(v_new) > 0 then
    select ops into v_ops from public.jaksim_room where id = v_base for update;
    if not found then
      return jsonb_build_object('ok', false, 'err', 'denied');
    end if;
    v_ops := coalesce(v_ops, '[]'::jsonb);

    for v_o in select * from jsonb_array_elements(v_new) loop
      v_k := v_o->>'k';
      -- 이미 있는 id 는 건너뜀
      if exists (select 1 from jsonb_array_elements(v_ops) e where e->>'id' = v_o->>'id') then
        continue;
      end if;

      if v_k = 'approve' or v_k = 'approve_undo' then
        if v_role <> 'sponsor' then v_drop := v_drop + 1; continue; end if;
        v_date := v_o->>'date';
        if v_date is null or v_date !~ '^\d{4}-\d{2}-\d{2}$' then v_drop := v_drop + 1; continue; end if;
        -- 인증한 날에만 확인 도장 (오늘 ±1일)
        if v_k = 'approve' and not exists (
          select 1 from jsonb_array_elements(v_ops) e
           where e->>'k' = 'check' and e->>'date' = v_date
        ) then
          v_drop := v_drop + 1; continue;
        end if;
        if abs(v_date::date - (now() at time zone 'Asia/Seoul')::date) > 1 then
          v_drop := v_drop + 1; continue;
        end if;
        v_o := v_o || jsonb_build_object('r', v_role, 'ts', v_now);
      elsif v_k = 'wish_used' then
        if v_role <> 'sponsor' then v_drop := v_drop + 1; continue; end if;
        begin
          if coalesce(v_o->>'n', '') !~ '^[0-9]{1,2}$' then v_drop := v_drop + 1; continue; end if;
          v_n := (v_o->>'n')::int;
        exception when others then v_drop := v_drop + 1; continue;
        end;
        if v_n not between 1 and 9 then v_drop := v_drop + 1; continue; end if;
        select count(*) into v_n from jsonb_array_elements(v_ops) e where e->>'k' = 'wish_used';
        if coalesce(v_n, 0) >= 50 then v_drop := v_drop + 1; continue; end if;
        v_o := v_o || jsonb_build_object('r', v_role, 'ts', v_now);
      elsif v_k = 'witness_note' then
        if v_role <> 'witness' then v_drop := v_drop + 1; continue; end if;
        v_note := btrim(coalesce(v_o->>'note', ''));
        if length(v_note) not between 1 and 40 then v_drop := v_drop + 1; continue; end if;
        select count(*) into v_n from jsonb_array_elements(v_ops) e where e->>'k' = 'witness_note';
        if coalesce(v_n, 0) >= 200 then v_drop := v_drop + 1; continue; end if;
        v_o := jsonb_build_object('id', v_o->>'id', 'k', 'witness_note', 'note', v_note, 't', v_now, 'r', 'witness', 'ts', v_now);
      elsif v_k = 'letter' then
        if v_role <> 'challenger' then v_drop := v_drop + 1; continue; end if;
        v_note := btrim(coalesce(v_o->>'text', ''));
        if length(v_note) not between 1 and 200 then v_drop := v_drop + 1; continue; end if;
        if exists (select 1 from jsonb_array_elements(v_ops) e where e->>'k' = 'letter') then
          v_drop := v_drop + 1; continue;
        end if;
        v_o := jsonb_build_object('id', v_o->>'id', 'k', 'letter', 'text', v_note, 't', v_now, 'r', v_role, 'ts', v_now);
      end if;

      v_ops := v_ops || jsonb_build_array(v_o);
      v_added := v_added + 1;
    end loop;

    if v_added > 0 then
      -- 방 하나가 너무 커지지 않게 (앱 상한 1.2MB)
      if octet_length(v_ops::text) > 1200000 then
        return jsonb_build_object('ok', false, 'err', 'too_big');
      end if;
      update public.jaksim_room set ops = v_ops, updated_at = now() where id = v_base;
    end if;
  end if;

  if jsonb_array_length(v_old) > 0 then
    declare
      r jsonb;
    begin
      r := public.jaksim_push(p_room, p_token, v_old);
      if r ? 'added' then v_added := v_added + coalesce((r->>'added')::int, 0); end if;
      if r ? 'dropped' then v_drop := v_drop + coalesce((r->>'dropped')::int, 0); end if;
      if coalesce((r->>'ok')::boolean, false) is not true and v_added = 0 then
        return r;
      end if;
    end;
  end if;

  return jsonb_build_object('ok', true, 'added', v_added, 'dropped', v_drop);
end;
$$;

revoke all on function public.jaksim_create_room_v32(text, text, text, text, jsonb) from public;
revoke all on function public.jaksim_set_witness(text, text, text) from public;
revoke all on function public.jaksim_push_v32(text, text, jsonb) from public;
grant execute on function public.jaksim_create_room_v32(text, text, text, text, jsonb) to anon, authenticated;
grant execute on function public.jaksim_set_witness(text, text, text) to anon, authenticated;
grant execute on function public.jaksim_push_v32(text, text, jsonb) to anon, authenticated;

-- 6) 통계 이벤트에 v3.2 항목 추가 --------------------------------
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
    'amend_propose', 'amend_accept', 'export_csv', 'print_contract', 'faq_open',
    'ping', 'pause_req', 'pause_ok', 'report', 'reward_photo', 'album_print', 'cardnews',
    'js_error', 'class_card', 'ab_b', 'room_delete',
    /* v3.2 */
    'approve', 'approve_undo', 'wish_used', 'witness_note', 'witness_invite', 'letter', 'team_link'
  ) then
    return jsonb_build_object('ok', false);
  end if;
  if v_ref !~ '^[a-z0-9_-]{0,16}$' then v_ref := 'other'; end if;
  v_key := 't:' || md5(public.jaksim__ip());
  delete from public.jaksim_rate where at < now() - interval '1 day';
  select count(*) into v_n from public.jaksim_rate where k = v_key and at > now() - interval '1 hour';
  if v_n >= 3000 then return jsonb_build_object('ok', false, 'err', 'slow_down'); end if;
  insert into public.jaksim_rate (k) values (v_key);
  insert into public.jaksim_stat (day, ev, ref, n)
  values ((now() at time zone 'Asia/Seoul')::date, p_ev, v_ref, 1)
  on conflict (day, ev, ref) do update set n = public.jaksim_stat.n + 1;
  return jsonb_build_object('ok', true);
end;
$$;
grant execute on function public.jaksim_track(text, text) to anon, authenticated;

-- 7) 인덱스 — 오래된 방·사진 행 정리와 목록 조회가 느려지지 않게 ------
create index if not exists jaksim_room_updated_at on public.jaksim_room (updated_at desc);
create index if not exists jaksim_room_photo_rows on public.jaksim_room (id text_pattern_ops) where id like '%~p~%';
create index if not exists jaksim_rate_k_at_v32 on public.jaksim_rate (k, at desc);

-- 8) 확인용 ------------------------------------------------------
-- select column_name from information_schema.columns
--  where table_schema='public' and table_name='jaksim_room' and column_name='w_token';
-- select public.jaksim__role('방번호', '증인열쇠');   -- witness 가 나오면 정상
