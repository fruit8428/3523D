// =====================================================================
// 社慶、分區聯合例會（2026-12-17，規格 社慶與圖文選單.md）
//   - 由主辦社執秘在報名系統自己建立、開放報名（動作 cal_desk_hosted_*，認證在 calendar.ts 的 handleDesk 完成）。
//   - 行程只存一筆：calendar_events 的 layer＝club、club_name＝主辦社、event_kind＝anniv／joint。
//     誰看得到由 visibleHosted()／canSeeHosted() 決定：主辦社、同分區各社的社友（社內），以及總監、總監秘書（地區，看得到所有社的）。
//   - 主資料（app_storage）只透過資料庫函式 hosted_event_* 換掉一小塊，不整包覆寫。
// =====================================================================
// deno-lint-ignore no-explicit-any
type Any = any;
export type Fail = (code: string) => never;
export const HOSTED_KINDS = ["anniv", "joint"];
export const HOSTED_NAME: Record<string, string> = { anniv: "社慶", joint: "聯合例會" };
const MAIN_KEY = "rotary_3523_spa_data_v3";
const coreOf = () => (globalThis as Any).CheckinCore;
const clip = (v: Any, n: number) => String(v == null ? "" : v).trim().slice(0, n);
const missing = (e: Any) => /does not exist|schema cache|could not find|PGRST20[245]|42P01|42703/i.test(String((e && e.message) || "") + " " + String((e && e.code) || ""));

// 這一社所在的分區（以社名冊為準）：分區名稱與同分區的所有社（含自己）。地區辦公室不算分區
export function divisionOf(divs: Any[], club: string): { name: string; clubs: string[] } {
  const d = (divs || []).find((x: Any) => (x.clubs || []).some((c: Any) => c && c.name === club));
  return d ? { name: String(d.name || `第${d.id}分區`), clubs: (d.clubs || []).map((c: Any) => String(c.name)) } : { name: "", clubs: club ? [club] : [] };
}
export async function divisionClubs(admin: Any, club: string): Promise<string[]> {
  const { data, error } = await admin.from("app_storage").select("divs:value->divisionsData").eq("key", MAIN_KEY).maybeSingle();
  if (error) { console.error("讀取分區失敗", error.message || ""); return [club]; }      // 讀不到就只看得到自己社的，不會多給
  return divisionOf((data && data.divs) || [], club).clubs;
}
// 總監、總監秘書看得到所有社的社慶與聯合例會
export async function isGovernorSide(admin: Any, club: string, key: string): Promise<boolean> {
  const { data, error } = await admin.from("calendar_roles").select("role").eq("club_name", club).eq("person_key", key).in("role", ["governor", "governor_cc"]);
  return !error && (data || []).length > 0;
}
// 從 query（已設好時間範圍的 calendar_events 查詢）取出「別社主辦、但我看得到」的活動。資料庫還沒升級時當作沒有，行事曆其他部分照常
export async function visibleHosted(admin: Any, query: () => Any, club: string, gov: boolean): Promise<Any[]> {
  const { data, error } = await query().eq("layer", "club").in("event_kind", HOSTED_KINDS);
  if (error) { if (missing(error)) return []; console.error("讀取社慶活動失敗", error.message || ""); throw error; }
  const others = (data || []).filter((r: Any) => HOSTED_KINDS.includes(r.event_kind) && r.club_name !== club);
  if (!others.length || gov) return others;
  const mates = await divisionClubs(admin, club);
  return others.filter((r: Any) => mates.includes(r.club_name));
}
export async function canSeeHosted(admin: Any, ev: Any, club: string, gov: boolean): Promise<boolean> {
  if (!ev || ev.layer !== "club" || !HOSTED_KINDS.includes(ev.event_kind)) return false;
  return gov || ev.club_name === club || (await divisionClubs(admin, club)).includes(ev.club_name);
}

// ---------- 總監的回覆 ----------
export async function govRepliesOf(admin: Any, club: string, key: string, ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const { data, error } = await admin.from("calendar_gov_replies").select("event_id,reply").eq("club_name", club).eq("person_key", key).in("event_id", ids);
  if (error) { if (missing(error)) return new Map(); throw error; }
  return new Map((data || []).map((r: Any) => [String(r.event_id), String(r.reply)]));
}

// ---------- 執秘：建立、修改、刪除、確認收款 ----------
export interface HostedDeps {
  // 報名主資料（只讀這幾塊）與繳費紀錄
  state: () => Promise<{ categoriesData: Any[]; divisionsData: Any[]; registrationOrders: Any; chairConfig: Any; eventChairs: Any; payments: Any }>;
  liveSync?: () => Promise<void>;
}
export interface HostedCtx { admin: Any; fail: Fail; club: string; by: string; deps: HostedDeps; now?: number }

