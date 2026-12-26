const $ = (sel, el = document) => el.querySelector(sel);
const api = async (url, opts) => {
  const res = await fetch(url, opts && { headers: { 'Content-Type': 'application/json' }, ...opts });
  if (!res.ok) {
    let message = `요청 실패 (${res.status})`;
    try {
      const body = await res.json();
      if (body && body.error) message = body.error;
    } catch {
      // response had no JSON body; keep default message
    }
    throw new Error(message);
  }
  return res.json();
};

// 방금 투표한 내 선택 행을 잠깐 초록 펄스로 강조 (투표 직후 "샤샥" 피드백)
function flashMyPicks() {
  requestAnimationFrame(() => {
    document.querySelectorAll('#vote .rest-block.mypick').forEach(b => {
      b.classList.remove('flash');
      void b.offsetWidth;
      b.classList.add('flash');
    });
  });
}
// escape user-supplied text before putting it in innerHTML (tags, comments, names)
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));
// 지도 링크는 http(s)만 허용 (javascript: 등 차단)
const mapHref = (url) => (/^https?:\/\//i.test(url || '') ? esc(url) : '');
// render a normalized tag string ("가성비 웨이팅") as "#" chips
const tagChips = (tags) => (tags ? tags.split(/\s+/).filter(Boolean)
  .map((t) => `<span class="tag">#${esc(t)}</span>`).join(' ') : '');
// simple blue "#tag" text (no chip), used on the vote screens
const tagsInline = (tags) => (tags
  ? `<span class="cand-tags-inline">${tags.split(/\s+/).filter(Boolean).map((t) => '#' + esc(t)).join(' ')}</span>`
  : '');
// flat SVG star (color via currentColor)
const STAR = '<svg class="st" viewBox="0 0 24 24"><path d="M12 2l2.9 6.3 6.9.6-5.2 4.6 1.6 6.8L12 17.3 5.8 20.9l1.6-6.8L2.2 8.9l6.9-.6z"/></svg>';
const starRow = (n) => `<span class="dstars">${STAR.repeat(Math.max(0, Math.round(Number(n) || 0)))}</span>`;
// flat line icons (stroke via currentColor)
const IC = {
  pencil: '<svg class="ic" viewBox="0 0 24 24"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
  trash: '<svg class="ic" viewBox="0 0 24 24"><path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M6 6l1 14a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-14"/></svg>',
  eyeOff: '<svg class="ic" viewBox="0 0 24 24"><path d="M17.9 17.9A10.1 10.1 0 0 1 12 20C5 20 2 12 2 12a18.5 18.5 0 0 1 5.1-6M9.9 4.2A9.1 9.1 0 0 1 12 4c7 0 10 8 10 8a18.6 18.6 0 0 1-2.2 3.2"/><path d="M1 1l22 22"/></svg>',
  pin: '<svg class="ic" viewBox="0 0 24 24"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0Z"/><circle cx="12" cy="10" r="3"/></svg>',
  x: '<svg class="ic" viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg>',
  send: '<svg class="ic" viewBox="0 0 24 24"><path d="M22 2 11 13"/><path d="M22 2 15 22 11 13 2 9z"/></svg>',
};
let members = [];
let nameById = {};
let emojiById = {};
// 전역 신원: 처음 1회 이름을 고르면 브라우저에 기억하고, 투표·평가·수정에 사용
let myId = Number(localStorage.getItem('lunchMe')) || null;

// 프로필로 고를 수 있는 이모지 팔레트 (기존 + 다양한 동물, 벌레·곤충 제외, 중복 없음)
const EMOJI_CHOICES = [
  '🐣', '🐰', '🦊', '🐻', '🐼', '🐨', '🐯', '🦁', '🐸', '🐵',
  '🐧', '🐢', '🦄', '🐳', '🐱', '🐶', '🥳', '😺', '👾', '👽',
  '🎉', '🎂', '💕', '🌟', '🍀', '🌈', '⛱️', '🍕', '🍔', '☕',
  '🔥', '💛', '🌸', '🐭', '🐹', '🐦', '🐤', '🦆', '🦉', '🐺',
  '🦀', '🐠', '🐬', '🦈', '🐆', '🐘', '🐪', '🦒', '🦘', '🦔',
  '🦥', '🦦', '🦝', '🐿️',
];
const emojiOf = (id) => emojiById[id] || '👤';
// 원형 아바타 (이모지 문자열로 직접 렌더)
const avatarHtml = (emoji) => `<span class="avatar">${esc(emoji || '👤')}</span>`;

document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => {
  document.querySelectorAll('.tab').forEach(x => x.classList.remove('active'));
  document.querySelectorAll('.panel').forEach(x => x.classList.remove('active'));
  t.classList.add('active');
  $('#' + t.dataset.tab).classList.add('active');
  render(t.dataset.tab);
}));

