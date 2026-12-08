// 匯出自社刊專案（rotary-agent），請勿直接修改；要改請改社刊專案後重新執行 scripts/export-to-registration.mjs
// 電子社刊閱讀頁：雙模式（主題／雜誌）、網址同步、A4 自動分頁。
// 安全原則：所有內容一律以純文字（textContent）放入畫面，圖片只接受已驗證的 data: 圖片。
import { titleUnits, TYPES, parseQuery, buildSearch, resolveRoute, switchMode, sectionBlocks, paginate, buildPageMap, wrapUnits } from './core.js?v=202612090009';
import { backend } from './backend.js?v=202612090009';
import { qrPath } from './qr.js?v=202612090009';

const $ = id => document.getElementById(id);
function el(tag, props = {}, kids = []) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k === 'rich' || k === 'richTitle') {
      // 不該拆開的詞組整組換行（仍然只放純文字）。詞組前面明確放一個「可以在這裡換行」的記號：
      // Safari 不會在中文字與整組詞組之間換行，沒有這個記號會變成「糾察時／間（上週紅箱報告）」。
      let prev = '';
      for (const u of (k === 'richTitle' ? titleUnits : wrapUnits)(v)) {
        if (!u.keep) { e.append(u.text); prev = u.text; continue; }
        if (prev && !/[（(「『《【〈\s]$/.test(prev)) e.append(document.createElement('wbr'));
        const s = document.createElement('span'); s.className = 'k'; s.textContent = u.text; e.append(s); prev = u.text;
      }
    } // 內文：不該拆開的詞組整組換行（仍然只放純文字）
    else if (k === 'accent') e.style.setProperty('--accent', v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids);
  return e;
}

const isPreview = location.pathname === '/preview' || document.documentElement.hasAttribute('data-preview');
const embedded = isPreview && window.parent !== window; // 嵌在編輯台裡：內容由編輯台直接傳進來，不向伺服器要
let pushed = null;
// 貴賓頁：不用登入，網址 # 後面是這一期的貴賓代碼（# 後面的內容不會送到伺服器的紀錄裡）
const isGuest = document.documentElement.hasAttribute('data-guest');
const guestToken = isGuest ? location.hash.slice(1) : '';
const base = location.pathname;
const MM = 96 / 25.4;                       // 1mm 等於幾個 CSS px
const PHOTO_W = 186 * MM, PHOTO_H = 85 * MM; // 頁面內照片最大寬高（沿用 MVP 的 85mm 上限）

let issue, pages = [], pageMap = [], state = null, zoom = null; // zoom 為 null 代表「符合寬度」
const sizes = new Map();                    // 圖片原始尺寸，用來在載入前就保留正確比例
const byId = id => issue.sections.find(s => s.id === id);
const href = st => base + buildSearch(st) + location.hash; // 保留 # 後面的貴賓代碼
const firstPage = sid => pageMap.find(p => p.sectionIds.includes(sid));

// ---------- 圖片 ----------
async function preload(src) {
  if (!src || sizes.has(src)) return;
  // 用 load 事件取得尺寸（不用 decode()：分頁在背景時 decode 會一直等待，頁面會卡在載入中）
  await new Promise(done => {
    const im = new Image();
    im.onload = () => { if (im.naturalWidth && im.naturalHeight) sizes.set(src, { w: im.naturalWidth, h: im.naturalHeight }); done(); };
    im.onerror = done; // 壞圖略過
    im.src = src;
  });
}
// 固定素材（刊頭／頁尾）：寬度填滿、高度依原比例，不裁切、不重畫。
function fixedImg(src, alt) {
  const s = sizes.get(src);
  return s ? el('img', { class: 'fixed', src, alt, width: s.w, height: s.h }) : null;
}
// 內容照片：等比例縮到上限內，不放大、不變形。
function photo(assetId, type, maxW, maxH) {
  const a = issue.assets[assetId], s = a && sizes.get(a.src);
  if (!s) return null;
  const k = Math.min(1, maxW / s.w, maxH / s.h);
  return el('figure', { class: `ph t-${type}`, accent: TYPES[type].color }, [el('img', { src: a.src, alt: a.alt || '', width: Math.round(s.w * k), height: Math.round(s.h * k) })]);
}

