// 匯出自社刊專案（rotary-agent），請勿直接修改；要改請改社刊專案後重新執行 scripts/export-to-registration.mjs
// 社刊編輯台（執秘用）：貼上資料 → 編輯確認 → 核對發行。
// 內容一律以純文字處理；任何內容修改都會自動撤銷「已核對」；每次修改後自動儲存並更新右側預覽。
import { TYPES, normalizeIssue, fixWeekdays, photoLabel } from './core.js?v=202612090009';
import { backend } from './backend.js?v=202612090009';

const $ = id => document.getElementById(id);
function el(tag, props = {}, kids = []) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k === 'accent') e.style.setProperty('--accent', v);
    else if (k === 'value') e.value = v;
    else if (k.startsWith('on')) e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.filter(Boolean));
  return e;
}

const blank = () => ({ club: '', issue: '', date: '', source: '', aiLen: 0, sections: [], warnings: [], head: '', headInner: '', foot: '', approved: false });
const HINTS = {
  time: '每行一項；寫成「18:00-18:30 內容」會排成時間表並算出分鐘數',
  date: '每行一項；寫成「11月25日 內容」日期會放大顯示',
  kv: '每行一項；寫成「項目：內容」會分成兩欄',
  lyric: '每行一句',
  story: '每段一行；「文：姓名」這類署名請獨立一行',
};
const ASSETS = [['head', '首頁刊頭'], ['headInner', '內頁刊頭'], ['foot', '頁尾']];

let d = blank();        // 目前這一期的草稿
let previous = null;    // 上一期（供沿用）
let aiOn = false;       // 本社是否已開放 AI 整理
let aiInfo = {};        // { limit, used, note }：每月上限與已用次數（雲端版才有）
let step = 1, cur = null, device = 'phone';
let timer = null, saving = Promise.resolve();
let aiNote = null;      // AI 剛整理完時，在步驟 2 最上面顯示這次改了什麼（{ head, items }；按「知道了」或換一期就收起來；步驟 3 仍會列出提醒）
let navEl, midEl, frame; // 步驟 2 的三個區塊（預覽框不可重建，否則每打一個字都會重新載入）

// 照片先在瀏覽器縮小再儲存：雲端每張有大小上限，手機閱讀也不需要原始大圖。
// 小圖（1MB 以下且邊長不超過上限）原樣保留；其餘等比例縮小並轉成 JPEG。
async function readImage(f, maxSide = 1600) {
  if (!['image/png', 'image/jpeg'].includes(f.type)) throw new Error(`「${f.name}」不是 PNG 或 JPEG 圖檔`);
  if (f.size > 25e6) throw new Error(`「${f.name}」超過 25MB，請先縮小`);
  let bmp;
  try { bmp = await createImageBitmap(f); } catch { throw new Error(`「${f.name}」無法讀取，可能不是有效的圖檔`); }
  const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  if (k === 1 && f.size <= 1e6) {
    bmp.close();
    return new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(new Error(`「${f.name}」讀取失敗`)); r.readAsDataURL(f); });
  }
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); // JPEG 沒有透明，透明處補白
  g.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return c.toDataURL('image/jpeg', 0.86);
}
function ensureIds() { // 每個欄目一個固定不變的代號（網址與頁碼對應都靠它）
  const used = new Set(d.sections.map(s => s.id).filter(Boolean));
  for (const s of d.sections) if (!s.id) { let n = 1, id; do { id = n === 1 ? s.type : `${s.type}-${n}`; n++; } while (used.has(id)); used.add(id); s.id = id; }
}
const photosOf = s => (Array.isArray(s.photos) && s.photos.length ? s.photos : s.photo ? [s.photo] : []);

// ---------- 自動儲存 ----------
function setSaveState(text, err = false) { const e = $('save-state'); e.textContent = text; e.classList.toggle('err', err); }
function changed({ content = true } = {}) {
  if (content) { d.approved = false; if (d.status === 'published') d.changedSincePublish = true; } // 改了內容就要重新核對
  setSaveState('儲存中…');
  clearTimeout(timer);
  timer = setTimeout(saveNow, 500);
  schedulePreview();
}
// 雲端版儲存後會回傳這一期的代號，以及「剛上傳的圖片」換成的雲端網址；本機版不回傳任何東西
function applySaved(res) {
  if (!res || typeof res !== 'object') return;
  if (res.id) d.id = res.id;
  const map = res.replace || {};
  if (!Object.keys(map).length) return;
  for (const k of ['head', 'headInner', 'foot']) if (map[d[k]]) d[k] = map[d[k]];
  for (const s of d.sections) {
    if (Array.isArray(s.photos)) s.photos = s.photos.map(u => map[u] || u); if (map[s.photo]) s.photo = map[s.photo];
    if (s.photoNames) s.photoNames = Object.fromEntries(Object.entries(s.photoNames).map(([u, n]) => [map[u] || u, n])); // 照片換成雲端網址後，人名跟著換過去
  }
  // 畫面上已經顯示的縮圖也換成雲端網址（不重畫整個表單，以免打字中的游標跳掉）
  for (const im of document.querySelectorAll('.thumbs img, .asset img')) { const next = map[im.getAttribute('src')]; if (next) im.src = next; }
}
function saveNow() {
  clearTimeout(timer); timer = null;
  saving = saving.then(async () => {
    try { applySaved(await backend.saveDraft(d)); if (!timer) setSaveState('已自動儲存'); } // 還有未存的修改時，不顯示「已儲存」
    catch (e) { setSaveState(`儲存失敗：${e.message}（內容還在畫面上，修正後再改任一處就會重試）`, true); }
  });
  return saving;
}
const flush = () => (timer ? saveNow() : saving);
addEventListener('visibilitychange', () => { if (document.hidden && timer) saveNow(); });

