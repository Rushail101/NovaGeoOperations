import { useEffect, useState } from 'react'
import { supabase } from '../supabase.js'
import { useAuth } from '../auth.jsx'
import { canPack, can } from '../perms.js'
import { useRows, fmtKg, fmtDate, fmtDateTime, gradeLabel, certUrl, readBagNo, todayIso, Badge } from '../lib.jsx'
import { printLabels } from '../print.js'
import { OutboxList } from '../Outbox.jsx'
import { callRpc, uuid, findBag, nextJumboNo, indexAddBags, refreshBagIndex } from '../offline.js'
import { QR } from '../features.js'
import { useMeshes } from '../meshes.js'
import { toast } from '../lib.jsx'
import Scanner from '../Scanner.jsx'
import { useMillFilter } from '../Mills.jsx'
import { jumboNo } from '../fmt.js'
import EmptyJumbos from './EmptyJumbos.jsx'

const tone = { in_stock: 'green', dispatched: 'grey', rejected: 'red' }

const labelOf = (b) => ({
  bag_no: b.bag_no,
  bag_type: b.bag_type,
  weight_kg: b.weight_kg,
  batch_no: b.batches?.batch_no,
  grade: gradeLabel(b.batches?.grades, b.batches?.grade_meshes),
  mill: b.batches?.mills?.name,
  cert_url: certUrl(b.bag_no, b.batches?.cert_token),
  packed_on: fmtDate(b.packed_at),
})

