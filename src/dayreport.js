// The short WhatsApp report: the last working day in full, and the one that is running. Lines with nothing to say are left out. Pure, so it can be tested on its own.
import { stopList } from './reports.js'
const sum = (a, f) => a.reduce((x, y) => x + (Number(f(y)) || 0), 0), t = (kg) => `${(kg / 1000).toLocaleString('en-IN', { maximumFractionDigits: 1 })} t`, count = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`
const hours = (h) => (h < 1 ? `${Math.round(h * 60)} min` : `${Math.round(h * 10) / 10} h`), dm = (d) => d.split('-').reverse().join('/'), iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
// The plant runs day and night: morning shift 7 am to 7 pm, night shift 7 pm to 7 am. So a date runs until 7 the next morning.
const START = 7
export const workday = (now = Date.now(), back = 0) => { const d = new Date(now); d.setHours(d.getHours() - START); d.setDate(d.getDate() - back); return iso(d) }
// The last day before the running one with anything entered, so a holiday is passed over
export const lastDay = (S, now = Date.now()) => { const run = workday(now); return [...S.shifts, ...S.bags, ...(S.dust || []), ...S.in, ...S.out].reduce((a, x) => (x.date < run && x.date > a ? x.date : a), '') }

export function dayReport(S, now = Date.now()) {
  const dust = S.dust || [], all = [...S.bags, ...dust], load = (x) => { const b = all.filter((y) => y.truck === x.id); return b.length ? sum(b, (y) => y.kg) : x.net }, run = workday(now), d = lastDay(S, now), l = []
  if (d) {
    const on = (a) => a.filter((x) => x.date === d), b = on(S.bags), kg = (m) => sum(b.filter((x) => x.m === m), (x) => x.kg), dc = on(dust), out = on(S.out), i = on(S.in)
    l.push('', `*${dm(d)}*`, b.length ? `Made: ${t(sum(b, (x) => x.kg))}, ${count(b.length, 'jumbo')}` : 'Made: nothing entered', ...(b.length ? [1, 2].filter(kg).map((m) => `Mill ${m}: ${t(kg(m))}`) : []))
    if (dc.length) l.push(`DC dust: ${t(sum(dc, (x) => x.kg))}, ${count(dc.length, 'bag')}`)
    if (out.length) l.push(`Sent: ${t(sum(out, load))}, ${count(out.length, 'truck')}`)
    if (i.length) l.push(`Quartz in: ${t(sum(i, (x) => x.net))}, ${count(i.length, 'truck')}`)
    for (const m of [1, 2]) { const s = stopList(S, d, d, run, m, now), h = sum(s, (x) => x.h); if (h >= 0.1) l.push(`Mill ${m} down: ${hours(h)} (${[...new Set(s.map((x) => x.why.toLowerCase()))].join(', ').replace('no reason entered', 'no reason given')})`) }
  }
  // Ready stock by mesh, in the order of Plant setup. Bags that are set aside cannot be sent, so they are not in it.
  const of = (b) => (b.dc ? 'DC' : b.mesh), ready = [...S.bags, ...dust].filter((b) => b.st === 'stock'), sizes = [...new Set([...(S.mesh || []), ...ready.map(of)])], size = (x) => (x === 'DC' ? 'DC dust' : /^\d+$/.test(x) ? `${x} mesh` : x)
  const stock = sizes.map((m) => [m, ready.filter((b) => of(b) === m)]).filter((x) => x[1].length).map(([m, b]) => `${size(m)}: ${t(sum(b, (x) => x.kg))}, ${count(b.length, 'bag')}`)
  return ['*Nova Geo plant*', ...l, '', `*${dm(run)}*`, 'In progress', '', '*Ready stock*', ...(stock.length ? stock : ['None'])].join('\n')
}