// ---------- 區塊 → 畫面元素 ----------
function renderBlock(b, where) {
  const t = b.type ? TYPES[b.type] : null;
  const tc = b.type ? ` t-${b.type}` : '';
  switch (b.kind) {
    case 'heading': {
      // 色塊標籤＋大標題；標題與模組名稱相同時，標籤本身就是標題
      const H = 'h2', solo = b.text === t.label; // 頁面唯一的 h1 是期別標題
      return el('header', { class: `h${tc}${solo ? ' solo' : ''}`, accent: t.color }, [
        el(solo ? H : 'span', { class: 'tab', text: t.label }),
        !solo && el(H, { class: 'h-title', richTitle: b.text }),
      ].filter(Boolean));
    }
    case 'cont': return el('p', { class: 'cont', accent: t.color, text: `（續）${b.text}` });
    case 'para': return el('p', { class: `p v-${b.variant}${tc}${b.first ? ' first' : ''}${b.splitHead ? ' split' : ''}${b.continued ? ' continued' : ''}`, accent: t.color, rich: b.text });
    case 'row': {
      // 日期「11月25日」把「25」放大（文字順序不變）；程序表在右側加上分鐘數
      const d = b.variant === 'date' ? (/^(\d{1,2}\s*月\s*)(\d{1,2})(\s*[日號].*)$/.exec(b.lead) || /^(\d{1,2}\s*\/\s*)(\d{1,2})(.*)$/.exec(b.lead)) : null; // 「1月 5日」「1/5」都把日的數字放大
      const lead = d ? el('span', { class: 'lead' }, [el('span', { class: 'u m', text: d[1] }), el('span', { class: 'd', text: d[2] }), el('span', { class: 'u', text: d[3] })]) : el('span', { class: 'lead', text: b.lead });
      // 程序表：行尾括號裡的負責人（例如「主席致詞（社長 Anderson）」）字小一點、顏色淡一點，和項目本身區隔。文字順序與內容不變
      const tail = b.type === 'agenda' ? /^(.*?\S)(\s*)([（(][^（()）]*[）)])\s*$/.exec(b.text) : null;
      const txt = tail ? el('span', { class: 'txt' }, [el('span', { rich: tail[1] }), tail[2], el('span', { class: 'note k', text: tail[3] })]) : el('span', { class: 'txt', rich: b.text });
      return el('div', { class: `row v-${b.variant}${tc}`, accent: t.color }, [lead, txt,
        b.mins != null && el('span', { class: 'mins', 'aria-label': `${b.mins} 分鐘`, text: String(b.mins) })].filter(Boolean));
    }
    case 'photo': { // named：這張照片對應到上一行提到的人，排在那一行下面、尺寸較小
      const f = where === 'page' ? photo(b.assetId, b.type, PHOTO_W - 16, PHOTO_H) : photo(b.assetId, b.type, 700, 520);
      if (f && b.named) f.classList.add('named');
      return f;
    }
    case 'photos': { // 並排照片：寬度依各自長寬比分配，高度自然相等，不裁切不變形
      const items = b.assetIds.map(id => issue.assets[id]).map(a => ({ a, s: a && sizes.get(a.src) })).filter(x => x.s);
      if (!items.length) return null;
      const ratio = items.reduce((t, x) => t + x.s.w / x.s.h, 0);
      const fig = el('figure', { class: `ph-row${tc}${b.named ? ' named' : ''}` }, items.map(({ a, s }) => {
        const im = el('img', { src: a.src, alt: a.alt || '', width: s.w, height: s.h });
        im.style.flex = `${s.w / s.h} 1 0`;
        return im;
      }));
      fig.style.maxWidth = `${Math.round((where === 'page' ? PHOTO_H : 420) * ratio + 8 * (items.length - 1))}px`; // 限制高度
      return fig;
    }
    case 'issue': return issueBand('p');
    case 'toc-title': return el('h2', { class: 'toc-h', id: 'toc', text: '本期目錄' });
    case 'toc': {
      const s = byId(b.target), pg = firstPage(b.target); // 頁碼取自實際分頁結果
      return el('a', { class: 'toc-row', accent: TYPES[s.type].color, href: pg ? `#${pg.pageId}-${s.id}` : '#toc' }, [
        el('span', { class: 'toc-label', text: TYPES[s.type].label }),
        el('span', { class: 'toc-title', text: s.title || TYPES[s.type].label }),
        el('span', { class: 'toc-pg', text: pg ? String(pg.pageNumber) : '0' }),
      ]);
    }
  }
  return null;
}
// 期別色帶：左邊期數與日期，右邊放大的期數當底圖（裝飾，螢幕閱讀器略過）
const issueBand = tag => el(tag, { class: 'issue-line' }, [
  el('span', { class: 'issue-txt' }, [el('span', { class: 'issue-main', text: `第 ${issue.issueNo} 次例會` }), el('span', { class: 'issue-date', text: issue.date })]),
  el('b', { class: 'issue-no', 'aria-hidden': 'true', text: issue.issueNo }),
]);
const statusMark = () => issue.status === 'demo' ? '示範版・非正式發行' : issue.status === 'draft' && !issue.reviewed ? '草稿・尚未審核' : '';

