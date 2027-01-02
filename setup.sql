-- Nova Geo plant app: complete database setup. Paste all of it into the Supabase SQL Editor and run once.
-- Safe to run again. Every table starts with ng_, so it does not touch tables of any other app in the same project.
-- The app can only read tables; every change goes through the functions below, which check who is asking.

do $$ begin if to_regclass('public.bank_txns') is not null then raise exception 'This is the finance project. Switch to the operations project (or a new one) and run it there. Nothing was changed.'; end if; end $$;

-- ================= Tables =================
create table if not exists ng_users (
  id uuid primary key references auth.users(id) on delete cascade,
  email text, name text,
  role text not null default 'pending' check (role in ('admin','entry','supervisor','view','pending','blocked')),
  created_at timestamptz not null default now()
);
create table if not exists ng_settings (
  id int primary key default 1 check (id = 1),
  operators text[] not null default '{}',
  meshes text[] not null default '{"200 mesh"}',
  shift_names text[] not null default '{"Morning","Night"}',
  restart text not null default 'never' check (restart in ('never','daily','monthly','yearly')),
  low_empty int not null default 25,
  open_quartz numeric not null default 0,
  open_date date
);
insert into ng_settings (id) values (1) on conflict do nothing;

create table if not exists ng_orders (
  id uuid primary key, no text not null unique, customer text not null, mesh text not null,
  kg numeric not null check (kg > 0), min_white numeric, max_fe numeric, due date,
  closed boolean not null default false, created_at timestamptz not null default now()
);
create table if not exists ng_trucks (
  id uuid primary key, dir text not null check (dir in ('in','out')), on_date date not null,
  vehicle text not null, supplier text, order_id uuid references ng_orders(id),
  gross numeric not null, tare numeric not null check (tare >= 0),
  inv_no text, eway_no text, pass_no text,
  imported boolean not null default false, -- came from the old app: not nagged about missing papers
  created_by uuid default auth.uid(), created_at timestamptz not null default now(),
  check (gross > tare), check ((dir = 'in' and supplier is not null) or (dir = 'out' and order_id is not null))
);
create table if not exists ng_papers (
  id uuid primary key, truck_id uuid not null references ng_trucks(id) on delete cascade,
  kind text not null check (kind in ('slip','invoice','eway','pass','other')), bucket text not null default 'ng-papers' check (bucket in ('ng-papers','photos')),
  path text not null unique, name text not null,
  created_by uuid default auth.uid(), created_at timestamptz not null default now()
);
create table if not exists ng_shifts (
  id uuid primary key default gen_random_uuid(), on_date date not null, shift int not null, mill int not null check (mill in (1,2)),
  operator text, hours numeric not null check (hours between 0 and 24), feed_kg numeric not null check (feed_kg >= 0),
  down_h numeric not null default 0 check (down_h >= 0), why text, kwh numeric,
  created_at timestamptz not null default now(),
  unique (on_date, shift, mill), check (hours + down_h <= 24)
);
create table if not exists ng_bags (
  id uuid primary key default gen_random_uuid(), mill int not null check (mill in (1,2)), no int not null check (no > 0),
  old_no text unique, -- bags from the old app keep the number written on them, outside the new numbering
  on_date date not null, shift int not null, kg numeric not null check (kg > 0), mesh text not null,
  status text not null default 'stock' check (status in ('stock','hold','sent')),
  white numeric, fe numeric, truck_id uuid references ng_trucks(id),
  created_at timestamptz not null default now(),
  check ((status = 'sent') = (truck_id is not null))
);
-- For a project where an earlier version of this file was already run
alter table ng_users drop constraint if exists ng_users_role_check;
alter table ng_users add constraint ng_users_role_check check (role in ('admin','entry','supervisor','view','pending','blocked'));
alter table ng_papers add column if not exists bucket text not null default 'ng-papers' check (bucket in ('ng-papers','photos'));
alter table ng_papers drop constraint if exists ng_papers_kind_check;
alter table ng_papers add constraint ng_papers_kind_check check (kind in ('slip','invoice','eway','pass','other'));
alter table ng_trucks add column if not exists imported boolean not null default false;
alter table ng_bags add column if not exists old_no text unique;
-- Grade of a bag (A, M, B ...) and the lab values L, a and b. WI, the whiteness, is the column white.
alter table ng_settings add column if not exists grades text[] not null default '{"A","M","B"}';
alter table ng_bags add column if not exists grade text;
alter table ng_bags add column if not exists lab_l numeric;
alter table ng_bags add column if not exists lab_a numeric;
alter table ng_bags add column if not exists lab_b numeric;
alter table ng_bags drop constraint if exists ng_bags_mill_no_on_date_key;
-- Bags filled from the dust collector carry DC before their number: NG(1) DC 10. They count on their own, and mostly go into second-hand bags.
alter table ng_bags add column if not exists dc boolean not null default false;
alter table ng_bags add column if not exists second_hand boolean not null default false;
drop index if exists ng_bags_no;
create unique index if not exists ng_bags_number on ng_bags (mill, no, on_date, dc) where old_no is null;
create index if not exists ng_bags_truck on ng_bags (truck_id);
create table if not exists ng_moves (
  id uuid primary key, on_date date not null, kind text not null check (kind in ('in','damaged','fix')),
  qty int not null check (qty <> 0 and (kind = 'fix' or qty > 0)), note text, created_at timestamptz not null default now()
);
create table if not exists ng_jobs (
  id uuid primary key, mill int not null check (mill in (0,1,2)), name text not null,
  by_hours boolean not null, every numeric not null check (every > 0),
  last_hours numeric not null default 0, last_date date not null, created_at timestamptz not null default now()
);
alter table ng_jobs drop constraint if exists ng_jobs_mill_check;
alter table ng_jobs add constraint ng_jobs_mill_check check (mill in (0,1,2));
-- Labour. One row is one pay arrangement for a period; a change of pay closes the old row and starts a new one.
create table if not exists ng_pay (
  id uuid primary key, who text not null check (trim(who) <> ''), work text not null check (work in ('operating','breaking','other')),
  basis text not null check (basis in ('tonne','month')), rate numeric not null check (rate > 0),
  from_date date not null, to_date date, created_at timestamptz not null default now(),
  unique (who, work, from_date), check (to_date is null or to_date >= from_date), check (work <> 'other' or basis = 'month')
);
-- Quartz lumps broken in the yard (not tied to a mill). Shift -1 means the whole day, as in ng_shifts and ng_bags.
create table if not exists ng_breaking (
  id uuid primary key default gen_random_uuid(), on_date date not null, shift int not null, who text not null, kg numeric not null check (kg > 0),
  created_at timestamptz not null default now(), unique (on_date, shift)
);
-- Weight written on the supplier's invoice, next to what the weighbridge showed
alter table ng_trucks add column if not exists bill_kg numeric check (bill_kg > 0);
-- Connection to the finance app: only a fingerprint of the code is kept, and nobody can read this table
create table if not exists ng_link (id int primary key default 1 check (id = 1), key_hash text, made_at timestamptz, used_at timestamptz);
insert into ng_link (id) values (1) on conflict do nothing;
alter table ng_link enable row level security;
revoke all on ng_link from anon, authenticated;
-- Supplier and customer names the finance app sends, offered while typing so both apps spell them the same
create table if not exists ng_names (kind text not null check (kind in ('supplier','customer')), name text not null check (trim(name) <> ''), id text generated always as (kind || ':' || name) stored, primary key (kind, name));
-- Ball mill stops. No end yet = the mill is down now.
create table if not exists ng_stops (
  id uuid primary key, mill int not null check (mill in (1,2)), start_at timestamptz not null, end_at timestamptz,
  reason text not null check (trim(reason) <> ''), note text, created_at timestamptz not null default now(), check (end_at > start_at)
);
-- Spare parts, where they are kept, and every purchase and use
create table if not exists ng_parts (
  id uuid primary key, name text not null check (trim(name) <> ''), unit text not null default 'nos', place text,
  low numeric not null default 0 check (low >= 0), created_at timestamptz not null default now()
);
create unique index if not exists ng_parts_name on ng_parts (lower(name));
create table if not exists ng_part_moves (
  id uuid primary key, part_id uuid not null references ng_parts(id) on delete cascade, on_date date not null,
  kind text not null check (kind in ('in','used','fix')), qty numeric not null check (qty <> 0 and (kind = 'fix' or qty > 0)),
  mill int check (mill in (1,2)), note text, created_at timestamptz not null default now()
);
create index if not exists ng_part_moves_part on ng_part_moves (part_id);
-- Spare parts of the old operations app, once: only while this list has never been used. The old tables are only read.
do $$ begin
  if to_regclass('public.spare_items') is null or to_regclass('public.spare_moves') is null or exists (select 1 from ng_parts) then return; end if;
  if to_regclass('public.ng_log') is not null then if exists (select 1 from ng_log where tbl = 'ng_parts') then return; end if; end if;
  insert into ng_parts (id, name, unit, place, low, created_at)
  select id, trim(name), coalesce(nullif(trim(unit), ''), 'nos'), nullif(trim(location), ''), greatest(reorder_level, 0), coalesce(created_at, now()) from spare_items where active and trim(name) <> '' on conflict do nothing;
  insert into ng_part_moves (id, part_id, on_date, kind, qty, mill, note, created_at)
  select v.id, v.item_id, (v.moved_at at time zone 'Asia/Kolkata')::date, case v.kind when 'out' then 'used' when 'adjust' then 'fix' else 'in' end, v.qty,
         (select case when x.n in (1, 2) then x.n end from (select coalesce((to_jsonb(m)->>'mill_no')::int, substring(m.name from '([0-9]{1,2})\s*$')::int) n from mills m where m.id = v.mill_id) x),
         nullif(concat_ws(', ', nullif(trim(v.supplier), ''), nullif(trim(v.ref_no), ''), nullif(trim(v.notes), '')), ''), coalesce(v.created_at, v.moved_at)
    from spare_moves v join ng_parts p on p.id = v.item_id;
