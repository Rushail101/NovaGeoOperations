export const fmtKg = (n) => (n == null ? '-' : Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 }) + ' kg')
export const fmtNum = (n, d = 2) => (n == null || n === '' ? '-' : Number(n).toLocaleString('en-IN', { maximumFractionDigits: d }))
export const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-IN') : '-')
export const fmtDateTime = (d) => (d ? new Date(d).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' }) : '-')
export const toLocalInput = (d = new Date()) => {
  const x = new Date(d)
  x.setMinutes(x.getMinutes() - x.getTimezoneOffset())
  return x.toISOString().slice(0, 16)
}
export const gradeLabel = (g, m) => (g ? `${g.name}${m?.mesh ? ` - ${m.mesh} mesh` : ''}` : '-')
// The number written on a jumbo: 26/12/26 NG(1) 10 = production date, mill 1, running no. 10. It is also the lot number.
export const jumboNo = (dateIso, millNo, n) => {
  const [y, m, d] = dateIso.split('-')
  return `${d}/${m}/${y.slice(2)} NG(${millNo}) ${n}`
}
// Public certificate page of a bag: /#/c/<bag no>/<token>
export const certUrl = (bagNo, token) => (token ? `${location.origin}/#/c/${encodeURIComponent(bagNo)}/${token}` : bagNo)
// Tidies what was typed: "26-12-26 ng1 10" -> "26/12/26 NG(1) 10", "ng(1)10" -> "NG(1) 10" (no date: looked up by its ending)
export const readBagNo = (text) => {
  let t = String(text || '')
  try { t = decodeURIComponent(t) } catch {}
  t = t.trim().toUpperCase()
  const old = t.match(/NG-\d{6}-\d{4,}/)
  if (old) return old[0]
  const m = t.match(/(?:(\d{1,2})[/.-](\d{1,2})[/.-](?:20)?(\d{2})\s*)?NG\s*(?:\(\s*(\d{1,2})\s*\)[\s-]*|(\d{1,2})[\s-]+)(\d{1,6})/)
  if (!m) return t
  const p2 = (x) => x.padStart(2, '0')
  return `${m[1] ? `${p2(m[1])}/${p2(m[2])}/${m[3]} ` : ''}NG(${Number(m[4] || m[5])}) ${Number(m[6])}`
}
export const todayIso = () => new Date().toLocaleDateString('en-CA')
