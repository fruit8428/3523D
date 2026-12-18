// =====================================================================
// LINE 自助報到的核心邏輯（index.ts 與本機測試共用）。
// 這裡不直接連 LINE、也不直接建立資料庫連線：由呼叫端傳入 deps，
// 所以本機測試可以換成假的「LINE 身分驗證」，其餘程式與正式環境完全相同。
//
// 重要原則：
//  - 絕不相信前端回報的 LINE 使用者代碼，一律以 idToken 向 LINE 驗證後取得。
//  - 應到名單用 checkin-core.js 的 buildRoster（與櫃台報到頁、主委面板同一套算法）。
//    這個資料夾裡的 checkin-core.js 是專案根目錄那一份的複本，根目錄的改了要一起複製過來。
// =====================================================================
import "./checkin-core.js";
import { handleDues } from "./dues.ts";
import { photoAdmin, photoDesk } from "./portraits.ts";
import { photoJobDone, photoJobs, photoMine } from "./photos.ts";
import { handleGrants } from "./grants.ts";
import { bulletinAdmin, bulletinDesk, bulletinGuest, bulletinMember } from "./bulletin.ts";
import { mcAdmin, mcDesk, mcPublic } from "./mc-script.ts";
import { parseRegisterText, registerPostback, registerReply } from "./chat-register.ts";
import { agendaReply, backupReminder, CalError, governorDigest, clubReminder, parseAgendaKeyword, handleAdmin as calAdmin, handleDesk as calDesk, handleMember as calMember } from "./calendar.ts";
// deno-lint-ignore no-explicit-any
type Any = any;
const Core = (globalThis as Any).CheckinCore;

export const MAIN_KEY = "rotary_3523_spa_data_v3"; // 報名主資料（key 名稱各地區相同，刻意不改）

export interface LineUser { sub: string; name: string }
export interface Deps {
  admin: Any;                                          // supabase-js（service_role）
  verify: (idToken: string) => Promise<LineUser>;      // 向 LINE 驗證 idToken；失敗丟出 AppError
  broadcast: (eventKey: string) => Promise<void>;      // 通知櫃台報到頁有人報到（失敗沒關係，櫃台 8 秒內會自己抓到）
  defaultClubPassword: string;                         // 地區的各社預設密碼（沒有就空字串）
  push?: PushDeps;                                     // LINE 推播（沒有開放的地區不提供）
  mcUsage?: (ticket: string) => Promise<Record<string, number> | null>;   // 向司儀稿系統問各社本月 AI 用量（見 mc-script.ts）
  calendarAdminPassword?: string;                      // 行事曆後台密碼（secret CALENDAR_ADMIN_PASSWORD；空字串＝後台關閉）
  reply?: (replyToken: string, messages: Any[]) => Promise<void>;   // LINE 聊天室回覆（Webhook 用；不算推播額度）
  liffId?: string;                                     // 地區的 LIFF ID（secret LINE_LIFF_ID；聊天室回覆的連結用）
  liveSync?: () => Promise<void>;                      // 通知開著報名系統的電腦「報名資料變了」（Realtime 廣播 rotary-live-sync；失敗沒關係，15 秒內會自己發現）
  photoDispatch?: (inputs: Record<string, string>) => Promise<void>;   // 啟動相片專案放在 GitHub 的人臉比對程式（secret PHOTO_GITHUB_TOKEN；沒設定＝工作只會排著）
  shared?: Any;                                        // supabase-js（共用專案 Rotary-Shared，全球獎助金；公開唯讀的 publishable 金鑰；null＝這個地區關閉）
  bulletinAi?: (source: string, update?: Any) => Promise<Any>;       // 社刊 AI 整理（bulletin-ai.ts；secret BULLETIN_ANTHROPIC_API_KEY；沒設定＝這個地區不能用 AI 整理）
}
// LINE 推播：要用「LINE 官方帳號」的 Messaging API 才能主動傳訊息給社友（LINE Login 頻道不行）。
// token 或 password 任一個是空的＝這個地區沒有開放推播。
export interface PushDeps {
  token: string;                                       // 官方帳號的 Channel access token（有值才算開放）
  password: string;                                    // 推播密碼（由系統管理者設定，交給獲准使用的地區）
  send: (userIds: string[], text: string) => Promise<void>;                       // 傳送文字訊息；失敗丟出例外
  quota: () => Promise<{ limit: number | null; used: number } | null>;            // 本月額度與已用則數；查不到回 null
  broadcast: (text: string) => Promise<void>;                                     // 傳給官方帳號的「所有好友」；失敗丟出例外
  friends: () => Promise<number | null>;                                          // 官方帳號目前收得到訊息的好友人數；查不到回 null
  sendMessages?: (to: string, messages: Any[]) => Promise<void>;                  // 傳送任意訊息（例如 Flex 卡片）給一個人；失敗丟出例外
}
export class AppError extends Error {
  code: string;
  constructor(code: string, message?: string) { super(message || code); this.code = code; }
}
const fail = (code: string, message?: string): never => { throw new AppError(code, message); };

const personKey = (p: Any) => `${(p && p.name) || ""}|${(p && p.nickname) || ""}`;

// 報名／繳費統計要的資料：主選單、分區、報名表、主委設定的費用＋繳費紀錄（同一次請求只讀一次）
const PAYMENT_KEY = "rotary_3523_payment_records_v1";
function statDeps(deps: Deps) {
  let cache: Promise<{ state: Any; payments: Any }> | null = null;
  const load = () => cache ||= (async () => {
    const [a, b] = await Promise.all([
      deps.admin.from("app_storage").select("cats:value->categoriesData,divs:value->divisionsData,orders:value->registrationOrders,cfg:value->chairConfig").eq("key", MAIN_KEY).maybeSingle(),
      deps.admin.from("app_storage").select("value").eq("key", PAYMENT_KEY).maybeSingle(),
    ]);
    if (a.error) fail("SERVER_ERROR", a.error.message);
    if (b.error) fail("SERVER_ERROR", b.error.message);
    const d = a.data || {};
    return { state: { categoriesData: d.cats || [], divisionsData: d.divs || [], registrationOrders: d.orders || {}, chairConfig: d.cfg || {} }, payments: (b.data && b.data.value) || {} };
  })();
  return {
    events: async () => Core.listStatEvents((await load()).state).map((e: Any) => ({ key: e.key, catName: e.catName, subName: e.subName })),
    // date＝主委在「活動設定」填的活動日期（沒填是空字串；分攤金沒有日期）
    of: async (eventKey: string) => { const x = await load(); const st = Core.eventStats(x.state, x.payments, eventKey); const d = ((x.state.chairConfig.eventDates || {})[eventKey] || {}).date; return st && st.ok ? { ...st, date: /^\d{4}-\d{2}-\d{2}$/.test(String(d || "")) ? d : "" } : st; },
  };
}

