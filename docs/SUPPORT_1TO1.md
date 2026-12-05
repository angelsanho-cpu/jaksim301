# 1:1 오류 문의 (공통 Supabase RPC · 작심삼공일 · 안심핑)

부모·아이가 화면에서 바로 오류를 알리고, **사진(최대 2장)까지 붙여** 보내는 창구입니다.
보낸 문의와 사진은 **30일 뒤 서버가 자동으로 지웁니다.**
안심핑과 **같은 Supabase 프로젝트**(`dvguhjohruxjlynysams`)의 **같은 함수**를 `p_app` 만 바꿔 씁니다.

- 서버: `supabase/support_1to1.sql` (한 번 실행 · 두 번 실행해도 안전)
- 앱: `app.js` 의 `Support` 객체, `style.css` 의 `.sp-*`
- 검사: `tests/v36/support.py` (브라우저 76항목) · `tests/security_scan.py --offline`
- 스크린샷: `/workspace/reports/jaksim-support/`

## 1. 어디에 있나

| 자리 | 단추 |
|---|---|
| 계약서 상단 **더보기** 메뉴 | `🛠️ 1:1 오류 문의` |
| **사용법(도움말)** 시트 맨 아래 | `🛠️ 1:1 오류 문의` |
| **계약서 탭** 메뉴 목록 | `1:1 오류 문의` |

## 2. 화면

1. **분류** — 화면 오류 · 알림 · 나무·편지 · 증인·공유 · 기타 (44px 칩 · `aria-pressed`)
2. **제목**(2~80자) · **내용**(5~2,000자)
3. **사진** — 최대 2장. canvas로 **가로 1000px 이하 · JPEG 0.72 · 300KB 이하**로 줄여 보냅니다.
   (300KB가 넘으면 화질을 0.46까지 낮추고, 그래도 넘으면 가로를 70%로 한 번 더 줄입니다)
4. **함께 보내는 정보**(접어 둠) — 앱 버전(`v3.5`) · 역할 · 테마 · 글자 크기 · 화면 크기 · 브라우저 종류
5. `문의 보내기` → 접수번호(`JS-XXXXXXXX`)와 "30일 뒤 자동 삭제" 안내
6. **내 문의 내역** — 이 기기에서 보낸 문의와 **운영자 답변**. 항목을 누르면 내용·사진·답변 전체

## 3. 본인 문의만 보이는 방식

- 앱이 `SHA-256('jaksim301|방 번호|이 기기의 문의 코드')` 64자리를 만들어 `lookup_hash` 로 보냅니다.
- **문의 코드**(32자리 hex)는 그 기기의 `localStorage` 에만 있고 서버로 보내지 않습니다.
  문의를 처음 보낼 때 만들어지고, 앱 데이터를 지우면 함께 사라집니다(그때는 지난 문의를 볼 수 없음).
- 서버는 `lookup_hash` 가 같은 문의만 돌려줍니다 → **다른 사람·다른 기기·다른 앱(안심핑)의 문의는 보이지 않습니다.**
- 이름·전화번호·이메일·위치·연락처는 받지 않습니다. 사진에 찍혀 있으면 함께 올라가므로 화면에서 "이름·전화번호는 보내지 않아요"로 안내합니다.

## 4. 서버 함수 (`support_1to1.sql`)

| 함수 | 부를 수 있는 곳 | 하는 일 |
|---|---|---|
| `support_submit(p_app, p_room, p_lookup_hash, p_category, p_title, p_body, p_photos, p_meta)` | 앱(anon) | 문의 저장. 제목·내용·사진(2장·420KB/장)·meta(정해진 키만) 검증. 열쇠·IP별 시간당 5건 제한 |
| `support_my_list(p_app, p_lookup_hash, p_limit=20)` | 앱(anon) | 내 문의 목록(사진은 **개수만** — 응답을 가볍게). 답변 포함 |
| `support_ticket_get(p_app, p_lookup_hash, p_no)` | 앱(anon) | 문의 1건(사진 포함) |
| `support_answer(p_no, p_answer)` | **대시보드·service_role 만** | 운영자 답변. `status='answered'` |
| `support_purge()` | 크론 | `expires_at < now()` 삭제. 매일 **04:40 KST** (`support-purge`) |
| `support__ip/__rate/__app` | 내부 | IP 해시 · 횟수 제한 · 앱 이름 확인 |

- 표 `support_ticket`·`support_rate` 는 **RLS 켜고 anon/authenticated 권한 회수** → 앱은 함수로만 접근합니다(직접 `select` 는 `permission denied`).
- `expires_at` 기본값 = `now() + interval '30 days'`. 접수할 때도 만료분을 함께 지워, 크론이 밀려도 30일을 넘기지 않습니다.

## 5. 운영자(약사님)가 답변하는 법

Supabase 대시보드 → SQL Editor:

```sql
-- 1) 새 문의 보기
select no, category, title, created_at, meta->>'ver' as ver, meta->>'role' as role,
       jsonb_array_length(photos) as photos
  from public.support_ticket
 where status = 'open'
 order by created_at desc;

-- 2) 사진까지 보기 (data URL — 브라우저 주소창에 붙이면 이미지로 열림)
select photos->>0 from public.support_ticket where no = 'JS-XXXXXXXX';

-- 3) 답변 달기 (앱의 '내 문의 내역'에 바로 보임)
select public.support_answer('JS-XXXXXXXX', '사진을 다시 올려 주시면 확인할게요.');
```

앱(익명 키)으로는 `support_answer` 를 부를 수 없습니다(`permission denied for function support_answer` 확인).

## 6. 30일 자동 삭제 확인

- 크론: `select jobname, schedule, active from cron.job where jobname = 'support-purge';` → `40 4 * * *` · active
- 수동: `select public.support_purge();`
- 시험: `expires_at` 을 과거로 넣고 `support_purge()` 를 부르면 그 행이 지워집니다(2026-12-05 실제 확인).

## 7. 접근성·화면 기준

- 세 스킨(딥블랙 포토 · 낮 포토 · 영수증)에서 제목·안내·라벨·칩·작은 글씨 **대비 4.5:1 이상** (브라우저에서 계산해 확인)
- 단추·칩·목록 항목 **44px 이상**, 사진 빼기 단추도 44px
- `alert/confirm/prompt` 0 (앱 안 시트), `sw.js`·CSP 그대로 (`img-src 'self' data: blob:` 로 미리보기만 추가 사용)
- 390px에서 **가로 넘침 0**

## 8. 안심핑에서 쓰려면

같은 함수를 `p_app='ansim'` 으로 부르면 됩니다. 접수번호 접두어가 `AN-` 으로 바뀌고,
안심핑 문의는 작심삼공일 앱에서 보이지 않습니다(앱별로 나눠 저장).
