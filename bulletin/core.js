// 匯出自社刊專案（rotary-agent），請勿直接修改；要改請改社刊專案後重新執行 scripts/export-to-registration.mjs
// 雙模式電子社刊核心邏輯（瀏覽器與 Node 共用，不依賴 DOM）。
// 原則：AI 只提供結構化內容；頁碼、分頁、版面一律由這裡的程式決定。

// 16 種模組：label 中文名、en 英文眉標、color 主題色（沿用 MVP 既有色票，不得自行改版）、
// 主題色共八種（柔和版，2026-11 使用者選定的 B3 風格；白字放在色塊上對比皆足夠）：
// 藍 #48687C、青 #4D7D6D、紫 #6F5A86、橙 #8D662D、綠 #4F7A55、灰藍 #56667A、紅 #97604A、金 #86713D。
// parser 內文解析方式、photoFirst 照片是否放在內文之前。
export const TYPES = {
  meeting: { label: '週例會內容大綱', en: 'MEETING HIGHLIGHTS', color: '#48687C', parser: 'kv' },
  speaker: { label: '主講人介紹', en: 'GUEST SPEAKER', color: '#48687C', parser: 'kv', photoFirst: true },
  agenda: { label: '程序表', en: 'MEETING AGENDA', color: '#4D7D6D', parser: 'time' },
  songs: { label: '扶輪歌詠', en: 'ROTARY SONGS', color: '#6F5A86', parser: 'lyric' },
  president: { label: '社長的話', en: 'PRESIDENT MESSAGE', color: '#48687C', parser: 'story' },
  events: { label: '活動預告', en: 'UPCOMING EVENTS', color: '#8D662D', parser: 'date' },
  calendar: { label: '年度行事曆', en: 'CALENDAR', color: '#8D662D', parser: 'date' },
  attendance: { label: '出席統計', en: 'ATTENDANCE', color: '#4F7A55', parser: 'kv' },
  sergeant: { label: '糾察時間', en: 'SERGEANT AT ARMS', color: '#56667A', parser: 'story' },
  finance: { label: '財務報告', en: 'FINANCE', color: '#56667A', parser: 'kv' },
  service: { label: '公益服務紀實', en: 'SERVICE IN ACTION', color: '#97604A', parser: 'story' },
  review: { label: '上週例會紀實', en: 'MEETING REVIEW', color: '#56667A', parser: 'story' },
  gallery: { label: '活動攝影集', en: 'PHOTO GALLERY', color: '#86713D', parser: 'story', photoFirst: true },
  member: { label: '社友人物專訪', en: 'MEMBER SPOTLIGHT', color: '#6F5A86', parser: 'kv', photoFirst: true },
  district: { label: '地區重要訊息', en: 'DISTRICT NEWS', color: '#48687C', parser: 'story' },
  celebration: { label: '生日與社友祝福', en: 'CELEBRATIONS', color: '#6F5A86', parser: 'date' },
};

