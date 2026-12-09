import {
  loadState,
  verifyPasscode,
  setPasscode,
  getSession,
  createRoom,
  joinRoom,
  leaveRoom,
  connectRealtime,
  disconnectRealtime,
  isRealtimeConnected,
  getSyncBackend,
} from './store.js';

const OP_SYMBOLS = { '+': '+', '-': '−', '*': '×', '/': '÷' };

export function compute(a, b, op) {
  switch (op) {
    case '+': return a + b;
    case '-': return a - b;
    case '*': return a * b;
    case '/': return b === 0 ? NaN : a / b;
    default: return b;
  }
}

export function formatNumber(num) {
  if (!Number.isFinite(num)) return 'Error';
  const rounded = Math.round(num * 1e10) / 1e10;
  return String(rounded);
}

export function createCalculatorEngine({ onUnlock } = {}) {
  const state = {
    display: '0',
    expr: '',
    prev: null,
    op: null,
    resetNext: false,
    rawInput: '',
  };

  function clear() {
    state.display = '0';
    state.expr = '';
    state.prev = null;
    state.op = null;
    state.resetNext = false;
    state.rawInput = '';
  }

  function inputDigit(digit) {
    if (state.display === 'Error') clear();
    if (state.resetNext) {
      state.display = digit;
      state.resetNext = false;
    } else {
      state.display = state.display === '0' ? digit : state.display + digit;
    }
    state.rawInput += digit;
  }

  function inputDecimal() {
    if (state.display === 'Error') clear();
    if (state.resetNext) {
      state.display = '0.';
      state.resetNext = false;
      state.rawInput += '0.';
      return;
    }
    if (!state.display.includes('.')) {
      state.display += '.';
      state.rawInput += '.';
    }
  }

  function toggleSign() {
    if (state.display === '0' || state.display === 'Error') return;
    state.display = state.display.startsWith('-')
      ? state.display.slice(1)
      : '-' + state.display;
  }

  function percent() {
    const val = parseFloat(state.display);
    if (!Number.isFinite(val)) return;
    state.display = formatNumber(val / 100);
    state.resetNext = true;
  }

  function backspace() {
    if (state.resetNext || state.display === 'Error') return;
    state.display = state.display.length > 1 ? state.display.slice(0, -1) : '0';
    state.rawInput = state.rawInput.slice(0, -1);
  }

  function inputOperator(nextOp) {
    const current = parseFloat(state.display);
    if (!Number.isFinite(current)) {
      clear();
      return;
    }

    if (state.prev !== null && state.op && !state.resetNext) {
      const result = compute(state.prev, current, state.op);
      state.display = formatNumber(result);
      state.prev = Number.isFinite(result) ? result : null;
    } else {
      state.prev = current;
    }

    state.op = nextOp;
    state.expr = `${formatNumber(state.prev)} ${OP_SYMBOLS[nextOp] || nextOp}`;
    state.resetNext = true;
    state.rawInput = '';
  }

  function evaluate() {
    // Check passcode trigger only when entering a plain number followed by '='
    if (state.op === null && state.prev === null && verifyPasscode(state.display)) {
      clear();
      if (typeof onUnlock === 'function') onUnlock();
      return { unlocked: true };
    }

    if (state.op === null || state.prev === null) {
      return { unlocked: false };
    }

    const current = parseFloat(state.display);
    const result = compute(state.prev, current, state.op);
    state.expr = `${formatNumber(state.prev)} ${OP_SYMBOLS[state.op] || state.op} ${formatNumber(current)} =`;
    state.display = formatNumber(result);
    state.prev = null;
    state.op = null;
    state.resetNext = true;
    state.rawInput = '';
    return { unlocked: false };
  }

  return {
    getState: () => ({ ...state }),
    clear,
    inputDigit,
    inputDecimal,
    toggleSign,
    percent,
    backspace,
    inputOperator,
    evaluate,
  };
}

let isUnlocked = false;
let engine = null;

export function getUnlocked() {
  return isUnlocked;
}

export function panicLock() {
  isUnlocked = false;
  if (engine) engine.clear();
  disconnectRealtime();

  if (typeof document === 'undefined') return;

  const calcView = document.getElementById('calculator-view');
  const appView = document.getElementById('app-view');
  const passcodeInput = document.getElementById('passcode-input');
  const passcodeMsg = document.getElementById('passcode-msg');
  const roomPanel = document.getElementById('room-connect-panel');

  if (appView) appView.classList.add('hidden');
  if (calcView) calcView.classList.remove('hidden');
  if (roomPanel) roomPanel.classList.add('hidden');
  if (passcodeInput) passcodeInput.value = '';
  if (passcodeMsg) passcodeMsg.textContent = '';

  document.title = '계산기';
  renderDisplay();
  window.dispatchEvent(new CustomEvent('protocol:panic-lock'));
}

