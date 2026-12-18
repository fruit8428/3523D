// 社友換社：把留在舊社的 LINE 綁定接到新社（club_bindings 的 incoming、club_bind_transfer）。假資料庫。
// 執行：deno run --no-check --node-modules-dir=none -A supabase/tests/bind_transfer.ts
import { handle } from "../functions/line-checkin/lib.ts";
const ok = (name: string, cond: boolean, x?: any) => { console.log((cond ? "✅ " : "❌ ") + name + (cond || x === undefined ? "" : " " + JSON.stringify(x).slice(0, 400))); if (!cond) Deno.exitCode = 1; };
const members: any = {
  北安社: [{ id: 1, name: "楊育遠", nickname: "Bobby" }, { id: 2, name: "林玉芝", nickname: "Sherry" }, { id: 3, name: "陳大同", nickname: "Tom" }, { id: 4, name: "王小明", nickname: "Ming" }],
  陽明社: [{ id: 1, name: "陳大同", nickname: "Tom" }],       // 陽明社還有一位同名的陳大同（仍在社友庫）
  松山社: [],
};
const T: Record<string, any[]> = {
  line_bindings: [
    { line_user_id: "U1", club_name: "陽明社", person_key: "楊育遠|Bobby", full_name: "楊育遠", nickname: "Bobby", display_name: "Bobby楊", bound_at: "2026-11-01" },   // 已不在陽明社友庫 → 可以接
    { line_user_id: "U2", club_name: "陽明社", person_key: "陳大同|Tom", full_name: "陳大同", nickname: "Tom", display_name: "Tom", bound_at: "2026-11-02" },            // 陽明社還有這個人 → 不能接
    { line_user_id: "U3", club_name: "北安社", person_key: "林玉芝|Sherry", full_name: "林玉芝", nickname: "Sherry", display_name: "S", bound_at: "2026-11-03" },
    { line_user_id: "U4", club_name: "松山社", person_key: "林玉芝|Sherry", full_name: "林玉芝", nickname: "Sherry", display_name: "另一支", bound_at: "2026-11-04" },     // 北安的林玉芝已綁定 → 不列
    { line_user_id: "U5", club_name: "松山社", person_key: "王小明|PP Ming", full_name: "王小明", nickname: "PP Ming", display_name: "明", bound_at: "2026-11-05" },      // 換社又換了 Nick Name → 可以接
  ],
  calendar_events: [{ id: "p1", layer: "private", club_name: "陽明社", owner_key: "楊育遠|Bobby", title: "私人" }, { id: "c1", layer: "club", club_name: "陽明社", owner_key: "", title: "陽明例會" }],
  calendar_ics: [{ club_name: "陽明社", person_key: "楊育遠|Bobby", token: "t" }],
};
const admin: any = { from(t: string) {
  const f: any[] = []; let one = false, upd: any = null, del = false;
  const b: any = {
    select() { return b; }, update(v: any) { upd = v; return b; }, delete() { del = true; return b; },
    eq(k: string, v: any) { f.push((r: any) => r[k] === v); return b; }, neq(k: string, v: any) { f.push((r: any) => r[k] !== v); return b; }, in(k: string, vs: any[]) { f.push((r: any) => vs.includes(r[k])); return b; },
    order() { return b; }, maybeSingle() { one = true; return b; },
    then(res: any) {
      if (t === "app_storage") return res({ data: { cats: [], divs: [], orders: {}, members, auth: { clubPasswords: { 北安社: "pw", 陽明社: "pw2" } } }, error: null });
      const rows = (T[t] ||= []).filter((r) => f.every((x) => x(r)));
      if (upd) rows.forEach((r) => Object.assign(r, upd));
      if (del) T[t] = T[t].filter((r) => !rows.includes(r));
      res({ data: one ? rows[0] || null : rows, error: null });
    } };
  return b; } };
const deps: any = { admin, defaultClubPassword: "" };
const call = async (action: string, o: any = {}) => { try { return await handle({ action, club: "北安社", clubPassword: "pw", ...o }, deps); } catch (e) { return { ok: false, code: (e as any).code || String(e) }; } };

