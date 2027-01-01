// Reports: periods, and totals that have to agree with each other and with the rest of the app
import assert from 'node:assert/strict'
import { period, periods, report, csv, NAMES, filterOf, listCsv, detailOf, ranges, production, totals, usedEmpties, firstDate } from '../src/reports.js'
import { down } from '../src/mills.js'
import { labour } from '../src/labour.js'
const P = (k, d) => { const x = period(k, d); return [x.from, x.to, x.label] }
assert.deepEqual(P('month', '2028-02-10'), ['2028-02-01', '2028-02-29', 'February 2028'])
assert.deepEqual(P('quarter', '2026-12-30'), ['2026-10-01', '2026-12-31', 'Q3 FY 2026-27 (Oct to Dec)'])
assert.deepEqual(P('quarter', '2027-01-01'), ['2027-01-01', '2027-03-31', 'Q4 FY 2026-27 (Jan to Mar)'])
assert.deepEqual(P('quarter', '2026-04-01'), ['2026-04-01', '2026-06-30', 'Q1 FY 2026-27 (Apr to Jun)'])
assert.deepEqual(P('year', '2027-03-31'), ['2026-04-01', '2027-03-31', 'FY 2026-27']); assert.deepEqual(P('year', '2027-04-01').slice(0, 1), ['2027-04-01']); assert.equal(period('year', '2100-02-01').label, 'FY 2099-00')
assert.deepEqual(period('year', '2026-12-01').months.map((x) => x.key).filter((_, i) => i === 0 || i === 11), ['2026-04', '2027-03'])
assert.deepEqual(periods('month', '2026-11-20', '2027-01-05').map((x) => x.label), ['January 2027', 'December 2026', 'November 2026']); assert.equal(periods('year', '2026-03-31', '2026-12-30').length, 2)

// A plant with random entries over two financial years
let seed = 7; const r = (n) => (seed = (seed * 48271) % 2147483647) % n, pad = (n) => String(n).padStart(2, '0'), today = '2026-12-30', now = +new Date('2026-12-30T20:00')
const days = []; for (let d = new Date(2026, 0, 15); ; d.setDate(d.getDate() + 1)) { const s = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; days.push(s); if (s === today) break }
const S = { openQ: 40000, openD: '2026-02-10', shiftNames: ['Day', 'Night'], in: [], out: [], shifts: [], bags: [], moves: [], brk: [], stops: [], parts: [], pay: [], orders: [{ id: 'o1', no: 'O-1', cust: 'Acme Glass', mesh: '200 mesh', kg: 9e6, closed: false, at: '2026-01-15T05:00:00Z', due: '' }, { id: 'o2', no: 'O-2', cust: '=Bharat, "Tiles"', mesh: '325 mesh', kg: 5000, closed: true, at: '2026-03-15T05:00:00Z', due: '2026-05-01' }] }
S.moves.push({ id: 'm0', date: '2026-01-15', kind: 'in', qty: 3000, at: '2026-01-15T01:00:00Z', note: '' }); let no = 0
for (const d of days) {
  if (r(3) === 0) S.in.push({ id: 'i' + d, dir: 'in', date: d, veh: 'RJ' + r(99), sup: ['SSR', 'ssr ', 'Stone Co'][r(3)], gross: 40000, tare: 12000 + r(3000), inv: r(2) ? 'A' + d : '', bill: r(2) ? 27000 : '' })
  for (const m of [1, 2]) if (r(5)) { const n = 1 + r(6); S.shifts.push({ id: d + m, date: d, shift: 0, m, op: m === 1 ? 'Ramesh' : 'Suresh', hours: 10, feed: r(6) ? n * 1050 : 0, down: r(4) ? 0 : 1 + r(3), why: 'Power cut', kwh: r(3) ? 400 : '' }); for (let i = 0; i < n; i++) S.bags.push({ id: 'b' + ++no, n: no, m, date: d, shift: 0, kg: 950 + r(100), mesh: r(2) ? '200 mesh' : '325 mesh', st: 'stock', white: r(3) ? 94 + r(20) / 10 : '', fe: '', at: d + 'T06:00:00Z' }) }
  if (r(4) === 0) { const id = 't' + d, l = S.bags.filter((b) => b.st === 'stock').slice(0, 10), kg = l.reduce((a, b) => a + b.kg, 0); for (const b of l) Object.assign(b, { st: 'sent', truck: id }); S.out.push({ id, dir: 'out', date: d, veh: 'HR' + r(99), order: r(3) ? 'o1' : 'o2', net: l.length ? kg + 20 : 9000, inv: '', eway: '', pass: '' }) }
  if (r(40) === 0) S.moves.push({ id: 'm' + d, date: d, kind: ['in', 'damaged', 'fix'][r(3)], qty: 5, at: d + 'T09:00:00Z', note: '' })
}
for (const x of S.in) x.net = x.gross - x.tare
S.stops.push({ id: 's1', m: 1, from: '2026-05-30T10:00', to: '2026-06-02T09:00', why: 'Lining change', note: '' }, { id: 's2', m: 2, from: '2026-12-30T12:00', to: null, why: 'Breakdown', note: '' })
S.parts.push({ id: 'p1', name: 'V belt', unit: 'nos', mv: [{ id: 1, date: '2026-05-01', kind: 'in', qty: 6, m: null, note: '' }, { id: 2, date: '2026-06-03', kind: 'used', qty: 2, m: 1, note: '' }] })
S.pay.push({ id: 'a', who: 'Ramesh', work: 'operating', basis: 'tonne', rate: 300, from: '2026-01-01', to: null }, { id: 'b', who: 'Helper', work: 'other', basis: 'month', rate: 15500, from: '2026-04-10', to: null })
const near = (a, b, m) => assert.ok(Math.abs(a - b) < 1e-6 * Math.max(1, Math.abs(b)), `${m}: ${a} is not ${b}`), add = (l, f) => l.reduce((a, x) => a + (f(x) || 0), 0), rep = (id, p, f) => report(id, S, p, today, f, now)
assert.equal(firstDate(S, today), '2026-01-15')

