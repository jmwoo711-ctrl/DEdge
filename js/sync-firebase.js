import { FIREBASE_CONFIG, isFirebaseConfigured } from './firebase-config.js';

const FIREBASE_SDK_BASE = 'https://www.gstatic.com/firebasejs/11.4.0';
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

let sdkPromise = null;
let appInstance = null;
let authInstance = null;
let dbInstance = null;

async function loadFirebaseSdk() {
  if (!sdkPromise) {
    sdkPromise = Promise.all([
      import(`${FIREBASE_SDK_BASE}/firebase-app.js`),
      import(`${FIREBASE_SDK_BASE}/firebase-auth.js`),
      import(`${FIREBASE_SDK_BASE}/firebase-firestore.js`),
    ]).then(([appMod, authMod, fsMod]) => ({
      ...appMod,
      ...authMod,
      ...fsMod,
    }));
  }
  return sdkPromise;
}

export async function sha256Hex(str) {
  const input = String(str ?? '');
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.subtle) {
    const data = new TextEncoder().encode(input);
    const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  const { createHash } = await import('node:crypto');
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

function generateRoomCode() {
  let code = '';
  const bytes = new Uint8Array(6);
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 6; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  for (let i = 0; i < 6; i += 1) {
    code += CODE_CHARS[bytes[i] % CODE_CHARS.length];
  }
  return code;
}

export async function ensureFirebaseAuth() {
  if (!isFirebaseConfigured()) {
    throw new Error('firebase_not_configured');
  }
  const sdk = await loadFirebaseSdk();
  if (!appInstance) {
    const existing = sdk.getApps();
    appInstance = existing.length > 0 ? existing[0] : sdk.initializeApp(FIREBASE_CONFIG);
    authInstance = sdk.getAuth(appInstance);
    dbInstance = sdk.getFirestore(appInstance);
  }
  if (!authInstance.currentUser) {
    await sdk.signInAnonymously(authInstance);
  }
  return {
    sdk,
    db: dbInstance,
    uid: authInstance.currentUser.uid,
  };
}

function mergeRoleState(currentState, role, patch = {}) {
  const next = structuredClone(currentState);
  if (!patch || typeof patch !== 'object') return { ok: true, state: next };

  if (role === 'dom') {
    if (currentState.moodStatus === 'red' && patch.activePenalty) {
      return { ok: false, status: 409, error: 'mood_red' };
    }
    const domKeys = [
      'points',
      'quests',
      'rewards',
      'gachaPool',
      'history',
      'rules',
      'ruleLogs',
      'activePing',
      'penalties',
      'activePenalty',
      'reflectionTask',
    ];
    for (const k of domKeys) {
      if (k in patch) next[k] = structuredClone(patch[k]);
    }
    if (patch.signatures && typeof patch.signatures === 'object' && 'a' in patch.signatures) {
      next.signatures = { ...(next.signatures || { a: null, b: null }), a: patch.signatures.a };
    }
    return { ok: true, state: next };
  }

  if (role === 'sub') {
    const subKeys = [
      'points',
      'history',
      'moodStatus',
      'moodNote',
      'moodUpdatedAt',
      'reports',
      'reflections',
    ];
    for (const k of subKeys) {
      if (k in patch) next[k] = structuredClone(patch[k]);
    }
    if (patch.signatures && typeof patch.signatures === 'object' && 'b' in patch.signatures) {
      next.signatures = { ...(next.signatures || { a: null, b: null }), b: patch.signatures.b };
    }
    if (Array.isArray(patch.quests) && Array.isArray(next.quests)) {
      const byId = new Map(patch.quests.map((q) => [q.id, q]));
      next.quests = next.quests.map((existing) => {
        const inc = byId.get(existing.id);
        if (!inc) return existing;
        return {
          ...existing,
          done: Boolean(inc.done),
          lastDoneAt: inc.lastDoneAt ?? existing.lastDoneAt,
        };
      });
    }
    if ('activePing' in patch && currentState.activePing) {
      if (patch.activePing === null) {
        next.activePing = null;
      } else if (patch.activePing && patch.activePing.status === 'expired') {
        next.activePing = { ...currentState.activePing, status: 'expired' };
      }
    }
    if ('activePenalty' in patch && currentState.activePenalty) {
      if (patch.activePenalty && patch.activePenalty.status === 'done') {
        next.activePenalty = {
          ...currentState.activePenalty,
          status: 'done',
          completedAt: patch.activePenalty.completedAt || new Date().toISOString(),
        };
      }
    }
    return { ok: true, state: next };
  }

  return { ok: false, status: 400, error: 'invalid_role' };
}

export async function fbCreateRoom({ domPin = '1107', initialState = {} } = {}) {
  const { sdk, db, uid } = await ensureFirebaseAuth();
  const cleanPin = String(domPin || '').replace(/[^0-9]/g, '') || '1107';
  const domPinHash = await sha256Hex(cleanPin);

  const sanitizedState = structuredClone(initialState);
  delete sanitizedState.passcode;

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = generateRoomCode();
    const ref = sdk.doc(db, 'rooms', code);
    const snap = await sdk.getDoc(ref);
    if (snap.exists()) continue;

    const docData = {
      code,
      domUid: uid,
      subUid: null,
      domPinHash,
      state: sanitizedState,
      updatedAt: new Date().toISOString(),
    };
    await sdk.setDoc(ref, docData);
    return { ok: true, code, state: sanitizedState };
  }
  return { ok: false, error: 'code_generation_failed' };
}

