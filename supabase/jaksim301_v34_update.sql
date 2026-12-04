-- ============================================================
-- 작심삼공일 v3.4 — 편지 1000자 · 증인 링크 여러 개 · 열람 기록 · 부모 복구 코드 · 서버 웹 푸시
--   기반 버전 : v3.3 (이 파일은 아래 순서를 전제로 합니다 — 안심핑 검토 #38)
--   실행 순서 : jaksim301_v24_secure.sql → v30 → v31 → v32 → v33 → 이 파일
--   두 번 실행해도 안전합니다 (create … if not exists / create or replace).
--
--   1) jaksim_push_v32 : 30일 뒤 편지 1~1000자 (앱은 200자 이상만 보냄)
--   2) 증인 링크 여러 개(최대 5) · 기한(기본 60일) · 하나씩 해제 — 기한은 서버가 확인 (안심핑 #27·#34)
--   3) 열람 기록 : 누가 언제 봤는지 날짜별로 (30일 보관) — 링크 유출 감지 (안심핑 #41)
--   4) 부모 복구 코드 : 코드의 SHA-256 만 저장, 한 번 쓰면 사라짐, 시도 횟수 제한 (안심핑 #33)
--   5) 서버 웹 푸시 : 구독 표 · 역할당 5대 · 발송 기록(중복 방지) · 실패 정리 · 함수 버전 (안심핑 #12~#17·#35)
--      알림 판단은 앱 derive 와 같은 규칙 (시작일·쉼표·취소·초기화 반영 — 안심핑 #13)
--   6) jaksim_purge : 새 표도 함께 정리
--
--   앱은 이 SQL 을 아직 실행하지 않았어도 그대로 동작합니다 (해당 기능만 '서버 준비 중'으로 숨김).
-- ============================================================

-- 0) 공통 ---------------------------------------------------------
create or replace function public.jaksim__now_ms()
returns bigint language sql stable as $$ select floor(extract(epoch from clock_timestamp()) * 1000)::bigint $$;

-- 2) 증인 링크 여러 개 ------------------------------------------------
create table if not exists public.jaksim_witness (
  id         bigserial primary key,
  room       text not null references public.jaksim_room(id) on delete cascade,
  token      text not null unique,
  who        text not null default '가족',
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  last_seen  timestamptz
);
create index if not exists jaksim_witness_room on public.jaksim_witness (room);
alter table public.jaksim_witness enable row level security;
revoke all on table public.jaksim_witness from anon, authenticated;
revoke all on sequence public.jaksim_witness_id_seq from anon, authenticated;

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
  /* v3.4 : 증인 링크 표 — 해제되지 않았고 기한 안일 때만 (기한은 서버 시각으로 확인) */
  if exists (select 1 from public.jaksim_witness w
              where w.room = p_base and w.token = p_token and w.revoked_at is null
                and (w.expires_at is null or w.expires_at > now())) then
    return 'witness';
  end if;
  return null;
end;
$$;
revoke all on function public.jaksim__role(text, text) from public, anon, authenticated;

-- 증인 번호 : 첫 링크(w_token) = 0, 표의 링크 = id, 증인이 아니면 -1
create or replace function public.jaksim__wid(p_base text, p_token text)
returns bigint
language plpgsql
stable
security definer
set search_path = public
as $$
declare v_id bigint;
begin
  if exists (select 1 from public.jaksim_room where id = p_base and w_token = p_token) then return 0; end if;
  select id into v_id from public.jaksim_witness where room = p_base and token = p_token;
  return coalesce(v_id, -1);
end;
$$;
revoke all on function public.jaksim__wid(text, text) from public, anon, authenticated;

create or replace function public.jaksim__clean_who(p text)
returns text language sql immutable as $$
  select case when btrim(coalesce(p, '')) ~ '^[가-힣A-Za-z0-9 ]{1,8}$' then btrim(p) else '가족' end
$$;

create or replace function public.jaksim_witness_add(p_room text, p_token text, p_w text, p_who text, p_days int default 60)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_key text;
  v_n   int;
  v_act int;
  v_id  bigint;
  v_w   text;