for (const [id] of NAMES) for (const kind of ['month', 'quarter', 'year', 'all']) for (const p of periods(kind, '2026-01-15', today)) {
  const x = rep(id, p); assert.ok(x.cards.length >= 3)
  // Every column that is counted or weighed adds up to its total
  for (const t of x.tables) { for (const row of [...t.rows, ...(t.total ? [t.total] : [])]) assert.equal(row.length, t.cols.length, `${id} ${t.title}`)
    if (t.total && id !== 'stock') t.cols.forEach(([h, ty], i) => { if (i && ['t', 'kg', 'rs', 'n1', 'n'].includes(ty) && t.total[i] != null && !/a tonne/.test(h) && !(id === 'labour' && /month/.test(t.title) && ty === 't' && t.total[i] == null)) near(add(t.rows, (y) => y[i]), t.total[i], `${id} ${p.label} ${t.title} ${h}`) }) }
  if (x.bars) near(add(x.bars.items, (b) => b.v), x.tables.at(-1).total ? (id === 'in' ? x.cards[0][1] : id === 'all' ? x.cards[1][1] : id === 'labour' ? x.cards[0][1] : x.cards[0][1]) : 0, `${id} bars`)
}
// Three months make the quarter, four quarters the year
const card = (id, p, i) => rep(id, p).cards[i][1], y = period('year', today), inYear = (k) => periods(k, y.from, today)
for (const [id, i] of [['in', 0], ['in', 1], ['out', 0], ['out', 2], ['made', 0], ['made', 1], ['made', 2], ['made', 4], ['stops', 0], ['labour', 0], ['all', 4], ['all', 5]]) for (const k of ['month', 'quarter']) near(add(inYear(k), (p) => card(id, p, i)), card(id, y, i), `${id} ${k}`)
near(card('stops', y, 0), Math.round((down(1, y.from, today, S, now) + down(2, y.from, today, S, now)) * 10) / 10, 'stops') // same hours as the Home page, which rounds
near(card('labour', period('month', today), 0), labour('2026-12', today, S).total, 'labour')
// Filters split the whole, and names typed with other capitals or spaces are one supplier
for (const id of ['in', 'out', 'made', 'stops', 'lab']) { const o = filterOf(id, S)[2]; near(add(o, ([v]) => report(id, S, y, today, v, now).cards[id === 'lab' ? 0 : 0][1]), card(id, y, 0), 'filter ' + id) }
assert.deepEqual(filterOf('in', S)[2].map((x) => x[0]), ['ssr', 'stone co'])
// Stock at the end is the stock the app shows, and one month starts where the last one ended
const Q = S.openQ + add(S.in.filter((x) => x.date >= S.openD), (x) => x.net) - add(S.shifts.filter((x) => x.date >= S.openD), (x) => x.feed), st = S.bags.filter((b) => b.st === 'stock'), E = add(S.moves, (x) => (x.kind === 'damaged' ? -x.qty : x.qty)) - usedEmpties(S).length
for (const k of ['month', 'quarter', 'year']) { const c = rep('stock', period(k, today)).cards.map((x) => x[1]); near(c[0], Q, 'yard'); near(c[1], st.length, 'jumbos'); near(c[2], add(st, (b) => b.kg), 'weight'); near(c[3], E, 'empties') }
const t = rep('stock', y).tables, byMesh = t.find((x) => /mesh/.test(x.title)); assert.equal(byMesh.total[1], st.length); near(byMesh.total[2], add(st, (b) => b.kg), 'by mesh'); near(add(byMesh.rows, (x) => x[2]), byMesh.total[2], 'mesh rows'); for (const x of t.filter((x) => x !== byMesh)) for (let i = 1; i < x.rows.length; i++) near(x.rows[i][1], x.rows[i - 1].at(-1), x.title)
const feb = rep('stock', period('month', '2026-02-01')).tables[0]; assert.equal(feb.rows[0][1], null); assert.equal(feb.rows[0][2], 40000); assert.equal(rep('stock', period('month', '2026-01-20')).cards[0][1], null)
// With grades: every bag is in one mesh and grade, and the lab report shows L, a, b and WI
{ const Z = { ...S, grades: ['A', 'M'], bags: S.bags.map((b, i) => ({ ...b, grade: ['A', 'M', ''][i % 3], l: 98.37, a: 0.16, b: 0.76 })) }
  for (const id of ['stock', 'made', 'lab']) for (const x of report(id, Z, y, today, '', now).tables) { for (const r of x.rows) assert.equal(r.length, x.cols.length, x.title); if (x.total) assert.equal(x.total.length, x.cols.length, x.title) }
  const g = report('stock', Z, y, today, '', now).tables.find((x) => /grade/.test(x.title)); near(add(g.rows, (r) => r[2]), add(st, (b) => b.kg), 'grades'); assert.ok(g.rows.some((r) => /, A grade$/.test(r[0]))) }
