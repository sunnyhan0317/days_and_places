// Phase 6：邀請連結、加入申請（申請者與 Owner 兩邊共用）。畫面內容一律用 textContent 寫入。
// 這裡只處理「人」與「權限」，不提供任何行程內容的新增、修改、刪除。
const DPRequests = (function () {
  const KEY = 'dp_pending_invite';
  const TOKEN = /^[0-9a-f]{48}$/;
  const store = {
    get() { try { return sessionStorage.getItem(KEY); } catch (e) { return null; } },
    set(v) { try { sessionStorage.setItem(KEY, v); } catch (e) { /* 無痕模式等 */ } },
    del() { try { sessionStorage.removeItem(KEY); } catch (e) { /* ignore */ } },
  };

  const ERR = {
    INVITE_INVALID: '邀請連結或邀請碼無效、已停用或已失效，請向旅行的擁有者確認。',
    ALREADY_MEMBER: '你已經是這個旅行的成員。',
    ALREADY_PENDING: '你已經送出申請，請等待擁有者審核。',
    RATE_LIMITED: '嘗試次數過多，請 10 分鐘後再試。',
    ALREADY_REVIEWED: '這筆申請已經被處理過了。',
    TOO_MANY: '待審核的申請過多，請等待部分申請被處理。',
  };
  const errText = (res, fallback) => (res.data && (ERR[res.data.code] || res.data.message)) || fallback;

  function toast(box, text, kind) {
    const el = h('div', { class: `alert alert-${kind || 'info'} py-2 small mb-2`, text });
    box.prepend(el);
    setTimeout(() => el.remove(), 6000);
  }

  // ---- 申請者：從邀請連結進入 ----
  async function initInvite(box, onJoined) {
    const q = new URLSearchParams(location.search).get('invite');
    let token = q && TOKEN.test(q) ? q : store.get();
    if (q) history.replaceState(null, '', location.pathname); // 立刻把邀請碼從網址列拿掉
    if (!token || !TOKEN.test(token)) return;
    store.del();
    return showInvite(box, `/api/invites/${token}`);
  }

  // 顯示邀請卡片並處理申請。base 是 /api/invites/<連結碼> 或 /api/invites/code/<邀請碼>
  async function showInvite(box, base) {
    const res = await apiFetch(base);
    box.classList.remove('d-none');
    box.replaceChildren();
    const card = h('div', { class: 'dp-card p-4' });
    box.appendChild(card);

    if (!res.ok) {
      card.appendChild(h('div', { class: 'alert alert-warning mb-0', text: errText(res, '無法讀取邀請連結，請稍後再試。') }));
      return;
    }
    const { state, trip } = res.data;
    card.appendChild(h('h2', { class: 'dp-section-title', text: '你收到一份旅行邀請' }));
    card.appendChild(h('div', { class: 'h5', text: trip.title }));
    card.appendChild(h('div', { class: 'trip-meta', text: `${trip.destination}｜${formatDateRange(trip.startDate, trip.endDate)}` }));
    card.appendChild(h('div', { class: 'trip-meta mb-3', text: `擁有者：${trip.ownerName}` }));

    if (state === 'member') {
      card.appendChild(h('div', { class: 'mb-2', text: '你已經是這個旅行的成員。' }));
      card.appendChild(h('a', { class: 'btn btn-dp btn-sm', text: '前往旅行', attrs: { href: `/trip.html?id=${encodeURIComponent(res.data.tripId)}` } }));
    } else if (state === 'pending') {
      card.appendChild(h('div', { class: 'alert alert-info mb-0', text: '你已經送出申請，請等待擁有者審核。' }));
    } else {
      if (state === 'revoked_can_reapply') card.appendChild(h('div', { class: 'small text-muted-dp mb-2', text: '你先前的成員資格已被撤銷，需要重新申請。' }));
      const msg = h('textarea', { class: 'form-control mb-2', attrs: { rows: '2', maxlength: '200', placeholder: '附註（選填，最多 200 字）：讓擁有者知道你是誰' } });
      const btn = h('button', { class: 'btn btn-dp btn-sm', text: '送出加入申請', attrs: { type: 'button' } });
      const out = h('div', { class: 'mt-2' });
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        const r = await apiFetch(`${base}/requests`, { method: 'POST', body: JSON.stringify({ message: msg.value }) });
        if (r.status === 401) return location.replace('/login.html');
        if (r.ok || (r.data && r.data.code === 'ALREADY_PENDING')) {
          card.replaceChildren(h('div', { class: 'alert alert-success mb-0', text: '申請已送出！擁有者核准後，旅行會出現在「我加入的旅行計畫」。' }));
          loadMine();
          return;
        }
        btn.disabled = false;
        out.replaceChildren(h('div', { class: 'alert alert-warning mb-0 py-2', text: errText(r, '送出失敗，請稍後再試。') }));
      });
      card.append(msg, btn, out);
    }
    function loadMine() { const s = document.getElementById('my-requests-section'); if (s) renderMine(s, document.getElementById('my-requests')); }
  }

  // ---- 申請者：我送出的申請 ----
  async function renderMine(section, box) {
    const res = await apiFetch('/api/users/me/requests');
    if (!res.ok || !res.data.ok || !res.data.requests.length) return section.classList.add('d-none');
    section.classList.remove('d-none');
    box.replaceChildren();
    res.data.requests.forEach((r) => {
      const row = h('div', { class: 'dp-card p-3 mb-2 d-flex justify-content-between align-items-center flex-wrap gap-2' });
      row.appendChild(h('div', {}, [h('strong', { text: r.tripTitle }), h('span', { class: 'trip-meta ms-2', text: r.tripDestination })]));
      row.appendChild(h('span', { class: `badge ${r.status === 'Pending' ? 'text-bg-secondary' : 'text-bg-light border'}`, text: r.status === 'Pending' ? '等待審核' : '已被拒絕' }));
      box.appendChild(row);
    });
  }

  // ---- Owner：審核加入申請 ----
  function requestCard(r, opts, refresh, box) {
    const card = h('div', { class: 'dp-card p-3 mb-2' });
    const who = r.user ? `${r.user.name}（${r.user.email}）` : '（帳號已不存在）';
    card.appendChild(h('div', { class: 'fw-medium', text: who }));
    if (opts.showTrip) card.appendChild(h('div', { class: 'trip-meta', text: `申請加入：${r.tripTitle}` }));
    card.appendChild(h('div', { class: 'small text-muted-dp', text: `送出時間：${new Date(r.createdAt).toLocaleString('zh-TW')}` }));
    if (r.message) card.appendChild(h('div', { class: 'small mt-1', text: `附註：${r.message}` }));

    const roleSel = h('select', { class: 'form-select form-select-sm', attrs: { 'aria-label': '授予角色', style: 'width:auto' } });
    roleSel.append(h('option', { text: '檢視者（唯讀）', attrs: { value: 'Viewer' } }), h('option', { text: '編輯者（可編輯 Google Sheets）', attrs: { value: 'Editor' } }));
    const ok = h('button', { class: 'btn btn-dp btn-sm', text: '核准', attrs: { type: 'button' } });
    const no = h('button', { class: 'btn btn-dp-outline btn-sm', text: '拒絕', attrs: { type: 'button' } });
    const bar = h('div', { class: 'd-flex flex-wrap gap-2 mt-2 align-items-center' }, [roleSel, ok, no]);
    card.appendChild(bar);

    const base = `/api/trips/${encodeURIComponent(r.tripId)}/requests/${encodeURIComponent(r.id)}`;
    async function act(kind) {
      ok.disabled = no.disabled = true;
      if (kind === 'approve' && roleSel.value === 'Editor') {
        const yes = await confirmDialog({
          title: `核准 ${r.user ? r.user.name : '這位使用者'} 為編輯者？`,
          body: ['編輯者會取得這份 Google 試算表的編輯權限，可以新增、修改、刪除行程內容。', '如果只想讓對方查看行程，請改選「檢視者」。'],
          confirmText: '核准為編輯者',
        });
        if (!yes) { ok.disabled = no.disabled = false; return; }
      }
      const res = await apiFetch(`${base}/${kind}`, { method: 'POST', body: JSON.stringify({ role: roleSel.value }) });
      if (res.status === 401) return location.replace('/login.html');
      if (!res.ok) { toast(box, errText(res, '操作失敗，請稍後再試。'), 'warning'); ok.disabled = no.disabled = false; if (res.status === 409) refresh(); return; }
      if (kind === 'approve' && res.data.sheet && res.data.sheet.status === 'failed') {
        await noticeDialog({ title: '已核准，但試算表權限尚未授予', body: ['對方已經成為成員（網站權限已生效），但 Google 試算表的編輯權限沒能授予成功。', '請到「成員與申請管理」，在該成員旁按「重試」。'] });
      }
      refresh();
      if (opts.onChange) opts.onChange();
    }
    ok.addEventListener('click', () => act('approve'));
    no.addEventListener('click', async () => {
      const yes = await confirmDialog({ title: '拒絕這筆申請？', body: [`${r.user ? r.user.name : '對方'} 不會收到通知，但之後仍可以用邀請連結重新申請。`], confirmText: '拒絕', danger: true });
      if (yes) act('reject');
    });
    return card;
  }

  async function renderPending(box, url, opts = {}) {
    async function refresh() {
      const res = await apiFetch(url);
      if (res.status === 401) return location.replace('/login.html');
      box.replaceChildren();
      if (!res.ok || !res.data.ok) return box.appendChild(h('div', { class: 'dp-empty', text: '申請清單暫時無法載入。' }));
      if (!res.data.requests.length) return box.appendChild(h('div', { class: 'dp-empty', text: '目前沒有待處理的申請。' }));
      res.data.requests.forEach((r) => box.appendChild(requestCard(r, opts, refresh, box)));
    }
    await refresh();
    return refresh;
  }

  // ---- 申請者：輸入邀請碼 ----
  function initCodeEntry(form, input, box) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const code = input.value.replace(/[\s-]/g, '').toUpperCase();
      if (code.length !== 8) { box.classList.remove('d-none'); box.replaceChildren(h('div', { class: 'alert alert-warning mb-0', text: '邀請碼共 8 碼，格式像 ABCD-2345。' })); return; }
      await showInvite(box, `/api/invites/code/${encodeURIComponent(code)}`);
      box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  }

  return { initInvite, initCodeEntry, renderPending, renderMine };
})();
