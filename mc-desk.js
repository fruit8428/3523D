// 司儀稿：司儀用社的登入密碼進來，按「🎤 司儀稿」開啟另一個網站（司儀稿系統）編稿、上台。
//   - 開放方式：地區設定檔 mcScriptEnabled＋mcScriptUrl，加上行事曆後台逐社開放（mc_script_clubs.enabled）；沒開放的社看不到按鈕，雲端也會擋。
//   - 社密碼不傳到司儀稿系統：按下按鈕時向雲端小程式 line-checkin 拿一張「入場券」（mc_desk_ticket，一次性、60 秒內有效），
//     新分頁（mc-open.html）回頭向這一頁要入場網址，再自己跳過去；入場券放在網址的 # 後面（# 後面的東西不會送到伺服器紀錄）；司儀稿系統的伺服器再拿它回雲端問是哪一社。
//   - 司儀稿開在「新分頁」，不是嵌在這一頁：上台模式要全螢幕、螢幕常亮、斷網可用，嵌在裡面會受限。
//   - 這個檔案的任何操作都不呼叫 saveToStorage()，不碰 app_storage。
// 全域名稱以 mcs 開頭（index.html 的按鈕用 onclick 呼叫，所以都必須是全域函式）。
var mcsBtnState = { club: '', enabled: false, at: 0 };
var mcsBusy = false;
var MCS_ERR = {
    CLUB_AUTH_FAILED: '社的登入密碼不對，請重新登入報名系統後再試一次。',
    MC_CLUB_OFF: '本社的司儀稿目前沒有開放，請洽地區系統管理者。',
    MC_TOO_MANY: '按得太頻繁了，請等一分鐘再按一次。',
    MC_TABLE_MISSING: '這個地區的司儀稿還沒設定完成，請洽系統管理者。',
    NETWORK: '連不上網路，請檢查網路後再按一次。'
};

