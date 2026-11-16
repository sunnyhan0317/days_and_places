// 前端呼叫後端的共用函式。權限一律由後端判斷，前端只負責顯示。
async function apiFetch(url, options = {}) {
  const res = await fetch(url, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  let data = null;
  try { data = await res.json(); } catch (e) { /* 非 JSON 回應 */ }
  return { status: res.status, ok: res.ok, data };
}