const ymdOk = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(s + "T00:00:00Z").toISOString().slice(0, 10) === s;
const hmOk = (s: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const rotaryYear = (ymd: string) => { const y = Number(ymd.slice(0, 4)), s = Number(ymd.slice(5, 7)) >= 7 ? y : y - 1; return `${s}-${String(s + 1).slice(2)}`; };
const money = (v: Any, fail: Fail) => { const n = Number(v); if (v === "" || v === null || v === undefined || !Number.isInteger(n) || n < 0 || n > 1000000) fail("HOSTED_BAD_FEE"); return n; };
const CTRL = /[\u0000-\u001f<>]/g;

// 名稱由系統產生且之後不變（報名表以名稱為索引）。用扶輪年度而不用日期，改期時名稱才不會與實際日期不符
export function hostedName(kind: string, club: string, division: string, date: string, taken: (n: string) => boolean): string {
  const short = club.replace(/扶輪社$/, ""), base = kind === "joint" ? `${division || short}聯合例會（${short}主辦 ${rotaryYear(date)}` : `${short}社社慶（${rotaryYear(date)}`;
  for (let i = 1; i < 50; i++) { const n = base + (i > 1 ? ` 第${i}場` : "") + "）"; if (!taken(n)) return n; }
  return base + ` ${Date.now()}）`;
}

// 把活動寫成行事曆的一筆（找得到同一個活動的就更新）。detail＝地點等只存在行事曆的欄位；沒給＝不動
export async function syncHostedEvent(admin: Any, o: { key: string; title: string; host: string; kind: string; cancelled: boolean; date: string; start: string; end: string; by: string; detail?: Any }): Promise<Any> {
  const allDay = !o.start, iso = (hm: string) => new Date(Date.parse(`${o.date}T${hm}:00+08:00`)).toISOString();
  const row: Any = { layer: "club", club_name: o.host, owner_key: "", event_kind: o.kind, registration_key: o.key, rsvp_enabled: true, all_day: allDay, start_at: iso(o.start || "00:00"), end_at: iso(allDay ? "23:59" : o.end || o.start), status: o.cancelled ? "cancelled" : "confirmed", updated_by: o.by, ...(o.detail || {}) };
  const { data, error } = await admin.from("calendar_events").select("id,layer").eq("registration_key", o.key).in("layer", ["district", "club"]).order("created_at");
  if (error) throw error;
  const olds = data || [], now = new Date().toISOString();
  if (!olds.length) {
    const { error: e } = await admin.from("calendar_events").insert({ ...row, title: o.title, created_by: o.by });
    if (e) throw e;
    return { created: true };
  }
  const { error: e1 } = await admin.from("calendar_events").update({ ...row, updated_at: now }).eq("id", olds[0].id);
  if (e1) throw e1;
  for (const x of olds.slice(1)) { const { error: e2 } = await admin.from("calendar_events").delete().eq("id", x.id); if (e2) throw e2; }      // 同一個活動只留一筆（舊版可能另外放了一筆在「地區」）
  return { created: false };
}

const DETAIL = { location: 200, address: 300, dress_code: 100, contact_person: 50, contact_phone: 50, notes: 2000 };
const CAMEL: Record<string, string> = { location: "location", address: "address", dress_code: "dressCode", contact_person: "contactPerson", contact_phone: "contactPhone", notes: "notes" };

async function listHosted(c: HostedCtx): Promise<Any> {
  const st = await c.deps.state(), Core = coreOf(), div = divisionOf(st.divisionsData, c.club);
  const cats = st.categoriesData.filter((x: Any) => String(x.name || "").includes("社慶"));
  const mine: Any[] = [];
  for (const cat of cats) for (const sub of cat.subEvents || []) { const h = Core.hostedInfo(st, `${cat.id}::${sub}`); if (h && h.host === c.club) mine.push(h); }
  const keys = mine.map((h) => h.key), rows = new Map<string, Any>(), replies = new Map<string, Any[]>();
  let govs: Any[] = [];
  if (keys.length) {
    const q = await c.admin.from("calendar_events").select("*").eq("layer", "club").in("registration_key", keys);
    if (q.error) { if (missing(q.error)) c.fail("CAL_TABLE_MISSING"); throw q.error; }
    for (const r of q.data || []) if (r.club_name === c.club) rows.set(r.registration_key, r);
    const ids = [...rows.values()].map((r) => r.id);
    if (ids.length) {
      const rq = await c.admin.from("calendar_gov_replies").select("*").in("event_id", ids);
      if (rq.error) { if (missing(rq.error)) c.fail("CAL_TABLE_MISSING"); throw rq.error; }
      for (const r of rq.data || []) replies.set(r.event_id, [...(replies.get(r.event_id) || []), r]);
    }
    const gq = await c.admin.from("calendar_roles").select("club_name,person_key,full_name,nickname").eq("role", "governor");
    if (gq.error) throw gq.error;
    govs = gq.data || [];
  }
  const events = mine.map((h) => {
    const row = rows.get(h.key), dt = ((st.chairConfig.eventDates || {})[h.key]) || {}, fees = ((st.chairConfig.subEventFees || {})[h.key]) || {}, pays = st.payments[h.key] || {};
    const clubs = ((st.registrationOrders || {})[h.subName] || []).map((o: Any) => { const p = pays[o.clubName] || {}; return { club: o.clubName, people: (o.items || []).length, amount: Number(o.grandTotal) || 0, flower: o.sponsorTier === "FLOWER", paid: ["PAID_EMAIL", "PAID_MANUAL", "EXEMPT"].includes(p.status), paidAmount: Number(p.amount) || 0, paidAt: p.date || "" }; });
    const ev: Any = { key: h.key, name: h.subName, kind: h.kind, legacy: h.legacy, open: h.open, cancelled: h.cancelled, date: dt.date || "", start: dt.start || "", end: dt.end || "", deadline: (st.chairConfig.regDeadlines || {})[h.key] || "", fee: h.legacy ? null : Number(fees.feeAnnivMeal) || 0, flower: h.legacy ? null : Number(fees.feeFlower) || 0, pay: h.pay || null, clubs,
      gov: row ? govs.map((g: Any) => ({ name: g.nickname || g.full_name, reply: ((replies.get(row.id) || []).find((r: Any) => r.club_name === g.club_name && r.person_key === g.person_key) || {}).reply || "" })) : [] };
    for (const k of Object.keys(CAMEL)) ev[CAMEL[k]] = row ? row[k] || "" : "";
    return ev;
  }).sort((a, b) => (b.date || "9999").localeCompare(a.date || "9999"));
  const withPay = events.filter((e) => Core.hostedPayReady(e.pay));
  return { ok: true, club: c.club, division: div.name, divisionClubs: div.clubs, ready: cats.length > 0, events, lastPay: withPay.length ? withPay[0].pay : null };
}

async function saveHosted(body: Any, c: HostedCtx): Promise<Any> {
  const st = await c.deps.state(), Core = coreOf(), i = body.event || {}, fail = c.fail;
  const div = divisionOf(st.divisionsData, c.club);
  const key0 = clip(i.key, 200), old = key0 ? Core.hostedInfo(st, key0) : null;
  if (key0 && (!old || old.host !== c.club)) fail("CAL_FORBIDDEN");
  const kind = old && !old.legacy ? old.kind : String(i.kind || "");
  if (!HOSTED_KINDS.includes(kind)) fail("HOSTED_BAD_KIND");
  if (kind === "joint" && !div.name) fail("HOSTED_NO_DIVISION");
  const date = clip(i.date, 10), start = clip(i.start, 5), end = clip(i.end, 5), deadline = clip(i.deadline, 16);
  if (!ymdOk(date) || (start && !hmOk(start)) || (end && (!start || !hmOk(end)))) fail("CAL_BAD_TIME");
  if (start && end && end < start) fail("CAL_END_BEFORE_START");
  if (deadline && (!ymdOk(deadline.slice(0, 10)) || deadline[10] !== "T" || !hmOk(deadline.slice(11)) || deadline > `${date}T${end || start || "23:59"}`)) fail("HOSTED_BAD_DEADLINE");
  const fee = money(i.fee, fail), flower = kind === "joint" ? 0 : money(i.flower === undefined || i.flower === "" ? 0 : i.flower, fail);
  const p = i.pay || {}, pay: Any = {};
  for (const [k, n] of [["bankName", 40], ["branch", 40], ["accountName", 60], ["accountNo", 40], ["note", 200]] as [string, number][]) pay[k] = clip(String(p[k] == null ? "" : p[k]).replace(CTRL, " "), n);
  const cancelled = i.cancelled === true, open = i.open === true && !cancelled;
  if (open && (fee > 0 || flower > 0) && !Core.hostedPayReady(pay)) fail("HOSTED_NEED_PAY");
  const cat = old ? null : st.categoriesData.find((x: Any) => String(x.name || "").includes("社慶"));
  if (!old && !cat) fail("HOSTED_NO_CATEGORY");
  const catId = old ? key0.split("::")[0] : cat.id;
  const all = new Set<string>(st.categoriesData.flatMap((x: Any) => x.subEvents || []).concat(Object.keys(st.registrationOrders || {})));
  const entry = { kind, host: c.club, open, status: cancelled ? "cancelled" : "confirmed", pay, updatedAt: new Date().toISOString() };
  let name = old ? old.subName : "", res = "";
  for (let t = 0; t < 3; t++) {
    if (!old) name = hostedName(kind, c.club, div.name, date, (n) => all.has(n));
    const q = await c.admin.rpc("hosted_event_save", { p_cat: catId, p_name: name, p_host: c.club, p_create: !old, p_entry: entry, p_date: { date, start, end }, p_deadline: deadline, p_fees: { feeAnnivMeal: fee, feeFlower: flower } });
    if (q.error) { console.error("hosted_event_save", q.error.code || "", q.error.message || ""); fail(missing(q.error) || q.error.code === "42883" ? "CAL_TABLE_MISSING" : "SERVER_ERROR"); }
    res = String(q.data);
    if (res !== "EXISTS" || old) break;
    all.add(name);      // 剛好有人同時建立同名的：換下一個名字
  }
  if (res !== "OK") fail(res === "FORBIDDEN" ? "CAL_FORBIDDEN" : res === "NO_CATEGORY" ? "HOSTED_NO_CATEGORY" : res === "NOT_FOUND" ? "CAL_NOT_FOUND" : "SERVER_ERROR");
  const detail: Any = {};
  for (const [k, n] of Object.entries(DETAIL)) detail[k] = clip(i[CAMEL[k]], n);
  let calendar = true;
  try { await syncHostedEvent(c.admin, { key: `${catId}::${name}`, title: name, host: c.club, kind, cancelled, date, start, end, by: c.by, detail }); }
  catch (e) { calendar = false; console.error("社慶同步行事曆失敗", (e as Any).message || e); }      // 報名資料已存好；畫面會提示再按一次儲存
  if (c.deps.liveSync) { try { await c.deps.liveSync(); } catch (_e) { /* 電腦端 15 秒內會自己發現 */ } }
  return { ok: true, key: `${catId}::${name}`, name, created: !old, calendar };
}

export async function handleHosted(action: string, body: Any, c: HostedCtx): Promise<Any> {
  const sync = async () => { if (c.deps.liveSync) { try { await c.deps.liveSync(); } catch (_e) { /* 略過 */ } } };
  if (!c.club) c.fail("BAD_REQUEST");
  if (action === "cal_desk_hosted_list") return await listHosted(c);
  if (action === "cal_desk_hosted_save") return await saveHosted(body, c);
  const key = clip(body.key, 200), st = await c.deps.state(), h = coreOf().hostedInfo(st, key);
  if (!h || h.host !== c.club) c.fail("CAL_FORBIDDEN");
  const rpc = async (fn: string, args: Any) => { const q = await c.admin.rpc(fn, args); if (q.error) { console.error(fn, q.error.code || ""); c.fail("SERVER_ERROR"); } return String(q.data); };
  if (action === "cal_desk_hosted_delete") {
    const r = await rpc("hosted_event_delete", { p_cat: key.split("::")[0], p_name: h.subName, p_host: c.club });
    if (r !== "OK") c.fail(r === "HAS_ORDERS" ? "HOSTED_HAS_ORDERS" : r === "LAST_ONE" ? "HOSTED_LAST_ONE" : r === "FORBIDDEN" ? "CAL_FORBIDDEN" : "CAL_NOT_FOUND");
    const { error } = await c.admin.from("calendar_events").delete().eq("registration_key", key).eq("club_name", c.club);
    if (error) console.error("刪除社慶行程失敗", error.message || "");
    await sync();
    return { ok: true, calendar: !error };
  }
  if (action === "cal_desk_hosted_paid") {
    const club = clip(body.payClub, 100), order = ((st.registrationOrders || {})[h.subName] || []).find((o: Any) => o.clubName === club);
    if (!order) c.fail("CAL_NOT_FOUND");
    const tw = new Date((c.now || Date.now()) + 8 * 3600_000).toISOString();
    const rec = body.paid === true ? { status: "PAID_MANUAL", amount: Number(order.grandTotal) || 0, date: tw.slice(0, 10), last5: "", method: "銀行匯款", note: "主辦社確認收款", verifiedAt: tw.slice(0, 16).replace("T", " ") } : null;
    await rpc("hosted_event_paid", { p_key: key, p_club: club, p_record: rec });
    await sync();
    return { ok: true };
  }
  return c.fail("BAD_REQUEST");
}