// ---------- 步驟切換 ----------
async function go(n) {
  await flush();
  step = n;
  render();
}
// 右下角的主要按鈕：步驟 1、2 是「下一步」；步驟 3 是「發行」（固定在畫面底部，畫面再矮也看得到）
const incomplete = () => !d.club.trim() || !d.issue.trim() || !d.date || !d.sections.length;
function syncNext() {
  const b = $('next'), canPublish = step === 3 && !!backend.publish;
  b.hidden = step === 3 && !canPublish;
  b.textContent = step === 1 ? '下一步：編輯確認' : step === 2 ? '下一步：核對發行' : d.status === 'published' ? '重新發行（更新社友看到的內容）' : '發行到 LINE 行事曆';
  b.disabled = canPublish && (incomplete() || !d.approved);
  b.title = b.disabled ? '請先補齊必要項目並勾選「我已核對內容、照片及刊頭頁尾」' : '';
}
function render() {
  $('top-club').textContent = d.club || '（尚未填社名）';
  for (const b of document.querySelectorAll('.steps button')) b.setAttribute('aria-current', Number(b.dataset.step) === step ? 'step' : 'false');
  $('prev').hidden = step === 1;
  syncNext();
  frame = null;
  $('work').replaceChildren(...(step === 1 ? step1() : step === 2 ? step2() : step3()));
}

