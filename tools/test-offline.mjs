// Saving without internet: what the app shows before sending has to be what the database has after sending, and nothing is saved twice.
import assert from 'node:assert/strict'
import { makeDb } from './db.mjs'
import { build, describe, swapIds, realIds, tempIds, tempBag, CAN_WAIT } from '../src/offline.js'
const db = await makeDb(), q = async (s, a) => (await db.query(s, a)).rows, id = () => crypto.randomUUID()
const as = async (u) => { await db.exec(`reset role; select set_config('app.uid','${u}',false); set role authenticated`) }, raw = async (f) => { await db.exec(`reset role; select set_config('app.uid','${boss}',false)`); try { return await f() } finally { await as(me) } }
let me; const mk = async (role) => { const u = (await q("insert into auth.users (email, pw, raw_user_meta_data) values ($1,'x','{}') returning id", [role + '@x.in']))[0].id; await q('insert into ng_users (id, email, name, role) values ($1,$2,$3,$4) on conflict (id) do update set role = excluded.role', [u, role + '@x.in', role, role]); return u }
const boss = await mk('admin'), ram = await mk('supervisor'), eye = await mk('view'); me = boss; await as(boss)
const day = (n = 0) => new Date(Date.now() + 5.5 * 36e5 - n * 864e5).toISOString().slice(0, 10), T = day(), iso = (h) => new Date(Date.now() - h * 36e5).toISOString()
const sync = async (x) => (await q('select ng_sync($1,$2,$3,$4) t', [x.id, x.fn, JSON.stringify(x.args), x.at]))[0].t

// The same reading of the tables as load() in api.js, for the columns an entry can touch
const n = (v) => (v == null ? '' : Number(v)), s = (v) => v ?? '', rows = async (t, o) => (await q(`select to_jsonb(t) j from ${t} t order by ${o}`)).map((r) => r.j)
const read = async () => {
  const pm = await rows('ng_part_moves', 'on_date, created_at, id'), tr = (await rows('ng_trucks', 'on_date, created_at, id')).map((x) => ({ id: x.id, dir: x.dir, date: x.on_date, veh: x.vehicle, sup: s(x.supplier), order: x.order_id, gross: +x.gross, tare: +x.tare, net: x.gross - x.tare, inv: s(x.inv_no), eway: s(x.eway_no), pass: s(x.pass_no), bill: n(x.bill_kg), old: x.imported, papers: [] }))
  return { orders: (await rows('ng_orders', 'created_at, id')).map((x) => ({ id: x.id, no: x.no, cust: x.customer, mesh: x.mesh, kg: +x.kg, white: n(x.min_white), fe: n(x.max_fe), due: s(x.due), closed: x.closed })), in: tr.filter((x) => x.dir === 'in'), out: tr.filter((x) => x.dir === 'out'), papers: [],
    shifts: (await rows('ng_shifts', 'on_date, shift, mill')).map((x) => ({ id: x.id, date: x.on_date, shift: x.shift, m: x.mill, op: s(x.operator), hours: +x.hours, feed: +x.feed_kg, down: +x.down_h, why: s(x.why), kwh: n(x.kwh) })),
    dust: (await rows('ng_bags', 'on_date, no, mill')).filter((x) => x.dc).map((x) => ({ id: x.id, dc: true, second: x.second_hand, m: x.mill, n: x.no, old: '', date: x.on_date, shift: x.shift, kg: +x.kg, mesh: x.mesh, st: x.status, grade: '', white: '', fe: '', truck: x.truck_id })),
    used: (await rows('ng_used', 'on_date, created_at, id')).map((x) => ({ id: x.id, date: x.on_date, kind: x.kind, qty: x.qty, party: s(x.party), note: s(x.note) })),
    bags: (await rows('ng_bags', 'on_date, no, mill')).filter((x) => !x.dc).map((x) => ({ id: x.id, m: x.mill, n: x.no, old: s(x.old_no), date: x.on_date, shift: x.shift, kg: +x.kg, mesh: x.mesh, st: x.status, grade: s(x.grade), l: n(x.lab_l), a: n(x.lab_a), b: n(x.lab_b), white: n(x.white), fe: n(x.fe), truck: x.truck_id })),
    moves: (await rows('ng_moves', 'on_date, created_at, id')).map((x) => ({ id: x.id, date: x.on_date, kind: x.kind, qty: x.qty, note: s(x.note) })), stops: (await rows('ng_stops', 'start_at')).map((x) => ({ id: x.id, m: x.mill, from: x.start_at, to: x.end_at, why: x.reason, note: s(x.note) })),
    parts: (await rows('ng_parts', 'name, id')).map((x) => { const mv = pm.filter((y) => y.part_id === x.id).map((y) => ({ id: y.id, date: y.on_date, kind: y.kind, qty: +y.qty, m: y.mill, note: s(y.note) })); return { id: x.id, name: x.name, unit: x.unit, place: s(x.place), low: +x.low, mv, left: Math.round(mv.reduce((a, y) => a + (y.kind === 'used' ? -y.qty : y.qty), 0) * 100) / 100 } }),
    brk: (await rows('ng_breaking', 'on_date, shift')).map((x) => ({ date: x.on_date, shift: x.shift, who: x.who, kg: +x.kg })) }
}
// Ids the database hands out, times and the order of equals do not matter
const flat = (S) => { const name = new Map(S.bags.map((b) => [b.id, tempBag(b.m, b.n, b.date)])), key = (x) => JSON.stringify(x); return Object.fromEntries(Object.entries(S).map(([k, l]) => [k, l.map((x) => { const { at, ...y } = x; if (k === 'shifts') delete y.id; if (k === 'bags') y.id = name.get(x.id); if (k === 'stops') { y.from = Date.parse(y.from); y.to = y.to && Date.parse(y.to) } if (k === 'parts') y.mv = y.mv.map(({ at, ...z }) => z); return y }).sort((a, b) => key(a).localeCompare(key(b)))])) }

