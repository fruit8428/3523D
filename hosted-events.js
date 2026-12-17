// 社慶、分區聯合例會：主辦社執秘自己建立活動、填餐費與匯款資料、開放報名、確認收款。規格見 社慶與圖文選單.md。
//   - 所有寫入都交給雲端小程式（cal_desk_hosted_*）＋資料庫函式，只改「這一場」那一小塊；這個檔案不呼叫 saveToStorage()，不會蓋掉別社的報名。
//   - 存好後呼叫 pullRemoteState(true) 重讀，畫面上的活動選單才會出現新活動。
// 全域名稱以 he 開頭（按鈕用 onclick 呼叫，所以都必須是全域函式）。開放與否：地區設定檔 hostedEnabled。
var he = null;      // 目前開著的視窗資料；沒開＝null
var HE_ERR = {
    CLUB_AUTH_FAILED: '無法確認貴社身分。貴社若還沒有設定登入密碼，請先完成首次登入設定後再試。',
    CAL_FORBIDDEN: '只有主辦社可以修改這場活動。',
    CAL_TABLE_MISSING: '雲端尚未完成這個功能的資料庫設定，請系統管理者執行 supabase/sql/hosted_events.sql。',
    CAL_BAD_TIME: '日期或時間沒有填對，請檢查活動日期、開始與結束時間。',
    CAL_END_BEFORE_START: '結束時間不能早於開始時間。',
    CAL_NOT_FOUND: '找不到這場活動，可能剛被調整，請重新開啟。',
    HOSTED_BAD_KIND: '請選擇活動種類。',
    HOSTED_BAD_FEE: '請填寫金額（整數；不收費請填 0）。',
    HOSTED_BAD_DEADLINE: '報名截止時間不能晚於活動時間。',
    HOSTED_NEED_PAY: '有收費的活動，要先填好收款銀行、戶名與帳號，才能開放報名。',
    HOSTED_NO_DIVISION: '貴社不在任何分區的名冊裡，無法建立分區聯合例會，請洽最高管理員。',
    HOSTED_NO_CATEGORY: '報名系統裡沒有「社慶」主選單，請最高管理員先新增。',
    HOSTED_HAS_ORDERS: '已經有人報名或有收款紀錄，不能刪除。若不辦了，請改用「取消活動」。',
    HOSTED_LAST_ONE: '「社慶」底下至少要保留一場活動，所以這一場不能刪除，請改用「取消活動」。',
    LINE_NOT_CONFIGURED: '雲端小程式尚未啟用。',
    NETWORK: '網路連線不穩，請稍後再試。'
};
function heErr(c) { return HE_ERR[c] || '雲端暫時無法處理，請稍後再試。'; }
function heE(v) { return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
function heMoney(n) { return 'NT$ ' + Number(n || 0).toLocaleString(); }
function heOn() { return !!(typeof DISTRICT !== 'undefined' && DISTRICT && DISTRICT.hostedEnabled); }
function heInitButton() {
    var b = document.getElementById('hostedEventsBtn');
    if (b) b.classList.toggle('hidden', !heOn() || !selectedClubName || selectedClubName === '地區辦公室');
}

async function openHostedEvents() {
    var club = selectedClubName;
    if (!club) { alert('請先選擇社別。'); return; }
    he = { club: club, data: null, edit: null, busy: false };
    var ov = document.getElementById('hostedEventsOverlay');
    if (!ov) {
        ov = document.createElement('div');
        ov.id = 'hostedEventsOverlay';
        ov.className = 'fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 overflow-y-auto';
        document.body.appendChild(ov);
    }
    ov.classList.remove('hidden');
    ov.innerHTML = '<div class="min-h-full flex items-start justify-center p-2 sm:p-4"><div class="bg-white rounded-2xl shadow-2xl w-full max-w-4xl my-2">' +
        '<div class="flex items-center justify-between gap-3 px-4 sm:px-6 py-3 border-b border-slate-200 sticky top-0 bg-white rounded-t-2xl z-10"><div class="min-w-0"><div class="font-black text-lg text-slate-900">🎉 社慶／聯合例會</div><div class="text-xs text-slate-500">' + heE(club) + '　主辦的活動</div></div>' +
        '<button type="button" onclick="heClose()" class="shrink-0 w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 font-black text-lg" aria-label="關閉">×</button></div>' +
        '<div id="heBody" class="px-4 sm:px-6 py-4"><div class="text-sm text-slate-500">讀取中…</div></div></div></div>';
    await heLoad();
}
function heClose() {
    if (he && he.edit && he.dirty && !confirm('這場活動還沒有儲存，確定要關閉嗎？')) return;
    he = null;
    var ov = document.getElementById('hostedEventsOverlay'); if (ov) ov.classList.add('hidden');
}
async function heLoad() {
    var club = he.club, r = await lineBindingsApi('cal_desk_hosted_list');
    if (!he || he.club !== club) return;
    if (!r.ok) { document.getElementById('heBody').innerHTML = '<div class="text-sm font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">' + heE(heErr(r.code)) + '</div>'; return; }
    he.data = r; he.edit = null; he.dirty = false;
    heRenderList();
}
function heWhen(e) {
    if (!e.date) return '尚未設定日期';
    var d = new Date(e.date + 'T00:00:00');
    return d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate() + '（' + '日一二三四五六'[d.getDay()] + '）' + (e.start ? ' ' + e.start + (e.end ? '～' + e.end : '') : '');
}
function heRenderList() {
    var d = he.data, btn = 'px-3 py-1.5 rounded-lg text-xs font-bold border ';
    var html = '<div class="text-xs text-slate-600 leading-relaxed bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">存好後會自動出現在 LINE 行事曆：總監在「地區」、貴社與' + (d.division ? heE(d.division) + '各社' : '同分區各社') + '的社友在「社內」。按「開放報名」後才能報名。</div>';
    if (!d.ready) html += '<div class="mt-3 text-sm font-bold text-rose-700">' + heE(HE_ERR.HOSTED_NO_CATEGORY) + '</div>';
    else html += '<div class="flex flex-wrap gap-2 mt-3"><button type="button" onclick="heEdit(-1,\'anniv\')" class="px-4 py-2 rounded-lg bg-pink-600 hover:bg-pink-700 text-white text-sm font-bold">＋ 新增本社社慶</button>' + (d.division ? '<button type="button" onclick="heEdit(-1,\'joint\')" class="px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-sm font-bold">＋ 新增分區聯合例會</button>' : '') + '</div>';
    if (!d.events.length) html += '<div class="mt-4 text-sm text-slate-500 border border-dashed border-slate-300 rounded-lg px-3 py-8 text-center">貴社還沒有建立活動。</div>';
    d.events.forEach(function (e, i) {
        var total = 0, people = 0, paid = 0;
        e.clubs.forEach(function (c) { total += c.amount; people += c.people; if (c.paid) paid += c.amount; });
        var state = e.cancelled ? '<span class="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800">已取消</span>' : e.open ? '<span class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">開放報名中</span>' : '<span class="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">尚未開放報名</span>';
        var gov = e.gov.map(function (g) { return '總監 ' + heE(g.name) + '：' + (g.reply === 'yes' ? '<b class="text-emerald-700">參加</b>' : g.reply === 'no' ? '<b class="text-rose-700">不參加</b>' : '<b class="text-slate-500">待回覆</b>'); }).join('　');
        html += '<div class="mt-3 border border-slate-200 rounded-xl p-3 sm:p-4"><div class="flex flex-wrap items-center gap-2 text-xs font-bold"><span class="px-2 py-0.5 rounded-full ' + (e.kind === 'joint' ? 'bg-violet-100 text-violet-800">聯合例會' : 'bg-pink-100 text-pink-800">社慶') + '</span>' + state + '</div>' +
            '<div class="font-black text-slate-900 mt-1">' + heE(e.name) + '</div><div class="text-sm text-slate-600">' + heE(heWhen(e)) + (e.location ? '　📍 ' + heE(e.location) : '') + '</div>' +
            (e.legacy ? '<div class="text-xs font-bold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mt-2">這場是舊的活動，請按「修改」補上日期、餐費與匯款資料。</div>' : '<div class="text-sm text-slate-600">餐費每人 <b>' + heMoney(e.fee) + '</b>' + (e.kind === 'anniv' && e.flower ? '　花款 <b>' + heMoney(e.flower) + '</b>' : '') + '</div>') +
            (gov ? '<div class="text-sm mt-1">' + gov + '</div>' : '') +
            '<div class="flex flex-wrap gap-2 mt-2"><button type="button" onclick="heEdit(' + i + ')" class="' + btn + 'border-slate-300 bg-white hover:bg-slate-50">修改</button>' +
            (e.legacy ? '' : (e.cancelled ? '' : '<button type="button" onclick="heToggleOpen(' + i + ')" class="' + btn + (e.open ? 'border-amber-300 text-amber-800 bg-white">暫停報名' : 'border-emerald-600 bg-emerald-600 text-white">開放報名') + '</button>') +
                '<button type="button" onclick="heToggleCancel(' + i + ')" class="' + btn + 'border-amber-300 text-amber-800 bg-white">' + (e.cancelled ? '恢復活動' : '取消活動') + '</button>' +
                (e.clubs.length ? '' : '<button type="button" onclick="heDelete(' + i + ')" class="' + btn + 'border-rose-300 text-rose-700 bg-white">刪除</button>')) + '</div>' +
            (e.clubs.length ? '<div class="mt-3 overflow-x-auto"><table class="w-full text-sm"><thead><tr class="text-left text-xs text-slate-500 border-b border-slate-200"><th class="py-1 pr-2">社別</th><th class="pr-2 text-right">人數</th><th class="pr-2 text-right">應繳</th><th class="text-right">收款</th></tr></thead><tbody>' +
                e.clubs.map(function (c, j) {
                    var own = c.club === he.club, diff = c.paid && c.paidAmount !== c.amount && c.paidAmount > 0;
                    return '<tr class="border-b border-slate-100"><td class="py-1.5 pr-2 font-bold">' + heE(c.club) + (own ? '<span class="text-xs font-normal text-slate-500">（本社）</span>' : '') + (c.flower ? ' 💐' : '') + '</td><td class="pr-2 text-right">' + c.people + '</td><td class="pr-2 text-right whitespace-nowrap">' + heMoney(c.amount) + (diff ? '<div class="text-[11px] text-amber-700">收款時為 ' + heMoney(c.paidAmount) + '</div>' : '') + '</td><td class="text-right whitespace-nowrap">' +
                        (c.paid ? '<span class="text-emerald-700 font-bold text-xs">✅ 已收款</span> <button type="button" onclick="hePaid(' + i + ',' + j + ',false)" class="text-xs text-slate-500 underline">改回未收</button>' : c.amount > 0 ? '<button type="button" onclick="hePaid(' + i + ',' + j + ',true)" class="px-2.5 py-1 rounded-md bg-emerald-600 text-white text-xs font-bold">標記已收款</button>' : '<span class="text-xs text-slate-500">不用繳費</span>') + '</td></tr>';
                }).join('') + '</tbody><tfoot><tr class="font-black"><td class="py-1.5">合計 ' + e.clubs.length + ' 社</td><td class="pr-2 text-right">' + people + '</td><td class="pr-2 text-right whitespace-nowrap">' + heMoney(total) + '</td><td class="text-right whitespace-nowrap text-emerald-700">已收 ' + heMoney(paid) + '</td></tr></tfoot></table></div>' : '<div class="text-xs text-slate-500 mt-2">目前還沒有人報名。</div>') + '</div>';
    });
    document.getElementById('heBody').innerHTML = html;
}

// ---------- 新增／修改 ----------
function heEdit(i, kind) {
    var src = i >= 0 ? he.data.events[i] : { key: '', kind: kind, open: false, cancelled: false, fee: kind === 'anniv' ? 1000 : '', flower: kind === 'anniv' ? 3000 : 0 };
    he.edit = Object.assign({}, src, { pay: src.pay || he.data.lastPay || {} });
    he.dirty = false;
    var e = he.edit, p = e.pay, isNew = !e.key;
    var f = function (id, label, value, attr, hint) { return '<label class="block"><span class="block text-xs font-bold text-slate-700 mb-1">' + label + '</span><input id="' + id + '" value="' + heE(value) + '" ' + (attr || '') + ' class="w-full bg-white border border-slate-300 rounded-lg p-2 text-sm">' + (hint ? '<span class="block text-[11px] text-slate-500 mt-0.5">' + hint + '</span>' : '') + '</label>'; };
    document.getElementById('heBody').innerHTML = '<div oninput="he.dirty=true">' +
        '<div class="font-black text-slate-900">' + (isNew ? (kind === 'joint' ? '新增分區聯合例會' : '新增本社社慶') : heE(e.name)) + '</div>' +
        (isNew ? '<div class="text-xs text-slate-500 mt-0.5">名稱由系統產生，例如「' + (kind === 'joint' ? heE(he.data.division) + '聯合例會（' + heE(he.club.replace(/扶輪社$/, '')) + '主辦 2026-27）' : heE(he.club.replace(/扶輪社$/, '')) + '社社慶（2026-27）') + '」。</div>' : '') +
        '<div class="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-3">' + f('heDate', '活動日期（必填）', e.date, 'type="date"') + f('heStart', '開始時間', e.start, 'type="time"') + f('heEnd', '結束時間', e.end, 'type="time"') + '</div>' +
        '<div class="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">' + f('heLocation', '地點', e.location, 'maxlength="200"') + f('heAddress', '地址（社友可點開地圖）', e.address, 'maxlength="300"') +
            f('heDress', '服裝', e.dressCode, 'maxlength="100"') + f('heContact', '聯絡人', e.contactPerson, 'maxlength="50"') + f('hePhone', '聯絡電話', e.contactPhone, 'maxlength="50"') +
            f('heDeadline', '報名截止', e.deadline, 'type="datetime-local"', '沒填＝活動當天 00:00 截止') + '</div>' +
        '<label class="block mt-3"><span class="block text-xs font-bold text-slate-700 mb-1">備註</span><textarea id="heNotes" rows="2" maxlength="2000" class="w-full border border-slate-300 rounded-lg p-2 text-sm">' + heE(e.notes) + '</textarea></label>' +
        '<div class="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">' + f('heFee', '餐費（每人，必填）', e.fee === null ? '' : e.fee, 'type="number" min="0" step="1"', '不收費請填 0') + (e.kind === 'joint' ? '' : f('heFlower', '友社花款', e.flower === null ? '' : e.flower, 'type="number" min="0" step="1"', '不辦理花款請填 0')) + '</div>' +
        '<div class="mt-4 p-3 bg-sky-50 border border-sky-200 rounded-xl"><div class="text-sm font-bold text-sky-900">💳 貴社的收款帳號</div><div class="text-[11px] text-sky-800 mb-2">友社執秘在報名頁會看到，匯款給貴社用。' + (isNew && he.data.lastPay ? '已帶出上次填的內容，請確認。' : '') + '</div><div class="grid grid-cols-1 sm:grid-cols-2 gap-3">' +
            f('hePayBank', '銀行', p.bankName, 'maxlength="40"') + f('hePayBranch', '分行', p.branch, 'maxlength="40"') + f('hePayName', '戶名', p.accountName, 'maxlength="60"') + f('hePayNo', '帳號', p.accountNo, 'maxlength="40"') + '</div><div class="mt-3">' + f('hePayNote', '匯款備註說明', p.note, 'maxlength="200" placeholder="例如：請在備註寫貴社社名"') + '</div></div>' +
        '<label class="flex items-start gap-3 mt-4 p-3 border border-emerald-300 bg-emerald-50 rounded-xl"><input id="heOpen" type="checkbox" class="w-5 h-5 mt-0.5" ' + (e.open && !e.cancelled ? 'checked' : '') + (e.cancelled ? ' disabled' : '') + '><span><span class="block text-sm font-bold">開放報名</span><span class="block text-xs text-slate-600">沒有勾選時，社友在行事曆看得到活動，但還不能報名。</span></span></label>' +
        '<div id="heMsg" class="text-sm font-bold text-rose-700 mt-3"></div><div class="flex gap-2 mt-2"><button type="button" id="heSaveBtn" onclick="heSave()" class="px-5 py-2.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-sm font-bold">儲存</button><button type="button" onclick="heBack()" class="px-5 py-2.5 rounded-lg bg-white border border-slate-300 text-sm font-bold">返回</button></div></div>';
}
function heBack() { if (he.dirty && !confirm('還沒有儲存，確定要返回嗎？')) return; he.edit = null; he.dirty = false; heRenderList(); }
function heVal(id) { var el = document.getElementById(id); return el ? String(el.value || '').trim() : ''; }
async function heSave() {
    if (he.busy) return;
    var e = he.edit, ev = { key: e.key, kind: e.kind, cancelled: e.cancelled, date: heVal('heDate'), start: heVal('heStart'), end: heVal('heEnd'), deadline: heVal('heDeadline').slice(0, 16), location: heVal('heLocation'), address: heVal('heAddress'), dressCode: heVal('heDress'), contactPerson: heVal('heContact'), contactPhone: heVal('hePhone'), notes: heVal('heNotes'), fee: heVal('heFee'), flower: heVal('heFlower') || 0, open: document.getElementById('heOpen').checked,
        pay: { bankName: heVal('hePayBank'), branch: heVal('hePayBranch'), accountName: heVal('hePayName'), accountNo: heVal('hePayNo'), note: heVal('hePayNote') } };
    var msg = document.getElementById('heMsg'), btn = document.getElementById('heSaveBtn');
    msg.textContent = !ev.date ? '請填活動日期。' : ev.fee === '' ? HE_ERR.HOSTED_BAD_FEE : '';
    if (msg.textContent) return;
    btn.disabled = true; btn.textContent = '儲存中…';
    var ok = await heSend('cal_desk_hosted_save', { event: ev }, function (r) { return r.created ? '已建立「' + r.name + '」' : '已更新'; }, function (t) { msg.textContent = t; });
    if (!ok && document.getElementById('heSaveBtn')) { btn.disabled = false; btn.textContent = '儲存'; }
}
// 共用：呼叫雲端 → 重讀報名系統資料（新活動才會出現在選單）→ 重讀清單
async function heSend(action, extra, okText, onErr) {
    if (!he || he.busy) return false;
    var me = he; me.busy = true;
    var r;
    if (selectedClubName !== me.club) r = { ok: false, code: 'CAL_FORBIDDEN' }; else r = await lineBindingsApi(action, extra);
    me.busy = false;
    if (!r.ok) { if (onErr) onErr(heErr(r.code)); else alert('⚠️ ' + heErr(r.code)); return false; }
    if (typeof pullRemoteState === 'function') { try { await pullRemoteState(true); } catch (e) { /* 15 秒內會自己再同步 */ } }
    if (typeof showToast === 'function') showToast(typeof okText === 'function' ? okText(r) : okText, '🎉');
    if (r.calendar === false) alert('活動已存好，但行事曆沒有同步成功。請按「修改」再儲存一次。');
    if (he === me) await heLoad();
    return true;
}
// 清單上的按鈕：用目前內容改一個欄位再存
function heResave(i, change, okText) {
    var e = he.data.events[i];
    return heSend('cal_desk_hosted_save', { event: Object.assign({}, e, { pay: e.pay || {} }, change, { clubs: undefined, gov: undefined }) }, okText);
}
function heToggleOpen(i) {
    var e = he.data.events[i];
    if (!confirm(e.open ? '要暫停「' + e.name + '」的報名嗎？已經報名的不受影響。' : '要開放「' + e.name + '」報名嗎？\n' + (e.kind === 'joint' ? '同分區各社' : '同分區各社的社友') + '可以在 LINE 直接報名。')) return;
    heResave(i, { open: !e.open }, e.open ? '已暫停報名' : '已開放報名');
}
function heToggleCancel(i) {
    var e = he.data.events[i];
    if (!confirm(e.cancelled ? '要恢復「' + e.name + '」嗎？恢復後請再按「開放報名」。' : '要取消「' + e.name + '」嗎？\n行事曆會標示「已取消」，報名紀錄會保留。')) return;
    heResave(i, { cancelled: !e.cancelled, open: false }, e.cancelled ? '已恢復活動' : '已取消活動');
}
function heDelete(i) { var e = he.data.events[i]; if (confirm('確定要刪除「' + e.name + '」嗎？刪除後無法復原。')) heSend('cal_desk_hosted_delete', { key: e.key }, '已刪除'); }
function hePaid(i, j, paid) {
    var e = he.data.events[i], c = e.clubs[j];
    if (!confirm(paid ? '確認已收到 ' + c.club + ' 的 ' + heMoney(c.amount) + ' 嗎？\n標記後，該社社友不能再用手機加報或取消。' : '要把 ' + c.club + ' 改回「未收款」嗎？')) return;
    heSend('cal_desk_hosted_paid', { key: e.key, payClub: c.club, paid: paid }, paid ? '已標記收款' : '已改回未收款');
}