// 상단 신원 칩 갱신 + 클릭 시 이름/이모지 변경
function renderWhoami() {
  const chip = $('#whoami');
  if (!chip) return;
  chip.innerHTML = myId
    ? `<span class="chip-emoji">${esc(emojiOf(myId))}</span> ${esc(nameById[myId] || '이름')}`
    : '👤 이름 선택';
  chip.onclick = () => pickIdentity();
}

// 이름/이모지 선택 오버레이. required=true면 이름을 고를 때까지 닫을 수 없음(첫 진입).
function pickIdentity(required = false) {
  return new Promise((resolve) => {
    const ov = document.createElement('div');
    ov.className = 'id-overlay';
    document.body.appendChild(ov);
    let manage = false;
    const close = () => { ov.remove(); resolve(myId); };
    function draw() {
      ov.innerHTML = `<div class="id-modal">
        <div class="id-head">
          <h3>어서오세요.</h3>
          <button class="link-btn id-manage-toggle">${manage ? '← 뒤로' : '관리'}</button>
        </div>
        <p class="muted">${manage ? '이름을 수정(✏️)하거나 삭제(🗑️)할 수 있어요.' : '이름을 한 번 고르면 다음부턴 자동으로 기억해요.<br>(상단에서 언제든 변경)'}</p>
        ${manage
          ? `<div class="id-manage-list">${members.map(m => `<div class="id-mrow">
              <span class="id-pick-emoji">${esc(emojiOf(m.id))}</span>
              <span class="id-mrow-name">${esc(m.name)}</span>
              <button class="ghost id-rename" data-id="${m.id}">✏️</button>
              <button class="ghost id-del" data-id="${m.id}">🗑️</button>
            </div>`).join('')}</div>`
          : `<div class="id-grid">${members.map(m => `<button class="id-pick ${m.id === myId ? 'sel' : ''}" data-id="${m.id}">
              <span class="id-pick-emoji">${esc(emojiOf(m.id))}</span><span>${esc(m.name)}</span>
            </button>`).join('')}
              <button class="id-pick id-add"><span class="id-pick-emoji">＋</span><span>이름 추가</span></button>
            </div>`}
        ${(!manage && myId) ? `<div class="id-emoji">
          <div class="muted" style="margin-top:14px">내 프로필 이모지</div>
          <div class="emoji-grid">${EMOJI_CHOICES.map(e => `<button class="emoji-pick ${e === emojiOf(myId) ? 'sel' : ''}" data-emoji="${e}">${e}</button>`).join('')}</div>
        </div>` : ''}
        ${(required && !myId) ? '' : '<button class="ghost id-close" style="margin-top:12px;width:100%">완료</button>'}
      </div>`;
      ov.querySelector('.id-manage-toggle').onclick = () => { manage = !manage; draw(); };
      ov.querySelectorAll('.id-pick[data-id]').forEach(b => b.onclick = () => {
        myId = Number(b.dataset.id);
        localStorage.setItem('lunchMe', String(myId));
        renderWhoami();
        draw();
      });
      const add = ov.querySelector('.id-add');
      if (add) add.onclick = async () => {
        const name = (prompt('추가할 이름을 입력하세요') || '').trim();
        if (!name) return;
        try {
          const m = await api('/api/members', { method: 'POST', body: JSON.stringify({ name }) });
          members.push(m);
          nameById[m.id] = m.name;
          emojiById[m.id] = m.emoji;
        } catch (e) { return alert(e.message); }
        draw();
      };
      ov.querySelectorAll('.id-rename').forEach(b => b.onclick = async () => {
        const id = Number(b.dataset.id);
        const cur = nameById[id] || '';
        const name = (prompt('이름 수정', cur) || '').trim();
        if (!name || name === cur) return;
        try {
          const m = await api('/api/members/' + id, { method: 'PATCH', body: JSON.stringify({ name }) });
          nameById[m.id] = m.name;
          const mm = members.find(x => x.id === m.id); if (mm) mm.name = m.name;
        } catch (e) { return alert(e.message); }
        renderWhoami();
        draw();
      });
      ov.querySelectorAll('.id-del').forEach(b => b.onclick = async () => {
        const id = Number(b.dataset.id);
        if (!confirm(`'${nameById[id]}' 님을 명단에서 삭제할까요?\n이 사람의 투표·평가 기록도 함께 삭제되며 되돌릴 수 없어요.`)) return;
        try {
          await api('/api/members/' + id, { method: 'DELETE' });
        } catch (e) { return alert(e.message); }
        members = members.filter(x => x.id !== id);
        delete nameById[id];
        delete emojiById[id];
        if (myId === id) { myId = null; localStorage.removeItem('lunchMe'); renderWhoami(); }
        draw();
      });
      ov.querySelectorAll('.emoji-pick').forEach(b => b.onclick = async () => {
        try {
          const updated = await api('/api/members/' + myId, { method: 'PATCH', body: JSON.stringify({ emoji: b.dataset.emoji }) });
          emojiById[updated.id] = updated.emoji;
        } catch (e) { return alert(e.message); }
        renderWhoami();
        draw();
      });
      const c = ov.querySelector('.id-close');
      if (c) c.onclick = close;
    }
    draw();
  });
}