function masthead(kind) {
  const f = issue.fixed, pub = issue.status === 'published'; // 已發行的版本不顯示「示範／尚未設定」這類給編輯者看的提示
  if (kind === 'cover') return fixedImg(f.cover, `${issue.clubName} 社刊刊頭`) || el('div', { class: 'ph-mast' }, [el('strong', { text: issue.clubName }), el('span', { text: pub ? '社刊' : '示範刊頭（尚未設定刊頭圖檔）' })]);
  if (kind === 'inner') return fixedImg(f.inner, `${issue.clubName} 社刊內頁刊頭`) || el('div', { class: 'ph-mast inner' }, [el('strong', { text: issue.clubName }), el('span', { text: `第 ${issue.issueNo} 次例會${pub ? '' : ' · 示範內頁刊頭'}` })]);
  return fixedImg(f.footer, '社刊頁尾') || el('div', { class: 'ph-foot', text: pub ? `${issue.clubName}　第 ${issue.issueNo} 次例會` : '四大考驗｜示範頁尾，正式發行前請置入核准素材' });
}

// ---------- A4 分頁 ----------
function shell(i, total) {
  const body = el('div', { class: 'pg-body' });
  const no = el('div', { class: 'pg-no' }, [
    el('a', { href: '#toc', text: '↑ 回目錄' }),
    el('span', { text: statusMark() }),
    el('span', { text: `第 ${i + 1} 頁／共 ${total} 頁` }),
  ]);
  const page = el('article', { class: 'page', id: `p${i + 1}`, 'aria-label': `第 ${i + 1} 頁` }, [
    el('div', { class: 'pg-head' }, [masthead(i === 0 ? 'cover' : 'inner')]), body,
    el('div', { class: 'pg-foot' }, [masthead('footer'), no]),
  ]);
  return { wrap: el('div', { class: 'page-wrap', 'data-page': `p${i + 1}` }, [page]), body };
}

