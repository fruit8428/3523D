// 社刊：各社執秘每週編輯、發行；社友在 LINE 行事曆的例會行程上閱讀。規格見社刊專案的 docs/INTEGRATION_PLAN.md。
//   - 開放方式：行事曆後台逐社開放（bulletin_clubs.enabled），預設全部關閉。AI 整理另外逐社開放，且有每月次數上限。
//   - 社刊含出席、財務等社內資料：內容放在前端讀不到的資料表，圖片放在不公開的儲存空間（檔名是亂數）；絕不進 app_storage。
//   - 執秘（報名系統）：用社的登入密碼（lib.ts 先用 checkClubPassword 確認）。只能動自己社的社刊與圖片。
//     社密碼的保護力有限（clubPasswords 公開可讀），使用者已知並決定照這個模式。
//   - 社友（LINE）：lib.ts 先驗證 idToken 並查出綁定的社；只能讀「自己社」「已發行」的社刊。草稿永遠不會回傳給社友。
//   - 發行＝把當下的內容另存一份（published_content）。發行後執秘再改，社友看到的仍是發行當時那一份，直到再次發行。
//   - 圖片網址都是有期限的簽名網址（1 小時），不提供永久連結。
//   - 貴賓（不用登入）：每一期有一個猜不到的貴賓代碼（guest_token，128 位元亂數）。社友的閱讀頁會顯示成 QR Code，貴賓掃了就能看這一期。
//     使用者 2026-11-29 決定：貴賓看到的內容與社友相同、不設期限；執秘取消發行，貴賓連結就失效。貴賓拿不到代碼以外的任何東西（其他期、草稿都不行）。
// deno-lint-ignore-file no-explicit-any
type Any = any;
export interface BulletinCtx {
  admin: Any;
  fail: (code: string, message?: string) => never;
  now?: number;
  // AI 整理（bulletin-ai.ts）。沒有＝這個地區還沒設定 AI 金鑰。失敗時丟出帶有 code 與 billed 的錯誤
  ai?: (source: string, update?: Any) => Promise<{ sections: Any[]; changes?: Any[]; warnings: Any[]; model: string; inputTokens: number; outputTokens: number }>;
}
export const BULLETIN_BUCKET = "bulletin-assets";
// 16 種欄目（要與社刊前端 core.js 的 TYPES 一致）
const TYPES = ["meeting", "speaker", "agenda", "songs", "president", "events", "calendar", "attendance", "sergeant", "finance", "service", "review", "gallery", "member", "district", "celebration"];
const FIXED_KINDS = ["head", "headInner", "foot"];
const MAX_BYTES = 1_500_000;                   // 單張上限（畫面會先縮圖再傳）
const MIN_BYTES = 100;
const MAX_SECTIONS = 40, MAX_PHOTOS_PER_SECTION = 12, MAX_PHOTOS_PER_ISSUE = 60;
const AI_MAX_SOURCE = 60000;                   // AI 整理一次最多送幾個字（費用與時間都跟長度成正比）
const SIGN_SECONDS = 3600;                     // 社友閱讀：簽名網址 1 小時後失效
const DESK_SIGN_SECONDS = 6 * 3600;            // 執秘編輯：6 小時（編一期可能超過 1 小時；網址只回給通過社密碼的請求）
const SID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const missing = (error: Any) => /does not exist|schema cache|could not find|PGRST20[25]|42P01|bucket not found/i.test(((error && error.message) || "") + " " + ((error && error.code) || ""));
function dbFail(ctx: BulletinCtx, error: Any): never {
  if (missing(error)) ctx.fail("BULLETIN_TABLE_MISSING");
  return ctx.fail("SERVER_ERROR", (error && error.message) || "");
}
const iso = (ctx: BulletinCtx) => new Date(ctx.now || Date.now()).toISOString();
const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

