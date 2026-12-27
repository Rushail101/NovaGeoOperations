-- v9: two mills kept apart, jumbo bags numbered the way they are written on the bags, stock per mill,
-- and a register of EMPTY jumbo bags. Safe to run more than once. Run after migration_v8.sql.
--
-- Full number:  26/12/26 NG(1) 10  = production date, Nova Geo, mill number in brackets, running number of that mill.
-- Every jumbo is its own lot, so the lot number and the bag number are the same.
-- Old NG-261027-0001 style records stay as they are.

-- ================= Mill numbers =================
alter table mills add column if not exists mill_no int;
update mills set mill_no = substring(name from '([0-9]{1,2})\s*$')::int
 where mill_no is null and name ~ '[0-9]{1,2}\s*$'
   and not exists (select 1 from mills o where o.id <> mills.id
                    and (o.mill_no = substring(mills.name from '([0-9]{1,2})\s*$')::int
                      or substring(o.name from '([0-9]{1,2})\s*$')::int = substring(mills.name from '([0-9]{1,2})\s*$')::int));
create unique index if not exists mills_no_idx on mills (mill_no);
do $$ begin
  alter table mills add constraint mills_no_range check (mill_no between 1 and 99);
exception when duplicate_object then null; end $$;

-- ================= Jumbo numbers =================
alter table bags add column if not exists mill_no int;
alter table bags add column if not exists serial_no int;
alter table bags add column if not exists made_on date;
create index if not exists bags_serial_idx on bags (mill_no, serial_no);

-- When the running number starts again from 1: never, daily, monthly or yearly (financial year, 1 April).
insert into plant_settings (key, value) values ('bag_number_restart', 'never') on conflict (key) do nothing;

-- First day of the run a date belongs to. Numbers may not repeat inside one run.
create or replace function bag_run_start(d date) returns date
language sql stable security definer set search_path = public as $$
  select case (select lower(trim(value)) from plant_settings where key = 'bag_number_restart')
    when 'daily'   then d
    when 'monthly' then date_trunc('month', d)::date
    when 'yearly'  then (date_trunc('year', d - interval '3 months') + interval '3 months')::date
    else date '2000-01-01' end
$$;

-- The next number for a mill, or null when the app has no numbered bag of that mill yet (then it is typed in once).
create or replace function next_jumbo_no(p_mill uuid, p_date date) returns int
language sql stable security definer set search_path = public as $$
  select case when has_role('{admin,supervisor,operator}'::app_role[]) then (
    select case when count(*) = 0 then null
                else coalesce(max(b.serial_no) filter (where bag_run_start(b.made_on) = bag_run_start(p_date)), 0) + 1 end
      from bags b join mills m on m.mill_no = b.mill_no
     where m.id = p_mill and b.serial_no is not null) end
$$;

-- Record filled jumbos: one lot and one bag each, numbered p_first, p_first + 1, ...
-- p_ids and p_tokens are made on the device, so sending the same entry twice cannot create it twice.
create or replace function create_jumbos(p_mill uuid, p_grade uuid, p_mesh uuid, p_date date, p_first int,
                                         p_weights numeric[], p_ids uuid[], p_tokens text[])
returns setof bags
language plpgsql security definer set search_path = public as $$
declare i int; cnt int := coalesce(array_length(p_weights, 1), 0); mno int; no text; lot uuid; taken text;
        today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if not has_role('{admin,supervisor,operator}'::app_role[]) then raise exception 'Not allowed'; end if;
  if cnt not between 1 and 200 then raise exception 'Between 1 and 200 bags at a time'; end if;
  if array_length(p_ids, 1) is distinct from cnt or array_length(p_tokens, 1) is distinct from cnt then raise exception 'Bad request'; end if;
  if p_first is null or p_first < 1 then raise exception 'Enter the number of the first bag'; end if;
  if p_date is null or p_date > today then raise exception 'The production date cannot be in the future'; end if;
  select mill_no into mno from mills where id = p_mill for update;  -- one device at a time per mill
  if mno is null then raise exception 'This mill has no number yet (Masters > Mills)'; end if;

  if exists (select 1 from bags where id = any(p_ids)) then
    return query select * from bags where id = any(p_ids) order by serial_no;
    return;
  end if;
  select string_agg(bag_no, ', ' order by serial_no) into taken from bags
   where mill_no = mno and serial_no between p_first and p_first + cnt - 1 and bag_run_start(made_on) = bag_run_start(p_date);
  if taken is not null then raise exception 'Already used: %. Change the first number.', taken; end if;

  for i in 1..cnt loop
    no := to_char(p_date, 'DD/MM/YY') || ' NG(' || mno || ') ' || (p_first + i - 1);
    insert into batches (batch_no, mill_id, grade_id, mesh_id, produced_on, cert_token)
    values (no, p_mill, p_grade, p_mesh, p_date, p_tokens[i]) returning id into lot;
    return query
      insert into bags (id, bag_no, batch_id, bag_type, weight_kg, mill_no, serial_no, made_on, packed_at)
      values (p_ids[i], no, lot, 'jumbo', p_weights[i], mno, p_first + i - 1, p_date,
              case when p_date = today then now() else (p_date + time '12:00') at time zone 'Asia/Kolkata' end)
      returning *;
  end loop;
end $$;

