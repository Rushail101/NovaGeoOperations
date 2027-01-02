// Working without internet: a copy of the plant's data and a list of unsent entries, both kept on this device.
// build() is pure: it shows the unsent entries on top of the data the database last sent.

// ---------- what is kept on the device ----------
let dbp
const open = () => (dbp ??= new Promise((ok, no) => { const r = indexedDB.open('ng-plant', 1); r.onupgradeneeded = () => { r.result.createObjectStore('kv'); r.result.createObjectStore('queue', { keyPath: 'id' }) }; r.onsuccess = () => ok(r.result); r.onerror = () => { dbp = null; no(r.error) } }))
// Resolves only when the write is finished on the device, not when it was merely asked for
const run = async (s, mode, f) => { const d = await open(); return new Promise((ok, no) => { const t = d.transaction(s, mode), r = f(t.objectStore(s)); t.oncomplete = () => ok(r?.result); t.onerror = t.onabort = () => no(t.error || new Error('This device could not store it')) }) }
export const kv = { get: (k) => run('kv', 'readonly', (s) => s.get(k)), put: (k, v) => run('kv', 'readwrite', (s) => s.put(v, k)), del: (k) => run('kv', 'readwrite', (s) => s.delete(k)) }
export const store = { all: () => run('queue', 'readonly', (s) => s.getAll()).then((l) => l.sort((a, b) => a.seq - b.seq)), put: (x) => run('queue', 'readwrite', (s) => s.put(x)), del: (id) => run('queue', 'readwrite', (s) => s.delete(id)) }

// ---------- which saves can wait ----------
// Daily entries. Corrections, deletions, pay and logins need the database, because they depend on what is there at that moment.
export const CAN_WAIT = new Set(['ng_pack_bag', 'ng_pack_many', 'ng_pack_dust', 'ng_add_used', 'ng_save_shift', 'ng_add_truck', 'ng_add_move', 'ng_save_stop', 'ng_add_part', 'ng_move_part', 'ng_save_lab', 'ng_save_order', 'ng_add_paper'])