async function clubRow(ctx: BulletinCtx, club: string): Promise<Any | null> {
  const { data, error } = await ctx.admin.from("bulletin_clubs").select("club_name,enabled,ai_enabled,ai_monthly_limit,fixed,updated_at").eq("club_name", club).maybeSingle();
  if (error) { if (missing(error)) return null; ctx.fail("SERVER_ERROR", error.message); }
  return data || null;
}
// 這個月（台灣時間）已經用了幾次 AI 整理
export async function bulletinAiUsed(ctx: BulletinCtx, club: string): Promise<number> {
  const tw = new Date((ctx.now || Date.now()) + 8 * 3600_000);
  const monthStart = new Date(Date.UTC(tw.getUTCFullYear(), tw.getUTCMonth(), 1) - 8 * 3600_000).toISOString();
  const { data, error } = await ctx.admin.from("bulletin_ai_log").select("id").eq("club_name", club).gte("used_at", monthStart).limit(1000);
  if (error) { if (missing(error)) return 0; ctx.fail("SERVER_ERROR", error.message); }
  return (data || []).length;
}
async function issueRow(ctx: BulletinCtx, club: string, id: unknown): Promise<Any> {
  if (!UUID.test(String(id || ""))) ctx.fail("BULLETIN_NOT_FOUND");
  const { data, error } = await ctx.admin.from("bulletin_issues").select("*").eq("id", String(id)).eq("club_name", club).maybeSingle();
  if (error) dbFail(ctx, error);
  if (!data) ctx.fail("BULLETIN_NOT_FOUND");                   // 別社的社刊一律當作不存在
  return data;
}
async function assetRows(ctx: BulletinCtx, club: string, issueId: string | null): Promise<Any[]> {
  let q = ctx.admin.from("bulletin_assets").select("id,club_name,issue_id,kind,path,width,height,bytes,created_at").eq("club_name", club);
  q = issueId === null ? q.is("issue_id", null) : q.eq("issue_id", issueId);
  const { data, error } = await q.order("created_at", { ascending: true }).limit(500);
  if (error) dbFail(ctx, error);
  return data || [];
}
async function signed(ctx: BulletinCtx, rows: Any[], seconds = SIGN_SECONDS): Promise<Record<string, string>> {
  if (!rows.length) return {};
  const sg = await ctx.admin.storage.from(BULLETIN_BUCKET).createSignedUrls(rows.map((r) => r.path), seconds);
  if (sg.error) dbFail(ctx, sg.error);
  const byPath = Object.fromEntries((sg.data || []).filter((x: Any) => x && x.signedUrl).map((x: Any) => [x.path, x.signedUrl]));
  return Object.fromEntries(rows.map((r) => [r.id, byPath[r.path] || ""]));
}
// 先刪紀錄（刪了就不會再被引用），再刪檔案
async function removeAssets(ctx: BulletinCtx, rows: Any[]): Promise<void> {
  if (!rows.length) return;
  const del = await ctx.admin.from("bulletin_assets").delete().in("id", rows.map((r) => r.id));
  if (del.error) dbFail(ctx, del.error);
  const rm = await ctx.admin.storage.from(BULLETIN_BUCKET).remove(rows.map((r) => r.path));
  if (rm.error) console.error("社刊圖片檔案刪除失敗", String(rm.error.message || "").slice(0, 80));
}
// 前端送來的是 base64 的 JPEG 或 PNG（可以帶 data:image/...;base64, 開頭）。看檔頭確認真的是圖片，大小要合理
function decodeImage(ctx: BulletinCtx, image: unknown): { bytes: Uint8Array; ext: string; mime: string } {
  const text = String(image || "").replace(/^data:image\/(jpe?g|png);base64,/i, "");
  if (!text || /[^A-Za-z0-9+/=]/.test(text)) ctx.fail("BULLETIN_BAD_IMAGE");
  if (text.length > MAX_BYTES * 1.4) ctx.fail("BULLETIN_IMAGE_TOO_LARGE");
  let bin = "";
  try { bin = atob(text); } catch (_e) { ctx.fail("BULLETIN_BAD_IMAGE"); }
  if (bin.length > MAX_BYTES) ctx.fail("BULLETIN_IMAGE_TOO_LARGE");
  if (bin.length < MIN_BYTES) ctx.fail("BULLETIN_BAD_IMAGE");
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { bytes, ext: "jpg", mime: "image/jpeg" };
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return { bytes, ext: "png", mime: "image/png" };
  return ctx.fail("BULLETIN_BAD_IMAGE");
}
// 內容只收認得的欄位與型別；圖片只能引用「這一期自己的圖片」
function cleanContent(ctx: BulletinCtx, raw: Any, ownAssets: Set<string>): Any {
  const src = raw && typeof raw === "object" ? raw : {};
  const list: Any[] = Array.isArray(src.sections) ? src.sections : [];
  if (list.length > MAX_SECTIONS) ctx.fail("BULLETIN_BAD_CONTENT");
  const seen = new Set<string>();
  const sections = list.map((s: Any) => {
    if (!s || !TYPES.includes(s.type) || typeof s.title !== "string" || typeof s.body !== "string" || !SID.test(String(s.id || "")) || seen.has(s.id)) ctx.fail("BULLETIN_BAD_CONTENT");
    if (s.title.length > 200 || s.body.length > 20000) ctx.fail("BULLETIN_BAD_CONTENT");
    seen.add(s.id);
    const assetIds: string[] = Array.isArray(s.assetIds) ? s.assetIds.map(String) : [];
    if (assetIds.length > MAX_PHOTOS_PER_SECTION || assetIds.some((a) => !ownAssets.has(a))) ctx.fail("BULLETIN_BAD_ASSET");
    // 照片是誰（人名，通常來自檔名）：只收這個欄目自己的照片，每個名字 40 字以內。閱讀頁會把照片排在內文提到這個人的那一行下面
    const photoNames: Record<string, string> = {};
    if (s.photoNames && typeof s.photoNames === "object") for (const a of assetIds) { const n = str(s.photoNames[a], 40).trim(); if (n) photoNames[a] = n; }
    const photoPos = s.photoPos === "before" || s.photoPos === "after" ? s.photoPos : "";      // 照片位置：內文最前面／跟著內文；空白＝照欄目類型的預設
    return { id: s.id, type: s.type, title: s.title, body: s.body, assetIds, photoNames, photoPos, sourceExcerpt: str(s.sourceExcerpt, 4000) };
  });
  const aiLen = Number.isInteger(src.aiLen) && src.aiLen > 0 && src.aiLen <= 200000 ? src.aiLen : 0;      // 上次 AI 整理時原始訊息的長度：之後多貼的部分＝新訊息（「依新訊息更新」用）
  return { source: str(src.source, 200000), aiLen, warnings: (Array.isArray(src.warnings) ? src.warnings : []).slice(0, 50).map((w: Any) => String(w).slice(0, 500)), sections };
}
// 給閱讀頁的資料（與社刊前端 reader 需要的形狀相同）。只含有內容與圖片網址，不含原始訊息、AI 提醒
function readerView(club: string, row: Any, content: Any, fixed: Any, urls: Record<string, string>, status: string): Any {
  const sections = (content.sections || []).map((s: Any, i: number) => ({ id: s.id, type: s.type, title: s.title, body: s.body, order: i, photoPos: s.photoPos === "before" || s.photoPos === "after" ? s.photoPos : "", assetIds: (s.assetIds || []).filter((a: string) => urls[a]) }));
  const assets: Record<string, Any> = {};
  const names: Record<string, string> = {};
  (content.sections || []).forEach((s: Any) => Object.assign(names, s.photoNames || {}));
  sections.forEach((s: Any) => s.assetIds.forEach((a: string) => { const name = typeof names[a] === "string" ? names[a] : ""; assets[a] = { src: urls[a], alt: name, name }; }));
  const f = fixed || {};
  return {
    clubId: club, clubName: club, issueNo: row.issue_no, date: row.meeting_date || "", annualProfileId: "", versionId: row.published_at || row.updated_at || "", status,
    fixed: { cover: urls[f.head] || "", inner: urls[f.headInner] || "", footer: urls[f.foot] || "" },
    sections, assets,
  };
}
const summary = (r: Any) => ({ id: r.id, issueNo: r.issue_no, date: r.meeting_date || "", eventId: r.event_id || "", status: r.status, approved: !!r.approved, updatedAt: r.updated_at, publishedAt: r.published_at || "" });

