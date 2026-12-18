// 聊天室「幫我報名○○」：判斷句子、比對活動、卡片內容、按「確認報名」。假資料庫、假的行事曆動作、假的 LINE 回覆。
// 執行：deno run --no-check --node-modules-dir=none -A supabase/tests/chat_register.ts
import { matchScore, parseRegisterText, registerPostback, registerReply } from "../functions/line-checkin/chat-register.ts";
import { handleWebhook } from "../functions/line-checkin/lib.ts";
const ok = (name: string, cond: boolean, x?: any) => { console.log((cond ? "✅ " : "❌ ") + name + (cond || x === undefined ? "" : " " + JSON.stringify(x).slice(0, 400))); if (!cond) Deno.exitCode = 1; };
function fake(tables: Record<string, any[]>) {
  return { from(t: string) {
    tables[t] ||= []; const f: any[] = []; let one = "";
    const b: any = {
      select() { return b; }, in(k: string, vs: any[]) { f.push((r: any) => vs.includes(r[k])); return b; }, eq(k: string, v: any) { f.push((r: any) => r[k] === v); return b; }, neq(k: string, v: any) { f.push((r: any) => r[k] !== v); return b; },
      gte(k: string, v: any) { f.push((r: any) => r[k] >= v); return b; }, lte(k: string, v: any) { f.push((r: any) => r[k] <= v); return b; },
      order() { return b; }, limit() { return b; }, maybeSingle() { one = "maybe"; return b; },
      then(res: any) { const d = tables[t].filter((r: any) => f.every((x) => x(r))); res({ data: one ? d[0] || null : d, error: null }); },
    }; return b; } };
}
const P = (t: string) => parseRegisterText(t);
ok("句子：幫我報名松山社的社慶 → 關鍵字「松山社社慶」", P("幫我報名松山社的社慶")?.query === "松山社社慶", P("幫我報名松山社的社慶"));
ok("句子：客套話、全形、扶輪社、問號都容忍", P("請幫我報名　松山扶輪社社慶，謝謝！")?.query === "松山社社慶" && P("可以幫我報名高爾夫嗎？")?.query === "高爾夫" && P("我要報名第一分區聯合例會")?.query === "第一分區聯合例會", [P("請幫我報名　松山扶輪社社慶，謝謝！"), P("可以幫我報名高爾夫嗎？")]);
ok("句子：只說「報名」→ 關鍵字是空的（列出近期活動）", P("報名")?.query === "" && P("我要報名")?.query === "");
ok("句子：提到要帶人會標記，關鍵字不含那幾個字", P("幫我和太太報名松山社社慶")?.companion === true && P("幫我和太太報名松山社社慶")?.query === "松山社社慶" && P("幫我報名松山社社慶")?.companion === false, P("幫我和太太報名松山社社慶"));
ok("不是報名：沒有「報名」、取消、詢問、太長", P("松山社社慶在哪裡") === null && P("幫我取消報名松山社慶") === null && P("怎麼報名") === null && P("報名截止是哪天") === null && P("社慶報名費用多少") === null && P("報名" + "很長".repeat(30)) === null && P("") === null);
ok("比對：整段包含＝1；松山社慶 對 松山社社慶 也算；別社不算", matchScore("松山社社慶", "松山社社慶（2026-27）") === 1 && matchScore("松山社慶", "松山社社慶（2026-27）") === 1 && matchScore("松山社社慶", "松山社慶") >= 0.7 && matchScore("松山社社慶", "民生社社慶（2026-27）") < 0.7 && matchScore("松山社社慶", "第一分區聯合例會（松山主辦 2026-27）") < 0.7);
ok("比對：高爾夫 對 地區高爾夫球聯誼賽；空字串＝0", matchScore("高爾夫", "地區高爾夫球聯誼賽") === 1 && matchScore("", "任何活動") === 0);

