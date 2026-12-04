-- ============================================================
-- 작심삼공일 v3.1 — 학원·학교 와이파이 대응 + 통계 자동 압축
--   실행 순서 : jaksim301_v24_secure.sql → jaksim301_v30_update.sql → 이 파일
--   두 번 실행해도 안전합니다 (create or replace).
--
--   1) 방 만들기 : 같은 IP 시간당 20 → 60
--      학원 설명회에서 30가정이 같은 와이파이로 동시에 만들면 21번째부터 막히던 문제
--      (전체 시간당 600 상한은 그대로)
--   2) 익명 통계 : 같은 IP 시간당 600 → 3000 (같은 이유 · 통계만 버려지고 앱은 정상)
--   3) pg_cron 이 켜져 있으면 매월 1일 04:00(UTC)에 통계 압축 예약 (없으면 건너뜀)
-- ============================================================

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

  -- 속도 제한 : 같은 IP 시간당 60개(v3.1 · 학원·학교 와이파이는 여러 가정이 한 IP), 전체 시간당 600개
  v_key := 'c:' || md5(public.jaksim__ip());
  delete from public.jaksim_rate where at < now() - interval '1 day';
  select count(*) into v_mine from public.jaksim_rate where k = v_key and at > now() - interval '1 hour';
  /* v2.8.1 : 전체 상한은 '방 만들기' 기록(c:)만 센다 — 통계(t:)·되찾기(cl:) 기록까지 세면
     홈 방문 600번만으로 모든 사람의 계약 만들기가 막혔다 */
  select count(*) into v_all  from public.jaksim_rate where k like 'c:%' and at > now() - interval '1 hour';
  if v_mine >= 60 or v_all >= 600 then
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
    /* v3.0 */
    'ping', 'pause_req', 'pause_ok', 'report', 'reward_photo', 'album_print', 'cardnews',
    'js_error', 'class_card', 'ab_b', 'room_delete'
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

grant execute on function public.jaksim_create_room(text, text, text, jsonb) to anon, authenticated;
grant execute on function public.jaksim_track(text, text) to anon, authenticated;

-- 통계 자동 압축 (pg_cron 확장이 있을 때만 · Supabase: Database > Extensions > pg_cron)
do $do$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    begin
      perform cron.unschedule('jaksim-compact');
    exception when others then null;
    end;
    perform cron.schedule('jaksim-compact', '0 4 1 * *', 'select public.jaksim_compact(90)');
    raise notice 'jaksim-compact 예약 완료';
  else
    raise notice 'pg_cron 없음 — 통계 압축은 select public.jaksim_compact(90); 으로 직접 실행';
  end if;
end;
$do$;