// ---------- 執秘（報名系統，社的登入密碼） ----------
export async function bulletinDesk(action: string, body: Any, ctx: BulletinCtx, club: string): Promise<Any> {
  const row = await clubRow(ctx, club);
  const enabled = !!(row && row.enabled);
  if (action === "bulletin_desk_status") {
    const aiEnabled = enabled && !!row.ai_enabled;
    return { ok: true, enabled, aiEnabled, aiReady: aiEnabled && !!ctx.ai, aiLimit: aiEnabled ? Number(row.ai_monthly_limit) || 0 : 0, aiUsed: aiEnabled ? await bulletinAiUsed(ctx, club) : 0 };      // aiReady＝本社已開放，而且這個地區已設定 AI 金鑰
  }
  if (!enabled) ctx.fail("BULLETIN_CLUB_OFF");
  const fixedOf = async () => { const rows = await assetRows(ctx, club, null); return { rows, urls: await signed(ctx, rows, DESK_SIGN_SECONDS) }; };

  if (action === "bulletin_desk_list") {
    const { data, error } = await ctx.admin.from("bulletin_issues").select("id,issue_no,meeting_date,event_id,status,approved,updated_at,published_at").eq("club_name", club).order("meeting_date", { ascending: false }).limit(300);
    if (error) dbFail(ctx, error);
    const fx = await fixedOf();
    return { ok: true, issues: (data || []).map(summary), fixed: Object.fromEntries(FIXED_KINDS.map((k) => [k, row.fixed && fx.urls[row.fixed[k]] ? { id: row.fixed[k], url: fx.urls[row.fixed[k]] } : null])) };
  }

  if (action === "bulletin_desk_get") {
    const it = await issueRow(ctx, club, body.id);
    const rows = await assetRows(ctx, club, it.id), fx = await fixedOf();
    const urls = { ...(await signed(ctx, rows, DESK_SIGN_SECONDS)), ...fx.urls };
    return { ok: true, issue: { ...summary(it), content: it.content || {}, changedSincePublish: it.status === "published" && JSON.stringify(it.content) !== JSON.stringify(it.published_content) },
      assets: rows.map((r) => ({ id: r.id, url: urls[r.id] || "", width: r.width, height: r.height })),
      preview: readerView(club, it, it.content || {}, row.fixed, urls, "draft") };
  }

  // 儲存草稿。沒帶 id＝新的一期（新的一期還沒有圖片，圖片要等有了 id 才能上傳）
  if (action === "bulletin_desk_save") {
    const issueNo = String(body.issueNo || "").trim();
    if (!issueNo || issueNo.length > 20) ctx.fail("BULLETIN_NO_ISSUE_NO");
    const date = body.date ? String(body.date) : null;
    if (date !== null && !DATE.test(date)) ctx.fail("BULLETIN_BAD_CONTENT");
    const eventId = body.eventId ? String(body.eventId) : null;
    if (eventId !== null && !UUID.test(eventId)) ctx.fail("BULLETIN_BAD_CONTENT");
    const old = body.id ? await issueRow(ctx, club, body.id) : null;
    const dup = await ctx.admin.from("bulletin_issues").select("id").eq("club_name", club).eq("issue_no", issueNo).limit(2);
    if (dup.error) dbFail(ctx, dup.error);
    if ((dup.data || []).some((r: Any) => !old || r.id !== old.id)) ctx.fail("BULLETIN_DUPLICATE_NO");      // 同一社不能有兩期同一個期數
    const own = old ? new Set((await assetRows(ctx, club, old.id)).map((r) => String(r.id))) : new Set<string>();
    const content = cleanContent(ctx, body.content, own);
    const at = iso(ctx);
    const next = { ...(old || { id: crypto.randomUUID(), club_name: club, status: "draft", published_content: null, published_at: null, created_at: at }),
      issue_no: issueNo, meeting_date: date, event_id: eventId, content, approved: body.approved === true, updated_at: at };
    const up = await ctx.admin.from("bulletin_issues").upsert(next, { onConflict: "id" });
    if (up.error) dbFail(ctx, up.error);
    return { ok: true, issue: summary(next) };
  }

  // 發行：要先勾選「已核對」，而且要有期數、日期、至少一個欄目。發行＝把當下內容另存一份給社友看
  if (action === "bulletin_desk_publish" || action === "bulletin_desk_unpublish") {
    const it = await issueRow(ctx, club, body.id);
    const at = iso(ctx);
    let next: Any;
    if (action === "bulletin_desk_publish") {
      if (!it.approved) ctx.fail("BULLETIN_NOT_APPROVED");
      if (!it.meeting_date || !((it.content || {}).sections || []).length) ctx.fail("BULLETIN_INCOMPLETE");
      next = { ...it, status: "published", published_content: it.content, published_at: at, updated_at: at };
    } else {
      next = { ...it, status: "draft", published_content: null, published_at: null, updated_at: at };
    }
    const up = await ctx.admin.from("bulletin_issues").upsert(next, { onConflict: "id" });
    if (up.error) dbFail(ctx, up.error);
    return { ok: true, issue: summary(next) };
  }

  if (action === "bulletin_desk_delete") {
    const it = await issueRow(ctx, club, body.id);
    await removeAssets(ctx, await assetRows(ctx, club, it.id));
    const del = await ctx.admin.from("bulletin_issues").delete().eq("id", it.id).eq("club_name", club);
    if (del.error) dbFail(ctx, del.error);
    return { ok: true };
  }

  // 上傳一張圖片。kind＝photo：某一期的照片（要帶 issueId）；head／headInner／foot：這個社固定的刊頭頁尾（取代舊的）
  if (action === "bulletin_desk_upload") {
    const kind = String(body.kind || "");
    const isFixed = FIXED_KINDS.includes(kind);
    if (!isFixed && kind !== "photo") ctx.fail("BAD_REQUEST");
    const issueId = isFixed ? null : (await issueRow(ctx, club, body.issueId)).id;
    const img = decodeImage(ctx, body.image);
    if (!isFixed && (await assetRows(ctx, club, issueId)).length >= MAX_PHOTOS_PER_ISSUE) ctx.fail("BULLETIN_TOO_MANY_PHOTOS");
    const id = crypto.randomUUID(), path = `${crypto.randomUUID()}.${img.ext}`;            // 檔名不含社名
    const up = await ctx.admin.storage.from(BULLETIN_BUCKET).upload(path, img.bytes, { contentType: img.mime, upsert: false, cacheControl: "3600" });
    if (up.error) dbFail(ctx, up.error);
    const dim = (v: unknown) => Math.max(0, Math.min(20000, Math.round(Number(v) || 0)));
    const ins = await ctx.admin.from("bulletin_assets").insert({ id, club_name: club, issue_id: issueId, kind, path, width: dim(body.width), height: dim(body.height), bytes: img.bytes.length, created_at: iso(ctx) });
    if (ins.error) {
      try { await ctx.admin.storage.from(BULLETIN_BUCKET).remove([path]); } catch (_e) { /* 留下的孤兒檔案沒有任何紀錄指向它，前端也讀不到 */ }
      dbFail(ctx, ins.error);
    }
    if (isFixed) {
      const olds = (await assetRows(ctx, club, null)).filter((r) => r.kind === kind && r.id !== id);
      const st = await ctx.admin.from("bulletin_clubs").upsert({ ...row, fixed: { ...(row.fixed || {}), [kind]: id }, updated_at: iso(ctx) }, { onConflict: "club_name" });
      if (st.error) dbFail(ctx, st.error);
      await removeAssets(ctx, olds);
    }
    const urls = await signed(ctx, [{ id, path }], DESK_SIGN_SECONDS);
    return { ok: true, asset: { id, kind, url: urls[id] || "", width: dim(body.width), height: dim(body.height) } };
  }

  // AI 整理：把貼上的 LINE 訊息分到各欄目。每次都有費用，所以要「本社已開放 AI」「本月還有次數」才做。
  // 計次規則：AI 有回應之後才記一筆——成功記成功；已送出但沒有可用結果（可能已產生費用）也計次、記成失敗；
  // 確定沒有產生費用的失敗（金鑰錯、對方忙碌）不計次。
  // 回傳的只是草稿，不會存進任何一期——由編輯台放進畫面，執秘核對、修改後才會存檔與發行。
  if (action === "bulletin_desk_ai") {
    if (!row.ai_enabled) ctx.fail("BULLETIN_AI_OFF");
    if (!ctx.ai) ctx.fail("BULLETIN_AI_NOT_CONFIGURED");
    const source = typeof body.source === "string" ? body.source.trim() : "";
    if (!source) ctx.fail("BULLETIN_AI_NO_SOURCE");
    if (source.length > AI_MAX_SOURCE) ctx.fail("BULLETIN_AI_SOURCE_TOO_LONG");
    // 「依新訊息更新」：帶著目前的欄目（current）一起送，AI 只回傳要改的與要新增的；沒帶 current＝從頭整理
    let update: Any = null;
    if (Array.isArray(body.current) && body.current.length) {
      if (body.current.length > MAX_SECTIONS) ctx.fail("BULLETIN_BAD_CONTENT");
      const current = body.current.map((s: Any) => {
        if (!s || !TYPES.includes(s.type) || typeof s.title !== "string" || typeof s.body !== "string" || !SID.test(String(s.id || ""))) ctx.fail("BULLETIN_BAD_CONTENT");
        return { id: String(s.id), type: s.type, title: s.title.slice(0, 200), body: s.body };
      });
      if (current.reduce((n: number, s: Any) => n + s.title.length + s.body.length, 0) > AI_MAX_SOURCE) ctx.fail("BULLETIN_AI_SOURCE_TOO_LONG");
      update = { current, added: str(body.added, AI_MAX_SOURCE) };
    }
    const limit = Number(row.ai_monthly_limit) || 0, used = await bulletinAiUsed(ctx, club);
    if (used >= limit) ctx.fail("BULLETIN_AI_LIMIT");
    const log = async (ok: boolean) => {
      const r = await ctx.admin.from("bulletin_ai_log").insert({ club_name: club, used_at: iso(ctx), ok, input_chars: source.length });
      if (r.error) console.error("社刊 AI 使用紀錄寫入失敗", String(r.error.message || "").slice(0, 80));      // 寫不進去不影響這次的結果
    };
    let out: Any;
    try {
      out = update ? await ctx.ai!(source, update) : await ctx.ai!(source);
    } catch (e: Any) {
      const code = e && typeof e.code === "string" && /^BULLETIN_AI_[A-Z_]+$/.test(e.code) ? e.code : "BULLETIN_AI_FAILED";
      if (e && e.billed === true) await log(false);
      console.error("社刊 AI 整理失敗", JSON.stringify({ club, code, counted: !!(e && e.billed) }));
      return ctx.fail(code);
    }
    await log(true);
    const sections = (Array.isArray(out.sections) ? out.sections : []).filter((s: Any) => s && TYPES.includes(s.type) && typeof s.title === "string" && typeof s.body === "string").slice(0, MAX_SECTIONS)
      .map((s: Any) => ({ type: s.type, title: s.title.slice(0, 200), body: s.body.slice(0, 20000), sourceExcerpt: str(s.sourceExcerpt, 4000) }));
    console.log("社刊 AI 整理", JSON.stringify({ club, model: out.model, chars: source.length, inputTokens: out.inputTokens, outputTokens: out.outputTokens, sections: sections.length }));      // 不記錄內容
    const warnings = (Array.isArray(out.warnings) ? out.warnings : []).slice(0, 50).map((w: Any) => String(w).slice(0, 500));
    if (update) {
      // 只收「id 是送來的欄目之一」的修改，同一個欄目只收一次；欄目類型不能改
      const ids = new Set<string>(update.current.map((s: Any) => s.id)), seen = new Set<string>();
      const changes = (Array.isArray(out.changes) ? out.changes : []).filter((c: Any) => c && ids.has(c.id) && !seen.has(c.id) && typeof c.title === "string" && typeof c.body === "string" && !!seen.add(c.id))
        .map((c: Any) => ({ id: c.id, title: c.title.slice(0, 200), body: c.body.slice(0, 20000) }));
      return { ok: true, update: true, changes, sections: sections.slice(0, Math.max(0, MAX_SECTIONS - update.current.length)), warnings, aiUsed: used + 1, aiLimit: limit };
    }
    return { ok: true, sections, warnings, aiUsed: used + 1, aiLimit: limit };
  }

  if (action === "bulletin_desk_asset_delete") {
    if (!UUID.test(String(body.assetId || ""))) ctx.fail("BULLETIN_NOT_FOUND");
    const { data, error } = await ctx.admin.from("bulletin_assets").select("id,club_name,issue_id,kind,path").eq("id", String(body.assetId)).eq("club_name", club).maybeSingle();
    if (error) dbFail(ctx, error);
    if (!data) ctx.fail("BULLETIN_NOT_FOUND");
    await removeAssets(ctx, [data]);
    if (data.issue_id === null && row.fixed && row.fixed[data.kind] === data.id) {
      const fixed = { ...row.fixed }; delete fixed[data.kind];
      const st = await ctx.admin.from("bulletin_clubs").upsert({ ...row, fixed, updated_at: iso(ctx) }, { onConflict: "club_name" });
      if (st.error) dbFail(ctx, st.error);
    }
    return { ok: true };
  }
  return ctx.fail("BAD_REQUEST");
}