// 신원이 없으면 선택을 강제하고, 확보된 id를 반환
async function ensureIdentity() {
  if (!myId) await pickIdentity(true);
  return myId;
}

async function init() {
  try {
    members = await api('/api/members');
  } catch (e) { // 운영 시간 외(503) 포함: 안내만 보여준다
    $('nav').remove();
    $('#whoami').remove();
    $('main').innerHTML = `<div class="card muted">${esc(e.message)}</div>`;
    return;
  }
  nameById = Object.fromEntries(members.map(m => [m.id, m.name]));
  emojiById = Object.fromEntries(members.map(m => [m.id, m.emoji]));
  if (myId && !nameById[myId]) { myId = null; localStorage.removeItem('lunchMe'); } // 삭제된 멤버 방어
  renderWhoami();
  if (!myId) await pickIdentity(true);
  render('vote'); // renderVote fetches with my member_id so myVotes is populated
}

function render(tab, preloaded) {
  if (tab === 'vote') renderVote(preloaded);
  if (tab === 'restaurants') renderRestaurants();
  if (tab === 'history') renderHistory();
}

async function renderVote(preloaded) {
  const el = $('#vote');
  // preloaded is passed only by callers that already fetched with my member_id
  // (e.g. the vote POST response); otherwise fetch fresh so myVotes reflects me.
  const cur = preloaded || await api('/api/rounds/current' + (myId ? ('?member_id=' + myId) : ''));
  if (!cur.round) {
    // 열린/마감 라운드 없음 → 저장된 식당에서 후보를 골라 새 투표 시작
    const rests = await api('/api/restaurants');
    el.innerHTML = `<div class="card">
      <p><b>새 투표 시작</b> — 후보 식당을 고르세요</p>
      <div id="candPick">${rests.map(r => {
        const hasReviews = r.comments && r.comments.length;
        const stars = r.avg_rating != null
          ? (hasReviews
            ? `<button type="button" class="badge cand-stars" data-rev="${r.id}" title="리뷰 보기">${STAR} ${r.avg_rating} (${r.rating_count}) <span class="cand-arrow">▾</span></button>`
            : `<span class="badge">${STAR} ${r.avg_rating} (${r.rating_count})</span>`)
          : '';
        const tags = tagsInline(r.tags);
        return `
        <div class="cand-item">
          <div class="cand-row">
            <label class="check cand-namecell">
              <input type="checkbox" name="cand" value="${r.id}"/>
              <span>${esc(r.name)} <span class="muted">${esc(r.category || '')}</span></span>
            </label>
            ${stars}
            ${tags}
          </div>
          ${hasReviews ? `<div class="cand-reviews" data-reviews="${r.id}" hidden>${r.comments.map(c => `
              <div class="cmt"><span class="cmt-head">${avatarHtml(c.emoji)}<b>${esc(c.name)}</b><span class="cmt-stars">${STAR.repeat(c.rating)}</span></span><span class="cmt-text">${esc(c.comment)}</span></div>`).join('')}</div>` : ''}
        </div>`;
      }).join('')}</div>
      <button class="primary" id="startBtn" style="margin-top:8px">이 식당들로 투표 시작</button>
    </div>`;
    el.querySelectorAll('.cand-stars').forEach(b => b.onclick = () => {
      const box = el.querySelector(`[data-reviews="${b.dataset.rev}"]`);
      const show = box.hidden;
      box.hidden = !show;
      b.classList.toggle('open', show);
      b.querySelector('.cand-arrow').textContent = show ? '▴' : '▾';
    });
    $('#startBtn').onclick = async () => {
      const restaurant_ids = [...document.querySelectorAll('input[name=cand]:checked')].map(c => Number(c.value));
      if (!restaurant_ids.length) return alert('후보를 하나 이상 선택하세요');
      try {
        await api('/api/rounds', { method: 'POST', body: JSON.stringify({ restaurant_ids }) });
        renderVote();
      } catch (e) {
        alert(e.message);
      }
    };
    return;
  }
  const { round, tally, winner, attendance, restaurants, myVotes = [], myAbsent = false } = cur;
  const mySet = new Set(myVotes);
  const max = Math.max(1, ...Object.values(tally || {}));
  const closed = round.status === 'closed';
  const rows = restaurants.map(r => {
    const c = tally[r.id] || 0;
    const isWin = winner === r.id;
    const picked = mySet.has(r.id);
    const hasReviews = r.comments && r.comments.length;
    const stars = r.avg_rating != null
      ? (hasReviews
        ? `<button type="button" class="badge cand-stars" data-rev="${r.id}" title="리뷰 보기">${STAR} ${r.avg_rating} <span class="cand-arrow">▾</span></button>`
        : `<span class="badge">${STAR} ${r.avg_rating}</span>`)
      : '';
    return `<div class="rest-block${picked ? ' mypick' : ''}">
      <div class="rest-row ${isWin ? 'winner' : ''}">
        <label class="check" style="flex:1">
          <input type="checkbox" name="pick" value="${r.id}" ${picked ? 'checked' : ''} ${closed ? 'disabled' : ''}/>
          <span class="rest-name">${esc(r.name)} <span class="muted">${esc(r.category || '')}</span>${stars ? ' ' + stars : ''} ${tagsInline(r.tags)}</span>
        </label>
        <div class="votes">
          <span class="count">${c}표${isWin ? '(1위)' : ''}</span>
          <div class="bar-track"><div class="bar" style="width:${(c / max) * 100}%"></div></div>
        </div>
        ${mapHref(r.map_url) ? `<a class="btn-icon map" href="${mapHref(r.map_url)}" target="_blank" title="지도">${IC.pin}</a>` : ''}
      </div>
      ${hasReviews ? `<div class="cand-reviews" data-reviews="${r.id}" hidden>${r.comments.map(cm => `
        <div class="cmt"><span class="cmt-head">${avatarHtml(cm.emoji)}<b>${esc(cm.name)}</b><span class="cmt-stars">${STAR.repeat(cm.rating)}</span></span><span class="cmt-text">${esc(cm.comment)}</span></div>`).join('')}</div>` : ''}
    </div>`;
  }).join('');
  const absentNames = attendance.absent.map(id => esc(nameById[id])).join(', ') || '없음';
  const winnerRest = restaurants.find(r => r.id === winner);
  const winnerCard = (closed && winnerRest) ? `
    <div class="card winner-card">
      <div class="trophy">🏆 오늘의 1위</div>
      <div class="winner-name">${esc(winnerRest.name)} <span class="muted">${esc(winnerRest.category || '')}</span></div>
      <div class="muted">${tally[winnerRest.id] || 0}표${mapHref(winnerRest.map_url) ? ` · <a href="${mapHref(winnerRest.map_url)}" target="_blank">📍 지도</a>` : ''}</div>
    </div>` : '';
  el.innerHTML = `
    ${winnerCard}
    <div class="card">
      <div class="vote-head">
        <b>${closed ? '마감됨 — 결과' : '투표 진행 중'}</b>
        ${closed ? '' : `<button class="ghost add-open-btn" id="addCand">＋ 식당 추가</button>`}
      </div>
      <div>${rows}</div>
      ${closed ? '' : `<button class="primary${myVotes.length ? ' voted' : ''}" id="submit" style="margin-top:8px">${myVotes.length ? '✓ 투표 완료 (수정하려면 다시 제출)' : '투표 제출'}</button>
      <button class="ghost${myAbsent ? ' voted' : ''}" id="absent" style="width:100%;margin-top:8px">${myAbsent ? '✓ 이번엔 불참' : '이번엔 불참'}</button>`}
      <p class="muted">참석 ${attendance.attendingCount}명 · 불참 ${attendance.absent.length}명 · 미투표 ${attendance.notVotedCount}명</p>
      <p class="muted">불참: ${absentNames}</p>
      ${closed
        ? `<button class="ghost reset-btn" id="resetBtn" style="width:100%;margin-top:10px">🔄 리셋 (새 투표)</button>`
        : `<button class="ghost close-now" id="forceClose" style="width:100%;margin-top:6px">🔒 지금 투표 마감</button>`}
    </div>`;
  el.querySelectorAll('.cand-stars').forEach(b => b.onclick = (e) => {
    e.preventDefault();
    e.stopPropagation();
    const box = el.querySelector(`[data-reviews="${b.dataset.rev}"]`);
    const show = box.hidden;
    box.hidden = !show;
    b.classList.toggle('open', show);
    b.querySelector('.cand-arrow').textContent = show ? '▴' : '▾';
  });
  if (closed) {
    $('#resetBtn').onclick = async () => {
      if (!confirm('이 투표를 리셋할까요? 결과는 히스토리에 남고, 투표 화면은 새 투표 시작으로 돌아갑니다.')) return;
      try {
        await api(`/api/rounds/${round.id}/archive`, { method: 'POST' });
        renderVote();
      } catch (e) {
        alert(e.message);
      }
    };
    return;
  }
  $('#submit').onclick = async () => {
    const member_id = await ensureIdentity();
    if (!member_id) return;
    const restaurant_ids = [...document.querySelectorAll('input[name=pick]:checked')].map(c => Number(c.value));
    try {
      const payload = await api(`/api/rounds/${round.id}/vote`, { method: 'POST', body: JSON.stringify({ member_id, restaurant_ids }) });
      renderVote(payload);
      flashMyPicks();
    } catch (e) {
      alert(e.message);
    }
  };
  $('#absent').onclick = async () => {
    const member_id = await ensureIdentity();
    if (!member_id) return;
    try {
      const payload = await api(`/api/rounds/${round.id}/vote`, { method: 'POST', body: JSON.stringify({ member_id, attending: false }) });
      renderVote(payload);
    } catch (e) {
      alert(e.message);
    }
  };
  $('#forceClose').onclick = async () => {
    if (!confirm('지금 투표를 마감할까요? 현재 득표로 1위가 확정되며 되돌릴 수 없습니다.')) return;
    try {
      await api(`/api/rounds/${round.id}/close`, { method: 'POST' });
      renderVote();
    } catch (e) {
      alert(e.message);
    }
  };
  // 투표 중 후보 식당 추가: 팝업으로 기존 목록/정보를 보고 추가
  $('#addCand').onclick = () => openAddCandidate(round, new Set(restaurants.map(r => r.id)));
}