const IMG = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/;
const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const STATUSES = ['draft', 'review', 'published', 'demo'];
const VISIBILITY = ['public', 'members', 'excluded'];
const str = v => (typeof v === 'string' ? v : '');
const HTTPS = /^https:\/\/[^\s"'<>]{1,2000}$/; // 雲端儲存區的圖片網址（只接受 https）
const img = v => (typeof v === 'string' && (IMG.test(v) || HTTPS.test(v)) ? v : '');

// 把 MVP 的 JSON（club/issue/date/sections…）整理成 V0.2 共用資料契約。
// 不修改任何內文；只補上穩定 id、順序、圖片索引與版本欄位。
export function normalizeIssue(raw, meta = {}) {
  if (!raw || !Array.isArray(raw.sections) || raw.sections.length > 40) throw new Error('社刊資料格式錯誤');
  for (const s of raw.sections) {
    if (!s || !Object.hasOwn(TYPES, s.type) || typeof s.title !== 'string' || typeof s.body !== 'string') throw new Error('模組格式錯誤');
  }
  // 第一輪：保留資料中已有的合法 id（重複時先出現者優先）
  const used = new Set();
  const ids = raw.sections.map(s => {
    if (typeof s.id === 'string' && ID.test(s.id) && !used.has(s.id)) { used.add(s.id); return s.id; }
    return null;
  });
  // 第二輪：沒有 id 的依「類型＋序號」產生，同一份資料每次結果相同
  raw.sections.forEach((s, i) => {
    if (ids[i]) return;
    let n = 1, id;
    do { id = n === 1 ? s.type : `${s.type}-${n}`; n++; } while (used.has(id));
    used.add(id); ids[i] = id;
  });

  const assets = {};
  if (raw.assets && typeof raw.assets === 'object') {
    for (const [k, a] of Object.entries(raw.assets)) {
      if (ID.test(k) && a && img(a.src)) assets[k] = { src: a.src, alt: str(a.alt), name: str(a.name).slice(0, 40) };
    }
  }
  const sections = raw.sections.map((s, i) => {
    const id = ids[i];
    const assetIds = Array.isArray(s.assetIds) ? s.assetIds.filter(a => typeof a === 'string' && Object.hasOwn(assets, a)) : [];
    const many = Array.isArray(s.photos) ? s.photos.filter(img).slice(0, 12) : [];
    many.forEach((src, n) => { // 多張照片（編輯台一次選多張）
      const aid = `${`photo-${id}`.slice(0, 36)}-${n + 1}`;
      const name = s.photoNames && typeof s.photoNames === 'object' ? str(s.photoNames[src]).trim().slice(0, 40) : ''; // 這張照片是誰（通常來自檔名）
      assets[aid] = { src, alt: name, name };
      assetIds.push(aid);
    });
    if (!many.length && img(s.photo)) { // 舊版單張照片欄位
      const aid = `photo-${id}`.slice(0, 40);
      assets[aid] = { src: s.photo, alt: '' };
      if (!assetIds.includes(aid)) assetIds.push(aid);
    }
    const sourceRefs = Array.isArray(s.sourceRefs) ? s.sourceRefs.map(String) : (str(s.sourceExcerpt) ? [s.sourceExcerpt] : []);
    return {
      id, type: s.type, title: s.title, body: s.body, assetIds, sourceRefs, order: i,
      photoPos: ['before', 'after'].includes(s.photoPos) ? s.photoPos : '', // 照片位置：before＝全部放內文最前面，after＝放後面（有人名的排在對應的行），空白＝照欄目類型的預設
      approved: s.approved !== false,
      visibility: VISIBILITY.includes(s.visibility) ? s.visibility : 'public',
    };
  });
  const status = meta.status ?? raw.status;
  return {
    clubId: str(meta.clubId ?? raw.clubId),
    annualProfileId: str(meta.annualProfileId ?? raw.annualProfileId),
    versionId: str(meta.versionId ?? raw.versionId),
    status: STATUSES.includes(status) ? status : 'draft',
    clubName: str(raw.club), issueNo: str(raw.issue), date: str(raw.date),
    fixed: { cover: img(raw.head), inner: img(raw.headInner), footer: img(raw.foot) },
    warnings: Array.isArray(raw.warnings) ? raw.warnings.map(String) : [],
    sections, assets,
  };
}

// 公開閱讀版：由伺服器呼叫。未發行的社刊回傳 null；
// 未核准、會員限定、排除的模組以及編輯用欄位（來源、警告）完全不送出。
export function publicView(issue) {
  if (!['published', 'demo'].includes(issue.status)) return null;
  const sections = issue.sections
    .filter(s => s.approved && s.visibility === 'public')
    .map(({ sourceRefs, approved, visibility, ...keep }) => keep);
  const assets = {};
  for (const s of sections) for (const a of s.assetIds) assets[a] = issue.assets[a];
  const { warnings, ...rest } = issue;
  return { ...rest, sections, assets };
}

// ---------- 路由 ----------
export function parseQuery(search) {
  const q = new URLSearchParams(search);
  return { mode: q.get('mode'), section: q.get('section'), page: q.get('page') };
}

export function buildSearch({ mode, section, page }) {
  const q = new URLSearchParams();
  if (mode === 'topic' && section) { q.set('mode', 'topic'); q.set('section', section); }
  else if (mode === 'magazine') { q.set('mode', 'magazine'); if (page) q.set('page', page); if (section) q.set('section', section); }
  const s = q.toString();
  return s ? `?${s}` : '';
}

const index = notice => ({ mode: 'index', section: null, page: null, notice });

// 把網址參數對照實際內容與分頁結果，回傳真正要顯示的狀態。
// 無效的章節或頁碼一律回到主題入口並附提示，不會顯示空白頁。
export function resolveRoute(q, issue, pageMap) {
  const mode = q.mode || null, section = q.section || null, page = q.page || null;
  const has = id => issue.sections.some(s => s.id === id);
  if (!mode) return index(null);
  if (mode === 'topic') {
    if (!section) return index(null);
    if (!has(section)) return index('找不到指定的主題，已回到主題入口。');
    return { mode: 'topic', section, page: null, notice: null };
  }
  if (mode === 'magazine') {
    if (!pageMap.length) return index('本期沒有可顯示的雜誌頁面。');
    const pg = page ? pageMap.find(p => p.pageId === page) : null;
    if (section) {
      if (!has(section)) return index('找不到指定的章節，已回到主題入口。');
      const first = pageMap.find(p => p.sectionIds.includes(section));
      if (!first) return index('此章節不在雜誌版中，已回到主題入口。');
      if (pg && pg.sectionIds.includes(section)) return { mode, section, page: pg.pageId, notice: null };
      return { mode, section, page: first.pageId, notice: page && !pg ? '指定的頁碼不存在，已跳至該章節所在頁。' : null };
    }
    if (!page) return { mode, section: null, page: pageMap[0].pageId, notice: null };
    if (!pg) return index('找不到指定的頁碼，已回到主題入口。');
    return { mode, section: null, page: pg.pageId, notice: null };
  }
  return index('不支援的閱讀模式，已回到主題入口。');
}

// 模式切換：保留目前章節。
export function switchMode(cur, target, issue, pageMap) {
  if (target === 'magazine') {
    if (cur.mode === 'magazine') return cur;
    return resolveRoute({ mode: 'magazine', section: cur.section, page: cur.page }, issue, pageMap);
  }
  if (cur.mode !== 'magazine') return cur.mode === 'topic' ? cur : index(null);
  const pg = pageMap.find(p => p.pageId === cur.page);
  const section = cur.section || pg?.sectionIds[0] || null;
  return resolveRoute({ mode: 'topic', section }, issue, pageMap);
}

// ---------- 內容 → 區塊 ----------
const RE_TIME = /^(\d{1,2}[:：]\d{2}(?:\s*[-–~～]\s*\d{1,2}[:：]\d{2})?)(\s+)(.+)$/;
// 日期開頭：1月5日、1月 5日、1 月 5 日、1月5號、1/5、1 / 5，後面可接（二）這類星期。中間有沒有空格都認得（執秘常為了對齊多打空格）
const RE_DATE = /^(\d{1,2}\s*月\s*\d{1,2}\s*[日號](?:\s*[（(][^）)]{1,4}[）)])?|\d{1,2}\s*\/\s*\d{1,2}(?:\s*[（(][^）)]{1,4}[）)])?)(\s*)(.+)$/;
const RE_KV = /^([^：:，。、！？\s]{1,10})(\s*[：:]\s*)(.+)$/;
const RE_BYLINE = /(^|｜)\s*(文|圖|攝影|圖文|撰文)\s*[：:／/]/;

