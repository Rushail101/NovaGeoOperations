-- Lets the plant app save without internet and send the entries later. Run once in the OPERATIONS Supabase, after the earlier files.
-- Nothing already entered is changed. Safe to run twice.
do $$ begin
  if to_regclass('public.ng_pins') is null or to_regclass('public.ng_part_moves') is null then raise exception 'Run the earlier update files first, in the operations Supabase. Nothing was changed.'; end if;
end $$;

create or replace function ng_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare a jsonb := to_jsonb(old); b jsonb; free text[] := '{}'; k text;
begin
  if not exists (select 1 from ng_users where id = auth.uid() and role = 'supervisor') or coalesce(current_setting('ng.undo', true), '') = 'on'
     or (old.created_at at time zone 'Asia/Kolkata')::date in (ng_today(), nullif(current_setting('ng.day', true), '')::date) then return case when tg_op = 'DELETE' then old else new end; end if;
  if tg_op = 'UPDATE' then
    b := to_jsonb(new);
    free := case tg_table_name when 'ng_bags' then array['status','truck_id'] when 'ng_parts' then array['place'] else free end;
    foreach k in array case tg_table_name when 'ng_bags' then array['white','fe'] when 'ng_trucks' then array['inv_no','eway_no','pass_no','bill_kg'] when 'ng_stops' then array['end_at'] else array[]::text[] end loop
      if a->k = 'null' then free := free || k; end if;
    end loop;
    if tg_table_name = 'ng_stops' and a->'end_at' = 'null' then free := free || array['note']; end if;
    if a - free = b - free then return new; end if;
  end if;
  raise exception 'This was saved on an earlier day. Only the admin can change it.';
end $$;

-- ================= Entries made without internet =================
-- Every entry carries its own number. Sent twice, because the answer got lost on a bad line, it is saved once.
create table if not exists ng_done (op uuid primary key, by_id uuid not null, entered_at timestamptz, at timestamptz not null default now(), tx bigint not null);
alter table ng_done enable row level security;
revoke all on ng_done from anon, authenticated;
create or replace function ng_sync(p_op uuid, p_fn text, p_args jsonb, p_at timestamptz) returns bigint language plpgsql security definer set search_path = public as $$
declare a jsonb := p_args; t bigint;
begin
  perform ng_need('entry');
  perform pg_advisory_xact_lock(hashtextextended(p_op::text, 0));
  select tx into t from ng_done where op = p_op and by_id = auth.uid();
  if found then return t; end if;
  -- A correction made on the day itself still counts as same-day when it arrives up to two days late
  if p_at between now() - interval '48 hours' and now() then perform set_config('ng.day', (p_at at time zone 'Asia/Kolkata')::date::text, true); end if;
  case p_fn
    when 'ng_save_shift' then perform ng_save_shift((a->>'p_date')::date, (a->>'p_shift')::int, a->'p_rows');
    when 'ng_add_truck' then perform ng_add_truck(a->'p');
    when 'ng_add_paper' then perform ng_add_paper((a->>'p_id')::uuid, (a->>'p_truck')::uuid, a->>'p_kind', a->>'p_path', a->>'p_name');
    when 'ng_add_move' then perform ng_add_move((a->>'p_id')::uuid, (a->>'p_date')::date, a->>'p_kind', (a->>'p_qty')::int, a->>'p_note');
    when 'ng_save_stop' then perform ng_save_stop((a->>'p_id')::uuid, (a->>'p_mill')::int, (a->>'p_from')::timestamptz, (a->>'p_to')::timestamptz, a->>'p_reason', a->>'p_note');
    when 'ng_add_part' then perform ng_add_part((a->>'p_id')::uuid, a->>'p_name', a->>'p_unit', a->>'p_place', (a->>'p_low')::numeric, (a->>'p_move')::uuid, (a->>'p_date')::date, (a->>'p_qty')::numeric, a->>'p_note');
    when 'ng_move_part' then perform ng_move_part((a->>'p_id')::uuid, (a->>'p_part')::uuid, (a->>'p_date')::date, a->>'p_kind', (a->>'p_qty')::numeric, (a->>'p_mill')::int, a->>'p_note');
    when 'ng_save_lab' then perform ng_save_lab(a->'p_rows');
    when 'ng_save_order' then perform ng_save_order(a->'p');
    else raise exception 'This cannot be saved without internet';
  end case;
  perform set_config('ng.day', '', true);
  insert into ng_done (op, by_id, entered_at, tx) values (p_op, auth.uid(), p_at, txid_current());
  return txid_current();
end $$;
create or replace function ng_offline() returns boolean language sql stable security definer set search_path = public as $$ select ng_can('entry') $$;

revoke execute on function ng_sync(uuid, text, jsonb, timestamptz) from public, anon, authenticated;
revoke execute on function ng_offline() from public, anon, authenticated;
grant execute on function ng_sync(uuid, text, jsonb, timestamptz), ng_offline() to authenticated;
notify pgrst, 'reload schema';
select 'Ready: the app can now save without internet' as result;
