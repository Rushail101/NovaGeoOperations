// Jumbos filled from the dust collector (DC bags), and the second-hand empty bags used for them. Pure, so it can be tested on its own.
// S.dust and S.used are null until the database has been updated.
export const DC = 'DC'
const SIGN = { in: 1, swap: 1, fix: 1, return: -1, scrap: -1 }
export const KINDS = { in: 'Bought', return: 'Damaged, returned to the seller', swap: 'Replacement received', scrap: 'Damaged, thrown away', fix: 'Count correction (+ or −)' }
export const signed = (x) => SIGN[x.kind] * x.qty
// DC bags filled in second-hand bags since the first entry. Older ones are not taken off it.
export const filledUsed = (S) => { const f = S.used?.[0]; return f ? (S.dust || []).filter((b) => b.second && (b.date > f.date || (b.date === f.date && b.at >= f.at))) : [] }
export const usedLeft = (S) => (S.used || []).reduce((a, x) => a + signed(x), 0) - filledUsed(S).length
// What each plant sold, and how many replacements it still owes for the damaged bags it got back
export function sellers(S) {
  const m = new Map()
  for (const x of S.used || []) { const k = x.party.trim().toLowerCase().replace(/\s+/g, ' '); if (!k) continue; const s = m.get(k) || m.set(k, { name: x.party.trim(), in: 0, return: 0, swap: 0, last: '' }).get(k); if (x.kind in s) s[x.kind] += x.qty; s.last = x.date }
  return [...m.values()].map((s) => ({ ...s, owed: s.return - s.swap })).sort((a, b) => b.owed - a.owed || a.name.localeCompare(b.name))
}