// 「18:00-18:30」→ 30（分鐘）。只有單一時間或跨日等無法判斷時回傳 null，不猜測。
function minutesOf(lead) {
  const m = /^(\d{1,2})[:：](\d{2})\s*[-–~～]\s*(\d{1,2})[:：](\d{2})$/.exec(lead);
  if (!m) return null;
  const d = (m[3] * 60 + +m[4]) - (m[1] * 60 + +m[2]);
  return d > 0 ? d : null;
}

// 把一個模組拆成可排版的小區塊。文字原樣保留，只做分欄（時間／日期／項目名）。
// 檔名 → 人名：去掉資料夾、副檔名、「(1)」「-2」這類重複編號，底線換成空白。相機或截圖自動取的檔名不當成人名。
export function photoLabel(fileName) {
  let n = String(fileName ?? '').split(/[\\/]/).pop().replace(/\.[A-Za-z0-9]{2,5}$/, '').replace(/_/g, ' ').replace(/\s*\(\d+\)$/, '').replace(/[\s-]+\d{1,2}$/, '').trim();
  if (!n || !/[A-Za-z\u4e00-\u9fff]/.test(n)) return '';
  if (/^(img|dsc|dscn|dscf|pxl|mvimg|image|photo|pic|picture|screenshot|line|s|p|wechat|messageimage|未命名|截圖|螢幕截圖|螢幕快照|照片|圖片|下載)[\s\d_.:-]*(上午|下午)?[\s\d_.:-]*$/i.test(n)) return '';
  return n.slice(0, 40);
}
// 這一行有沒有提到這個人：整個名字出現，或名字裡的中文姓名（兩個字以上）出現。空白與大小寫不計
// 回傳名字在這一行出現的位置（沒提到回傳 -1），一行有兩個人時照出現的先後排照片
function mentions(name, text) {
  const flat = x => String(x).replace(/\s+/g, '').toLowerCase();
  const n = flat(name), t = flat(text);
  if (!n) return -1;
  if (t.includes(n)) return t.indexOf(n);
  const k = String(name).split(/[^A-Za-z\u4e00-\u9fff]+/).find(k => /^[\u4e00-\u9fff]{2,}$/.test(k) && t.includes(k));
  return k ? t.indexOf(k) : -1;
}

