// What the crews earned in a month ("2026-12"), from pay arrangements, shift entries and lumps broken. Pure, so it can be tested.
const iso = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
const gap = (a, b) => Math.round((Date.UTC(...split(b)) - Date.UTC(...split(a))) / 864e5)
const split = (s) => { const [y, m, d] = s.split('-').map(Number); return [y, m - 1, d] }
export const activeOn = (p, d) => p.from <= d && (!p.to || p.to >= d)

export function labour(month, today, { pay, shifts, bags, brk }) {
  const [y, m] = month.split('-').map(Number), len = new Date(y, m, 0).getDate(), first = iso(y, m, 1), end = iso(y, m, len), last = end > today ? today : end
  const inside = (d) => d >= first && d <= last
  // Powder filled by each operator: the bags of an entry belong to the operator of that entry
  const oper = new Map(shifts.map((s) => [`${s.m}|${s.date}|${s.shift}`, s.op]))
  const filled = bags.filter((b) => inside(b.date)).map((b) => ({ date: b.date, who: oper.get(`${b.m}|${b.date}|${b.shift}`) || '', kg: b.kg }))
  const broken = brk.filter((b) => inside(b.date))
  const rows = pay.filter((p) => p.from <= last && (!p.to || p.to >= first)).map((p) => {
    const a = p.from > first ? p.from : first, b = p.to && p.to < last ? p.to : last, days = gap(a, b) + 1
    if (p.basis === 'month') return { ...p, days, len, amount: (p.rate / len) * days }
    const kg = (p.work === 'breaking' ? broken : filled).filter((x) => x.who === p.who && activeOn(p, x.date)).reduce((s, x) => s + x.kg, 0)
    return { ...p, kg, amount: (kg / 1000) * p.rate }
  })
  // Work done by someone who has no pay entered for that day
  const unpaid = {}
  for (const [work, list] of [['operating', filled], ['breaking', broken]]) for (const x of list) if (!pay.some((p) => p.work === work && p.who === x.who && activeOn(p, x.date))) { const k = work + '|' + x.who; unpaid[k] = (unpaid[k] || 0) + x.kg }
  const total = rows.reduce((s, r) => s + r.amount, 0), made = filled.reduce((s, x) => s + x.kg, 0)
  const by = (w) => rows.filter((r) => r.work === w).reduce((s, r) => s + r.amount, 0)
  return { rows, total, made, perTonne: made ? total / (made / 1000) : null, by: { operating: by('operating'), breaking: by('breaking'), other: by('other') }, last, len,
    unpaid: Object.entries(unpaid).map(([k, kg]) => ({ work: k.split('|')[0], who: k.slice(k.indexOf('|') + 1), kg })) }
}
