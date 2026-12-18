// 社慶、分區聯合例會：建立、看得到的人、報名、總監回覆、收款（假資料庫；資料庫函式本身另在 3521 用交易＋還原實測）
// 執行：deno run --no-check --node-modules-dir=none -A supabase/tests/hosted_events.ts
import "../functions/line-checkin/checkin-core.js";
import { handleDesk, handleMember, governorDigest, clubReminder, icsFeed } from "../functions/line-checkin/calendar.ts";
function fake(tables: Record<string, any[]>, rpc: (fn: string, a: any) => any) {
  let seq = 1000;
  return { rpc: (fn: string, a: any) => Promise.resolve(rpc(fn, a)), from(t: string) {
    tables[t] ||= []; const f: any[] = []; let op = "select", payload: any = null, one = "", conflict: string[] | null = null, upd = false;
    const run = () => {
      const m = (r: any) => f.every((x) => x(r));
      if (op === "insert") { const list = Array.isArray(payload) ? payload : [payload]; return list.map((pl: any) => { const r = { id: t === "calendar_events" ? "ev" + (seq++) : seq++, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), status: "confirmed", ...pl }; tables[t].push(r); return r; }); }
      if (op === "upsert") { const dup = tables[t].find((r) => (conflict || ["club_name","person_key","role","managed_club"]).every((k) => r[k] === payload[k])); if (!dup) tables[t].push({ id: seq++, granted_at: "x", ...payload }); else if (upd) Object.assign(dup, payload); return []; }
      if (op === "update") { const rs = tables[t].filter(m); rs.forEach((r) => Object.assign(r, payload)); return rs; }
      if (op === "delete") { const keep = tables[t].filter((r) => !m(r)); tables[t].length = 0; tables[t].push(...keep); return []; }
      return tables[t].filter(m);
    };
    const b: any = {
      select() { return b; }, insert(p: any) { op = "insert"; payload = p; return b; }, update(p: any) { op = "update"; payload = p; return b; },
      upsert(p: any, o: any) { op = "upsert"; payload = p; conflict = o && o.onConflict ? o.onConflict.split(",") : null; upd = !!(o && o.onConflict && !o.ignoreDuplicates); return b; }, in(k: string, vs: any[]) { f.push((r: any) => vs.includes(r[k])); return b; }, delete() { op = "delete"; return b; },
      eq(k: string, v: any) { f.push((r: any) => r[k] === v); return b; }, gte(k: string, v: any) { f.push((r: any) => r[k] >= v); return b; }, neq(k: string, v: any) { f.push((r: any) => r[k] !== v); return b; }, lte(k: string, v: any) { f.push((r: any) => r[k] <= v); return b; },
      order() { return b; }, limit() { return b; }, maybeSingle() { one = "maybe"; return b; }, single() { one = "single"; return b; },
      then(res: any) { const d = run(); res({ data: one ? d[0] || null : d, error: null }); },
    }; return b; } };
}