// assets：這一期的圖片（issue.assets）。圖片有 name（人名）時，會排在內文第一次提到這個人的那一行後面
export function sectionBlocks(section, assets = {}) {
  const t = TYPES[section.type];
  const sid = section.id;
  const out = [{ kind: 'heading', sectionId: sid, type: section.type, text: section.title || t.label, keepWithNext: true }];
  // 攝影集兩張一排（等高並排）；其他模組一張一張排
  const one = assetId => ({ kind: 'photo', sectionId: sid, type: section.type, assetId });
  // 有人名的照片先挑出來，等內文提到那個人時才放；攝影集維持原本的兩張一排
  const first = section.photoPos ? section.photoPos === 'before' : !!t.photoFirst; // 執秘指定的位置優先於欄目類型的預設
  const waiting = section.type === 'gallery' || section.photoPos === 'before' ? [] : section.assetIds.filter(a => assets[a] && assets[a].name);
  const placed = new Set();
  const ids = section.assetIds;
  let photos = ids.map(one);
  if (section.type === 'gallery' && ids.length > 1) {
    photos = [];
    for (let i = 0; i < ids.length; i += 2) photos.push(ids[i + 1] ? { kind: 'photos', sectionId: sid, type: section.type, assetIds: [ids[i], ids[i + 1]] } : one(ids[i]));
  }
  const rest = () => photos.filter(p => !(p.kind === 'photo' && placed.has(p.assetId)));
  const mark = out.length; // 沒對到人的照片，照舊放在內文之前（主打照片的欄目）或之後
  let lead = false; // 第一段內文會標記 first，供版型做首段樣式
  for (const line of section.body.split('\n')) {
    const text = line.trim();
    if (!text) continue;
    const base = { sectionId: sid, type: section.type };
    const re = { time: RE_TIME, date: RE_DATE, kv: RE_KV }[t.parser];
    const m = re ? re.exec(text) : null;
    if (m) {
      const row = { ...base, kind: 'row', variant: t.parser, lead: m[1], sep: m[2], text: m[3] };
      const mins = t.parser === 'time' ? minutesOf(m[1]) : null;
      if (mins != null) row.mins = mins;
      out.push(row);
    }
    else if (t.parser === 'lyric') out.push({ ...base, kind: 'para', variant: 'lyric', text });
    else if (text.length <= 40 && RE_BYLINE.test(text)) out.push({ ...base, kind: 'para', variant: 'byline', text });
    else { out.push({ ...base, kind: 'para', variant: 'body', text, splittable: true, first: !lead }); lead = true; }
    const hits = waiting.filter(a => !placed.has(a)).map(a => [a, mentions(assets[a].name, text)]).filter(x => x[1] >= 0).sort((x, y) => x[1] - y[1]).map(x => x[0]);
    if (hits.length) {
      hits.forEach(a => placed.add(a));
      const line = out.at(-1); line.keepWithNext = true; delete line.splittable; // 文字和它的照片不分到不同頁
      for (let i = 0; i < hits.length; i += 2) out.push(hits[i + 1] ? { kind: 'photos', ...base, assetIds: [hits[i], hits[i + 1]], named: true } : { ...one(hits[i]), named: true });
    }
  }
  if (first) out.splice(mark, 0, ...rest()); else out.push(...rest());
  return out;
}

