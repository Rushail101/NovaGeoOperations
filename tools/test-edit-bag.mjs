// Correcting a filled bag
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { makeDb } from './db.mjs'
const db = await makeDb(), sql = await readFile(new URL('../updates/2027-01-01-edit-bag.sql', import.meta.url), 'utf8'); await db.exec(sql); await db.exec(sql)
const q = async (s, a) => (await db.query(s, a)).rows, no = (p, re) => assert.rejects(p, re), ids = [], A = '00000000-0000-4000-8000-00000000000a', B = '00000000-0000-4000-8000-00000000000b', O = '00000000-0000-4000-8000-00000000000c'
for (const [i, role] of ['admin', 'supervisor', 'view'].entries()) { const [u] = await q(`insert into auth.users (email) values ($1) returning id`, [`u${i}@x.in`]); await q(`insert into ng_users (id, email, name, role) values ($1, $2, $3, $3) on conflict (id) do update set role = excluded.role`, [u.id, `u${i}@x.in`, role]); ids.push(u.id) }
await q(`insert into ng_bags (id, mill, no, on_date, shift, kg, mesh, old_no) values ('${O}', 1, 7, '2026-10-01', 0, 900, '200 mesh', 'NG-1-0007')`)
const as = (i) => db.exec(`reset role; select set_config('app.uid', '${ids[i]}', false); set role authenticated`), bag = async (id) => (await q(`select mill, no, on_date::text d, shift, kg::float kg, mesh from ng_bags where id = $1`, [id]))[0]
const pack = (id, n, s = 0) => q(`select ng_pack_bag('${id}', 1, ${n}, ng_today(), ${s}, 1000, '200 mesh', now())`), edit = (id, m, n, d, s, kg, mesh = '200 mesh') => q(`select ng_edit_bag($1, $2, $3, ${d}, $4, $5, $6) tx`, [id, m, n, s, kg, mesh])
await as(1); await pack(A, 10); await pack(B, 11)
await edit(A, 2, 12, 'ng_today()', 1, 985, '300 mesh'); { const { d, ...x } = await bag(A); assert.deepEqual(x, { mill: 2, no: 12, shift: 1, kg: 985, mesh: '300 mesh' }) }
await no(edit(A, 1, 11, 'ng_today()', 0, 985), /already exists/); await no(edit(A, 1, 10, 'ng_today() + 1', 0, 985), /future/); await no(edit(A, 1, 10, 'ng_today()', 0, 0), /weight/); await no(edit(A, 3, 10, 'ng_today()', 0, 5), /check/)
const [{ tx }] = await edit(A, 1, 10, 'ng_today()', 0, 1000); await q(`select ng_undo(${tx})`); assert.equal((await bag(A)).mill, 2)
// the bag follows the way the day was entered
await as(0); await q(`select ng_save_shift(ng_today() - 1, -1, '[{"mill":1,"operator":"A","hours":5,"feed":0,"weights":[]}]')`); await edit(A, 1, 10, 'ng_today() - 1', 0, 1000); assert.equal((await bag(A)).shift, -1)
await q(`select ng_save_shift(ng_today() - 2, 0, '[{"mill":1,"operator":"A","hours":5,"feed":0,"weights":[]}]')`); await no(edit(A, 1, 10, 'ng_today() - 2', -1, 1000), /Choose the shift/)
// old bags keep their number and day
await edit(O, 2, 99, 'ng_today()', 1, 950, '300 mesh'); assert.deepEqual(await bag(O), { mill: 1, no: 7, d: '2026-10-01', shift: 0, kg: 950, mesh: '300 mesh' })
// a supervisor only on the day it was saved, a viewer never, and nobody after it was sent
await db.exec(`reset role; alter table ng_bags disable trigger user; update ng_bags set created_at = now() - interval '3 days' where id = '${B}'; alter table ng_bags enable trigger user`)
await as(1); await no(edit(B, 1, 11, 'ng_today()', 0, 999), /earlier day/); await as(2); await no(edit(B, 1, 11, 'ng_today()', 0, 999), /./); await as(0); await edit(B, 1, 11, 'ng_today()', 0, 999); assert.equal((await bag(B)).kg, 999)
console.log('correcting bags: all tests passed')
