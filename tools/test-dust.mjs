// DC bags and second-hand bags: the database rules
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { makeDb } from './db.mjs'
const db = await makeDb(), sql = await readFile(new URL('../updates/2027-01-01-dust-bags.sql', import.meta.url), 'utf8'); await db.exec(sql); await db.exec(sql)
const q = async (s, a) => (await db.query(s, a)).rows, no = (p, re) => assert.rejects(p, re), ids = [], id = (n) => `00000000-0000-4000-8000-0000000000${n}`
for (const [i, role] of ['admin', 'supervisor', 'view'].entries()) { const [u] = await q(`insert into auth.users (email) values ($1) returning id`, [`u${i}@x.in`]); await q(`insert into ng_users (id, email, name, role) values ($1, $2, $3, $3) on conflict (id) do update set role = excluded.role`, [u.id, `u${i}@x.in`, role]); ids.push(u.id) }
const as = (i) => db.exec(`reset role; select set_config('app.uid', '${ids[i]}', false); set role authenticated`)
const dust = (n, no, m = 1) => q(`select ng_pack_dust('${id(n)}', ${m}, ${no}, ng_today(), 800, true, now())`), powder = (n, no) => q(`select ng_pack_bag('${id(n)}', 1, ${no}, ng_today(), 0, 1250, '325', now())`), used = (n, kind, qty, party = '') => q(`select ng_add_used('${id(n)}', ng_today(), $1, $2, $3, '') tx`, [kind, qty, party])
await as(1)
// the same number once as powder and once as DC, for each mill
await powder('a1', 10); await dust('b1', 10); await dust('b2', 10, 2); await no(dust('b3', 10), /NG\(1\) DC 10 already exists/); await no(powder('a2', 10), /NG\(1\) 10 already exists/)
// a shift entry with the same numbers, as a whole day, is not stopped by DC bags and does not touch them
await as(0); await q(`select ng_save_shift(ng_today(), -1, '[{"mill":2,"operator":"A","hours":5,"feed":0,"mesh":"325","first":10,"weights":[1000]}]')`)
const [sh] = await q(`select id from ng_shifts where mill = 2`); await q(`delete from x`).catch(() => {}); const [pb] = await q(`select id from ng_bags where mill = 2 and not dc`); await q(`select ng_delete_bag('${pb.id}')`); await q(`select ng_delete_shift('${sh.id}')`)
// correcting, admin: the DC series only minds itself
await powder('a3', 11); await q(`select ng_edit_bag('${id('b1')}', 1, 11, ng_today(), -1, 790, 'DC', '')`); await dust('b4', 12); await no(q(`select ng_edit_bag('${id('b4')}', 1, 11, ng_today(), -1, 790, 'DC', '')`), /DC 11 already exists/)
assert.deepEqual((await q(`select no, kg::float kg, dc, second_hand s, shift from ng_bags where id = '${id('b1')}'`))[0], { no: 11, kg: 790, dc: true, s: true, shift: -1 })
// second-hand bags
await as(1); await used('c1', 'in', 50, ' Shree '); await used('c2', 'return', 5, 'Shree'); await no(used('c3', 'return', 5), /Enter the seller/); await no(used('c3', 'in', -5, 'x'), /check/); await no(used('c3', 'gift', 5, 'x'), /check/)
const [{ tx }] = await used('c4', 'scrap', 1); await q(`select ng_undo(${tx})`); await q(`select ng_delete_used('${id('c2')}')`); assert.deepEqual(await q(`select kind, qty, party from ng_used`), [{ kind: 'in', qty: 50, party: 'Shree' }])
await no(q(`insert into ng_used (id, on_date, kind, qty) values ('${id('c9')}', '2026-01-01', 'in', 1)`), /permission denied/)
await db.exec(`reset role; alter table ng_used disable trigger user; update ng_used set created_at = now() - interval '3 days'; alter table ng_used enable trigger user`); await as(1); await no(q(`select ng_delete_used('${id('c1')}')`), /earlier day/)
await as(2); await no(used('c5', 'in', 1, 'x'), /./); await no(dust('b9', 40), /./); assert.equal((await q(`select * from ng_used`)).length, 1)
// the finance app gets the powder made without the dust
await db.exec('reset role'); const src = (await q(`select pg_get_functiondef('ng_link_sync(text,jsonb)'::regprocedure) d`))[0].d; assert.match(src, /from ng_bags where not dc/)
console.log('dust bags: all tests passed')