begin
  if p_room is null or p_room !~ '^[a-z0-9]{4,64}$' or p_w is null or p_w !~ '^[A-Za-z0-9_-]{24,64}$' then
    return jsonb_build_object('ok', false, 'err', 'denied');
  end if;
  if public.jaksim__role(p_room, p_token) is distinct from 'sponsor' then
    return jsonb_build_object('ok', false, 'err', 'denied');
  end if;
  v_key := 's:' || md5(public.jaksim__ip());
  delete from public.jaksim_rate where at < now() - interval '1 day';
  select count(*) into v_n from public.jaksim_rate where k = v_key and at > now() - interval '1 hour';
  if v_n >= 10 then return jsonb_build_object('ok', false, 'err', 'slow_down'); end if;
  insert into public.jaksim_rate (k) values (v_key);

  select w_token into v_w from public.jaksim_room where id = p_room;
  select count(*) into v_act from public.jaksim_witness
   where room = p_room and revoked_at is null and (expires_at is null or expires_at > now());
  if v_act + (case when v_w is null then 0 else 1 end) >= 5 then
    return jsonb_build_object('ok', false, 'err', 'too_many');
  end if;
  if exists (select 1 from public.jaksim_room where id = p_room and (c_token = p_w or s_token = p_w or w_token = p_w)) then
    return jsonb_build_object('ok', false, 'err', 'bad_token');
  end if;
  insert into public.jaksim_witness (room, token, who, expires_at)
  values (p_room, p_w, public.jaksim__clean_who(p_who), now() + make_interval(days => least(greatest(coalesce(p_days, 60), 1), 400)))
  on conflict (token) do nothing
  returning id into v_id;
  if v_id is null then return jsonb_build_object('ok', false, 'err', 'bad_token'); end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;

create or replace function public.jaksim_witness_list(p_room text, p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
  v_out  jsonb := '[]'::jsonb;
  v_w    text;
  v_seen timestamptz;
begin
  if p_room is null or p_room !~ '^[a-z0-9]{4,64}$' then return jsonb_build_object('ok', false, 'err', 'denied'); end if;
  v_role := public.jaksim__role(p_room, p_token);
  if v_role is null or v_role = 'witness' then return jsonb_build_object('ok', false, 'err', 'denied'); end if;
  select w_token into v_w from public.jaksim_room where id = p_room;
  if v_w is not null then
    select max(last_at) into v_seen from public.jaksim_view where room = p_room and role = 'witness' and wid = 0;
    v_out := v_out || jsonb_build_array(jsonb_build_object('id', 0, 'who', '첫 증인 링크', 'active', true, 'seen',
               case when v_seen is null then null else floor(extract(epoch from v_seen) * 1000)::bigint end));
  end if;
  select v_out || coalesce(jsonb_agg(jsonb_build_object(
           'id', id, 'who', who,
           'created', floor(extract(epoch from created_at) * 1000)::bigint,
           'expires', case when expires_at is null then null else floor(extract(epoch from expires_at) * 1000)::bigint end,
           'seen', case when last_seen is null then null else floor(extract(epoch from last_seen) * 1000)::bigint end,
           'active', revoked_at is null and (expires_at is null or expires_at > now())
         ) order by id), '[]'::jsonb)
    into v_out
    from public.jaksim_witness where room = p_room and (revoked_at is null or revoked_at > now() - interval '30 days');
  return jsonb_build_object('ok', true, 'list', v_out);
end;
$$;

create or replace function public.jaksim_witness_revoke(p_room text, p_token text, p_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_room is null or p_room !~ '^[a-z0-9]{4,64}$' or p_id is null then return jsonb_build_object('ok', false, 'err', 'denied'); end if;
  if public.jaksim__role(p_room, p_token) is distinct from 'sponsor' then
    return jsonb_build_object('ok', false, 'err', 'denied');
  end if;
  if p_id = 0 then
    update public.jaksim_room set w_token = null, updated_at = now() where id = p_room;
  else
    update public.jaksim_witness set revoked_at = now() where room = p_room and id = p_id and revoked_at is null;
    if not found then return jsonb_build_object('ok', false, 'err', 'not_found'); end if;
  end if;
  /* 그 증인 기기의 알림 구독도 지운다 (안심핑 #35) */
  delete from public.jaksim_push_sub where room = p_room and role = 'witness' and wid = p_id;
  return jsonb_build_object('ok', true);
end;
$$;

-- 3) 열람 기록 ---------------------------------------------------------
create table if not exists public.jaksim_view (
  room    text not null references public.jaksim_room(id) on delete cascade,
  role    text not null,
  wid     bigint not null default -1,
  day     date not null,
  n       int not null default 1,
  last_at timestamptz not null default now(),
  primary key (room, role, wid, day)
);
alter table public.jaksim_view enable row level security;
revoke all on table public.jaksim_view from anon, authenticated;

create or replace function public.jaksim_seen(p_room text, p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
  v_wid  bigint := -1;
begin
  if p_room is null or p_room !~ '^[a-z0-9]{4,64}$' then return jsonb_build_object('ok', false, 'err', 'denied'); end if;
  v_role := public.jaksim__role(p_room, p_token);
  if v_role is null then return jsonb_build_object('ok', false, 'err', 'denied'); end if;
  if v_role = 'witness' then
    v_wid := public.jaksim__wid(p_room, p_token);
    if v_wid > 0 then update public.jaksim_witness set last_seen = now() where id = v_wid; end if;
  end if;
  insert into public.jaksim_view (room, role, wid, day)
  values (p_room, v_role, v_wid, (now() at time zone 'Asia/Seoul')::date)
  on conflict (room, role, wid, day) do update set n = least(public.jaksim_view.n + 1, 9999), last_at = now();
  return jsonb_build_object('ok', true);
end;
$$;

-- 부모·아이가 보는 '최근 14일 누가 봤나' (증인 열람만 — 링크 유출 감지용)
create or replace function public.jaksim_views(p_room text, p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
  v_out  jsonb;
begin
  if p_room is null or p_room !~ '^[a-z0-9]{4,64}$' then return jsonb_build_object('ok', false, 'err', 'denied'); end if;
  v_role := public.jaksim__role(p_room, p_token);
  if v_role is null or v_role = 'witness' then return jsonb_build_object('ok', false, 'err', 'denied'); end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'day', to_char(v.day, 'YYYY-MM-DD'), 'wid', v.wid, 'n', v.n,
           'at', floor(extract(epoch from v.last_at) * 1000)::bigint,
           'who', case when v.wid = 0 then '첫 증인 링크' else coalesce(w.who, '가족') end
         ) order by v.last_at desc), '[]'::jsonb)
    into v_out
    from public.jaksim_view v
    left join public.jaksim_witness w on w.id = v.wid
   where v.room = p_room and v.role = 'witness' and v.day >= (now() at time zone 'Asia/Seoul')::date - 13;
  return jsonb_build_object('ok', true, 'list', v_out);
