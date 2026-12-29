import assert from 'node:assert/strict'
import { randomUUID as id } from 'node:crypto'
import { makeDb } from './db.mjs'
const db = await makeDb()
const q = async (t, p) => (await db.query(t, p)).rows
const users = {}
for (const n of ['boss', 'staff', 'partner', 'stranger', 'super']) users[n] = (await q('insert into auth.users (email) values ($1) returning id', [n + '@x.in']))[0].id
const as = (n) => db.exec(`reset role; set app.uid = '${users[n] || ''}'; set role ${n ? 'authenticated' : 'anon'}`)
const me = async () => (await q('select * from ng_me()'))[0]
const no = (p, re) => assert.rejects(p, (e) => re.test(e.message) || assert.fail(e.message))
const J = JSON.stringify
const call = async (f, ...a) => (await q(`select ${f}(${a.map((_, i) => '$' + (i + 1)).join(',')}) x`, a))[0].x

// logins
await as('boss'); assert.equal((await me()).role, 'admin')
for (const n of ['staff', 'partner', 'stranger']) { await as(n); assert.equal((await me()).role, 'pending') }
await no(call('ng_set_role', users.stranger, 'admin'), /not allowed/)
await as('boss'); await call('ng_set_role', users.staff, 'entry'); await call('ng_set_role', users.partner, 'view')
await no(call('ng_set_role', users.boss, 'view'), /your own/)

const D = (n = 0) => { const d = new Date(Date.now() + 5.5 * 36e5 - n * 864e5); return d.toISOString().slice(0, 10) }
const row = (mill, first, weights, x = {}) => ({ mill, operator: 'A', hours: 11, feed: 3100, down: 1, why: 'Power cut', kwh: 250, mesh: '200 mesh', first, weights, ...x })
await as('staff')
const tx = await call('ng_save_shift', D(), 0, J([row(1, 10, [1002, 998]), row(2, 7, [1005])]))
const count = async (t) => Number((await q(`select count(*) n from ${t}`))[0].n)
assert.equal(await count('ng_bags'), 3)
await no(call('ng_save_shift', D(), 1, J([row(1, 11, [990])])), /NG\(1\) 11 already exists/)
assert.equal(await count('ng_shifts'), 2) // the failed save left nothing behind
await no(call('ng_save_shift', D(-1), 0, J([row(1, 20, [990])])), /future/)
await call('ng_save_shift', D(), 0, J([row(1, 12, [1001], { hours: 10 })])) // same shift again: corrected, not doubled
assert.equal(await count('ng_shifts'), 2); assert.equal(await count('ng_bags'), 4)
await no(call('ng_undo', tx), /changed again/)
const tx2 = await call('ng_save_shift', D(), 1, J([row(1, 13, [1000], { down: 0 })]))
await call('ng_undo', tx2); assert.equal(await count('ng_shifts'), 2); assert.equal(await count('ng_bags'), 4)
await no(call('ng_undo', tx2), /Nothing/)

// whole-day entries, breaking and pay
await no(call('ng_save_shift', D(), -1, J([row(1, 13, [1000])])), /already entered by shift/)
const day = await call('ng_save_shift', D(2), -1, J([row(1, 50, [1000, 1000], { hours: 20 }), { breaking: { who: 'Breakers', kg: 6000 } }]))
await no(call('ng_save_shift', D(2), 0, J([row(1, 60, [])])), /as a whole day/); await no(call('ng_save_shift', D(2), 0, J([{ breaking: { who: 'X', kg: 1 } }])), /as a whole day/)
assert.equal(await count('ng_breaking'), 1); await call('ng_undo', day); assert.equal(await count('ng_breaking'), 0); assert.equal(await count('ng_bags'), 4)
await call('ng_save_shift', D(2), 0, J([{ breaking: { who: 'Breakers', kg: 5000 } }])); await call('ng_save_shift', D(2), 0, J([{ breaking: { who: '', kg: null } }])); assert.equal(await count('ng_breaking'), 0)
await call('ng_set_pay', id(), 'Crew A', 'operating', 'tonne', 300, D(40)); await call('ng_set_pay', id(), ' crew a ', 'operating', 'month', 15000, D(10)); await call('ng_set_pay', id(), 'Crew A', 'operating', 'month', 16000, D(10))
const pays = await q('select id, who, basis, rate::int, (to_date is null) open, (to_date - from_date) len from ng_pay order by from_date')
assert.deepEqual(pays.map(({ id: _, ...x }) => x), [{ who: 'Crew A', basis: 'tonne', rate: 300, open: false, len: 29 }, { who: 'Crew A', basis: 'month', rate: 16000, open: true, len: null }])
await no(call('ng_end_pay', pays[1].id, D(11)), /before this pay started/); await call('ng_end_pay', pays[1].id, D(1)); await no(call('ng_set_pay', id(), 'B', 'other', 'tonne', 5, D()), /check constraint/)
await call('ng_delete_pay', pays[0].id); assert.equal(await count('ng_pay'), 1)

