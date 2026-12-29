-- Lets the admin add logins from the Logins page again. Run once in the OPERATIONS Supabase, after 2026-12-29-logins.sql.
-- Nothing already entered is changed. Safe to run twice.
do $$ begin
  if to_regclass('public.ng_pins') is null then raise exception 'Run 2026-12-29-logins.sql first, in the operations Supabase'; end if;
end $$;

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

revoke execute on function ng_add_login(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function ng_add_login(uuid, text, text, text, text) to authenticated;
notify pgrst, 'reload schema';
