// 共用工具。所有畫面內容一律用 textContent 寫入，避免 XSS。
function h(tag, opts = {}, children = []) {
  const el = document.createElement(tag);
  if (opts.class) el.className = opts.class;
  if (opts.text !== undefined) el.textContent = opts.text;
  if (opts.attrs) for (const [k, v] of Object.entries(opts.attrs)) el.setAttribute(k, v);
  for (const c of children) el.appendChild(c);
  return el;
}

// ---- 封面圖片：在瀏覽器先縮圖壓縮，再上傳（後端會再檢查格式與大小）----
const COVER_MAX_SIDE = 1600;
async function resizeImageToBlob(file) {
  if (!file || !/^image\/(jpeg|png|webp|heic|heif|gif|bmp)$/i.test(file.type || '')) throw new Error('請選擇圖片檔（JPG、PNG、WebP）。');
  if (file.size > 25 * 1024 * 1024) throw new Error('圖片檔案太大（超過 25 MB），請換一張。');
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (e) { throw new Error('這個圖片格式瀏覽器無法讀取，請改用 JPG 或 PNG。'); }
  const scale = Math.min(1, COVER_MAX_SIDE / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff'; // PNG 透明背景轉 JPEG 時用白色，避免變黑
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  if (bmp.close) bmp.close();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82));
  if (!blob) throw new Error('圖片處理失敗，請換一張再試。');
  return blob;
}
async function uploadCover(tripId, file) {
  const blob = await resizeImageToBlob(file);
  const res = await fetch(`/api/trips/${encodeURIComponent(tripId)}/cover`, { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'image/jpeg' }, body: blob });
  let data = null;
  try { data = await res.json(); } catch (e) { /* 非 JSON */ }
  if (res.status === 401) { location.replace('/login.html'); throw new Error('登入已過期'); }
  if (!res.ok || !data || !data.ok) throw new Error((data && data.message) || '上傳失敗，請稍後再試。');
  return data.coverUrl;
}

// 載入中圖示（Uiverse.io by Nawsome 的倉鼠跑輪，樣式在 /css/loader.css）。size: 'sm' 為小尺寸
function loadingBlock(text, size) {
  const wrap = h('div', { class: `dp-loading${size ? ` dp-loading--${size}` : ''}`, attrs: { role: 'status', 'aria-live': 'polite' } });
  const hamster = h('div', { class: 'dph-wheel-and-hamster', attrs: { 'aria-hidden': 'true' } }, [
    h('div', { class: 'dph-wheel' }),
    h('div', { class: 'dph-hamster' }, [
      h('div', { class: 'dph-hamster__body' }, [
        h('div', { class: 'dph-hamster__head' }, [h('div', { class: 'dph-hamster__ear' }), h('div', { class: 'dph-hamster__eye' }), h('div', { class: 'dph-hamster__nose' })]),
        h('div', { class: 'dph-hamster__limb dph-hamster__limb--fr' }),
        h('div', { class: 'dph-hamster__limb dph-hamster__limb--fl' }),
        h('div', { class: 'dph-hamster__limb dph-hamster__limb--br' }),
        h('div', { class: 'dph-hamster__limb dph-hamster__limb--bl' }),
        h('div', { class: 'dph-hamster__tail' }),
      ]),
    ]),
    h('div', { class: 'dph-spoke' }),
  ]);
  wrap.appendChild(hamster);
  if (text) wrap.appendChild(h('div', { class: 'dp-loading-text', text }));
  return wrap;
}
// 整頁載入：在 <main> 最上面放一個，回傳關掉它的函式
function startPageLoading(text) {
  const main = document.querySelector('main');
  const el = loadingBlock(text || '載入中…', 'page');
  if (main) main.prepend(el);
  return () => el.remove();
}

const ROLE_LABEL = { Owner: '擁有者', Editor: '編輯者', Viewer: '檢視者' };
const roleLabel = (r) => ROLE_LABEL[r] || r;

function formatDateRange(start, end) {
  return `${start.replaceAll('-', '/')} – ${end.replaceAll('-', '/')}`;
}

function tripDays(start, end) {
  return Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400000) + 1;
}

const SHEET_STATUS_TEXT = {
  not_connected: '尚未連結',
  pending: '建立中',
  active: '已連結',
  not_found: '無法存取',
  schema_invalid: '格式錯誤',
  unreachable: '暫時無法讀取',
};
function sheetStatusText(status) {
  return `Google Sheets：${SHEET_STATUS_TEXT[status] || status}`;
}