end;
$$;

-- 4) 부모 복구 코드 ------------------------------------------------------
create table if not exists public.jaksim_recovery (
  room       text primary key references public.jaksim_room(id) on delete cascade,
  h          text not null,
  created_at timestamptz not null default now()
);
alter table public.jaksim_recovery enable row level security;
revoke all on table public.jaksim_recovery from anon, authenticated;

-- 앱은 코드(20자)를 기기에서 만들고 SHA-256(hex)만 보낸다 — 서버도 운영자도 코드를 모른다
create or replace function public.jaksim_recovery_set(p_room text, p_token text, p_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_key text;
  v_n   int;
begin
  if p_room is null or p_room !~ '^[a-z0-9]{4,64}$' or p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('ok', false, 'err', 'denied');
  end if;
  if public.jaksim__role(p_room, p_token) is distinct from 'sponsor' then
    return jsonb_build_object('ok', false, 'err', 'denied');
  end if;
  v_key := 'rs:' || md5(public.jaksim__ip());
  select count(*) into v_n from public.jaksim_rate where k = v_key and at > now() - interval '1 hour';
  if v_n >= 10 then return jsonb_build_object('ok', false, 'err', 'slow_down'); end if;
  insert into public.jaksim_rate (k) values (v_key);
  insert into public.jaksim_recovery (room, h) values (p_room, p_hash)
  on conflict (room) do update set h = excluded.h, created_at = now();
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.jaksim_recover(p_room text, p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ip  text := 'rv:' || md5(public.jaksim__ip());
  v_rk  text;
  v_n   int;
  v_m   int;
  v_h   text;
  v_s   text;
begin
  if p_room is null or p_room !~ '^[a-z0-9]{4,64}$' or p_code is null or p_code !~ '^[0-9A-Z]{20}$' then
    return jsonb_build_object('ok', false, 'err', 'denied');
  end if;
  v_rk := 'rr:' || md5(p_room);
  delete from public.jaksim_rate where at < now() - interval '1 day';
  select count(*) into v_n from public.jaksim_rate where k = v_ip and at > now() - interval '1 hour';
  select count(*) into v_m from public.jaksim_rate where k = v_rk and at > now() - interval '1 day';
  if v_n >= 10 or v_m >= 20 then return jsonb_build_object('ok', false, 'err', 'slow_down'); end if;
  insert into public.jaksim_rate (k) values (v_ip), (v_rk);
  select h into v_h from public.jaksim_recovery where room = p_room;
  if v_h is null or v_h <> encode(sha256(convert_to(p_code, 'UTF8')), 'hex') then
    return jsonb_build_object('ok', false, 'err', 'denied');
  end if;
  select s_token into v_s from public.jaksim_room where id = p_room;
  if v_s is null then return jsonb_build_object('ok', false, 'err', 'denied'); end if;
  delete from public.jaksim_recovery where room = p_room;      -- 한 번 쓰면 사라진다
  return jsonb_build_object('ok', true, 'token', v_s);
end;
$$;

-- 5) 서버 웹 푸시 -------------------------------------------------------
create table if not exists public.jaksim_push_sub (
  id         bigserial primary key,
  room       text not null references public.jaksim_room(id) on delete cascade,
  role       text not null check (role in ('challenger', 'sponsor', 'witness')),
  wid        bigint not null default -1,
  endpoint   text not null,
  p256dh     text not null,
  auth       text not null,
  prefs      jsonb not null default '{}'::jsonb,
  fails      int not null default 0,
  created_at timestamptz not null default now(),
  last_ok    timestamptz,
  unique (room, endpoint)
);
create index if not exists jaksim_push_sub_room on public.jaksim_push_sub (room, role);
alter table public.jaksim_push_sub enable row level security;
revoke all on table public.jaksim_push_sub from anon, authenticated;
revoke all on sequence public.jaksim_push_sub_id_seq from anon, authenticated;

create table if not exists public.jaksim_push_sent (
  sub_id bigint not null references public.jaksim_push_sub(id) on delete cascade,
  day    date not null,
  kind   text not null,
  at     timestamptz not null default now(),
  primary key (sub_id, day, kind)
);
alter table public.jaksim_push_sent enable row level security;
revoke all on table public.jaksim_push_sent from anon, authenticated;

create table if not exists public.jaksim_push_meta (
  k  text primary key,
  v  text,
  at timestamptz not null default now()
);
alter table public.jaksim_push_meta enable row level security;
revoke all on table public.jaksim_push_meta from anon, authenticated;

-- 증인 첫 링크(w_token)를 바꾸거나 지우면 그 증인 기기 구독도 지운다 (안심핑 #35)
create or replace function public.jaksim__wtoken_changed()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.w_token is distinct from old.w_token then
    delete from public.jaksim_push_sub where room = new.id and role = 'witness' and wid = 0;
  end if;
  return new;
end;
$$;
drop trigger if exists jaksim_wtoken_changed on public.jaksim_room;
create trigger jaksim_wtoken_changed after update of w_token on public.jaksim_room
  for each row execute function public.jaksim__wtoken_changed();

-- 알림 설정은 정해진 값만
create or replace function public.jaksim__clean_prefs(p jsonb, p_role text)
returns jsonb language plpgsql immutable as $$
declare
  v_time text := coalesce(p->>'time', '');
begin
  if v_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
    v_time := case when p_role = 'sponsor' then '21:00' else '19:00' end;
  end if;
  return jsonb_build_object(
    'time', v_time,
    'late', coalesce((p->>'late')::boolean, true),
    'freq', case when p->>'freq' = 'two' then 'two' else 'daily' end,
    'quiet', coalesce((p->>'quiet')::boolean, false),
    'hide', coalesce((p->>'hide')::boolean, p_role = 'challenger'),
    'weekly', coalesce((p->>'weekly')::boolean, true));
exception when others then
  return jsonb_build_object('time', case when p_role = 'sponsor' then '21:00' else '19:00' end,
    'late', true, 'freq', 'daily', 'quiet', false, 'hide', p_role = 'challenger', 'weekly', true);
end;
$$;

create or replace function public.jaksim_push_subscribe(p_room text, p_token text, p_endpoint text, p_p256dh text, p_auth text, p_prefs jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
  v_wid  bigint := -1;
  v_key  text;
  v_n    int;
  v_host text;
begin
  if p_room is null or p_room !~ '^[a-z0-9]{4,64}$' then return jsonb_build_object('ok', false, 'err', 'denied'); end if;
  v_role := public.jaksim__role(p_room, p_token);
  if v_role is null then return jsonb_build_object('ok', false, 'err', 'denied'); end if;
  /* 함수가 아무 주소로나 요청을 보내지 않게 — 알려진 푸시 서비스만 (SSRF 방지) */
  if p_endpoint is null or length(p_endpoint) > 800 or p_endpoint !~ '^https://[A-Za-z0-9.-]+(:[0-9]+)?/[!-~]*$' then
    return jsonb_build_object('ok', false, 'err', 'bad_endpoint');
  end if;
  v_host := lower(substring(p_endpoint from '^https://([A-Za-z0-9.-]+)'));
  if not (v_host = 'fcm.googleapis.com' or v_host = 'updates.push.services.mozilla.com'
          or v_host = 'web.push.apple.com' or v_host like '%.push.apple.com'
          or v_host like '%.notify.windows.com' or v_host = 'push.services.mozilla.com') then
    return jsonb_build_object('ok', false, 'err', 'bad_endpoint');
  end if;
  if p_p256dh is null or p_p256dh !~ '^[A-Za-z0-9_-]{80,100}={0,2}$' or p_auth is null or p_auth !~ '^[A-Za-z0-9_-]{16,32}={0,2}$' then
    return jsonb_build_object('ok', false, 'err', 'bad_key');
  end if;
  v_key := 'p:' || md5(public.jaksim__ip());
  delete from public.jaksim_rate where at < now() - interval '1 day';
  select count(*) into v_n from public.jaksim_rate where k = v_key and at > now() - interval '1 hour';
  if v_n >= 30 then return jsonb_build_object('ok', false, 'err', 'slow_down'); end if;
  insert into public.jaksim_rate (k) values (v_key);
  if v_role = 'witness' then v_wid := public.jaksim__wid(p_room, p_token); end if;

  insert into public.jaksim_push_sub (room, role, wid, endpoint, p256dh, auth, prefs)
  values (p_room, v_role, v_wid, p_endpoint, p_p256dh, p_auth, public.jaksim__clean_prefs(p_prefs, v_role))
  on conflict (room, endpoint) do update
    set role = excluded.role, wid = excluded.wid, p256dh = excluded.p256dh, auth = excluded.auth,
        prefs = excluded.prefs, fails = 0;
  /* 역할당 기기 5대까지 — 넘으면 가장 오래된 것부터 지운다 (안심핑 #16) */
  delete from public.jaksim_push_sub s
   where s.room = p_room and s.role = v_role
     and s.id not in (select id from public.jaksim_push_sub where room = p_room and role = v_role order by created_at desc, id desc limit 5);
  select count(*) into v_n from public.jaksim_push_sub where room = p_room and role = v_role;
  return jsonb_build_object('ok', true, 'devices', v_n, 'max', 5);
end;
$$;

create or replace function public.jaksim_push_unsubscribe(p_room text, p_token text, p_endpoint text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_room is null or p_room !~ '^[a-z0-9]{4,64}$' or public.jaksim__role(p_room, p_token) is null then
    return jsonb_build_object('ok', false, 'err', 'denied');
  end if;
  delete from public.jaksim_push_sub where room = p_room and endpoint = p_endpoint;
  return jsonb_build_object('ok', true);
end;
$$;

-- 앱 설정 화면 : 함수 버전 · 마지막 실행 · 내 역할 기기 수 (안심핑 #17 — 재배포 누락 확인)
create or replace function public.jaksim_push_info(p_room text, p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
  v_n    int;
  v_ver  text;
  v_run  timestamptz;
  v_vap  text;
begin
  if p_room is null or p_room !~ '^[a-z0-9]{4,64}$' then return jsonb_build_object('ok', false, 'err', 'denied'); end if;
  v_role := public.jaksim__role(p_room, p_token);
  if v_role is null then return jsonb_build_object('ok', false, 'err', 'denied'); end if;
  select count(*) into v_n from public.jaksim_push_sub where room = p_room and role = v_role;
  select v, at into v_ver, v_run from public.jaksim_push_meta where k = 'fn_version';
  /* 공개 키는 함수가 처음 실행될 때 남긴다 — 앱을 다시 배포하지 않아도 알림 켜기가 열린다.
     함수가 최근 2일 안에 돈 적이 없으면 키를 주지 않는다 (멈춘 서버로 알림을 켜게 하지 않기) */
  select v into v_vap from public.jaksim_push_meta where k = 'vapid_public' and at > now() - interval '2 days';
  return jsonb_build_object('ok', true, 'devices', v_n, 'max', 5, 'fnVersion', v_ver, 'vapid', v_vap,
    'lastRun', case when v_run is null then null else floor(extract(epoch from v_run) * 1000)::bigint end);
end;
$$;

-- 하루 상태 계산 — app.js derive 와 같은 규칙 (안심핑 #13)
--   · 시작일 : config 를 시각 순으로 합친 마지막 start
--   · 쉼표 : pause_req 중 첫 답이 pause_ok 인 것만, 그 날들은 30일에서 빠진다
--   · 기록 : 시각(ts 우선, 없으면 t) 순으로 check / skip / undo / reset 을 차례로 적용
--   반환 : { s: 오늘 'done'|'skip'|'none'|'off', y: 어제, idx: 오늘 몇 일차, week: 최근 7일 인증 수,
--            goal, name }
create or replace function public.jaksim__day_info(p_ops jsonb, p_day date)
returns jsonb
language plpgsql
stable
as $$
declare
  o       jsonb;
  k       text;
  d       text;
  v_cfg   jsonb := '{}'::jsonb;
  v_rec   jsonb := '{}'::jsonb;
  v_req   jsonb := '{}'::jsonb;
  v_dec   jsonb := '{}'::jsonb;
  v_start date;
  v_cur   date;
  v_n     int := 0;
  v_guard int := 0;
  v_idx   int := 0;
  v_yin   boolean := false;
  v_in    boolean := false;
  v_week  int := 0;
  v_paused boolean;
  p       record;
  v_s     text;
  v_y     text;
begin
  for o in select e from jsonb_array_elements(coalesce(p_ops, '[]'::jsonb)) e
            order by coalesce(nullif(e->>'ts', '')::bigint, nullif(e->>'t', '')::bigint, 0), e->>'id' loop
    if jsonb_typeof(o) <> 'object' then continue; end if;
    k := o->>'k';
    d := o->>'date';
    if k = 'config' and jsonb_typeof(o->'v') = 'object' then
      v_cfg := v_cfg || (o->'v');
    elsif k = 'check' and d ~ '^\d{4}-\d{2}-\d{2}$' then
      v_rec := v_rec || jsonb_build_object(d, 'done');
    elsif k = 'skip' and d ~ '^\d{4}-\d{2}-\d{2}$' then
      v_rec := v_rec || jsonb_build_object(d, 'skip');
    elsif k = 'undo' and d ~ '^\d{4}-\d{2}-\d{2}$' then
      v_rec := v_rec - d;
    elsif k = 'reset' then
      v_rec := '{}'::jsonb;
    elsif k = 'pause_req' and coalesce(o->>'id', '') <> '' and (o->>'from') ~ '^\d{4}-\d{2}-\d{2}$' then
      v_req := v_req || jsonb_build_object(o->>'id', jsonb_build_object('from', o->>'from',
                 'days', least(greatest(coalesce(nullif(o->>'days', '')::int, 3), 1), 3)));
    elsif k in ('pause_ok', 'pause_no') and coalesce(o->>'ref', '') <> '' and not (v_dec ? (o->>'ref')) then
      v_dec := v_dec || jsonb_build_object(o->>'ref', k);
    end if;
  end loop;

  if (v_cfg->>'start') !~ '^\d{4}-\d{2}-\d{2}$' then
    return jsonb_build_object('s', 'off', 'y', 'off', 'idx', 0, 'week', 0);
  end if;
  v_start := (v_cfg->>'start')::date;
  v_cur := v_start;
  while v_n < 30 and v_guard < 500 loop
    v_guard := v_guard + 1;
    v_paused := false;
    for p in select key, value from jsonb_each(v_req) loop
      if v_dec->>p.key = 'pause_ok' and v_cur between (p.value->>'from')::date and (p.value->>'from')::date + ((p.value->>'days')::int - 1) then
        v_paused := true;
      end if;
    end loop;
    if not v_paused then
      v_n := v_n + 1;
      if v_cur = p_day then v_in := true; v_idx := v_n; end if;
      if v_cur = p_day - 1 then v_yin := true; end if;
      if v_cur between p_day - 6 and p_day and v_rec->>to_char(v_cur, 'YYYY-MM-DD') = 'done' then v_week := v_week + 1; end if;
    end if;
    v_cur := v_cur + 1;
  end loop;

  v_s := case when not v_in then 'off' else coalesce(v_rec->>to_char(p_day, 'YYYY-MM-DD'), 'none') end;
  v_y := case when not v_yin then 'off' else coalesce(v_rec->>to_char(p_day - 1, 'YYYY-MM-DD'), 'none') end;
  return jsonb_build_object('s', v_s, 'y', v_y, 'idx', v_idx, 'week', v_week,
    'active', v_start <= p_day and v_cur > p_day,
    'goal', left(coalesce(v_cfg->>'goal', ''), 40),
    'name', left(coalesce(v_cfg->'names'->>'challenger', ''), 8));
end;
$$;
revoke all on function public.jaksim__day_info(jsonb, date) from public, anon, authenticated;

-- 함수(Edge Function)가 10분마다 부른다 : 지금 보낼 알림을 고르고 발송 기록에 먼저 남긴다
--   (같은 기기·같은 날·같은 종류는 한 번만 — 기록에 들어간 것만 돌려준다)
create or replace function public.jaksim_push_due(p_now timestamptz default now())
returns table (id bigint, endpoint text, p256dh text, auth text, title text, body text, url text, kind text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_local timestamp := p_now at time zone 'Asia/Seoul';
  v_day   date := (p_now at time zone 'Asia/Seoul')::date;
  v_hm    text := to_char(p_now at time zone 'Asia/Seoul', 'HH24:MI');
  v_dow   int := extract(isodow from (p_now at time zone 'Asia/Seoul'))::int;
  s       record;
  v_info  jsonb;
  v_kind  text;
  v_title text;
  v_body  text;
  v_what  text;
  v_cache jsonb := '{}'::jsonb;
  v_ops   jsonb;
begin
  for s in select ps.* from public.jaksim_push_sub ps where ps.fails < 5 order by ps.room loop
    if v_cache ? s.room then
      v_info := v_cache->s.room;
    else
      select r.ops into v_ops from public.jaksim_room r where r.id = s.room;
      v_info := public.jaksim__day_info(v_ops, v_day);
      v_cache := v_cache || jsonb_build_object(s.room, v_info);
    end if;
    v_kind := null;
    v_what := case when coalesce((s.prefs->>'hide')::boolean, s.role = 'challenger') or coalesce(v_info->>'goal', '') = ''
                   then '30일 약속' else v_info->>'goal' end;

    if s.role = 'challenger' and v_info->>'s' = 'none' then
      if coalesce((s.prefs->>'late')::boolean, true) and v_hm >= '23:00' then
        v_kind := 'c2'; v_title := '자정까지 1시간 남았어요';
      elsif v_hm >= coalesce(s.prefs->>'time', '19:00') then
        v_kind := 'c1'; v_title := '오늘 인증할 시간이에요';
      end if;
      v_body := v_what || ' · ' || (v_info->>'idx') || '일차';
    elsif s.role = 'sponsor' and v_info->>'s' = 'none' and v_hm >= coalesce(s.prefs->>'time', '21:00') then
      if (s.prefs->>'freq' = 'two' and v_info->>'y' <> 'none') then
        v_kind := null;
      elsif coalesce((s.prefs->>'quiet')::boolean, false) and (v_hm >= '22:00' or v_hm < '07:00') then
        v_kind := null;
      else
        /* 서버가 기록을 확인했으므로 '아직이에요'라고 말할 수 있다 (안심핑 #3 · #7 '오늘 0건' 안부) */
        v_kind := 's1';
        v_title := case when coalesce((s.prefs->>'hide')::boolean, false) or coalesce(v_info->>'name', '') = ''
                        then '오늘 인증이 아직이에요' else (v_info->>'name') || '의 오늘 인증이 아직이에요' end;
        v_body := v_what || ' · ' || (v_info->>'idx') || '일차 · 응원 한마디 보내 볼까요?';
      end if;
    elsif s.role = 'witness' and v_dow = 7 and v_hm >= '19:00' and coalesce((s.prefs->>'weekly')::boolean, true)
          and coalesce((v_info->>'active')::boolean, false) then
      /* 증인은 매일 알림 대신 일요일 저녁 주간 요약만 (안심핑 #8) */
      v_kind := 'w1';
      v_title := '이번 주 응원 소식';
      v_body := case when coalesce(v_info->>'name', '') = '' then '이번 주 ' else (v_info->>'name') || ' 이번 주 ' end
                || (v_info->>'week') || '일 인증했어요 · 한마디 남겨 주세요';
    end if;
    if v_kind is null then continue; end if;

    insert into public.jaksim_push_sent (sub_id, day, kind) values (s.id, v_day, v_kind)
    on conflict do nothing;
    if not found then continue; end if;
    /* 밤 11시 알림을 보냈으면 같은 날 저녁 알림은 다시 보내지 않는다 */
    if v_kind = 'c2' then
      insert into public.jaksim_push_sent (sub_id, day, kind) values (s.id, v_day, 'c1') on conflict do nothing;
    end if;
    id := s.id; endpoint := s.endpoint; p256dh := s.p256dh; auth := s.auth;
    title := v_title; body := v_body; url := './?room=' || s.room; kind := v_kind;
    return next;
  end loop;
  delete from public.jaksim_push_sent where day < v_day - 60;
end;
$$;
revoke all on function public.jaksim_push_due(timestamptz) from public, anon, authenticated;

-- 보낸 결과 : 201/200 = 성공, 404/410 = 구독 끝남(삭제), 그 밖 = 실패 1회 (5회면 삭제) (안심핑 #15)
drop function if exists public.jaksim_push_report(jsonb, text);
create or replace function public.jaksim_push_report(p_res jsonb, p_version text default null, p_vapid text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r jsonb;
  v_code int;
  v_ok int := 0; v_gone int := 0; v_fail int := 0;
begin
  for r in select e from jsonb_array_elements(coalesce(p_res, '[]'::jsonb)) e loop
    v_code := coalesce(nullif(r->>'code', '')::int, 0);
    if v_code between 200 and 299 then
      update public.jaksim_push_sub set fails = 0, last_ok = now() where id = (r->>'id')::bigint; v_ok := v_ok + 1;
    elsif v_code in (404, 410) then
      delete from public.jaksim_push_sub where id = (r->>'id')::bigint; v_gone := v_gone + 1;
    else
      update public.jaksim_push_sub set fails = fails + 1 where id = (r->>'id')::bigint; v_fail := v_fail + 1;
    end if;
  end loop;
  delete from public.jaksim_push_sub where fails >= 5;
  if p_version is not null and p_version ~ '^[0-9A-Za-z._-]{1,32}$' then
    insert into public.jaksim_push_meta (k, v, at) values ('fn_version', p_version, now())
    on conflict (k) do update set v = excluded.v, at = now();
  end if;
  if p_vapid is not null and p_vapid ~ '^[A-Za-z0-9_-]{80,100}$' then
    insert into public.jaksim_push_meta (k, v, at) values ('vapid_public', p_vapid, now())
    on conflict (k) do update set v = excluded.v, at = now();
  end if;
  return jsonb_build_object('ok', true, 'sent', v_ok, 'gone', v_gone, 'failed', v_fail);
end;
$$;
revoke all on function public.jaksim_push_report(jsonb, text, text) from public, anon, authenticated;

do $do$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.jaksim_push_due(timestamptz) to service_role';
    execute 'grant execute on function public.jaksim_push_report(jsonb, text, text) to service_role';
  end if;
end;
$do$;

grant execute on function public.jaksim_witness_add(text, text, text, text, int) to anon, authenticated;
grant execute on function public.jaksim_witness_list(text, text) to anon, authenticated;
grant execute on function public.jaksim_witness_revoke(text, text, bigint) to anon, authenticated;
grant execute on function public.jaksim_seen(text, text) to anon, authenticated;
grant execute on function public.jaksim_views(text, text) to anon, authenticated;
grant execute on function public.jaksim_recovery_set(text, text, text) to anon, authenticated;
grant execute on function public.jaksim_recover(text, text) to anon, authenticated;
grant execute on function public.jaksim_push_subscribe(text, text, text, text, text, jsonb) to anon, authenticated;
grant execute on function public.jaksim_push_unsubscribe(text, text, text) to anon, authenticated;
grant execute on function public.jaksim_push_info(text, text) to anon, authenticated;

-- 6) 자동 파기 : 새 표도 함께 (방이 지워지면 외래 키로 같이 지워진다 · 열람 기록은 30일)
create or replace function public.jaksim_purge(p_days int default 400)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_days int := greatest(coalesce(p_days, 400), 60);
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
  delete from public.jaksim_view where day < (now() at time zone 'Asia/Seoul')::date - 30;
  delete from public.jaksim_witness where revoked_at < now() - interval '30 days' or expires_at < now() - interval '30 days';
  delete from public.jaksim_push_sent where day < (now() at time zone 'Asia/Seoul')::date - 60;
  return v_n;
end;
$$;
revoke all on function public.jaksim_purge(int) from public, anon, authenticated;

-- 1) 편지 1000자 (아래는 v3.3 jaksim_push_v32 와 같고 편지 길이만 바뀜) --------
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
        /* v3.4 : 편지는 200자 이상을 앱이 받는다 — 서버는 1~1000자 */
        if length(v_note) not between 1 and 1000 then v_drop := v_drop + 1; continue; end if;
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

-- 7) 통계 이벤트 -------------------------------------------------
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
    /* v3.4 */ 'push_on', 'push_off', 'recovery_set', 'recover', 'witness_add', 'witness_revoke', 'tree_leaf'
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
