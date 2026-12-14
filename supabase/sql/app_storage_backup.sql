-- 報名主資料每小時自動備份（2026-12-14）
--
-- 為什麼需要：報名主資料表 app_storage 是網頁用公開金鑰直接讀寫的（沒有上鎖），
-- 而且存檔是「整包覆寫」。有人蓄意破壞、兩台電腦互相蓋掉、或操作失誤時，要有地方找得回來。
--
-- 做法：資料庫自己每小時把 app_storage 整張表抄一份到 app_storage_backups。
--   ・備份表鎖住（RLS 開啟、沒有 policy、anon 沒有任何權限）：外人讀不到、也刪不掉。
--   ・內容跟上一份完全一樣就不存（半夜、沒活動的日子不會多佔空間）。
--   ・保留：3 天內每一份都留；3～60 天每天只留最後一份；超過 60 天刪除；
--           但最新的 5 份永遠不刪（很久沒人改資料時，仍然至少有備份）。
--   ・這個檔案完全不會更動 app_storage 的結構與權限，平常只「讀」它；只有您親自執行「還原」時才會寫回去。
--
-- 可以重複執行。3521、3523 用同一份（備份的是整張表，不看 key 名稱）。
--
-- ─────────────────────────────────────────────────────────────
-- 平常怎麼用（都在 Supabase 的 SQL Editor 貼上執行）
--
--   看有哪些備份：        select * from public.app_storage_backup_list();
--   現在馬上備份一份：    select public.app_storage_backup_run('manual');
--   看某一份裡某社某活動的報名表（不會改任何資料）：
--                         select public.app_storage_backup_peek(備份編號, '子活動名稱', '社名');
--   整個還原成某一份：    select public.app_storage_backup_restore(備份編號);
--       還原前會先自動把「現在的資料」再備份一份（種類 pre_restore），所以還原錯了還能再還原回來。
--       還原後請各台開著報名系統的電腦重新整理一次。
-- ─────────────────────────────────────────────────────────────

create extension if not exists pg_cron;

create table if not exists public.app_storage_backups (
    id           bigint generated always as identity primary key,
    taken_at     timestamptz not null default now(),
    kind         text        not null default 'hourly',   -- hourly（排程）／manual（手動）／pre_restore（還原前自動留的）
    content_hash text        not null,                    -- 內容指紋：跟上一份相同就不再存
    bytes        integer     not null,                    -- 內容轉成文字的長度（看大小用）
    data         jsonb       not null                     -- { app_storage 的 key: value, … }
);
create index if not exists app_storage_backups_taken_at_idx on public.app_storage_backups (taken_at desc);

alter table public.app_storage_backups enable row level security;
-- 刻意不建立任何 policy：anon／authenticated 完全讀不到、寫不了
revoke all on table public.app_storage_backups from public, anon, authenticated;

-- ── 備份一份（排程每小時呼叫；也可以手動呼叫）─────────────────────
create or replace function public.app_storage_backup_run(p_kind text default 'hourly')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
    v_kind    text := case when p_kind in ('hourly', 'manual', 'pre_restore') then p_kind else 'manual' end;
    v_data    jsonb;
    v_text    text;
    v_hash    text;
    v_last    text;
    v_id      bigint;
    v_removed integer := 0;
    v_n       integer;
begin
    select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) into v_data from public.app_storage;
    v_text := v_data::text;
    v_hash := md5(v_text);

    select content_hash into v_last from public.app_storage_backups order by taken_at desc, id desc limit 1;

    -- 資料表是空的：不存（否則「被清空」的狀態會一份份擠掉好的備份），也不清舊備份
    if v_data = '{}'::jsonb then
        return jsonb_build_object('ok', true, 'saved', false, 'reason', 'EMPTY_SOURCE');
    end if;

    if v_last is distinct from v_hash or v_kind = 'pre_restore' then
        insert into public.app_storage_backups (kind, content_hash, bytes, data)
        values (v_kind, v_hash, length(v_text), v_data)
        returning id into v_id;
    end if;

    -- 清理舊備份（最新的 5 份永遠保留）
    with keep_newest as (
        select id from public.app_storage_backups order by taken_at desc, id desc limit 5
    ),
    last_of_day as (   -- 每個台灣日期的最後一份
        select distinct on ((taken_at at time zone 'Asia/Taipei')::date) id
        from public.app_storage_backups
        order by (taken_at at time zone 'Asia/Taipei')::date, taken_at desc, id desc
    ),
    gone as (
        delete from public.app_storage_backups b
        where b.id not in (select id from keep_newest)
          and (
                b.taken_at < now() - interval '60 days'
             or (b.taken_at < now() - interval '3 days' and b.id not in (select id from last_of_day))
          )
        returning 1
    )
    select count(*) into v_removed from gone;

    select count(*) into v_n from public.app_storage_backups;
    return jsonb_build_object('ok', true, 'saved', v_id is not null, 'id', v_id,
                              'reason', case when v_id is null then 'UNCHANGED' end,
                              'removed', v_removed, 'total', v_n);
end;
$$;

