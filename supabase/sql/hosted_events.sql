-- ============================================================================
-- 社慶、分區聯合例會（2026-12-17，規格 社慶與圖文選單.md）
-- 可以重複執行。要先跑過 calendar.sql、registration_self.sql。
-- 不改 app_storage 的結構與權限；只新增「只換掉一小塊」的函式（整列鎖定、一筆交易），不會蓋掉別社同時送出的報名。
-- 以下函式只開放 service_role（雲端小程式 line-checkin），anon 不能呼叫。
-- ============================================================================

-- 行程種類：''＝一般行程、'anniv'＝社慶、'joint'＝分區聯合例會（layer 一律是 club、club_name＝主辦社）
alter table public.calendar_events add column if not exists event_kind text not null default '';
create index if not exists calendar_events_kind on public.calendar_events (event_kind, end_at) where event_kind <> '';

-- 總監對社慶／聯合例會的回覆（沒有那一列＝待回覆）。不進所屬社的報名表，也不算費用。
create table if not exists public.calendar_gov_replies (
    event_id    uuid not null references public.calendar_events(id) on delete cascade,
    club_name   text not null,
    person_key  text not null,
    full_name   text not null default '',
    nickname    text not null default '',
    reply       text not null check (reply in ('yes', 'no')),
    replied_by  text not null default '',
    updated_at  timestamptz not null default now(),
    primary key (event_id, club_name, person_key)
);
alter table public.calendar_gov_replies enable row level security;
revoke all on public.calendar_gov_replies from anon, authenticated;

-- 建立／修改一場活動。p_fees＝{feeAnnivMeal, feeFlower}；金額有變時，已送出的報名表一併重算。
create or replace function public.hosted_event_save(p_cat text, p_name text, p_host text, p_create boolean, p_entry jsonb, p_date jsonb, p_deadline text, p_fees jsonb)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_main constant text := 'rotary_3523_spa_data_v3';
  v jsonb; v_i int; v_cat jsonb; v_key text := p_cat || '::' || p_name; v_own boolean;
  v_meal numeric := coalesce((p_fees->>'feeAnnivMeal')::numeric, 0);
  v_flower numeric := coalesce((p_fees->>'feeFlower')::numeric, 0);
