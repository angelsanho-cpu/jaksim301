# 작심삼공일 (jaksim301) — v2.3

> 부모와 아이가 30일 동안 지키는 **보상 계약서**.
> 아이는 하루 5초 인증 → 30칸 보드가 채워지고, 30일 뒤 부모가 보상을 건넵니다.
> **두 가지 스킨**: 📸 포토캘린더(딥블랙) · 🧾 영수증·티켓(아날로그)

- 라이브: https://angelsanho-cpu.github.io/jaksim301/
- 데모 방: https://angelsanho-cpu.github.io/jaksim301/?room=demo301
- 영수증 스킨 데모: `?room=demo301&theme=receipt`
- 응원자(부모) 화면: `?room=demo301&role=sponsor` (별칭 `role=supporter` · `role=b`)
- 새 계약서: `?new=1`
- 개인정보처리방침: [`privacy.html`](privacy.html)

## 0. v2.3에서 바뀐 것 (디자인 정리 + 보안·권한 마무리)

자세한 항목별 결과: [`docs/V23_CHANGES.md`](docs/V23_CHANGES.md) · 진단 문서: [`docs/UI_REVIEW_v22.md`](docs/UI_REVIEW_v22.md), [`docs/COMMERCIALIZATION_v22.md`](docs/COMMERCIALIZATION_v22.md)

**디자인**
- 한글이 코딩용 글꼴(나눔고딕코딩)로 나오던 문제 제거 → **한글은 언제나 Pretendard**, 고정폭(IBM Plex Mono)은 영수증의 영문 머리글·숫자에만(`--print`)
- 글자 크기 31종 → 타입 스케일로 정리, **11px 미만 0곳**, 굵기 900 제거(400·600·700 + 큰 숫자만 800)
- 보조 글자 대비 3.5:1 → **약 5:1**(포토 `--ink-3 #8A93A3`, 영수증 `#625B50`)
- 헤더에서 테마 스위치·역할 칩 제거(제목 + "OO의 화면"만), 테마는 계약서 탭 `화면 스타일`에서
- 오늘 화면은 **인증 버튼이 맨 위**, 카드 테두리 제거, 아직 오지 않은 칸은 옅게, 강조색은 버튼·오늘 칸에만
- 새 계약서를 **1 약속 · 2 보상 · 3 이름·서명** 3단계로, 계약서 탭은 CTA 1개 + 목록 메뉴
- 버튼 속 이모지 → SVG 아이콘, 하단 탭 아이콘 SVG, 영수증 도장 단순화

**보안·권한** — [`supabase/jaksim301_v23_secure.sql`](supabase/jaksim301_v23_secure.sql) (v2.2 SQL 대체)
- **역할 권한을 서버가 검사**: 아이 열쇠로는 인증·건너뛰기·찌르기·사진만, 부모 열쇠로는 보상 도장·동의·초기화·삭제만. 계약 조건(config)은 만들 때만
- 기기마다 **내 역할(own)** 을 기억하고 그 열쇠로만 기록 → 상대 화면은 **미리보기**(기록 불가)
- **보호자 동의**: 부모가 만들면 만들 때 체크, 아이가 만들면 부모가 링크를 열고 [동의하고 시작하기] → 그 전엔 사진 없이 인증
- 방 삭제·사진 삭제는 **부모 열쇠만**, 방 생성은 **IP당 시간당 20개**(전체 2만 개 상한 제거)
- 없는 방 / 틀린 열쇠 → 같은 오류(`denied`), 찌르기 방당 200개 상한
- 서버에 **없는 이벤트만 40개씩 나눠 전송**(v2.2는 이벤트가 50개를 넘으면 동기화가 멈출 수 있었음)
- 예전 표의 방은 새 표로 옮기고, **처음 만든 기기가 열면 자동으로 되찾기**(`jaksim_claim`)
- 데모 방은 서버에 쓰지 않음(누구나 데모를 망가뜨릴 수 있던 문제)

