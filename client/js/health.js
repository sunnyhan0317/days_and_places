// 顯示後端與資料庫連線狀態（開發階段用）
(async function () {
  const el = document.getElementById('health-status');
  if (!el) return;
  try {
    const res = await fetch('/api/health');
    const data = await res.json();
    if (data.ok) {
      el.textContent = '伺服器與資料庫連線正常';
      el.classList.add('ok');
    } else {
      el.textContent = '伺服器運作中，資料庫尚未連線';
      el.classList.add('bad');
    }
  } catch (e) {
    el.textContent = '無法連線到伺服器';
    el.classList.add('bad');
  }
})();
