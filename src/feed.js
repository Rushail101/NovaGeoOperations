// Quartz fed to the mills and left in the yard. Nobody can weigh the feed, but every jumbo is weighed, so the feed is the powder plus the usual loss. Pure, so it can be tested on its own.
// S.loss is null until the database has been updated. Then nothing is estimated and the app works as before.
const sum = (a, f) => a.reduce((x, y) => x + (Number(f(y)) || 0), 0)
export const estimate = (S, kg) => (S.loss == null || !(kg > 0) ? 0 : Math.round(kg / (1 - S.loss / 100)))

// One line for each mill and shift: the feed that was entered, otherwise the estimate. Bags of the old app are left out, their quartz is part of the opening stock.
export function feeds(S) {
  const e = new Map(), get = (x) => { const k = `${x.date}|${x.shift}|${x.m}`; return e.get(k) || e.set(k, { date: x.date, m: x.m, feed: 0, made: 0 }).get(k) }
  for (const x of S.shifts) get(x).feed += x.feed
  for (const b of S.bags) if (!b.old) get(b).made += b.kg
  // Dust collector bags are quartz too. Where the feed of that mill and day was entered, it already holds the dust.
  const known = new Set(S.shifts.filter((x) => x.feed > 0).map((x) => `${x.date}|${x.m}`))
  for (const b of S.dust || []) if (!known.has(`${b.date}|${b.m}`)) { const k = `dc|${b.date}|${b.m}`; (e.get(k) || e.set(k, { date: b.date, m: b.m, feed: 0, made: 0 }).get(k)).made += b.kg }
  return [...e.values()].map((x) => ({ date: x.date, m: x.m, kg: x.feed > 0 ? x.feed : estimate(S, x.made), est: !(x.feed > 0) })).filter((x) => x.kg > 0)
}
// The yard as a running account. A count is taken in the morning, before that day's trucks and feed, and puts the account right.
export function yard(S) {
  const start = S.openQ > 0 && S.openD ? S.openD : '', ok = (x) => x.date >= start
  const ev = [...(S.openQ ? [{ date: start, k: 'open', v: S.openQ }] : []), ...S.in.filter(ok).map((x) => ({ date: x.date, k: 'in', v: x.net })), ...feeds(S).filter(ok).map((x) => ({ date: x.date, k: 'fed', v: -x.kg, m: x.m, est: x.est }))]
  const upTo = (d) => sum(ev.filter((x) => x.date < d), (x) => x.v), counts = []
  let last = start ? { date: start, kg: S.openQ } : null
  for (const c of [...(S.yard || [])].filter((x) => !start || x.date > start).sort((a, b) => a.date.localeCompare(b.date))) {
    const expected = upTo(c.date), r = { ...c, expected, diff: c.kg - expected, since: last?.date || null }
    if (last) {
      const in1 = (x) => x.date >= last.date && x.date < c.date
      r.used = last.kg + sum(S.in.filter(in1), (x) => x.net) - c.kg; r.made = sum([...S.bags, ...(S.dust || [])].filter(in1), (b) => b.kg)
      r.loss = r.used > 0 && r.made > 0 ? Math.round((1 - r.made / r.used) * 1000) / 10 : null
      // A count by eye can be some tonnes off, which says little about the loss until a good amount has been made
      r.sure = r.loss !== null && r.made >= 100000 && r.loss >= 0 && r.loss <= 15
    }
    ev.push({ date: c.date, k: 'count', v: r.diff }); counts.push(r); last = c
  }
  return { ev, counts, kg: sum(ev, (x) => x.v), at: upTo }
}
