# v2.8 검증 스크립트

로컬 정적 서버 + Supabase 목 서버로 **서버 없이** 부모·아이 2모드를 반복 점검합니다.  
Python Playwright(Chromium)만 있으면 됩니다.

```bash
# 저장소 루트에서
python3 tests/v28/audit.py      # 12세션 UI 점검 (434개 검사)
python3 tests/v28/journey.py    # 12세션 기능 여정 (42개 검사)
python3 tests/v28/features.py   # v2.8 신규 기능 (17개 검사)
```

> 이 컨테이너에서는 Chromium 라이브러리를 위해  
> `LD_LIBRARY_PATH=/workspace/.local/sysroot/usr/lib/x86_64-linux-gnu` 를 앞에 붙입니다.

## 파일

| 파일 | 확인하는 것 |
|---|---|
| `audit.py` | 부모 6 + 아이 6세션, 포토/영수증, 390×844·360×800. JS 오류, 12px 미만 글자, 입력 16px, 터치 44px, 가로 넘침, 잘린 글자, 대비 4.5:1, 접근 이름, 중복 id, 이미지 alt, 하단 탭 |
| `journey.py` | 계약 생성(서명) → 초대 → 아이 서명 → 체크/메모 → 부모 찌르기·하트 → 아이 수신 → 취소 → 사진 인증(앨범) → 보상 도장 → 받았어요 → 다음 30일 → JSON 내보내기 → 캘린더(.ics) → 오프라인 재전송 → 삭제 확인 → 시계 3시간 차이 → 증명서/자랑 카드/계약서 이미지 |
| `features.py` | FAQ·약관·포커스 트랩·스크롤 잠금·계약서 인쇄·CSV/JSON·부분 보상 경고·보상 취소 확인·새 버전 바 |
| `make_doc.py` | `docs/V28_CHANGES.md`의 70개 항목 표 생성 (70개 강제) |
| `probe.py` | 특정 화면의 터치/대비/글자 문제를 전부 출력하는 디버그 도구 |

## 목 서버가 재현하는 것

- v2.7 SQL의 역할(`challenger`/`sponsor`)·토큰·`ts` 도장·소급 ±1일 규칙
- `jaksim_pull_since`(변경분) → `jaksim_pull` → 예전 표 폴백
- 사진 행(`방~p~날짜`) 저장·읽기
- 방 생성/삭제/사진 삭제

실제 DB 규칙은 [`supabase/jaksim301_v24_secure.sql`](../../supabase/jaksim301_v24_secure.sql)과 [`docs/SQL_v28.md`](../../docs/SQL_v28.md)를 보세요.

## 한계

- 실제 Supabase·실기기 카메라·기기 알림·인쇄 대화상자는 재현하지 않습니다.
- 목 서버는 PostgreSQL이 아니라 Python이며, SQL 자체는 `pglast`로 구문만 검증합니다.
- 스크린샷은 `reports/jaksim-v28/audit/`에 저장됩니다.