// ---------- 步驟 1：貼上資料 ----------
function step1() {
  const msg = el('p', { class: 'msg', id: 's1-msg', role: 'status' });
  const field = (key, label, type = 'text', extra = {}) => el('label', { class: 'f' }, [label, el('input', { type, id: `f-${key}`, value: d[key], ...extra, oninput: e => { d[key] = e.target.value; if (key === 'club') $('top-club').textContent = d.club || '（尚未填社名）'; changed(); } })]);
  // 已經有欄目時，主要按鈕是「依新訊息更新」（只改需要改的欄目，照片與改過的文字都留著）；「全部重新整理」退到第二顆
  const canUpdate = !!backend.aiUpdate && d.sections.length > 0;
  const aiBtn = el('button', { type: 'button', class: canUpdate ? 'btn' : 'btn pri', id: 'ai', text: canUpdate ? '全部重新整理' : 'AI 幫我分類整理', disabled: !aiOn, onclick: () => runAI(msg, aiBtn) });
  const upBtn = canUpdate ? el('button', { type: 'button', class: 'btn pri', id: 'ai-update', text: 'AI 依新訊息更新', disabled: !aiOn, onclick: () => runAIUpdate(msg, upBtn) }) : null;
  const main = el('div', { class: 's1-main' }, [
    issuePicker(msg),
    el('div', {}, [el('h2', { text: '這一期是哪一場例會？' }), el('div', { class: 'meta' }, [field('club', '社名', 'text', backend.club ? { readonly: true } : {}), field('issue', '第幾次例會', 'text', { inputmode: 'numeric' }), field('date', '例會日期', 'date')])]),
    meetingBlock(),
    el('div', { class: 'paste' }, [
      el('h2', { text: '把這週的 LINE 訊息貼在這裡' }),
      el('span', { class: 'hint', text: '可以分好幾次貼，順序不用整理。' }),
      el('textarea', { id: 'source', 'aria-label': '這週的 LINE 訊息', value: d.source, oninput: e => { d.source = e.target.value; changed({ content: false }); } }),
    ]),
    el('div', { class: 'row' }, [upBtn, aiBtn, el('button', { type: 'button', class: 'btn', id: 'manual', text: '不用 AI，我自己分類', onclick: () => go(2) }),
      el('span', { class: 'hint', id: 'ai-hint', text: aiOn ? `${canUpdate ? '後來又貼了新訊息（例如更正主講人、程序加一項）：按「AI 依新訊息更新」，只會改需要改的欄目，照片和您改過的文字都保留。' : ''}AI 只把文字分到各欄目，不會增加或改寫人名、日期、金額；結果仍需您核對。${aiQuota()}` : (aiInfo.note || '本社尚未開放 AI 整理（或尚未設定），其他功能照常使用。') })]),
    msg,
    // 還沒有任何內容時，提供示範資料方便試用
    backend.loadSample && !d.sections.length && !d.source.trim() ? el('div', {}, [el('button', { type: 'button', class: 'link', id: 'demo', text: '第一次使用？載入第 1670 次示範內容試試看', onclick: async () => {
      try {
        const x = await backend.loadSample();
        d = { ...blank(), ...x, source: x.sections.map(s => `${s.title}\n${s.body}`).join('\n\n'), approved: false };
        ensureIds(); changed(); render();
      } catch (e) { msg.textContent = `示範內容載入失敗：${e.message}`; }
    } })]) : null,
  ]);

  const assets = el('div', { class: 'box' }, [...ASSETS.map(([key, label]) => {
    const input = el('input', { type: 'file', accept: 'image/png,image/jpeg', hidden: true, id: `asset-${key}`, onchange: async e => {
      try { d[key] = await readImage(e.target.files[0], 2400); changed(); render(); } catch (err) { msg.textContent = err.message; }
    } });
    return el('div', { class: 'asset' }, [el('span', { text: label }),
      d[key] ? el('img', { src: d[key], alt: `${label}預覽` }) : el('span', { class: 'none', text: '尚未設定' }),
      el('span', {}, [el('button', { type: 'button', class: 'btn small', text: d[key] ? '更換' : '選擇圖檔', onclick: () => input.click() }), input])]);
  }), el('span', { class: 'hint', text: '設定一次，之後每一期自動套用。' })]);

  let carry;
  // 要參考哪一期：預設是最近的一期，也可以改選更早的（例如想拿第 999 次來改）
  const others = backend.listIssues && backend.loadPrevious ? backend.listIssues().filter(i => i.id !== d.id) : [];
  const refPick = others.length > 1 || (others.length === 1 && previous?.refId !== others[0].id) ? el('label', { class: 'f' }, ['要參考哪一期', el('select', { id: 'carry-from', 'aria-label': '要參考哪一期', onchange: async e => {
    try { previous = await backend.loadPrevious(e.target.value); render(); }
    catch (err) { msg.textContent = `讀取那一期沒有成功：${err.message}`; }
  } }, [!others.some(i => i.id === previous?.refId) && el('option', { value: '', text: '請選擇', selected: true }), ...others.map(i => el('option', { value: i.id, text: `第 ${i.issueNo} 次${i.date ? `（${i.date}）` : ''}`, selected: i.id === previous?.refId }))].filter(Boolean))]) : null;
  const carryMsg = el('span', { class: 'hint', id: 'carry-msg', role: 'status' }); // 結果顯示在按鈕正下方，不用捲動就看得到
  const note = t => { carryMsg.textContent = t; msg.textContent = t; };
  if (previous?.sections?.length) {
    const picks = previous.sections.map(s => ({ s, box: el('input', { type: 'checkbox', checked: ['songs', 'calendar'].includes(s.type) }) }));
    const allBtn = el('button', { type: 'button', class: 'link', id: 'carry-all', text: '全部勾選', onclick: () => { const on = picks.some(p => !p.box.checked); picks.forEach(p => { p.box.checked = on; }); allBtn.textContent = on ? '全部取消' : '全部勾選'; } });
    carry = el('div', { class: 'box carry' }, [
      refPick,
      el('span', { class: 'hint' }, [`參考：第 ${previous.issue || '？'} 次例會（只帶文字，不帶照片）　`, allBtn]),
      ...picks.map(({ s, box }) => el('label', {}, [box, `${TYPES[s.type].label}${s.title && s.title !== TYPES[s.type].label ? `｜${s.title}` : ''}`])),
      el('button', { type: 'button', class: 'btn small', id: 'carry', text: '帶入勾選的欄目', onclick: () => {
        const chosen = picks.filter(p => p.box.checked).map(({ s }) => ({ type: s.type, title: s.title, body: s.body, photos: photosOf(s), photoPos: s.photoPos || '' }));
        if (!chosen.length) { note('請先勾選要帶入的欄目。'); return; }
        // 這一期已經有一模一樣的欄目就不再加（避免連按幾次、或在另一台裝置按過，變成重複的欄目）
        const same = (a, b) => a.type === b.type && a.title === b.title && a.body === b.body;
        const fresh = chosen.filter(c => !d.sections.some(x => same(x, c)));
        const skipped = chosen.length - fresh.length;
        if (fresh.length) { d.sections.push(...fresh); ensureIds(); changed(); }
        picks.forEach(p => { p.box.checked = false; }); allBtn.textContent = '全部勾選';
        note(fresh.length ? `✓ 已帶入 ${fresh.length} 個欄目${skipped ? `（另外 ${skipped} 個這一期已經有了，沒有重複加入）` : ''}。請按右下角到「編輯確認」修改有變動的地方。`
          : `這 ${skipped} 個欄目這一期都已經有了，沒有重複加入。`);
      } }),
      carryMsg,
    ]);
  } else carry = el('div', { class: 'box hint' }, [refPick, el('span', { text: refPick ? '請選擇要參考的期別；選了之後這裡會列出可以帶過來的欄目。' : '還沒有上一期。這一期完成後按右上角「開新的一期」，下次這裡就會列出可以直接帶過來的欄目。' })]);

  const side = el('aside', { class: 's1-side' }, [
    el('div', {}, [el('h3', { text: '本社固定素材' }), assets]),
    el('div', {}, [el('h3', { text: '沿用之前的內容' }), carry]),
    el('div', {}, [el('h3', { text: 'AI 整理' }), el('div', { class: 'box', id: 'ai-box' }, [aiOn ? el('span', {}, [el('span', { class: 'ok', text: '✓ ' }), `本社已開放使用${aiQuota()}`]) : el('span', { text: aiInfo.note || '本社尚未開放。需要請洽地區系統管理者。' })])]),
  ]);
  return [main, side];
}

