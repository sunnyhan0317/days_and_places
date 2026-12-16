(async function () {
  const $ = (id) => document.getElementById(id);
  const id = new URLSearchParams(location.search).get('id');
  const stopPageLoading = startPageLoading('正在整理旅行回顧…');
  const notFound = () => { stopPageLoading(); $('not-found').classList.remove('d-none'); };
  if (!id) return notFound();
  const base = `/api/trips/${encodeURIComponent(id)}`;

  const tripRes = await apiFetch(base);
  if (tripRes.status === 401) return location.replace('/login.html');
  if (!tripRes.ok || !tripRes.data.ok) return notFound();
  const t = tripRes.data.trip;
  document.title = `${t.title}・旅行回顧 | Days & Places`;
  $('back-link').href = `/trip.html?id=${encodeURIComponent(t.id)}`;
  $('recap-title').textContent = t.title;
  $('recap-meta').textContent = `${t.destination}｜${formatDateRange(t.startDate, t.endDate)}（${tripDays(t.startDate, t.endDate)} 天）`;
  const ph = DPJournal.phase(t.startDate, t.endDate, DPJournal.localToday());
  $('recap-state').textContent = ph.phase === 'after' ? '旅行回顧' : '旅行回顧（旅行還沒結束，目前是預覽）';
  $('content').classList.remove('d-none');
  const stopRecapLoading = startPageLoading('正在整理旅行回顧…');
  stopPageLoading();

  const [schedRes, memRes, travelRes] = await Promise.all([apiFetch(`${base}/schedule`), apiFetch(`${base}/members`), apiFetch(`${base}/travel`)]);
  const schedule = schedRes.ok && schedRes.data.ok ? schedRes.data.schedule : [];
  // 移動時間由 Google 地圖估算，查得到才加總；查不到就不顯示這一項
  const legs = travelRes.ok && travelRes.data && travelRes.data.available ? travelRes.data.legs : {};
  stopRecapLoading();
  schedule.forEach((s) => { if (typeof legs[s.schedule_id] === 'number') s.travel_minutes = legs[s.schedule_id]; });
  if (!schedule.length) return $('recap-empty').classList.remove('d-none');

  const r = DPJournal.recap(schedule);
  $('recap-body').classList.remove('d-none');
  $('print-btn').classList.remove('d-none');
  $('print-btn').addEventListener('click', () => window.print());

  const mins = (n) => {
    if (n < 60) return `${n} 分鐘`;
    const hh = Math.floor(n / 60), mm = n % 60;
    return mm ? `${hh} 小時 ${mm} 分` : `${hh} 小時`;
  };
  const stat = (value, label) => h('div', { class: 'recap-stat' }, [h('div', { class: 'recap-num', text: value }), h('div', { class: 'recap-label', text: label })]);
  const stats = $('recap-stats');
  stats.append(stat(String(r.stops), '個景點'), stat(String(r.activeDays), '天有行程'));
  const members = memRes.ok && memRes.data.ok ? memRes.data.members.length : 0;
  if (members > 1) stats.appendChild(stat(String(members), '位旅伴'));
  if (r.stayMinutes) stats.appendChild(stat(mins(r.stayMinutes), '停留合計'));
  if (r.travelMinutes) stats.appendChild(stat(`約 ${mins(r.travelMinutes)}`, '移動合計（Google 地圖估算）'));

  const lines = $('recap-lines');
  const line = (t2) => lines.appendChild(h('div', { class: 'recap-line', text: t2 }));
  const md = (d) => d.slice(5).replace('-', '/');
  if (r.busiest) line(`最滿的一天是 ${md(r.busiest.date)}，排了 ${r.busiest.count} 個景點。`);
  if (r.earliest) line(`最早的一天從 ${r.earliest} 出發。`);
  if (r.latest) line(`最晚的行程結束在 ${r.latest}。`);
  const tr = Object.entries(r.transport).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${DPMaps.modeLabel(k)} ${n} 次`);
  if (tr.length) line(`移動方式：${tr.join('、')}。`);
  if (r.categories.length > 1) {
    const box = h('div', { class: 'recap-stamps' });
    r.categories.forEach((c) => box.appendChild(h('span', { class: `stamp stamp-${c.key}`, text: `${c.label} ${c.count}` })));
    lines.appendChild(box);
  }

  const days = $('recap-days');
  r.days.forEach((d) => {
    const no = Math.round((Date.parse(`${d.date}T00:00:00Z`) - Date.parse(`${t.startDate}T00:00:00Z`)) / 86400000) + 1;
    const row = h('div', { class: 'recap-day' });
    row.appendChild(h('div', { class: 'recap-day-head', text: `${no >= 1 && no <= tripDays(t.startDate, t.endDate) ? `Day ${no}` : '行程範圍外'}　${md(d.date)}` }));
    row.appendChild(h('div', { class: 'recap-day-body', text: d.count === 1 ? d.first : `${d.first} → ${d.last}（${d.count} 個景點）` }));
    days.appendChild(row);
  });
})();