end $$;
-- Who changed what. Also what Undo works from.
create table if not exists ng_log (
  id bigint generated always as identity primary key, at timestamptz not null default now(), tx bigint not null default txid_current(),
  by_id uuid default auth.uid(), who text, tbl text not null, op text not null, row_id text not null, old jsonb, new jsonb, undone boolean not null default false
);
create index if not exists ng_log_tx on ng_log (tx);

-- ================= Who may do what =================
create or replace function ng_can(p text) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from ng_users where id = auth.uid() and (role = 'admin' or (p = 'entry' and role in ('entry','supervisor')) or (p = 'view' and role in ('entry','supervisor','view'))
    or (p = 'pay' and role in ('entry','view')) or (p = 'old' and role = 'entry')))
$$;
-- A supervisor corrects only what was saved today. Daily work on older records stays possible: loading or setting aside a bag,
-- its first lab result, marking a mill as running again, missing paper numbers of a truck, and where a part is kept.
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
create or replace function ng_need(p text) returns void language plpgsql stable security definer set search_path = public as $$
begin if not ng_can(p) then raise exception 'Your login is not allowed to do this'; end if; end $$;
create or replace function ng_today() returns date language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::date $$;

-- Called after every sign-in. The very first person becomes admin; everyone later waits for approval.
create or replace function ng_me(p_name text default null) returns ng_users language plpgsql security definer set search_path = public as $$
declare u ng_users;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  perform pg_advisory_xact_lock(724001);
  select * into u from ng_users where id = auth.uid();
  if not found then
    insert into ng_users (id, email, name, role)
    select a.id, a.email, coalesce(nullif(trim(p_name), ''), nullif(trim(a.raw_user_meta_data->>'name'), ''), split_part(a.email, '@', 1)),
           case when exists (select 1 from ng_users) then 'pending' else 'admin' end
      from auth.users a where a.id = auth.uid() returning * into u;
  end if;
  return u;
