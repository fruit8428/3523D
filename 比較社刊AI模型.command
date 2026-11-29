#!/bin/bash
# 在 Finder 點兩下這個檔案：用「一段真實的 LINE 訊息」比較三種 AI 模型整理社刊的效果、速度與費用。
#   用法：先在 LINE（或備忘錄）把這一期的訊息「全部複製」，再點兩下這個檔案。它會讀取剪貼簿裡的文字。
#   - 會實際呼叫三次 AI（三種模型各一次），會產生費用（三次合計約 15 元台幣以內，依文字量而定）。
#   - 金鑰只在這次執行中使用，不會被存下來。訊息內容會送到 Anthropic 的 AI 服務。
#   - 結果存到「下載」資料夾裡的「社刊AI比較」資料夾，做完跟 Claude 說一聲，由它幫你看結果。
cd "$(dirname "$0")"
echo "========================================"
echo " 比較 社刊 AI 整理的三種模型"
echo "========================================"
TXT="$(pbpaste)"
N=$(printf '%s' "$TXT" | wc -m | tr -d ' ')
if [ "$N" -lt 20 ]; then echo "❌ 剪貼簿裡沒有文字（或太短）。請先複製這一期的 LINE 訊息，再重新點兩下這個檔案。"; read -p "按 Enter 關閉視窗…"; exit 1; fi
echo "剪貼簿裡有 $N 個字，開頭是："
printf '%s\n' "$TXT" | head -4 | cut -c1-60 | sed 's/^/   │ /'
echo
read -p "要用這段文字來比較嗎？會實際呼叫 AI 並產生費用。(y/N) " A
if [ "$A" != "y" ] && [ "$A" != "Y" ]; then echo "已取消。"; read -p "按 Enter 關閉視窗…"; exit 1; fi
read -s -p "請貼上 Anthropic API 金鑰（貼上時畫面不會顯示；不會被存下來），再按 Enter：" SEC; echo
SEC="$(echo -n "$SEC" | tr -d '[:space:]')"
if [ -z "$SEC" ]; then echo "❌ 沒有收到金鑰，已取消。"; read -p "按 Enter 關閉視窗…"; exit 1; fi
OUT="$HOME/Downloads/社刊AI比較/$(date +%Y%m%d-%H%M%S)"
mkdir -p "$OUT"
printf '%s' "$TXT" > "$OUT/原始訊息.txt"
echo; echo "開始比較，三種模型依序執行，可能需要一兩分鐘…"; echo
BULLETIN_COMPARE_KEY="$SEC" deno run --no-check --node-modules-dir=none -A scripts/bulletin-ai-compare.ts "$OUT"
if [ $? -eq 0 ]; then echo; echo "✅ 完成。結果在：$OUT"; echo "   回到 Claude 說「AI 比較做好了」。"; open "$OUT"; else echo; echo "❌ 沒有全部完成，請把上面的訊息截圖給 Claude。"; fi
echo; read -p "按 Enter 關閉視窗…"
