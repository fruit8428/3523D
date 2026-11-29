// 社刊：各社執秘每週編輯、發行；社友在 LINE 行事曆的例會行程上閱讀。
//   - 開放方式：地區設定檔 bulletinEnabled，加上行事曆後台逐社開放（bulletin_clubs.enabled）；沒開放的社看不到按鈕，雲端也會擋。
//   - 編輯台本身是 bulletin/ 資料夾裡的獨立頁面（由社刊專案匯出，不要直接改那個資料夾），用 iframe 開在這裡。
//   - 社刊內容與圖片都在雲端前端讀不到的資料表與不公開的儲存空間（經雲端小程式 line-checkin 的 bulletin_desk_* 動作）；
//     絕不寫進 app_storage，這個檔案的任何操作都不呼叫 saveToStorage()。
//   - 社密碼不傳進編輯台：編輯台透過 window.blBridge.api() 請這一頁代為呼叫雲端（用 lineBindingsApi，與社費推播同一做法）。
// 全域名稱以 bl 開頭（index.html 的按鈕用 onclick 呼叫，所以都必須是全域函式）。
var blBtnState = { club: '', enabled: false, at: 0 };
var blOpenClub = '';      // 編輯台開著時＝開啟當下的社；沒開＝空字串

// ---------- 快捷列按鈕：開放的社才顯示 ----------
// 由 updateRolePermissionsUI() 呼叫（很頻繁），所以同一社 5 分鐘內只問雲端一次
async function blRefreshButton() {
    var btn = document.getElementById('bulletinDeskBtn');
    if (!btn) return;
    var club = typeof selectedClubName === 'string' ? selectedClubName : '';
    if (!(window.DISTRICT && DISTRICT.bulletinEnabled) || !club || club === '地區辦公室' || typeof lineBindingsApi !== 'function') { btn.classList.add('hidden'); return; }
    if (blBtnState.club === club && Date.now() - blBtnState.at < 300000) { btn.classList.toggle('hidden', !blBtnState.enabled); return; }
    blBtnState = { club: club, enabled: false, at: Date.now() };
    btn.classList.add('hidden');
    var r = await lineBindingsApi('bulletin_desk_status');
    if (blBtnState.club !== club || selectedClubName !== club) return;      // 等待期間換了社＝這次結果不採用
    blBtnState.enabled = !!(r && r.ok && r.enabled);
    if (!(r && r.ok)) blBtnState.at = Date.now() - 240000;                  // 沒問到（例如網路不穩）＝1 分鐘後再問
    btn.classList.toggle('hidden', !blBtnState.enabled);
}

// ---------- 編輯台與這一頁之間的橋 ----------
// 編輯台只能請這一頁代為呼叫「社刊」與「列出本社行事曆行程」這兩類動作；
// 如果開著編輯台時換了社（最高管理員可以切換），一律拒絕，避免把甲社的內容存到乙社。
window.blBridge = {
    get club() { return blOpenClub; },
    api: function (action, extra) {
        if (!blOpenClub || selectedClubName !== blOpenClub) return Promise.resolve({ ok: false, code: 'BULLETIN_CLUB_CHANGED' });
        if (!/^bulletin_desk_[a-z_]+$/.test(String(action)) && action !== 'cal_desk_list') return Promise.resolve({ ok: false, code: 'BAD_REQUEST' });
        var safe = Object.assign({}, extra || {});
        delete safe.club; delete safe.clubPassword; delete safe.adminPassword;   // 身分一律由這一頁決定
        return lineBindingsApi(action, safe);
    }
};

// ---------- 開啟／關閉編輯台 ----------
function openBulletinDesk() {
    var club = typeof selectedClubName === 'string' ? selectedClubName : '';
    if (!club || club === '地區辦公室') { alert('請先選擇社別。'); return; }
    blOpenClub = club;
    var ov = document.getElementById('bulletinDeskOverlay');
    if (!ov) {
        ov = document.createElement('div');
        ov.id = 'bulletinDeskOverlay';
        ov.className = 'fixed inset-0 z-50 bg-white flex flex-col';
        document.body.appendChild(ov);
    }
    ov.classList.remove('hidden');
    ov.textContent = '';
    var bar = document.createElement('div');
    bar.className = 'flex items-center justify-between gap-3 px-4 py-2 border-b border-slate-200 bg-slate-50';
    var title = document.createElement('div');
    title.className = 'font-black text-slate-900 truncate';
    title.textContent = '📰 社刊　' + club;
    var close = document.createElement('button');
    close.id = 'bulletinDeskClose';
    close.className = 'px-3 py-1.5 bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 font-bold rounded-md';
    close.textContent = '✕ 關閉（會先自動儲存）';
    close.onclick = closeBulletinDesk;
    bar.appendChild(title); bar.appendChild(close);
    var frame = document.createElement('iframe');
    frame.id = 'bulletinDeskFrame';
    frame.title = '社刊編輯台';
    frame.className = 'flex-1 w-full border-0';
    frame.src = './bulletin/editor.html?t=' + Date.now();      // 每次開啟都重新抓，避免用到舊版
    ov.appendChild(bar); ov.appendChild(frame);
}
// 關閉前先請編輯台把還沒存的內容存好（最多等 4 秒）
function closeBulletinDesk() {
    var ov = document.getElementById('bulletinDeskOverlay');
    var frame = document.getElementById('bulletinDeskFrame');
    var done = false;
    function finish() {
        if (done) return; done = true;
        window.removeEventListener('message', onMsg);
        if (ov) { ov.textContent = ''; ov.classList.add('hidden'); }
        blOpenClub = '';
        blBtnState.at = 0;
    }
    function onMsg(e) { if (e.origin === location.origin && e.data && e.data.type === 'bulletin-flushed') finish(); }
    if (!frame || !frame.contentWindow) { finish(); return; }
    window.addEventListener('message', onMsg);
    try { frame.contentWindow.postMessage({ type: 'bulletin-flush' }, location.origin); } catch (e) { finish(); return; }
    setTimeout(finish, 4000);
}
