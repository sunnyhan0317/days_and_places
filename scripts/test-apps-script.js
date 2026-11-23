/**
 * Phase 4A 驗證工具：測試 Express ↔ Apps Script 的整合。
 *
 * 用法：
 *   node scripts/test-apps-script.js <spreadsheetId>          完整測試（請使用「全新空白」的測試試算表）
 *   node scripts/test-apps-script.js <spreadsheetId> --read   只讀取並印出目前資料（手動編輯試算表後使用）
 */
const { callAppsScript, buildRequest, postRaw } = require('../server/services/appsScript');

const TRIP = 'a1b2c3d4e5f60718293a4b5c';
const OTHER_TRIP = 'ffffffffffffffffffffffff';
const [, , spreadsheetId, flag] = process.argv;

if (!spreadsheetId) {
  console.error('請提供試算表 ID：node scripts/test-apps-script.js <spreadsheetId>');
  process.exit(1);
}

let failed = 0;
function check(name, cond, extra = '') {
  if (!cond) failed++;
  console.log(`${cond ? '✅' : '❌'} ${name}${extra ? ' — ' + extra : ''}`);
}
async function expectError(name, code, fn) {
  try {
    await fn();
    check(name, false, '預期失敗，但成功了');
  } catch (e) {
    check(name, e.code === code, `收到 ${e.code}`);
  }
}

async function readOnly() {
  const v = await callAppsScript('getVersion', spreadsheetId, { tripId: TRIP });
  console.log('getVersion:', JSON.stringify(v));
  const all = await callAppsScript('getAll', spreadsheetId, { tripId: TRIP });
  console.log(JSON.stringify(all, null, 2));
}

async function full() {
  console.log('--- 連線與安全性 ---');
  const ping = await callAppsScript('ping', '');
  check('ping', ping.pong === true, `scriptVersion ${ping.scriptVersion}`);

  let r = await postRaw(buildRequest('ping', '', {}, { sig: 'f'.repeat(64) }));
  check('錯誤簽章被拒絕', r.code === 'BAD_SIGNATURE', `收到 ${r.code}`);

  r = await postRaw(buildRequest('ping', '', {}, { ts: Math.floor(Date.now() / 1000) - 1000 }));
  check('過期時間戳被拒絕（若 sig 不符則先收到 BAD_SIGNATURE 亦可）', ['EXPIRED', 'BAD_SIGNATURE'].includes(r.code), `收到 ${r.code}`);

  const replay = buildRequest('ping', '', {});
  const first = await postRaw(replay);
  const second = await postRaw(replay);
  check('同一請求第一次成功', first.ok === true);
  check('重放同一請求被拒絕', second.code === 'REPLAY', `收到 ${second.code}`);

  console.log('--- 試算表初始化 ---');
  const before = await callAppsScript('validateSheet', spreadsheetId, { tripId: TRIP });
  console.log('   初始狀態 missing:', before.missing.join(', ') || '無');

  const init = await callAppsScript('initSheet', spreadsheetId, {
    tripId: TRIP, tripName: '測試旅行', destination: '京都', startDate: '2026-12-01', endDate: '2026-12-05',
    description: 'Phase 4A 測試', timezone: 'Asia/Taipei', mode: 'new', installTriggers: true,
  });
  check('initSheet 成功', Array.isArray(init.initialized), `建立：${init.initialized.join(', ') || '無'}；已存在：${init.alreadyPresent.join(', ') || '無'}`);
  check('觸發器已安裝', init.triggersInstalled === true);
  check('Schedule 已加上 map_url 欄位', ['added', 'present'].includes(init.mapUrl), init.mapUrl);
  if (init.warnings.length) console.log('   ⚠️ 警告：', init.warnings);

  const after = await callAppsScript('validateSheet', spreadsheetId, { tripId: TRIP });
  check('初始化後格式驗證通過', after.valid === true);

  const init2 = await callAppsScript('initSheet', spreadsheetId, {
    tripId: TRIP, tripName: '測試旅行', destination: '京都', startDate: '2026-12-01', endDate: '2026-12-05', mode: 'existing',
  });
  check('重複初始化不會重建（冪等）', init2.initialized.length === 0, `已存在：${init2.alreadyPresent.join(', ')}`);

  console.log('--- 讀取 ---');
  const all = await callAppsScript('getAll', spreadsheetId, { tripId: TRIP });
  check('getAll 回傳 TripInfo', all.tripInfo && all.tripInfo.trip_name === '測試旅行');
  check('getAll 回報 map_url 功能可用', all.features && all.features.mapUrl === true);
  check('Schedule 目前為空', Array.isArray(all.schedule) && all.schedule.length === 0);
  const ver = await callAppsScript('getVersion', spreadsheetId, { tripId: TRIP });
  check('getVersion 回傳版本', typeof ver.dataVersion === 'number', `dataVersion = ${ver.dataVersion}`);

  console.log('--- 旅行綁定 ---');
  await expectError('用別的 tripId 讀取被拒絕', 'TRIP_MISMATCH', () => callAppsScript('getAll', spreadsheetId, { tripId: OTHER_TRIP }));
  await expectError('用別的 tripId 初始化被拒絕', 'BOUND_TO_OTHER_TRIP', () =>
    callAppsScript('initSheet', spreadsheetId, { tripId: OTHER_TRIP, tripName: 'x', destination: 'y', startDate: '2026-12-01', endDate: '2026-12-02', mode: 'existing' }));
  await expectError('不存在的試算表', 'SPREADSHEET_NOT_FOUND', () =>
    callAppsScript('getVersion', 'x'.repeat(44), { tripId: TRIP }));

  console.log(failed ? `\n❌ 有 ${failed} 項失敗` : '\n✅ 全部通過。接下來請依說明手動編輯試算表，再用 --read 驗證。');
  process.exitCode = failed ? 1 : 0;
}

(flag === '--read' ? readOnly() : full()).catch((e) => {
  console.error(`\n❌ 測試中斷：[${e.code || e.name}] ${e.message}`);
  if (e.details) console.error(JSON.stringify(e.details, null, 2));
  process.exit(1);
});
