// 司儀稿：逐社開放、社密碼、入場券（一次性、60 秒、只存雜湊）、不用密碼的兩個動作不外洩東西、後台密碼。
// 假資料庫。執行：deno run --no-check --node-modules-dir=none -A supabase/tests/mc_script.ts
import { handle } from "../functions/line-checkin/lib.ts";
import { mcDesk, mcPublic, MC_TICKET_MAX_OPEN, MC_TICKET_SECONDS } from "../functions/line-checkin/mc-script.ts";
const ok = (name: string, cond: boolean, extra: any = "") => { console.log((cond ? "✅ " : "❌ ") + name + (cond ? "" : "  → " + JSON.stringify(extra))); if (!cond) Deno.exitCode = 1; };
const T: Record<string, any[]> = {
  mc_script_clubs: [
    { club_name: "松山社", enabled: true, ai_monthly_limit: 30, updated_at: "2026-12-01T00:00:00Z" },
    { club_name: "北區社", enabled: false, ai_monthly_limit: 12, updated_at: "2026-12-01T00:00:00Z" },
  ],
  mc_script_tickets: [],
};
let appStorageWrites = 0, tablesMissing = false;
function fake() {
  return {
    from(t: string) {
      T[t] ||= []; const f: any[] = []; let one = false, op = "select", payload: any = null, opt: any = null, returning = false;
      const b: any = {
        select() { if (op === "delete") returning = true; return b; },
        eq(k: string, v: any) { f.push((r: any) => r[k] === v); return b; },
        gt(k: string, v: any) { f.push((r: any) => String(r[k]) > String(v)); return b; },
        lt(k: string, v: any) { f.push((r: any) => String(r[k]) < String(v)); return b; },
        order() { return b; }, limit() { return b; }, maybeSingle() { one = true; return b; },
        insert(p: any) { op = "insert"; payload = p; return b; }, upsert(p: any, o: any) { op = "upsert"; payload = p; opt = o; return b; }, delete() { op = "delete"; return b; },
        then(res: any) {
          if (t === "app_storage") {
            if (op !== "select") appStorageWrites++;
            return res({ data: { cats: [], divs: [{ id: 1, name: "第一分區", clubs: [{ name: "松山社" }, { name: "北區社" }, { name: "南區社" }] }], orders: {}, members: {}, auth: { clubPasswords: { 松山社: "pw1", 北區社: "pw2", 南區社: "pw3" } } }, error: null });
          }
          if (tablesMissing) return res({ data: null, error: { code: "42P01", message: `relation "public.${t}" does not exist` } });
          if (op === "delete") { const hit = T[t].filter((r: any) => f.every((x) => x(r))); T[t] = T[t].filter((r: any) => !hit.includes(r)); return res({ data: returning ? hit : null, error: null }); }
          if (op === "insert" || op === "upsert") {
            const keys = opt && opt.onConflict ? opt.onConflict.split(",") : [];
            for (const row of Array.isArray(payload) ? payload : [payload]) {
              const i = keys.length ? T[t].findIndex((r: any) => keys.every((k: string) => r[k] === row[k])) : -1;
              if (i < 0) T[t].push({ ...row }); else T[t][i] = { ...T[t][i], ...row };
            }
            return res({ data: null, error: null });
          }
          const d = T[t].filter((r: any) => f.every((x) => x(r)));
          res({ data: one ? d[0] || null : d, error: null });
        },
      }; return b;
    },
  };
}
const deps: any = { admin: fake(), defaultClubPassword: "", calendarAdminPassword: "adminpw", verify: async () => { throw Object.assign(new Error("x"), { code: "LINE_TOKEN_INVALID" }); } };
const call = async (body: any) => { try { return await handle(body, deps); } catch (e) { return { ok: false, code: (e as any).code || String(e) }; } };
const desk = (action: string, o: any = {}) => call({ action, club: "松山社", clubPassword: "pw1", ...o });
const admin = (action: string, o: any = {}) => call({ action, adminPassword: "adminpw", ...o });
const failFn = (code: string): never => { throw Object.assign(new Error(code), { code }); };
const at = (now: number) => ({ admin: deps.admin, fail: failFn, now });
const tryIt = async (p: Promise<any>) => { try { return await p; } catch (e) { return { ok: false, code: (e as any).code }; } };
let r: any;

