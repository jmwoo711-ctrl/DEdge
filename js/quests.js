import { loadState, updateState, isDom, isSub, getRole } from './store.js';

export const GACHA_COST = 30;

function nowIso() {
  return new Date().toISOString();
}

function formatTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleString('ko-KR', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function pushHistory(state, entry) {
  state.history.unshift({
    id: `h_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    at: nowIso(),
    ...entry,
  });
  if (state.history.length > 50) state.history.length = 50;
}

export function toggleQuest(questId) {
  if (!isSub()) return { ok: false, reason: 'sub_only' };
  let result = { ok: false };
  updateState((s) => {
    const q = s.quests.find((item) => item.id === questId);
    if (!q) return;
    q.done = !q.done;
    const delta = q.done ? q.points : -q.points;
    s.points = Math.max(0, s.points + delta);
    q.lastDoneAt = q.done ? nowIso() : q.lastDoneAt;
    pushHistory(s, {
      type: q.done ? 'quest_done' : 'quest_undo',
      label: q.done ? `미션 완료: ${q.title}` : `미션 취소: ${q.title}`,
      delta,
    });
    result = { ok: true, quest: { ...q }, points: s.points };
  }, ['quests', 'points', 'history']);
  return result;
}

export function adjustPoints(delta, reason = 'Dom 포인트 조정') {
  if (!isDom()) return { ok: false, reason: 'dom_only' };
  const amount = parseInt(delta, 10);
  if (!Number.isFinite(amount) || amount === 0) return { ok: false };
  let nextPoints = 0;
  updateState((s) => {
    s.points = Math.max(0, s.points + amount);
    nextPoints = s.points;
    pushHistory(s, {
      type: 'dom_adjust',
      label: reason || 'Dom 포인트 조정',
      delta: amount,
    });
  }, ['points', 'history']);
  return { ok: true, points: nextPoints };
}

export function addQuest(title, points = 15) {
  if (!isDom()) return { ok: false, reason: 'dom_only' };
  const cleanTitle = String(title || '').trim();
  const pts = Math.max(1, Math.min(500, parseInt(points, 10) || 15));
  if (!cleanTitle) return { ok: false };

  let created = null;
  updateState((s) => {
    created = {
      id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      title: cleanTitle,
      points: pts,
      done: false,
      lastDoneAt: null,
    };
    s.quests.push(created);
  }, ['quests']);
  return { ok: true, quest: created };
}

export function deleteQuest(questId) {
  if (!isDom()) return;
  updateState((s) => {
    s.quests = s.quests.filter((q) => q.id !== questId);
  }, ['quests']);
}

export function resetDailyQuests() {
  if (!isDom()) return;
  updateState((s) => {
    s.quests.forEach((q) => {
      q.done = false;
    });
  }, ['quests']);
}

export function addReward(title, cost = 50) {
  if (!isDom()) return { ok: false, reason: 'dom_only' };
  const cleanTitle = String(title || '').trim();
  const pts = Math.max(1, Math.min(2000, parseInt(cost, 10) || 50));
  if (!cleanTitle) return { ok: false };
  let created = null;
  updateState((s) => {
    created = {
      id: `r_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      title: cleanTitle,
      cost: pts,
    };
    s.rewards.push(created);
  }, ['rewards']);
  return { ok: true, reward: created };
}

export function deleteReward(rewardId) {
  if (!isDom()) return;
  updateState((s) => {
    s.rewards = s.rewards.filter((r) => r.id !== rewardId);
  }, ['rewards']);
}

export function redeemReward(rewardId) {
  if (!isSub()) return { ok: false, reason: 'sub_only' };
  let result = { ok: false, reason: 'not_found' };
  updateState((s) => {
    const r = s.rewards.find((item) => item.id === rewardId);
    if (!r) return;
    if (s.points < r.cost) {
      result = { ok: false, reason: 'insufficient_points', points: s.points };
      return;
    }
    s.points -= r.cost;
    pushHistory(s, {
      type: 'reward',
      label: `보상 교환: ${r.title}`,
      delta: -r.cost,
    });
    result = { ok: true, reward: { ...r }, points: s.points };
  }, ['points', 'history']);
  return result;
}

export function pickWeighted(pool, rng = Math.random) {
  const total = pool.reduce((sum, item) => sum + (item.weight || 1), 0);
  let cursor = rng() * total;
  for (const item of pool) {
    cursor -= item.weight || 1;
    if (cursor <= 0) return item;
  }
  return pool[pool.length - 1];
}