function renderTripCard(trip, opts = {}) {
  const col = h('div', { class: 'col-12 col-md-6 col-lg-4' });
  const card = h('div', { class: 'dp-card trip-card h-100' });

  if (trip.coverUrl) {
    const img = h('img', { class: 'trip-cover', attrs: { alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' } });
    img.onerror = () => img.remove();
    img.src = trip.coverUrl;
    card.appendChild(img);
  }

  const body = h('div', { class: 'p-3 d-flex flex-column gap-2 flex-grow-1' });
  body.appendChild(h('div', {}, [h('span', { class: `role-badge role-${trip.role.toLowerCase()}`, text: roleLabel(trip.role) })]));

  const ph = DPJournal.phase(trip.startDate, trip.endDate, DPJournal.localToday());
  if (ph.phase !== 'unknown') body.appendChild(h('div', { class: `trip-phase trip-phase-${ph.phase}`, text: DPJournal.phaseText(ph) }));
  const title = h('h3', { class: 'h5 mb-0' });
  const link = h('a', { class: 'trip-title', text: trip.title, attrs: { href: `/trip.html?id=${encodeURIComponent(trip.id)}` } });
  title.appendChild(link);
  body.appendChild(title);

  body.appendChild(h('div', { class: 'trip-meta', text: trip.destination }));
  body.appendChild(h('div', { class: 'trip-meta', text: `${formatDateRange(trip.startDate, trip.endDate)}（${tripDays(trip.startDate, trip.endDate)} 天）` }));
  body.appendChild(h('div', { class: 'sheet-note', text: sheetStatusText(trip.sheetStatus) }));

  if (opts.onArchive) {
    const btn = h('button', { class: 'btn btn-sm btn-dp-outline mt-auto align-self-start', text: '封存' });
    btn.addEventListener('click', () => opts.onArchive(trip));
    body.appendChild(btn);
  }

  card.appendChild(body);
  col.appendChild(card);
  return col;
}

// 確認框（原生 <dialog>，不依賴 Bootstrap JS）。回傳 Promise<boolean>。
// opts: { title, body: string | string[], confirmText, cancelText, danger, requireText }
// requireText：使用者必須輸入完全相同的文字才能按下確認（用於永久刪除）
function confirmDialog(opts) {
  return new Promise((resolve) => {
    const dlg = h('dialog', { class: 'dp-dialog' });
    dlg.appendChild(h('h2', { class: 'dp-dialog-title', text: opts.title }));
    (Array.isArray(opts.body) ? opts.body : [opts.body]).forEach((t) => dlg.appendChild(h('p', { class: 'dp-dialog-text', text: t })));

    let input = null;
    if (opts.requireText) {
      dlg.appendChild(h('p', { class: 'dp-dialog-text mb-1', text: `請輸入「${opts.requireText}」以確認：` }));
      input = h('input', { class: 'form-control', attrs: { type: 'text', autocomplete: 'off', 'aria-label': '輸入旅行名稱確認' } });
      dlg.appendChild(input);
    }
    const cancel = h('button', { class: 'btn btn-dp-outline btn-sm', text: opts.cancelText || '取消', attrs: { type: 'button' } });
    const ok = h('button', { class: `btn btn-sm ${opts.danger ? 'btn-dp-danger' : 'btn-dp'}`, text: opts.confirmText || '確認', attrs: { type: 'button' } });
    if (input) {
      ok.disabled = true;
      input.addEventListener('input', () => { ok.disabled = input.value.trim() !== opts.requireText; });
    }
    dlg.appendChild(h('div', { class: 'dp-dialog-actions' }, [cancel, ok]));

    const done = (v) => { dlg.close(); dlg.remove(); resolve(v); };
    cancel.addEventListener('click', () => done(false));
    ok.addEventListener('click', () => done(true));
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); done(false); }); // Esc
    document.body.appendChild(dlg);
    dlg.showModal();
    (input || cancel).focus(); // 預設焦點放在「取消」或輸入框，避免誤按 Enter 就確認
  });
}

// 只有「知道了」的提示框，取代瀏覽器內建的 alert()。body 可為字串或字串陣列（換行會分段）
function noticeDialog(opts) {
  return new Promise((resolve) => {
    const dlg = h('dialog', { class: 'dp-dialog' });
    dlg.appendChild(h('h2', { class: 'dp-dialog-title', text: opts.title }));
    (Array.isArray(opts.body) ? opts.body : String(opts.body || '').split('\n')).filter(Boolean)
      .forEach((t) => dlg.appendChild(h('p', { class: 'dp-dialog-text', text: t })));
    const ok = h('button', { class: 'btn btn-dp btn-sm', text: opts.okText || '知道了', attrs: { type: 'button' } });
    dlg.appendChild(h('div', { class: 'dp-dialog-actions' }, [ok]));
    const done = () => { dlg.close(); dlg.remove(); resolve(); };
    ok.addEventListener('click', done);
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); done(); });
    document.body.appendChild(dlg);
    dlg.showModal();
    ok.focus();
  });
}
const errorDialog = (title, body) => noticeDialog({ title, body });

const WARNING_TEXT = {
  SHEET_TRASH_FAILED: '試算表沒能移到 Google Drive 垃圾桶（可能是 Google 授權已失效）。請自行到 Google Drive 處理。',
  MEMBER_PERMISSION_REMOVE_FAILED: '部分成員在試算表上的權限沒能移除，請到 Google Sheets 的「共用」確認。',
  SHEET_RESTORE_FAILED: '旅行已還原，但試算表沒能移出垃圾桶，請到 Google Drive 的垃圾桶手動還原。',
  SHEET_MISSING: '旅行已還原，但找不到原本的試算表（可能已被永久刪除）。請在旅行頁重新連結或建立試算表。',
  MEMBER_PERMISSION_GRANT_FAILED: '旅行已還原，但編輯者的試算表權限沒能補發，請到「成員與申請管理」按「檢查並同步」。',
  TRIGGER_REMOVE_FAILED: '試算表上的自動化設定沒能清除，不影響使用。',
  PERMISSION_REMOVE_FAILED: '平台帳號在試算表上的權限沒能移除，不影響使用。',
};
const warningsText = (list) => (list || []).map((w) => WARNING_TEXT[w]).filter(Boolean).join('\n');
