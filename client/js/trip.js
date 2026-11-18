(async function () {
  const id = new URLSearchParams(location.search).get('id');
  const $ = (sel) => document.getElementById(sel);
  const notFound = () => $('not-found').classList.remove('d-none');
  if (!id) return notFound();

  const tripUrl = `/api/trips/${encodeURIComponent(id)}`;
  const { status, data } = await apiFetch(tripUrl);
  if (status === 401) return location.replace('/login.html');
  if (status !== 200 || !data.ok) return notFound();

  const t = data.trip;
  const isOwner = t.role === 'Owner';
  document.title = `${t.title} | Days & Places`;
  $('trip-title').textContent = t.title;
  $('trip-destination').textContent = t.destination;
  $('trip-dates').textContent = `${formatDateRange(t.startDate, t.endDate)}（${tripDays(t.startDate, t.endDate)} 天）`;
  $('trip-description').textContent = t.description || '（尚無旅行介紹）';
  $('owner-name').textContent = t.owner.name;

  const badge = $('role-badge');
  badge.textContent = roleLabel(t.role);
  badge.classList.add(`role-${t.role.toLowerCase()}`);

  if (t.coverUrl) {
    const img = h('img', { attrs: { alt: '', referrerpolicy: 'no-referrer' } });
    img.onerror = () => img.remove();
    img.src = t.coverUrl;
    $('cover-box').appendChild(img);
  }
  $('trip-content').classList.remove('d-none');

  // ---------- 提示訊息 ----------
  function flash(kind, text) {
    const el = $('flash');
    el.className = `alert alert-${kind} mt-3 mb-0`;
    el.textContent = text;
  }

  // ---------- 行程顯示（Phase 5 會改成時間軸，這裡先用簡單清單驗證資料讀取） ----------
  const TRANSPORT = { WALKING: '步行', DRIVING: '開車', TRANSIT: '大眾運輸', BICYCLING: '騎車' };

  function renderSchedule(schedule, notes) {
    const box = $('schedule-box');
    box.replaceChildren();
    if (!schedule.length) {
      box.appendChild(h('div', { class: 'dp-empty', text: '目前沒有行程。請在 Google Sheets 的 Schedule 工作表新增景點。' }));
      return;
    }
    const notesBySchedule = {};
    notes.forEach((n) => (notesBySchedule[n.schedule_id] = notesBySchedule[n.schedule_id] || []).push(n));

    let currentDate = null;
    let list = null;
    schedule.forEach((s) => {
      if (s.date !== currentDate) {
        currentDate = s.date;
        box.appendChild(h('h3', { class: 'h6 mt-3 mb-2', text: s.date.replaceAll('-', '/') }));
        list = h('ul', { class: 'list-unstyled mb-0' });
        box.appendChild(list);
      }
      const time = [s.start_time, s.end_time].filter(Boolean).join(' – ');
      const li = h('li', { class: 'mb-3' });
      li.appendChild(h('div', { text: `${time ? time + '　' : ''}${s.place_name}` }));

      const meta = [];
      if (s.transport_type) meta.push(TRANSPORT[s.transport_type] || s.transport_type);
      if (s.travel_duration !== null) meta.push(`移動 ${s.travel_duration} 分鐘`);
      if (s.stay_duration !== null) meta.push(`停留 ${s.stay_duration} 分鐘`);
      if (meta.length) li.appendChild(h('div', { class: 'trip-meta', text: meta.join('・') }));
      if (s.address) li.appendChild(h('div', { class: 'trip-meta', text: s.address }));
      if (s.description) li.appendChild(h('div', { class: 'small', text: s.description }));
      (notesBySchedule[s.schedule_id] || []).forEach((n) => {
        li.appendChild(h('div', { class: 'sheet-note mt-1', text: `${n.author ? n.author + '：' : '備註：'}${n.content}` }));
      });
      list.appendChild(li);
    });
  }

  function renderSource(p) {
    const src = p.source;
    const alertBox = $('source-alert');
    const notes = [];

    if (src.status === 'not_connected' || src.status === 'pending') {
      alertBox.classList.add('d-none');
    } else if (src.status !== 'active' || src.stale) {
      alertBox.textContent = src.stale ? `${src.message}（目前顯示的是先前讀取的資料，可能不是最新）` : src.message;
      alertBox.classList.remove('d-none');
    } else {
      alertBox.classList.add('d-none');
    }

    const link = $('sheet-link');
    if (src.spreadsheetUrl) { link.href = src.spreadsheetUrl; link.classList.remove('d-none'); }
    else link.classList.add('d-none');

    const connected = src.status !== 'not_connected' && src.status !== 'pending';
    $('refresh-btn').classList.toggle('d-none', !connected);

    if (connected && src.lastSyncedAt) {
      notes.push(`上次同步：${new Date(src.lastSyncedAt).toLocaleString('zh-TW')}`);
    }
    if (p.warnings && p.warnings.length) {
      notes.push(`試算表有 ${p.warnings.length} 項資料格式提醒（例如缺少日期的列會被略過）`);
    }
    $('sync-note').textContent = notes.join('　|　');
    return connected;
  }

  let loading = false;
  async function loadSchedule(force) {
    if (loading) return;
    loading = true;
    try {
      const res = await apiFetch(`${tripUrl}/schedule${force ? '?refresh=1' : ''}`);
      if (res.status === 401) return location.replace('/login.html');
      if (res.status === 404) return notFound();
      if (!res.ok || !res.data.ok) { $('schedule-box').replaceChildren(h('div', { class: 'dp-empty', text: '行程載入失敗，請稍後再試。' })); return; }

      const p = res.data;
      const connected = renderSource(p);
      if (connected && (p.source.status === 'active' || p.schedule.length || p.source.stale)) renderSchedule(p.schedule, p.notes);
      else if (!connected) {
        $('schedule-box').replaceChildren(h('div', { class: 'dp-empty', text: p.source.status === 'pending' ? 'Google Sheets 建立中…' : '此旅行尚未連結 Google Sheets，行程暫時無法顯示。' }));
      } else {
        $('schedule-box').replaceChildren();
      }
      if (isOwner) refreshOwnerPanel(p);
    } finally {
      loading = false;
    }
  }

  // ---------- Owner：連結 Google Sheets ----------
  const GAUTH_MSG = {
    denied: '你取消了 Google 授權。',
    state: '授權驗證已過期，請重新操作。',
    scope: '授權不完整：必須允許「查看、編輯、建立及刪除你與本應用程式搭配使用的特定 Google 雲端硬碟檔案」。',
    account: '授權的 Google 帳號必須與登入網站的帳號相同。',
    google: 'Google 授權失敗，請稍後再試。',
    server: '伺服器尚未完成 Google 整合設定。',
  };
  const ERR_TEXT = {
    NOT_CONFIGURED: '伺服器尚未完成 Google 整合設定。',
    ALREADY_CONNECTED: '這個旅行已經連結 Google Sheets。',
    IN_PROGRESS: '正在建立中，請稍候幾秒後重新整理。',
  };

  async function createSheet(btn) {
    if (btn) btn.disabled = true;
    flash('info', '正在建立 Google Sheets，約需 10 到 30 秒，請不要關閉頁面…');
    const res = await apiFetch(`${tripUrl}/data-source`, { method: 'POST' });
    if (res.status === 401) return location.replace('/login.html');
    if (res.status === 409 && res.data && res.data.code === 'NEEDS_GOOGLE_AUTH') return location.assign(res.data.authUrl);
    if (res.status === 201) {
      flash('success', 'Google Sheets 已建立並連結完成。');
      if (res.data.warnings && res.data.warnings.length) flash('warning', 'Google Sheets 已建立，但部分保護設定未能套用（不影響使用）。');
      return loadSchedule(true);
    }
    if (btn) btn.disabled = false;
    flash('danger', (res.data && (res.data.message || ERR_TEXT[res.data.code])) || '建立失敗，請稍後再試。');
  }

  let panelBusy = false;
  async function refreshOwnerPanel(p) {
    if (panelBusy) return;
    panelBusy = true;
    try {
      const res = await apiFetch(`${tripUrl}/data-source`);
      if (!res.ok || !res.data.ok) return;
      const d = res.data;
      const panel = $('owner-panel');
      panel.replaceChildren();

      if (!d.source.connected) {
        panel.classList.remove('d-none');
        panel.appendChild(h('div', { class: 'sheet-note mb-2', text: d.googleAuthorized
          ? '你已授權網站建立試算表。按下按鈕即可建立這個旅行專用的 Google Sheets。'
          : '建立 Google Sheets 需要你的 Google 授權（僅限本網站建立的檔案，不會讀取你其他的雲端硬碟內容）。' }));
        if (!d.integrationReady) panel.appendChild(h('div', { class: 'alert alert-warning', text: '伺服器尚未完成 Google 整合設定，暫時無法建立。' }));
        const btn = h('button', { class: 'btn btn-dp', text: d.googleAuthorized ? '建立 Google Sheets' : '授權並建立 Google Sheets', attrs: { type: 'button' } });
        btn.disabled = !d.integrationReady || d.source.pending;
        btn.addEventListener('click', () => createSheet(btn));
        panel.appendChild(btn);
        if (t.sheetMode === 'existing') {
          panel.appendChild(h('div', { class: 'small text-muted-dp mt-2', text: '你當初選擇了「連結既有試算表」，這項功能即將推出；目前只能建立新的試算表。' }));
        }
        return;
      }

      if (d.source.ownerAuth === 'revoked') {
        panel.classList.remove('d-none');
        panel.appendChild(h('div', { class: 'alert alert-warning mb-2', text: '你的 Google 授權已失效。目前已連結的試算表仍可能可以讀取，但網站無法再管理試算表的分享權限。請重新授權。' }));
        panel.appendChild(h('a', { class: 'btn btn-dp btn-sm', text: '重新授權', attrs: { href: `/api/google/connect?tripId=${encodeURIComponent(id)}` } }));
      } else {
        panel.classList.add('d-none');
      }
    } finally {
      panelBusy = false;
    }
  }

  // ---------- 啟動 ----------
  const params = new URLSearchParams(location.search);
  const gauth = params.get('gauth');
  if (gauth) {
    history.replaceState(null, '', `/trip.html?id=${encodeURIComponent(id)}`); // 避免重新整理時重複觸發
    if (gauth !== 'ok') flash('warning', GAUTH_MSG[gauth] || 'Google 授權失敗。');
  }

  await loadSchedule(false);

  // 授權完成後若尚未連結，自動接續建立
  if (gauth === 'ok' && isOwner) {
    const info = await apiFetch(`${tripUrl}/data-source`);
    if (info.ok && info.data.ok && !info.data.source.connected) await createSheet(null);
  }

  $('refresh-btn').addEventListener('click', async () => {
    const btn = $('refresh-btn');
    btn.disabled = true;
    await loadSchedule(true);
    btn.disabled = false;
  });

  // 頁面開啟期間每 60 秒檢查一次更新（頁面在背景時不檢查）
  setInterval(() => { if (!document.hidden) loadSchedule(false); }, 60000);
})();
