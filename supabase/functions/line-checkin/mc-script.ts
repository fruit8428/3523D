// 司儀稿：司儀用社的登入密碼進報名系統，按「司儀稿」開啟另一個網站（司儀稿系統）。規格見司儀稿專案。
//   - 開放方式：行事曆後台逐社開放（mc_script_clubs.enabled），預設全部關閉；同一列有每月 AI 次數上限。
//   - 社的登入密碼不傳到司儀稿系統：按下按鈕時這裡發一張「入場券」（一次性亂碼，60 秒內有效），
//     司儀稿系統的伺服器拿它回來問「這是哪一社」（mc_ticket_use），問過就刪掉。資料表只存入場券的雜湊。
//   - 司儀稿系統另外會問「某社現在有沒有開放、AI 上限多少」（mc_club_status），用來決定能不能建新稿、能不能用 AI。
//     這兩個動作不用密碼：前者靠猜不到的入場券，後者只回「開／關與上限」，不含任何社內資料。
//   - 講稿不存在這裡；這個檔案的任何動作都不碰 app_storage。
// deno-lint-ignore-file no-explicit-any
type Any = any;
export interface McCtx {
  admin: Any;
  fail: (code: string, message?: string) => never;
  now?: number;
  usage?: (ticket: string) => Promise<Record<string, number> | null>;   // 向司儀稿系統問「各社這個月用了幾次 AI」（index.ts 提供；沒有就不顯示用量）
}
// 「用量查詢券」：AI 使用次數記在司儀稿系統那邊。後台要看用量時，這裡發一張一次性的券交給司儀稿系統，
// 它拿券回來確認（mc_usage_ticket_use）「真的是這個地區的後台在問」才回答。和入場券放同一張表，社名欄固定寫這個記號；
// 這個記號不是任何社的名字，所以拿它去 mc_ticket_use 換不到任何社的身分。
const USAGE_MARK = "#usage";
export const MC_TICKET_SECONDS = 60;           // 入場券多久內有效
export const MC_TICKET_MAX_OPEN = 20;          // 同一社同時最多幾張還沒用的入場券（防連點、防灌爆）
export const MC_DEFAULT_AI_LIMIT = 30;         // 每月 AI 次數上限的預設值
const MC_MAX_AI_LIMIT = 1000;
const TICKET = /^[A-Za-z0-9_-]{32,128}$/;

const missing = (error: Any) => /does not exist|schema cache|could not find|PGRST20[25]|42P01/i.test(((error && error.message) || "") + " " + ((error && error.code) || ""));
function dbFail(ctx: McCtx, error: Any): never {
  if (missing(error)) ctx.fail("MC_TABLE_MISSING");
  return ctx.fail("SERVER_ERROR", (error && error.message) || "");
}
const nowMs = (ctx: McCtx) => ctx.now || Date.now();
const iso = (ctx: McCtx, plusSeconds = 0) => new Date(nowMs(ctx) + plusSeconds * 1000).toISOString();
const limitOf = (v: unknown, fallback: number) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.max(0, Math.min(MC_MAX_AI_LIMIT, n)) : fallback; };

// 還沒執行 mc_script.sql 的地區＝當作全部沒開放（回 null），不報錯
async function clubRow(ctx: McCtx, club: string): Promise<Any | null> {
  const { data, error } = await ctx.admin.from("mc_script_clubs").select("club_name,enabled,ai_monthly_limit,updated_at").eq("club_name", club).maybeSingle();
  if (error) { if (missing(error)) return null; ctx.fail("SERVER_ERROR", error.message); }
  return data || null;
}
const statusOf = (row: Any) => { const enabled = !!(row && row.enabled); return { enabled, aiLimit: enabled ? limitOf(row.ai_monthly_limit, MC_DEFAULT_AI_LIMIT) : 0 }; };

