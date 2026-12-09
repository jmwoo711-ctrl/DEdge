import { loadState, updateState, isDom, isSub, getRole } from './store.js';
import { formatCountdown } from './checkin.js';

const LEVEL_LABELS = { soft: '약함', medium: '보통', strict: '강함' };

export function drawPenalty({ level = 'all', tag = 'all' } = {}, rng = Math.random) {
  const state = loadState();
  if (state.moodStatus === 'red') {
    return { ok: false, reason: 'mood_red' };
  }
  const pool = state.penalties.filter((p) => {
    const levelOk = level === 'all' || p.level === level;
    const tagOk = tag === 'all' || p.tag === tag;
    return levelOk && tagOk;
  });
  if (pool.length === 0) return { ok: false, reason: 'empty_pool' };
  const picked = pool[Math.floor(rng() * pool.length)];
  return { ok: true, penalty: { ...picked } };
}

export function assignPenalty(penalty) {
  if (!isDom()) return { ok: false, reason: 'dom_only' };
  const state = loadState();
  if (state.moodStatus === 'red') return { ok: false, reason: 'mood_red' };
  if (!penalty || !penalty.text) return { ok: false };

  const assigned = {
    id: `ap_${Date.now()}`,
    level: penalty.level || 'soft',
    tag: penalty.tag || '일상',
    text: penalty.text,
    status: 'pending',
    assignedAt: new Date().toISOString(),
  };
  updateState((s) => {
    s.activePenalty = assigned;
  }, ['activePenalty']);
  return { ok: true, activePenalty: assigned };
}

export function completeActivePenalty() {
  if (!isSub()) return { ok: false, reason: 'sub_only' };
  const state = loadState();
  if (!state.activePenalty) return { ok: false, reason: 'none' };

  updateState((s) => {
    if (!s.activePenalty) return;
    s.activePenalty.status = 'done';
    s.activePenalty.completedAt = new Date().toISOString();
    s.reports.unshift({
      id: `rep_${Date.now()}_pen`,
      status: '과제/벌칙 완료',
      note: s.activePenalty.text,
      at: new Date().toLocaleString('ko-KR', {
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      }),
    });
    if (s.reports.length > 50) s.reports.length = 50;
  }, ['activePenalty', 'reports']);
  return { ok: true };
}

export function clearActivePenalty() {
  if (!isDom()) return;
  updateState((s) => {
    s.activePenalty = null;
  }, ['activePenalty']);
}

export function assignReflectionTask({ minChars = 100, keywords = '약속, 반성, 노력', durationSec = 300 } = {}) {
  if (!isDom()) return { ok: false, reason: 'dom_only' };
  const task = {
    minChars: Math.max(20, parseInt(minChars, 10) || 100),
    keywords: String(keywords || '').trim(),
    durationSec: Math.max(60, parseInt(durationSec, 10) || 300),
    active: true,
    assignedAt: Date.now(),
  };
  updateState((s) => {
    s.reflectionTask = task;
  }, ['reflectionTask']);
  return { ok: true, reflectionTask: task };
}

