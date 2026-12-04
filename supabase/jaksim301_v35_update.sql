-- ============================================================
-- 작심삼공일 v3.5 — 증인 링크 기한 연장 · 복구 코드 상태 확인
--   기반 버전 : v3.4 (이 파일은 아래 순서를 전제로 합니다)
--   실행 순서 : jaksim301_v24_secure.sql → v30 → v31 → v32 → v33 → v34 → 이 파일
--   두 번 실행해도 안전합니다 (create or replace).
--
--   1) jaksim_witness_extend : 부모가 증인 링크 기한을 60일 더 늘린다.
--      · 부모(응원자) 열쇠만 · 해제된 링크는 늘릴 수 없음 · IP당 1시간 10번
--      · 늘린 뒤에도 만료일은 '오늘 + 400일'을 넘지 않는다 (서버가 기한을 확인)
--   2) jaksim_recovery_info : 복구 코드가 만들어져 있는지·언제 만들었는지.
--      · 다른 기기에서 만든 코드도 알 수 있어, 새 코드로 덮어쓰기 전에 알려 줄 수 있다.
--      · 코드 자체(해시)는 돌려주지 않는다.
--
--   앱은 이 SQL 이 없어도 그대로 동작합니다 (해당 안내만 '서버 준비 중').
-- ============================================================

-- 1) 증인 링크 기한 연장 ------------------------------------------------
create or replace function public.jaksim_witness_extend(
  p_room text, p_token text, p_id bigint, p_days int default 60)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_key text;
  v_n   int;
  v_new timestamptz;
  v_add int;
begin
  if p_room is null or p_room !~ '^[a-z0-9]{4,64}$' or p_id is null or p_id <= 0 then
    return jsonb_build_object('ok', false, 'err', 'denied');
  end if;
  /* 증인 링크는 부모만 관리한다 */
  if public.jaksim__role(p_room, p_token) is distinct from 'sponsor' then
    return jsonb_build_object('ok', false, 'err', 'denied');
  end if;
  v_key := 'we:' || md5(public.jaksim__ip());
  delete from public.jaksim_rate where at < now() - interval '1 day';
  select count(*) into v_n from public.jaksim_rate where k = v_key and at > now() - interval '1 hour';
  if v_n >= 10 then return jsonb_build_object('ok', false, 'err', 'slow_down'); end if;
  insert into public.jaksim_rate (k) values (v_key);

  v_add := least(greatest(coalesce(p_days, 60), 1), 400);
  /* 이미 지난 링크는 오늘부터, 남은 링크는 그 기한에 더한다. 400일을 넘기지 않는다 */
  update public.jaksim_witness
     set expires_at = least(now() + interval '400 days',
                            greatest(coalesce(expires_at, now()), now()) + make_interval(days => v_add))
   where room = p_room and id = p_id and revoked_at is null
   returning expires_at into v_new;
  if v_new is null then return jsonb_build_object('ok', false, 'err', 'not_found'); end if;
  return jsonb_build_object('ok', true, 'expires', floor(extract(epoch from v_new) * 1000)::bigint);
end;
$$;
revoke all on function public.jaksim_witness_extend(text, text, bigint, int) from public, anon, authenticated;

-- 2) 복구 코드 상태 (코드 자체는 돌려주지 않는다) ------------------------
create or replace function public.jaksim_recovery_info(p_room text, p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_at timestamptz;
begin
  if p_room is null or p_room !~ '^[a-z0-9]{4,64}$' then
    return jsonb_build_object('ok', false, 'err', 'denied');
  end if;
  if public.jaksim__role(p_room, p_token) is distinct from 'sponsor' then
    return jsonb_build_object('ok', false, 'err', 'denied');
  end if;
  select created_at into v_at from public.jaksim_recovery where room = p_room;
  return jsonb_build_object('ok', true,
    'has', v_at is not null,
    'at', case when v_at is null then null else floor(extract(epoch from v_at) * 1000)::bigint end);
end;
$$;
revoke all on function public.jaksim_recovery_info(text, text) from public, anon, authenticated;

-- 앱(익명 열쇠)이 부를 수 있게 — 권한 확인은 함수 안에서 토큰으로 한다
grant execute on function public.jaksim_witness_extend(text, text, bigint, int) to anon, authenticated;
grant execute on function public.jaksim_recovery_info(text, text) to anon, authenticated;
