// 會議記錄 Phase 0 可行性實測用的雲端小程式（只部署到 3521 測試專案，測完可整個刪除）
//
// 作用：收下手機錄音測試頁上傳的「錄音片段」與「測試日誌」，存進不公開的儲存空間 minutes-test。
// 不接社友資料、不碰 app_storage、不碰任何既有資料表。
//
// 兩組代碼（都放在 Supabase 的 secret，不寫在程式裡）：
//   MINUTES_TEST_CODE  ：測試網址上帶的代碼，只能「上傳」，不能讀取
//   MINUTES_TEST_ADMIN ：開發者讀取結果用，可以列出與下載
//
// 動作（都用網址參數 a=）：
//   POST a=chunk&k=&s=<場次>&p=<第幾段錄音>&n=<片段序號>&e=<副檔名>   body＝錄音片段（二進位）
//   POST a=log&k=&s=<場次>                                         body＝測試日誌（JSON）
//   GET  a=ping&k=                                                 確認代碼正確、服務正常
//   GET  a=setup&admin=                                            建立儲存空間（只需一次）
//   GET  a=list&admin=[&s=<場次>]                                   列出場次，或某場次的檔案
//   GET  a=sign&admin=&path=                                        取得 10 分鐘有效的下載網址
//   GET  a=purge&admin=&s=<場次>                                    刪除某場次的全部檔案

import { createClient } from "npm:@supabase/supabase-js@2";

const BUCKET = "minutes-test";
const MAX_CHUNK = 8 * 1024 * 1024; // 單一片段上限 8MB（30 秒片段實際約 0.25MB）
const MAX_LOG = 2 * 1024 * 1024;

const admin = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);
const CODE = Deno.env.get("MINUTES_TEST_CODE") || "";
const ADMIN = Deno.env.get("MINUTES_TEST_ADMIN") || "";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type",
  "Access-Control-Max-Age": "86400",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "content-type": "application/json; charset=utf-8" },
  });
}

// 只允許英數、底線、連字號：場次代號會變成儲存路徑，不能讓人塞進 ../ 之類的字
function safeId(v: string | null, max = 64): string {
  const s = String(v || "");
  return /^[A-Za-z0-9_-]+$/.test(s) && s.length <= max ? s : "";
}
function sameText(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
function pad(n: number, len: number): string {
  return String(n).padStart(len, "0");
}

async function listAll(prefix: string): Promise<{ name: string; size: number; at: string }[]> {
  const out: { name: string; size: number; at: string }[] = [];
  for (let offset = 0; offset < 20000; offset += 1000) {
    const { data, error } = await admin.storage.from(BUCKET).list(prefix, {
      limit: 1000,
      offset,
      sortBy: { column: "name", order: "asc" },
    });
    if (error) throw error;
    for (const f of data || []) {
      out.push({ name: f.name, size: Number(f.metadata?.size || 0), at: f.created_at || "" });
    }
    if (!data || data.length < 1000) break;
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  const url = new URL(req.url);
  const q = url.searchParams;
  const a = q.get("a") || "";

  try {
    // ── 開發者動作 ──────────────────────────────────────────────
    if (a === "setup" || a === "list" || a === "sign" || a === "purge") {
      if (!sameText(q.get("admin") || "", ADMIN)) return json({ ok: false, code: "FORBIDDEN" }, 403);

      if (a === "setup") {
        const { error } = await admin.storage.createBucket(BUCKET, { public: false, fileSizeLimit: MAX_CHUNK });
        if (error && !/exist/i.test(error.message)) throw error;
        return json({ ok: true, bucket: BUCKET });
      }
      if (a === "list") {
        const s = safeId(q.get("s"));
        if (!s) {
          const top = await listAll("");
          return json({ ok: true, sessions: top.map((f) => f.name) });
        }
        return json({ ok: true, session: s, files: await listAll(s) });
      }
      if (a === "sign") {
        const path = String(q.get("path") || "");
        if (!/^[A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+$/.test(path)) return json({ ok: false, code: "BAD_PATH" }, 400);
        const { data, error } = await admin.storage.from(BUCKET).createSignedUrl(path, 600);
        if (error) throw error;
        return json({ ok: true, url: data.signedUrl });
      }
      // purge
      const s = safeId(q.get("s"));
      if (!s) return json({ ok: false, code: "BAD_SESSION" }, 400);
      const files = await listAll(s);
      for (let i = 0; i < files.length; i += 100) {
        const { error } = await admin.storage.from(BUCKET).remove(files.slice(i, i + 100).map((f) => `${s}/${f.name}`));
        if (error) throw error;
      }
      return json({ ok: true, removed: files.length });
    }

    // ── 測試頁動作 ──────────────────────────────────────────────
    if (!sameText(q.get("k") || "", CODE)) return json({ ok: false, code: "BAD_CODE" }, 403);
    if (a === "ping") return json({ ok: true, now: new Date().toISOString() });

    const s = safeId(q.get("s"));
    if (!s) return json({ ok: false, code: "BAD_SESSION" }, 400);

    if (a === "chunk" && req.method === "POST") {
      const p = Number(q.get("p"));
      const n = Number(q.get("n"));
      const e = safeId(q.get("e"), 5) || "bin";
      if (!Number.isInteger(p) || p < 0 || p > 999 || !Number.isInteger(n) || n < 0 || n > 99999) {
        return json({ ok: false, code: "BAD_SEQ" }, 400);
      }
      const buf = new Uint8Array(await req.arrayBuffer());
      if (!buf.length) return json({ ok: false, code: "EMPTY" }, 400);
      if (buf.length > MAX_CHUNK) return json({ ok: false, code: "TOO_LARGE" }, 413);
      const path = `${s}/p${pad(p, 3)}-${pad(n, 5)}.${e}`;
      // upsert：同一片段重傳（手機以為沒傳成功）時直接蓋掉，不會變成兩份
      const { error } = await admin.storage.from(BUCKET).upload(path, buf, {
        contentType: "application/octet-stream",
        upsert: true,
      });
      if (error) throw error;
      return json({ ok: true, path, size: buf.length });
    }

    if (a === "log" && req.method === "POST") {
      const text = await req.text();
      if (text.length > MAX_LOG) return json({ ok: false, code: "TOO_LARGE" }, 413);
      JSON.parse(text); // 不是 JSON 就丟錯
      const { error } = await admin.storage.from(BUCKET).upload(`${s}/log.json`, new TextEncoder().encode(text), {
        contentType: "application/json",
        upsert: true,
      });
      if (error) throw error;
      return json({ ok: true });
    }

    return json({ ok: false, code: "UNKNOWN_ACTION" }, 400);
  } catch (err) {
    console.error("minutes-test", a, (err as Error)?.message || err);
    return json({ ok: false, code: "SERVER_ERROR" }, 500);
  }
});