// ---------- 分頁 ----------
// blocks：依序排列的區塊。fits(頁索引, 該頁區塊陣列) 由呼叫端提供
//（瀏覽器用實際排版量測；測試用假高度）。回傳每頁的區塊陣列。
// - keepWithNext：標題不會單獨留在頁尾
// - splittable：長段落可拆到下一頁，文字一字不漏
// - continuation：章節跨頁時，在新頁頂端插入「續」標記
// - 章節的最後一個區塊不會單獨落到下一頁（會帶著前一個區塊一起換頁）
export function paginate(blocks, { fits, continuation, minSplit = 8 }) {
  const pages = [[]];
  const queue = [...blocks];
  const bare = p => p.every(b => b.keepWithNext);
  const newPage = (carry, next) => {
    const first = carry[0] ?? next, prev = pages.at(-1).at(-1); // 新頁第一個區塊、舊頁最後一個區塊
    const page = [];
    if (continuation && prev && first.sectionId && prev.sectionId === first.sectionId && first.kind !== 'heading') {
      const c = continuation(first);
      if (c) page.push(c);
    }
    pages.push([...page, ...carry]);
  };
  while (queue.length) {
    const b = queue.shift();
    const i = pages.length - 1;
    const page = pages[i];
    if (fits(i, [...page, b])) { page.push(b); continue; }
    if (b.splittable && typeof b.text === 'string') {
      // 二分搜尋本頁最多還放得下幾個字
      let lo = minSplit, hi = b.text.length - 1, best = 0;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (fits(i, [...page, { ...b, text: b.text.slice(0, mid) }])) { best = mid; lo = mid + 1; } else hi = mid - 1;
      }
      if (best) {
        const head = { ...b, text: b.text.slice(0, best), splitHead: true };
        const tail = { ...b, text: b.text.slice(best), continued: true };
        page.push(head);
        newPage([], tail); queue.unshift(tail);
        continue;
      }
    }
    // 本頁只有標題類區塊卻仍放不下：只能硬放（避免無限迴圈）
    if (bare(page)) { page.push(b); continue; }
    // 換頁；頁尾的標題跟著內容一起移到下一頁
    const carry = [];
    // 避免章節最後一個區塊孤零零落到下一頁：把同章節的前一個區塊一起帶過去
    const prev = page.at(-1), lastOfSection = b.sectionId && queue[0]?.sectionId !== b.sectionId;
    if (lastOfSection && prev.sectionId === b.sectionId && !prev.keepWithNext && !prev.splitHead && !prev.kind.startsWith('photo') && !bare(page.slice(0, -1))) carry.unshift(page.pop());
    while (page.length && page.at(-1).keepWithNext) carry.unshift(page.pop());
    newPage(carry, b); queue.unshift(b);
  }
  return pages.filter((p, i) => p.length || i === 0);
}

// 由實際分頁結果產生 pageMap（頁碼不可由 AI 猜測）。
export function buildPageMap(pages) {
  return pages.map((blocks, i) => {
    const pageId = `p${i + 1}`;
    const sectionIds = [...new Set(blocks.map(b => b.sectionId).filter(Boolean))];
    return { pageId, pageNumber: i + 1, sectionIds, anchors: sectionIds.map(sectionId => ({ sectionId, anchorId: `${pageId}-${sectionId}` })) };
  });
}

// 日期後面括號裡的星期（例如「12月13日（二）」）與日期不符時，改成正確的星期。
// 年份：文字裡有寫（民國 115 年、2026 年、2026/7/5、115/7/5）就用寫的；沒寫才用例會日期推算，取離例會日期最近的那一年
// （12 月的社刊提到 1 月，就是隔年）。只改括號裡那一個字，其餘原樣；不存在的日期、推算不出年份、括號裡不是單一星期的都不處理。
// 不使用 lookbehind（舊版 iPad 的瀏覽器不支援，會讓整個檔案無法載入）。
const WEEK = '日一二三四五六';
const RE_WEEKDAY = /(?:(\d{2,4})(\s*年\s*|\s*\/\s*))?(\d{1,2})(\s*月\s*|\s*\/\s*)(\d{1,2})(\s*[日號])?(\s*[（(]\s*(?:星期|禮拜|週|周)?)([一二三四五六日天])(\s*[）)])/g;
export function fixWeekdays(text, refDate) {
  const ref = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(refDate || ''));
  const src = String(text ?? '');
  const refTime = ref ? Date.UTC(+ref[1], +ref[2] - 1, +ref[3]) : null;
  const fixes = [];
  const out = src.replace(RE_WEEKDAY, (all, yr, ysep, m, sep, day, suffix, open, wd, close, offset) => {
    const cn = /月/.test(sep);
    if (cn !== !!suffix) return all;                                    // 「12月13」沒有日／號，或「12/13日」這種混寫：不處理
    if (/\d|\//.test(src[offset - 1] || '')) return all;                // 前面還接著數字或斜線：切到一半的數字，不處理
    if (yr && (cn !== /年/.test(ysep) || (!cn && yr.length < 3))) return all; // 年份寫法要和月日一致；斜線寫法的年份至少三位數（115/7/5）
    const month = +m, dd = +day;
    const at = y => { const t = new Date(Date.UTC(y, month - 1, dd)); return t.getUTCMonth() === month - 1 && t.getUTCDate() === dd ? t : null; }; // 不存在的日期回傳 null
    let best = null;
    if (yr) best = at(+yr < 1000 ? +yr + 1911 : +yr);                    // 三位數以下是民國年
    else if (ref) for (const y of [+ref[1] - 1, +ref[1], +ref[1] + 1]) { const t = at(y); if (t && (!best || Math.abs(t - refTime) < Math.abs(best - refTime))) best = t; }
    if (!best) return all;
    const right = WEEK[best.getUTCDay()];
    if (right === wd || (right === '日' && wd === '天')) return all;
    const head = `${yr ? yr + ysep : ''}${m}${sep}${day}${suffix || ''}`;
    fixes.push({ date: head.replace(/\s+/g, ''), from: wd, to: right, inferred: !yr });
    return `${head}${open}${right}${close}`;
  });
  return { text: out, fixes };
}

