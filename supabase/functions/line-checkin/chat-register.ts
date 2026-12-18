// 在官方帳號聊天室說「幫我報名松山社的社慶」→ 回一張活動卡片，卡片上有「確認報名」按鈕（使用者 2026-12-18 決定的 C 方案）。
//
// - 不用 AI：訊息裡有「報名」，再用活動名稱比對（規則在 parseRegisterText／matchScore）。
// - 先找「這個人在行事曆上看得到、而且可以報名」的活動（eventsOfPerson；私人行程不算）；找不到才找別分區的「社慶」
//   （使用者 2026-12-18 決定：社慶不限分區，說得出社名就能報；聯合例會只限同分區）。
// - 卡片只是提議；真的報名要本人按「確認報名」（postback）。報名走的是手機報名同一條路（cal_rsvp_status／cal_rsvp_set），
//   所以截止、尚未開放、已繳費鎖住、PELS 只能執秘報名這些規則都相同。
// - 帶寶尊眷、取消報名：請按「看詳情」到活動頁處理（聊天室只幫本人報名）。
import { digestTimeText, eventsOfPerson } from "./calendar.ts";
import { HOSTED_NAME } from "./hosted.ts";

// deno-lint-ignore no-explicit-any
type Any = any;
export type ChatMe = { club: string; key: string; name: string; nickname?: string };
// call＝以這位社友的身分呼叫行事曆的動作；失敗時丟出帶 code 的錯誤
export type ChatCall = (action: string, body: Any) => Promise<Any>;

