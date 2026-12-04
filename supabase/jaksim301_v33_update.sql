-- ============================================================
-- 작심삼공일 v3.3 — 예전 공개 표 잠금 · 자동 파기 · 증인 호칭
--   기반 버전 : v3.2 (이 파일은 아래 순서를 전제로 합니다 — 안심핑 검토 #38)
--   실행 순서 : jaksim301_v24_secure.sql → jaksim301_v30_update.sql →
--               jaksim301_v31_update.sql → jaksim301_v32_update.sql → 이 파일
--   두 번 실행해도 안전합니다.
--
--   1) 예전 표 jaksim301_rooms : 데모 읽기 정책까지 지우고 익명·로그인 권한 전부 회수
--      (v3.3 앱은 이 표를 전혀 쓰지 않습니다 — 데모는 기기 안 데이터)
--   2) jaksim_purge(p_days) : 마지막 기록 뒤 p_days(기본 400일 ≈ 계약 종료 + 1년) 지난 방과
--      그 방의 사진 행을 지운다. pg_cron 이 있으면 매일 04:20(UTC) 자동 실행
--   3) jaksim_push_v32 : 증인 한마디에 호칭(who, 1~8자) 저장
--   4) jaksim_track : v3.3 통계 이벤트(손주 자랑·QR 카드 인쇄·추가 조항) 추가
-- ============================================================

-- 1) 예전 공개 표 잠금 --------------------------------------------
do $do$
declare
  p record;
begin
  if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'jaksim301_rooms') then
    execute 'alter table public.jaksim301_rooms enable row level security';
    execute 'drop policy if exists jaksim301_public_all on public.jaksim301_rooms';
    execute 'drop policy if exists jaksim301_demo_read  on public.jaksim301_rooms';
    /* 이름을 모르는 정책(대시보드에서 만든 것)까지 전부 삭제 */
    for p in select policyname from pg_policies where schemaname = 'public' and tablename = 'jaksim301_rooms' loop
      execute format('drop policy if exists %I on public.jaksim301_rooms', p.policyname);
    end loop;
    execute 'revoke all on table public.jaksim301_rooms from anon, authenticated';
    raise notice 'jaksim301_rooms : 익명 접근 전부 회수';
  end if;
end;
$do$;

-- 2) 자동 파기 -----------------------------------------------------
create or replace function public.jaksim_purge(p_days int default 400)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_days int := greatest(coalesce(p_days, 400), 60);   -- 실수로 0을 넣어도 60일 아래로는 지우지 않는다
  v_n    int;
begin
  with old as (
    select id from public.jaksim_room
     where position('~' in id) = 0
       and updated_at < now() - make_interval(days => v_days)
  ), del as (
    delete from public.jaksim_room r
     where split_part(r.id, '~', 1) in (select id from old)
        or (position('~' in r.id) > 0
            and r.updated_at < now() - make_interval(days => v_days)
            and not exists (select 1 from public.jaksim_room b where b.id = split_part(r.id, '~', 1)))
    returning 1
  )
  select count(*) into v_n from del;
  delete from public.jaksim_rate where at < now() - interval '7 days';
  return v_n;
end;
$$;
revoke all on function public.jaksim_purge(int) from public, anon, authenticated;

do $do$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    begin perform cron.unschedule('jaksim-purge'); exception when others then null; end;
    perform cron.schedule('jaksim-purge', '20 4 * * *', 'select public.jaksim_purge(400)');
    raise notice 'jaksim-purge 예약 완료 (매일 04:20 UTC)';
  else
    raise notice 'pg_cron 없음 — 자동 파기는 select public.jaksim_purge(400); 으로 직접 실행';
  end if;
end;
$do$;

-- 3) 증인 호칭 -----------------------------------------------------
create or replace function public.jaksim_push_v32(p_room text, p_token text, p_ops jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_who  text;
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
        /* v3.3 : 증인 호칭(할머니·이모 …) 1~8자 — 글자·숫자·공백만, 없으면 '가족' */
        v_who := btrim(coalesce(v_o->>'who', ''));
        if v_who !~ '^[가-힣A-Za-z0-9 ]{1,8}$' then v_who := '가족'; end if;
        v_o := jsonb_build_object('id', v_o->>'id', 'k', 'witness_note', 'note', v_note, 'who', v_who, 't', v_now, 'r', 'witness', 'ts', v_now);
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

grant execute on function public.jaksim_push_v32(text, text, jsonb) to anon, authenticated;

-- 4) 통계 이벤트 -------------------------------------------------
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
    'approve', 'approve_undo', 'wish_used', 'witness_note', 'witness_invite', 'letter', 'team_link',
    /* v3.3 */ 'witness_brag', 'qr_print', 'split_set', 'tiers_on', 'match_on', 'pledge_on', 'calm_share'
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
