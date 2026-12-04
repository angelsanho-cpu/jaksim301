# 작심삼공일 v3.2 — v3.1 검토 · 보안 CI · 160가지 업데이트

> 기준 v3.1(`5a01abb`, `app.js?v=36`) → v3.2(`app.js?v=37`), 2026-12-04

> 이 문서의 모든 항목은 `tests/v32/manifest.json` 과 1:1이며, `python3 tests/v32/verify_manifest.py` 가 파일 안의 실제 코드 조각과 대조한다.

## 한눈에

| 확인 | 결과 |
|---|---|
| v3.1 10+ 수정 실제 동작 | 동의 안내·이메일 제거·학원 60개·720px·소원권·잠금화면 숨김·받을 돈·냉장고 QR 모두 코드 일치. 새 결함 3건 발견·수정 |
| v3.2 구현 항목 | **160가지** (버그 23 · 보안 21 · 성능 20 · 접근성 23 · 새 기능 35 · 동기화 15 · CI 5 · 문서 3 등) |
| 기능 검사 | 41/41 (`tests/v32/features.py`) |
| 화면 전수 | 324/324 (`tests/v32/audit.py` · 부모·아이·증인 × 포토/영수증 × 390·360) |
| 구현 대조 | 160/160 (`tests/v32/verify_manifest.py`) |
| 보안 정적 | 79/79 (`tests/security_scan.py --offline`, SARIF 출력) |
| SQL | v24→v30→v31→v32 를 실제 PostgreSQL 16.2 에서 **두 번 실행**해 오류 0 · 역할/증인/확인/편지 동작 확인 |
| 자동 점검 | `ci/security-scan.yml` — 자체 스캔 · Playwright · Semgrep · gitleaks · CodeQL (GitHub workflows 권한이 없어 활성화만 남음) |

## 1. v3.1 검토에서 새로 찾은 결함 (v3.2에서 수정)

| # | 결함 | 원인 | 수정 |
|---|---|---|---|
| 1 | 신뢰 카드·저장 정보 표의 아이콘이 **빈칸** | `ic('key')`·`ic('list')` 를 쓰는데 ICONS 에 정의가 없음 | 아이콘 3종(key·list·lock·team) 추가 (V32-001) |
| 2 | iOS 14.4 에서 **토스트가 버튼을 가림** | `body.sheet-lock .toast, body:has(...) .toast` 한 규칙이라 `:has()` 미지원 브라우저에서 규칙 전체가 무효 | 두 규칙으로 분리 + `@supports` (V32-002) |
| 3 | 도움말 시트·기록 파일의 **버전이 3.0** | `V30.VERSION`·`exportData.version` 하드코딩 | 3.2 로 통일 (V32-003·004) |

## 2. v3.2 구현 160가지

### 버그 (23)

| ID | 내용 | 파일 |
|---|---|---|
| V32-001 | 정의 없던 key·list 아이콘 추가 (v3.1 빈 SVG) | `app.js` |
| V32-002 | iOS 14.4에서 :has() 선택자 때문에 토스트 위치 규칙까지 사라지던 문제 분리 | `style.css` |
| V32-003 | 도움말 시트 버전 표기를 V30.VERSION 하나로 | `app.js` |
| V32-004 | 기록 파일(JSON) version 3.2 | `app.js` |
| V32-005 | 반 현황 복사문에서 HTML 이스케이프 제거(&amp; 노출) | `app.js` |
| V32-006 | 부모 오늘 카드의 문장 중간 세미콜론 정리(가독성·ASI 위험) | `app.js` |
| V32-007 | 서버 이벤트 날짜를 YYYY-MM-DD만 통과시켜 프로토타입 오염 차단 | `app.js` |
| V32-008 | 서버에서 온 메모 40자·제어문자 정리 | `app.js` |
| V32-009 | 서버에서 온 이름 8자 정리 | `app.js` |
| V32-010 | ?act=check가 계약서 로딩 전에 열려 무반응이던 문제 — 준비 후 열기 | `app.js` |
| V32-011 | 냉장고 QR을 계약 없는 기기에서 찍었을 때 안내 | `app.js` |
| V32-014 | fetch 시간 제한이 기존 signal을 덮어쓰던 문제 | `app.js` |
| V32-017 | 방 삭제 후 내 계약서 목록에 남던 문제 | `app.js` |
| V32-018 | 방 삭제 시 알림 설정도 정리 | `app.js` |
| V32-019 | 기록 초기화 때 대기 사진도 비우기 | `app.js` |
| V32-020 | 손상된 내 계약서 항목 정리 | `app.js` |
| V32-026 | 같은 토스트 반복 억제 0.8초→1.2초 | `app.js` |
| V32-028 | 한글 파일명 NFC 정규화 | `app.js` |
| V32-030 | 기록 파일에 사진 장수 숫자 포함 | `app.js` |
| V32-052 | 인쇄 계약서에서 화면용 버튼 제거 | `style.css` |
| V32-065 | 인쇄 계약서에서 메뉴·부가 버튼 숨김 | `style.css` |
| V32-113 | 증인 링크를 열 수 없을 때 안내 | `app.js` |
| V32-157 | 404에서 자동 이동 대신 이용자가 고르기 | `404.html` |

