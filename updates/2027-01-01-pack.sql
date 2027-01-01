-- Recording bags as they are packed. Also holds everything of 2026-12-31-offline.sql, so that file is not needed any more.
-- Run once in the OPERATIONS Supabase. Nothing already entered is changed. Safe to run twice.
do $$ begin
  if to_regclass('public.ng_bags') is null then raise exception 'This is not the operations project. Choose the operations project at the top left. Nothing was changed.'; end if;
  if to_regclass('public.ng_pins') is null or to_regclass('public.ng_part_moves') is null then raise exception 'Run 2026-12-29-logins.sql first. Nothing was changed.'; end if;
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

create or replace function ng_save_shift(p_date date, p_shift int, p_rows jsonb) returns bigint language plpgsql security definer set search_path = public as $$
declare r jsonb; w jsonb; m int; k int; taken text;
begin
  perform ng_need('entry');
  if p_date is null or p_date > ng_today() then raise exception 'The production date cannot be in the future'; end if;
  perform pg_advisory_xact_lock(724002);
  for r in select * from jsonb_array_elements(p_rows) loop
    if r ? 'breaking' then
      if coalesce(trim(r->'breaking'->>'who'), '') = '' then delete from ng_breaking where on_date = p_date and shift = p_shift; continue; end if;
      if exists (select 1 from ng_breaking where on_date = p_date and (shift = -1) <> (p_shift = -1)) then
        raise exception 'Breaking is already entered % for this day. Use that entry, or clear it first.', case when p_shift = -1 then 'by shift' else 'as a whole day' end; end if;
      insert into ng_breaking (on_date, shift, who, kg) values (p_date, p_shift, trim(r->'breaking'->>'who'), (r->'breaking'->>'kg')::numeric)
      on conflict (on_date, shift) do update set who = excluded.who, kg = excluded.kg;
      continue;
    end if;
    m := (r->>'mill')::int;
    if exists (select 1 from ng_shifts where on_date = p_date and mill = m and (shift = -1) <> (p_shift = -1)) then
      raise exception 'Mill % is already entered % for this day. Use that entry, or delete it first.', m, case when p_shift = -1 then 'by shift' else 'as a whole day' end; end if;
    insert into ng_shifts (on_date, shift, mill, operator, hours, feed_kg, down_h, why, kwh)
    values (p_date, p_shift, m, r->>'operator', (r->>'hours')::numeric, (r->>'feed')::numeric, coalesce((r->>'down')::numeric, 0), nullif(r->>'why', ''), (r->>'kwh')::numeric)
    on conflict (on_date, shift, mill) do update set operator = excluded.operator, hours = excluded.hours, feed_kg = excluded.feed_kg, down_h = excluded.down_h, why = excluded.why, kwh = excluded.kwh;
    -- Bags recorded while packing belong to this entry too. Only their shift is set, so a supervisor may do it on a later day.
    if p_shift = -1 then
      perform set_config('ng.undo', 'on', true);
      update ng_bags set shift = -1 where on_date = p_date and mill = m and shift <> -1 and old_no is null;
      perform set_config('ng.undo', '', true);
    elsif exists (select 1 from ng_bags where on_date = p_date and mill = m and shift = -1 and old_no is null) then
      raise exception 'Mill %: the bags of this day were packed as a whole day. Enter it as a whole day.', m; end if;
    if jsonb_array_length(r->'weights') > 0 then
      k := (r->>'first')::int;
      if k is null or k < 1 then raise exception 'Mill %: enter the first bag number', m; end if;
      select string_agg(ng_bag_name(mill, no, on_date), ', ' order by no) into taken from ng_bags
       where old_no is null and mill = m and no between k and k + jsonb_array_length(r->'weights') - 1 and ng_run(on_date) = ng_run(p_date);
      if taken is not null then raise exception '% already exists. Change the first bag number.', taken; end if;
      for w in select * from jsonb_array_elements(r->'weights') loop
        insert into ng_bags (mill, no, on_date, shift, kg, mesh) values (m, k, p_date, p_shift, (w#>>'{}')::numeric, r->>'mesh');
        k := k + 1;
      end loop;
    end if;
  end loop;
  return txid_current();
end $$;
-- One bag, recorded while it is being packed. The shift entry with the hours and the quartz fed comes later.
create or replace function ng_pack_bag(p_id uuid, p_mill int, p_no int, p_date date, p_shift int, p_kg numeric, p_mesh text, p_at timestamptz) returns bigint language plpgsql security definer set search_path = public as $$
declare s int := p_shift;
begin
  perform ng_need('entry');
  if p_date is null or p_date > ng_today() then raise exception 'The production date cannot be in the future'; end if;
  if p_no is null or p_no < 1 then raise exception 'Mill %: enter the bag number', p_mill; end if;
  perform pg_advisory_xact_lock(724002);
  if exists (select 1 from ng_bags where old_no is null and mill = p_mill and no = p_no and ng_run(on_date) = ng_run(p_date)) then
    raise exception '% already exists. Change the bag number.', ng_bag_name(p_mill, p_no, p_date); end if;
  if exists (select 1 from ng_shifts where on_date = p_date and mill = p_mill and shift = -1) then s := -1;
  elsif s = -1 and exists (select 1 from ng_shifts where on_date = p_date and mill = p_mill) then raise exception 'Mill % is entered by shift for this day. Choose the shift.', p_mill; end if;
  insert into ng_bags (id, mill, no, on_date, shift, kg, mesh, created_at) values (p_id, p_mill, p_no, p_date, s, p_kg, p_mesh, least(now(), greatest(p_at, now() - interval '7 days')));
  return txid_current();
end $$;
create or replace function ng_can_pack() returns boolean language sql stable security definer set search_path = public as $$ select ng_can('entry') $$;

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
    when 'ng_pack_bag' then perform ng_pack_bag((a->>'p_id')::uuid, (a->>'p_mill')::int, (a->>'p_no')::int, (a->>'p_date')::date, (a->>'p_shift')::int, (a->>'p_kg')::numeric, a->>'p_mesh', (a->>'p_at')::timestamptz);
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


do $$ declare f text; begin
  foreach f in array array['ng_sync(uuid, text, jsonb, timestamptz)', 'ng_offline()', 'ng_can_pack()', 'ng_pack_bag(uuid, int, int, date, int, numeric, text, timestamptz)'] loop
    execute 'revoke execute on function ' || f || ' from public, anon, authenticated'; execute 'grant execute on function ' || f || ' to authenticated';
  end loop;
end $$;
notify pgrst, 'reload schema';
select 'Ready: bags can be recorded while packing, also without internet' as result;
