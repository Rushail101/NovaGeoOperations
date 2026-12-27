// An in-memory Postgres with the parts of Supabase that setup.sql relies on
import { PGlite } from '@electric-sql/pglite'
import { readFile } from 'node:fs/promises'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
export async function makeDb(before) {
  const db = new PGlite({ extensions: { pgcrypto } })
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create schema auth; create table auth.users (id uuid primary key default gen_random_uuid(), email text unique, pw text, raw_user_meta_data jsonb, created_at timestamptz default now());
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('app.uid', true), '')::uuid $$;
    grant usage on schema auth to anon, authenticated; grant execute on function auth.uid() to anon, authenticated;
    create schema storage; create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (id uuid default gen_random_uuid(), bucket_id text, name text); alter table storage.objects enable row level security;
    grant usage on schema storage to authenticated; grant all on storage.objects to authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant execute on functions to anon, authenticated;`)
  await before?.(db)
  const sql = await readFile(new URL('../setup.sql', import.meta.url), 'utf8')
  await db.exec(sql); await db.exec(sql)
  return db
}
