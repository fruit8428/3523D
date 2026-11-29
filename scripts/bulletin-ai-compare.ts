// 用同一段 LINE 訊息比較三種模型整理社刊的效果、速度與費用（由「比較社刊AI模型.command」呼叫）。
// 用的是雲端小程式同一個模組（bulletin-ai.ts），所以提示詞、輸出格式與正式環境完全相同。
// 金鑰從環境變數 BULLETIN_COMPARE_KEY 讀取，不寫入任何檔案。每個模型各呼叫一次，會產生費用。
import { makeBulletinAi, BULLETIN_TYPE_LABELS, BulletinAiError } from "../supabase/functions/line-checkin/bulletin-ai.ts";

const out = Deno.args[0];
const key = (Deno.env.get("BULLETIN_COMPARE_KEY") || "").trim();
if (!out || !key) { console.error("缺少輸出資料夾或金鑰"); Deno.exit(1); }
const source = (await Deno.readTextFile(`${out}/原始訊息.txt`)).trim();
// 每百萬 token 的美金價格（輸入／輸出），Anthropic 官方價目 2026-11-03；匯率用 32 粗估
const MODELS = [
  { id: "claude-haiku-5-5", name: "Haiku 5.5", inPrice: 0.10, outPrice: 0.50 },
  { id: "claude-sonnet-5-5", name: "Sonnet 5.5", inPrice: 2, outPrice: 10 },
  { id: "claude-opus-5-5", name: "Opus 5.5", inPrice: 4, outPrice: 20 },
];
const TWD = 32;
const rows: string[] = [];
let failed = 0;
for (const m of MODELS) {
  const t0 = Date.now();
  try {
    const r = await makeBulletinAi({ apiKey: key, model: m.id, effort: "low" })(source);
    const secs = (Date.now() - t0) / 1000;
    const usd = (r.inputTokens * m.inPrice + r.outputTokens * m.outPrice) / 1e6;
    // 原文裡的數字有沒有都保留下來（粗略檢查有沒有漏掉或改動數字）
    const nums = (s: string) => new Set(s.match(/\d+/g) || []);
    const src = nums(source), got = nums(r.sections.map((s) => s.title + s.body).join("\n"));
    const lost = [...src].filter((n) => !got.has(n)), added = [...got].filter((n) => !src.has(n));
    console.log(`✅ ${m.name}：${secs.toFixed(1)} 秒，${r.sections.length} 個欄目，約 ${(usd * TWD).toFixed(2)} 元台幣`);
    rows.push(`| ${m.name} | ${secs.toFixed(1)} 秒 | ${r.sections.length} | ${r.warnings.length} | ${r.inputTokens} / ${r.outputTokens} | US$${usd.toFixed(4)}（約 ${(usd * TWD).toFixed(2)} 元） | ${lost.length} | ${added.length} |`);
    const md = [`# ${m.name}（${m.id}）`, "", `耗時 ${secs.toFixed(1)} 秒；輸入 ${r.inputTokens}、輸出 ${r.outputTokens} token；約 US$${usd.toFixed(4)}（${(usd * TWD).toFixed(2)} 元台幣）`, "",
      `原文有、結果沒有的數字（${lost.length}）：${lost.slice(0, 60).join("、") || "無"}`, `結果有、原文沒有的數字（${added.length}）：${added.slice(0, 60).join("、") || "無"}`, "",
      "## AI 的提醒", ...(r.warnings.length ? r.warnings.map((w) => `- ${w}`) : ["（無）"]), "",
      ...r.sections.flatMap((s) => [`## 【${BULLETIN_TYPE_LABELS[s.type] || s.type}】${s.title}`, "", s.body, "", `> 來源：${s.sourceExcerpt}`, ""])].join("\n");
    await Deno.writeTextFile(`${out}/${m.name}.md`, md);
    await Deno.writeTextFile(`${out}/${m.name}.json`, JSON.stringify(r, null, 2));
  } catch (e) {
    failed++;
    const code = e instanceof BulletinAiError ? e.code : String((e as Error).message || e).slice(0, 200);
    console.log(`❌ ${m.name}：失敗（${code}）`);
    rows.push(`| ${m.name} | 失敗：${code} | | | | | | |`);
    if (e instanceof BulletinAiError && e.code === "BULLETIN_AI_AUTH") { console.log("   金鑰無效，其餘模型不再嘗試。"); break; }
  }
}
await Deno.writeTextFile(`${out}/比較結果.md`, [`# 社刊 AI 整理：三種模型比較`, "", `原始訊息 ${source.length} 個字。思考深度一律用 low。費用以官方價目（2026-11-03）與匯率 ${TWD} 估算。`, "",
  "| 模型 | 耗時 | 欄目數 | 提醒數 | token（輸入／輸出） | 這一次的費用 | 漏掉的數字 | 多出來的數字 |", "|---|---|---|---|---|---|---|---|", ...rows, "",
  "「漏掉／多出來的數字」是把原文與結果裡出現的數字互相比對，只是粗略的檢查（例如把 11/25 整理成 11月25日 不會被算成改動）。內容好不好仍要人看。"].join("\n"));
Deno.exit(failed === MODELS.length ? 1 : 0);
