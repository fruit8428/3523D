// 社慶、分區聯合例會（LINE 手機行事曆）：分頁、標籤、篩選、總監回覆、尚未開放、餐費、別分區。不需 8000 埠。SHOT=資料夾 存截圖。
const puppeteer = require('puppeteer'), fs = require('fs');
const src = fs.readFileSync(__dirname + '/calendar.js', 'utf8');
const page = () => `<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><script src="https://cdn.tailwindcss.com"></script><body class="bg-slate-100 px-4 py-4">
<h1 id=hdTitle></h1><div id=idCard></div><div id=toast></div><main><div id=viewCalendar class=hidden></div></main><style>.hidden{display:none!important}</style><script>
const $=id=>document.getElementById(id);const E=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function show(id){$(id).classList.remove('hidden')} function toast(m){window.__toast=m} function errText(c){return c} function showMessage(){} function showBind(){} let busy=false;window.confirm=()=>true;const FN_URL='x';
const binding={name:'王',club:'乙扶輪社',key:'王|'}; const G={club:'乙扶輪社',key:'總|DG',name:'總',nickname:'DG'};
const day=new Date(Date.now()+8*3600e3).toISOString().slice(0,10); const ev=(o)=>Object.assign({start:day+'T18:00:00+08:00',end:day+'T21:00:00+08:00',allDay:false,typeId:null,location:'飯店',address:'',dressCode:'',contactPerson:'',contactPhone:'',notes:'',status:'confirmed',canEdit:false,joined:null,rsvpEnabled:true,kind:''},o);
let role={district:false,clubs:[],governor:false}, side=false, st={}; window.__calls=[];
const store=()=>[ev({id:'d',layer:'district',view:'district',club:'',title:'地區大會'}),ev({id:'j',layer:'club',view:side?'district':'club',club:'甲扶輪社',kind:'joint',title:'第一分區聯合例會（甲主辦）',registrationKey:'a::j'}),ev({id:'a',layer:'club',view:side?'district':'club',club:'甲扶輪社',kind:'anniv',title:'甲社社慶',registrationKey:'a::a'}),ev({id:'m',layer:'club',view:'club',club:'乙扶輪社',title:'乙社例會'})].map(e=>e.kind&&side?Object.assign(e,{govReply:window.__rep&&window.__rep[e.id]||''}):e);
async function api(a,x){__calls.push([a,x]); if(a==='cal_init')return{ok:true,roles:role,types:[]}; if(a==='cal_list')return{ok:true,events:store()};
 if(a==='cal_gov_reply'){(window.__rep=window.__rep||{})[x.id]=x.reply;return{ok:true,govReply:x.reply}}
 if(a==='cal_rsvp_status')return{ok:true,linked:true,title:'t',open:true,mine:null,people:[],myGuests:[],family:[],gov:null,self:Object.assign({allowed:true,sports:false,perHead:true,fees:{meal:1500},locked:false,closed:false,parts:{}},st)};return{ok:true}}
</script><script>${src.replace(/<\/script>/g, '<\\/script>')}</script>`;
(async () => {
  const b = await puppeteer.launch({ headless: 'new' }); const p = await b.newPage(); await p.setViewport({ width: 390, height: 844 });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  const ok = (n, c) => { console.log((c ? '✅ ' : '❌ ') + n); if (!c) process.exitCode = 1; };
  const shot = async n => { if (process.env.SHOT) await p.screenshot({ path: `${process.env.SHOT}/${n}.png` }); };
  const start = async (setup) => { await p.goto('about:blank'); await p.setContent(page(), { waitUntil: 'networkidle0' }); await p.evaluate(setup); await p.evaluate(() => calendarStart()); };
  const body = () => p.$eval('#calBody', e => e.innerText), sub = () => p.$eval('#calSub', e => e.innerText);
  const open = async id => { await p.evaluate(i => calOpenDetail(i), id); await new Promise(r => setTimeout(r, 200)); };
  // ---------- 一般社友 ----------
  await start(() => {});
  await p.evaluate(() => calSetLayer('district')); ok('社友的「地區」沒有任何社的活動', !(await body()).includes('聯合例會') && (await body()).includes('地區大會') && !(await p.$('#calHostedBar input')));
  await p.evaluate(() => calSetLayer('club')); let t = await body();
  ok('社友的「社內」有同分區的社慶與聯合例會，標明主辦社', t.includes('聯合例會・甲扶輪社主辦') && t.includes('社慶・甲扶輪社主辦') && t.includes('乙社例會'));
  await shot('5-社友社內');
  await open('j'); t = await sub();
  ok('可以報名、顯示餐費，沒有總監回覆鈕', t.includes('我要報名') && t.includes('1,500') && !(await p.$('#calGovReply'))); await shot('6-社友報名');
  await p.evaluate(() => { st = { notOpen: true }; }); await open('j'); t = await sub();
  ok('尚未開放：說明原因、沒有報名鈕、先看得到餐費', t.includes('尚未開放報名') && !t.includes('我要報名') && t.includes('1,500'));
  await p.evaluate(() => { st = { fees: { meal: 0 } }; }); await open('j'); ok('餐費 0 元顯示免費', (await sub()).includes('免費'));
  // ---------- 總監 ----------
  await start(() => { side = true; role = { district: false, clubs: [], governor: true }; });
  await p.evaluate(() => calSetLayer('district')); t = await body();
  ok('總監的「地區」看得到各社活動，標示待回覆', t.includes('聯合例會・甲扶輪社主辦') && t.includes('待回覆') && t.includes('地區大會')); await shot('7-總監地區');
  await p.click('#calHostedBar input'); ok('可以只看各社活動', !(await body()).includes('地區大會') && (await body()).includes('社慶'));
  await p.evaluate(() => calSetLayer('club')); ok('「社內」不重複出現', !(await body()).includes('聯合例會'));
  await open('j'); ok('總監詳細頁：參加／不參加，沒有報名鈕', (await sub()).includes('是否參加') && !(await sub()).includes('我要報名')); await shot('8-總監回覆');
  await p.evaluate(() => calSendGovReply('yes')); ok('點參加後立刻更新', (await sub()).includes('目前：參加'));
  await p.evaluate(() => { calBack(); calSetLayer('private'); }); ok('參加後出現在「私人」', (await body()).includes('聯合例會'));
  // ---------- 總監秘書 ----------
  await start(() => { side = true; st = { allowed: false, reason: 'division' }; role = { district: false, clubs: [], governor: false, secretary: true, govs: [G] }; });
  await open('j'); t = await sub(); ok('總監秘書（別的分區）：可代總監回覆，不能替自己報名', t.includes('是否參加') && !t.includes('我要報名') && !t.includes('洽貴社執秘'));
  await p.evaluate(() => { st = {}; }); await open('j'); ok('總監秘書（同分區）：自己也可以報名', (await sub()).includes('我要報名'));
  ok('沒有程式錯誤', errs.length === 0); if (errs.length) console.log(errs);
  await b.close();
})();
