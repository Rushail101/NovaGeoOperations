-- Nova Geo plant app: supervisors and the Logins page. For a database where setup.sql was already run.
-- Run once in the OPERATIONS project, in the Supabase SQL Editor. Safe to run again. No data is changed.
do $$ begin
  if to_regclass('public.bank_txns') is not null then raise exception 'This is the finance project. Switch to the operations project. Nothing was changed.'; end if;
  if to_regclass('public.ng_names') is null then raise exception 'The setup.sql with the finance connection has not been run here yet. Run the complete setup.sql instead. Nothing was changed.'; end if;
end $$;

alter table ng_users drop constraint if exists ng_users_role_check;
alter table ng_users add constraint ng_users_role_check check (role in ('admin','entry','supervisor','view','pending','blocked'));

create or replace function ng_can(p text) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from ng_users where id = auth.uid() and (role = 'admin' or (p = 'entry' and role in ('entry','supervisor')) or (p = 'view' and role in ('entry','supervisor','view'))
    or (p = 'pay' and role in ('entry','view')) or (p = 'old' and role = 'entry')))
$$;
create or replace function ng_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare a jsonb := to_jsonb(old); b jsonb; free text[] := '{}'; k text;
begin
  if not exists (select 1 from ng_users where id = auth.uid() and role = 'supervisor') or coalesce(current_setting('ng.undo', true), '') = 'on'
     or (old.created_at at time zone 'Asia/Kolkata')::date = ng_today() then return case when tg_op = 'DELETE' then old else new end; end if;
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

do $$ declare t text; begin
  foreach t in array array['ng_orders','ng_trucks','ng_papers','ng_shifts','ng_bags','ng_moves','ng_jobs','ng_breaking','ng_stops','ng_parts','ng_part_moves'] loop
    execute format('drop trigger if exists ng_guarded on %I', t);
    execute format('create trigger ng_guarded before update or delete on %I for each row execute function ng_guard()', t);
  end loop;
end $$;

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
create or replace function ng_crews() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin perform ng_need('view'); return (select coalesce(jsonb_agg(jsonb_build_object('who', who, 'work', work, 'from', from_date, 'to', to_date) order by who), '[]') from ng_pay); end $$;

drop policy if exists ng_read on ng_pay;
create policy ng_read on ng_pay for select to authenticated using ((select ng_can('pay')));

do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'ng\_%' loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    if f::text !~ '^ng_(need|log_row|guard|run|mill_hours|part_left)\(' then execute format('grant execute on function %s to authenticated', f); end if;
  end loop;
end $$;
grant execute on function ng_link_sync(text, jsonb) to anon, authenticated;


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

notify pgrst, 'reload schema';
