#!/usr/bin/env node
// 會議記錄 Phase 0：把手機測試頁上傳的錄音片段與日誌抓回來檢查
//
// 用法：
//   node scripts/minutes-test-report.js              列出所有場次
//   node scripts/minutes-test-report.js <場次代號>    下載該場次、把片段接起來、對照日誌出報告
//   node scripts/minutes-test-report.js <場次> --purge  檢查完後把雲端上的這一場刪掉
//
// 需要：專案根目錄的 .minutes-test.local（測試代碼，不進 git）、ffmpeg／ffprobe。
// 下載的檔案放在 minutes-test-results/（不進 git）。

const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const cfg = {};
for (const line of fs.readFileSync(path.join(ROOT, '.minutes-test.local'), 'utf8').split('\n')) {
  const m = line.match(/^([A-Z_]+)=(.*)$/);
  if (m) cfg[m[1]] = m[2];
}
const FN = cfg.MINUTES_TEST_FN;
const ADMIN = cfg.MINUTES_TEST_ADMIN;

async function api(params) {
  const r = await fetch(FN + '?' + new URLSearchParams({ ...params, admin: ADMIN }));
  const j = await r.json();
  if (!j.ok) throw new Error('雲端回應失敗：' + (j.code || r.status));
  return j;
}
const pad2 = (n) => String(n).padStart(2, '0');
const clock = (ms) => { const d = new Date(ms); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`; };
const hms = (sec) => { const s = Math.max(0, Math.round(sec)); return `${pad2(Math.floor(s / 3600))}:${pad2(Math.floor(s / 60) % 60)}:${pad2(s % 60)}`; };

function probe(file) {
  try {
    const out = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' });
    return Number(out.trim()) || 0;
  } catch { return 0; }
}
// 用解碼的方式量長度與音量：有些瀏覽器分段錄出來的檔頭沒有寫長度，ffprobe 會讀到 0
function decodeInfo(file) {
  // ffmpeg 把資訊寫在 stderr
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' });
  return String(r.stderr || '') + String(r.stdout || '');
}
function parseDecode(text) {
  const t = [...text.matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)].pop();
  const mean = text.match(/mean_volume:\s*(-?[\d.]+|-inf) dB/);
  const max = text.match(/max_volume:\s*(-?[\d.]+|-inf) dB/);
  return {
    sec: t ? Number(t[1]) * 3600 + Number(t[2]) * 60 + Number(t[3]) : 0,
    mean: mean ? mean[1] : '?', max: max ? max[1] : '?',
  };
}

async function main() {
  const session = process.argv[2];
  const purge = process.argv.includes('--purge');
  if (!session) {
    const { sessions } = await api({ a: 'list' });
    console.log(sessions.length ? '雲端上的場次：\n  ' + sessions.join('\n  ') : '雲端上目前沒有任何場次。');
    return;
  }

  const { files } = await api({ a: 'list', s: session });
  if (!files.length) { console.log('這個場次沒有檔案：' + session); return; }
  const dir = path.join(ROOT, 'minutes-test-results', session);
  fs.mkdirSync(dir, { recursive: true });

  // 下載（已經下載過、大小相同的跳過）
  let bytes = 0;
  for (const f of files) {
    const dest = path.join(dir, f.name);
    bytes += f.size;
    if (fs.existsSync(dest) && fs.statSync(dest).size === f.size) continue;
    const { url } = await api({ a: 'sign', path: `${session}/${f.name}` });
    const r = await fetch(url);
    if (!r.ok) throw new Error('下載失敗：' + f.name);
    fs.writeFileSync(dest, Buffer.from(await r.arrayBuffer()));
  }

  const log = fs.existsSync(path.join(dir, 'log.json')) ? JSON.parse(fs.readFileSync(path.join(dir, 'log.json'), 'utf8')) : null;

  // 依「第幾段」分組，把片段照順序接起來
  const parts = {};
  for (const f of files) {
    const m = f.name.match(/^p(\d{3})-(\d{5})\.(\w+)$/);
    if (!m) continue;
    (parts[m[1]] = parts[m[1]] || []).push({ seq: Number(m[2]), name: f.name, ext: m[3], size: f.size });
  }

  console.log('══════════════════════════════════════════');
  console.log('場次：' + session);
  if (log) {
    const m = log.meta || {};
    console.log(`手機：${m.os || '?'} ${m.osVer || ''}　開啟方式：${m.browser || '?'}　測試：${m.type || '?'}　備註：${m.note || '-'}`);
    console.log(`收音模式：${m.mode || '?'}　格式：${m.mime || '預設'}　螢幕常亮支援：${m.wakeLock ? '有' : '無'}`);
    console.log(`開始 ${clock(log.startedAt)}　結束 ${log.endedAt ? clock(log.endedAt) : '（沒有正常結束）'}　狀態：${log.state}`);
    console.log(`手機自己算的錄音時間：${hms((log.activeMs || 0) / 1000)}　片段 ${log.made} 個（手機說已上傳 ${log.uploaded}）　中斷 ${log.breaks} 次`);
  } else {
    console.log('（沒有日誌檔）');
  }
  console.log(`雲端實際收到：${files.length - (log ? 1 : 0)} 個片段，共 ${(bytes / 1024 / 1024).toFixed(2)} MB`);
  console.log('──────────────────────────────────────────');

  let totalSec = 0;
  for (const p of Object.keys(parts).sort()) {
    const list = parts[p].sort((a, b) => a.seq - b.seq);
    const missing = [];
    for (let i = 0; i <= list[list.length - 1].seq; i++) if (!list.find((c) => c.seq === i)) missing.push(i);
    // 重開麥克風但電話還沒掛斷時，會留下只有檔頭、沒有聲音的空段，不用解碼
    if (list.reduce((n, c) => n + c.size, 0) < 2048) { console.log(`第 ${Number(p) + 1} 段：空的（麥克風當時還被佔用）`); continue; }
    const joined = path.join(dir, `joined-p${p}.${list[0].ext}`);
    fs.writeFileSync(joined, Buffer.concat(list.map((c) => fs.readFileSync(path.join(dir, c.name)))));
    const info = parseDecode(decodeInfo(joined));
    const sec = info.sec || probe(joined);
    totalSec += sec;
    console.log(`第 ${Number(p) + 1} 段：${list.length} 個片段 → 接起來可播放 ${hms(sec)}` +
      `　平均音量 ${info.mean} dB、最大 ${info.max} dB` +
      (missing.length ? `　⚠️ 缺片段：${missing.join(', ')}` : '　片段連號無缺'));
  }
  console.log(`接起來的錄音總長度：${hms(totalSec)}`);
  if (log && log.startedAt) {
    const wall = ((log.endedAt || log.savedAt) - log.startedAt) / 1000;
    console.log(`從開始到結束經過：${hms(wall)}　→ 沒錄到的時間約 ${hms(Math.max(0, wall - totalSec))}`);
  }

  if (log) {
    console.log('──────────────────────────────────────────');
    console.log('日誌（＊＝出狀況、＋＝恢復、▶＝使用者按的記號）：');
    for (const e of log.events) {
      const tag = e.k === 'warn' ? '＊' : e.k === 'good' ? '＋' : e.k === 'mark' ? '▶' : '　';
      console.log(`  ${clock(e.t)} ${tag} ${e.m}`);
    }
  }
  console.log('══════════════════════════════════════════');
  console.log('檔案在：' + dir);

  if (purge) {
    const r = await api({ a: 'purge', s: session });
    console.log(`已刪除雲端上這一場的 ${r.removed} 個檔案。`);
  }
}
main().catch((e) => { console.error('❌ ' + e.message); process.exit(1); });
