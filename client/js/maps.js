// Google Maps 網址產生器（純函式，不碰 DOM）。
// 原則：只使用試算表實際填寫的資料；缺資料時退而以名稱搜尋，並標示「位置可能不精確」，絕不捏造座標、距離或時間。
const DPMaps = (function () {
  const MODES = { WALKING: 'walking', DRIVING: 'driving', TRANSIT: 'transit', BICYCLING: 'bicycling' };
  const MODE_LABEL = { WALKING: '步行', DRIVING: '開車', TRANSIT: '大眾運輸', BICYCLING: '騎車' };
  const FALLBACK_DIRFLG = { walking: 'w', transit: 'r', bicycling: 'b' }; // 備用嵌入：開車為預設，不需參數
  const MAX_URL_WAYPOINTS = 9;     // Google Maps URLs 的上限
  const MAX_EMBED_WAYPOINTS = 20;  // Maps Embed API 的上限

  const modeLabel = (type) => MODE_LABEL[type] || '';
  const hasCoords = (s) => typeof s.latitude === 'number' && typeof s.longitude === 'number';

  // 位置依據的精確程度：Place ID > 座標 > 地址 > 僅名稱
  const isApproximate = (s) => !s.place_id && !hasCoords(s) && !s.address;

  // 純文字位置（Maps URLs 與備用嵌入）：座標 > 地址 > 名稱。僅名稱且沒有 Place ID 時，加上旅行目的地縮小搜尋範圍
  function textLoc(s, destination) {
    if (hasCoords(s)) return `${s.latitude},${s.longitude}`;
    if (s.address) return s.address;
    if (s.place_id) return s.place_name;
    return destination ? `${s.place_name} ${destination}` : s.place_name;
  }

  // 官方嵌入 API 的位置：Place ID 優先
  const embedLoc = (s, destination) => (s.place_id ? `place_id:${s.place_id}` : textLoc(s, destination));

  function dominantMode(stops) {
    const count = {};
    const order = [];
    stops.forEach((s) => {
      if (!MODES[s.transport_type]) return;
      if (!count[s.transport_type]) { count[s.transport_type] = 0; order.push(s.transport_type); }
      count[s.transport_type] += 1;
    });
    let best = null;
    order.forEach((m) => { if (best === null || count[m] > count[best]) best = m; });
    return best; // 全部沒填時為 null，不替使用者猜
  }

  // ---------- Google Maps URLs（開啟 Google Maps，不需金鑰） ----------

  function placeUrl(stop, destination) {
    const p = new URLSearchParams({ api: '1', query: textLoc(stop, destination) });
    if (stop.place_id) p.set('query_place_id', stop.place_id);
    return `https://www.google.com/maps/search/?${p}`;
  }

  function directionsUrl({ origin, destination, waypoints = [], mode }, tripDestination) {
    const p = new URLSearchParams({ api: '1', destination: textLoc(destination, tripDestination) });
    if (destination.place_id) p.set('destination_place_id', destination.place_id);
    if (origin) {
      p.set('origin', textLoc(origin, tripDestination));
      if (origin.place_id) p.set('origin_place_id', origin.place_id);
    }
    if (waypoints.length) {
      p.set('waypoints', waypoints.map((w) => textLoc(w, tripDestination)).join('|'));
      // waypoint_place_ids 必須與 waypoints 一一對應，只有全部都有 Place ID 時才帶入
      if (waypoints.every((w) => w.place_id)) p.set('waypoint_place_ids', waypoints.map((w) => w.place_id).join('|'));
    }
    if (MODES[mode]) p.set('travelmode', MODES[mode]);
    return `https://www.google.com/maps/dir/?${p}`;
  }

  // 從上一站導航到這一站，交通方式採用這一站在試算表填的 transport_type。第一站沒有上一站時由 Google Maps 使用目前位置。
  function legUrl(prev, stop, tripDestination) {
    return directionsUrl({ origin: prev || undefined, destination: stop, mode: stop.transport_type }, tripDestination);
  }

  // 當日完整路線。回傳 { url, truncated }，停靠點超過上限時只帶入前面的部分
  function dayRouteUrl(stops, tripDestination) {
    if (stops.length === 1) return { url: openUrl(stops[0], tripDestination), truncated: false };
    const maxStops = MAX_URL_WAYPOINTS + 2;
    const used = stops.slice(0, maxStops);
    const url = directionsUrl({
      origin: used[0],
      destination: used[used.length - 1],
      waypoints: used.slice(1, -1),
      mode: dominantMode(stops),
    }, tripDestination);
    return { url, truncated: stops.length > maxStops };
  }

  // ---------- 嵌入式地圖（顯示在頁面內） ----------
  // cfg = { provider: 'embed-api' | 'fallback', key }

  function embedPlaceUrl(cfg, stop, destination) {
    if (cfg.provider === 'embed-api') {
      const p = new URLSearchParams({ key: cfg.key, q: embedLoc(stop, destination), language: 'zh-TW' });
      return `https://www.google.com/maps/embed/v1/place?${p}`;
    }
    const p = new URLSearchParams({ q: textLoc(stop, destination), z: '15', hl: 'zh-TW', output: 'embed' });
    return `https://maps.google.com/maps?${p}`;
  }

  function embedRouteUrl(cfg, stops, destination, mode) {
    if (cfg.provider === 'embed-api') {
      const p = new URLSearchParams({
        key: cfg.key,
        origin: embedLoc(stops[0], destination),
        destination: embedLoc(stops[stops.length - 1], destination),
        language: 'zh-TW',
      });
      const mid = stops.slice(1, -1).slice(0, MAX_EMBED_WAYPOINTS);
      if (mid.length) p.set('waypoints', mid.map((s) => embedLoc(s, destination)).join('|'));
      if (MODES[mode]) p.set('mode', MODES[mode]);
      return `https://www.google.com/maps/embed/v1/directions?${p}`;
    }
    // 備用：格式為 saddr=起點&daddr=第一站+to:第二站+to:…（+to: 的「+」不能被編碼）
    const rest = stops.slice(1).map((s) => encodeURIComponent(textLoc(s, destination))).join('+to:');
    let url = `https://maps.google.com/maps?saddr=${encodeURIComponent(textLoc(stops[0], destination))}&daddr=${rest}`;
    const flag = FALLBACK_DIRFLG[MODES[mode]];
    if (flag) url += `&dirflg=${flag}`;
    return `${url}&hl=zh-TW&output=embed`;
  }

  // 試算表的 map_url 是使用者輸入的內容：只放行 Google Maps 的 https 網址，其餘一律忽略（防止 javascript: 與偽裝網域）
  function safeMapUrl(value) {
    if (typeof value !== 'string' || !value.trim()) return '';
    let url;
    try { url = new URL(value.trim()); } catch (e) { return ''; }
    if (url.protocol !== 'https:' || url.username || url.password) return '';
    const host = url.hostname.toLowerCase();
    const googleHost = /^(?:www\.|maps\.)?google\.(?:com|com\.[a-z]{2}|co\.[a-z]{2}|[a-z]{2})$/.test(host);
    if (googleHost && (host.startsWith('maps.') || url.pathname.startsWith('/maps'))) return url.href;
    if (host === 'maps.app.goo.gl' || (host === 'goo.gl' && url.pathname.startsWith('/maps'))) return url.href;
    return '';
  }

  // 「在 Google Maps 開啟」：有使用者貼的原始連結就用它（最貼近當初選的地點），否則用座標或名稱組出連結
  function openUrl(stop, destination) {
    return safeMapUrl(stop.map_url) || placeUrl(stop, destination);
  }

  // 「在高德地圖開啟」：有座標用座標（高德座標系），否則用名稱搜尋。網址格式為高德官方的 uri.amap.com
  function amapUrl(stop) {
    const name = encodeURIComponent(stop.place_name || '');
    if (hasCoords(stop)) return `https://uri.amap.com/marker?position=${stop.longitude},${stop.latitude}&name=${name}&coordinate=gaode&callnative=0`;
    return `https://uri.amap.com/search?keyword=${name}&callnative=0`;
  }

  return { amapUrl, safeMapUrl, openUrl, modeLabel, isApproximate, dominantMode, placeUrl, legUrl, dayRouteUrl, embedPlaceUrl, embedRouteUrl, MAX_URL_WAYPOINTS };
})();