// ---------- 社友（LINE，已驗證 idToken 並查出綁定的社）：只能讀自己社已發行的社刊 ----------
export async function bulletinMember(action: string, body: Any, ctx: BulletinCtx, club: string): Promise<Any> {
  const published = () => ctx.admin.from("bulletin_issues").select("*").eq("club_name", club).eq("status", "published");

  // 這幾場行程有沒有社刊（行事曆用來決定要不要顯示「社刊」）
  if (action === "bulletin_events") {
    const ids: string[] = (Array.isArray(body.eventIds) ? body.eventIds : []).map(String).filter((x: string) => UUID.test(x)).slice(0, 300);
    if (!ids.length) return { ok: true, events: {} };
    const { data, error } = await published().in("event_id", ids).limit(300);
    if (error) { if (missing(error)) return { ok: true, events: {} }; ctx.fail("SERVER_ERROR", error.message); }
    return { ok: true, events: Object.fromEntries((data || []).map((r: Any) => [r.event_id, r.id])) };
  }
  if (action === "bulletin_list") {
    const { data, error } = await published().order("meeting_date", { ascending: false }).limit(60);
    if (error) { if (missing(error)) return { ok: true, issues: [] }; ctx.fail("SERVER_ERROR", error.message); }
    return { ok: true, issues: (data || []).map((r: Any) => ({ id: r.id, issueNo: r.issue_no, date: r.meeting_date || "", eventId: r.event_id || "" })) };
  }
  if (action === "bulletin_read") {
    const byEvent = !body.id && body.eventId;
    const key = String((byEvent ? body.eventId : body.id) || "");
    if (!UUID.test(key)) ctx.fail("BULLETIN_NOT_FOUND");
    const { data, error } = await published().eq(byEvent ? "event_id" : "id", key).limit(1);
    if (error) dbFail(ctx, error);
    const it = (data || [])[0];
    if (!it) ctx.fail("BULLETIN_NOT_FOUND");                   // 草稿、別社的、不存在的：回應完全相同
    const rows = (await assetRows(ctx, club, it.id)).concat(await assetRows(ctx, club, null));
    const settings = await clubRow(ctx, club);
    const issue = readerView(club, it, it.published_content || {}, settings && settings.fixed, await signed(ctx, rows), "published");
    return { ok: true, issue: { ...issue, guestToken: await ensureGuestToken(ctx, it) } };      // 社友的閱讀頁用這個代碼畫貴賓 QR Code
  }
  return ctx.fail("BAD_REQUEST");
}

