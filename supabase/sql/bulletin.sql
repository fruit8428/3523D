-- ============================================================
-- 社刊：各社執秘每週編輯、發行；社友在 LINE 行事曆的例會行程上閱讀
-- ============================================================
-- 社刊內容含出席、財務等社內資料，也會多人先後編輯，不可以放進 app_storage，圖片也不可以放進公開的儲存空間。
--   - 四張表 RLS 開啟、不建立 policy、收回 anon 權限＝前端完全讀不到，只有雲端小程式 line-checkin 能讀寫。
--   - 圖片放在「不公開」的儲存空間 bulletin-assets（沒有任何 storage policy＝前端讀不到），
--     要顯示時由雲端小程式產生有期限的簽名網址。檔名是亂數，不含社名。
--   - 誰能讀：只有「已綁定 LINE 的本社社友」能讀本社「已發行」的社刊；草稿只有執秘（社的登入密碼）能讀。
--   - 逐社開放：由行事曆後台逐社開放社刊功能與 AI 整理（AI 有費用，另有每月次數上限）。預設全部關閉。
-- 可以重複執行。

-- 哪些社可以用社刊（enabled）、可不可以用 AI 整理（ai_enabled）、AI 每月次數上限；以及這個社固定的刊頭／內頁刊頭／頁尾
create table if not exists public.bulletin_clubs (
    club_name        text primary key,
    enabled          boolean not null default false,
    ai_enabled       boolean not null default false,
    ai_monthly_limit integer not null default 8,
    fixed            jsonb not null default '{}'::jsonb,     -- { head, headInner, foot }：各是 bulletin_assets 的 id
    updated_at       timestamptz not null default now()
);
alter table public.bulletin_clubs enable row level security;
revoke all on public.bulletin_clubs from anon, authenticated;

-- 一期社刊一列。content＝執秘正在編輯的內容；published_content＝發行當下的內容（社友讀到的是這一份）
create table if not exists public.bulletin_issues (
    id                uuid primary key default gen_random_uuid(),
    club_name         text not null,
    issue_no          text not null,                         -- 第幾次例會（文字，照各社習慣）
    meeting_date      date,
    event_id          uuid,                                  -- 對應行事曆的哪一場例會（calendar_events.id；行程被刪除時這裡不會自動清掉，由程式處理）
    status            text not null default 'draft' check (status in ('draft', 'published')),
    approved          boolean not null default false,        -- 執秘勾選「已核對」；改了內容要重新核對
    content           jsonb not null default '{}'::jsonb,
    published_content jsonb,
    published_at      timestamptz,
    created_at        timestamptz not null default now(),
    updated_at        timestamptz not null default now(),
    unique (club_name, issue_no)
);
create index if not exists bulletin_issues_club on public.bulletin_issues (club_name, meeting_date desc);
create index if not exists bulletin_issues_event on public.bulletin_issues (event_id) where event_id is not null;
alter table public.bulletin_issues enable row level security;
revoke all on public.bulletin_issues from anon, authenticated;

-- 一張圖片一列。issue_id 是空的＝這個社固定的刊頭／內頁刊頭／頁尾；有值＝那一期的照片
create table if not exists public.bulletin_assets (
    id         uuid primary key default gen_random_uuid(),
    club_name  text not null,
    issue_id   uuid,
    kind       text not null check (kind in ('head', 'headInner', 'foot', 'photo')),
    path       text not null unique,                         -- 儲存空間裡的檔名（亂數）
    width      integer not null default 0,
    height     integer not null default 0,
    bytes      integer not null default 0,
    created_at timestamptz not null default now()
);
create index if not exists bulletin_assets_issue on public.bulletin_assets (club_name, issue_id);
alter table public.bulletin_assets enable row level security;
revoke all on public.bulletin_assets from anon, authenticated;

-- AI 整理的使用紀錄（計算每月次數、對帳用）。不存社刊內容
create table if not exists public.bulletin_ai_log (
    id          bigserial primary key,
    club_name   text not null,
    used_at     timestamptz not null default now(),
    ok          boolean not null default true,
    input_chars integer not null default 0
);
create index if not exists bulletin_ai_log_club on public.bulletin_ai_log (club_name, used_at desc);
alter table public.bulletin_ai_log enable row level security;
revoke all on public.bulletin_ai_log from anon, authenticated;

-- 不公開的儲存空間：單檔上限 2MB、只收 JPEG 與 PNG（上傳前畫面會先縮圖）
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('bulletin-assets', 'bulletin-assets', false, 2097152, array['image/jpeg', 'image/png'])
on conflict (id) do update set public = false, file_size_limit = 2097152, allowed_mime_types = array['image/jpeg', 'image/png'];

-- 貴賓代碼（2026-11-29）：社友的閱讀頁把它顯示成 QR Code，貴賓掃了不用登入就能看「那一期」已發行的社刊。
-- 代碼是雲端小程式產生的 128 位元亂數；執秘取消發行後，代碼就讀不到東西。
alter table public.bulletin_issues add column if not exists guest_token text;
create unique index if not exists bulletin_issues_guest on public.bulletin_issues (guest_token) where guest_token is not null;