// ---------- unsent entries shown as if they were saved ----------
const n = (v) => (v == null || v === '' ? '' : Number(v)), up = (l, x) => { const i = l.findIndex((y) => y.id === x.id); if (i < 0) l.push(x); else l[i] = x }
const byDate = (a, b) => a.date.localeCompare(b.date)
// A bag filled without internet has no id in the database yet. Its mill, number and date find it once it is there.
export const tempBag = (m, no, date) => `q:${m}:${no}:${date}`
export const isTemp = (id) => typeof id === 'string' && id.startsWith('q:')
const DO = {
  ng_save_shift(S, a, at) {
    for (const r of a.p_rows) {
      if (r.breaking) { S.brk = S.brk.filter((x) => !(x.date === a.p_date && x.shift === a.p_shift)); if (String(r.breaking.who || '').trim()) S.brk.push({ date: a.p_date, shift: a.p_shift, who: r.breaking.who.trim(), kg: +r.breaking.kg }); continue }
      const o = S.shifts.find((x) => x.date === a.p_date && x.shift === a.p_shift && x.m === r.mill)
      up(S.shifts, { id: o?.id ?? `q:${a.p_date}:${a.p_shift}:${r.mill}`, date: a.p_date, shift: a.p_shift, m: r.mill, op: r.operator || '', hours: +r.hours, feed: +r.feed, down: +r.down || 0, why: r.why || '', kwh: n(r.kwh), at: o?.at ?? at })
      if (a.p_shift === -1) for (const b of S.bags) if (b.date === a.p_date && b.m === r.mill && !b.old) b.shift = -1
      r.weights.forEach((kg, i) => S.bags.push({ id: tempBag(r.mill, r.first + i, a.p_date), m: r.mill, n: r.first + i, old: '', date: a.p_date, shift: a.p_shift, kg: +kg, mesh: r.mesh, grade: r.grade || '', l: '', a: '', b: '', st: 'stock', white: '', fe: '', truck: null, at }))
    }
    S.shifts.sort((x, y) => byDate(x, y) || x.shift - y.shift); S.bags.sort((x, y) => byDate(x, y) || x.n - y.n)
  },
  ng_pack_bag(S, a) { if (S.bags.some((x) => x.id === a.p_id)) return; S.bags.push({ id: a.p_id, m: a.p_mill, n: a.p_no, old: '', date: a.p_date, shift: S.shifts.some((x) => x.date === a.p_date && x.m === a.p_mill && x.shift === -1) ? -1 : a.p_shift, kg: +a.p_kg, mesh: a.p_mesh, grade: a.p_grade || '', l: '', a: '', b: '', st: 'stock', white: '', fe: '', truck: null, at: a.p_at }); S.bags.sort((x, y) => byDate(x, y) || x.n - y.n) },
  ng_pack_many(S, a, at) { a.p_bags.forEach((b, i) => DO[a.p_dc ? 'ng_pack_dust' : 'ng_pack_bag'](S, { ...a, p_id: b.id, p_no: a.p_first + i, p_kg: b.kg }, at)) },
  ng_pack_dust(S, a) { if (S.dust.some((x) => x.id === a.p_id)) return; S.dust.push({ id: a.p_id, dc: true, second: !!a.p_second, m: a.p_mill, n: a.p_no, old: '', date: a.p_date, shift: -1, kg: +a.p_kg, mesh: 'DC', st: 'stock', grade: '', white: '', fe: '', truck: null, at: a.p_at }); S.dust.sort((x, y) => byDate(x, y) || x.n - y.n) },
  ng_add_used(S, a, at) { up(S.used, { id: a.p_id, date: a.p_date, kind: a.p_kind, qty: a.p_qty, party: String(a.p_party ?? '').trim(), note: String(a.p_note ?? '').trim(), at }); S.used.sort((x, y) => byDate(x, y) || Date.parse(x.at) - Date.parse(y.at)) },
  ng_add_truck(S, { p }, at) {
    const l = S[p.dir], s = (v) => String(v ?? '').trim(); if (l.some((x) => x.id === p.id)) return
    l.push({ id: p.id, dir: p.dir, date: p.date, veh: s(p.vehicle).toUpperCase(), sup: s(p.supplier), order: p.order_id ?? null, gross: +p.gross, tare: +p.tare, net: p.gross - p.tare, inv: s(p.inv), eway: s(p.eway), pass: s(p.pass), bill: p.dir === 'in' ? n(p.bill) : '', at, old: false, papers: [] }); l.sort(byDate)
    const on = new Set(p.bags || []); for (const b of [...S.bags, ...(S.dust || [])]) if (on.has(b.id)) Object.assign(b, { st: 'sent', truck: p.id })
  },
  ng_add_paper(S, a, at) { const x = { id: a.p_id, truck_id: a.p_truck, kind: a.p_kind, path: a.p_path, name: a.p_name, bucket: 'ng-papers', created_at: at, waiting: true }; if (S.papers.some((y) => y.id === x.id)) return; S.papers.push(x); [...S.in, ...S.out].find((t) => t.id === a.p_truck)?.papers.push(x) },
  ng_add_move(S, a, at) { up(S.moves, { id: a.p_id, date: a.p_date, kind: a.p_kind, qty: a.p_qty, note: String(a.p_note ?? '').trim(), at }); S.moves.sort((x, y) => byDate(x, y) || Date.parse(x.at) - Date.parse(y.at)) },
  ng_save_stop(S, a, at) { const o = S.stops.find((x) => x.id === a.p_id); up(S.stops, { id: a.p_id, m: a.p_mill, from: a.p_from, to: a.p_to, why: String(a.p_reason).trim(), note: String(a.p_note ?? '').trim(), at: o?.at ?? at }); S.stops.sort((x, y) => Date.parse(x.from) - Date.parse(y.from)) },
  ng_add_part(S, a, at) { if (S.parts.some((x) => x.id === a.p_id)) return; const q = +a.p_qty || 0; S.parts.push({ id: a.p_id, name: a.p_name.trim(), unit: String(a.p_unit ?? '').trim() || 'nos', place: String(a.p_place ?? '').trim(), low: +a.p_low || 0, at, left: q, mv: q > 0 ? [{ id: a.p_move, date: a.p_date, kind: 'in', qty: q, m: null, note: String(a.p_note ?? '').trim(), at }] : [] }) },
  ng_move_part(S, a, at) { const x = S.parts.find((y) => y.id === a.p_part); if (!x || x.mv.some((y) => y.id === a.p_id)) return; x.mv.push({ id: a.p_id, date: a.p_date, kind: a.p_kind, qty: +a.p_qty, m: a.p_mill, note: String(a.p_note ?? '').trim(), at }); x.mv.sort(byDate); x.left = Math.round((x.left + (a.p_kind === 'used' ? -a.p_qty : +a.p_qty)) * 100) / 100 },
  ng_save_lab(S, a) { for (const r of a.p_rows) { const b = S.bags.find((x) => x.id === r.id); if (b) Object.assign(b, { white: n(r.white), ...('fe' in r && { fe: n(r.fe) }), ...('l' in r && { l: n(r.l), a: n(r.a), b: n(r.b) }), st: b.st === 'stock' && r.hold ? 'hold' : b.st }) } },
  ng_save_order(S, { p }, at) { const o = S.orders.find((x) => x.id === p.id), no = o?.no ?? 'O-' + (Math.max(100, ...S.orders.map((x) => +(/^O-(\d+)$/.exec(x.no)?.[1] ?? 0))) + 1); up(S.orders, { id: p.id, no, cust: p.customer.trim(), mesh: p.mesh, kg: +p.kg, white: n(p.white), fe: n(p.fe), due: p.due || '', closed: !!p.closed, at: o?.at ?? at }) },
}
export const swapIds = (v, real) => (Array.isArray(v) ? v.map((x) => swapIds(x, real)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [real[k] ?? k, swapIds(x, real)])) : real[v] ?? v)
export const tempIds = (v) => [...new Set(JSON.stringify(v ?? null).match(/q:\d+:\d+:\d{4}-\d\d-\d\d/g) || [])]
// Ids the database has meanwhile given to bags that were filled without internet
export const realIds = (base, ids) => { const w = new Set(ids), out = {}; if (w.size) for (const b of base.bags) { const t = tempBag(b.m, b.n, b.date); if (!b.old && w.has(t)) out[t] = b.id } return out }
export function build(base, queue) {
  const l = queue.filter((x) => !x.err); if (!l.length) return base
  const S = structuredClone(base), real = realIds(base, l.flatMap((x) => tempIds(x.args)))
  // Papers hang on their truck: the copy has to point at the same objects
  for (const t of [...S.in, ...S.out]) t.papers = S.papers.filter((p) => p.truck_id === t.id)
  for (const x of l) DO[x.fn]?.(S, swapIds(x.args, real), x.at)
  return S
}

