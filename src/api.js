// Everything that talks to Supabase: sign-in, loading, saving, files.
import { createClient } from '@supabase/supabase-js'
const url = import.meta.env.VITE_SUPABASE_URL, key = import.meta.env.VITE_SUPABASE_ANON_KEY
export const configured = !!(url && key)
// A weak line can leave a request hanging. Then it counts as no connection, and the entry waits on the device.
const patient = (u, o = {}) => fetch(u, o.signal || !AbortSignal.timeout ? o : { ...o, signal: AbortSignal.timeout(/\/storage\//.test(String(u)) ? 90000 : 15000) })
export const sb = configured ? createClient(url, key, { global: { fetch: patient } }) : null
const BUCKET = 'ng-papers'

const lost = (e, status) => status === 0 || (status >= 502 && status <= 504) || /fetch|network|load failed|abort|timed? ?out/i.test(e.message || '') || e.net === true
const nice = (e, status) => Object.assign(new Error(lost(e, status) ? 'No connection. Nothing was saved, and what you typed is still here. Try again.' : /check constraint|invalid input|null value/.test(e.message) ? 'Some of the numbers or dates are not possible. Check them and try again.'  : e.message), { net: lost(e, status) })
const ok = ({ data, error, status }) => { if (error) throw nice(error, status); return data }

// Supabase returns 1,000 rows at a time, so long tables are read page by page
async function all(table, ...order) {
  const rows = []
  for (;;) {
    let q = sb.from(table).select('*')
    for (const o of [...order, 'id']) q = q.order(o)
    const d = ok(await q.range(rows.length, rows.length + 999))
    rows.push(...d)
    if (d.length < 1000) return rows
  }
}
// Tables added after the first version: null when this database has not been updated yet, so the rest of the app still opens
const newer = (table, ...order) => all(table, ...order).catch((e) => { if (/schema cache|does not exist/i.test(e.message)) return null; throw e })
const n = (v) => (v == null ? '' : Number(v)), s = (v) => v ?? ''

export async function load(admin) {
  const [set, orders, trucks, papers, shifts, bags, moves, pay, breaking, stops, parts, pmoves, names, crews, users, log, logins, yard, used, sync, pack, many] = await Promise.all([
    sb.from('ng_settings').select('*').single().then(ok), all('ng_orders', 'created_at'), all('ng_trucks', 'on_date', 'created_at'), all('ng_papers', 'created_at'),
    all('ng_shifts', 'on_date', 'shift'), all('ng_bags', 'on_date', 'no'), all('ng_moves', 'on_date', 'created_at'), newer('ng_pay', 'from_date'), newer('ng_breaking', 'on_date', 'shift'),
    newer('ng_stops', 'start_at'), newer('ng_parts', 'name'), newer('ng_part_moves', 'on_date', 'created_at'), newer('ng_names', 'name'),
    rpc('ng_crews').catch((e) => { if (/could not find|schema cache|does not exist/i.test(e.message)) return null; throw e }),
    admin ? all('ng_users', 'created_at') : [],
    admin ? sb.from('ng_log').select('id, at, who, tbl, op, old, new, undone').order('id', { ascending: false }).limit(60).then(ok) : [],
    admin ? rpc('ng_logins').catch((e) => { if (/could not find|schema cache|does not exist/i.test(e.message)) return null; throw e }) : null,
    newer('ng_yard', 'on_date'), newer('ng_used', 'on_date', 'created_at'),
    ...['ng_offline', 'ng_can_pack', 'ng_can_pack_many'].map((f) => rpc(f).catch((e) => { if (/could not find|schema cache|does not exist/i.test(e.message)) return false; throw e })),
  ])
  const tr = trucks.map((x) => ({ id: x.id, dir: x.dir, date: x.on_date, veh: x.vehicle, sup: s(x.supplier), order: x.order_id, gross: +x.gross, tare: +x.tare, net: x.gross - x.tare, inv: s(x.inv_no), eway: s(x.eway_no), pass: s(x.pass_no), bill: x.bill_kg == null ? '' : +x.bill_kg, at: x.created_at, old: x.imported, papers: papers.filter((p) => p.truck_id === x.id) }))
  return {
    ops: set.operators, mesh: set.meshes, grades: set.grades ?? null, report: 'report' in set ? set.report || {} : null, shiftNames: set.shift_names, restart: set.restart, low: set.low_empty, openQ: +set.open_quartz, openD: set.open_date, loss: yard && set.loss_pct != null ? +set.loss_pct : null, bucket: +set.bucket_kg || 0, yard: (yard || []).map((x) => ({ id: x.id, date: x.on_date, kg: +x.kg, note: s(x.note) })),
    orders: orders.map((x) => ({ id: x.id, no: x.no, cust: x.customer, mesh: x.mesh, kg: +x.kg, white: n(x.min_white), fe: n(x.max_fe), due: s(x.due), closed: x.closed, at: x.created_at })),
    in: tr.filter((x) => x.dir === 'in'), out: tr.filter((x) => x.dir === 'out'), papers,
    shifts: shifts.map((x) => ({ id: x.id, date: x.on_date, shift: x.shift, m: x.mill, op: s(x.operator), hours: +x.hours, feed: +x.feed_kg, down: +x.down_h, why: s(x.why), kwh: n(x.kwh), at: x.created_at })),
    dust: used && bags.filter((x) => x.dc).map((x) => ({ id: x.id, dc: true, second: x.second_hand, m: x.mill, n: x.no, old: '', date: x.on_date, shift: x.shift, kg: +x.kg, mesh: x.mesh, st: x.status, grade: '', white: '', fe: '', truck: x.truck_id, at: x.created_at })),
    used: used && used.map((x) => ({ id: x.id, date: x.on_date, kind: x.kind, qty: x.qty, party: s(x.party), note: s(x.note), at: x.created_at })),
    bags: bags.filter((x) => !x.dc).map((x) => ({ id: x.id, m: x.mill, n: x.no, old: s(x.old_no), date: x.on_date, shift: x.shift, kg: +x.kg, mesh: x.mesh, st: x.status, grade: s(x.grade), l: n(x.lab_l), a: n(x.lab_a), b: n(x.lab_b), white: n(x.white), fe: n(x.fe), truck: x.truck_id, at: x.created_at })),
    moves: moves.map((x) => ({ id: x.id, date: x.on_date, kind: x.kind, qty: x.qty, note: s(x.note), at: x.created_at })),
    stops: stops && stops.map((x) => ({ id: x.id, m: x.mill, from: x.start_at, to: x.end_at, why: x.reason, note: s(x.note), at: x.created_at })),
    parts: parts && pmoves && parts.map((x) => { const mv = pmoves.filter((y) => y.part_id === x.id).map((y) => ({ id: y.id, date: y.on_date, kind: y.kind, qty: +y.qty, m: y.mill, note: s(y.note), at: y.created_at })); return { id: x.id, name: x.name, unit: x.unit, place: s(x.place), low: +x.low, at: x.created_at, mv, left: Math.round(mv.reduce((a, y) => a + (y.kind === 'used' ? -y.qty : y.qty), 0) * 100) / 100 } }),
    pay: pay && breaking && pay.map((x) => ({ id: x.id, who: x.who, work: x.work, basis: x.basis, rate: +x.rate, from: x.from_date, to: x.to_date })),
    brk: (breaking || []).map((x) => ({ date: x.on_date, shift: x.shift, who: x.who, kg: +x.kg })),
    crews: crews ?? (pay || []), roles: crews !== null, names, users, log, logins, sync: sync === true, pack: pack === true, many: many === true,
  }
}
// Everything the finance app needs to reach this database, in one line to copy
export const linkCode = (k) => 'NG1.' + btoa(JSON.stringify({ u: url, a: key, k }))
export const rpc = async (fn, args) => ok(await sb.rpc(fn, args))

// ---------- files ----------
export const uuid = () => crypto.randomUUID?.() ?? '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16))
const TYPES = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }
// Phone photos are 5-10 MB: shrink to a sharp, readable size. Also turns iPhone HEIC photos into JPEG where the phone can.
async function prepare(file) {
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) return new File([file], file.name, { type: 'application/pdf' })
  try {
    const im = await createImageBitmap(file, { imageOrientation: 'from-image' }), k = Math.min(1, 2200 / Math.max(im.width, im.height)), c = document.createElement('canvas')
    c.width = Math.round(im.width * k); c.height = Math.round(im.height * k)
    const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0, c.width, c.height)
    const b = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85))
    if (b) return new File([b], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' })
  } catch {}
  if (!TYPES[file.type]) throw new Error(`${file.name}: use a photo (JPG or PNG) or a PDF.`)
  return file
}
// The file goes up first and is listed only after that worked, so a paper shown in the app always exists.
// The login on this device: { id }, { net: true } when it cannot be checked without internet, or null when nobody is signed in
export async function signedIn() { const { data, error } = await sb.auth.getSession(); return data?.session ? { id: data.session.user.id } : error && (lost(error, error.status) || !navigator.onLine) ? { net: true } : null }
// A photo made ready to be kept on the device until there is internet
export async function paperOf(truckId, kind, file) {
  const f = await prepare(file); if (f.size > 15 * 1048576) throw new Error(`${file.name} is over 15 MB.`)
  const id = uuid(); return { args: { p_id: id, p_truck: truckId, p_kind: kind, p_path: `${truckId}/${kind}-${id}.${TYPES[f.type]}`, p_name: f.name }, blob: f }
}
export async function sendPaperFile(path, blob) { const { error } = await sb.storage.from(BUCKET).upload(path, blob, { contentType: blob.type }); if (error && !/exists|duplicate/i.test(error.message)) throw nice(error, +error.statusCode || error.status) }
export async function upload(truckId, kind, file) {
  const f = await prepare(file)
  if (f.size > 15 * 1048576) throw new Error(`${file.name} is over 15 MB.`)
  const id = uuid(), path = `${truckId}/${kind}-${id}.${TYPES[f.type]}`
  ok(await sb.storage.from(BUCKET).upload(path, f, { contentType: f.type }))
  try { await rpc('ng_add_paper', { p_id: id, p_truck: truckId, p_kind: kind, p_path: path, p_name: f.name }) } catch (e) { removeFiles([path]); throw e }
}
// Files of the old app are never deleted from its storage
export const removeFiles = async (paths) => { if (paths.length) await sb.storage.from(BUCKET).remove(paths).catch(() => {}) }
export async function links(papers) {
  if (!papers.length) return {}
  const d = (await Promise.all([BUCKET, 'photos'].map((b) => [b, papers.filter((p) => p.bucket === b).map((p) => p.path)]).filter(([, l]) => l.length).map(([b, l]) => sb.storage.from(b).createSignedUrls(l, 3600).then(ok)))).flat()
  return Object.fromEntries(d.filter((x) => x.signedUrl).map((x) => [x.path, x.signedUrl]))
}