export function rollGacha(cost = GACHA_COST, rng = Math.random) {
  if (!isSub()) return { ok: false, reason: 'sub_only' };
  let result = { ok: false, reason: 'insufficient_points' };
  updateState((s) => {
    if (s.points < cost) {
      result = { ok: false, reason: 'insufficient_points', points: s.points };
      return;
    }
    const picked = pickWeighted(s.gachaPool, rng);
    s.points -= cost;
    const bonus = picked.bonusPoints || 0;
    if (bonus > 0) s.points += bonus;

    pushHistory(s, {
      type: 'gacha',
      label: `가챠 결과: ${picked.label}`,
      delta: bonus - cost,
    });
    result = { ok: true, item: { ...picked }, points: s.points };
  }, ['points', 'history']);
  return result;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderQuests(lastGachaMsg = '') {
  const root = document.getElementById('quests-root');
  if (!root) return;
  const state = loadState();
  const isRed = state.moodStatus === 'red';
  const role = getRole();
  const domMode = isDom();
  const subMode = isSub();

  root.innerHTML = `
    ${role !== 'solo' ? `
      <div class="role-banner">
        ${role === 'dom'
          ? 'DOM 관리 모드 · 미션/보상 관리 및 포인트 조정이 가능합니다.'
          : 'SUB 수행 모드 · 퀘스트 체크, 보상 교환, 가챠 실행이 가능합니다.'}
      </div>
    ` : ''}

    <div class="card">
      <div class="row" style="justify-content: space-between; margin-bottom: 10px;">
        <div>
          <h2 class="card-title" style="margin-bottom: 2px;">보유 포인트</h2>
          <span class="muted">${domMode && !subMode ? 'Sub의 현재 보유 포인트입니다' : '데일리 미션 완료로 적립하고 보상을 교환하세요'}</span>
        </div>
        <div class="points-big">${state.points}<span>P</span></div>
      </div>
      ${domMode ? `
        <div class="row" style="margin-top: 8px;">
          <button type="button" class="btn btn-sm btn-primary" data-pts-adj="10">+10P</button>
          <button type="button" class="btn btn-sm btn-danger" data-pts-adj="-10">-10P</button>
          <input id="custom-pts-delta" class="input" type="number" placeholder="직접 입력 (예: 25, -20)" style="flex: 1;" />
          <button type="button" class="btn btn-sm" data-q-action="apply-pts">적용</button>
        </div>
      ` : ''}
      ${isRed ? `<div class="alert-red" style="margin-top: 10px;">현재 신호등 빨강(RED) 상태입니다. 무리한 미션 수행보다 휴식을 우선하세요.</div>` : ''}
    </div>

    <div class="card">
      <div class="row" style="justify-content: space-between; margin-bottom: 10px;">
        <h3 class="card-title" style="margin: 0;">데일리 퀘스트</h3>
        ${domMode ? `<button type="button" class="btn btn-sm" data-q-action="reset-daily">오늘 초기화</button>` : ''}
      </div>
      <ul class="item-list">
        ${state.quests.map((q) => `
          <li class="item-row ${q.done ? 'is-done' : ''}">
            <label class="quest-check">
              <input type="checkbox" data-q-toggle="${q.id}" ${q.done ? 'checked' : ''} ${!subMode ? 'disabled' : ''} />
              <span class="quest-title">${escapeHtml(q.title)}</span>
            </label>
            <div class="row" style="gap: 6px;">
              <span class="badge">+${q.points}P</span>
              ${domMode ? `<button type="button" class="icon-btn" data-q-delete="${q.id}" aria-label="삭제">×</button>` : ''}
            </div>
          </li>
        `).join('') || '<li class="muted">등록된 미션이 없습니다.</li>'}
      </ul>
      ${domMode ? `
        <form id="add-quest-form" class="row" style="margin-top: 12px;">
          <input id="new-quest-title" class="input" type="text" placeholder="새 미션 입력" required />
          <input id="new-quest-pts" class="input" type="number" min="1" max="500" value="20" style="width: 78px;" />
          <button type="submit" class="btn btn-primary">추가</button>
        </form>
      ` : ''}
    </div>

    <div class="card">
      <h3 class="card-title">보상 상점 & 가챠</h3>
      <ul class="item-list" style="margin-bottom: 12px;">
        ${state.rewards.map((r) => `
          <li class="item-row">
            <span>${escapeHtml(r.title)}</span>
            <div class="row" style="gap: 6px;">
              ${subMode ? `
                <button type="button" class="btn btn-sm btn-primary" data-r-redeem="${r.id}" ${state.points < r.cost ? 'disabled' : ''}>
                  ${r.cost}P 교환
                </button>
              ` : `<span class="badge">${r.cost}P</span>`}
              ${domMode ? `<button type="button" class="icon-btn" data-r-delete="${r.id}" aria-label="삭제">×</button>` : ''}
            </div>
          </li>
        `).join('')}
      </ul>
      ${domMode ? `
        <form id="add-reward-form" class="row" style="margin-bottom: 12px;">
          <input id="new-reward-title" class="input" type="text" placeholder="새 보상 추가" required />
          <input id="new-reward-cost" class="input" type="number" min="1" max="2000" value="80" style="width: 78px;" />
          <button type="submit" class="btn">추가</button>
        </form>
      ` : ''}
      ${subMode ? `
        <div class="gacha-box">
          <div class="row" style="justify-content: space-between;">
            <div>
              <strong>랜덤 가챠 룰렛</strong>
              <div class="muted">1회 ${GACHA_COST}P · 보너스 포인트 / 쿠폰 / 잭팟</div>
            </div>
            <button type="button" class="btn btn-primary" data-q-action="gacha" ${state.points < GACHA_COST ? 'disabled' : ''}>
              뽑기 (${GACHA_COST}P)
            </button>
          </div>
          ${lastGachaMsg ? `<div class="gacha-result">${escapeHtml(lastGachaMsg)}</div>` : ''}
        </div>
      ` : ''}
    </div>

    <div class="card">
      <h3 class="card-title">최근 포인트 이력</h3>
      <ul class="log-list">
        ${state.history.slice(0, 8).map((h) => `
          <li class="log-row">
            <span>${escapeHtml(h.label)}</span>
            <span class="log-meta">
              <strong class="${h.delta >= 0 ? 'delta-plus' : 'delta-minus'}">${h.delta >= 0 ? '+' : ''}${h.delta}P</strong>
              <span>${formatTime(h.at)}</span>
            </span>
          </li>
        `).join('') || '<li class="muted">아직 기록이 없습니다.</li>'}
      </ul>
    </div>
  `;
}

export function initQuests() {
  const root = document.getElementById('quests-root');
  if (!root) return;

  root.addEventListener('change', (e) => {
    const toggleId = e.target.dataset?.qToggle;
    if (toggleId) {
      toggleQuest(toggleId);
      renderQuests();
    }
  });

  root.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;

    if (btn.dataset.qDelete) {
      deleteQuest(btn.dataset.qDelete);
      renderQuests();
    } else if (btn.dataset.rDelete) {
      deleteReward(btn.dataset.rDelete);
      renderQuests();
    } else if (btn.dataset.rRedeem) {
      const res = redeemReward(btn.dataset.rRedeem);
      renderQuests(res.ok ? `보상 교환 완료: ${res.reward.title}` : '포인트가 부족합니다.');
    } else if (btn.dataset.ptsAdj) {
      adjustPoints(btn.dataset.ptsAdj, 'Dom 빠른 포인트 조정');
      renderQuests();
    } else if (btn.dataset.qAction === 'apply-pts') {
      const val = document.getElementById('custom-pts-delta')?.value;
      if (adjustPoints(val, 'Dom 수동 포인트 조정').ok) renderQuests();
    } else if (btn.dataset.qAction === 'reset-daily') {
      resetDailyQuests();
      renderQuests();
    } else if (btn.dataset.qAction === 'gacha') {
      const res = rollGacha();
      renderQuests(res.ok ? `🎉 결과: ${res.item.label}` : '포인트가 부족합니다.');
    }
  });

  root.addEventListener('submit', (e) => {
    if (e.target.id === 'add-quest-form') {
      e.preventDefault();
      const titleEl = document.getElementById('new-quest-title');
      const ptsEl = document.getElementById('new-quest-pts');
      if (titleEl && addQuest(titleEl.value, ptsEl?.value).ok) {
        renderQuests();
      }
    } else if (e.target.id === 'add-reward-form') {
      e.preventDefault();
      const titleEl = document.getElementById('new-reward-title');
      const costEl = document.getElementById('new-reward-cost');
      if (titleEl && addReward(titleEl.value, costEl?.value).ok) {
        renderQuests();
      }
    }
  });

  window.addEventListener('protocol:unlocked', () => renderQuests());
  window.addEventListener('protocol:mood-changed', () => renderQuests());
  window.addEventListener('protocol:state-synced', () => renderQuests());
  renderQuests();
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initQuests);
  } else {
    initQuests();
  }
}