// ---- a day without internet, sent afterwards
const o1 = id(), o2 = id(), tin = id(), tout = id(), stop = id(), part = id(), part2 = id(), sh = (m, first, w, x = {}) => ({ mill: m, operator: 'Ramesh', hours: 10, feed: 9000, down: 0, why: '', kwh: null, mesh: '200 mesh', first: w.length ? first : null, weights: w, ...x })
await sync({ id: id(), fn: 'ng_save_order', args: { p: { id: o1, customer: 'Acme ', mesh: '200 mesh', kg: 50000, white: 94, fe: null, due: null, closed: false } }, at: iso(1) })
await sync({ id: id(), fn: 'ng_add_move', args: { p_id: id(), p_date: day(3), p_kind: 'in', p_qty: 200, p_note: '' }, at: iso(1) })
await sync({ id: id(), fn: 'ng_save_shift', args: { p_date: day(1), p_shift: 0, p_rows: [sh(1, 1, [1000, 990]), sh(2, 1, [980]), { breaking: { who: 'Crew A', kg: 9000 } }] }, at: iso(1) })
const base = await read(), b2 = base.bags.find((b) => b.m === 2).id, W = (fn, args) => ({ id: id(), seq: 1, fn, args, at: iso(0.5) })
const dc1 = id(), dc2 = id()
const day1 = [
  W('ng_add_used', { p_id: id(), p_date: T, p_kind: 'in', p_qty: 100, p_party: ' Shree Minerals', p_note: '' }), W('ng_add_used', { p_id: id(), p_date: T, p_kind: 'return', p_qty: 8, p_party: 'Shree Minerals', p_note: 'torn' }),
  W('ng_pack_many', { p_mill: 2, p_first: 41, p_date: T, p_shift: 0, p_mesh: '200 mesh', p_grade: 'M', p_dc: false, p_second: false, p_at: iso(0.45), p_bags: [{ id: id(), kg: 1001 }, { id: id(), kg: 1002.5 }] }), W('ng_pack_many', { p_mill: 2, p_first: 7, p_date: T, p_shift: -1, p_mesh: 'DC', p_grade: '', p_dc: true, p_second: true, p_at: iso(0.45), p_bags: [{ id: id(), kg: 700 }, { id: id(), kg: 705 }] }),
  W('ng_pack_dust', { p_id: dc1, p_mill: 1, p_no: 3, p_date: T, p_kg: 800, p_second: true, p_at: iso(0.4) }), W('ng_pack_dust', { p_id: dc2, p_mill: 1, p_no: 4, p_date: T, p_kg: 810.5, p_second: false, p_at: iso(0.3) }),
  W('ng_save_shift', { p_date: T, p_shift: 0, p_rows: [sh(1, 3, [1010, 1005.5]), sh(2, 2, [970], { kwh: 410, down: 2, why: 'Power cut' }), { breaking: { who: ' Crew B', kg: 12000 } }] }),
  W('ng_pack_bag', { p_id: id(), p_mill: 2, p_no: 3, p_date: T, p_shift: 0, p_kg: 1001.5, p_mesh: '200 mesh', p_grade: 'M', p_at: iso(0.4) }), W('ng_pack_bag', { p_id: id(), p_mill: 1, p_no: 20, p_date: day(4), p_shift: 1, p_kg: 999, p_mesh: '200 mesh', p_at: iso(0.3) }),
  W('ng_save_shift', { p_date: day(4), p_shift: -1, p_rows: [sh(1, 21, [980])] }), W('ng_pack_bag', { p_id: id(), p_mill: 1, p_no: 22, p_date: day(4), p_shift: 0, p_kg: 990, p_mesh: '200 mesh', p_at: iso(0.2) }),
  W('ng_save_shift', { p_date: day(1), p_shift: 0, p_rows: [sh(1, null, [], { hours: 11 }), { breaking: { who: '', kg: null } }] }),
  W('ng_save_order', { p: { id: o2, customer: 'Bharat', mesh: '200 mesh', kg: 1000, white: null, fe: 0.05, due: T, closed: false } }),
  W('ng_save_order', { p: { id: o1, customer: 'Acme', mesh: '200 mesh', kg: 60000, white: 94, fe: null, due: null, closed: false } }),
  W('ng_save_lab', { p_rows: [{ id: tempBag(1, 3, T), l: 98.37, a: -0.16, b: 0.76, white: 95.5, hold: false }, { id: tempBag(1, 4, T), white: 90, fe: null, hold: true }] }),
  W('ng_add_truck', { p: { id: tout, dir: 'out', order_id: o1, bags: [tempBag(1, 3, T), b2, dc1], date: T, vehicle: ' hr 38 t 1', gross: 14000, tare: 12000, inv: 'NG/1', eway: '', pass: null } }),
  W('ng_add_truck', { p: { id: tin, dir: 'in', supplier: 'SSR ', bill: 27000, date: T, vehicle: 'rj14', gross: 40000, tare: 13500, inv: '', eway: '', pass: '' } }),
  W('ng_add_move', { p_id: id(), p_date: T, p_kind: 'damaged', p_qty: 3, p_note: ' torn' }), W('ng_save_stop', { p_id: stop, p_mill: 1, p_from: iso(5), p_to: null, p_reason: 'Breakdown', p_note: '' }), W('ng_save_stop', { p_id: stop, p_mill: 1, p_from: iso(5), p_to: iso(1), p_reason: 'Breakdown', p_note: 'belt' }),
  W('ng_add_part', { p_id: part, p_name: 'V belt', p_unit: 'nos', p_place: 'Rack 2', p_low: 2, p_move: id(), p_date: T, p_qty: 6, p_note: '' }), W('ng_add_part', { p_id: part2, p_name: 'Bolt', p_unit: '', p_place: 'Rack 1', p_low: 0, p_move: id(), p_date: null, p_qty: 0, p_note: '' }), W('ng_move_part', { p_id: id(), p_part: part, p_date: T, p_kind: 'used', p_qty: 1.5, p_mill: 2, p_note: '' }),
]
assert.deepEqual([...new Set(day1.map((x) => x.fn))].sort(), [...CAN_WAIT].filter((f) => f !== 'ng_add_paper').sort(), 'every kind is tried')
const before = JSON.stringify(base), shown = build(base, day1); assert.equal(JSON.stringify(base), before, 'the copy of the database is not touched')
for (const x of day1) { assert.ok(!/undefined|NaN/.test(describe(x))); let a = x.args; const t = tempIds(a); if (t.length) { const real = realIds(await read(), t); assert.equal(Object.keys(real).length, t.length); a = swapIds(a, real) } x.sent = a; await sync({ ...x, args: a }) }
const after = await read(); assert.deepEqual(flat(shown), flat(after))
assert.deepEqual(flat(build(after, [])), flat(after))
// ---- every entry once more, as when the answers were lost
for (const x of day1) await sync({ ...x, args: x.sent })
assert.deepEqual(flat(await read()), flat(after)); assert.equal(+(await raw(() => q('select count(*) c from ng_done')))[0].c, day1.length + 3)
// ---- a refused entry leaves nothing behind and can be sent again
const bad = W('ng_save_shift', { p_date: T, p_shift: 1, p_rows: [sh(1, 5, [900]), sh(2, 2, [900])] }); await assert.rejects(sync(bad), /already exists/); assert.equal((await read()).bags.length, after.bags.length)
bad.args.p_rows[1].first = 4; await sync(bad); assert.equal((await read()).bags.length, after.bags.length + 2)
await assert.rejects(sync(W('ng_delete_truck', { p_id: tin })), /without internet/); await assert.rejects(q('select * from ng_done'), /permission/)
// ---- bags while packing
const pk = (x) => W('ng_pack_bag', { p_id: id(), p_mill: 1, p_no: 50, p_date: T, p_shift: 0, p_kg: 1000, p_mesh: '200 mesh', p_at: iso(0.1), ...x })
await assert.rejects(sync(pk({ p_no: 3 })), /already exists/); await assert.rejects(sync(pk({ p_kg: 0 })), /check/); await assert.rejects(sync(pk({ p_date: day(-1) })), /future/); await assert.rejects(sync(pk({ p_shift: -1 })), /by shift/)
assert.deepEqual((await read()).bags.filter((b) => b.date === day(4)).map((b) => [b.n, b.shift]), [[20, -1], [21, -1], [22, -1]])
await sync(pk({ p_date: day(5), p_shift: -1, p_no: 60 })); await assert.rejects(sync(W('ng_save_shift', { p_date: day(5), p_shift: 0, p_rows: [sh(1, null, [])] })), /whole day/)
await sync(pk({ p_date: day(6), p_shift: 0, p_no: 61 })); await raw(() => q("update ng_bags set created_at = now() - interval '72 hours' where no = 61")); me = ram; await as(ram)
await sync(W('ng_save_shift', { p_date: day(6), p_shift: -1, p_rows: [sh(1, null, [])] })); assert.equal((await read()).bags.find((b) => b.n === 61).shift, -1); me = boss; await as(boss)
// ---- who may
me = eye; await as(eye); await assert.rejects(sync(W('ng_add_move', { p_id: id(), p_date: T, p_kind: 'in', p_qty: 1, p_note: '' })), /not allowed/); assert.equal((await q('select ng_offline() x'))[0].x, false)
// ---- a supervisor's correction made yesterday evening arrives today; one from today for yesterday's entry is still refused
await raw(() => q("update ng_shifts set created_at = now() - interval '24 hours' where on_date = $1", [day(1)])); me = ram; await as(ram)
const fix = (h, at) => ({ id: id(), fn: 'ng_save_shift', args: { p_date: day(1), p_shift: 0, p_rows: [sh(1, null, [], { hours: h })] }, at })
await assert.rejects(sync(fix(5, iso(0.01))), /earlier day/); await assert.rejects(sync(fix(5, iso(-24))), /earlier day/); await sync(fix(6, iso(24))); assert.equal((await read()).shifts.find((x) => x.date === day(1) && x.m === 1).hours, 6)
await assert.rejects(q('select ng_save_shift($1,0,$2)', [day(1), JSON.stringify([sh(1, null, [], { hours: 7 })])]), /earlier day/)
await raw(() => q("update ng_shifts set created_at = now() - interval '72 hours' where on_date = $1", [day(1)])); await assert.rejects(sync(fix(8, iso(72))), /earlier day/)
console.log('offline: all tests passed'); process.exit(0)
