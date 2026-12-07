// 靜態安全檢查（不連網）：驗證課程規格中的硬性限制。執行：npm run audit
const fs = require('fs');
const path = require('path');
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === 'node_modules' ? [] : walk(path.join(d, e.name))) : [path.join(d, e.name)]));
let pass = 0, fail = 0;
const ck = (n, c, x) => { c ? pass++ : fail++; console.log(`${c ? 'OK  ' : 'FAIL'} ${n}${!c && x ? ' → ' + x : ''}`); };
const read = (f) => fs.readFileSync(f, 'utf8');
const client = walk('client').filter((f) => /\.(js|html)$/.test(f));
const server = walk('server').filter((f) => f.endsWith('.js'));

// 1. 前端不含祕密或後端專用設定
const bad = ['GOOGLE_CLIENT_SECRET', 'HMAC', 'TOKEN_ENC_KEY', 'MONGODB_URI', 'refresh_token', 'SESSION_SECRET', 'mongodb+srv'];
const leaks = client.flatMap((f) => bad.filter((b) => read(f).includes(b)).map((b) => `${f}: ${b}`));
ck('前端程式沒有任何祕密字串', !leaks.length, leaks.join('; '));
ck('前端沒有 mongodb / mongoose', !client.some((f) => /mongoose|mongodb/i.test(read(f))));

