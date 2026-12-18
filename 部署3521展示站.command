#!/bin/bash
# 把「目前這個分支已提交的內容」部署到 3521 展示站（https://3521d.vercel.app）。不會動到 3523 正式站。
# 登入：優先用鑰匙圈裡的部署金鑰（設定Vercel部署金鑰.command）；沒有才開瀏覽器請您登入。
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
# 檢查金鑰：直接問 Vercel「這把金鑰看不看得到 3521d 這個專案」。（不能用 vercel whoami：只限單一專案的金鑰不允許查帳號名稱）
check_token() { printf 'Authorization: Bearer %s\n' "$1" | curl -s -m 20 -o /dev/null -w '%{http_code}' -H @- "https://api.vercel.com/v9/projects/prj_acXk10PyhsOtwkJBsFPCSh7kG7S7?teamId=team_3Dp0d98EYRXw2g6HD4nKauap"; }
pause() { echo; read -r -p "按 Enter 關閉視窗…" _; }
echo "【1/3】確認 Vercel 登入"
# 先用鑰匙圈裡的部署金鑰（點兩下「設定Vercel部署金鑰.command」存一次即可）；沒有或已失效才開瀏覽器登入
TOK="$(security find-generic-password -a "$USER" -s "vercel-deploy-token-3521d" -w 2>/dev/null)"
if [ -n "$TOK" ] && [ "$(check_token "$TOK")" = "200" ]; then
  export VERCEL_TOKEN="$TOK"; echo "使用鑰匙圈裡的部署金鑰。"
else
  [ -n "$TOK" ] && echo "⚠️ 鑰匙圈裡的部署金鑰已經不能用（可能被刪除或過期），這次改用瀏覽器登入。之後請再點一次「設定Vercel部署金鑰.command」。"
  if ! vercel whoami >/dev/null 2>&1; then
    echo "目前沒有登入。接下來會開啟瀏覽器，請用平常的 Vercel 帳號登入並按允許，再回到這個視窗。"
    echo "（點兩下「設定Vercel部署金鑰.command」存一次金鑰，以後就不用每次登入。）"
    vercel login || { echo "❌ 登入沒有完成，網站沒有更新。"; pause; exit 1; }
  fi
fi
echo "【2/3】準備檔案"
T="$(mktemp -d)" || exit 1
trap 'rm -rf "$T"' EXIT
git archive HEAD | tar x -C "$T" || { echo "❌ 準備檔案失敗，網站沒有更新。"; pause; exit 1; }
mkdir -p "$T/.vercel"
echo '{"projectId":"prj_acXk10PyhsOtwkJBsFPCSh7kG7S7","orgId":"team_3Dp0d98EYRXw2g6HD4nKauap","projectName":"3521d"}' > "$T/.vercel/project.json"
echo "【3/3】部署到 3521 展示站（約 1 分鐘）"
if (cd "$T" && vercel deploy --prod --yes --build-env DISTRICT_CODE=3521); then
  sleep 3
  if [ "$(curl -s https://3521d.vercel.app/index.html | md5)" = "$(md5 -q "$T/index.html")" ]; then echo; echo "✅ 完成，3521 展示站已經是最新版。"; else echo; echo "⚠️ 已部署，但線上內容還沒更新，請把這個畫面截圖給 Claude。"; fi
else echo; echo "❌ 部署失敗，請把這個畫面截圖給 Claude。"; fi
pause
