// Runs every migration on an in-memory Postgres, then checks jumbo numbering per mill and empty jumbo stock.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { readBagNo, jumboNo } from '../src/fmt.js'

const db = new PGlite({ extensions: { pgcrypto } })
await db.exec(`
  create role anon; create role authenticated; create role service_role;
  create schema auth; create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb, created_at timestamptz default now());
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('app.uid', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated; grant execute on function auth.uid() to anon, authenticated;
  create schema storage; create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid, bucket_id text, name text, owner uuid);
  alter default privileges in schema public grant all on tables to anon, authenticated;
  alter default privileges in schema public grant all on sequences to anon, authenticated;`)
const sql = (f) => readFile(new URL('../' + f, import.meta.url), 'utf8')
const q = async (t, p) => (await db.query(t, p)).rows
for (const f of ['schema', 'migration_v2', 'migration_v3', 'migration_v4', 'migration_v5a_lab_role', 'migration_v5', 'migration_v6', 'migration_v7', 'migration_v8']) await db.exec(await sql(f + '.sql'))

const [A, V] = ['00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000b']
await db.query("insert into auth.users (id, email) values ($1, 'boss@x')", [A])
await db.query("insert into auth.users (id, email) values ($1, 'view@x')", [V])
await db.query("update profiles set role = 'viewer' where id = $1", [V])
const as = (id) => db.exec(`reset role; set app.uid = '${id}'; set role authenticated`)
const owner = () => db.exec('reset role')
const [g] = await q("insert into grades (name) values ('A grade') returning id")
const mills = await q('select id, name from mills order by name')

// a lot and a jumbo from before this update
await as(A)
const [oldLot] = await q('insert into batches (mill_id, grade_id) values ($1, $2) returning *', [mills[0].id, g.id])
const [oldBag] = await q("select * from create_bags_weights($1, 'jumbo', '{1000}')", [oldLot.id])
assert.match(oldBag.bag_no, /^NG-/)
await owner()
await db.exec(await sql('migration_v9.sql'))
await db.exec(await sql('migration_v9.sql')) // safe to re-run

assert.deepEqual((await q('select mill_no from mills order by name')).map((x) => x.mill_no), [1, 2])
await as(A)
const ist = async (back = 0) => (await q("select to_char((now() at time zone 'Asia/Kolkata')::date - $1::int, 'YYYY-MM-DD') d", [back]))[0].d
const today = await ist(), yest = await ist(1)
let seq = 0
const id = () => `10000000-0000-0000-0000-${String(++seq).padStart(12, '0')}`
const add = async (mill, date, first, w, ids = w.map(id)) =>
  (await q('select bag_no from create_jumbos($1, $2, null, $3, $4, $5, $6, $7)', [mill.id, g.id, date, first, w, ids, ids.map((x) => x.slice(-12))])).map((x) => x.bag_no)
const next = async (mill, date = today) => (await q('select next_jumbo_no($1, $2) n', [mill.id, date]))[0].n
const [m1, m2] = mills

await q("insert into jumbo_moves (kind, qty) values ('in', 20)")
assert.equal(await next(m1), null) // first number is typed once
const ids = [id(), id()]
assert.deepEqual(await add(m1, today, 10, [1000, 998], ids), [jumboNo(today, 1, 10), jumboNo(today, 1, 11)])
assert.match(jumboNo('2026-12-26', 1, 10), /^26\/12\/26 NG\(1\) 10$/)
assert.equal((await add(m1, today, 10, [1000, 998], ids)).length, 2) // sent twice: still two bags
assert.equal(await next(m1), 12)
assert.equal(await next(m2), null)
assert.deepEqual(await add(m2, today, 10, [1005]), [jumboNo(today, 2, 10)]) // the mills count separately
// a clash is an ordinary error, never "already there", so an offline entry is not silently dropped
await assert.rejects(add(m1, today, 11, [990]), (e) => e.code !== '23505' && /Already used/.test(e.message))
await assert.rejects(add(m1, yest, 11, [990]), /Already used/)
await assert.rejects(add(m1, await ist(-1), 12, [990]), /future/)
assert.deepEqual(await add(m1, yest, 9, [995]), [jumboNo(yest, 1, 9)]) // an older bag entered late
assert.equal(await next(m1), 12)

