-- =====================================================================
-- 작심삼공일 v3.11 — 보호자(방 소유자) 로그인 · Supabase Auth · RLS (2026-12-26)
--
--   기반 버전 : v3.10.6 (jaksim301_v24_secure.sql → v30 → v31 → v32 → v33 → v34 → v35 → v39_hold 까지 적용된 상태)
--   여러 번 실행해도 안전합니다 (if not exists / create or replace / drop policy if exists).
--   ★ 운영 DB 반영 전 반드시 아래 [백업] 을 먼저 떠 두세요. 이 파일은 스스로 백업을 만들지 않습니다.
--
-- ■ 무엇이 바뀌나 (모두 가산적 — 기존 표·기록·기존 RPC 본문은 그대로 둡니다)
--   [1] jaksim_room_members : 방 ↔ 로그인 계정(auth.users) 매핑.
--       stored_role = 그 계정이 계약에서 맡은 역할('challenger' | 'sponsor') · status = active | revoked.
--       한 방에 활성 소유자는 1명(부분 유니크 인덱스).
--   [2] jaksim__member_role(p_base) : 로그인한 사용자(auth.uid)의 활성 멤버십 역할('challenger'|'sponsor'|null)
--   [3] jaksim__role(p_base, p_token) 확장 (시그니처·반환 그대로):
--         ① 유효한 토큰이 있으면 토큰 역할(현행과 완전히 동일 — c/s/w_token·증인 링크 표)
--         ② 토큰이 없거나 틀리면 로그인 사용자(auth.uid)의 활성 멤버십 역할
--         ③ 둘 다 없으면 null
--       → jaksim_pull · jaksim_pull_since · jaksim_push · jaksim_push_v32 · jaksim_seen · jaksim_views ·
--         jaksim_recovery_set/info · jaksim_witness_* · jaksim_push_subscribe/unsubscribe/info ·
--         jaksim_delete_room/photos/photo · jaksim_set_witness 등은 **본문을 바꾸지 않아도**
--         로그인한 소유자를 자기 역할로 인식합니다.
--       → anon(비로그인) 요청은 auth.uid() 가 NULL 이라 지금과 완전히 같습니다(기존 계약 무중단).
--       ※ 기존 RPC 들은 p_token 이 null 이면 거절하므로, 앱은 로그인만 한 기기에서도
--         소유자 열쇠를 함께 보냅니다(문자열 빈 값 '' 도 멤버십으로 판정됩니다).
--   [4] jaksim_create_room_owned(p_room, p_c, p_s, p_w, p_own, p_ops) :
--       로그인한 사람의 새 계약 — 방 생성 + 소유자(멤버) 등록을 한 트랜잭션으로.
--       p_own = 만든 사람의 역할('challenger' | 'sponsor') → stored_role 에 그대로 저장.
--       이미 있는 방이면 덮어쓰지 않고 {ok:false, err:'exists'}. 멤버 등록이 실패하면 방 생성도 함께 롤백.
--   [5] jaksim_claim_room(p_room, p_token) : 기존 계약을 내 계정에 귀속(연결).
--       계약에 준 역할 토큰(c_token 또는 s_token · 24~64자) 보유를 증명해야 하고,
--       증명한 토큰의 역할이 stored_role 이 됩니다(증인 토큰으로는 연결할 수 없음).
--       이미 다른 사람이 소유면 {ok:false, reason:'already_owned'}.
--   [6] jaksim_my_rooms() : 내가 소유·연결한 계약 목록(로그인만으로 방 열기 · 폰 변경 복구).
--       방 번호·역할·약속 이름·이름·시작일·금액·성공 기준·테마·회차·갱신 시각과
--       소유자 열쇠(c/s/w)를 돌려줍니다 — 소유자는 RLS 로 이미 자기 방 행을 읽을 수 있으므로
--       새로 노출되는 정보가 없고, 새 기기에서도 초대 링크·초대 열쇠 재발급이 그대로 동작합니다.
--   [7] jaksim_leave_room(p_room) : 내 계정 연결만 해제(방·기록·초대 링크는 그대로).
--   [8] RLS : 로그인한 소유자에게만 jaksim_room(계약 · 사진 행) 직접 SELECT 개방.
--       쓰기 정책은 열지 않습니다(쓰기는 계속 RPC 로만 — 역할별 규칙·크기 제한·기간 검사 유지).
--       anon 은 지금처럼 전부 차단. ★ force row level security 는 금지(security definer 함수가
--       표 소유자권으로 읽어야 합니다 — 걸면 이 구조가 깨집니다).
--   [9] notify pgrst, 'reload schema' — PostgREST 가 새 함수 목록을 다시 읽습니다.
--
-- ■ [백업] 실행 전 1회 — 읽기 전용(어느 방도 건드리지 않음).
--   create schema if not exists jaksim_backup;
--   create table if not exists jaksim_backup.v311_room as
--     select id, c_token, s_token, w_token, created_at, updated_at, jsonb_array_length(ops) as n_ops
--       from public.jaksim_room;
--   select (select count(*) from jaksim_backup.v311_room) as rooms,
--          (select count(*) from public.jaksim_room where position('~' in id) = 0) as base_rooms,
--          (select count(*) from public.jaksim_room where position('~' in id) > 0) as photo_rows;
--   -- 기록 원문(ops)까지 백업하려면(용량 주의):
--   -- create table if not exists jaksim_backup.v311_room_full as select * from public.jaksim_room;
--
-- ■ 실행 직후 스모크 (SQL Editor — 아래 값은 예시이니 실제 방 열쇠로 바꿔 넣으세요)
--   ① 기존 방의 아이/부모/증인 열쇠로: select public.jaksim__role('<방번호>', '<열쇠>');
--      → 적용 전과 같은 역할(challenger / sponsor / witness)
--   ② 열쇠 2글자를 바꿔 넣기(비로그인·SQL Editor 는 auth.uid() 가 null): select public.jaksim__role('<방번호>', '<틀린열쇠>'); → null
--   ③ anon 공개키로 GET /rest/v1/jaksim_room?select=id&limit=1 → 401/403 (차단 유지)
--   ④ select count(*) from public.jaksim_room; → 백업 건수와 같음(변화 0)
--   ⑤ select * from public.jaksim_room_members; → 빈 표(아직 아무도 연결 전)
--   ⑥ select proname from pg_proc where proname in
--        ('jaksim__member_role','jaksim_claim_room','jaksim_create_room_owned','jaksim_my_rooms','jaksim_leave_room');
--   ⑦ select policyname, tablename from pg_policies
--        where tablename in ('jaksim_room','jaksim_room_members');
--   ⑧ select relname, relrowsecurity, relforcerowsecurity from pg_class
--        where relname in ('jaksim_room','jaksim_room_members');   -- relforcerowsecurity 는 false 여야 정상
--
-- ■ [되돌리기] v3.11 이전으로 (앱도 v3.10.6 으로 되돌릴 때 함께 실행)
--   begin;
--   drop function if exists public.jaksim_leave_room(text);
--   drop function if exists public.jaksim_my_rooms();
--   drop function if exists public.jaksim_claim_room(text, text);
--   drop function if exists public.jaksim_create_room_owned(text, text, text, text, text, jsonb);
--   drop function if exists public.jaksim__member_role(text);
--   drop policy if exists jaksim_members_read on public.jaksim_room_members;
--   drop policy if exists jaksim_room_owner_read on public.jaksim_room;
--   revoke all on public.jaksim_room from authenticated;
--   drop table if exists public.jaksim_room_members;
--   commit;
--   notify pgrst, 'reload schema';
--   -- 그리고 supabase/jaksim301_v34_update.sql 의 [2] jaksim__role 블록을 다시 실행하면
--   -- 역할 판정이 토큰 전용으로 돌아옵니다(기존 표·기록 데이터는 손대지 않습니다 — 신규 표만 삭제).
-- =====================================================================