// ---------- 開放與社密碼 ----------
ok("社密碼錯誤、沒帶密碼：擋下", (await desk("mc_desk_status", { clubPassword: "x" })).code === "CLUB_AUTH_FAILED" && (await desk("mc_desk_ticket", { clubPassword: "" })).code === "CLUB_AUTH_FAILED" && (await call({ action: "mc_desk_ticket", club: "松山社" })).code === "CLUB_AUTH_FAILED");
ok("拿甲社的密碼冒充乙社：擋下", (await call({ action: "mc_desk_ticket", club: "北區社", clubPassword: "pw1" })).code === "CLUB_AUTH_FAILED");
ok("已開放的社：status 回 enabled", (r = await desk("mc_desk_status")).ok && r.enabled === true);
ok("沒開放的社、從來沒設定過的社：enabled=false，拿不到入場券", (await call({ action: "mc_desk_status", club: "北區社", clubPassword: "pw2" })).enabled === false && (await call({ action: "mc_desk_ticket", club: "北區社", clubPassword: "pw2" })).code === "MC_CLUB_OFF"
  && (await call({ action: "mc_desk_status", club: "南區社", clubPassword: "pw3" })).enabled === false && (await call({ action: "mc_desk_ticket", club: "南區社", clubPassword: "pw3" })).code === "MC_CLUB_OFF");
ok("不認得的 mc_desk_ 動作：BAD_REQUEST", (await desk("mc_desk_whatever")).code === "BAD_REQUEST");

// ---------- 入場券 ----------
r = await desk("mc_desk_ticket");
const t1 = r.ticket;
ok("發入場券：43 個網址安全字元、說明幾秒內有效", r.ok && /^[A-Za-z0-9_-]{43}$/.test(t1) && r.seconds === MC_TICKET_SECONDS, r);
ok("資料表裡只有雜湊，沒有入場券原文", T.mc_script_tickets.length === 1 && !JSON.stringify(T.mc_script_tickets).includes(t1) && /^[0-9a-f]{64}$/.test(T.mc_script_tickets[0].ticket_hash) && T.mc_script_tickets[0].club_name === "松山社");
ok("回應裡沒有社密碼", !JSON.stringify(r).includes("pw1"));
ok("兩張入場券不一樣", (await desk("mc_desk_ticket")).ticket !== t1);
r = await call({ action: "mc_ticket_use", ticket: t1 });
ok("兌換入場券（不用密碼）：回社名與 AI 上限，只有這兩樣", r.ok && r.club === "松山社" && r.aiLimit === 30 && Object.keys(r).sort().join() === "aiLimit,club,ok", r);
ok("同一張用第二次：不行", (await call({ action: "mc_ticket_use", ticket: t1 })).code === "MC_TICKET_BAD");
ok("亂猜的、格式不對的、沒帶的：都是同一個回應", (await call({ action: "mc_ticket_use", ticket: "A".repeat(43) })).code === "MC_TICKET_BAD" && (await call({ action: "mc_ticket_use", ticket: "short" })).code === "MC_TICKET_BAD" && (await call({ action: "mc_ticket_use" })).code === "MC_TICKET_BAD" && (await call({ action: "mc_ticket_use", ticket: { $ne: "" } })).code === "MC_TICKET_BAD");
ok("拿雜湊當入場券：不行（偷看到資料表也進不來）", (await call({ action: "mc_ticket_use", ticket: T.mc_script_tickets[0].ticket_hash })).code === "MC_TICKET_BAD" && T.mc_script_tickets.length === 1);

// 過期
T.mc_script_tickets = [];
const t0 = Date.parse("2026-12-12T10:00:00Z");
r = await mcDesk("mc_desk_ticket", {}, at(t0), "松山社");
ok("59 秒時還能用", (await tryIt(mcPublic("mc_ticket_use", { ticket: (await mcDesk("mc_desk_ticket", {}, at(t0), "松山社")).ticket }, at(t0 + 59_000)))).ok === true);
ok("超過 60 秒：過期", (await tryIt(mcPublic("mc_ticket_use", { ticket: r.ticket }, at(t0 + 60_000)))).code === "MC_TICKET_BAD" && (await tryIt(mcPublic("mc_ticket_use", { ticket: r.ticket }, at(t0 + 61_000)))).code === "MC_TICKET_BAD");
await mcDesk("mc_desk_ticket", {}, at(t0 + 120_000), "松山社");
ok("下次發券時會清掉過期的", T.mc_script_tickets.length === 1);

// 同時兌換同一張
T.mc_script_tickets = [];
r = await desk("mc_desk_ticket");
const both = await Promise.all([call({ action: "mc_ticket_use", ticket: r.ticket }), call({ action: "mc_ticket_use", ticket: r.ticket })]);
ok("同一張同時被兩個請求兌換：只有一個成功", both.filter((x) => x.ok).length === 1, both);