end $$;
create or replace function ng_set_role(p_id uuid, p_role text) returns bigint language plpgsql security definer set search_path = public as $$
begin
  perform ng_need('admin');
  if p_id = auth.uid() then raise exception 'You cannot change your own access'; end if;
  update ng_users set role = p_role where id = p_id;
  return txid_current();
end $$;

-- ================= Logins with a username and PIN (admin only) =================
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
-- PINs an admin has set, so the admin can look them up. Nobody can read this table directly, and it is not in the change log.
create table if not exists ng_pins (id uuid primary key references ng_users(id) on delete cascade, pin text not null, set_at timestamptz not null default now());
alter table ng_pins enable row level security;
revoke all on ng_pins from anon, authenticated;
-- Stops here with a clear error if this project does not let its owner manage logins
update auth.users set encrypted_password = encrypted_password, email = email where false;
update auth.identities set identity_data = identity_data where false;
delete from auth.sessions where false;

create or replace function ng_logins() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform ng_need('admin');
  return (select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name, 'email', a.email, 'role', u.role, 'pin', p.id is not null, 'last', a.last_sign_in_at) order by u.created_at), '[]')
            from ng_users u join auth.users a on a.id = u.id left join ng_pins p on p.id = u.id where a.email not like 'removed-%@ops.local');
end $$;
create or replace function ng_login_pin(p_id uuid) returns text language plpgsql stable security definer set search_path = public as $$
begin perform ng_need('admin'); return (select pin from ng_pins where id = p_id); end $$;
-- Makes a login directly in the database: Supabase refuses to sign up addresses that cannot receive email, such as name@ops.local
create or replace function ng_add_login(p_id uuid, p_name text, p_user text, p_pin text, p_role text) returns bigint language plpgsql security definer set search_path = public, extensions as $$
declare u text := lower(trim(p_user)); m text := lower(trim(p_user)) || '@ops.local';
begin
  perform ng_need('admin');
  if coalesce(trim(p_name), '') = '' then raise exception 'Enter the name'; end if;
  if u is null or u !~ '^[a-z0-9][a-z0-9._-]{2,29}$' or u like 'removed-%' then raise exception 'Username: 3 or more letters or numbers, no spaces'; end if;
  if p_pin is null or length(p_pin) not between 6 and 72 or p_pin ~ '\s' then raise exception 'The PIN needs at least 6 digits'; end if;
  if p_role is null or p_role not in ('entry', 'supervisor', 'view') then raise exception 'Choose the access'; end if;
  perform pg_advisory_xact_lock(724001);
  if exists (select 1 from auth.users where lower(email) = m) then raise exception 'The username % is taken. Choose another.', u; end if;
  -- The empty texts matter: Supabase cannot sign in a login where these are null
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                          confirmation_token, recovery_token, email_change, email_change_token_new, email_change_token_current, phone_change, phone_change_token, reauthentication_token)
  values ('00000000-0000-0000-0000-000000000000', p_id, 'authenticated', 'authenticated', m, crypt(p_pin, gen_salt('bf', 10)), now(), '{"provider":"email","providers":["email"]}', jsonb_build_object('name', trim(p_name)), now(), now(),
          '', '', '', '', '', '', '', '');
  insert into auth.identities (id, user_id, provider_id, provider, identity_data, created_at, updated_at)
  values (gen_random_uuid(), p_id, p_id::text, 'email', jsonb_build_object('sub', p_id, 'email', m, 'email_verified', true, 'phone_verified', false), now(), now());
  insert into ng_users (id, email, name, role) values (p_id, m, trim(p_name), p_role);
  insert into ng_pins (id, pin) values (p_id, p_pin);
  return txid_current();
