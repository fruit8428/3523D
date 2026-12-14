#!/bin/bash
# 把「報名主資料每小時備份」的 SQL 複製到剪貼簿，並打開 3523 的 SQL Editor。
# 之後在 SQL Editor 的空白處按 ⌘V 貼上，再按右下角的 Run（或 ⌘Enter）。
cd "$(dirname "$0")"
pbcopy < supabase/sql/app_storage_backup.sql
echo "✅ SQL 已複製到剪貼簿（$(wc -l < supabase/sql/app_storage_backup.sql | tr -d ' ') 行）。"
echo "接著會打開 3523 的 SQL Editor：在空白處按 ⌘V 貼上，再按 Run。"
open "https://supabase.com/dashboard/project/ncrvmhfggfczicpyebvn/sql/new"
echo
read -n 1 -s -r -p "可以關閉這個視窗了（按任意鍵）"
