# 보안 자동 점검 워크플로 — 활성화 방법

`ci/security-scan.yml` 은 `.github/workflows/security-scan.yml` 과 **같은 내용의 GitHub Actions 워크플로**입니다.

## 왜 여기에 있나

이 저장소에 연결된 GitHub 앱(Pickle)은 `workflows` 권한이 없어 `.github/workflows/` 아래 파일을 푸시할 수 없습니다.

```
! [remote rejected] main -> main (refusing to allow a GitHub App to create or update workflow
  `.github/workflows/security-scan.yml` without `workflows` permission)
```

코드·앱 배포는 이 파일과 무관하게 정상 동작합니다.

## 켜는 방법 (1분, 한 번만)

1. GitHub에서 `angelsanho-cpu/jaksim301` 저장소를 엽니다.
2. **Add file → Create new file** → 이름에 `.github/workflows/security-scan.yml` 입력
3. 이 폴더의 `security-scan.yml` 내용을 그대로 붙여 넣고 **Commit changes**
   - 또는 로컬에서 `workflows` 권한이 있는 토큰/계정으로:
     ```bash
     mkdir -p .github/workflows
     cp ci/security-scan.yml .github/workflows/security-scan.yml
     git add .github/workflows/security-scan.yml && git commit -m "ci: 보안 자동 점검" && git push
     ```
4. 저장소 **Actions** 탭에서 `Security` 워크플로가 도는지 확인합니다.

## 워크플로가 하는 일

| 작업 | 내용 |
|---|---|
| static | `tests/security_scan.py --offline --sarif` (정적 79) · JS/SQL 문법 · 비밀키 패턴 · SARIF 업로드 |
| browser | Playwright 로 v3.2 기능·화면 + v3.3·v3.4 기능 검사 + 구현 목록 대조 |
| semgrep | `tests/semgrep-rules.yml` 자체 규칙 |
| gitleaks | 커밋에 섞인 비밀키 |
| codeql | GitHub CodeQL (JavaScript/TypeScript) |
| zap | OWASP ZAP baseline — 앱을 띄워 보안 헤더·CSP·쿠키·정보 노출을 수동 스캔 (무료, StackHawk 키 불필요) |

매 푸시·PR·주 1회(월 05:00 KST) 실행됩니다. 권한은 `contents: read` + `security-events: write` 만 씁니다.

## 로컬에서 같은 검사

```bash
python3 tests/v32/verify_manifest.py         # 구현 160 대조
python3 tests/security_scan.py --offline     # 보안 정적 79
python3 tests/v32/features.py                # 기능 41 (Playwright)
python3 tests/v32/audit.py                   # 화면 324 (390×844 · 360×800)
python3 tests/v34/features.py                # v3.4 기능 54
```
