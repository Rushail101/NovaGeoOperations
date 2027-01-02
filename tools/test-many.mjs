// Several bags at once: all are saved, or none
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { makeDb } from './db.mjs'
const db = await makeDb(), sql = await readFile(new URL('../updates/2027-01-02-several-bags.sql', import.meta.url), 'utf8'); await db.exec(sql); await db.exec(sql)
const q = async (s, a) => (await db.query(s, a)).rows, no = (p, re) => assert.rejects(p, re), ids = []
for (const [i, role] of ['admin', 'supervisor', 'view'].entries()) { const [u] = await q(`insert into auth.users (email) values ('m${i}@x.in') returning id`); await q(`insert into ng_users (id, email, name, role) values ($1, 'm', 'M', $2) on conflict (id) do update set role = excluded.role`, [u.id, role]); ids.push(u.id) }
const as = (i) => db.exec(`reset role; select set_config('app.uid', '${ids[i]}', false); set role authenticated`), T = (await q('select ng_today()::text t'))[0].t, count = async () => (await q('select count(*)::int n from ng_bags'))[0].n
const pack = async (first, kgs, x = {}) => { const a = { p_mill: 1, p_first: first, p_date: T, p_shift: 0, p_mesh: '325', p_grade: 'A', p_dc: false, p_second: false, p_at: new Date().toISOString(), p_bags: kgs.map((kg) => ({ id: crypto.randomUUID(), kg })), ...x }, op = crypto.randomUUID(), run = () => q(`select ng_sync($1, 'ng_pack_many', $2, now()) t`, [op, JSON.stringify(a)]); const [{ t }] = await run(); return { t, run } }
await as(1); const one = await pack(10, [1250, 1248.5, 1252]); assert.equal((await one.run())[0].t, one.t); assert.equal(await count(), 3) // sent twice, saved once
assert.deepEqual(await q(`select no, kg::float kg, mesh, grade, shift, dc from ng_bags order by no`), [[10, 1250], [11, 1248.5], [12, 1252]].map(([n, kg]) => ({ no: n, kg, mesh: '325', grade: 'A', shift: 0, dc: false })))
await no(pack(8, [1, 2, 3]), /NG\(1\) 10 already exists/); await no(pack(20, [1250, 0]), /no weight/); await no(pack(20, []), /1 to 100/); await no(pack(20, Array(101).fill(1)), /1 to 100/); assert.equal(await count(), 3) // a clash at the third bag leaves nothing behind
await pack(10, [800, 810], { p_dc: true, p_second: true, p_grade: 'A' }); assert.deepEqual(await q(`select no, mesh, grade, second_hand s from ng_bags where dc order by no`), [10, 11].map((n) => ({ no: n, mesh: 'DC', grade: null, s: true })))
const more = await pack(13, Array(100).fill(1250)); assert.equal(await count(), 105); await q(`select ng_undo(${more.t})`); await q(`select ng_undo(${one.t})`); assert.equal(await count(), 2) // one undo takes the whole entry back
await as(2); await no(pack(50, [1]), /not allowed/)
console.log('several bags: all tests passed')
