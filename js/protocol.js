import { loadState, updateState, isDom, isSub, getRole } from './store.js';
import { syncHeaderMood } from './disguise.js';

const VALID_MOODS = ['green', 'yellow', 'red'];
const MOOD_META = {
  green: { label: '초록 · 양호', desc: '정상 진행 가능' },
  yellow: { label: '노랑 · 주의', desc: '강도 완화 및 속도 조절 필요' },
  red: { label: '빨강 · 중단', desc: '모든 과제·벌칙 중단 및 휴식' },
};

function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

function nowTimeStr() {
  return new Date().toLocaleString('ko-KR', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function setMoodStatus(status, note = '') {
  if (!isSub()) return { ok: false, reason: 'sub_only' };
  if (!VALID_MOODS.includes(status)) return { ok: false };
  const cleanNote = String(note || '').trim();
  updateState((s) => {
    s.moodStatus = status;
    s.moodNote = cleanNote;
    s.moodUpdatedAt = new Date().toISOString();
  }, ['moodStatus', 'moodNote', 'moodUpdatedAt']);
  if (typeof document !== 'undefined') {
    syncHeaderMood();
    window.dispatchEvent(new CustomEvent('protocol:mood-changed', { detail: { status, note: cleanNote } }));
  }
  return { ok: true, status, note: cleanNote };
}

export function addRule(text) {
  if (!isDom()) return { ok: false, reason: 'dom_only' };
  const clean = String(text || '').trim();
  if (!clean) return { ok: false };
  let rule = null;
  updateState((s) => {
    rule = {
      id: `rule_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      text: clean,
      updatedAt: todayStr(),
    };
    s.rules.push(rule);
    s.ruleLogs.unshift({ at: nowTimeStr(), action: '추가', summary: clean });
    if (s.ruleLogs.length > 30) s.ruleLogs.length = 30;
  }, ['rules', 'ruleLogs']);
  return { ok: true, rule };
}

export function editRule(ruleId, newText) {
  if (!isDom()) return { ok: false, reason: 'dom_only' };
  const clean = String(newText || '').trim();
  if (!clean) return { ok: false };
  let found = false;
  updateState((s) => {
    const r = s.rules.find((item) => item.id === ruleId);
    if (!r) return;
    found = true;
    r.text = clean;
    r.updatedAt = todayStr();
    s.ruleLogs.unshift({ at: nowTimeStr(), action: '개정', summary: clean });
    if (s.ruleLogs.length > 30) s.ruleLogs.length = 30;
  }, ['rules', 'ruleLogs']);
  return { ok: found };
}

export function deleteRule(ruleId) {
  if (!isDom()) return { ok: false, reason: 'dom_only' };
  let removed = null;
  updateState((s) => {
    const idx = s.rules.findIndex((item) => item.id === ruleId);
    if (idx === -1) return;
    [removed] = s.rules.splice(idx, 1);
    s.ruleLogs.unshift({ at: nowTimeStr(), action: '삭제', summary: removed.text });
    if (s.ruleLogs.length > 30) s.ruleLogs.length = 30;
  }, ['rules', 'ruleLogs']);
  return { ok: Boolean(removed) };
}

export function saveSignature(slot, dataUrl) {
  if (!['a', 'b'].includes(slot)) return { ok: false };
  const role = getRole();
  if (role === 'dom' && slot !== 'a') return { ok: false, reason: 'wrong_slot' };
  if (role === 'sub' && slot !== 'b') return { ok: false, reason: 'wrong_slot' };

  updateState((s) => {
    if (!s.signatures) s.signatures = { a: null, b: null };
    s.signatures[slot] = dataUrl || null;
  }, ['signatures']);
  return { ok: true };
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function wireCanvas(canvas, savedDataUrl, editable = true) {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#d4a387';

  if (savedDataUrl) {
    const img = new Image();
    img.onload = () => ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    img.src = savedDataUrl;
  }

  if (!editable) return;

  let drawing = false;

  const getPos = (e) => {
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  };

  canvas.addEventListener('pointerdown', (e) => {
    drawing = true;
    canvas.setPointerCapture(e.pointerId);
    const { x, y } = getPos(e);
    ctx.beginPath();
    ctx.moveTo(x, y);
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!drawing) return;
    const { x, y } = getPos(e);
    ctx.lineTo(x, y);
    ctx.stroke();
  });

  const stop = () => {
    drawing = false;
  };
  canvas.addEventListener('pointerup', stop);
  canvas.addEventListener('pointercancel', stop);
}

export function renderProtocol(notice = '') {
  const root = document.getElementById('protocol-root');
  if (!root) return;
  const state = loadState();
  const mood = state.moodStatus || 'green';
  const role = getRole();
  const domMode = isDom();
  const subMode = isSub();
  const canSignA = role === 'solo' || role === 'dom';
  const canSignB = role === 'solo' || role === 'sub';

  root.innerHTML = `
    <div class="card">
      <h2 class="card-title">신호등 컨디션 체크인</h2>
      <div class="mood-grid">
        ${VALID_MOODS.map((m) => `
          <button type="button" class="mood-btn mood-${m} ${mood === m ? 'active' : ''}" data-mood-pick="${m}" ${!subMode ? 'disabled' : ''}>
            <span class="mood-dot" data-mood="${m}"></span>
            <span>${MOOD_META[m].label}</span>
          </button>
        `).join('')}
      </div>
      <p class="muted" style="margin: 8px 0;">
        ${MOOD_META[mood].desc}
        ${!subMode ? ' · (Sub가 직접 상태를 변경합니다)' : ''}
      </p>
      ${subMode ? `
        <div class="row">
          <input id="mood-note-input" class="input" type="text" placeholder="현재 컨디션 메모 (선택)" value="${escapeHtml(state.moodNote || '')}" />
          <button type="button" class="btn btn-primary" data-p-action="save-mood">기록</button>
        </div>
      ` : (state.moodNote ? `<div class="role-banner" style="margin-bottom: 0;">Sub 메모: ${escapeHtml(state.moodNote)}</div>` : '')}
      ${mood === 'red' ? `<div class="alert-red" style="margin-top: 10px;">빨강 상태가 활성화되었습니다. 모든 과제와 벌칙을 즉시 중단하세요.</div>` : ''}
    </div>

    <div class="card">
      <h3 class="card-title">합의 규약서</h3>
      <ol class="rule-list">
        ${state.rules.map((r) => `
          <li class="rule-item">
            <div class="rule-text">${escapeHtml(r.text)}</div>
            <div class="row" style="justify-content: space-between; margin-top: 6px;">
              <span class="muted">개정일 ${escapeHtml(r.updatedAt)}</span>
              ${domMode ? `
                <div class="row" style="gap: 6px;">
                  <button type="button" class="btn btn-sm" data-rule-edit="${r.id}">수정</button>
                  <button type="button" class="btn btn-sm btn-danger" data-rule-delete="${r.id}">삭제</button>
                </div>
              ` : ''}
            </div>
          </li>
        `).join('') || '<li class="muted">등록된 규약이 없습니다.</li>'}
      </ol>
      ${domMode ? `
        <form id="add-rule-form" class="row" style="margin-top: 12px;">
          <input id="new-rule-input" class="input" type="text" placeholder="새 합의 규약 추가" required />
          <button type="submit" class="btn btn-primary">추가</button>
        </form>
      ` : ''}
    </div>

    <div class="card">
      <h3 class="card-title">상호 서명</h3>
      <div class="sig-grid">
        ${[
          { slot: 'a', label: '서명 A (Dom)', editable: canSignA },
          { slot: 'b', label: '서명 B (Sub)', editable: canSignB },
        ].map(({ slot, label, editable }) => `
          <div class="sig-box">
            <div class="row" style="justify-content: space-between; margin-bottom: 6px;">
              <span class="muted">${label}</span>
              ${editable ? `
                <div class="row" style="gap: 4px;">
                  <button type="button" class="btn btn-sm" data-sig-clear="${slot}">지우기</button>
                  <button type="button" class="btn btn-sm btn-primary" data-sig-save="${slot}">저장</button>
                </div>
              ` : '<span class="muted">읽기 전용</span>'}
            </div>
            <canvas id="sig-canvas-${slot}" class="sig-canvas" width="320" height="120"></canvas>
          </div>
        `).join('')}
      </div>
      ${notice ? `<p class="muted" style="margin: 8px 0 0; color: var(--accent-rosegold);">${escapeHtml(notice)}</p>` : ''}
    </div>

    <div class="card">
      <h3 class="card-title">규칙 개정 로그</h3>
      <ul class="log-list">
        ${state.ruleLogs.slice(0, 8).map((log) => `
          <li class="log-row">
            <span><span class="badge">${escapeHtml(log.action)}</span> ${escapeHtml(log.summary)}</span>
            <span class="muted">${escapeHtml(log.at)}</span>
          </li>
        `).join('') || '<li class="muted">아직 개정 기록이 없습니다.</li>'}
      </ul>
    </div>
  `;

  wireCanvas(document.getElementById('sig-canvas-a'), state.signatures?.a, canSignA);
  wireCanvas(document.getElementById('sig-canvas-b'), state.signatures?.b, canSignB);
}

export function initProtocol() {
  const root = document.getElementById('protocol-root');
  if (!root) return;

  root.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;

    if (btn.dataset.moodPick) {
      const noteEl = document.getElementById('mood-note-input');
      if (setMoodStatus(btn.dataset.moodPick, noteEl?.value || '').ok) {
        renderProtocol('신호등 상태가 업데이트되었습니다.');
      }
    } else if (btn.dataset.pAction === 'save-mood') {
      const state = loadState();
      const noteEl = document.getElementById('mood-note-input');
      if (setMoodStatus(state.moodStatus, noteEl?.value || '').ok) {
        renderProtocol('컨디션 메모가 저장되었습니다.');
      }
    } else if (btn.dataset.ruleEdit) {
      const state = loadState();
      const target = state.rules.find((r) => r.id === btn.dataset.ruleEdit);
      if (!target) return;
      const updated = window.prompt('규약 내용을 수정하세요:', target.text);
      if (updated !== null && editRule(target.id, updated).ok) {
        renderProtocol();
      }
    } else if (btn.dataset.ruleDelete) {
      deleteRule(btn.dataset.ruleDelete);
      renderProtocol();
    } else if (btn.dataset.sigSave) {
      const slot = btn.dataset.sigSave;
      const canvas = document.getElementById(`sig-canvas-${slot}`);
      if (canvas && saveSignature(slot, canvas.toDataURL('image/png')).ok) {
        renderProtocol(`서명 ${slot.toUpperCase()}가 저장되었습니다.`);
      }
    } else if (btn.dataset.sigClear) {
      const slot = btn.dataset.sigClear;
      if (saveSignature(slot, null).ok) {
        renderProtocol(`서명 ${slot.toUpperCase()}가 초기화되었습니다.`);
      }
    }
  });

  root.addEventListener('submit', (e) => {
    if (e.target.id !== 'add-rule-form') return;
    e.preventDefault();
    const input = document.getElementById('new-rule-input');
    if (input && addRule(input.value).ok) {
      renderProtocol();
    }
  });

  window.addEventListener('protocol:unlocked', () => renderProtocol());
  window.addEventListener('protocol:state-synced', () => renderProtocol());
  window.addEventListener('protocol:panic-lock', () => {
    const noteEl = document.getElementById('mood-note-input');
    if (noteEl) noteEl.value = '';
  });

  renderProtocol();
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initProtocol);
  } else {
    initProtocol();
  }
}