const Core = (globalThis as any).CheckinCore;
let n = 0; const ok = (name: string, cond: boolean) => { n++; console.log((cond ? "✅ " : "❌ ") + name); if (!cond) Deno.exitCode = 1; };
const code = async (p: Promise<any>) => { try { await p; return "OK"; } catch (e: any) { return e.code || String(e); } };
const CAT = "c_anniv", DAY = "2027-03-12";
const main: any = {
  categoriesData: [{ id: "sports", name: "運動賽事", allowSponsors: true, subEvents: ["高球賽"] }, { id: CAT, name: "社慶", allowSponsors: true, subEvents: ["舊社慶"] }],
  divisionsData: [{ id: 1, name: "第一分區", clubs: [{ name: "甲扶輪社" }, { name: "乙扶輪社" }] }, { id: 2, name: "第二分區", clubs: [{ name: "丙扶輪社" }, { name: "丁扶輪社" }] }],
  registrationOrders: {}, chairConfig: { feeAnnivMeal: 1000, subEventFees: {} }, eventChairs: {}, payments: {},
};
const members: any = { 甲扶輪社: [{ id: 1, name: "王", nickname: "A" }], 乙扶輪社: [{ id: 2, name: "李", nickname: "B" }], 丙扶輪社: [{ id: 3, name: "總監", nickname: "DG" }, { id: 4, name: "秘書", nickname: "S" }, { id: 5, name: "張", nickname: "C" }], 丁扶輪社: [{ id: 6, name: "丁", nickname: "D" }] };
const rpc = (fn: string, a: any) => {
  if (fn === "hosted_event_paid") { (main.payments[a.p_key] ||= {}); if (a.p_record) main.payments[a.p_key][a.p_club] = a.p_record; else delete main.payments[a.p_key][a.p_club]; return { data: "OK", error: null }; }
  const key = `${a.p_cat}::${a.p_name}`, cat = main.categoriesData.find((c: any) => c.id === a.p_cat);
  const he = (main.chairConfig.hostedEvents ||= {}), done = (d: string) => ({ data: d, error: null });
  if (fn === "hosted_event_delete") { if (he[key]?.host !== a.p_host) return done("FORBIDDEN"); if ((main.registrationOrders[a.p_name] || []).length) return done("HAS_ORDERS"); cat.subEvents = cat.subEvents.filter((x: string) => x !== a.p_name); delete he[key]; return done("OK"); }
  if (a.p_create) { if (cat.subEvents.includes(a.p_name)) return done("EXISTS"); cat.subEvents.push(a.p_name); main.eventChairs[key] = [a.p_host]; }
  he[key] = a.p_entry; (main.chairConfig.eventDates ||= {})[key] = a.p_date; (main.chairConfig.regDeadlines ||= {})[key] = a.p_deadline; main.chairConfig.subEventFees[key] = a.p_fees; return done("OK");
};
const T: Record<string, any[]> = { calendar_events: [
    { id: "m1", layer: "club", club_name: "甲扶輪社", owner_key: "", title: "甲例會", status: "confirmed", event_kind: "", start_at: DAY + "T04:00:00.000Z", end_at: DAY + "T05:00:00.000Z", rsvp_enabled: true },
    { id: "d1", layer: "district", club_name: "", owner_key: "", title: "地區活動", status: "confirmed", event_kind: "", start_at: DAY + "T01:00:00.000Z", end_at: DAY + "T02:00:00.000Z" },
  ], calendar_roles: [{ role: "governor", club_name: "丙扶輪社", person_key: "總監|DG", full_name: "總監", nickname: "DG" }, { role: "governor_cc", club_name: "丙扶輪社", person_key: "秘書|S", full_name: "秘書", nickname: "S" }],
  app_storage: [{ key: "rotary_3523_spa_data_v3", divs: main.divisionsData }], line_bindings: [{ club_name: "乙扶輪社", person_key: "李|B", full_name: "李", line_user_id: "U-B" }, { club_name: "丙扶輪社", person_key: "總監|DG", full_name: "總監", line_user_id: "U-G" }],
  calendar_ics: ["甲扶輪社/王|A", "乙扶輪社/李|B", "丁扶輪社/丁|D", "丙扶輪社/總監|DG"].map((x) => ({ club_name: x.split("/")[0], person_key: x.split("/")[1], enabled: true, token: "token-token-token-token-" + x.split("|")[1] })) };
const db = fake(T, rpc);
const self = {
  info: async (k: string, c: string) => Core.selfRegInfo(main, main.payments, k, c, Date.parse("2027-01-01")),
  apply: async (k: string, c: string, ch: any) => { const i = Core.selfRegInfo(main, main.payments, k, c, Date.parse("2027-01-01")); const r = Core.selfRegApply(i, members[c], c, ch, "t"); if (!r.ok || !r.changed) return r; const l = (main.registrationOrders[i.subName] ||= []); const x = l.findIndex((o: any) => o.clubName === c); if (r.after === null) l.splice(x, 1); else if (x >= 0) l[x] = r.after; else l.push(r.after); return r; },
};
const reg: any = { roster: async (k: string) => { const ro = Core.buildRoster(main, k); return { ok: !!ro.ok, title: ro.title || "", persons: ro.persons || [], isPels: !!ro.isPels }; }, self, family: async () => [] };
const who = (club: string, i = 0) => ({ club, key: `${members[club][i].name}|${members[club][i].nickname}`, name: members[club][i].name, nickname: members[club][i].nickname });
const A = who("甲扶輪社"), B = who("乙扶輪社"), DG = who("丙扶輪社"), S = who("丙扶輪社", 1), C = who("丙扶輪社", 2), D = who("丁扶輪社");
let synced = 0;
const ctx: any = { admin: db, password: "admin", checkClub: async (_c: string, p: string) => { if (p !== "pw") throw { code: "CLUB_AUTH_FAILED" }; }, roster: reg.roster, isChair: async (c: string, k: string) => (main.eventChairs[k] || []).includes(c), hosted: { state: async () => main, liveSync: async () => { synced++; } } };
const desk = (a: string, club: string, x: any = {}, pw = "pw") => handleDesk("cal_desk_" + a, { club, clubPassword: pw, ...x }, ctx);
const pay = { bankName: "台銀", branch: "松山", accountName: "甲扶輪社", accountNo: "001-222", note: "" };
const base = { kind: "joint", date: DAY, start: "18:00", end: "21:00", deadline: "2027-03-10T18:00", location: "飯店", contactPhone: "0912", fee: 1500, pay: {}, open: false };

