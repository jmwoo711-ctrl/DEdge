import { loadState, updateState, isDom, isSub, getRole } from './store.js';

export const QUICK_STATUSES = ['출근/등교', '이동 중', '귀가', '취침 전'];
export const RANDOM_PROMPTS = [
  '지금 있는 위치와 하고 있는 일을 한 줄로 보고하세요.',
  '오늘 컨디션과 현재 상태를 정직하게 알려주세요.',
  '기한 내에 짧은 생존 신고를 남겨주세요.',
];

function nowTimeStr(ms = Date.now()) {
  return new Date(ms).toLocaleString('ko-KR', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatCountdown(ms) {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const m = String(Math.floor(totalSec / 60)).padStart(2, '0');
  const s = String(totalSec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

export function logReport(status, note = '', now = Date.now()) {
  if (!isSub()) return { ok: false, reason: 'sub_only' };
  const cleanStatus = String(status || '').trim();
  if (!cleanStatus) return { ok: false };
  const entry = {
    id: `rep_${now}_${Math.random().toString(36).slice(2, 5)}`,
    status: cleanStatus,
    note: String(note || '').trim(),
    at: nowTimeStr(now),
  };
  updateState((s) => {
    s.reports.unshift(entry);
    if (s.reports.length > 50) s.reports.length = 50;
  }, ['reports']);
  return { ok: true, entry };
}

export function startPing({ durationSec = 180, promptText = '' } = {}, now = Date.now()) {
  if (!isDom()) return { ok: false, reason: 'dom_only' };
  const sec = Math.max(10, Math.min(3600, parseInt(durationSec, 10) || 180));
  const text = String(promptText || '').trim()
    || RANDOM_PROMPTS[Math.floor(Math.random() * RANDOM_PROMPTS.length)];

  const ping = {
    id: `ping_${now}`,
    promptText: text,
    startedAt: now,
    deadline: now + sec * 1000,
    status: 'pending',
  };
  updateState((s) => {
    s.activePing = ping;
  }, ['activePing']);
  return { ok: true, ping };
}

export function checkPingExpiry(now = Date.now()) {
  const state = loadState();
  const ping = state.activePing;
  if (!ping || ping.status !== 'pending') return { expired: false };
  if (now <= ping.deadline) return { expired: false };

  updateState((s) => {
    if (!s.activePing) return;
    s.activePing.status = 'expired';
    s.reports.unshift({
      id: `rep_${now}_exp`,
      status: '호출 만료',
      note: `기한 초과 (${s.activePing.promptText})`,
      at: nowTimeStr(now),
    });
    if (s.reports.length > 50) s.reports.length = 50;
  }, ['activePing', 'reports']);
  return { expired: true };
}

export function respondPing(replyText, now = Date.now()) {
  if (!isSub()) return { ok: false, reason: 'sub_only' };
  const reply = String(replyText || '').trim();
  if (!reply) return { ok: false, reason: 'empty_reply' };

  const state = loadState();
  const ping = state.activePing;
  if (!ping || ping.status !== 'pending') return { ok: false, reason: 'no_active_ping' };

  const isExpired = now > ping.deadline;
  const finalStatus = isExpired ? 'expired' : 'completed';

  updateState((s) => {
    s.activePing = null;
    s.reports.unshift({
      id: `rep_${now}_ping`,
      status: isExpired ? '호출 지연 회신' : '호출 회신 완료',
      note: reply,
      at: nowTimeStr(now),
    });
    if (s.reports.length > 50) s.reports.length = 50;
  }, ['activePing', 'reports']);

  return { ok: true, status: finalStatus };
}

export function cancelPing() {
  if (!isDom()) return;
  updateState((s) => {
    s.activePing = null;
  }, ['activePing']);
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

let pingTimerId = null;

function stopPingInterval() {
  if (pingTimerId !== null) {
    clearInterval(pingTimerId);
    pingTimerId = null;
  }
}

function syncCountdownDom() {
  const state = loadState();
  const ping = state.activePing;
  const cdEl = document.getElementById('ping-countdown');
  if (!ping || ping.status !== 'pending' || !cdEl) {
    stopPingInterval();
    return;
  }
  const remain = ping.deadline - Date.now();
  if (remain <= 0) {
    checkPingExpiry(Date.now());
    stopPingInterval();
    renderCheckin('호출 제한 시간이 만료되었습니다.');
    return;
  }
  cdEl.textContent = formatCountdown(remain);
}

export function renderCheckin(notice = '') {
  const root = document.getElementById('checkin-root');
  if (!root) return;

  checkPingExpiry(Date.now());
  const state = loadState();
  const ping = state.activePing;
  const isPending = ping && ping.status === 'pending';
  const role = getRole();
  const domMode = isDom();
  const subMode = isSub();

  root.innerHTML = `
    ${subMode ? `
      <div class="card">
        <h2 class="card-title">원터치 상태 보고</h2>
        <div class="quick-grid">
          ${QUICK_STATUSES.map((st) => `
            <button type="button" class="btn btn-primary" data-quick-report="${escapeHtml(st)}">${escapeHtml(st)}</button>
          `).join('')}
        </div>
        <input id="report-memo-input" class="input" style="margin-top: 10px;" type="text" placeholder="짧은 메모 (선택 후 위 버튼 터치)" />
        ${notice ? `<p class="muted" style="margin: 8px 0 0; color: var(--accent-rosegold);">${escapeHtml(notice)}</p>` : ''}
      </div>
    ` : ''}

    <div class="card">
      <h3 class="card-title">제한 시간 호출 (Ping)</h3>
      ${isPending ? `
        <div class="ping-active">
          <div class="row" style="justify-content: space-between; margin-bottom: 6px;">
            <span class="badge">호출 진행 중</span>
            <span id="ping-countdown" class="countdown">${formatCountdown(ping.deadline - Date.now())}</span>
          </div>
          <p class="card-desc" style="margin-bottom: 10px;">${escapeHtml(ping.promptText)}</p>
          ${subMode ? `
            <form id="ping-reply-form" class="row">
              <input id="ping-reply-input" class="input" type="text" placeholder="회신 내용 입력" required />
              <button type="submit" class="btn btn-primary">회신</button>
            </form>
          ` : `<p class="muted" style="margin: 0;">Sub의 회신을 기다리는 중입니다...</p>`}
          ${domMode ? `<button type="button" class="btn btn-sm btn-danger" style="margin-top: 8px;" data-c-action="cancel-ping">호출 취소</button>` : ''}
        </div>
      ` : `
        ${ping?.status === 'expired' ? `<div class="alert-red" style="margin-bottom: 10px;">직전 호출이 기한 초과로 만료되었습니다.</div>` : ''}
        ${domMode ? `
          <div class="row" style="margin-bottom: 8px;">
            <select id="ping-duration-select" class="select" style="width: 110px;">
              <option value="60">1분</option>
              <option value="180" selected>3분</option>
              <option value="300">5분</option>
              <option value="600">10분</option>
            </select>
            <input id="ping-prompt-input" class="input" type="text" placeholder="호출 메시지 (비우면 랜덤)" />
          </div>
          <button type="button" class="btn btn-primary" style="width: 100%;" data-c-action="start-ping">Sub에게 호출 전송</button>
        ` : `<p class="muted" style="margin: 0;">현재 진행 중인 호출이 없습니다.${role === 'sub' ? ' (Dom이 호출을 보내면 여기에 표시됩니다)' : ''}</p>`}
      `}
      ${!subMode && notice ? `<p class="muted" style="margin: 8px 0 0; color: var(--accent-rosegold);">${escapeHtml(notice)}</p>` : ''}
    </div>

    <div class="card">
      <h3 class="card-title">최근 보고 & 호출 로그</h3>
      <ul class="log-list">
        ${state.reports.slice(0, 10).map((r) => `
          <li class="log-row">
            <span>
              <span class="badge">${escapeHtml(r.status)}</span>
              ${r.note ? ` ${escapeHtml(r.note)}` : ''}
            </span>
            <span class="muted">${escapeHtml(r.at)}</span>
          </li>
        `).join('') || '<li class="muted">아직 보고 이력이 없습니다.</li>'}
      </ul>
    </div>
  `;

  stopPingInterval();
  if (isPending) {
    pingTimerId = setInterval(syncCountdownDom, 1000);
  }
}

export function initCheckin() {
  const root = document.getElementById('checkin-root');
  if (!root) return;

  root.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;

    if (btn.dataset.quickReport) {
      const memoEl = document.getElementById('report-memo-input');
      if (logReport(btn.dataset.quickReport, memoEl?.value || '').ok) {
        renderCheckin(`"${btn.dataset.quickReport}" 보고가 기록되었습니다.`);
      }
    } else if (btn.dataset.cAction === 'start-ping') {
      const dur = document.getElementById('ping-duration-select')?.value;
      const promptText = document.getElementById('ping-prompt-input')?.value;
      if (startPing({ durationSec: dur, promptText }).ok) {
        renderCheckin('호출이 전송되었습니다.');
      }
    } else if (btn.dataset.cAction === 'cancel-ping') {
      cancelPing();
      renderCheckin('진행 중인 호출이 취소되었습니다.');
    }
  });

  root.addEventListener('submit', (e) => {
    if (e.target.id !== 'ping-reply-form') return;
    e.preventDefault();
    const input = document.getElementById('ping-reply-input');
    const res = respondPing(input?.value || '');
    if (res.ok) {
      renderCheckin(res.status === 'completed' ? '기한 내에 호출 회신을 완료했습니다.' : '기한이 지나 지연 회신으로 기록되었습니다.');
    }
  });

  window.addEventListener('protocol:unlocked', () => renderCheckin());
  window.addEventListener('protocol:state-synced', () => renderCheckin());
  window.addEventListener('protocol:panic-lock', () => {
    stopPingInterval();
    const memo = document.getElementById('report-memo-input');
    const reply = document.getElementById('ping-reply-input');
    if (memo) memo.value = '';
    if (reply) reply.value = '';
  });

  renderCheckin();
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initCheckin);
  } else {
    initCheckin();
  }
}