const NOW = Date.parse("2026-12-18T10:00:00+08:00");
const ev = (o: any) => ({ status: "confirmed", all_day: false, location: "", address: "", club_name: "", owner_key: "", event_kind: "", registration_key: "", rsvp_enabled: false, ...o });
const T: Record<string, any[]> = {
  app_storage: [{ key: "rotary_3523_spa_data_v3", divs: [{ id: 1, name: "第一分區", clubs: [{ name: "松山社" }, { name: "民生社" }] }, { id: 2, name: "第二分區", clubs: [{ name: "陽明社" }] }] }],
  calendar_roles: [],
  calendar_events: [
    ev({ id: "a1", layer: "club", club_name: "松山社", event_kind: "anniv", title: "松山社社慶（2026-27）", registration_key: "anv::松山社社慶（2026-27）", start_at: "2026-12-31T10:00:00.000Z", end_at: "2026-12-31T13:00:00.000Z", location: "國賓" }),
    ev({ id: "a2", layer: "club", club_name: "民生社", event_kind: "anniv", title: "民生社社慶（2026-27）", registration_key: "anv::民生社社慶（2026-27）", start_at: "2027-01-10T10:00:00.000Z", end_at: "2027-01-10T13:00:00.000Z" }),
    ev({ id: "a3", layer: "club", club_name: "陽明社", event_kind: "anniv", title: "陽明社社慶（2026-27）", registration_key: "anv::陽明社社慶（2026-27）", start_at: "2027-01-12T10:00:00.000Z", end_at: "2027-01-12T13:00:00.000Z" }),
    ev({ id: "g1", layer: "district", title: "地區高爾夫球聯誼賽", registration_key: "sports::高爾夫", start_at: "2027-02-01T00:00:00.000Z", end_at: "2027-02-01T08:00:00.000Z" }),
    ev({ id: "m1", layer: "club", club_name: "民生社", title: "民生社例會", rsvp_enabled: true, start_at: "2026-12-22T10:00:00.000Z", end_at: "2026-12-22T12:00:00.000Z" }),
    ev({ id: "n1", layer: "district", title: "不用報名的公告", start_at: "2026-12-25T10:00:00.000Z", end_at: "2026-12-25T12:00:00.000Z" }),
    ev({ id: "p1", layer: "private", club_name: "民生社", owner_key: "王|A", title: "私人報名提醒", rsvp_enabled: true, start_at: "2026-12-26T10:00:00.000Z", end_at: "2026-12-26T12:00:00.000Z" }),
    ev({ id: "o1", layer: "district", title: "已經結束的活動", registration_key: "x::y", start_at: "2026-12-01T10:00:00.000Z", end_at: "2026-12-01T12:00:00.000Z" }),
  ],
};
const db = fake(T), me = { club: "民生社", key: "王|A", name: "王大明", nickname: "A" };
const J = (m: any) => JSON.stringify(m);
// 假的行事曆動作：st＝各活動的報名狀況；set 會記錄呼叫
const calls: any[] = [];
const ST: Record<string, any> = {
  a1: { linked: true, mine: null, myGuests: [], self: { allowed: true, sports: false, fees: { meal: 1500 }, deadline: "2026-12-29T10:00:00.000Z" } },
  a2: { linked: true, mine: "registered", myGuests: [], self: { allowed: true, fees: { meal: 1000 } } },
  g1: { linked: true, mine: null, myGuests: ["王太太|"], self: { allowed: true, sports: true, fees: { compete: 1200, mealOnly: 1000 } } },
  m1: { linked: true, mine: null, myGuests: [] },
};
const call = async (action: string, body: any) => {
  calls.push({ action, body });
  if (action === "cal_rsvp_status") { if (!ST[body.id]) { const e: any = new Error("x"); e.code = "CAL_NOT_FOUND"; throw e; } return { ok: true, ...ST[body.id] }; }
  if (ST[body.id].fail) { const e: any = new Error("x"); e.code = ST[body.id].fail; throw e; }
  ST[body.id] = { ...ST[body.id], mine: "registered" };
  return { ok: true, ...ST[body.id] };
};
const R = (query: string, companion = false) => registerReply({ admin: db, me, query, companion, liffId: "LIFF-1", call, now: NOW });