// 發券後 60 秒內被關閉
r = await desk("mc_desk_ticket");
T.mc_script_clubs[0].enabled = false;
ok("發券之後被管理者關閉：這張券也不能用", (await call({ action: "mc_ticket_use", ticket: r.ticket })).code === "MC_TICKET_BAD");
T.mc_script_clubs[0].enabled = true;

// 上限
T.mc_script_tickets = [];
for (let i = 0; i < MC_TICKET_MAX_OPEN; i++) await desk("mc_desk_ticket");
ok(`同一社同時最多 ${MC_TICKET_MAX_OPEN} 張還沒用的入場券`, (await desk("mc_desk_ticket")).code === "MC_TOO_MANY" && T.mc_script_tickets.length === MC_TICKET_MAX_OPEN);
T.mc_script_tickets = [];

// ---------- 查某社狀態（不用密碼）----------
r = await call({ action: "mc_club_status", club: "松山社" });
ok("已開放的社：enabled 與 AI 上限，只有這兩樣", r.ok && r.enabled === true && r.aiLimit === 30 && Object.keys(r).sort().join() === "aiLimit,enabled,ok", r);
ok("沒開放的社：enabled=false、上限 0（不透露原本設多少）", (r = await call({ action: "mc_club_status", club: "北區社" })).enabled === false && r.aiLimit === 0);
ok("不存在的社：也是沒開放；沒帶社名：BAD_REQUEST", (await call({ action: "mc_club_status", club: "沒有這個社" })).enabled === false && (await call({ action: "mc_club_status" })).code === "BAD_REQUEST");

// ---------- 行事曆後台 ----------
ok("後台密碼錯誤、沒帶：擋下", (await admin("mc_admin_get", { adminPassword: "x" })).code === "CAL_ADMIN_AUTH_FAILED" && (await call({ action: "mc_admin_save", club: "南區社", enabled: true })).code === "CAL_ADMIN_AUTH_FAILED" && !T.mc_script_clubs.some((c) => c.club_name === "南區社"));
ok("社密碼不能當後台密碼用", (await call({ action: "mc_admin_save", club: "松山社", clubPassword: "pw1", adminPassword: "pw1", enabled: true })).code === "CAL_ADMIN_AUTH_FAILED");
r = await admin("mc_admin_get");
ok("讀取：列出設定過的社與預設上限", r.ok && r.defaultAiLimit === 30 && r.clubs.length === 2 && r.clubs.find((c: any) => c.club === "北區社").aiLimit === 12, r);
r = await admin("mc_admin_save", { club: "南區社", enabled: true });
ok("開放一個新的社：上限用預設 30", r.ok && r.clubs.find((c: any) => c.club === "南區社").enabled === true && r.clubs.find((c: any) => c.club === "南區社").aiLimit === 30);
ok("開放後那個社馬上拿得到入場券", (await call({ action: "mc_desk_ticket", club: "南區社", clubPassword: "pw3" })).ok === true);
r = await admin("mc_admin_save", { club: "南區社", aiLimit: 5 });
ok("只改上限：開關不變", r.clubs.find((c: any) => c.club === "南區社").enabled === true && r.clubs.find((c: any) => c.club === "南區社").aiLimit === 5 && (await call({ action: "mc_club_status", club: "南區社" })).aiLimit === 5);
r = await admin("mc_admin_save", { club: "南區社", enabled: false });
ok("關閉：上限保留、拿不到入場券、狀態變沒開放", r.clubs.find((c: any) => c.club === "南區社").aiLimit === 5 && (await call({ action: "mc_desk_ticket", club: "南區社", clubPassword: "pw3" })).code === "MC_CLUB_OFF" && (await call({ action: "mc_club_status", club: "南區社" })).enabled === false);
ok("上限的範圍：負數→0、太大→1000、亂填→不變", (await admin("mc_admin_save", { club: "松山社", aiLimit: -5 })).clubs.find((c: any) => c.club === "松山社").aiLimit === 0 && (await admin("mc_admin_save", { club: "松山社", aiLimit: 99999 })).clubs.find((c: any) => c.club === "松山社").aiLimit === 1000 && (await admin("mc_admin_save", { club: "松山社", aiLimit: 30 })).clubs.find((c: any) => c.club === "松山社").aiLimit === 30);
ok("地區裡沒有的社名：不能設定", (await admin("mc_admin_save", { club: "亂打的社", enabled: true })).code === "BAD_REQUEST" && !T.mc_script_clubs.some((c) => c.club_name === "亂打的社"));
deps.calendarAdminPassword = "";
ok("這個地區沒設後台密碼：後台動作關閉", (await admin("mc_admin_get")).code === "CAL_ADMIN_DISABLED");
deps.calendarAdminPassword = "adminpw";

