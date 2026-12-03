-- ============================================================
-- 작심삼공일 v3.0 — 3일 쉼표 · 인증 요청 · 신고 · 보상 사진
--                  · 오프라인 인증 24시간 유예 · 통계 압축
-- ------------------------------------------------------------
-- · jaksim301_v24_secure.sql (v2.8.1) 위에 한 번 실행하면 됩니다.
--   여러 번 실행해도 안전합니다 (전부 create or replace / if not exists).
-- · 실행 위치: Supabase 대시보드 → SQL Editor → 전체 붙여넣고 Run
--   프로젝트: gamsung-portal (앱의 SUPA.url 과 같은 프로젝트)
--
-- v3.0에서 바뀐 것
--   1) 새 이벤트 : ping(부모의 인증 요청) · pause_req/pause_ok/pause_no(3일 쉼표)
--                  report(사진 신고·삭제 요청) · reward_photo(보상 전달 사진)
--   2) 3일 쉼표를 두 사람이 동의하면 계약 끝이 3일 미뤄진다
--      → 인증·사진의 날짜 범위도 그만큼 늘어난다 (한 계약에 한 번)
--   3) 오프라인에서 찍은 인증은 offT(찍은 시각)가 24시간 안이고 그 날짜와 같으면 받는다
--   4) 요청 IP 헤더에 cf-connecting-ip 도 함께 본다
--   5) 익명 통계 이벤트 목록에 v3.0 이벤트 추가
--   6) jaksim_compact(days) — 90일 지난 통계를 월 단위로 합쳐 표가 무한히 커지지 않게
-- ============================================================

-- 요청 IP : x-forwarded-for → cf-connecting-ip → x-real-ip (v3.0)
create or replace function public.jaksim__ip()
returns text
language plpgsql
stable
set search_path = public
as $$
declare
  v_ip text;
  v_h  json;
begin
  begin
    v_h := current_setting('request.headers', true)::json;
    v_ip := split_part(coalesce(
      v_h->>'x-forwarded-for',
      v_h->>'cf-connecting-ip',
      v_h->>'x-real-ip', ''), ',', 1);
  exception when others then
    v_ip := '';
  end;
  return coalesce(nullif(trim(v_ip), ''), 'unknown');
end;
$$;
revoke all on function public.jaksim__ip() from public, anon, authenticated;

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
                                            'pause_req', 'pause_ok', 'pause_no', 'report'))
      or (v_role = 'sponsor'    and v_k in ('reward', 'reward-undo', 'consent', 'reset', 'nudge', 'sign', 'cheer',
                                            'amend_propose', 'amend_accept', 'amend_reject',
                                            'ping', 'pause_req', 'pause_ok', 'pause_no', 'report', 'reward_photo'))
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

-- 익명 통계 : v3.0 이벤트 추가 (이름·자유 문구는 받지 않는다)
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
  if v_n >= 600 then return jsonb_build_object('ok', false, 'err', 'slow_down'); end if;
  insert into public.jaksim_rate (k) values (v_key);
  insert into public.jaksim_stat (day, ev, ref, n)
  values ((now() at time zone 'Asia/Seoul')::date, p_ev, v_ref, 1)
  on conflict (day, ev, ref) do update set n = public.jaksim_stat.n + 1;
  return jsonb_build_object('ok', true);
end;
$$;

-- ------------------------------------------------------------
-- 통계 압축 : 90일 지난 일별 통계를 월 단위로 합친다 (v3.0)
--   운영자가 한 달에 한 번 실행하거나 pg_cron 으로 돌린다.
--   select public.jaksim_compact(90);
--   select cron.schedule('jaksim-compact', '0 4 1 * *', 'select public.jaksim_compact(90)');
-- ------------------------------------------------------------
create table if not exists public.jaksim_stat_month (
  mon date not null,
  ev  text not null,
  ref text not null default '',
  n   bigint not null default 0,
  primary key (mon, ev, ref)
);
alter table public.jaksim_stat_month enable row level security;
revoke all on table public.jaksim_stat_month from anon, authenticated;

create or replace function public.jaksim_compact(p_days int default 90)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_moved int;
  v_left  int;
begin
  if p_days is null or p_days < 30 then
    return jsonb_build_object('ok', false, 'err', 'bad_days');
  end if;
  insert into public.jaksim_stat_month (mon, ev, ref, n)
  select date_trunc('month', day)::date, ev, ref, sum(n)
    from public.jaksim_stat
   where day < (now() at time zone 'Asia/Seoul')::date - p_days
   group by 1, 2, 3
  on conflict (mon, ev, ref) do update set n = public.jaksim_stat_month.n + excluded.n;
  get diagnostics v_moved = row_count;

  delete from public.jaksim_stat
   where day < (now() at time zone 'Asia/Seoul')::date - p_days;
  get diagnostics v_left = row_count;
  delete from public.jaksim_rate where at < now() - interval '7 days';
  return jsonb_build_object('ok', true, 'moved', v_moved, 'deleted_rows', v_left);
end;
$$;
revoke all on function public.jaksim_compact(int) from public, anon, authenticated;

grant execute on function public.jaksim_push(text, text, jsonb) to anon, authenticated;
grant execute on function public.jaksim_track(text, text) to anon, authenticated;

