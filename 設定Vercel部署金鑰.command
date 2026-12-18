#!/bin/bash
# 在 Finder 點兩下這個檔案：把 Vercel 的「部署金鑰」（Token）存進這台 Mac 的「鑰匙圈」。
#   - 存好之後，「部署3521展示站.command」就不用每次開瀏覽器登入。
#   - 金鑰只存在這台電腦的鑰匙圈（macOS 內建、加密保存），不會寫進程式、不會上傳到 GitHub。
#   - 再執行一次＝換一把新的；最下面有刪除的方法。
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
NAME="vercel-deploy-token-3521d"
# 檢查金鑰：直接問 Vercel「這把金鑰看不看得到 3521d 這個專案」。（不能用 vercel whoami：只限單一專案的金鑰不允許查帳號名稱）
check_token() { printf 'Authorization: Bearer %s\n' "$1" | curl -s -m 20 -o /dev/null -w '%{http_code}' -H @- "https://api.vercel.com/v9/projects/prj_acXk10PyhsOtwkJBsFPCSh7kG7S7?teamId=team_3Dp0d98EYRXw2g6HD4nKauap"; }
pause() { echo; read -r -p "按 Enter 關閉視窗…" _; }
echo "========================================"
echo " 設定 Vercel 部署金鑰（3521 展示站用）"
echo "========================================"
echo "接下來會開啟 Vercel 的金鑰頁面，請在那一頁："
echo "  1. Token Name 填：3521 deploy（名稱隨意，方便日後辨認）"
echo "  2. Scope 點選 3521d（這把金鑰就只能部署 3521 展示站）"
echo "  3. Expiration 選 No Expiration（不會過期）"
echo "  4. 按 Create，畫面會出現一串金鑰（只顯示這一次），按複製"
echo
read -r -p "準備好了按 Enter 開啟頁面…" _
open "https://vercel.com/account/settings/tokens"
echo
read -r -s -p "請貼上金鑰（貼上時畫面不會顯示），再按 Enter：" TOK; echo
TOK="$(printf '%s' "$TOK" | tr -d '[:space:]')"
if [ -z "$TOK" ]; then echo "❌ 沒有收到內容，已取消。"; pause; exit 1; fi
echo "檢查金鑰是否可用…"
CODE="$(check_token "$TOK")"
if [ "$CODE" != "200" ]; then
  echo "❌ Vercel 不接受這把金鑰（回應代碼 $CODE），沒有儲存。"
  echo "   401／403＝金鑰貼錯、沒複製完整，或 Scope 不是 3521d；000＝網路連不上。請把這個畫面截圖給 Claude。"
  pause; exit 1
fi
if security add-generic-password -U -a "$USER" -s "$NAME" -l "Vercel 部署金鑰（3521 展示站）" -w "$TOK" 2>/dev/null; then
  echo; echo "✅ 已存進鑰匙圈。之後點「部署3521展示站.command」就不用再登入。"
else
  echo; echo "❌ 存進鑰匙圈失敗，請把這個畫面截圖給 Claude。"
fi
echo
echo "（日後要刪除：打開「鑰匙圈存取」App，搜尋 $NAME 刪除；並到 Vercel 的金鑰頁面把那把金鑰按 Delete。）"
pause
