import assert from 'node:assert/strict'
import { labour } from '../src/labour.js'
const pay = [
  { who: 'Crew A', work: 'operating', basis: 'tonne', rate: 300, from: '2026-11-01', to: '2026-12-10' },
  { who: 'Crew A', work: 'operating', basis: 'month', rate: 31000, from: '2026-12-11', to: null }, // moved to salary
  { who: 'Breakers', work: 'breaking', basis: 'tonne', rate: 150, from: '2026-12-01', to: null },
  { who: 'Gone', work: 'other', basis: 'month', rate: 9000, from: '2026-10-01', to: '2026-11-30' }]
const shifts = [{ m: 1, date: '2026-12-05', shift: 0, op: 'Crew A' }, { m: 1, date: '2026-12-15', shift: -1, op: 'Crew A' }, { m: 2, date: '2026-12-06', shift: 1, op: 'Ravi' }]
const bags = [{ m: 1, date: '2026-12-05', shift: 0, kg: 1000 }, { m: 1, date: '2026-12-05', shift: 0, kg: 1000 }, { m: 1, date: '2026-12-15', shift: -1, kg: 4000 }, { m: 2, date: '2026-12-06', shift: 1, kg: 500 }, { m: 1, date: '2026-11-30', shift: 0, kg: 9000 }]
const brk = [{ date: '2026-12-05', shift: 0, who: 'Breakers', kg: 6000 }]
const L = labour('2026-12', '2026-12-28', { pay, shifts, bags, brk })
assert.deepEqual(L.rows.map((r) => Math.round(r.amount)), [600, 18000, 900]) // 2 t x 300; 18 of 31 days (not also per tonne); 6 t x 150
assert.equal(L.made, 6500); assert.equal(Math.round(L.perTonne), 3000)
assert.deepEqual(L.unpaid, [{ work: 'operating', who: 'Ravi', kg: 500 }])
const N = labour('2026-11', '2026-12-28', { pay, shifts, bags, brk })
assert.equal(N.rows.find((r) => r.who === 'Gone').amount, 9000) // a full month is the full salary
assert.equal(labour('2026-02', '2026-12-28', { pay: [], shifts, bags, brk }).perTonne, null)
console.log('labour: all tests passed')
