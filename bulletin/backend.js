// 匯出自社刊專案（rotary-agent），請勿直接修改；要改請改社刊專案後重新執行 scripts/export-to-registration.mjs
// 資料存取層・雲端版：編輯台嵌在 3523 報名系統主頁裡時使用（匯出時會取代 backend.js）。
// 不自己保管社密碼：所有請求都交給主頁的 window.blBridge.api() 代為呼叫雲端小程式 line-checkin（bulletin_desk_* 動作）。
// 編輯台內部仍用同一種草稿格式（照片是一串網址）；這裡負責和雲端的格式互轉：
//   - 新選的照片（data: 開頭）在儲存時逐張上傳到不公開的儲存空間，換成有期限的網址；
//   - 內容裡只記圖片代號；這一期不再用到的圖片會從雲端刪除。
const bridge = () => {
  const b = window.parent !== window && window.parent.blBridge;
  if (!b || typeof b.api !== 'function') throw new Error('請從報名系統的「📰 社刊」按鈕開啟編輯台。');
  return b;
};
const ERR = {
  CLUB_AUTH_FAILED: '無法確認貴社身分，請重新登入報名系統後再試。',
  BULLETIN_CLUB_OFF: '貴社尚未開放社刊功能，請洽地區系統管理者。',
  BULLETIN_CLUB_CHANGED: '報名系統目前選的社已經不是開啟編輯台時的那一社，為了避免存錯，請關閉編輯台後重新開啟。',
  BULLETIN_TABLE_MISSING: '雲端尚未建立社刊的資料表，請系統管理者執行 supabase/sql/bulletin.sql。',
  BULLETIN_NOT_FOUND: '找不到這一期社刊，可能已經被刪除。',
  BULLETIN_NO_ISSUE_NO: '請先填「第幾次例會」，填好後才會開始儲存。',
  BULLETIN_DUPLICATE_NO: '本社已經有同一個期數的社刊了。請改期數，或從上方「本社社刊」選那一期來編輯。',
  BULLETIN_BAD_CONTENT: '內容格式不被接受（可能某一欄超過兩萬字，或欄目超過 40 個）。',
  BULLETIN_BAD_ASSET: '內容引用了不屬於這一期的圖片，請移除該照片後重新加入。',
  BULLETIN_BAD_IMAGE: '有一張圖片不是有效的 JPEG 或 PNG。',
  BULLETIN_IMAGE_TOO_LARGE: '有一張圖片縮小後仍超過 1.5MB，請換一張或先自行縮小。',
  BULLETIN_TOO_MANY_PHOTOS: '這一期的照片已達 60 張上限。',
  BULLETIN_NOT_APPROVED: '請先勾選「我已核對內容、照片及刊頭頁尾」再發行。',
  BULLETIN_INCOMPLETE: '發行前需要有例會日期，以及至少一個欄目。',
  BULLETIN_AI_OFF: '貴社尚未開放 AI 整理，請洽地區系統管理者。您貼的資料還在，可以改用「我自己分類」。',
  BULLETIN_AI_NOT_CONFIGURED: '這個地區尚未設定 AI 整理（缺少 AI 金鑰），請洽地區系統管理者。',
  BULLETIN_AI_LIMIT: '貴社本月的 AI 整理次數已經用完。可以改用「我自己分類」，或請地區系統管理者調整上限。',
  BULLETIN_AI_NO_SOURCE: '請先把 LINE 訊息貼到框裡。',
  BULLETIN_AI_SOURCE_TOO_LONG: '貼上的內容超過六萬字，AI 一次處理不了。請分成幾段、或只貼這一期需要的部分。',
  BULLETIN_AI_BUSY: 'AI 服務目前忙碌中，這次沒有計入次數，請稍後再試。',
  BULLETIN_AI_AUTH: 'AI 金鑰無效或已失效，請洽地區系統管理者。這次沒有計入次數。',
  BULLETIN_AI_MODEL: 'AI 模型設定有誤，請洽地區系統管理者。這次沒有計入次數。',
  BULLETIN_AI_TIMEOUT: 'AI 整理逾時沒有完成（內容可能太長）。這次已計入次數。可以把內容分段再試，或改用「我自己分類」。',
  BULLETIN_AI_TOO_LONG: '內容太長，AI 沒辦法一次整理完。這次已計入次數。請分段再試，或改用「我自己分類」。',
  BULLETIN_AI_REFUSED: 'AI 沒有處理這段內容。這次已計入次數。請改用「我自己分類」。',
  BULLETIN_AI_BAD_OUTPUT: 'AI 回傳的結果無法使用。這次已計入次數。請再試一次，或改用「我自己分類」。',
  BULLETIN_AI_FAILED: 'AI 整理沒有成功，這次沒有計入次數。請稍後再試，或改用「我自己分類」。',
  LINE_NOT_CONFIGURED: '雲端小程式尚未啟用。',
  NETWORK: '網路連線不穩，請稍後再試。',
};
async function api(action, extra) {
  const r = await bridge().api(action, extra);
  if (!r || !r.ok) throw new Error(ERR[r && r.code] || '雲端暫時無法處理，請稍後再試。');
  return r;
}