-- The number is on the bag, so the parts it is made of cannot be changed afterwards
create or replace function trg_numbered_lot() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (new.mill_id, new.produced_on, new.batch_no) is distinct from (old.mill_id, old.produced_on, old.batch_no)
     and exists (select 1 from bags where batch_id = old.id and serial_no is not null) then
    raise exception 'The mill and date of % are part of its number and cannot be changed. Reject the bag and enter it again.', old.batch_no;
  end if;
  return new;
end $$;
drop trigger if exists numbered_lot on batches;
create trigger numbered_lot before update on batches for each row execute function trg_numbered_lot();

create or replace function trg_mill_no() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.mill_no is distinct from old.mill_no and exists (select 1 from bags where mill_no = old.mill_no) then
    raise exception 'Bags are already numbered NG(%), so this mill''s number cannot be changed', old.mill_no;
  end if;
  return new;
end $$;
drop trigger if exists mill_no_guard on mills;
create trigger mill_no_guard before update on mills for each row execute function trg_mill_no();

revoke execute on function bag_run_start(date) from public, anon;
revoke execute on function next_jumbo_no(uuid, date) from public, anon;
revoke execute on function create_jumbos(uuid, uuid, uuid, date, int, numeric[], uuid[], text[]) from public, anon;
grant execute on function next_jumbo_no(uuid, date) to authenticated;
grant execute on function create_jumbos(uuid, uuid, uuid, date, int, numeric[], uuid[], text[]) to authenticated;
revoke execute on function next_counter(text) from public, anon, authenticated;
revoke execute on function next_batch_no() from public, anon;
grant execute on function next_batch_no() to authenticated;

-- ================= Filled bags in stock, per mill =================
create or replace view mill_stock with (security_invoker = true) as
select m.id as mill_id, m.name, m.mill_no, m.active,
  count(b.id) filter (where b.status = 'in_stock' and b.bag_type = 'jumbo')                      as jumbo_in_stock,
  coalesce(sum(b.weight_kg) filter (where b.status = 'in_stock' and b.bag_type = 'jumbo'), 0)     as jumbo_in_stock_kg,
  count(b.id) filter (where b.status = 'in_stock' and b.bag_type = 'bag')                        as bag_in_stock,
  coalesce(sum(b.weight_kg) filter (where b.status = 'in_stock' and b.bag_type = 'bag'), 0)       as bag_in_stock_kg,
  count(b.id) filter (where b.status = 'dispatched' and b.bag_type = 'jumbo')                    as jumbo_dispatched,
  count(b.id) filter (where b.status = 'dispatched' and b.bag_type = 'bag')                      as bag_dispatched,
  coalesce(sum(b.weight_kg) filter (where b.status = 'dispatched'), 0)                            as dispatched_kg
from mills m
left join batches bt on bt.mill_id = m.id
left join bags b on b.batch_id = bt.id
group by m.id;

-- ================= Empty jumbo bags =================
-- Shared by both mills. Filling a jumbo takes one off by itself, so only purchases, damage and count corrections are entered.
create table if not exists jumbo_moves (
  id uuid primary key default gen_random_uuid(),
  moved_at timestamptz not null default now(),
  kind text not null check (kind in ('in', 'damaged', 'adjust')),
  qty int not null,
  supplier text,
  ref_no text,
  notes text,
  created_by uuid references profiles(id) on delete set null default auth.uid(),
  created_at timestamptz default now(),
  check ((kind in ('in', 'damaged') and qty > 0) or (kind = 'adjust' and qty <> 0))
);
create index if not exists jumbo_moves_at_idx on jumbo_moves (moved_at desc);

-- Jumbos filled before the first entry are not taken off: the opening count already leaves them out.
create or replace view jumbo_empty_stock with (security_invoker = true) as
with t as (
  select min(moved_at) as since,
         coalesce(sum(qty) filter (where kind = 'in'), 0)      as received,
         coalesce(sum(qty) filter (where kind = 'damaged'), 0) as damaged,
         coalesce(sum(qty) filter (where kind = 'adjust'), 0)  as adjusted
  from jumbo_moves
), f as (
  select count(*) as filled from bags, t where bag_type = 'jumbo' and packed_at >= t.since
)
select t.since, t.received, t.damaged, t.adjusted, f.filled,
       t.received - t.damaged + t.adjusted - f.filled as on_hand
from t, f;

insert into plant_settings (key, value) values ('jumbo_reorder_level', '0') on conflict (key) do nothing;

alter table jumbo_moves enable row level security;
drop policy if exists "read" on jumbo_moves;
drop policy if exists "ins" on jumbo_moves;
drop policy if exists "upd" on jumbo_moves;
drop policy if exists "del" on jumbo_moves;
create policy "read" on jumbo_moves for select to authenticated using (has_role('{admin,supervisor,weighbridge,operator,maintenance,viewer}'::app_role[]));
create policy "ins" on jumbo_moves for insert to authenticated with check (has_role('{admin,supervisor,operator}'::app_role[]));
create policy "upd" on jumbo_moves for update to authenticated using (has_role('{admin,supervisor}'::app_role[])) with check (has_role('{admin,supervisor}'::app_role[]));
create policy "del" on jumbo_moves for delete to authenticated using (has_role('{admin}'::app_role[]));
drop trigger if exists audit_jumbo_moves on jumbo_moves;
create trigger audit_jumbo_moves after insert or update or delete on jumbo_moves for each row execute function log_audit();