function layout() {
  const stage = $('stage');
  const flow = [{ kind: 'issue', sectionId: null }];
  if (issue.sections.length) {
    flow.push({ kind: 'toc-title', sectionId: null, keepWithNext: true });
    for (const s of issue.sections) flow.push({ kind: 'toc', sectionId: null, target: s.id });
  }
  for (const s of issue.sections) flow.push(...sectionBlocks(s, issue.assets));

  // 用真實頁面外框量測：把區塊放進去，看內容區有沒有超出
  const scratch = [shell(0, 99), shell(1, 99)];
  stage.replaceChildren(...scratch.map(s => s.wrap));
  const fits = (i, blocks) => {
    const { body } = scratch[i === 0 ? 0 : 1];
    body.replaceChildren(...blocks.map(b => renderBlock(b, 'page')).filter(Boolean));
    return body.scrollHeight <= body.clientHeight && body.scrollWidth <= body.clientWidth; // 雙欄：放不下時會多出第三欄（往右溢出）
  };
  const continuation = b => ({ kind: 'cont', sectionId: b.sectionId, type: b.type, text: byId(b.sectionId).title || TYPES[b.type].label, keepWithNext: true });
  pages = paginate(flow, { fits, continuation });
  pageMap = buildPageMap(pages);

  // 正式產生所有頁面，並在每頁各章節的第一個區塊加上錨點（供目錄與 PDF 內部連結使用）
  stage.replaceChildren(...pages.map((blocks, i) => {
    const sh = shell(i, pages.length);
    const seen = new Set();
    for (const b of blocks) {
      const e = renderBlock(b, 'page');
      if (!e) continue;
      if (b.sectionId && !seen.has(b.sectionId)) { seen.add(b.sectionId); e.id = `p${i + 1}-${b.sectionId}`; }
      sh.body.append(e);
    }
    return sh.wrap;
  }));
}

function applyZoom() {
  const stage = $('stage');
  const fit = Math.min(1, Math.max(0.2, (stage.clientWidth || innerWidth) / (210 * MM)));
  const z = zoom ?? fit;
  stage.style.setProperty('--z', String(z));
  $('zoom-fit').textContent = zoom == null ? `符合寬度（${Math.round(z * 100)}%）` : `${Math.round(z * 100)}%｜符合寬度`;
}

