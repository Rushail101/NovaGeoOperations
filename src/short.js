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
export function bySupplier(rows) {
  const m = {}
  for (const r of rows.filter((x) => x.bill)) { const s = (m[c(r.sup)] ||= { sup: r.sup, n: 0, bill: 0, net: 0, short: 0 }); s.n++; s.bill += r.bill; s.net += r.net; if (isShort(r)) s.short++ }
  return Object.values(m).map((s) => ({ ...s, diff: s.net - s.bill, pct: ((s.net - s.bill) / s.bill) * 100 })).sort((a, b) => a.diff - b.diff)
}