// lot number = bag number, and its mill and date are fixed; lab values are not
const [lot] = await q('select * from batches where batch_no = $1', [jumboNo(today, 1, 10)])
assert.equal(lot.mill_id, m1.id)
await assert.rejects(q('update batches set mill_id = $1 where id = $2', [m2.id, lot.id]), /cannot be changed/)
await q('update batches set whiteness_pct = 95 where id = $1', [lot.id])
await assert.rejects(q('update mills set mill_no = 5 where id = $1', [m1.id]), /cannot be changed/)
const [cert] = await q('select public_bag_certificate($1, $2) c', [lot.batch_no, lot.cert_token])
assert.equal(cert.c.bag_no, lot.batch_no)

// restart options
const restart = (v) => q("update plant_settings set value = $1 where key = 'bag_number_restart'", [v])
await restart('daily')
assert.equal(await next(m1, yest), 10); assert.equal(await next(m1), 12); assert.equal(await next(m2, yest), 1)
await restart('yearly')
await owner()
const runs = await q("select bag_run_start('2027-03-31')::text a, bag_run_start('2027-04-01')::text b")
assert.deepEqual(runs[0], { a: '2026-04-01', b: '2027-04-01' })
await as(A); await restart('never')

// 20 received, 3 filled since (yesterday's and the pre-update bag are not counted), 1 damaged
await q("insert into jumbo_moves (kind, qty) values ('damaged', 1)")
const [e] = await q('select * from jumbo_empty_stock')
assert.equal(Number(e.filled), 3); assert.equal(Number(e.on_hand), 16)
const stock = async () => (await q('select jumbo_in_stock n from mill_stock order by name')).map((x) => Number(x.n))
assert.deepEqual(await stock(), [4, 1])

const [cust] = await q("insert into customers (name) values ('Acme') returning id")
const [o] = await q('insert into orders (order_no, customer_id, grade_id, qty_kg) values ($1, $2, $3, 5000) returning id', ['T-1', cust.id, g.id])
await q('select dispatch_bags(p_order => $1, p_vehicle => $2, p_gross => 11000, p_tare => 10000, p_bag_nos => $3)', [o.id, 'TS09', [lot.batch_no]])
assert.deepEqual(await stock(), [3, 1])

// phones still on the old version keep working
await q('insert into batches (mill_id, grade_id) values ($1, $2)', [m1.id, g.id])
await assert.rejects(q("select next_counter('x')"), /permission denied/)

await as(V)
await assert.rejects(add(m1, today, 50, [1000]), /Not allowed/)
await assert.rejects(q("insert into jumbo_moves (kind, qty) values ('in', 5)"), /row-level security/)
assert.equal((await q('select * from jumbo_moves')).length, 2)
await db.exec("reset role; set app.uid = ''; set role anon")
assert.equal((await q('select * from jumbo_moves')).length, 0)
await assert.rejects(q('select next_jumbo_no($1, $2)', [m1.id, today]), /permission denied/)

for (const [typed, want] of [['26/12/26 NG(1) 10', '26/12/26 NG(1) 10'], ['26-12-2026 ng1 10', '26/12/26 NG(1) 10'], ['ng(1)10', 'NG(1) 10'], ['NG 2 7', 'NG(2) 7'], ['ng-261027-0001', 'NG-261027-0001'],
  ['https://x.com/#/c/26%2F12%2F26%20NG(1)%2010/abc123', '26/12/26 NG(1) 10']]) assert.equal(readBagNo(typed), want)
console.log('mills, bag numbers and empty jumbos: all tests passed')
