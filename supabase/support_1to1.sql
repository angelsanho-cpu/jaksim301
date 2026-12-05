-- ============================================================
-- 공통 1:1 오류 문의 (작심삼공일 · 안심핑) — 같은 Supabase 프로젝트(dvguhjohruxjlynysams)에서 함께 쓴다
--   실행 위치 : Supabase SQL Editor (한 번 실행하면 두 앱이 같이 쓴다)
--   두 번 실행해도 안전합니다 (create ... if not exists / create or replace).
--
--   1) support_ticket  : 문의 1건 = 1행 (사진은 data URL 문자열 배열로 함께 보관)
--        · 열쇠 = lookup_hash (앱이 만든 SHA-256 64자리). 이 값이 같아야 자기 문의를 볼 수 있다.
--        · expires_at = 만든 때 + 30일 → support_purge() 가 매일 지운다.
--   2) support_rate    : 남용 방지 (IP·문의 열쇠별 횟수)
--   3) support_submit  : 문의 접수
--   4) support_my_list : 내 문의 목록 (사진은 개수만 — 응답을 가볍게)
--   5) support_ticket_get : 문의 1건 자세히 (사진 포함)
--   6) support_answer  : 운영자 답변 달기 (서비스 키/대시보드에서만 · 앱에는 열지 않는다)
--   7) support_purge   : 30일 지난 문의·오래된 rate 정리 (매일 04:40 크론)
--
--   표에는 anon/authenticated 권한을 주지 않는다 → 앱은 함수로만 접근한다.
--   함수는 security definer + search_path 고정. 앱(익명 열쇠)은 submit/my_list/ticket_get 만 실행 가능.
-- ============================================================

create extension if not exists pgcrypto;

-- 1) 표 ------------------------------------------------------
create table if not exists public.support_ticket (
  id          bigserial primary key,
  no          text        not null unique,                  -- 접수번호 (예: JS-3F9A2C71)
  app         text        not null,                         -- jaksim | ansim
  room        text,                                         -- 방 번호 (없으면 null · 문의 코드만)
  lookup_hash text        not null,                         -- 앱이 만든 SHA-256 (64자리 소문자 hex)
  category    text        not null,                         -- screen | notify | tree | witness | other
  title       text        not null,
  body        text        not null,
  photos      jsonb       not null default '[]'::jsonb,      -- [ "data:image/jpeg;base64,...", ... ] 최대 2장
  meta        jsonb       not null default '{}'::jsonb,      -- 앱 버전·역할·테마·화면 크기·UA
  status      text        not null default 'open',           -- open | answered | closed
  answer      text,                                         -- 운영자 답변
  answered_at timestamptz,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default now() + interval '30 days'
);
create index if not exists support_ticket_hash on public.support_ticket (app, lookup_hash, created_at desc);
create index if not exists support_ticket_exp  on public.support_ticket (expires_at);
create index if not exists support_ticket_open on public.support_ticket (app, status, created_at desc);

alter table public.support_ticket enable row level security;
revoke all on table public.support_ticket from public, anon, authenticated;

-- 2) 남용 방지 ------------------------------------------------
create table if not exists public.support_rate (
  k  text        not null,
  at timestamptz not null default now()
);
create index if not exists support_rate_k_at on public.support_rate (k, at);
create index if not exists support_rate_at   on public.support_rate (at);

alter table public.support_rate enable row level security;
revoke all on table public.support_rate from public, anon, authenticated;

-- 요청 IP (해시용 · 원문은 저장하지 않는다)
create or replace function public.support__ip()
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
revoke all on function public.support__ip() from public, anon, authenticated;

-- 창(window) 안의 횟수를 세고, 넘지 않으면 1회로 기록한다
create or replace function public.support__rate(p_key text, p_max int, p_window interval)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n int;
begin
  delete from public.support_rate where at < now() - interval '1 day';
  select count(*) into v_n
    from public.support_rate
   where k = p_key and at > now() - p_window;
  if v_n >= p_max then return false; end if;
  insert into public.support_rate (k) values (p_key);
  return true;
