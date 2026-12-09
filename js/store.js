import { isFirebaseConfigured } from './firebase-config.js';
import {
  fbCreateRoom,
  fbJoinRoom,
  fbSyncPatch,
  fbSubscribeRoom,
} from './sync-firebase.js';

const STORAGE_KEY = 'the_protocol_app_v1';
const SESSION_KEY = 'the_protocol_session_v1';

const memoryStorage = new Map();

function getStorage() {
  if (typeof localStorage !== 'undefined') return localStorage;
  return {
    getItem: (k) => (memoryStorage.has(k) ? memoryStorage.get(k) : null),
    setItem: (k, v) => memoryStorage.set(k, String(v)),
    removeItem: (k) => memoryStorage.delete(k),
  };
}

export function createDefaultState() {
  return {
    passcode: '1107',
    points: 120,
    quests: [
      { id: 'q1', title: '기상 후 10분 내 첫 보고', points: 20, done: false, lastDoneAt: null },
      { id: 'q2', title: '물 1.5L 이상 마시기', points: 15, done: false, lastDoneAt: null },
      { id: 'q3', title: '취침 전 컨디션 체크인', points: 15, done: false, lastDoneAt: null },
      { id: 'q4', title: '약속된 시간 엄수하기', points: 30, done: false, lastDoneAt: null },
    ],
    rewards: [
      { id: 'r1', title: '원하는 디저트 / 커피 쿠폰', cost: 60 },
      { id: 'r2', title: '과제 1회 면제권', cost: 100 },
      { id: 'r3', title: '주말 데이트 코스 선택권', cost: 150 },
    ],
    gachaPool: [
      { id: 'g1', label: '보너스 +20P', weight: 40, bonusPoints: 20 },
      { id: 'g2', label: '칭찬 메시지 쿠폰', weight: 30, bonusPoints: 0 },
      { id: 'g3', label: '소원권 (소)', weight: 20, bonusPoints: 0 },
      { id: 'g4', label: '잭팟! +100P', weight: 10, bonusPoints: 100 },
    ],
    history: [],
    rules: [
      { id: 'rule1', text: '신호등이 빨강(Red)일 때는 모든 과제와 벌칙을 즉시 중단하고 휴식한다.', updatedAt: '2026-01-01' },
      { id: 'rule2', text: '호출(Ping) 알림을 확인하면 가능한 범위 내에서 정직하게 상태를 회신한다.', updatedAt: '2026-01-01' },
      { id: 'rule3', text: '모든 규약은 상호 합의 하에 언제든 수정·철회할 수 있다.', updatedAt: '2026-01-01' },
    ],
    ruleLogs: [],
    moodStatus: 'green',
    moodNote: '',
    moodUpdatedAt: null,
    signatures: {
      a: null,
      b: null,
    },
    reports: [],
    activePing: null,
    penalties: [
      { id: 'p1', level: 'soft', tag: '일상', text: '오늘 감사했던 일 3가지를 적어 보내기' },
      { id: 'p2', level: 'soft', tag: '생활', text: '스트레칭 10분 후 완료 보고하기' },
      { id: 'p3', level: 'medium', tag: '약속', text: '다음 날 기상 직후 30분 일찍 첫 보고하기' },
      { id: 'p4', level: 'medium', tag: '집중', text: '1시간 동안 SNS 끄고 할 일 1개 끝내기' },
      { id: 'p5', level: 'strict', tag: '반성', text: '반성문 에디터로 최소 150자 정성 들여 작성하기' },
      { id: 'p6', level: 'strict', tag: '약속', text: '포인트 40P 차감 + 내일 데일리 퀘스트 전부 달성하기' },
    ],
    activePenalty: null,
    reflectionTask: {
      minChars: 100,
      keywords: '약속, 반성, 노력',
      durationSec: 300,
      active: false,
    },
    reflections: [],
  };
}

let cachedState = null;
let cachedSession = null;
let eventSource = null;
let fbUnsubscribe = null;
let fbConnected = false;
let fbSubToken = 0;

export function getSyncBackend() {
  return isFirebaseConfigured() ? 'firebase' : 'local-server';
}

const SHARED_KEYS = [
  'points',
  'quests',
  'rewards',
  'gachaPool',
  'history',
  'rules',
  'ruleLogs',
  'moodStatus',
  'moodNote',
  'moodUpdatedAt',
  'signatures',
  'reports',
  'activePing',
  'penalties',
  'activePenalty',
  'reflectionTask',
  'reflections',
];

