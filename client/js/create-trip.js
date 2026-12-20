(async function () {
  const me = await apiFetch('/api/users/me');
  if (me.status === 401) return location.replace('/login.html');

  const form = document.getElementById('trip-form');
  const startEl = document.getElementById('startDate');
  const endEl = document.getElementById('endDate');
  const errBox = document.getElementById('form-error');
  const btn = document.getElementById('submit-btn');
  const fields = ['title', 'destination', 'startDate', 'endDate', 'description'];
  const coverFile = document.getElementById('coverFile');
  const coverPreview = document.getElementById('cover-preview');
  const coverError = document.getElementById('cover-error');
  coverFile.addEventListener('change', async () => {
    coverError.textContent = '';
    coverPreview.classList.add('d-none');
    const f = coverFile.files[0];
    if (!f) return;
    try {
      const blob = await resizeImageToBlob(f); // 先在本機檢查、縮圖，只是預覽，建立旅行後才會上傳
      coverPreview.src = URL.createObjectURL(blob);
      coverPreview.classList.remove('d-none');
    } catch (e) { coverError.textContent = e.message; coverFile.value = ''; }
  });

  // 結束日期不可早於開始日期
  startEl.addEventListener('change', () => {
    endEl.min = startEl.value;
    if (endEl.value && endEl.value < startEl.value) endEl.value = startEl.value;
  });

  function clearErrors() {
    errBox.classList.add('d-none');
    fields.forEach((f) => document.getElementById(f).classList.remove('is-invalid'));
    document.querySelectorAll('[data-error-for]').forEach((el) => (el.textContent = ''));
  }

  function showErrors(errors) {
    for (const [field, msg] of Object.entries(errors)) {
      const input = document.getElementById(field);
      if (input) input.classList.add('is-invalid');
      const box = document.querySelector(`[data-error-for="${field}"]`);
      if (box) box.textContent = msg;
    }
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearErrors();
    btn.disabled = true;

    const body = {};
    fields.forEach((f) => (body[f] = document.getElementById(f).value));
    body.sheetMode = form.querySelector('input[name="sheetMode"]:checked').value;

    const { status, data } = await apiFetch('/api/trips', { method: 'POST', body: JSON.stringify(body) });
    if (status === 401) return location.replace('/login.html');
    if (status === 201 && data.ok) {
      const f = coverFile.files[0];
      if (f) { try { await uploadCover(data.trip.id, f); } catch (e) { /* 封面失敗不影響旅行建立，之後可在「編輯旅行資訊」重新上傳 */ } }
      return location.replace(`/trip.html?id=${encodeURIComponent(data.trip.id)}`);
    }

    btn.disabled = false;
    if (data && data.code === 'VALIDATION') return showErrors(data.errors);
    errBox.textContent = (data && data.message) || '建立失敗，請稍後再試。';
    errBox.classList.remove('d-none');
  });
})();