export async function fbJoinRoom({ code, role = 'sub', domPin = '' } = {}) {
  const { sdk, db, uid } = await ensureFirebaseAuth();
  const cleanCode = String(code || '').trim().toUpperCase();
  const ref = sdk.doc(db, 'rooms', cleanCode);
  const snap = await sdk.getDoc(ref);
  if (!snap.exists()) {
    return { ok: false, status: 404, error: 'room_not_found' };
  }

  const data = snap.data();
  if (role === 'dom') {
    const hash = await sha256Hex(String(domPin || '').replace(/[^0-9]/g, ''));
    if (hash !== data.domPinHash) {
      return { ok: false, status: 403, error: 'invalid_dom_pin' };
    }
    if (data.domUid !== uid) {
      await sdk.updateDoc(ref, {
        domUid: uid,
        updatedAt: new Date().toISOString(),
      });
    }
    return { ok: true, code: cleanCode, role: 'dom', state: data.state };
  }

  if (role === 'sub') {
    if (data.subUid === null) {
      await sdk.updateDoc(ref, {
        subUid: uid,
        updatedAt: new Date().toISOString(),
      });
    } else if (data.subUid !== uid) {
      return { ok: false, status: 403, error: 'room_already_paired' };
    }
    return { ok: true, code: cleanCode, role: 'sub', state: data.state };
  }

  return { ok: false, status: 400, error: 'invalid_role' };
}

export async function fbSyncPatch({ code, role, patch } = {}) {
  const { sdk, db } = await ensureFirebaseAuth();
  const cleanCode = String(code || '').trim().toUpperCase();
  const ref = sdk.doc(db, 'rooms', cleanCode);
  const snap = await sdk.getDoc(ref);
  if (!snap.exists()) {
    return { ok: false, status: 404, error: 'room_not_found' };
  }

  const data = snap.data();
  const merged = mergeRoleState(data.state, role, patch);
  if (!merged.ok) return merged;

  await sdk.updateDoc(ref, {
    state: merged.state,
    updatedAt: new Date().toISOString(),
  });
  return { ok: true, state: merged.state };
}

export async function fbSubscribeRoom(code, onState, onStatus) {
  const { sdk, db } = await ensureFirebaseAuth();
  const cleanCode = String(code || '').trim().toUpperCase();
  const ref = sdk.doc(db, 'rooms', cleanCode);
  if (typeof onStatus === 'function') onStatus('connecting');

  return sdk.onSnapshot(
    ref,
    (snap) => {
      if (snap.exists()) {
        if (typeof onStatus === 'function') onStatus('connected');
        if (typeof onState === 'function') onState(snap.data().state);
      }
    },
    (err) => {
      if (typeof onStatus === 'function') onStatus('error', err);
    }
  );
}
