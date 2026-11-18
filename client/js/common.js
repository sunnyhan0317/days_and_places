// 共用工具。所有畫面內容一律用 textContent 寫入，避免 XSS。
function h(tag, opts = {}, children = []) {
  const el = document.createElement(tag);
  if (opts.class) el.className = opts.class;
  if (opts.text !== undefined) el.textContent = opts.text;
  if (opts.attrs) for (const [k, v] of Object.entries(opts.attrs)) el.setAttribute(k, v);
  for (const c of children) el.appendChild(c);
  return el;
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