end;
$$;
revoke all on function public.support__rate(text, int, interval) from public, anon, authenticated;

-- 입력 확인 --------------------------------------------------
create or replace function public.support__app(p_app text)
returns text
language sql
immutable
set search_path = public
as $$
  select case
    when p_app in ('jaksim', 'ansim') then p_app
    when p_app in ('travel', 'jaksim301') then 'jaksim'      -- 옛 이름으로 불러도 받아 준다
    else null end;
$$;
revoke all on function public.support__app(text) from public, anon, authenticated;

-- 3) 접수 ----------------------------------------------------
create or replace function public.support_submit(
  p_app         text,
  p_room        text,
  p_lookup_hash text,
  p_category    text,
  p_title       text,
  p_body        text,
  p_photos      jsonb default '[]'::jsonb,
  p_meta        jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_app    text := public.support__app(p_app);
  v_cat    text;
  v_title  text;
  v_body   text;
  v_photos jsonb := '[]'::jsonb;
  v_meta   jsonb := '{}'::jsonb;
  v_room   text;
  v_no     text;
  v_pre    text;
  v_i      int;
  v_one    text;
  v_size   int := 0;
  v_at     timestamptz;
begin
  if v_app is null then return jsonb_build_object('ok', false, 'err', 'bad_app'); end if;
  if p_lookup_hash is null or p_lookup_hash !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('ok', false, 'err', 'denied');
  end if;

  v_cat := case
    when p_category in ('screen', 'notify', 'tree', 'witness', 'other') then p_category
    else 'other' end;

  v_title := btrim(coalesce(p_title, ''));
  v_body  := btrim(coalesce(p_body, ''));
  if char_length(v_title) < 2 or char_length(v_title) > 80 then
    return jsonb_build_object('ok', false, 'err', 'title');
  end if;
  if char_length(v_body) < 5 or char_length(v_body) > 2000 then
    return jsonb_build_object('ok', false, 'err', 'body');
  end if;

  /* 방 번호 — 형식이 맞을 때만 남긴다 (없거나 이상하면 null) */
  v_room := case when p_room ~ '^[a-z0-9]{4,64}$' then p_room else null end;

  /* 사진 — 최대 2장, 각 300KB(JPEG 원본 기준) 남짓, data:image 만 */
  if p_photos is not null and jsonb_typeof(p_photos) = 'array' then
    if jsonb_array_length(p_photos) > 2 then
      return jsonb_build_object('ok', false, 'err', 'photos');
    end if;
    for v_i in 0 .. greatest(jsonb_array_length(p_photos) - 1, -1) loop
      v_one := p_photos->>v_i;
      if v_one is null or v_one !~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$' then
        return jsonb_build_object('ok', false, 'err', 'photos');
      end if;
      if char_length(v_one) > 420000 then
        return jsonb_build_object('ok', false, 'err', 'photos');
      end if;
      v_size := v_size + char_length(v_one);
      v_photos := v_photos || to_jsonb(v_one);
    end loop;
  end if;
  if v_size > 820000 then return jsonb_build_object('ok', false, 'err', 'photos'); end if;

  /* 앱이 보낸 환경 정보 — 정해진 항목만, 길이를 잘라서 */
  if p_meta is not null and jsonb_typeof(p_meta) = 'object' then
    v_meta := jsonb_build_object(
      'ver',   left(coalesce(p_meta->>'ver', ''), 16),
      'role',  left(coalesce(p_meta->>'role', ''), 16),
      'theme', left(coalesce(p_meta->>'theme', ''), 16),
      'fs',    left(coalesce(p_meta->>'fs', ''), 16),
      'px',    left(coalesce(p_meta->>'px', ''), 20),
      'lang',  left(coalesce(p_meta->>'lang', ''), 16),
      'ua',    left(coalesce(p_meta->>'ua', ''), 160)
    );
  end if;

  /* 양이 많으면 잠시 뒤에 (열쇠·IP 각각) */
  if not public.support__rate('s:' || v_app || ':' || p_lookup_hash, 5, interval '1 hour')
     or not public.support__rate('s:' || v_app || ':' || p_lookup_hash, 20, interval '1 day')
     or not public.support__rate('i:' || md5(public.support__ip()), 30, interval '1 hour')
     or not public.support__rate('g:' || v_app || ':' || p_lookup_hash, 15, interval '10 minutes') then
    return jsonb_build_object('ok', false, 'err', 'slow_down');
  end if;

  /* 같은 열쇠의 지난 문의 중 기한이 지난 것은 이때 함께 지운다 (크론이 밀려도 30일을 넘기지 않게) */
  delete from public.support_ticket where expires_at < now();

  v_pre := case when v_app = 'jaksim' then 'JS' else 'AN' end;
  v_no  := v_pre || '-' || upper(substr(md5(random()::text || clock_timestamp()::text || p_lookup_hash), 1, 8));

  insert into public.support_ticket
    (no, app, room, lookup_hash, category, title, body, photos, meta)
  values
    (v_no, v_app, v_room, p_lookup_hash, v_cat, v_title, v_body, v_photos, v_meta)
  returning created_at into v_at;

  return jsonb_build_object('ok', true, 'no', v_no,
    'at', floor(extract(epoch from v_at) * 1000)::bigint,
    'expires', floor(extract(epoch from (v_at + interval '30 days')) * 1000)::bigint,
    'photos', jsonb_array_length(v_photos));
end;
$$;
revoke all on function public.support_submit(text, text, text, text, text, text, jsonb, jsonb) from public, anon, authenticated;

-- 4) 내 문의 목록 --------------------------------------------
create or replace function public.support_my_list(
  p_app text,
  p_lookup_hash text,
  p_limit int default 20)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_app  text := public.support__app(p_app);
  v_list jsonb;