// 투표 중 "식당 추가" 팝업: 기존 식당 목록(정보 포함) + 새 이름 추가
function openAddCandidate(round, candIds) {
  const ov = document.createElement('div');
  ov.className = 'id-overlay';
  document.body.appendChild(ov);
  let changed = false, lastPayload = null;
  const close = () => { ov.remove(); if (changed) renderVote(lastPayload); };
  ov.onclick = (e) => { if (e.target === ov) close(); };
  const addOne = async (rid) => {
    try {
      lastPayload = await api(`/api/rounds/${round.id}/candidates`, { method: 'POST', body: JSON.stringify({ restaurant_id: rid }) });
      candIds.add(rid);
      changed = true;
      draw();
    } catch (e) { alert(e.message); }
  };
  const removeOne = async (rid) => {
    try {
      lastPayload = await api(`/api/rounds/${round.id}/candidates/${rid}`, { method: 'DELETE' });
      candIds.delete(rid);
      changed = true;
      draw();
    } catch (e) { alert(e.message); }
  };
  async function draw() {
    const list = await api('/api/restaurants');
    ov.innerHTML = `<div class="id-modal add-modal">
      <div class="id-head"><h3>식당 추가</h3><button class="link-btn add-close">닫기</button></div>
      <div class="add-list">${list.map(r => `
        <div class="add-row">
          <div class="add-info">
            <div class="add-name">${esc(r.name)} <span class="muted">${esc(r.category || '')}</span>${r.avg_rating != null ? ` <span class="badge">${STAR} ${r.avg_rating} (${r.rating_count})</span>` : ''}</div>
            ${r.tags ? `<div class="add-tags">${tagsInline(r.tags)}</div>` : ''}
          </div>
          ${candIds.has(r.id)
            ? `<button class="ghost add-remove" data-id="${r.id}">− 빼기</button>`
            : `<button class="add-pick" data-id="${r.id}">＋ 추가</button>`}
        </div>`).join('')}</div>
      <div class="add-cand-new">
        <input id="newCandName" placeholder="새 식당 이름"/>
        <button class="ghost" id="newCandAdd">새로 추가</button>
      </div>
    </div>`;
    ov.querySelector('.add-close').onclick = close;
    ov.querySelectorAll('.add-pick').forEach(b => b.onclick = () => addOne(Number(b.dataset.id)));
    ov.querySelectorAll('.add-remove').forEach(b => b.onclick = () => removeOne(Number(b.dataset.id)));
    ov.querySelector('#newCandAdd').onclick = async () => {
      const name = ov.querySelector('#newCandName').value.trim();
      if (!name) return alert('이름을 입력하세요');
      try {
        const r = await api('/api/restaurants', { method: 'POST', body: JSON.stringify({ name }) });
        await addOne(r.id);
      } catch (e) { alert(e.message); }
    };
  }
  draw();
}