let r: any = await call("club_bindings");
ok("名單多回「可以接過來的」：舊社已沒有他的才列（楊育遠、換了 Nick Name 的王小明）；舊社還有同名社友、本社已綁定的都不列", r.ok && r.incoming.map((x: any) => `${x.key}<${x.fromClub}`).sort().join() === "楊育遠|Bobby<陽明社,王小明|Ming<松山社" && r.bindings.length === 1, r.incoming);
ok("不回傳 LINE 使用者代碼", !JSON.stringify(r).includes("U1") && !JSON.stringify(r).includes("line_user_id"));
ok("密碼錯誤：擋下", (await call("club_bind_transfer", { clubPassword: "x", personKey: "楊育遠|Bobby", fromClub: "陽明社", fromKey: "楊育遠|Bobby" })).code === "CLUB_AUTH_FAILED");
ok("舊社社友庫還有那個名字：不能接（不能把別社現有社友的 LINE 拉過來）", (await call("club_bind_transfer", { personKey: "陳大同|Tom", fromClub: "陽明社", fromKey: "陳大同|Tom" })).code === "TRANSFER_NOT_ALLOWED" && T.line_bindings.find((x) => x.line_user_id === "U2").club_name === "陽明社");
ok("姓名不同：不能接", (await call("club_bind_transfer", { personKey: "陳大同|Tom", fromClub: "陽明社", fromKey: "楊育遠|Bobby" })).code === "TRANSFER_NOT_ALLOWED");
ok("本社沒有這位社友、來源是自己社、沒帶來源：擋下", (await call("club_bind_transfer", { personKey: "不存在|X", fromClub: "陽明社", fromKey: "楊育遠|Bobby" })).code === "BAD_REQUEST" && (await call("club_bind_transfer", { personKey: "楊育遠|Bobby", fromClub: "北安社", fromKey: "楊育遠|Bobby" })).code === "BAD_REQUEST" && (await call("club_bind_transfer", { personKey: "楊育遠|Bobby" })).code === "BAD_REQUEST");
ok("舊綁定不存在：TRANSFER_NOT_FOUND", (await call("club_bind_transfer", { personKey: "楊育遠|Bobby", fromClub: "松山社", fromKey: "楊育遠|Bobby" })).code === "TRANSFER_NOT_FOUND");
ok("本社那個名字已被別的 LINE 綁定：NAME_TAKEN", (await call("club_bind_transfer", { personKey: "林玉芝|Sherry", fromClub: "松山社", fromKey: "林玉芝|Sherry" })).code === "NAME_TAKEN");
r = await call("club_bind_transfer", { personKey: "楊育遠|Bobby", fromClub: "陽明社", fromKey: "楊育遠|Bobby" });
const u1 = T.line_bindings.find((x) => x.line_user_id === "U1");
ok("接過來：同一支 LINE 改綁到本社，名單立刻更新、不再列在可接清單", r.ok && u1.club_name === "北安社" && u1.person_key === "楊育遠|Bobby" && r.bindings.some((b: any) => b.key === "楊育遠|Bobby") && !r.incoming.some((x: any) => x.key === "楊育遠|Bobby"), r);
ok("私人行程與行事曆訂閱跟著走；舊社的社內行程不動", T.calendar_events[0].club_name === "北安社" && T.calendar_events[1].club_name === "陽明社" && T.calendar_ics[0].club_name === "北安社");
r = await call("club_bind_transfer", { personKey: "王小明|Ming", fromClub: "松山社", fromKey: "王小明|PP Ming" });
const u5 = T.line_bindings.find((x) => x.line_user_id === "U5");
ok("換社又換 Nick Name：綁定改成本社現在的名字", r.ok && u5.club_name === "北安社" && u5.person_key === "王小明|Ming" && u5.nickname === "Ming");
ok("其他人的綁定都沒被動到", T.line_bindings.find((x) => x.line_user_id === "U2").club_name === "陽明社" && T.line_bindings.find((x) => x.line_user_id === "U4").club_name === "松山社" && T.line_bindings.length === 5);