begin
  if v_app is null then return jsonb_build_object('ok', false, 'err', 'bad_app'); end if;
  if p_lookup_hash is null or p_lookup_hash !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('ok', false, 'err', 'denied');
  end if;
  if not public.support__rate('l:' || v_app || ':' || p_lookup_hash, 120, interval '1 hour') then
    return jsonb_build_object('ok', false, 'err', 'slow_down');
  end if;

  select coalesce(jsonb_agg(t order by (t->>'at')::bigint desc), '[]'::jsonb) into v_list
    from (
      select jsonb_build_object(
        'no',    no,
        'cat',   category,
        'title', title,
        'body',  body,
        'photos', jsonb_array_length(photos),
        'status', status,
        'answer', answer,
        'at',    floor(extract(epoch from created_at) * 1000)::bigint,
        'ansAt', case when answered_at is null then null else floor(extract(epoch from answered_at) * 1000)::bigint end,
        'expAt', floor(extract(epoch from expires_at) * 1000)::bigint
      ) as t
        from public.support_ticket
       where app = v_app and lookup_hash = p_lookup_hash and expires_at > now()
       order by created_at desc
       limit least(greatest(coalesce(p_limit, 20), 1), 50)
    ) s;

  return jsonb_build_object('ok', true, 'now', floor(extract(epoch from now()) * 1000)::bigint, 'list', v_list);
end;
$$;
revoke all on function public.support_my_list(text, text, int) from public, anon, authenticated;

