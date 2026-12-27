import { useState } from 'react'
import { FileDown, Eye } from 'lucide-react'
import { supabase } from '../supabase.js'
import { useAuth } from '../auth.jsx'
import { fmtDate, fmtDateTime, gradeLabel } from '../lib.jsx'
import { missingPapers, permitProblems, permitVariance } from '../papers.js'
import { computeDue } from '../due.js'
import { checkSpec, effectiveSpec } from '../spec.js'
import { liningProjection } from './Lining.jsx'

const n = (x, d = 2) => (x == null || x === '' ? '-' : Number(x).toLocaleString('en-IN', { maximumFractionDigits: d }))
const R = (header) => ({ header, align: 'right' })
const C = (header) => ({ header })
const sum = (rows, f) => rows.reduce((a, r) => a + Number(f(r) || 0), 0)
const group = (rows, key) => {
  const m = new Map()
  for (const r of rows) {
    const k = key(r) ?? '-'
    if (!m.has(k)) m.set(k, [])
    m.get(k).push(r)
  }
  return [...m.entries()]
}
// Every row, read 1,000 at a time (the server's limit per request)
async function allRows(make) {
  const rows = []
  for (;;) {
    const d = must(await make().range(rows.length, rows.length + 999))
    rows.push(...d)
    if (d.length < 1000) return rows
  }
}
const must = ({ data, error }) => {
  if (error) throw new Error(error.message)
  return data || []
}
const period = (p) => `Period: ${fmtDate(p.from)} to ${fmtDate(p.to)}`
const yesNo = (b) => (b ? 'Yes' : 'No')