// ---------- 兩個畫面：連續閱讀（手機為主）與 A4 雜誌 ----------
// 連續閱讀：整期內容由上往下一路滑到底；頂端的欄目列可左右滑、點了直接跳到該欄。
function renderRead() {
  const mark = issue.status === 'demo' ? '示範版本，內容為節錄，非正式發行社刊。' : issue.status === 'draft' ? `草稿預覽（${issue.reviewed ? '已勾選審核' : '尚未審核'}），尚未發行。` : '';
  const fs = d => () => { const v = Math.min(1.6, Math.max(0.85, (parseFloat(document.documentElement.style.getPropertyValue('--fs')) || 1) + d)); document.documentElement.style.setProperty('--fs', String(v)); };
  const minus = el('button', { class: 'ctl', type: 'button', 'aria-label': '縮小文字', text: 'A－' });
  const plus = el('button', { class: 'ctl', type: 'button', 'aria-label': '放大文字', text: 'A＋' });
  minus.onclick = fs(-0.15); plus.onclick = fs(0.15);
  const chips = issue.sections.map(s => el('a', { href: href({ mode: 'topic', section: s.id }), accent: TYPES[s.type].color, 'data-section': s.id, text: TYPES[s.type].label }));
  const sections = issue.sections.map(s => el('section', { class: `sec topic t-${s.type}`, id: `sec-${s.id}`, accent: TYPES[s.type].color }, sectionBlocks(s, issue.assets).map(b => renderBlock(b, 'read')).filter(Boolean)));
  $('view-read').replaceChildren(el('div', { class: 'col' }, [
    masthead('cover'),
    mark && el('p', { class: 'banner', text: mark }),
    issueBand('h1'),
    chips.length && el('nav', { class: 'chips', id: 'chips', 'aria-label': '本期欄目' }, chips),
    el('div', { class: 'tools' }, [minus, plus]),
    guestQr(),
    el('div', { class: 'pad' }, sections.length ? sections : [el('p', { text: issue.status === 'draft' ? '這一期還沒有內容。請在編輯台加入欄目，這裡會即時顯示。' : '本期尚無已核准的內容。' })]),
    masthead('footer'),
  ].filter(Boolean)));
}
// 貴賓 QR Code：社友把手機畫面給貴賓掃，貴賓不用登入就能看這一期（只有社友的閱讀頁拿得到代碼；貴賓頁自己不再顯示）
function guestQr() {
  if (!/^[0-9a-f]{32}$/.test(issue.guestToken || '')) return null;
  const url = new URL('guest.html', location.href); url.hash = issue.guestToken;
  let q;
  try { q = qrPath(url.href); } catch { return null; }
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${q.size} ${q.size}`); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', '本期社刊的貴賓 QR Code'); svg.setAttribute('shape-rendering', 'crispEdges');
  const bg = document.createElementNS(NS, 'rect'); bg.setAttribute('width', q.size); bg.setAttribute('height', q.size); bg.setAttribute('fill', '#fff');
  const path = document.createElementNS(NS, 'path'); path.setAttribute('d', q.path); path.setAttribute('fill', '#000');
  svg.append(bg, path);
  return el('div', { class: 'guest-qr', id: 'guest-qr', 'data-url': url.href }, [svg, el('p', {}, [el('strong', { text: '貴賓請掃描' }), el('span', { text: '不用登入，就能用自己的手機閱讀本期社刊。' })])]);
}
function markChips() {
  for (const a of document.querySelectorAll('#chips a')) {
    const on = a.dataset.section === state.section;
    a.setAttribute('aria-current', String(on));
    if (on) { const box = $('chips'); box.scrollLeft = Math.max(0, a.offsetLeft - (box.clientWidth - a.offsetWidth) / 2); } // 只左右捲動欄目列，不動頁面
  }
}

function renderMagazine() {
  const cur = pageMap.findIndex(p => p.pageId === state.page);
  for (const w of $('stage').children) w.classList.toggle('off', w.dataset.page !== state.page);
  // 頁碼列：任一頁都可直接點；上一頁／下一頁只是輔助
  const step = (i, text) => pageMap[i]
    ? el('a', { class: 'ctl', href: href({ mode: 'magazine', page: pageMap[i].pageId }), text })
    : el('span', { class: 'ctl', 'aria-disabled': 'true', text });
  $('pager').replaceChildren(step(cur - 1, '上一頁'), ...pageMap.map(p => el('a', {
    class: 'ctl', href: href({ mode: 'magazine', page: p.pageId }), text: String(p.pageNumber),
    'aria-label': `第 ${p.pageNumber} 頁`, 'aria-current': p.pageId === state.page ? 'page' : null,
  })), step(cur + 1, '下一頁'));
  applyZoom();
}

function renderChrome() {
  const inMag = state.mode === 'magazine';
  $('nav-home').href = href({ mode: 'index' });
  const toTopic = switchMode(state, 'topic', issue, pageMap), toMag = switchMode(state, 'magazine', issue, pageMap);
  $('mode-topic').href = href(toTopic);
  $('mode-magazine').href = href(toMag);
  $('mode-topic').setAttribute('aria-current', String(!inMag));
  $('mode-magazine').setAttribute('aria-current', String(inMag));
  // 主題選單：在雜誌模式下連到章節所在頁，其他時候跳到連續閱讀中的該欄
  $('menu-list').replaceChildren(
    el('li', {}, [el('a', { href: href({ mode: 'index' }), 'aria-current': state.mode === 'index' ? 'true' : null }, [el('span', { class: 'm-title', text: '回到最上面（首頁）' })])]),
    ...issue.sections.map(s => {
      const t = TYPES[s.type], pg = firstPage(s.id);
      const target = inMag && pg ? { mode: 'magazine', page: pg.pageId, section: s.id } : { mode: 'topic', section: s.id };
      return el('li', {}, [el('a', { href: href(target), accent: t.color, 'aria-current': state.section === s.id ? 'true' : null }, [
        el('span', { class: 'm-title', text: s.title || t.label }),
        pg && el('span', { class: 'm-pg', text: `第 ${pg.pageNumber} 頁` }),
      ].filter(Boolean))]);
    }));
  const name = `${issue.clubName} 第 ${issue.issueNo} 次例會`;
  document.title = state.mode === 'topic' ? `${byId(state.section).title || TYPES[byId(state.section).type].label}｜${name}`
    : inMag ? `第 ${pageMap.find(p => p.pageId === state.page).pageNumber} 頁｜${name}` : `${name}｜電子社刊`;
}

function render({ focus = true } = {}) {
  const inMag = state.mode === 'magazine';
  $('view-read').hidden = inMag;
  $('view-magazine').classList.toggle('parked', !inMag);
  if (inMag) renderMagazine();
  renderChrome();
  markChips();
  $('notice').textContent = state.notice || '';
  userScrolled = false; // 程式自己捲動時，不要讓「捲到哪欄」的偵測改掉網址
  const anchor = !state.section ? null : document.getElementById(inMag ? `${state.page}-${state.section}` : `sec-${state.section}`);
  if (anchor) anchor.scrollIntoView({ block: 'start' }); else scrollTo(0, 0);
  if (focus) $('main').focus({ preventScroll: true });
}

// ---------- 路由（網址即狀態：可重新整理、可分享、可用瀏覽器上一頁）----------
function go(target) { // target 是已解析過的狀態
  state = target;
  history.pushState(null, '', href(state));
  render();
}
function fromUrl({ focus }) {
  state = resolveRoute(parseQuery(location.search), issue, pageMap);
  const canonical = buildSearch(state);
  if (canonical !== location.search) history.replaceState(null, '', href(state)); // 無效網址改回正確網址
  render({ focus });
}

document.addEventListener('click', e => {
  const a = e.target.closest?.('a[href]');
  if (!a || !issue || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const raw = a.getAttribute('href');
  if (raw.startsWith('#')) { // 雜誌頁面內的目錄連結：在螢幕上改成切換頁面（PDF 中則是真正的內部連結）
    if (!a.closest('#stage')) return;
    e.preventDefault();
    const m = /^#(p\d+)-(.+)$/.exec(raw);
    go(resolveRoute(m ? { mode: 'magazine', page: m[1], section: m[2] } : { mode: 'magazine', page: 'p1' }, issue, pageMap));
    return;
  }
  const url = new URL(a.href);
  if (url.origin !== location.origin || url.pathname !== base) return;
  e.preventDefault();
  if ($('menu').open) $('menu').close();
  go(resolveRoute(parseQuery(url.search), issue, pageMap));
});
addEventListener('popstate', () => issue && fromUrl({ focus: true }));

// 讀者自己往下滑時，記下目前讀到哪一欄：更新網址（可分享、可重新整理）、欄目列標示、切到雜誌時停在同一欄
let userScrolled = false, spyQueued = false;
for (const ev of ['wheel', 'touchmove', 'keydown', 'mousedown']) addEventListener(ev, () => { userScrolled = true; }, { passive: true });
addEventListener('scroll', () => {
  if (!issue || !state || state.mode === 'magazine' || !userScrolled || spyQueued) return;
  spyQueued = true;
  requestAnimationFrame(() => {
    spyQueued = false;
    if (state.mode === 'magazine') return;
    let cur = null;
    for (const s of issue.sections) { if (document.getElementById(`sec-${s.id}`).getBoundingClientRect().top <= 130) cur = s.id; else break; }
    if (cur === state.section) return;
    state = cur ? { mode: 'topic', section: cur, page: null, notice: null } : { mode: 'index', section: null, page: null, notice: null };
    history.replaceState(null, '', href(state));
    renderChrome(); markChips();
  });
}, { passive: true });
addEventListener('resize', () => { if (state?.mode === 'magazine' && zoom == null) applyZoom(); });

$('nav-menu').onclick = () => $('menu').showModal();
$('menu-close').onclick = () => $('menu').close();
$('menu').addEventListener('click', e => { if (e.target === $('menu')) $('menu').close(); }); // 點背景關閉
const currentZoom = () => parseFloat($('stage').style.getPropertyValue('--z')) || 1;
$('zoom-in').onclick = () => { zoom = Math.min(3, currentZoom() * 1.25); applyZoom(); };
$('zoom-out').onclick = () => { zoom = Math.max(0.25, currentZoom() / 1.25); applyZoom(); };
$('zoom-fit').onclick = () => { zoom = null; applyZoom(); };
$('print').onclick = () => {
  if (issue.status === 'draft' && !issue.reviewed) { $('notice').textContent = '內容尚未審核：請回編輯台勾選「我已核對內容、圖片及固定區域」後，再重新開啟預覽輸出。'; return; }
  print();
};

// ---------- 啟動 ----------
// boot 可重複呼叫：編輯台修改內容後會通知預覽頁重新讀取，不必整頁重新載入。
async function boot({ focus = false } = {}) {
  try {
    issue = pushed ?? await backend.loadIssue({ preview: isPreview, guest: isGuest ? guestToken : null, path: base });
    await Promise.all([issue.fixed.cover, issue.fixed.inner, issue.fixed.footer, ...Object.values(issue.assets).map(a => a.src)].map(preload));
    await document.fonts.ready; // 字型載入後再量測，分頁才準確
    layout();
    renderRead();
    // 「列印／另存 PDF」只留給執秘在編輯台輸出用。社友在 LINE 的閱讀頁與貴賓頁都不顯示（LINE 內建瀏覽器不支援列印；使用者 2026-11-29 決定取消）
    $('print').hidden = isGuest || (embedded && issue.status !== 'draft') || /\bLine\//i.test(navigator.userAgent);
    $('loading')?.remove();
    document.querySelector('.fatal')?.remove();
    for (const id of ['nav-menu', 'mode-topic', 'mode-magazine']) $(id).hidden = false;
    $('nav-home').textContent = '首頁';
    fromUrl({ focus });
    document.documentElement.dataset.ready = String((Number(document.documentElement.dataset.ready) || 0) + 1);
    window.__reader = { get pageMap() { return pageMap; }, get state() { return state; } }; // 供自動測試讀取實際分頁結果
  } catch (e) {
    issue = null;
    $('loading')?.remove();
    document.querySelector('.fatal')?.remove();
    $('view-read').hidden = true;
    $('view-magazine').classList.add('parked');
    for (const id of ['nav-menu', 'mode-topic', 'mode-magazine']) $(id).hidden = true;
    $('nav-home').href = '/';
    $('nav-home').textContent = '回編輯台';
    $('nav-home').hidden = isGuest || embedded; // 貴賓與嵌入的閱讀頁沒有編輯台可回
    $('main').append(el('p', { class: 'fatal', role: 'alert', text: e.message }));
    document.documentElement.dataset.ready = 'error';
  }
}
// 只有草稿預覽頁接受編輯台的通知，而且只接受同一個網站送來的。
//   rotary-issue：新的內容（可同時指定要顯示哪一欄）；rotary-goto：只切換顯示位置；rotary-refresh：重新向伺服器讀取
if (isPreview) addEventListener('message', e => {
  if (e.origin !== location.origin || !e.data || typeof e.data !== 'object') return;
  const { type, search, issue: next } = e.data;
  if (typeof search === 'string' && (type === 'rotary-issue' || type === 'rotary-goto')) history.replaceState(null, '', base + search + location.hash);
  if (type === 'rotary-issue' && next && typeof next === 'object') { pushed = next; boot(); }
  else if (type === 'rotary-goto' && issue) fromUrl({ focus: false });
  else if (type === 'rotary-refresh' || type === 'rotary-goto') boot();
});
if (embedded) window.parent.postMessage({ type: 'rotary-ready' }, location.origin); // 請編輯台把內容傳過來
else await boot();
