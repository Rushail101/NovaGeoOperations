// The short WhatsApp report: the last working day in full, and the one that is running. Lines with nothing to say are left out. Pure, so it can be tested on its own.
import { stopList, usedEmpties } from './reports.js'
import { usedLeft } from './dust.js'
import { yard } from './feed.js'
const sum = (a, f) => a.reduce((x, y) => x + (Number(f(y)) || 0), 0), t = (kg) => `${(kg / 1000).toLocaleString('en-IN', { maximumFractionDigits: 1 })} t`, count = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`
const hours = (h) => (h < 1 ? `${Math.round(h * 60)} min` : `${Math.round(h * 10) / 10} h`), dm = (d) => d.split('-').reverse().join('/'), iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
// The plant runs day and night: morning shift 7 am to 7 pm, night shift 7 pm to 7 am. So a date runs until 7 the next morning.
const START = 7
export const workday = (now = Date.now(), back = 0) => { const d = new Date(now); d.setHours(d.getHours() - START); d.setDate(d.getDate() - back); return iso(d) }
// The last day before the running one with anything entered, so a holiday is passed over
export const lastDay = (S, now = Date.now()) => { const run = workday(now); return [...S.shifts, ...S.bags, ...(S.dust || []), ...S.in, ...S.out].reduce((a, x) => (x.date < run && x.date > a ? x.date : a), '') }

// What the admin can put in the report: key, name, and whether it is in it until chosen otherwise
export const PARTS = [['The last working day', [['made', 'Powder made', 1], ['mills', 'Powder made by each mill', 1], ['mesh', 'Powder made by mesh size', 0], ['dust', 'DC dust filled', 1], ['sent', 'Trucks sent', 1], ['in', 'Quartz received', 1], ['down', 'Mills down, with the reason', 1]]],
  ['The day in progress', [['run', 'Its date, marked "In progress"', 1]]],
  ['Stock now', [['stock', 'Ready stock by mesh size', 1], ['stockdust', 'DC dust in stock', 1], ['quartz', 'Quartz in the yard', 0], ['empty', 'Empty jumbo bags', 0], ['used', 'Second-hand bags', 0]]]]
export const USUAL = PARTS.flatMap(([, l]) => l.filter((x) => x[2]).map((x) => x[0])), TITLE = 'Nova Geo plant'
// r: {title, note, parts} as the admin saved it, or empty for the usual report
export function dayReport(S, now = Date.now(), r = S.report || {}) {
  const has = new Set(r.parts || USUAL), dust = S.dust || [], all = [...S.bags, ...dust], load = (x) => { const b = all.filter((y) => y.truck === x.id); return b.length ? sum(b, (y) => y.kg) : x.net }, run = workday(now), d = lastDay(S, now), out = []
  const of = (b) => (b.dc ? 'DC' : b.mesh), size = (x) => (x === 'DC' ? 'DC dust' : /^\d+$/.test(x) ? `${x} mesh` : x), part = (h, l) => { if (l.length) out.push('', `*${h}*`, ...l) }
  // By mesh, in the order of Plant setup
  const sizes = (l) => [...new Set([...(S.mesh || []), ...l.map(of)])].map((m) => [m, l.filter((b) => of(b) === m)]).filter((x) => x[1].length).map(([m, b]) => `${size(m)}: ${t(sum(b, (x) => x.kg))}, ${count(b.length, 'bag')}`)
  if (d) {
    const on = (a) => a.filter((x) => x.date === d), b = on(S.bags), kg = (m) => sum(b.filter((x) => x.m === m), (x) => x.kg), dc = on(dust), gone = on(S.out), i = on(S.in), l = []
    if (has.has('made')) l.push(b.length ? `Made: ${t(sum(b, (x) => x.kg))}, ${count(b.length, 'jumbo')}` : 'Made: nothing entered')
    if (has.has('mills')) l.push(...[1, 2].filter(kg).map((m) => `Mill ${m}: ${t(kg(m))}`))
    if (has.has('mesh')) l.push(...sizes(b))
    if (has.has('dust') && dc.length) l.push(`DC dust: ${t(sum(dc, (x) => x.kg))}, ${count(dc.length, 'bag')}`)
    if (has.has('sent') && gone.length) l.push(`Sent: ${t(sum(gone, load))}, ${count(gone.length, 'truck')}`)
    if (has.has('in') && i.length) l.push(`Quartz in: ${t(sum(i, (x) => x.net))}, ${count(i.length, 'truck')}`)
    if (has.has('down')) for (const m of [1, 2]) { const s = stopList(S, d, d, run, m, now), h = sum(s, (x) => x.h); if (h >= 0.1) l.push(`Mill ${m} down: ${hours(h)} (${[...new Set(s.map((x) => x.why.toLowerCase()))].join(', ').replace('no reason entered', 'no reason given')})`) }
    part(dm(d), l)
  }
  if (has.has('run')) part(dm(run), ['In progress'])
  // Bags that are set aside cannot be sent, so they are not in the ready stock
  const ready = all.filter((b) => b.st === 'stock'), stock = sizes(ready.filter((b) => has.has(b.dc ? 'stockdust' : 'stock'))); part('Ready stock', stock.length || !has.has('stock') ? stock : ['None'])
  // Quartz below zero means the yard has to be counted, so it is not sent around
  const q = yard(S).kg; part('Other stock', [...(has.has('quartz') && q >= 0 ? [`Quartz: ${t(q)}`] : []), ...(has.has('empty') && S.moves.length ? [`Empty jumbo bags: ${sum(S.moves, (x) => (x.kind === 'damaged' ? -x.qty : x.qty)) - usedEmpties(S).length}`] : []), ...(has.has('used') && S.used?.length ? [`Second-hand bags: ${usedLeft(S)}`] : [])])
  const note = String(r.note || '').trim(); if (note) out.push('', note)
  return [`*${String(r.title || '').replace(/[*\n]/g, ' ').trim() || TITLE}*`, ...out].join('\n')
}
