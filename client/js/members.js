(async function () {
  const $ = (id) => document.getElementById(id);
  const id = new URLSearchParams(location.search).get('id');
  const notFound = () => $('not-found').classList.remove('d-none');
  if (!id) return notFound();
  const base = `/api/trips/${encodeURIComponent(id)}`;

  const tripRes = await apiFetch(base);
  if (tripRes.status === 401) return location.replace('/login.html');
  if (!tripRes.ok || !tripRes.data.ok || tripRes.data.trip.role !== 'Owner') return notFound(); // 後端另有權限檢查，這裡只是顯示
  $('trip-title').textContent = tripRes.data.trip.title;
  document.title = `成員與申請管理 | ${tripRes.data.trip.title}`;
  $('back-link').href = `/trip.html?id=${encodeURIComponent(id)}`;
  $('content').classList.remove('d-none');

  function flash(text, kind) {
    const el = $('flash');
    el.className = `alert alert-${kind || 'info'} py-2 small`;
    el.textContent = text;
  }

  const SHARE_TEXT = {
    granted: ['試算表：已授權', 'text-bg-success'],
    failed: ['試算表：授權失敗', 'text-bg-danger'],
    revoke_failed: ['試算表：移除失敗', 'text-bg-danger'],
    none: ['', ''],
  };
  const CODE_TEXT = {
    AUTH_REVOKED: '你的 Google 授權已失效，請回旅行頁重新授權',
    NOT_FOUND: '找不到試算表',
    PERMISSION_DENIED: 'Google 拒絕了這個操作',
    UNKNOWN: '未知錯誤',
  };

  // ---- 邀請連結 ----
  async function loadInvite() {
    const area = $('invite-area');
    const res = await apiFetch(`${base}/invite`);
    area.replaceChildren();
    if (!res.ok) return area.appendChild(h('div', { class: 'text-muted-dp small', text: '無法載入邀請連結。' }));
    if (res.data.enabled) {
      const url = `${location.origin}/dashboard.html?invite=${res.data.token}`;
      const input = h('input', { class: 'form-control form-control-sm', attrs: { readonly: 'readonly', value: url, 'aria-label': '邀請連結' } });
      const copy = h('button', { class: 'btn btn-dp btn-sm', text: '複製', attrs: { type: 'button' } });
      copy.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(url); copy.textContent = '已複製'; } catch (e) { input.select(); }
        setTimeout(() => (copy.textContent = '複製'), 1500);
      });
      const regen = h('button', { class: 'btn btn-dp-outline btn-sm', text: '重新產生', attrs: { type: 'button' } });
      regen.addEventListener('click', async () => {
        if (!confirm('重新產生後，舊的邀請連結會立即失效。確定嗎？')) return;
        await apiFetch(`${base}/invite`, { method: 'POST' }); loadInvite();
      });
      const off = h('button', { class: 'btn btn-dp-outline btn-sm', text: '停用', attrs: { type: 'button' } });
      off.addEventListener('click', async () => {
        if (!confirm('停用後，任何人都無法再用邀請連結申請加入。已送出的申請仍可審核。')) return;
        await apiFetch(`${base}/invite`, { method: 'DELETE' }); loadInvite();
      });
      area.append(
        h('div', { class: 'small text-muted-dp mb-2', text: '把連結傳給朋友。對方登入並送出申請後，必須由你核准才能加入。' }),
        h('div', { class: 'd-flex gap-2 mb-2' }, [input, copy]),
        h('div', { class: 'd-flex gap-2' }, [regen, off])
      );
    } else {
      if (res.data.broken) area.appendChild(h('div', { class: 'alert alert-warning py-2 small', text: '原本的連結無法還原（可能更換過加密金鑰），請重新產生。' }));
      area.appendChild(h('div', { class: 'small text-muted-dp mb-2', text: '目前沒有啟用邀請連結。' }));
      const on = h('button', { class: 'btn btn-dp btn-sm', text: '產生邀請連結', attrs: { type: 'button' } });
      on.addEventListener('click', async () => { await apiFetch(`${base}/invite`, { method: 'POST' }); loadInvite(); });
      area.appendChild(on);
    }
  }

  // ---- 成員 ----
  function memberRow(m, revoked) {
    const row = h('div', { class: 'd-flex flex-wrap align-items-center gap-2 py-2 border-bottom' });
    row.appendChild(h('div', { class: 'flex-grow-1' }, [
      h('div', { class: 'fw-medium', text: m.name }),
      h('div', { class: 'small text-muted-dp', text: m.email }),
    ]));
    row.appendChild(h('span', { class: `role-badge role-${m.role.toLowerCase()}`, text: roleLabel(m.role) }));
    const [txt, cls] = SHARE_TEXT[m.sheetShare] || ['', ''];
    if (txt) row.appendChild(h('span', { class: `badge ${cls}`, text: txt, attrs: { title: CODE_TEXT[m.sheetShareError] || m.sheetShareError || '' } }));

    const retry = h('button', { class: 'btn btn-dp-outline btn-sm', text: '重試', attrs: { type: 'button' } });
    retry.addEventListener('click', async () => {
      retry.disabled = true;
      const r = await apiFetch(`${base}/members/${encodeURIComponent(m.id)}/retry-share`, { method: 'POST' });
      flash(r.ok && r.data.sheet && !String(r.data.sheet.status).includes('failed') ? '已重試完成。' : '重試後仍失敗，請查看原因或使用「檢查並同步」。', r.ok ? 'info' : 'warning');
      load();
    });
    if (m.sheetShare === 'failed' || m.sheetShare === 'revoke_failed') row.appendChild(retry);

    if (m.role !== 'Owner' && !revoked) {
      const sel = h('select', { class: 'form-select form-select-sm', attrs: { 'aria-label': '角色', style: 'width:auto' } });
      sel.append(h('option', { text: '檢視者', attrs: { value: 'Viewer' } }), h('option', { text: '編輯者', attrs: { value: 'Editor' } }));
      sel.value = m.role;
      sel.addEventListener('change', async () => {
        const to = sel.value;
        if (!confirm(`將「${m.name}」改為${roleLabel(to)}？${to === 'Viewer' ? '會同時移除他在 Google Sheets 的編輯權限。' : '會授予他 Google Sheets 的編輯權限。'}`)) { sel.value = m.role; return; }
        sel.disabled = true;
        const r = await apiFetch(`${base}/members/${encodeURIComponent(m.id)}`, { method: 'PATCH', body: JSON.stringify({ role: to }) });
        if (!r.ok) flash('變更失敗，請稍後再試。', 'warning');
        else if (r.data.sheet && /failed/.test(r.data.sheet.status)) flash('角色已變更，但 Google 試算表權限同步失敗，請按該成員旁的「重試」。', 'warning');
        else flash('角色已更新。', 'success');
        load();
      });
      const rv = h('button', { class: 'btn btn-outline-danger btn-sm', text: '撤銷', attrs: { type: 'button' } });
      rv.addEventListener('click', async () => {
        if (!confirm(`確定撤銷「${m.name}」？他將立刻無法查看這個旅行，也會失去 Google Sheets 的所有權限，之後需重新申請。`)) return;
        rv.disabled = true;
        const r = await apiFetch(`${base}/members/${encodeURIComponent(m.id)}/revoke`, { method: 'POST' });
        if (!r.ok) flash('撤銷失敗，請稍後再試。', 'warning');
        else if (r.data.sheet && /failed/.test(r.data.sheet.status)) flash('已撤銷網站存取，但 Google 試算表權限尚未移除成功，請按「重試」或「檢查並同步」。', 'warning');
        else flash('已撤銷。', 'success');
        load();
      });
      row.append(sel, rv);
    } else if (m.role === 'Owner') {
      row.appendChild(h('span', { class: 'small text-muted-dp', text: '擁有者' }));
    }
    return row;
  }

  async function load() {
    const res = await apiFetch(`${base}/members/admin`);
    if (res.status === 401) return location.replace('/login.html');
    const box = $('members'); box.replaceChildren();
    const rbox = $('revoked'); rbox.replaceChildren();
    if (!res.ok || !res.data.ok) return box.appendChild(h('div', { class: 'text-muted-dp', text: '成員清單暫時無法載入。' }));
    res.data.members.forEach((m) => box.appendChild(memberRow(m, false)));
    $('revoked-wrap').classList.toggle('d-none', !res.data.revoked.length);
    res.data.revoked.forEach((m) => rbox.appendChild(memberRow(m, true)));
  }

  // ---- 對帳 ----
  $('sync-btn').addEventListener('click', async () => {
    const btn = $('sync-btn'); btn.disabled = true; btn.textContent = '檢查中…';
    const res = await apiFetch(`${base}/sync-permissions`, { method: 'POST' });
    btn.disabled = false; btn.textContent = '檢查並同步試算表權限';
    const box = $('sync-report'); box.replaceChildren(); box.classList.remove('d-none');
    if (!res.ok) { box.className = 'alert alert-warning py-2 small'; box.textContent = '同步失敗，請稍後再試。'; return; }
    const r = res.data.report;
    box.className = 'alert alert-info py-2 small';
    if (!r.connected) { box.textContent = '這個旅行尚未連結 Google Sheets，沒有權限需要同步。'; return; }
    if (r.error) { box.className = 'alert alert-warning py-2 small'; box.textContent = `無法讀取試算表權限：${CODE_TEXT[r.error] || r.error}`; return; }
    const li = [];
    const names = (a) => a.map((x) => x.name || x.email).join('、');
    if (r.granted.length) li.push(`已補發編輯權限：${names(r.granted)}`);
    if (r.removed.length) li.push(`已移除不該有的權限：${names(r.removed)}`);
    if (r.failed.length) li.push(`處理失敗：${names(r.failed)}（可稍後再試）`);
    if (r.unknown.length) li.push(`試算表上有不在成員名單的人：${r.unknown.map((u) => `${u.email}（${u.role}）`).join('、')}。網站不會自動移除，請到 Google Sheets 的「共用」確認。`);
    if (r.publicSharing.length) li.push('注意：試算表開啟了「知道連結的人」存取，任何人都可能看到行程，請到 Google Sheets 的「共用」關閉。');
    if (r.platform === 'repaired') li.push('平台帳號的權限遺失，已自動補回。');
    if (r.platform === 'failed') li.push('平台帳號的權限遺失且補回失敗，網站可能暫時無法讀取行程。');
    if (!li.length) li.push('權限與成員名單一致，沒有需要處理的項目。');
    li.forEach((t) => box.appendChild(h('div', { text: t })));
    load();
  });

  await Promise.all([
    loadInvite(),
    DPRequests.renderPending($('requests'), `${base}/requests`, { onChange: load }),
    load(),
  ]);
})();
