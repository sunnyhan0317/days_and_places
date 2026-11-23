// 行程顯示：每日分頁、時間軸、地圖連動。純唯讀，沒有任何新增、修改、刪除行程的操作。
const DPItinerary = (function () {
  const WEEKDAY = ['日', '一', '二', '三', '四', '五', '六'];
  const DAY_MS = 86400000;
  const parseDate = (s) => new Date(`${s}T00:00:00Z`);
  const fmtDate = (ms) => new Date(ms).toISOString().slice(0, 10);
  const weekdayZh = (s) => WEEKDAY[parseDate(s).getUTCDay()];

  function rangeDates(start, end) {
    const out = [];
    if (!start || !end) return out;
    let t = parseDate(start).getTime();
    const e = parseDate(end).getTime();
    for (let i = 0; t <= e && i < 400; i += 1, t += DAY_MS) out.push(fmtDate(t));
    return out;
  }

  // 日期清單 = 旅行日期範圍 + 行程中出現但超出範圍的日期（避免資料被隱藏）
  function buildDays(start, end, schedule) {
    const range = rangeDates(start, end);
    const inRange = new Set(range);
    const extras = [...new Set(schedule.map((s) => s.date))].filter((d) => !inRange.has(d)).sort();
    const dayNo = {};
    range.forEach((d, i) => { dayNo[d] = i + 1; });
    return { dates: [...range, ...extras], dayNo };
  }

  function groupByDate(schedule) {
    const map = {};
    schedule.forEach((s) => { (map[s.date] = map[s.date] || []).push(s); });
    return map;
  }

  function pickDefaultDay(dates, byDate, today, hashDate) {
    if (hashDate && dates.includes(hashDate)) return hashDate;
    if (dates.includes(today)) return today;
    return dates.find((d) => (byDate[d] || []).length) || dates[0] || null;
  }

  function localToday() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }
  function readHashDate() {
    const m = /[#&]d=(\d{4}-\d{2}-\d{2})/.exec(location.hash);
    return m ? m[1] : null;
  }

  function fmtMinutes(n) {
    if (n < 60) return `${n} 分鐘`;
    const hh = Math.floor(n / 60);
    const mm = n % 60;
    return mm ? `${hh} 小時 ${mm} 分鐘` : `${hh} 小時`;
  }

  // 只加總試算表實際填寫的數值
  function sumKnown(stops, field) {
    return stops.reduce((acc, s) => (typeof s[field] === 'number' ? acc + s[field] : acc), 0);
  }

  // 時間提醒（只依試算表已填寫的資料計算，由 Apps Script 偵測）
  function issueText(i) {
    if (i.type === 'overlap') return `時間與「${i.with_name}」重疊`;
    if (i.type === 'duplicate') return `與「${i.with_name}」疑似重複`;
    if (i.type === 'tight') return `移動時間可能不夠：從「${i.from_name}」過來需約 ${fmtMinutes(i.needed)}，中間只有 ${fmtMinutes(i.gap)}`;
    if (i.type === 'invalid_range') return '結束時間早於開始時間';
    return '時間有問題';
  }

  function create(opts) {
    const $ = (id) => document.getElementById(id);
    const el = {
      tabs: $('day-tabs'), summary: $('day-summary'), timeline: $('timeline'),
      frame: $('map-frame'), empty: $('map-empty'), caption: $('map-caption'),
      btnStop: $('map-btn-stop'), btnDay: $('map-btn-day'), dayLink: $('map-day-link'),
      linkNote: $('map-link-note'), mapNote: $('map-note'), panel: $('map-panel'),
    };
    const S = { schedule: [], notes: [], dates: [], dayNo: {}, byDate: {}, date: null, selectedId: null, mapMode: 'day', start: opts.startDate, end: opts.endDate };
    const stopsOfDay = () => S.byDate[S.date] || [];
    const defaultMode = () => (stopsOfDay().length >= 2 ? 'day' : 'stop');

    function update(schedule, notes, tripInfo) {
      S.schedule = schedule;
      S.notes = notes;
      // 旅行日期以試算表為準（Google Sheets 是正式資料來源）
      if (tripInfo && tripInfo.start_date && tripInfo.end_date) { S.start = tripInfo.start_date; S.end = tripInfo.end_date; }
      const built = buildDays(S.start, S.end, schedule);
      S.dates = built.dates;
      S.dayNo = built.dayNo;
      S.byDate = groupByDate(schedule);
      if (!S.date || !S.dates.includes(S.date)) {
        S.date = pickDefaultDay(S.dates, S.byDate, localToday(), readHashDate());
        S.selectedId = null;
        S.mapMode = defaultMode();
      }
      renderTabs();
      renderDay();
    }

    function selectDay(date) {
      S.date = date;
      S.selectedId = null;
      S.mapMode = defaultMode();
      history.replaceState(null, '', `${location.pathname}${location.search}#d=${date}`);
      renderTabs();
      renderDay();
    }

    function selectStop(id) {
      S.selectedId = id;
      S.mapMode = 'stop';
      el.timeline.querySelectorAll('.tl-item').forEach((li) => li.classList.toggle('active', li.dataset.id === id));
      updateMap();
      if (window.matchMedia('(max-width: 991px)').matches) el.panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    function renderTabs() {
      el.tabs.replaceChildren();
      S.dates.forEach((date) => {
        const has = (S.byDate[date] || []).length > 0;
        const btn = h('button', { class: `day-tab${date === S.date ? ' active' : ''}${has ? ' has-stops' : ''}`, attrs: { type: 'button', 'aria-pressed': String(date === S.date) } });
        btn.appendChild(h('span', { class: 'day-no', text: S.dayNo[date] ? `Day ${S.dayNo[date]}` : '範圍外' }));
        btn.appendChild(h('span', { class: 'day-date', text: date.slice(5).replace('-', '/') }));
        btn.appendChild(h('span', { class: 'day-week', text: `週${weekdayZh(date)}` }));
        btn.addEventListener('click', () => selectDay(date));
        el.tabs.appendChild(btn);
      });
      const active = el.tabs.querySelector('.active');
      if (active && active.scrollIntoView) active.scrollIntoView({ block: 'nearest', inline: 'center' });
    }

    function renderSummary(stops) {
      const parts = [`${stops.length} 個景點`];
      const stay = sumKnown(stops, 'stay_duration');
      const travel = sumKnown(stops, 'travel_duration');
      if (stay) parts.push(`停留合計 ${fmtMinutes(stay)}`);
      if (travel) parts.push(`移動合計 ${fmtMinutes(travel)}`);
      const flagged = stops.filter((s) => s.issues && s.issues.length).length;
      if (flagged) parts.push(`⚠ ${flagged} 個景點有時間提醒`);
      el.summary.textContent = stops.length ? `${parts.join('・')}（時間依試算表已填寫的數值加總）` : '';
    }

    function buildItem(stop, prev) {
      const li = h('li', { class: `tl-item${stop.schedule_id === S.selectedId ? ' active' : ''}`, attrs: { 'data-id': stop.schedule_id } });
      li.appendChild(h('span', { class: 'tl-dot' }));
      const card = h('div', { class: 'tl-card', attrs: { tabindex: '0', role: 'button', 'aria-label': `在地圖查看 ${stop.place_name}` } });

      const time = [stop.start_time, stop.end_time].filter(Boolean).join(' – ');
      if (time) card.appendChild(h('div', { class: 'tl-time', text: time }));
      card.appendChild(h('div', { class: 'tl-name', text: stop.place_name }));

      const metaParts = [];
      if (stop.transport_type || stop.travel_duration !== null) {
        const bits = [];
        if (stop.transport_type) bits.push(DPMaps.modeLabel(stop.transport_type));
        if (stop.travel_duration !== null) bits.push(`約 ${fmtMinutes(stop.travel_duration)}`);
        metaParts.push(`前往此地：${bits.join(' ')}`);
      }
      if (stop.stay_duration !== null) metaParts.push(`停留約 ${fmtMinutes(stop.stay_duration)}`);
      if (metaParts.length) card.appendChild(h('div', { class: 'tl-meta', text: metaParts.join('　・　') }));
      if (stop.address) card.appendChild(h('div', { class: 'tl-meta', text: stop.address }));
      if (stop.description) card.appendChild(h('div', { class: 'tl-desc', text: stop.description }));
      if (DPMaps.isApproximate(stop)) {
        card.appendChild(h('div', { class: 'tl-hint', text: '未填寫座標、地址或 Place ID，以名稱搜尋，位置可能不精確。' }));
      }

      (stop.issues || []).forEach((i) => card.appendChild(h('div', { class: 'tl-issue', text: `⚠ ${issueText(i)}` })));

      S.notes.filter((n) => n.schedule_id === stop.schedule_id).forEach((n) => {
        card.appendChild(h('div', { class: 'sheet-note mt-2', text: `${n.author ? n.author + '：' : '備註：'}${n.content}` }));
      });

      const actions = h('div', { class: 'tl-actions' });
      const navLink = h('a', {
        class: 'btn btn-sm btn-dp', text: '導航',
        attrs: { href: DPMaps.legUrl(prev, stop, opts.destination), target: '_blank', rel: 'noopener noreferrer' },
      });
      const openLink = h('a', {
        class: 'tl-link', text: '在 Google Maps 開啟',
        attrs: { href: DPMaps.openUrl(stop, opts.destination), target: '_blank', rel: 'noopener noreferrer' },
      });
      [navLink, openLink].forEach((a) => a.addEventListener('click', (e) => e.stopPropagation()));
      actions.append(navLink, openLink);
      card.appendChild(actions);

      card.addEventListener('click', () => selectStop(stop.schedule_id));
      card.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectStop(stop.schedule_id); } });
      li.appendChild(card);
      return li;
    }

    function renderDay() {
      const stops = stopsOfDay();
      if (S.selectedId && !stops.some((s) => s.schedule_id === S.selectedId)) { S.selectedId = null; S.mapMode = defaultMode(); }
      renderSummary(stops);
      el.timeline.replaceChildren();
      if (!stops.length) {
        el.timeline.appendChild(h('div', { class: 'dp-empty', text: '這一天還沒有行程。請在 Google Sheets 的 Schedule 工作表新增景點。' }));
      } else {
        const ul = h('ul', { class: 'tl' });
        stops.forEach((s, i) => ul.appendChild(buildItem(s, stops[i - 1])));
        el.timeline.appendChild(ul);
      }
      updateMap();
    }

    function setFrame(url) {
      if (!url) { el.frame.classList.add('d-none'); el.empty.classList.remove('d-none'); return; }
      el.empty.classList.add('d-none');
      el.frame.classList.remove('d-none');
      if (el.frame.getAttribute('src') !== url) el.frame.src = url; // 相同網址不重新載入，避免自動更新時地圖閃爍
    }

    function updateMap() {
      const stops = stopsOfDay();
      const cfg = opts.getMapConfig();
      el.btnDay.disabled = stops.length < 2;
      let mode = S.mapMode;
      if (mode === 'day' && stops.length < 2) mode = 'stop';
      el.btnStop.classList.toggle('active', mode === 'stop');
      el.btnDay.classList.toggle('active', mode === 'day');

      el.mapNote.textContent = opts.isOwner && cfg.provider !== 'embed-api'
        ? '目前使用備用地圖嵌入。設定 Google Maps Embed API 金鑰後會改用官方嵌入地圖。'
        : '';

      if (!stops.length) {
        setFrame(null);
        el.caption.textContent = '';
        el.dayLink.classList.add('d-none');
        el.linkNote.textContent = '';
        return;
      }

      if (mode === 'day') {
        const dm = DPMaps.dominantMode(stops);
        setFrame(DPMaps.embedRouteUrl(cfg, stops, opts.destination, dm));
        const names = stops.slice(0, 6).map((s) => s.place_name).join(' → ');
        el.caption.textContent = `當日路線：${names}${stops.length > 6 ? ` …（共 ${stops.length} 站）` : ''}${dm ? `（地圖以「${DPMaps.modeLabel(dm)}」顯示，各段實際交通方式請看左側清單）` : ''}`;
      } else {
        const stop = stops.find((s) => s.schedule_id === S.selectedId) || stops[0];
        setFrame(DPMaps.embedPlaceUrl(cfg, stop, opts.destination));
        el.caption.textContent = stop.place_name;
      }

      const route = DPMaps.dayRouteUrl(stops, opts.destination);
      el.dayLink.href = route.url;
      el.dayLink.textContent = stops.length > 1 ? '在 Google Maps 開啟當日路線' : '在 Google Maps 開啟此景點';
      el.dayLink.classList.remove('d-none');
      el.linkNote.textContent = route.truncated ? `Google Maps 連結最多帶入 ${DPMaps.MAX_URL_WAYPOINTS + 2} 個地點，其餘未包含。` : '';
    }

    el.btnStop.addEventListener('click', () => {
      const stops = stopsOfDay();
      if (!S.selectedId && stops.length) S.selectedId = stops[0].schedule_id;
      S.mapMode = 'stop';
      el.timeline.querySelectorAll('.tl-item').forEach((li) => li.classList.toggle('active', li.dataset.id === S.selectedId));
      updateMap();
    });
    el.btnDay.addEventListener('click', () => {
      S.mapMode = 'day';
      S.selectedId = null;
      el.timeline.querySelectorAll('.tl-item').forEach((li) => li.classList.remove('active'));
      updateMap();
    });

    return { update };
  }

  return { create, helpers: { rangeDates, buildDays, groupByDate, pickDefaultDay, weekdayZh, fmtMinutes, sumKnown, issueText } };
})();