// ---------- 還沒執行 SQL 的地區 ----------
tablesMissing = true;
ok("資料表還沒建立：按鈕不出現（enabled=false）、狀態是沒開放，不報錯", (r = await desk("mc_desk_status")).ok && r.enabled === false && (r = await call({ action: "mc_club_status", club: "松山社" })).ok && r.enabled === false);
ok("資料表還沒建立：拿入場券＝沒開放；兌換與後台回 MC_TABLE_MISSING", (await desk("mc_desk_ticket")).code === "MC_CLUB_OFF" && (await call({ action: "mc_ticket_use", ticket: "A".repeat(43) })).code === "MC_TABLE_MISSING" && (await admin("mc_admin_get")).code === "MC_TABLE_MISSING");
tablesMissing = false;

ok("整個過程沒有寫過 app_storage", appStorageWrites === 0);
ok("既有動作不受影響：社刊的 status 還是照舊回應", (await call({ action: "bulletin_desk_status", club: "松山社", clubPassword: "pw1" })).ok === true);

// ---------- 行事曆後台看各社本月 AI 用量（用量記在司儀稿系統；用一次性的「用量查詢券」去問）----------
deps.calendarAdminPassword = "adminpw"; tablesMissing = false;
const A = (action: string, extra: any = {}) => call({ action, adminPassword: "adminpw", ...extra });
let asked: string[] = [];
delete deps.mcUsage;
ok("沒接上司儀稿系統：後台照常讀得到清單，用量是 null", ((x) => x.ok && x.usage === null && Array.isArray(x.clubs))(await A("mc_admin_get")));
deps.mcUsage = async (t: string) => { asked.push(t); return { 松山社: 7, 怪社: -3, 北區社: "2" as any }; };
let u = await A("mc_admin_get");
ok("讀取時帶回各社本月用量（負數、零不列）", u.ok && u.usage && u.usage["松山社"] === 7 && u.usage["北區社"] === 2 && !("怪社" in u.usage), u.usage);
const ut = asked[0];
ok("查詢券是 43 字的亂碼，資料表只存雜湊，社名欄是記號不是真的社", /^[A-Za-z0-9_-]{43}$/.test(ut) && T.mc_script_tickets.some((x) => x.club_name === "#usage") && !JSON.stringify(T.mc_script_tickets).includes(ut));
ok("查詢券拿去當入場券：換不到任何社的身分", (await call({ action: "mc_ticket_use", ticket: ut })).code === "MC_TICKET_BAD");
asked = []; u = await A("mc_admin_get"); const ut2 = asked[0];
ok("司儀稿系統回頭驗券：對的券通過，而且只能用一次", (await call({ action: "mc_usage_ticket_use", ticket: ut2 })).ok === true && (await call({ action: "mc_usage_ticket_use", ticket: ut2 })).code === "MC_TICKET_BAD");
ok("亂猜的券、格式不對的券：擋下", (await call({ action: "mc_usage_ticket_use", ticket: "Z".repeat(43) })).code === "MC_TICKET_BAD" && (await call({ action: "mc_usage_ticket_use", ticket: "短" })).code === "MC_TICKET_BAD");
// 真的入場券不能拿來查用量
const realTicket = (await call({ action: "mc_desk_ticket", club: "松山社", clubPassword: "pw1" })).ticket;
ok("社的入場券不能拿來當用量查詢券", !!realTicket && (await call({ action: "mc_usage_ticket_use", ticket: realTicket })).code === "MC_TICKET_BAD");
asked = [];
ok("儲存時不去問用量（不多等）", (await A("mc_admin_save", { club: "松山社", aiLimit: 30 })).ok === true && asked.length === 0);
deps.mcUsage = async () => { throw new Error("連不上"); };
ok("司儀稿系統連不上：後台照常讀得到清單，用量是 null", ((x) => x.ok && x.usage === null && x.clubs.length > 0)(await A("mc_admin_get")));
ok("沒帶後台密碼：拿不到用量", (await call({ action: "mc_admin_get" })).code === "CAL_ADMIN_AUTH_FAILED");
