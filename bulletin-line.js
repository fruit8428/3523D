// 社刊・社友在 LINE 閱讀（line.html；入口在行事曆的社內行程詳細頁，或網址 ?p=bulletin&ev=<行程代號>／&id=<社刊代號>）。
//   - 只讀得到「自己綁定的那一社」「已發行」的社刊（雲端用 LINE 驗證過的身分把關；草稿、別社的一律回找不到）。
//   - 閱讀畫面是 bulletin/preview.html（由社刊專案匯出，不要直接改），用 iframe 蓋滿畫面；
//     社刊內容由這裡向雲端讀取後傳進去，LINE 的身分（idToken）不交給那個頁面。
//   - 圖片網址有期限（1 小時），所以不快取內容，每次開啟都重新讀取。不存任何東西到 localStorage。
// 全域名稱以 bll 開頭；用到 line.html 的 api()、toast()，以及 calendar.js 的 calCurrent。
var bllIssue = null;          // 目前開著的那一期（給閱讀頁用的資料）
var BLL_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
var BLL_ERR = {
    BULLETIN_NOT_FOUND: '這一期社刊目前無法閱讀，可能尚未發行，或已經取消發行。',
    NOT_BOUND: '請先綁定身分，才能閱讀貴社的社刊。',
    BULLETIN_TABLE_MISSING: '這個地區尚未啟用社刊。',
    NETWORK: '網路連線不穩，請稍後再試。'
};

// 行事曆的行程詳細頁：這場行程有已發行的社刊，才在 #calBulletin 放「看本期社刊」按鈕（calendar.js 的 calOpenDetail 呼叫）
async function bllFill(eventId) {
    if (!(window.DISTRICT && DISTRICT.bulletinEnabled) || !BLL_UUID.test(String(eventId))) return;
    var r = await api('bulletin_events', { eventIds: [eventId] });
    var id = r && r.ok && r.events ? r.events[eventId] : '';
    var box = document.getElementById('calBulletin');
    if (!box || !id || !BLL_UUID.test(String(id))) return;
    if (typeof calCurrent !== 'undefined' && calCurrent && calCurrent.id !== eventId) return;     // 等待期間已經換看別的行程
    box.textContent = '';
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'calBulletinBtn';
    btn.className = 'mt-4 w-full bg-teal-700 active:bg-teal-800 text-white font-black text-xl rounded-xl py-4 shadow';
    btn.textContent = '📰 看本期社刊';
    btn.onclick = function () { bllOpen(id, false); };
    box.appendChild(btn);
}

// 開啟閱讀畫面。byEvent＝key 是行程代號；否則是社刊代號
async function bllOpen(key, byEvent) {
    bllClose();
    var ov = document.createElement('div');
    ov.id = 'bulletinLineOverlay';
    ov.className = 'fixed inset-0 z-50 bg-white flex flex-col';
    var bar = document.createElement('div');
    bar.className = 'shrink-0 flex items-center px-2 border-b border-slate-200 bg-white';
    var back = document.createElement('button');
    back.type = 'button';
    back.id = 'bulletinLineBack';
    back.className = 'text-base font-bold text-blue-700 px-2 py-3';
    back.textContent = '‹ 返回';
    back.onclick = bllClose;
    bar.appendChild(back);
    var body = document.createElement('div');
    body.id = 'bulletinLineBody';
    body.className = 'flex-1 min-h-0 flex flex-col';
    var note = document.createElement('div');
    note.className = 'p-8 text-center text-slate-500';
    note.textContent = '讀取中…';
    body.appendChild(note);
    ov.appendChild(bar); ov.appendChild(body);
    document.body.appendChild(ov);

    var r = await api('bulletin_read', byEvent ? { eventId: key } : { id: key });
    if (!document.getElementById('bulletinLineOverlay')) return;      // 等待期間已經按返回
    if (!r || !r.ok || !r.issue) {
        note.className = 'p-8 text-center text-slate-700 font-bold';
        note.textContent = BLL_ERR[r && r.code] || '暫時無法讀取社刊，請稍後再試。';
        return;
    }
    bllIssue = r.issue;
    var frame = document.createElement('iframe');
    frame.id = 'bulletinLineFrame';
    frame.title = '社刊';
    frame.className = 'flex-1 w-full border-0';
    frame.src = './bulletin/preview.html?t=' + Date.now();          // 每次開啟都重新抓，避免 LINE 用到舊版
    body.textContent = '';
    body.appendChild(frame);
}
function bllClose() {
    var ov = document.getElementById('bulletinLineOverlay');
    if (ov) ov.remove();
    bllIssue = null;
}
// 閱讀頁載入好了會說一聲，這時把社刊內容傳進去（只回應自己開的那個 iframe、同一個網站）
window.addEventListener('message', function (e) {
    if (e.origin !== location.origin || !e.data || e.data.type !== 'rotary-ready' || !bllIssue) return;
    var frame = document.getElementById('bulletinLineFrame');
    if (!frame || e.source !== frame.contentWindow) return;
    frame.contentWindow.postMessage({ type: 'rotary-issue', issue: bllIssue, search: '' }, location.origin);
});

// 直接用網址開啟（?p=bulletin&ev=… 或 &id=…）：底下先放行事曆，再蓋上社刊
async function bulletinStart() {
    var q = new URLSearchParams(location.search);
    var ev = q.get('ev') || '', id = q.get('id') || '';
    if (typeof calendarStart === 'function') await calendarStart();
    if (BLL_UUID.test(id)) return bllOpen(id, false);
    if (BLL_UUID.test(ev)) return bllOpen(ev, true);
    if (typeof toast === 'function') toast('社刊的連結不完整');
}