const half = (s: string) => String(s || "").replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
// 比對用：去掉空白、標點、括號、「扶輪」「的」，英文小寫
const norm = (s: string) => half(s).toLowerCase().replace(/扶輪/g, "").replace(/[\s　的，,。．.、！!？?～~：:；;「」『』（）()［］\[\]【】《》〈〉<>\-－—_/／\\|｜"'“”‘’]/g, "");
const NOT_REGISTER = /取消|不報|不要報|怎麼|怎樣|如何|哪裡|誰|名單|狀況|截止|費用|多少|退費|有沒有|是否已|了沒/;
const COMPANION = /(和|跟|與|帶|還有|及)?我?(的)?(太太|夫人|先生|老公|老婆|寶眷|尊眷|寶尊眷|眷屬|家人|小孩|孩子|朋友)(一起|一同)?|一起|一同|兩位|二位|兩個人|二個人|[2-9２-９]位|[+＋]\s*[1-9１-９]/g;

// 是不是「幫我報名○○」這類的話。不是＝null；是＝{ query: 去掉客套話之後的活動關鍵字（可能是空字串）, companion: 有提到要帶人 }
export function parseRegisterText(text: string): { query: string; companion: boolean } | null {
  const raw = half(String(text || "")).trim();
  if (!raw || raw.length > 40 || !raw.includes("報名") || NOT_REGISTER.test(raw)) return null;
  const companion = new RegExp(COMPANION.source).test(raw);
  let t = raw.replace(COMPANION, "").replace(/報名|參加|一下|活動|謝謝|感謝|拜託|嗎|嘛|吧|喔|哦|呢|啊/g, "");
  t = norm(t);
  for (let i = 0; i < 6; i++) t = t.replace(/^(請問|請|麻煩|可不可以|可以|可否|能不能|能否|是否|幫忙|幫我|幫|我要|我想|想要|我|要|想)/, "");
  return { query: t, companion };
}

// 關鍵字和活動名稱有多像：0～1。整段包含＝1；否則看關鍵字的「連續兩個字」有多少出現在名稱裡
export function matchScore(query: string, title: string): number {
  const q = norm(query), t = norm(title);
  if (!q || !t) return 0;
  if (t.includes(q)) return 1;
  if (q.length < 2) return 0;
  let hit = 0;
  for (let i = 0; i < q.length - 1; i++) if (t.includes(q.slice(i, i + 2))) hit++;
  return hit / (q.length - 1);
}

const DAY = 86400_000, RANGE_DAYS = 200, MAX_CARDS = 5;
const ymd = (ms: number) => new Date(ms + 8 * 3600_000).toISOString().slice(0, 10);
const WD = ["日", "一", "二", "三", "四", "五", "六"];
const money = (n: Any) => "NT$ " + (Number(n) || 0).toLocaleString("en-US");
const canRegister = (e: Any) => e && e.layer !== "private" && e.status !== "cancelled" && (e.registration_key || e.rsvp_enabled);
function whenText(e: Any): string {
  const day = ymd(Date.parse(e.start_at)), [y, m, d] = day.split("-").map(Number);
  return `${y}/${m}/${d}（${WD[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}）${digestTimeText(e, day)}`;
}
const detailUri = (liffId: string, e: Any) => `https://liff.line.me/${liffId}?p=calendar&ev=${encodeURIComponent(String(e.id))}&d=${ymd(Date.parse(e.start_at))}`;

// 這個人現在能不能在聊天室直接報名這場活動；不能的話 note 說明原因
async function stateOf(e: Any, call: ChatCall): Promise<{ can: boolean; sports: boolean; note: string; fee: string; deadline: string; guests: string[] }> {
  const out = { can: false, sports: false, note: "", fee: "", deadline: "", guests: [] as string[] };
  let s: Any;
  try { s = await call("cal_rsvp_status", { id: e.id, poll: true }); } catch (_e) { out.note = "目前無法讀取報名狀況，請按「看詳情」。"; return out; }
  if (!s || !s.linked) { out.note = "這個活動不需要報名。"; return out; }
  const self = s.self || null;
  out.guests = Array.isArray(s.myGuests) ? s.myGuests : [];
  if (self && self.fees) {
    if (self.sports) out.fee = `參賽 ${money(self.fees.compete)}／只用餐 ${money(self.fees.mealOnly)}`;
    else if (self.fees.meal !== undefined) out.fee = Number(self.fees.meal) > 0 ? `餐費每人 ${money(self.fees.meal)}（由貴社統一繳交）` : "免費";
  }
  if (self && self.deadline && !self.closed) { const ms = Date.parse(self.deadline); if (!isNaN(ms)) { const t = new Date(ms + 8 * 3600_000).toISOString(); out.deadline = `${Number(t.slice(5, 7))}/${Number(t.slice(8, 10))} ${t.slice(11, 16)}`; } }
  if (s.mine) { out.note = "✅ 您已報名。要取消或帶寶尊眷，請按「看詳情」。"; return out; }
  if (self && self.allowed === false) {
    out.note = self.reason === "governor" ? "總監請按「看詳情」回覆是否參加。" : self.reason === "pels" ? "這個活動要選出席方式，請洽貴社執秘報名。" : self.reason === "division" ? "這場活動開放主辦社的分區報名，請洽貴社執秘。" : "這個活動請洽貴社執秘報名。";
    return out;
  }
  if (self && self.notOpen) { out.note = "主辦社尚未開放報名。"; return out; }
  if (self && self.closed) { out.note = "報名已截止，請洽貴社執秘。"; return out; }
  if (self && self.locked) { out.note = "貴社這個活動已繳費，加報請洽貴社執秘。"; return out; }
  out.can = true; out.sports = !!(self && self.sports);
  return out;
}

async function card(e: Any, liffId: string, call: ChatCall, companion: boolean): Promise<Any> {
  const st = await stateOf(e, call), uri = detailUri(liffId, e);
  const kind = HOSTED_NAME[e.event_kind] || (e.layer === "district" ? "地區" : "社內");
  const lines: Any[] = [
    { type: "text", text: `【${kind}】${e.layer === "club" && e.club_name ? e.club_name : ""}`, size: "xs", weight: "bold", color: "#64748B", wrap: true },
    { type: "text", text: String(e.title || "（未命名）"), weight: "bold", size: "lg", wrap: true, color: "#0F172A", margin: "sm" },
    { type: "text", text: `🕒 ${whenText(e)}`, size: "sm", color: "#334155", wrap: true, margin: "md" },
  ];
  if (e.location || e.address) lines.push({ type: "text", text: `📍 ${e.location || e.address}`, size: "sm", color: "#334155", wrap: true });
  if (st.fee) lines.push({ type: "text", text: `💰 ${st.fee}`, size: "sm", color: "#334155", wrap: true });
  if (st.deadline) lines.push({ type: "text", text: `⏰ 報名截止 ${st.deadline}`, size: "sm", color: "#B45309", wrap: true });
  if (st.note) lines.push({ type: "text", text: st.note, size: "sm", color: st.note.startsWith("✅") ? "#047857" : "#B91C1C", weight: "bold", wrap: true, margin: "md" });
  else if (companion) lines.push({ type: "text", text: "這裡只幫您本人報名；要帶寶尊眷，請按「看詳情」勾選。", size: "xs", color: "#64748B", wrap: true, margin: "md" });
  const title = String(e.title || "").slice(0, 60);
  const post = (label: string, part: string, color: string) => ({ type: "button", style: "primary", color, height: "sm", action: { type: "postback", label, data: `reg:${e.id}${part ? ":" + part : ""}`, displayText: `${label}：${title}`.slice(0, 290) } });
  const btns: Any[] = [];
  if (st.can && st.sports) btns.push(post("報名參賽", "c", "#059669"), post("報名只用餐", "m", "#0D9488"));
  else if (st.can) btns.push(post("確認報名", "", "#059669"));
  btns.push({ type: "button", style: "secondary", height: "sm", action: { type: "uri", label: "看詳情", uri } });
  return { type: "bubble", body: { type: "box", layout: "vertical", contents: lines }, footer: { type: "box", layout: "vertical", spacing: "sm", contents: btns } };
}

// 別社主辦、而且這個人在行事曆上看不到的社慶（未取消、還沒結束）
async function otherAnniv(admin: Any, have: string[], now: number): Promise<Any[]> {
  const { data, error } = await admin.from("calendar_events").select("*").eq("layer", "club").eq("event_kind", "anniv").neq("status", "cancelled")
    .gte("end_at", new Date(now).toISOString()).lte("start_at", new Date(now + RANGE_DAYS * DAY).toISOString()).order("start_at").limit(300);
  if (error) return [];
  return ((data || []) as Any[]).filter((e) => e.event_kind === "anniv" && canRegister(e) && !have.includes(String(e.id)));
}

const bindText = (liffId: string) => [{ type: "text", text: `您好！要在這裡報名活動，請先綁定扶輪身分（只要一次）：\nhttps://liff.line.me/${liffId}\n\n綁定後再傳一次，例如「幫我報名○○社社慶」。` }];

// 「幫我報名○○」的回覆。me＝綁定的社友（沒綁定＝null）
export async function registerReply(o: { admin: Any; me: ChatMe | null; query: string; companion?: boolean; liffId: string; call: ChatCall; now?: number }): Promise<Any[]> {
  if (!o.me) return bindText(o.liffId);
  const now = o.now || Date.now();
  const all = (await eventsOfPerson(o.admin, o.me.club, o.me.key, now, now + RANGE_DAYS * DAY)).filter(canRegister)
    .filter((e: Any) => Date.parse(e.end_at) >= now).sort((a: Any, b: Any) => Date.parse(a.start_at) - Date.parse(b.start_at));
  const calUri = `https://liff.line.me/${o.liffId}?p=calendar`;
  if (!all.length && !o.query) return [{ type: "text", text: `目前行事曆上沒有可以報名的活動。\n開啟行事曆：${calUri}` }];
  let picked: Any[] = [], head = "";
  const pick = (list: Any[]): Any[] => {
    const scored = list.map((e: Any) => ({ e, s: Math.max(matchScore(o.query, e.title), matchScore(o.query, `${e.club_name || ""}${HOSTED_NAME[e.event_kind] || ""}`)) }));
    const best = Math.max(0, ...scored.map((x: Any) => x.s));
    return best >= 0.7 ? scored.filter((x: Any) => x.s >= (best >= 1 ? 1 : 0.7)).map((x: Any) => x.e) : [];
  };
  if (o.query) {
    picked = pick(all);
    // 自己看得到的活動裡沒有 → 再找別分區的「社慶」（要說得出社名才對得到；聯合例會只限同分區，不找）
    if (!picked.length) picked = pick(await otherAnniv(o.admin, all.map((e: Any) => String(e.id)), now));
    if (!picked.length) head = `找不到您說的活動。以下是近期可以報名的活動，請直接選；要報名別社的社慶，請說出社名（例如「幫我報名○○社社慶」）。`;
    else if (picked.length > 1) head = `找到 ${picked.length} 個活動，請選您要報名的那一個：`;
  } else head = "以下是近期可以報名的活動：";
  if (!picked.length) picked = all;
  if (!picked.length) return [{ type: "text", text: `找不到您說的活動，目前行事曆上也沒有可以報名的活動。\n開啟行事曆：${calUri}` }];
  const more = picked.length > MAX_CARDS;
  picked = picked.slice(0, MAX_CARDS);
  const bubbles: Any[] = [];
  for (const e of picked) bubbles.push(await card(e, o.liffId, o.call, !!o.companion));
  const out: Any[] = [];
  if (head) out.push({ type: "text", text: head + (more ? `\n（只列最近的 ${MAX_CARDS} 個，其他請開啟行事曆：${calUri}）` : "") });
  const alt = picked.length === 1 ? `報名：${picked[0].title}` : `可以報名的活動（${picked.length} 個）`;
  out.push({ type: "flex", altText: alt.slice(0, 390), contents: bubbles.length === 1 ? bubbles[0] : { type: "carousel", contents: bubbles } });
  return out;
}

const ERR_TEXT: Record<string, string> = {
  CAL_NOT_FOUND: "找不到這個活動，可能已被刪除。", CAL_EVENT_CANCELLED: "這個活動已取消。", CAL_REG_CLOSED: "報名已截止，請洽貴社執秘。", CAL_REG_NOT_OPEN: "主辦社尚未開放報名。",
  CAL_RSVP_PAID_LOCKED: "貴社這個活動已繳費，加報請洽貴社執秘。", CAL_REG_SECRETARY_ONLY: "這個活動請洽貴社執秘報名。", CAL_REG_NOT_MEMBER: "您綁定的名字已不在社友名單，請洽貴社執秘。",
  CAL_GOV_USE_REPLY: "總監請到活動頁回覆是否參加。", CAL_REG_UNAVAILABLE: "這個活動目前不能在這裡報名，請洽貴社執秘。", CAL_REG_BUSY: "系統忙碌，請再按一次。", CAL_REG_NOT_READY: "手機報名尚未啟用，請洽貴社執秘。",
};
// 按了卡片上的「確認報名」。不是報名用的按鈕回 null
export async function registerPostback(o: { admin: Any; me: ChatMe | null; data: string; liffId: string; call: ChatCall }): Promise<Any[] | null> {
  const m = /^reg:([0-9a-zA-Z-]{1,64})(?::([cm]))?$/.exec(String(o.data || ""));
  if (!m) return null;
  if (!o.me) return bindText(o.liffId);
  const id = m[1], part = m[2] === "m" ? "只用餐" : m[2] === "c" ? "參賽" : "";
  const { data: e, error } = await o.admin.from("calendar_events").select("*").eq("id", id).maybeSingle();
  if (error || !e) return [{ type: "text", text: ERR_TEXT.CAL_NOT_FOUND }];
  const uri = detailUri(o.liffId, e);
  try {
    const st = await o.call("cal_rsvp_status", { id, poll: true });
    if (st && st.mine) return [{ type: "text", text: `您已經報名「${e.title}」了。\n要取消或帶寶尊眷，請開啟活動頁：\n${uri}` }];
    if (st && st.self && st.self.sports && !part) return [{ type: "text", text: `「${e.title}」要選參賽或只用餐，請開啟活動頁報名：\n${uri}` }];
    const body: Any = { id, join: true, guestKeys: (st && Array.isArray(st.myGuests)) ? st.myGuests : [] };      // 已經掛在我名下的寶尊眷照舊，不因為這次報名被拿掉
    if (part) body.parts = { [o.me.key]: part };
    const r = await o.call("cal_rsvp_set", body);
    if (!r || !r.mine) return [{ type: "text", text: `報名沒有成功，請開啟活動頁再試一次：\n${uri}` }];
    const fee = r.self && r.self.fees ? (r.self.sports ? money(part === "只用餐" ? r.self.fees.mealOnly : r.self.fees.compete) : r.self.fees.meal !== undefined && Number(r.self.fees.meal) > 0 ? money(r.self.fees.meal) : "") : "";
    return [{ type: "text", text: `✅ 已幫您報名「${e.title}」${part ? `（${part}）` : ""}\n🕒 ${whenText(e)}${e.location ? `\n📍 ${e.location}` : ""}${fee ? `\n💰 ${fee}（由貴社統一繳交）` : ""}\n\n要取消或帶寶尊眷，請開啟活動頁：\n${uri}` }];
  } catch (err) {
    const code = String((err && (err as Any).code) || "");
    if (!ERR_TEXT[code]) console.error("聊天室報名失敗", code || ((err && (err as Any).message) || err));
    return [{ type: "text", text: `${ERR_TEXT[code] || "報名沒有成功，請稍後再試。"}\n活動頁：${uri}` }];
  }
}
