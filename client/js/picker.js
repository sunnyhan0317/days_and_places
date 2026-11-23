// Google Picker 封裝。
// 流程：以 Google Identity Services 取得「僅限瀏覽器記憶體、約一小時有效」的 drive.file Access Token，
// 再開啟 Picker 讓使用者選取試算表。選取後 Google 會把該檔案的存取權授予本應用程式，
// 之後由後端用 Owner 已加密保存的授權去確認並使用。這個 Token 不會傳給伺服器，也不會儲存。
const DPPicker = (function () {
  const DRIVE_FILE = 'https://www.googleapis.com/auth/drive.file';
  let cfg = null;
  let tokenClient = null;
  let preparing = null;
  let onToken = null;
  let onError = null;
  const scripts = new Map();

  function loadScript(src) {
    if (!scripts.has(src)) {
      scripts.set(src, new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = src;
        s.async = true;
        s.onload = resolve;
        s.onerror = () => { scripts.delete(src); reject(new Error(`載入失敗：${src}`)); };
        document.head.appendChild(s);
      }));
    }
    return scripts.get(src);
  }

  // 頁面載入時先準備好，使用者按下按鈕時才能立刻開啟彈出視窗（否則會被瀏覽器當作非使用者操作而擋下）
  function prepare() {
    if (!preparing) {
      preparing = (async () => {
        const r = await apiFetch('/api/google/picker-config');
        if (!r.ok || !r.data || !r.data.ok) {
          const e = new Error((r.data && r.data.message) || '無法取得 Picker 設定');
          e.code = (r.data && r.data.code) || 'CONFIG';
          throw e;
        }
        cfg = r.data;
        await Promise.all([
          loadScript('https://accounts.google.com/gsi/client'),
          loadScript('https://apis.google.com/js/api.js'),
        ]);
        await new Promise((resolve, reject) =>
          gapi.load('picker', { callback: resolve, onerror: reject, timeout: 10000, ontimeout: reject })
        );
        tokenClient = google.accounts.oauth2.initTokenClient({
          client_id: cfg.clientId,
          scope: DRIVE_FILE,
          hint: cfg.email,
          callback: (resp) => onToken && onToken(resp),
          error_callback: (err) => onError && onError(err),
        });
      })().catch((e) => { preparing = null; throw e; });
    }
    return preparing;
  }

  const isReady = () => !!(cfg && tokenClient);
  const fail = (code, message) => Object.assign(new Error(message || code), { code });

  function openPicker(token, resolve) {
    // 不在這裡過濾擁有者：讓使用者能看到所有試算表，若選到非自己擁有的，伺服器會明確說明原因
    const view = new google.picker.DocsView(google.picker.ViewId.SPREADSHEETS);
    new google.picker.PickerBuilder()
      .addView(view)
      .setOAuthToken(token)
      .setDeveloperKey(cfg.apiKey)
      .setAppId(cfg.appId) // drive.file 必須指定專案編號，選取的檔案才會授權給本應用程式
      .setLocale('zh-TW')
      .setTitle('選擇要連結的試算表')
      .setCallback((data) => {
        const action = data[google.picker.Response.ACTION];
        if (action === google.picker.Action.PICKED) {
          const doc = data[google.picker.Response.DOCUMENTS][0];
          resolve({ id: doc[google.picker.Document.ID], name: doc[google.picker.Document.NAME] });
        } else if (action === google.picker.Action.CANCEL) {
          resolve(null);
        }
      })
      .build()
      .setVisible(true);
  }

  // 必須在使用者點擊的同一個事件中呼叫（且 isReady() 為 true）
  function pick() {
    return new Promise((resolve, reject) => {
      if (!isReady()) return reject(fail('NOT_READY', 'Google 選取器尚未準備好'));
      onToken = (resp) => {
        if (resp.error) return reject(fail(`TOKEN_${resp.error}`, resp.error));
        if (!google.accounts.oauth2.hasGrantedAllScopes(resp, DRIVE_FILE)) return reject(fail('SCOPE', '未授予 Drive 檔案權限'));
        openPicker(resp.access_token, resolve);
      };
      onError = (err) => reject(fail(`POPUP_${err && err.type}`, err && err.message));
      tokenClient.requestAccessToken({ prompt: '' });
    });
  }

  return { prepare, isReady, pick };
})();