end $$;
-- p_user and p_pin: null leaves them as they are. A new username or PIN signs the person out everywhere.
create or replace function ng_save_login(p_id uuid, p_name text, p_user text, p_pin text, p_role text) returns bigint language plpgsql security definer set search_path = public, extensions as $$
declare m text; r text; want text := lower(trim(p_user)) || '@ops.local';
begin
  perform ng_need('admin');
  if p_id = auth.uid() then raise exception 'Your own login is changed under My login'; end if;
  select a.email, u.role into m, r from auth.users a join ng_users u on u.id = a.id where a.id = p_id for update of a;
  if not found then raise exception 'This login no longer exists'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'Enter the name'; end if;
  if p_user is not null or p_pin is not null then
    if m not like '%@ops.local' then raise exception 'This person signs in with an email and sets their own password'; end if;
    if r = 'admin' then raise exception 'Another admin changes their own username and PIN'; end if;
  end if;
  if p_user is not null and want <> m then
    if lower(trim(p_user)) !~ '^[a-z0-9][a-z0-9._-]{2,29}$' or want like 'removed-%' then raise exception 'Username: 3 or more letters or numbers, no spaces'; end if;
    if exists (select 1 from auth.users where lower(email) = want and id <> p_id) then raise exception 'The username % is taken. Choose another.', lower(trim(p_user)); end if;
    update auth.users set email = want, updated_at = now() where id = p_id;
    update auth.identities set identity_data = jsonb_set(coalesce(identity_data, '{}'), '{email}', to_jsonb(want)), updated_at = now() where user_id = p_id and provider = 'email';
    delete from auth.sessions where user_id = p_id;
  end if;
  if p_pin is not null then
    if length(p_pin) not between 6 and 72 or p_pin ~ '\s' then raise exception 'The PIN needs at least 6 digits'; end if;
    update auth.users set encrypted_password = crypt(p_pin, gen_salt('bf', 10)), updated_at = now() where id = p_id;
    insert into ng_pins (id, pin) values (p_id, p_pin) on conflict (id) do update set pin = excluded.pin, set_at = now();
    delete from auth.sessions where user_id = p_id;
  end if;
  update ng_users set name = trim(p_name), role = p_role, email = (select email from auth.users where id = p_id) where id = p_id;
  return txid_current();
end $$;
-- What the person entered stays. Where older tables still point at the login, it is emptied and locked instead of deleted.
create or replace function ng_remove_login(p_id uuid) returns bigint language plpgsql security definer set search_path = public, extensions as $$
begin
  perform ng_need('admin');
  if p_id = auth.uid() then raise exception 'You cannot remove your own login'; end if;
  begin
    delete from auth.users where id = p_id;
  exception when foreign_key_violation then
    delete from ng_pins where id = p_id;
    update auth.users set email = 'removed-' || p_id || '@ops.local', encrypted_password = crypt(gen_random_uuid()::text, gen_salt('bf', 10)), updated_at = now() where id = p_id;
    update auth.identities set identity_data = jsonb_set(coalesce(identity_data, '{}'), '{email}', to_jsonb('removed-' || p_id || '@ops.local')), updated_at = now() where user_id = p_id and provider = 'email';
    delete from auth.sessions where user_id = p_id;
    update ng_users set role = 'blocked', email = 'removed-' || p_id || '@ops.local' where id = p_id;
  end;
  return txid_current();
end $$;

-- ================= Change log =================
create or replace function ng_log_row() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into ng_log (who, tbl, op, row_id, old, new)
  values ((select name from ng_users where id = auth.uid()), tg_table_name, tg_op,
          case when tg_op = 'DELETE' then to_jsonb(old)->>'id' else to_jsonb(new)->>'id' end,
          case when tg_op <> 'INSERT' then to_jsonb(old) end, case when tg_op <> 'DELETE' then to_jsonb(new) end);
  return null;
end $$;
do $$ declare t text; begin
  foreach t in array array['ng_users','ng_settings','ng_orders','ng_trucks','ng_papers','ng_shifts','ng_bags','ng_moves','ng_jobs','ng_pay','ng_breaking','ng_stops','ng_parts','ng_part_moves'] loop
    execute format('drop trigger if exists ng_logged on %I', t);
    execute format('create trigger ng_logged after insert or update or delete on %I for each row execute function ng_log_row()', t);
  end loop;
end $$;

do $$ declare t text; begin
  foreach t in array array['ng_orders','ng_trucks','ng_papers','ng_shifts','ng_bags','ng_moves','ng_jobs','ng_breaking','ng_stops','ng_parts','ng_part_moves'] loop
    execute format('drop trigger if exists ng_guarded on %I', t);
    execute format('create trigger ng_guarded before update or delete on %I for each row execute function ng_guard()', t);
  end loop;
end $$;

-- Takes back one save: your own, within 15 minutes, and only if nobody changed the same records since.
create or replace function ng_undo(p_tx bigint) returns void language plpgsql security definer set search_path = public as $$
declare r ng_log; cur jsonb; cols text; n int := 0;
begin
  perform ng_need('entry');
  perform pg_advisory_xact_lock(724002);
  perform set_config('ng.undo', 'on', true);
  for r in select * from ng_log where tx = p_tx and by_id = auth.uid() and not undone and at > now() - interval '15 minutes'
            and tbl not in ('ng_users','ng_papers') order by id desc loop
    n := n + 1;
    execute format('select to_jsonb(t) from %I t where t.id::text = $1', r.tbl) into cur using r.row_id;
    if cur is distinct from r.new then raise exception 'This was changed again after you saved it, so it cannot be undone'; end if;
    if r.op = 'INSERT' then execute format('delete from %I t where t.id::text = $1', r.tbl) using r.row_id;
    elsif r.op = 'DELETE' then execute format('insert into %I select * from jsonb_populate_record(null::%I, $1)', r.tbl, r.tbl) using r.old;
    else
      select string_agg(quote_ident(column_name), ',') into cols from information_schema.columns where table_schema = 'public' and table_name = r.tbl;
      execute format('update %I t set (%s) = (select %s from jsonb_populate_record(null::%I, $1)) where t.id::text = $2', r.tbl, cols, cols, r.tbl) using r.old, r.row_id;
    end if;
    update ng_log set undone = true where id = r.id;
  end loop;
  perform set_config('ng.undo', '', true);
  if n = 0 then raise exception 'Nothing to undo'; end if;
