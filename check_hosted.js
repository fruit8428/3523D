// 社慶、分區聯合例會（報名系統畫面）：按鈕、建立表單、清單與收款、報名頁的匯款資料、上鎖、地區帳號不外露、別分區看不到。
// 需先啟動 8000 埠。雲端小程式用假的回應；所有寫入 Supabase 的請求都擋下。SHOT=資料夾 時會存截圖。
const puppeteer = require('puppeteer');
(async () => {
  const b = await puppeteer.launch({ headless: 'new' }); const p = await b.newPage();
  await p.setViewport({ width: 1300, height: 1000 });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  const dialogs = []; p.on('dialog', d => { dialogs.push(d.message()); d.accept(); });
  const calls = []; let list = null, reply = null, writes = 0;
  await p.setRequestInterception(true);
  p.on('request', r => {
    const u = r.url(), m = r.method(), cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    if (m === 'OPTIONS' && (u.includes('/functions/v1/') || u.includes('/rest/v1/'))) return r.respond({ status: 204, headers: cors });
    if (u.includes('/functions/v1/')) {
      let body = {}; try { body = JSON.parse(r.postData() || '{}'); } catch (e) {}
      calls.push(body);
      let out = { ok: true, events: [], people: [] };
      if (body.action === 'cal_desk_hosted_list') out = list;
      if (/hosted_(save|paid|delete)/.test(body.action || '')) out = reply || { ok: true, created: !(body.event && body.event.key), name: '測試', key: 'k', calendar: true };
      return r.respond({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify(out) });
    }
    if (u.includes('/rest/v1/') && m !== 'GET' && m !== 'HEAD') { writes++; return r.respond({ status: 200, contentType: 'application/json', headers: cors, body: '[]' }); }
    r.continue();
  });
  const ok = (n, c) => { console.log((c ? '✅ ' : '❌ ') + n); if (!c) process.exitCode = 1; };
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const shot = async n => { if (process.env.SHOT) await p.screenshot({ path: `${process.env.SHOT}/${n}.png` }); };
  const vis = sel => p.$eval(sel, e => { const s = getComputedStyle(e); return s.display !== 'none' && e.getClientRects().length > 0; }).catch(() => false);
  await p.goto('http://localhost:8000/index.html'); await wait(2500);
  // 換成固定的假資料，以「社執秘」身分登入
  const login = club => p.evaluate(c => {
    window.pullRemoteState = async () => {}; window.saveToStorage = async () => true;
    loggedInUser = { club: c, isSuperAdmin: false }; document.getElementById('loginOverlay').classList.add('hidden');
    populateClubSelector(); selectClub(c); selectCategory('anv');
  }, club);
  await p.evaluate(() => {
    DISTRICT.hostedEnabled = true;
    divisionsData = [{ id: 1, name: '第一分區', clubs: [{ name: '甲扶輪社' }, { name: '乙扶輪社' }] }, { id: 2, name: '第二分區', clubs: [{ name: '丙扶輪社' }] }];
    categoriesData = [{ id: 'anv', name: '社慶', themeColor: 'rose', allowSponsors: true, subEvents: ['第一分區聯合例會（甲主辦 2026-27）', '甲社社慶（2026-27）'] }, { id: 'sem', name: '研討會', themeColor: 'blue', allowSponsors: false, subEvents: ['研習'] }];
    const J = 'anv::第一分區聯合例會（甲主辦 2026-27）', A = 'anv::甲社社慶（2026-27）', pay = { bankName: '台灣銀行', branch: '松山', accountName: '甲扶輪社', accountNo: '001-222', note: '請寫社名' };
    chairConfig = { sponsorshipEnabled: true, subEventFees: { [J]: { feeAnnivMeal: 1500, feeFlower: 0 }, [A]: { feeAnnivMeal: 1200, feeFlower: 3000 } }, eventDates: {}, regDeadlines: {}, eventDMs: {}, bankAccount: { bankName: '地區銀行', bankCode: '011', branch: '', accountName: '地區', accountNo: '999-DIST' },
      hostedEvents: { [J]: { kind: 'joint', host: '甲扶輪社', open: true, status: 'confirmed', pay }, [A]: { kind: 'anniv', host: '甲扶輪社', open: false, status: 'confirmed', pay } } };
    appAuthData = { clubPasswords: {}, eventChairs: { [J]: ['甲扶輪社'], [A]: ['甲扶輪社'] } };
    registrationOrders = {}; chairPaymentRecords = {}; currentCatId = 'anv'; currentSubEventIndex = 0;
    clubMemberDatabase = { 甲扶輪社: [{ id: 1, name: '王', nickname: 'A', role: '社友' }], 乙扶輪社: [{ id: 2, name: '李', nickname: 'B', role: '社友' }, { id: 3, name: '林', nickname: 'C', role: '社友' }], 丙扶輪社: [{ id: 4, name: '張', nickname: 'D', role: '社友' }] };
  });
  // ---------- 友社執秘 ----------
  await login('乙扶輪社'); await wait(300);
  ok('友社：選單看得到同分區聯合例會', (await p.$$eval('#subEventSelect option', o => o.map(x => x.textContent))).length === 2);
  await p.evaluate(() => { clubMemberDatabase['乙扶輪社'].forEach(m => toggleMemberSelection(m.id, true)); }); await wait(200);
  ok('應繳＝人數 × 餐費', (await p.$eval('#remitRequiredAmount', e => e.innerText)).includes('3,000'));
  ok('匯款資料是主辦社的，不是地區帳號', (await p.$eval('#remitAccountNo', e => e.innerText)) === '001-222' && (await p.$eval('#remitHostedNote', e => e.innerText)).includes('甲扶輪社') && await vis('#remitHostedNote') && !(await p.$eval('#remitInfoBox', e => e.innerText)).includes('自動核對入帳'));
  ok('聯合例會不顯示社慶花款', !(await vis('#sponsorshipSelectionBox')));
  await p.evaluate(() => document.getElementById('remitInfoBox').scrollIntoView({ block: 'center' })); await shot('1-友社匯款');
  ok('地區入帳不會自動配到聯合例會', await p.evaluate(() => { registrationOrders['第一分區聯合例會（甲主辦 2026-27）'] = [{ clubName: '乙扶輪社', grandTotal: 3000, items: [] }]; return findAutoMatchTarget({ note: '乙扶輪社', amount: 3000 }) === null; }));
  await p.evaluate(() => { registrationOrders = {}; document.getElementById('subEventSelect').value = 1; changeSubEvent(1); }); await wait(200);
  ok('尚未開放：上鎖，標示原因', await p.evaluate(() => isEventLockedToday) && (await p.$eval('#eventStatusBadge', e => e.innerText)).includes('尚未開放'));
  ok('社慶有花款選項', await vis('#sponsorshipSelectionBox'));
  await p.evaluate(() => { selectCategory('sem'); }); await wait(200);
  ok('其他活動照舊顯示地區帳號', (await p.$eval('#remitAccountNo', e => e.innerText)) === '999-DIST' && !(await vis('#remitHostedNote')));
  // ---------- 別的分區 ----------
  await login('丙扶輪社'); await wait(300);
  ok('別的分區：選單沒有這場聯合例會，社慶照舊看得到', JSON.stringify(await p.$$eval('#subEventSelect option', o => o.map(x => x.textContent))) === JSON.stringify(['甲社社慶（2026-27）']) && (await p.$eval('#catTitle', e => e.innerText)).includes('社慶'));
  // ---------- 主辦社 ----------
  await login('甲扶輪社'); await wait(300);
  ok('主辦社自動成為主委；看不到地區匯款帳號、入帳明細、全地區繳費表', await p.evaluate(() => currentRole === 'chair') && !(await vis('#bankMailPanel')) && !(await vis('#eventIncomeSection')) && !(await vis('#chairDivisionPaymentSection')));
  ok('活動設定裡的日期與費用鎖住（只能在新視窗改）', await p.$eval('#cfgFeeAnnivMeal', e => e.disabled));
  await p.evaluate(() => { selectCategory('sem'); }); ok('換到別的活動就解鎖', await p.$eval('#cfgFeeAnnivMeal', e => !e.disabled)); await p.evaluate(() => selectCategory('anv'));
  ok('按鈕出現', await vis('#hostedEventsBtn'));
  const J = 'anv::第一分區聯合例會（甲主辦 2026-27）', pay = { bankName: '台灣銀行', branch: '松山', accountName: '甲扶輪社', accountNo: '001-222', note: '' };
  list = { ok: true, club: '甲扶輪社', division: '第一分區', divisionClubs: [], ready: true, lastPay: pay, events: [
    { key: J, name: '第一分區聯合例會（甲主辦 2026-27）', kind: 'joint', legacy: false, open: true, cancelled: false, date: '2027-03-12', start: '18:00', end: '21:00', deadline: '2027-03-10T18:00', fee: 1500, flower: 0, pay, location: '國賓飯店', address: '', dressCode: '', contactPerson: '', contactPhone: '', notes: '', gov: [{ name: 'DG <b>Fruit', reply: '' }],
      clubs: [{ club: '甲扶輪社', people: 10, amount: 15000, paid: true, paidAmount: 15000 }, { club: '乙扶輪社', people: 2, amount: 3000, paid: false, paidAmount: 0 }] }] };
  writes = 0;
  await p.click('#hostedEventsBtn'); await p.waitForFunction(() => document.getElementById('heBody').innerText.includes('聯合例會'));
  const txt = await p.$eval('#heBody', e => e.innerText);
  ok('清單：各社人數、應繳、合計、總監回覆；特殊符號不會變成網頁碼', txt.includes('18,000') && txt.includes('已收 NT$ 15,000') && txt.includes('待回覆') && txt.includes('DG <b>Fruit'));
  ok('有人報名的活動沒有刪除鈕', !(await p.$('#heBody button[onclick^="heDelete"]')));
  await shot('2-主辦社清單');
  await p.click('#heBody button[onclick="hePaid(0,1,true)"]'); await wait(300);
  ok('標記已收款', calls.some(c => c.action === 'cal_desk_hosted_paid' && c.payClub === '乙扶輪社' && c.paid === true && c.key === J));
  await p.click('#heBody button[onclick="heToggleOpen(0)"]'); await wait(300);
  const sv = calls.filter(c => c.action === 'cal_desk_hosted_save').pop();
  ok('暫停報名：其他內容原封不動', sv && sv.event.open === false && sv.event.fee === 1500 && sv.event.location === '國賓飯店' && sv.event.pay.accountNo === '001-222');
  await p.click('#heBody button[onclick^="heEdit(-1,\'joint\'"]'); await wait(200);
  ok('新增聯合例會：帶出上次匯款資料、沒有花款欄位、餐費留空', await p.$eval('#hePayNo', e => e.value) === '001-222' && !(await p.$('#heFlower')) && await p.$eval('#heFee', e => e.value) === '');
  await shot('3-建立表單');
  await p.click('#heSaveBtn'); ok('沒填日期：擋下並說明', (await p.$eval('#heMsg', e => e.innerText)).includes('日期'));
  await p.$eval('#heDate', e => { e.value = '2027-05-05'; }); await p.click('#heSaveBtn'); ok('沒填餐費：擋下並說明', (await p.$eval('#heMsg', e => e.innerText)).includes('金額'));
  await p.type('#heFee', '1600'); reply = { ok: false, code: 'HOSTED_NEED_PAY' }; await p.click('#heSaveBtn'); await wait(300);
  ok('雲端拒絕時：顯示原因、填的內容還在', (await p.$eval('#heMsg', e => e.innerText)).includes('帳號') && await p.$eval('#heFee', e => e.value) === '1600' && !(await p.$eval('#heSaveBtn', e => e.disabled)));
  reply = null; await p.click('#heSaveBtn'); await wait(400);
  ok('存檔後回到清單', !(await p.$('#heSaveBtn')) && calls.filter(c => c.action === 'cal_desk_hosted_save').pop().event.fee === '1600');
  ok('視窗的操作都不直接寫入報名主資料', writes === 0);
  await p.setViewport({ width: 390, height: 844 }); await p.evaluate(() => heEdit(-1, 'anniv')); await wait(200);
  ok('手機寬度不會左右捲動', await p.$eval('#hostedEventsOverlay', e => e.scrollWidth <= e.clientWidth + 1)); await shot('4-手機表單');
  // ---------- 地區沒開放這個功能 ----------
  await p.evaluate(() => { heClose(); DISTRICT.hostedEnabled = false; updateRolePermissionsUI(); });
  ok('地區沒開啟時：按鈕不出現、行為照舊', !(await vis('#hostedEventsBtn')) && await p.evaluate(() => currentHosted() === null));
  ok('沒有程式錯誤', errs.length === 0); if (errs.length) console.log(errs);
  await b.close();
})();
