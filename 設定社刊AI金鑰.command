#!/bin/bash
# 在 Finder 點兩下這個檔案：設定「社刊 AI 整理」要用的 Anthropic API 金鑰，並選擇要用哪一個模型。
#   - 執秘按「AI 幫我分類整理」時，報名系統的雲端小程式會用這把金鑰呼叫 AI。每次呼叫都有費用，由這把金鑰所屬的帳號支付。
#   - 金鑰只存在 Supabase 的 secrets，不會寫進程式、也不會出現在網頁上。
#   - 哪些社可以用、每月幾次，在行事曆後台「⑧ 社刊（允許使用的社）」設定；沒有開放 AI 的社不會用到這把金鑰。
#   - 想停用 AI 整理：到 Supabase 的 secrets 把 BULLETIN_ANTHROPIC_API_KEY 刪掉即可，其他社刊功能照常。
cd "$(dirname "$0")"
echo "========================================"
echo " 設定 社刊 AI 整理的金鑰與模型"
echo "========================================"
echo "要設定哪一個地區？"
echo "  1) 3521 展示站"
echo "  2) 3523 正式站"
read -p "請輸入 1 或 2，再按 Enter：" W
if [ "$W" = "1" ]; then REF=dkzpznvhqzvpeiajyyab; NAME=3521; elif [ "$W" = "2" ]; then REF=ncrvmhfggfczicpyebvn; NAME=3523; else echo "❌ 沒有選擇，已取消。"; read -p "按 Enter 關閉視窗…"; exit 1; fi
echo
echo "要用哪一個模型？（價格是每次整理一期社刊的粗估，實際依文字量而定）"
echo "  1) Haiku 5.5   最便宜，每次約 0.2 元台幣"
echo "  2) Sonnet 5.5  中階，  每次約 4～5 元台幣"
echo "  3) Opus 5.5    高階，  每次約 9 元台幣"
echo "  （不確定的話，先點「比較社刊AI模型.command」看三種的實際效果再決定）"
read -p "請輸入 1、2 或 3，再按 Enter：" M
if [ "$M" = "1" ]; then MODEL=claude-haiku-5-5; elif [ "$M" = "2" ]; then MODEL=claude-sonnet-5-5; elif [ "$M" = "3" ]; then MODEL=claude-opus-5-5; else echo "❌ 沒有選擇，已取消。"; read -p "按 Enter 關閉視窗…"; exit 1; fi
echo
echo "接下來是 API 金鑰。"
echo "  ・第一次設定，或要換一把新的金鑰：到備忘錄複製金鑰後貼在這裡。"
echo "  ・只是要換模型、金鑰不變：什麼都不要貼，直接按 Enter。"
read -s -p "請貼上 API 金鑰（貼上時畫面不會顯示），再按 Enter：" SEC; echo
SEC="$(echo -n "$SEC" | tr -d '[:space:]')"
if [ -z "$SEC" ]; then
  # 沒貼金鑰＝只換模型，沿用雲端已經存的那把金鑰
  echo "沒有貼金鑰：只更換模型，金鑰沿用原本的。"
  supabase secrets set BULLETIN_AI_MODEL="$MODEL" --project-ref $REF
  if [ $? -eq 0 ]; then echo; echo "✅ $NAME 的模型已改為 $MODEL（金鑰沒有變動）。"; echo "   如果這個地區從來沒有設定過金鑰，AI 整理仍然不能用，請重新執行並貼上金鑰。"; else echo; echo "❌ 設定失敗，請把上面的紅字截圖給 Claude。"; fi
  echo; read -p "按 Enter 關閉視窗…"; exit 0
fi
case "$SEC" in sk-ant-*) ;; *) echo "⚠️ Anthropic 的金鑰通常是 sk-ant- 開頭，你貼上的不是，請確認有沒有貼錯。"; read -p "仍要繼續設定嗎？(y/N) " A; [ "$A" = "y" ] || [ "$A" = "Y" ] || exit 1;; esac
supabase secrets set BULLETIN_ANTHROPIC_API_KEY="$SEC" BULLETIN_AI_MODEL="$MODEL" --project-ref $REF
if [ $? -eq 0 ]; then echo; echo "✅ $NAME 已設定完成（模型：$MODEL）！回到 Claude 說「AI 金鑰設好了」。"; else echo; echo "❌ 設定失敗，請把上面的紅字截圖給 Claude。"; fi
echo; read -p "按 Enter 關閉視窗…"