begin
  if coalesce(p_cat,'') = '' or coalesce(p_name,'') = '' or coalesce(p_host,'') = '' or jsonb_typeof(p_entry) is distinct from 'object' then return 'BAD_REQUEST'; end if;
  select value into v from app_storage where key = v_main for update;
  if v is null then return 'NO_DATA'; end if;
  select (ord - 1)::int, c into v_i, v_cat from jsonb_array_elements(v->'categoriesData') with ordinality t(c, ord) where c->>'id' = p_cat limit 1;
  if v_cat is null or position('社慶' in coalesce(v_cat->>'name','')) = 0 then return 'NO_CATEGORY'; end if;

  -- 上層沒有就先補空物件（jsonb_set 不會自動建立中間層）
  if jsonb_typeof(v->'chairConfig') is distinct from 'object' then v := jsonb_set(v, '{chairConfig}', '{}'); end if;
  if jsonb_typeof(v->'chairConfig'->'hostedEvents') is distinct from 'object' then v := jsonb_set(v, '{chairConfig,hostedEvents}', '{}'); end if;
  if jsonb_typeof(v->'chairConfig'->'eventDates') is distinct from 'object' then v := jsonb_set(v, '{chairConfig,eventDates}', '{}'); end if;
  if jsonb_typeof(v->'chairConfig'->'regDeadlines') is distinct from 'object' then v := jsonb_set(v, '{chairConfig,regDeadlines}', '{}'); end if;
  if jsonb_typeof(v->'chairConfig'->'subEventFees') is distinct from 'object' then v := jsonb_set(v, '{chairConfig,subEventFees}', '{}'); end if;
  if jsonb_typeof(v->'appAuthData') is distinct from 'object' then v := jsonb_set(v, '{appAuthData}', '{}'); end if;
  if jsonb_typeof(v->'appAuthData'->'eventChairs') is distinct from 'object' then v := jsonb_set(v, '{appAuthData,eventChairs}', '{}'); end if;

  if p_create then
    -- 報名表以「子活動名稱」為索引，所以任何大類都不能同名
    if exists (select 1 from jsonb_array_elements(v->'categoriesData') c where c->'subEvents' ? p_name) or coalesce(v->'registrationOrders' ? p_name, false) then return 'EXISTS'; end if;
    v := jsonb_set(v, array['categoriesData', v_i::text, 'subEvents'], coalesce(v_cat->'subEvents', '[]'::jsonb) || to_jsonb(p_name), true);
    v := jsonb_set(v, array['appAuthData','eventChairs', v_key], jsonb_build_array(p_host), true);
  else
    if not coalesce(v_cat->'subEvents' ? p_name, false) then return 'NOT_FOUND'; end if;
    v_own := coalesce(v->'chairConfig'->'hostedEvents'->v_key->>'host', '') = p_host
          or (v->'chairConfig'->'hostedEvents'->v_key is null and coalesce(v->'appAuthData'->'eventChairs'->v_key ? p_host, false));
    if not v_own then return 'FORBIDDEN'; end if;
  end if;

  v := jsonb_set(v, array['chairConfig','hostedEvents', v_key], p_entry, true);
  v := jsonb_set(v, array['chairConfig','eventDates', v_key], p_date, true);
  if coalesce(p_deadline,'') = '' then v := v #- array['chairConfig','regDeadlines', v_key];
  else v := jsonb_set(v, array['chairConfig','regDeadlines', v_key], to_jsonb(p_deadline), true); end if;
  v := jsonb_set(v, array['chairConfig','subEventFees', v_key], coalesce(v->'chairConfig'->'subEventFees'->v_key, '{}'::jsonb) || p_fees, true);

  if jsonb_typeof(v->'registrationOrders'->p_name) = 'array' then
    v := jsonb_set(v, array['registrationOrders', p_name], coalesce((
      select jsonb_agg(o || jsonb_build_object('items', x.items, 'participantFee', x.meal, 'sponsorAmount', x.sp, 'grandTotal', x.meal + x.sp + coalesce((o->>'apportionmentFee')::numeric, 0)) order by ord)
        from jsonb_array_elements(v->'registrationOrders'->p_name) with ordinality t(o, ord),
        lateral (select coalesce((select jsonb_agg(it || jsonb_build_object('fee', v_meal) order by n) from jsonb_array_elements(coalesce(o->'items','[]'::jsonb)) with ordinality i(it, n)), '[]'::jsonb) as items,
                        jsonb_array_length(coalesce(o->'items','[]'::jsonb)) * v_meal as meal,
                        case when o->>'sponsorTier' = 'FLOWER' then v_flower else coalesce((o->>'sponsorAmount')::numeric, 0) end as sp) x
    ), '[]'::jsonb), true);
  end if;
  v := jsonb_set(v, '{lastUpdated}', to_jsonb(to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')), true);
  update app_storage set value = v where key = v_main;
  return 'OK';
end $$;

-- 刪除：只有主辦社、而且沒有人報名、沒有收款紀錄才可以
create or replace function public.hosted_event_delete(p_cat text, p_name text, p_host text)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_main constant text := 'rotary_3523_spa_data_v3'; v_pay constant text := 'rotary_3523_payment_records_v1';
  v jsonb; v_i int; v_cat jsonb; v_key text := p_cat || '::' || p_name; v_own boolean;
begin
  select value into v from app_storage where key = v_main for update;
  if v is null then return 'NO_DATA'; end if;
  select (ord - 1)::int, c into v_i, v_cat from jsonb_array_elements(v->'categoriesData') with ordinality t(c, ord) where c->>'id' = p_cat limit 1;
  if v_cat is null or not coalesce(v_cat->'subEvents' ? p_name, false) then return 'NOT_FOUND'; end if;
  v_own := coalesce(v->'chairConfig'->'hostedEvents'->v_key->>'host', '') = p_host;
  if not v_own then return 'FORBIDDEN'; end if;
  if jsonb_typeof(v->'registrationOrders'->p_name) = 'array' and jsonb_array_length(v->'registrationOrders'->p_name) > 0 then return 'HAS_ORDERS'; end if;
  if exists (select 1 from app_storage a, jsonb_each(case when jsonb_typeof(a.value->v_key) = 'object' then a.value->v_key else '{}'::jsonb end) r where a.key = v_pay and r.value->>'status' in ('PAID_EMAIL','PAID_MANUAL')) then return 'HAS_ORDERS'; end if;
  if jsonb_array_length(v_cat->'subEvents') <= 1 then return 'LAST_ONE'; end if;      -- 畫面規定每個大類至少要有一個子活動
  v := jsonb_set(v, array['categoriesData', v_i::text, 'subEvents'], (v_cat->'subEvents') - p_name, true);
  v := v #- array['appAuthData','eventChairs', v_key] #- array['chairConfig','hostedEvents', v_key] #- array['chairConfig','eventDates', v_key]
         #- array['chairConfig','regDeadlines', v_key] #- array['chairConfig','subEventFees', v_key] #- array['registrationOrders', p_name];
  v := jsonb_set(v, '{lastUpdated}', to_jsonb(to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')), true);
  update app_storage set value = v where key = v_main;
  return 'OK';
end $$;

-- 主辦社確認收款：p_record＝null 表示改回未繳
create or replace function public.hosted_event_paid(p_key text, p_club text, p_record jsonb)
returns text language plpgsql security definer set search_path = public as $$
declare v_pay constant text := 'rotary_3523_payment_records_v1'; v jsonb;
begin
  if coalesce(p_key,'') = '' or coalesce(p_club,'') = '' then return 'BAD_REQUEST'; end if;
  insert into app_storage (key, value) values (v_pay, '{}'::jsonb) on conflict (key) do nothing;
  select value into v from app_storage where key = v_pay for update;
  if jsonb_typeof(v) is distinct from 'object' then v := '{}'::jsonb; end if;
  if jsonb_typeof(v->p_key) is distinct from 'object' then v := jsonb_set(v, array[p_key], '{}'::jsonb, true); end if;
  if p_record is null or jsonb_typeof(p_record) = 'null' then v := v #- array[p_key, p_club];
  else v := jsonb_set(v, array[p_key, p_club], p_record, true); end if;
  update app_storage set value = v where key = v_pay;
  return 'OK';
end $$;

revoke all on function public.hosted_event_save(text, text, text, boolean, jsonb, jsonb, text, jsonb) from public, anon, authenticated;
revoke all on function public.hosted_event_delete(text, text, text) from public, anon, authenticated;
revoke all on function public.hosted_event_paid(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.hosted_event_save(text, text, text, boolean, jsonb, jsonb, text, jsonb) to service_role;
grant execute on function public.hosted_event_delete(text, text, text) to service_role;
grant execute on function public.hosted_event_paid(text, text, jsonb) to service_role;