// 本社已有的社刊（雲端版才有）：選一期來編輯
function issuePicker(msg) {
  if (!backend.listIssues) return null;
  const list = backend.listIssues();
  if (!list.length && !d.id) return null;
  const label = i => `第 ${i.issueNo} 次${i.date ? `（${i.date}）` : ''}${i.status === 'published' ? '　已發行' : '　草稿'}`;
  const sel = el('select', { id: 'issues', 'aria-label': '本社社刊', onchange: async e => {
    try { await flush(); d = { ...blank(), ...(await backend.openIssue(e.target.value)) }; ensureIds(); cur = null; aiNote = null; render(); setSaveState('已開啟這一期'); }
    catch (err) { msg.textContent = `開啟失敗：${err.message}`; }
  } }, [
    !d.id ? el('option', { value: '', text: '（新的一期，尚未儲存）', selected: true }) : null,
    ...list.map(i => el('option', { value: i.id, text: label(i), selected: i.id === d.id })),
  ]);
  return el('label', { class: 'f' }, ['本社社刊（選一期來編輯；要做新的一期請按右上角「開新的一期」）', sel]);
}
// 對應行事曆的哪一場例會（雲端版才有）：社友會從 LINE 行事曆的那場行程點進來
let meetings = null;
function meetingPicker() {
  if (!backend.listMeetings) return null;
  const sel = el('select', { id: 'meeting', 'aria-label': '對應行事曆的行程', onchange: e => {
    d.eventId = e.target.value;
    const m = (meetings || []).find(x => x.id === d.eventId);
    if (m && !d.date) { d.date = m.date; const f = $('f-date'); if (f) f.value = m.date; }
    changed({ content: false });
  } });
  const fill = () => {
    const known = (meetings || []).some(m => m.id === d.eventId);
    sel.replaceChildren(
      el('option', { value: '', text: meetings === null ? '行事曆讀取中…' : '（先不對應；社友就不會在行事曆看到這期社刊）', selected: !d.eventId }),
      d.eventId && !known && meetings !== null ? el('option', { value: d.eventId, text: '（原本對應的行程已不在近期行事曆中）', selected: true }) : null,
      ...(meetings || []).map(m => el('option', { value: m.id, text: `${m.date}　${m.title}`, selected: m.id === d.eventId })));
  };
  fill();
  if (meetings === null) backend.listMeetings().then(x => { meetings = x; }, () => { meetings = []; }).then(fill);
  return el('label', { class: 'f' }, ['選一場行程（列出本社前後兩個月的行程；沒有的話請先到「行事曆管理」新增）', sel]);
}
// 步驟 1 用：有標題的一整區
function meetingBlock() {
  const p = meetingPicker();
  return p && el('div', {}, [el('h2', { text: '社友要從 LINE 行事曆的哪一場行程看到這一期？' }), p]);
}

// 依新訊息更新現有欄目：AI 只回傳要改的與要新增的欄目；沒提到的欄目完全不動（照片、人名對應、已改的文字都留著）
async function runAIUpdate(msg, btn) {
  if (!d.source.trim()) { msg.textContent = '請先把新的 LINE 訊息貼到上面的框裡。'; return; }
  btn.disabled = true; msg.textContent = '更新中，通常一分鐘內完成…';
  try {
    const added = d.aiLen > 0 && d.source.length > d.aiLen ? d.source.slice(d.aiLen).trim() : '';
    const x = await backend.aiUpdate(d.source, d.sections.map(s => ({ id: s.id, type: s.type, title: s.title, body: s.body })), added);
    aiInfo = await backend.aiStatus();
    const names = [];
    for (const c of x.changes) {
      const s = d.sections.find(v => v.id === c.id);
      if (!s || (s.title === c.title && s.body === c.body)) continue;
      s.title = c.title; s.body = c.body; names.push(TYPES[s.type]?.label || s.title);
    }
    const fresh = x.sections.map(s => ({ type: s.type, title: s.title, body: s.body, sourceExcerpt: typeof s.sourceExcerpt === 'string' ? s.sourceExcerpt : '' }));
    d.sections.push(...fresh);
    const warns = Array.isArray(x.warnings) ? x.warnings.map(String) : [];
    d.warnings = warns.slice(0, 50); // 只保留這一次的提醒（使用者 2026-12-09 決定：累積起來太多，之前的已經核對過）
    d.aiLen = d.source.length;
    ensureIds();
    if (!names.length && !fresh.length) { changed(); render(); $('s1-msg').textContent = `AI 沒有找到需要更新的地方。${warns.length ? '說明：' + warns.join('；') : ''}`; return; }
    cur = (x.changes.map(c => c.id).find(id => d.sections.some(s => s.id === id)) ?? fresh[0]?.id ?? cur);
    changed();
    await go(2);
    const summary = `AI 已更新 ${names.length} 個欄目${names.length ? '（' + names.join('、') + '）' : ''}${fresh.length ? `，新增 ${fresh.length} 個` : ''}`;
    aiNote = { head: `${summary}。這次改了什麼：`, items: warns };
    renderMid();
    setSaveState(summary);
  } catch (e) { try { aiInfo = await backend.aiStatus(); } catch { /* 次數顯示更新失敗不影響 */ } msg.textContent = `AI 更新沒有成功：${e.message}`; btn.disabled = false; }
}
const aiQuota = () => (aiInfo.limit ? `（本月已用 ${aiInfo.used || 0}／${aiInfo.limit} 次）` : '');
async function runAI(msg, btn) {
  if (!d.source.trim()) { msg.textContent = '請先把 LINE 訊息貼到上面的框裡。'; return; }
  if (d.sections.length && btn.dataset.armed !== '1') { // 已有內容時要再確認一次，避免誤蓋
    btn.dataset.armed = '1'; btn.textContent = '確定用 AI 結果取代現有欄目';
    msg.textContent = `目前已有 ${d.sections.length} 個欄目，AI 整理會整個取代它們。確定的話請再按一次；不要的話直接按「不用 AI，我自己分類」。`;
    return;
  }
  btn.disabled = true; msg.textContent = '整理中，通常一分鐘內完成…';
  try {
    const x = await backend.aiEdit(d.source);
    aiInfo = await backend.aiStatus(); // 更新已用次數
    d.sections = x.sections.map(s => ({ type: s.type, title: s.title, body: s.body, sourceExcerpt: typeof s.sourceExcerpt === 'string' ? s.sourceExcerpt : '' }));
    d.warnings = Array.isArray(x.warnings) ? x.warnings.map(String) : [];
    d.aiLen = d.source.length; // 記下這次整理到哪裡，之後多貼的部分就是新訊息
    ensureIds(); cur = d.sections[0]?.id ?? null; changed();
    aiNote = d.warnings.length ? { head: `AI 已整理成 ${d.sections.length} 個欄目。請留意：`, items: d.warnings } : null;
    await go(2);
  } catch (e) { try { aiInfo = await backend.aiStatus(); } catch { /* 次數顯示更新失敗不影響 */ } msg.textContent = `AI 整理沒有成功：${e.message}`; btn.disabled = false; btn.dataset.armed = ''; btn.textContent = 'AI 幫我分類整理'; }
}