end $$;

-- ================= Production =================
-- Bag numbers may not repeat inside one run (see "Bag numbers start again" in Plant setup)
create or replace function ng_run(d date) returns date language sql stable security definer set search_path = public as $$
  select case (select restart from ng_settings where id = 1) when 'daily' then d when 'monthly' then date_trunc('month', d)::date
    when 'yearly' then (date_trunc('year', d - interval '3 months') + interval '3 months')::date else date '2000-01-01' end
$$;
create or replace function ng_bag_name(m int, n int, d date) returns text language sql immutable as $$ select to_char(d, 'DD/MM/YY') || ' NG(' || m || ') ' || n $$;

-- p_shift: 0, 1, .. or -1 for the whole day. One mill has either shifts or a whole-day entry on a date, never both.
-- p_rows: [{mill, operator, hours, feed, down, why, kwh, mesh, first, weights: [..]}] and optionally {breaking: {who, kg}}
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
-- One bag, recorded while it is being packed. The shift entry with the hours and the quartz fed comes later.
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
create or replace function ng_can_pack() returns boolean language sql stable security definer set search_path = public as $$ select ng_can('entry') $$;
-- Sets pay from a date on. The arrangement before it ends the day before; the same start date corrects that arrangement.
create or replace function ng_set_pay(p_id uuid, p_who text, p_work text, p_basis text, p_rate numeric, p_from date) returns bigint language plpgsql security definer set search_path = public as $$
declare w text := trim(p_who);
begin
  perform ng_need('entry'); perform ng_need('pay');
  perform pg_advisory_xact_lock(724004);
  select who into w from ng_pay where lower(who) = lower(trim(p_who)) limit 1;
  w := coalesce(w, trim(p_who));
  update ng_pay set to_date = p_from - 1 where who = w and work = p_work and from_date < p_from and (to_date is null or to_date >= p_from);
  insert into ng_pay (id, who, work, basis, rate, from_date, to_date)
  values (p_id, w, p_work, p_basis, p_rate, p_from, (select min(from_date) - 1 from ng_pay where who = w and work = p_work and from_date > p_from))
  on conflict (who, work, from_date) do update set basis = excluded.basis, rate = excluded.rate;
  return txid_current();
end $$;
create or replace function ng_end_pay(p_id uuid, p_to date) returns bigint language plpgsql security definer set search_path = public as $$
begin
  perform ng_need('entry'); perform ng_need('pay');
  if p_to < (select from_date from ng_pay where id = p_id) then raise exception 'The last day is before this pay started'; end if;
  update ng_pay set to_date = p_to where id = p_id;
  return txid_current();
end $$;
create or replace function ng_delete_pay(p_id uuid) returns bigint language plpgsql security definer set search_path = public as $$
begin perform ng_need('entry'); perform ng_need('pay'); delete from ng_pay where id = p_id; return txid_current(); end $$;
-- Who works when, without any amounts: enough to pick the crew on a shift
create or replace function ng_crews() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin perform ng_need('view'); return (select coalesce(jsonb_agg(jsonb_build_object('who', who, 'work', work, 'from', from_date, 'to', to_date) order by who), '[]') from ng_pay); end $$;
create or replace function ng_delete_shift(p_id uuid) returns bigint language plpgsql security definer set search_path = public as $$
begin
  perform ng_need('entry');
  if exists (select 1 from ng_bags b join ng_shifts s on s.id = p_id and b.mill = s.mill and b.on_date = s.on_date and b.shift = s.shift and not b.dc) then
    raise exception 'Bags are saved on this shift. Delete those first.'; end if;
  delete from ng_shifts where id = p_id;
  return txid_current();
end $$;
create or replace function ng_bag_change(p_id uuid, p_kg numeric default null, p_hold boolean default null) returns bigint language plpgsql security definer set search_path = public as $$
begin
  perform ng_need('entry');
  update ng_bags set kg = coalesce(p_kg, kg), status = case when p_hold is null then status when p_hold then 'hold' else 'stock' end where id = p_id and status <> 'sent';
  if not found then raise exception 'This bag has already been sent'; end if;
  return txid_current();
end $$;
create or replace function ng_delete_bag(p_id uuid) returns bigint language plpgsql security definer set search_path = public as $$
begin
  perform ng_need('entry');
  delete from ng_bags where id = p_id and status <> 'sent';
  if not found then raise exception 'This bag has already been sent'; end if;
  return txid_current();
end $$;
-- p_rows: [{id, l, a, b, white, hold}]. white is the WI. fe (iron) is no longer asked for, but stays where it was entered.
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

