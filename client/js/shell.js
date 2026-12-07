// 每個頁面共用的右上角：目前位置的天氣 + 頭像選單（帳號資訊、編輯個人資料、登出）。
// 所有文字一律用 textContent 寫入。天氣由後端代查，瀏覽器不直接連第三方；座標不會存起來，只保留天氣結果 10 分鐘。
(function () {
  const el = (tag, cls, text, attrs) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    if (attrs) for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    return n;
  };
  const api = (url, opt) => (typeof apiFetch === 'function' ? apiFetch(url, opt) : Promise.resolve({ status: 0, ok: false, data: null }));
  const label = (c) => (window.DPJournal ? DPJournal.weatherLabel(c) : { label: '', symbol: '·' });
  const deg = (n) => (n === null || n === undefined ? '–' : `${Math.round(n)}°`);

  const state = { user: null, wx: { status: 'idle', data: null } };
  const wxViews = []; // 會跟著天氣狀態重畫的元件
  const CACHE_KEY = 'dp_wx_here';
  const CACHE_MS = 10 * 60 * 1000;

  // ================= 天氣 =================
  function setWx(status, data) { state.wx = { status, data: data || null }; wxViews.forEach((f) => f()); }

  function readCache() {
    try {
      const c = JSON.parse(sessionStorage.getItem(CACHE_KEY) || 'null');
      if (c && Date.now() - c.at < CACHE_MS && c.data && c.data.available) return c.data;
    } catch (e) { /* 沒有儲存空間也沒關係 */ }
    return null;
  }
  function writeCache(data) { try { sessionStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), data })); } catch (e) { /* ignore */ } }

  const CITY_KEY = 'dp_wx_city';
  const savedCity = () => { try { return (localStorage.getItem(CITY_KEY) || '').slice(0, 60); } catch (e) { return ''; } };
  const saveCity = (c) => { try { if (c) localStorage.setItem(CITY_KEY, c); else localStorage.removeItem(CITY_KEY); } catch (e) { /* ignore */ } };

  async function fetchWeather(lat, lng) {
    const res = await api(`/api/users/me/weather?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}`);
    if (res.status === 401) return location.replace('/login.html');
    if (res.ok && res.data && res.data.available) { writeCache(res.data); setWx('ok', res.data); }
    else setWx('server', { detail: res.ok && res.data && res.data.detail ? String(res.data.detail) : (res.ok ? '' : `伺服器回應 ${res.status || '無回應'}`) });
  }

  // 備案：定位不能用時，改用使用者輸入的城市名稱（只儲存城市名稱，不是精確位置）
  async function fetchCity(name) {
    const city = String(name || '').trim().slice(0, 60);
    if (!city) return;
    setWx('loading', state.wx.data);
    const res = await api(`/api/users/me/weather?city=${encodeURIComponent(city)}`);
    if (res.status === 401) return location.replace('/login.html');
    if (res.ok && res.data && res.data.available) { saveCity(city); setWx('ok', { ...res.data, place: res.data.place || city }); }
    else if (res.ok && res.data && res.data.reason === 'NO_LOCATION') setWx('nocity');
    else setWx('server');
  }

  function locate() {
    if (!navigator.geolocation) return setWx('unsupported');
    setWx('loading', state.wx.data);
    navigator.geolocation.getCurrentPosition(
      (pos) => fetchWeather(pos.coords.latitude, pos.coords.longitude),
      (err) => {
        // 定位失敗：有存過城市就直接用城市；否則依原因說明
        if (savedCity()) return fetchCity(savedCity());
        setWx(err && err.code === 1 ? 'denied' : err && err.code === 2 ? 'unavailable' : err && err.code === 3 ? 'timeout' : 'error');
      },
      { timeout: 10000, maximumAge: 10 * 60 * 1000 }
    );
  }

  async function initWeather() {
    if (!navigator.geolocation) return setWx('unsupported');
    const cached = readCache();
    if (cached) setWx('ok', cached);
    else if (savedCity()) fetchCity(savedCity()); // 之前選過城市：先顯示，不用再問
    let perm = 'prompt';
    try { if (navigator.permissions) { const p = await navigator.permissions.query({ name: 'geolocation' }); perm = p.state; p.onchange = () => { if (p.state === 'granted') locate(); else if (p.state === 'denied') setWx('denied'); }; } } catch (e) { /* 舊瀏覽器 */ }
    if (perm === 'granted') { if (!cached) locate(); setInterval(locate, 30 * 60 * 1000); } // 已授權：自動取得並每 30 分鐘更新
    else if (perm === 'denied') setWx('denied');
    else if (!cached) setWx('ask'); // 尚未授權：由使用者按按鈕才跳出瀏覽器的權限詢問
  }

  // 導覽列的小天氣（只在已有天氣時顯示；首頁有大卡片，所以不重複）
  function buildChip() {
    const a = el('a', 'dp-wx-chip d-none', '', { href: '/dashboard.html' });
    const sym = el('span', 'dp-wx-chip-symbol', '', { 'aria-hidden': 'true' });
    const t = el('span', 'dp-wx-chip-temp');
    a.append(sym, t);
    wxViews.push(() => {
      const d = state.wx.data;
      if (!d || !d.current || document.getElementById('here-weather')) return a.classList.add('d-none');
      const l = label(d.current.code);
      sym.textContent = l.symbol; t.textContent = deg(d.current.temp);
      a.title = `目前位置：${l.label}，${deg(d.current.temp)}`;
      a.setAttribute('aria-label', a.title);
      a.classList.remove('d-none');
    });
    return a;
  }

  // 首頁的大天氣卡片
  function buildCard(box) {
    box.replaceChildren();
    const render = () => {
      box.replaceChildren();
      const { status, data } = state.wx;
      const title = el('div', 'dp-wx-title', '目前位置的天氣');
      if (status === 'ok' && data) {
        const c = data.current, l = label(c.code);
        const main = el('div', 'dp-wx-main');
        main.append(el('span', 'dp-wx-symbol', l.symbol, { 'aria-hidden': 'true' }), el('span', 'dp-wx-temp', deg(c.temp)));
        const side = el('div', 'dp-wx-side');
        side.append(el('div', 'dp-wx-label', data.place ? `${data.place}　${l.label}` : l.label));
        const t0 = data.days && data.days[0];
        const bits = [];
        if (c.feels !== null) bits.push(`體感 ${deg(c.feels)}`);
        if (t0 && t0.max !== null) bits.push(`今天 ${deg(t0.min)} – ${deg(t0.max)}`);
        if (t0 && t0.rain !== null) bits.push(`降雨機率 ${Math.round(t0.rain)}%`);
        side.append(el('div', 'dp-wx-detail', bits.join('　')));
        main.append(side);
        box.append(title, main);
        const next = (data.days || []).slice(1);
        if (next.length) {
          const row = el('div', 'dp-wx-next');
          next.forEach((d, i) => {
            const ll = label(d.code);
            const it = el('div', 'dp-wx-next-item');
            it.append(el('span', 'dp-wx-next-day', i === 0 ? '明天' : '後天'), el('span', '', ll.symbol, { 'aria-hidden': 'true' }), el('span', '', `${deg(d.min)} – ${deg(d.max)}`), el('span', 'dp-wx-next-label', ll.label));
            row.append(it);
          });
          box.append(row);
        }
        if (data.provider === 'met') box.append(el('div', 'dp-wx-privacy', '天氣資料：挪威氣象局 MET Norway（備援來源）'));
        if (status === 'ok' && state.wx.refreshing) box.append(el('div', 'dp-wx-note', '更新中…'));
        return;
      }
      box.append(title);
      if (status === 'loading' || status === 'idle') return box.append(el('div', 'dp-wx-note', '正在取得位置與天氣…'));
      const msg = {
        ask: '想隨時看到你所在地的天氣嗎？按下按鈕後，瀏覽器會詢問是否允許取得位置。',
        denied: '位置權限被關閉了。到瀏覽器網址列旁的網站設定，把「位置」改為允許後，再按「重試」。',
        error: '暫時取不到你的位置，請稍後再試，或改輸入城市名稱。',
        unavailable: '瀏覽器無法判斷你的位置（電腦沒有開啟定位服務，或沒有網路定位時常見）。可以改輸入城市名稱。',
        timeout: '取得位置逾時。請重試，或改輸入城市名稱。',
        server: '已取得位置，但天氣服務暫時沒有回應，請稍後再試。',
        nocity: '找不到這個城市，請換個寫法（例如「台北」或「Taipei」）。',
        unsupported: '這個瀏覽器不支援定位，所以無法顯示目前位置的天氣。',
      }[status];
      box.append(el('div', 'dp-wx-note', msg));
      if (status === 'server' && data && data.detail) box.append(el('div', 'dp-wx-privacy', `原因：${data.detail}`));
      if (status !== 'unsupported') {
        const b = el('button', 'btn btn-dp btn-sm mt-2', status === 'ask' ? '顯示目前位置的天氣' : '重試', { type: 'button' });
        b.addEventListener('click', locate);
        box.append(b);
      }
      if (status !== 'unsupported' && status !== 'ask' && status !== 'server') {
        const form = el('form', 'd-flex gap-2 mt-2');
        const inp = el('input', 'form-control form-control-sm', '', { type: 'text', maxlength: '60', placeholder: '輸入城市，例如：台北', 'aria-label': '城市名稱' });
        const go = el('button', 'btn btn-outline-secondary btn-sm', '查詢', { type: 'submit' });
        form.append(inp, go);
        form.addEventListener('submit', (e) => { e.preventDefault(); fetchCity(inp.value); });
        box.append(form);
      }
      box.append(el('div', 'dp-wx-privacy', '只會把約略位置（約 10 公里的精度）交給後端查詢天氣，不會儲存。'));
    };
    wxViews.push(render);
    render();
  }

  // ================= 帳號 =================
  function avatarNode(u, cls) {
    const wrap = el('span', cls);
    const letter = (u.name || u.email || '?').trim().charAt(0).toUpperCase();
    const fb = el('span', 'dp-avatar-fallback-inner', letter);
    if (u.avatar) {
      const img = el('img', 'dp-avatar-img', '', { alt: '', referrerpolicy: 'no-referrer' });
      img.onerror = () => { img.remove(); wrap.append(fb); };
      img.src = u.avatar;
      wrap.append(img);
    } else wrap.append(fb);
    return wrap;
  }

  function applyUser() {
    document.querySelectorAll('[data-user-name]').forEach((n) => { n.textContent = state.user.name; });
    document.querySelectorAll('[data-user-email]').forEach((n) => { n.textContent = state.user.email; });
    document.dispatchEvent(new CustomEvent('dp:profile', { detail: state.user }));
  }

  // 圖片縮成 160×160（置中裁切）的 JPEG，控制在 36KB 內
  function resizeImage(file) {
    return new Promise((resolve, reject) => {
      if (!/^image\//.test(file.type)) return reject(new Error('type'));
      if (file.size > 10 * 1024 * 1024) return reject(new Error('big'));
      const fr = new FileReader();
      fr.onerror = () => reject(new Error('read'));
      fr.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('decode'));
        img.onload = () => {
          const S = 160, cv = document.createElement('canvas');
          cv.width = cv.height = S;
          const ctx = cv.getContext('2d');
          const side = Math.min(img.width, img.height);
          ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, S, S);
          ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, S, S);
          for (let q = 0.85; q >= 0.4; q -= 0.15) {
            const url = cv.toDataURL('image/jpeg', q);
            if ((url.length - 23) * 0.75 <= 36 * 1024) return resolve(url);
          }
          reject(new Error('big'));
        };
        img.src = fr.result;
      };
      fr.readAsDataURL(file);
    });
  }

  function openProfileDialog() {
    const u = state.user;
    const dlg = el('dialog', 'dp-dialog');
    dlg.append(el('h2', 'dp-dialog-title', '編輯個人資料'));

    let pending; // undefined 不變；字串 = 新頭像；null = 改回 Google 頭像
    const preview = el('div', 'dp-profile-preview');
    const drawPreview = () => {
      preview.replaceChildren();
      let shown = u.avatar;
      if (pending !== undefined) shown = pending === null ? (u.hasGoogleAvatar ? '__google__' : '') : pending;
      if (shown === '__google__') preview.append(el('span', 'dp-avatar-lg dp-avatar-lg-note', 'Google 頭像'));
      else preview.append(avatarNode({ name: input.value || u.name, email: u.email, avatar: shown }, 'dp-avatar-lg'));
    };

    const file = el('input', 'd-none', '', { type: 'file', accept: 'image/*' });
    const upload = el('button', 'btn btn-dp-outline btn-sm', '上傳照片', { type: 'button' });
    const reset = el('button', 'btn btn-dp-outline btn-sm', '改用 Google 頭像', { type: 'button' });
    const err = el('p', 'dp-dialog-error d-none', '', { role: 'alert' });
    const showErr = (m) => { err.textContent = m; err.classList.toggle('d-none', !m); };

    upload.addEventListener('click', () => file.click());
    file.addEventListener('change', async () => {
      const f = file.files && file.files[0];
      file.value = '';
      if (!f) return;
      showErr('');
      try { pending = await resizeImage(f); drawPreview(); updateReset(); }
      catch (e) { showErr(e.message === 'big' ? '圖片太大，請換一張較小的圖片。' : '無法讀取這個檔案，請換一張 JPG、PNG 或 WebP 圖片。'); }
    });
    reset.addEventListener('click', () => { pending = null; drawPreview(); updateReset(); });
    const updateReset = () => { reset.classList.toggle('d-none', !(u.hasGoogleAvatar && (pending === undefined ? u.avatarCustom : pending !== null))); };

    const actions0 = el('div', 'd-flex flex-wrap gap-2');
    actions0.append(upload, reset, file);
    const left = el('div', 'dp-profile-avatar-col');
    left.append(preview, actions0);

    const nameLabel = el('label', 'form-label small mb-1', '顯示名稱', { for: 'dp-profile-name' });
    const input = el('input', 'form-control', '', { id: 'dp-profile-name', type: 'text', maxlength: '30', autocomplete: 'off' });
    input.value = u.name;
    input.addEventListener('input', () => { if (pending === undefined && !u.avatar) drawPreview(); });
    const hint = el('div', 'form-text', '其他成員會看到這個名稱。最多 30 個字。');
    const email = el('div', 'text-muted-dp small mt-3', `登入帳號：${u.email}（由 Google 提供，無法在這裡修改）`);
    const right = el('div', 'flex-grow-1');
    right.append(nameLabel, input, hint, email);

    const body = el('div', 'dp-profile-body');
    body.append(left, right);
    dlg.append(body, err);

    const cancel = el('button', 'btn btn-dp-outline btn-sm', '取消', { type: 'button' });
    const save = el('button', 'btn btn-dp btn-sm', '儲存', { type: 'button' });
    dlg.append(el('div', 'dp-dialog-actions')); dlg.lastChild.append(cancel, save);

    const close = () => { dlg.close(); dlg.remove(); };
    cancel.addEventListener('click', close);
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    save.addEventListener('click', async () => {
      showErr('');
      const name = input.value.replace(/\s+/g, ' ').trim();
      if (!name) return showErr('請輸入顯示名稱。');
      const patch = {};
      if (name !== u.name) patch.name = name;
      if (pending !== undefined) patch.avatar = pending;
      if (!Object.keys(patch).length) return close();
      save.disabled = true; save.textContent = '儲存中…';
      const res = await api('/api/users/me', { method: 'PATCH', body: JSON.stringify(patch) });
      if (res.status === 401) return location.replace('/login.html');
      if (res.ok && res.data && res.data.user) {
        state.user = res.data.user; renderAccount(); applyUser(); close();
      } else {
        save.disabled = false; save.textContent = '儲存';
        showErr((res.data && res.data.message) || '儲存失敗，請稍後再試。你的資料沒有被更改。');
      }
    });

    document.body.append(dlg);
    drawPreview(); updateReset();
    dlg.showModal();
    input.focus(); input.select();
  }

  let accountBox = null;
  function renderAccount() {
    if (!accountBox || !state.user) return;
    const u = state.user;
    accountBox.replaceChildren();
    const btn = el('button', 'dp-avatar-btn', '', { type: 'button', 'aria-haspopup': 'true', 'aria-expanded': 'false', 'aria-label': `帳號選單（${u.name}）` });
    btn.append(avatarNode(u, 'dp-avatar-sm'));
    const panel = el('div', 'dp-account-panel d-none', '', { role: 'menu' });
    const head = el('div', 'dp-account-head');
    const who = el('div', 'dp-account-who');
    who.append(el('div', 'dp-account-name', u.name), el('div', 'dp-account-email', u.email));
    head.append(avatarNode(u, 'dp-avatar-sm'), who);
    const edit = el('button', 'dp-account-item', '編輯名稱與頭像', { type: 'button', role: 'menuitem' });
    const out = el('button', 'dp-account-item', '登出', { type: 'button', role: 'menuitem' });
    panel.append(head, edit, out);
    accountBox.append(btn, panel);

    const setOpen = (v) => { panel.classList.toggle('d-none', !v); btn.setAttribute('aria-expanded', String(v)); };
    btn.addEventListener('click', (e) => { e.stopPropagation(); setOpen(panel.classList.contains('d-none')); });
    panel.addEventListener('click', (e) => e.stopPropagation());
    document.addEventListener('click', () => setOpen(false));
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !panel.classList.contains('d-none')) { setOpen(false); btn.focus(); } });
    edit.addEventListener('click', () => { setOpen(false); openProfileDialog(); });
    out.addEventListener('click', async () => { await api('/api/auth/logout', { method: 'POST' }); location.replace('/login.html'); });
  }

  // ================= 啟動 =================
  async function init() {
    const container = document.querySelector('.dp-navbar .container');
    if (container) {
      const right = el('div', 'dp-nav-right');
      Array.from(container.children).slice(1).forEach((c) => right.append(c)); // 保留頁面原有的「返回」按鈕
      right.append(buildChip());
      accountBox = el('div', 'dp-account');
      right.append(accountBox);
      container.append(right);
    }
    const card = document.getElementById('here-weather');
    if (card) buildCard(card);
    initWeather();

    const res = await api('/api/users/me');
    if (res.ok && res.data && res.data.user) { state.user = res.data.user; renderAccount(); applyUser(); }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
