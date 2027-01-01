-- Lets the admin choose what the WhatsApp report says, under Plant setup.
-- Run once in the OPERATIONS Supabase. Nothing already entered is changed. Safe to run twice.
do $$ begin
  if to_regclass('public.ng_bags') is null then raise exception 'This is not the operations project. Choose the operations project at the top left. Nothing was changed.'; end if;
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

notify pgrst, 'reload schema';
select 'Ready: the WhatsApp report can be changed in Plant setup' as result;