function unlockApp() {
  isUnlocked = true;
  const calcView = document.getElementById('calculator-view');
  const appView = document.getElementById('app-view');
  if (calcView) calcView.classList.add('hidden');
  if (appView) appView.classList.remove('hidden');
  document.title = 'The Protocol';
  syncHeaderMood();
  syncHeaderRole();
  if (getSession().roomCode) {
    connectRealtime();
  }
  window.dispatchEvent(new CustomEvent('protocol:unlocked'));
}

export function syncHeaderMood() {
  const { moodStatus } = loadState();
  const dot = document.getElementById('header-mood-dot');
  const label = document.getElementById('header-mood-label');
  if (dot) dot.dataset.mood = moodStatus;
  if (label) label.textContent = String(moodStatus || 'green').toUpperCase();
}

export function syncHeaderRole() {
  const pill = document.getElementById('header-role-pill');
  if (!pill) return;
  const { roomCode, role } = getSession();
  if (!roomCode || role === 'solo') {
    pill.textContent = 'SOLO';
    pill.dataset.role = 'solo';
  } else {
    pill.textContent = `${role.toUpperCase()} · #${roomCode}`;
    pill.dataset.role = role;
  }
}

let roomNotice = '';

function renderRoomPanel() {
  const panel = document.getElementById('room-connect-panel');
  if (!panel) return;
  const session = getSession();
  const connected = Boolean(session.roomCode && session.role !== 'solo');
  const live = isRealtimeConnected();
  const backendLabel = getSyncBackend() === 'firebase' ? 'Firebase 실시간' : '로컬 서버';

  if (connected) {
    panel.innerHTML = `
      <div class="room-box">
        <div class="row" style="justify-content: space-between; margin-bottom: 8px;">
          <div>
            <span class="badge">${session.role === 'dom' ? 'DOM (관리자)' : 'SUB (수행자)'}</span>
            <strong style="margin-left: 6px; letter-spacing: 0.08em;">#${session.roomCode}</strong>
          </div>
          <span class="muted">${live ? '● 실시간 연결됨' : '○ 동기화 대기'} · ${backendLabel}</span>
        </div>
        <div class="row">
          <button type="button" class="btn btn-sm btn-primary" data-room-action="copy-code">코드 복사</button>
          <button type="button" class="btn btn-sm btn-danger" data-room-action="leave">연결 해제</button>
        </div>
        ${roomNotice ? `<p class="muted" style="margin: 8px 0 0; color: var(--accent-rosegold);">${roomNotice}</p>` : ''}
      </div>
    `;
    return;
  }

  panel.innerHTML = `
    <div class="room-box">
      <div class="row" style="justify-content: space-between; margin-bottom: 10px;">
        <span class="badge">동기화 백엔드: ${backendLabel}</span>
      </div>
      <div class="room-section">
        <div class="muted" style="margin-bottom: 6px; font-weight: 600;">1. Dom으로 새 방 만들기</div>
        <div class="row">
          <input id="create-dom-pin" class="input" type="password" inputmode="numeric" maxlength="8" placeholder="Dom PIN (기본 1107)" />
          <button type="button" class="btn btn-primary" data-room-action="create">방 생성</button>
        </div>
      </div>
      <div class="room-section" style="margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--border-subtle);">
        <div class="muted" style="margin-bottom: 6px; font-weight: 600;">2. 방 코드로 참여하기</div>
        <div class="row" style="margin-bottom: 8px;">
          <input id="join-room-code" class="input" type="text" maxlength="6" placeholder="방 코드 6자리" style="text-transform: uppercase;" />
          <select id="join-role-select" class="select" style="width: 112px;">
            <option value="sub" selected>Sub</option>
            <option value="dom">Dom</option>
          </select>
        </div>
        <div class="row">
          <input id="join-dom-pin" class="input hidden" type="password" inputmode="numeric" maxlength="8" placeholder="Dom PIN" />
          <button type="button" class="btn btn-primary" style="flex: 1;" data-room-action="join">연결하기</button>
        </div>
      </div>
      ${roomNotice ? `<p class="muted" style="margin: 8px 0 0; color: var(--accent-rosegold);">${roomNotice}</p>` : ''}
    </div>
  `;
}

