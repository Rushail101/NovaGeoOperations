-- Quartz fed worked out from the jumbos, loader buckets, and yard counts.
-- Run once in the OPERATIONS Supabase. Nothing already entered is changed. Safe to run twice.
do $$ begin
  if to_regclass('public.ng_bags') is null then raise exception 'This is not the operations project. Choose the operations project at the top left. Nothing was changed.'; end if;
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
notify pgrst, 'reload schema';
select 'Ready: quartz fed is now worked out from the jumbos' as result;