### 보안 (21)

| ID | 내용 | 파일 |
|---|---|---|
| V32-012 | 앱 열기 주소를 토스·카카오페이로 제한 | `app.js` |
| V32-013 | 방 번호를 48비트 난수로 생성 | `app.js` |
| V32-029 | CSV 수식 인젝션 방지(=,+,-,@ 앞 apostrophe) | `app.js` |
| V32-108 | 증인 링크는 #k= 해시로 | `app.js` |
| V32-131 | CSP script-src에서 unsafe-inline 제거 | `index.html` |
| V32-132 | 틀 안에 넣기 차단을 boot.js로 이동 | `boot.js` |
| V32-134 | 증인 열쇠 칼럼 추가(두 번 실행 안전) | `supabase/jaksim301_v32_update.sql` |
| V32-135 | 서버가 증인 역할을 인정 | `supabase/jaksim301_v32_update.sql` |
| V32-137 | 증인 열쇠까지 만드는 방 생성 함수 | `supabase/jaksim301_v32_update.sql` |
| V32-138 | 나중에 증인 열쇠 등록(부모만) | `supabase/jaksim301_v32_update.sql` |
| V32-139 | 새 이벤트를 역할별로 검사하는 push | `supabase/jaksim301_v32_update.sql` |
| V32-140 | 확인 도장은 인증한 날·부모만 | `supabase/jaksim301_v32_update.sql` |
| V32-141 | 증인 한마디 40자·증인만 | `supabase/jaksim301_v32_update.sql` |
| V32-142 | 편지는 계약당 1개 | `supabase/jaksim301_v32_update.sql` |
| V32-144 | 모든 함수 search_path 고정 | `supabase/jaksim301_v32_update.sql` |
| V32-145 | 앱이 v3.2 push를 먼저 호출 | `app.js` |
| V32-146 | 증인 열쇠 등록을 앱에서 호출 | `app.js` |
| V32-147 | 증인 포함 방 생성 호출 | `app.js` |
| V32-148 | 보안 스캔에 서비스 키 패턴 검사 | `tests/security_scan.py` |
| V32-149 | 보안 결과 SARIF 출력 | `tests/security_scan.py` |
| V32-150 | 라이브 점검 임시 방 삭제(잔여 0) | `tests/security_scan.py` |

### 안정성 (4)

| ID | 내용 | 파일 |
|---|---|---|
| V32-022 | 인증 두 번 눌러도 한 번만 저장 | `app.js` |
| V32-023 | 저장 중 버튼 잠금을 끝까지 유지 | `app.js` |
| V32-024 | 계약 저장이 멈춰도 '저장 중'에 갇히지 않게 15초 안전장치 | `app.js` |
| V32-102 | 인증한 날에만 확인 도장 | `app.js` |

### 개인정보 (4)

| ID | 내용 | 파일 |
|---|---|---|
| V32-111 | 증인에게 사진이 보이지 않는다는 안내 | `app.js` |
| V32-122 | 잠금 화면 숨김이면 알림 제목에서도 아이 이름 제거 | `app.js` |
| V32-136 | 증인은 사진 행을 읽지 못한다 | `supabase/jaksim301_v32_update.sql` |
| V32-156 | 서비스 워커 알림도 숨김이면 이름 제거 | `sw.js` |

### 접근성 (23)

