// Quartz fed worked out from the jumbos, yard counts, and the database rules for them
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { estimate, feeds, yard } from '../src/feed.js'
import { production, totals, report, period } from '../src/reports.js'
import { makeDb } from './db.mjs'
const sh = (date, m, feed, x = {}) => ({ date, shift: 0, m, feed, hours: 10, kwh: '', op: 'A', ...x }), bag = (date, m, kg, x = {}) => ({ date, shift: 0, m, kg, old: '', mesh: '200', st: 'stock', ...x }), tr = (date, net) => ({ date, net, sup: 'SSR', bill: '' })
const S0 = { loss: 2, bucket: 0, openQ: 0, openD: null, in: [], out: [], shifts: [], bags: [], yard: [], moves: [], brk: [], orders: [], shiftNames: ['Morning', 'Night'], stops: [], parts: [] }
assert.equal(estimate(S0, 30000), 30612); assert.equal(estimate({ loss: null }, 30000), 0); assert.equal(estimate({}, 5), 0); assert.equal(estimate({ loss: 0 }, 5), 5)
// entered feed wins, bags without an entry still count, old bags never do, a mill that made nothing fed nothing
const S = { ...S0, in: [tr('2026-12-01', 200000)], shifts: [sh('2026-12-02', 1, 50000), sh('2026-12-02', 2, 0), sh('2026-12-03', 2, 0)], bags: [bag('2026-12-02', 1, 49000), bag('2026-12-02', 2, 49000), bag('2026-12-04', 1, 9800), bag('2026-11-01', 1, 70000, { old: 'NG-1-0001' })] }
assert.deepEqual(feeds(S).map((x) => [x.date, x.m, x.kg, x.est]), [['2026-12-02', 1, 50000, false], ['2026-12-02', 2, 50000, true], ['2026-12-04', 1, 10000, true]])
assert.equal(yard(S).kg, 90000); assert.equal(yard({ ...S, loss: null }).kg, 150000) // before the update: as it was
// dust is quartz too: added where the feed is an estimate, already inside where the feed was entered
{ const dc = (date, m, kg) => ({ date, m, kg, dc: true }); assert.equal(yard({ ...S, dust: [dc('2026-12-02', 1, 980), dc('2026-12-02', 2, 980), dc('2026-12-20', 1, 980)] }).kg, 90000 - 1000 - 1000) }
// a count puts the stock right from that morning on; trucks and feed of the day itself come after it
const C = { ...S, yard: [{ id: 'b', date: '2026-12-04', kg: 95000, note: '' }] }, y = yard(C)
assert.equal(y.counts[0].expected, 100000); assert.equal(y.counts[0].diff, -5000); assert.equal(y.counts[0].since, null); assert.equal(y.kg, 85000)
// the real loss between two counts: 400 t received, heap 20 t to 30 t, so 390 t used for 380 t of powder
const L = { ...S0, in: [tr('2026-12-05', 400000)], bags: [bag('2026-12-10', 1, 380000)], yard: [{ id: 2, date: '2027-01-01', kg: 30000 }, { id: 1, date: '2026-12-01', kg: 20000 }] }, r = yard(L)
assert.equal(r.counts[1].used, 390000); assert.equal(r.counts[1].loss, 2.6); assert.ok(r.counts[1].sure); assert.equal(r.kg, 30000)
assert.ok(!yard({ ...L, bags: [bag('2026-12-10', 1, 50000)] }).counts[1].sure); assert.ok(yard({ ...L, in: [tr('2026-12-05', 300000)] }).counts[1].loss < 0)
// a dated opening stock is the first count, and earlier things stay out
const O = yard({ ...L, openQ: 20000, openD: '2026-12-01', in: [tr('2026-11-20', 99999), ...L.in] }); assert.equal(O.counts.length, 1); assert.equal(O.counts[0].loss, 2.6); assert.equal(O.kg, 30000)
// reports: the feed is complete, but yield never comes from an estimate
const t = totals(production(S, '2026-12-01', '2026-12-31')); assert.equal(t.fed, 110000); assert.equal(t.est, 60000); assert.equal(t.feed, 50000); assert.equal(t.yield, 98)
assert.equal(totals(production({ ...S, shifts: [] }, '2026-12-01', '2026-12-31')).yield, null)
const P = period('month', '2026-12-05'), R = (id, x = C) => report(id, x, P, '2026-12-31')
for (const id of ['all', 'made', 'stock']) { const z = R(id); for (const q of z.tables) for (const l of q.rows) assert.equal(l.length, q.cols.length, `${id}: ${q.title}`); for (const q of z.tables) if (q.total) assert.equal(q.total.length, q.cols.length, `${id} total: ${q.title}`) }
assert.equal(R('stock').tables[0].rows[0].at(-1), 85000)
// database
const sql = await readFile(new URL('../updates/2027-01-01-quartz-fed.sql', import.meta.url), 'utf8'), db = await makeDb(); await db.exec(sql); await db.exec(sql)
const q = async (s, a) => (await db.query(s, a)).rows, no = async (p, re) => assert.rejects(p, re), ids = []
for (const [i, role] of ['admin', 'supervisor', 'view'].entries()) { const [u] = await q(`insert into auth.users (email) values ($1) returning id`, [`u${i}@x.in`]); await q(`insert into ng_users (id, email, name, role) values ($1, $2, $3, $4) on conflict (id) do update set role = excluded.role`, [u.id, `u${i}@x.in`, role, role]); ids.push(u.id) }
const as = async (i) => db.exec(`reset role; select set_config('app.uid', '${ids[i]}', false); set role authenticated`)
await as(0); const id = '00000000-0000-4000-8000-00000000000a'
await q(`select ng_save_feed(2.6, 2450)`); assert.deepEqual((await q(`select loss_pct::float l, bucket_kg::float b from ng_settings`))[0], { l: 2.6, b: 2450 })
await no(q(`select ng_save_feed(40, null)`), /between 0 and 30/); await no(q(`select ng_save_yard('${id}', current_date + 5, 5, '')`), /future/)
const [{ tx }] = await q(`select ng_save_yard('${id}', ng_today(), 20000, ' by eye ') tx`); assert.equal((await q(`select note from ng_yard`))[0].note, 'by eye')
await q(`select ng_save_yard(gen_random_uuid(), ng_today(), 21000, '')`); assert.deepEqual((await q(`select kg::float from ng_yard`)).map((x) => x.kg), [21000]) // the same day again corrects it
await no(q(`select ng_undo(${tx})`), /changed again/)
await no(q(`insert into ng_yard (id, on_date, kg) values (gen_random_uuid(), '2026-01-01', 1)`), /permission denied/)
for (const i of [1, 2]) { await as(i); assert.equal((await q(`select * from ng_yard`)).length, 1); for (const f of [`ng_save_feed(3, null)`, `ng_save_yard(gen_random_uuid(), ng_today(), 1, '')`, `ng_delete_yard('${id}')`]) await no(q(`select ${f}`)) }
await as(0); const [d] = await q(`select ng_delete_yard('${id}') tx`); assert.equal((await q(`select * from ng_yard`)).length, 0); await q(`select ng_undo(${d.tx})`); assert.equal((await q(`select * from ng_yard`)).length, 1)
console.log('quartz fed: all tests passed')