export const REPORTS = [
  {
    id: 'production',
    title: 'Production summary',
    desc: 'Mill run-hours, feed, output, yield and power per mill.',
    ranged: true,
    async build(p) {
      const runs = must(await supabase.from('mill_runs').select('*, mills(name), grades(name), grade_meshes(mesh), orders(order_no)').gte('started_at', p.fromIso).lte('started_at', p.toIso).order('started_at'))
      const [dt, dust] = await Promise.all([
        supabase.from('downtime').select('*, mills(name)').gte('started_at', p.fromIso).lte('started_at', p.toIso).order('started_at').then(must),
        supabase.from('dust_logs').select('*').gte('logged_on', p.from).lte('logged_on', p.to).then(must),
      ])
      const reasons = { power_cut: 'Power cut', breakdown: 'Breakdown', no_material: 'No material', cleaning: 'Cleaning', changeover: 'Grade changeover', other: 'Other' }
      const feed = sum(runs, (r) => r.feed_kg), out = sum(runs, (r) => r.output_kg)
      const dustKg = sum(dust, (d) => d.qty_kg)
      const lossKg = feed - out - dustKg
      const kRuns = runs.filter((r) => r.kwh_used != null && r.output_kg > 0)
      const kwhT = kRuns.length ? sum(kRuns, (r) => r.kwh_used) / (sum(kRuns, (r) => r.output_kg) / 1000) : null
      return {
        title: 'Production summary',
        subtitle: period(p),
        summary: [
          ['Mill runs', runs.length], ['Run-hours', n(sum(runs, (r) => r.hours))], ['Feed', `${n(feed)} kg`],
          ['Powder produced', `${n(out)} kg`], ['Yield', feed > 0 ? `${n((out / feed) * 100, 1)} %` : '-'], ['Power per tonne', kwhT != null ? `${n(kwhT, 0)} kWh/t` : '-'],
          ['Dust and fines collected', `${n(dustKg)} kg`], ['Unaccounted loss (feed - output - dust)', feed > 0 ? `${n(lossKg)} kg (${n((lossKg / feed) * 100, 1)} %)` : '-'], ['Downtime logged', `${n(sum(dt, (d) => d.hours))} h`],
        ],
        sections: [
          {
            heading: 'By mill',
            columns: [C('Mill'), R('Runs'), R('Run-hours'), R('Feed (kg)'), R('Output (kg)'), R('Yield %'), R('kWh/t')],
            rows: group(runs, (r) => r.mills?.name).map(([m, rs]) => {
              const f = sum(rs, (r) => r.feed_kg), o = sum(rs, (r) => r.output_kg)
              const kr = rs.filter((r) => r.kwh_used != null && r.output_kg > 0)
              return [m, rs.length, n(sum(rs, (r) => r.hours)), n(f), n(o), f > 0 ? n((o / f) * 100, 1) : '-', kr.length ? n(sum(kr, (r) => r.kwh_used) / (sum(kr, (r) => r.output_kg) / 1000), 0) : '-']
            }),
          },
          {
            heading: 'By shift',
            columns: [C('Shift'), R('Runs'), R('Run-hours'), R('Feed (kg)'), R('Output (kg)'), R('Yield %')],
            rows: group(runs, (r) => r.shift || 'not recorded').sort((a, b) => String(a[0]).localeCompare(String(b[0]))).map(([sh, rs]) => {
              const f = sum(rs, (r) => r.feed_kg), o = sum(rs, (r) => r.output_kg)
              return [sh, rs.length, n(sum(rs, (r) => r.hours)), n(f), n(o), f > 0 ? n((o / f) * 100, 1) : '-']
            }),
          },
          {
            heading: 'Downtime by reason',
            columns: [C('Reason'), R('Stops'), R('Hours')],
            rows: group(dt, (d) => reasons[d.reason]).map(([r, ds]) => [r, ds.length, n(sum(ds, (d) => d.hours))]),
            foot: ['Total', dt.length, n(sum(dt, (d) => d.hours))],
          },
          {
            heading: 'Dust and fines',
            columns: [C('Went to'), R('Kg')],
            rows: group(dust, (d) => d.disposition).map(([k, ds]) => [k, n(sum(ds, (d) => d.qty_kg))]),
          },
          {
            heading: 'Run details',
            columns: [C('Started'), C('Mill'), R('Hours'), C('Grade'), R('Feed (kg)'), R('Output (kg)'), R('Yield %'), R('kWh/t'), C('Order'), C('Operator')],
            rows: runs.map((r) => [fmtDateTime(r.started_at), r.mills?.name || '-', r.hours ?? 'running', gradeLabel(r.grades, r.grade_meshes), n(r.feed_kg), n(r.output_kg),
              r.feed_kg > 0 && r.output_kg != null ? n((r.output_kg / r.feed_kg) * 100, 1) : '-', r.kwh_used != null && r.output_kg > 0 ? n(r.kwh_used / (r.output_kg / 1000), 0) : '-', r.orders?.order_no || '-', r.operator || '-']),
          },
        ],
      }
    },
  },
  {
    id: 'weighments',
    title: 'Weighment register',
    desc: 'Every inbound, mill feed and dispatch weighment with totals.',
    ranged: true,
    async build(p) {
      const w = must(await supabase.from('weighments').select('*, suppliers(name), mills(name), orders(order_no), creator:profiles!created_by(full_name, username)').gte('weighed_at', p.fromIso).lte('weighed_at', p.toIso).order('weighed_at'))
      const label = { inbound: 'Inbound quartz', mill_feed: 'Mill feed', dispatch: 'Dispatch' }
      return {
        title: 'Weighment register',
        subtitle: period(p),
        summary: ['inbound', 'mill_feed', 'dispatch'].map((t) => {
          const rs = w.filter((x) => x.type === t)
          return [label[t], `${n(sum(rs, (r) => r.net_kg))} kg in ${rs.length} weighments`]
        }),
        sections: [{
          columns: [C('When'), C('Type'), C('Vehicle'), R('Gross (kg)'), R('Tare (kg)'), R('Net (kg)'), C('Reference'), C('Invoice'), C('Permit'), R('vs permit %'), C('Papers'), C('By')],
          rows: w.map((r) => [fmtDateTime(r.weighed_at), label[r.type], r.vehicle_no || '-', n(r.gross_kg), n(r.tare_kg), n(r.net_kg), r.orders?.order_no || r.mills?.name || r.suppliers?.name || r.lot_no || '-',
            (r.type === 'inbound' ? r.supplier_invoice_no : r.invoice_no) || '-', r.permit_no || '-', permitVariance(r) != null ? n(permitVariance(r), 1) : '-',
            r.type === 'mill_feed' ? '-' : missingPapers(r).length ? 'missing: ' + missingPapers(r).join(', ') : 'complete', r.creator?.full_name || r.creator?.username || '-']),
          foot: ['Total', '', '', n(sum(w, (r) => r.gross_kg)), n(sum(w, (r) => r.tare_kg)), n(sum(w, (r) => r.net_kg)), '', '', '', '', '', ''],
        }],
      }
    },
  },
  {
    id: 'dispatch',
    title: 'Dispatch report',
    desc: 'Trucks sent out, by customer and by load.',
    ranged: true,
    async build(p) {
      const w = must(await supabase.from('weighments').select('*, orders(order_no, customers(name))').eq('type', 'dispatch').gte('weighed_at', p.fromIso).lte('weighed_at', p.toIso).order('weighed_at'))
      const bags = await allRows(() => supabase.from('bags').select('id, dispatch_weighment_id').not('dispatch_weighment_id', 'is', null).gte('dispatched_at', p.fromIso).lte('dispatched_at', p.toIso).order('id'))
      const cnt = {}
      bags.forEach((b) => (cnt[b.dispatch_weighment_id] = (cnt[b.dispatch_weighment_id] || 0) + 1))
      return {
        title: 'Dispatch report',
        subtitle: period(p),
        summary: [['Trucks', w.length], ['Bags dispatched', sum(w, (r) => cnt[r.id])], ['Net dispatched', `${n(sum(w, (r) => r.net_kg))} kg`], ['Trucks without an invoice number', w.filter((r) => !r.invoice_no).length]],
        sections: [
          {
            heading: 'By customer',
            columns: [C('Customer'), R('Trucks'), R('Bags'), R('Net (kg)')],
            rows: group(w, (r) => r.orders?.customers?.name).map(([c, rs]) => [c, rs.length, sum(rs, (r) => cnt[r.id]), n(sum(rs, (r) => r.net_kg))]),
          },
          {
            heading: 'Loads',
            columns: [C('When'), C('Slip'), C('Customer'), C('Order'), C('Vehicle'), C('Invoice'), C('E-way bill'), R('Bags'), R('Net (kg)')],
            rows: w.map((r) => [fmtDateTime(r.weighed_at), 'D-' + r.id.slice(0, 8).toUpperCase(), r.orders?.customers?.name || '-', r.orders?.order_no || '-', r.vehicle_no || '-', r.invoice_no || 'MISSING', r.eway_bill_no || '-', cnt[r.id] || 0, n(r.net_kg)]),
            foot: ['Total', '', '', '', '', '', '', sum(w, (r) => cnt[r.id]), n(sum(w, (r) => r.net_kg))],
          },
        ],
      }
    },
  },
  {
    id: 'stock',
    title: 'Stock position',
    desc: 'Raw quartz, unpacked powder and packed bags in stock right now.',
    ranged: false,
    async build() {
      const [st] = must(await supabase.from('stock_summary').select('*'))
      const bags = await allRows(() => supabase.from('bags').select('id, weight_kg, bag_type, batches(batch_no, sio2_pct, fe2o3_pct, grades(name), grade_meshes(mesh), mills(name))').eq('status', 'in_stock').order('id'))
      const bulk = Number(st.dispatched_kg) - Number(st.dispatched_bags_kg)
      return {
        title: 'Stock position',
        subtitle: `As of ${new Date().toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}`,
        summary: [
          ['Raw quartz in yard', `${n(Number(st.inbound_kg) - Number(st.fed_kg))} kg`],
          ['Powder not yet packed', `${n(Number(st.produced_kg) - Number(st.packed_kg) - bulk)} kg`],
          ['Packed, ready to dispatch', `${n(st.packed_in_stock_kg)} kg in ${st.bags_in_stock} bags`],
        ],
        sections: [{
          heading: 'Packed stock by mill',
          columns: [C('Mill'), C('Type'), R('Bags'), R('Weight (kg)')],
          rows: group(bags, (b) => `${b.batches?.mills?.name || 'No mill'}|${b.bag_type}`).map(([k, rs]) => [...k.split('|'), rs.length, n(sum(rs, (x) => x.weight_kg))]),
        }, {
          heading: 'Packed stock by lot',
          columns: [C('Batch'), C('Grade'), C('Type'), R('Bags'), R('Weight (kg)'), R('SiO2 %'), R('Fe2O3 %')],
          rows: group(bags, (b) => `${b.batches?.batch_no}|${b.bag_type}`).map(([k, rs]) => {
            const b = rs[0]
            return [b.batches?.batch_no, gradeLabel(b.batches?.grades, b.batches?.grade_meshes), b.bag_type, rs.length, n(sum(rs, (x) => x.weight_kg)), n(b.batches?.sio2_pct, 3), n(b.batches?.fe2o3_pct, 4)]
          }),
          foot: ['Total', '', '', bags.length, n(sum(bags, (x) => x.weight_kg)), '', ''],
        }],
      }
    },
  },
  {
    id: 'orders',
    title: 'Order status',
    desc: 'Orders placed in the period with dispatched and pending quantities.',
    ranged: true,
    async build(p) {
      const o = must(await supabase.from('orders').select('*, customers(name), grades(name), grade_meshes(mesh)').gte('created_at', p.fromIso).lte('created_at', p.toIso).order('created_at'))
      const pr = Object.fromEntries(must(await supabase.from('order_progress').select('*')).map((x) => [x.id, x]))
      return {
        title: 'Order status',
        subtitle: period(p) + ' (orders created in this period)',
        summary: [['Orders', o.length], ['Ordered', `${n(sum(o, (r) => r.qty_kg))} kg`], ['Dispatched', `${n(sum(o, (r) => pr[r.id]?.dispatched_kg))} kg`], ['Still to dispatch', `${n(sum(o.filter((r) => !['cancelled', 'dispatched'].includes(r.status)), (r) => pr[r.id]?.pending_kg))} kg`]],
        sections: [{
          columns: [C('Order'), C('Date'), C('Customer'), C('Grade'), R('Ordered (kg)'), R('Dispatched (kg)'), R('Pending (kg)'), C('Due'), C('Status')],
          rows: o.map((r) => [r.order_no, fmtDate(r.created_at), r.customers?.name || '-', gradeLabel(r.grades, r.grade_meshes), n(r.qty_kg), n(pr[r.id]?.dispatched_kg ?? 0), n(pr[r.id]?.pending_kg ?? r.qty_kg), r.due_date ? fmtDate(r.due_date) : '-', r.status.replace('_', ' ')]),
        }],
      }
    },
  },
  {
    id: 'quality',
    title: 'Quality and whiteness report',
    desc: 'Lab results per batch: whiteness, SiO2, Fe2O3, moisture, pass rate against spec and QC holds.',
    ranged: true,
    async build(p) {
      const b = must(await supabase.from('batches').select('*, mills(name), grades(*), grade_meshes(*)').gte('produced_on', p.from).lte('produced_on', p.to).order('produced_on'))
      const tested = b.filter((x) => x.whiteness_pct != null)
      const avg = (rows, f) => (rows.length ? sum(rows, f) / rows.length : null)
      const verdict = (x) => {
        const c = checkSpec(x, effectiveSpec(null, x.grades, x.grade_meshes))
        return !c.limited ? 'no limits set' : c.fails.length ? 'FAIL' : c.untested.length ? 'untested' : 'pass'
      }
      const checked = b.filter((x) => verdict(x) !== 'no limits set' && verdict(x) !== 'untested')
      const passed = checked.filter((x) => verdict(x) === 'pass')
      return {
        title: 'Quality and whiteness report',
        subtitle: period(p),
        summary: [
          ['Batches', b.length], ['Whiteness tested', `${tested.length} of ${b.length}`], ['Average whiteness', avg(tested, (x) => x.whiteness_pct) != null ? `${n(avg(tested, (x) => x.whiteness_pct), 1)} %` : '-'],
          ['Pass rate against grade limits', checked.length ? `${n((passed.length / checked.length) * 100, 0)} % (${passed.length} of ${checked.length})` : '-'], ['On QC hold now', b.filter((x) => x.qc_hold).length],
        ],
        sections: [
          {
            heading: 'By grade and mesh',
            columns: [C('Grade'), R('Batches'), R('Avg whiteness %'), R('Min whiteness %'), R('Avg SiO2 %'), R('Avg Fe2O3 %')],
            rows: group(b, (x) => gradeLabel(x.grades, x.grade_meshes)).map(([g, rs]) => {
              const t = rs.filter((x) => x.whiteness_pct != null)
              const mn = t.length ? Math.min(...t.map((x) => Number(x.whiteness_pct))) : null
              return [g, rs.length, n(avg(t, (x) => x.whiteness_pct), 1), n(mn, 1), n(avg(rs.filter((x) => x.sio2_pct != null), (x) => x.sio2_pct), 2), n(avg(rs.filter((x) => x.fe2o3_pct != null), (x) => x.fe2o3_pct), 3)]
            }),
          },
          {
            heading: 'By mill',
            columns: [C('Mill'), R('Batches'), R('Avg whiteness %'), R('Avg Fe2O3 %')],
            rows: group(b, (x) => x.mills?.name).map(([m, rs]) => [m, rs.length, n(avg(rs.filter((x) => x.whiteness_pct != null), (x) => x.whiteness_pct), 1), n(avg(rs.filter((x) => x.fe2o3_pct != null), (x) => x.fe2o3_pct), 3)]),
          },
          {
            heading: 'Batches',
            columns: [C('Batch'), C('Date'), C('Mill'), C('Grade'), C('Lot'), R('Whiteness %'), R('SiO2 %'), R('Fe2O3 %'), R('Moisture %'), C('Result'), C('Hold')],
            rows: b.map((x) => [x.batch_no, fmtDate(x.produced_on), x.mills?.name || '-', gradeLabel(x.grades, x.grade_meshes), x.inbound_lot_no || '-', n(x.whiteness_pct, 1), n(x.sio2_pct, 2), n(x.fe2o3_pct, 3), n(x.moisture_pct), verdict(x), x.qc_hold ? x.hold_reason || 'ON HOLD' : '']),
          },
        ],
      }
    },
  },
  {
    id: 'spares',
    title: 'Spares and consumables',
    desc: 'Stock against reorder levels, and what was used on each mill.',
    ranged: true,
    async build(p) {
      const [items, moves] = await Promise.all([
        supabase.from('spare_stock').select('*').order('name').then(must),
        supabase.from('spare_moves').select('*, spare_items(name, unit, category), mills(name)').gte('moved_at', p.fromIso).lte('moved_at', p.toIso).order('moved_at').then(must),
      ])
      const low = items.filter((i) => i.active && Number(i.reorder_level) > 0 && Number(i.on_hand) <= Number(i.reorder_level))
      const out = moves.filter((m) => m.kind === 'out')
      return {
        title: 'Spares and consumables',
        subtitle: period(p) + ' (movements); stock is as of now',
        summary: [['Items', items.filter((i) => i.active).length], ['At or below reorder level', low.length], ['Issues in period', out.length]],
        sections: [
          { heading: 'Stock now', columns: [C('Item'), C('Category'), R('On hand'), C('Unit'), R('Reorder at'), C('Status')], rows: items.filter((i) => i.active).map((i) => [i.name, i.category.replace('_', ' '), n(i.on_hand), i.unit, n(i.reorder_level), low.includes(i) ? 'REORDER' : 'ok']) },
          { heading: 'Used in period, by item', columns: [C('Item'), C('Mill'), R('Quantity')], rows: group(out, (m) => `${m.spare_items?.name}|${m.mills?.name || 'no mill noted'}`).map(([k, rs]) => { const [i, m] = k.split('|'); return [i, m, `${n(sum(rs, (r) => r.qty))} ${rs[0].spare_items?.unit || ''}`] }) },
          { heading: 'Movements', columns: [C('When'), C('Item'), C('Type'), R('Qty'), C('Mill'), C('Supplier / bill')], rows: moves.map((m) => [fmtDateTime(m.moved_at), m.spare_items?.name || '-', m.kind, n(m.qty), m.mills?.name || '-', [m.supplier, m.ref_no].filter(Boolean).join(' / ') || '-']) },
        ],
      }
    },
  },
  {
    id: 'compliance',
    title: 'Compliance and paperwork',
    desc: 'Inbound loads against their permits, loads with missing papers, licence and lease expiry, stock count differences.',
    ranged: true,
    async build(p) {
      const [w, lic, sup, settings, counts] = await Promise.all([
        supabase.from('weighments').select('*, suppliers(name)').in('type', ['inbound', 'dispatch']).gte('weighed_at', p.fromIso).lte('weighed_at', p.toIso).order('weighed_at').then(must),
        supabase.from('licences').select('*').order('valid_until').then(must),
        supabase.from('suppliers').select('name, lease_no, lease_valid_until').order('name').then(must),
        supabase.from('plant_settings').select('*').then(must),
        supabase.from('stock_counts').select('*').gte('counted_on', p.from).lte('counted_on', p.to).order('counted_on').then(must),
      ])
      const limit = Number(settings.find((x) => x.key === 'permit_variance_pct')?.value ?? 3)
      const inb = w.filter((x) => x.type === 'inbound')
      const left = (d) => (d ? Math.ceil((new Date(d + 'T23:59:59+05:30').getTime() - Date.now()) / 86400000) : null)
      const status = (d) => { const l = left(d); return l == null ? '-' : l < 0 ? `EXPIRED ${-l} d ago` : `${l} d left` }
      const noPapers = w.filter((x) => missingPapers(x).length)
      const flagged = inb.filter((x) => permitProblems(x, limit).length)
      return {
        title: 'Compliance and paperwork',
        subtitle: period(p),
        summary: [
          ['Inbound loads', inb.length], ['Loads with papers missing', noPapers.length], [`Permit checks (over ${limit}% or expired)`, flagged.length],
          ['Licences expired or within 30 days', lic.filter((l) => left(l.valid_until) != null && left(l.valid_until) <= 30).length],
          ['Supplier leases expired or within 30 days', sup.filter((l) => left(l.lease_valid_until) != null && left(l.lease_valid_until) <= 30).length],
        ],
        sections: [
          {
            heading: 'Inbound loads against permits',
            columns: [C('Date'), C('Vehicle'), C('Supplier'), C('Invoice'), C('Permit'), R('Permit qty (kg)'), R('Net (kg)'), R('Diff %'), C('Check')],
            rows: inb.map((x) => [fmtDate(x.weighed_at), x.vehicle_no || '-', x.suppliers?.name || '-', x.supplier_invoice_no || '-', x.permit_no || '-', n(x.permit_qty_kg), n(x.net_kg), permitVariance(x) != null ? n(permitVariance(x), 1) : '-', permitProblems(x, limit).join('; ') || '']),
            foot: ['Total', '', '', '', '', n(sum(inb, (x) => x.permit_qty_kg)), n(sum(inb, (x) => x.net_kg)), '', ''],
          },
          { heading: 'Loads with papers missing', columns: [C('Date'), C('Type'), C('Vehicle'), C('Missing')], rows: noPapers.map((x) => [fmtDate(x.weighed_at), x.type, x.vehicle_no || '-', missingPapers(x).join(', ')]) },
          { heading: 'Plant licences', columns: [C('Licence'), C('Number'), C('Issued by'), C('Valid until'), C('Status')], rows: lic.map((l) => [l.name, l.licence_no || '-', l.issued_by || '-', l.valid_until ? fmtDate(l.valid_until) : '-', status(l.valid_until)]) },
          { heading: 'Supplier mining leases', columns: [C('Supplier'), C('Lease no.'), C('Valid until'), C('Status')], rows: sup.map((l) => [l.name, l.lease_no || '-', l.lease_valid_until ? fmtDate(l.lease_valid_until) : '-', status(l.lease_valid_until)]) },
          { heading: 'Physical stock counts', columns: [C('Date'), C('Counted'), R('System (kg)'), R('Actual (kg)'), R('Difference (kg)')], rows: counts.map((c) => [fmtDate(c.counted_on), c.location.replace('_', ' '), n(c.system_kg), n(c.counted_kg), n(c.diff_kg)]) },
        ],
      }
    },
  },
  {
    id: 'maintenance',
    title: 'Maintenance report',
    desc: 'Work done, breakdowns and downtime, plus what is due now.',
    ranged: true,
    async build(p) {
      const logs = must(await supabase.from('maintenance_logs').select('*, assets(name)').gte('done_at', p.fromIso).lte('done_at', p.toIso).order('done_at'))
      const [sch, ast, hrs] = await Promise.all([
        supabase.from('maintenance_schedules').select('*').then(must),
        supabase.from('assets').select('*').then(must),
        supabase.from('mill_total_hours').select('*').then(must),
      ])
      const due = computeDue(sch, ast, hrs).filter((d) => d.state !== 'ok')
      const bd = logs.filter((l) => l.type === 'breakdown')
      return {
        title: 'Maintenance report',
        subtitle: period(p),
        summary: [['Jobs logged', logs.length], ['Breakdowns', bd.length], ['Breakdown downtime', `${n(sum(bd, (l) => l.downtime_hours))} h`], ['Total downtime', `${n(sum(logs, (l) => l.downtime_hours))} h`], ['Tasks due or overdue now', due.length]],
        sections: [
          { heading: 'Due or overdue now', columns: [C('Asset'), C('Task'), C('Status'), C('Detail')], rows: due.map((d) => [d.asset?.name || '-', d.task, d.state === 'due' ? 'Overdue' : 'Due soon', d.detail]) },
          { heading: 'Work log', columns: [C('When'), C('Asset'), C('Type'), C('Details'), R('Downtime (h)'), C('By')], rows: logs.map((l) => [fmtDateTime(l.done_at), l.assets?.name || '-', l.type, l.description || '-', n(l.downtime_hours), l.done_by || '-']) },
        ],
      }
    },
  },
  {
    id: 'lining',
    title: 'Resin lining report',
    desc: 'Lining inspections and wear rate for each mill.',
    ranged: false,
    async build() {
      const [ins, mills, hrs] = await Promise.all([
        supabase.from('lining_inspections').select('*, mills(name)').order('inspected_at').then(must),
        supabase.from('mills').select('*').then(must),
        supabase.from('mill_total_hours').select('*').then(must),
      ])
      return {
        title: 'Resin lining report',
        subtitle: `All inspections, as of ${fmtDate(new Date())}`,
        summary: mills.map((m) => {
          const pr = liningProjection(m, ins, hrs.find((h) => h.mill_id === m.id)?.total_hours)
          return [m.name, pr.rate > 0 ? `wear ${n(pr.rate)} mm per 100 h${pr.hoursLeft != null ? `, about ${n(pr.hoursLeft, 0)} run-hours left` : ''}` : pr.note || '-']
        }),
        sections: [{
          columns: [C('Date'), C('Mill'), R('Run-hours'), R('Min (mm)'), R('Avg (mm)'), R('Lifted %'), C('Cracks'), C('Stone loss'), C('Iron seen'), C('Condition')],
          rows: ins.map((i) => [fmtDate(i.inspected_at), i.mills?.name || '-', n(i.mill_hours_at_inspection, 1), n(i.min_thickness_mm, 1), n(i.avg_thickness_mm, 1), n(i.debonded_area_pct, 1), yesNo(i.cracks), yesNo(i.stone_loss_noted), yesNo(i.iron_contamination_noted), i.condition.replace('_', ' ')]),
        }],
      }
    },
  },
]

