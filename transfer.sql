-- Copies the old operations app's data into the new app. Run after setup.sql, in the same Supabase project.
-- It only READS the old tables: nothing in them is changed or deleted. Safe to run again: it never adds a record twice,
-- and never overwrites something already changed in the new app. If the project has no old app, it does nothing.

create temp table if not exists ng_report (n serial, item text, found int, copied int, note text);
truncate ng_report;
-- Rows of an old table as JSON, or nothing if this project never got that table or column
create or replace function pg_temp.old(t text) returns setof jsonb language plpgsql as $$
begin if to_regclass('public.' || t) is not null then return query execute format('select to_jsonb(x) from public.%I x', t); end if; end $$;
create or replace function pg_temp.ist(t text) returns timestamp language sql stable as $$ select t::timestamptz at time zone 'Asia/Kolkata' $$;
create or replace function pg_temp.paths(j jsonb) returns setof text language sql as $$ select jsonb_array_elements_text(case when jsonb_typeof(j) = 'array' then j else '[]' end) $$;
-- Production day and shift of a moment: 6 am to 6 pm is the first shift, the night belongs to the day it started
create or replace function pg_temp.day(t text) returns date language sql stable as $$ select (pg_temp.ist(t) - interval '6 hours')::date $$;
create or replace function pg_temp.sh(t text) returns int language sql stable as $$ select case when extract(hour from pg_temp.ist(t)) between 6 and 17 then 0 else 1 end $$;

