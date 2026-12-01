-- ============================================================
-- 작심삼공일 — Supabase 저장소 (프로토타입 v1)
-- · 프로젝트: gamsung-portal 과 같은 Supabase 프로젝트를 쓰지만
--   테이블은 완전히 분리된 public.jaksim301_rooms 하나만 씁니다.
-- · 기존 테이블(gamsung portal_*, ansim_ping_rooms)은 건드리지 않습니다.
-- · 실행 위치: Supabase 대시보드 → SQL Editor → 전체 붙여넣고 Run
-- · 2026-12-02 이 SQL로 실제 생성·적용했습니다.
-- ============================================================

create table if not exists public.jaksim301_rooms (
  id         text primary key,          -- 방 번호 (계약서 1건 = 행 1개)
  ops        jsonb not null default '[]'::jsonb,  -- 이벤트 배열 (config·check·skip·undo·nudge)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.jaksim301_rooms is '작심삼공일 계약 방 (방 1개 = 행 1개, 이벤트 배열 ops)';

alter table public.jaksim301_rooms enable row level security;

-- 프로토타입: 로그인 없는 링크 앱이라 방 번호를 아는 사람이 읽고 쓸 수 있게 둡니다.
-- (실서비스 전에는 초대 토큰·참여자 한정 정책으로 바꿔야 합니다 — jaksim301/README.md 참고)
drop policy if exists jaksim301_public_all on public.jaksim301_rooms;
create policy jaksim301_public_all on public.jaksim301_rooms
  for all to public using (true) with check (true);

-- PostgREST(anon / publishable 키)에 권한 부여
grant select, insert, update on public.jaksim301_rooms to anon, authenticated;

-- 확인용
-- select id, jsonb_array_length(ops) as events, updated_at
--   from public.jaksim301_rooms order by updated_at desc limit 10;
