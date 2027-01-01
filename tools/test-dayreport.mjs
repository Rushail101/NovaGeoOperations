import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { makeDb } from './db.mjs'
import { dayReport, workday, lastDay, USUAL, TITLE } from '../src/dayreport.js'
const T = '2027-01-02', Y = '2027-01-01', bag = (date, m, n, kg, x = {}) => ({ id: date + m + n, date, m, n, kg, shift: 0, st: 'stock', mesh: '325', old: '', truck: null, ...x }), at = (x) => +new Date(x), now = at('2027-01-02T07:40')
const S = { loss: 2, openQ: 0, yard: [], shifts: [], moves: [{}], brk: [], orders: [], bags: [...Array(12)].map((_, i) => bag(Y, 1, i + 1, 1250, i < 2 ? { st: 'sent', truck: 'o' } : {})).concat(bag(Y, 2, 1, 1000), bag(T, 1, 13, 1250)), dust: [bag(Y, 1, 5, 800, { dc: true })], in: [{ id: 'i', date: T, net: 30000 }], out: [{ id: 'o', date: Y, net: 9999 }],
  stops: [{ id: 's', m: 2, from: '2027-01-01T10:00', to: '2027-01-01T13:30', why: 'Lining change', note: '' }] }
assert.equal(dayReport({ ...S, mesh: ['400', '325'], bags: [...S.bags, bag(Y, 2, 2, 1000, { mesh: '400' }), bag(Y, 2, 3, 1000, { mesh: '400', st: 'hold' })] }, now), `*Nova Geo plant*

*01/01/2027*
Made: 18 t, 15 jumbos
Mill 1: 15 t
Mill 2: 3 t
DC dust: 0.8 t, 1 bag
Sent: 2.5 t, 1 truck
Mill 2 down: 3.5 h (lining change)

*02/01/2027*
In progress

*Ready stock*
400 mesh: 1 t, 1 bag
325 mesh: 14.8 t, 12 bags
DC dust: 0.8 t, 1 bag`)
// 7 to 7: at 6 in the morning the night shift of the day before is still running
assert.equal(workday(at('2027-01-02T06:59')), Y); assert.equal(workday(at('2027-01-02T07:00')), T); assert.equal(workday(at('2027-01-01T03:00')), '2026-12-31'); assert.equal(workday(now, 1), Y)
// a holiday is passed over, and a new plant has nothing yet
assert.equal(lastDay(S, at('2027-01-05T08:00')), T); assert.equal(lastDay({ ...S, bags: S.bags.filter((b) => b.date < T), in: [] }, at('2027-01-05T08:00')), Y)
assert.equal(dayReport({ ...S, bags: [], dust: null, in: [], out: [], stops: [], moves: [] }, now), '*Nova Geo plant*\n\n*02/01/2027*\nIn progress\n\n*Ready stock*\nNone')
// What the admin chose: only those lines, sections without lines disappear, and the own heading and note
const R = (r, x = {}) => dayReport({ ...S, mesh: ['325'], dust: [bag(Y, 1, 5, 800, { dc: true, mesh: 'DC' })], used: [], ...x, report: r }, now)
assert.equal(R({}), R({ parts: USUAL, title: TITLE, note: '' }))
assert.equal(R({ title: ' *My* plant\n', note: ' Call me ', parts: ['mesh', 'sent'] }), '*My  plant*\n\n*01/01/2027*\n325 mesh: 16 t, 13 bags\nSent: 2.5 t, 1 truck\n\nCall me')
assert.equal(R({ parts: ['quartz', 'empty', 'used'] }, { moves: [{ kind: 'in', qty: 50, date: '2027-01-05' }], in: [{ id: 'i', date: T, net: 30000 }] }), '*Nova Geo plant*\n\n*Other stock*\nQuartz: 11.6 t\nEmpty jumbo bags: 50')
assert.equal(R({ parts: ['quartz'] }, { in: [] }), '*Nova Geo plant*'); assert.equal(R({ parts: ['stockdust'] }), '*Nova Geo plant*\n\n*Ready stock*\nDC dust: 0.8 t, 1 bag'); assert.equal(R({ parts: [] }), '*Nova Geo plant*')
// the database: only the admin changes it
const sql = await readFile(new URL('../updates/2027-01-01-report.sql', import.meta.url), 'utf8'), db = await makeDb(); await db.exec(sql); await db.exec(sql); const q = async (s, a) => (await db.query(s, a)).rows
for (const [i, role] of ['admin', 'supervisor'].entries()) { const [u] = await q(`insert into auth.users (email) values ('r${i}@x.in') returning id`); await q(`insert into ng_users (id, email, name, role) values ($1, 'r', 'R', $2) on conflict (id) do update set role = excluded.role`, [u.id, role]); await db.exec(`select set_config('app.uid', '${u.id}', false); set role authenticated`)
  const save = (p) => q('select ng_save_report($1) t', [p === null ? null : JSON.stringify(p)])
  if (i) { await assert.rejects(save({ parts: [] }), /not allowed/); assert.deepEqual((await q('select report from ng_settings'))[0].report.parts, ['made']) } else { await assert.rejects(save([1]), /could not/); await assert.rejects(save({ title: 'x' }), /could not/); await save(null); await save({ title: 'x', note: '', parts: ['made'] }) }
  await db.exec('reset role') }
console.log('day report: all tests passed')