begin;

-- ------------------------------------------------------------
-- [1] 방 ↔ 계정 매핑
-- ------------------------------------------------------------
create table if not exists public.jaksim_room_members (
  room_id     text not null references public.jaksim_room(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  stored_role text not null check (stored_role in ('challenger', 'sponsor')),
  status      text not null default 'active' check (status in ('active', 'revoked')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  primary key (room_id, user_id)
);

comment on table public.jaksim_room_members is
  '작심삼공일 v3.11 — 계약(방) 소유자 ↔ 로그인 계정(auth.users) 매핑. stored_role = 계약에서 맡은 역할(challenger|sponsor)';

-- 한 방에 활성 소유자는 1명
create unique index if not exists jaksim_room_members_one_owner
  on public.jaksim_room_members (room_id) where status = 'active';
create index if not exists jaksim_room_members_user
  on public.jaksim_room_members (user_id, status);

alter table public.jaksim_room_members enable row level security;
revoke all on public.jaksim_room_members from public, anon, authenticated;
grant select on public.jaksim_room_members to authenticated;   -- 정책으로 행 제한(아래 [8])

-- ------------------------------------------------------------
-- [2] 로그인 사용자의 멤버십 역할 — 'challenger' | 'sponsor' | null
--     security definer → 표 소유자권으로 읽으므로 RLS 재귀가 없습니다(force RLS 금지).
-- ------------------------------------------------------------
create or replace function public.jaksim__member_role(p_base text)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select m.stored_role
    from public.jaksim_room_members m
   where m.room_id = p_base
     and m.user_id = auth.uid()
     and m.status = 'active'
   limit 1;
$$;

comment on function public.jaksim__member_role(text) is
  '작심삼공일 v3.11 — 로그인한 사용자(auth.uid)가 이 계약에서 맡은 활성 역할(challenger|sponsor) 또는 null';

revoke all on function public.jaksim__member_role(text) from public, anon;
grant execute on function public.jaksim__member_role(text) to authenticated;   -- RLS 정책 평가에 필요
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.jaksim__member_role(text) to service_role;
  end if;
end $$;

-- ------------------------------------------------------------
-- [3] jaksim__role 확장 — "토큰이 먼저, 없거나 틀리면 로그인 멤버십"
--     ※ 시그니처·반환·권한 그대로. 기존 RPC 들은 본문 수정 없이 이 함수로 소유자를 인식합니다.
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
  v_w text;
  v_m text;
begin
  if p_base is null or p_base !~ '^[a-z0-9]{4,64}$' then
    return null;
  end if;

  -- ① 유효한 토큰이 있으면 토큰 역할 (v3.4 와 완전히 동일)
  if p_token is not null and p_token ~ '^[A-Za-z0-9_-]{24,64}$' then
    select c_token, s_token, w_token into v_c, v_s, v_w from public.jaksim_room where id = p_base;
    if v_c is not null and p_token = v_c then return 'challenger'; end if;
    if v_s is not null and p_token = v_s then return 'sponsor'; end if;
    if v_w is not null and p_token = v_w then return 'witness'; end if;
    /* 증인 링크 표 — 해제되지 않았고 기한 안일 때만 (기한은 서버 시각으로 확인) */
    if exists (select 1 from public.jaksim_witness w
                where w.room = p_base and w.token = p_token and w.revoked_at is null
                  and (w.expires_at is null or w.expires_at > now())) then
      return 'witness';
    end if;
  end if;

  -- ② 토큰이 없거나 틀리면 로그인 사용자의 활성 멤버십 역할
  v_m := public.jaksim__member_role(p_base);
  if v_m is not null then
    return v_m;
  end if;

  -- ③ 둘 다 없으면 null (anon 요청은 auth.uid() 가 null → 지금과 동일)
  return null;
end;
$$;
revoke all on function public.jaksim__role(text, text) from public, anon, authenticated;

-- ------------------------------------------------------------
-- [4] 로그인한 사람의 새 계약 — 방 생성 + 소유자 등록을 한 트랜잭션으로
--     반환: {ok:true, witness, own} | {ok:false, err:'login'|'bad_room'|'bad_token'|'bad_own'|'shape'|'too_big'|'slow_down'|'exists'}
--     ※ 멤버 등록에서 예외가 나면 함수 전체(방 생성 포함)가 롤백됩니다 — 미등록 방이 남지 않습니다.
-- ------------------------------------------------------------
create or replace function public.jaksim_create_room_owned(
  p_room text, p_c text, p_s text, p_w text, p_own text, p_ops jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  v_key  text;
  v_mine int;
  v_all  int;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'err', 'login');
  end if;
  if p_room is null or p_room !~ '^[a-z0-9]{4,24}$' then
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
  if p_own is null or p_own not in ('challenger', 'sponsor') then
    return jsonb_build_object('ok', false, 'err', 'bad_own');
  end if;
  if p_ops is null or jsonb_typeof(p_ops) <> 'array' or jsonb_array_length(p_ops) > 40 then
    return jsonb_build_object('ok', false, 'err', 'shape');
  end if;
  if octet_length(p_ops::text) > 300000 then
    return jsonb_build_object('ok', false, 'err', 'too_big');
  end if;

  -- 속도 제한 : v3.2 와 같게 같은 IP 시간당 60개, 전체 시간당 600개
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

  -- 같은 트랜잭션 : 소유자 등록. 여기서 실패하면 위 방 생성도 함께 롤백된다(예외를 잡지 않는다)
  insert into public.jaksim_room_members (room_id, user_id, stored_role, status)
  values (p_room, v_uid, p_own, 'active');

  insert into public.jaksim_rate (k) values (v_key);
  return jsonb_build_object('ok', true, 'witness', p_w is not null, 'own', p_own);
end;
$$;
revoke all on function public.jaksim_create_room_owned(text, text, text, text, text, jsonb) from public, anon;
grant execute on function public.jaksim_create_room_owned(text, text, text, text, text, jsonb) to authenticated;

-- ------------------------------------------------------------
-- [5] 기존 계약을 내 계정에 연결(claim) — 계약의 역할 토큰(c 또는 s) 보유 증명
--     반환: {ok:true, role} | {ok:false, reason:'login'|'bad_room'|'need_link'|'already_owned'}
-- ------------------------------------------------------------
create or replace function public.jaksim_claim_room(p_room text, p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_role  text;
  v_owner uuid;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'login');
  end if;
  if p_room is null or p_room !~ '^[a-z0-9]{4,64}$' then
    return jsonb_build_object('ok', false, 'reason', 'bad_room');
  end if;

  -- 증명 : 계약에 준 역할 토큰(아이 또는 부모). 증인 링크·틀린 열쇠는 연결할 수 없다.
  if p_token is not null and p_token ~ '^[A-Za-z0-9_-]{24,64}$' then
    select case when r.c_token is not null and r.c_token = p_token then 'challenger'
                when r.s_token is not null and r.s_token = p_token then 'sponsor'
                else null end
      into v_role
      from public.jaksim_room r
     where r.id = p_room;
  end if;
  if v_role is null then
    return jsonb_build_object('ok', false, 'reason', 'need_link');
  end if;

  select m.user_id into v_owner
    from public.jaksim_room_members m
   where m.room_id = p_room and m.status = 'active'
   limit 1;
  if v_owner is not null and v_owner <> v_uid then
    return jsonb_build_object('ok', false, 'reason', 'already_owned');
  end if;

  begin
    insert into public.jaksim_room_members (room_id, user_id, stored_role, status)
    values (p_room, v_uid, v_role, 'active')
    on conflict (room_id, user_id) do update
      set stored_role = excluded.stored_role, status = 'active', updated_at = now();
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'reason', 'already_owned');   -- 동시 연결 경합
  end;

  return jsonb_build_object('ok', true, 'role', v_role);
end;
$$;
revoke all on function public.jaksim_claim_room(text, text) from public, anon;
grant execute on function public.jaksim_claim_room(text, text) to authenticated;

-- ------------------------------------------------------------
-- [6] 내 계약 목록 — 로그인만으로 방 열기 · 폰 변경 복구의 진입점
--     최신 config op 의 약속 이름·이름·시작일·금액·기준·테마만 요약해 돌려줍니다.
--     열쇠(c/s/w)는 소유자가 RLS 로 자기 방 행을 읽을 수 있는 것과 같은 범위입니다.
-- ------------------------------------------------------------
create or replace function public.jaksim_my_rooms()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'room', m.room_id,
           'role', m.stored_role,
           'goal', left(coalesce(cfg.v->>'goal', ''), 20),
           'names', coalesce(cfg.v->'names', '{}'::jsonb),
           'start', coalesce(cfg.v->>'start', ''),
           'perDay', case when coalesce(cfg.v->>'perDay', '') ~ '^[0-9]{1,7}$' then (cfg.v->>'perDay')::int else 0 end,
           'passDays', case when coalesce(cfg.v->>'passDays', '') ~ '^[0-9]{1,2}$' then (cfg.v->>'passDays')::int else 27 end,
           'theme', case when cfg.v->>'theme' in ('photo', 'receipt') then cfg.v->>'theme' else 'photo' end,
           'round', case when coalesce(cfg.v->>'round', '') ~ '^[0-9]{1,3}$' then (cfg.v->>'round')::int else 1 end,
           'c', r.c_token, 's', r.s_token, 'w', r.w_token,
           'updated_at', floor(extract(epoch from r.updated_at) * 1000)::bigint
         ) order by r.updated_at desc), '[]'::jsonb)
    from public.jaksim_room_members m
    join public.jaksim_room r on r.id = m.room_id
    left join lateral (
      select case when jsonb_typeof(e->'v') = 'object' then e->'v' else '{}'::jsonb end as v
        from jsonb_array_elements(coalesce(r.ops, '[]'::jsonb)) with ordinality as t(e, i)
       where e->>'k' = 'config'
       order by i desc
       limit 1
    ) cfg on true
   where m.user_id = auth.uid() and m.status = 'active';
