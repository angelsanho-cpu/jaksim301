# 작심삼공일 v3.0 — 실제 반영 목록 (87)

> 2026-12-03 · 기준 v2.9 `852d6c2` → v3.0 (`app.js?v=34`, SW `jaksim301-v30-34`)
> 이 표는 **코드·HTML·CSS·SQL·문서에 실제로 들어간 것만** 적었습니다. 확인만 하고 끝낸 항목은 0개입니다.
> 제품·문서 84 + 검증 도구 3 = **87**.
>
> **V30-80 (2026-12-04)** — 어두운 포토 테마 · 아이 화면의 라임 버튼(`.today-card .big-btn`) 위 글자가 하늘색(`#7CD4FF`, 대비 1.4:1)이라 읽히지 않던 것을 어두운 잉크(`#0A0B0E`, 대비 16.6:1)로 고쳤습니다. 강조색은 같은 카드의 작은 제목(`.tc-kicker`)에만 남깁니다. `style.css` · 캐시 `?v=35` / SW `jaksim301-v30-35`.

## A. v2.9 리포트의 ‘다음 버전’ 33가지 — 전부 반영

| # | 항목 | 반영 위치 | 확인 |
|---|---|---|---|
| 1 | 상단 칩을 ‘더보기’로 접기 | `app.js` `toolsBlock()` · `.room-tools.open` | 칩 2개+더보기, 펼치면 앨범·가이드·신고 |
| 2 | 영수증·포토 글자 크기(보통/크게) | `V30.fs/setFs` · `html[data-fs="large"]` | 시트·본문·금액 확대 |
| 3 | 글꼴 요청 최적화(400·600·700 사용, 다른 웹폰트 제거) | `index.html` preload 1곳 · `app.js` `MONO` · `style.css` `--print` | Google Fonts·IBM Plex Mono 요청 제거 |
| 4 | 낮에 보기 좋은 밝은 포토 테마 | `html[data-theme="photo"][data-day="1"]` · `V30.setDay` | 흰 카드·밝은 배경, 버튼은 원색 라임 |
| 5 | 홈에서 아이별 묶음 보기 | `mineBlock()` `mineGroups` | 형제 2명이면 이름별 머리글 |
| 6 | 부모→아이 ‘오늘 인증 요청’ 카드 | `ping` op · `pingBanner/pingSheet` | 아이 화면 위 카드 + 바로 인증 |
| 7 | 약속별 ‘이렇게 찍어요’ 예시 | `guideSteps/guideSheet` | 목표 키워드별 3단계 |
| 8 | 완주 결과로 다음 약속 3개 추천 | `nextRecs/nextRecBlock` | 성공·종료 시 정산 탭 |
| 9 | 보상 전달 사진 한 장(선택) | `reward_photo` op · `rewardPhotoSheet` | 보상 카드에 사진 |
| 10 | 매주 일요일 홈 ‘이번 주 카드’ | `weekCard/weekSheet` | 일요일 오늘 탭 상단 |
| 11 | 아이 메모 40자 + 이모지 빠른 선택 | `checkSheet` · `memoEmojiRow` | 40자 제한·이모지 8개 |
| 12 | 학년별 칭찬 문구 세트 | `CHEER_BY_AGE/cheerPhrases` | 목표로 저·고·중학년 판별 |
| 13 | 계약 중간 3일 쉼표(양쪽 동의) | `pause_req/pause_ok` · `pauseBlock` · `roomState` 일정 계산 | 끝 날짜 +3일, 쉼표일 기록 제외 |
| 14 | 오프라인 인증 ‘찍은 시각’ 기준 24시간 유예 | `check.offT` · SQL v3.0 검증 · `.off-note` | 기내·지하에서 찍고 나중 전송 |
| 15 | 30일 앨범 인쇄/PDF | `albumSheet/printAlbum` · `.print-album` | 사진 30장 인쇄 레이아웃 |
| 16 | 서버 오류를 운영자가 알게(오류 집계) | `track('js_error')` 1일 1회 · SQL 화이트리스트 | 개인정보 없이 횟수만 |
| 17 | 통계 표 90일 이후 월별 압축 | `jaksim_compact()` · `jaksim_stat_month` | SQL v3.0 |
| 18 | 사진 신고·삭제 요청 창구 | `report` op · `reportBlock/reportSheet` | 계약서·정산 탭 |
| 19 | 계약서 인쇄 템플릿 3종(겨울방학) | `printTemplatesSheet/printTemplate` | 빈칸 계약서 + 30칸 |
| 20 | 시즌 랜딩 `?season=winter` | `heroCopy` · `.hero.winter` | 겨울방학 문구·템플릿 버튼 |
| 21 | 인스타 카드뉴스 4장 | `cardNews()` | 1080×1080 4장 저장 |
| 22 | 친구 부모 초대 보상 | `ref=invite` → `V30.unlockDay()` | 낮 테마 해금 |
| 23 | 퍼널 대시보드 | `funnelBump/funnelSheet` | 이 기기 익명 횟수·전환율 |
| 24 | 홈 첫 문장 A/B | `abVariant/heroCopy` | a/b 저장·`ab_b` 집계 |
| 25 | 무료/프리미엄 경계 | `planBlock/planSheet` | 무료 1계약·프리미엄 예고 |
| 26 | 큰 면의 라임 완화 | `.today-card` 워시 · `glow-card` | 버튼만 원색 |
| 27 | 아이 화면 강조색 1개 | `html[data-role="challenger"]` | 아이 화면만 하늘색 포인트 |
| 28 | 금액 숫자 고정폭 | `font-variant-numeric: tabular-nums` | 정산·저금통·목록 |
| 29 | 증명서 핵심 숫자 1.3배 | `makeCertificate` 58→76px, 42→54px | 카톡 미리보기 가독성 |
| 30 | 작은 아이콘 선 2.0 | `ic()` 크기 13 이하 | 12~13px만 굵게 |
| 31 | 빈 칸 7·15·21일 이정표 점 | `.mcell.milestone` | 미래 칸에만 |
| 32 | 계약서 서명 전 빈칸을 버튼으로 | `sigCell` · `.sign-now` | 누르면 서명 화면 |
| 33 | 영수증 점선 정리 | `html[data-theme="receipt"]` 규칙 | 구역선만 점선 |