const iso = (d) => d.toLocaleDateString('en-CA') // yyyy-mm-dd in local time
function presets() {
  const t = new Date()
  const first = new Date(t.getFullYear(), t.getMonth(), 1)
  const lastFrom = new Date(t.getFullYear(), t.getMonth() - 1, 1)
  const lastTo = new Date(t.getFullYear(), t.getMonth(), 0)
  const wk = new Date(Date.now() - 6 * 86400000)
  return [
    ['Today', iso(t), iso(t)],
    ['Last 7 days', iso(wk), iso(t)],
    ['This month', iso(first), iso(t)],
    ['Last month', iso(lastFrom), iso(lastTo)],
  ]
}

function Preview({ report }) {
  return (
    <div className="card">
      <h3>{report.title}</h3>
      <p className="muted">{report.subtitle}</p>
      {report.summary?.length > 0 && (
        <div className="stats" style={{ margin: '10px 0' }}>
          {report.summary.map(([k, v]) => (
            <div className="stat" key={k}><div className="label">{k}</div><div className="value" style={{ fontSize: 24 }}>{v}</div></div>
          ))}
        </div>
      )}
      {report.sections.map((s, i) => (
        <div key={i} style={{ marginTop: 14 }}>
          {s.heading && <h3 style={{ marginBottom: 6 }}>{s.heading}</h3>}
          {s.rows.length === 0 ? <p className="muted">No records for this period.</p> : (
            <div className="tablewrap">
              <table className="stack">
                <thead><tr>{s.columns.map((c) => <th key={c.header} style={c.align ? { textAlign: 'right' } : null}>{c.header}</th>)}</tr></thead>
                <tbody>
                  {s.rows.slice(0, 200).map((r, j) => (
                    <tr key={j}>{r.map((x, k) => <td key={k} data-label={s.columns[k].header} style={s.columns[k].align ? { textAlign: 'right' } : null}>{x}</td>)}</tr>
                  ))}
                </tbody>
                {s.foot && <tfoot><tr>{s.foot.map((x, k) => <td key={k} style={s.columns[k].align ? { textAlign: 'right' } : null}>{x}</td>)}</tr></tfoot>}
              </table>
            </div>
          )}
          {s.rows.length > 200 && <p className="muted">Preview shows the first 200 rows. The PDF has all {s.rows.length}.</p>}
        </div>
      ))}
    </div>
  )
}

