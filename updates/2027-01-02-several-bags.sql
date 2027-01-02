-- Record several bags at once on the Pack page.
-- Run once in the OPERATIONS Supabase. Nothing already entered is changed. Safe to run twice.
do $$ begin
  if to_regclass('public.ng_bags') is null then raise exception 'This is not the operations project. Choose the operations project at the top left. Nothing was changed.'; end if;
  if to_regclass('public.ng_used') is null then raise exception 'Run 2027-01-01-dust-bags.sql first. Nothing was changed.'; end if;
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
    when 'ng_pack_many' then perform ng_pack_many(a);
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

-- ================= Several bags at once =================
-- One entry for bags numbered in a row: {p_mill, p_first, p_date, p_shift, p_mesh, p_grade, p_dc, p_second, p_at, p_bags: [{id, kg}]}. All of them are saved, or none.
create or replace function ng_pack_many(a jsonb) returns bigint language plpgsql security definer set search_path = public as $$
declare x jsonb; i int := 0; f int := (a->>'p_first')::int; dust boolean := coalesce((a->>'p_dc')::boolean, false);
begin
  perform ng_need('entry');
  if jsonb_typeof(a->'p_bags') is distinct from 'array' or jsonb_array_length(a->'p_bags') not between 1 and 100 then raise exception 'Enter 1 to 100 bags at a time'; end if;
  for x in select * from jsonb_array_elements(a->'p_bags') loop
    if coalesce((x->>'kg')::numeric, 0) <= 0 then raise exception 'One of the bags has no weight'; end if;
    if dust then perform ng_pack_dust((x->>'id')::uuid, (a->>'p_mill')::int, f + i, (a->>'p_date')::date, (x->>'kg')::numeric, (a->>'p_second')::boolean, (a->>'p_at')::timestamptz);
    else perform ng_pack_bag((x->>'id')::uuid, (a->>'p_mill')::int, f + i, (a->>'p_date')::date, (a->>'p_shift')::int, (x->>'kg')::numeric, a->>'p_mesh', (a->>'p_at')::timestamptz); end if;
    i := i + 1;
  end loop;
  if not dust and nullif(trim(a->>'p_grade'), '') is not null then
    update ng_bags set grade = trim(a->>'p_grade') where id in (select (y->>'id')::uuid from jsonb_array_elements(a->'p_bags') y); end if;
  return txid_current();
end $$;
create or replace function ng_can_pack_many() returns boolean language sql stable security definer set search_path = public as $$ select ng_can('entry') $$;
do $$ declare f text; begin
  foreach f in array array['ng_pack_many(jsonb)', 'ng_can_pack_many()'] loop
    execute 'revoke execute on function ' || f || ' from public, anon, authenticated'; execute 'grant execute on function ' || f || ' to authenticated';
  end loop;
end $$;

notify pgrst, 'reload schema';
select 'Ready: several bags can be packed at once' as result;
