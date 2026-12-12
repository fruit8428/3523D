#!/usr/bin/env node
// 會議記錄 Phase 0：讀「LINE 跳 Safari」實測紀錄（minutes-test/jump.html 回報的）。
//   node scripts/minutes-jump-report.js            列出每次實測、每個方法跳之前／之後是哪個瀏覽器
//   node scripts/minutes-jump-report.js --purge    看完後把雲端上的實測紀錄與沒用掉的入場券刪掉
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const cfg = {};
for (const line of fs.readFileSync(path.join(ROOT, '.minutes-test.local'), 'utf8').split('\n')) {
  const m = line.match(/^([A-Z_]+)=(.*)$/);
  if (m) cfg[m[1]] = m[2];
}
const FN = cfg.MINUTES_TEST_FN, ADMIN = cfg.MINUTES_TEST_ADMIN;
const NAMES = { S: '出發頁', A: '方法 1 點連結', B: '方法 2 另開視窗', C: '方法 3 程式換頁', D: '方法 4 全自動', X: '未知' };

async function api(params) {
  const r = await fetch(FN + '?' + new URLSearchParams({ ...params, admin: ADMIN }));
  const j = await r.json();
  if (!j.ok) throw new Error(j.code || 'FAILED');
  return j;
}
(async () => {
  const { files } = await api({ a: 'list', s: '_jump' });
  if (!files.length) console.log('雲端上還沒有任何跳轉實測紀錄。');
  const rows = [];
  for (const f of files) {
    const { url } = await api({ a: 'sign', path: '_jump/' + f.name });
    const row = await (await fetch(url)).json();
    if (row && row.at && row.method) rows.push(row); // 格式不對的紀錄略過
  }
  rows.sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const tw = (iso) => new Date(new Date(iso).getTime() + 8 * 3600000).toISOString().slice(5, 19).replace('T', ' ');
  let run = '';
  for (const r of rows) {
    if (r.run !== run) { run = r.run; console.log('\n══ 實測 ' + run + ' ══'); }
    let extra = '';
    if (r.name) extra += '　身分：' + r.name;
    if (r.ticket) extra += '　入場券：' + (r.ticket.first && r.ticket.first.ok ? '帶到「' + r.ticket.first.name + '」(' + r.ticket.first.ageSec + ' 秒)' : '沒帶到 ' + JSON.stringify(r.ticket.first || r.ticket.error)) +
      '；重複使用' + (r.ticket.second && !r.ticket.second.ok ? '被拒絕' : '未被拒絕！');
    if (r.mic) extra += '　麥克風：' + r.mic + (r.peak != null ? '（峰值 ' + r.peak + '）' : '') + (r.error ? ' ' + r.error : '');
    console.log(`${tw(r.at)}  ${(NAMES[r.method] || r.method).padEnd(10, '　')} ${String(r.stage).padEnd(6)} ${r.browser}${extra}`);
    if (r.stage === 'open' || r.stage === 'arrive') console.log('                 UA: ' + r.ua);
  }
  if (process.argv.includes('--purge')) {
    for (const s of ['_jump', '_tickets']) { const r = await api({ a: 'purge', s }); console.log('已刪除 ' + s + '：' + r.removed + ' 個檔案'); }
  }
})().catch((e) => { console.error('失敗：' + e.message); process.exit(1); });
