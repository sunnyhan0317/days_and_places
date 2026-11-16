(async function () {
  const messages = {
    denied: '你取消了 Google 登入。',
    state: '登入驗證已過期或不正確，請重新登入。',
    unverified: '此 Google 帳號的信箱尚未驗證，無法登入。',
    google: 'Google 驗證失敗，請稍後再試。',
    server: '伺服器發生錯誤，請稍後再試。',
  };

  const code = new URLSearchParams(location.search).get('error');
  if (code) {
    const box = document.getElementById('login-error');
    box.textContent = messages[code] || '登入失敗，請再試一次。';
    box.classList.remove('d-none');
  }

  // 已登入就直接前往個人首頁
  const { status } = await apiFetch('/api/users/me');
  if (status === 200) location.replace('/dashboard.html');
})();