const FIXED = ['head', 'headInner', 'foot'];
const isData = v => typeof v === 'string' && v.startsWith('data:image/');
const photosOf = s => (Array.isArray(s.photos) && s.photos.length ? s.photos : s.photo ? [s.photo] : []);
let status = { enabled: false, aiEnabled: false };
let issues = [];                       // 本社各期的摘要
let fixed = {};                        // 本社固定素材：{ head: { id, url } | null, … }
const urlToId = new Map();             // 目前這一期：圖片網址 → 代號
let issueAssets = new Set();           // 目前這一期在雲端的圖片代號

const club = () => bridge().club;
const blankDraft = () => ({ club: club(), issue: '', date: '', eventId: '', source: '', sections: [], warnings: [], approved: false, status: 'draft',
  head: fixed.head?.url || '', headInner: fixed.headInner?.url || '', foot: fixed.foot?.url || '' });
function remember(summary) { issues = [summary, ...issues.filter(i => i.id !== summary.id)]; }

// 雲端的一期 → 編輯台的草稿。current＝這是正在編輯的那一期（要記住它的圖片對照）
function toDraft(r, current) {
  const it = r.issue, c = it.content || {};
  const idToUrl = new Map(r.assets.map(a => [a.id, a.url]));
  if (current) { urlToId.clear(); r.assets.forEach(a => urlToId.set(a.url, a.id)); issueAssets = new Set(r.assets.map(a => a.id)); }
  return { ...blankDraft(), id: current ? it.id : undefined, issue: it.issueNo, date: it.date, eventId: it.eventId, approved: current && it.approved, status: current ? it.status : 'draft',
    changedSincePublish: current && !!it.changedSincePublish, source: current ? c.source || '' : '', aiLen: current ? c.aiLen || 0 : 0, warnings: current ? c.warnings || [] : [],
    // 上一期的照片屬於上一期，不能帶到新的一期，所以只帶文字
    sections: (c.sections || []).map(s => ({ id: s.id, type: s.type, title: s.title, body: s.body, photoPos: s.photoPos || '', sourceExcerpt: current ? s.sourceExcerpt || '' : '', photos: current ? (s.assetIds || []).map(a => idToUrl.get(a)).filter(Boolean) : [],
      // 照片是誰：雲端用圖片代號記，編輯台用圖片網址記
      photoNames: current ? Object.fromEntries(Object.entries(s.photoNames || {}).map(([a, n]) => [idToUrl.get(a), n]).filter(x => x[0])) : {} })) };
}
const byDate = (a, b) => String(b.date).localeCompare(String(a.date)) || String(b.updatedAt).localeCompare(String(a.updatedAt));