// 社友在 LINE 自己報名：直接改「這一社、這個活動」的報名表（算法在 checkin-core.js 的 selfRegInfo／selfRegApply，
// 寫入走資料庫函式 registration_order_apply：只換那一張、整列鎖定，不會蓋掉別社同時送出的報名）。
// 還沒在資料庫執行 supabase/sql/registration_self.sql 時，apply 會回 REG_SELF_NOT_READY。
function selfDeps(deps: Deps, onChange: () => void) {
  const load = async () => {
    const [a, b] = await Promise.all([
      deps.admin.from("app_storage").select("cats:value->categoriesData,orders:value->registrationOrders,cfg:value->chairConfig,members:value->clubMemberDatabase").eq("key", MAIN_KEY).maybeSingle(),
      deps.admin.from("app_storage").select("value").eq("key", PAYMENT_KEY).maybeSingle(),
    ]);
    if (a.error) fail("SERVER_ERROR", a.error.message);
    if (b.error) fail("SERVER_ERROR", b.error.message);
    const d = a.data || {};
    return { state: { categoriesData: d.cats || [], registrationOrders: d.orders || {}, chairConfig: d.cfg || {} }, members: d.members || {}, payments: (b.data && b.data.value) || {} };
  };
  let cache: Any = null;
  return {
    info: async (eventKey: string, club: string) => { cache = cache || await load(); return Core.selfRegInfo(cache.state, cache.payments, eventKey, club); },
    apply: async (eventKey: string, club: string, change: Any) => {
      for (let attempt = 0; attempt < 4; attempt++) {
        const x = await load(); cache = null;
        const info = Core.selfRegInfo(x.state, x.payments, eventKey, club);
        const now = new Date(Date.now() + 8 * 3600_000).toISOString().replace("T", " ").substring(0, 16);      // 與報名系統的 taiwanNowStr 相同
        const r = Core.selfRegApply(info, Array.isArray(x.members[club]) ? x.members[club] : [], club, change, now);
        if (!r.ok || !r.changed) return r;
        const q = await deps.admin.rpc("registration_order_apply", { p_sub: info.subName, p_club: club, p_before: r.before, p_after: r.after });
        if (q.error) { console.error("registration_order_apply", q.error.code || ""); return { ok: false, code: "REG_SELF_NOT_READY" }; }
        if (q.data === "OK") {
          onChange();
          if (deps.liveSync) { try { await deps.liveSync(); } catch (_e) { /* 電腦端 15 秒內會自己發現 */ } }
          return r;
        }
        if (q.data !== "CONFLICT") return { ok: false, code: "REG_UNAVAILABLE" };
        await sleep(120 * (attempt + 1));       // 同一時間有人也在改這一社的報名表：重讀再算
      }
      return { ok: false, code: "REG_BUSY" };
    },
  };
}

// 社慶、聯合例會（hosted.ts）：只讀需要的幾塊；寫入一律走資料庫函式 hosted_event_*
function hostedDeps(deps: Deps) {
  return {
    state: async () => {
      const [a, b] = await Promise.all([
        deps.admin.from("app_storage").select("cats:value->categoriesData,divs:value->divisionsData,orders:value->registrationOrders,cfg:value->chairConfig,chairs:value->appAuthData->eventChairs").eq("key", MAIN_KEY).maybeSingle(),
        deps.admin.from("app_storage").select("value").eq("key", PAYMENT_KEY).maybeSingle(),
      ]);
      if (a.error) fail("SERVER_ERROR", a.error.message);
      if (b.error) fail("SERVER_ERROR", b.error.message);
      const d = a.data || {};
      return { categoriesData: d.cats || [], divisionsData: d.divs || [], registrationOrders: d.orders || {}, chairConfig: d.cfg || {}, eventChairs: d.chairs || {}, payments: (b.data && b.data.value) || {} };
    },
    liveSync: deps.liveSync,
  };
}

async function loadState(deps: Deps, withMembers: boolean) {
  const cols = "cats:value->categoriesData,divs:value->divisionsData,orders:value->registrationOrders" +
    (withMembers ? ",members:value->clubMemberDatabase,auth:value->appAuthData" : "");
  const { data, error } = await deps.admin.from("app_storage").select(cols).eq("key", MAIN_KEY).maybeSingle();
  if (error) fail("SERVER_ERROR", error.message);
  return {
    categoriesData: (data && data.cats) || [],
    divisionsData: (data && data.divs) || [],
    registrationOrders: (data && data.orders) || {},
    members: (data && data.members) || {},
    auth: (data && data.auth) || {},
  };
}

function dbFail(error: Any): never {
  const msg = (error && error.message) || String(error || "");
  if (/CHECKIN_CLOSED/.test(msg)) fail("CHECKIN_CLOSED");
  if (/does not exist|schema cache|could not find|PGRST20[25]|42P01|42883/i.test(msg + " " + ((error && error.code) || ""))) fail("TABLE_MISSING");
  return fail("SERVER_ERROR", msg);
}

async function getBinding(deps: Deps, sub: string) {
  const { data, error } = await deps.admin.from("line_bindings").select("club_name,person_key,full_name,nickname,bound_at").eq("line_user_id", sub).maybeSingle();
  if (error) dbFail(error);
  return data ? { club: data.club_name, key: data.person_key, name: data.full_name, nickname: data.nickname, boundAt: data.bound_at } : null;
}

// 在某社的應到名單裡找出綁定的那個人：先比「姓名|Nick Name」，找不到再比姓名（該社只有一位同名時）
function findInRoster(persons: Any[], club: string, key: string, name: string) {
  const mine = persons.filter((p) => p.club === club);
  const exact = mine.find((p) => p.key === key);
  if (exact) return exact;
  const byName = mine.filter((p) => p.name && p.name === name);
  return byName.length === 1 ? byName[0] : null;
}

// 家人＝社友庫裡互為「寶(尊)眷」關係的人（眷屬 ↔ 對應的社友，以及同一位社友的其他眷屬）
function familyKeys(members: Any[], myKey: string, myName: string): string[] {
  const list = Array.isArray(members) ? members : [];
  const me = list.find((m) => personKey(m) === myKey) || list.find((m) => m.name === myName);
  if (!me) return [];
  const headId = me.spouseOfId || me.id;
  if (headId === undefined || headId === null) return [];
  return list.filter((m) => m !== me && (m.id === headId || m.spouseOfId === headId)).map(personKey);
}

