-- Correct the number, mill, date, shift, weight and mesh of a filled bag.
-- Run once in the OPERATIONS Supabase. Nothing already entered is changed. Safe to run twice.
do $$ begin
  if to_regclass('public.ng_bags') is null then raise exception 'This is not the operations project. Choose the operations project at the top left. Nothing was changed.'; end if;
end $$;

-- ================= Correcting a filled bag =================
create or replace function ng_edit_bag(p_id uuid, p_mill int, p_no int, p_date date, p_shift int, p_kg numeric, p_mesh text) returns bigint language plpgsql security definer set search_path = public as $$
declare b ng_bags; s int := p_shift;
begin
  perform ng_need('entry');
  perform pg_advisory_xact_lock(724002);
  select * into b from ng_bags where id = p_id for update;
  if not found then raise exception 'This bag is not there any more'; end if;
  if b.status = 'sent' then raise exception 'This bag has already been sent'; end if;
  if p_kg is null or p_kg <= 0 then raise exception 'Enter the weight'; end if;
  if coalesce(trim(p_mesh), '') = '' then raise exception 'Choose the mesh size'; end if;
  -- Bags of the old app keep the number and the day written on them
  if b.old_no is not null then update ng_bags set kg = p_kg, mesh = p_mesh where id = p_id; return txid_current(); end if;
  if p_date is null or p_date > ng_today() then raise exception 'The production date cannot be in the future'; end if;
  if p_no is null or p_no < 1 then raise exception 'Enter the bag number'; end if;
  if exists (select 1 from ng_bags where id <> p_id and old_no is null and mill = p_mill and no = p_no and ng_run(on_date) = ng_run(p_date)) then
    raise exception '% already exists. Change the bag number.', ng_bag_name(p_mill, p_no, p_date); end if;
  if exists (select 1 from ng_shifts where on_date = p_date and mill = p_mill and shift = -1) then s := -1;
  elsif s = -1 and exists (select 1 from ng_shifts where on_date = p_date and mill = p_mill) then raise exception 'Mill % is entered by shift for this day. Choose the shift.', p_mill; end if;
  update ng_bags set mill = p_mill, no = p_no, on_date = p_date, shift = s, kg = p_kg, mesh = p_mesh where id = p_id;
  return txid_current();
end $$;
create or replace function ng_can_edit_bag() returns boolean language sql stable security definer set search_path = public as $$ select ng_can('entry') $$;
do $$ declare f text; begin
  foreach f in array array['ng_edit_bag(uuid, int, int, date, int, numeric, text)', 'ng_can_edit_bag()'] loop
    execute 'revoke execute on function ' || f || ' from public, anon, authenticated'; execute 'grant execute on function ' || f || ' to authenticated';
  end loop;
end $$;
notify pgrst, 'reload schema';
select 'Ready: filled bags can be corrected' as result;