async function renderRestaurants() {
  const el = $('#restaurants');
  const list = await api('/api/restaurants');
  el.innerHTML = `
    <div class="card">
      <h3>식당 추가</h3>
      <input id="rname" placeholder="식당 이름" />
      <input id="rcat" placeholder="카테고리 (예: 한식)" style="margin-top:8px"/>
      <input id="rmap" placeholder="지도 링크 (선택)" style="margin-top:8px"/>
      <input id="rtags" placeholder="태그 (공백/쉼표로, 예: 가성비 웨이팅 혼밥)" style="margin-top:8px"/>
      <button class="primary" id="addRest" style="margin-top:8px">추가</button>
    </div>
    ${list.map(r => `<div class="card">
      <div class="rest-row">
        <span style="flex:1">${esc(r.name)} <span class="muted">${esc(r.category || '')}</span></span>
        <div class="rest-acts">
          ${mapHref(r.map_url) ? `<a class="btn-icon map" href="${mapHref(r.map_url)}" target="_blank" title="지도">${IC.pin}</a>` : ''}
          <button class="btn-icon edit" data-edit="${r.id}" title="수정">${IC.pencil} 수정</button>
        </div>
      </div>
      ${r.tags ? `<div class="tags">${tagChips(r.tags)}</div>` : ''}
      <div class="rest-edit" data-rest-edit="${r.id}" hidden style="margin-top:8px">
        <input data-edit-name="${r.id}" value="${esc(r.name)}" placeholder="식당 이름"/>
        <input data-edit-cat="${r.id}" value="${esc(r.category || '')}" placeholder="카테고리 (예: 한식)" style="margin-top:8px"/>
        <input data-edit-map="${r.id}" value="${esc(r.map_url || '')}" placeholder="지도 링크 (선택)" style="margin-top:8px"/>
        <input data-edit-input="${r.id}" value="${esc(r.tags || '')}" placeholder="태그 (공백/쉼표)" style="margin-top:8px"/>
        <div class="rest-edit-btns">
          <button class="primary" data-save-edit="${r.id}">저장</button>
          <button class="btn-icon g" data-hide="${r.id}" title="숨김">${IC.eyeOff} 숨김</button>
          <button class="btn-icon g" data-cancel-edit="${r.id}">취소</button>
        </div>
      </div>
    </div>`).join('')}`;
  $('#addRest').onclick = async () => {
    const name = $('#rname').value.trim();
    if (!name) return alert('이름을 입력하세요');
    try {
      await api('/api/restaurants', { method: 'POST', body: JSON.stringify({ name, category: $('#rcat').value.trim(), map_url: $('#rmap').value.trim(), tags: $('#rtags').value.trim() }) });
      renderRestaurants();
    } catch (e) {
      alert(e.message);
    }
  };
  el.querySelectorAll('[data-hide]').forEach(b => b.onclick = async () => {
    try {
      await api('/api/restaurants/' + b.dataset.hide, { method: 'PATCH', body: JSON.stringify({ active: false }) });
      renderRestaurants();
    } catch (e) {
      alert(e.message);
    }
  });
  el.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => {
    const box = el.querySelector(`[data-rest-edit="${b.dataset.edit}"]`);
    box.hidden = !box.hidden;
  });
  el.querySelectorAll('[data-cancel-edit]').forEach(b => b.onclick = () => {
    el.querySelector(`[data-rest-edit="${b.dataset.cancelEdit}"]`).hidden = true;
  });
  el.querySelectorAll('[data-save-edit]').forEach(b => b.onclick = async () => {
    const id = b.dataset.saveEdit;
    const name = el.querySelector(`[data-edit-name="${id}"]`).value.trim();
    if (!name) return alert('이름을 입력하세요');
    const category = el.querySelector(`[data-edit-cat="${id}"]`).value.trim();
    const map_url = el.querySelector(`[data-edit-map="${id}"]`).value.trim();
    const tags = el.querySelector(`[data-edit-input="${id}"]`).value;
    try {
      await api('/api/restaurants/' + id, { method: 'PATCH', body: JSON.stringify({ name, category, map_url, tags }) });
      renderRestaurants();
    } catch (e) {
      alert(e.message);
    }
  });
}

