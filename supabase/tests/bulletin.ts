// 社刊：逐社開放、社密碼、只能動自己社、內容檢查、圖片檢查、發行要先核對、社友只能讀自己社已發行的、發行後再改不會外洩、後台密碼。
// 假資料庫、假儲存空間、假的 LINE 驗證。
// 執行：deno run --no-check --node-modules-dir=none -A supabase/tests/bulletin.ts
import { handle } from "../functions/line-checkin/lib.ts";
import { bulletinAiUsed } from "../functions/line-checkin/bulletin.ts";
const ok = (name: string, cond: boolean) => { console.log((cond ? "✅ " : "❌ ") + name); if (!cond) Deno.exitCode = 1; };
const T: Record<string, any[]> = {
  bulletin_clubs: [
    { club_name: "松山社", enabled: true, ai_enabled: true, ai_monthly_limit: 8, fixed: {}, updated_at: "2026-11-01T00:00:00Z" },
    { club_name: "北區社", enabled: true, ai_enabled: false, ai_monthly_limit: 8, fixed: {}, updated_at: "2026-11-01T00:00:00Z" },
  ],
  bulletin_issues: [], bulletin_assets: [], bulletin_ai_log: [],
  line_bindings: [
    { line_user_id: "U王", club_name: "松山社", person_key: "王小明|Tony", full_name: "王小明", nickname: "Tony" },
    { line_user_id: "U趙", club_name: "北區社", person_key: "趙|Z", full_name: "趙", nickname: "Z" },
  ],
};
const files = new Map<string, Uint8Array>();
let seq = 1;
function fake() {
  return {
    storage: { from(_b: string) { return {
      async upload(path: string, bytes: Uint8Array, o: any) { if (!/^image\/(jpeg|png)$/.test(o.contentType)) return { error: { message: "mime" } }; files.set(path, bytes); return { data: { path }, error: null }; },
      async remove(paths: string[]) { paths.forEach((p) => files.delete(p)); return { data: [], error: null }; },
      async createSignedUrls(paths: string[], sec: number) { return { data: paths.map((p) => ({ path: p, signedUrl: `https://signed.example/${p}?exp=${sec}` })), error: null }; },
    }; } },
    from(t: string) {
      T[t] ||= []; const f: any[] = []; let one = false, op = "select", payload: any = null, opt: any = null;
      const b: any = {
        select() { return b; }, eq(k: string, v: any) { f.push((r: any) => r[k] === v); return b; }, in(k: string, vs: any[]) { f.push((r: any) => vs.includes(r[k])); return b; },
        is(k: string, v: any) { f.push((r: any) => (r[k] ?? null) === v); return b; }, gte(k: string, v: any) { f.push((r: any) => String(r[k]) >= String(v)); return b; },
        order() { return b; }, limit() { return b; }, maybeSingle() { one = true; return b; },
        insert(p: any) { op = "insert"; payload = p; return b; }, upsert(p: any, o: any) { op = "upsert"; payload = p; opt = o; return b; }, delete() { op = "delete"; return b; },
        then(res: any) {
          if (t === "app_storage") return res({ data: { cats: [], divs: [{ id: 1, name: "第一分區", clubs: [{ name: "松山社" }, { name: "北區社" }, { name: "南區社" }] }], orders: {}, members: {}, auth: { clubPasswords: { 松山社: "pw1", 北區社: "pw2", 南區社: "pw3" } } }, error: null });
          if (op === "delete") { T[t] = T[t].filter((r: any) => !f.every((x) => x(r))); return res({ data: null, error: null }); }
          if (op === "insert" || op === "upsert") {
            const keys = opt && opt.onConflict ? opt.onConflict.split(",") : [];
            for (const row of Array.isArray(payload) ? payload : [payload]) {
              const i = keys.length ? T[t].findIndex((r: any) => keys.every((k: string) => r[k] === row[k])) : -1;
              if (i < 0) T[t].push({ id: "id" + seq++, ...JSON.parse(JSON.stringify(row)) }); else T[t][i] = { ...T[t][i], ...JSON.parse(JSON.stringify(row)) };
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
const deps: any = {
  admin: fake(), defaultClubPassword: "", calendarAdminPassword: "adminpw",
  verify: async (tok: string) => { if (!tok) throw Object.assign(new Error("x"), { code: "LINE_TOKEN_INVALID" }); return { sub: tok, name: "LINE 名稱" }; },
};
const call = async (body: any) => { try { return await handle(body, deps); } catch (e) { return { ok: false, code: (e as any).code || String(e) }; } };
const desk = (action: string, o: any = {}) => call({ action, club: "松山社", clubPassword: "pw1", ...o });
const north = (action: string, o: any = {}) => call({ action, club: "北區社", clubPassword: "pw2", ...o });
const line = (action: string, o: any = {}, tok = "U王") => call({ action, idToken: tok, ...o });
const admin = (action: string, o: any = {}) => call({ action, adminPassword: "adminpw", ...o });
const J = (x: any) => JSON.stringify(x);
const img = (n = 5000, head = [0xff, 0xd8, 0xff, 0xe0]) => { const b = new Uint8Array(n); b.set(head); let s = ""; b.forEach((c) => (s += String.fromCharCode(c))); return btoa(s); };
const JPG = img(), PNG = img(5000, [0x89, 0x50, 0x4e, 0x47]);
const sec = (o: any = {}) => ({ id: "agenda", type: "agenda", title: "程序表", body: "18:00-18:30 註冊聯誼", ...o });
const EV = "11111111-2222-3333-4444-555555555555";

let r: any;
// ---------- 開放與密碼 ----------
ok("社密碼錯誤：擋下", (await desk("bulletin_desk_status", { clubPassword: "x" })).code === "CLUB_AUTH_FAILED" && (await desk("bulletin_desk_list", { clubPassword: "x" })).code === "CLUB_AUTH_FAILED" && (await desk("bulletin_desk_save", { clubPassword: "x", issueNo: "1" })).code === "CLUB_AUTH_FAILED");
r = await desk("bulletin_desk_status");
ok("狀態：已開放的社，回報 AI 是否開放、上限與本月已用次數", r.ok && r.enabled === true && r.aiEnabled === true && r.aiLimit === 8 && r.aiUsed === 0);
r = await north("bulletin_desk_status");
ok("狀態：社刊開放但 AI 沒開放", r.enabled === true && r.aiEnabled === false && r.aiLimit === 0);
r = await call({ action: "bulletin_desk_status", club: "南區社", clubPassword: "pw3" });
ok("沒開放的社：狀態回 false，其餘動作全部擋下", r.enabled === false && (await call({ action: "bulletin_desk_list", club: "南區社", clubPassword: "pw3" })).code === "BULLETIN_CLUB_OFF" && (await call({ action: "bulletin_desk_save", club: "南區社", clubPassword: "pw3", issueNo: "1", content: { sections: [] } })).code === "BULLETIN_CLUB_OFF");

// ---------- 草稿 ----------
ok("沒有期數：不能存", (await desk("bulletin_desk_save", { issueNo: " ", content: {} })).code === "BULLETIN_NO_ISSUE_NO");
ok("內容不合格（不認得的欄目、代號重複、日期格式錯、行程代號不是 uuid）：擋下",
  (await desk("bulletin_desk_save", { issueNo: "1", content: { sections: [sec({ type: "hack" })] } })).code === "BULLETIN_BAD_CONTENT" &&
  (await desk("bulletin_desk_save", { issueNo: "1", content: { sections: [sec(), sec()] } })).code === "BULLETIN_BAD_CONTENT" &&
  (await desk("bulletin_desk_save", { issueNo: "1", date: "11/18", content: {} })).code === "BULLETIN_BAD_CONTENT" &&
  (await desk("bulletin_desk_save", { issueNo: "1", eventId: "x'; drop", content: {} })).code === "BULLETIN_BAD_CONTENT" && T.bulletin_issues.length === 0);
r = await desk("bulletin_desk_save", { issueNo: "1670", date: "2026-11-18", eventId: EV, content: { source: "原始 LINE 訊息", warnings: ["請確認"], sections: [sec()], evil: "<script>" } });
const ID = r.issue && r.issue.id;
ok("新增一期：成功，狀態是草稿、未核對", r.ok && /^[0-9a-f-]{36}$/.test(ID) && r.issue.status === "draft" && r.issue.approved === false && T.bulletin_issues.length === 1 && T.bulletin_issues[0].club_name === "松山社");
ok("只存認得的欄位（多餘的欄位被丟掉）", !J(T.bulletin_issues[0]).includes("evil") && T.bulletin_issues[0].content.source === "原始 LINE 訊息");
ok("同一社不能有兩期同一個期數；別社可以用同一個期數", (await desk("bulletin_desk_save", { issueNo: "1670", content: {} })).code === "BULLETIN_DUPLICATE_NO" && (await north("bulletin_desk_save", { issueNo: "1670", date: "2026-11-19", content: { sections: [sec()] } })).ok === true);
const NORTH_ID = T.bulletin_issues.find((x) => x.club_name === "北區社").id;
ok("只能動自己社的：別社的社刊當作不存在（讀、存、發行、刪除、上傳）",
  (await north("bulletin_desk_get", { id: ID })).code === "BULLETIN_NOT_FOUND" && (await north("bulletin_desk_save", { id: ID, issueNo: "9", content: {} })).code === "BULLETIN_NOT_FOUND" &&
  (await north("bulletin_desk_publish", { id: ID })).code === "BULLETIN_NOT_FOUND" && (await north("bulletin_desk_delete", { id: ID })).code === "BULLETIN_NOT_FOUND" &&
  (await north("bulletin_desk_upload", { issueId: ID, kind: "photo", image: JPG })).code === "BULLETIN_NOT_FOUND" && T.bulletin_issues.find((x) => x.id === ID).issue_no === "1670");

// ---------- 圖片 ----------
ok("圖片檢查：亂碼、太小、不是 JPEG／PNG、太大都擋下",
  (await desk("bulletin_desk_upload", { issueId: ID, kind: "photo", image: "<script>" })).code === "BULLETIN_BAD_IMAGE" && (await desk("bulletin_desk_upload", { issueId: ID, kind: "photo", image: img(50) })).code === "BULLETIN_BAD_IMAGE" &&
  (await desk("bulletin_desk_upload", { issueId: ID, kind: "photo", image: img(5000, [0x47, 0x49, 0x46, 0x38]) })).code === "BULLETIN_BAD_IMAGE" && (await desk("bulletin_desk_upload", { issueId: ID, kind: "photo", image: img(1_600_000) })).code === "BULLETIN_IMAGE_TOO_LARGE" &&
  (await desk("bulletin_desk_upload", { issueId: ID, kind: "movie", image: JPG })).code === "BAD_REQUEST" && files.size === 0);
r = await desk("bulletin_desk_upload", { issueId: ID, kind: "photo", image: "data:image/jpeg;base64," + JPG, width: 1600, height: 900 });
const A1 = r.asset && r.asset.id;
ok("上傳照片：成功；檔名是亂數（不含社名），回傳有期限的網址", r.ok && /^[0-9a-f-]{36}$/.test(A1) && /^https:\/\/signed\.example\/[0-9a-f-]{36}\.jpg\?exp=21600$/.test(r.asset.url) && files.size === 1 && T.bulletin_assets[0].club_name === "松山社" && T.bulletin_assets[0].issue_id === ID && T.bulletin_assets[0].width === 1600);
r = await north("bulletin_desk_upload", { issueId: NORTH_ID, kind: "photo", image: PNG });
const NA = r.asset.id;
ok("PNG 也可以", r.ok && /\.png\?/.test(r.asset.url) && files.size === 2);
ok("內容只能引用這一期自己的圖片（別社的、不存在的都擋下）", (await desk("bulletin_desk_save", { id: ID, issueNo: "1670", date: "2026-11-18", content: { sections: [sec({ assetIds: [NA] })] } })).code === "BULLETIN_BAD_ASSET" && (await desk("bulletin_desk_save", { id: ID, issueNo: "1670", content: { sections: [sec({ assetIds: ["nope"] })] } })).code === "BULLETIN_BAD_ASSET");
r = await desk("bulletin_desk_save", { id: ID, issueNo: "1670", date: "2026-11-18", eventId: EV, content: { source: "原始 LINE 訊息", warnings: ["請確認"], sections: [sec({ assetIds: [A1], sourceExcerpt: "來源" })] } });
ok("存回同一期（帶自己的圖片）：成功，仍是同一列", r.ok && r.issue.id === ID && T.bulletin_issues.filter((x) => x.club_name === "松山社").length === 1);
r = await desk("bulletin_desk_upload", { kind: "head", image: JPG });
const H1 = r.asset.id;
r = await desk("bulletin_desk_upload", { kind: "head", image: PNG });
ok("固定刊頭：再上傳會取代舊的（舊檔刪除）", r.ok && T.bulletin_clubs[0].fixed.head === r.asset.id && r.asset.id !== H1 && !T.bulletin_assets.some((x) => x.id === H1) && T.bulletin_assets.filter((x) => x.kind === "head" && x.club_name === "松山社").length === 1 && files.size === 3);
r = await desk("bulletin_desk_get", { id: ID });
ok("讀取草稿：含原始訊息與 AI 提醒（執秘用），圖片有網址，預覽含刊頭", r.ok && r.issue.content.source === "原始 LINE 訊息" && r.assets.length === 1 && r.assets[0].id === A1 && !!r.assets[0].url && !!r.preview.fixed.cover && r.preview.sections[0].assetIds[0] === A1 && r.preview.status === "draft");
// 照片是誰（人名）：只收這個欄目自己的照片；存得進去、讀得回來，閱讀頁拿得到
{
  const before = (await desk("bulletin_desk_get", { id: ID })).issue.content;
  const withNames = { ...before, sections: before.sections.map((s: any) => ({ ...s, photoNames: { [A1]: "  阮念初  ", [NA]: "別社的照片", x: "不存在" } })) };
  const sv = await desk("bulletin_desk_save", { id: ID, issueNo: "1670", date: "2026-11-18", eventId: EV, content: withNames });
  const g = await desk("bulletin_desk_get", { id: ID });
  ok("照片人名：存檔後讀得回來，只留這個欄目自己的照片、去掉頭尾空白", sv.ok && JSON.stringify(g.issue.content.sections[0].photoNames) === JSON.stringify({ [A1]: "阮念初" }), JSON.stringify(g.issue && g.issue.content.sections[0].photoNames));
  ok("照片人名：預覽（閱讀頁格式）的圖片帶有 name，並當作圖片的替代文字", g.preview.assets[A1].name === "阮念初" && g.preview.assets[A1].alt === "阮念初");
  const pos = await desk("bulletin_desk_save", { id: ID, issueNo: "1670", date: "2026-11-18", eventId: EV, content: { ...before, sections: before.sections.map((s: any) => ({ ...s, photoPos: "before" })) } });
  const gp = await desk("bulletin_desk_get", { id: ID });
  ok("照片位置：存得進去、讀得回來，閱讀頁格式也帶著", pos.ok && gp.issue.content.sections[0].photoPos === "before" && gp.preview.sections[0].photoPos === "before");
  const bad = await desk("bulletin_desk_save", { id: ID, issueNo: "1670", date: "2026-11-18", eventId: EV, content: { ...before, sections: before.sections.map((s: any) => ({ ...s, photoPos: "<script>" })) } });
  ok("照片位置：不認得的值存成空白", bad.ok && (await desk("bulletin_desk_get", { id: ID })).issue.content.sections[0].photoPos === "");
  const back = await desk("bulletin_desk_save", { id: ID, issueNo: "1670", date: "2026-11-18", eventId: EV, content: before });
  ok("照片人名：不帶人名存檔就清掉（沒有人名的舊資料照常運作）", back.ok && JSON.stringify((await desk("bulletin_desk_get", { id: ID })).issue.content.sections[0].photoNames) === "{}");
}
r = await desk("bulletin_desk_list");
ok("清單：只有自己社的；含目前的固定素材", r.ok && r.issues.length === 1 && r.issues[0].issueNo === "1670" && !!r.fixed.head && r.fixed.foot === null);

// ---------- 社友（LINE）：發行前讀不到 ----------
ok("沒有 LINE 身分或沒綁定：擋下", (await line("bulletin_read", { id: ID }, "")).code === "LINE_TOKEN_INVALID" && (await line("bulletin_read", { id: ID }, "U路人")).code === "NOT_BOUND");
ok("草稿：社友讀不到（用代號、用行程都一樣），清單與行程對照也沒有", (await line("bulletin_read", { id: ID })).code === "BULLETIN_NOT_FOUND" && (await line("bulletin_read", { eventId: EV })).code === "BULLETIN_NOT_FOUND" && (await line("bulletin_list")).issues.length === 0 && J((await line("bulletin_events", { eventIds: [EV] })).events) === "{}");
ok("社友不能用 LINE 身分做執秘的事", (await line("bulletin_desk_get", { id: ID })).code === "CLUB_AUTH_FAILED" && (await line("bulletin_save", { id: ID })).code === "BAD_REQUEST" && (await line("bulletin_admin_get")).code === "CAL_ADMIN_AUTH_FAILED");

// ---------- 發行 ----------
ok("還沒核對：不能發行", (await desk("bulletin_desk_publish", { id: ID })).code === "BULLETIN_NOT_APPROVED");
await north("bulletin_desk_save", { id: NORTH_ID, issueNo: "1670", content: { sections: [sec()] }, approved: true });
ok("沒有日期：不能發行", (await north("bulletin_desk_publish", { id: NORTH_ID })).code === "BULLETIN_INCOMPLETE");
await desk("bulletin_desk_save", { id: ID, issueNo: "1670", date: "2026-11-18", eventId: EV, approved: true, content: { source: "原始 LINE 訊息", warnings: ["請確認"], sections: [sec({ assetIds: [A1] })] } });
r = await desk("bulletin_desk_publish", { id: ID });
ok("核對後發行：成功", r.ok && r.issue.status === "published" && !!r.issue.publishedAt);
r = await line("bulletin_read", { eventId: EV });
ok("社友用行程讀到社刊：有內容、圖片網址與刊頭；不含原始訊息、AI 提醒、來源對照", r.ok && r.issue.clubName === "松山社" && r.issue.issueNo === "1670" && r.issue.date === "2026-11-18" && r.issue.status === "published" && r.issue.sections[0].body.includes("註冊聯誼") && /^https:\/\/signed/.test(r.issue.assets[A1].src) && !!r.issue.fixed.cover && !J(r).includes("原始 LINE 訊息") && !J(r).includes("請確認") && !J(r).includes("sourceExcerpt"));
ok("用代號也讀得到；清單與行程對照有這一期", (await line("bulletin_read", { id: ID })).ok === true && (await line("bulletin_list")).issues[0].id === ID && (await line("bulletin_events", { eventIds: [EV, "bad"] })).events[EV] === ID);
ok("別社的社友讀不到（代號、行程都一樣），清單也沒有", (await line("bulletin_read", { id: ID }, "U趙")).code === "BULLETIN_NOT_FOUND" && (await line("bulletin_read", { eventId: EV }, "U趙")).code === "BULLETIN_NOT_FOUND" && (await line("bulletin_list", {}, "U趙")).issues.length === 0 && J((await line("bulletin_events", { eventIds: [EV] }, "U趙")).events) === "{}");
await desk("bulletin_desk_save", { id: ID, issueNo: "1670", date: "2026-11-18", eventId: EV, content: { sections: [sec({ body: "還沒核對的新內容" })] } });
r = await line("bulletin_read", { id: ID });
ok("發行後執秘再改：社友看到的仍是發行當時那一份", r.ok && r.issue.sections[0].body.includes("註冊聯誼") && !J(r).includes("還沒核對的新內容"));
r = await desk("bulletin_desk_get", { id: ID });
ok("執秘看得到「發行後有修改」，而且核對已取消", r.issue.changedSincePublish === true && r.issue.approved === false && (await desk("bulletin_desk_publish", { id: ID })).code === "BULLETIN_NOT_APPROVED");
await desk("bulletin_desk_unpublish", { id: ID });
ok("取消發行：社友立刻讀不到", (await line("bulletin_read", { id: ID })).code === "BULLETIN_NOT_FOUND" && (await line("bulletin_list")).issues.length === 0);

// ---------- 刪除 ----------
ok("刪圖片：只能刪自己社的", (await north("bulletin_desk_asset_delete", { assetId: A1 })).code === "BULLETIN_NOT_FOUND" && files.size === 3);
const before = files.size;
r = await desk("bulletin_desk_delete", { id: ID });
ok("刪除一期：這一期的照片檔案一起刪，固定刊頭留著", r.ok && !T.bulletin_issues.some((x) => x.id === ID) && !T.bulletin_assets.some((x) => x.issue_id === ID) && files.size === before - 1 && T.bulletin_assets.some((x) => x.kind === "head"));

// ---------- 行事曆後台：逐社開放 ----------
ok("後台密碼錯誤：擋下", (await call({ action: "bulletin_admin_get", adminPassword: "x" })).code === "CAL_ADMIN_AUTH_FAILED" && (await call({ action: "bulletin_admin_save", adminPassword: "pw1", club: "南區社", enabled: true })).code === "CAL_ADMIN_AUTH_FAILED");
ok("不在名冊的社：不能開放", (await admin("bulletin_admin_save", { club: "不存在社", enabled: true })).code === "BAD_REQUEST");
r = await admin("bulletin_admin_save", { club: "南區社", enabled: true, aiEnabled: true, aiLimit: 5 });
ok("開放一個社（含 AI、每月 5 次）：該社立刻可用", r.ok && r.clubs.find((c: any) => c.club === "南區社").aiLimit === 5 && (await call({ action: "bulletin_desk_status", club: "南區社", clubPassword: "pw3" })).aiLimit === 5);
r = await admin("bulletin_admin_save", { club: "松山社", enabled: false });
ok("關閉一個社：AI 一併關閉、固定刊頭設定保留、執秘立刻不能用", r.ok && T.bulletin_clubs[0].enabled === false && T.bulletin_clubs[0].ai_enabled === false && !!T.bulletin_clubs[0].fixed.head && (await desk("bulletin_desk_list")).code === "BULLETIN_CLUB_OFF");
r = await admin("bulletin_admin_get");
ok("後台清單：各社的開放狀態、期數、已發行數", r.ok && r.clubs.length === 3 && r.clubs.find((c: any) => c.club === "北區社").issues === 1 && r.clubs.find((c: any) => c.club === "北區社").published === 0);

// ---------- AI 次數（每月，台灣時間）----------
const ctx = (now: string) => ({ admin: deps.admin, fail: (c: string) => { throw new Error(c); }, now: Date.parse(now) });
T.bulletin_ai_log.push({ club_name: "北區社", used_at: "2026-10-31T15:59:59Z" }, { club_name: "北區社", used_at: "2026-10-31T16:00:00Z" }, { club_name: "北區社", used_at: "2026-11-20T03:00:00Z" }, { club_name: "松山社", used_at: "2026-11-20T03:00:00Z" });
ok("AI 次數只算本月（台灣時間 11/1 00:00 起）且只算自己社", (await bulletinAiUsed(ctx("2026-11-29T05:00:00Z") as any, "北區社")) === 2 && (await bulletinAiUsed(ctx("2026-12-01T00:00:00Z") as any, "北區社")) === 0);

// ---------- 貴賓（不用登入，憑 QR Code 裡的代碼）----------
const guest = (token: any) => call({ action: "bulletin_guest", token });
await admin("bulletin_admin_save", { club: "松山社", enabled: true });
r = await desk("bulletin_desk_save", { issueNo: "1671", date: "2026-11-25", approved: true, content: { source: "貴賓看不到的原始訊息", sections: [sec({ body: "18:00 貴賓也看得到的程序" })] } });
const GID = r.issue.id;
ok("草稿：社友讀不到，也就沒有貴賓代碼", (await line("bulletin_read", { id: GID })).code === "BULLETIN_NOT_FOUND" && !T.bulletin_issues.find((x) => x.id === GID).guest_token);
await desk("bulletin_desk_publish", { id: GID });
r = await line("bulletin_read", { id: GID });
const TOK = r.issue && r.issue.guestToken;
ok("社友開啟已發行的社刊：拿到 32 碼的貴賓代碼", r.ok && /^[0-9a-f]{32}$/.test(TOK));
ok("再開一次：代碼不變（QR Code 不會每次不同）", (await line("bulletin_read", { id: GID })).issue.guestToken === TOK);
r = await guest(TOK);
ok("貴賓憑代碼讀到這一期：內容與社友相同；不含原始訊息，也不含貴賓代碼本身", r.ok && r.issue.issueNo === "1671" && r.issue.clubName === "松山社" && r.issue.sections[0].body.includes("貴賓也看得到") && r.issue.status === "published" && !J(r).includes("原始訊息") && !J(r).includes(TOK) && !("guestToken" in r.issue));
ok("代碼不對、格式不對、沒給：一律找不到", (await guest("0".repeat(32))).code === "BULLETIN_NOT_FOUND" && (await guest(TOK.slice(0, 31))).code === "BULLETIN_NOT_FOUND" && (await guest(TOK + "'")).code === "BULLETIN_NOT_FOUND" && (await guest(undefined)).code === "BULLETIN_NOT_FOUND" && (await guest({ $ne: "" })).code === "BULLETIN_NOT_FOUND");
ok("貴賓代碼不能拿來做別的事（讀別期、當執秘、當社友）", (await call({ action: "bulletin_desk_get", id: GID, token: TOK })).code === "CLUB_AUTH_FAILED" && (await call({ action: "bulletin_read", id: GID, token: TOK })).code === "LINE_TOKEN_INVALID" && (await call({ action: "bulletin_list", token: TOK })).code === "LINE_TOKEN_INVALID");
await desk("bulletin_desk_save", { id: GID, issueNo: "1671", date: "2026-11-25", content: { sections: [sec({ body: "發行後才改、還沒重新發行的內容" })] } });
ok("發行後執秘再改：貴賓看到的仍是發行當時那一份", !J(await guest(TOK)).includes("還沒重新發行"));
await desk("bulletin_desk_unpublish", { id: GID });
ok("取消發行：貴賓連結立刻失效", (await guest(TOK)).code === "BULLETIN_NOT_FOUND");
await desk("bulletin_desk_save", { id: GID, issueNo: "1671", date: "2026-11-25", approved: true, content: { sections: [sec()] } });
await desk("bulletin_desk_publish", { id: GID });
ok("重新發行：同一個 QR Code 又可以用了", (await guest(TOK)).ok === true && (await line("bulletin_read", { id: GID })).issue.guestToken === TOK);

// ---------- AI 整理（假的 AI：不連任何外部服務）----------
let aiCalls: string[] = [], aiMode = "ok";
let aiUpdates: any[] = [];
deps.bulletinAi = async (source: string, update?: any) => {
  aiCalls.push(source);
  if (update) { aiUpdates.push(update); return { changes: [{ id: update.current[0].id, title: "程序表", body: "18:00-18:35 註冊聯誼" }, { id: "not-mine", title: "x", body: "y" }, { id: update.current[0].id, title: "重複", body: "z" }], sections: [{ type: "events", title: "活動預告", body: "12月1日 新活動", sourceExcerpt: "" }, { type: "hack", title: "x", body: "y", sourceExcerpt: "" }], warnings: ["程序表：註冊時間改為 18:35"], model: "fake-model", inputTokens: 1, outputTokens: 1 }; }
  if (aiMode !== "ok") throw Object.assign(new Error(aiMode), { code: aiMode, billed: aiMode === "BULLETIN_AI_REFUSED" || aiMode === "BULLETIN_AI_TIMEOUT" });
  return { sections: [{ type: "agenda", title: "程序表", body: "18:00-18:30 註冊聯誼", sourceExcerpt: "18:00 註冊" }, { type: "hack", title: "x", body: "y", sourceExcerpt: "" }, { type: "events", title: "活動預告", body: "11月25日 球賽", sourceExcerpt: "<script>" }], warnings: ["日期待確認"], model: "fake-model", inputTokens: 10, outputTokens: 20 };
};
T.bulletin_ai_log.length = 0;
const month = () => T.bulletin_ai_log.filter((x) => x.club_name === "松山社").length;
ok("AI：本社沒開放 AI 就不能用（即使社刊有開放）", (await desk("bulletin_desk_ai", { source: "貼上的訊息" })).code === "BULLETIN_AI_OFF" && aiCalls.length === 0);
await admin("bulletin_admin_save", { club: "松山社", aiEnabled: true, aiLimit: 2 });
r = await desk("bulletin_desk_status");
ok("AI：開放後狀態回報可用、上限與已用次數", r.aiEnabled === true && r.aiReady === true && r.aiLimit === 2 && r.aiUsed === 0);
ok("AI：沒貼內容、內容太長都擋下，不呼叫 AI、不計次", (await desk("bulletin_desk_ai", { source: "   " })).code === "BULLETIN_AI_NO_SOURCE" && (await desk("bulletin_desk_ai", { source: "字".repeat(60001) })).code === "BULLETIN_AI_SOURCE_TOO_LONG" && aiCalls.length === 0 && month() === 0);
ok("AI：社密碼錯誤擋下", (await desk("bulletin_desk_ai", { clubPassword: "x", source: "訊息" })).code === "CLUB_AUTH_FAILED" && aiCalls.length === 0);
r = await desk("bulletin_desk_ai", { source: "  18:00 註冊聯誼\n11/25 球賽  " });
ok("AI：成功——回傳欄目草稿與提醒；不認得的欄目類型被丟掉；計一次", r.ok && r.sections.length === 2 && r.sections[0].type === "agenda" && r.sections[1].type === "events" && r.warnings[0] === "日期待確認" && r.aiUsed === 1 && r.aiLimit === 2 && month() === 1 && aiCalls[0] === "18:00 註冊聯誼\n11/25 球賽");
ok("AI：只回傳草稿，不會自己建立或修改任何一期", !J(T.bulletin_issues).includes("11月25日 球賽"));
aiMode = "BULLETIN_AI_BUSY";
{
  // 依新訊息更新：帶 current，AI 只回傳要改的與新增的
  T.bulletin_ai_log.length = 0;
  const cur = [{ id: "s-a", type: "agenda", title: "程序表", body: "18:00-18:30 註冊聯誼" }, { id: "s-b", type: "speaker", title: "主講人", body: "王博士" }];
  const u = await desk("bulletin_desk_ai", { source: "舊訊息\n新訊息", current: cur, added: "新訊息" });
  ok("AI 更新：回傳要改的欄目與新增的欄目；不是自己的 id、重複的 id、不認得的類型都丟掉；計一次", u.ok && u.update === true && u.changes.length === 1 && u.changes[0].id === "s-a" && u.changes[0].body === "18:00-18:35 註冊聯誼" && u.sections.length === 1 && u.sections[0].type === "events" && month() === 1);
  ok("AI 更新：目前的欄目與新增的訊息有送給 AI", aiUpdates.length === 1 && aiUpdates[0].current.length === 2 && aiUpdates[0].current[1].body === "王博士" && aiUpdates[0].added === "新訊息");
  ok("AI 更新：current 格式不對擋下，不呼叫 AI、不計次", (await desk("bulletin_desk_ai", { source: "訊息", current: [{ id: "BAD ID", type: "agenda", title: "x", body: "y" }] })).code === "BULLETIN_BAD_CONTENT" && (await desk("bulletin_desk_ai", { source: "訊息", current: [{ id: "s-a", type: "hack", title: "x", body: "y" }] })).code === "BULLETIN_BAD_CONTENT" && aiUpdates.length === 1 && month() === 1);
  ok("AI 更新：目前的欄目太長擋下", (await desk("bulletin_desk_ai", { source: "訊息", current: [{ id: "s-a", type: "agenda", title: "x", body: "字".repeat(60001) }] })).code === "BULLETIN_AI_SOURCE_TOO_LONG" && month() === 1);
  T.bulletin_ai_log.length = 1;
}
ok("AI：對方忙碌（沒有產生費用）——回報錯誤，不計次", (await desk("bulletin_desk_ai", { source: "訊息" })).code === "BULLETIN_AI_BUSY" && month() === 1);
aiMode = "BULLETIN_AI_REFUSED";
ok("AI：已送出但沒有可用結果（可能已產生費用）——回報錯誤，照樣計次並記成失敗", (await desk("bulletin_desk_ai", { source: "訊息" })).code === "BULLETIN_AI_REFUSED" && month() === 2 && T.bulletin_ai_log.filter((x) => x.ok === false).length === 1);
aiMode = "ok";
const before4 = aiCalls.length;
ok("AI：本月次數用完就擋下，不再呼叫 AI", (await desk("bulletin_desk_ai", { source: "訊息" })).code === "BULLETIN_AI_LIMIT" && aiCalls.length === before4 && month() === 2);
ok("AI：別社的次數各算各的", (await desk("bulletin_desk_status")).aiUsed === 2 && (await call({ action: "bulletin_desk_status", club: "南區社", clubPassword: "pw3" })).aiUsed === 0);
deps.bulletinAi = async () => { throw new Error("不明錯誤，內含不該外洩的細節"); };
await admin("bulletin_admin_save", { club: "松山社", aiLimit: 8 });
r = await desk("bulletin_desk_ai", { source: "訊息" });
ok("AI：不明的錯誤一律回報成一般失敗，不把細節傳給前端，不計次", r.code === "BULLETIN_AI_FAILED" && !J(r).includes("細節") && month() === 2);
deps.bulletinAi = undefined;
ok("AI：這個地區沒設定金鑰——狀態回報尚未就緒，按了也擋下、不計次", (await desk("bulletin_desk_status")).aiReady === false && (await desk("bulletin_desk_ai", { source: "訊息" })).code === "BULLETIN_AI_NOT_CONFIGURED" && month() === 2);
ok("AI：社友（LINE）與貴賓都不能用", (await line("bulletin_desk_ai", { source: "訊息" })).code === "CLUB_AUTH_FAILED" && (await line("bulletin_ai", { source: "訊息" })).code === "BAD_REQUEST");