function emitSynced(detail = {}) {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent('protocol:state-synced', { detail }));
  }
}

export function getSession() {
  if (cachedSession) return { ...cachedSession };
  const raw = getStorage().getItem(SESSION_KEY);
  if (!raw) {
    cachedSession = { roomCode: null, role: 'solo', domPin: '' };
    return { ...cachedSession };
  }
  try {
    const parsed = JSON.parse(raw);
    cachedSession = {
      roomCode: parsed.roomCode || null,
      role: ['dom', 'sub', 'solo'].includes(parsed.role) ? parsed.role : 'solo',
      domPin: parsed.domPin || '',
    };
  } catch {
    cachedSession = { roomCode: null, role: 'solo', domPin: '' };
  }
  return { ...cachedSession };
}

function saveSession(next) {
  cachedSession = {
    roomCode: next.roomCode || null,
    role: ['dom', 'sub', 'solo'].includes(next.role) ? next.role : 'solo',
    domPin: next.domPin || '',
  };
  getStorage().setItem(SESSION_KEY, JSON.stringify(cachedSession));
  return { ...cachedSession };
}

export function getRole() {
  return getSession().role;
}

export function isDom() {
  const r = getRole();
  return r === 'dom' || r === 'solo';
}

export function isSub() {
  const r = getRole();
  return r === 'sub' || r === 'solo';
}

export function loadState() {
  if (cachedState) return cachedState;
  const storage = getStorage();
  const raw = storage.getItem(STORAGE_KEY);
  const defaults = createDefaultState();

  if (!raw) {
    cachedState = defaults;
    saveState(cachedState);
    return cachedState;
  }

  try {
    const parsed = JSON.parse(raw);
    cachedState = { ...defaults, ...parsed };
  } catch {
    cachedState = defaults;
  }
  return cachedState;
}

export function saveState(state) {
  cachedState = state;
  getStorage().setItem(STORAGE_KEY, JSON.stringify(state));
  return cachedState;
}

function mergeServerState(serverState) {
  if (!serverState || typeof serverState !== 'object') return loadState();
  const current = loadState();
  const defaults = createDefaultState();
  const merged = {
    ...defaults,
    ...serverState,
    passcode: current.passcode || defaults.passcode,
  };
  return saveState(merged);
}