**성장·운영**
- 익명 통계 `jaksim_track`: 날짜 × 이벤트 × 유입경로 횟수만(개인정보 없음). 증명서·계약서 QR은 `?ref=qr`
- 홈만 검색 색인 허용(방·계약서 화면은 noindex), canonical · og:image(`og-image.png` 1200×630)
- 인증 사진은 카메라로 바로 찍기(`capture="environment"`, v2.3 이후 계약)
- 테스트: [`tests/ui-smoke.js`](tests/ui-smoke.js)(서버 없이 10화면) · [`tests/e2e-local-db.js`](tests/e2e-local-db.js)(로컬 PostgreSQL로 부모·아이 흐름 25개 확인)

## 2. 화면

| 화면 | 내용 |
|---|---|
| 홈 | 부모 ↔ 자녀 히어로 · 30칸 보드 프리뷰 · 아이 미션 3+1 · 3단계 안내 |
| 새 계약서 | 약속 티켓 미리보기 · ① 약속(누가 쓰는지 · 약속 · 인증 방식 · 성공 기준) ② 보상(하루 금액 · 완주 보너스) ③ 이름·화면 스타일·서명·보호자 동의 |
| 오늘 · 아이 | **오늘 인증 카드(맨 위)** · 저금통/영수증 · 30칸 보드 · 건너뛰기 · 찌르기 |
| 오늘 · 부모 | 보호자 동의 카드(필요할 때) · 아이의 오늘 상태 · 찌르기 · 아이 화면 미리보기 · 누적 통계 |
| 정산 | 인증일수 × 1일 금액 · 성공 기준 · **완주 보상 도장** · **다음 30일 이어가기** · 송금 안내(당사자) · 타임라인 · 증명서 PNG |
| 계약서 | 계약 원문 + 서명 · 초대 링크(CTA 1개) · 카드 PNG · 상대 화면 미리보기 · 화면 스타일 · 기록 삭제/방 초기화(부모만) · 개인정보처리방침 |

## 3. 기술 구조

```
방 1개 = public.jaksim_room 행 1개(SQL 적용 시) 또는 public.jaksim301_rooms 행 1개(폴백)
  id, c_token, s_token, ops(jsonb 배열), created_at, updated_at
이벤트 = { id, t, k, date, ... }
  k = config  계약 조건(목표·금액·보너스·이름·성공기준·시작일·서명·테마)
      check   인증 (date, memo, hasPhoto)
      skip    건너뜀 (date) · undo  그 날 취소 (date)
      nudge   찌르기 (from)
      reward  보상 지급 도장 (by) · reward-undo  도장 취소
      consent 보호자 동의 (부모)
      reset   인증 기록 초기화
서버가 각 이벤트에 r = 작성자 역할(challenger | sponsor)을 붙인다 (v2.3)
같은 id는 1회만 반영 → 여러 기기에서 중복 없음
사진 = '<방>~p~<날짜>' 행에 480px JPEG 1장
```

- 동기화: RPC(토큰) 또는 REST 4초 폴링 → 기기 저장(localStorage) → BroadcastChannel(같은 기기 탭)
- 쓰기: 서버에 아직 없는 이벤트만 40개씩 (`Sync.known`)
- 열쇠: `localStorage['jaksim301:tk:<방>'] = { challenger, sponsor, own }` — 쓰기는 `own` 역할의 열쇠로만
- 화면이 숨겨지면 폴링 정지, 복귀 시 즉시 1회
- 아이콘은 인라인 SVG, 영수증 톱니는 SVG 배경

## 4. Supabase 적용 (한 번만)

1. Supabase 대시보드(`gamsung-portal`) → SQL Editor
2. [`supabase/jaksim301_v23_secure.sql`](supabase/jaksim301_v23_secure.sql) 전체 붙여넣고 Run — v2.2 SQL은 실행하지 않아도 됩니다(이미 실행했어도 그대로 덮어써짐)
3. 확인
   - 앱 공개 키로 `/rest/v1/jaksim301_rooms?select=id` → `demo301`만 보여야 함
   - `select id, (c_token is null) as unclaimed, jsonb_array_length(ops) from public.jaksim_room order by updated_at desc limit 20;`
   - 지표: `select day, ev, ref, n from public.jaksim_stat where day > current_date - 7 order by day desc, ev;`