export function addPenalty({ level = 'soft', tag = '일상', text = '' }) {
  if (!isDom()) return { ok: false, reason: 'dom_only' };
  const cleanText = String(text || '').trim();
  const cleanTag = String(tag || '일상').trim() || '일상';
  if (!cleanText || !LEVEL_LABELS[level]) return { ok: false };

  let created = null;
  updateState((s) => {
    created = {
      id: `p_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      level,
      tag: cleanTag,
      text: cleanText,
    };
    s.penalties.push(created);
  }, ['penalties']);
  return { ok: true, penalty: created };
}

export function parseKeywords(raw) {
  return String(raw || '')
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean);
}

export function validateReflection(
  { text = '', minChars = 100, requiredKeywords = [], deadlineMs = null } = {},
  now = Date.now()
) {
  const trimmed = String(text || '').trim();
  const charCount = trimmed.length;
  const keywords = Array.isArray(requiredKeywords)
    ? requiredKeywords
    : parseKeywords(requiredKeywords);

  const missingKeywords = keywords.filter((kw) => !trimmed.includes(kw));
  // Detect obvious character spam / typo padding (5+ identical consecutive chars)
  const hasSpamRepeat = /(.)\1{4,}/.test(trimmed);
  const expired = deadlineMs !== null && now > deadlineMs;
  const valid = charCount >= minChars && missingKeywords.length === 0 && !hasSpamRepeat && !expired;

  return {
    valid,
    charCount,
    minChars,
    missingKeywords,
    hasSpamRepeat,
    expired,
  };
}

export function submitReflection(
  { text = '', minChars = 100, requiredKeywords = [], deadlineMs = null } = {},
  now = Date.now()
) {
  if (!isSub()) return { ok: false, reason: 'sub_only' };
  const check = validateReflection({ text, minChars, requiredKeywords, deadlineMs }, now);
  if (!check.valid) return { ok: false, check };

  const entry = {
    id: `ref_${now}_${Math.random().toString(36).slice(2, 5)}`,
    text: String(text).trim(),
    charCount: check.charCount,
    submittedAt: new Date(now).toLocaleString('ko-KR', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }),
  };

  updateState((s) => {
    s.reflections.unshift(entry);
    if (s.reflections.length > 30) s.reflections.length = 30;
  }, ['reflections']);

  return { ok: true, entry, check };
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Transient UI state (cleared on Panic Lock)
const uiState = {
  levelFilter: 'all',
  tagFilter: 'all',
  drawnPenalty: null,
  minChars: 100,
  keywordsRaw: '약속, 반성, 노력',
  deadlineMs: null,
  timerId: null,
  notice: '',
};

function stopRefTimer() {
  if (uiState.timerId !== null) {
    clearInterval(uiState.timerId);
    uiState.timerId = null;
  }
}

function getEffectiveReflectionConfig(state) {
  const task = state.reflectionTask;
  if (getRole() === 'sub' && task) {
    return {
      minChars: task.minChars || 100,
      keywordsRaw: task.keywords || '',
    };
  }
  return {
    minChars: uiState.minChars,
    keywordsRaw: uiState.keywordsRaw,
  };
}

function updateValidationLive() {
  const textarea = document.getElementById('reflection-text');
  const statusEl = document.getElementById('reflection-status');
  const submitBtn = document.getElementById('reflection-submit-btn');
  const timerEl = document.getElementById('reflection-countdown');
  if (!textarea || !statusEl || !submitBtn) return;

  const { minChars, keywordsRaw } = getEffectiveReflectionConfig(loadState());
  const check = validateReflection({
    text: textarea.value,
    minChars,
    requiredKeywords: parseKeywords(keywordsRaw),
    deadlineMs: uiState.deadlineMs,
  });

  if (timerEl) {
    timerEl.textContent = uiState.deadlineMs
      ? (check.expired ? '만료' : formatCountdown(uiState.deadlineMs - Date.now()))
      : '제한 없음';
  }

  const parts = [
    `<span class="chip ${check.charCount >= check.minChars ? 'ok' : ''}">글자 수 ${check.charCount}/${check.minChars}</span>`,
    ...parseKeywords(keywordsRaw).map((kw) => {
      const ok = !check.missingKeywords.includes(kw);
      return `<span class="chip ${ok ? 'ok' : ''}">필수: ${escapeHtml(kw)}</span>`;
    }),
  ];
  if (check.hasSpamRepeat) {
    parts.push('<span class="chip err">동일 문자 5회 이상 반복 감지</span>');
  }
  if (check.expired) {
    parts.push('<span class="chip err">제한 시간 초과</span>');
  }

  statusEl.innerHTML = parts.join('');
  submitBtn.disabled = !check.valid;
}

export function renderSentence() {
  const root = document.getElementById('sentence-root');
  if (!root) return;

  const state = loadState();
  const isRed = state.moodStatus === 'red';
  const tags = Array.from(new Set(state.penalties.map((p) => p.tag)));
  const role = getRole();
  const domMode = isDom();
  const subMode = isSub();
  const activePenalty = state.activePenalty;
  const effCfg = getEffectiveReflectionConfig(state);

  const prevDraft = document.getElementById('reflection-text')?.value || '';

  root.innerHTML = `
    ${activePenalty ? `
      <div class="card">
        <div class="row" style="justify-content: space-between; margin-bottom: 8px;">
          <h2 class="card-title" style="margin: 0;">현재 부여된 벌칙 / 과제</h2>
          <span class="badge">${activePenalty.status === 'done' ? '완료됨' : '진행 중'}</span>
        </div>
        <div class="drawn-card" style="margin-top: 0;">
          <div class="row" style="margin-bottom: 6px;">
            <span class="badge">${LEVEL_LABELS[activePenalty.level] || activePenalty.level}</span>
            <span class="badge">${escapeHtml(activePenalty.tag)}</span>
          </div>
          <div>${escapeHtml(activePenalty.text)}</div>
        </div>
        <div class="row" style="margin-top: 10px;">
          ${subMode && activePenalty.status !== 'done' ? `
            <button type="button" class="btn btn-primary" style="flex: 1;" data-s-action="complete-penalty">수행 완료 보고</button>
          ` : ''}
          ${domMode ? `
            <button type="button" class="btn btn-sm btn-danger" data-s-action="clear-penalty">부여 해제</button>
          ` : ''}
        </div>
      </div>
    ` : ''}

    ${domMode ? `
      <div class="card">
        <h2 class="card-title">강도별 벌칙 / 과제 생성기</h2>
        ${isRed ? `<div class="alert-red" style="margin-bottom: 10px;">신호등 빨강(RED) 상태에서는 벌칙 추첨 및 부여가 잠금됩니다.</div>` : ''}
        <div class="row" style="margin-bottom: 10px;">
          <select id="penalty-level-select" class="select">
            <option value="all" ${uiState.levelFilter === 'all' ? 'selected' : ''}>전체 강도</option>
            <option value="soft" ${uiState.levelFilter === 'soft' ? 'selected' : ''}>약함 (Soft)</option>
            <option value="medium" ${uiState.levelFilter === 'medium' ? 'selected' : ''}>보통 (Medium)</option>
            <option value="strict" ${uiState.levelFilter === 'strict' ? 'selected' : ''}>강함 (Strict)</option>
          </select>
          <select id="penalty-tag-select" class="select">
            <option value="all" ${uiState.tagFilter === 'all' ? 'selected' : ''}>전체 상황</option>
            ${tags.map((t) => `<option value="${escapeHtml(t)}" ${uiState.tagFilter === t ? 'selected' : ''}>${escapeHtml(t)}</option>`).join('')}
          </select>
        </div>
        <button type="button" class="btn btn-primary" style="width: 100%;" data-s-action="draw" ${isRed ? 'disabled' : ''}>
          벌칙 / 과제 카드 추첨
        </button>
        ${uiState.drawnPenalty ? `
          <div class="drawn-card">
            <div class="row" style="margin-bottom: 6px;">
              <span class="badge">${LEVEL_LABELS[uiState.drawnPenalty.level]}</span>
              <span class="badge">${escapeHtml(uiState.drawnPenalty.tag)}</span>
            </div>
            <div style="margin-bottom: 10px;">${escapeHtml(uiState.drawnPenalty.text)}</div>
            <button type="button" class="btn btn-sm btn-primary" data-s-action="assign-penalty" ${isRed ? 'disabled' : ''}>
              Sub에게 이 과제 부여하기
            </button>
          </div>
        ` : ''}
        <form id="add-penalty-form" class="row" style="margin-top: 12px;">
          <select id="new-penalty-level" class="select" style="width: 92px;">
            <option value="soft">약함</option>
            <option value="medium">보통</option>
            <option value="strict">강함</option>
          </select>
          <input id="new-penalty-text" class="input" type="text" placeholder="새 과제/벌칙 카드 추가" required />
          <button type="submit" class="btn">추가</button>
        </form>
      </div>
    ` : (!activePenalty ? `
      <div class="card">
        <h2 class="card-title">부여된 벌칙 / 과제</h2>
        <p class="card-desc">현재 Dom이 부여한 벌칙/과제가 없습니다.</p>
      </div>
    ` : '')}

    <div class="card">
      <div class="row" style="justify-content: space-between; margin-bottom: 8px;">
        <h3 class="card-title" style="margin: 0;">${domMode && !subMode ? '반성문 과제 조건 지정' : '반성문 에디터'}</h3>
        <span id="reflection-countdown" class="countdown-sm">제한 없음</span>
      </div>
      ${domMode ? `
        <div class="row" style="margin-bottom: 8px;">
          <input id="ref-min-chars" class="input" type="number" min="20" max="2000" value="${uiState.minChars}" style="width: 90px;" title="최소 글자 수" />
          <input id="ref-keywords" class="input" type="text" value="${escapeHtml(uiState.keywordsRaw)}" placeholder="필수 키워드 (쉼표 구분)" />
          ${role === 'dom'
            ? `<button type="button" class="btn btn-sm btn-primary" data-s-action="assign-ref-task">조건 전송</button>`
            : `<button type="button" class="btn btn-sm" data-s-action="start-ref-timer">5분</button>`}
        </div>
      ` : `
        <div class="role-banner" style="margin-bottom: 8px;">
          Dom 지정 조건 · 최소 ${effCfg.minChars}자 · 필수어: ${escapeHtml(effCfg.keywordsRaw || '없음')}
          <button type="button" class="btn btn-sm" style="margin-left: 8px;" data-s-action="start-ref-timer">5분 시작</button>
        </div>
      `}
      ${subMode ? `
        <textarea id="reflection-text" class="textarea" rows="5" placeholder="최소 글자 수와 필수 키워드를 포함해 작성하세요.">${escapeHtml(prevDraft)}</textarea>
        <div id="reflection-status" class="chip-row"></div>
        <button type="button" id="reflection-submit-btn" class="btn btn-primary" style="width: 100%; margin-top: 10px;" data-s-action="submit-ref" disabled>
          반성문 제출 완료
        </button>
      ` : `<p class="muted" style="margin: 6px 0 0;">조건을 지정해 전송하면 Sub의 반성문 에디터에 즉시 반영됩니다.</p>`}
      ${uiState.notice ? `<p class="muted" style="margin: 8px 0 0; color: var(--accent-rosegold);">${escapeHtml(uiState.notice)}</p>` : ''}
    </div>

    <div class="card">
      <h3 class="card-title">제출된 반성문 기록</h3>
      <ul class="log-list">
        ${state.reflections.slice(0, 6).map((r) => `
          <li class="log-row" style="flex-direction: column; align-items: flex-start; gap: 4px;">
            <div class="row" style="justify-content: space-between; width: 100%;">
              <span class="badge">${r.charCount}자</span>
              <span class="muted">${escapeHtml(r.submittedAt)}</span>
            </div>
            <div class="muted" style="color: var(--text-secondary);">${escapeHtml(r.text.slice(0, 120))}${r.text.length > 120 ? '…' : ''}</div>
          </li>
        `).join('') || '<li class="muted">제출된 반성문이 없습니다.</li>'}
      </ul>
    </div>
  `;

  updateValidationLive();
}

export function initSentence() {
  const root = document.getElementById('sentence-root');
  if (!root) return;

  root.addEventListener('change', (e) => {
    if (e.target.id === 'penalty-level-select') uiState.levelFilter = e.target.value;
    else if (e.target.id === 'penalty-tag-select') uiState.tagFilter = e.target.value;
    else if (e.target.id === 'ref-min-chars') {
      uiState.minChars = Math.max(20, parseInt(e.target.value, 10) || 100);
      updateValidationLive();
    } else if (e.target.id === 'ref-keywords') {
      uiState.keywordsRaw = e.target.value;
      updateValidationLive();
    }
  });

  root.addEventListener('input', (e) => {
    if (e.target.id === 'reflection-text' || e.target.id === 'ref-keywords') {
      if (e.target.id === 'ref-keywords') uiState.keywordsRaw = e.target.value;
      updateValidationLive();
    }
  });

  root.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;

    const action = btn.dataset.sAction;
    if (action === 'draw') {
      const res = drawPenalty({ level: uiState.levelFilter, tag: uiState.tagFilter });
      uiState.drawnPenalty = res.ok ? res.penalty : null;
      uiState.notice = res.ok ? '' : (res.reason === 'mood_red' ? '빨강 상태에서는 추첨할 수 없습니다.' : '조건에 맞는 카드가 없습니다.');
      renderSentence();
    } else if (action === 'assign-penalty') {
      if (uiState.drawnPenalty) {
        const res = assignPenalty(uiState.drawnPenalty);
        uiState.notice = res.ok ? 'Sub에게 벌칙/과제가 부여되었습니다.' : '현재 상태에서는 부여할 수 없습니다.';
        renderSentence();
      }
    } else if (action === 'complete-penalty') {
      if (completeActivePenalty().ok) {
        uiState.notice = '과제 수행 완료가 보고되었습니다.';
        renderSentence();
      }
    } else if (action === 'clear-penalty') {
      clearActivePenalty();
      uiState.notice = '부여된 과제를 해제했습니다.';
      renderSentence();
    } else if (action === 'assign-ref-task') {
      if (assignReflectionTask({ minChars: uiState.minChars, keywords: uiState.keywordsRaw }).ok) {
        uiState.notice = 'Sub에게 반성문 조건이 전송되었습니다.';
        renderSentence();
      }
    } else if (action === 'start-ref-timer') {
      uiState.deadlineMs = Date.now() + 5 * 60 * 1000;
      stopRefTimer();
      uiState.timerId = setInterval(updateValidationLive, 1000);
      updateValidationLive();
    } else if (action === 'submit-ref') {
      const textarea = document.getElementById('reflection-text');
      const cfg = getEffectiveReflectionConfig(loadState());
      const res = submitReflection({
        text: textarea?.value || '',
        minChars: cfg.minChars,
        requiredKeywords: parseKeywords(cfg.keywordsRaw),
        deadlineMs: uiState.deadlineMs,
      });
      if (res.ok) {
        if (textarea) textarea.value = '';
        uiState.deadlineMs = null;
        stopRefTimer();
        uiState.notice = `반성문(${res.entry.charCount}자)이 제출되었습니다.`;
        renderSentence();
      }
    }
  });

  root.addEventListener('submit', (e) => {
    if (e.target.id !== 'add-penalty-form') return;
    e.preventDefault();
    const level = document.getElementById('new-penalty-level')?.value;
    const text = document.getElementById('new-penalty-text')?.value;
    if (addPenalty({ level, tag: '사용자', text }).ok) {
      uiState.notice = '새 카드가 추가되었습니다.';
      renderSentence();
    }
  });

  window.addEventListener('protocol:unlocked', () => renderSentence());
  window.addEventListener('protocol:mood-changed', () => renderSentence());
  window.addEventListener('protocol:state-synced', () => renderSentence());
  window.addEventListener('protocol:panic-lock', () => {
    stopRefTimer();
    uiState.drawnPenalty = null;
    uiState.deadlineMs = null;
    uiState.notice = '';
    const textarea = document.getElementById('reflection-text');
    if (textarea) textarea.value = '';
  });

  renderSentence();
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initSentence);
  } else {
    initSentence();
  }
}