| ID | 내용 | 파일 |
|---|---|---|
| V32-031 | 다시 그린 뒤 키보드 초점 복원 | `app.js` |
| V32-032 | 대화상자 이름을 실제 제목으로(aria-labelledby) | `app.js` |
| V32-033 | 시트 제목을 화면 읽기 프로그램이 먼저 읽게 | `app.js` |
| V32-034 | div 체크박스도 스페이스·엔터로 조작 | `app.js` |
| V32-035 | 카운트다운 30초마다 낭독되던 aria-live 제거 | `app.js` |
| V32-036 | 저금통 진행 막대에 progressbar 값 | `app.js` |
| V32-037 | 이름 입력과 label 연결 | `app.js` |
| V32-038 | 금액 오류를 입력칸과 aria-describedby로 연결 | `app.js` |
| V32-039 | 금액 칩에 aria-pressed | `app.js` |
| V32-040 | 이름 입력 자동완성 끄기(다른 사람 이름 채워짐 방지) | `app.js` |
| V32-041 | 카메라 닫기 42→44px | `style.css` |
| V32-042 | 30칸 보드 키보드 초점 표시 | `style.css` |
| V32-043 | 누를 때 회색 번쩍임 제거 | `style.css` |
| V32-044 | 시트 안쪽 스크롤이 배경으로 새지 않게 | `style.css` |
| V32-045 | 시트 아래 홈 인디케이터 여백 | `style.css` |
| V32-046 | 섹션 제목 이동 시 상단 바에 가리지 않게 | `style.css` |
| V32-047 | 움직임 줄이기에서 새 도장 애니메이션도 정지 | `style.css` |
| V32-048 | 고대비 모드에서 새 카드 경계 표시 | `style.css` |
| V32-049 | text-wrap 미지원 브라우저 제목 줄바꿈 보정 | `style.css` |
| V32-050 | 글자 200% 확대에서도 제목이 넘치지 않게 clamp | `style.css` |
| V32-062 | 내 계약서 항목 최소 높이 58px | `style.css` |
| V32-063 | 사진 출처 배지 대비 상향 | `style.css` |
| V32-064 | 글자 크게 설정에서 새 카드도 확대 | `style.css` |

### 성능 (20)

| ID | 내용 | 파일 |
|---|---|---|
| V32-015 | 방을 바꿀 때 이전 BroadcastChannel 닫기 | `app.js` |
| V32-016 | 방 전환 시 사진 진행 표시 초기화 | `app.js` |
| V32-051 | 긴 FAQ는 화면 밖에서 그리지 않기(content-visibility) | `style.css` |
| V32-066 | 사진 메모리 캐시 최근 8장만(LRU) | `app.js` |
| V32-067 | 보드 사진은 화면에 가까울 때만 읽기(IntersectionObserver) | `app.js` |
| V32-068 | 보드 사진 width/height·lazy·async | `app.js` |
| V32-069 | 홈 보드 첫 줄만 먼저 로드 | `app.js` |
| V32-070 | 촬영 캔버스 메모리 즉시 반납 | `app.js` |
| V32-071 | 대기 사진은 날짜 표시만 메모리에(본문은 IndexedDB) | `app.js` |
| V32-072 | 상태 계산(derive) 캐시 | `app.js` |
| V32-073 | 내 계약서 진행률 계산 캐시 | `app.js` |
| V32-074 | 중복 다운로드되던 CSS preload 제거 | `index.html` |
| V32-075 | app.js preload v37 | `index.html` |
| V32-076 | QR 이미지도 오프라인 캐시에 | `sw.js` |
| V32-077 | 메모리 적은 기기에서 축하 조각 수 줄이기 | `app.js` |
| V32-078 | 증명서 사진 30장 디코딩 사이 양보 | `app.js` |
| V32-079 | 사진 재전송 지수 백오프 | `app.js` |
| V32-080 | 서비스 워커 캐시 60개 상한 | `sw.js` |
| V32-133 | 첫 페인트 전 테마 결정을 boot.js로 | `boot.js` |
| V32-143 | 방 목록·사진 행 인덱스 | `supabase/jaksim301_v32_update.sql` |

### 동기화 (15)