// 2. 網站沒有行程內容的新增／修改／刪除 API
const tripsRoutes = read('server/routes/trips.js');
const writes = [...tripsRoutes.matchAll(/router\.(post|put|patch|delete)\('([^']+)'/g)].map((m) => `${m[1].toUpperCase()} ${m[2]}`);
const itineraryWrites = writes.filter((w) => /schedule|notes|itinerary|places/i.test(w));
ck('沒有行程內容的寫入路由', !itineraryWrites.length, itineraryWrites.join(', '));
const feWrites = client.filter((f) => f.endsWith('.js')).flatMap((f) => [...read(f).matchAll(/\/(schedule|notes)[^'"`]*['"`][^)]*method:\s*['"`](POST|PUT|PATCH|DELETE)/g)].map(() => f));
ck('前端沒有對 schedule/notes 發出寫入請求', !feWrites.length, feWrites.join(', '));

// 2b. 前端統一使用自訂的提示框，不使用瀏覽器內建的 alert / confirm
const nativeDialogs = client.filter((f) => f.endsWith('.js')).flatMap((f) => read(f).split('\n').filter((l) => /(^|[^\w.])(alert|confirm)\(/.test(l) && !/^\s*\/\//.test(l)).map(() => f));
ck('前端沒有使用瀏覽器內建的 alert / confirm', !nativeDialogs.length, [...new Set(nativeDialogs)].join(', '));

// 3. 所有 /api/trips 路由都要求登入；管理類路由都要求 Owner
ck('trips 路由整體套用 requireAuth', /router\.use\(requireAuth\)/.test(tripsRoutes));
const adminLines = tripsRoutes.split('\n').filter((l) => /router\.(post|patch|delete|get)\('\/:id\/(invite|requests|members\/admin|members\/:mid|sync-permissions|transfer|activity|data-source)/.test(l));
ck('所有管理路由都有 requireOwner', adminLines.length >= 10 && adminLines.every((l) => l.includes('requireOwner')), adminLines.filter((l) => !l.includes('requireOwner')).join(' | '));
// 已封存旅行的還原／永久刪除不經 loadMembership（它只放行 active 旅行），改由控制器內的 loadArchivedOwn 檢查「Owner 且已封存」
const ARCHIVED_OK = [/'\/:id\/restore'/, /router\.delete\('\/:id',/];
ck('所有 /:id 路由都經過 loadMembership（封存旅行的還原／刪除除外）', tripsRoutes.split('\n').filter((l) => /router\.\w+\('\/:id/.test(l)).every((l) => l.includes('loadMembership') || ARCHIVED_OK.some((re) => re.test(l))));
const tc = read('server/controllers/tripController.js');
ck('還原／永久刪除只允許 Owner 且旅行已封存', /role: 'Owner'[^\n]*status: 'active'/.test(tc) && /status !== 'archived'/.test(tc) && /CONFIRM_MISMATCH/.test(tc));

// 4. 憑證與 Apps Script
const gc = read('server/models/GoogleCredential.js');
ck('Refresh Token 欄位預設不被查詢（select:false）', /select:\s*false/.test(gc));
ck('伺服器端沒有 console.log 輸出 token', !server.some((f) => /console\.\w+\([^)]*(refresh|access)_?token/i.test(read(f))));
ck('Apps Script 請求有 HMAC 簽章', /createHmac\('sha256'/.test(read('server/services/appsScript.js')));
ck('Apps Script 專案內沒有寫死的 HMAC 密鑰', !/HMAC_SECRET\s*=\s*['"][^'"]{8,}/.test(walk('apps-script').map(read).join('\n')));

// 5. 部署相關
ck('.env 在 .gitignore', /^\.env$/m.test(read('.gitignore')));
ck('.env.example 沒有真實密鑰（值皆為空或範例）', !/^(SESSION_SECRET|GOOGLE_CLIENT_SECRET|TOKEN_ENC_KEY|APPS_SCRIPT_HMAC_SECRET)=.+/m.test(read('.env.example')));
ck('Session Cookie 為 httpOnly / secure(prod) / sameSite', /httpOnly:\s*true/.test(read('server/config/session.js')) && /secure:\s*env\.isProd/.test(read('server/config/session.js')) && /sameSite/.test(read('server/config/session.js')));
ck('啟用 helmet 與 originCheck', /helmet\(/.test(read('server/app.js')) && /originCheck/.test(read('server/app.js')));

// 6. 旅行手帳功能（天氣）
const wx = read('server/services/weather.js');
ck('天氣路由需成員身分並有速率限制', /router\.get\('\/:id\/weather', loadMembership, weatherLimit/.test(tripsRoutes));
ck('天氣只由後端呼叫，前端不直接連外部天氣服務', !read('client/js/trip.js').includes('open-meteo') && !read('client/js/itinerary.js').includes('open-meteo'));
ck('天氣座標四捨五入後才送出', /Math.round\(n \* 100\) \/ 100/.test(wx));
ck('天氣回應不含座標', !/latitude|longitude|lat:|lng:/.test(read('server/controllers/scheduleController.js').split('getTripWeather')[1] || ''));

// 7. 個人資料與目前位置天氣
const usersRoute = read('server/routes/users.js');
ck('修改個人資料與天氣路由都要求登入', /router\.patch\('\/me', requireAuth/.test(usersRoute) && /router\.get\('\/me\/weather', requireAuth, hereLimit/.test(usersRoute));
const pc = read('server/controllers/profileController.js');
ck('修改個人資料只作用在 req.user，不接受使用者 ID', /const u = req\.user/.test(pc) && !/req\.(params|body)\.(id|userId)/.test(pc) && !/findByIdAndUpdate|findOneAndUpdate|updateOne/.test(pc));
ck('頭像只接受小圖 data URL，並檢查檔頭（擋 SVG／外部網址）', read('server/utils/profile.js').includes('(?:jpeg|png|webp)') && !/svg/.test(read('server/utils/profile.js').replace(/\/\/.*$/gm, '')) && /MAGIC/.test(read('server/utils/profile.js')));
ck('登入不會覆蓋使用者自訂的頭像', /!user\.avatarCustom/.test(read('server/controllers/authController.js')));
ck('目前位置天氣只由後端呼叫，前端沒有直接連第三方', !read('client/js/shell.js').includes('open-meteo'));
ck('目前位置天氣的座標不寫入 localStorage／sessionStorage', !/(local|session)Storage\.setItem\([^)]*(lat|lng|coords)/i.test(read('client/js/shell.js')));

// 8. 旅行資訊編輯與移動時間
ck('修改旅行資訊只有 Owner 可以（PATCH /:id 需 requireOwner）', /router\.patch\('\/:id', loadMembership, requireOwner, updateTrip\)/.test(tripsRoutes));
ck('網站沒有任何新增／修改／刪除「行程內容」的 API（行程、備註）', !/router\.(post|put|patch|delete)\('\/:id\/(schedule|notes|stops)/.test(tripsRoutes));
ck('移動時間路由需成員身分並有速率限制', /router\.get\('\/:id\/travel', loadMembership, travelLimit/.test(tripsRoutes));
ck('前端沒有直接呼叫 Google 地圖路線服務（移動時間一律經後端）', !/directions|routes\.googleapis|maps\/api\/directions/i.test(read('client/js/trip.js') + read('client/js/itinerary.js') + read('client/js/recap.js')));
ck('試算表寫入旅行資訊失敗時，網站不更新（先寫試算表、再存網站）', (() => { const t = read('server/controllers/tripController.js'); const i = t.indexOf("'updateTripInfo'"); return i > 0 && t.indexOf('await trip.save()', i) > i; })());
ck('Apps Script 的 getTravelTimes／updateTripInfo 都會檢查旅行綁定', (() => { const a = read('apps-script/Travel.gs') + read('apps-script/SheetsService.gs'); return /function actionGetTravelTimes_[\s\S]*?assertTripBound_/.test(a) && /function actionUpdateTripInfo_[\s\S]*?assertTripBound_/.test(a); })());

console.log(`\n${pass} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