// ---------- 貴賓（不用登入）：只憑貴賓代碼讀「那一期」已發行的內容 ----------
const TOKEN = /^[0-9a-f]{32}$/;
// 第一次有社友開啟已發行的社刊時才產生代碼。資料表還沒有 guest_token 欄位（還沒重跑 bulletin.sql）就不提供，不影響社友閱讀
async function ensureGuestToken(ctx: BulletinCtx, it: Any): Promise<string> {
  if (TOKEN.test(String(it.guest_token || ""))) return it.guest_token;
  const token = Array.from(crypto.getRandomValues(new Uint8Array(16))).map((b) => b.toString(16).padStart(2, "0")).join("");
  const up = await ctx.admin.from("bulletin_issues").upsert({ ...it, guest_token: token }, { onConflict: "id" });
  if (up.error) { console.error("貴賓代碼無法建立", String(up.error.message || "").slice(0, 80)); return ""; }
  // 兩位社友同時第一次開啟時，以資料庫裡最後留下的那一個為準
  const { data } = await ctx.admin.from("bulletin_issues").select("*").eq("id", it.id).maybeSingle();
  return data && TOKEN.test(String(data.guest_token || "")) ? data.guest_token : "";
}
export async function bulletinGuest(body: Any, ctx: BulletinCtx): Promise<Any> {
  const token = String((body && body.token) || "");
  if (!TOKEN.test(token)) ctx.fail("BULLETIN_NOT_FOUND");
  const { data, error } = await ctx.admin.from("bulletin_issues").select("*").eq("guest_token", token).eq("status", "published").limit(1);
  if (error) ctx.fail("BULLETIN_NOT_FOUND");                  // 含「欄位還沒建立」：一律當作找不到
  const it = (data || [])[0];
  if (!it) ctx.fail("BULLETIN_NOT_FOUND");                    // 代碼不對、已取消發行：回應完全相同
  const club = String(it.club_name);
  const rows = (await assetRows(ctx, club, it.id)).concat(await assetRows(ctx, club, null));
  const settings = await clubRow(ctx, club);
  return { ok: true, issue: readerView(club, it, it.published_content || {}, settings && settings.fixed, await signed(ctx, rows), "published") };      // 不含貴賓代碼
}

