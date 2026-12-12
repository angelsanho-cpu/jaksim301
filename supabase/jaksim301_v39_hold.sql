-- ============================================================
-- 작심삼공일 v3.9c — 보류권 (계약당 1회 · 사과 한마디로 해제) + 통계 3개
--
--   hold     : 아이(challenger)가 그날 확인 도장을 보류한다.
--              조건 = 부모 약속(config.v.pledge)이 있는 계약 · 계약당 1번 · 그날 check 가 있음
--                     · 날짜는 check/skip/undo 와 같은 규칙 (계약 기간 안 · 한국 시각 오늘 ±1일 · offT 24시간)
--              저장 = {k, id, t, date, note(40자)} 만 남긴다 (모르는 키는 버림)
--   hold_off : 부모(sponsor)의 사과 한마디. 보류한 날짜와 같을 때만 · 한 번만 · note 1~40자 필수
--   통계     : jaksim_track 에 'hold', 'hold_off', 'week_card'
--
-- 적용 : 산뚜기 (최신 DB 와 대조 후). Supabase SQL Editor 에 전체 붙여넣고 Run. 여러 번 실행해도 안전.
--   · jaksim_push 의 마지막 정의는 supabase/jaksim301_v30_update.sql 이다.
--     아래 본문은 그것과 같고, (1) 허용 목록 두 줄 (2) 날짜 검사에 'hold' (3) hold/hold_off 분기 만 늘었다.
--   · jaksim_track 은 jaksim301_v39b_track.sql(적용됨) 본문에 세 이벤트만 더했다.
--   · 적용 전 라이브 본문 확인 (v30 / v39b 와 같아야 한다):
--       select proname, md5(prosrc) from pg_proc where proname in ('jaksim_push', 'jaksim_track');
--     레포 SQL 을 순서대로(rooms → v22 … v35 → v39b) 적용한 로컬 Postgres 16 에서 나온 값:
--       jaksim_push  = 47b6f05b1c7cc1c0bf6c609f63f28e55
--       jaksim_track = dae29740bf91ea33b6649c43324d581f
--     값이 다르면 라이브에 레포에 없는 변경이 있다는 뜻 → 적용하지 말고 먼저 대조.
--   · 로컬 Postgres 16 에서 12개 경우를 검증함 (docs/V39_REPORT.md v3.9c 절).
--   · 적용 뒤 확인 (둘 다 > 0 이면 반영):
--       select position('hold_off' in prosrc) from pg_proc where proname = 'jaksim_push';
--       select position('week_card' in prosrc) from pg_proc where proname = 'jaksim_track';
--
-- 이 SQL 이 적용되기 전 앱(v3.9.2)을 배포하면 : hold/hold_off 가 서버에서 dropped 로 버려져
--   다른 기기에서 보류가 안 보인다 → 반드시 이 SQL 적용 → 확인 → 앱 배포 순서.
-- 확인 도장(approve)은 jaksim_push_v32 가 받는다. 보류 중 도장 막기는 앱에서 하고,
--   서버는 막지 않는다 (보류는 관계 규칙이지 보안 경계가 아니다 · 돈·정산에 영향 없음).
-- 개인정보 : 새로 저장되는 것은 날짜와 40자 메모뿐. 통계는 '날짜 · 이벤트 · ref' 횟수만.
-- ============================================================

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
  /* v3.0 */
  v_pause_n int;
  v_pause_ok int;
  v_end     date;
  v_pref    text;
  v_off     bigint;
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
    /* v3.0 : 사진 행도 쉼표로 늘어난 끝 날짜까지 허용한다 */
    select count(*) into v_pause_ok from jsonb_array_elements(
      coalesce((select ops from public.jaksim_room where id = v_base), '[]'::jsonb)) e
     where e->>'k' = 'pause_ok';
    if v_start is not null then
      v_end := v_start::date + 29 + 3 * coalesce(v_pause_ok, 0);
    end if;
    begin
      if v_end is not null and (v_date::date < v_start::date or v_date::date > v_end) then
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

  /* v3.0 : 두 사람이 동의한 3일 쉼표만큼 계약 끝이 미뤄진다 */
  select count(*) into v_pause_ok from jsonb_array_elements(v_ops) e where e->>'k' = 'pause_ok';
  if v_start is not null then
    v_end := v_start::date + 29 + 3 * coalesce(v_pause_ok, 0);
  end if;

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
                                            'amend_propose', 'amend_accept', 'amend_reject',
                                            'pause_req', 'pause_ok', 'pause_no', 'report',
                                            /* v3.9c */ 'hold'))
      or (v_role = 'sponsor'    and v_k in ('reward', 'reward-undo', 'consent', 'reset', 'nudge', 'sign', 'cheer',
                                            'amend_propose', 'amend_accept', 'amend_reject',
                                            'ping', 'pause_req', 'pause_ok', 'pause_no', 'report', 'reward_photo',
                                            /* v3.9c */ 'hold_off'))
    ) then
      v_dropped := v_dropped + 1; continue;
    end if;

    -- 날짜가 있는 기록은 계약 기간(30일) 안이어야 한다
    if v_k in ('check', 'skip', 'undo', 'hold') then   /* v3.9c : 보류도 오늘(±1일)·계약 기간 안만 */
      v_date := v_o->>'date';
      if v_date is null or v_date !~ '^\d{4}-\d{2}-\d{2}$' then
        v_dropped := v_dropped + 1; continue;
      end if;
      begin
        if v_end is not null
           and (v_date::date < v_start::date or v_date::date > v_end) then
          v_dropped := v_dropped + 1; continue;
        end if;
        if abs(v_date::date - (now() at time zone 'Asia/Seoul')::date) > 1 then
          /* v3.0 : 오프라인에서 찍은 기록은 찍은 시각(offT)이 24시간 안이고 그 날짜와 같으면 받는다 */
          v_off := null;
          begin
            if (v_o ? 'offT') and coalesce(v_o->>'offT', '') ~ '^[0-9]{10,16}$' then
              v_off := (v_o->>'offT')::bigint;
            end if;
          exception when others then v_off := null;
          end;
          if v_off is null
             or abs(floor(extract(epoch from clock_timestamp()) * 1000)::bigint - v_off) > 86400000
             or v_date::date <> ((to_timestamp(v_off / 1000.0) at time zone 'Asia/Seoul')::date) then
            v_dropped := v_dropped + 1; continue;
          end if;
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

    /* ---------------- v3.0 이벤트 ---------------- */
    if v_k = 'ping' then
      if v_role <> 'sponsor' then v_dropped := v_dropped + 1; continue; end if;
      v_o := jsonb_build_object(
        'k', 'ping', 'id', v_o->>'id', 't', v_o->>'t',
        'note', left(coalesce(v_o->>'note', ''), 40),
        'kind', case when v_o->>'kind' = 'care' then 'care' else 'check' end);
    elsif v_k = 'pause_req' then
      select count(*) into v_pause_n from jsonb_array_elements(v_ops) e where e->>'k' = 'pause_req';
      if coalesce(v_pause_ok, 0) >= 1 or coalesce(v_pause_n, 0) >= 2 then v_dropped := v_dropped + 1; continue; end if;
      /* 답을 기다리는 제안이 있으면 새로 못 낸다 */
      if exists (select 1 from jsonb_array_elements(v_ops) e
                  where e->>'k' = 'pause_req'
                    and not exists (select 1 from jsonb_array_elements(v_ops) x
                                     where x ->> 'k' in ('pause_ok', 'pause_no') and x->>'ref' = e->>'id')) then
        v_dropped := v_dropped + 1; continue;
      end if;
      if (v_o->>'from') is distinct from (now() at time zone 'Asia/Seoul')::date::text then
        v_dropped := v_dropped + 1; continue;
      end if;
      v_o := jsonb_build_object('k', 'pause_req', 'id', v_o->>'id', 't', v_o->>'t', 'from', v_o->>'from', 'days', 3);
    elsif v_k in ('pause_ok', 'pause_no') then
      v_pref := v_o->>'ref';
      if v_pref is null or length(v_pref) not between 1 and 64 then v_dropped := v_dropped + 1; continue; end if;
      select e into v_prop from jsonb_array_elements(v_ops) e
       where e->>'k' = 'pause_req' and e->>'id' = v_pref limit 1;
      if v_prop is null then v_dropped := v_dropped + 1; continue; end if;
      if exists (select 1 from jsonb_array_elements(v_ops) e
                  where e->>'k' in ('pause_ok', 'pause_no') and e->>'ref' = v_pref) then
        v_dropped := v_dropped + 1; continue;
      end if;
      if v_k = 'pause_ok' then
        if coalesce(v_prop->>'r', '') = v_role then v_dropped := v_dropped + 1; continue; end if;
        if coalesce(v_pause_ok, 0) >= 1 then v_dropped := v_dropped + 1; continue; end if;
        v_pause_ok := 1;
      end if;
      v_o := jsonb_build_object('k', v_k, 'id', v_o->>'id', 't', v_o->>'t', 'ref', v_pref);
    elsif v_k = 'report' then
      if length(coalesce(v_o->>'reason', '')) not between 1 and 80 then v_dropped := v_dropped + 1; continue; end if;
      v_date := coalesce(v_o->>'date', '');
      if v_date <> '' then
        if v_date !~ '^\d{4}-\d{2}-\d{2}$' then v_dropped := v_dropped + 1; continue; end if;
        begin
          if v_end is not null and (v_date::date < v_start::date or v_date::date > v_end) then
            v_dropped := v_dropped + 1; continue;
          end if;
        exception when others then v_dropped := v_dropped + 1; continue;
        end;
      end if;
      v_o := jsonb_build_object('k', 'report', 'id', v_o->>'id', 't', v_o->>'t',
        'date', v_date, 'reason', left(v_o->>'reason', 80),
        'kind', case when v_o->>'kind' = 'record' then 'record' else 'photo' end);
    /* ---------------- v3.9c 보류권 ---------------- */
    elsif v_k = 'hold' then
      -- 아이만 · 부모 약속(pledge)이 있는 계약 · 계약당 1번 · 그날 인증이 있어야 한다
      if v_role <> 'challenger' then v_dropped := v_dropped + 1; continue; end if;
      if not exists (select 1 from jsonb_array_elements(v_ops) e
                      where e->>'k' = 'config' and coalesce(btrim(e->'v'->>'pledge'), '') <> '') then
        v_dropped := v_dropped + 1; continue;
      end if;
      if exists (select 1 from jsonb_array_elements(v_ops) e where e->>'k' = 'hold')
         or exists (select 1 from jsonb_array_elements(v_add) e where e->>'k' = 'hold') then
        v_dropped := v_dropped + 1; continue;
      end if;
      if not exists (select 1 from jsonb_array_elements(v_ops) e where e->>'k' = 'check' and e->>'date' = v_date)
         and not exists (select 1 from jsonb_array_elements(v_add) e where e->>'k' = 'check' and e->>'date' = v_date) then
        v_dropped := v_dropped + 1; continue;
      end if;
      v_o := jsonb_build_object('k', 'hold', 'id', v_o->>'id', 't', v_o->>'t',
        'date', v_date, 'note', left(coalesce(v_o->>'note', ''), 40));
    elsif v_k = 'hold_off' then
      -- 부모만 · 보류한 날짜와 같아야 · 한 번만 · 사과 한마디 1~40자
      if v_role <> 'sponsor' then v_dropped := v_dropped + 1; continue; end if;
      v_date := coalesce(v_o->>'date', '');
      if v_date !~ '^\d{4}-\d{2}-\d{2}$' then v_dropped := v_dropped + 1; continue; end if;
      if not exists (select 1 from jsonb_array_elements(v_ops) e where e->>'k' = 'hold' and e->>'date' = v_date) then
        v_dropped := v_dropped + 1; continue;
      end if;
      if exists (select 1 from jsonb_array_elements(v_ops) e where e->>'k' = 'hold_off')
         or exists (select 1 from jsonb_array_elements(v_add) e where e->>'k' = 'hold_off') then
        v_dropped := v_dropped + 1; continue;
      end if;
      if length(btrim(coalesce(v_o->>'note', ''))) not between 1 and 40 then
        v_dropped := v_dropped + 1; continue;
      end if;
      v_o := jsonb_build_object('k', 'hold_off', 'id', v_o->>'id', 't', v_o->>'t',
        'date', v_date, 'note', btrim(v_o->>'note'));
    elsif v_k = 'reward_photo' then
      if v_role <> 'sponsor' then v_dropped := v_dropped + 1; continue; end if;
      if coalesce(v_o->>'photo', '') !~ '^data:image/(jpeg|png|webp);base64,'
         or octet_length(coalesce(v_o->>'photo', '')) > 200000 then
        v_dropped := v_dropped + 1; continue;
      end if;
      v_o := jsonb_build_object('k', 'reward_photo', 'id', v_o->>'id', 't', v_o->>'t', 'photo', v_o->>'photo');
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

-- 권한은 v30 과 같다 (create or replace 는 기존 grant 를 유지한다)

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
    /* v3.9c */ 'hold', 'hold_off', 'week_card'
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