-- ── 列出備份（最新的在最上面）─────────────────────────────────────
create or replace function public.app_storage_backup_list()
returns table (
    "備份編號"       bigint,
    "備份時間_台灣"  text,
    "種類"           text,
    "大小KB"         numeric,
    "主資料最後存檔" text,
    "有報名的活動數" integer,
    "報名表張數"     integer
)
language sql
security definer
set search_path = public
as $$
    select b.id,
           to_char(b.taken_at at time zone 'Asia/Taipei', 'YYYY-MM-DD HH24:MI'),
           case b.kind when 'hourly' then '每小時自動' when 'manual' then '手動' when 'pre_restore' then '還原前自動留的' else b.kind end,
           round(b.bytes / 1024.0, 1),
           coalesce(m.main ->> 'lastUpdated', ''),
           (select count(*)::int from jsonb_each(coalesce(m.main -> 'registrationOrders', '{}'::jsonb)) e
             where jsonb_typeof(e.value) = 'array' and jsonb_array_length(e.value) > 0),
           (select coalesce(sum(jsonb_array_length(e.value)), 0)::int from jsonb_each(coalesce(m.main -> 'registrationOrders', '{}'::jsonb)) e
             where jsonb_typeof(e.value) = 'array')
    from public.app_storage_backups b
    cross join lateral (
        -- 主資料那一筆（key 以 _spa_data_v3 結尾），沒有就當作空的
        select (select e.value from jsonb_each(b.data) e where e.key like '%\_spa\_data\_v3' limit 1) as main
    ) m
    order by b.taken_at desc, b.id desc;
$$;

-- ── 看某一份備份裡，某社在某活動的報名表（只讀）──────────────────────
create or replace function public.app_storage_backup_peek(p_id bigint, p_sub text, p_club text)
returns jsonb
language sql
security definer
set search_path = public
as $$
    select coalesce(
        (select o.value
           from public.app_storage_backups b,
                jsonb_each(b.data) k,
                jsonb_array_elements(coalesce(k.value -> 'registrationOrders' -> p_sub, '[]'::jsonb)) o
          where b.id = p_id and k.key like '%\_spa\_data\_v3'
            and o.value ->> 'clubName' = p_club
          limit 1),
        jsonb_build_object('found', false));
$$;

-- ── 整個還原成某一份 ───────────────────────────────────────────────
-- p_keys：只還原指定的 key（例如只還原繳費紀錄）；不給＝備份裡的全部 key。
-- 備份之後才新增的 key 不會被刪掉（只「寫回」備份裡有的）。
create or replace function public.app_storage_backup_restore(p_id bigint, p_keys text[] default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
    v_data   jsonb;
    v_at     timestamptz;
    v_before jsonb;
    v_stamp  text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
    v_keys   text[] := '{}';
    r        record;
    v_value  jsonb;
begin
    select data, taken_at into v_data, v_at from public.app_storage_backups where id = p_id;
    if v_data is null then
        return jsonb_build_object('ok', false, 'code', 'BACKUP_NOT_FOUND');
    end if;

    -- 先把現在的資料留一份，還原錯了還能再還原回來
    v_before := public.app_storage_backup_run('pre_restore');

    -- 鎖住整張表：還原進行中不讓別的存檔插進來
    lock table public.app_storage in share row exclusive mode;

    for r in select key, value from jsonb_each(v_data) loop
        if p_keys is not null and not (r.key = any (p_keys)) then
            continue;
        end if;
        v_value := r.value;
        -- 主資料換一個新的 lastUpdated：開著報名系統的電腦 15 秒內會發現版本變了、自動重新讀取
        if r.key like '%\_spa\_data\_v3' and jsonb_typeof(v_value) = 'object' then
            v_value := jsonb_set(v_value, '{lastUpdated}', to_jsonb(v_stamp), true);
        end if;
        insert into public.app_storage (key, value) values (r.key, v_value)
        on conflict (key) do update set value = excluded.value;
        v_keys := v_keys || r.key;
    end loop;

    return jsonb_build_object('ok', true, 'restored_from', p_id,
                              'backup_taken_at', to_char(v_at at time zone 'Asia/Taipei', 'YYYY-MM-DD HH24:MI'),
                              'keys', to_jsonb(v_keys),
                              'saved_current_as', v_before -> 'id',
                              'note', '請各台開著報名系統的電腦重新整理一次');
end;
$$;

-- 這四個函式只給資料庫管理者（SQL Editor）與 service_role 用，外人不能呼叫
revoke all on function public.app_storage_backup_run(text)              from public, anon, authenticated;
revoke all on function public.app_storage_backup_list()                 from public, anon, authenticated;
revoke all on function public.app_storage_backup_peek(bigint, text, text) from public, anon, authenticated;
revoke all on function public.app_storage_backup_restore(bigint, text[]) from public, anon, authenticated;
grant execute on function public.app_storage_backup_run(text)              to service_role;
grant execute on function public.app_storage_backup_list()                 to service_role;
grant execute on function public.app_storage_backup_peek(bigint, text, text) to service_role;
grant execute on function public.app_storage_backup_restore(bigint, text[]) to service_role;

-- ── 排程：每小時的第 7 分鐘備份一次（避開整點其他排程）─────────────────
do $$
begin
    if exists (select 1 from cron.job where jobname = 'app-storage-backup') then
        perform cron.unschedule('app-storage-backup');
    end if;
    perform cron.schedule('app-storage-backup', '7 * * * *', $cron$select public.app_storage_backup_run('hourly')$cron$);
end;
$$;

-- 裝好後立刻留第一份
select public.app_storage_backup_run('manual');