> 실행 전에는 앱이 예전 표(`jaksim301_rooms`)로 동작하고, 계약서 탭에 **"서버 보호 설정이 아직 적용되지 않은 방"** 안내가 나옵니다.
> 실행하면 예전 방은 새 표로 옮겨지고, **그 방을 만든 기기**에서 한 번 열면 열쇠가 등록되어 다시 둘이 쓸 수 있습니다.
> 표는 `ansim_ping_rooms`·`portal_*`와 분리되어 있습니다.

## 5. 배포

GitHub Pages(`main` 브랜치 루트) — `angelsanho-cpu/jaksim301`. 정적 파일만 있어 빌드가 없습니다.
`index.html`의 `style.css?v=` · `app.js?v=`를 함께 올려야 캐시에 걸리지 않습니다. (v2.3 = `?v=24`)

## 6. 검수 파일

- `preview_v23_today.png` · `preview_v23_receipt.png` · `preview_v23_create.png` — 390×844 (v2.3)
- `og-image.png` — 1200×630 공유 미리보기
- `preview_v22_create.png` — 390×844, 부모·자녀 새 계약서 (v2.2)
- `preview_v22_settle.png` — 390×844, 정산·완주 보상 (v2.2)
- `preview_v22_cert.png` — 증명서 PNG 1080×1920 하단 QR·워터마크 (v2.2)
- `preview_v21_*`, `preview_v2_*` — 이전 검수본(보관)
- `preview.html` — 390px 프레임으로 나란히 보는 검수 페이지

## 7. 남은 한계 (실서비스 전에)

1. **SQL 실행**: 위 4번을 실행해야 열쇠 검사·역할 권한·삭제 제한이 켜집니다. (코드는 준비됨)
2. **사진 저장 위치**: 사진은 여전히 DB 행(jsonb)에 들어갑니다. 비공개 Storage 버킷 + 서명 URL로 옮기는 것이 다음 단계입니다.
3. **알림**: 웹 푸시(서비스 워커 + 발송 서버)가 없어 찌르기는 앱을 열어야 보입니다. 유지율에 가장 큰 영향을 주는 남은 과제입니다.
4. **계정·링크 복구**: 열쇠는 기기에만 있습니다. 링크를 잃으면 다른 기기의 '내 화면 링크 복사'로만 옮길 수 있습니다.
5. **본인 확인**: 보호자 동의는 체크 방식이라, 실제 보호자인지 확인하지는 않습니다.
6. **국외 이전 고지**: Supabase 프로젝트 리전을 확인해 개인정보처리방침에 이전 국가·항목을 적어야 할 수 있습니다(법률 검토).
7. Supabase 무료 플랜은 7일 미접속 시 프로젝트가 일시정지됩니다.
8. 데모 방의 시작일은 최초 시드 시점 기준이라 시간이 지나면 `D+N`이 늘어납니다.

---

<details><summary>v2.2 변경 내역 (보관)</summary>

### v2.2에서 바뀐 것

### ① 타깃을 부모 ↔ 자녀 보상 계약 하나로
- 첫 화면 카피·예시·기본값을 **부모 ↔ 자녀 30일 보상 계약**으로 모았습니다.
- 아이 미션 프리셋 3가지: **매일 책 20분 읽기 · 영단어 20개 외우기 · 방 정리·할 일 끝내기** (직접 입력도 가능).
- 새 계약서의 유형 선택을 없애고 **부모 ↔ 자녀 고정** 카드로 바꿨습니다. (v2.1에 만든 `couple`·`dream` 방은 내부 정의를 남겨 두어 그대로 열립니다.)
- **보상 입력**을 두 단계로 나눴습니다: 하루 금액 칩(5천원·1만원·2만원·직접) + **완주 보너스**(🎁 갖고 싶은 선물 · 🎮 게임 30분 · 🍗 치킨 한 마리 · 🎡 놀이공원 하루 · 직접 입력). 보너스는 티켓·계약서·정산에 함께 표시됩니다.
- 이름 칸을 **도전자 · 아이 / 응원자 · 엄마·아빠**로 안내하고, 티켓·영수증·계약서·증명서에 그대로 이어집니다.
- 기본 하루 금액을 5,000원으로 낮췄습니다(아이 보상 기준).