// ---------- 建立 ----------
ok("密碼錯誤不能建立", await code(desk("hosted_save", "甲扶輪社", { event: base }, "x")) === "CLUB_AUTH_FAILED");
ok("餐費沒填要擋", await code(desk("hosted_save", "甲扶輪社", { event: { ...base, fee: "" } })) === "HOSTED_BAD_FEE");
ok("有餐費、沒有匯款資料，不能開放報名", await code(desk("hosted_save", "甲扶輪社", { event: { ...base, open: true } })) === "HOSTED_NEED_PAY");
ok("餐費 0 元不需要匯款資料", await code(desk("hosted_save", "丁扶輪社", { event: { ...base, fee: 0, open: true, date: "2027-04-01", deadline: "" } })) === "OK");
ok("截止時間不能晚於活動", await code(desk("hosted_save", "甲扶輪社", { event: { ...base, deadline: "2027-03-20T10:00" } })) === "HOSTED_BAD_DEADLINE");
ok("不存在的日期要擋", await code(desk("hosted_save", "甲扶輪社", { event: { ...base, date: "2027-02-30" } })) !== "OK");
const j = await desk("hosted_save", "甲扶輪社", { event: base });
ok("聯合例會名稱帶分區、主辦社、扶輪年度", j.name === "第一分區聯合例會（甲主辦 2026-27）" && j.created && j.calendar);
ok("同一年度再辦一場：名稱自動加第 2 場", (await desk("hosted_save", "甲扶輪社", { event: { ...base, date: "2027-05-05", deadline: "" } })).name === "第一分區聯合例會（甲主辦 2026-27 第2場）");
const row = () => T.calendar_events.find((e) => e.registration_key === j.key)!;
ok("行事曆只有一筆，放在主辦社名下", T.calendar_events.filter((e) => e.registration_key === j.key).length === 1 && row().layer === "club" && row().club_name === "甲扶輪社" && row().event_kind === "joint" && row().location === "飯店");
ok("主辦社自動成為主委，並通知其他電腦更新", main.eventChairs[j.key][0] === "甲扶輪社" && synced > 0);
ok("聯絡電話不寫進公開的報名主資料", !JSON.stringify(main).includes("0912"));

// ---------- 誰看得到 ----------
const range = { from: DAY + "T00:00:00Z", to: DAY + "T23:00:00Z" };
const list = async (m: any, x: any = {}) => (await handleMember("cal_list", { ...range, ...x }, db, m, reg)).events;
const find = (l: any[]) => l.find((e) => e.registrationKey === j.key);
ok("主辦社社友：在社內", find(await list(A))?.view === "club");
ok("同分區別社社友：在社內，標明主辦社，不能編輯", find(await list(B))?.view === "club" && find(await list(B)).club === "甲扶輪社" && !find(await list(B)).canEdit);
ok("其他分區社友看不到", !find(await list(D)) && !find(await list(C)));
ok("同分區看不到別社的一般例會", !(await list(B)).some((e: any) => e.title === "甲例會"));
ok("總監：在地區，狀態是待回覆", find(await list(DG))?.view === "district" && find(await list(DG)).govReply === "");
ok("總監也看不到別社的一般例會", !(await list(DG)).some((e: any) => e.title === "甲例會"));
ok("總監秘書（自己的、代管的）：都在地區", find(await list(S))?.view === "district" && find(await list(S, { forGov: { club: DG.club, key: DG.key } }))?.view === "district");
const ics = async (x: string) => (await icsFeed(db, "token-token-token-token-" + x) || "").includes("第一分區聯合例會");
ok("手機行事曆訂閱：同分區與總監有，其他分區沒有", await ics("B") && await ics("DG") && !(await ics("D")));