// DC bags stay out of the powder, and have their own report that adds up
{ const d = (i, m, kg, x = {}) => ({ id: 'd' + i, dc: true, second: true, m, n: i, old: '', date: '2026-12-10', shift: -1, kg, mesh: 'DC', st: 'stock', grade: '', white: '', fe: '', truck: null, at: '2026-12-10T10:00:00Z', ...x }), u = (date, kind, qty, party = '') => ({ id: date + kind, date, kind, qty, party, note: '', at: date + 'T01:00:00Z' })
  const Z = { ...S, dust: [d(1, 1, 800), d(2, 2, 700), d(3, 1, 900, { second: false })], used: [u('2026-12-01', 'in', 50, 'Shree Minerals'), u('2026-12-02', 'return', 6, 'shree  minerals'), u('2026-12-05', 'swap', 4, 'Shree Minerals'), u('2026-12-06', 'scrap', 1)] }
  for (const i of [0, 1, 2]) assert.equal(report('made', Z, y, today, '', now).cards[i][1], rep('made', y).cards[i][1])
  const x = report('dust', Z, y, today, '', now); assert.deepEqual(x.cards.map((c) => c[1]), [3, 2400, 3, 50 - 6 + 4 - 1 - 2, 2]); assert.deepEqual(x.tables[2].rows, [['Shree Minerals', 50, 6, 4, 2]])
  for (const q of x.tables) { for (const r of q.rows) assert.equal(r.length, q.cols.length, q.title); if (q.total) assert.equal(q.total.length, q.cols.length, q.title) }
  assert.equal(usedEmpties(Z).length - usedEmpties(S).length, 1); assert.equal(ranges(Z.dust), 'NG(1) DC 1, 3; NG(2) DC 2') }
// Yield leaves out entries without the quartz fed
assert.equal(totals(production({ shifts: [{ date: today, shift: 0, m: 1, feed: 1000, hours: 1, kwh: '' }], bags: [{ date: today, shift: 0, m: 1, kg: 900 }, { date: today, shift: 1, m: 1, kg: 5000 }] }, today, today)).yield, 90)
// Excel file: numbers stay numbers, commas and quotes survive, nothing opens as a formula
const f = csv(['Nova Geo'], rep('out', y)); assert.ok(f.includes(`"'=Bharat, ""Tiles"""`)); assert.ok(!/(^|,)=/m.test(f)); assert.ok(!/NaN|undefined|\[object/.test(f))
for (const [id] of NAMES) assert.ok(!/NaN|undefined|Infinity|\[object/.test(csv(['x'], rep(id, y)) + csv(['x'], report(id, { ...S, in: [], out: [], shifts: [], bags: [], moves: [], stops: null, parts: null, pay: [], orders: [] }, y, today, '', now))), id)
// All dates is every period together, and the detailed list has one line for each entry under one row of headings
const A = periods('all', '2026-01-15', today)[0]; assert.equal(A.months.length, 12)
for (const id of ['in', 'out', 'made', 'stops']) near(add(periods('month', '2026-01-15', today), (p) => card(id, p, 0)), card(id, A, 0), 'all ' + id)
for (const [id, n] of [['in', S.in.length], ['out', S.out.length], ['lab', S.bags.length], ['orders', 2]]) { const L = listCsv(detailOf(rep(id, A))).split('\r\n'); assert.equal(L.length, n + 1, id); assert.ok(!/NaN|undefined|\[object|^Total/m.test(L.join('\n'))) }
assert.equal(detailOf(rep('stock', A)), null); assert.ok(detailOf(rep('labour', A)))
assert.ok(listCsv({ cols: [['E', 'text']], rows: [['371234567890'], ['12345']] }).endsWith('"=""371234567890"""\r\n12345'))
assert.equal(ranges([{ m: 2, n: 3 }, { m: 1, n: 11 }, { m: 1, n: 10 }, { m: 1, n: 14 }, { m: 1, n: 1, old: 'NG-1-0007' }]), 'NG(1) 10-11, 14; NG(2) 3; NG-1-0007'); assert.equal(ranges(), '')
console.log('reports: all tests passed')