// order, truck out with papers
const o = id(), o2 = id()
await call('ng_save_order', J({ id: o, customer: 'Acme', mesh: '200 mesh', kg: 5000, white: 94, fe: null, due: D(-3) }))
await call('ng_save_order', J({ id: o2, customer: 'Beta', mesh: '200 mesh', kg: 5000 }))
await call('ng_save_order', J({ id: o2, customer: 'Beta', mesh: '200 mesh', kg: 6000 }))
assert.deepEqual((await q('select no, kg::int from ng_orders order by no')), [{ no: 'O-101', kg: 5000 }, { no: 'O-102', kg: 6000 }])
const bags = await q('select id from ng_bags where mill = 1 order by no')
await call('ng_save_lab', J([{ id: bags[0].id, white: 95.5, fe: 0.02, hold: false }, { id: bags[2].id, white: 80, fe: null, hold: true }]))
const t = { id: id(), dir: 'out', date: D(), vehicle: ' ts 09 x 1 ', order_id: o, gross: 10000, tare: 8000, inv: 'INV-1', bags: [bags[0].id, bags[1].id] }
await no(call('ng_add_truck', J({ ...t, bags: [bags[0].id, bags[2].id] })), /no longer in stock/)
const tx3 = await call('ng_add_truck', J(t)); await call('ng_add_truck', J(t)) // sent twice
assert.equal(await count('ng_trucks'), 1); assert.equal((await q('select vehicle from ng_trucks'))[0].vehicle, 'TS 09 X 1')
await no(call('ng_add_truck', J({ ...t, id: id() })), /no longer in stock/)
await no(call('ng_bag_change', bags[0].id, 900, null), /already been sent/)
const pid = id()
await q("insert into storage.objects (bucket_id, name) values ('ng-papers', 'a')")
await call('ng_add_paper', pid, t.id, 'pass', t.id + '/x.pdf', 'pass.pdf')
await call('ng_undo', tx3); assert.equal(await count('ng_trucks'), 0); assert.equal(await count('ng_papers'), 0)
assert.equal(await count("ng_bags where status = 'stock'"), 3)
const tin = { id: id(), dir: 'in', date: D(), vehicle: 'TS 1', supplier: 'Quartz Co', gross: 35000, tare: 10000 }
await call('ng_add_truck', J(tin)); await no(call('ng_add_truck', J({ ...tin, id: id(), gross: 1 })), /check constraint/)
await call('ng_edit_truck', J({ ...tin, gross: 36000, inv: 'Q-9' }))
await call('ng_add_truck', J({ ...t, id: (t.id = id()) })); await call('ng_delete_truck', t.id)
assert.equal(await count("ng_bags where status = 'sent'"), 0)
const tx4 = await call('ng_delete_bag', bags[2].id); await call('ng_undo', tx4); assert.equal(await count('ng_bags'), 4)

// maintenance, empties, settings, numbering restart
const j = id(); await call('ng_save_job', j, 1, 'Grease', true, 100); await call('ng_job_done', j)
assert.equal(Number((await q('select last_hours from ng_jobs'))[0].last_hours), 10)
await call('ng_add_move', id(), D(), 'in', 100, 'Opening'); await no(call('ng_add_move', id(), D(), 'in', -5, ''), /check constraint/)
const set = { operators: ['A', 'B'], meshes: ['200 mesh'], restart: 'daily', low: 20, open_quartz: 40000, open_date: D(5) }
await no(call('ng_save_settings', J(set)), /not allowed/)
await as('boss'); await call('ng_save_settings', J(set))
await call('ng_save_shift', D(1), 0, J([row(1, 10, [1000])])) // daily restart: 10 again on another day
assert.ok((await q('select * from ng_log')).length > 20)