export default function Reports() {
  const { name } = useAuth()
  const pre = presets()
  const [from, setFrom] = useState(pre[2][1])
  const [to, setTo] = useState(pre[2][2])
  const [busy, setBusy] = useState(null)
  const [err, setErr] = useState(null)
  const [preview, setPreview] = useState(null)

  async function run(rep, mode) {
    setErr(null)
    setBusy(rep.id + mode)
    try {
      const params = { from, to, fromIso: new Date(from + 'T00:00:00+05:30').toISOString(), toIso: new Date(to + 'T23:59:59.999+05:30').toISOString() }
      const data = await rep.build(params)
      if (mode === 'pdf') {
        const { exportReport } = await import('../pdf.js')
        await exportReport(data, { user: name })
      } else setPreview(data)
    } catch (e) {
      setErr(`Could not build "${rep.title}": ${e.message}`)
    }
    setBusy(null)
  }

  return (
    <section>
      <div className="head"><h2>Reports</h2></div>
      <div className="card">
        <div className="row" style={{ flexWrap: 'wrap', alignItems: 'flex-end', gap: 12 }}>
          <label className="form" style={{ gap: 4 }}><span className="muted">From</span><input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label>
          <label className="form" style={{ gap: 4 }}><span className="muted">To</span><input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label>
        </div>
        <div className="tabs" style={{ paddingTop: 10, paddingBottom: 0 }}>
          {pre.map(([l, f, t]) => (
            <button key={l} className={from === f && to === t ? 'on' : ''} onClick={() => { setFrom(f); setTo(t) }}>{l}</button>
          ))}
        </div>
      </div>
      {err && <div className="error">{err}</div>}
      <div className="stats" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))' }}>
        {REPORTS.map((r) => (
          <div className="stat" key={r.id} style={{ display: 'grid', gap: 8, alignContent: 'space-between' }}>
            <div>
              <h3>{r.title}</h3>
              <div className="muted" style={{ marginTop: 4 }}>{r.desc}{!r.ranged && ' Not affected by the dates.'}</div>
            </div>
            <div className="row">
              <button className="btn" disabled={!!busy} onClick={() => run(r, 'view')}><Eye size={16} /> {busy === r.id + 'view' ? 'Loading...' : 'View'}</button>
              <button className="btn primary" disabled={!!busy} onClick={() => run(r, 'pdf')}><FileDown size={16} /> {busy === r.id + 'pdf' ? 'Building...' : 'PDF'}</button>
            </div>
          </div>
        ))}
      </div>
      {preview && <Preview report={preview} />}
    </section>
  )
}
