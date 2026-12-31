// 高德 JS API 2.0 需要 'unsafe-eval'（會用字串執行程式）與行內腳本。
// 為了不削弱整個網站，只有「旅行頁」且「已設定高德 JS Key」時，才在該頁的 script-src 加上這兩項；其他頁面維持嚴格。
function relaxScriptSrc(header) {
  if (typeof header !== 'string') return header;
  return header.split(';').map((part) => {
    const t = part.trim();
    if (!/^script-src(\s|$)/.test(t)) return part;
    const extra = ["'unsafe-eval'", "'unsafe-inline'"].filter((x) => !t.includes(x));
    return extra.length ? `${t} ${extra.join(' ')}` : t;
  }).join(';');
}
module.exports = { relaxScriptSrc };
