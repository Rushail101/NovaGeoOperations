-- Grades of the jumbos, L a b WI in the lab, and correcting a filled bag.
-- Also holds everything of 2027-01-01-quartz-fed.sql and 2027-01-01-edit-bag.sql, so those two are not needed any more.
-- Run once in the OPERATIONS Supabase. Nothing already entered is changed. Safe to run twice.
do $$ begin
  if to_regclass('public.ng_bags') is null then raise exception 'This is not the operations project. Choose the operations project at the top left. Nothing was changed.'; end if;
  if to_regclass('public.ng_done') is null then raise exception 'Run 2027-01-01-pack.sql first. Nothing was changed.'; end if;
end $$;

-- Grade of a bag (A, M, B ...) and the lab values L, a and b. WI, the whiteness, is the column white.
alter table ng_settings add column if not exists grades text[] not null default '{"A","M","B"}';
alter table ng_bags add column if not exists grade text;
alter table ng_bags add column if not exists lab_l numeric;
alter table ng_bags add column if not exists lab_a numeric;
alter table ng_bags add column if not exists lab_b numeric;

create or replace function ng_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare a jsonb := to_jsonb(old); b jsonb; free text[] := '{}'; k text;
begin
  if not exists (select 1 from ng_users where id = auth.uid() and role = 'supervisor') or coalesce(current_setting('ng.undo', true), '') = 'on'
     or (old.created_at at time zone 'Asia/Kolkata')::date in (ng_today(), nullif(current_setting('ng.day', true), '')::date) then return case when tg_op = 'DELETE' then old else new end; end if;
  if tg_op = 'UPDATE' then
    b := to_jsonb(new);
    free := case tg_table_name when 'ng_bags' then array['status','truck_id'] when 'ng_parts' then array['place'] else free end;
    foreach k in array case tg_table_name when 'ng_bags' then array['white','fe','grade','lab_l','lab_a','lab_b'] when 'ng_trucks' then array['inv_no','eway_no','pass_no','bill_kg'] when 'ng_stops' then array['end_at'] else array[]::text[] end loop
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
        insert into ng_bags (mill, no, on_date, shift, kg, mesh, grade) values (m, k, p_date, p_shift, (w#>>'{}')::numeric, r->>'mesh', nullif(trim(r->>'grade'), ''));
        k := k + 1;
      end loop;
    end if;
  end loop;
  return txid_current();
end $$;
create or replace function ng_save_lab(p_rows jsonb) returns bigint language plpgsql security definer set search_path = public as $$
declare r jsonb;
begin
  perform ng_need('entry');
  for r in select * from jsonb_array_elements(p_rows) loop
    update ng_bags set white = (r->>'white')::numeric, fe = case when r ? 'fe' then (r->>'fe')::numeric else fe end,
      lab_l = case when r ? 'l' then (r->>'l')::numeric else lab_l end, lab_a = case when r ? 'a' then (r->>'a')::numeric else lab_a end, lab_b = case when r ? 'b' then (r->>'b')::numeric else lab_b end,
      status = case when status = 'stock' and (r->>'hold')::boolean then 'hold' else status end where id = (r->>'id')::uuid;
  end loop;
  return txid_current();
end $$;
create or replace function ng_save_settings(p jsonb) returns bigint language plpgsql security definer set search_path = public as $$
begin
  perform ng_need('admin');
  update ng_settings set operators = array(select jsonb_array_elements_text(p->'operators')), meshes = array(select jsonb_array_elements_text(p->'meshes')),
    restart = p->>'restart', low_empty = (p->>'low')::int, open_quartz = (p->>'open_quartz')::numeric, open_date = (p->>'open_date')::date,
    grades = case when p ? 'grades' then array(select jsonb_array_elements_text(p->'grades')) else grades end where id = 1;
  return txid_current();
end $$;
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
      if nullif(trim(a->>'p_grade'), '') is not null then update ng_bags set grade = trim(a->>'p_grade') where id = (a->>'p_id')::uuid; end if;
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

-- ================= Quartz fed and yard counts =================
-- The quartz fed is worked out from the jumbos and a usual loss, unless the feed itself was entered. A count of the yard puts the stock right.
alter table ng_settings add column if not exists loss_pct numeric not null default 2 check (loss_pct >= 0 and loss_pct <= 30);
alter table ng_settings add column if not exists bucket_kg numeric check (bucket_kg > 0 and bucket_kg <= 30000);
create table if not exists ng_yard (
  id uuid primary key, on_date date not null unique, kg numeric not null check (kg >= 0), note text,
  created_by uuid default auth.uid(), created_at timestamptz not null default now()
);
alter table ng_yard enable row level security;
revoke all on ng_yard from anon, authenticated;
grant select on ng_yard to authenticated;
drop policy if exists ng_read on ng_yard;
create policy ng_read on ng_yard for select to authenticated using ((select ng_can('view')));
drop trigger if exists ng_logged on ng_yard;
create trigger ng_logged after insert or update or delete on ng_yard for each row execute function ng_log_row();
create or replace function ng_save_feed(p_loss numeric, p_bucket numeric) returns bigint language plpgsql security definer set search_path = public as $$
begin
  perform ng_need('admin');
  if p_loss is null or p_loss < 0 or p_loss > 30 then raise exception 'The loss must be between 0 and 30 percent'; end if;
  update ng_settings set loss_pct = p_loss, bucket_kg = p_bucket where id = 1;
  return txid_current();
end $$;
create or replace function ng_save_yard(p_id uuid, p_date date, p_kg numeric, p_note text) returns bigint language plpgsql security definer set search_path = public as $$
begin
  perform ng_need('admin');
  if p_date is null or p_date > ng_today() then raise exception 'The day of the count cannot be in the future'; end if;
  insert into ng_yard (id, on_date, kg, note) values (p_id, p_date, p_kg, nullif(trim(p_note), ''))
  on conflict (on_date) do update set kg = excluded.kg, note = excluded.note;
  return txid_current();
end $$;
create or replace function ng_delete_yard(p_id uuid) returns bigint language plpgsql security definer set search_path = public as $$
begin perform ng_need('admin'); delete from ng_yard where id = p_id; return txid_current(); end $$;
do $$ declare f text; begin
  foreach f in array array['ng_save_feed(numeric, numeric)', 'ng_save_yard(uuid, date, numeric, text)', 'ng_delete_yard(uuid)'] loop
    execute 'revoke execute on function ' || f || ' from public, anon, authenticated'; execute 'grant execute on function ' || f || ' to authenticated';
  end loop;
end $$;

-- ================= Correcting a filled bag =================
drop function if exists ng_edit_bag(uuid, int, int, date, int, numeric, text);
drop function if exists ng_can_edit_bag();
create or replace function ng_edit_bag(p_id uuid, p_mill int, p_no int, p_date date, p_shift int, p_kg numeric, p_mesh text, p_grade text) returns bigint language plpgsql security definer set search_path = public as $$
declare b ng_bags; s int := p_shift;
begin
  perform ng_need('admin');
  perform pg_advisory_xact_lock(724002);
  select * into b from ng_bags where id = p_id for update;
  if not found then raise exception 'This bag is not there any more'; end if;
  if b.status = 'sent' then raise exception 'This bag has already been sent'; end if;
  if p_kg is null or p_kg <= 0 then raise exception 'Enter the weight'; end if;
  if coalesce(trim(p_mesh), '') = '' then raise exception 'Choose the mesh size'; end if;
  -- Bags of the old app keep the number and the day written on them
  if b.old_no is not null then update ng_bags set kg = p_kg, mesh = p_mesh, grade = nullif(trim(p_grade), '') where id = p_id; return txid_current(); end if;
  if p_date is null or p_date > ng_today() then raise exception 'The production date cannot be in the future'; end if;
  if p_no is null or p_no < 1 then raise exception 'Enter the bag number'; end if;
  if exists (select 1 from ng_bags where id <> p_id and old_no is null and mill = p_mill and no = p_no and ng_run(on_date) = ng_run(p_date)) then
    raise exception '% already exists. Change the bag number.', ng_bag_name(p_mill, p_no, p_date); end if;
  if exists (select 1 from ng_shifts where on_date = p_date and mill = p_mill and shift = -1) then s := -1;
  elsif s = -1 and exists (select 1 from ng_shifts where on_date = p_date and mill = p_mill) then raise exception 'Mill % is entered by shift for this day. Choose the shift.', p_mill; end if;
  update ng_bags set mill = p_mill, no = p_no, on_date = p_date, shift = s, kg = p_kg, mesh = p_mesh, grade = nullif(trim(p_grade), '') where id = p_id;
  return txid_current();
end $$;
-- The small corrections of every day, for everyone who enters data. The guard keeps a supervisor to the day it was saved.
create or replace function ng_fix_bag(p_id uuid, p_kg numeric, p_mesh text, p_grade text) returns bigint language plpgsql security definer set search_path = public as $$
begin
  perform ng_need('entry');
  if p_kg is null or p_kg <= 0 then raise exception 'Enter the weight'; end if;
  if coalesce(trim(p_mesh), '') = '' then raise exception 'Choose the mesh size'; end if;
  update ng_bags set kg = p_kg, mesh = p_mesh, grade = nullif(trim(p_grade), '') where id = p_id and status <> 'sent';
  if not found then raise exception 'This bag has already been sent'; end if;
  return txid_current();
end $$;
-- One grade for many bags that have none yet
create or replace function ng_set_grade(p_ids jsonb, p_grade text) returns bigint language plpgsql security definer set search_path = public as $$
begin
  perform ng_need('entry');
  if coalesce(trim(p_grade), '') = '' then raise exception 'Choose the grade'; end if;
  update ng_bags set grade = trim(p_grade) where id in (select x::uuid from jsonb_array_elements_text(p_ids) x) and grade is null;
  if not found then raise exception 'These bags already have a grade'; end if;
  return txid_current();
end $$;
do $$ declare f text; begin
  foreach f in array array['ng_edit_bag(uuid, int, int, date, int, numeric, text, text)', 'ng_fix_bag(uuid, numeric, text, text)', 'ng_set_grade(jsonb, text)'] loop
    execute 'revoke execute on function ' || f || ' from public, anon, authenticated'; execute 'grant execute on function ' || f || ' to authenticated';
  end loop;
end $$;

notify pgrst, 'reload schema';
select 'Ready: grades, lab values, bag corrections and quartz fed' as result;