// ---------- 行事曆後台（後台密碼）：逐社開放社刊與 AI 整理 ----------
export async function bulletinAdmin(action: string, body: Any, ctx: BulletinCtx, clubNames: string[]): Promise<Any> {
  if (action === "bulletin_admin_save") {
    const club = String(body.club || "");
    if (!clubNames.includes(club)) ctx.fail("BAD_REQUEST");
    const old = await clubRow(ctx, club);
    const limit = Math.max(0, Math.min(200, Math.round(Number(body.aiLimit === undefined ? (old ? old.ai_monthly_limit : 8) : body.aiLimit) || 0)));
    const enabled = body.enabled === undefined ? !!(old && old.enabled) : body.enabled === true;
    const next = { club_name: club, enabled, ai_enabled: enabled && (body.aiEnabled === undefined ? !!(old && old.ai_enabled) : body.aiEnabled === true),      // 社刊關閉時 AI 一併關閉
      ai_monthly_limit: limit, fixed: (old && old.fixed) || {}, updated_at: iso(ctx) };
    const r = await ctx.admin.from("bulletin_clubs").upsert(next, { onConflict: "club_name" });
    if (r.error) dbFail(ctx, r.error);
  } else if (action !== "bulletin_admin_get") {
    ctx.fail("BAD_REQUEST");
  }
  const on = await ctx.admin.from("bulletin_clubs").select("club_name,enabled,ai_enabled,ai_monthly_limit,updated_at").order("club_name", { ascending: true });
  if (on.error) dbFail(ctx, on.error);
  const all = await ctx.admin.from("bulletin_issues").select("club_name,status").limit(20000);
  if (all.error) dbFail(ctx, all.error);
  const clubs = [];
  for (const r of on.data || []) {
    const mine = (all.data || []).filter((x: Any) => x.club_name === r.club_name);
    clubs.push({ club: r.club_name, enabled: !!r.enabled, aiEnabled: !!r.ai_enabled, aiLimit: Number(r.ai_monthly_limit) || 0, aiUsed: r.ai_enabled ? await bulletinAiUsed(ctx, r.club_name) : 0,
      issues: mine.length, published: mine.filter((x: Any) => x.status === "published").length, at: r.updated_at });
  }
  return { ok: true, clubs };
}
