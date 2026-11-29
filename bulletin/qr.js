// 匯出自社刊專案（rotary-agent），請勿直接修改；要改請改社刊專案後重新執行 scripts/export-to-registration.mjs
// QR Code 產生器（無外部依賴）。自己畫，不把連結送到任何外部網站。
// 支援：位元組模式、容錯等級 M、版本 1～9（最多約 180 個英數字元，足夠放一條網址）。
// qrMatrix(text) 回傳方陣（true＝黑），不含四周的留白；畫的時候四周要留至少 4 格白邊才掃得到。

// ---- GF(256) 與 Reed–Solomon（產生容錯碼）----
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
{ let x = 1; for (let i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; } for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]; }
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
function rsGenerator(n) { // ∏(x − α^i)，係數由高次到低次
  let g = [1];
  for (let i = 0; i < n; i++) { const next = new Array(g.length + 1).fill(0); g.forEach((c, j) => { next[j] ^= c; next[j + 1] ^= mul(c, EXP[i]); }); g = next; }
  return g;
}
function rsRemainder(data, n) {
  const g = rsGenerator(n), r = new Array(n).fill(0);
  for (const d of data) { const f = d ^ r.shift(); r.push(0); for (let i = 0; i < n; i++) r[i] ^= mul(g[i + 1], f); }
  return r;
}

// ---- 各版本（容錯 M）的區塊結構：ec＝每區塊容錯碼數；blocks＝[區塊數, 每區塊資料碼數] ----
const VERSIONS = [null,
  { ec: 10, blocks: [[1, 16]] }, { ec: 16, blocks: [[1, 28]] }, { ec: 26, blocks: [[1, 44]] }, { ec: 18, blocks: [[2, 32]] }, { ec: 24, blocks: [[2, 43]] },
  { ec: 16, blocks: [[4, 27]] }, { ec: 18, blocks: [[4, 31]] }, { ec: 22, blocks: [[2, 38], [2, 39]] }, { ec: 22, blocks: [[3, 36], [2, 37]] }];
const ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46]];
const capacity = v => VERSIONS[v].blocks.reduce((n, [count, size]) => n + count * size, 0);

function codewords(bytes, v) {
  const cap = capacity(v), bits = [];
  const push = (value, len) => { for (let i = len - 1; i >= 0; i--) bits.push((value >> i) & 1); };
  push(0b0100, 4); push(bytes.length, 8); bytes.forEach(b => push(b, 8));
  push(0, Math.min(4, cap * 8 - bits.length));           // 結束符
  while (bits.length % 8) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let pad = 0xec; data.length < cap; pad ^= 0xec ^ 0x11) data.push(pad); // 補滿：0xEC、0x11 交替
  // 分區塊、各自算容錯碼，再交錯排列
  const blocks = [], ecs = [];
  let at = 0;
  for (const [count, size] of VERSIONS[v].blocks) for (let i = 0; i < count; i++) { const b = data.slice(at, at + size); at += size; blocks.push(b); ecs.push(rsRemainder(b, VERSIONS[v].ec)); }
  const out = [];
  for (let i = 0; i < Math.max(...blocks.map(b => b.length)); i++) for (const b of blocks) if (i < b.length) out.push(b[i]);
  for (let i = 0; i < VERSIONS[v].ec; i++) for (const e of ecs) out.push(e[i]);
  return out;
}

