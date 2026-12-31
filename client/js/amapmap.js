// 高德互動地圖（JS API 2.0）。Key 來自後端設定；「安全密鑰」不在前端，需簽署的請求經 /api/amap-service 代理。
// 只做：標示景點、依順序連線（直線，不是實際道路路線）。座標使用 GCJ-02（中國境內的 Google 地圖連結可直接使用）。
const DPAmap = (() => {
  let loading = null;

  function load(cfg) {
    if (window.AMap) return Promise.resolve(window.AMap);
    if (loading) return loading;
    loading = new Promise((resolve, reject) => {
      // 代理位址必須在載入 JS API 之前設定
      window._AMapSecurityConfig = { serviceHost: `${location.origin}${cfg.serviceHost}` };
      const s = document.createElement('script');
      s.src = `https://webapi.amap.com/maps?v=2.0&key=${encodeURIComponent(cfg.key)}`;
      s.async = true;
      s.onload = () => (window.AMap ? resolve(window.AMap) : reject(new Error('AMAP_NOT_READY')));
      s.onerror = () => { loading = null; reject(new Error('AMAP_LOAD_FAILED')); };
      document.head.appendChild(s);
    });
    return loading;
  }

  const hasCoords = (s) => typeof s.latitude === 'number' && typeof s.longitude === 'number'
    && Math.abs(s.latitude) <= 90 && Math.abs(s.longitude) <= 180;

  let map = null;
  let overlays = [];

  // stops：當天景點；mode：'stop'（只看選到的景點）或 'day'（整天，依順序連線）
  async function render(box, cfg, { stops, selectedId, mode, onSelect }) {
    const AMap = await load(cfg);
    if (!map || map.__box !== box) {
      map = new AMap.Map(box, { zoom: 13, viewMode: '2D', resizeEnable: true });
      map.__box = box;
    }
    if (overlays.length) { map.remove(overlays); overlays = []; }

    const withPos = stops.filter(hasCoords);
    const shown = mode === 'day' ? withPos : withPos.filter((s) => s.schedule_id === (selectedId || (stops[0] && stops[0].schedule_id)));
    const list = shown.length ? shown : withPos.slice(0, 1);
    list.forEach((s) => {
      const idx = withPos.indexOf(s) + 1;
      const m = new AMap.Marker({
        position: new AMap.LngLat(s.longitude, s.latitude),
        title: s.place_name,
        label: { content: mode === 'day' ? `${idx}. ${s.place_name}` : s.place_name, direction: 'top' },
      });
      if (onSelect) m.on('click', () => onSelect(s.schedule_id));
      overlays.push(m);
    });
    if (mode === 'day' && list.length > 1) {
      overlays.push(new AMap.Polyline({ path: list.map((s) => [s.longitude, s.latitude]), strokeColor: '#4b3a35', strokeWeight: 4, strokeStyle: 'dashed', strokeOpacity: 0.8 }));
    }
    map.add(overlays);
    if (list.length === 1) map.setZoomAndCenter(15, [list[0].longitude, list[0].latitude]);
    else if (list.length > 1) map.setFitView(overlays, false, [60, 60, 60, 60]);
    return { shown: list.length, missing: stops.length - withPos.length };
  }

  return { render, hasCoords };
})();
