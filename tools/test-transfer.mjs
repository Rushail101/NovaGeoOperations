// Fills the real old app's database, runs the transfer twice and compares old with new
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { makeDb } from './db.mjs'
const read = (f) => readFile(new URL(f, import.meta.url), 'utf8')
const OLD = ['schema', 'migration_v2', 'migration_v3', 'migration_v4', 'migration_v5a_lab_role', 'migration_v5', 'migration_v6', 'migration_v7', 'migration_v8', 'migration_v9']
export async function oldApp(db, upTo = 10) {
  for (const f of OLD.slice(0, upTo)) await db.exec(await read(`./old/${f}.sql`))
  const q = async (t, p) => (await db.query(t, p)).rows, one = async (t, p) => (await q(t, p))[0].id
  const boss = await one("insert into auth.users (email, pw) values ('rushail@ops.local', '123456') returning id")
  const op = await one("insert into auth.users (email, pw) values ('gate@ops.local', '222222') returning id")
  const gone = await one("insert into auth.users (email, pw) values ('left@ops.local', '333333') returning id")
  await db.query("update profiles set role = 'weighbridge', full_name = 'Gate' where id = $1", [op]); await db.query("update profiles set role = 'operator', active = false where id = $1", [gone])
  await db.exec(`select set_config('app.uid', '${boss}', false)`)
  const [m1, m2] = (await q('select id from mills order by name')).map((x) => x.id)
  const g = await one("insert into grades (name, spec_min_whiteness) values ('A grade', 93) returning id"), ms = await one("insert into grade_meshes (grade_id, mesh) values ($1, '200') returning id", [g])
  const c = await one("insert into customers (name) values ('Acme') returning id"), s = await one("insert into suppliers (name) values ('Quartz Co') returning id")
  const o = await one("insert into orders (order_no, customer_id, grade_id, mesh_id, qty_kg, spec_max_fe2o3) values ('PO-7', $1, $2, $3, 10000, 0.03) returning id", [c, g, ms])
  await db.query("insert into weighments (type, weighed_at, vehicle_no, gross_kg, tare_kg, supplier_id, supplier_invoice_no, permit_no, doc_paths, photo_paths) values ('inbound', '2026-10-01T10:00+05:30', 'ts 1', 35000, 10000, $1, 'Q-1', 'P-1', '{weighment-docs/a.pdf,weighment-docs/b.jpg}', '{weighments/slip.jpg}'), ('inbound', '2026-10-02T10:00+05:30', 'ts 2', null, null, $1, null, null, null, null)", [s])
  await db.query("insert into weighments (type, weighed_at, gross_kg, tare_kg, mill_id) values ('mill_feed', '2026-10-03T09:00+05:30', 6000, 0, $1), ('mill_feed', '2026-10-05T09:00+05:30', 1000, 0, $2)", [m1, m2])
  await db.query("insert into weighments (type, weighed_at, vehicle_no, gross_kg, tare_kg, order_id) values ('dispatch', '2026-10-06T10:00+05:30', 'ts 9', 12000, 9000, $1), ('dispatch', '2026-10-06T10:00+05:30', 'ts 8', 12000, 10000, null)", [o])
  await db.query("insert into mill_runs (mill_id, started_at, ended_at, feed_kg, output_kg, operator, kwh_start, kwh_end, shift) values ($1, '2026-10-03T08:00+05:30', '2026-10-03T12:00+05:30', 3000, 2900, 'Ramesh', 0, 200, null), ($1, '2026-10-03T13:00+05:30', '2026-10-03T17:00+05:30', 2900, 2800, 'Suresh', 200, 400, null), ($1, '2026-10-04T01:00+05:30', '2026-10-04T05:00+05:30', 1000, 950, 'Ramesh', null, null, null), ($2, '2026-10-04T20:00+05:30', '2026-10-05T04:00+05:30', null, null, 'Ramesh', null, null, 'B')", [m1, m2])
  await db.query("insert into downtime (mill_id, started_at, ended_at, reason) values ($1, '2026-10-03T12:00+05:30', '2026-10-03T13:00+05:30', 'power_cut')", [m1])
  const b = await one('insert into batches (mill_id, grade_id, mesh_id, produced_on, whiteness_pct) values ($1, $2, $3, $4, 95.5) returning id', [m1, g, ms, '2026-10-03'])
  const nos = (await q("select bag_no from create_bags_weights($1, 'jumbo', '{1000,1001,1002}')", [b])).map((x) => x.bag_no)
  await q('select dispatch_bags(p_order => $1, p_vehicle => $2, p_gross => 11000, p_tare => 10000, p_bag_nos => $3)', [o, 'TS 5', [nos[0]]])
  await db.query("update bags set status = 'rejected' where bag_no = $1", [nos[2]])
  if (upTo > 9) {
    await q("insert into jumbo_moves (kind, qty, moved_at) values ('in', 50, now() - interval '1 hour'), ('damaged', 2, now())")
    await q("select * from create_jumbos($1, $2, $3, (now() at time zone 'Asia/Kolkata')::date, 10, '{990}', array[gen_random_uuid()], '{abcdefabcdef}')", [m1, g, ms])
  }
  const mill = await one("insert into assets (name, kind, mill_id) values ('Mill 1 bearing', 'bearing', $1) returning id", [m1]), fan = await one("insert into assets (name, kind) values ('Bag filter fan', 'fan') returning id")
  await db.query("insert into maintenance_schedules (asset_id, task, every_hours, every_days, last_done_at, last_done_hours) values ($1, 'Grease', 100, 30, now() - interval '5 days', 4), ($2, 'Clean', null, 7, null, null)", [mill, fan])
  const belt = await one("insert into spare_items (name, category, location, reorder_level) values ('Belt', 'other', 'Rack 1', 2) returning id")
  await db.query("insert into spare_moves (item_id, moved_at, kind, qty, mill_id, supplier) values ($1, '2026-10-01T23:00+05:30', 'in', 5, null, 'Shop'), ($1, '2026-10-02T10:00+05:30', 'out', 2, $2, null), ($1, '2026-10-03T10:00+05:30', 'adjust', -1, null, null)", [belt, m2])
  return nos
}
async function check(upTo) {
  let nos; const db = await makeDb(async (d) => { nos = await oldApp(d, upTo) })
  const q = async (t, p) => (await db.query(t, p)).rows, n = async (t) => Number((await q(`select count(*) n from ${t}`))[0].n)
  const before = JSON.stringify([await q('select * from bags order by id'), await q('select * from weighments order by id'), await q('select * from profiles order by id')])
  const t = await read('../transfer.sql'); const res = (await db.exec(t)).at(-1).rows; const all = async () => JSON.stringify(await Promise.all(['ng_users', 'ng_orders', 'ng_trucks', 'ng_papers', 'ng_shifts', 'ng_bags', 'ng_moves', 'ng_jobs', 'ng_settings'].map((x) => q(`select * from ${x} order by 1`))))
  const first = await all(); await db.exec(t); assert.equal(await all(), first) // a second run changes nothing
  assert.equal(JSON.stringify([await q('select * from bags order by id'), await q('select * from weighments order by id'), await q('select * from profiles order by id')]), before) // the old app is untouched
  if (upTo === 10) console.table(res)
  assert.deepEqual((await q('select name, role from ng_users order by email')).map((x) => x.role), ['entry', 'blocked', 'admin'])
  assert.equal(await n("ng_trucks where dir = 'in'"), 1); assert.equal(await n("ng_trucks where dir = 'out'"), 3); assert.equal(await n('ng_papers'), 3)
  const [o] = await q("select *, kg::int k from ng_orders where no = 'PO-7'"); assert.equal(o.mesh, '200 mesh'); assert.equal(Number(o.min_white), 93); assert.equal(Number(o.max_fe), 0.03)
  const sh = await q('select on_date::text d, shift, mill, operator, hours::float h, feed_kg::float f, down_h::float w, why, kwh::float k from ng_shifts order by 1, 2, 3')
  assert.deepEqual(sh, [{ d: '2026-10-03', shift: 0, mill: 1, operator: 'Ramesh, Suresh', h: 8, f: 5900, w: 1, why: 'Power cut', k: 400 }, { d: '2026-10-03', shift: 1, mill: 1, operator: 'Ramesh', h: 4, f: 1000, w: 0, why: null, k: null },
    { d: '2026-10-04', shift: 1, mill: 2, operator: 'Ramesh', h: 8, f: 0, w: 0, why: null, k: null }, { d: '2026-10-05', shift: 0, mill: 2, operator: null, h: 0, f: 1000, w: 0, why: null, k: null }])
  const bags = await q('select coalesce(old_no, ng_bag_name(mill, no, on_date)) nm, status, white::float w, truck_id from ng_bags order by old_no nulls last'); assert.deepEqual(bags.slice(0, 3).map((x) => [x.nm, x.status, x.w]), nos.map((x, i) => [x, ['sent', 'stock', 'hold'][i], 95.5])); assert.ok(bags[0].truck_id)
  if (upTo === 10) { assert.match(bags[3].nm, /NG\(1\) 10$/); assert.equal(await n('ng_moves'), 2) }
  const [raw] = await q("select (select open_quartz from ng_settings) + (select sum(gross - tare) from ng_trucks where dir = 'in') - (select sum(feed_kg) from ng_shifts) x"); assert.equal(Number(raw.x), 25000 - 7000)
  assert.equal(await n("ng_jobs where name like '%Grease' or name like '%Clean'"), 3); assert.equal(await n("ng_jobs where last_hours is null"), 0)
  assert.deepEqual(await q('select p.name, p.place, m.on_date::text d, m.kind, m.qty::float q, m.mill, m.note from ng_part_moves m join ng_parts p on p.id = m.part_id order by 3'), [{ name: 'Belt', place: 'Rack 1', d: '2026-10-01', kind: 'in', q: 5, mill: null, note: 'Shop' }, { name: 'Belt', place: 'Rack 1', d: '2026-10-02', kind: 'used', q: 2, mill: 2, note: null }, { name: 'Belt', place: 'Rack 1', d: '2026-10-03', kind: 'fix', q: -1, mill: null, note: null }])
  assert.equal(await n('ng_log'), 0)
  // new numbering is not disturbed by the old numbers
  await db.exec(`select set_config('app.uid', (select id::text from ng_users where role = 'admin'), false)`)
  await q("select ng_save_shift(ng_today(), 0, $1)", [JSON.stringify([{ mill: 1, hours: 5, feed: 1000, mesh: '200 mesh', first: upTo === 10 ? 11 : 1, weights: [1000] }])])
  assert.equal(await n('ng_log'), 2) // the change log is back on
}
if (process.argv[1].endsWith('test-transfer.mjs')) {
  await check(10); await check(9)
  const empty = await makeDb(); const r = (await empty.exec(await read('../transfer.sql'))).at(-1).rows; assert.match(r[0].note, /nothing to copy/)
  await assert.rejects(makeDb((d) => d.exec('create table bank_txns (id int)')), /finance project/)
  console.log('transfer: all tests passed')
}