// ---------- 步驟 2：編輯確認 ----------
const previewSearch = () => (device === 'phone' ? (cur ? `?mode=topic&section=${cur}` : '') : `?mode=magazine${cur ? `&section=${cur}` : ''}`);
const PREVIEW = document.documentElement.dataset.previewUrl || '/preview'; // 預覽頁的位置（放進報名系統時是相對路徑）
let previewTimer = null, bigFrame = null, bigSearch = '';
function previewIssue() { // 整理成閱讀頁要的格式；內容暫時不合格（例如正在改）就先不更新預覽
  try { return { ...normalizeIssue(d, { clubId: 'preview', versionId: 'draft', status: 'draft' }), reviewed: d.approved === true }; } catch { return null; }
}
function pushPreview(win = frame?.contentWindow, search = previewSearch()) {
  const issue = previewIssue();
  if (win && issue) win.postMessage({ type: 'rotary-issue', issue, search }, location.origin);
}
function schedulePreview() {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(() => { pushPreview(); if (bigFrame) pushPreview(bigFrame.contentWindow, bigSearch); }, 150);
}
const gotoPreview = () => pushPreview();
// 完整預覽：蓋滿畫面的預覽視窗（手機版或 A4）。A4 可用頁面上的「列印／另存 PDF」輸出
function openBig(mode) {
  bigSearch = mode === 'a4' ? '?mode=magazine' : '';
  bigFrame = el('iframe', { id: 'big-preview', title: '完整預覽', src: `${PREVIEW}${bigSearch}` });
  const ov = el('div', { class: `big${mode === 'a4' ? ' a4' : ''}`, role: 'dialog', 'aria-label': '完整預覽' }, [
    el('div', { class: 'big-bar' }, [
      el('span', { text: mode === 'a4' ? 'A4 雜誌：按頁面上的「列印／另存 PDF」輸出（要先勾選「我已核對」）' : '手機版完整預覽：社友在 LINE 看到的樣子' }),
      el('button', { type: 'button', class: 'btn', id: 'big-close', text: '關閉預覽', onclick: () => { ov.remove(); bigFrame = null; } }),
    ]), bigFrame]);
  document.body.append(ov);
}
addEventListener('message', e => {
  if (e.origin !== location.origin || !e.data || typeof e.data !== 'object') return;
  if (e.data.type === 'rotary-ready') { // 預覽頁載入好了，把內容傳過去
    if (frame && e.source === frame.contentWindow) pushPreview();
    else if (bigFrame && e.source === bigFrame.contentWindow) pushPreview(bigFrame.contentWindow, bigSearch);
  }
  if (e.data.type === 'bulletin-flush' && e.source === window.parent) flush().then(() => e.source.postMessage({ type: 'bulletin-flushed' }, location.origin)); // 關閉編輯台前先存好
});

function step2() {
  if (cur && !d.sections.some(s => s.id === cur)) cur = null;
  if (!cur && d.sections.length) cur = d.sections[0].id;
  navEl = el('nav', { class: 'nav', 'aria-label': '欄目' });
  midEl = el('div', { class: 'mid' });
  frame = el('iframe', { id: 'preview', title: '社刊預覽', src: `${PREVIEW}${previewSearch()}` });
  const toggle = (id, text) => el('button', { type: 'button', 'aria-pressed': String(device === id), text, onclick: e => {
    device = id; for (const b of e.target.parentNode.children) b.setAttribute('aria-pressed', String(b === e.target)); gotoPreview();
  } });
  const pre = el('aside', { class: 'pre' }, [
    el('div', { class: 'tog', role: 'group', 'aria-label': '預覽方式' }, [toggle('phone', '手機'), toggle('a4', 'A4 雜誌')]),
    el('span', { class: 'hint', text: '社友看到的樣子，邊改邊更新' }), frame,
  ]);
  renderNav(); renderMid();
  return [navEl, midEl, pre];
}

function renderNav() {
  navEl.replaceChildren(
    el('h3', { text: '本期欄目' }),
    ...d.sections.map(s => {
      const t = TYPES[s.type];
      return el('button', { type: 'button', accent: t.color, 'aria-current': String(s.id === cur), 'data-id': s.id, onclick: () => { cur = s.id; renderNav(); renderMid(); gotoPreview(); } },
        [el('i'), el('span', {}, [t.label, s.title && s.title !== t.label ? el('small', { text: s.title }) : null])]);
    }),
    el('h3', { text: '可加入的欄目', class: 'gap' }),
    ...Object.entries(TYPES).map(([type, t]) => el('button', { type: 'button', class: 'add', 'data-add': type, onclick: () => {
      d.sections.push({ type, title: t.label, body: '' }); ensureIds(); cur = d.sections.at(-1).id; changed(); renderNav(); renderMid(); flush().then(gotoPreview);
    } }, [el('i'), `＋ ${t.label}`])),
  );
  navEl.querySelector('.gap').style.marginTop = '18px';
}