// mill stops: one at a time per mill, no overlap, not in the future, undo reopens
await as('staff')
const T = (h) => new Date(Date.now() - h * 36e5).toISOString(), st = id()
await call('ng_save_stop', st, 1, T(5), null, 'Lining change', '')
await no(call('ng_save_stop', id(), 1, T(2), null, 'Power cut', ''), /already marked down/); await call('ng_save_stop', id(), 2, T(2), null, 'Power cut', '')
await no(call('ng_save_stop', id(), 1, T(9), T(4), 'Power cut', ''), /already marked down/); await no(call('ng_save_stop', st, 1, T(5), T(-3), 'Lining change', ''), /future/); await no(call('ng_save_stop', st, 1, T(5), T(6), 'Lining change', ''), /before it stopped/)
const up = await call('ng_save_stop', st, 1, T(5), T(1), 'Lining change', 'done'); await call('ng_save_stop', id(), 1, T(9), T(6), 'Breakdown', ''); await call('ng_undo', up)
assert.equal(await count('ng_stops where end_at is null'), 2)

// spare parts: never below zero, no double names, a double-tapped save counts once, undo of a deletion brings the history back
const pt = id(), pm = id(); await call('ng_add_part', pt, 'V belt', '', 'Rack 2', 1, pm, D(3), 4, 'Bill 9')
await no(call('ng_add_part', id(), 'v BELT', '', 'Rack 3', 0, id(), D(), 1, ''), /already on the list/)
const us = id(); await call('ng_move_part', us, pt, D(), 'used', 3, 1, 'Main drive'); await call('ng_move_part', us, pt, D(), 'used', 3, 1, 'Main drive')
await no(call('ng_move_part', id(), pt, D(), 'used', 2, 1, ''), /Only 1 nos/); await no(call('ng_delete_part_move', pm), /More has been used/); await no(call('ng_move_part', id(), pt, D(-1), 'in', 2, null, ''), /future/)
const dl = await call('ng_delete_part', pt); assert.equal(await count('ng_part_moves'), 0); await call('ng_undo', dl); assert.equal(await count('ng_part_moves'), 2)

// weight on the invoice, and an edit from an older open page keeps it
const bt = id(); await call('ng_add_truck', { id: bt, dir: 'in', date: D(), vehicle: 'ts1', supplier: 'SSR', gross: 40000, tare: 13500, inv: 'B7', bill: 26800 })
const bill = async () => (await db.query('select bill_kg::float b from ng_trucks where id = $1', [bt])).rows[0].b
assert.equal(await bill(), 26800); await call('ng_edit_truck', { id: bt, date: D(), vehicle: 'ts1', supplier: 'SSR', gross: 40000, tare: 13400, inv: 'B7' }); assert.equal(await bill(), 26800)
const eb = await call('ng_edit_truck', { id: bt, date: D(), vehicle: 'ts1', supplier: 'SSR', gross: 40000, tare: 13400, inv: 'B7', bill: null }); assert.equal(await bill(), null); await call('ng_undo', eb); assert.equal(await bill(), 26800)
// connection to finance: only an admin makes the code, only the code opens it, and it can be cut
await no(call('ng_link_new'), /not allowed/); await no(db.query('select * from ng_link'), /permission denied/)
await as('boss'); const key = await call('ng_link_new'); assert.ok(key.length >= 60); assert.equal((await call('ng_link_state')).used, null)
await db.exec("reset role; select set_config('app.uid','',false); set role anon")
await no(call('ng_link_sync', key + 'x', null), /no longer valid/); await no(call('ng_link_sync', null, null), /no longer valid/); await no(call('ng_link_new'), /permission denied/); await no(db.query('select * from ng_trucks'), /permission denied/); await no(db.query('select * from ng_names'), /permission denied/)
const got = await call('ng_link_sync', key, JSON.stringify([{ kind: 'supplier', name: ' SSR ' }, { kind: 'supplier', name: 'SSR' }, { kind: 'other', name: 'x' }, { kind: 'customer', name: 'Acme' }]))
const g1 = got.in.find((x) => x.id === bt); assert.deepEqual([g1.net, g1.billed, g1.invoice, g1.supplier], [26600, 26800, 'B7', 'SSR']); assert.deepEqual(Object.keys(got).sort(), ['in', 'months', 'out'])
await as('boss'); assert.equal(await count('ng_names'), 2); assert.ok((await call('ng_link_state')).used)
await call('ng_link_off'); await db.exec("reset role; set role anon"); await no(call('ng_link_sync', key, null), /no longer valid/)
await as('staff')