-- 5) 문의 1건 자세히 (사진 포함 · 사진은 수정할 수 없다) ------
create or replace function public.support_ticket_get(
  p_app text,
  p_lookup_hash text,
  p_no text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_app text := public.support__app(p_app);
  v_row public.support_ticket;
begin
  if v_app is null then return jsonb_build_object('ok', false, 'err', 'bad_app'); end if;
  if p_lookup_hash is null or p_lookup_hash !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('ok', false, 'err', 'denied');
  end if;
  if p_no is null or p_no !~ '^(JS|AN)-[A-Z0-9]{8}$' then
    return jsonb_build_object('ok', false, 'err', 'not_found');
  end if;
  if not public.support__rate('g:' || v_app || ':' || p_lookup_hash, 15, interval '10 minutes') then
    return jsonb_build_object('ok', false, 'err', 'slow_down');
  end if;

  select * into v_row
    from public.support_ticket
   where app = v_app and lookup_hash = p_lookup_hash and no = p_no and expires_at > now();
  if v_row.id is null then return jsonb_build_object('ok', false, 'err', 'not_found'); end if;

  return jsonb_build_object('ok', true, 'ticket', jsonb_build_object(
    'no', v_row.no, 'cat', v_row.category, 'title', v_row.title, 'body', v_row.body,
    'photos', v_row.photos, 'meta', v_row.meta, 'status', v_row.status, 'answer', v_row.answer,
    'at', floor(extract(epoch from v_row.created_at) * 1000)::bigint,
    'ansAt', case when v_row.answered_at is null then null else floor(extract(epoch from v_row.answered_at) * 1000)::bigint end,
    'expAt', floor(extract(epoch from v_row.expires_at) * 1000)::bigint));
end;
$$;
revoke all on function public.support_ticket_get(text, text, text) from public, anon, authenticated;

-- 6) 운영자 답변 ---------------------------------------------
--   앱(익명 열쇠)에는 열지 않는다. Supabase 대시보드 SQL Editor 나 service_role 로만 실행한다.
--   예) select public.support_answer('JS-3F9A2C71', '사진 다시 올려 주시면 확인할게요');
create or replace function public.support_answer(p_no text, p_answer text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n int;
begin
  if p_no is null or p_no !~ '^(JS|AN)-[A-Z0-9]{8}$' then
    return jsonb_build_object('ok', false, 'err', 'not_found');
  end if;
  if p_answer is null or char_length(btrim(p_answer)) < 1 then
    return jsonb_build_object('ok', false, 'err', 'answer');
  end if;
  update public.support_ticket
     set answer = left(btrim(p_answer), 2000),
         answered_at = now(),
         status = 'answered'
   where no = p_no;
  get diagnostics v_n = row_count;
  if v_n = 0 then return jsonb_build_object('ok', false, 'err', 'not_found'); end if;
  return jsonb_build_object('ok', true, 'no', p_no);
end;
$$;
revoke all on function public.support_answer(text, text) from public, anon, authenticated;

-- 7) 정리 (30일 자동 삭제) -----------------------------------
create or replace function public.support_purge()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n int;
begin
  delete from public.support_ticket where expires_at < now();
  get diagnostics v_n = row_count;
  delete from public.support_rate where at < now() - interval '7 days';
  return v_n;
end;
$$;
revoke all on function public.support_purge() from public, anon, authenticated;

/* 매일 04:40 (KST) — jaksim-purge(04:20)와 겹치지 않게 */
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'support-purge') then
      perform cron.unschedule('support-purge');
    end if;
    perform cron.schedule('support-purge', '40 4 * * *', 'select public.support_purge()');
  else
    raise notice 'pg_cron 없음 — select public.support_purge(); 를 직접 실행하세요';
  end if;
end $$;

-- 앱(익명 열쇠)이 부를 수 있는 것은 세 개뿐 -------------------
grant execute on function public.support_submit(text, text, text, text, text, text, jsonb, jsonb) to anon, authenticated;
grant execute on function public.support_my_list(text, text, int) to anon, authenticated;
grant execute on function public.support_ticket_get(text, text, text) to anon, authenticated;

-- PostgREST 스키마 캐시 새로 고침 (함수가 바로 보이게)
notify pgrst, 'reload schema';