### ② 보안 잠금 — 초대 토큰 + RLS
- `index.html`에 `<meta name="referrer" content="no-referrer">` 추가.
- 방을 만들 때 `crypto.getRandomValues`로 **192비트 토큰 2개**(도전자 `c`, 응원자 `s`)를 만듭니다.
- 초대 링크는 `?room=…#k=<토큰>` 형식이고, 링크를 연 기기는 토큰을 방별로 저장한 뒤 **`history.replaceState`로 주소창에서 `#k=`를 지웁니다.** (v2.1의 토큰 없는 `?role=` 링크도 그대로 열립니다.)
- Supabase는 **RPC + RLS**로 바꿉니다: [`supabase/jaksim301_v22_rls.sql`](supabase/jaksim301_v22_rls.sql)
  - `public.jaksim_room` 표: 정책 없음 + anon/authenticated 권한 회수 → 직접 조회·수정 불가
  - `jaksim_pull(room, token)` · `jaksim_push(room, token, ops)` · `jaksim_create_room(room, c, s, ops)` · `jaksim_delete_room` · `jaksim_delete_photos`
  - 크기·건수 제한: 방당 이벤트 400건 · 1.2MB, 요청 1회 400KB/50건, 사진 1장 300KB, 방 생성 300KB/40건, 표 전체 2만 방
  - 레거시 `public.jaksim301_rooms`는 `using (true)` 공개 정책을 내리고 **demo301만 읽기**를 남깁니다.
- 앱은 **RPC 우선**으로 시도하고, SQL을 아직 실행하지 않아 함수가 없으면 **기존 REST 경로로 자동 폴백**합니다. (SQL 실행 후에는 자동으로 RPC 사용)
- 링크에 토큰이 없는 예전 방·데모 방은 종전처럼 REST로 열립니다.

### ③ 성장 루프 — 증명서·계약서 하단 워터마크 + QR
- 증명서 PNG(포토/영수증)와 계약서 카드 PNG 하단에 **`작심삼공일 · 30일 약속 계약서` + 서비스 주소 + QR**을 함께 그립니다.
- QR은 같은 오리진 정적 파일 `qr-home.png`(서비스 주소, 오류정정 M)이라 캔버스가 오염되지 않고 오프라인에서도 그려집니다.

### ④ 완주 후 흐름 — 보상 지급 도장 + 다음 30일
- 정산 화면에 **`[🎁 보상 지급 완료 도장]`**: 성공 기준을 채우면 응원자(부모)가 찍고, `reward` 이벤트로 저장되어 정산에 도장(날짜·역할)이 남습니다. 잘못 찍으면 `도장 취소`로 되돌립니다.
- **`[🔥 다음 30일 이어가기]`**: 이름·약속·금액·보너스·서명을 그대로 이어받아 새 계약서(`?new=1&next=1`)를 엽니다. 시작일은 오늘로 리셋됩니다.

### ⑤ 개인정보처리방침 + 기록 삭제
- [`privacy.html`](privacy.html) 생성: 받는 정보, 쓰는 목적, 보관·삭제, **만 14세 미만 보호자 지도**, 제3자 제공·처리위탁, 초대 링크 주의, 문의.
- 홈·새 계약서·계약서 화면 하단에 방침 링크.
- 계약서 화면의 **`[기록 삭제 / 방 초기화]`** → ① 인증 기록만 지우기(`reset` 이벤트 + 사진 캐시 삭제, RPC가 있으면 서버 사진 행도 삭제) ② 방 삭제(계약까지, RPC `jaksim_delete_room`). SQL 미적용 상태에서는 서버 사본 삭제가 제한된다는 점을 화면 안내문과 방침에 적었습니다.

### ⑥ 최적화
- `manifest.webmanifest`의 `background_color`·`theme_color`를 `#07080B`로 통일(앱과 같은 딥블랙).
- `document.visibilityState !== 'visible'`이면 폴링을 멈추고(요청 없음), 화면이 돌아오면 `visibilitychange`에서 **즉시 1회 동기화**합니다.
- 증명서 요약 문구를 한 줄로 줄이고 하단 QR 띠 자리를 확보하도록 캔버스 레이아웃을 정리했습니다.


</details>