// ---------- in words, for the list of waiting entries ----------
export function describe({ fn, args: a }) {
  const kg = (v) => `${Number(v || 0).toLocaleString('en-IN')} kg`, d = (x) => String(x || '').split('-').reverse().join('/')
  if (fn === 'ng_save_shift') return a.p_rows.map((r) => (r.breaking ? `Breaking: ${r.breaking.who || 'cleared'}${r.breaking.kg ? `, ${kg(r.breaking.kg)}` : ''}` : `Mill ${r.mill} on ${d(a.p_date)}: ${r.operator || 'no operator'}, ran ${r.hours} h${r.feed ? `, fed ${kg(r.feed)}` : ''}${r.weights.length ? `, ${r.weights.length === 1 ? `jumbo ${r.first}` : `jumbos ${r.first} to ${r.first + r.weights.length - 1}`} (${r.weights.join(', ')} kg)` : ''}`)).join('. ')
  if (fn === 'ng_pack_bag') return `Mill ${a.p_mill}, ${d(a.p_date)}, bag ${a.p_no}, ${kg(a.p_kg)}, ${a.p_mesh}${a.p_grade ? `, ${a.p_grade} grade` : ''}`
  if (fn === 'ng_pack_many') return `Mill ${a.p_mill}, ${d(a.p_date)}, ${a.p_bags.length} ${a.p_dc ? 'DC ' : ''}bags, numbers ${a.p_first} to ${a.p_first + a.p_bags.length - 1}, ${kg(a.p_bags.reduce((t, b) => t + b.kg, 0))}`
  if (fn === 'ng_pack_dust') return `Mill ${a.p_mill}, ${d(a.p_date)}, bag DC ${a.p_no}, ${kg(a.p_kg)}`
  if (fn === 'ng_add_used') return `${d(a.p_date)}, ${a.p_qty} second-hand bags, ${{ in: 'bought', return: 'returned', swap: 'replacement', scrap: 'thrown away', fix: 'count correction' }[a.p_kind]}${a.p_party ? `, ${a.p_party}` : ''}`
  if (fn === 'ng_add_truck') return `${a.p.vehicle}, ${d(a.p.date)}, gross ${kg(a.p.gross)}, tare ${kg(a.p.tare)}${a.p.supplier ? `, from ${a.p.supplier}` : ''}${a.p.bags ? `, ${a.p.bags.length} jumbo${a.p.bags.length === 1 ? '' : 's'}` : ''}${a.p.inv ? `, invoice ${a.p.inv}` : ''}`
  if (fn === 'ng_add_paper') return a.p_name
  if (fn === 'ng_add_move') return `${d(a.p_date)}, ${a.p_qty} empty bags, ${{ in: 'received', damaged: 'damaged', fix: 'count correction' }[a.p_kind]}`
  if (fn === 'ng_save_stop') return `Mill ${a.p_mill}, ${a.p_reason}, from ${new Date(a.p_from).toLocaleString('en-IN')}${a.p_to ? ` to ${new Date(a.p_to).toLocaleString('en-IN')}` : ''}`
  if (fn === 'ng_save_order') return `${a.p.customer}, ${a.p.mesh}, ${kg(a.p.kg)}`
  if (fn === 'ng_save_lab') return `${a.p_rows.length} bag${a.p_rows.length === 1 ? '' : 's'}: ${a.p_rows.map((r) => `WI ${r.white}`).join(', ')}`
  if (fn === 'ng_add_part') return `${a.p_name}, ${a.p_qty || 0} ${a.p_unit || ''}, kept at ${a.p_place}`
  if (fn === 'ng_move_part') return `${d(a.p_date)}, ${a.p_qty}, ${{ in: 'bought', used: 'used', fix: 'count correction' }[a.p_kind]}`
  return ''
}
