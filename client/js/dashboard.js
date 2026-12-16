(async function () {
  // 未登入點邀請連結：先記住邀請碼（只存在這個分頁），登入回來後再繼續申請流程
  try { const q = new URLSearchParams(location.search).get('invite'); if (/^[0-9a-f]{48}$/.test(q || '')) sessionStorage.setItem('dp_pending_invite', q); } catch (e) { /* ignore */ }
  const { status, data } = await apiFetch('/api/users/me');
  if (status === 401) return location.replace('/login.html');
  if (!data || !data.ok) {
    document.getElementById('page-error').classList.remove('d-none');
    return;
  }

  // 名稱、頭像與登出都在右上角的頭像選單（client/js/shell.js）；這裡只先填入名稱，避免畫面閃一下
  document.querySelectorAll('[data-user-name]').forEach((el) => (el.textContent = data.user.name));

  document.getElementById('dashboard-content').classList.remove('d-none');

  // ---- 旅行列表 ----
  function fill(containerId, trips, emptyText, opts) {
    const box = document.getElementById(containerId);
    box.replaceChildren();
    if (!trips.length) {
      box.appendChild(h('div', { class: 'col-12' }, [h('div', { class: 'dp-empty', text: emptyText })]));
      return;
    }
    // 已經結束的旅行（回憶）和還沒結束的分開：結束的收進下方摺疊區
    const today = DPJournal.localToday();
    const isPast = (t) => DPJournal.phase(t.startDate, t.endDate, today).phase === 'after';
    const upcoming = trips.filter((t) => !isPast(t));
    const past = trips.filter(isPast);
    const old = document.getElementById(`${containerId}-past`);
    if (old) old.remove();
    if (upcoming.length) upcoming.forEach((t) => box.appendChild(renderTripCard(t, opts)));
    else box.appendChild(h('div', { class: 'col-12' }, [h('div', { class: 'dp-empty', text: '目前沒有進行中或即將出發的旅行。' })]));
    if (past.length) {
      const det = h('details', { class: 'trip-past mb-4', attrs: { id: `${containerId}-past` } });
      det.appendChild(h('summary', { text: `已結束的旅行（${past.length}）` }));
      const row = h('div', { class: 'row g-3 mt-1' });
      past.forEach((t) => row.appendChild(renderTripCard(t, opts)));
      det.appendChild(row);
      box.after(det);
    }
  }

  async function archive(trip) {
    const yes = await confirmDialog({
      title: `封存「${trip.title}」？`,
      body: [
        '封存後，所有成員會立刻無法在網站查看這個旅行。',
        '成員在 Google Sheets 的編輯權限會被移除，試算表會移到你的 Google Drive 垃圾桶。',
        '之後可以在「已封存的旅行」還原，不會遺失資料。',
      ],
      confirmText: '封存',
    });
    if (!yes) return;
    const res = await apiFetch(`/api/trips/${encodeURIComponent(trip.id)}/archive`, { method: 'POST' });
    if (res.status === 401) return location.replace('/login.html');
    if (!res.ok) return errorDialog('封存失敗', '請稍後再試。旅行沒有被封存。');
    const w = warningsText(res.data.warnings);
    if (w) await noticeDialog({ title: '已封存，但有地方需要你處理', body: w });
    loadTrips();
  }

  async function restore(trip) {
    const yes = await confirmDialog({
      title: `還原「${trip.title}」？`,
      body: ['旅行會回到「我建立的旅行計畫」，成員可以再次查看。', '試算表會移出垃圾桶，編輯者的編輯權限也會補發。'],
      confirmText: '還原',
    });
    if (!yes) return;
    const res = await apiFetch(`/api/trips/${encodeURIComponent(trip.id)}/restore`, { method: 'POST' });
    if (res.status === 401) return location.replace('/login.html');
    if (!res.ok) return errorDialog('還原失敗', '請稍後再試。旅行仍在已封存清單中。');
    const w = warningsText(res.data.warnings);
    if (w) await noticeDialog({ title: '旅行已還原，但有地方需要你處理', body: w });
    loadTrips();
  }

  async function purge(trip) {
    const yes = await confirmDialog({
      title: `永久刪除「${trip.title}」？`,
      body: [
        '這會從網站永久刪除這個旅行，以及所有成員與加入申請的紀錄，無法復原。',
        'Google 試算表本身不會被網站刪除，仍在你的 Google Drive 垃圾桶，30 天後由 Google 清除。',
      ],
      confirmText: '永久刪除',
      danger: true,
      requireText: trip.title,
    });
    if (!yes) return;
    const res = await apiFetch(`/api/trips/${encodeURIComponent(trip.id)}`, { method: 'DELETE', body: JSON.stringify({ confirmTitle: trip.title }) });
    if (res.status === 401) return location.replace('/login.html');
    if (!res.ok) return errorDialog('刪除失敗', (res.data && res.data.message) || '請稍後再試。旅行沒有被刪除。');
    loadTrips();
  }

  async function loadArchived() {
    const res = await apiFetch('/api/trips/archived');
    const section = document.getElementById('archived-section');
    const box = document.getElementById('archived-trips');
    if (!res.ok || !res.data.ok || !res.data.trips.length) return section.classList.add('d-none');
    section.classList.remove('d-none');
    box.replaceChildren();
    res.data.trips.forEach((t) => {
      const row = h('div', { class: 'dp-card p-3 mb-2 d-flex justify-content-between align-items-center flex-wrap gap-2' });
      row.appendChild(h('div', {}, [h('strong', { text: t.title }), h('span', { class: 'trip-meta ms-2', text: `${t.destination}｜${formatDateRange(t.startDate, t.endDate)}` })]));
      const restoreBtn = h('button', { class: 'btn btn-dp-outline btn-sm', text: '還原', attrs: { type: 'button' } });
      const purgeBtn = h('button', { class: 'btn btn-dp-outline btn-sm', text: '永久刪除', attrs: { type: 'button' } });
      restoreBtn.addEventListener('click', () => restore(t));
      purgeBtn.addEventListener('click', () => purge(t));
      row.appendChild(h('div', { class: 'd-flex gap-2' }, [restoreBtn, purgeBtn]));
      box.appendChild(row);
    });
  }

  async function loadTrips() {
    ['owned-trips', 'joined-trips'].forEach((cid) => {
      const b = document.getElementById(cid);
      if (!b.children.length) b.replaceChildren(h('div', { class: 'col-12' }, [loadingBlock('正在載入旅行…', 'sm')]));
    });
    const res = await apiFetch('/api/trips');
    if (res.status === 401) return location.replace('/login.html');
    if (!res.ok || !res.data.ok) return document.getElementById('page-error').classList.remove('d-none');
    fill('owned-trips', res.data.owned, '目前沒有旅行計畫，點右上角「建立新旅行計畫」開始吧。', { onArchive: archive });
    fill('joined-trips', res.data.joined, '目前沒有加入任何旅行計畫。');
    loadArchived();
  }

  loadTrips();
  DPRequests.initInvite(document.getElementById('invite-box'), loadTrips);
  DPRequests.initCodeEntry(document.getElementById('code-form'), document.getElementById('code-input'), document.getElementById('invite-box'));
  DPRequests.renderPending(document.getElementById('pending-requests'), '/api/requests/pending', { showTrip: true, onChange: loadTrips });
  DPRequests.renderMine(document.getElementById('my-requests-section'), document.getElementById('my-requests'));
})();