## B. 학원 B2B ‘반 단위 링크’ — 6

| # | 항목 | 반영 위치 | 확인 |
|---|---|---|---|
| 34 | `?class=반이름&teacher=이름` 랜딩·배너 | `classFromQuery/classBanner` | 홈·만들기 화면 배너 |
| 35 | 계약서에 반 이름·선생님 저장 | `createContract` cfg.className/classTeacher | 계약서 7번 조항 |
| 36 | 반 카톡방 공유 문구 | `classShareText` | 링크 복사 |
| 37 | 선생님께 완주 현황 복사 | `classReportText` | 점수·사진 제외 명시 |
| 38 | 반 안내 카드 이미지 | `classCard()` | 1080×1350 PNG |
| 39 | 반 링크 해제 | `clearClassInfo` | 배너 ✕ |

## C. 보안 — 12

| # | 항목 | 반영 위치 | 확인 |
|---|---|---|---|
| 40 | CSP(개체·폼·base 금지) + 프레임 차단 | `index.html` meta·frame-busting | `object-src 'none'`, 상위 틀 이동 |
| 41 | 서버·저장소 이미지 주소 검증 | `safeImg()` | `data:image`·데모만 |
| 42 | 방 번호 형식 검증 | `validateRoomId()` | `^[a-z0-9]{4,64}$`+demo |
| 43 | 이벤트 하나 크기 상한 | `opSizeOk()` | 300KB |
| 44 | 입력 정리·길이 제한 | `V30.clean` · maxlength | 메모 40·한마디 40·신고 80 |
| 45 | 외부 링크 `noopener noreferrer` | `privacyLink/termsLink` | 새 탭 |
| 46 | 서비스 워커가 사진 행을 캐시하지 않음 | `sw.js` `~` 경로 제외 | 오프라인 잔여 방지 |
| 47 | 오류 경계·하루 1회 집계 | `errorBar()` · `js_error` | 반복 오류 1회 안내 |
| 48 | SQL: v3.0 이벤트 역할·종류 검증 | `jaksim301_v30_update.sql` `jaksim_push` | 아이 열쇠로 보상·쉼표 수락 불가 |
| 49 | SQL: 오프라인 `offT` 24시간 검증 | 같은 파일 check 분기 | 날짜 위조 차단 |
| 50 | SQL: IP 헤더 보강 | `jaksim__ip()` cf-connecting-ip | 프록시 뒤 제한 정확도 |
| 51 | HawkScan 대체 자체 스캔 도구 | `tests/security_scan.py` | 정적 44 + 라이브 21 |

## D. UX·접근성·안정성 — 29