async function eventView(deps: Deps, state: Any, eventKey: string, binding: Any) {
  const roster = Core.buildRoster(state, eventKey);
  const out: Any = { key: eventKey, title: roster.title || "", ok: roster.ok, reason: roster.reason || "", isOpen: false, hasClosed: false, me: null, companions: [] };
  if (!roster.ok) return { out, roster, mine: null, rows: [] as Any[] };
  const ev = await deps.admin.from("checkin_events").select("is_open,closed_at").eq("event_key", eventKey).maybeSingle();
  if (ev.error) dbFail(ev.error);
  out.isOpen = !!(ev.data && ev.data.is_open);
  out.hasClosed = !!(ev.data && ev.data.closed_at);
  if (!binding) return { out, roster, mine: null, rows: [] as Any[] };
  const { data: rows, error } = await deps.admin.from("event_checkins").select("person_key,status,checked_in_at,is_walk_in,full_name,nickname")
    .eq("event_key", eventKey).eq("club_name", binding.club);
  if (error) dbFail(error);
  const rowOf = (k: string) => (rows || []).find((r: Any) => r.person_key === k) || null;
  let mine = findInRoster(roster.persons, binding.club, binding.key, binding.name);
  // 不在報名名單，但櫃台已先幫他「現場加報（還沒到）」：也可以自助報到
  if (!mine) {
    const pend = (rows || []).find((r: Any) => (r.status === "pending" || r.status === "in") && r.is_walk_in && (r.person_key === binding.key || r.full_name === binding.name));
    if (pend) mine = { club: binding.club, key: pend.person_key, name: pend.full_name, nickname: pend.nickname || "", walkIn: true };
  }
  if (mine) {
    const r = rowOf(mine.key);
    const tags: string[] = [];
    if (mine.walkIn) tags.push("現場加報");
    if (mine.diet === "VEGAN") tags.push(mine.veganNote || "素食");
    if (mine.pelsOption) tags.push(Core.PELS_SHORT[mine.pelsOption] || mine.pelsOption);
    if (mine.participation) tags.push(mine.participation);
    out.me = { registered: true, key: mine.key, name: mine.name, nickname: mine.nickname, arrived: !!(r && r.status === "in"), time: r && r.status === "in" ? r.checked_in_at : null, tags };
    const fam = familyKeys(state.members[binding.club], binding.key, binding.name);
    out.companions = roster.persons.filter((p: Any) => p.club === binding.club && p.key !== mine.key && fam.includes(p.key)).map((p: Any) => {
      const cr = rowOf(p.key);
      return { key: p.key, name: p.name, nickname: p.nickname, arrived: !!(cr && cr.status === "in") };
    });
  } else {
    out.me = { registered: false };
  }
  return { out, roster, mine, rows: rows || [] };
}

const photoCtx = (deps: Deps) => ({ admin: deps.admin, fail });
// 活動照片（找照片的工作、發送通知、社友看照片）用的：社友庫同一次請求只讀一次
function jobCtx(deps: Deps) {
  let all: Promise<Any> | null = null;
  return {
    admin: deps.admin, fail, family: familyKeys, dispatch: deps.photoDispatch,
    members: async () => (await (all ||= loadState(deps, true))).members || {},
    send: deps.push && deps.push.token && deps.push.sendMessages ? deps.push.sendMessages : undefined,
  };
}

function checkClubPassword(deps: Deps, state: Any, club: string, password: string) {
  const stored = ((state.auth || {}).clubPasswords || {})[club];
  const expected = stored || deps.defaultClubPassword || "";
  if (!club || !expected || String(password || "") !== String(expected)) fail("CLUB_AUTH_FAILED");
}

// ---------- LINE 推播：選出要通知的報名者 ----------
// filter：{ clubs?: 社名[]（不給＝全部）, status?: 'all'|'absent'|'arrived', participation?: 'all'|'參賽'|'只用餐' }
// 只通知「報名名單上的人」（現場加報的不算）；有綁定 LINE 的才有 uid。
async function selectPushTargets(deps: Deps, eventKey: string, filter: Any) {
  const state = await loadState(deps, false);
  const roster = Core.buildRoster(state, eventKey);
  if (!roster.ok) fail(roster.reason === "apportionment" ? "EVENT_NO_CHECKIN" : "EVENT_NOT_FOUND");
  const rows: Any[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await deps.admin.from("event_checkins").select("club_name,person_key,status,is_walk_in").eq("event_key", eventKey).order("id").range(from, from + 999);
    if (error) dbFail(error);
    rows.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  const f = filter || {};
  const clubSet = Array.isArray(f.clubs) ? new Set(f.clubs.map(String)) : null;
  const status = f.status === "absent" || f.status === "arrived" ? f.status : "all";
  const part = f.participation === "參賽" || f.participation === "只用餐" ? f.participation : "all";
  const entries = Core.mergeCheckins(roster, rows, state.divisionsData).filter((e: Any) =>
    !e.isWalkIn && !e.isOrphan &&
    (!clubSet || clubSet.has(e.club)) &&
    (status === "all" || (status === "arrived" ? !!e.checkin : !e.checkin)) &&
    (part === "all" || e.participation === part));
  const clubs = Array.from(new Set(entries.map((e: Any) => e.club)));
  const binds: Any[] = [];
  for (let i = 0; i < clubs.length; i += 50) {
    const { data, error } = await deps.admin.from("line_bindings").select("line_user_id,club_name,person_key,full_name").in("club_name", clubs.slice(i, i + 50));
    if (error) dbFail(error);
    binds.push(...(data || []));
  }
  const byKey = new Map<string, string>(), byName = new Map<string, string[]>();
  binds.forEach((b) => {
    byKey.set(b.club_name + "\u0001" + b.person_key, b.line_user_id);
    const k = b.club_name + "\u0001" + b.full_name;
    byName.set(k, (byName.get(k) || []).concat(b.line_user_id));
  });
  const targets = entries.map((e: Any) => {
    const same = byName.get(e.club + "\u0001" + e.name) || [];
    return { club: e.club, key: e.key, divName: e.divName, name: e.name || e.nickname, nickname: e.nickname || "", uid: byKey.get(e.club + "\u0001" + e.key) || (same.length === 1 ? same[0] : null) };
  });
  return { title: roster.title || "", targets };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function requirePush(deps: Deps, body: Any): Promise<PushDeps> {
  const push = deps.push;
  if (!push || !push.token || !push.password) return fail("PUSH_DISABLED");
  if (String((body && body.pushPassword) || "") !== push!.password) { await sleep(1000); fail("PUSH_AUTH_FAILED"); }   // 故意等 1 秒，降低被猜密碼的速度
  return push!;
}

// 驗證 LINE Webhook 簽章：x-line-signature＝以 Channel secret 對「原始內容」做 HMAC-SHA256 再 base64（逐字比對，不提早結束）
export async function verifyLineSignature(secret: string, raw: string, sig: string): Promise<boolean> {
  if (!secret || !sig) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw)));
  const want = btoa(String.fromCharCode(...mac));
  if (want.length !== sig.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ sig.charCodeAt(i);
  return diff === 0;
}

// 行事曆的社友動作需要的報名資料（名單、家人、社友庫、統計、手機報名寫入）。LINE 頁面與聊天室報名共用。
function calReg(deps: Deps) {
  let cachedFull: Any = null;
  let cached: Any = null;      // 同一次請求內只讀一次報名資料（月曆一次可能有很多個對應活動）
  return {
    roster: async (eventKey: string) => {
      if (!cached) cached = await loadState(deps, false);
      const roster = Core.buildRoster(cached, eventKey);
      return { ok: !!roster.ok, title: roster.title || "", persons: roster.persons || [], isPels: !!roster.isPels };
    },
    // 家人＝社友庫裡互為寶(尊)眷的人（與 LINE 報到的同行家人同一套規則，見 familyKeys）
    family: async (club: string, key: string, name: string) => {
      if (!cachedFull) cachedFull = await loadState(deps, true);
      const list: Any[] = Array.isArray(cachedFull.members[club]) ? cachedFull.members[club] : [];
      const keys = familyKeys(list, key, name);
      return list.filter((m) => m && m.name && keys.includes(personKey(m))).map((m) => ({ key: personKey(m), name: m.name, nickname: m.nickname || "", role: m.role || "" }));
    },
    members: async (club: string) => {
      if (!cachedFull) cachedFull = await loadState(deps, true);
      return Array.isArray(cachedFull.members[club]) ? cachedFull.members[club] : [];
    },
    stats: statDeps(deps),
    self: selfDeps(deps, () => { cached = null; cachedFull = null; }),       // 寫入後，這次請求稍後再讀名單要讀新的
  };
}

