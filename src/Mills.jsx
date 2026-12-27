import { useState } from 'react'
import { useRows, fmtKg, fmtNum } from './lib.jsx'

// All | Mill 1 | Mill 2. Usage: const [mill, tabs] = useMillFilter()
export function useMillFilter() {
  const mills = useRows('mills', { order: 'name', asc: true })
  const [mill, setMill] = useState('')
  const tabs = (
    <div className="tabs">
      {[{ id: '', name: 'All mills' }, ...mills.rows].map((m) => (
        <button key={m.id} type="button" className={mill === m.id ? 'on' : ''} onClick={() => setMill(m.id)}>{m.name}</button>
      ))}
    </div>
  )
  return [mill, tabs]
}

// Pure: production figures of one mill from its runs and downtime
export function millFigures(runs, downtime, millId) {
  const rs = runs.filter((r) => r.mill_id === millId)
  const sum = (xs, k) => xs.reduce((a, x) => a + Number(x[k] || 0), 0)
  const both = rs.filter((r) => Number(r.feed_kg) > 0 && r.output_kg != null)
  const metered = rs.filter((r) => r.kwh_used != null && Number(r.output_kg) > 0)
  return {
    hours: sum(rs, 'hours'), feed: sum(rs, 'feed_kg'), output: sum(rs, 'output_kg'),
    yieldPct: both.length ? (sum(both, 'output_kg') / sum(both, 'feed_kg')) * 100 : null,
    kwhPerT: metered.length ? sum(metered, 'kwh_used') / (sum(metered, 'output_kg') / 1000) : null,
    down: sum(downtime.filter((d) => d.mill_id === millId), 'hours'),
  }
}

export function MillCards({ since }) {
  const range = since ? { field: 'started_at', from: since } : undefined
  const mills = useRows('mills', { order: 'name', asc: true })
  const runs = useRows('mill_runs', { select: 'id, mill_id, hours, feed_kg, output_kg, kwh_used', order: 'id', range, limit: 20000 })
  const downtime = useRows('downtime', { select: 'id, mill_id, hours', order: 'id', range, limit: 20000 })
  const stock = useRows('mill_stock')
  return (
    <div className="stats">
      {mills.rows.filter((m) => m.active !== false).map((m) => {
        const f = millFigures(runs.rows, downtime.rows, m.id)
        const s = stock.rows.find((x) => x.mill_id === m.id)
        return (
          <div className="stat" key={m.id}>
            <div className="label">{m.name}</div>
            <div className="value">{fmtKg(f.output)}</div>
            <div className="muted">made from {fmtKg(f.feed)} feed{f.yieldPct != null ? `, ${fmtNum(f.yieldPct, 1)}% yield` : ''}</div>
            <div className="muted">{fmtNum(f.hours, 1)} h run, {fmtNum(f.down, 1)} h down{f.kwhPerT != null ? `, ${fmtNum(f.kwhPerT, 0)} kWh/t` : ''}</div>
            {s && <div className="muted">In stock now: {s.jumbo_in_stock} filled jumbo bags</div>}
          </div>
        )
      })}
    </div>
  )
}
