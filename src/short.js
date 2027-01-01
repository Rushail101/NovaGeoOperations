// Invoice weight against weighbridge weight, per supplier invoice. Pure, so it can be tested on its own.
const c = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9]/g, '')
export const LIMIT = 0.5 // percent: two weighbridges rarely agree closer than this
export const isShort = (r) => r.diff < 0 && -r.pct > LIMIT
// One invoice can cover several trucks. Its weight may be typed once, shared between them, or repeated on each.
export function byInvoice(trucks) {
  const m = {}
  for (const t of trucks) (m[c(t.inv) ? `${c(t.sup)}|${c(t.inv)}` : t.id] ||= []).push(t)
  return Object.values(m).map((l) => {
    const b = l.filter((t) => +t.bill > 0).map((t) => +t.bill), net = l.reduce((a, t) => a + t.net, 0), all = b.reduce((a, x) => a + x, 0)
    const same = b.length > 1 && b.every((x) => x === b[0]) && Math.abs(b[0] - net) < Math.abs(all - net), bill = same ? b[0] : all
    return { key: l[0].id, sup: l[0].sup, inv: l[0].inv, date: l.at(-1).date, trucks: l, net, bill, diff: bill ? net - bill : 0, pct: bill ? ((net - bill) / bill) * 100 : 0 }
  }).sort((a, b) => b.date.localeCompare(a.date))
}
// Suppliers even out their invoices over two or three trucks, so only the total of a supplier says whether quartz is missing.
// Trucks without an invoice weight are kept apart: they may explain a shortage, so a total is only short if it stays short with them.
export function bySupplier(rows) {
  const m = {}
  for (const r of rows) { const s = (m[c(r.sup)] ||= { sup: r.sup, n: 0, bill: 0, net: 0, loose: 0, looseKg: 0 }); if (r.bill) { s.n++; s.bill += r.bill; s.net += r.net } else { s.loose += r.trucks.length; s.looseKg += r.net } }
  return Object.values(m).filter((s) => s.bill).map((s) => { const diff = s.net - s.bill, pct = (diff / s.bill) * 100; return { ...s, diff, pct, short: isShort({ diff: diff + s.looseKg, pct: ((diff + s.looseKg) / s.bill) * 100 }) } }).sort((a, b) => a.diff - b.diff)
}