function mcsReady() {
    return !!(window.DISTRICT && DISTRICT.mcScriptEnabled && /^https:\/\//.test(String(DISTRICT.mcScriptUrl || '')) && typeof lineBindingsApi === 'function');
}

// ---------- 快捷列按鈕：開放的社才顯示 ----------
// 由 updateRolePermissionsUI() 呼叫（很頻繁），所以同一社 5 分鐘內只問雲端一次
async function mcsRefreshButton() {
    var btn = document.getElementById('mcScriptBtn');
    if (!btn) return;
    var club = typeof selectedClubName === 'string' ? selectedClubName : '';
    if (!mcsReady() || !club || club === '地區辦公室') { btn.classList.add('hidden'); return; }
    if (mcsBtnState.club === club && Date.now() - mcsBtnState.at < 300000) { btn.classList.toggle('hidden', !mcsBtnState.enabled); return; }
    mcsBtnState = { club: club, enabled: false, at: Date.now() };
    btn.classList.add('hidden');
    var r = await lineBindingsApi('mc_desk_status');
    if (mcsBtnState.club !== club || selectedClubName !== club) return;       // 等待期間換了社＝這次結果不採用
    mcsBtnState.enabled = !!(r && r.ok && r.enabled);
    if (!(r && r.ok)) mcsBtnState.at = Date.now() - 240000;                   // 沒問到（例如網路不穩）＝1 分鐘後再問
    btn.classList.toggle('hidden', !mcsBtnState.enabled);
}

// 入場網址：司儀稿系統的 /enter，地區代號與入場券放在 # 後面
function mcsEnterUrl(ticket) {
    return String(DISTRICT.mcScriptUrl).replace(/\/+$/, '') + '/enter#d=' + encodeURIComponent(DISTRICT.code) + '&t=' + encodeURIComponent(ticket);
}

// ---------- 按下「🎤 司儀稿」 ----------
// 做法：按下去的那一刻就開新分頁到本站的 mc-open.html（瀏覽器只允許「按下去的那一刻」開新分頁）；
// 那一頁回頭呼叫這一頁的 mcsTicketUrl() 拿入場網址，再「自己」跳過去。
// 之前是開空白分頁、由這一頁把它導過去，2026-12-12 在使用者的 Chrome 上發生過新分頁停在空白頁不動，所以改成由新分頁自己跳，
// 而且新分頁會把每一種失敗的原因顯示出來、附「再試一次」，不會無聲無息卡住。**不要改回由這一頁導航空白分頁的做法。**
function openMcScript() {
    var club = typeof selectedClubName === 'string' ? selectedClubName : '';
    if (!club || club === '地區辦公室') { alert('請先選擇社別。'); return; }
    if (!mcsReady()) return;
    var win = null;
    try { win = window.open('./mc-open.html?v=20261212b', '_blank'); } catch (e) { win = null; }
    if (win) return;
    // 連新分頁都開不了（被瀏覽器擋掉）：在這一頁拿入場券，放一顆連結讓使用者自己點
    if (mcsBusy) return;
    mcsBusy = true;
    mcsTicketUrl().then(function (r) {
        mcsBusy = false;
        if (r.url) mcsShowLink(r.url, r.seconds); else alert(r.message);
    });
}

// 拿一張入場券，回傳 { url, seconds } 或 { message }。mc-open.html（新分頁）會透過 window.opener 呼叫這個函式：
// 社密碼只存在這一頁的記憶體裡，所以入場券一定要由這一頁去拿。
async function mcsTicketUrl() {
    if (!mcsReady()) return { message: '這個地區的司儀稿還沒設定完成，請洽系統管理者。' };
    var club = typeof selectedClubName === 'string' ? selectedClubName : '';
    if (!club || club === '地區辦公室') return { message: '請回到報名系統，先選擇社別並登入，再按一次「🎤 司儀稿」。' };
    var r = await lineBindingsApi('mc_desk_ticket');
    if (r && r.ok && r.ticket) return { url: mcsEnterUrl(r.ticket), seconds: r.seconds || 60, club: club };
    if (r && r.code === 'MC_CLUB_OFF') { mcsBtnState.at = 0; mcsRefreshButton(); }
    return { message: (r && MCS_ERR[r.code]) || '沒有成功開啟司儀稿，請稍後再試一次。', code: (r && r.code) || '' };
}

// 備案：新分頁被瀏覽器擋掉時，放一顆真正的連結讓使用者自己點（自己點的一定開得了）。入場券過期後自動收起來。
function mcsShowLink(url, seconds) {
    mcsCloseLink();
    var ov = document.createElement('div');
    ov.id = 'mcScriptLinkOverlay';
    ov.className = 'fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4';
    var box = document.createElement('div');
    box.className = 'bg-white rounded-xl shadow-xl p-6 max-w-md w-full text-center space-y-4';
    var p = document.createElement('p');
    p.className = 'font-bold text-slate-800';
    p.textContent = '瀏覽器擋住了自動開啟。請在 ' + seconds + ' 秒內點下面的按鈕進入司儀稿：';
    var a = document.createElement('a');
    a.id = 'mcScriptLinkGo';
    a.href = url; a.target = '_blank'; a.rel = 'noopener';
    a.className = 'inline-block px-5 py-3 bg-indigo-700 hover:bg-indigo-800 text-white font-black rounded-lg';
    a.textContent = '🎤 進入司儀稿';
    a.onclick = function () { setTimeout(mcsCloseLink, 300); };
    var c = document.createElement('button');
    c.className = 'block mx-auto px-3 py-1.5 text-slate-600 font-bold';
    c.textContent = '取消';
    c.onclick = mcsCloseLink;
    box.appendChild(p); box.appendChild(a); box.appendChild(c); ov.appendChild(box);
    document.body.appendChild(ov);
    ov.dataset.timer = String(setTimeout(mcsCloseLink, seconds * 1000));
}
function mcsCloseLink() {
    var ov = document.getElementById('mcScriptLinkOverlay');
    if (!ov) return;
    clearTimeout(Number(ov.dataset.timer));
    ov.remove();
}
