-- Dust collector bags (NG(1) DC 10) and second-hand empty bags.
-- Run once in the OPERATIONS Supabase. Nothing already entered is changed. Safe to run twice.
do $$ begin
  if to_regclass('public.ng_bags') is null then raise exception 'This is not the operations project. Choose the operations project at the top left. Nothing was changed.'; end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'ng_bags' and column_name = 'grade') then raise exception 'Run 2027-01-01-grades-and-lab.sql first. Nothing was changed.'; end if;
end $$;

-- Bags filled from the dust collector carry DC before their number: NG(1) DC 10. They count on their own, and mostly go into second-hand bags.
alter table ng_bags add column if not exists dc boolean not null default false;
alter table ng_bags add column if not exists second_hand boolean not null default false;
drop index if exists ng_bags_no;
create unique index if not exists ng_bags_number on ng_bags (mill, no, on_date, dc) where old_no is null;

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
      update ng_bags set shift = -1 where on_date = p_date and mill = m and shift <> -1 and old_no is null and not dc;
      perform set_config('ng.undo', '', true);
    elsif exists (select 1 from ng_bags where on_date = p_date and mill = m and shift = -1 and old_no is null and not dc) then
      raise exception 'Mill %: the bags of this day were packed as a whole day. Enter it as a whole day.', m; end if;
    if jsonb_array_length(r->'weights') > 0 then
      k := (r->>'first')::int;
      if k is null or k < 1 then raise exception 'Mill %: enter the first bag number', m; end if;
      select string_agg(ng_bag_name(mill, no, on_date), ', ' order by no) into taken from ng_bags
       where old_no is null and not dc and mill = m and no between k and k + jsonb_array_length(r->'weights') - 1 and ng_run(on_date) = ng_run(p_date);
      if taken is not null then raise exception '% already exists. Change the first bag number.', taken; end if;
      for w in select * from jsonb_array_elements(r->'weights') loop
        insert into ng_bags (mill, no, on_date, shift, kg, mesh, grade) values (m, k, p_date, p_shift, (w#>>'{}')::numeric, r->>'mesh', nullif(trim(r->>'grade'), ''));
        k := k + 1;
      end loop;
    end if;
  end loop;
  return txid_current();
end $$;
create or replace function ng_pack_bag(p_id uuid, p_mill int, p_no int, p_date date, p_shift int, p_kg numeric, p_mesh text, p_at timestamptz) returns bigint language plpgsql security definer set search_path = public as $$
declare s int := p_shift;
begin
  perform ng_need('entry');
  if p_date is null or p_date > ng_today() then raise exception 'The production date cannot be in the future'; end if;
  if p_no is null or p_no < 1 then raise exception 'Mill %: enter the bag number', p_mill; end if;
  perform pg_advisory_xact_lock(724002);
  if exists (select 1 from ng_bags where old_no is null and not dc and mill = p_mill and no = p_no and ng_run(on_date) = ng_run(p_date)) then
    raise exception '% already exists. Change the bag number.', ng_bag_name(p_mill, p_no, p_date); end if;
  if exists (select 1 from ng_shifts where on_date = p_date and mill = p_mill and shift = -1) then s := -1;
  elsif s = -1 and exists (select 1 from ng_shifts where on_date = p_date and mill = p_mill) then raise exception 'Mill % is entered by shift for this day. Choose the shift.', p_mill; end if;
  insert into ng_bags (id, mill, no, on_date, shift, kg, mesh, created_at) values (p_id, p_mill, p_no, p_date, s, p_kg, p_mesh, least(now(), greatest(p_at, now() - interval '7 days')));
  return txid_current();
end $$;
create or replace function ng_delete_shift(p_id uuid) returns bigint language plpgsql security definer set search_path = public as $$
begin
  perform ng_need('entry');
  if exists (select 1 from ng_bags b join ng_shifts s on s.id = p_id and b.mill = s.mill and b.on_date = s.on_date and b.shift = s.shift and not b.dc) then
    raise exception 'Bags are saved on this shift. Delete those first.'; end if;
  delete from ng_shifts where id = p_id;
  return txid_current();
end $$;
create or replace function ng_link_sync(p_key text, p_names jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from ng_link where id = 1 and key_hash = encode(sha256(convert_to(coalesce(p_key, ''), 'UTF8')), 'hex')) then
    raise exception 'This connection code is no longer valid. Make a new one in the plant app.'; end if;
  update ng_link set used_at = now() where id = 1;
  if jsonb_typeof(p_names) = 'array' then
    if jsonb_array_length(p_names) > 3000 then raise exception 'Too many names'; end if;
    delete from ng_names where true;
    insert into ng_names (kind, name) select x->>'kind', left(trim(x->>'name'), 200) from jsonb_array_elements(p_names) x where x->>'kind' in ('supplier','customer') and trim(x->>'name') <> '' on conflict do nothing;
  end if;
  return jsonb_build_object(
    'in', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'date', t.on_date, 'vehicle', t.vehicle, 'supplier', t.supplier, 'invoice', t.inv_no, 'net', t.gross - t.tare, 'billed', t.bill_kg) order by t.on_date, t.created_at), '[]') from ng_trucks t where t.dir = 'in'),
    'out', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'date', t.on_date, 'vehicle', t.vehicle, 'customer', o.customer, 'order', o.no, 'invoice', t.inv_no, 'net', t.gross - t.tare) order by t.on_date, t.created_at), '[]') from ng_trucks t join ng_orders o on o.id = t.order_id where t.dir = 'out'),
    'months', (select coalesce(jsonb_agg(jsonb_build_object('month', m, 'made', made, 'fed', fed) order by m), '[]') from (
      select m, sum(made) made, sum(fed) fed from (select to_char(on_date, 'YYYY-MM') m, sum(kg) made, 0 fed from ng_bags where not dc group by 1 union all select to_char(on_date, 'YYYY-MM'), 0, sum(feed_kg) from ng_shifts group by 1) a group by m) b));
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
    when 'ng_pack_dust' then perform ng_pack_dust((a->>'p_id')::uuid, (a->>'p_mill')::int, (a->>'p_no')::int, (a->>'p_date')::date, (a->>'p_kg')::numeric, (a->>'p_second')::boolean, (a->>'p_at')::timestamptz);
    when 'ng_add_used' then perform ng_add_used((a->>'p_id')::uuid, (a->>'p_date')::date, a->>'p_kind', (a->>'p_qty')::int, a->>'p_party', a->>'p_note');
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
  if exists (select 1 from ng_bags where id <> p_id and old_no is null and dc = b.dc and mill = p_mill and no = p_no and ng_run(on_date) = ng_run(p_date)) then
    raise exception '% already exists. Change the bag number.', ng_bag_name(p_mill, p_no, p_date, b.dc); end if;
  if b.dc or exists (select 1 from ng_shifts where on_date = p_date and mill = p_mill and shift = -1) then s := -1;
  elsif s = -1 and exists (select 1 from ng_shifts where on_date = p_date and mill = p_mill) then raise exception 'Mill % is entered by shift for this day. Choose the shift.', p_mill; end if;
  update ng_bags set mill = p_mill, no = p_no, on_date = p_date, shift = s, kg = p_kg, mesh = p_mesh, grade = nullif(trim(p_grade), '') where id = p_id;
  return txid_current();