export const backend = {
  get club() { return club(); },

  // 開啟編輯台：讀本社狀態與各期清單，預設開啟最近修改的那一期
  async loadDraft() {
    status = await api('bulletin_desk_status');
    if (!status.enabled) throw new Error(ERR.BULLETIN_CLUB_OFF);
    const list = await api('bulletin_desk_list');
    issues = list.issues; fixed = list.fixed || {};
    const latest = [...issues].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))[0];
    if (!latest) { urlToId.clear(); issueAssets = new Set(); return { draft: blankDraft(), previous: null }; }
    const draft = toDraft(await api('bulletin_desk_get', { id: latest.id }), true);
    return { draft, previous: await this._previousOf(latest.id) };
  },
  async _previousOf(currentId) {
    const prev = [...issues].filter(i => i.id !== currentId).sort(byDate)[0];
    if (!prev) return null;
    try { return { ...toDraft(await api('bulletin_desk_get', { id: prev.id }), false), refId: prev.id }; } catch { return null; }
  },
  // 指定要參考哪一期（只帶文字，不帶照片）；refId 讓編輯台知道目前參考的是哪一期
  async loadPrevious(id) { return { ...toDraft(await api('bulletin_desk_get', { id }), false), refId: id }; },
  listIssues: () => [...issues].sort(byDate),
  async openIssue(id) { return toDraft(await api('bulletin_desk_get', { id }), true); },

  // 開新的一期：目前這期變成「上一期」；新的一期要等填了內容、存檔時才會在雲端建立
  async newIssue() {
    const cur = [...issues].sort(byDate)[0];
    const previous = cur ? await this._previousOf(null) : null;
    urlToId.clear(); issueAssets = new Set();
    const draft = blankDraft();
    if (cur && /^\d+$/.test(cur.issueNo)) draft.issue = String(Number(cur.issueNo) + 1);
    return { draft, previous };
  },

  // 儲存：上傳新圖片 → 存內容 → 刪掉不再用到的圖片。回傳 { id, replace }：這一期的代號，以及新圖片換成的雲端網址
  async saveDraft(d) {
    if (!String(d.issue || '').trim()) throw new Error(ERR.BULLETIN_NO_ISSUE_NO);
    const replace = {};
    for (const k of FIXED) {
      if (!isData(d[k])) continue;
      const r = await api('bulletin_desk_upload', { kind: k, image: d[k] });
      fixed[k] = { id: r.asset.id, url: r.asset.url }; replace[d[k]] = r.asset.url;
    }
    const content = () => ({ source: d.source || '', aiLen: d.aiLen || 0, warnings: d.warnings || [],
      sections: d.sections.map(s => ({ id: s.id, type: s.type, title: s.title, body: s.body, photoPos: s.photoPos || '', sourceExcerpt: s.sourceExcerpt || '',
        assetIds: [...new Set(photosOf(s).map(u => urlToId.get(replace[u] || u)).filter(Boolean))],
        photoNames: Object.fromEntries(Object.entries(s.photoNames || {}).map(([u, n]) => [urlToId.get(replace[u] || u), n]).filter(x => x[0] && x[1])) })) });
    const meta = () => ({ issueNo: String(d.issue).trim(), date: d.date || null, eventId: d.eventId || null });
    let id = d.id;
    if (!id) { const r = await api('bulletin_desk_save', { ...meta(), content: content(), approved: false }); id = r.issue.id; remember(r.issue); } // 先建立這一期，才有地方放照片
    for (const s of d.sections) for (const u of photosOf(s)) {
      if (!isData(u) || replace[u]) continue;
      const r = await api('bulletin_desk_upload', { issueId: id, kind: 'photo', image: u });
      urlToId.set(r.asset.url, r.asset.id); issueAssets.add(r.asset.id); replace[u] = r.asset.url;
    }
    const body = content();
    const r = await api('bulletin_desk_save', { id, ...meta(), content: body, approved: d.approved === true });
    remember(r.issue);
    const used = new Set(body.sections.flatMap(s => s.assetIds));
    for (const a of [...issueAssets]) {
      if (used.has(a)) continue;
      try { await api('bulletin_desk_asset_delete', { assetId: a }); } catch { /* 刪不掉不影響內容；下次儲存會再試 */ continue; }
      issueAssets.delete(a);
      for (const [u, x] of urlToId) if (x === a) urlToId.delete(u);
    }
    return { id, replace };
  },

  async publish(id) { remember((await api('bulletin_desk_publish', { id })).issue); },
  async unpublish(id) { remember((await api('bulletin_desk_unpublish', { id })).issue); },

  // 本社近期的行事曆行程（前後各 60 天），用來選「這一期對應哪一場例會」。行事曆沒開或讀不到就回空的
  async listMeetings() {
    const now = Date.now(), day = 86400000;
    try {
      const r = await api('cal_desk_list', { layer: 'club', from: new Date(now - 60 * day).toISOString(), to: new Date(now + 60 * day).toISOString() });
      const tw = iso => new Date(Date.parse(iso) + 8 * 3600000).toISOString().slice(0, 10); // 換成台灣日期
      return (r.events || []).filter(e => e.status !== 'cancelled').map(e => ({ id: e.id, title: e.title || '', date: tw(e.start) })).sort((a, b) => b.date.localeCompare(a.date));
    } catch { return []; }
  },

  // AI 整理：enabled＝本社已開放且地區已設定金鑰；limit／used＝本月上限與已用次數
  aiStatus: async () => ({ enabled: !!status.aiReady, limit: status.aiLimit || 0, used: status.aiUsed || 0,
    note: status.aiEnabled && !status.aiReady ? '貴社已開放 AI 整理，但這個地區尚未設定 AI 金鑰，請洽地區系統管理者。' : '' }),
  // 依新訊息更新現有欄目：只回傳要改的（changes）與要新增的（sections），其他欄目不動
  async aiUpdate(source, current, added) {
    const r = await api('bulletin_desk_ai', { source, current, added });
    status = { ...status, aiUsed: r.aiUsed, aiLimit: r.aiLimit };
    return { changes: r.changes || [], sections: r.sections || [], warnings: r.warnings || [] };
  },
  async aiEdit(source) {
    const r = await api('bulletin_desk_ai', { source });       // 雲端只回傳草稿，不會自己存檔
    status = { ...status, aiUsed: r.aiUsed, aiLimit: r.aiLimit };
    return { sections: r.sections, warnings: r.warnings };
  },
  // 閱讀頁：預覽與 LINE 閱讀的內容都由外層傳入，不會自己讀取；只有貴賓頁（guest＝網址 # 後面的代碼）會自己向雲端讀取。
  // 貴賓頁不經過報名系統主頁，所以直接用地區設定（district-config.js 的 window.DISTRICT）呼叫雲端的 bulletin_guest（不需登入）。
  async loadIssue({ guest } = {}) {
    if (guest == null) throw new Error('請從編輯台或 LINE 開啟社刊。');
    const D = window.DISTRICT || {};
    if (!/^[0-9a-f]{32}$/.test(guest) || !D.supabaseUrl) throw new Error('這個連結不完整。請重新掃描 QR Code。');
    let j;
    try {
      const r = await fetch(D.supabaseUrl + '/functions/v1/line-checkin', { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: D.supabaseAnonKey || '', Authorization: 'Bearer ' + (D.supabaseAnonKey || '') }, body: JSON.stringify({ action: 'bulletin_guest', token: guest }) });
      j = await r.json();
    } catch { throw new Error('網路連線不穩，請稍後再試。'); }
    if (!j || !j.ok || !j.issue) throw new Error(j && j.code === 'BULLETIN_NOT_FOUND' ? '這一期社刊目前無法閱讀，可能已經取消發行。' : '暫時無法讀取社刊，請稍後再試。');
    return j.issue;
  },
};