async function renderHistory() {
  const el = $('#history');
  const rounds = await api('/api/rounds');
  el.innerHTML = (rounds.length ? rounds.map(r => `
    <div class="card">
      <div class="hist-head">
        <div class="rec-date"><span class="d">${(r.closed_at || '').slice(0, 10)}</span><br><b>${esc(r.winner ? r.winner.name : '결과 없음')}</b>
          ${r.avg_rating != null ? `<span class="ravg">${STAR} ${r.avg_rating}</span>` : '<span class="muted">평가 없음</span>'}</div>
        <div class="hist-actions">
          <button class="btn-icon danger hist-del" data-del="${r.id}" title="삭제">${IC.trash} 삭제</button>
        </div>
      </div>
      ${(r.comments && r.comments.length) ? `<div class="comments">${r.comments.map(c => {
        const key = `${r.id}-${c.member_id}`;
        const mine = c.member_id === myId; // 본인 댓글만 수정/삭제 노출
        return `<div class="cmt">
          <span class="cmt-body"><span class="cmt-head">${avatarHtml(c.emoji)}<b>${esc(c.name)}</b><span class="cmt-stars">${STAR.repeat(c.rating)}</span></span><span class="cmt-text">${esc(c.comment)}</span></span>
          ${mine ? `<button class="cmt-ic" data-edit-cmt="${key}" title="수정">${IC.pencil}</button>
          <button class="cmt-ic" data-del-cmt="${r.id}-${c.member_id}" data-round="${r.id}" data-member="${c.member_id}" title="삭제">${IC.x}</button>
          <div class="cmt-edit" data-cmt-edit="${key}" hidden style="margin-top:6px">
            <span class="stars" data-picked="${c.rating}">${[1,2,3,4,5].map(n => `<span class="cstar${n <= c.rating ? ' on' : ''}" data-star="${n}">${STAR}</span>`).join('')}</span>
            <input data-cmt-input="${key}" value="${esc(c.comment)}" placeholder="한줄평" style="margin-top:6px"/>
            <button class="ghost" data-save-cmt="${key}" data-round="${r.id}" data-member="${c.member_id}" style="margin-top:6px">저장</button>
            <button class="ghost" data-cancel-cmt="${key}">취소</button>
          </div>` : ''}
        </div>`;
      }).join('')}</div>` : ''}
      <div class="rate-box" data-rate="${r.id}">
        <div class="rate-head">
          <span class="rate-label">평가하기</span>
          <span class="stars" data-round="${r.id}">${[1,2,3,4,5].map(n => `<span class="cstar" data-star="${n}">${STAR}</span>`).join('')}</span>
        </div>
        <div class="rate-input-row">
          <input data-comment="${r.id}" placeholder="한줄평 남기기" />
          <button class="rate-submit" data-submit-rate="${r.id}" title="남기기" aria-label="남기기">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 2 11 13"/><path d="M22 2 15 22 11 13 2 9z"/></svg>
          </button>
        </div>
      </div>
    </div>`).join('') : `<div class="card muted">아직 마감된 투표가 없어요.</div>`);

  el.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
    if (!confirm('이 기록을 삭제할까요? 목록에서 사라집니다.')) return;
    try {
      await api(`/api/rounds/${b.dataset.del}/hide`, { method: 'POST' });
      renderHistory();
    } catch (e) {
      alert(e.message);
    }
  });
  el.querySelectorAll('[data-del-cmt]').forEach(b => b.onclick = async () => {
    if (!confirm('이 한줄평을 삭제할까요?')) return;
    try {
      await api(`/api/rounds/${b.dataset.round}/ratings/${b.dataset.member}`, { method: 'DELETE' });
      renderHistory();
    } catch (e) {
      alert(e.message);
    }
  });
  el.querySelectorAll('.stars').forEach(s => {
    let picked = 0;
    s.querySelectorAll('[data-star]').forEach(star => star.onclick = () => {
      picked = Number(star.dataset.star);
      s.dataset.picked = picked;
      s.querySelectorAll('[data-star]').forEach(x => x.classList.toggle('on', Number(x.dataset.star) <= picked));
    });
  });
  el.querySelectorAll('[data-submit-rate]').forEach(b => b.onclick = async () => {
    const rid = b.dataset.submitRate;
    const stars = el.querySelector(`.stars[data-round="${rid}"]`);
    const rating = Number(stars.dataset.picked || 0);
    const member_id = await ensureIdentity();
    if (!member_id) return;
    const comment = el.querySelector(`[data-comment="${rid}"]`).value;
    if (rating < 1) return alert('별점을 선택하세요');
    try {
      await api(`/api/rounds/${rid}/ratings`, { method: 'POST', body: JSON.stringify({ member_id, rating, comment }) });
    } catch (e) {
      return alert(e.message);
    }
    renderHistory();
  });
  // 기존 한줄평 인라인 수정: 재제출이 (라운드,멤버) 평가를 덮어씀
  el.querySelectorAll('[data-edit-cmt]').forEach(b => b.onclick = () => {
    const box = el.querySelector(`[data-cmt-edit="${b.dataset.editCmt}"]`);
    box.hidden = !box.hidden;
  });
  el.querySelectorAll('[data-cancel-cmt]').forEach(b => b.onclick = () => {
    el.querySelector(`[data-cmt-edit="${b.dataset.cancelCmt}"]`).hidden = true;
  });
  el.querySelectorAll('[data-save-cmt]').forEach(b => b.onclick = async () => {
    const key = b.dataset.saveCmt;
    const roundId = b.dataset.round;
    const member_id = Number(b.dataset.member);
    const editor = el.querySelector(`[data-cmt-edit="${key}"]`);
    const rating = Number(editor.querySelector('.stars').dataset.picked || 0);
    const comment = editor.querySelector(`[data-cmt-input="${key}"]`).value;
    if (rating < 1) return alert('별점을 선택하세요');
    try {
      await api(`/api/rounds/${roundId}/ratings`, { method: 'POST', body: JSON.stringify({ member_id, rating, comment }) });
      renderHistory();
    } catch (e) {
      alert(e.message);
    }
  });
}

init();
