# GitHub Pages + Firebase 무료 배포 가이드

두 사람이 각자 스마트폰이나 PC에서 24시간 실시간으로 연결하려면 아래 4단계만 진행하면 됩니다. (완전 무료)

---

## 1단계: Firebase 프로젝트 만들기
1. [Firebase Console](https://console.firebase.google.com/)에 접속해 **프로젝트 추가**를 클릭합니다.
2. 왼쪽 메뉴 **빌드 > Authentication > 시작하기** → **로그인 방법** 탭에서 **익명(Anonymous)** 을 켜고 저장합니다.
3. 왼쪽 메뉴 **빌드 > Firestore Database > 데이터베이스 만들기**를 클릭합니다.
   - 위치: `asia-northeast3 (Seoul)` 권장
   - 보안 규칙: 우선 **프로덕션 모드**로 시작합니다.

---

## 2단계: Firestore 보안 규칙 적용
1. Firebase Console의 **Firestore Database > 규칙(Rules)** 탭을 엽니다.
2. 이 프로젝트의 [`firestore.rules`](../firestore.rules) 파일 전체 내용을 복사해 붙여넣고 **게시(Publish)** 를 누릅니다.

---

## 3단계: Firebase 설정값 입력
1. Firebase Console 왼쪽 상단 톱니바퀴(**프로젝트 설정**) → 아래로 내려 **내 앱 > 웹(`</>`)** 아이콘을 클릭해 앱을 등록합니다.
2. 화면에 표시되는 `firebaseConfig` 객체의 값(`apiKey`, `authDomain`, `projectId`, `storageBucket`, `messagingSenderId`, `appId`)을 복사합니다.
3. 이 프로젝트의 [`js/firebase-config.js`](../js/firebase-config.js)를 열어 `FIREBASE_CONFIG`에 붙여넣고 저장합니다.

---

## 4단계: GitHub Pages로 배포
1. GitHub에서 새 저장소(Public 또는 Private)를 만듭니다.
2. 프로젝트 폴더(`c:\WSR\DEdge`)에서 아래 명령을 실행해 푸시합니다:
   ```bash
   git init
   git add .
   git commit -m "feat: deploy The Protocol App"
   git branch -M main
   git remote add origin https://github.com/<내아이디>/<저장소이름>.git
   git push -u origin main
   ```
3. GitHub 저장소 페이지의 **Settings > Pages** 로 이동해 **Build and deployment > Source** 를 **`GitHub Actions`** 로 변경합니다.
4. 약 1분 뒤 배포가 완료되면 발급된 `https://<내아이디>.github.io/<저장소이름>/` 주소로 두 사람이 각자 접속할 수 있습니다.
   - 모바일 브라우저 메뉴에서 **"홈 화면에 추가"** 를 누르면 계산기 아이콘으로 설치됩니다.