end $$;

-- ================= Dust collector bags and second-hand empties =================
create table if not exists ng_used (
  id uuid primary key, on_date date not null, kind text not null check (kind in ('in','return','swap','scrap','fix')),
  qty int not null check (qty <> 0 and (kind = 'fix' or qty > 0)), party text, note text, created_at timestamptz not null default now(),
  check (kind not in ('return','swap') or party is not null)
);
alter table ng_used enable row level security;
revoke all on ng_used from anon, authenticated;
grant select on ng_used to authenticated;
drop policy if exists ng_read on ng_used;
create policy ng_read on ng_used for select to authenticated using ((select ng_can('view')));
drop trigger if exists ng_logged on ng_used;
create trigger ng_logged after insert or update or delete on ng_used for each row execute function ng_log_row();
drop trigger if exists ng_guarded on ng_used;
create trigger ng_guarded before update or delete on ng_used for each row execute function ng_guard();
create or replace function ng_bag_name(m int, n int, d date, dust boolean) returns text language sql immutable as $$ select to_char(d, 'DD/MM/YY') || ' NG(' || m || ') ' || case when dust then 'DC ' else '' end || n $$;
create or replace function ng_pack_dust(p_id uuid, p_mill int, p_no int, p_date date, p_kg numeric, p_second boolean, p_at timestamptz) returns bigint language plpgsql security definer set search_path = public as $$
begin
  perform ng_need('entry');
  if p_date is null or p_date > ng_today() then raise exception 'The production date cannot be in the future'; end if;
  if p_no is null or p_no < 1 then raise exception 'Mill %: enter the bag number', p_mill; end if;
  perform pg_advisory_xact_lock(724002);
  if exists (select 1 from ng_bags where dc and mill = p_mill and no = p_no and ng_run(on_date) = ng_run(p_date)) then
    raise exception '% already exists. Change the bag number.', ng_bag_name(p_mill, p_no, p_date, true); end if;
  insert into ng_bags (id, mill, no, on_date, shift, kg, mesh, dc, second_hand, created_at)
  values (p_id, p_mill, p_no, p_date, -1, p_kg, 'DC', true, coalesce(p_second, false), least(now(), greatest(p_at, now() - interval '7 days')));
  return txid_current();
end $$;
create or replace function ng_add_used(p_id uuid, p_date date, p_kind text, p_qty int, p_party text, p_note text) returns bigint language plpgsql security definer set search_path = public as $$
begin
  perform ng_need('entry');
  if p_date is null or p_date > ng_today() then raise exception 'The date cannot be in the future'; end if;
  if p_kind in ('return','swap') and coalesce(trim(p_party), '') = '' then raise exception 'Enter the seller'; end if;
  insert into ng_used (id, on_date, kind, qty, party, note) values (p_id, p_date, p_kind, p_qty, nullif(trim(p_party), ''), nullif(trim(p_note), '')) on conflict (id) do nothing;
  return txid_current();
end $$;
create or replace function ng_delete_used(p_id uuid) returns bigint language plpgsql security definer set search_path = public as $$
begin perform ng_need('entry'); delete from ng_used where id = p_id; return txid_current(); end $$;
do $$ declare f text; begin
  foreach f in array array['ng_bag_name(int, int, date, boolean)', 'ng_pack_dust(uuid, int, int, date, numeric, boolean, timestamptz)', 'ng_add_used(uuid, date, text, int, text, text)', 'ng_delete_used(uuid)'] loop
    execute 'revoke execute on function ' || f || ' from public, anon, authenticated'; execute 'grant execute on function ' || f || ' to authenticated';
  end loop;
end $$;

notify pgrst, 'reload schema';
select 'Ready: DC bags and second-hand bags' as result;