-- ================= Trucks and papers =================
-- p: {id, dir, date, vehicle, supplier, order_id, gross, tare, inv, eway, pass, bags: [ids]}
create or replace function ng_add_truck(p jsonb) returns bigint language plpgsql security definer set search_path = public as $$
declare n int; want int := coalesce(jsonb_array_length(p->'bags'), 0); t uuid := (p->>'id')::uuid;
begin
  perform ng_need('entry');
  if exists (select 1 from ng_trucks where id = t) then return txid_current(); end if;  -- the same save sent twice
  if (p->>'date')::date > ng_today() then raise exception 'The date cannot be in the future'; end if;
  if p->>'dir' = 'out' and want = 0 then raise exception 'Pick the bags on this truck'; end if;
  insert into ng_trucks (id, dir, on_date, vehicle, supplier, order_id, gross, tare, inv_no, eway_no, pass_no, bill_kg)
  values (t, p->>'dir', (p->>'date')::date, upper(trim(p->>'vehicle')), nullif(trim(p->>'supplier'), ''), (p->>'order_id')::uuid, (p->>'gross')::numeric, (p->>'tare')::numeric,
          nullif(trim(p->>'inv'), ''), nullif(trim(p->>'eway'), ''), nullif(trim(p->>'pass'), ''), case when p->>'dir' = 'in' then (p->>'bill')::numeric end);
  if want > 0 then
    update ng_bags set status = 'sent', truck_id = t where status = 'stock' and id in (select (x#>>'{}')::uuid from jsonb_array_elements(p->'bags') x);
    get diagnostics n = row_count;
    if n <> want then raise exception 'Some of these bags are no longer in stock. Refresh and pick again.'; end if;
  end if;
  return txid_current();
end $$;
create or replace function ng_edit_truck(p jsonb) returns bigint language plpgsql security definer set search_path = public as $$
begin
  perform ng_need('entry');
  if (p->>'date')::date > ng_today() then raise exception 'The date cannot be in the future'; end if;
  update ng_trucks set on_date = (p->>'date')::date, vehicle = upper(trim(p->>'vehicle')), supplier = case when dir = 'in' then nullif(trim(p->>'supplier'), '') end,
    gross = (p->>'gross')::numeric, tare = (p->>'tare')::numeric, inv_no = nullif(trim(p->>'inv'), ''), eway_no = nullif(trim(p->>'eway'), ''), pass_no = nullif(trim(p->>'pass'), ''),
    bill_kg = case when dir = 'in' and p ? 'bill' then (p->>'bill')::numeric else bill_kg end
  where id = (p->>'id')::uuid;
  return txid_current();
end $$;
create or replace function ng_delete_truck(p_id uuid) returns bigint language plpgsql security definer set search_path = public as $$
begin
  perform ng_need('entry');
  update ng_bags set status = 'stock', truck_id = null where truck_id = p_id;
  delete from ng_trucks where id = p_id;
  return txid_current();
end $$;
create or replace function ng_add_paper(p_id uuid, p_truck uuid, p_kind text, p_path text, p_name text) returns bigint language plpgsql security definer set search_path = public as $$
begin
  perform ng_need('entry');
  insert into ng_papers (id, truck_id, kind, path, name) values (p_id, p_truck, p_kind, p_path, p_name) on conflict (id) do nothing;
  return txid_current();
end $$;
create or replace function ng_delete_paper(p_id uuid) returns bigint language plpgsql security definer set search_path = public as $$
begin perform ng_need('entry'); delete from ng_papers where id = p_id; return txid_current(); end $$;

-- ================= Everything else =================
create or replace function ng_save_order(p jsonb) returns bigint language plpgsql security definer set search_path = public as $$
declare i uuid := (p->>'id')::uuid; n int;
begin
  perform ng_need('entry');
  perform pg_advisory_xact_lock(724003);
  select coalesce(max(substring(no from '^O-([0-9]+)$')::int), 100) + 1 into n from ng_orders;
  insert into ng_orders (id, no, customer, mesh, kg, min_white, max_fe, due, closed)
  values (i, 'O-' || n, trim(p->>'customer'), p->>'mesh', (p->>'kg')::numeric, (p->>'white')::numeric, (p->>'fe')::numeric, (p->>'due')::date, coalesce((p->>'closed')::boolean, false))
  on conflict (id) do update set customer = excluded.customer, mesh = excluded.mesh, kg = excluded.kg, min_white = excluded.min_white, max_fe = excluded.max_fe, due = excluded.due, closed = excluded.closed;
  return txid_current();
end $$;
create or replace function ng_add_move(p_id uuid, p_date date, p_kind text, p_qty int, p_note text) returns bigint language plpgsql security definer set search_path = public as $$
begin
  perform ng_need('entry');
  insert into ng_moves (id, on_date, kind, qty, note) values (p_id, p_date, p_kind, p_qty, nullif(trim(p_note), '')) on conflict (id) do nothing;
  return txid_current();
end $$;
create or replace function ng_mill_hours(m int) returns numeric language sql stable security definer set search_path = public as $$ select coalesce(sum(hours), 0) from ng_shifts where mill = m $$;
create or replace function ng_save_job(p_id uuid, p_mill int, p_name text, p_by_hours boolean, p_every numeric) returns bigint language plpgsql security definer set search_path = public as $$
begin
  perform ng_need('entry');
  insert into ng_jobs (id, mill, name, by_hours, every, last_hours, last_date) values (p_id, p_mill, trim(p_name), p_by_hours, p_every, ng_mill_hours(p_mill), ng_today()) on conflict (id) do nothing;
  return txid_current();
end $$;
create or replace function ng_job_done(p_id uuid) returns bigint language plpgsql security definer set search_path = public as $$
begin perform ng_need('entry'); update ng_jobs set last_hours = ng_mill_hours(mill), last_date = ng_today() where id = p_id; return txid_current(); end $$;
create or replace function ng_delete_job(p_id uuid) returns bigint language plpgsql security definer set search_path = public as $$
begin perform ng_need('entry'); delete from ng_jobs where id = p_id; return txid_current(); end $$;
-- One save for: down now (no end), running again (end added), an earlier stop, and a correction
create or replace function ng_save_stop(p_id uuid, p_mill int, p_from timestamptz, p_to timestamptz, p_reason text, p_note text) returns bigint language plpgsql security definer set search_path = public as $$
begin
  perform ng_need('entry');
  perform pg_advisory_xact_lock(724005);
  if p_from is null then raise exception 'Enter when the mill stopped'; end if;
  if greatest(p_from, p_to) > now() + interval '5 minutes' then raise exception 'The time cannot be in the future'; end if;
  if p_to <= p_from then raise exception 'The mill cannot start again before it stopped'; end if;
  if exists (select 1 from ng_stops where mill = p_mill and id <> p_id and tstzrange(start_at, end_at) && tstzrange(p_from, p_to)) then
    raise exception 'Mill % is already marked down for part of this time', p_mill; end if;
  insert into ng_stops (id, mill, start_at, end_at, reason, note) values (p_id, p_mill, p_from, p_to, trim(p_reason), nullif(trim(p_note), ''))
  on conflict (id) do update set mill = excluded.mill, start_at = excluded.start_at, end_at = excluded.end_at, reason = excluded.reason, note = excluded.note;
  return txid_current();
end $$;
create or replace function ng_delete_stop(p_id uuid) returns bigint language plpgsql security definer set search_path = public as $$
begin perform ng_need('entry'); delete from ng_stops where id = p_id; return txid_current(); end $$;

create or replace function ng_part_left(p uuid) returns numeric language sql stable security definer set search_path = public as $$
  select coalesce(sum(case kind when 'used' then -qty else qty end), 0) from ng_part_moves where part_id = p $$;
create or replace function ng_save_part(p_id uuid, p_name text, p_unit text, p_place text, p_low numeric) returns bigint language plpgsql security definer set search_path = public as $$
begin
  perform ng_need('entry');
  if exists (select 1 from ng_parts where lower(name) = lower(trim(p_name)) and id <> p_id) then raise exception '% is already on the list', trim(p_name); end if;
  insert into ng_parts (id, name, unit, place, low) values (p_id, trim(p_name), coalesce(nullif(trim(p_unit), ''), 'nos'), nullif(trim(p_place), ''), coalesce(p_low, 0))
  on conflict (id) do update set name = excluded.name, unit = excluded.unit, place = excluded.place, low = excluded.low;
  return txid_current();
end $$;
create or replace function ng_move_part(p_id uuid, p_part uuid, p_date date, p_kind text, p_qty numeric, p_mill int, p_note text) returns bigint language plpgsql security definer set search_path = public as $$
declare x ng_parts;
begin
  perform ng_need('entry');
  perform pg_advisory_xact_lock(724006);
  if p_date is null or p_date > ng_today() then raise exception 'The date cannot be in the future'; end if;
  if exists (select 1 from ng_part_moves where id = p_id) then return txid_current(); end if;  -- the same save sent twice
  insert into ng_part_moves (id, part_id, on_date, kind, qty, mill, note) values (p_id, p_part, p_date, p_kind, p_qty, p_mill, nullif(trim(p_note), ''));
  if ng_part_left(p_part) < 0 then select * into x from ng_parts where id = p_part;
    raise exception 'Only % % of % left. If the count is wrong, enter a count correction first.', trim_scale(ng_part_left(p_part) - case p_kind when 'used' then -p_qty else p_qty end), x.unit, x.name; end if;
  return txid_current();
end $$;
-- A new part together with its first purchase
create or replace function ng_add_part(p_id uuid, p_name text, p_unit text, p_place text, p_low numeric, p_move uuid, p_date date, p_qty numeric, p_note text) returns bigint language plpgsql security definer set search_path = public as $$
begin
  perform ng_save_part(p_id, p_name, p_unit, p_place, p_low);
  if p_qty > 0 then perform ng_move_part(p_move, p_id, p_date, 'in', p_qty, null, p_note); end if;
  return txid_current();
end $$;
create or replace function ng_delete_part_move(p_id uuid) returns bigint language plpgsql security definer set search_path = public as $$
declare p uuid;
begin
  perform ng_need('entry');
  perform pg_advisory_xact_lock(724006);
  delete from ng_part_moves where id = p_id returning part_id into p;
  if ng_part_left(p) < 0 then raise exception 'More has been used since than would be left. Delete those entries first.'; end if;
  return txid_current();
end $$;
create or replace function ng_delete_part(p_id uuid) returns bigint language plpgsql security definer set search_path = public as $$
begin perform ng_need('entry'); delete from ng_part_moves where part_id = p_id; delete from ng_parts where id = p_id; return txid_current(); end $$;
create or replace function ng_save_settings(p jsonb) returns bigint language plpgsql security definer set search_path = public as $$
begin
  perform ng_need('admin');
  update ng_settings set operators = array(select jsonb_array_elements_text(p->'operators')), meshes = array(select jsonb_array_elements_text(p->'meshes')),
    restart = p->>'restart', low_empty = (p->>'low')::int, open_quartz = (p->>'open_quartz')::numeric, open_date = (p->>'open_date')::date,
    grades = case when p ? 'grades' then array(select jsonb_array_elements_text(p->'grades')) else grades end where id = 1;
  return txid_current();
end $$;

-- ================= Connection to the finance app =================
create or replace function ng_link_new() returns text language plpgsql security definer set search_path = public as $$
declare k text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  perform ng_need('admin');
  update ng_link set key_hash = encode(sha256(convert_to(k, 'UTF8')), 'hex'), made_at = now(), used_at = null where id = 1;
  return k;
end $$;
create or replace function ng_link_off() returns bigint language plpgsql security definer set search_path = public as $$
begin perform ng_need('admin'); update ng_link set key_hash = null, used_at = null where id = 1; delete from ng_names where true; return txid_current(); end $$;
create or replace function ng_link_state() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin perform ng_need('admin'); return (select jsonb_build_object('on', key_hash is not null, 'made', made_at, 'used', used_at) from ng_link where id = 1); end $$;
-- The only thing the outside can call, and only with the code. Takes names, gives truck weights and monthly tonnes.
-- No papers, lab results, pay or logins go out.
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
create or replace function ng_offline() returns boolean language sql stable security definer set search_path = public as $$ select ng_can('entry') $$;

-- ================= Locks =================
do $$ declare t text; begin
  foreach t in array array['ng_users','ng_settings','ng_orders','ng_trucks','ng_papers','ng_shifts','ng_bags','ng_moves','ng_jobs','ng_pay','ng_breaking','ng_stops','ng_parts','ng_part_moves','ng_names','ng_log'] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on %I from anon, authenticated', t);
    execute format('grant select on %I to authenticated', t);
    execute format('drop policy if exists ng_read on %I', t);
    execute format('create policy ng_read on %I for select to authenticated using (%s)', t,
      case t when 'ng_users' then '(id = (select auth.uid())) or (select ng_can(''admin''))' when 'ng_log' then '(select ng_can(''admin''))' when 'ng_pay' then '(select ng_can(''pay''))' else '(select ng_can(''view''))' end);
  end loop;
end $$;
do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'ng\_%' loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    if f::text !~ '^ng_(need|log_row|guard|run|mill_hours|part_left)\(' then execute format('grant execute on function %s to authenticated', f); end if;
  end loop;
end $$;
grant execute on function ng_link_sync(text, jsonb) to anon, authenticated;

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
  if exists (select 1 from ng_bags where id <> p_id and old_no is null and dc = b.dc and mill = p_mill and no = p_no and ng_run(on_date) = ng_run(p_date)) then
    raise exception '% already exists. Change the bag number.', ng_bag_name(p_mill, p_no, p_date, b.dc); end if;
  if b.dc or exists (select 1 from ng_shifts where on_date = p_date and mill = p_mill and shift = -1) then s := -1;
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

-- ================= What the WhatsApp report says =================
-- {title, note, parts}. Empty until the admin changes it: then the app sends its usual report.
alter table ng_settings add column if not exists report jsonb;
create or replace function ng_save_report(p jsonb) returns bigint language plpgsql security definer set search_path = public as $$
begin
  perform ng_need('admin');
  if p is not null and (jsonb_typeof(p) <> 'object' or jsonb_typeof(p->'parts') is distinct from 'array' or length(p::text) > 3000) then raise exception 'The report could not be saved'; end if;
  update ng_settings set report = p where id = 1;
  return txid_current();
end $$;
revoke execute on function ng_save_report(jsonb) from public, anon, authenticated;
grant execute on function ng_save_report(jsonb) to authenticated;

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

-- ================= File storage (private) =================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('ng-papers', 'ng-papers', false, 15728640, '{application/pdf,image/jpeg,image/png,image/webp}')
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists ng_papers_read on storage.objects;
drop policy if exists ng_papers_add on storage.objects;
drop policy if exists ng_papers_delete on storage.objects;
create policy ng_papers_read on storage.objects for select to authenticated using (bucket_id = 'ng-papers' and public.ng_can('view'));
-- Papers of the old app stay where they are; everyone who may use this app can open them
drop policy if exists ng_old_papers_read on storage.objects;
create policy ng_old_papers_read on storage.objects for select to authenticated using (bucket_id = 'photos' and public.ng_can('view') and exists (select 1 from public.ng_papers p where p.bucket = 'photos' and p.path = objects.name));
create policy ng_papers_add on storage.objects for insert to authenticated with check (bucket_id = 'ng-papers' and public.ng_can('entry'));
create policy ng_papers_delete on storage.objects for delete to authenticated using (bucket_id = 'ng-papers' and public.ng_can('entry')
  and (public.ng_can('old') or not exists (select 1 from public.ng_papers p where p.path = objects.name))); -- a supervisor removes a file only after its paper