function PackForm({ onDone }) {
  const mills = useRows('mills', { order: 'name', asc: true })
  const grades = useRows('grades', { order: 'name', asc: true })
  const meshes = useMeshes()
  const settings = useRows('plant_settings')
  const restart = (settings.rows.find((x) => x.key === 'bag_number_restart')?.value || 'never').trim().toLowerCase()
  const [v, setV] = useState({ mill: '', grade: '', mesh: '', date: todayIso(), first: '', list: '' })
  const [known, setKnown] = useState(undefined) // next number: undefined = not looked up, null = none yet
  const [saved, setSaved] = useState(0)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  const set = (k, x) => setV((p) => ({ ...p, [k]: x }))
  const mill = mills.rows.find((m) => m.id === v.mill)
  const sizes = meshes.rows.filter((m) => m.grade_id === v.grade && m.active)

  useEffect(() => {
    if (!v.mill || !v.date) return
    let live = true
    nextJumboNo(v.mill, v.date, restart !== 'never')
      .then((n) => { if (live) { setKnown(n); set('first', n == null ? '' : String(n)) } })
      .catch((e) => live && setErr(e.message))
    return () => { live = false }
  }, [v.mill, v.date, restart, saved])

  const weights = v.list.split(/[\s,;]+/).filter(Boolean).map(Number)
  const first = Number(v.first)
  const okFirst = Number.isInteger(first) && first > 0
  const nos = mill?.mill_no && v.date && okFirst ? weights.map((_, i) => jumboNo(v.date, mill.mill_no, first + i)) : []

  async function submit(e) {
    e.preventDefault()
    setErr(null)
    if (!mill?.mill_no) return setErr('This mill has no number yet. Add it under Masters > Mills.')
    if (!okFirst) return setErr('Enter the number of the first bag.')
    if (!weights.length || weights.some((x) => !(x > 0))) return setErr('Enter the weight of each bag, separated by spaces, commas or new lines.')
    if (weights.length > 200) return setErr('At most 200 bags at a time.')
    if (known != null && first > known && !confirm(`The next number is ${known}. Skip to ${first}?`)) return
    setBusy(true)
    const ids = weights.map(uuid)
    const tokens = weights.map(() => uuid().replace(/-/g, '').slice(0, 12))
    try {
      const r = await callRpc('create_jumbos', { p_mill: v.mill, p_grade: v.grade, p_mesh: v.mesh || null, p_date: v.date, p_first: first, p_weights: weights, p_ids: ids, p_tokens: tokens },
        `Jumbo bags ${nos[0]}${nos.length > 1 ? ` to ${first + nos.length - 1}` : ''}`, { bagNos: nos })
      if (r.queued) {
        const batch = { grade_id: v.grade, mesh_id: v.mesh || null, qc_hold: false, grades: grades.rows.find((g) => g.id === v.grade), grade_meshes: sizes.find((m) => m.id === v.mesh) }
        await indexAddBags(nos.map((no, i) => ({ id: ids[i], bag_no: no, bag_type: 'jumbo', weight_kg: weights[i], status: 'in_stock', packed_at: new Date().toISOString(), batches: { ...batch, batch_no: no } })))
        toast('No connection. Bags saved on this device and will be sent when online.')
      } else {
        toast(`Saved ${nos.length} bag${nos.length > 1 ? 's' : ''}: ${nos[0]}${nos.length > 1 ? ` to ${first + nos.length - 1}` : ''}`)
        refreshBagIndex()
      }
      set('list', '')
      setSaved((n) => n + 1)
      onDone()
    } catch (ex) {
      setErr(ex.message)
    }
    setBusy(false)
  }

  return (
    <form className="card form" onSubmit={submit}>
      <strong>Add filled jumbo bags</strong>
      <div className="split">
        <label><span>Mill</span>
          <select required value={v.mill} onChange={(e) => { setKnown(undefined); setV((p) => ({ ...p, mill: e.target.value, first: '' })) }}>
            <option value="">-</option>
            {mills.rows.filter((m) => m.active !== false).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </label>
        <label><span>Production date</span><input type="date" required max={todayIso()} value={v.date} onChange={(e) => set('date', e.target.value)} /></label>
        <label><span>Grade</span>
          <select required value={v.grade} onChange={(e) => setV((p) => ({ ...p, grade: e.target.value, mesh: '' }))}>
            <option value="">-</option>
            {grades.rows.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
        </label>
        {sizes.length > 0 && <label><span>Mesh size</span>
          <select required value={v.mesh} onChange={(e) => set('mesh', e.target.value)}>
            <option value="">-</option>
            {sizes.map((m) => <option key={m.id} value={m.id}>{m.mesh}</option>)}
          </select>
        </label>}
        <label><span>First bag number</span><input type="number" min="1" step="1" required value={v.first} onChange={(e) => set('first', e.target.value)} />
          {v.mill && known === null && <small className="muted">First time for this mill: type the number written on the first bag you are adding. After that it counts by itself.</small>}
        </label>
      </div>
      <label><span>Weight of each bag (kg), in number order: separated by spaces, commas or new lines</span>
        <textarea rows={3} value={v.list} onChange={(e) => set('list', e.target.value)} placeholder="1002 998.5 1011" />
        <small className="muted">{weights.length} bags, {weights.reduce((a, x) => a + (x || 0), 0).toLocaleString('en-IN')} kg</small>
      </label>
      {nos.length > 0 && <div className="muted">Write on the bags: <strong>{nos[0]}</strong>{nos.length > 1 && <> to <strong>{nos[nos.length - 1]}</strong></>}</div>}
      {err && <div className="error">{err}</div>}
      <div className="row"><button className="btn primary" disabled={busy || !v.mill}>{busy ? 'Saving...' : `Save ${weights.length || ''} bag${weights.length === 1 ? '' : 's'}`}</button></div>
    </form>
  )
}

function Trace() {
  const [no, setNo] = useState('')
  const [cam, setCam] = useState(false)
  const [res, setRes] = useState(null)
  const [msg, setMsg] = useState(null)

  async function find(n) {
    const bagNo = readBagNo(n ?? no)
    if (!bagNo) return
    setNo(bagNo)
    setMsg(null)
    const r = await findBag(bagNo, '*, batches(*, grades(name), grade_meshes(mesh), mills(name)), orders(order_no, customers(name)), weighments(vehicle_no, weighed_at, net_kg)')
    setRes(r.bag || null)
    if (r.error) setMsg(r.error)
  }

  return (
    <div className="card">
      <strong>Trace a bag</strong>
      <div className="row" style={{ marginTop: 8, flexWrap: 'wrap' }}>
        <input style={{ maxWidth: 260 }} placeholder="NG(1) 10" value={no} onChange={(e) => setNo(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && find()} />
        <button className="btn" onClick={() => find()}>Find</button>
        {QR && <button className="btn" onClick={() => setCam(!cam)}>{cam ? 'Close camera' : 'Scan QR'}</button>}
      </div>
      {cam && <div style={{ marginTop: 8 }}><Scanner onScan={(t) => { find(t); setCam(false) }} onClose={() => setCam(false)} /></div>}
      {msg && <div className="error">{msg}</div>}
      {res && (
        <div style={{ marginTop: 10 }}>
          <div><strong>{res.bag_no}</strong> <Badge tone={tone[res.status]}>{res.status.replace('_', ' ')}</Badge> {res.bag_type} - {fmtKg(res.weight_kg)}, packed {fmtDateTime(res.packed_at)}</div>
          <div className="muted">
            {res.batches?.batch_no !== res.bag_no && <>Batch {res.batches?.batch_no} | </>}{gradeLabel(res.batches?.grades, res.batches?.grade_meshes)} | {res.batches?.mills?.name} | produced {fmtDate(res.batches?.produced_on)}
            {res.batches?.inbound_lot_no ? ` | quartz lot ${res.batches.inbound_lot_no}` : ''}
          </div>
          <div className="muted">
            SiO2 {res.batches?.sio2_pct ?? '-'} % | Fe2O3 {res.batches?.fe2o3_pct ?? '-'} % | moisture {res.batches?.moisture_pct ?? '-'} %
            {res.batches?.lab_report_url && <> | <a href={res.batches.lab_report_url} target="_blank" rel="noreferrer">lab report</a></>}
          </div>
          {res.status === 'dispatched' && (
            <div className="muted">Dispatched {fmtDateTime(res.dispatched_at)} to {res.orders?.customers?.name} (order {res.orders?.order_no}), vehicle {res.weighments?.vehicle_no}</div>
          )}
        </div>
      )}
    </div>
  )
}

function BagStock() {
  const st = useRows('stock_summary').rows[0]
  const [out, setOut] = useState(null)
  useEffect(() => {
    supabase.from('bags').select('id', { count: 'exact', head: true }).eq('status', 'dispatched').then(({ count }) => setOut(count))
  }, [])
  const bulk = st ? Number(st.dispatched_kg) - Number(st.dispatched_bags_kg) : 0
  const loose = st ? Number(st.produced_kg) - Number(st.packed_kg) - bulk : null
  const mills = useRows('mill_stock', { order: 'name', asc: true })
  return (
    <div className="stats">
      {mills.rows.map((m) => (
        <div className="stat" key={m.mill_id}><div className="label">{m.name}: filled jumbos in stock</div><div className="value">{m.jumbo_in_stock}</div><div className="muted">{fmtKg(m.jumbo_in_stock_kg)}</div></div>
      ))}
      <div className="stat"><div className="label">All bags in stock</div><div className="value">{st?.bags_in_stock ?? '-'}</div><div className="muted">{fmtKg(st?.packed_in_stock_kg)}</div></div>
      <div className="stat"><div className="label">Bags shipped out</div><div className="value">{out ?? '-'}</div><div className="muted">{fmtKg(st?.dispatched_bags_kg)}</div></div>
      <div className="stat"><div className="label">Powder not yet packed</div><div className="value">{fmtKg(loose)}</div><div className="muted">goes down as bags are made</div></div>
    </div>
  )
}

export default function Bags() {
  const [tab, setTab] = useState('Filled bags')
  return (
    <div>
      <div className="tabs">
        {['Filled bags', 'Empty jumbo bags'].map((k) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{k}</button>)}
      </div>
      {tab === 'Filled bags' ? <FilledBags /> : <EmptyJumbos />}
    </div>
  )
}

function FilledBags() {
  const [mill, millTabs] = useMillFilter()
  const { role } = useAuth()
  const { rows, loading, error, reload } = useRows('bags', {
    select: '*, batches!inner(batch_no, cert_token, mill_id, grades(name), grade_meshes(mesh), mills(name)), orders(order_no), packer:profiles!packed_by(full_name, username)',
    order: 'packed_at',
    limit: 500,
    eq: mill ? ['batches.mill_id', mill] : undefined,
  })
  const [status, setStatus] = useState('in_stock')
  const [q, setQ] = useState('')
  const [sel, setSel] = useState({})
  const [layout, setLayout] = useState('sheet')

  // newest first; bags saved together share a time, so the number decides
  const sorted = [...rows].sort((a, b) => String(b.packed_at).localeCompare(String(a.packed_at)) || (b.serial_no || 0) - (a.serial_no || 0))
  const shown = sorted.filter(
    (b) =>
      (!status || b.status === status) &&
      (!q || (b.bag_no + ' ' + (b.batches?.batch_no || '')).toLowerCase().includes(q.toLowerCase()))
  )
  const chosen = shown.filter((b) => sel[b.id])
  const total = shown.reduce((a, b) => a + Number(b.weight_kg), 0)

  async function reject(b) {
    if (!confirm(`Mark ${b.bag_no} as rejected (removed from stock)?`)) return
    const { error } = await supabase.from('bags').update({ status: 'rejected' }).eq('id', b.id).eq('status', 'in_stock')
    if (error) alert(error.message)
    reload()
  }

  return (
    <section>
      <div className="head"><h2>Bags</h2></div>
      <BagStock />
      {canPack(role) && <PackForm onDone={reload} />}
      <OutboxList filter={(i) => ['create_jumbos', 'create_bags_numbered'].includes(i.fn)} title="Bags saved offline, waiting to send" />
      <Trace />
      {millTabs}
      <div className="row" style={{ flexWrap: 'wrap', margin: '10px 0', alignItems: 'center' }}>
        <div className="tabs">
          {[['in_stock', 'In stock'], ['dispatched', 'Dispatched'], ['rejected', 'Rejected'], ['', 'All']].map(([v, l]) => (
            <button key={v} className={status === v ? 'on' : ''} onClick={() => setStatus(v)}>{l}</button>
          ))}
        </div>
        <input style={{ maxWidth: 220 }} placeholder="Search bag number" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <p className="muted">{shown.length} bags, {fmtKg(total)}</p>
      {QR && chosen.length > 0 && (
        <div className="row" style={{ marginBottom: 8, alignItems: 'center' }}>
          <select style={{ width: 'auto' }} value={layout} onChange={(e) => setLayout(e.target.value)}>
            <option value="sheet">A4 sheet</option><option value="label">70 x 50 mm label</option>
          </select>
          <button className="btn primary" onClick={() => printLabels(null, chosen.map(labelOf), { layout })}>Print {chosen.length} labels</button>
        </div>
      )}
      {error && <div className="error">{error}</div>}
      {loading ? <p className="muted">Loading...</p> : (
        <div className="tablewrap">
          <table className="stack">
            <thead><tr>
              {QR && <th><input type="checkbox" onChange={(e) => setSel(Object.fromEntries(shown.map((b) => [b.id, e.target.checked])))} /></th>}
              <th>Bag no.</th><th>Mill</th><th>Weight</th><th>Grade</th><th>Packed</th><th>By</th><th>Status</th><th>Order</th><th />
            </tr></thead>
            <tbody>
              {shown.map((b) => (
                <tr key={b.id}>
                  {QR && <td data-label=""><input type="checkbox" checked={!!sel[b.id]} onChange={(e) => setSel({ ...sel, [b.id]: e.target.checked })} /></td>}
                  <td data-label="Bag no."><strong>{b.bag_no}</strong></td>
                  <td data-label="Mill">{b.batches?.mills?.name || '-'}</td>
                  <td data-label="Weight">{fmtKg(b.weight_kg)}</td>
                  <td data-label="Grade">{gradeLabel(b.batches?.grades, b.batches?.grade_meshes)}</td>
                  <td data-label="Packed">{fmtDateTime(b.packed_at)}</td>
                  <td data-label="By">{b.packer?.full_name || b.packer?.username || '-'}</td>
                  <td data-label="Status"><Badge tone={tone[b.status]}>{b.status.replace('_', ' ')}</Badge></td>
                  <td data-label="Order">{b.orders?.order_no || '-'}</td>
                  <td className="actions">{b.status === 'in_stock' && can(role, 'bags', 'update') && <button className="link danger" onClick={() => reject(b)}>Reject</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows.length >= 500 && <p className="muted">Showing the latest 500 bags. Use Trace to look up older ones.</p>}
    </section>
  )
}