// supervisor: enters everything but pay, corrects only the same day, goes on with daily work on older records
await as('super'); assert.equal((await me()).role, 'pending'); await as('boss'); await call('ng_set_role', users.super, 'supervisor')
await call('ng_set_pay', id(), 'Loaders', 'other', 'month', 12000, D(3))
await as('super'); assert.equal(await count('ng_pay'), 0); assert.equal(await count('ng_log'), 0); assert.equal(await count('ng_users'), 1)
const cr = await call('ng_crews'); assert.ok(cr.some((x) => x.who === 'Loaders')); assert.deepEqual(Object.keys(cr[0]).sort(), ['from', 'to', 'who', 'work'])
for (const [f, ...a] of [['ng_set_pay', id(), 'X', 'other', 'month', 1, D()], ['ng_end_pay', pays[1].id, D()], ['ng_delete_pay', pays[1].id], ['ng_save_settings', J(set)], ['ng_set_role', users.super, 'admin'], ['ng_link_new'], ['ng_link_state']]) await no(call(f, ...a), /not allowed/)
const s1 = await call('ng_save_shift', D(1), 1, J([row(2, 300, [1000, 1001, 1002, 1003])])); assert.ok(s1)
const sb = (await q("select id from ng_bags where mill = 2 and no >= 300 order by no")).map((x) => x.id), sh = (await q(`select id from ng_shifts where on_date = '${D(1)}' and shift = 1`))[0].id
await call('ng_bag_change', sb[0], 990, null); await call('ng_bag_change', sb[0], 1000, null) // same day: free to correct
const st1 = { id: id(), dir: 'in', date: D(), vehicle: 'TS 5', supplier: 'SSR', gross: 30000, tare: 10000 }, ord = id(), stp = id(), prt = id(), pmv = id(), ppr = id()
await call('ng_add_truck', J(st1)); await call('ng_add_paper', ppr, st1.id, 'slip', st1.id + '/s.pdf', 's.pdf'); await call('ng_save_order', J({ id: ord, customer: 'C', mesh: '200 mesh', kg: 9000 }))
await db.exec('reset role'); await db.exec("update ng_stops set end_at = now() where end_at is null"); await as('super')
await call('ng_save_stop', stp, 2, new Date().toISOString(), null, 'Breakdown', ''); await call('ng_add_part', prt, 'Bearing', '', 'Rack 1', 1, pmv, D(), 5, '')
await q("insert into storage.objects (bucket_id, name) values ('ng-papers', $1)", [st1.id + '/s.pdf'])
await db.exec("reset role; set app.uid = ''") // everything becomes a day old
for (const x of ['ng_bags', 'ng_shifts', 'ng_trucks', 'ng_papers', 'ng_orders', 'ng_stops', 'ng_parts', 'ng_part_moves']) await db.exec(`update ${x} set created_at = created_at - interval '1 day'`)
await db.exec('delete from ng_stops where end_at is not null'); await db.exec("update ng_stops set start_at = start_at - interval '1 day' where end_at is null")
await as('super'); const late = /earlier day/
await no(call('ng_bag_change', sb[0], 5, null), late); await no(call('ng_delete_bag', sb[0]), late); await no(call('ng_delete_shift', sh), /Bags are saved/); await no(call('ng_save_shift', D(1), 1, J([row(2, 320, [], { hours: 3 })])), late)
await no(call('ng_delete_truck', st1.id), late); await no(call('ng_edit_truck', J({ ...st1, gross: 40000 })), late); await no(call('ng_delete_paper', ppr), late); await no(call('ng_save_order', J({ id: ord, customer: 'C', mesh: '200 mesh', kg: 1 })), late)
await no(call('ng_delete_stop', stp), late); await no(call('ng_delete_part', prt), late); await no(call('ng_delete_part_move', pmv), late); await no(call('ng_save_part', prt, 'Bearing 2', 'nos', 'Rack 1', 1), late)
assert.equal((await q('delete from storage.objects where name = $1 returning 1', [st1.id + '/s.pdf'])).length, 0) // nor the file behind the paper
await call('ng_save_shift', D(1), 1, J([row(2, 320, [1004])])); await call('ng_edit_truck', J({ ...st1, inv: 'B1', bill: 20100 })); await no(call('ng_edit_truck', J({ ...st1, inv: 'B2', bill: 20100 })), late)
await call('ng_save_part', prt, 'Bearing', 'nos', 'Rack 9', 1); await call('ng_move_part', id(), prt, D(), 'used', 1, 2, '')
const lb = await call('ng_save_lab', J([{ id: sb[1], white: 95, fe: null, hold: false }])); await no(call('ng_save_lab', J([{ id: sb[1], white: 99, fe: null, hold: false }])), late); await call('ng_undo', lb) // own save, minutes ago
await call('ng_save_lab', J([{ id: sb[1], white: 95, fe: 0.02, hold: false }])); await call('ng_bag_change', sb[2], null, true); await call('ng_bag_change', sb[2], null, false)
await no(q("select set_config('ng.undo','on',true); update ng_bags set kg = 1"), /./)
const lo = { id: id(), dir: 'out', date: D(), vehicle: 'T', order_id: ord, gross: 20000, tare: 18000, bags: [sb[1], sb[2]] }; await call('ng_add_truck', J(lo)); await call('ng_delete_truck', lo.id) // sent today by mistake
const op = (await q('select start_at, reason from ng_stops where id = $1', [stp]))[0]; await no(call('ng_save_stop', stp, 2, op.start_at, null, 'Other', ''), late); await call('ng_save_stop', stp, 2, op.start_at, new Date().toISOString(), op.reason, 'fixed')
await as('boss'); await call('ng_bag_change', sb[0], 995, null); await call('ng_delete_truck', st1.id); await as('staff'); await call('ng_bag_change', sb[0], 996, null)