const one = await R("松山社社慶");
const b1 = one[0].contents;
ok("說出活動名稱：只回那一張卡片，含名稱、日期、地點、餐費、截止", one.length === 1 && one[0].type === "flex" && b1.type === "bubble" && ["松山社社慶（2026-27）", "2026/12/31（四）", "國賓", "餐費每人 NT$ 1,500", "報名截止 12/29 18:00"].every((t) => J(b1).includes(t)), one);
const btn = b1.footer.contents;
ok("卡片按鈕：確認報名（postback，帶活動代號）＋看詳情（連到行事曆那場活動）", btn.length === 2 && btn[0].action.type === "postback" && btn[0].action.data === "reg:a1" && btn[0].action.label === "確認報名" && btn[1].action.uri === "https://liff.line.me/LIFF-1?p=calendar&ev=a1&d=2026-12-31", btn);
ok("卡片只是提議：到這裡還沒有任何報名動作", calls.every((c) => c.action === "cal_rsvp_status"));
const done = await R("民生社慶");
ok("已經報名的活動：顯示「您已報名」，沒有確認報名按鈕", J(done).includes("您已報名") && done[0].contents.footer.contents.length === 1 && done[0].contents.footer.contents[0].action.type === "uri", done);
const golf = await R("高爾夫");
ok("運動賽事：兩顆按鈕（報名參賽／報名只用餐）＋費用", golf[0].contents.footer.contents.slice(0, 2).map((x: any) => x.action.data).join() === "reg:g1:c,reg:g1:m" && J(golf).includes("參賽 NT$ 1,200／只用餐 NT$ 1,000"), golf);
const many = await R("社慶");
ok("關鍵字對到多個：先說明再列卡片；別分區（陽明社）的不列", many.length === 2 && many[0].text.includes("找到 2 個活動") && many[1].contents.type === "carousel" && many[1].contents.contents.length === 2 && !J(many).includes("陽明社"), many);
ST.a3 = { linked: true, mine: null, myGuests: [], self: { allowed: true, sports: false, fees: { meal: 1800 } } };
const cross = await R("陽明社社慶");
ok("別分區的社慶：說得出社名就找得到，回那一張卡片，有確認報名按鈕（2026-12-18 使用者決定）", cross.length === 1 && J(cross).includes("陽明社社慶（2026-27）") && J(cross).includes("餐費每人 NT$ 1,800") && cross[0].contents.footer.contents[0].action.data === "reg:a3", cross);
T.calendar_events.push(ev({ id: "j9", layer: "club", club_name: "陽明社", event_kind: "joint", title: "第二分區聯合例會（陽明主辦 2026-27）", registration_key: "anv::第二分區聯合例會（陽明主辦 2026-27）", start_at: "2027-01-20T10:00:00.000Z", end_at: "2027-01-20T13:00:00.000Z" }),
  ev({ id: "a8", layer: "club", club_name: "陽明社", event_kind: "anniv", status: "cancelled", title: "天母社社慶（2026-27）", registration_key: "anv::天母社社慶（2026-27）", start_at: "2027-01-22T10:00:00.000Z", end_at: "2027-01-22T13:00:00.000Z" }));
const none = await R("第二分區聯合例會");
ok("別分區的聯合例會、已取消的別社社慶：找不到，改列近期可報名的；不含私人、不用報名、已結束、別分區的", none[0].text.includes("找不到") && none[0].text.includes("請說出社名") && (await R("天母社社慶"))[0].text.includes("找不到") && ["松山社社慶", "民生社例會", "地區高爾夫球聯誼賽"].every((t) => J(none).includes(t)) && !["陽明", "私人報名提醒", "不用報名的公告", "已經結束的活動"].some((t) => J(none).includes(t)), none);
const all = await R("");
ok("只說「報名」：列出近期可報名的活動，依日期排序", all[0].text.includes("近期可以報名") && all[1].contents.contents.map((x: any) => x.footer.contents.at(-1).action.uri.split("ev=")[1].slice(0, 2)).join() === "m1,a1,a2,g1", all);
ok("提到要帶人：卡片提醒只幫本人報名", J(await R("松山社社慶", true)).includes("只幫您本人報名"));
for (const [k, st, text] of [["notOpen", { notOpen: true }, "尚未開放報名"], ["closed", { closed: true }, "報名已截止"], ["locked", { locked: true }, "已繳費"], ["pels", { allowed: false, reason: "pels" }, "洽貴社執秘"], ["gov", { allowed: false, reason: "governor" }, "總監請按"]] as any[]) {
  const keep = ST.a1; ST.a1 = { linked: true, mine: null, self: { allowed: true, ...st } };
  const r = await R("松山社社慶");
  ok(`不能報名時（${k}）：寫明原因，只有看詳情`, J(r).includes(text) && r[0].contents.footer.contents.length === 1, r);
  ST.a1 = keep;
}
ok("沒綁定：回綁定連結", (await registerReply({ admin: db, me: null, query: "x", liffId: "LIFF-1", call }))[0].text.includes("https://liff.line.me/LIFF-1"));
ok("行事曆上沒有可報名的活動：回文字與行事曆連結", (await registerReply({ admin: fake({ calendar_events: [], calendar_roles: [], app_storage: [] }), me, query: "", liffId: "LIFF-1", call, now: NOW }))[0].text.includes("沒有可以報名的活動"));

