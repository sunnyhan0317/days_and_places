(async function () {
  // 未登入點邀請連結：先記住邀請碼（只存在這個分頁），登入回來後再繼續申請流程
  try { const q = new URLSearchParams(location.search).get('invite'); if (/^[0-9a-f]{48}$/.test(q || '')) sessionStorage.setItem('dp_pending_invite', q); } catch (e) { /* ignore */ }
  const { status, data } = await apiFetch('/api/users/me');
  if (status === 401) return location.replace('/login.html');
  if (!data || !data.ok) {
    document.getElementById('page-error').classList.remove('d-none');
    return;
  }

  const u = data.user;
  document.querySelectorAll('[data-user-name]').forEach((el) => (el.textContent = u.name));
  document.getElementById('user-email').textContent = u.email;

  const avatar = document.getElementById('user-avatar');
  const fallback = document.getElementById('user-avatar-fallback');
  fallback.textContent = (u.name || '?').trim().charAt(0).toUpperCase();
  if (u.avatar) {
    avatar.referrerPolicy = 'no-referrer'; // Google 頭像網址對 Referer 較敏感
    avatar.onerror = () => { avatar.classList.add('d-none'); fallback.classList.remove('d-none'); };
    avatar.src = u.avatar;
    avatar.classList.remove('d-none');
  } else {
    fallback.classList.remove('d-none');
  }

  document.getElementById('dashboard-content').classList.remove('d-none');

  document.getElementById('logout-btn').addEventListener('click', async () => {
    await apiFetch('/api/auth/logout', { method: 'POST' });
    location.replace('/login.html');
  });

  // ---- 旅行列表 ----
  function fill(containerId, trips, emptyText, opts) {
    const box = document.getElementById(containerId);
    box.replaceChildren();
    if (!trips.length) {
      box.appendChild(h('div', { class: 'col-12' }, [h('div', { class: 'dp-empty', text: emptyText })]));
      return;
    }
    trips.forEach((t) => box.appendChild(renderTripCard(t, opts)));
  }

  async function archive(trip) {
    if (!confirm(`確定要封存「${trip.title}」嗎？封存後所有成員都將無法在網站查看。`)) return;
    const res = await apiFetch(`/api/trips/${encodeURIComponent(trip.id)}/archive`, { method: 'POST' });
    if (res.status === 401) return location.replace('/login.html');
    if (!res.ok) return alert('封存失敗，請稍後再試。');
    loadTrips();
  }

  async function loadTrips() {
    const res = await apiFetch('/api/trips');
    if (res.status === 401) return location.replace('/login.html');
    if (!res.ok || !res.data.ok) return document.getElementById('page-error').classList.remove('d-none');
    fill('owned-trips', res.data.owned, '目前沒有旅行計畫，點右上角「建立新旅行計畫」開始吧。', { onArchive: archive });
    fill('joined-trips', res.data.joined, '目前沒有加入任何旅行計畫。');
  }

  loadTrips();
  DPRequests.initInvite(document.getElementById('invite-box'), loadTrips);
  DPRequests.renderPending(document.getElementById('pending-requests'), '/api/requests/pending', { showTrip: true, onChange: loadTrips });
  DPRequests.renderMine(document.getElementById('my-requests-section'), document.getElementById('my-requests'));
})();
