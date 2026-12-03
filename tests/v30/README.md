# v3.0 검증 스크립트

로컬 정적 서버만으로 돌아갑니다(Supabase는 막고 데모·기기 저장 사용).  
Python 3 + Playwright(Chromium)가 필요합니다.

```bash
# 저장소 루트에서
python3 tests/v30/audit.py       # 16화면 × 8검사 = 256 (부모·자녀 × 포토·영수증 × 390·360)
python3 tests/v30/features.py    # v3.0 기능 49검사
python3 tests/security_scan.py   # 보안 65검사 (정적 44 + 라이브 21)
python3 tests/security_scan.py --offline   # 네트워크 없이 정적만
```

> 이 컨테이너에서는 Chromium 라이브러리를 위해  
> `LD_LIBRARY_PATH=/workspace/.local/sysroot/usr/lib/x86_64-linux-gnu` 를 앞에 붙입니다.

## 파일

| 파일 | 확인하는 것 |
|---|---|
| `audit.py` | JS 오류, 가로 넘침, 12px 미만 글자, 터치 44px, 중복 id, 이미지 alt, 접근 이름, 글자 잘림 |
| `features.py` | CSP·skip link, 반 링크·시즌, 칩 접기, 글자 크기, 낮 테마, 촬영 가이드, 앨범·카드뉴스, 신고, 폼 오류, 오프라인 offT, 3일 쉼표, 인증 요청, 퍼널·버전, room id 검증 |
| `../security_scan.py` | CSP·XSS·열쇠 노출·localStorage·데모 격리·SQL RLS + 라이브 표 직접 읽기·위조 토큰·역할 위반·소급·인젝션·CORS. 임시 방은 만들고 반드시 삭제 |

## 라이브 점검 주의

`security_scan.py`는 실제 Supabase에 **임시 방 1개**를 만들고 끝나면 지웁니다(마지막 검사가 ‘삭제 후 읽기 불가’와 ‘잔여 0’을 확인).
v3.0 SQL이 아직 적용되지 않았다면 `ping` 같은 새 이벤트는 서버가 버리며, 이 검사는 실패가 아니라 **주의(warn)** 로 남습니다.