// LINE 官方帳號的 Webhook（簽章已在 index.ts 驗證過）：聊天室傳「行事曆／今天／明天／本週」→ 回覆本人的行程卡片。
// 其他訊息與事件一律不處理（交給官方帳號原本的自動回應）。一個事件失敗不影響其他事件；回傳處理結果（給測試與紀錄用）。
export async function handleWebhook(events: Any[], deps: Deps): Promise<{ replied: number; skipped: number }> {
  let replied = 0, skipped = 0;
  for (const ev of Array.isArray(events) ? events : []) {
    try {
      const isText = !!ev && ev.type === "message" && ev.message && ev.message.type === "text";
      const isPost = !!ev && ev.type === "postback" && ev.postback && /^reg:/.test(String(ev.postback.data || ""));
      if ((!isText && !isPost) || !ev.replyToken) { skipped++; continue; }
      const range = isText ? parseAgendaKeyword(ev.message.text) : null;
      const want = isText && !range ? parseRegisterText(ev.message.text) : null;      // 「幫我報名○○」
      if (!range && !want && !isPost) { skipped++; continue; }
      if (!deps.reply || !deps.liffId) { console.error("聊天室回覆未設定（缺 token 或 LINE_LIFF_ID）"); skipped++; continue; }
      const uid = ev.source && ev.source.type === "user" ? String(ev.source.userId || "") : "";
      if (!uid) { skipped++; continue; }                     // 群組、多人聊天室不回（不知道是誰）
      const b = await getBinding(deps, uid);
      const me = b ? { club: b.club, key: b.key, name: b.name, nickname: b.nickname } : null;
      let messages: Any[] | null;
      if (range) messages = await agendaReply(deps.admin, me, range, deps.liffId);
      else {
        // 以這位社友的身分走「手機報名」同一條路，規則（截止、未開放、已繳費…）完全相同
        const reg = calReg(deps);
        const call = (action: string, body: Any) => calMember(action, body, deps.admin, me, reg);
        messages = isPost ? await registerPostback({ admin: deps.admin, me, data: String(ev.postback.data), liffId: deps.liffId, call })
          : await registerReply({ admin: deps.admin, me, query: want!.query, companion: want!.companion, liffId: deps.liffId, call });
      }
      if (!messages) { skipped++; continue; }
      await deps.reply(String(ev.replyToken), messages);
      replied++;
    } catch (e) { console.error("聊天室回覆失敗", (e && (e as Any).message) || e); skipped++; }
  }
  return { replied, skipped };
}

