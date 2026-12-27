import { DataPage, useRows, fmtDate, fmtDateTime, toLocalInput, Badge } from '../lib.jsx'

const KINDS = { in: 'Received', damaged: 'Damaged / scrapped', adjust: 'Count correction' }
const tone = { in: 'green', damaged: 'red', adjust: 'blue' }

export default function EmptyJumbos() {
  const stock = useRows('jumbo_empty_stock')
  const settings = useRows('plant_settings')
  const s = stock.rows[0]
  const level = Number(settings.rows.find((x) => x.key === 'jumbo_reorder_level')?.value || 0)
  const started = !!s?.since
  const low = started && level > 0 && Number(s.on_hand) <= level
  const extra = (
    <>
      {stock.error && <div className="error">Empty jumbo stock is not set up yet. Run migration_v9.sql in Supabase.</div>}
      {started ? (
        <div className="stats">
          <div className="stat"><div className="label">Empty jumbo bags left</div><div className="value">{s.on_hand}</div><div className="muted">{level > 0 ? `reorder at ${level}` : 'reorder level not set (Masters › Settings)'}</div></div>
          <div className="stat"><div className="label">Filled</div><div className="value">{s.filled}</div><div className="muted">since {fmtDate(s.since)}, taken off by itself</div></div>
          <div className="stat"><div className="label">Received</div><div className="value">{s.received}</div><div className="muted">{s.damaged} damaged</div></div>
        </div>
      ) : !stock.loading && !stock.error && <div className="notice">Count the empty jumbo bags you have today and add them as the first "Received" entry. After that, each jumbo you pack is taken off automatically.</div>}
      {low && <div className="notice bad">Only {s.on_hand} empty jumbo bags left. Time to reorder.</div>}
      {started && Number(s.on_hand) < 0 && <div className="notice bad">More jumbos were filled than received. A delivery is probably not entered.</div>}
    </>
  )
  return (
    <DataPage
      title="Empty jumbo bags"
      table="jumbo_moves"
      order="moved_at"
      dateField="moved_at"
      offline
      offlineLabel={(p) => `Empty jumbo bags: ${KINDS[p.kind]} ${p.qty}`}
      afterSave={() => stock.reload()}
      extra={extra}
      defaults={{ kind: 'in', moved_at: toLocalInput() }}
      fields={[
        { name: 'kind', label: 'Type', type: 'select', required: true, options: Object.entries(KINDS).map(([value, label]) => ({ value, label })) },
        { name: 'qty', label: 'Number of bags', type: 'number', required: true, hintFn: (v) => (v.kind === 'adjust' ? 'Use a minus number if the count is lower than shown.' : null) },
        { name: 'moved_at', label: 'When', type: 'datetime-local', required: true },
        { name: 'supplier', label: 'Supplier', showIf: (v) => v.kind === 'in' },
        { name: 'ref_no', label: 'Bill / challan no.', showIf: (v) => v.kind === 'in' },
        { name: 'notes', label: 'Notes (size, liner, reason)', type: 'textarea' },
      ]}
      columns={[
        { label: 'When', render: (r) => fmtDateTime(r.moved_at) },
        { label: 'Type', render: (r) => <Badge tone={tone[r.kind]}>{KINDS[r.kind]}</Badge> },
        { label: 'Bags', key: 'qty' },
        { label: 'Supplier / bill', render: (r) => [r.supplier, r.ref_no].filter(Boolean).join(' / ') || '-' },
        { label: 'Notes', key: 'notes' },
      ]}
    />
  )
}