function aiNoteBox() {
  if (!aiNote) return null;
  return el('div', { class: 'ainote', id: 'ai-note', role: 'status' }, [
    el('div', { class: 'ainote-head' }, [el('b', { text: aiNote.head }), el('button', { type: 'button', class: 'btn small', id: 'ai-note-ok', text: '知道了', onclick: () => { aiNote = null; renderMid(); } })]),
    aiNote.items.length ? el('ul', { class: 'warns' }, aiNote.items.map(x => el('li', { text: x }))) : null,
    el('span', { class: 'hint', text: '請逐項核對。這些提醒在步驟 3「核對發行」也看得到。' }),
  ]);
}
function renderMid() {
  const s = d.sections.find(x => x.id === cur);
  if (!s) { midEl.replaceChildren(...[aiNoteBox(), el('p', { class: 'empty', text: '左邊還沒有欄目。請從「可加入的欄目」點一個加入，例如「程序表」。' })].filter(Boolean)); return; }
  const t = TYPES[s.type], i = d.sections.indexOf(s);
  const msg = el('p', { class: 'msg', role: 'status' });
  const move = delta => () => { const j = i + delta; if (j < 0 || j >= d.sections.length) return; d.sections.splice(i, 1); d.sections.splice(j, 0, s); changed(); renderNav(); renderMid(); };
  const del = el('button', { type: 'button', class: 'btn small', id: 'del', text: '刪除這個欄目', onclick: () => {
    if (del.dataset.armed !== '1') { del.dataset.armed = '1'; del.textContent = '再按一次確定刪除'; return; }
    d.sections.splice(i, 1); cur = d.sections[Math.min(i, d.sections.length - 1)]?.id ?? null; changed(); renderNav(); renderMid(); flush().then(gotoPreview);
  } });
  const typeSel = el('select', { 'aria-label': '欄目類型', onchange: e => { s.type = e.target.value; changed(); renderNav(); renderMid(); } },
    Object.entries(TYPES).map(([k, v]) => el('option', { value: k, text: v.label, selected: k === s.type })));
  typeSel.style.width = 'auto'; typeSel.style.marginTop = '0';

  const addPhotos = async files => {
    try {
      const list = [...photosOf(s)];
      const names = { ...(s.photoNames || {}) };
      for (const f of files) {
        if (list.length >= 12) { msg.textContent = '每個欄目最多 12 張照片，多的沒有加入。'; break; }
        const u = await readImage(f); list.push(u);
        const who = photoLabel(f.name); if (who) names[u] = who; // 檔名是人名的話記下來，照片會排在內文提到這個人的那一行下面
      }
      s.photos = list; s.photoNames = names; delete s.photo; changed(); renderMid();
    } catch (e) { msg.textContent = e.message; }
  };
  const file = el('input', { type: 'file', accept: 'image/png,image/jpeg', multiple: true, id: 'photos', onchange: e => addPhotos(e.target.files) });
  const drop = el('label', { class: 'drop' }, ['把照片拖到這裡，或按一下選取（可多張，PNG／JPEG）', file]);
  drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); addPhotos(e.dataTransfer.files); };
  const setName = (src, v) => { const names = { ...(s.photoNames || {}) }; if (v.trim()) names[src] = v.trim().slice(0, 40); else delete names[src]; s.photoNames = names; changed(); };
  const thumbs = el('div', { class: 'thumbs' }, photosOf(s).map((src, n) => el('figure', {}, [
    el('img', { src, alt: `第 ${n + 1} 張照片` }),
    el('button', { type: 'button', 'aria-label': `移除第 ${n + 1} 張照片`, text: '✕', onclick: () => { s.photos = photosOf(s).filter((_, k) => k !== n); if (s.photoNames) delete s.photoNames[src]; delete s.photo; changed(); renderMid(); } }),
    el('input', { type: 'text', class: 'who', 'aria-label': `第 ${n + 1} 張照片是誰`, placeholder: '這是誰？', value: s.photoNames?.[src] || '', oninput: e => setName(src, e.target.value) }),
  ])));
  // 照片位置：預設依欄目類型（主講人介紹、人物專訪在前，其餘在後）；執秘可以改
  const posNow = s.photoPos || (t.photoFirst ? 'before' : 'after');
  const posSel = photosOf(s).length && s.type !== 'gallery' ? el('label', { class: 'f pos' }, ['照片放在哪裡', el('select', { id: 'photo-pos', 'aria-label': '照片放在哪裡', onchange: e => { s.photoPos = e.target.value; changed(); renderMid(); } }, [
    el('option', { value: 'before', text: '內文最前面（先照片、再文字，適合個人簡歷）', selected: posNow === 'before' }),
    el('option', { value: 'after', text: '跟著內文（有填人名的排在提到那個人的那一行下面，其餘在最後）', selected: posNow === 'after' })])]) : null;
  const whoHint = photosOf(s).length && s.type !== 'gallery' && posNow === 'after' ? el('span', { class: 'hint', text: '照片下方填人名（檔名是人名會自動帶入），照片就會排在內文提到這個人的那一行下面；不填就排在這一欄的最後。' }) : null;

  // 改了日期，後面括號裡的星期跟著改（例如「12月13日（二）」→「（日）」）。只換一個字，游標位置不變；中文輸入法選字途中不動
  const syncWeekdays = e => {
    if (e.isComposing) return;
    const r = fixWeekdays(s.body, d.date);
    if (!r.fixes.length) return;
    const ta = e.target, a = ta.selectionStart, b = ta.selectionEnd;
    s.body = r.text; ta.value = r.text; ta.setSelectionRange(a, b);
    msg.textContent = `已依日期自動更正星期：${r.fixes.map(f => `${f.date}（${f.to}）`).join('、')}。${r.fixes.some(f => f.inferred) ? `沒有寫年份的日期，年份以例會日期 ${d.date} 推算；` : ''}請核對。`;
  };

  const onBody = e => { s.body = e.target.value; syncWeekdays(e); changed(); };
  const bodyBox = el('textarea', { id: 'body', value: s.body, oninput: onBody });
  bodyBox.addEventListener('compositionend', onBody); // 中文輸入法選完字（瀏覽器沒有 oncompositionend 屬性，要用 addEventListener）

  midEl.replaceChildren(...[
    aiNoteBox(),
    el('div', { class: 'head' }, [el('span', { class: 'tag', accent: t.color, text: t.label }),
      el('span', { class: 'row' }, [typeSel, el('button', { type: 'button', class: 'btn small', text: '上移', disabled: i === 0, onclick: move(-1) }), el('button', { type: 'button', class: 'btn small', text: '下移', disabled: i === d.sections.length - 1, onclick: move(1) }), del])]),
    el('label', { class: 'f' }, ['標題', el('input', { type: 'text', id: 'title', value: s.title, oninput: e => { s.title = e.target.value; changed(); renderNav(); } })]),
    el('label', { class: 'f body' }, [el('span', {}, ['內容　', el('span', { class: 'n', text: HINTS[t.parser] })]), bodyBox]),
    el('div', {}, [el('label', { class: 'f', text: `照片${photosOf(s).length ? `（${photosOf(s).length} 張）` : ''}` }), drop, thumbs, posSel, whoHint].filter(Boolean)),
    msg,
    s.sourceExcerpt ? el('div', {}, [el('label', { class: 'f', text: '原始訊息對照（AI 是根據這段分類的）' }), el('div', { class: 'src', text: s.sourceExcerpt })])
      : d.source.trim() ? el('div', {}, [el('label', { class: 'f', text: '您貼上的原始訊息（方便對照、複製）' }), el('div', { class: 'src', text: d.source })]) : null,
  ].filter(Boolean)); // 沒有原始訊息時那一格是空的，要濾掉，否則畫面會出現「null」字樣
}