export async function handle(body: Any, deps: Deps): Promise<Any> {
  const action = String((body && body.action) || "");

  // ---------- LINE 推播（活動主委用；以「推播密碼」確認，沒有開放的地區一律拒絕） ----------
  if (action === "push_status") {
    return { ok: true, enabled: !!(deps.push && deps.push.token && deps.push.password) };
  }
  if (action === "push_preview" || action === "push_send" || action === "push_history") {
    const push = await requirePush(deps, body);
    const eventKey = String(body.eventKey || "");
    if (action === "push_history") {
      const { data, error } = await deps.admin.from("line_push_log").select("sent_at,sender,message,target_count,sent_count,failed_count,unbound_count,filter").eq("event_key", eventKey).order("sent_at", { ascending: false }).limit(10);
      if (error) dbFail(error);
      return { ok: true, history: (data || []).map((h: Any) => ({ sent_at: h.sent_at, sender: h.sender, message: h.message, target_count: h.target_count, sent_count: h.sent_count, failed_count: h.failed_count, unbound_count: h.unbound_count, filter_all: !!(h.filter && h.filter.audience === "all_friends") })) };
    }
    // ---- 對象是「官方帳號的所有好友」（不管有沒有報名、有沒有綁定）：例如年會，希望所有社友都來 ----
    if (body.filter && body.filter.audience === "all_friends") {
      const roster = Core.buildRoster(await loadState(deps, false), eventKey);
      if (!roster.ok) fail(roster.reason === "apportionment" ? "EVENT_NO_CHECKIN" : "EVENT_NOT_FOUND");
      let friends: number | null = null;
      try { friends = await push.friends(); } catch (_e) { friends = null; }
      if (action === "push_preview") {
        let quota = null;
        try { quota = await push.quota(); } catch (_e) { quota = null; }
        return { ok: true, audience: "all_friends", title: roster.title || "", friends, quota };
      }
      const msg = String(body.message || "").trim();
      if (!msg) fail("PUSH_EMPTY_MESSAGE");
      if (msg.length > 1000) fail("PUSH_MESSAGE_TOO_LONG");
      // 群發給所有好友時，每個人收到的內容一模一樣，系統也不知道對方是誰，所以不能用個人化的代換字
      if (msg.includes("{姓名}") || msg.includes("{社名}")) fail("PUSH_NO_PERSONAL");
      const prev = await deps.admin.from("line_push_log").select("message,sent_at").eq("event_key", eventKey).order("sent_at", { ascending: false }).limit(1);
      if (prev.error) dbFail(prev.error);
      if (prev.data && prev.data[0] && prev.data[0].message === msg && Date.now() - Date.parse(prev.data[0].sent_at) < 60_000) fail("PUSH_DUPLICATE");
      let okSend = true;
      try { await push.broadcast(msg.split("{活動名稱}").join(roster.title || "")); } catch (_e) { okSend = false; }
      const n = friends === null ? 0 : friends;
      const lg = await deps.admin.from("line_push_log").insert({ event_key: eventKey, sender: String(body.sender || "").slice(0, 60) || null, filter: { audience: "all_friends" }, message: msg, target_count: n, sent_count: okSend ? n : 0, failed_count: okSend ? 0 : Math.max(n, 1), unbound_count: 0 });
      if (lg.error) console.error("推播紀錄寫入失敗", lg.error.message);
      if (!okSend) fail("PUSH_BROADCAST_FAILED");
      return { ok: true, audience: "all_friends", friends };
    }
    const sel = await selectPushTargets(deps, eventKey, body.filter);
    const bound = sel.targets.filter((t: Any) => t.uid);
    const unbound = sel.targets.filter((t: Any) => !t.uid);
    if (action === "push_preview") {
      let quota = null;
      try { quota = await push.quota(); } catch (_e) { quota = null; }
      return { ok: true, title: sel.title, total: sel.targets.length, bound: bound.length, unbound: unbound.slice(0, 500).map((t: Any) => ({ club: t.club, name: t.name })), quota };
    }
    // ---- push_send ----
    const message = String(body.message || "").trim();
    if (!message) fail("PUSH_EMPTY_MESSAGE");
    if (message.length > 1000) fail("PUSH_MESSAGE_TOO_LONG");
    if (!bound.length) fail("PUSH_NO_TARGET");
    // 防止連點：同一個活動 60 秒內送過一模一樣的訊息就擋下
    const last = await deps.admin.from("line_push_log").select("message,sent_at").eq("event_key", eventKey).order("sent_at", { ascending: false }).limit(1);
    if (last.error) dbFail(last.error);
    if (last.data && last.data[0] && last.data[0].message === message && Date.now() - Date.parse(last.data[0].sent_at) < 60_000) fail("PUSH_DUPLICATE");
    const base = message.split("{活動名稱}").join(sel.title);
    const personal = base.includes("{姓名}") || base.includes("{社名}");
    // 同一個 LINE 帳號只收一則
    const seen = new Set<string>();
    const list = bound.filter((t: Any) => (seen.has(t.uid) ? false : (seen.add(t.uid), true)));
    let sent = 0, failed = 0;
    const got: Any[] = [];      // 真的送出去的人（記進 calendar_push_sent，讓「各社活動提醒」同一天不再重複提醒同一個活動）
    if (personal) {
      // 內容含個人化變數：一人一則，分批同時送出
      for (let i = 0; i < list.length; i += 8) {
        await Promise.all(list.slice(i, i + 8).map(async (t: Any) => {
          try { await push.send([t.uid], base.split("{姓名}").join(t.name).split("{社名}").join(t.club)); sent++; got.push(t); } catch (_e) { failed++; }
        }));
      }
    } else {
      for (let i = 0; i < list.length; i += 500) {
        const chunk = list.slice(i, i + 500);
        try { await push.send(chunk.map((t: Any) => t.uid), base); sent += chunk.length; got.push(...chunk); } catch (_e) { failed += chunk.length; }
      }
    }
    const log = await deps.admin.from("line_push_log").insert({ event_key: eventKey, sender: String(body.sender || "").slice(0, 60) || null, filter: body.filter || {}, message, target_count: sel.targets.length, sent_count: sent, failed_count: failed, unbound_count: unbound.length });
    if (log.error) console.error("推播紀錄寫入失敗", log.error.message);
    // 記下「今天（台灣日期）這個活動推給了誰」。資料表還沒建立或寫入失敗都不影響這次推播
    try {
      const day = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
      const rows = got.filter((t: Any) => t.club && t.key).map((t: Any) => ({ sent_day: day, event_ref: eventKey, club_name: t.club, person_key: t.key, source: "chair" }));
      for (let i = 0; i < rows.length; i += 500) {
        const r2 = await deps.admin.from("calendar_push_sent").upsert(rows.slice(i, i + 500), { onConflict: "sent_day,event_ref,club_name,person_key", ignoreDuplicates: true });
        if (r2.error) { console.error("推播對象紀錄寫入失敗", r2.error.message); break; }
      }
    } catch (e) { console.error("推播對象紀錄寫入失敗", (e as Error).message); }
    return { ok: true, total: sel.targets.length, sent, failed, unbound: unbound.length };
  }

  // ---------- 執秘：查看／解除本社的 LINE 綁定（用該社的登入密碼確認，與報名系統本身的防護程度相同） ----------
  if (action === "club_bindings" || action === "club_unbind" || action === "club_bind_transfer") {
    const club = String(body.club || "");
    const state = await loadState(deps, true);
    checkClubPassword(deps, state, club, body.clubPassword);
    const listOf = (c: string): Any[] => Array.isArray((state.members || {})[c]) ? state.members[c] : [];
    const inDb = (c: string, key: string) => listOf(c).some((m: Any) => m && m.name && personKey(m) === key);
    if (action === "club_unbind") {
      const { error } = await deps.admin.from("line_bindings").delete().eq("club_name", club).eq("person_key", String(body.personKey || ""));
      if (error) dbFail(error);
    }
    // 社友換社：把他留在舊社的 LINE 綁定接到本社（他不必重新綁定）。條件與「改名搬移」同樣保守：
    // 本社社友庫有這個人且還沒綁定、舊綁定的姓名相同、而且舊社的社友庫已經沒有那個名字（所以不能把別社現有社友的 LINE 拉過來）。
    if (action === "club_bind_transfer") {
      const newKey = String(body.personKey || ""), fromClub = String(body.fromClub || ""), fromKey = String(body.fromKey || "");
      const m = listOf(club).find((x: Any) => x && x.name && personKey(x) === newKey);
      if (!m || !fromClub || fromClub === club) fail("BAD_REQUEST");
      const src = await deps.admin.from("line_bindings").select("line_user_id,full_name").eq("club_name", fromClub).eq("person_key", fromKey).maybeSingle();
      if (src.error) dbFail(src.error);
      if (!src.data) fail("TRANSFER_NOT_FOUND");
      if (String(src.data.full_name || "") !== String(m.name) || inDb(fromClub, fromKey)) fail("TRANSFER_NOT_ALLOWED");
      const taken = await deps.admin.from("line_bindings").select("line_user_id").eq("club_name", club).eq("person_key", newKey).maybeSingle();
      if (taken.error) dbFail(taken.error);
      if (taken.data) fail("NAME_TAKEN");
      const up = await deps.admin.from("line_bindings").update({ club_name: club, person_key: newKey, full_name: m.name, nickname: m.nickname || "" }).eq("line_user_id", src.data.line_user_id).eq("club_name", fromClub);
      if (up.error) dbFail(up.error);
      // 屬於他個人的東西跟著走：私人行程、手機行事曆訂閱。舊社的出席、報名等紀錄留在舊社（那是舊社的歷史）。失敗只記錄，不影響綁定
      const pv = await deps.admin.from("calendar_events").update({ club_name: club, owner_key: newKey }).eq("layer", "private").eq("club_name", fromClub).eq("owner_key", fromKey);
      if (pv.error) console.error("換社：私人行程沒有搬成功", pv.error.code || "");
      const ic = await deps.admin.from("calendar_ics").update({ club_name: club, person_key: newKey }).eq("club_name", fromClub).eq("person_key", fromKey);
      if (ic.error) console.error("換社：行事曆訂閱沒有搬成功", ic.error.code || "");
    }
    const { data, error } = await deps.admin.from("line_bindings").select("person_key,full_name,nickname,display_name,bound_at").eq("club_name", club).order("bound_at");
    if (error) dbFail(error);
    // 可以接過來的綁定：本社還沒綁定的社友，在別社留有「同姓名、而且那一社社友庫已經沒有他」的綁定
    const bound = new Set((data || []).map((r: Any) => r.person_key));
    const free = listOf(club).filter((x: Any) => x && x.name && !bound.has(personKey(x)));
    let incoming: Any[] = [];
    if (free.length) {
      const o = await deps.admin.from("line_bindings").select("club_name,person_key,full_name,nickname,display_name").in("full_name", [...new Set(free.map((x: Any) => String(x.name)))]).neq("club_name", club);
      if (o.error) console.error("讀取可接過來的綁定失敗", o.error.code || "");
      const used = new Set<string>();
      for (const r of (o.data || []) as Any[]) {
        if (r.club_name === club || inDb(r.club_name, r.person_key)) continue;
        const cands = free.filter((x: Any) => x.name === r.full_name && !used.has(personKey(x)));
        const mm = cands.find((x: Any) => (x.nickname || "") === (r.nickname || "")) || cands[0];      // 同姓名有好幾位時，先配 Nick Name 也相同的
        if (!mm) continue;
        used.add(personKey(mm));
        incoming.push({ key: personKey(mm), name: mm.name, nickname: mm.nickname || "", fromClub: r.club_name, fromKey: r.person_key, fromNickname: r.nickname || "", displayName: r.display_name || "" });
      }
    }
    // 不回傳 LINE 使用者代碼
    return { ok: true, incoming, bindings: (data || []).map((r: Any) => ({ key: r.person_key, name: r.full_name, nickname: r.nickname, displayName: r.display_name || "", boundAt: r.bound_at })) };
  }

  // ---------- 執秘：社費推播（把每位社友自己的社費明細用 LINE 推給他）。開放與否沿用行事曆後台 ④-2；用社的登入密碼確認 ----------
  if (action === "club_dues_status" || action === "club_dues_get" || action === "club_dues_send") {
    const club = String(body.club || "");
    const state = await loadState(deps, true);
    checkClubPassword(deps, state, club, body.clubPassword);
    return await handleDues(action, body, {
      admin: deps.admin, club, core: Core, fail,
      members: Array.isArray((state.members || {})[club]) ? state.members[club] : [],
      send: deps.push && deps.push.token && deps.push.sendMessages ? deps.push.sendMessages : undefined,
    });
  }

  // ---------- 全球獎助金查詢（資料在共用專案 Rotary-Shared，只讀）。用社的登入密碼確認後才回傳（含聯絡人姓名與 Email） ----------
  if (action.startsWith("grants_")) {
    const club = String(body.club || "");
    const state = await loadState(deps, true);
    checkClubPassword(deps, state, club, body.clubPassword);
    return await handleGrants(action, body, { shared: deps.shared || null, fail });
  }

  // ---------- 活動照片找人・大頭照 ----------
  // 由執秘統一建置（社的登入密碼）：名單、上傳（要確認已取得本人同意；不通知本人）、看某一個人的照片、刪除。社友不在 LINE 自己上傳。
  if (action.startsWith("photo_desk_")) {
    const club = String(body.club || "");
    const state = await loadState(deps, true);
    checkClubPassword(deps, state, club, body.clubPassword);
    // 活動照片：貼自己社的資料夾連結、看本社比對結果（只有誰幾張）、發送通知。地區的活動只看得到、不能動
    if (action.startsWith("photo_desk_job_")) return await photoJobs(action.slice("photo_desk_job_".length), body, jobCtx(deps), club, `報名系統（${club}）`);
    return await photoDesk(action, body, photoCtx(deps), club, Array.isArray((state.members || {})[club]) ? state.members[club] : []);
  }
  // 行事曆後台（後台密碼）：逐社開放，預設全部關閉。
  if (action.startsWith("photo_admin_")) {
    if (!deps.calendarAdminPassword) fail("CAL_ADMIN_DISABLED");
    if (String(body.adminPassword || "") !== deps.calendarAdminPassword) { await sleep(1000); fail("CAL_ADMIN_AUTH_FAILED"); }
    // 活動照片：地區管理者貼的連結＝比對所有開放的社
    if (action.startsWith("photo_admin_job_")) return await photoJobs(action.slice("photo_admin_job_".length), body, jobCtx(deps), undefined, "行事曆後台");
    const names = ((await loadState(deps, false)).divisionsData || []).flatMap((d: Any) => (d.clubs || []).map((c: Any) => String(c.name)));
    return await photoAdmin(action, body, photoCtx(deps), names);
  }

  // ---------- 社刊 ----------
  // 貴賓（不用登入、不用密碼）：只憑猜不到的貴賓代碼讀那一期已發行的社刊（社友閱讀頁上的 QR Code）。
  if (action === "bulletin_guest") return await bulletinGuest(body, { admin: deps.admin, fail });
  // 執秘（社的登入密碼）：編輯草稿、上傳圖片、發行。只能動自己社的。逐社開放由 bulletin.ts 把關。
  if (action.startsWith("bulletin_desk_")) {
    const club = String(body.club || "");
    const state = await loadState(deps, true);
    checkClubPassword(deps, state, club, body.clubPassword);
    return await bulletinDesk(action, body, { admin: deps.admin, fail, ai: deps.bulletinAi }, club);
  }
  // 行事曆後台（後台密碼）：逐社開放社刊與 AI 整理，預設全部關閉。
  if (action.startsWith("bulletin_admin_")) {
    if (!deps.calendarAdminPassword) fail("CAL_ADMIN_DISABLED");
    if (String(body.adminPassword || "") !== deps.calendarAdminPassword) { await sleep(1000); fail("CAL_ADMIN_AUTH_FAILED"); }
    const names = ((await loadState(deps, false)).divisionsData || []).flatMap((d: Any) => (d.clubs || []).map((c: Any) => String(c.name)));
    return await bulletinAdmin(action, body, { admin: deps.admin, fail }, names);
  }

  // ---------- 司儀稿（另一個網站；這裡只管「哪些社開放」與發入場券）----------
  // 司儀稿系統的伺服器呼叫（不用密碼）：兌換入場券、查某社有沒有開放。
  if (action === "mc_ticket_use" || action === "mc_club_status" || action === "mc_usage_ticket_use") return await mcPublic(action, body, { admin: deps.admin, fail });
  // 司儀（社的登入密碼）：查本社有沒有開放、拿一張入場券。
  if (action.startsWith("mc_desk_")) {
    const club = String(body.club || "");
    const state = await loadState(deps, true);
    checkClubPassword(deps, state, club, body.clubPassword);
    return await mcDesk(action, body, { admin: deps.admin, fail }, club);
  }
  // 行事曆後台（後台密碼）：逐社開放司儀稿、每月 AI 次數上限，預設全部關閉。
  if (action.startsWith("mc_admin_")) {
    if (!deps.calendarAdminPassword) fail("CAL_ADMIN_DISABLED");
    if (String(body.adminPassword || "") !== deps.calendarAdminPassword) { await sleep(1000); fail("CAL_ADMIN_AUTH_FAILED"); }
    const names = ((await loadState(deps, false)).divisionsData || []).flatMap((d: Any) => (d.clubs || []).map((c: Any) => String(c.name)));
    return await mcAdmin(action, body, { admin: deps.admin, fail, usage: deps.mcUsage }, names);
  }

  // 運算程式（GitHub）比對完成後呼叫：通知系統管理者去按「發送通知」。用排程密碼（calendar_settings.cron_secret）把關
  if (action === "photo_job_done") {
    const { data, error } = await deps.admin.from("calendar_settings").select("value").eq("key", "cron_secret").maybeSingle();
    const secret = !error && data ? String(data.value || "") : "";
    if (!secret || String(body.secret || "") !== secret) { await sleep(1000); fail("CAL_CRON_AUTH_FAILED"); }
    return await photoJobDone(jobCtx(deps), body.id);
  }

  // ---------- 執秘：社友改名後，把他名下的紀錄（LINE 綁定、行事曆身分、私人行程、出席…）搬到新名字 ----------
  // 用社的登入密碼確認（與上面的綁定名單同一做法）。把關：新名字要真的在社友庫、舊名字要已經不在社友庫、
  // 兩個名字不能各自都綁了 LINE（那是兩個不同的人）。真正的搬移在資料庫函式 member_rename_move（一筆交易）。
  if (action === "club_member_rename") {
    const club = String(body.club || "");
    const state = await loadState(deps, true);
    checkClubPassword(deps, state, club, body.clubPassword);
    const oldKey = String(body.oldKey || ""), newKey = String(body.newKey || "");
    const list: Any[] = Array.isArray((state.members || {})[club]) ? state.members[club] : [];
    const target = list.find((m: Any) => personKey(m) === newKey);
    if (!oldKey || !newKey || oldKey === newKey || !target || !target.name || list.some((m: Any) => personKey(m) === oldKey)) fail("MEMBER_RENAME_INVALID");
    const { data, error } = await deps.admin.rpc("member_rename_move", { p_club: club, p_old: oldKey, p_new: newKey, p_name: target.name, p_nick: target.nickname || "" });
    if (error) {
      if (/MEMBER_RENAME_CONFLICT/.test(error.message || "")) fail("MEMBER_RENAME_CONFLICT");
      if (/MEMBER_RENAME_BAD_INPUT/.test(error.message || "")) fail("MEMBER_RENAME_INVALID");
      dbFail(error);
    }
    return { ok: true, moved: data || {} };
  }

  // ---------- 以下都要先向 LINE 驗證身分 ----------
  // 行事曆（階段 1）：後台動作用後台密碼；社友動作要先向 LINE 驗證並查出綁定的社友
  // 總監每日推播：由資料庫排程（pg_cron）每天晚上 8 點呼叫。用存在資料庫裡的排程密碼（calendar_settings.cron_secret）把關。
  // 推播只需要官方帳號的 token（不需要推播密碼，因為收件人只有後台指定的總監與總監秘書）。
  if (action === "cal_cron_digest") {
    try {
      const { data, error } = await deps.admin.from("calendar_settings").select("value").eq("key", "cron_secret").maybeSingle();
      if (error) fail("CAL_TABLE_MISSING");
      const secret = data ? String(data.value || "") : "";
      if (!secret || String(body.secret || "") !== secret) { await sleep(1000); fail("CAL_CRON_AUTH_FAILED"); }
      const send = deps.push && deps.push.token && deps.push.sendMessages ? deps.push.sendMessages : null;
      if (!send) fail("PUSH_DISABLED");
      const liffId = String(body.liffId || "");
      if (!/^[\w-]{5,80}$/.test(liffId)) fail("BAD_REQUEST");
      let st: Any = null;      // 判斷總監是否已被正式報名：同一次推播只讀一次報名資料
      const reg = { roster: async (eventKey: string) => { if (!st) st = await loadState(deps, false); const ro = Core.buildRoster(st, eventKey); return { ok: !!ro.ok, title: ro.title || "", persons: ro.persons || [], isPels: !!ro.isPels }; } };
      const r = await governorDigest(deps.admin, { liffId, send: send!, reg });
      // 順便檢查有沒有「結束滿一週、還沒備份」的活動，提醒系統管理者（失敗不影響總監推播）
      try { const br = await backupReminder(deps.admin, { stats: statDeps(deps), send: send! }); (r as Any).backup = { due: br.due.length, sent: br.sent }; if (br.due.length) console.log("備份提醒", JSON.stringify({ due: br.due.map((e: Any) => e.subName), sent: br.sent })); }
      catch (e) { console.error("備份提醒失敗", (e as Error).message); }
      console.log("總監每日推播", JSON.stringify({ day: r.day, sent: r.sent, governors: (r.governors || []).map((g: Any) => ({ events: g.events.length, recipients: g.recipients.map((x: Any) => x.status) })) }));
      return r;
    } catch (e) { if (e instanceof CalError) fail(e.code); throw e; }
  }
  // 各社活動提醒：排程每個整點呼叫一次，只處理「已開放、而且設定的時間＝現在這個整點」的社（同樣用排程密碼把關）
  if (action === "cal_cron_club_remind") {
    try {
      const { data, error } = await deps.admin.from("calendar_settings").select("value").eq("key", "cron_secret").maybeSingle();
      if (error) fail("CAL_TABLE_MISSING");
      const secret = data ? String(data.value || "") : "";
      if (!secret || String(body.secret || "") !== secret) { await sleep(1000); fail("CAL_CRON_AUTH_FAILED"); }
      const send = deps.push && deps.push.token && deps.push.sendMessages ? deps.push.sendMessages : null;
      if (!send) fail("PUSH_DISABLED");
      const liffId = String(body.liffId || "");
      if (!/^[\w-]{5,80}$/.test(liffId)) fail("BAD_REQUEST");
      let st: Any = null;
      const reg = { roster: async (eventKey: string) => { if (!st) st = await loadState(deps, false); const ro = Core.buildRoster(st, eventKey); return { ok: !!ro.ok, title: ro.title || "", persons: ro.persons || [], isPels: !!ro.isPels }; } };
      const r = await clubReminder(deps.admin, { liffId, send: send!, reg });
      if (r.clubs.length) console.log("各社活動提醒", JSON.stringify({ day: r.day, hour: r.hour, sent: r.sent, clubs: r.clubs.map((c: Any) => ({ club: c.club, events: c.events.length, status: c.recipients.map((x: Any) => x.status) })) }));
      return { ok: true, day: r.day, hour: r.hour, sent: r.sent, clubs: r.clubs.length };
    } catch (e) { if (e instanceof CalError) fail(e.code); throw e; }
  }
  if (action.startsWith("cal_admin_")) {
    try {
      return await calAdmin(action, body, {
        admin: deps.admin, password: deps.calendarAdminPassword || "",
        sendLine: deps.push && deps.push.token && deps.push.sendMessages ? deps.push.sendMessages : undefined,
        members: async () => (await loadState(deps, true)).members,
        reg: { roster: async (eventKey: string) => { const ro = Core.buildRoster(await loadState(deps, false), eventKey); return { ok: !!ro.ok, title: ro.title || "", persons: ro.persons || [], isPels: !!ro.isPels }; }, stats: statDeps(deps) },
        statEvents: () => statDeps(deps).events(),
        clubInfos: async () => ((await loadState(deps, false)).divisionsData || []).flatMap((d: Any) => (d.clubs || []).map((c: Any) => ({ name: c.name, division: d.name || `第 ${d.id} 分區`, code: c.code || "" }))),
      });
    } catch (e) { if (e instanceof CalError) fail(e.code); throw e; }
  }
  // 報名系統裡的行事曆管理（電腦版，不經 LINE）：後台密碼或社的登入密碼
  if (action.startsWith("cal_desk_")) {
    try {
      return await calDesk(action, body, {
        admin: deps.admin, password: deps.calendarAdminPassword || "",
        checkClub: async (club: string, password: string) => {
          try { checkClubPassword(deps, await loadState(deps, true), club, password); }
          catch (e) { await sleep(1000); throw e; }      // 密碼錯誤故意慢 1 秒
        },
        roster: async (eventKey: string) => {
          const roster = Core.buildRoster(await loadState(deps, false), eventKey);
          return { ok: !!roster.ok, title: roster.title || "", persons: roster.persons || [], isPels: !!roster.isPels };
        },
        members: async (club: string) => { const all = (await loadState(deps, true)).members || {}; return Array.isArray(all[club]) ? all[club] : []; },
        // 主委：appAuthData.eventChairs 以「大類id」（整個大類）或「大類id::子活動名稱」（單一子活動）為 key，值是社名陣列
        isChair: async (club: string, eventKey: string) => {
          const chairs = ((await loadState(deps, true)).auth || {}).eventChairs || {};
          const catId = eventKey.split("::")[0];
          return [chairs[catId], chairs[eventKey]].some((a) => Array.isArray(a) && a.includes(club));
        },
        hosted: hostedDeps(deps),
      });
    } catch (e) { if (e instanceof CalError) fail(e.code); throw e; }
  }
  const user = await deps.verify(String((body && body.idToken) || ""));
  // 社刊（社友在 LINE 閱讀）：只能讀自己綁定的那一社、已發行的社刊。執秘與後台的動作在上面已經處理完，不會走到這裡
  if (action.startsWith("bulletin_")) {
    const b = await getBinding(deps, user.sub);
    if (!b) fail("NOT_BOUND");
    return await bulletinMember(action, body, { admin: deps.admin, fail }, b!.club);
  }
  if (action.startsWith("cal_")) {
    try {
      const b = await getBinding(deps, user.sub);
      const reg = calReg(deps);
      return await calMember(action, body, deps.admin, b ? { club: b.club, key: b.key, name: b.name, nickname: b.nickname } : null, reg);
    } catch (e) { if (e instanceof CalError) fail(e.code); throw e; }
  }

  // 社友在 LINE 看自己的活動照片（只有自己與沒綁 LINE 的寶尊眷）、回答「這是您嗎」
  if (action === "photo_my" || action === "photo_my_answer") {
    const b = await getBinding(deps, user.sub);
    if (!b) fail("NOT_BOUND");
    return await photoMine(action, body, jobCtx(deps), { club: b!.club, key: b!.key, name: b!.name });
  }

  if (action === "init") {
    const state = await loadState(deps, true);
    const binding = await getBinding(deps, user.sub);
    const res: Any = {
      ok: true, displayName: user.name, binding,
      divisions: (state.divisionsData || []).map((d: Any) => ({ name: d.name || `第 ${d.id} 分區`, clubs: (d.clubs || []).map((c: Any) => c.name) })).filter((d: Any) => d.clubs.length),
    };
    if (body.eventKey) res.event = (await eventView(deps, state, String(body.eventKey), binding)).out;
    return res;
  }

  if (action === "members") {
    const club = String(body.club || "");
    const state = await loadState(deps, true);
    const { data, error } = await deps.admin.from("line_bindings").select("person_key").eq("club_name", club);
    if (error) dbFail(error);
    const taken = new Set((data || []).map((r: Any) => r.person_key));
    // 顯示順序：P（社長）→ S（秘書）→ Nick Name，寶尊眷跟在社友下方（與報名系統社友庫同一套規則）
    const list = Core.sortMembers((Array.isArray(state.members[club]) ? state.members[club] : []).filter((m: Any) => m && m.name))
      .map((m: Any) => ({ key: personKey(m), name: m.name, nickname: m.nickname || "", role: m.role || "", taken: taken.has(personKey(m)) }));
    return { ok: true, members: list };
  }

  if (action === "bind") {
    const club = String(body.club || ""), key = String(body.personKey || "");
    const state = await loadState(deps, true);
    const member = (Array.isArray(state.members[club]) ? state.members[club] : []).find((m: Any) => m && m.name && personKey(m) === key);
    if (!member) fail("MEMBER_NOT_FOUND");      // 只能綁社友庫裡的人，不接受自由輸入
    if (await getBinding(deps, user.sub)) fail("ALREADY_BOUND");
    const { error } = await deps.admin.from("line_bindings").insert({ line_user_id: user.sub, club_name: club, person_key: key, full_name: member.name, nickname: member.nickname || "", display_name: user.name || null });
    if (error) {
      if (error.code === "23505" || /duplicate key/i.test(error.message || "")) {
        // 可能是這個名字被別人綁走，也可能是自己同時送了兩次
        const again = await getBinding(deps, user.sub);
        if (again && again.club === club && again.key === key) return { ok: true, binding: again };
        fail(again ? "ALREADY_BOUND" : "NAME_TAKEN");
      }
      dbFail(error);
    }
    return { ok: true, binding: await getBinding(deps, user.sub) };
  }

  if (action === "unbind_self") {
    const { error } = await deps.admin.from("line_bindings").delete().eq("line_user_id", user.sub);
    if (error) dbFail(error);
    return { ok: true, binding: null };
  }

  if (action === "checkin") {
    const eventKey = String(body.eventKey || "");
    const binding = await getBinding(deps, user.sub);
    if (!binding) fail("NOT_BOUND");
    const state = await loadState(deps, true);
    const view = await eventView(deps, state, eventKey, binding);
    if (!view.out.ok) fail(view.out.reason === "apportionment" ? "EVENT_NO_CHECKIN" : "EVENT_NOT_FOUND");
    if (!view.out.isOpen) fail("CHECKIN_CLOSED");
    if (!view.mine) fail("NOT_REGISTERED");
    const allowed = new Set(view.out.companions.map((c: Any) => c.key));
    const wanted: string[] = (Array.isArray(body.companionKeys) ? body.companionKeys : []).map(String).filter((k: string) => allowed.has(k));
    const targets = [view.mine].concat(view.roster.persons.filter((p: Any) => p.club === binding!.club && wanted.includes(p.key)));
    for (let i = 0; i < targets.length; i++) {
      const p = targets[i];
      const by = i === 0 ? "LINE 自助" : `LINE（${binding!.name} 代）`;
      const { error } = await deps.admin.rpc("line_checkin_mark", { p_event_key: eventKey, p_club: binding!.club, p_person_key: p.key, p_full_name: p.name || p.nickname, p_nickname: p.nickname || "", p_by: by });
      if (error) dbFail(error);
    }
    try { await deps.broadcast(eventKey); } catch (_e) { /* 櫃台會自己抓到 */ }
    const after = await eventView(deps, state, eventKey, binding);
    return { ok: true, binding, event: after.out };
  }

  return fail("BAD_REQUEST");
}