// ---------- 報名 ----------
const rs = (m: any, x: any = {}) => handleMember("cal_rsvp_set", { id: row().id, join: true, ...x }, db, m, reg);
ok("還沒開放：狀態標明，不能報名", (await handleMember("cal_rsvp_status", { id: row().id }, db, B, reg)).self.notOpen === true && await code(rs(B)) === "CAL_REG_NOT_OPEN");
await desk("hosted_save", "甲扶輪社", { event: { ...base, key: j.key, open: true, pay } });
ok("開放後可報名，記在自己社，餐費照主辦社設定", (await rs(B)).mine === "registered" && main.registrationOrders[j.name][0].clubName === "乙扶輪社" && main.registrationOrders[j.name][0].grandTotal === 1500);
ok("其他分區的人不能報名", await code(rs(D)) === "CAL_NOT_FOUND");
ok("總監秘書看得到但不是同分區：不能替自己報名", await code(rs(S)) === "CAL_REG_UNAVAILABLE");
const free = T.calendar_events.find((e) => e.registration_key?.includes("第二分區"))!;
ok("餐費 0 元：應繳 0（不會套用預設 1,000）", (await handleMember("cal_rsvp_set", { id: free.id, join: true }, db, C, reg)).mine === "registered" && main.registrationOrders[free.title][0].grandTotal === 0);

// ---------- 總監回覆 ----------
const before = JSON.stringify(main.registrationOrders);
ok("總監不走報名表", await code(handleMember("cal_rsvp_set", { id: free.id, join: true }, db, DG, reg)) === "CAL_GOV_USE_REPLY");
ok("秘書代總監回覆參加", (await handleMember("cal_gov_reply", { id: row().id, reply: "yes" }, db, S, reg)).govReply === "yes");
ok("回覆後：不進報名表、費用不變", JSON.stringify(main.registrationOrders) === before);
ok("總監看到已回覆，而且算在我參加的", find(await list(DG)).govReply === "yes" && find(await list(DG)).joined === "registered");
ok("一般社友不能回覆", await code(handleMember("cal_gov_reply", { id: row().id, reply: "yes" }, db, B, reg)) === "CAL_FORBIDDEN");
let dg = await governorDigest(db, { day: DAY, liffId: "liff-12345", reg });
ok("總監每日推播包含這一場", dg.governors[0].events.some((e: any) => e.title === j.name));
await handleMember("cal_gov_reply", { id: row().id, reply: "no" }, db, DG, reg);
dg = await governorDigest(db, { day: DAY, liffId: "liff-12345", reg });
ok("改成不參加：推播不再包含", !dg.governors[0].events.some((e: any) => e.title === j.name));
const rem = await clubReminder(db, { liffId: "liff-12345", reg, club: "乙扶輪社", now: Date.parse("2027-03-11T12:00:00Z") });
ok("同分區別社：前一天提醒有報名的人", rem.clubs[0].recipients.some((x: any) => x.name === "李" && x.status === "PREVIEW"));

// ---------- 主辦社管理 ----------
let l = await desk("hosted_list", "甲扶輪社");
const me = () => l.events.find((e: any) => e.key === j.key);
ok("清單：只有自己社的、看得到各社人數與應繳、總監回覆、上次匯款資料", l.events.length === 2 && me().clubs[0].people === 1 && me().clubs[0].amount === 1500 && me().gov[0].reply === "no" && l.lastPay.accountNo === "001-222");
ok("別社不能改、不能收款", await code(desk("hosted_save", "乙扶輪社", { event: { ...base, key: j.key } })) === "CAL_FORBIDDEN" && await code(desk("hosted_paid", "乙扶輪社", { key: j.key, payClub: "乙扶輪社", paid: true })) === "CAL_FORBIDDEN");
await desk("hosted_paid", "甲扶輪社", { key: j.key, payClub: "乙扶輪社", paid: true }); l = await desk("hosted_list", "甲扶輪社");
ok("按已收款：該社變已繳，手機不能再取消", me().clubs[0].paid && me().clubs[0].paidAmount === 1500 && await code(rs(B, { join: false })) === "CAL_RSVP_PAID_LOCKED");
await desk("hosted_paid", "甲扶輪社", { key: j.key, payClub: "乙扶輪社", paid: false }); l = await desk("hosted_list", "甲扶輪社");
ok("可以改回未收款", !me().clubs[0].paid);
ok("有人報名就不能刪除", await code(desk("hosted_delete", "甲扶輪社", { key: j.key })) === "HOSTED_HAS_ORDERS");
ok("一般行事曆編輯不能改社慶", await code(desk("delete", "甲扶輪社", { id: row().id })) === "CAL_HOSTED_LOCKED");
await desk("hosted_save", "甲扶輪社", { event: { ...base, key: j.key, date: "2027-03-19", deadline: "", open: true, pay } });
ok("改日期：同一筆更新，名稱不變", T.calendar_events.filter((e) => e.registration_key === j.key).length === 1 && row().start_at.startsWith("2027-03-19") && row().title === j.name);
await desk("hosted_save", "甲扶輪社", { event: { ...base, key: j.key, open: true, pay, cancelled: true } });
ok("取消：行事曆標示取消，不能再報名", row().status === "cancelled" && await code(rs(B)) !== "OK");