// logins: only an admin sees, changes or removes them; PINs work, stay out of the log, and never touch email logins or admins
await db.exec("reset role"); const mkU = async (m) => { const i = (await q('insert into auth.users (email, pw) values ($1, $2) returning id', [m, 'x']))[0].id; await q("insert into auth.identities (user_id, identity_data) values ($1, $2)", [i, J({ email: m, sub: i })]); await q('insert into auth.sessions (user_id) values ($1)', [i]); return i }
users.ram = await mkU('ram@ops.local'); users.sita = await mkU('sita@ops.local'); await as('ram'); await me(); await as('sita'); await me()
for (const n of ['super', 'staff', 'partner', 'ram']) { await as(n); for (const [f, ...z] of [['ng_logins'], ['ng_login_pin', users.sita], ['ng_save_login', users.sita, 'S', null, '999888', 'admin'], ['ng_remove_login', users.sita]]) await no(call(f, ...z), /not allowed/); await no(q('select * from ng_pins'), /permission denied/) }
await as('boss'); await call('ng_save_login', users.ram, 'Ram', null, '482913', 'supervisor'); await call('ng_save_login', users.ram, 'Ram K', 'Ram.K', null, 'supervisor')
const lg = (await call('ng_logins')).find((x) => x.id === users.ram); assert.deepEqual([lg.name, lg.email, lg.role, lg.pin], ['Ram K', 'ram.k@ops.local', 'supervisor', true]); assert.equal(await call('ng_login_pin', users.ram), '482913')
await no(call('ng_save_login', users.ram, 'R', 'sita', null, 'supervisor'), /taken/); await no(call('ng_save_login', users.ram, 'R', 'a b', null, 'supervisor'), /Username/); await no(call('ng_save_login', users.ram, 'R', null, '123', 'supervisor'), /6 digits/)
await no(call('ng_save_login', users.partner, 'P', null, '482913', 'view'), /with an email/); await no(call('ng_save_login', users.boss, 'B', null, null, 'view'), /My login/); await no(call('ng_remove_login', users.boss), /your own/)
assert.ok(!J(await q("select * from ng_log")).includes('482913'))
await db.exec('reset role'); const chk = (await q("select encrypted_password = extensions.crypt('482913', encrypted_password) ok, encrypted_password like '%482913%' plain from auth.users where id = $1", [users.ram]))[0]; assert.deepEqual(chk, { ok: true, plain: false })
assert.equal((await q("select identity_data->>'email' e from auth.identities where user_id = $1", [users.ram]))[0].e, 'ram.k@ops.local'); assert.equal((await q('select 1 from auth.sessions where user_id = $1', [users.ram])).length, 0)
await db.exec(`create table old_profiles (id uuid references auth.users(id)); insert into old_profiles values ('${users.sita}')`) // an older table still points at this login
await as('boss'); await call('ng_remove_login', users.ram); await call('ng_remove_login', users.sita); assert.ok(!(await call('ng_logins')).some((x) => /Ram|sita/i.test(x.name + x.email)))
await as('sita'); assert.equal((await me()).role, 'blocked'); assert.equal(await count('ng_bags'), 0)
await db.exec('reset role'); assert.equal((await q("select 1 from auth.users where email in ('ram.k@ops.local', 'sita@ops.local')")).length, 0); await as('staff')
// Adding a login: only admins, ready to sign in, and undone whole when something is wrong
{ const id = crypto.randomUUID(), add = (o = {}) => { const x = { id, n: 'Pawan', u: 'Pawan', p: '100104', r: 'supervisor', ...o }; return call('ng_add_login', x.id, x.n, x.u, x.p, x.r) }
  await as('staff'); await assert.rejects(add())
  await as('boss'); for (const o of [{ n: ' ' }, { u: 'a b' }, { u: null }, { p: '123' }, { p: null }, { r: 'admin' }, { r: null }]) await assert.rejects(add(o))
  await add(); await assert.rejects(add({ id: crypto.randomUUID() }), /taken/)
  const l = (await call('ng_logins')).find((x) => x.id === id); assert.deepEqual([l.name, l.email, l.role, l.pin], ['Pawan', 'pawan@ops.local', 'supervisor', true])
  await db.exec('reset role'); const a = (await q('select *, encrypted_password = extensions.crypt(\'100104\', encrypted_password) good from auth.users where id = $1', [id]))[0]
  assert.ok(a.good && a.email_confirmed_at && a.confirmation_token === '' && a.recovery_token === '' && a.email_change === '')
  await as('boss'); await call('ng_remove_login', id); await as('staff') }

