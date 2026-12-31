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

  // 時間提醒（只依已填寫的資料與 Google 地圖估算的移動時間計算，不推測）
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
      amap: $('amap-box'), frame: $('map-frame'), empty: $('map-empty'), caption: $('map-caption'),
      btnStop: $('map-btn-stop'), btnDay: $('map-btn-day'), dayLink: $('map-day-link'),
      linkNote: $('map-link-note'), mapNote: $('map-note'), panel: $('map-panel'),
      today: $('today-panel'), weather: $('day-weather'),
    };
    const S = { schedule: [], notes: [], dates: [], dayNo: {}, byDate: {}, date: null, selectedId: null, mapMode: 'day', start: opts.startDate, end: opts.endDate, weather: {}, travel: {} };
    const stopsOfDay = () => S.byDate[S.date] || [];
    const defaultMode = () => (stopsOfDay().length >= 2 ? 'day' : 'stop');

    function update(schedule, notes) {
      S.schedule = schedule;
      S.notes = notes;
      // 旅行日期由呼叫端提供（網站已先和試算表的「旅行資訊」同步）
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
      renderToday();
    }

    // 旅行名稱以外的基本資訊被修改（網頁編輯，或試算表改了而網站同步）時，更新日期範圍與目的地
    function setTrip(t) {
      opts.destination = t.destination;
      opts.mapProvider = t.mapProvider || 'google';
      S.start = t.startDate;
      S.end = t.endDate;
      if (S.schedule.length) update(S.schedule, S.notes);
    }

    // ---- 移動時間：向 Google 地圖估算，只在查得到時顯示 ----
    function setTravel(legs) { S.travel = legs || {}; if (S.dates.length) renderDay(); }
    // 時間提醒 = 試算表偵測到的問題 + 用 Google 地圖移動時間算出的「移動時間不夠」
    // 「不再提醒」只是這個瀏覽器的顯示偏好（存在 localStorage），不會修改試算表內容
    const dismissKey = opts.dismissKey || 'dp_dismissed_issues';
    function loadDismissed() {
      try { return new Set(JSON.parse(localStorage.getItem(dismissKey) || '[]')); } catch (e) { return new Set(); }
    }
    function saveDismissed(set) {
      try { localStorage.setItem(dismissKey, JSON.stringify([...set])); } catch (e) { /* 無法儲存時，只在這次瀏覽有效 */ }
    }
    S.dismissed = loadDismissed();
    function issueId(stop, i) { return [stop.schedule_id, i.type, i.with_name || i.from_name || ''].join('|'); }
    function allIssuesOf(stop, prev) {
      const list = (stop.issues || []).slice();
      if (prev) {
        const t = DPJournal.tightIssue(prev, stop, S.travel[stop.schedule_id]);
        if (t) list.push(t);
      }
      return list.map((i) => Object.assign({}, i, { _id: issueId(stop, i) }));
    }
    function issuesOf(stop, prev) {
      return allIssuesOf(stop, prev).filter((i) => !S.dismissed.has(i._id));
    }
    function dismissIssue(id) { S.dismissed.add(id); saveDismissed(S.dismissed); renderDay(); }
    function restoreDay(stops) {
      stops.forEach((st, idx) => allIssuesOf(st, stops[idx - 1]).forEach((i) => S.dismissed.delete(i._id)));
      saveDismissed(S.dismissed); renderDay();
    }

    // ---- 天氣（預報只涵蓋未來約兩週，沒有資料的日期不顯示）----
    function setWeather(days) { S.weather = days || {}; renderWeather(); }
    function renderWeather() {
      const w = S.weather[S.date];
      el.weather.replaceChildren();
      if (!w) return el.weather.classList.add('d-none');
      const info = DPJournal.weatherLabel(w.code);
      const bits = [info.label];
      if (w.max !== null && w.min !== null) bits.push(`${Math.round(w.min)}–${Math.round(w.max)}°C`);
      if (w.rain !== null) bits.push(`降雨機率 ${Math.round(w.rain)}%`);
      el.weather.appendChild(h('span', { class: 'weather-symbol', text: info.symbol, attrs: { 'aria-hidden': 'true' } }));
      el.weather.appendChild(h('span', { text: bits.join('・') }));
      el.weather.classList.remove('d-none');
    }

    // ---- 今日行程：旅行期間顯示「現在／下一站」----
    function renderToday() {
      const today = localToday();
      const ph = DPJournal.phase(S.start, S.end, today);
      el.today.replaceChildren();
      if (ph.phase !== 'during') return el.today.classList.add('d-none');
      el.today.classList.remove('d-none');

      const stops = S.byDate[today] || [];
      const st = DPJournal.nowStatus(stops, DPJournal.localMinutes());
      el.today.appendChild(h('div', { class: 'today-title', text: `今天・第 ${ph.dayNo} 天` }));
      const line = (t) => el.today.appendChild(h('div', { class: 'today-line', text: t }));
      const inMin = (m) => (m < 60 ? `${m} 分鐘後` : fmtMinutes(m).replace(/ 分鐘$/, '') + (m % 60 ? ' 分鐘後' : '後'));

      if (st.state === 'empty') line('今天還沒有安排行程。');
      else if (st.state === 'untimed') line(`今天共 ${st.count} 個景點（沒有填寫開始時間，無法判斷現在在哪一站）。`);
      else if (st.state === 'done') line('今天的行程都結束了，辛苦了。');
      else {
        if (st.current) line(`現在：${st.current.place_name}${st.until !== null && st.until !== undefined ? `（到 ${DPJournal.fmtMin(st.until)}）` : ''}`);
        if (st.next) line(`下一站：${st.next.place_name}・${DPJournal.fmtMin(st.nextAt)} 開始（${inMin(st.minutesToNext)}）`);
        else if (st.state === 'last') line('這是今天的最後一站。');
        if (st.next) {
          const prev = stops[stops.indexOf(st.next) - 1];
          const nav = h('a', { class: 'btn btn-sm btn-dp mt-2', text: '導航到下一站', attrs: { href: DPMaps.legUrl(prev, st.next, opts.destination), target: '_blank', rel: 'noopener noreferrer' } });
          el.today.appendChild(nav);
        }
      }
      if (S.date !== today && S.dates.includes(today)) {
        const jump = h('button', { class: 'btn btn-sm btn-dp-outline mt-2 ms-2', text: '看今天的行程', attrs: { type: 'button' } });
        jump.addEventListener('click', () => selectDay(today));
        el.today.appendChild(jump);
      }
    }
    setInterval(() => { if (S.dates.length) renderToday(); }, 60000);

    function selectDay(date) {
      S.date = date;
      S.selectedId = null;
      S.mapMode = defaultMode();
      history.replaceState(null, '', `${location.pathname}${location.search}#d=${date}`);
      renderTabs();
      renderDay();
      renderToday();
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
      const travel = stops.reduce((a, s) => (typeof S.travel[s.schedule_id] === 'number' ? a + S.travel[s.schedule_id] : a), 0);
      if (stay) parts.push(`停留合計 ${fmtMinutes(stay)}`);
      if (travel) parts.push(`移動合計約 ${fmtMinutes(travel)}`);
      const cats = DPJournal.categoryCounts(stops);
      if (cats.length > 1) parts.push(cats.map((c) => `${c.label} ${c.count}`).join('、'));
      const flagged = stops.filter((s, i) => issuesOf(s, stops[i - 1]).length).length;
      if (flagged) parts.push(`⚠ ${flagged} 個景點有時間提醒`);
      const note = travel ? '（停留時間依試算表加總；移動時間是' + (opts.mapProvider === 'amap' ? '高德地圖' : 'Google 地圖') + '的估算）' : (stay ? '（停留時間依試算表已填寫的數值加總）' : '');
      el.summary.textContent = stops.length ? `${parts.join('・')}${note}` : '';
      const hiddenCount = stops.reduce((a, st, idx) => a + allIssuesOf(st, stops[idx - 1]).filter((i) => S.dismissed.has(i._id)).length, 0);
      if (hiddenCount) {
        const back = h('button', { class: 'tl-issue-restore', text: `已隱藏 ${hiddenCount} 則提醒，恢復顯示`, attrs: { type: 'button' } });
        back.addEventListener('click', () => restoreDay(stops));
        el.summary.appendChild(document.createTextNode(' '));
        el.summary.appendChild(back);
      }
    }

    // 兩個景點之間的移動方式與時間（顯示在兩張卡片中間）。transport_type 填在「抵達」那一列
    function legText(stop) {
      const travelMin = S.travel[stop.schedule_id];
      const bits = [];
      if (stop.transport_type) bits.push(DPMaps.modeLabel(stop.transport_type));
      if (typeof travelMin === 'number') bits.push(`約 ${fmtMinutes(travelMin)}（${opts.mapProvider === 'amap' ? '高德地圖' : 'Google 地圖'}估算）`);
      return bits.join(' ');
    }
    function buildLeg(from, to) {
      const text = legText(to);
      if (!text) return null;
      return h('div', { class: 'tl-leg', attrs: { 'aria-label': `從「${from.place_name}」到「${to.place_name}」：${text}` } }, [h('span', { class: 'tl-leg-pill', text: `↓ ${text}` })]);
    }

    function buildItem(stop, prev) {
      const li = h('li', { class: `tl-item${stop.schedule_id === S.selectedId ? ' active' : ''}`, attrs: { 'data-id': stop.schedule_id } });
      li.appendChild(h('span', { class: 'tl-dot' }));
      const card = h('div', { class: 'tl-card', attrs: { tabindex: '0', role: 'button', 'aria-label': `在地圖查看 ${stop.place_name}` } });

      const time = [stop.start_time, stop.end_time].filter(Boolean).join(' – ');
      if (time) card.appendChild(h('div', { class: 'tl-time', text: time }));
      const cat = DPJournal.categoryOf(stop);
      const nameRow = h('div', { class: 'tl-name-row' }, [h('span', { class: 'tl-name', text: stop.place_name }), h('span', { class: `stamp stamp-${cat.key}`, text: cat.label })]);
      card.appendChild(nameRow);

      const metaParts = [];
      // 有上一站時，移動方式顯示在兩張卡片中間；這一天的第一站沒有上一站，才寫在卡片內
      if (!prev && legText(stop)) metaParts.push(`前往此地：${legText(stop)}`);
      if (stop.stay_duration !== null) metaParts.push(`停留約 ${fmtMinutes(stop.stay_duration)}`);
      if (metaParts.length) card.appendChild(h('div', { class: 'tl-meta', text: metaParts.join('　・　') }));
      if (stop.address) card.appendChild(h('div', { class: 'tl-meta', text: stop.address }));
      const desc = DPJournal.stripTags(stop.description);
      if (desc) card.appendChild(h('div', { class: 'tl-desc', text: desc }));
      if (DPMaps.isApproximate(stop)) {
        card.appendChild(h('div', { class: 'tl-hint', text: '未填寫座標、地址或 Place ID，以名稱搜尋，位置可能不精確。' }));
      }

      issuesOf(stop, prev).forEach((i) => {
        const row = h('div', { class: 'tl-issue' });
        row.appendChild(h('span', { text: `⚠ ${issueText(i)}` }));
        const off = h('button', { class: 'tl-issue-off', text: '不再提醒', attrs: { type: 'button', title: '只在這個瀏覽器隱藏這則提醒，不會修改試算表' } });
        off.addEventListener('click', () => dismissIssue(i._id));
        row.appendChild(off);
        card.appendChild(row);
      });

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
      const links = [navLink, openLink];
      actions.append(navLink, openLink);
      if (opts.mapProvider === 'amap') {
        const amap = h('a', { class: 'tl-link', text: '在高德地圖開啟', attrs: { href: DPMaps.amapUrl(stop), target: '_blank', rel: 'noopener noreferrer' } });
        links.push(amap); actions.append(amap);
      }
      links.forEach((a) => a.addEventListener('click', (e) => e.stopPropagation()));
      card.appendChild(actions);

      card.addEventListener('click', () => selectStop(stop.schedule_id));
      card.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectStop(stop.schedule_id); } });
      li.appendChild(card);
      return li;
    }

    // 從第一站開始連續「已經結束」的景點數：有結束時間（或開始＋停留）就依它；都沒有時，下一站已開始就視為結束
    function countPast(stops, nowMin) {
      let n = 0;
      for (let i = 0; i < stops.length; i += 1) {
        const end = DPJournal.endMinutes(stops[i]);
        let done = false;
        if (end !== null) done = end <= nowMin;
        else if (stops[i + 1]) { const m = /^(\d{1,2}):(\d{2})$/.exec(stops[i + 1].start_time || ''); done = !!m && (+m[1] * 60 + +m[2]) <= nowMin; }
        if (!done) break;
        n += 1;
      }
      return n;
    }
    // 時間會往前走：每分鐘檢查一次，今天的行程狀態有變才重畫
    let lastPast = -1;
    setInterval(() => {
      if (!S.dates.length || S.date !== localToday()) return;
      const stops = stopsOfDay();
      const n = countPast(stops, DPJournal.localMinutes());
      if (n !== lastPast) { lastPast = n; renderDay(); }
    }, 60000);

    function renderDay() {
      const stops = stopsOfDay();
      if (S.selectedId && !stops.some((s) => s.schedule_id === S.selectedId)) { S.selectedId = null; S.mapMode = defaultMode(); }
      renderSummary(stops);
      renderWeather();
      el.timeline.replaceChildren();
      if (!stops.length) {
        el.timeline.appendChild(h('div', { class: 'dp-empty', text: '這一天還沒有行程。請在 Google Sheets 的「行程」工作表新增景點。' }));
      } else {
        // 已經過去的行程與還沒到的分開：今天 → 已結束的收進摺疊區；過去的日子整天標示為已結束
        const today = localToday();
        const pastCount = S.date === today ? countPast(stops, DPJournal.localMinutes()) : (S.date < today ? stops.length : 0);
        const mk = (from, to, cls) => {
          const ul = h('ul', { class: `tl${cls ? ' ' + cls : ''}` });
          for (let i = from; i < to; i += 1) {
            const li = buildItem(stops[i], stops[i - 1]);
            const next = stops[i + 1];
            const leg = next && i + 1 < to ? buildLeg(stops[i], next) : null;
            if (leg) li.appendChild(leg);
            ul.appendChild(li);
          }
          return ul;
        };
        if (S.date === today && pastCount > 0 && pastCount < stops.length) {
          const det = h('details', { class: 'tl-past' });
          if (S.pastOpen) det.open = true;
          det.addEventListener('toggle', () => { S.pastOpen = det.open; });
          det.appendChild(h('summary', { text: `已結束的行程（${pastCount}）` }));
          det.appendChild(mk(0, pastCount, 'tl-done'));
          el.timeline.appendChild(det);
          el.timeline.appendChild(h('div', { class: 'tl-upcoming-title', text: `接下來（${stops.length - pastCount}）` }));
          el.timeline.appendChild(mk(pastCount, stops.length));
        } else if (pastCount === stops.length) {
          el.timeline.appendChild(h('div', { class: 'tl-upcoming-title', text: `已結束的行程（${stops.length}）` }));
          el.timeline.appendChild(mk(0, stops.length, 'tl-done'));
        } else {
          el.timeline.appendChild(mk(0, stops.length));
        }
      }
      updateMap();
    }

    let amapFailed = false;
    function useAmap(cfg) { return opts.mapProvider === 'amap' && cfg && cfg.amap && !amapFailed; }
    function showAmap(cfg, stops, mode) {
      el.empty.classList.add('d-none');
      el.frame.classList.add('d-none');
      el.amap.classList.remove('d-none');
      DPAmap.render(el.amap, cfg.amap, { stops, selectedId: S.selectedId, mode, onSelect: (id) => selectStop(id) })
        .then((r) => { el.mapNote.textContent = r.missing ? `有 ${r.missing} 個景點沒有座標，地圖上不會顯示。` : ''; })
        .catch(() => { amapFailed = true; el.amap.classList.add('d-none'); updateMap(); el.mapNote.textContent = '高德地圖載入失敗，已改用 Google 地圖。請確認高德 Key 與網域白名單設定。'; });
    }

    function setFrame(url) {
      el.amap.classList.add('d-none');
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

      el.mapNote.textContent = '';

      if (!stops.length) {
        el.amap.classList.add('d-none');
        setFrame(null);
        el.caption.textContent = '';
        el.dayLink.classList.add('d-none');
        el.linkNote.textContent = '';
        return;
      }

      if (useAmap(cfg) && stops.some((s) => typeof s.latitude === 'number' && typeof s.longitude === 'number')) {
        showAmap(cfg, stops, mode);
        const stopNow = stops.find((s) => s.schedule_id === S.selectedId) || stops[0];
        el.caption.textContent = mode === 'day' ? `當日景點（${stops.length} 站，依順序以虛線連接，不是實際道路路線）` : stopNow.place_name;
        el.dayLink.classList.add('d-none'); // 每張景點卡片都有「在高德地圖開啟」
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

    return { update, setWeather, setTravel, setTrip };
  }

  return { create, helpers: { rangeDates, buildDays, groupByDate, pickDefaultDay, weekdayZh, fmtMinutes, sumKnown, issueText } };
})();
