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
        if (!(await confirmDialog({ title: '重新產生邀請？', body: ['舊的邀請連結和邀請碼會立刻失效，已經傳出去的就不能用了。', '已經送出的申請不受影響。'], confirmText: '重新產生' }))) return;
        await apiFetch(`${base}/invite`, { method: 'POST' }); loadInvite();
      });
      const off = h('button', { class: 'btn btn-dp-outline btn-sm', text: '停用', attrs: { type: 'button' } });
      off.addEventListener('click', async () => {
        if (!(await confirmDialog({ title: '停用邀請？', body: ['任何人都無法再用邀請連結或邀請碼申請加入。', '已經送出的申請仍可審核，之後也可以重新產生邀請。'], confirmText: '停用' }))) return;
        await apiFetch(`${base}/invite`, { method: 'DELETE' }); loadInvite();
      });
      const codeBox = h('div', { class: 'invite-code', text: res.data.code, attrs: { 'aria-label': '邀請碼' } });
      const copyCode = h('button', { class: 'btn btn-dp btn-sm', text: '複製邀請碼', attrs: { type: 'button' } });
      copyCode.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(res.data.code); copyCode.textContent = '已複製'; } catch (e) { /* 無法使用剪貼簿時，使用者仍可手動選取 */ }
        setTimeout(() => (copyCode.textContent = '複製邀請碼'), 1500);
      });
      area.append(
        h('div', { class: 'small text-muted-dp mb-2', text: '把連結或邀請碼傳給朋友。對方登入並送出申請後，必須由你核准才能加入。連結與邀請碼同時有效，重新產生或停用時會一起失效。' }),
        h('div', { class: 'small mb-1', text: '邀請碼（在個人首頁輸入）' }),
        h('div', { class: 'd-flex align-items-center gap-3 flex-wrap mb-3' }, [codeBox, copyCode]),
        h('div', { class: 'small mb-1', text: '邀請連結' }),
        h('div', { class: 'd-flex gap-2 mb-3' }, [input, copy]),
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
        if (!(await confirmDialog({ title: `把「${m.name}」改為${roleLabel(to)}？`, body: [to === 'Viewer' ? '他在 Google Sheets 的編輯權限會立刻被移除，之後只能在網站查看行程。' : '他會取得這份 Google 試算表的編輯權限，可以新增、修改、刪除行程內容。'], confirmText: `改為${roleLabel(to)}` }))) { sel.value = m.role; return; }
        sel.disabled = true;
        const r = await apiFetch(`${base}/members/${encodeURIComponent(m.id)}`, { method: 'PATCH', body: JSON.stringify({ role: to }) });
        if (!r.ok) flash('變更失敗，請稍後再試。', 'warning');
        else if (r.data.sheet && /failed/.test(r.data.sheet.status)) flash('角色已變更，但 Google 試算表權限同步失敗，請按該成員旁的「重試」。', 'warning');
        else flash('角色已更新。', 'success');
        load(); loadActivity(false);
      });
      const rv = h('button', { class: 'btn btn-outline-danger btn-sm', text: '撤銷', attrs: { type: 'button' } });
      rv.addEventListener('click', async () => {
        if (!(await confirmDialog({ title: `撤銷「${m.name}」？`, body: ['他會立刻無法查看這個旅行，也會失去 Google Sheets 的所有權限。', '之後如果要回來，必須重新申請並由你核准。'], confirmText: '撤銷', danger: true }))) return;
        rv.disabled = true;
        const r = await apiFetch(`${base}/members/${encodeURIComponent(m.id)}/revoke`, { method: 'POST' });
        if (!r.ok) flash('撤銷失敗，請稍後再試。', 'warning');
        else if (r.data.sheet && /failed/.test(r.data.sheet.status)) flash('已撤銷網站存取，但 Google 試算表權限尚未移除成功，請按「重試」或「檢查並同步」。', 'warning');
        else flash('已撤銷。', 'success');
        load(); loadActivity(false);
      });
      const tr = h('button', { class: 'btn btn-dp-outline btn-sm', text: '轉移擁有權', attrs: { type: 'button' } });
      tr.addEventListener('click', () => transfer(m));
      row.append(sel, tr, rv);
    } else if (revoked) {
      row.appendChild(h('span', { class: 'small text-muted-dp', text: m.revokedReason === 'left' ? '自行退出' : '已被撤銷' }));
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

  // ---- 轉移擁有權 ----
  async function transfer(m) {
    const yes = await confirmDialog({
      title: `把擁有權轉移給「${m.name}」？`,
      body: [
        '轉移後，你會變成編輯者，也無法再管理成員、邀請連結與封存旅行。',
        '因為 Google 試算表在你的 Google Drive，只有檔案擁有者能管理分享權限，所以轉移時會移除所有成員在這份試算表上的權限，並解除網站與試算表的連結（試算表本身不會被刪除，也不會被封存）。',
        `轉移後，${m.name} 要用自己的 Google 帳號重新建立或連結試算表，編輯者的權限才會自動補發。如需沿用現有行程，請先在 Google Sheets 複製一份給他。`,
      ],
      confirmText: '轉移擁有權',
      danger: true,
      requireText: tripRes.data.trip.title,
    });
    if (!yes) return;
    const r = await apiFetch(`${base}/transfer`, { method: 'POST', body: JSON.stringify({ memberId: m.id, confirmTitle: tripRes.data.trip.title }) });
    if (!r.ok) return flash(r.data && r.data.message ? r.data.message : '轉移失敗，請稍後再試。', 'warning');
    const w = warningsText(r.data.warnings);
    await noticeDialog({ title: `擁有權已轉移給 ${m.name}`, body: ['接下來請 ' + m.name + ' 重新建立或連結 Google 試算表。', w].filter(Boolean) });
    location.replace('/dashboard.html');
  }

  // ---- 活動紀錄 ----
  const ACTIVITY_TEXT = {
    'trip.create': (e) => `${e.actor} 建立了旅行`,
    'trip.archive': (e) => `${e.actor} 封存了旅行`,
    'trip.archive.sheet': (e) => `${e.actor} 封存時處理了試算表${e.meta.warnings ? '（部分項目需要手動處理）' : ''}`,
    'trip.restore': (e) => `${e.actor} 還原了旅行`,
    'trip.delete': (e) => `${e.actor} 永久刪除了旅行`,
    'trip.transfer': (e) => `${e.actor} 把擁有權轉移給 ${e.target}`,
    'datasource.create': (e) => `${e.actor} 建立並連結了試算表`,
    'datasource.unlink': (e) => `${e.actor} 解除了試算表連結`,
    'datasource.upgrade': (e) => `${e.actor} 升級了試算表欄位`,
    'google.connect': (e) => `${e.actor} 完成了 Google Sheets 授權`,
    'google.disconnect': (e) => `${e.actor} 撤銷了 Google Sheets 授權`,
    'invite.create': (e) => `${e.actor} 產生了邀請連結與邀請碼`,
    'invite.disable': (e) => `${e.actor} 停用了邀請`,
    'join.request': (e) => `${e.actor} 申請加入${e.meta.reapply ? '（重新申請）' : ''}`,
    'join.approve': (e) => `${e.actor} 核准 ${e.target} 加入，角色：${roleLabel(e.meta.role)}`,
    'join.reject': (e) => `${e.actor} 拒絕了 ${e.target || '一筆申請'}`,
    'member.role': (e) => `${e.actor} 把 ${e.target} 從${roleLabel(e.meta.from)}改為${roleLabel(e.meta.to)}`,
    'member.revoke': (e) => `${e.actor} 撤銷了 ${e.target}`,
    'member.leave': (e) => `${e.actor} 退出了旅行`,
    'sheet.sync': (e) => `${e.actor} 同步了試算表權限`,
  };
  function activityText(e) {
    const fn = ACTIVITY_TEXT[e.action];
    if (fn) return fn(e);
    const m = /^sheet\.(grant|revoke)\.(\w+)$/.exec(e.action);
    if (m) {
      const ok = ['granted', 'revoked', 'no_datasource'].includes(m[2]);
      return `試算表權限${m[1] === 'grant' ? '授予' : '移除'}${ok ? '完成' : '失敗'}${e.target ? '：' + e.target : ''}`;
    }
    return '其他操作';
  }

  let nextCursor = null;
  async function loadActivity(more) {
    const q = more && nextCursor ? `?before=${encodeURIComponent(nextCursor)}` : '';
    const res = await apiFetch(`${base}/activity${q}`);
    const box = $('activity');
    if (!more) box.replaceChildren();
    if (!res.ok || !res.data.ok) return box.appendChild(h('div', { class: 'text-muted-dp small', text: '活動紀錄暫時無法載入。' }));
    if (!more && !res.data.entries.length) box.appendChild(h('div', { class: 'dp-empty', text: '還沒有任何活動紀錄。' }));
    res.data.entries.forEach((e) => {
      box.appendChild(h('div', { class: 'activity-row' }, [
        h('span', { class: 'activity-time', text: new Date(e.at).toLocaleString('zh-TW', { hour12: false }) }),
        h('span', { text: activityText(e) }),
      ]));
    });
    nextCursor = res.data.next;
    $('activity-more').classList.toggle('d-none', !res.data.hasMore);
  }
  $('activity-more').addEventListener('click', () => loadActivity(true));

  // ---- 對帳 ----
  $('sync-btn').addEventListener('click', async () => {
    const sure = await confirmDialog({
      title: '檢查並同步試算表權限？',
      body: ['系統會比對 Google 試算表上的實際權限和成員名單：補發編輯者遺失的權限，移除檢視者與已撤銷成員多出來的權限。', '名單以外的人只會回報，不會被自動移除。'],
      confirmText: '開始同步',
    });
    if (!sure) return;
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
    DPRequests.renderPending($('requests'), `${base}/requests`, { onChange: () => { load(); loadActivity(false); } }),
    load(),
    loadActivity(false),
  ]);
})();
