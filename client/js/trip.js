(async function () {
  const id = new URLSearchParams(location.search).get('id');
  const $ = (sel) => document.getElementById(sel);
  const stopPageLoading = startPageLoading('正在載入旅行…');
  const notFound = () => { stopPageLoading(); $('not-found').classList.remove('d-none'); };
  if (!id) return notFound();

  const tripUrl = `/api/trips/${encodeURIComponent(id)}`;
  const { status, data } = await apiFetch(tripUrl);
  if (status === 401) return location.replace('/login.html');
  if (status !== 200 || !data.ok) return notFound();

  let t = data.trip; // 旅行基本資訊：網頁編輯或試算表修改後會更新
  const isOwner = t.role === 'Owner';
  if (isOwner) { const a = document.getElementById('members-admin-link'); if (a) { a.href = `/members.html?id=${encodeURIComponent(t.id)}`; a.classList.remove('d-none'); } }

  const getPhase = () => DPJournal.phase(t.startDate, t.endDate, DPJournal.localToday());
  function renderCover() {
    const box = $('cover-box');
    box.replaceChildren();
    if (!t.coverUrl) return;
    const img = h('img', { attrs: { alt: '', referrerpolicy: 'no-referrer' } });
    img.onerror = () => img.remove();
    img.src = t.coverUrl;
    box.appendChild(img);
  }
  function renderTripHeader() {
    document.title = `${t.title} | Days & Places`;
    $('trip-title').textContent = t.title;
    $('trip-destination').textContent = t.destination;
    $('trip-dates').textContent = `${formatDateRange(t.startDate, t.endDate)}（${tripDays(t.startDate, t.endDate)} 天）`;
    $('trip-description').textContent = t.description || '（尚無旅行介紹）';
    $('owner-name').textContent = t.owner.name;

    // 倒數／旅行中／回憶
    const ph = getPhase();
    const el = $('trip-phase');
    if (ph.phase !== 'unknown') {
      el.textContent = DPJournal.phaseText(ph);
      el.className = `trip-phase trip-phase-${ph.phase}`;
    } else {
      el.textContent = '';
      el.className = 'trip-phase d-none';
    }
    const a = $('recap-link');
    if (ph.phase === 'after') {
      a.href = `/recap.html?id=${encodeURIComponent(t.id)}`;
      a.classList.remove('d-none');
    } else {
      a.classList.add('d-none');
    }
  }
  renderTripHeader();
  const badge = $('role-badge');
  badge.textContent = roleLabel(t.role);
  badge.classList.add(`role-${t.role.toLowerCase()}`);

  renderCover();
  stopPageLoading();
  $('trip-content').classList.remove('d-none');

  // ---------- 提示訊息 ----------
  function flash(kind, text) {
    const el = $('flash');
    el.className = `alert alert-${kind} mt-3 mb-0`;
    el.textContent = text;
  }
  function hideFlash() { $('flash').className = 'alert d-none mt-3 mb-0'; }

  // ---------- 行程顯示（每日分頁 + 時間軸 + 地圖）與成員 ----------
  let mapConfig = { provider: 'fallback', key: null };
  const itin = DPItinerary.create({
    destination: t.destination,
    startDate: t.startDate,
    endDate: t.endDate,
    isOwner,
    dismissKey: `dp_dismissed_issues_${t.id}`,
    mapProvider: t.mapProvider || 'google',
    getMapConfig: () => mapConfig,
  });

  function showItinerary(p, force) {
    $('schedule-box').replaceChildren();
    $('itinerary').classList.remove('d-none');
    itin.update(p.schedule, p.notes);
    loadWeather();
    loadTravel(p.schedule, force);
  }
  function hideItinerary() { $('itinerary').classList.add('d-none'); }

  // 天氣、移動時間「為什麼沒顯示」：用一行小字說明原因，讓使用者知道要做什麼（不顯示任何猜測的數字）
  const hints = {};
  const HINT_TEXT = {
    travel: {
      SCRIPT_OUTDATED: '移動時間：Apps Script 還沒更新到最新版，請依說明重新部署。',
      NO_MAPS_SERVICE: '移動時間：Apps Script 尚未取得 Google 地圖授權，請執行 setupAuth 並重新部署。',
      QUOTA: '移動時間：今天（或本月）的地圖用量已用完，額度恢復後會自動顯示。',
      UPSTREAM: '移動時間：暫時無法取得，稍後再試。',
      NO_TRANSPORT: '移動時間：試算表的「交通方式（從上一站到這裡）」欄都是空的。請填在「抵達」那個地點的那一列。',
      NO_COORDS: '移動時間：有交通方式的地點缺少座標。請在「Google 地圖連結」欄貼上連結。',
      NO_AMAP_KEY: '移動時間：這個旅行選了高德地圖，但伺服器還沒設定高德金鑰（環境變數 AMAP_KEY）。',
      BAD_KEY: '移動時間：高德金鑰無法使用，請確認 Key 的服務平台是「Web 服務」，並檢查是否啟用。',
    },
    weather: {
      NO_LOCATION: '天氣：找不到旅行地點的位置。請在試算表「Google 地圖連結」欄貼上連結。',
      UPSTREAM: '天氣：暫時無法取得天氣資料，稍後再試。',
    },
  };
  function setHint(kind, reason) {
    hints[kind] = (HINT_TEXT[kind] && HINT_TEXT[kind][reason]) || '';
    const box = $('trip-hints');
    if (!box) return;
    const lines = Object.values(hints).filter(Boolean);
    box.replaceChildren(...lines.map((l) => h('div', { text: l })));
    box.classList.toggle('d-none', !lines.length);
  }

  // 天氣：預報只涵蓋未來約兩週，已結束或太遠的旅行不查。失敗就安靜地不顯示，不影響行程。
  let weatherAsked = false;
  async function loadWeather() {
    const cur = getPhase();
    if (weatherAsked || cur.phase === 'after') return;
    const toStart = cur.phase === 'before' ? cur.daysToStart : 0;
    if (toStart > 15) return;
    weatherAsked = true;
    const res = await apiFetch(`${tripUrl}/weather`);
    if (res.ok && res.data.available) { itin.setWeather(res.data.days); setHint('weather', ''); }
    else if (res.ok) setHint('weather', res.data.reason);
    else setHint('weather', 'UPSTREAM');
  }

  // 移動時間：向 Google 地圖估算（經 Apps Script），查不到就不顯示，也不用猜的。
  // 行程的路段（日期、座標、交通方式）有變才重新查詢；伺服器端有快取，不會重複消耗用量。
  let travelSig = null;
  let travelBusy = false;
  async function loadTravel(schedule, force) {
    const sig = schedule.map((s) => [s.schedule_id, s.date, s.latitude, s.longitude, s.transport_type].join('|')).join(';');
    if (travelBusy || (!force && sig === travelSig)) return;
    travelBusy = true;
    try {
      const res = await apiFetch(`${tripUrl}/travel`);
      if (res.status === 401) return location.replace('/login.html');
      if (res.ok && res.data && res.data.ok) {
        travelSig = sig;
        itin.setTravel(res.data.available ? res.data.legs : {});
        setHint('travel', res.data.available ? (res.data.partial ? res.data.reason : '') : res.data.reason);
      } else if (res.status !== 401) {
        setHint('travel', 'UPSTREAM');
      }
    } finally {
      travelBusy = false;
    }
  }

  // 旅行基本資訊有變（網頁編輯，或試算表的「旅行資訊」被修改而網站同步）：更新畫面
  function applyTripBasics(b) {
    const keys = ['title', 'destination', 'startDate', 'endDate', 'description', 'coverUrl', 'mapProvider'];
    const diff = keys.filter((k) => b[k] !== undefined && b[k] !== t[k]);
    if (!diff.length) return;
    const datesChanged = diff.includes('startDate') || diff.includes('endDate');
    t = { ...t, ...Object.fromEntries(diff.map((k) => [k, b[k]])) };
    renderTripHeader();
    if (diff.includes('coverUrl')) renderCover();
    if (diff.includes('mapProvider')) { travelSig = null; setTimeout(() => loadSchedule(true), 0); } // 換了地圖服務：重新查移動時間
    itin.setTrip(t);
    if (datesChanged || diff.includes('destination')) { weatherAsked = false; loadWeather(); }
  }

  async function loadMembers() {
    const res = await apiFetch(`${tripUrl}/members`);
    const box = $('member-list');
    box.replaceChildren();
    if (!res.ok || !res.data.ok) { box.appendChild(h('div', { class: 'text-muted-dp small', text: '成員資訊暫時無法載入。' })); return; }
    res.data.members.forEach((m) => {
      const chip = h('span', { class: 'member-chip' });
      if (m.avatar) {
        const img = h('img', { attrs: { alt: '', referrerpolicy: 'no-referrer' } });
        img.onerror = () => { img.replaceWith(h('span', { class: 'member-initial', text: m.name.trim().charAt(0).toUpperCase() })); };
        img.src = m.avatar;
        chip.appendChild(img);
      } else {
        chip.appendChild(h('span', { class: 'member-initial', text: m.name.trim().charAt(0).toUpperCase() }));
      }
      chip.appendChild(h('span', { text: m.name }));
      chip.appendChild(h('span', { class: `role-badge role-${m.role.toLowerCase()}`, text: roleLabel(m.role) }));
      box.appendChild(chip);
    });
    if (!isOwner) {
      const leave = h('button', { class: 'btn btn-dp-outline btn-sm d-block mt-3', text: '退出這個旅行', attrs: { type: 'button' } });
      leave.addEventListener('click', leaveTrip);
      box.appendChild(leave);
    }
  }

  async function leaveTrip() {
    const yes = await confirmDialog({
      title: '退出這個旅行？',
      body: ['退出後，你將無法再查看這個旅行，也會失去 Google Sheets 的編輯權限（如果有的話）。', '之後想回來，需要重新取得邀請並由擁有者再次核准。'],
      confirmText: '退出旅行',
      danger: true,
    });
    if (!yes) return;
    const r = await apiFetch(`${tripUrl}/leave`, { method: 'POST' });
    if (r.status === 401) return location.replace('/login.html');
    if (!r.ok) return errorDialog('退出失敗', '請稍後再試。你還在這個旅行中。');
    if (r.data.sheet && /failed/.test(r.data.sheet.status)) await noticeDialog({ title: '你已退出旅行', body: ['不過 Google 試算表的權限尚未移除成功，請聯絡擁有者使用「檢查並同步」。'] });
    location.replace('/dashboard.html');
  }

  // 資料提醒（僅 Owner / Editor 會收到，含列號，方便回到 Google Sheets 修正）
  const WARN_TEXT = {
    INCOMPLETE_ROW: '缺少日期或地點名稱，這一列不會顯示',
    MISSING_ID: '行程編號還沒產生（稍後會自動補上）',
    DUPLICATE_ID: '行程編號重複，這一列被略過',
    INVALID_NUMBER: '有欄位的數值格式不正確，已忽略',
    INVALID_TIME: '時間格式需為 HH:mm，已忽略',
    INVALID_TRANSPORT: '交通方式無法辨識，已忽略',
    INVALID_DATE: '日期格式需為 yyyy-mm-dd',
    INVALID_TIME_RANGE: '結束時間早於開始時間（跨日請拆成兩列）',
    ORPHAN_NOTE: '備註對應不到任何景點，已略過',
  };
  const SHEET_NAME = { TripInfo: '旅行資訊', Schedule: '行程', Notes: '備註', Settings: '系統設定' };
  function renderWarnings(list) {
    const box = $('warn-list');
    box.replaceChildren();
    if (!list.length) return;
    const details = h('details');
    details.appendChild(h('summary', { class: 'text-muted-dp', text: `試算表有 ${list.length} 項提醒（點開查看）` }));
    const ul = h('ul', { class: 'mt-2 mb-0' });
    list.slice(0, 50).forEach((w) => {
      const text = WARN_TEXT[w.code] ? `第 ${w.row} 列：${WARN_TEXT[w.code]}` : w.message;
      ul.appendChild(h('li', { text: `${SHEET_NAME[w.sheet] || w.sheet}｜${text}` }));
    });
    if (list.length > 50) ul.appendChild(h('li', { text: `…還有 ${list.length - 50} 項` }));
    details.appendChild(ul);
    box.appendChild(details);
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

    if (connected && src.lastSyncedAt) notes.push(`上次同步：${new Date(src.lastSyncedAt).toLocaleString('zh-TW')}`);
    renderWarnings(p.warnings || []);
    $('sync-note').textContent = notes.join('　|　');
    return connected;
  }

  let loading = false;
  async function loadSchedule(force) {
    if (loading) return;
    loading = true;
    // 第一次載入、畫面上還沒有行程時，顯示 loading 圖示
    if (!$('schedule-box').children.length && $('itinerary').classList.contains('d-none')) $('schedule-box').replaceChildren(loadingBlock('正在讀取行程…'));
    try {
      const res = await apiFetch(`${tripUrl}/schedule${force ? '?refresh=1' : ''}`);
      if (res.status === 401) return location.replace('/login.html');
      if (res.status === 404) return notFound();
      if (!res.ok || !res.data.ok) { $('schedule-box').replaceChildren(h('div', { class: 'dp-empty', text: '行程載入失敗，請稍後再試。' })); return; }

      const p = res.data;
      if (p.trip) applyTripBasics(p.trip);
      const connected = renderSource(p);
      if (connected && p.schedule.length) {
        showItinerary(p, force);
      } else if (connected && (p.source.status === 'active' || p.source.stale)) {
        hideItinerary();
        $('schedule-box').replaceChildren(h('div', { class: 'dp-empty', text: '目前沒有行程。請在 Google Sheets 的「行程」工作表新增景點。' }));
      } else if (!connected) {
        hideItinerary();
        $('schedule-box').replaceChildren(h('div', { class: 'dp-empty', text: p.source.status === 'pending' ? 'Google Sheets 處理中…' : '此旅行尚未連結 Google Sheets，行程暫時無法顯示。' }));
      } else {
        hideItinerary();
        $('schedule-box').replaceChildren();
      }
      if (isOwner) refreshOwnerPanel();
    } finally {
      loading = false;
    }
  }

  // ---------- Owner：連結 Google Sheets ----------
  // 授權要跳到 Google 再回來：先記住使用者按的是「建立新的」還是「連結既有的」，回來後接續
  const intentKey = `dp_sheet_intent_${id}`;
  const setIntent = (v) => { try { sessionStorage.setItem(intentKey, v); } catch (e) { /* 無法記錄時，回來後請使用者再按一次 */ } };
  const takeIntent = () => { try { const v = sessionStorage.getItem(intentKey); sessionStorage.removeItem(intentKey); return v; } catch (e) { return null; } };
  const GAUTH_MSG = {
    denied: '你取消了 Google 授權。',
    state: '授權驗證已過期，請重新操作。',
    scope: '授權不完整：必須允許「查看、編輯、建立及刪除你與本應用程式搭配使用的特定 Google 雲端硬碟檔案」。',
    account: '授權的 Google 帳號必須與登入網站的帳號相同。',
    google: 'Google 授權失敗，請稍後再試。',
    server: '伺服器尚未完成 Google 整合設定。',
  };
  const UNLINK_WARN = {
    TRIGGER_REMOVE_FAILED: '部分自動化設定未能清除（不影響使用）。',
    PERMISSION_REMOVE_FAILED: '無法自動移除平台帳號的存取權，請到 Google Sheets 的「共用」設定手動移除。',
  };

  async function createSheet(btn) {
    if (btn) btn.disabled = true;
    flash('info', '正在建立 Google Sheets，約需 10 到 30 秒，請不要關閉頁面…');
    const res = await apiFetch(`${tripUrl}/data-source`, { method: 'POST' });
    if (res.status === 401) return location.replace('/login.html');
    if (res.status === 409 && res.data && res.data.code === 'NEEDS_GOOGLE_AUTH') { setIntent('new'); return location.assign(res.data.authUrl); }
    if (res.status === 201) {
      flash('success', 'Google Sheets 已建立並連結完成。');
      if (res.data.warnings && res.data.warnings.length) flash('warning', 'Google Sheets 已建立，但部分保護設定未能套用（不影響使用）。');
      return loadSchedule(true);
    }
    if (btn) btn.disabled = false;
    flash('danger', (res.data && res.data.message) || '建立失敗，請稍後再試。');
  }

  // --- 連結既有試算表 ---
  let pickerPromise = null;
  let confirming = false;
  let replacing = false;
  let lastInfo = null;

  function pickerErrText(e) {
    if (e && e.code === 'NOT_CONFIGURED') return '目前無法使用 Google 選取器，請稍後再試。';
    if (e && e.code === 'POPUP_popup_failed_to_open') return '瀏覽器擋住了彈出視窗，請允許本站的彈出視窗後再試。';
    if (e && e.code === 'POPUP_popup_closed') return '已取消授權視窗。';
    if (e && e.code === 'SCOPE') return GAUTH_MSG.scope;
    if (e && /^TOKEN_/.test(e.code || '')) return 'Google 授權失敗，請稍後再試。';
    return '無法載入 Google 選取器，請稍後再試。';
  }

  async function onLinkClick(btn, replace = false) {
    if (!lastInfo.googleAuthorized) {
      flash('info', '連結前需要先完成 Google 授權，即將前往授權頁面…');
      setIntent('link');
      return location.assign(`/api/google/connect?tripId=${encodeURIComponent(id)}`);
    }
    if (!DPPicker.isReady()) {
      flash('info', 'Google 選取器載入中，請稍候幾秒後再按一次。');
      if (pickerPromise) pickerPromise.catch((e) => flash('danger', pickerErrText(e)));
      return;
    }
    btn.disabled = true;
    try {
      const picked = await DPPicker.pick();
      if (!picked) { flash('secondary', '已取消選取。'); return; }
      flash('info', '正在檢查試算表…');
      const res = await apiFetch(`${tripUrl}/data-source/link`, { method: 'POST', body: JSON.stringify({ spreadsheetId: picked.id, confirm: false, replace }) });
      if (res.status === 401) return location.replace('/login.html');
      if (res.status === 409 && res.data && res.data.code === 'NEEDS_GOOGLE_AUTH') { setIntent('link'); return location.assign(res.data.authUrl); }
      if (!res.ok || !res.data.ok) return flash('danger', (res.data && res.data.message) || '檢查失敗，請稍後再試。');
      hideFlash();
      showLinkConfirm(picked, res.data.check, replace);
    } catch (e) {
      flash(e && e.code === 'POPUP_popup_closed' ? 'secondary' : 'danger', pickerErrText(e));
    } finally {
      btn.disabled = false;
    }
  }

  function showLinkConfirm(picked, check, replace) {
    confirming = true;
    const panel = $('owner-panel');
    panel.replaceChildren();
    panel.classList.remove('d-none');

    panel.appendChild(h('div', { class: 'fw-medium mb-1', text: `要連結的試算表：${check.name}` }));
    panel.appendChild(h('div', { class: 'sheet-note mb-3', text: check.missing.length
      ? `格式檢查通過。將在這份試算表補建以下工作表：${check.missing.join('、')}。你原有的工作表與資料不會被更動。`
      : '格式完整，可以直接連結。系統只會補上缺少的 ID，不會更動其他內容。' }));
    panel.appendChild(h('div', { class: 'small text-muted-dp mb-3', text: replace
      ? '連結成功後，目前的試算表會解除連結（不會被刪除），編輯者在舊試算表上的權限會被移除，並補發到新的試算表；若失敗，目前的連結維持不變。平台帳號會取得新試算表的編輯權限（用來讀取行程與自動補上欄位），解除連結時會一併移除。'
      : '連結後，平台帳號會取得這份試算表的編輯權限（用來讀取行程與自動補上欄位），解除連結時會一併移除。' }));

    const row = h('div', { class: 'd-flex gap-2' });
    const ok = h('button', { class: 'btn btn-dp', text: '確認連結', attrs: { type: 'button' } });
    const cancel = h('button', { class: 'btn btn-dp-outline', text: '取消', attrs: { type: 'button' } });
    cancel.addEventListener('click', () => { confirming = false; replacing = false; hideFlash(); refreshOwnerPanel(); });
    ok.addEventListener('click', async () => {
      ok.disabled = true; cancel.disabled = true;
      flash('info', '正在連結並初始化，約需 10 到 30 秒，請不要關閉頁面…');
      const res = await apiFetch(`${tripUrl}/data-source/link`, { method: 'POST', body: JSON.stringify({ spreadsheetId: picked.id, confirm: true, replace }) });
      if (res.status === 401) return location.replace('/login.html');
      confirming = false;
      replacing = false;
      if (res.status === 201) {
        const ids = res.data.backfilled || {};
        const n = (ids.Schedule || 0) + (ids.Notes || 0);
        const rel = (res.data.releaseWarnings || []).map((w) => UNLINK_WARN[w] || w).join('');
        const msg = `${res.data.replaced ? '已更換資料來源為' : '已連結'}「${check.name}」。${n ? `已為 ${n} 筆既有資料補上 ID。` : ''}${rel}`;
        flash(rel ? 'warning' : 'success', msg);
        return loadSchedule(true);
      }
      if (res.status === 409 && res.data && res.data.code === 'NEEDS_GOOGLE_AUTH') { setIntent('link'); return location.assign(res.data.authUrl); }
      flash('danger', (res.data && res.data.message) || '連結失敗，請稍後再試。');
      refreshOwnerPanel();
    });
    row.append(ok, cancel);
    panel.appendChild(row);
  }

  async function unlink(btn) {
    const yes = await confirmDialog({
      title: '解除試算表連結？',
      body: ['網站將不再讀取這份試算表，旅行頁會暫時無法顯示行程。', '所有編輯者在這份試算表上的編輯權限會被移除，之後重新連結時才會補發。', '你的試算表本身不會被刪除，內容也不會改變。'],
      confirmText: '解除連結',
      danger: true,
    });
    if (!yes) return;
    btn.disabled = true;
    const res = await apiFetch(`${tripUrl}/data-source`, { method: 'DELETE' });
    if (res.status === 401) return location.replace('/login.html');
    if (!res.ok) { btn.disabled = false; return flash('danger', (res.data && res.data.message) || '解除連結失敗，請稍後再試。'); }
    const warns = (res.data.warnings || []).map((w) => UNLINK_WARN[w] || w);
    flash(warns.length ? 'warning' : 'success', warns.length ? `已解除連結。${warns.join('')}` : '已解除連結。');
    loadSchedule(true);
  }

  // 已連結時，直接改連結另一份既有試算表（不必先解除）
  function startReplace() {
    replacing = true;
    hideFlash();
    if (!pickerPromise) { pickerPromise = DPPicker.prepare(); pickerPromise.catch(() => {}); } // 先載入，下一次點擊時才能立即開窗

    const panel = $('owner-panel');
    panel.replaceChildren();
    panel.classList.remove('d-none');
    panel.appendChild(h('div', { class: 'fw-medium mb-1', text: '更換資料來源' }));
    panel.appendChild(h('div', { class: 'sheet-note mb-3', text: '選擇另一份你已經有的試算表，取代目前的資料來源。新的試算表連結成功後，舊的才會解除連結（不會被刪除）；若失敗，目前的連結維持不變。' }));

    const row = h('div', { class: 'd-flex flex-wrap gap-2' });
    const link = h('button', { class: 'btn btn-dp', text: '連結另一份既有的 Google Sheets', attrs: { type: 'button' } });
    const cancel = h('button', { class: 'btn btn-dp-outline', text: '取消', attrs: { type: 'button' } });
    link.addEventListener('click', () => onLinkClick(link, true));
    cancel.addEventListener('click', () => { replacing = false; hideFlash(); refreshOwnerPanel(); });
    row.append(link, cancel);
    panel.appendChild(row);
  }

  async function upgradeSheet(btn) {
    btn.disabled = true;
    flash('info', '正在升級試算表…');
    const res = await apiFetch(`${tripUrl}/data-source/upgrade`, { method: 'POST' });
    if (res.status === 401) return location.replace('/login.html');
    if (!res.ok) { btn.disabled = false; return flash('danger', (res.data && res.data.message) || '升級失敗，請稍後再試。'); }
    if (res.data.outdatedScript) {
      btn.disabled = false;
      return flash('warning', `Apps Script 還是舊版${res.data.scriptVersion ? '（' + res.data.scriptVersion + '）' : ''}，所以沒有任何變化。請把最新的 apps-script 程式碼貼上並存檔，再到「部署 → 管理部署作業 → 編輯（鉛筆）→ 版本選『新版本』→ 部署」，然後回來再按一次。`);
    }
    const parts = [];
    const loc = res.data.localized;
    if (loc && loc.renamed && loc.renamed.length) parts.push('工作表名稱與欄位標題已改成中文，座標等系統欄位已隱藏');
    if (res.data.mapUrl === 'added') parts.push('新增了「Google 地圖連結」欄位，現在可以直接貼上 Google Maps 連結');
    const blocked = res.data.mapUrl === 'blocked';
    if (blocked) parts.push('「行程」的第 17 欄已被其他資料佔用，無法自動新增「Google 地圖連結」欄位，你仍可繼續使用原本的欄位');
    const msg = parts.length ? `已升級：${parts.join('；')}。` : '已套用最新格式（隱藏系統欄位）；若試算表仍沒變，請在 Google 試算表按 F5 重新整理。';
    flash(blocked ? 'warning' : 'success', msg);
    loadSchedule(true);
  }

  let panelBusy = false;
  async function refreshOwnerPanel() {
    if (panelBusy || confirming || replacing) return;
    panelBusy = true;
    try {
      const res = await apiFetch(`${tripUrl}/data-source`);
      if (!res.ok || !res.data.ok) return;
      lastInfo = res.data;
      renderOwnerPanel(res.data);
    } finally {
      panelBusy = false;
    }
  }

  function renderOwnerPanel(d) {
    const panel = $('owner-panel');
    panel.replaceChildren();
    panel.classList.remove('d-none');

    if (!d.source.connected) {
      if (!pickerPromise) { pickerPromise = DPPicker.prepare(); pickerPromise.catch(() => {}); } // 先載入，按下按鈕時才能立即開窗

      panel.appendChild(h('div', { class: 'sheet-note mb-2', text: d.googleAuthorized
        ? '你已授權網站管理 Google Sheets。請選擇要建立新的試算表，或連結你已經有的試算表。'
        : '連結 Google Sheets 需要你的 Google 授權（僅限本網站建立或你親自選取的檔案，不會讀取你其他的雲端硬碟內容）。' }));
      if (!d.integrationReady) panel.appendChild(h('div', { class: 'alert alert-warning', text: '伺服器尚未完成 Google 整合設定，暫時無法連結。' }));

      const create = h('button', { class: 'btn btn-dp', text: d.googleAuthorized ? '建立新的 Google Sheets' : '授權並建立新的 Google Sheets', attrs: { type: 'button' } });
      const link = h('button', { class: 'btn btn-dp-outline', text: d.googleAuthorized ? '連結既有的 Google Sheets' : '授權並連結既有的 Google Sheets', attrs: { type: 'button' } });
      create.disabled = link.disabled = !d.integrationReady || d.source.pending;
      create.addEventListener('click', () => createSheet(create));
      link.addEventListener('click', () => onLinkClick(link));

      const row = h('div', { class: 'd-flex flex-wrap gap-2' });
      if (preferLink) row.append(link, create); else row.append(create, link);
      panel.appendChild(row);

      const help = h('details', { class: 'small text-muted-dp mt-3' });
      help.appendChild(h('summary', { text: '連結既有試算表前，需要知道的事' }));
      help.appendChild(h('div', { class: 'mt-2', text: '只能連結你自己擁有的試算表。系統會在其中補建「旅行資訊」、「行程」、「備註」、「系統設定」四個工作表，不會更動你原有的工作表與資料。若已有同名但格式不符的工作表，會停止並提示你先改名。' }));
      return;
    }

    if (d.source.ownerAuth === 'revoked') {
      panel.appendChild(h('div', { class: 'alert alert-warning mb-2', text: '你的 Google 授權已失效。目前已連結的試算表仍可能可以讀取，但網站無法再管理試算表的分享權限。請重新授權。' }));
      panel.appendChild(h('a', { class: 'btn btn-dp btn-sm mb-3', text: '重新授權', attrs: { href: `/api/google/connect?tripId=${encodeURIComponent(id)}` } }));
    }
    if (d.source.upgradeAvailable) {
      const ups = [];
      if (d.source.upgradeChinese) ups.push('工作表名稱與欄位標題改成中文、隱藏座標與更新時間等系統欄位，交通方式欄標明「從上一站到這裡」');
      if (d.source.upgradeMapUrl) ups.push('新增「Google 地圖連結」欄位（貼上 Google Maps 地點連結，位置與名稱就會自動填入）');
      panel.appendChild(h('div', { class: 'alert alert-info mb-2', text: `這份試算表可以升級：${ups.join('；')}。升級不會刪除或更動你已經填寫的內容。` }));
      const up = h('button', { class: 'btn btn-dp btn-sm mb-3', text: '升級試算表', attrs: { type: 'button' } });
      up.addEventListener('click', () => upgradeSheet(up));
      panel.appendChild(up);
    }
    const row = h('div', { class: 'd-flex align-items-center justify-content-between flex-wrap gap-2' });
    row.appendChild(h('span', { class: 'small text-muted-dp', text: '資料來源已連結。' }));
    const actions = h('div', { class: 'd-flex flex-wrap gap-2' });
    const swap = h('button', { class: 'btn btn-sm btn-dp', text: '更換資料來源', attrs: { type: 'button' } });
    const un = h('button', { class: 'btn btn-sm btn-dp-outline', text: '解除連結', attrs: { type: 'button' } });
    swap.addEventListener('click', startReplace);
    un.addEventListener('click', () => unlink(un));
    actions.append(swap, un);
    row.appendChild(actions);
    panel.appendChild(row);
  }

  // ---------- Owner：編輯旅行基本資訊 ----------
  // 只能改名稱、目的地、日期、介紹、封面。行程內容（景點、時間、備註）仍然只能在 Google Sheets 修改。
  // 已連結試算表時會先寫入試算表的「旅行資訊」，成功才更新網站。
  if (isOwner) {
    const btn = $('edit-trip-btn');
    btn.classList.remove('d-none');
    btn.addEventListener('click', openEditTrip);
  }

  function openEditTrip() {
    const dlg = h('dialog', { class: 'dp-dialog dp-dialog-wide' });
    dlg.appendChild(h('h2', { class: 'dp-dialog-title', text: '編輯旅行資訊' }));
    const form = h('form', { class: 'dp-form', attrs: { novalidate: '' } });
    const fields = {};
    const add = (key, label, el, hint) => {
      const wrap = h('div', { class: 'mb-3' });
      el.id = `edit-${key}`;
      el.classList.add('form-control');
      el.value = t[key] || '';
      fields[key] = el;
      wrap.append(h('label', { class: 'form-label small mb-1', text: label, attrs: { for: el.id } }), el);
      if (hint) wrap.appendChild(h('div', { class: 'form-text', text: hint }));
      wrap.appendChild(h('div', { class: 'invalid-feedback', attrs: { 'data-error-for': key } }));
      form.appendChild(wrap);
      return wrap;
    };
    add('title', '旅行名稱', h('input', { attrs: { maxlength: '80', autocomplete: 'off' } }));
    add('destination', '目的地', h('input', { attrs: { maxlength: '80', autocomplete: 'off' } }));
    const providerSel = h('select', {}, [h('option', { text: 'Google 地圖（預設）', attrs: { value: 'google' } }), h('option', { text: '高德地圖（適合中國境內的旅行）', attrs: { value: 'amap' } })]);
    providerSel.classList.add('form-select');
    add('mapProvider', '地圖服務', providerSel, '決定「移動時間」向哪一家估算，以及景點卡片上多不多一個「在高德地圖開啟」。高德需要伺服器已設定高德金鑰，且只建議用在中國境內的旅行。');
    const row = h('div', { class: 'row g-3 mb-0' });
    const col = (key, label) => {
      const c = h('div', { class: 'col-6' });
      const holder = h('div');
      c.appendChild(holder);
      row.appendChild(c);
      const el = h('input', { attrs: { type: 'date' } });
      el.id = `edit-${key}`; el.classList.add('form-control'); el.value = t[key];
      fields[key] = el;
      const wrap = h('div', { class: 'mb-3' }, [h('label', { class: 'form-label small mb-1', text: label, attrs: { for: el.id } }), el, h('div', { class: 'invalid-feedback', attrs: { 'data-error-for': key } })]);
      c.replaceChildren(wrap);
    };
    col('startDate', '開始日期');
    col('endDate', '結束日期');
    form.appendChild(row);
    add('description', '旅行介紹（選填）', h('textarea', { attrs: { rows: '3', maxlength: '1000' } }));
    // 封面圖片：選好檔案就立刻上傳（不需按「儲存」）；Owner 專用
    const coverWrap = h('div', { class: 'mb-3' });
    const coverPrev = h('img', { class: `cover-preview${t.coverUrl ? '' : ' d-none'}`, attrs: { alt: '封面預覽' } });
    if (t.coverUrl) coverPrev.src = t.coverUrl;
    const coverMsg = h('div', { class: 'small mt-1', attrs: { role: 'status' } });
    const coverInput = h('input', { class: 'd-none', attrs: { type: 'file', accept: 'image/jpeg,image/png,image/webp' } });
    const coverPick = h('button', { class: 'btn btn-dp-outline btn-sm', text: t.coverUrl ? '更換封面圖片' : '選擇封面圖片', attrs: { type: 'button' } });
    const coverDel = h('button', { class: `btn btn-dp-outline btn-sm ms-2${t.coverUrl ? '' : ' d-none'}`, text: '移除封面', attrs: { type: 'button' } });
    const setCover = (url) => {
      t.coverUrl = url; renderCover();
      coverPrev.classList.toggle('d-none', !url); if (url) coverPrev.src = url;
      coverPick.textContent = url ? '更換封面圖片' : '選擇封面圖片';
      coverDel.classList.toggle('d-none', !url);
    };
    coverPick.addEventListener('click', () => coverInput.click());
    coverInput.addEventListener('change', async () => {
      const f = coverInput.files[0]; coverInput.value = '';
      if (!f) return;
      coverMsg.className = 'small mt-1 text-muted-dp'; coverMsg.textContent = '上傳中…'; coverPick.disabled = true;
      try { setCover(await uploadCover(t.id, f)); coverMsg.className = 'small mt-1 text-success'; coverMsg.textContent = '封面已更新。'; }
      catch (e) { coverMsg.className = 'small mt-1 text-danger'; coverMsg.textContent = e.message; }
      coverPick.disabled = false;
    });
    coverDel.addEventListener('click', async () => {
      coverDel.disabled = true;
      const r = await apiFetch(`${tripUrl}/cover`, { method: 'DELETE' });
      coverDel.disabled = false;
      if (r.ok && r.data && r.data.ok) { setCover(''); coverMsg.className = 'small mt-1 text-success'; coverMsg.textContent = '已移除封面。'; }
      else { coverMsg.className = 'small mt-1 text-danger'; coverMsg.textContent = '移除失敗，請稍後再試。'; }
    });
    coverWrap.append(h('label', { class: 'form-label small mb-1', text: '封面圖片（選填）' }), h('div', {}, [coverPrev]), h('div', { class: 'mt-2' }, [coverPick, coverDel, coverInput]), coverMsg,
      h('div', { class: 'form-text', text: '選好圖片就會直接上傳，不需要按「儲存」。支援 JPG、PNG、WebP，系統會自動縮小。' }));
    form.appendChild(coverWrap);
    const linked = t.sheetStatus && t.sheetStatus !== 'not_connected' && t.sheetStatus !== 'pending';
    form.appendChild(h('p', { class: 'dp-dialog-text text-muted-dp', text: linked
      ? '儲存後會同步更新 Google Sheets 的「旅行資訊」工作表。景點與時間等行程內容，請繼續在 Google Sheets 修改。'
      : '這個旅行還沒有連結 Google Sheets，儲存後只會更新網站上的資訊。' }));
    const errBox = h('p', { class: 'dp-dialog-error d-none', attrs: { role: 'alert' } });
    form.appendChild(errBox);
    const cancel = h('button', { class: 'btn btn-dp-outline btn-sm', text: '取消', attrs: { type: 'button' } });
    const save = h('button', { class: 'btn btn-dp btn-sm', text: '儲存', attrs: { type: 'submit' } });
    form.appendChild(h('div', { class: 'dp-dialog-actions' }, [cancel, save]));
    dlg.appendChild(form);

    const close = () => { dlg.close(); dlg.remove(); };
    cancel.addEventListener('click', close);
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    const showErrors = (errors) => {
      Object.entries(fields).forEach(([k, el]) => el.classList.toggle('is-invalid', !!(errors && errors[k])));
      form.querySelectorAll('[data-error-for]').forEach((n) => { n.textContent = (errors && errors[n.dataset.errorFor]) || ''; });
    };
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      showErrors(null);
      errBox.classList.add('d-none');
      const payload = {};
      Object.entries(fields).forEach(([k, el]) => { payload[k] = el.value.trim(); });
      save.disabled = true; save.textContent = '儲存中…';
      const res = await apiFetch(tripUrl, { method: 'PATCH', body: JSON.stringify(payload) });
      if (res.status === 401) return location.replace('/login.html');
      save.disabled = false; save.textContent = '儲存';
      if (res.ok && res.data && res.data.ok) {
        applyTripBasics(res.data.trip);
        close();
        if (res.data.outOfRange > 0) {
          await noticeDialog({ title: '有景點不在新的旅行日期內', body: [`有 ${res.data.outOfRange} 個景點的日期不在新的旅行日期範圍內。它們不會被刪除，會顯示在「範圍外」分頁。`, '如果要改這些景點的日期，請到 Google Sheets 的「行程」工作表修改。'] });
        }
        loadSchedule(true);
        return;
      }
      if (res.data && res.data.code === 'VALIDATION') return showErrors(res.data.errors);
      errBox.textContent = (res.data && res.data.message) || '儲存失敗，請稍後再試。旅行資訊沒有被更改。';
      errBox.classList.remove('d-none');
    });

    document.body.appendChild(dlg);
    dlg.showModal();
    fields.title.focus();
  }

  // ---------- 啟動 ----------
  const gauth = new URLSearchParams(location.search).get('gauth');
  if (gauth) {
    history.replaceState(null, '', `/trip.html?id=${encodeURIComponent(id)}`); // 避免重新整理時重複觸發
    if (gauth !== 'ok') flash('warning', GAUTH_MSG[gauth] || 'Google 授權失敗。');
  }

  const mapRes = await apiFetch('/api/maps/config');
  if (mapRes.ok && mapRes.data && mapRes.data.ok) mapConfig = mapRes.data;
  loadMembers();
  await loadSchedule(false);

  // 授權完成後：選擇「建立新的」就自動接續；選擇「連結既有」則提示使用者按按鈕（Picker 需要使用者點擊才能開窗）
  if (gauth === 'ok' && isOwner) {
    const info = await apiFetch(`${tripUrl}/data-source`);
    if (info.ok && info.data.ok && !info.data.source.connected) {
      const intent = takeIntent();
      if (intent === 'new') await createSheet(null);
      else if (intent === 'link') flash('success', 'Google 授權完成。請按「連結既有的 Google Sheets」選擇你的試算表。');
      else flash('success', 'Google 授權完成。請選擇要「建立新的 Google Sheets」或「連結既有的 Google Sheets」。');
    }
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