export async function syncPatch(patch) {
  const session = getSession();
  if (!session.roomCode || session.role === 'solo') {
    return { ok: false, offline: true };
  }

  if (isFirebaseConfigured()) {
    try {
      const res = await fbSyncPatch({
        code: session.roomCode,
        role: session.role,
        patch,
      });
      if (res.ok && res.state) {
        mergeServerState(res.state);
        emitSynced({ source: 'sync' });
      }
      return res;
    } catch (err) {
      return { ok: false, error: err?.message || 'firebase_sync_error' };
    }
  }

  if (typeof fetch !== 'function') {
    return { ok: false, offline: true };
  }

  try {
    const res = await fetch(`/api/rooms/${encodeURIComponent(session.roomCode)}/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        role: session.role,
        domPin: session.domPin,
        patch,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, status: res.status, error: data.error || 'sync_failed' };
    }
    if (data.state) {
      mergeServerState(data.state);
      emitSynced({ source: 'sync' });
    }
    return { ok: true, state: data.state };
  } catch (err) {
    return { ok: false, error: err?.message || 'network_error' };
  }
}

export function updateState(mutator, syncKeys = null) {
  const state = loadState();
  mutator(state);
  saveState(state);

  const session = getSession();
  if (session.roomCode && session.role !== 'solo') {
    const keys = Array.isArray(syncKeys) && syncKeys.length > 0 ? syncKeys : SHARED_KEYS;
    const patch = {};
    for (const k of keys) {
      if (k in state) patch[k] = state[k];
    }
    syncPatch(patch);
  }

  return state;
}

export function disconnectRealtime() {
  fbSubToken += 1;
  fbConnected = false;
  if (fbUnsubscribe) {
    fbUnsubscribe();
    fbUnsubscribe = null;
  }
  if (eventSource) {
    eventSource.close();
    eventSource = null;
  }
}

export function connectRealtime() {
  const session = getSession();
  if (!session.roomCode || session.role === 'solo') {
    return null;
  }
  disconnectRealtime();

  if (isFirebaseConfigured()) {
    const token = fbSubToken;
    fbSubscribeRoom(
      session.roomCode,
      (nextState) => {
        if (token !== fbSubToken) return;
        mergeServerState(nextState);
        emitSynced({ source: 'firebase' });
      },
      (status) => {
        if (token !== fbSubToken) return;
        fbConnected = status === 'connected';
        emitSynced({ source: status });
      }
    ).then((unsub) => {
      if (token !== fbSubToken) {
        if (typeof unsub === 'function') unsub();
        return;
      }
      fbUnsubscribe = unsub;
    }).catch(() => {
      if (token === fbSubToken) fbConnected = false;
    });
    return true;
  }

  if (typeof EventSource === 'undefined') {
    return null;
  }

  const url = `/api/rooms/${encodeURIComponent(session.roomCode)}/events`;
  eventSource = new EventSource(url);
  eventSource.onmessage = (event) => {
    try {
      const nextState = JSON.parse(event.data);
      mergeServerState(nextState);
      emitSynced({ source: 'sse' });
    } catch {
      // Ignore malformed heartbeat/payload
    }
  };
  eventSource.onopen = () => {
    emitSynced({ source: 'open' });
  };
  eventSource.onerror = () => {
    emitSynced({ source: 'error' });
  };
  return eventSource;
}

export function isRealtimeConnected() {
  if (isFirebaseConfigured()) return fbConnected;
  return Boolean(eventSource && eventSource.readyState === 1);
}

export async function createRoom(domPin = '1107') {
  const cleanPin = String(domPin || '').replace(/[^0-9]/g, '') || '1107';
  const current = loadState();
  const initialState = {};
  for (const k of SHARED_KEYS) initialState[k] = current[k];

  let data;
  if (isFirebaseConfigured()) {
    try {
      data = await fbCreateRoom({ domPin: cleanPin, initialState });
      if (!data.ok) return data;
    } catch (err) {
      return { ok: false, error: err?.message || 'firebase_create_failed' };
    }
  } else {
    const res = await fetch('/api/rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ domPin: cleanPin, initialState }),
    });
    data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: data.error || 'create_failed' };
    }
  }

  saveSession({ roomCode: data.code, role: 'dom', domPin: cleanPin });
  mergeServerState(data.state);
  connectRealtime();
  emitSynced({ source: 'create' });
  return { ok: true, code: data.code, state: data.state };
}

export async function joinRoom(code, role = 'sub', domPin = '') {
  const cleanCode = String(code || '').trim().toUpperCase();
  if (!cleanCode) return { ok: false, error: 'missing_code' };
  if (!['dom', 'sub'].includes(role)) return { ok: false, error: 'invalid_role' };

  const cleanPin = String(domPin || '').replace(/[^0-9]/g, '');
  let data;

  if (isFirebaseConfigured()) {
    try {
      data = await fbJoinRoom({ code: cleanCode, role, domPin: cleanPin });
      if (!data.ok) return data;
    } catch (err) {
      return { ok: false, error: err?.message || 'firebase_join_failed' };
    }
  } else {
    const res = await fetch(`/api/rooms/${encodeURIComponent(cleanCode)}/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role, domPin: cleanPin }),
    });
    data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, status: res.status, error: data.error || 'join_failed' };
    }
  }

  saveSession({ roomCode: data.code, role, domPin: role === 'dom' ? cleanPin : '' });
  mergeServerState(data.state);
  connectRealtime();
  emitSynced({ source: 'join' });
  return { ok: true, code: data.code, role, state: data.state };
}

export function leaveRoom() {
  disconnectRealtime();
  saveSession({ roomCode: null, role: 'solo', domPin: '' });
  emitSynced({ source: 'leave' });
}

export function verifyPasscode(input) {
  const state = loadState();
  return String(input).trim() === String(state.passcode).trim();
}

export function setPasscode(newCode) {
  const cleaned = String(newCode).replace(/[^0-9]/g, '');
  if (cleaned.length < 3 || cleaned.length > 8) return false;
  const state = loadState();
  state.passcode = cleaned;
  saveState(state);
  return true;
}

export function resetState() {
  cachedState = createDefaultState();
  saveState(cachedState);
  return cachedState;
}
