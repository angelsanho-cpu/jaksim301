# v3.11.4 — P2 폴리시 : 테마/인증 구분 보조문구 · 펼친 화면 미리보기 2열 (2026-12-31)

닷뚜기 Fold 7 최종 감사(2026-12-31)의 작심삼공일 **P2 2건**을 반영한 소규모 UX 패치입니다.
**DB 스키마·RLS·RPC·Edge Function·cron, `minggi-test/`·`chores/` 는 바꾸지 않았습니다.**

## 1. P2 — 포토/영수증 테마 vs 인증 방법 구분

- **문제** : 홈 상단 `포토·영수증` 스위치와 사진이 채워진 예시 보드가 "사진 인증이 기본"처럼 보일 수 있음(새 계약서 기본 인증은 v3.11.3에서 `체크 1번`).
- **홈 상단 스위치 아래 한 줄 보조문구**(`themeNote()` → `#themeNote.theme-note`):
  `화면 테마만 바뀌어요 · 인증은 체크 1번이 기본`
  - 14px · `var(--ink-2)` · `word-break: keep-all` · 오른쪽 정렬.
  - 실측 대비: photo 10.70:1 · receipt 8.09:1 · 낮 포토 8.54:1 (기준 ≥ 4.5:1).
  - 390px에서 1줄(높이 20px, line-height 20px).
- **홈 예시 보드 아래 안내**(`homeBoard()` → `.hero-board-note`):
  `✓ 예시 화면이에요 · 실제 인증은 체크 1번이 기본`
- **새 계약서 '화면 스타일' 접이식 아래 안내**(`.theme-pick-note`):
  `화면 스타일만 바뀌어요 · 인증 방법은 위에서 ‘체크 1번 / 사진 1장’으로 따로 골라요`
- 테마 전환(`data-act="theme"`, 포토 ↔ 영수증)과 예시 보드 캡션(`30일 포토 보드` ↔ `30일 도장 카드`)은 그대로 동작한다.

## 2. P2 — 펼친 화면(≥900px) 미리보기 카드 2열

- **문제** : 펼친 화면(폴드7 ~1968px)에서도 앱 폭이 430px로 고정되어 좁아 보임. 다만 폼을 좌우 2열로 나누면 부모/아이 순서가 흐려질 수 있음.
- **해결** : `renderCreate()` DOM을 아래처럼 감쌌다(추가 요소만, 내용·id·순서 변화 없음).
  ```
  .create-grid
    ├ .create-form   (1 약속 → 2 보상 → 3 이름·서명 · 화면 스타일 · 편지)
    ├ .create-side   (aside, aria-label="계약서 미리보기" — .pre-sign · .ticket-preview · 30일 여정)
    └ .create-sign   (서명 칸 · 동의 · 만들기 버튼 · 안내)
  ```
- **모바일(390px, 기본)** : `.create-grid` 는 일반 블록 → `폼 → 미리보기 → 서명` 순서 그대로 **단일 열**, 간격 그대로.
- **펼친 화면(`@media (min-width: 900px)`)** :
  - `.app.create` 최대 폭 1000px (좌우 여백 28px).
  - `.create-grid { display:grid; grid-template-columns: minmax(0,1fr) minmax(320px,380px); column-gap:28px }`
  - `.create-form`(1행) → `.create-sign`(2행) 은 **왼쪽 한 열에서 위→아래 선형** 그대로.
  - `.create-side` 는 오른쪽 열 1~2행 span + `position: sticky; top:16px` — 미리보기 카드만 옆에 붙는다.
  - 실측: 1280px — form x=168 w=536, side x=732 w=380; 1968px — form x=512 w=536, side x=1076 w=380.

## 3. 버전·캐시

- `VERSION: '3.11.4'` · `index.html ?v=80`(app 2곳·css) · `sw.js?v=80` · 캐시 `jaksim301-v3114-80` · sw 머리 주석.
- README 제목 v3.11.4.
- `privacy.html`·`terms.html` 개정일·성명 변경 없음(수집 항목·정책 변동 없음).

## 4. 검사

- 신설 `tests/v3114/features.py` (56항목, 전부 통과): 보조문구·예시 보드 안내의 3테마 대비 ≥ 4.5·1줄·14px, 테마 전환, 390px 단일 열·순서, 1280/1968 2열·선형 순서·앱 폭, 버전 짝, 가로 넘침 0 · JS 오류 0.
- `tests/run_all.py` SUITES에 `v3114/features` 추가.
- 기존 화면 스위트 전부 그대로 통과(v30·v31·v32·v33·v34·v35·v36·v37·v38·v39계열·v393~v399·v3100~v3106·v311·v382·chores) + 매니페스트 3종 + 보안 120/120.
- 검사 스크린샷: `reports/jaksim-v3114/`(`home-390-photo.png`, `home-390-receipt.png`, `create-390.png`, `create-1280.png`, `create-1968.png`).