| # | 항목 | 반영 위치 | 확인 |
|---|---|---|---|
| 52 | 본문 바로가기 + `main` 포커스 | `index.html` skip-link · `#app role=main tabindex=-1` | 첫 Tab |
| 53 | 폼 오류를 칸 아래에 | `.field-err` · `App.formErr` | 금액·약속 |
| 54 | 오프라인 대기 줄 | `queueBar()` | 보낼 기록·사진 수 |
| 55 | 계약서 로딩 뼈대 | `loadingCard()` · `.skeleton` | 불러오는 동안 |
| 56 | 오늘 탭 남은 인증 점 | `.tab-dot` | 아이 화면 |
| 57 | 토스트 중복 제거 | `toastLast` 0.8초 | 같은 문구 반복 방지 |
| 58 | 만들던 계약서 자동 저장·이어쓰기 | `saveDraft/clearDraft` | 12시간 |
| 59 | 창 닫기 전 확인 | `beforeunload` | 작성 중 |
| 60 | 알림·바로가기 딥링크 | `?act=check` · `?day=N` | 알림에서 바로 인증 |
| 61 | 마일스톤 축하 문구 복사 | `ms-copy` | 카톡에 붙여넣기 |
| 62 | 사진 재전송 백오프 | `Photos.retry` 15초 | 배터리·요청 절약 |
| 63 | 내보내기에 새 데이터 | `exportData` pauses/pings/reports/class | JSON |
| 64 | 내 계약서 검색 | `mineSearchSheet` | 이름·약속·방 번호 |
| 65 | 메모 빠른 문구 | `.memo-chips` | 3개 |
| 66 | 시트 바탕 눌러 닫기 | `openSheet` `s.onclick` | 모바일 |
| 67 | 긴 시트는 위에서 시작 | `s.scrollTop=0` | 이전 스크롤 잔상 제거 |
| 68 | 선택 상태 `aria-pressed` | 테마·부모/아이·인증 방식·시작일 | 스크린리더 |
| 69 | `color-scheme` | meta + CSS | 입력·스크롤바 색 |
| 70 | 고대비 설정 | `prefers-contrast: more` | 경계 2px |
| 71 | 윈도우 고대비 모드 | `forced-colors: active` | 버튼 테두리 |
| 72 | 사진 저장 지속 요청 | `navigator.storage.persist()` | 한 번만 |
| 73 | HEIC 사진 안내 | `wirePhotoInput` | 아이폰 호환성 안내 |
| 74 | 계약 요약 문구 복사 | `contractSummaryText` | 계약서 메뉴 |
| 75 | 계약서에 학원 반 조항 | `contractSection` 7번 | 반 이름·선생님 |
| 76 | 쉼표 기록(정산) | `pauseHistory` | 끝이 밀린 이유 |
| 77 | v3.0 새 기능 안내 | `whatsNewSheet` | 도움말에서 |
| 78 | FAQ에 학원 반 문항 | 홈 FAQ + FAQPage | 화면·구조화 |
| 79 | sitemap에 방침·약관 | `sitemap.xml` | 색인 |
| 80 | 44px 터치 보강 | 메일 링크·이모지·대기줄·토글 | 화면 점검 0 실패 |

## E. 문서·검증 — 7

| # | 항목 | 반영 위치 | 확인 |
|---|---|---|---|
| 81 | 개인정보처리방침 v3.0 | `privacy.html` | 새 기록·서울 리전(ap-northeast-2)·반 링크 |
| 82 | 이용약관 v3.0 | `terms.html` | 쉼표·오프라인·신고·무료/유료·반 링크 |
| 83 | README v3.0 | `README.md` | 버전·검증·SQL 안내 |
| 84 | 이 문서 | `docs/V30_CHANGES.md` | 87항목 |
| 85 | 화면 전수 점검 도구 | `tests/v30/audit.py` | 256검사 |
| 86 | v3.0 기능 검사 도구 | `tests/v30/features.py` | 49검사 |
| 87 | 정밀 리포트 | `../reports/jaksim-v30/2026-12-03-…리포트.md` | 검토·보안·검증·배포 |

## 반영하지 않은 것(외부 실행·계약 필요)

이번 80+ 집계에 넣지 않았습니다.
- 휴대폰 번호/카카오 로그인 복구, 서버 푸시(VAPID)·카카오 알림톡, 유료 결제(토스페이먼츠), 사업자 등록·전용 도메인, 법률 검토, 사진 Storage 이전, pg_cron 자동 정리, 맘카페 후기·원장용 제안서.
- Supabase 프로젝트 리전은 문서에 서울(ap-northeast-2)로 적었으나, 외부에서 API로 확인할 수 없어 **대시보드에서 한 번 눈으로 확인**이 필요합니다.