// ---------- 舊的社慶 ----------
ok("舊社慶沒有主辦社：不放進地區，並提示要先指派", await code(handleDesk("cal_desk_sync", { adminPassword: "admin", key: `${CAT}::舊社慶`, date: DAY }, ctx)) === "HOSTED_NO_HOST" && !T.calendar_events.some((e) => e.title === "舊社慶"));
main.eventChairs[`${CAT}::舊社慶`] = ["乙扶輪社"];
T.calendar_events.push({ id: "old", layer: "district", club_name: "", title: "舊社慶", status: "confirmed", event_kind: "", registration_key: `${CAT}::舊社慶`, start_at: "x", end_at: "x" });
await handleDesk("cal_desk_sync", { club: "乙扶輪社", clubPassword: "pw", key: `${CAT}::舊社慶`, date: DAY, startTime: "18:00" }, ctx);
ok("指派後：原本在地區的那筆移到主辦社名下", T.calendar_events.find((e) => e.id === "old")!.layer === "club" && T.calendar_events.find((e) => e.id === "old")!.club_name === "乙扶輪社" && T.calendar_events.filter((e) => e.title === "舊社慶").length === 1);
ok("舊社慶也出現在主辦社的清單，可以補資料", (await desk("hosted_list", "乙扶輪社")).events.some((e: any) => e.legacy && e.name === "舊社慶"));
ok("一般地區活動照舊放在地區", (await handleDesk("cal_desk_sync", { adminPassword: "admin", key: "sports::高球賽", date: DAY }, ctx)).event.layer === "district");

// ---------- 別分區的社慶（2026-12-18 使用者決定：行事曆平常不列，但說得出社名就能報名；聯合例會仍只限同分區） ----------
const av = await desk("hosted_save", "甲扶輪社", { event: { ...base, kind: "anniv", date: "2027-06-06", deadline: "", fee: 1200, open: true, pay } });
const avRow = () => T.calendar_events.find((e) => e.registration_key === av.key)!;
const r2 = { from: "2027-06-06T00:00:00Z", to: "2027-06-06T23:00:00Z" };
const has = async (m: any, x: any = {}) => (await handleMember("cal_list", { ...r2, ...x }, db, m, reg)).events.find((e: any) => e.registrationKey === av.key);
ok("別分區社友：行事曆平常不列出別分區的社慶", avRow().event_kind === "anniv" && !(await has(D)) && !!(await has(B)));
ok("別分區社友：從卡片連結指定那一場（ev）才看得到", (await has(D, { ev: avRow().id }))?.club === "甲扶輪社" && !(await has(D, { ev: "不存在" })));
ok("別分區社友：指定聯合例會也看不到", !(await handleMember("cal_list", { ...range, ev: row().id }, db, D, reg)).events.some((e: any) => e.registrationKey === j.key));
const st2 = await handleMember("cal_rsvp_status", { id: avRow().id }, db, D, reg);
ok("別分區社友：社慶可以報名，不再標示「限同分區」", st2.self.allowed === true && st2.self.reason !== "division");
ok("別分區社友報名：記在自己社，餐費照主辦社設定", (await handleMember("cal_rsvp_set", { id: avRow().id, join: true }, db, D, reg)).mine === "registered" && main.registrationOrders[av.name].some((o: any) => o.clubName === "丁扶輪社" && o.grandTotal === 1200));
ok("報名之後：行事曆看得到這一場，標示已報名（才能看詳情、取消）", (await has(D))?.joined === "registered" && !(await has(C)));
ok("主辦社的收款清單看得到別分區的社", (await desk("hosted_list", "甲扶輪社")).events.find((e: any) => e.key === av.key).clubs.some((c: any) => c.club === "丁扶輪社" && c.amount === 1200));
ok("可以自己取消；取消後行事曆不再列出", (await handleMember("cal_rsvp_set", { id: avRow().id, join: false }, db, D, reg)).mine !== "registered" && !(await has(D)));
ok("別分區的聯合例會仍然不能報名", await code(handleMember("cal_rsvp_set", { id: row().id, join: true }, db, D, reg)) === "CAL_NOT_FOUND");
console.log(`共 ${n} 項`);