async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
function newTicket(): string {
  const b = crypto.getRandomValues(new Uint8Array(32));           // 256 位元亂數，猜不到
  let s = ""; b.forEach((c) => (s += String.fromCharCode(c)));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// ---------- 司儀（社的登入密碼，lib.ts 已經用 checkClubPassword 確認過）----------
export async function mcDesk(action: string, _body: Any, ctx: McCtx, club: string): Promise<Any> {
  const st = statusOf(await clubRow(ctx, club));
  if (action === "mc_desk_status") return { ok: true, enabled: st.enabled };
  if (action !== "mc_desk_ticket") ctx.fail("BAD_REQUEST");
  if (!st.enabled) ctx.fail("MC_CLUB_OFF");

  // 順手清掉過期的入場券（全部的社），再看這個社還沒用的有幾張
  const gone = await ctx.admin.from("mc_script_tickets").delete().lt("expires_at", iso(ctx));
  if (gone.error) dbFail(ctx, gone.error);
  const open = await ctx.admin.from("mc_script_tickets").select("ticket_hash").eq("club_name", club).limit(MC_TICKET_MAX_OPEN + 1);
  if (open.error) dbFail(ctx, open.error);
  if ((open.data || []).length >= MC_TICKET_MAX_OPEN) ctx.fail("MC_TOO_MANY");

  const ticket = newTicket();
  const ins = await ctx.admin.from("mc_script_tickets").insert({ ticket_hash: await sha256(ticket), club_name: club, expires_at: iso(ctx, MC_TICKET_SECONDS), created_at: iso(ctx) });
  if (ins.error) dbFail(ctx, ins.error);
  return { ok: true, ticket, seconds: MC_TICKET_SECONDS };
}

// ---------- 司儀稿系統的伺服器呼叫（不用密碼）----------
export async function mcPublic(action: string, body: Any, ctx: McCtx): Promise<Any> {
  if (action === "mc_ticket_use") {
    const ticket = String((body && body.ticket) || "");
    if (!TICKET.test(ticket)) ctx.fail("MC_TICKET_BAD");
    // 「刪掉並回傳」一步完成：同一張入場券就算同時被兩個請求拿來用，也只有一個刪得到
    const { data, error } = await ctx.admin.from("mc_script_tickets").delete().eq("ticket_hash", await sha256(ticket)).gt("expires_at", iso(ctx)).select("club_name");
    if (error) dbFail(ctx, error);
    const club = data && data[0] ? String(data[0].club_name) : "";
    if (!club) ctx.fail("MC_TICKET_BAD");                       // 不存在、過期、用過了：回應完全相同
    const st = statusOf(await clubRow(ctx, club));
    if (!st.enabled) ctx.fail("MC_TICKET_BAD");                 // 發券之後這 60 秒內被管理者關閉
    return { ok: true, club, aiLimit: st.aiLimit };
  }
  if (action === "mc_usage_ticket_use") {
    const ticket = String((body && body.ticket) || "");
    if (!TICKET.test(ticket)) ctx.fail("MC_TICKET_BAD");
    const { data, error } = await ctx.admin.from("mc_script_tickets").delete().eq("ticket_hash", await sha256(ticket)).eq("club_name", USAGE_MARK).gt("expires_at", iso(ctx)).select("club_name");
    if (error) dbFail(ctx, error);
    if (!(data && data[0])) ctx.fail("MC_TICKET_BAD");
    return { ok: true };
  }
  if (action === "mc_club_status") {
    const club = String((body && body.club) || "").slice(0, 60);
    if (!club) ctx.fail("BAD_REQUEST");
    return { ok: true, ...statusOf(await clubRow(ctx, club)) };  // 沒有這個社＝沒開放
  }
  return ctx.fail("BAD_REQUEST");
}

// ---------- 行事曆後台（後台密碼，lib.ts 已確認）：逐社開放與每月 AI 次數上限 ----------
export async function mcAdmin(action: string, body: Any, ctx: McCtx, clubNames: string[]): Promise<Any> {
  if (action === "mc_admin_save") {
    const club = String(body.club || "");
    if (!clubNames.includes(club)) ctx.fail("BAD_REQUEST");     // 只能設定地區裡真的有的社
    const old = await clubRow(ctx, club);
    const next = {
      club_name: club,
      enabled: body.enabled === undefined ? !!(old && old.enabled) : body.enabled === true,
      ai_monthly_limit: limitOf(body.aiLimit === undefined ? (old ? old.ai_monthly_limit : MC_DEFAULT_AI_LIMIT) : body.aiLimit, MC_DEFAULT_AI_LIMIT),
      updated_at: iso(ctx),
    };
    const r = await ctx.admin.from("mc_script_clubs").upsert(next, { onConflict: "club_name" });
    if (r.error) dbFail(ctx, r.error);
  } else if (action !== "mc_admin_get") {
    ctx.fail("BAD_REQUEST");
  }
  const on = await ctx.admin.from("mc_script_clubs").select("club_name,enabled,ai_monthly_limit,updated_at").order("club_name", { ascending: true });
  if (on.error) dbFail(ctx, on.error);
  // 各社這個月的 AI 用量：只在「讀取」時問（儲存時不問，免得每按一次都多等）。問不到就回 null，後台照常可以開關。
  let usage: Record<string, number> | null = null;
  if (action === "mc_admin_get" && ctx.usage) {
    try {
      const ticket = newTicket();
      const ins = await ctx.admin.from("mc_script_tickets").insert({ ticket_hash: await sha256(ticket), club_name: USAGE_MARK, expires_at: iso(ctx, MC_TICKET_SECONDS), created_at: iso(ctx) });
      if (!ins.error) {
        const got = await ctx.usage(ticket);
        if (got && typeof got === "object") { usage = {}; for (const k of Object.keys(got)) { const n = Math.round(Number(got[k])); if (Number.isFinite(n) && n > 0) usage[String(k).slice(0, 60)] = n; } }
      }
    } catch (_e) { usage = null; }
  }
  return {
    ok: true, defaultAiLimit: MC_DEFAULT_AI_LIMIT, usage,
    clubs: (on.data || []).map((r: Any) => ({ club: r.club_name, enabled: !!r.enabled, aiLimit: limitOf(r.ai_monthly_limit, MC_DEFAULT_AI_LIMIT), at: r.updated_at })),
  };
}