| ID | 내용 | 파일 |
|---|---|---|
| V32-081 | 다시 보내기에 지터 추가 | `app.js` |
| V32-082 | 다음 재시도 시각 기록 | `app.js` |
| V32-083 | 뒤로 가기(bfcache) 복귀 시 동기화 | `app.js` |
| V32-084 | 다시 연결되면 안내 | `app.js` |
| V32-085 | 계약서 탭에 다음 재시도 안내 | `app.js` |
| V32-086 | 증인 화면에는 대기열 띠 숨김 | `app.js` |
| V32-087 | 방 삭제 시 탭 채널 닫기 | `app.js` |
| V32-088 | 사진 실패가 길어지면 5분까지 물러나기 | `app.js` |
| V32-089 | v3.2 push 함수가 없으면 v3.1로 자동 폴백 | `app.js` |
| V32-090 | 증인 역할은 증인 열쇠로만 연결 | `app.js` |
| V32-091 | ?act=check 8초까지 준비 재시도 | `app.js` |
| V32-092 | ops 초기화 때 상태 캐시 무효화 | `app.js` |
| V32-093 | 서버 이벤트 병합 때 상태 캐시 무효화 | `app.js` |
| V32-094 | v3.2 방 생성 실패 시 기존 생성으로 폴백 | `app.js` |
| V32-095 | 증인 열쇠 등록 API | `app.js` |

### 새 기능 (35)

| ID | 내용 | 파일 |
|---|---|---|
| V32-055 | 부모 확인 도장 카드 스타일 | `style.css` |
| V32-056 | 가족 증인 화면 스타일 | `style.css` |
| V32-057 | 형제 팀 카드·도장 스타일 | `style.css` |
| V32-058 | 소원권 사용 표시 스타일 | `style.css` |
| V32-059 | 겨울방학 챌린지 띠 스타일 | `style.css` |
| V32-060 | 30일 뒤 편지 종이 스타일 | `style.css` |
| V32-061 | 미달 영수증 스타일 | `style.css` |
| V32-096 | 부모 확인 도장 이벤트 계산 | `app.js` |
| V32-097 | 확인 도장 취소 이벤트 | `app.js` |
| V32-098 | 아이 화면 '엄마가 봤어요' 배지 | `app.js` |
| V32-099 | 부모 한 번 누르는 확인 카드 | `app.js` |
| V32-100 | 확인 도장 수 집계 | `app.js` |
| V32-101 | 확인 도장 보내기 | `app.js` |
| V32-103 | 날짜별 기록에 확인 도장 표시 | `app.js` |
| V32-104 | 증인 열쇠를 기기에 저장 | `app.js` |
| V32-105 | 가족 증인 읽기 전용 화면 | `app.js` |
| V32-106 | 증인 한마디 보내기 | `app.js` |
| V32-107 | 서버 설정 전 증인 안내·요약 복사 | `app.js` |
| V32-109 | 부모가 증인 열쇠를 만들고 등록 | `app.js` |
| V32-110 | 증인에게 보낼 계약 요약 | `app.js` |
| V32-114 | 형제 팀 연결 저장 | `app.js` |
| V32-115 | 형제 팀 도장 계산 | `app.js` |
| V32-116 | 형제 팀 카드 | `app.js` |
| V32-117 | 형제 계약 고르기 시트 | `app.js` |
| V32-118 | 형제 팀 해제 | `app.js` |
| V32-119 | 소원권 사용 이벤트 | `app.js` |
| V32-120 | 남은 소원권 계산 | `app.js` |
| V32-121 | 부모 소원권 '썼어요' | `app.js` |
| V32-123 | 겨울방학 공식 챌린지 띠 | `app.js` |
| V32-124 | 챌린지 띠 닫기 그날 유지 | `app.js` |
| V32-125 | 30일 뒤 편지 이벤트 | `app.js` |
| V32-126 | 계약 만들 때 편지 입력 | `app.js` |
| V32-127 | 편지 쓰기·열기 시트 | `app.js` |
| V32-128 | 편지 봉인 표시 | `app.js` |
| V32-129 | 미달 영수증 카드 | `app.js` |

### 화면 (3)

| ID | 내용 | 파일 |
|---|---|---|
| V32-053 | 태블릿·가로 화면 읽기 폭 조정 | `style.css` |
| V32-054 | 토스트가 홈 인디케이터에 가리지 않게 | `style.css` |
| V32-112 | 부모가 증인 화면에서 내 화면으로 돌아가기 | `app.js` |

### 문구 (4)

