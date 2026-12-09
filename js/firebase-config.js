// Firebase Console > 프로젝트 설정 > 내 앱(웹 앱)에서 발급받은 설정값을 입력하세요.
// 값이 비어 있거나 'YOUR_'로 시작하면 로컬 서버(/api/rooms) 또는 단독 모드로 동작합니다.
export const FIREBASE_CONFIG = {
  apiKey: '',
  authDomain: '',
  projectId: '',
  storageBucket: '',
  messagingSenderId: '',
  appId: '',
};

export function isFirebaseConfigured(cfg = FIREBASE_CONFIG) {
  if (!cfg || typeof cfg !== 'object') return false;
  const required = ['apiKey', 'projectId', 'appId'];
  return required.every((k) => {
    const val = String(cfg[k] || '').trim();
    return val.length > 0 && !val.startsWith('YOUR_');
  });
}