const MASKS = [(r, c) => (r + c) % 2 === 0, (r) => r % 2 === 0, (r, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0, (r, c) => (r * c) % 2 + (r * c) % 3 === 0,
  (r, c) => ((r * c) % 2 + (r * c) % 3) % 2 === 0, (r, c) => ((r + c) % 2 + (r * c) % 3) % 2 === 0];

function bch(value, generator, bits) { // 回傳餘數（bits＝餘數位數）
  let r = value << bits;
  const top = generator.toString(2).length;
  for (let i = r.toString(2).length - top; i >= 0; i--) if ((r >> (i + top - 1)) & 1) r ^= generator << i;
  return r;
}

function build(code, v, mask) {
  const n = 17 + 4 * v;
  const m = Array.from({ length: n }, () => new Array(n).fill(false));
  const fn = Array.from({ length: n }, () => new Array(n).fill(false)); // 功能圖形（不放資料、不套遮罩）
  const set = (r, c, dark) => { if (r >= 0 && r < n && c >= 0 && c < n) { m[r][c] = dark; fn[r][c] = true; } };
  // 三個定位圖形（含一圈白色分隔）
  for (const [r0, c0] of [[0, 0], [0, n - 7], [n - 7, 0]]) {
    for (let r = -1; r <= 7; r++) for (let c = -1; c <= 7; c++) {
      const d = Math.max(Math.abs(r - 3), Math.abs(c - 3));
      set(r0 + r, c0 + c, d !== 2 && d !== 4);
    }
  }
  // 時序圖形
  for (let i = 8; i < n - 8; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  // 校正圖形（與定位圖形重疊的三個角落不畫）
  const pos = ALIGN[v], last = pos.length - 1;
  pos.forEach((r0, i) => pos.forEach((c0, j) => {
    if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
    for (let r = -2; r <= 2; r++) for (let c = -2; c <= 2; c++) set(r0 + r, c0 + c, Math.max(Math.abs(r), Math.abs(c)) !== 1);
  }));
  // 格式資訊的位置先保留（之後才填）
  for (let i = 0; i <= 8; i++) { if (!fn[8][i]) set(8, i, false); if (!fn[i][8]) set(i, 8, false); }
  for (let i = 0; i < 8; i++) { set(8, n - 1 - i, false); set(n - 1 - i, 8, false); }
  set(n - 8, 8, true); // 固定的黑點
  // 版本資訊（版本 7 以上）
  if (v >= 7) {
    const info = (v << 12) | bch(v, 0x1f25, 12);
    for (let i = 0; i < 18; i++) { const bit = ((info >> i) & 1) === 1, a = Math.floor(i / 3), b = i % 3; set(n - 11 + b, a, bit); set(a, n - 11 + b, bit); }
  }
  // 資料：從右下角開始，兩欄一組蛇行向上／向下
  const bits = [];
  for (const cw of code) for (let i = 7; i >= 0; i--) bits.push((cw >> i) & 1);
  let k = 0, up = true;
  for (let col = n - 1; col > 0; col -= 2) {
    if (col === 6) col--; // 跳過時序圖形那一欄
    for (let i = 0; i < n; i++) {
      const r = up ? n - 1 - i : i;
      for (const c of [col, col - 1]) {
        if (fn[r][c]) continue;
        const bit = k < bits.length ? bits[k] === 1 : false; k++;
        m[r][c] = bit !== MASKS[mask](r, c);
      }
    }
    up = !up;
  }
  // 格式資訊：容錯等級 M（00）＋遮罩編號
  const fmt = (((0b00 << 3) | mask) << 10 | bch((0b00 << 3) | mask, 0x537, 10)) ^ 0x5412;
  const f = i => ((fmt >> i) & 1) === 1;
  for (let i = 0; i <= 5; i++) m[i][8] = f(i);
  m[7][8] = f(6); m[8][8] = f(7); m[8][7] = f(8);
  for (let i = 9; i < 15; i++) m[8][14 - i] = f(i);
  for (let i = 0; i < 8; i++) m[8][n - 1 - i] = f(i);
  for (let i = 8; i < 15; i++) m[n - 15 + i][8] = f(i);
  return m;
}

// 遮罩評分（分數越低越好掃）：長條同色、2×2 色塊、類似定位圖形的花紋、黑白比例
function penalty(m) {
  const n = m.length;
  let p = 0, dark = 0;
  const line = get => {
    for (let a = 0; a < n; a++) {
      let run = 1;
      for (let b = 1; b < n; b++) { if (get(a, b) === get(a, b - 1)) { run++; if (run === 5) p += 3; else if (run > 5) p++; } else run = 1; }
      for (let b = 0; b + 10 < n; b++) {
        const s = Array.from({ length: 11 }, (_, i) => (get(a, b + i) ? '1' : '0')).join('');
        if (s === '10111010000' || s === '00001011101') p += 40;
      }
    }
  };
  line((a, b) => m[a][b]); line((a, b) => m[b][a]);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    if (m[r][c]) dark++;
    if (r + 1 < n && c + 1 < n && m[r][c] === m[r][c + 1] && m[r][c] === m[r + 1][c] && m[r][c] === m[r + 1][c + 1]) p += 3;
  }
  return p + Math.floor(Math.abs(dark * 20 - n * n * 10) / (n * n)) * 10;
}

export function qrMatrix(text) {
  const bytes = [...new TextEncoder().encode(String(text))];
  let v = 1;
  while (v <= 9 && bytes.length > capacity(v) - 2) v++;
  if (v > 9) throw new Error('內容太長，無法產生 QR Code');
  const code = codewords(bytes, v);
  let best = null, score = Infinity;
  for (let mask = 0; mask < 8; mask++) { const m = build(code, v, mask), s = penalty(m); if (s < score) { score = s; best = m; } }
  return best;
}

// 轉成 SVG 路徑（含四周 4 格白邊）。回傳 { size, path }：viewBox 用 0 0 size size
export function qrPath(text) {
  const m = qrMatrix(text), q = 4;
  let path = '';
  m.forEach((row, r) => row.forEach((dark, c) => { if (dark) path += `M${c + q} ${r + q}h1v1h-1z`; }));
  return { size: m.length + q * 2, path };
}
