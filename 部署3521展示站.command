#!/bin/bash
# 把「目前這個分支已提交的內容」部署到 3521 展示站（https://3521d.vercel.app）。不會動到 3523 正式站。
# Vercel 登入失效時會先開瀏覽器請您登入。
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
pause() { echo; read -r -p "按 Enter 關閉視窗…" _; }
echo "【1/3】確認 Vercel 登入"
if ! vercel whoami >/dev/null 2>&1; then
  echo "目前沒有登入。接下來會開啟瀏覽器，請用平常的 Vercel 帳號登入並按允許，再回到這個視窗。"
  vercel login || { echo "❌ 登入沒有完成，網站沒有更新。"; pause; exit 1; }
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
