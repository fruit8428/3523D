#!/bin/bash
# 把「社慶／分區聯合例會」需要的 SQL 複製到剪貼簿，並打開 3523 的 SQL Editor。
# 之後在 SQL Editor 的空白處按 ⌘V 貼上，再按右下角的 Run（或 ⌘Enter）。可以重複執行，不會弄壞資料。
cd "$(dirname "$0")"
{ cat supabase/sql/hosted_events.sql; echo; cat supabase/sql/member_rename.sql; } | pbcopy
echo "✅ SQL 已複製到剪貼簿。"
echo "接著會打開 3523 的 SQL Editor：在空白處按 ⌘V 貼上，再按 Run。"
echo "看到「Success. No rows returned」就是成功。"
open "https://supabase.com/dashboard/project/ncrvmhfggfczicpyebvn/sql/new"
echo
read -n 1 -s -r -p "可以關閉這個視窗了（按任意鍵）"
