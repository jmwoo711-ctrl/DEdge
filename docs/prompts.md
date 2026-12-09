# The Protocol App — 단계별 Antigravity 구현 프롬프트 모음

Google Antigravity에서 단계별로 기능을 확장하거나 리팩토링할 때 그대로 복사해 사용할 수 있는 프롬프트입니다.

---

## 1단계: 뼈대 & 계산기 위장 (`store.js`, `disguise.js`, `index.html`)

> **프롬프트:**
> `index.html`, `css/theme.css`, `css/calculator.css`, `js/store.js`, `js/disguise.js`를 생성해 모바일 중심 다크 차콜·로즈 골드·크림슨 테마의 계산기 위장 PWA 뼈대를 만들어줘.
> - 기본 화면은 사칙연산(`+`, `-`, `*`, `/`, `%`, `±`, 소수점)이 정상 동작하는 계산기여야 해.
> - `localStorage` 기반 JSON 상태(`store.js`)에 패스코드(기본값 `1107`)를 저장하고, 계산기에서 `패스코드=` 입력 시 대시보드를 잠금 해제해줘.
> - 상단 고정 긴급 잠금(Panic Lock) 버튼, `ESC` 키, 브라우저 탭 전환(`visibilitychange`) 시 민감 입력값을 초기화하고 즉시 계산기 화면으로 복귀시켜줘.

---

## 2단계: 퀘스트·포인트 & 규약·신호등 (`quests.js`, `protocol.js`)

> **프롬프트:**
> `js/quests.js`와 `js/protocol.js`를 구현해 대시보드 1·2번 탭에 연결해줘.
> - `quests.js`: 데일리 퀘스트 완료/취소/추가/삭제/초기화, 포인트 증감 및 최근 이력 기록, 보상 상점 교환, 가중치 기반 가챠 룰렛(`30P`).
> - `protocol.js`: 신호등 컨디션(`green` | `yellow` | `red`) 체크인 및 헤더 배지 연동, 합의 규약 추가/수정/삭제 및 개정 로그, HTML5 `<canvas>` 상호 서명(`toDataURL`) 저장.
> - 신호등이 `red`일 때는 퀘스트·벌칙 화면에서 휴식 경고 배너를 띄워줘.

---

## 3단계: 원터치 보고·호출 타이머 & 벌칙·반성문 (`checkin.js`, `sentence.js`)

> **프롬프트:**
> `js/checkin.js`와 `js/sentence.js`를 구현해 대시보드 3·4번 탭에 연결해줘.
> - `checkin.js`: 자주 쓰는 상태(`출근/등교`, `이동 중`, `귀가`, `취침 전`) 원터치 보고 로그, 제한 시간 호출(Ping) `MM:SS` 카운트다운 및 기한 내 회신(`completed`) / 기한 초과(`expired`) 자동 기록.
> - `sentence.js`: 강도(`soft` | `medium` | `strict`) 및 상황 필터로 벌칙 카드 추첨(신호등 `red`일 때는 잠금), 최소 글자 수·필수 키워드·동일 문자 5회 이상 반복 감지·5분 제한 시간 조건을 모두 충족해야 제출되는 반성문 에디터.

---

## 4단계: 모바일 최적화 & PWA (`manifest.json`, `sw.js`)

> **프롬프트:**
> `manifest.json`, `icons/calc-icon.svg`, `sw.js`를 추가해 모바일 홈 화면 추가 시 전체화면 계산기 앱(`display: "standalone"`, 앱 이름 `"계산기"`)처럼 동작하도록 오프라인 캐싱을 적용해줘.
> - iOS Safari 입력 포커스 자동 줌 방지를 위해 모바일 뷰포트(`<=480px`) 입력 폰트 크기를 `16px`로 맞추고, 버튼 `min-height: 44px`와 `touch-action: manipulation`, `env(safe-area-inset-*)` 여백을 반영해줘.

---

## (선택) 2차 확장: 백엔드 동기화 연동 (FastAPI + SQLite 또는 Supabase)

> **프롬프트:**
> 현재 `js/store.js`의 `localStorage` 단일 저장 인터페이스를 유지하면서, 로그인한 두 사용자가 상태를 실시간 동기화할 수 있도록 REST API 또는 Supabase 어댑터를 추가해줘.
> - 오프라인 캐시는 유지하되, 네트워크 연결 시 변경 이력(`history`, `reports`, `ruleLogs`)이 병합되도록 설계해줘.