do $transfer$
declare many boolean; a int; b int; old_raw numeric; new_raw numeric; tb text;
begin
  if to_regclass('public.mills') is null or to_regclass('public.weighments') is null then
    insert into ng_report (item, found, copied, note) values ('Old operations app', 0, 0, 'Not found in this project, so there was nothing to copy');
    return;
  end if;
  for tb in select unnest(array['ng_users','ng_settings','ng_orders','ng_trucks','ng_papers','ng_shifts','ng_bags','ng_moves','ng_jobs']) loop execute format('alter table %I disable trigger ng_logged', tb); end loop;

  -- Lookups
  create temp table o_mill on commit drop as
    select id, case when n in (1, 2) then n end as n from (
      select (j->>'id')::uuid id, coalesce((j->>'mill_no')::int, substring(j->>'name' from '([0-9]{1,2})\s*$')::int, row_number() over (order by j->>'name')::int) n from pg_temp.old('mills') j) x;
  select count(*) > 1 into many from pg_temp.old('grades') j;
  create temp table o_grade on commit drop as
    select (j->>'id')::uuid id, j->>'name' as name, nullif(trim(j->>'mesh'), '') as mesh, (j->>'spec_min_whiteness')::numeric w, (j->>'spec_max_fe2o3')::numeric f from pg_temp.old('grades') j;
  create temp table o_mesh on commit drop as
    select (j->>'id')::uuid id, trim(j->>'mesh') as mesh, (j->>'spec_min_whiteness')::numeric w, (j->>'spec_max_fe2o3')::numeric f from pg_temp.old('grade_meshes') j;
  create or replace function pg_temp.product(g uuid, m uuid, many boolean) returns text language sql stable as $f$
    with x as (select (select name from o_grade where id = g) gn, coalesce((select mesh from o_mesh where id = m), (select mesh from o_grade where id = g)) ms),
         y as (select gn, case when ms ~ '^[0-9]+$' then ms || ' mesh' else ms end ms from x)
    select coalesce(case when many and ms is not null and gn is not null and position(lower(ms) in lower(gn)) = 0 then gn || ' ' || ms when many then coalesce(gn, ms) else coalesce(ms, gn) end, 'Not recorded') from y
  $f$;

  -- Logins: the same usernames and PINs keep working
  insert into ng_users (id, email, name, role)
  select (j->>'id')::uuid, u.email, coalesce(nullif(trim(j->>'full_name'), ''), j->>'username', u.email),
         case when not coalesce((j->>'active')::boolean, true) then 'blocked' when j->>'role' = 'admin' then 'admin' when j->>'role' = 'viewer' then 'view' when j->>'role' = 'pending' then 'pending' else 'entry' end
    from pg_temp.old('profiles') j join auth.users u on u.id = (j->>'id')::uuid on conflict (id) do nothing;
  select count(*) into a from pg_temp.old('profiles'); select count(*) into b from pg_temp.old('profiles') j join ng_users n on n.id = (j->>'id')::uuid;
  insert into ng_report (item, found, copied) values ('Logins', a, b);

  -- Orders (dispatches that had no order are kept under one closed order)
  insert into ng_orders (id, no, customer, mesh, kg, min_white, max_fe, due, closed, created_at)
  select (j->>'id')::uuid, j->>'order_no', coalesce((select c->>'name' from pg_temp.old('customers') c where c->>'id' = j->>'customer_id'), 'Not recorded'),
         pg_temp.product((j->>'grade_id')::uuid, (j->>'mesh_id')::uuid, many), (j->>'qty_kg')::numeric,
         coalesce((j->>'spec_min_whiteness')::numeric, m.w, g.w), coalesce((j->>'spec_max_fe2o3')::numeric, m.f, g.f), (j->>'due_date')::date,
         j->>'status' in ('dispatched', 'cancelled'), coalesce((j->>'created_at')::timestamptz, now())
    from pg_temp.old('orders') j left join o_mesh m on m.id = (j->>'mesh_id')::uuid left join o_grade g on g.id = (j->>'grade_id')::uuid on conflict do nothing;
  select count(*), count(n.id) into a, b from pg_temp.old('orders') j left join ng_orders n on n.id = (j->>'id')::uuid;
  insert into ng_report (item, found, copied) values ('Orders', a, b);
  insert into ng_orders (id, no, customer, mesh, kg, closed)
  select '00000000-0000-4000-8000-00000000e001', 'OLD', 'Earlier trucks without an order', 'Not recorded', greatest(1, sum((j->>'net_kg')::numeric)), true
    from pg_temp.old('weighments') j where j->>'type' = 'dispatch' and j->>'order_id' is null having count(*) > 0 on conflict do nothing;

  -- Trucks
  insert into ng_trucks (id, dir, on_date, vehicle, supplier, order_id, gross, tare, inv_no, eway_no, pass_no, imported, created_by, created_at)
  select (j->>'id')::uuid, case j->>'type' when 'inbound' then 'in' else 'out' end, pg_temp.ist(coalesce(j->>'weighed_at', j->>'created_at'))::date, coalesce(nullif(upper(trim(j->>'vehicle_no')), ''), 'NO NUMBER'),
         case when j->>'type' = 'inbound' then coalesce((select s->>'name' from pg_temp.old('suppliers') s where s->>'id' = j->>'supplier_id'), 'Not recorded') end,
         case when j->>'type' = 'dispatch' then coalesce((j->>'order_id')::uuid, '00000000-0000-4000-8000-00000000e001') end, (j->>'gross_kg')::numeric, (j->>'tare_kg')::numeric,
         nullif(case when j->>'type' = 'inbound' then coalesce(j->>'supplier_invoice_no', j->>'invoice_no') else j->>'invoice_no' end, ''), nullif(j->>'eway_bill_no', ''), nullif(coalesce(nullif(j->>'transit_pass_no', ''), j->>'permit_no'), ''),
         true, (j->>'created_by')::uuid, coalesce((j->>'created_at')::timestamptz, now())
    from pg_temp.old('weighments') j where j->>'type' in ('inbound', 'dispatch') and (j->>'gross_kg')::numeric > (j->>'tare_kg')::numeric and (j->>'tare_kg')::numeric >= 0 on conflict (id) do nothing;
  for tb in select unnest(array['inbound', 'dispatch']) loop
    select count(*), count(n.id) into a, b from pg_temp.old('weighments') j left join ng_trucks n on n.id = (j->>'id')::uuid where j->>'type' = tb;
    insert into ng_report (item, found, copied, note) values (case tb when 'inbound' then 'Quartz trucks' else 'Trucks sent out' end, a, b, case when b < a then 'Those left out have no proper gross and tare weight' end);
  end loop;

  -- Papers stay in the old "photos" storage; the new app opens them from there
  insert into ng_papers (id, truck_id, kind, bucket, path, name)
  select md5('photos/' || p.path)::uuid, t.id, p.kind, 'photos', p.path, regexp_replace(p.path, '^.*/', '')
    from pg_temp.old('weighments') j join ng_trucks t on t.id = (j->>'id')::uuid
    cross join lateral (select distinct on (path) path, kind from (select x path, 'slip' kind from pg_temp.paths(j->'photo_paths') x union all select x, 'other' from pg_temp.paths(j->'doc_paths') x) z order by path, kind desc) p on conflict do nothing;
  select count(distinct x) into a from pg_temp.old('weighments') j cross join lateral (select * from pg_temp.paths(j->'photo_paths') union all select * from pg_temp.paths(j->'doc_paths')) z(x) where j->>'type' <> 'mill_feed';
  select count(*) into b from ng_papers where bucket = 'photos';
  insert into ng_report (item, found, copied) values ('Truck papers and photos', a, b);

  -- Shifts: runs, stoppages and mill-feed weighments of one mill, day and shift become one entry
  create temp table o_run on commit drop as
    select m.n mill, case when j->>'shift' is not null then pg_temp.ist(j->>'started_at')::date else pg_temp.day(j->>'started_at') end d,
           case j->>'shift' when 'A' then 0 when 'B' then 1 when 'C' then 2 else pg_temp.sh(j->>'started_at') end s,
           coalesce((j->>'hours')::numeric, 0) h, (j->>'feed_kg')::numeric feed, (j->>'kwh_used')::numeric kwh, nullif(trim(j->>'operator'), '') op
      from pg_temp.old('mill_runs') j left join o_mill m on m.id = (j->>'mill_id')::uuid;
  create temp table o_down on commit drop as
    select m.n mill, pg_temp.day(j->>'started_at') d, pg_temp.sh(j->>'started_at') s, coalesce((j->>'hours')::numeric, 0) h, coalesce(nullif(trim(j->>'notes'), ''), initcap(left(j->>'reason', 1)) || substr(replace(j->>'reason', '_', ' '), 2)) why
      from pg_temp.old('downtime') j left join o_mill m on m.id = (j->>'mill_id')::uuid;
  create temp table o_feed on commit drop as
    select m.n mill, pg_temp.day(j->>'weighed_at') d, pg_temp.sh(j->>'weighed_at') s, sum((j->>'net_kg')::numeric) kg
      from pg_temp.old('weighments') j left join o_mill m on m.id = (j->>'mill_id')::uuid where j->>'type' = 'mill_feed' group by 1, 2, 3;
  if not exists (select 1 from ng_shifts) then
    insert into ng_shifts (on_date, shift, mill, operator, hours, feed_kg, down_h, why, kwh)
    select d, s, mill, r.op, least(24, coalesce(r.h, 0)), coalesce(r.feed, case when exists (select 1 from o_run q where q.mill = k.mill and q.d = k.d and q.feed is not null) then 0 else f.kg end, 0),
           least(24 - least(24, coalesce(r.h, 0)), coalesce(w.h, 0)), w.why, r.kwh
      from (select mill, d, s from o_run union select mill, d, s from o_down union select mill, d, s from o_feed) k
      left join (select mill, d, s, sum(h) h, sum(feed) feed, sum(kwh) kwh, string_agg(distinct op, ', ') op from o_run group by 1, 2, 3) r using (mill, d, s)
      left join (select mill, d, s, sum(h) h, string_agg(distinct why, ', ') why from o_down group by 1, 2, 3) w using (mill, d, s)
      left join o_feed f using (mill, d, s) where mill is not null and d is not null;
  end if;
  select count(*) into a from o_run; select count(*) into b from ng_shifts;
  insert into ng_report (item, found, copied, note) values ('Mill runs', a, a - (select count(*) from o_run where mill is null)::int, format('Now %s shift entries, one per mill, day and shift', b));

  -- Bags keep the number that is written on them
  insert into ng_bags (id, mill, no, old_no, on_date, shift, kg, mesh, status, white, fe, truck_id, created_at)
  select (j->>'id')::uuid, coalesce((j->>'mill_no')::int, m.n), coalesce((j->>'serial_no')::int, substring(j->>'bag_no' from '([0-9]+)$')::int),
         case when j->>'serial_no' is null then j->>'bag_no' end,
         coalesce((j->>'made_on')::date, (bt->>'produced_on')::date, pg_temp.ist(j->>'packed_at')::date), pg_temp.sh(j->>'packed_at'), (j->>'weight_kg')::numeric,
         pg_temp.product((bt->>'grade_id')::uuid, (bt->>'mesh_id')::uuid, many) || case when j->>'bag_type' = 'bag' then ', small bag' else '' end,
         case j->>'status' when 'dispatched' then 'sent' when 'rejected' then 'hold' else case when (bt->>'qc_hold')::boolean then 'hold' else 'stock' end end,
         coalesce(l.w, (bt->>'whiteness_pct')::numeric), coalesce(l.f, (bt->>'fe2o3_pct')::numeric), t.id, coalesce((j->>'packed_at')::timestamptz, now())
    from pg_temp.old('bags') j join pg_temp.old('batches') bt on bt->>'id' = j->>'batch_id' left join o_mill m on m.id = (bt->>'mill_id')::uuid
    left join ng_trucks t on t.id = (j->>'dispatch_weighment_id')::uuid and j->>'status' = 'dispatched'
    left join lateral (select (r->>'whiteness_pct')::numeric w, (r->>'fe2o3_pct')::numeric f from pg_temp.old('lab_reports') r where r->>'bag_id' = j->>'id' and r->>'status' = 'approved' order by r->>'tested_on' desc, r->>'created_at' desc limit 1) l on true
   where coalesce((j->>'mill_no')::int, m.n) in (1, 2) and (j->>'status' <> 'dispatched' or t.id is not null) on conflict do nothing;
  select count(*), count(n.id) into a, b from pg_temp.old('bags') j left join ng_bags n on n.id = (j->>'id')::uuid;
  insert into ng_report (item, found, copied, note) values ('Bags', a, b, concat_ws('. ', case when b < a then 'Those left out have no mill, or were sent on a truck without weights' end,
    case when exists (select 1 from pg_temp.old('bags') j where j->>'status' = 'rejected') then 'Rejected bags are now "Set aside"' end));

  -- Empty jumbo bags
  insert into ng_moves (id, on_date, kind, qty, note, created_at)
  select (j->>'id')::uuid, pg_temp.ist(j->>'moved_at')::date, case j->>'kind' when 'adjust' then 'fix' else j->>'kind' end, (j->>'qty')::int, nullif(concat_ws(', ', j->>'supplier', j->>'ref_no', j->>'notes'), ''), (j->>'moved_at')::timestamptz
    from pg_temp.old('jumbo_moves') j on conflict (id) do nothing;
  select count(*), count(n.id) into a, b from pg_temp.old('jumbo_moves') j left join ng_moves n on n.id = (j->>'id')::uuid;
  insert into ng_report (item, found, copied) values ('Empty jumbo bag entries', a, b);

  -- Service jobs. One that was due by hours and by days becomes two. Never done yet = due now.
  insert into ng_jobs (id, mill, name, by_hours, every, last_hours, last_date)
  select md5(j->>'id' || x.h)::uuid, coalesce(m.n, 0), case when m.n is null or (s->>'name') !~* 'mill' then (s->>'name') || ': ' else '' end || (j->>'task'), x.h, x.every,
         case when j->>'last_done_at' is null then ng_mill_hours(m.n) - x.every else least(coalesce((j->>'last_done_hours')::numeric, 0), ng_mill_hours(m.n)) end,
         coalesce(pg_temp.ist(j->>'last_done_at')::date, ng_today() - ceil(x.every)::int)
    from pg_temp.old('maintenance_schedules') j join pg_temp.old('assets') s on s->>'id' = j->>'asset_id' and coalesce((s->>'active')::boolean, true) left join o_mill m on m.id = (s->>'mill_id')::uuid
    cross join lateral (values (true, (j->>'every_hours')::numeric), (false, (j->>'every_days')::numeric)) x(h, every)
   where x.every > 0 and (not x.h or m.n is not null) on conflict (id) do nothing;
  update ng_jobs set last_hours = coalesce(last_hours, 0) where last_hours is null;
  select count(*) into a from pg_temp.old('maintenance_schedules');
  select count(distinct j->>'id') into b from pg_temp.old('maintenance_schedules') j join ng_jobs n on n.id in (md5(j->>'id' || true)::uuid, md5(j->>'id' || false)::uuid);
  insert into ng_report (item, found, copied) values ('Service jobs', a, b);
  update ng_report set note = 'Kept in the database. The app now records mill stops instead of a maintenance list' where item = 'Service jobs' and a > 0;
  select count(*) into a from pg_temp.old('spare_items'); select count(*) into b from pg_temp.old('spare_items') j join ng_parts p on p.id = (j->>'id')::uuid;
  if a > 0 then insert into ng_report (item, found, copied, note) values ('Spare parts', a, b, 'With every purchase and use. Copied by setup.sql'); end if;

  -- Setup: only while it is still untouched
  if exists (select 1 from ng_settings where cardinality(operators) = 0) then
    update ng_settings set
      operators = coalesce((select array_agg(op order by op) from (select distinct op from o_run where op is not null) x), '{}'),
      meshes = coalesce((select array_agg(m order by m) from (select distinct mesh m from ng_orders where no <> 'OLD' union select distinct mesh from ng_bags where status <> 'sent') x where m <> 'Not recorded'), meshes),
      shift_names = case when exists (select 1 from o_run where s = 2) then '{Shift A,Shift B,Shift C}'::text[] else shift_names end,
      low_empty = coalesce((select nullif((j->>'value')::numeric, 0)::int from pg_temp.old('plant_settings') j where j->>'key' = 'jumbo_reorder_level' and j->>'value' ~ '^[0-9.]+$'), low_empty),
      restart = coalesce((select lower(trim(j->>'value')) from pg_temp.old('plant_settings') j where j->>'key' = 'bag_number_restart' and lower(trim(j->>'value')) in ('never', 'daily', 'monthly', 'yearly')), restart);
    -- Make the quartz stock start where the old app left it
    select coalesce(sum(case when j->>'type' = 'inbound' then (j->>'net_kg')::numeric when j->>'type' = 'mill_feed' then -(j->>'net_kg')::numeric end), 0) into old_raw from pg_temp.old('weighments') j;
    select (select coalesce(sum(gross - tare), 0) from ng_trucks where dir = 'in') - (select coalesce(sum(feed_kg), 0) from ng_shifts) into new_raw;
    update ng_settings set open_quartz = old_raw - new_raw;
    insert into ng_report (item, note) values ('Quartz in the yard', to_char(old_raw, 'FM99,99,99,990') || ' kg, the same as the old app showed. Correct it in Plant setup if the yard differs');
  end if;

  -- Still in the old tables, but the new app has no screen for these yet
  for tb in select unnest(array['licences','workers','worker_medicals','incidents','env_monitoring','statutory_items','washing_runs','lab_reports','maintenance_logs','lining_inspections','shift_notes','dust_logs','stock_counts','qc_samples']) loop
    select count(*) into a from pg_temp.old(tb);
    if a > 0 then insert into ng_report (item, found, copied, note) values (initcap(left(tb, 1)) || substr(replace(tb, '_', ' '), 2), a, 0, 'Kept safely in the old table. The new app has no screen for it yet'); end if;
  end loop;
  for tb in select unnest(array['ng_users','ng_settings','ng_orders','ng_trucks','ng_papers','ng_shifts','ng_bags','ng_moves','ng_jobs']) loop execute format('alter table %I enable trigger ng_logged', tb); end loop;
end $transfer$;
select item, found, copied, coalesce(note, '') as note from ng_report order by n;
