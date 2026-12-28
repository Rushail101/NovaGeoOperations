// Hours a ball mill was down. Pure, so it can be tested on its own.
const HOUR = 36e5
const next = (d) => { const x = new Date(d + 'T00:00'); x.setDate(x.getDate() + 1); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}` }
export const length = (s, now = Date.now()) => ((s.to ? +new Date(s.to) : now) - new Date(s.from)) / HOUR
// Hours of one date covered by the stops marked on the Ball mills page
export function marked(stops, m, date, now = Date.now()) {
  const a = +new Date(date + 'T00:00'), b = Math.min(now, +new Date(next(date) + 'T00:00'))
  return (stops || []).filter((s) => s.m === m).reduce((t, s) => t + Math.max(0, Math.min(b, s.to ? +new Date(s.to) : now) - Math.max(a, +new Date(s.from))), 0) / HOUR
}
// The same stop is often also typed in the shift entry, so for each date only the larger of the two is counted
export function down(m, from, to, { stops, shifts }, now = Date.now()) {
  let t = 0
  for (let d = from; d <= to; d = next(d)) t += Math.max(marked(stops, m, d, now), shifts.filter((x) => x.m === m && x.date === d).reduce((a, x) => a + (+x.down || 0), 0))
  return Math.round(t * 10) / 10
}
// Both mills were down for the whole date (or for all of today so far), so no production is expected
export const idle = (stops, date, now = Date.now()) => {
  const all = (Math.min(now, +new Date(next(date) + 'T00:00')) - new Date(date + 'T00:00')) / HOUR
  return all > 0 && [1, 2].every((m) => marked(stops, m, date, now) >= all - 0.02)
}
