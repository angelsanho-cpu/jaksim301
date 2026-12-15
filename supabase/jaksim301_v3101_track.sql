/* 작심삼공일 v3.10.1 — 통계 이벤트 2개 추가 (adult_open : 홈에서 '어른 계약 보기'를 누름 · pack_adult : 어른 대상 칩을 고름)
   앱은 이 SQL이 없어도 그대로 동작해요(서버가 모르는 이벤트는 조용히 버림). 적용은 산뚜기가 Supabase SQL Editor에서.
   v3.9b_track.sql 과 같은 함수 본문 + 허용 목록 2개 추가뿐이에요. */
-- ============================================================
-- 작심삼공일 v3.9b — 통계 이벤트 3개 추가 (밍기적 생태계 링크 클릭)
--   eco_test   : 증명서 카드 아래 '부모가 읽는 1분 점검' → minggi-test/?ref=cert
--   eco_chores : 정산 하단 '다음 30일은 집안일 맞춤도로'   → chores/?ref=settle
--   eco_blog   : 계약서 탭 메뉴 '밍기적약사의 혼잣말'      → 네이버 블로그
--
-- 적용 : 산뚜기 (최신 DB 와 대조 후). 바뀌는 건 jaksim_track 의 허용 목록 한 줄뿐이다.
--   · 이 함수의 마지막 정의는 supabase/jaksim301_v34_update.sql 이고, 아래 본문은 그것과 같고 허용 목록만 늘었다.
--   · 적용 전 라이브 본문이 v34 와 같은지 확인:
--       select md5(prosrc) from pg_proc where proname = 'jaksim_track';
--   · 적용 뒤 확인 (> 0 이면 반영):
--       select position('eco_test' in prosrc) from pg_proc where proname = 'jaksim_track';
--       select ev, sum(n) from public.jaksim_stat where ev like 'eco_%' group by ev;
--
-- 이 SQL 이 적용되기 전에도 앱은 정상 동작한다 — 서버가 모르는 이벤트는 {ok:false} 로 조용히 버린다.
-- 개인정보 : 이름·전화·방 번호 없이 '날짜 · 이벤트 · ref' 횟수만 쌓인다 (기존과 동일).
-- ============================================================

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
    /* v3.3 */ 'witness_brag', 'qr_print', 'split_set', 'tiers_on', 'match_on', 'pledge_on', 'calm_share',
    /* v3.4 */ 'push_on', 'push_off', 'recovery_set', 'recover', 'witness_add', 'witness_revoke', 'tree_leaf',
    /* v3.9b */ 'eco_test', 'eco_chores', 'eco_blog',
    /* v3.10.1 */ 'adult_open', 'pack_adult'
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