$$;
revoke all on function public.jaksim_my_rooms() from public, anon;
grant execute on function public.jaksim_my_rooms() to authenticated;

-- ------------------------------------------------------------
-- [7] 내 계정 연결만 해제 — 멤버 행만 지웁니다(방·기록·초대 링크는 그대로)
-- ------------------------------------------------------------
create or replace function public.jaksim_leave_room(p_room text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_n   integer := 0;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'login');
  end if;
  if p_room is null or p_room !~ '^[a-z0-9]{4,64}$' then
    return jsonb_build_object('ok', false, 'reason', 'bad_room');
  end if;
  delete from public.jaksim_room_members m
   where m.room_id = p_room and m.user_id = v_uid;
  get diagnostics v_n = row_count;
  return jsonb_build_object('ok', true, 'removed', v_n);
end;
$$;
revoke all on function public.jaksim_leave_room(text) from public, anon;
grant execute on function public.jaksim_leave_room(text) to authenticated;

-- ------------------------------------------------------------
-- [8] RLS 정책 — 로그인한 소유자에게만 SELECT 개방 (쓰기 정책은 열지 않음 · force RLS 금지)
--     jaksim_room 한 표에 계약 행(id)과 사진 행(id~p~날짜)이 함께 있습니다 →
--     split_part(id, '~', 1) 로 기준 방의 멤버십을 봅니다.
--     anon 은 grant 가 없어 지금처럼 전부 차단됩니다.
-- ------------------------------------------------------------
grant select on public.jaksim_room to authenticated;