// 換行時不該被拆開的詞組（排版用，不改任何文字）。回傳 [{ text, keep }]，全部接起來等於原文。
// keep 的片段在畫面上會整組一起換行：放不下就整組移到下一行，而不是從中間斷開。
//   - 括號與引號：（台北風雲社）、「扶輪頌」——內容 16 個字以內才綁，太長的照常換行
//   - 職稱加姓名：P Charlie 林俊毅、AG Benson.、DS ID.
//   - 數字加單位：115 年 07 月 5 日、62 人、85%、第 205 次例會、17:30–21:00、2026–27 年度
//   - 斜線分隔的項目：「／ S Michelle 林相儀」，斜線跟著後面那一項
//   - 緊接在後的標點併入前一組，避免標點單獨掉到下一行開頭
const CJK = '\\u4e00-\\u9fff';
const U_BRACKET = `[（(「『《【〈][^（()）「」『』《》【】〈〉\\n]{1,16}[）)」』》】〉]`;
const SP = '[^\\S\\n]+'; // 各種空白（半形、全形、不換行空白；AI 整理或從 LINE 貼上的文字常混著用）
const U_NAME = `[A-Z]{1,4}\\.?${SP}[A-Z][A-Za-z.'’-]*(?:${SP}[A-Z][A-Za-z.'’-]*)?(?:${SP}[${CJK}]{2,4}(?![${CJK}]))?`;
const U_TIME = `\\d{1,2}:\\d{2}(?:\\s?[-–~～]\\s?\\d{1,2}:\\d{2})?`;
const U_ORD = `第\\s?\\d+\\s?(?:次例會|分區|年度|次|屆|期|頁|名|組|任|週|季)`;
const U_YEARS = `\\d{2,4}\\s?[-–]\\s?\\d{2,4}\\s?年度`;
const U_NUM = `\\d[\\d,.]*\\s?(?:[年月日號時點人元次屆歲位張本桌席％%]|分鐘)(?:\\s?\\d+\\s?[年月日號時分])*`;
const U_TAIL = `[，。、；：！？,;:!?]*`;
const RE_UNIT = new RegExp(`(?:[\\/／]\\s*)?(?:${U_BRACKET}|${U_NAME}|${U_TIME}|${U_ORD}|${U_YEARS}|${U_NUM})${U_TAIL}`, 'g');
// 標題用：除了 wrapUnits 的詞組，「短標題＋結尾的括號」這種標題把前半也綁成一組，
// 例如「糾察時間（上週紅箱報告）」放不下時斷成「糾察時間／（上週紅箱報告）」，不會變成「糾察時／間（上週紅箱報告）」。
export function titleUnits(text) {
  const u = wrapUnits(text);
  if (u.length === 2 && !u[0].keep && u[1].keep && /^[（(「『《【〈]/.test(u[1].text) && [...u[0].text.trim()].length <= 10) u[0].keep = true;
  return u;
}
export function wrapUnits(text) {
  const src = String(text ?? ''), out = [];
  let last = 0;
  const push = (t, keep) => { if (t) out.push({ text: t, keep }); };
  for (const m of src.matchAll(RE_UNIT)) {
    if ([...m[0]].length > 24) continue;                 // 整組太長：不綁
    push(src.slice(last, m.index), false);
    push(m[0], true);
    last = m.index + m[0].length;
  }
  push(src.slice(last), false);
  return out;
}
