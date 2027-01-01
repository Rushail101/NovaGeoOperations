// Reports for a month, quarter or financial year (April to March). Pure, so they can be tested on their own.
// A report is { cards, bars, tables }. A table is { title, cols: [[heading, type]], rows, total, note, big }. Types: text, date, kg, t (kilos shown as tonnes), n, n1, pct, pp, rs.
import { labour } from './labour.js'
import { marked } from './mills.js'
import { KINDS, signed, filledUsed, sellers } from './dust.js'
import { estimate, yard as yardOf } from './feed.js'
import { byInvoice, bySupplier } from './short.js'

const p2 = (n) => String(n).padStart(2, '0'), MN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const local = (x) => { const d = new Date(x); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}` }
const sum = (a, f) => a.reduce((x, y) => x + (Number(f(y)) || 0), 0)
const fy = (y) => `FY ${y}-${p2((y + 1) % 100)}`
export const LEN = { month: 1, quarter: 3, year: 12 }

// The month, quarter or financial year that holds this date
export function period(kind, date) {
  const len = LEN[kind], y = +date.slice(0, 4), m = +date.slice(5, 7) - 1, fm = (m + 9) % 12, start = fm - (fm % len), Y = m < 3 ? y - 1 : y
  const at = (i) => { const k = 3 + start + i; return [Y + Math.floor(k / 12), k % 12] }, [a, b] = at(0), [c, d] = at(len - 1)
  const months = [...Array(len)].map((_, i) => { const [q, r] = at(i); return { key: `${q}-${p2(r + 1)}`, label: `${MN[r].slice(0, 3)} ${q}` } })
  return { kind, from: `${a}-${p2(b + 1)}-01`, to: `${c}-${p2(d + 1)}-${new Date(c, d + 1, 0).getDate()}`, months,
    label: kind === 'month' ? `${MN[b]} ${a}` : kind === 'quarter' ? `Q${start / 3 + 1} ${fy(Y)} (${MN[b].slice(0, 3)} to ${MN[d].slice(0, 3)})` : fy(Y) }
}
// Every period from the first entry until today, newest first
export function periods(kind, first, today) {
  if (kind === 'all') { const f = first > today ? today : first, months = periods('month', f, today).reverse().map((x) => x.months[0]); return [{ kind, from: f, to: today, months, label: 'All dates' }] }
  const out = []; let x = period(kind, first > today ? today : first)
  for (; x.from <= today;) { out.unshift(x); const [y, m, d] = x.to.split('-').map(Number); x = period(kind, local(new Date(y, m - 1, d + 1))) }
  return out
}
export const firstDate = (S, today) => [...S.in, ...S.out, ...S.shifts, ...S.bags, ...(S.dust || []), ...(S.used || []), ...S.moves, ...S.brk, ...(S.parts || []).flatMap((x) => x.mv), ...(S.stops || []).map((x) => ({ date: local(x.from) }))].reduce((a, x) => (x.date < a ? x.date : a), today)

// ---------- shared arithmetic ----------
// Yield only counts entries where the quartz fed was entered, otherwise it comes out too high
export function production(S, from, to, mill) {
  const e = new Map(), k = (x) => `${x.date}|${x.shift}|${x.m}`, ok = (x) => x.date >= from && x.date <= to && (!mill || x.m === +mill)
  const get = (x) => e.get(k(x)) || e.set(k(x), { date: x.date, shift: x.shift, m: x.m, op: '', hours: 0, feed: 0, kwh: '', kg: 0, n: 0, own: 0 }).get(k(x))
  for (const x of S.shifts) if (ok(x)) Object.assign(get(x), { op: x.op, hours: x.hours, feed: x.feed, kwh: x.kwh })
  for (const b of S.bags) if (ok(b)) { const x = get(b); x.kg += b.kg; x.n++; if (!b.old) x.own += b.kg }
  for (const x of e.values()) { x.est = !(x.feed > 0); x.fed = x.est ? estimate(S, x.own) : x.feed }
  return [...e.values()].sort((a, b) => a.date.localeCompare(b.date) || a.shift - b.shift || a.m - b.m)
}
export function totals(l) {
  const f = l.filter((x) => x.feed > 0), p = l.filter((x) => x.kwh !== '' && x.kg > 0), fed = sum(f, (x) => x.feed), pk = sum(p, (x) => x.kg)
  return { kg: sum(l, (x) => x.kg), n: sum(l, (x) => x.n), feed: fed, fed: sum(l, (x) => x.fed), est: sum(l, (x) => x.est && x.fed), hours: sum(l, (x) => x.hours), kwh: sum(l, (x) => x.kwh), yield: fed ? (sum(f, (x) => x.kg) / fed) * 100 : null, unit: pk ? sum(p, (x) => x.kwh) / (pk / 1000) : null }
}
// Jumbos filled before the first count of empty bags are not taken off it
export const usedEmpties = (S) => { const f = S.moves[0]; return f ? [...S.bags.filter((b) => !/small bag$/.test(b.mesh)), ...(S.dust || []).filter((b) => !b.second)].filter((b) => b.date > f.date || (b.date === f.date && b.at >= f.at)) : [] }
// Stops marked on the Ball mills page, cut to the dates, and what the shift entries say beyond them. Together the same hours as down()
export function stopList(S, from, to, today, mill, now = Date.now()) {
  const out = [], a = +new Date(from + 'T00:00'), [y, m, d] = to.split('-').map(Number), z = Math.min(now, +new Date(y, m - 1, d + 1))
  for (const s of S.stops || []) { if (mill && s.m !== +mill) continue; const h = (Math.min(z, s.to ? +new Date(s.to) : now) - Math.max(a, +new Date(s.from))) / 36e5; if (h > 0) out.push({ date: local(Math.max(a, +new Date(s.from))), m: s.m, why: s.why, note: s.note, h, from: s.from, to: s.to }) }
  const typed = new Map()
  for (const x of S.shifts) if (x.down > 0 && x.date >= from && x.date <= to && (!mill || x.m === +mill)) { const k = `${x.date}|${x.m}`; (typed.get(k) || typed.set(k, []).get(k)).push(x) }
  for (const l of typed.values()) { const h = sum(l, (x) => x.down) - marked(S.stops, l[0].m, l[0].date, now); if (h > 0.01) out.push({ date: l[0].date, m: l[0].m, why: [...new Set(l.map((x) => x.why).filter(Boolean))].join(', ') || 'No reason entered', note: 'From the shift entry', h, from: null, to: null }) }
  return out.sort((x, w) => x.date.localeCompare(w.date))
}
const groupBy = (l, f) => { const m = new Map(); for (const x of l) { const n = String(f(x) || 'Not entered').trim(), k = n.toLowerCase(); (m.get(k) || m.set(k, { name: n, l: [] }).get(k)).l.push(x) } return [...m.values()] }
// NG(1) 10-14, 17; NG(2) 3
export const ranges = (l = []) => [...groupBy(l.filter((b) => !b.old), (b) => `NG(${b.m})${b.dc ? ' DC' : ''}`).sort((a, b) => a.name.localeCompare(b.name)).map((g) => { const out = []; for (const n of g.l.map((b) => b.n).sort((a, b) => a - b)) { const z = out.at(-1); if (z && n === z[1] + 1) z[1] = n; else out.push([n, n]) } return `${g.name} ${out.map(([a, b]) => (a === b ? a : `${a}-${b}`)).join(', ')}` }), ...l.filter((b) => b.old).map((b) => b.old)].join('; ')
const has = (v, f) => !f || String(v || '').trim().toLowerCase() === f
const uniq = (l) => groupBy(l.filter(Boolean), (x) => x).map((x) => x.name).sort((a, b) => a.localeCompare(b))

export const NAMES = [['all', 'Overview'], ['in', 'Trucks in'], ['out', 'Trucks out'], ['made', 'Production'], ['stock', 'Stock'], ['orders', 'Orders'], ['lab', 'Jumbo bags and lab'], ['dust', 'DC bags and second-hand bags'], ['stops', 'Mill stops'], ['parts', 'Spare parts'], ['labour', 'Labour']]
const BOTH = [['1', 'Mill 1'], ['2', 'Mill 2']]
// What a report can be narrowed to: [label, "everything" label, [[value, text]]]
export function filterOf(id, S) {
  const l = (a) => uniq(a).map((x) => [x.toLowerCase(), x])
  return { in: ['Supplier', 'All suppliers', l(S.in.map((x) => x.sup))], out: ['Customer', 'All customers', l(S.out.map((x) => cust(S, x)))], made: ['Mill', 'Both mills', BOTH], stops: ['Mill', 'Both mills', BOTH], lab: ['Mesh size', 'All sizes', l(S.bags.map((x) => x.mesh))], parts: ['Part', 'All parts', l((S.parts || []).map((x) => x.name))] }[id] || null
}
// Mesh and grade together. Without grades it is just the mesh.
const kindOf = (b) => (b.grade ? `${b.mesh}, ${b.grade} grade` : b.mesh)
const order = (S, x) => S.orders.find((o) => o.id === x.order), cust = (S, x) => order(S, x)?.cust || ''

export function report(id, S, P, today, f = '', now = Date.now()) {
  const end = P.to > today ? today : P.to, inside = (x) => x.date >= P.from && x.date <= end, month = P.kind === 'month'
  // One line per day in a month, one per month in a quarter or year
  const steps = (dates) => (month ? [...new Set(dates)].sort().map((d) => ({ key: d, label: d, of: (l) => l.filter((x) => x.date === d), from: d, to: d }))
    : P.months.filter((x) => x.key <= end.slice(0, 7)).map((x) => ({ key: x.key, label: x.label, of: (l) => l.filter((y) => y.date.slice(0, 7) === x.key), from: x.key + '-01', to: x.key + '-31' })))
  const by = month ? 'Day by day' : 'Month by month', first = month ? ['Date', 'date'] : ['Month', 'text']
  const bars = (title, l, v) => ({ title, months: !month, items: month ? [...Array(+end.slice(8))].map((_, i) => { const d = `${end.slice(0, 8)}${p2(i + 1)}`; return { label: String(i + 1), v: v(l.filter((x) => x.date === d)) } }) : steps().map((s) => ({ label: s.label.slice(0, 3), v: v(s.of(l)) })) })
  const w = new Map(), n = new Map(); for (const b of [...S.bags, ...(S.dust || [])]) if (b.truck) { w.set(b.truck, (w.get(b.truck) || 0) + b.kg); n.set(b.truck, (n.get(b.truck) || 0) + 1) }
  const load = (x) => w.get(x.id) ?? x.net

  if (id === 'all') {
    const I = S.in.filter(inside), O = S.out.filter(inside), M = production(S, P.from, end), T = totals(M), D = stopList(S, P.from, end, today, '', now), pay = S.pay && !S.hidePay
    const cost = pay ? P.months.filter((x) => x.key <= end.slice(0, 7)).map((x) => ({ key: x.key, c: labour(x.key, today, S) })) : [], C = sum(cost, (x) => x.c.total)
    const rows = steps([...I, ...O, ...M, ...(month ? [] : D)].map((x) => x.date)).map((s) => { const i = s.of(I), o = s.of(O), t = totals(s.of(M)); return [s.label, i.length, sum(i, (x) => x.net), t.fed, t.n, t.kg, t.yield, o.length, sum(o, load), ...(month ? [] : [sum(stopList(S, s.from, s.to > end ? end : s.to, today, '', now), (x) => x.h), ...(pay ? [cost.find((x) => x.key === s.key)?.c.total ?? 0] : [])])] })
    const DB = (S.dust || []).filter(inside)
    return { cards: [['Quartz received', sum(I, (x) => x.net), 't', `${I.length} truck${I.length === 1 ? '' : 's'}`], ['Powder made', T.kg, 't', `${T.n} jumbo${T.n === 1 ? '' : 's'}`], ...(DB.length ? [['Dust in DC bags', sum(DB, (b) => b.kg), 't', `${DB.length} bag${DB.length === 1 ? '' : 's'}`]] : []), ['Sent out', sum(O, load), 't', `${O.length} truck${O.length === 1 ? '' : 's'}`], ['Yield', T.yield, 'pct', T.feed ? 'where the quartz fed was entered' : 'No quartz fed is entered'], ['Mills down', sum(D, (x) => x.h), 'h', 'both mills added'], ...(pay ? [['Labour cost', C, 'rs', T.kg ? `₹${Math.round(C / (T.kg / 1000)).toLocaleString('en-IN')} a tonne made` : 'No bags filled']] : [])],
      bars: bars('Powder made, tonnes', M, (l) => sum(l, (x) => x.kg)),
      tables: [{ title: by, cols: [first, ['Trucks in', 'n'], ['Quartz in (t)', 't'], ['Fed (t)', 't'], ['Jumbos', 'n'], ['Made (t)', 't'], ['Yield', 'pct'], ['Trucks out', 'n'], ['Sent (t)', 't'], ...(month ? [] : [['Down (h)', 'n1'], ...(pay ? [['Labour (₹)', 'rs']] : [])])], rows, total: ['Total', I.length, sum(I, (x) => x.net), T.fed, T.n, T.kg, T.yield, O.length, sum(O, load), ...(month ? [] : [sum(D, (x) => x.h), ...(pay ? [C] : [])])] }] }
  }
  if (id === 'in') {
    const l = S.in.filter((x) => inside(x) && has(x.sup, f)), kg = sum(l, (x) => x.net), inv = byInvoice(S.in).filter((r) => r.bill && inside(r) && has(r.sup, f)), sp = bySupplier(inv), d = sum(inv, (r) => r.diff), b = sum(inv, (r) => r.bill)
    return { cards: [['Quartz received', kg, 't'], ['Trucks', l.length, 'n'], ['Average truck', l.length ? kg / l.length : null, 't'], ['Against invoices', b ? d : null, 'gap', b ? `${inv.length} invoice${inv.length === 1 ? '' : 's'} compared` : 'No invoice weights entered']],
      bars: bars('Quartz received, tonnes', l, (a) => sum(a, (x) => x.net)),
      tables: [{ title: 'By supplier', cols: [['Supplier', 'text'], ['Trucks', 'n'], ['Received (t)', 't'], ['Share', 'pct'], ['Short or extra on invoices (kg)', 'diff']], rows: groupBy(l, (x) => x.sup).map((g) => [g.name, g.l.length, sum(g.l, (x) => x.net), (sum(g.l, (x) => x.net) / kg) * 100, sp.find((s) => String(s.sup).trim().toLowerCase() === g.name.toLowerCase())?.diff ?? null]).sort((x, y) => y[2] - x[2]), total: ['Total', l.length, kg, kg ? 100 : null, b ? d : null], note: 'An invoice is counted on the date of its last truck.' },
        { title: by, cols: [first, ['Trucks', 'n'], ['Received (t)', 't']], rows: steps(l.map((x) => x.date)).map((s) => [s.label, s.of(l).length, sum(s.of(l), (x) => x.net)]), total: ['Total', l.length, kg] },
        { title: 'Every truck', big: true, cols: [['Date', 'date'], ['Vehicle', 'text'], ['Supplier', 'text'], ['Gross (kg)', 'kg'], ['Tare (kg)', 'kg'], ['Net (kg)', 'kg'], ['Invoice', 'text'], ['Invoice weight (kg)', 'kg']], rows: l.map((x) => [x.date, { v: x.veh, a: 'truck', i: x.id }, x.sup, x.gross, x.tare, x.net, x.inv, x.bill === '' ? null : x.bill]), total: ['Total', '', '', sum(l, (x) => x.gross), sum(l, (x) => x.tare), kg, '', null] }] }
  }
  if (id === 'out') {
    const bags = new Map(); for (const b of [...S.bags, ...(S.dust || [])]) if (b.truck) (bags.get(b.truck) || bags.set(b.truck, []).get(b.truck)).push(b)
    const l = S.out.filter((x) => inside(x) && has(cust(S, x), f)), kg = sum(l, load), J = sum(l, (x) => n.get(x.id))
    const g = (title, h, fn) => ({ title, cols: [[h, 'text'], ['Trucks', 'n'], ['Jumbos', 'n'], ['Sent (t)', 't'], ['Share', 'pct']], rows: groupBy(l, fn).map((q) => [q.name, q.l.length, sum(q.l, (x) => n.get(x.id)), sum(q.l, load), (sum(q.l, load) / kg) * 100]).sort((x, y) => y[3] - x[3]), total: ['Total', l.length, J, kg, kg ? 100 : null] })
    return { cards: [['Sent out', kg, 't'], ['Trucks', l.length, 'n'], ['Jumbos', J, 'n'], ['Average truck', l.length ? kg / l.length : null, 't']], bars: bars('Sent out, tonnes', l, (a) => sum(a, load)),
      tables: [g('By customer', 'Customer', (x) => cust(S, x)), g('By mesh size', 'Mesh size', (x) => order(S, x)?.mesh),
        { title: by, cols: [first, ['Trucks', 'n'], ['Jumbos', 'n'], ['Sent (t)', 't']], rows: steps(l.map((x) => x.date)).map((s) => [s.label, s.of(l).length, sum(s.of(l), (x) => n.get(x.id)), sum(s.of(l), load)]), total: ['Total', l.length, J, kg] },
        { title: 'Every truck', big: true, note: 'Sent is the bag weights added up, or the weighbridge net if the truck went without numbered bags.', cols: [['Date', 'date'], ['Vehicle', 'text'], ['Customer', 'text'], ['Order', 'text'], ['Mesh', 'text'], ['Jumbos', 'n'], ['Sent (kg)', 'kg'], ['Gross (kg)', 'kg'], ['Tare (kg)', 'kg'], ['Weighbridge net (kg)', 'kg'], ['Invoice', 'text'], ['E-way bill', 'text'], ['Transit pass', 'text'], ['Bag numbers', 'text']], rows: l.map((x) => [x.date, { v: x.veh, a: 'truck', i: x.id }, cust(S, x), order(S, x)?.no || '', order(S, x)?.mesh || '', n.get(x.id) || 0, load(x), x.gross, x.tare, x.net, x.inv, x.eway, x.pass, ranges(bags.get(x.id))]), total: ['Total', '', '', '', '', J, kg, sum(l, (x) => x.gross), sum(l, (x) => x.tare), sum(l, (x) => x.net), '', '', '', ''] }] }
  }
  if (id === 'made') {
    const l = production(S, P.from, end, f), T = totals(l), line = (name, a) => { const t = totals(a); return [name, t.n, t.kg, t.fed, t.yield, t.hours, t.kwh || null, t.unit] }, C = [['Jumbos', 'n'], ['Made (t)', 't'], ['Fed (t)', 't'], ['Yield', 'pct'], ['Run hours', 'n1'], ['Units (kWh)', 'n'], ['Units a tonne', 'n1']], total = line('Total', l)
    const bg = S.bags.filter((b) => inside(b) && (!f || b.m === +f))
    return { cards: [['Powder made', T.kg, 't'], ['Jumbos filled', T.n, 'n'], ['Quartz fed', T.fed, 't', T.est ? (T.feed ? 'partly estimated' : 'estimated from the jumbos') : ''], ['Yield', T.yield, 'pct'], ['Run hours', T.hours, 'n1'], ['Units a tonne', T.unit, 'n1']], bars: bars('Powder made, tonnes', l, (a) => sum(a, (x) => x.kg)),
      tables: [{ title: 'By mill', cols: [['Mill', 'text'], ...C], rows: [1, 2].filter((m) => l.some((x) => x.m === m)).map((m) => line(`Mill ${m}`, l.filter((x) => x.m === m))), total, note: 'Yield counts only entries where the quartz fed was entered.' + (T.est ? ` ${(T.est / 1000).toLocaleString('en-IN', { maximumFractionDigits: 1 })} t of the quartz fed is estimated from the jumbos with ${S.loss}% loss.` : '') + ((S.dust || []).some((b) => inside(b) && (!f || b.m === +f)) ? ' DC bags are not in this report. They have their own.' : '') },
        { title: 'By operator or crew', cols: [['Operator', 'text'], ...C], rows: groupBy(l, (x) => x.op).map((g) => line(g.name, g.l)).sort((a, b) => b[2] - a[2]), total },
        { title: S.grades ? 'By mesh size and grade' : 'By mesh size', cols: [[S.grades ? 'Mesh and grade' : 'Mesh size', 'text'], ['Jumbos', 'n'], ['Made (t)', 't'], ['Share', 'pct']], rows: groupBy(bg, kindOf).map((g) => [g.name, g.l.length, sum(g.l, (b) => b.kg), (sum(g.l, (b) => b.kg) / T.kg) * 100]).sort((a, b) => b[2] - a[2]), total: ['Total', T.n, T.kg, T.kg ? 100 : null] },
        { title: by, cols: [first, ...C], rows: steps(l.map((x) => x.date)).map((s) => line(s.label, s.of(l))), total },
        { title: 'Every entry', big: true, cols: [['Date', 'date'], ['Shift', 'text'], ['Mill', 'n'], ['Operator', 'text'], ['Jumbos', 'n'], ['Made (kg)', 'kg'], ['Fed (kg)', 'kg'], ...(T.est ? [['Fed is', 'text']] : []), ['Yield', 'pct'], ['Run hours', 'n1'], ['Units (kWh)', 'n']], rows: l.map((x) => [x.date, x.shift === -1 ? 'Whole day' : S.shiftNames[x.shift] ?? 'Shift', x.m, x.op, x.n, x.kg, x.fed, ...(T.est ? [x.fed ? (x.est ? 'estimated' : 'entered') : ''] : []), x.feed ? (x.kg / x.feed) * 100 : null, x.hours, x.kwh === '' ? null : x.kwh]), total: ['Total', '', null, '', T.n, T.kg, T.fed, ...(T.est ? [''] : []), T.yield, T.hours, T.kwh || null] }] }
  }
  if (id === 'stock') {
    const next = P.kind === 'month' ? [{ label: P.label, from: P.from, to: end }] : steps().map((s) => ({ label: s.label, from: s.from, to: s.to > end ? end : s.to })), H = ['Period', 'text']
    const flow = (list, start) => { const q = (a, z) => list.filter((x) => (!a || x.date >= a) && (!z || x.date < z)); return (a, z) => ({ open: start === null || a < start ? null : sum(q('', a), (x) => x.v), l: list.filter((x) => x.date >= a && x.date <= z) }) }
    const table = (title, fl, kinds, type, note) => { const row = (label, a, z) => { const r = fl(a, z), s = sum(r.l, (x) => x.v); return [label, r.open, ...kinds.map((k) => { const v = sum(r.l.filter((x) => x.k === k[0]), (x) => x.v); return k[2] ? -v : v }), r.open === null ? (r.l.some((x) => x.k === 'open') ? s : null) : r.open + s] }; const rows = next.map((x) => row(x.label, x.from, x.to)); return { title, note, cols: [H, ['At the start', type], ...kinds.map((k) => [k[1], type]), ['At the end', type]], rows, total: month ? null : row('Total', P.from, end) } }
    // The yard count: anything before it is already in the counted weight
    const cnt = S.openQ > 0 && S.openD
    const yard = yardOf(S).ev.map((x) => (x.date ? x : { ...x, date: '0000' })), fixed = yard.some((x) => x.k === 'count' && inside(x)), est = yard.some((x) => x.est && inside(x))
    const mv = S.moves[0], outOf = new Map(S.out.map((x) => [x.id, x.date]))
    const full = (v) => [...S.bags.map((b) => ({ date: b.date, k: 'made', v: v(b) })), ...S.bags.filter((b) => b.truck && outOf.has(b.truck)).map((b) => ({ date: outOf.get(b.truck), k: 'sent', v: -v(b) }))]
    const empty = mv ? [...S.moves.map((x, i) => ({ date: x.date, k: i ? x.kind : 'open', v: x.kind === 'damaged' ? -x.qty : x.qty })), ...usedEmpties(S).map((b) => ({ date: b.date, k: 'fill', v: -1 }))] : []
    const q = flow(yard, cnt ? S.openD : ''), j = flow(full(() => 1), ''), e = flow(empty, mv ? mv.date : null), last = (t) => (month ? t.rows[0] : t.total).at(-1)
    const A = table('Quartz in the yard (t)', q, [...(cnt && S.openD >= P.from && S.openD <= end ? [['open', 'Counted']] : []), ['in', 'Received'], ['fed', 'Fed to the mills', 1], ...(fixed ? [['count', 'Put right by a count']] : [])], 't', (est ? 'Quartz fed is estimated from the jumbos where it was not entered. ' : '') + (cnt ? `The yard was counted on the morning of ${S.openD.split('-').reverse().join('/')}. Trucks and feed before that date are part of the count and are not shown.` : ''))
    const B = table('Filled jumbos', j, [['made', 'Filled'], ['sent', 'Sent', 1]], 'n'), K = table('Filled jumbos by weight (t)', flow(full((b) => b.kg), ''), [['made', 'Filled'], ['sent', 'Sent', 1]], 't')
    const E = table('Empty jumbo bags', e, [...(mv && inside(mv) ? [['open', 'First count']] : []), ['in', 'Received'], ['fill', 'Filled', 1], ['damaged', 'Damaged', 1], ['fix', 'Corrections']], 'n', mv ? '' : 'The empty bags have not been counted yet. Enter them under Stock.')
    const there = S.bags.filter((b) => b.date <= end && !(b.truck && outOf.has(b.truck) && outOf.get(b.truck) <= end)), G = { title: S.grades ? 'Filled jumbos by mesh and grade, at the end' : 'Filled jumbos by mesh, at the end', cols: [[S.grades ? 'Mesh and grade' : 'Mesh size', 'text'], ['Jumbos', 'n'], ['Weight (t)', 't']], rows: groupBy(there, kindOf).map((g) => [g.name, g.l.length, sum(g.l, (b) => b.kg)]).sort((a, b) => a[0].localeCompare(b[0], 'en', { numeric: true })), total: ['Total', there.length, sum(there, (b) => b.kg)] }
    return { cards: [['Quartz in the yard', last(A), 't', 'at the end'], ['Filled jumbos', last(B), 'n', 'at the end'], ['Their weight', last(K), 't', 'at the end'], ['Empty bags', last(E), 'n', 'at the end']], tables: [A, B, K, G, E] }
  }
  if (id === 'orders') {
    const O = S.out.filter(inside), rows = S.orders.map((o) => { const t = S.out.filter((x) => x.order === o.id), a = sum(t.filter((x) => x.date <= end), load), i = O.filter((x) => x.order === o.id); return { o, all: a, i, now: sum(i, load), left: o.closed ? 0 : Math.max(0, o.kg - a) } }).filter((r) => r.i.length || (local(r.o.at) <= end && r.left > 0) || (local(r.o.at) >= P.from && local(r.o.at) <= end))
    const kg = sum(rows, (r) => r.now), nw = rows.filter((r) => local(r.o.at) >= P.from && local(r.o.at) <= end)
    return { cards: [['Sent on orders', kg, 't'], ['Still to send', sum(rows, (r) => r.left), 't', 'at the end'], ['New orders', nw.length, 'n', `${(sum(nw, (r) => r.o.kg) / 1000).toLocaleString('en-IN', { maximumFractionDigits: 1 })} t`]], bars: bars('Sent on orders, tonnes', O, (a) => sum(a, load)),
      tables: [{ title: 'Every order', cols: [['Order', 'text'], ['Customer', 'text'], ['Mesh', 'text'], ['Due', 'date'], ['Ordered (t)', 't'], ['Trucks', 'n'], ['Sent in this period (t)', 't'], ['Sent so far (t)', 't'], ['Still to send (t)', 't']], rows: rows.map((r) => [r.o.no, r.o.cust, r.o.mesh, r.o.due || null, r.o.kg, r.i.length, r.now, r.all, r.left]), total: ['Total', '', '', null, sum(rows, (r) => r.o.kg), sum(rows, (r) => r.i.length), kg, sum(rows, (r) => r.all), sum(rows, (r) => r.left)], note: 'Orders open, added or sent on in this period. A closed order has nothing left to send.' }] }
  }
  if (id === 'dust') {
    const l = (S.dust || []).filter(inside), at = new Map(S.out.map((x) => [x.id, x])), gone = ((S.dust || []).filter((b) => b.truck && at.has(b.truck) && inside(at.get(b.truck)))), there = (S.dust || []).filter((b) => b.date <= end && !(b.truck && at.has(b.truck) && at.get(b.truck).date <= end)), U = (S.used || []).filter(inside)
    const fill = filledUsed(S), upTo = (S.used || []).filter((x) => x.date <= end), empty = sum(upTo, signed) - fill.filter((b) => b.date <= end).length, kgs = (a) => sum(a, (b) => b.kg), own = sellers({ used: upTo }), now = (b) => ({ stock: 'In stock', hold: 'Set aside', sent: 'Sent' }[b.st] || b.st)
    return { cards: [['DC bags filled', l.length, 'n'], ['Dust in them', kgs(l), 't'], ['DC bags in stock', there.length, 'n', `${(kgs(there) / 1000).toLocaleString('en-IN', { maximumFractionDigits: 2 })} t at the end`], ['Second-hand bags left', empty, 'n', 'at the end'], ['Replacements owed', sum(own, (x) => Math.max(0, x.owed)), 'n', 'at the end']], bars: bars('Dust collected, tonnes', l, kgs),
      tables: [{ title: 'DC bags by mill', cols: [['Mill', 'text'], ['Filled', 'n'], ['Filled (t)', 't'], ['Sent', 'n'], ['Sent (t)', 't'], ['In stock at the end', 'n'], ['In stock (t)', 't']], rows: [1, 2].map((m) => { const q = (a) => a.filter((b) => b.m === m); return [`Mill ${m}`, q(l).length, kgs(q(l)), q(gone).length, kgs(q(gone)), q(there).length, kgs(q(there))] }), total: ['Total', l.length, kgs(l), gone.length, kgs(gone), there.length, kgs(there)] },
        { title: by, cols: [first, ['DC bags', 'n'], ['Filled (t)', 't']], rows: steps(l.map((x) => x.date)).map((s) => [s.label, s.of(l).length, kgs(s.of(l))]), total: ['Total', l.length, kgs(l)] },
        { title: 'Second-hand bags by seller', cols: [['Seller', 'text'], ['Bought', 'n'], ['Returned', 'n'], ['Replaced', 'n'], ['Still owed at the end', 'n']], rows: own.map((x) => { const q = (k) => sum(U.filter((y) => y.kind === k && y.party.trim().toLowerCase().replace(/\s+/g, ' ') === x.name.toLowerCase().replace(/\s+/g, ' ')), (y) => y.qty); return [x.name, q('in'), q('return'), q('swap'), Math.max(0, x.owed)] }), total: null },
        { title: 'Second-hand bags, every entry', cols: [['Date', 'date'], ['What', 'text'], ['Seller', 'text'], ['Bags', 'n'], ['Note', 'text']], rows: U.map((x) => [x.date, x.kind === 'fix' ? 'Count correction' : KINDS[x.kind], x.party, signed(x), x.note]), total: null },
        { title: 'Every DC bag', big: true, cols: [['Date', 'date'], ['Bag', 'text'], ['Weight (kg)', 'kg'], ['Filled in', 'text'], ['Now', 'text']], rows: l.map((b) => [b.date, { v: `NG(${b.m}) DC ${b.n}`, a: 'bag', i: b.id }, b.kg, b.second ? 'Second-hand bag' : 'New jumbo', now(b)]), total: null }] }
  }
  if (id === 'lab') {
    const l = S.bags.filter((b) => inside(b) && has(b.mesh, f)), avg = (a, k) => { const v = a.filter((b) => b[k] !== ''); return v.length ? sum(v, (b) => b[k]) / v.length : null }, done = l.filter((b) => b.white !== '' || b.fe !== ''), hold = l.filter((b) => b.st === 'hold')
    const fe = !S.grades || l.some((b) => b.fe !== ''), V = [...(S.grades ? [['l', 'L'], ['a', 'a'], ['b', 'b']] : []), ['white', S.grades ? 'WI' : 'Whiteness'], ...(fe ? [['fe', 'Fe₂O₃ %']] : [])], ty = (k) => (k === 'fe' ? 'n3' : 'n2'), val = (b, k) => (b[k] === '' || b[k] == null ? null : b[k]), avg1 = (a, k) => avg(a.filter((b) => val(b, k) !== null), k)
    const line = (n, a) => [n, a.length, a.filter((b) => b.white !== '' || b.fe !== '').length, ...V.map(([k]) => avg1(a, k)), a.filter((b) => b.st === 'hold').length], C = [['Bags', 'n'], ['Tested', 'n'], ...V.map(([k, t]) => [t, ty(k)]), ['Set aside now', 'n']], total = line('Total', l)
    return { cards: [['Bags tested', done.length, 'n', `of ${l.length} filled`], [S.grades ? 'Average WI' : 'Average whiteness', avg(l, 'white'), 'n2'], ...(fe ? [['Average Fe₂O₃ %', avg(l, 'fe'), 'n3']] : []), ['Set aside now', hold.length, 'n']],
      tables: [{ title: S.grades ? 'By mesh size and grade' : 'By mesh size', cols: [[S.grades ? 'Mesh and grade' : 'Mesh size', 'text'], ...C], rows: groupBy(l, kindOf).map((g) => line(g.name, g.l)), total, note: 'By the date the bag was filled.' }, { title: 'By mill', cols: [['Mill', 'text'], ...C], rows: [1, 2].map((m) => [m, l.filter((b) => b.m === m)]).filter((x) => x[1].length).map(([m, a]) => line(`Mill ${m}`, a)), total }, { title: by, cols: [first, ...C], rows: steps(l.map((x) => x.date)).map((s) => line(s.label, s.of(l))), total },
        { title: 'Every bag', big: true, cols: [['Date', 'date'], ['Bag', 'text'], ['Mesh', 'text'], ...(S.grades ? [['Grade', 'text']] : []), ['Weight (kg)', 'kg'], ...V.map(([k, t]) => [t, ty(k)]), ['Now', 'text']], rows: l.map((b) => [b.date, { v: b.old || `NG(${b.m}) ${b.n}`, a: 'bag', i: b.id }, b.mesh, ...(S.grades ? [b.grade || ''] : []), b.kg, ...V.map(([k]) => val(b, k)), { stock: 'In stock', hold: 'Set aside', sent: 'Sent' }[b.st] || b.st]), total: null }] }
  }
  if (id === 'stops') {
    const l = stopList(S, P.from, end, today, f, now), h = (a) => sum(a, (x) => x.h), m = (k) => l.filter((x) => x.m === k)
    // A stop that runs over several months is split between them
    const line = (s) => { const a = stopList(S, s.from, s.to > end ? end : s.to, today, f, now); return [s.label, a.length, h(a.filter((x) => x.m === 1)), h(a.filter((x) => x.m === 2)), h(a)] }
    return { cards: [['Mills down', h(l), 'h', f ? `mill ${f}` : 'both mills added'], ...(f ? [] : [['Mill 1', h(m(1)), 'h'], ['Mill 2', h(m(2)), 'h']]), ['Stops', l.length, 'n']],
      tables: [{ title: 'By reason', cols: [['Reason', 'text'], ['Stops', 'n'], ['Hours', 'n1'], ['Share', 'pct']], rows: groupBy(l, (x) => x.why).map((g) => [g.name, g.l.length, h(g.l), (h(g.l) / h(l)) * 100]).sort((a, b) => b[2] - a[2]), total: ['Total', l.length, h(l), l.length ? 100 : null] },
        ...(month ? [] : [{ title: by, cols: [first, ['Stops', 'n'], ['Mill 1 (h)', 'n1'], ['Mill 2 (h)', 'n1'], ['Both (h)', 'n1']], rows: steps().map(line), total: ['Total', null, h(m(1)), h(m(2)), h(l)], note: 'A stop that runs into the next month shows in both, with the hours of each.' }]),
        { title: 'Every stop', big: true, cols: [['Date', 'date'], ['Mill', 'n'], ['Reason', 'text'], ['Stopped', 'at'], ['Started again', 'at'], ['Hours in this period', 'n1'], ['Note', 'text']], rows: l.map((x) => [x.date, x.m, x.why, x.from, x.from && !x.to ? 'Still down' : x.to, x.h, x.note]), total: ['Total', null, '', null, null, h(l), ''] }] }
  }
  if (id === 'parts') {
    const l = (S.parts || []).filter((x) => has(x.name, f)).flatMap((x) => x.mv.filter(inside).map((y) => ({ ...y, x }))).sort((a, b) => a.date.localeCompare(b.date)), q = (a, k) => sum(a.filter((y) => y.kind === k), (y) => y.qty)
    const ids = new Set(l.map((y) => y.x.id)), bal = (x) => sum(x.mv.filter((y) => y.date <= end), (y) => (y.kind === 'used' ? -y.qty : y.qty))
    return { cards: [['Parts bought or used', ids.size, 'n'], ['Purchases', l.filter((y) => y.kind === 'in').length, 'n'], ['Times used', l.filter((y) => y.kind === 'used').length, 'n']],
      tables: [{ title: 'By part', cols: [['Part', 'text'], ['Counted in', 'text'], ['Bought', 'n2'], ['Used on mill 1', 'n2'], ['Used on mill 2', 'n2'], ['Used, all', 'n2'], ['Corrections', 'n2'], ['Left at the end', 'n2']], rows: (S.parts || []).filter((x) => ids.has(x.id)).sort((a, b) => a.name.localeCompare(b.name)).map((x) => { const a = l.filter((y) => y.x.id === x.id); return [x.name, x.unit, q(a, 'in'), q(a.filter((y) => y.m === 1), 'used'), q(a.filter((y) => y.m === 2), 'used'), q(a, 'used'), q(a, 'fix'), bal(x)] }), total: null },
        { title: 'Every entry', big: true, cols: [['Date', 'date'], ['Part', 'text'], ['What', 'text'], ['How many', 'n2'], ['Unit', 'text'], ['Mill', 'n'], ['Note', 'text']], rows: l.map((y) => [y.date, y.x.name, { in: 'Bought', used: 'Used', fix: 'Count correction' }[y.kind], y.qty, y.x.unit, y.m || null, y.note]), total: null }] }
  }
  if (id === 'labour') {
    const W = { operating: 'Operating', breaking: 'Breaking', other: 'Other work' }, L = P.months.filter((x) => x.key <= end.slice(0, 7)).map((x) => ({ ...x, c: labour(x.key, today, S) })), all = L.flatMap((x) => x.c.rows), cost = sum(L, (x) => x.c.total), made = sum(L, (x) => x.c.made), per = (c, m) => (m ? c / (m / 1000) : null)
    const line = (n, a) => { const c = sum(a, (x) => x.c.total), m = sum(a, (x) => x.c.made); return [n, sum(a, (x) => x.c.by.operating), sum(a, (x) => x.c.by.breaking), sum(a, (x) => x.c.by.other), c, m, per(c, m)] }
    const un = groupBy(L.flatMap((x) => x.c.unpaid), (u) => `${u.who || 'entries without a name'} (${W[u.work].toLowerCase()})`)
    return { cards: [['Labour cost', cost, 'rs'], ['A tonne of powder', per(cost, made), 'rs'], ['Powder made', made, 't']], bars: month ? null : { title: 'Labour cost, ₹', money: true, items: L.map((x) => ({ label: x.label.slice(0, 3), v: x.c.total })) },
      warn: un.length ? `No pay is set for ${un.map((g) => `${g.name}, ${(sum(g.l, (u) => u.kg) / 1000).toLocaleString('en-IN', { maximumFractionDigits: 1 })} t`).join('; ')}. This is not in the cost.` : '',
      tables: [{ title: 'Who earned what', cols: [['Name', 'text'], ['Work', 'text'], ['Paid', 'text'], ['Tonnes', 't'], ['Days', 'n'], ['Earned (₹)', 'rs']], rows: groupBy(all, (r) => `${r.who}|${r.work}|${r.basis}`).map(({ l }) => [l[0].who, W[l[0].work], l[0].basis === 'tonne' ? 'Per tonne' : 'Salary', l[0].basis === 'tonne' ? sum(l, (r) => r.kg) : null, l[0].basis === 'month' ? sum(l, (r) => r.days) : null, sum(l, (r) => r.amount)]).sort((a, b) => b[5] - a[5]), total: ['Total', '', '', null, null, cost] },
        ...(month ? [] : [{ title: by, cols: [first, ['Operating (₹)', 'rs'], ['Breaking (₹)', 'rs'], ['Other (₹)', 'rs'], ['Total (₹)', 'rs'], ['Made (t)', 't'], ['₹ a tonne', 'rs']], rows: L.map((x) => line(x.label, [x])), total: line('Total', L) }])] }
  }
}

// ---------- the file for Excel ----------
const plain = (v, t) => (v && typeof v === 'object' ? v.v : v == null || v === '' ? '' : t === 'at' && /^\d{4}-/.test(v) ? `${local(v)} ${new Date(v).toTimeString().slice(0, 5)}` : t === 't' ? Math.round(v) / 1000 : typeof v === 'number' ? Math.round(v * 1000) / 1000 : v)
// Text that starts like a formula must stay text when Excel opens the file
// Excel shortens numbers of 12 digits or more, such as e-way bills, unless they are marked as text
const cell = (v) => { if (typeof v === 'string' && /^\d{12,}$/.test(v)) return `"=""${v}"""`; const s = typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : String(v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
// Only the line by line list, with the headings in the first row so that it can be sorted and filtered
export const detailOf = (r) => r.tables.find((t) => t.big) || (/^Every|^Who/.test(r.tables[0].title) ? r.tables[0] : null)
export const listCsv = (t) => '\ufeff' + [t.cols.map((c) => c[0] + (c[1] === 'pct' ? ' %' : '')), ...t.rows.map((x) => x.map((v, i) => plain(v, t.cols[i][1])))].map((x) => x.map(cell).join(',')).join('\r\n')
export function csv(heads, r) {
  const L = [...heads.map((x) => [x]), [], ...r.cards.map(([l, v, t]) => [t === 't' ? `${l} (t)` : t === 'h' ? `${l} (hours)` : t === 'pct' ? `${l} (%)` : t === 'rs' ? `${l} (Rs)` : t === 'gap' ? `${l} (kg)` : l, plain(v, t)])]
  if (r.warn) L.push([r.warn])
  for (const t of r.tables) L.push([], [t.title], t.cols.map((c) => c[0] + (c[1] === 'pct' ? ' %' : '')), ...[...t.rows, ...(t.total && t.rows.length ? [t.total] : [])].map((x) => x.map((v, i) => plain(v, t.cols[i][1]))), ...(t.rows.length ? [] : [['Nothing in this period']]))
  return '\ufeff' + L.map((x) => x.map(cell).join(',')).join('\r\n')
}