| ID | 내용 | 파일 |
|---|---|---|
| V32-021 | 무료 1개 제한처럼 보이던 모순 문구 수정 | `app.js` |
| V32-025 | 부분 보상 초과를 오류가 아닌 안내로(기록은 유지) | `app.js` |
| V32-027 | 초대 문구에 계약 기간 표시 | `app.js` |
| V32-130 | 무료·유료 경계를 사실대로 안내 | `app.js` |

### CI (5)

| ID | 내용 | 파일 |
|---|---|---|
| V32-151 | 보안 워크플로 정의(활성화 권한 대기) | `ci/security-scan.yml` |
| V32-152 | CI 권한 최소화(security-events만 쓰기) | `ci/security-scan.yml` |
| V32-153 | CI 동시 실행 묶기 | `ci/security-scan.yml` |
| V32-154 | CI에서 브라우저 기능 검사 실행 | `ci/security-scan.yml` |
| V32-155 | Semgrep 전용 규칙 | `tests/semgrep-rules.yml` |

### 문서 (3)

| ID | 내용 | 파일 |
|---|---|---|
| V32-158 | 개인정보처리방침 v3.2(증인·확인·편지·IP 해시) | `privacy.html` |
| V32-159 | 이용약관 v3.2(증인·확인 도장·편지) | `terms.html` |
| V32-160 | 사이트맵 lastmod 갱신 | `sitemap.xml` |

## 3. 새 SQL — `supabase/jaksim301_v32_update.sql`

- `jaksim_room.w_token` 추가 (가족 증인 열쇠, 두 번 실행 안전)
- `jaksim__role` : `challenger | sponsor | witness`
- `jaksim_pull`·`jaksim_pull_since` : 증인은 계약서·기록만, **사진 행(`~p~`)은 거부**
- `jaksim_create_room_v32` : 방 만들 때 증인 열쇠까지 등록 (실패하면 앱이 기존 생성으로 폴백)
- `jaksim_set_witness` : 부모가 나중에 증인 열쇠 등록·교체 (IP 시간당 10회)
- `jaksim_push_v32` : 승인 도장·소원권·증인 한마디·편지를 역할·날짜·길이로 검사하고, 기존 이벤트는 v3.1 `jaksim_push` 에 위임
- 인덱스 3종 · 통계 이벤트 확장 · 모든 함수 `search_path` 고정

**실행 확인 (PostgreSQL 16.2)**: v24 → v30 → v31 → v32 를 두 번 실행해 오류 0.
증인 열쇠로 `pull`(역할 witness) · 사진 행 거부 · 증인의 approve 거부 · 증인 한마디 허용 · 부모 approve/undo · 편지 1개 제한 · 소원권 역할 제한 · anon 표 직접 읽기 거부를 실제 SQL 로 확인했다.

## 4. 보안 자동 점검 (CI)

`ci/security-scan.yml` — 매 푸시·PR·주 1회 실행되도록 설계. GitHub 앱 workflows 권한이 없어 `ci/`에 두었고, `.github/workflows/`로 옮기면 바로 켜진다.

| 작업 | 내용 |
|---|---|
| static | `tests/security_scan.py --offline --sarif` (정적 79) · JS(esprima)·SQL(pglast) 문법 · 비밀키 패턴 · SARIF 업로드 |
| browser | Playwright Chromium 으로 `tests/v32/features.py` + `audit.py` (390·360 두 테마) |
| semgrep | `tests/semgrep-rules.yml` 자체 규칙(eval·document.write·비밀키·location.innerHTML 등) |
| gitleaks | 커밋에 섞인 비밀키 |
| codeql | GitHub CodeQL JavaScript/TypeScript (기본 설정과 충돌하면 이 작업만 건너뜀) |

권한은 `contents: read` + `security-events: write` 만, `concurrency` 로 중복 실행을 묶는다.

## 5. 배포

- `app.js?v=37` · `style.css?v=37` · `boot.js?v=1` · SW `jaksim301-v32-37`
- GitHub Pages `main` 루트 · 라이브 `https://angelsanho-cpu.github.io/jaksim301/`

## 6. 남은 것

- Supabase SQL Editor 에서 `jaksim301_v32_update.sql` 실행 (실행 전에도 앱 동작, 증인만 요약 복사로 대체)
- 실기기 5분 점검(안드로이드 크롬·삼성인터넷·아이폰 사파리·카톡 인앱)
- 사진 Storage 이전, 서버 웹 푸시, 열쇠 복구는 다음 단계