// ---------- 步驟 3：核對發行 ----------
function step3() {
  const todo = [];
  if (!d.club.trim()) todo.push('還沒有填社名（步驟 1）。');
  if (!d.issue.trim()) todo.push('還沒有填第幾次例會（步驟 1）。');
  if (!d.date) todo.push('還沒有選例會日期（步驟 1）。');
  if (!d.sections.length) todo.push('還沒有任何欄目（步驟 2）。');
  for (const s of d.sections) if (!s.body.trim() && !photosOf(s).length) todo.push(`「${s.title || TYPES[s.type].label}」沒有內容。`);
  for (const [key, label] of ASSETS) if (!d[key]) todo.push(`還沒有設定${label}，目前會顯示示範文字（步驟 1）。`);
  const blocked = !d.club.trim() || !d.issue.trim() || !d.date || !d.sections.length;
  const photos = d.sections.reduce((n, s) => n + photosOf(s).length, 0);
  const chars = d.sections.reduce((n, s) => n + s.body.replace(/\s/g, '').length, 0);
  const box = el('input', { type: 'checkbox', id: 'approved', checked: d.approved, disabled: blocked, onchange: e => { d.approved = e.target.checked; changed({ content: false }); pdf.classList.toggle('pri', d.approved); const pb = $('publish'); if (pb) pb.disabled = !d.approved; syncNext(); } });
  const pdf = el('button', { type: 'button', class: `btn${d.approved ? ' pri' : ''}`, id: 'open-a4', text: '開啟 A4 雜誌並輸出 PDF', onclick: () => openBig('a4') });
  const backup = el('button', { type: 'button', class: 'btn', text: '下載備份檔', onclick: () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(d, null, 2)], { type: 'application/json' }));
    const a = el('a', { href: url, download: `社刊-${d.issue || '草稿'}.json` }); a.click(); URL.revokeObjectURL(url);
  } });
  return [el('div', { class: 's3' }, [el('div', { class: 's3-in' }, [
    el('div', {}, [el('h2', { text: `第 ${d.issue || '？'} 次例會社刊` }), el('span', { class: 'hint', text: `${d.club || '（未填社名）'}　${d.date || '（未選日期）'}` })]),
    el('div', { class: 'sum' }, [['欄目', d.sections.length], ['照片', photos], ['內文字數', chars]].map(([k, v]) => el('div', {}, [el('b', { text: String(v) }), k]))),
    el('div', {}, [el('h3', { text: '發行前請留意' }), todo.length ? el('ul', { class: 'warns', id: 'todo' }, todo.map(x => el('li', { text: x }))) : el('p', { class: 'hint', text: '沒有發現缺漏。' })]),
    d.warnings.length ? el('div', {}, [el('h3', { text: 'AI 整理時的提醒（請人工確認）' }), el('ul', { class: 'warns' }, d.warnings.map(x => el('li', { text: x })))]) : null,
    el('label', { class: 'check' }, [box, el('span', {}, ['我已核對內容、照片及刊頭頁尾', el('br'), el('span', { class: 'hint', text: blocked ? '請先補齊上面的必要項目，才能勾選。' : '之後只要再修改任何內容，這個勾選會自動取消，需要重新核對。' })])]),
    publishBox(blocked),
    el('div', { class: 'row' }, [el('button', { type: 'button', class: 'btn', id: 'open-phone', text: '開啟完整預覽（手機版）', onclick: () => openBig('phone') }), pdf, backup]),
  ])])];
}