function initRoomConnect() {
  const pill = document.getElementById('header-role-pill');
  const panel = document.getElementById('room-connect-panel');
  if (!pill || !panel) return;

  pill.addEventListener('click', () => {
    roomNotice = '';
    panel.classList.toggle('hidden');
    if (!panel.classList.contains('hidden')) {
      renderRoomPanel();
    }
  });

  panel.addEventListener('change', (e) => {
    if (e.target.id === 'join-role-select') {
      const pinInput = document.getElementById('join-dom-pin');
      if (pinInput) pinInput.classList.toggle('hidden', e.target.value !== 'dom');
    }
  });

  panel.addEventListener('click', async (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    const action = btn.dataset.roomAction;

    if (action === 'create') {
      const pin = document.getElementById('create-dom-pin')?.value || '1107';
      const res = await createRoom(pin);
      roomNotice = res.ok
        ? `방이 생성되었습니다. Sub에게 코드 #${res.code} 를 공유하세요.`
        : `방 생성 실패: ${res.error}`;
      syncHeaderRole();
      renderRoomPanel();
    } else if (action === 'join') {
      const code = document.getElementById('join-room-code')?.value || '';
      const role = document.getElementById('join-role-select')?.value || 'sub';
      const pin = document.getElementById('join-dom-pin')?.value || '';
      const res = await joinRoom(code, role, pin);
      if (res.ok) {
        roomNotice = `${role.toUpperCase()} 역할로 #${res.code} 방에 연결되었습니다.`;
      } else if (res.error === 'room_already_paired') {
        roomNotice = '이미 다른 Sub 기기가 연결된 방입니다.';
      } else {
        roomNotice = res.status === 403 ? 'Dom PIN이 일치하지 않습니다.' : '방 코드를 확인해 주세요.';
      }
      syncHeaderRole();
      renderRoomPanel();
    } else if (action === 'copy-code') {
      const { roomCode } = getSession();
      if (roomCode && navigator.clipboard) {
        await navigator.clipboard.writeText(roomCode).catch(() => {});
        roomNotice = `방 코드 ${roomCode} 복사됨`;
        renderRoomPanel();
      }
    } else if (action === 'leave') {
      leaveRoom();
      roomNotice = '연결이 해제되어 단독 모드로 전환되었습니다.';
      syncHeaderRole();
      renderRoomPanel();
    }
  });

  window.addEventListener('protocol:state-synced', () => {
    syncHeaderMood();
    syncHeaderRole();
    if (!panel.classList.contains('hidden')) {
      renderRoomPanel();
    }
  });

  syncHeaderRole();
}

function renderDisplay() {
  if (!engine) return;
  const { display, expr, op } = engine.getState();
  const valueEl = document.getElementById('calc-value');
  const exprEl = document.getElementById('calc-expr');
  if (valueEl) valueEl.textContent = display;
  if (exprEl) exprEl.textContent = expr;

  document.querySelectorAll('.calc-key.op[data-op]').forEach((btn) => {
    btn.classList.toggle('active-op', btn.dataset.op === op);
  });
}

function initTabs() {
  const buttons = document.querySelectorAll('.tab-btn');
  const panels = document.querySelectorAll('.panel');

  buttons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.tab;
      buttons.forEach((b) => b.classList.toggle('active', b === btn));
      panels.forEach((p) => p.classList.toggle('active', p.id === `panel-${target}`));
    });
  });
}

function initPasscodeSetting() {
  const input = document.getElementById('passcode-input');
  const saveBtn = document.getElementById('save-passcode-btn');
  const msg = document.getElementById('passcode-msg');
  if (!input || !saveBtn || !msg) return;

  saveBtn.addEventListener('click', () => {
    const ok = setPasscode(input.value);
    if (ok) {
      input.value = '';
      msg.textContent = '패스코드가 변경되었습니다.';
    } else {
      msg.textContent = '숫자 3~8자리로 입력해 주세요.';
    }
  });
}

export function initDisguise() {
  loadState();
  engine = createCalculatorEngine({ onUnlock: unlockApp });

  const grid = document.getElementById('calc-grid');
  if (grid) {
    grid.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;

      if (btn.dataset.digit !== undefined) engine.inputDigit(btn.dataset.digit);
      else if (btn.dataset.op) engine.inputOperator(btn.dataset.op);
      else if (btn.dataset.action === 'decimal') engine.inputDecimal();
      else if (btn.dataset.action === 'clear') engine.clear();
      else if (btn.dataset.action === 'sign') engine.toggleSign();
      else if (btn.dataset.action === 'percent') engine.percent();
      else if (btn.dataset.action === 'equals') engine.evaluate();

      renderDisplay();
    });
  }

  const panicBtn = document.getElementById('panic-lock-btn');
  if (panicBtn) panicBtn.addEventListener('click', panicLock);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      panicLock();
      return;
    }
    if (isUnlocked) return;

    if (/^[0-9]$/.test(e.key)) engine.inputDigit(e.key);
    else if (['+', '-', '*', '/'].includes(e.key)) engine.inputOperator(e.key);
    else if (e.key === '.') engine.inputDecimal();
    else if (e.key === '%') engine.percent();
    else if (e.key === 'Backspace') engine.backspace();
    else if (e.key === 'Enter' || e.key === '=') engine.evaluate();
    else if (e.key.toLowerCase() === 'c') engine.clear();
    else return;

    renderDisplay();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && isUnlocked) {
      panicLock();
    }
  });

  initTabs();
  initPasscodeSetting();
  initRoomConnect();
  renderDisplay();

  if (
    typeof navigator !== 'undefined'
    && 'serviceWorker' in navigator
    && typeof location !== 'undefined'
    && location.protocol.startsWith('http')
  ) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initDisguise);
  } else {
    initDisguise();
  }
}