drop policy if exists jaksim_room_owner_read on public.jaksim_room;
create policy jaksim_room_owner_read on public.jaksim_room
  for select to authenticated
  using (public.jaksim__member_role(split_part(id, '~', 1)) is not null);

-- 멤버 표 : 내 행 + 내가 소유한 방의 행
drop policy if exists jaksim_members_read on public.jaksim_room_members;
create policy jaksim_members_read on public.jaksim_room_members
  for select to authenticated
  using (user_id = auth.uid() or public.jaksim__member_role(room_id) is not null);

commit;

notify pgrst, 'reload schema';

-- =====================================================================
-- 확인용 (선택)
--   (1) 새 함수: select proname from pg_proc where proname in
--         ('jaksim__member_role','jaksim_claim_room','jaksim_create_room_owned','jaksim_my_rooms','jaksim_leave_room');
--   (2) 정책: select policyname, tablename, cmd from pg_policies
--         where tablename in ('jaksim_room','jaksim_room_members');
--   (3) force RLS 꺼짐 확인(둘 다 false 여야 정상):
--       select relname, relrowsecurity, relforcerowsecurity from pg_class
--         where relname in ('jaksim_room','jaksim_room_members');
--   (4) anon 차단 유지:
--       curl "https://dvguhjohruxjlynysams.supabase.co/rest/v1/jaksim_room?select=id&limit=1" -H "apikey: <publishable key>"
--       → 401/403 (표 권한 없음)
-- =====================================================================
