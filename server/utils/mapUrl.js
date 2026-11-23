// 只放行 Google Maps 的 https 連結。試算表的 map_url 是使用者（含 Editor）輸入的內容，
// 絕不能直接當成網頁連結輸出，否則 javascript: 或偽裝網域的連結會變成 XSS／釣魚入口。
function safeMapUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return '';
  let url;
  try {
    url = new URL(value.trim());
  } catch (e) {
    return '';
  }
  if (url.protocol !== 'https:' || url.username || url.password) return '';
  const host = url.hostname.toLowerCase();
  const googleHost = /^(?:www\.|maps\.)?google\.(?:com|com\.[a-z]{2}|co\.[a-z]{2}|[a-z]{2})$/.test(host);
  if (googleHost && (host.startsWith('maps.') || url.pathname.startsWith('/maps'))) return url.href;
  if (host === 'maps.app.goo.gl' || (host === 'goo.gl' && url.pathname.startsWith('/maps'))) return url.href;
  return '';
}

module.exports = { safeMapUrl };
