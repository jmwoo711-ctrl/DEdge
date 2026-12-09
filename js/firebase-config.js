export const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyD4mvO2jeO91XyYoLoHK-OOMZ4RdK4QgoM',
  authDomain: 'dedge-5bbaa.firebaseapp.com',
  projectId: 'dedge-5bbaa',
  storageBucket: 'dedge-5bbaa.firebasestorage.app',
  messagingSenderId: '1054870402292',
  appId: '1:1054870402292:web:c4969d57f53e5765dc5aa1',
};

export function isFirebaseConfigured(cfg = FIREBASE_CONFIG) {
  if (!cfg || typeof cfg !== 'object') return false;
  const required = ['apiKey', 'projectId', 'appId'];
  return required.every((k) => {
    const val = String(cfg[k] || '').trim();
    return val.length > 0 && !val.startsWith('YOUR_');
  });
}
