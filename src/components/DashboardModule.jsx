import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Boxes,
  CalendarClock,
  CheckCircle2,
  CircleDollarSign,
  Database,
  FileText,
  FolderKanban,
  LoaderCircle,
  Plus,
  ShoppingCart,
  TrendingUp,
  Users,
} from 'lucide-react'
import { supabase } from '../lib/supabase.js'
import { seedDemoWorkspace } from '../lib/erpApi.js'
import {
  addDays,
  dateKey,
  displayError,
  formatCompactNumber,
  formatDate,
  formatMoney,
  formatNumber,
  parseDateKey,
} from '../lib/format.js'
import { CenteredLoader, EmptyState, InlineMessage, StatusPill } from './UiKit.jsx'

function smoothPath(pts) {
  const n = pts.length
  if (n === 0) return ''
  if (n === 1) return `M${pts[0].x},${pts[0].y}`
  const dx = []
  const delta = []
  for (let i = 0; i < n - 1; i++) {
    dx.push(pts[i + 1].x - pts[i].x)
    delta.push(dx[i] ? (pts[i + 1].y - pts[i].y) / dx[i] : 0)
  }
  const m = [delta[0]]
  for (let i = 1; i < n - 1; i++) {
    m.push(delta[i - 1] * delta[i] <= 0 ? 0 : (delta[i - 1] + delta[i]) / 2)
  }
  m.push(delta[n - 2])
  for (let i = 0; i < n - 1; i++) {
    if (delta[i] === 0) {
      m[i] = 0
      m[i + 1] = 0
      continue
    }
    const a = m[i] / delta[i]
    const b = m[i + 1] / delta[i]
    const s = a * a + b * b
    if (s > 9) {
      const tau = 3 / Math.sqrt(s)
      m[i] = tau * a * delta[i]
      m[i + 1] = tau * b * delta[i]
    }
  }
  let d = `M${pts[0].x},${pts[0].y}`
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3
    d += `C${pts[i].x + h},${pts[i].y + h * m[i]} ${pts[i + 1].x - h},${pts[i + 1].y - h * m[i + 1]} ${pts[i + 1].x},${pts[i + 1].y}`
  }
  return d
}

function niceTicks(max, count = 4) {
  if (!(max > 0)) return { top: 1, ticks: [0, 1] }
  const rough = max / count
  const pow = Math.pow(10, Math.floor(Math.log10(rough)))
  const f = rough / pow
  const step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * pow
  const top = Math.ceil(max / step - 1e-9) * step
  const ticks = []
  for (let v = 0; v <= top + step / 2; v += step) {
    ticks.push(Math.round(v * 1e6) / 1e6)
  }
  return { top, ticks }
}