async function publishAct(fn, done) {
  try { await flush(); if (!d.id) throw new Error('這一期還沒有儲存成功，請先確認左下角顯示「已自動儲存」。'); await fn(d.id); done(); render(); }
  catch (e) { const m = $('pub-msg'); if (m) m.textContent = e.message; setSaveState(e.message, true); } // 左下角也顯示，確保看得到
}
const doPublish = () => publishAct(backend.publish, () => { d.status = 'published'; d.changedSincePublish = false; setSaveState('已發行：本社已綁定 LINE 的社友看得到這一期'); });
// 發行（雲端版才有）：社友只看得到「已發行」的版本；發行後再修改，要重新核對並再按一次才會更新
function publishBox(blocked) {
  if (!backend.publish) return el('div', { class: 'box' }, [el('button', { type: 'button', class: 'btn', disabled: true, text: '發行到 LINE 行事曆' }),
    el('p', { class: 'hint', text: '發行功能要從 3523 報名系統開啟編輯台才能使用。發行後，社友在 LINE 行事曆的這場例會就會看到「社刊」。' })]);
  const msg = el('p', { class: 'msg', id: 'pub-msg', role: 'status' });
  const published = d.status === 'published';
  const act = publishAct;
  const pub = el('button', { type: 'button', class: 'btn pri', id: 'publish', disabled: blocked || !d.approved, text: published ? '重新發行（更新社友看到的內容）' : '發行到 LINE 行事曆',
    onclick: doPublish });
  const un = published ? el('button', { type: 'button', class: 'btn', id: 'unpublish', text: '取消發行', onclick: () => act(backend.unpublish, () => { d.status = 'draft'; d.changedSincePublish = false; setSaveState('已取消發行'); }) }) : null;
  const state = !published ? '尚未發行：社友目前看不到這一期。'
    : d.changedSincePublish ? '已發行，但之後有修改：社友看到的仍是發行當時的內容。重新核對後按「重新發行」才會更新。'
    : '已發行：本社已綁定 LINE 的社友看得到這一期。';
  const picker = meetingPicker();
  if (picker) picker.querySelector('select').addEventListener('change', () => render()); // 選了行程，下面的說明要跟著變
  return el('div', { class: 'box' }, [
    picker && el('div', { class: 'pick' }, [el('h3', { text: '社友從 LINE 行事曆的哪一場行程看到這一期' }), picker,
      el('p', { class: d.eventId ? 'hint' : 'msg', id: 'pub-event', text: d.eventId ? '社友在 LINE 行事曆點這場行程，就會看到「社刊」。' : '還沒有選行程：發行後社友不會在行事曆上看到入口。請在上面選一場。' })]),
    el('p', { id: 'pub-state', text: state }), el('div', { class: 'row' }, [pub, un]), msg]);
}

// ---------- 事件與啟動 ----------
for (const b of document.querySelectorAll('.steps button')) b.onclick = () => go(Number(b.dataset.step));
$('prev').onclick = () => go(step - 1);
$('next').onclick = () => (step === 3 ? doPublish() : go(step + 1));
$('new-issue').onclick = async e => {
  const b = e.currentTarget;
  if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = '再按一次確定（目前這期會變成「上一期」）'; setTimeout(() => { b.dataset.armed = ''; b.textContent = '開新的一期'; }, 6000); return; }
  b.dataset.armed = ''; b.textContent = '開新的一期';
  try { await flush(); const x = await backend.newIssue(); d = { ...blank(), ...x.draft }; previous = x.previous; cur = null; aiNote = null; step = 1; meetings = null; render(); setSaveState('已開新的一期'); }
  catch (err) { setSaveState(`開新的一期沒有成功：${err.message}`, true); }
};

try {
  const saved = await backend.loadDraft();
  const ai = await backend.aiStatus(); // 要等上一行讀完本社狀態才問得到（雲端版的 AI 狀態來自同一次查詢），不可同時進行
  if (saved.draft) d = { ...blank(), ...saved.draft };
  if (backend.club) d.club = backend.club; // 雲端版：社名由登入身分決定，不能自己填
  if (!Array.isArray(d.sections)) d.sections = [];
  if (!Array.isArray(d.warnings)) d.warnings = [];
  previous = saved.previous;
  aiOn = ai.enabled === true; aiInfo = ai || {};
  ensureIds();
  render();
  setSaveState(saved.draft ? '已讀取上次的內容' : '內容會自動儲存，下次開啟可以接著編輯。');
  document.documentElement.dataset.ready = '1';
} catch (e) {
  $('work').replaceChildren(el('p', { class: 'loading', role: 'alert', text: `編輯台載入失敗：${e.message}` }));
  document.documentElement.dataset.ready = 'error';
}
