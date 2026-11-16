(async function () {
  const id = new URLSearchParams(location.search).get('id');
  const notFound = () => document.getElementById('not-found').classList.remove('d-none');
  if (!id) return notFound();

  const { status, data } = await apiFetch(`/api/trips/${encodeURIComponent(id)}`);
  if (status === 401) return location.replace('/login.html');
  if (status !== 200 || !data.ok) return notFound();

  const t = data.trip;
  document.title = `${t.title} | Days & Places`;
  document.getElementById('trip-title').textContent = t.title;
  document.getElementById('trip-destination').textContent = t.destination;
  document.getElementById('trip-dates').textContent =
    `${formatDateRange(t.startDate, t.endDate)}（${tripDays(t.startDate, t.endDate)} 天）`;
  document.getElementById('trip-description').textContent = t.description || '（尚無旅行介紹）';
  document.getElementById('sheet-status').textContent = sheetStatusText(t.sheetStatus);
  document.getElementById('owner-name').textContent = t.owner.name;

  const badge = document.getElementById('role-badge');
  badge.textContent = roleLabel(t.role);
  badge.classList.add(`role-${t.role.toLowerCase()}`);

  if (t.coverUrl) {
    const img = h('img', { attrs: { alt: '', referrerpolicy: 'no-referrer' } });
    img.onerror = () => img.remove();
    img.src = t.coverUrl;
    document.getElementById('cover-box').appendChild(img);
  }

  document.getElementById('trip-content').classList.remove('d-none');
})();
