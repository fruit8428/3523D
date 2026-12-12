-- ============================================================
-- 司儀稿：司儀用社的登入密碼進報名系統，按「司儀稿」開啟另一個網站（司儀稿系統）編稿、上台
-- ============================================================
-- 司儀稿本身（講稿、段落）不存在這裡，存在司儀稿系統自己的資料表。這裡只有兩件事：
--   1. 哪些社可以用（逐社開放，預設全部關閉），以及每月 AI 次數上限。由行事曆後台設定。
--   2. 「入場券」：司儀按下按鈕時發一組一次性的亂碼，司儀稿系統拿它回來問「這是哪一社」。
--      這樣社的登入密碼不用傳到另一個網站。入場券 60 秒內有效、用一次就刪掉；資料表裡只存它的雜湊，不存原文。
-- 兩張表 RLS 開啟、不建立 policy、收回 anon 權限＝前端完全讀不到，只有雲端小程式 line-checkin 能讀寫。
-- 可以重複執行。

create table if not exists public.mc_script_clubs (
    club_name        text primary key,
    enabled          boolean not null default false,
    ai_monthly_limit integer not null default 30,      -- 建立新稿、重新切分、請 AI 修改流程，每次算一次
    updated_at       timestamptz not null default now()
);
alter table public.mc_script_clubs enable row level security;
revoke all on public.mc_script_clubs from anon, authenticated;

create table if not exists public.mc_script_tickets (
    ticket_hash text primary key,                       -- 入場券的 SHA-256（不存原文）
    club_name   text not null,
    expires_at  timestamptz not null,
    created_at  timestamptz not null default now()
);
create index if not exists mc_script_tickets_club_idx on public.mc_script_tickets (club_name, expires_at);
alter table public.mc_script_tickets enable row level security;
revoke all on public.mc_script_tickets from anon, authenticated;