// a partner may look but not change; strangers and signed-out visitors see nothing; nobody writes to tables directly
await as('partner'); await no(call('ng_save_part', id(), 'x', '', '', 0), /not allowed/); await no(call('ng_delete_stop', st), /not allowed/); assert.ok(await count('ng_bags') > 5); assert.equal(await count('ng_log'), 0); assert.equal(await count('ng_users'), 1)
await no(call('ng_add_move', id(), D(), 'in', 5, ''), /not allowed/); await no(q("insert into storage.objects (bucket_id, name) values ('ng-papers', 'b')"), /row-level/)
await as('stranger'); for (const x of ['ng_pay', 'ng_stops', 'ng_parts', 'ng_part_moves', 'ng_bags', 'ng_trucks', 'ng_papers', 'ng_settings', 'storage.objects']) assert.equal(await count(x), 0)
await as('staff'); for (const s of ["update ng_bags set kg = 1", "delete from ng_trucks", "update ng_users set role = 'admin'"]) await no(q(s), /permission denied/)
await as(''); await no(q('select * from ng_bags'), /permission denied/); await no(q('select ng_me()'), /permission denied/); await no(call('ng_need', 'view'), /permission denied/); await no(call('ng_save_stop', id(), 1, T(1), null, 'x', ''), /permission denied/)
console.log('database: all tests passed')