function DChartCard({ title, kind, rows, accent = '#2563eb', scale = 0 }) {
  const bodyRef = useRef(null)
  const [size, setSize] = useState({ width: 520, height: 220 })
  const [tip, setTip] = useState(null)

  useEffect(() => {
    const el = bodyRef.current
    if (!el || typeof ResizeObserver === 'undefined') return undefined
    const measure = () => {
      const w = Math.floor(el.clientWidth)
      const h = Math.floor(el.clientHeight)
      if (w > 40 && h > 40) setSize({ width: w, height: h })
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const W = size.width
  const H = size.height
  const maxVal = rows.reduce((m, r) => Math.max(m, Number(r.value) || 0), 0)
  const { top: topVal, ticks } = niceTicks(maxVal, 4)
  const tickLabels = ticks.map((v) => formatCompactNumber(v))
  const left = tickLabels.reduce((m, s) => Math.max(m, s.length), 1) * 7 + 14
  const top = 18
  const right = 14
  const bottom = 26
  const plotW = Math.max(40, W - left - right)
  const plotH = Math.max(40, H - top - bottom)
  const baseY = top + plotH
  const yOf = (v) => baseY - (Number(v || 0) / topVal) * plotH
  const gradId = `dchart-grad-${kind}-${title.replace(/[^a-z0-9]/gi, '')}`

  const linePts =
    kind !== 'line' || !rows.length
      ? []
      : rows.map((r, i) => ({
          x: rows.length === 1 ? left + plotW / 2 : left + (i / (rows.length - 1)) * plotW,
          y: baseY - (Number(r.value || 0) / topVal) * plotH,
          row: r,
        }))

  return (
    <div className="dchart">
      <div className="dchart-title">{title}</div>
      <div className="dchart-body" ref={bodyRef}>
        {rows.length === 0 || !rows.some((r) => Number(r.value) > 0) ? (
          <svg className="dchart-svg" viewBox={`0 0 ${W} ${H}`}>
            <text x={W / 2} y={H / 2} className="dchart-empty" textAnchor="middle">
              No data for selected period
            </text>
          </svg>
        ) : (
          <svg
            className="dchart-svg"
            viewBox={`0 0 ${W} ${H}`}
            onMouseLeave={() => setTip(null)}
          >
            <defs>
              <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={accent} stopOpacity={kind === 'bar' ? 0.95 : 0.35} />
                <stop offset="100%" stopColor={accent} stopOpacity={kind === 'bar' ? 0.55 : 0.02} />
              </linearGradient>
            </defs>

            {ticks.map((v, i) => {
              const yy = yOf(v)
              return (
                <g key={v}>
                  <line
                    x1={left}
                    x2={W - right}
                    y1={yy}
                    y2={yy}
                    className={`dchart-grid ${v === 0 ? 'dchart-grid-base' : ''}`}
                  />
                  <text x={left - 8} y={yy + 4} className="dchart-tick" textAnchor="end">
                    {tickLabels[i]}
                  </text>
                </g>
              )
            })}

            {kind === 'bar' && (() => {
              const n = rows.length
              const slot = plotW / n
              const barW = Math.min(slot * 0.62, 68)
              const maxChars = Math.max(4, Math.floor(slot / 6.5))
              return rows.map((r, i) => {
                const v = Number(r.value || 0)
                const x = left + i * slot + (slot - barW) / 2
                const yTop = yOf(v)
                const h = baseY - yTop
                const rad = Math.min(6, barW / 2, Math.max(0, h))
                const d =
                  h <= 0
                    ? ''
                    : `M${x},${baseY} V${yTop + rad} Q${x},${yTop} ${x + rad},${yTop} H${x + barW - rad} Q${x + barW},${yTop} ${x + barW},${yTop + rad} V${baseY} Z`
                const labelText =
                  String(r.label || '').length > maxChars
                    ? `${String(r.label).slice(0, Math.max(1, maxChars - 1))}…`
                    : String(r.label || '')
                return (
                  <g key={`${r.label}-${i}`}>
                    {d && <path d={d} className={`dchart-bar ${tip?.idx === i ? 'is-hover' : ''}`} fill={`url(#${gradId})`} />}
                    <text x={x + barW / 2} y={yTop - 6} className="dchart-value" textAnchor="middle">
                      {formatCompactNumber(v)}
                    </text>
                    <text x={x + barW / 2} y={baseY + 16} className="dchart-label" textAnchor="middle">
                      {labelText}
                    </text>
                    <rect
                      x={left + i * slot}
                      y={top}
                      width={slot}
                      height={plotH}
                      className="dchart-hit"
                      onMouseEnter={() =>
                        setTip({
                          idx: i,
                          x: x + barW / 2,
                          y: yTop,
                          head: r.label,
                          value: formatNumber(v, scale),
                        })
                      }
                    />
                  </g>
                )
              })
            })()}

            {kind === 'line' && linePts.length > 0 && (() => {
              const pathD = smoothPath(linePts)
              const n = linePts.length
              const step = Math.max(1, Math.ceil(n / 6))
              return (
                <>
                  {n > 1 && (
                    <path
                      d={`${pathD} L${linePts[n - 1].x},${baseY} L${linePts[0].x},${baseY} Z`}
                      fill={`url(#${gradId})`}
                    />
                  )}
                  <path d={pathD} className="dchart-line" stroke={accent} />
                  {linePts.map((p, i) => {
                    if (i % step !== 0 && i !== n - 1) return null
                    if (i === n - 1 && n > 1 && (n - 1) % step !== 0 && (n - 1) % step < step / 2) return null
                    return (
                      <text
                        key={p.row.label}
                        x={p.x}
                        y={baseY + 16}
                        className="dchart-label"
                        textAnchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}
                      >
                        {p.row.shortLabel || p.row.label}
                      </text>
                    )
                  })}
                  {n <= 40 &&
                    linePts.map((p, i) => (
                      <circle key={i} cx={p.x} cy={p.y} r={3} className="dchart-dot" stroke={accent} />
                    ))}
                  {tip && (
                    <>
                      <line x1={tip.x} x2={tip.x} y1={top} y2={baseY} className="dchart-guide" />
                      <circle cx={tip.x} cy={tip.y} r={5} className="dchart-focus" stroke={accent} />
                    </>
                  )}
                  <rect
                    x={left}
                    y={top}
                    width={plotW}
                    height={plotH}
                    className="dchart-hit"
                    onMouseMove={(e) => {
                      const rect = e.currentTarget.ownerSVGElement.getBoundingClientRect()
                      const mx = e.clientX - rect.left
                      let best = 0
                      let bd = Infinity
                      linePts.forEach((p, i) => {
                        const dist = Math.abs(p.x - mx)
                        if (dist < bd) {
                          bd = dist
                          best = i
                        }
                      })
                      const pt = linePts[best]
                      setTip({
                        idx: best,
                        x: pt.x,
                        y: pt.y,
                        head: pt.row.label,
                        value: formatNumber(pt.row.value, scale),
                      })
                    }}
                  />
                </>
              )
            })()}
          </svg>
        )}
        {tip && (
          <div
            className="dchart-tip"
            style={{
              left: Math.max(4, Math.min(W - 140, tip.x - 50)),
              top: tip.y < 48 ? tip.y + 12 : tip.y - 44,
            }}
          >
            <div className="dchart-tip-head">{tip.head}</div>
            <div className="dchart-tip-value">{tip.value}</div>
          </div>
        )}
      </div>
    </div>
  )
}

function TrendBadge({ current, previous }) {
  if (previous == null) return null
  const cur = Number(current || 0)
  const prev = Number(previous || 0)
  let cls = 'dkpi-trend-flat'
  let text = '0.0%'
  let arrow = '•'

  if (prev === 0 && cur > 0) {
    cls = 'dkpi-trend-up'
    text = '+∞'
    arrow = '▲'
  } else if (prev !== 0) {
    const pct = Math.round(((cur - prev) / Math.abs(prev)) * 1000) / 10
    if (pct > 0) {
      cls = 'dkpi-trend-up'
      text = `+${formatNumber(pct, 1)}%`
      arrow = '▲'
    } else if (pct < 0) {
      cls = 'dkpi-trend-down'
      text = `${formatNumber(pct, 1)}%`
      arrow = '▼'
    }
  }

  return (
    <div className={`dkpi-trend ${cls}`}>
      <span className="dkpi-trend-arrow">{arrow}</span>
      <span>{text}</span>
      <span className="dkpi-trend-hint">vs previous period</span>
    </div>
  )
}

export function DashboardModule({ organization, extendedReady, onOpenTab }) {
  const [period, setPeriod] = useState('30d')
  const [todayKey] = useState(() => dateKey(new Date()))
  const [loading, setLoading] = useState(true)
  const [seeding, setSeeding] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [data, setData] = useState({
    partners: [],
    items: [],
    invoices: [],
    leads: [],
    purchaseOrders: [],
    salesOrders: [],
    tasks: [],
    activities: [],
  })

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const baseQueries = [
        supabase.from('partners').select('id, name, kind, is_active').eq('organization_id', organization.id),
        supabase.from('items').select('id, name, unit_price, stock_quantity, is_active').eq('organization_id', organization.id),
        supabase
          .from('sales_invoices')
          .select('id, document_number, issue_date, status, total, currency_code, partner_id')
          .eq('organization_id', organization.id)
          .order('issue_date', { ascending: false }),
      ]
      const extraQueries = extendedReady
        ? [
            supabase.from('leads').select('id, stage, expected_revenue, is_active, created_at').eq('organization_id', organization.id),
            supabase.from('purchase_orders').select('id, status, total, order_date').eq('organization_id', organization.id),
            supabase.from('sales_orders').select('id, status, total, order_date').eq('organization_id', organization.id),
            supabase.from('tasks').select('id, stage, progress, is_active').eq('organization_id', organization.id),
            supabase.from('activities').select('id, title, activity_type, due_date, is_done').eq('organization_id', organization.id).order('due_date'),
          ]
        : []

      const results = await Promise.all([...baseQueries, ...extraQueries])
      const firstErr = results.find((r) => r.error)?.error
      if (firstErr) throw firstErr

      setData({
        partners: results[0].data || [],
        items: results[1].data || [],
        invoices: results[2].data || [],
        leads: results[3]?.data || [],
        purchaseOrders: results[4]?.data || [],
        salesOrders: results[5]?.data || [],
        tasks: results[6]?.data || [],
        activities: results[7]?.data || [],
      })
    } catch (err) {
      setError(displayError(err))
    } finally {
      setLoading(false)
    }
  }, [organization.id, extendedReady])

  useEffect(() => {
    const timer = setTimeout(() => {
      void load()
    }, 0)
    return () => clearTimeout(timer)
  }, [load])

  const handleSeedDemo = async () => {
    setSeeding(true)
    setError('')
    setNotice('')
    try {
      await seedDemoWorkspace(organization.id)
      setNotice('Sample ERP workspace data loaded across CRM, Sales, Inventory, Projects, Shifts, and Activities.')
      await load()
    } catch (err) {
      setError(displayError(err))
    } finally {
      setSeeding(false)
    }
  }

  const periodDays = period === '7d' ? 7 : period === '30d' ? 30 : period === '90d' ? 90 : null

  const metrics = useMemo(() => {
    const today = parseDateKey(todayKey)
    const curStart = periodDays ? addDays(today, -(periodDays - 1)) : null
    const prevStart = periodDays ? addDays(curStart, -periodDays) : null

    const inRange = (dateStr, start, end) => {
      if (!dateStr) return false
      if (!start) return true
      const d = parseDateKey(dateKey(dateStr))
      return d >= start && d <= end
    }

    const activeInvoices = data.invoices.filter((inv) => inv.status !== 'cancelled')
    const curInvoices = activeInvoices.filter((inv) => inRange(inv.issue_date, curStart, today))
    const prevInvoices = prevStart
      ? activeInvoices.filter((inv) => inRange(inv.issue_date, prevStart, addDays(curStart, -1)))
      : null

    const salesRevenue = curInvoices.reduce((s, inv) => s + Number(inv.total || 0), 0)
    const prevRevenue = prevInvoices ? prevInvoices.reduce((s, inv) => s + Number(inv.total || 0), 0) : null

    const paidTotal = curInvoices.filter((i) => i.status === 'paid').reduce((s, i) => s + Number(i.total || 0), 0)
    const openInvoicesCount = data.invoices.filter((i) => i.status === 'draft' || i.status === 'sent').length

    const activeLeads = data.leads.filter((l) => l.is_active !== false && l.stage !== 'lost')
    const pipelineValue = activeLeads.filter((l) => l.stage !== 'won').reduce((s, l) => s + Number(l.expected_revenue || 0), 0)

    const inventoryValue = data.items
      .filter((i) => i.is_active !== false)
      .reduce((s, i) => s + Number(i.stock_quantity || 0) * Number(i.unit_price || 0), 0)

    const openPOs = data.purchaseOrders.filter((p) => p.status === 'draft' || p.status === 'ordered')
    const poCommitments = openPOs.reduce((s, p) => s + Number(p.total || 0), 0)

    const openTasks = data.tasks.filter((t) => t.is_active !== false && t.stage !== 'done').length
    const openActivities = data.activities.filter((a) => !a.is_done).length

    // Daily revenue line series
    const daysToShow = periodDays || 30
    const startDay = addDays(today, -(daysToShow - 1))
    const byDay = new Map()
    for (let i = 0; i < daysToShow; i++) {
      const k = dateKey(addDays(startDay, i))
      byDay.set(k, 0)
    }
    activeInvoices.forEach((inv) => {
      const k = dateKey(inv.issue_date)
      if (byDay.has(k)) {
        byDay.set(k, byDay.get(k) + Number(inv.total || 0))
      }
    })
    const lineRows = Array.from(byDay.entries()).map(([k, val]) => ({
      label: formatDate(k, { day: 'numeric', month: 'short', year: 'numeric' }),
      shortLabel: formatDate(k, { day: '2-digit', month: '2-digit' }),
      value: val,
    }))

    // Revenue by partner bar series
    const partnerMap = new Map(data.partners.map((p) => [p.id, p.name]))
    const revByPartner = new Map()
    curInvoices.forEach((inv) => {
      const name = partnerMap.get(inv.partner_id) || 'Unknown'
      revByPartner.set(name, (revByPartner.get(name) || 0) + Number(inv.total || 0))
    })
    const barRows = Array.from(revByPartner.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([label, value]) => ({ label, value }))

    return {
      salesRevenue,
      prevRevenue,
      paidTotal,
      openInvoicesCount,
      activePartners: data.partners.filter((p) => p.is_active !== false).length,
      activeItems: data.items.filter((i) => i.is_active !== false).length,
      pipelineValue,
      openLeadsCount: activeLeads.filter((l) => l.stage !== 'won').length,
      inventoryValue,
      poCommitments,
      openPOsCount: openPOs.length,
      openTasks,
      openActivities,
      lineRows,
      barRows,
      partnerMap,
    }
  }, [data, periodDays, todayKey])

  const kpis = [
    {
      group: 'Sales',
      caption: 'Sales invoice revenue',
      value: formatMoney(metrics.salesRevenue, 'USD', 0),
      current: metrics.salesRevenue,
      previous: metrics.prevRevenue,
      accent: '#2563eb',
      icon: TrendingUp,
      tab: 'sales_invoices',
    },
    {
      group: 'Sales',
      caption: `Open invoices (${metrics.openInvoicesCount})`,
      value: formatMoney(metrics.paidTotal, 'USD', 0),
      accent: '#2563eb',
      icon: FileText,
      tab: 'sales_invoices',
    },
    {
      group: 'CRM',
      caption: `Active pipeline (${metrics.openLeadsCount} leads)`,
      value: formatMoney(metrics.pipelineValue, 'USD', 0),
      accent: '#7c3aed',
      icon: Users,
      tab: 'leads',
    },
    {
      group: 'Inventory',
      caption: `Stock valuation (${metrics.activeItems} items)`,
      value: formatMoney(metrics.inventoryValue, 'USD', 0),
      accent: '#059669',
      icon: Boxes,
      tab: 'stock_balances',
    },
    {
      group: 'Purchase',
      caption: `Open PO commitments (${metrics.openPOsCount})`,
      value: formatMoney(metrics.poCommitments, 'USD', 0),
      accent: '#d97706',
      icon: ShoppingCart,
      tab: 'purchase_orders',
    },
    {
      group: 'Projects',
      caption: 'Open project tasks',
      value: formatNumber(metrics.openTasks, 0),
      accent: '#0891b2',
      icon: FolderKanban,
      tab: 'tasks',
    },
    {
      group: 'Activities',
      caption: 'Pending activities',
      value: formatNumber(metrics.openActivities, 0),
      accent: '#db2777',
      icon: CalendarClock,
      tab: 'activities',
    },
    {
      group: 'Master Data',
      caption: 'Active partners',
      value: formatNumber(metrics.activePartners, 0),
      accent: '#4f46e5',
      icon: CircleDollarSign,
      tab: 'partners',
    },
  ]

  const isEmptyWorkspace =
    !loading && data.partners.length === 0 && data.items.length === 0 && data.invoices.length === 0

  return (
    <div className="lsf-form">
      <div className="lsf-form-header">
        <div>
          <h1>Dashboard</h1>
          <p className="lsf-subtitle">Live key figures and operations in {organization.name}</p>
        </div>
        <div className="lsf-header-actions">
          <div className="lsf-seg" role="group" aria-label="Dashboard period">
            {[
              { id: '7d', label: '7D' },
              { id: '30d', label: '30D' },
              { id: '90d', label: '90D' },
              { id: 'all', label: 'All' },
            ].map((p) => (
              <button
                key={p.id}
                type="button"
                className={`lsf-seg-btn ${period === p.id ? 'active' : ''}`}
                onClick={() => setPeriod(p.id)}
              >
                {p.label}
              </button>
            ))}
          </div>
          {isEmptyWorkspace && extendedReady && (
            <button
              type="button"
              className="button button-secondary button-small"
              disabled={seeding}
              onClick={handleSeedDemo}
            >
              {seeding ? <LoaderCircle className="spin" size={14} /> : <Database size={14} />}
              {seeding ? 'Loading demo…' : 'Load demo data'}
            </button>
          )}
          <button
            type="button"
            className="button button-primary button-small"
            onClick={() => onOpenTab('sales_invoices')}
          >
            <Plus size={14} />
            New invoice
          </button>
        </div>
      </div>

      {error && <InlineMessage tone="error" message={error} onClose={() => setError('')} />}
      {notice && <InlineMessage tone="success" message={notice} onClose={() => setNotice('')} />}

      <div className="dkpi">
        {kpis.map((kpi) => {
          const Icon = kpi.icon
          return (
            <button
              key={kpi.caption}
              type="button"
              className="dkpi-card"
              style={{ '--dkpi-accent': kpi.accent }}
              onClick={() => onOpenTab(kpi.tab)}
            >
              <div className="dkpi-head">
                <span className="dkpi-icon">
                  <Icon size={15} />
                </span>
                <span className="dkpi-group">{kpi.group}</span>
              </div>
              <div className="dkpi-caption" title={kpi.caption}>
                {kpi.caption}
              </div>
              <div className="dkpi-value">{loading ? '—' : kpi.value}</div>
              {!loading && kpi.previous !== undefined && (
                <TrendBadge current={kpi.current} previous={kpi.previous} />
              )}
            </button>
          )
        })}
      </div>

      <div className="dashboard-charts-grid">
        <DChartCard
          title="Sales revenue by day"
          kind="line"
          rows={metrics.lineRows}
          accent="#2563eb"
          scale={2}
        />
        <DChartCard
          title="Top customers by invoiced revenue"
          kind="bar"
          rows={metrics.barRows}
          accent="#059669"
          scale={2}
        />
      </div>

      <div className="dashboard-panels-grid">
        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>Recent sales invoices</h2>
              <p>Latest issued customer documents</p>
            </div>
            <button
              type="button"
              className="button button-secondary button-small"
              onClick={() => onOpenTab('sales_invoices')}
            >
              Open form
            </button>
          </div>
          {loading ? (
            <CenteredLoader label="Loading invoices" compact />
          ) : data.invoices.length === 0 ? (
            <EmptyState
              title="No invoices yet"
              description="Create your first sales invoice or load demo data."
              actionLabel="Sales invoices"
              onAction={() => onOpenTab('sales_invoices')}
            />
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Document</th>
                    <th>Partner</th>
                    <th>Date</th>
                    <th>Status</th>
                    <th className="align-right">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {data.invoices.slice(0, 6).map((inv) => (
                    <tr key={inv.id}>
                      <td className="primary-cell">{inv.document_number}</td>
                      <td>{metrics.partnerMap.get(inv.partner_id) || 'Unknown'}</td>
                      <td>{formatDate(inv.issue_date)}</td>
                      <td>
                        <StatusPill value={inv.status} />
                      </td>
                      <td className="align-right">{formatMoney(inv.total, inv.currency_code)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>Upcoming activities</h2>
              <p>Calls, meetings, and follow-ups</p>
            </div>
            <button
              type="button"
              className="button button-secondary button-small"
              onClick={() => onOpenTab('activities')}
            >
              Calendar
            </button>
          </div>
          {loading ? (
            <CenteredLoader label="Loading activities" compact />
          ) : data.activities.filter((a) => !a.is_done).length === 0 ? (
            <EmptyState
              title="No pending activities"
              description="Schedule calls, meetings, or tasks on the Activity Calendar."
              icon={CheckCircle2}
              actionLabel="Open Activities"
              onAction={() => onOpenTab('activities')}
            />
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Type</th>
                    <th>Activity</th>
                    <th>Related</th>
                    <th>Due date</th>
                  </tr>
                </thead>
                <tbody>
                  {data.activities
                    .filter((a) => !a.is_done)
                    .slice(0, 6)
                    .map((act) => (
                      <tr key={act.id}>
                        <td>
                          <span className="lsf-tag-pill">{act.activity_type}</span>
                        </td>
                        <td className="primary-cell">{act.title}</td>
                        <td>{act.related_name || '—'}</td>
                        <td>{formatDate(act.due_date)}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