// 按「確認報名」
const PB = (data: string, who: any = me) => registerPostback({ admin: db, me: who, data, liffId: "LIFF-1", call });
calls.length = 0;
const p1 = await PB("reg:a1");
const set1 = calls.find((c) => c.action === "cal_rsvp_set");
ok("確認報名：以本人身分報名一次，回覆成功訊息（名稱、日期、地點、餐費、活動頁連結）", !!set1 && set1.body.id === "a1" && set1.body.join === true && set1.body.parts === undefined && calls.filter((c) => c.action === "cal_rsvp_set").length === 1 && ["已幫您報名「松山社社慶（2026-27）」", "2026/12/31", "國賓", "NT$ 1,500", "ev=a1"].every((t) => p1![0].text.includes(t)), p1);
calls.length = 0;
const p2 = await PB("reg:a1");
ok("重複按（或 LINE 重送）：不會再報一次，回覆「已經報名」", p2![0].text.includes("已經報名") && !calls.some((c) => c.action === "cal_rsvp_set"));
calls.length = 0;
const p3 = await PB("reg:g1:m");
const set3 = calls.find((c) => c.action === "cal_rsvp_set");
ok("運動賽事按「只用餐」：帶參加方式；原本掛在我名下的寶尊眷照舊", set3.body.parts["王|A"] === "只用餐" && set3.body.guestKeys.join() === "王太太|" && p3![0].text.includes("（只用餐）") && p3![0].text.includes("NT$ 1,000"), [set3, p3]);
ST.g1 = { ...ST.g1, mine: null }; calls.length = 0;
ok("運動賽事沒帶參加方式：不報名，請到活動頁選", (await PB("reg:g1"))![0].text.includes("要選參賽或只用餐") && !calls.some((c) => c.action === "cal_rsvp_set"));
ST.m1 = { ...ST.m1, fail: "CAL_REG_CLOSED" };
ok("報名被規則擋下（已截止）：回覆原因與活動頁", (await PB("reg:m1"))![0].text.includes("報名已截止"));
ok("活動不存在：回覆找不到", (await PB("reg:zzz"))![0].text.includes("找不到這個活動"));
ok("不是報名按鈕、格式不對、夾帶奇怪字元：不處理", (await PB("other:1")) === null && (await PB("reg:a1:x")) === null && (await PB("reg:a1;drop")) === null);
ok("沒綁定按按鈕：回綁定連結", (await PB("reg:a1", null))![0].text.includes("綁定"));

// Webhook 層
const replies: any[] = [];
const deps: any = { admin: fake({ line_bindings: [] }), liffId: "LIFF-1", reply: async (tok: string, messages: any[]) => { replies.push({ tok, messages }); } };
const msg = (text: string, o: any = {}) => ({ type: "message", replyToken: "R-" + text, source: { type: "user", userId: "U9" }, message: { type: "text", text }, ...o });
const w = await handleWebhook([msg("幫我報名松山社社慶"), msg("松山社社慶好熱鬧"), msg("幫我報名松山社社慶", { source: { type: "group", groupId: "G", userId: "U9" } }), { type: "postback", replyToken: "PB1", source: { type: "user", userId: "U9" }, postback: { data: "reg:a1" } }, { type: "postback", replyToken: "PB2", source: { type: "user", userId: "U9" }, postback: { data: "richmenu:x" } }], deps);
ok("Webhook：一對一說「幫我報名…」與按報名按鈕會回覆；一般聊天、群組、其他按鈕不處理", w.replied === 2 && w.skipped === 3 && replies.map((x) => x.tok).join() === "R-幫我報名松山社社慶,PB1" && replies.every((x) => x.messages[0].text.includes("綁定")), [w, replies]);
