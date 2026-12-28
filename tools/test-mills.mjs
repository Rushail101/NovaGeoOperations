// Hours a mill was down, for the Ball mills page and the dashboard
import assert from 'node:assert/strict'
import { down, marked, idle, length } from '../src/mills.js'
const at = (s) => new Date(s).toISOString(), now = +new Date('2026-12-10T12:00')
const stops = [{ m: 1, from: at('2026-11-30T20:00'), to: at('2026-12-01T06:00') }, { m: 1, from: at('2026-12-03T10:00'), to: at('2026-12-05T10:00') }, { m: 1, from: at('2026-12-10T09:00'), to: null }, { m: 2, from: at('2026-12-04T00:00'), to: at('2026-12-05T00:00') }]
assert.equal(marked(stops, 1, '2026-12-01', now), 6); assert.equal(marked(stops, 1, '2026-12-04', now), 24); assert.equal(marked(stops, 1, '2026-12-10', now), 3)
assert.equal(length(stops[1], now), 48); assert.equal(length(stops[2], now), 3)
// a stop marked here and typed in the shift entry too counts once; one typed only in the shift entry still counts
const shifts = [{ m: 1, date: '2026-12-03', down: 8 }, { m: 1, date: '2026-12-03', down: 5 }, { m: 1, date: '2026-12-07', down: 1.5 }, { m: 2, date: '2026-12-07', down: 9 }]
assert.equal(down(1, '2026-12-01', '2026-12-10', { stops, shifts }, now), 6 + 14 + 24 + 10 + 1.5 + 3)
assert.equal(down(1, '2026-12-01', '2026-12-10', { stops: null, shifts }, now), 14.5)
assert.equal(idle(stops, '2026-12-04', now), true); assert.equal(idle(stops, '2026-12-03', now), false); assert.equal(idle(null, '2026-12-04', now), false)
console.log('mills: all tests passed')
