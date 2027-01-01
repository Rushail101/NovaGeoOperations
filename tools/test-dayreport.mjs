import assert from 'node:assert/strict'
import { dayReport, workday, lastDay } from '../src/dayreport.js'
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
console.log('day report: all tests passed')
