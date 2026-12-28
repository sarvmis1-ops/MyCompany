import { useCallback, useEffect, useMemo, useState } from 'react'
import { Archive, Calendar, ChevronLeft, ChevronRight, List, Pencil, Plus } from 'lucide-react'
import { deleteTableRow, fetchTableRows, upsertTableRow } from '../lib/erpApi.js'
import {
  addDays,
  capitalize,
  dateKey,
  displayError,
  formatDate,
  formatMoney,
  formatRelativeDays,
  hueOf,
  initialsOf,
  parseDateKey,
  sanitizeHtml,
  startOfWeek,
} from '../lib/format.js'
import { CenteredLoader, EmptyState, LsfToolbar, InlineMessage, Modal, RecordDialog } from './UiKit.jsx'

export function MasterDataEntityView({ entityKey, organization }) {
  const [rows, setRows] = useState([])
  const [categories, setCategories] = useState([])
  const [units, setUnits] = useState([])
  const [search, setSearch] = useState('')
  const [kindFilter, setKindFilter] = useState('all')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(null)
  const [saving, setSaving] = useState(false)

  const tableMap = {
    partners: 'partners',
    items: 'items',
    categories: 'categories',
    units: 'units',
    employees: 'employees',
    warehouses: 'warehouses',
  }
  const table = tableMap[entityKey]

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const mainRows = await fetchTableRows(table, organization.id, 'created_at', false)
      setRows(mainRows)
      if (entityKey === 'items') {
        const [cats, uoms] = await Promise.all([
          fetchTableRows('categories', organization.id, 'name', true),
          fetchTableRows('units', organization.id, 'name', true),
        ])
        setCategories(cats)
        setUnits(uoms)
      } else if (entityKey === 'categories') {
        setCategories(mainRows)
      }
    } catch (err) {
      setError(displayError(err))
    } finally {
      setLoading(false)
    }
  }, [entityKey, table, organization.id])

  useEffect(() => {
    const timer = setTimeout(() => {
      void load()
    }, 0)
    return () => clearTimeout(timer)
  }, [load])

  const categoryNameById = useMemo(
    () => new Map(categories.map((c) => [c.id, c.name])),
    [categories],
  )
  const unitLabelById = useMemo(
    () => new Map(units.map((u) => [u.id, `${u.name} (${u.abbreviation})`])),
    [units],
  )

  const definition = useMemo(() => {
    if (entityKey === 'partners') {
      return {
        title: 'Partners',
        singular: 'partner',
        searchable: ['name', 'code', 'email', 'phone'],
        columns: [
          { key: 'code', label: 'Code' },
          { key: 'name', label: 'Name' },
          { key: 'kind', label: 'Type', format: capitalize },
          { key: 'email', label: 'Email' },
          { key: 'phone', label: 'Phone' },
          { key: 'is_active', label: 'Status', format: (v) => (v ? 'Active' : 'Archived') },
        ],
        fields: [
          { name: 'name', label: 'Name', required: true },
          { name: 'code', label: 'Code' },
          {
            name: 'kind',
            label: 'Partner type',
            type: 'select',
            required: true,
            options: ['customer', 'supplier', 'both'],
            defaultValue: 'customer',
          },
          { name: 'email', label: 'Email', type: 'email' },
          { name: 'phone', label: 'Phone', type: 'tel' },
          { name: 'tax_number', label: 'Tax number' },
          { name: 'billing_address', label: 'Billing address', type: 'textarea' },
          { name: 'is_active', label: 'Active', type: 'checkbox', defaultValue: true },
        ],
      }
    }
    if (entityKey === 'items') {
      return {
        title: 'Items',
        singular: 'item',
        searchable: ['name', 'sku', 'description'],
        columns: [
          { key: 'sku', label: 'SKU' },
          { key: 'name', label: 'Item' },
          { key: 'category_id', label: 'Category', format: (v) => categoryNameById.get(v) || '—' },
          { key: 'unit_id', label: 'Unit', format: (v) => unitLabelById.get(v) || '—' },
          { key: 'unit_price', label: 'Price', format: (v) => formatMoney(v) },
          { key: 'stock_quantity', label: 'Stock', format: (v) => Number(v || 0).toLocaleString() },
          { key: 'is_active', label: 'Status', format: (v) => (v ? 'Active' : 'Archived') },
        ],
        fields: [
          { name: 'sku', label: 'SKU', required: true },
          { name: 'name', label: 'Name', required: true },
          {
            name: 'category_id',
            label: 'Category',
            type: 'select',
            options: categories.filter((c) => c.is_active).map((c) => ({ value: c.id, label: c.name })),
          },
          {
            name: 'unit_id',
            label: 'Unit of measure',
            type: 'select',
            options: units.filter((u) => u.is_active).map((u) => ({ value: u.id, label: `${u.name} (${u.abbreviation})` })),
          },
          { name: 'unit_price', label: 'Unit price', type: 'number', min: 0, step: '0.01', defaultValue: 0, required: true },
          { name: 'stock_quantity', label: 'Stock quantity', type: 'number', min: 0, step: '0.001', defaultValue: 0, required: true },
          { name: 'description', label: 'Description', type: 'textarea' },
          { name: 'is_active', label: 'Active', type: 'checkbox', defaultValue: true },
        ],
      }
    }
    if (entityKey === 'categories') {
      return {
        title: 'Categories',
        singular: 'category',
        searchable: ['name'],
        columns: [
          { key: 'name', label: 'Category' },
          { key: 'parent_id', label: 'Parent category', format: (v) => categoryNameById.get(v) || '—' },
          { key: 'is_active', label: 'Status', format: (v) => (v ? 'Active' : 'Archived') },
        ],
        fields: [
          { name: 'name', label: 'Name', required: true },
          {
            name: 'parent_id',
            label: 'Parent category',
            type: 'select',
            options: categories
              .filter((c) => c.id !== editing?.id)
              .map((c) => ({ value: c.id, label: c.name })),
          },
          { name: 'is_active', label: 'Active', type: 'checkbox', defaultValue: true },
        ],
      }
    }
    if (entityKey === 'units') {
      return {
        title: 'Units of measure',
        singular: 'unit',
        searchable: ['name', 'abbreviation'],
        columns: [
          { key: 'name', label: 'Unit' },
          { key: 'abbreviation', label: 'Abbreviation' },
          { key: 'is_active', label: 'Status', format: (v) => (v ? 'Active' : 'Archived') },
        ],
        fields: [
          { name: 'name', label: 'Name', required: true },
          { name: 'abbreviation', label: 'Abbreviation', required: true },
          { name: 'is_active', label: 'Active', type: 'checkbox', defaultValue: true },
        ],
      }
    }
    if (entityKey === 'employees') {
      return {
        title: 'Employees',
        singular: 'employee',
        searchable: ['full_name', 'email', 'job_title', 'department'],
        columns: [
          { key: 'full_name', label: 'Employee' },
          { key: 'job_title', label: 'Title' },
          { key: 'department', label: 'Department' },
          { key: 'email', label: 'Email' },
          { key: 'hourly_rate', label: 'Hourly rate', format: (v) => formatMoney(v) },
          { key: 'is_active', label: 'Status', format: (v) => (v ? 'Active' : 'Archived') },
        ],
        fields: [
          { name: 'full_name', label: 'Full name', required: true },
          { name: 'job_title', label: 'Job title' },
          { name: 'department', label: 'Department' },
          { name: 'email', label: 'Email', type: 'email' },
          { name: 'phone', label: 'Phone', type: 'tel' },
          { name: 'hourly_rate', label: 'Hourly rate', type: 'number', min: 0, step: '0.01', defaultValue: 0 },
          { name: 'is_active', label: 'Active', type: 'checkbox', defaultValue: true },
        ],
      }
    }
    return {
      title: 'Warehouses',
      singular: 'warehouse',
      searchable: ['code', 'name', 'address'],
      columns: [
        { key: 'code', label: 'Code' },
        { key: 'name', label: 'Warehouse' },
        { key: 'address', label: 'Address' },
        { key: 'is_default', label: 'Default', format: (v) => (v ? 'Yes' : 'No') },
        { key: 'is_active', label: 'Status', format: (v) => (v ? 'Active' : 'Archived') },
      ],
      fields: [
        { name: 'code', label: 'Code', required: true },
        { name: 'name', label: 'Name', required: true },
        { name: 'address', label: 'Address', type: 'textarea' },
        { name: 'is_default', label: 'Default warehouse', type: 'checkbox', defaultValue: false },
        { name: 'is_active', label: 'Active', type: 'checkbox', defaultValue: true },
      ],
    }
  }, [entityKey, categories, units, categoryNameById, unitLabelById, editing?.id])

  const filteredRows = useMemo(() => {
    const q = search.trim().toLocaleLowerCase()
    return rows.filter((row) => {
      if (entityKey === 'partners' && kindFilter !== 'all' && row.kind !== kindFilter) return false
      if (!q) return true
      return definition.searchable.some((k) => String(row[k] || '').toLocaleLowerCase().includes(q))
    })
  }, [rows, search, entityKey, kindFilter, definition])

  const handleSave = async (values) => {
    setSaving(true)
    setError('')
    try {
      await upsertTableRow(table, organization.id, values, editing?.id || null)
      setEditing(null)
      await load()
    } catch (err) {
      setError(displayError(err))
    } finally {
      setSaving(false)
    }
  }

  const handleArchive = async (row) => {
    const label = row.name || row.full_name || row.code
    if (!window.confirm(`Archive “${label}”?`)) return
    setError('')
    try {
      await upsertTableRow(table, organization.id, { is_active: false }, row.id)
      await load()
    } catch (err) {
      setError(displayError(err))
    }
  }

  return (
    <div className="lsf-form">
      <div className="lsf-form-header">
        <div>
          <h1>{definition.title}</h1>
          <p className="lsf-subtitle">Master data directory for {organization.name}</p>
        </div>
        <button className="button button-primary button-small" type="button" onClick={() => setEditing({})}>
          <Plus size={15} />
          Add {definition.singular}
        </button>
      </div>

      {error && <InlineMessage tone="error" message={error} onClose={() => setError('')} />}

      <section className="panel records-panel">
        <LsfToolbar
          countLabel={loading ? 'Loading…' : `${filteredRows.length} ${filteredRows.length === 1 ? 'record' : 'records'}`}
          search={search}
          onSearch={setSearch}
          placeholder={`Search ${definition.title.toLocaleLowerCase()}…`}
          leftExtra={
            entityKey === 'partners' ? (
              <div className="lsf-seg">
                {['all', 'customer', 'supplier', 'both'].map((k) => (
                  <button
                    key={k}
                    type="button"
                    className={`lsf-seg-btn ${kindFilter === k ? 'active' : ''}`}
                    onClick={() => setKindFilter(k)}
                  >
                    {capitalize(k)}
                  </button>
                ))}
              </div>
            ) : null
          }
        />

        {loading ? (
          <CenteredLoader label={`Loading ${definition.title.toLocaleLowerCase()}`} compact />
        ) : filteredRows.length === 0 ? (
          <EmptyState
            title={`No ${definition.title.toLocaleLowerCase()} found`}
            description={search ? 'Try clearing your filter.' : `Add your first ${definition.singular}.`}
            actionLabel={search ? undefined : `Add ${definition.singular}`}
            onAction={search ? undefined : () => setEditing({})}
          />
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  {definition.columns.map((col) => (
                    <th key={col.key}>{col.label}</th>
                  ))}
                  <th className="actions-heading">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredRows.map((row) => (
                  <tr key={row.id} className={row.is_active === false ? 'row-archived' : ''}>
                    {definition.columns.map((col, idx) => {
                      const val = col.format ? col.format(row[col.key]) : row[col.key]
                      return (
                        <td className={idx === 0 ? 'primary-cell' : ''} key={col.key}>
                          {val === null || val === undefined || val === '' ? '—' : val}
                        </td>
                      )
                    })}
                    <td className="actions-cell">
                      <button
                        className="icon-button"
                        type="button"
                        title={`Edit ${definition.singular}`}
                        onClick={() => setEditing(row)}
                      >
                        <Pencil size={14} />
                      </button>
                      {row.is_active && (
                        <button
                          className="icon-button danger-icon"
                          type="button"
                          title={`Archive ${definition.singular}`}
                          onClick={() => handleArchive(row)}
                        >
                          <Archive size={14} />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {editing && (
        <RecordDialog
          title={`${editing.id ? 'Edit' : 'Add'} ${definition.singular}`}
          fields={definition.fields}
          record={editing.id ? editing : null}
          busy={saving}
          error={error}
          onClose={() => setEditing(null)}
          onSave={handleSave}
        />
      )}
    </div>
  )
}

export function ActivitiesModule({ organization }) {
  const [todayKey] = useState(() => dateKey(new Date()))
  const [activities, setActivities] = useState([])
  const [employees, setEmployees] = useState([])
  const [viewMode, setViewMode] = useState('calendar')
  const [calMode, setCalMode] = useState('month')
  const [cursor, setCursor] = useState(() => parseDateKey(dateKey(new Date())))
  const [statusFilter, setStatusFilter] = useState('open')
  const [hiddenTypes, setHiddenTypes] = useState(() => new Set())
  const [selectedEmpIds, setSelectedEmpIds] = useState(() => new Set())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(null)
  const [saving, setSaving] = useState(false)
  const [selectedActivity, setSelectedActivity] = useState(null)
  const [dragId, setDragId] = useState(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [acts, emps] = await Promise.all([
        fetchTableRows('activities', organization.id, 'due_date', true),
        fetchTableRows('employees', organization.id, 'full_name', true),
      ])
      setActivities(acts)
      setEmployees(emps.filter((e) => e.is_active))
    } catch (err) {
      setError(displayError(err))
    } finally {
      setLoading(false)
    }
  }, [organization.id])

  useEffect(() => {
    const timer = setTimeout(() => {
      void load()
    }, 0)
    return () => clearTimeout(timer)
  }, [load])

  const empById = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees])
  const typeNames = useMemo(
    () => [...new Set(activities.map((a) => a.activity_type || 'Task'))].sort(),
    [activities],
  )
  const palette = [212, 150, 268, 28, 338, 190, 48, 300]
  const typeHue = (t) => palette[Math.max(0, typeNames.indexOf(t)) % palette.length]

  const filtered = useMemo(() => {
    return activities.filter((a) => {
      if (statusFilter === 'open' && a.is_done) return false
      if (statusFilter === 'done' && !a.is_done) return false
      if (hiddenTypes.has(a.activity_type || 'Task')) return false
      if (selectedEmpIds.size > 0 && !selectedEmpIds.has(a.assigned_employee_id)) return false
      return true
    })
  }, [activities, statusFilter, hiddenTypes, selectedEmpIds])

  const byDate = useMemo(() => {
    const map = new Map()
    filtered.forEach((a) => {
      const k = dateKey(a.due_date)
      if (!map.has(k)) map.set(k, [])
      map.get(k).push(a)
    })
    return map
  }, [filtered])

  const handleSave = async (values) => {
    setSaving(true)
    setError('')
    try {
      await upsertTableRow('activities', organization.id, values, editing?.id || null)
      setEditing(null)
      await load()
    } catch (err) {
      setError(displayError(err))
    } finally {
      setSaving(false)
    }
  }

  const toggleDone = async (act, nextDone = true) => {
    setError('')
    try {
      await upsertTableRow('activities', organization.id, { is_done: nextDone }, act.id)
      setSelectedActivity(null)
      await load()
    } catch (err) {
      setError(displayError(err))
    }
  }

  const removeActivity = async (act) => {
    if (!window.confirm(`Delete activity “${act.title}”?`)) return
    setError('')
    try {
      await deleteTableRow('activities', organization.id, act.id)
      setSelectedActivity(null)
      await load()
    } catch (err) {
      setError(displayError(err))
    }
  }

  const moveActivityDate = async (actId, newDateKey) => {
    setError('')
    try {
      await upsertTableRow('activities', organization.id, { due_date: newDateKey }, actId)
      await load()
    } catch (err) {
      setError(displayError(err))
    }
  }

  const activityFields = [
    { name: 'title', label: 'Title', required: true },
    {
      name: 'activity_type',
      label: 'Type',
      type: 'select',
      required: true,
      options: ['Call', 'Meeting', 'Email', 'Demo', 'Follow-up', 'Task'],
      defaultValue: 'Call',
    },
    { name: 'due_date', label: 'Due date', type: 'date', required: true, defaultValue: todayKey },
    { name: 'time_period', label: 'Time window', placeholder: '10:00-11:00' },
    {
      name: 'assigned_employee_id',
      label: 'Assigned to',
      type: 'select',
      options: employees.map((e) => ({ value: e.id, label: e.full_name })),
    },
    { name: 'related_name', label: 'Related partner / project' },
    { name: 'description', label: 'Description', type: 'textarea' },
    { name: 'is_done', label: 'Completed', type: 'checkbox', defaultValue: false },
  ]

  const monthStart = new Date(cursor.getFullYear(), cursor.getMonth(), 1)
  const monthGridStart = startOfWeek(monthStart)
  const weekStart = startOfWeek(cursor)
  const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

  const stepCursor = (dir) => {
    if (calMode === 'week') setCursor((c) => addDays(c, dir * 7))
    else setCursor((c) => new Date(c.getFullYear(), c.getMonth() + dir, 1))
  }

  return (
    <div className="lsf-form">
      <div className="lsf-form-header">
        <div>
          <h1>Activities</h1>
          <p className="lsf-subtitle">Calls, meetings, and scheduled follow-ups</p>
        </div>
        <div className="lsf-header-actions">
          <div className="lsf-seg">
            <button
              type="button"
              className={`lsf-seg-btn ${viewMode === 'calendar' ? 'active' : ''}`}
              onClick={() => setViewMode('calendar')}
            >
              <Calendar size={13} /> Calendar
            </button>
            <button
              type="button"
              className={`lsf-seg-btn ${viewMode === 'list' ? 'active' : ''}`}
              onClick={() => setViewMode('list')}
            >
              <List size={13} /> List
            </button>
          </div>
          <button
            type="button"
            className="button button-primary button-small"
            onClick={() => setEditing({ due_date: todayKey })}
          >
            <Plus size={15} />
            New activity
          </button>
        </div>
      </div>

      {error && <InlineMessage tone="error" message={error} onClose={() => setError('')} />}

      {loading ? (
        <CenteredLoader label="Loading activities" compact />
      ) : viewMode === 'calendar' ? (
        <div className="acal">
          <div className="acal-toolbar">
            <div className="acal-tb-left">
              {calMode !== 'agenda' && (
                <div className="acal-nav">
                  <button type="button" className="acal-btn" onClick={() => stepCursor(-1)} aria-label="Previous">
                    <ChevronLeft size={14} />
                  </button>
                  <button
                    type="button"
                    className="acal-btn acal-today"
                    onClick={() => setCursor(parseDateKey(todayKey))}
                  >
                    Today
                  </button>
                  <button type="button" className="acal-btn" onClick={() => stepCursor(1)} aria-label="Next">
                    <ChevronRight size={14} />
                  </button>
                </div>
              )}
              <div className="acal-title">
                {calMode === 'month'
                  ? cursor.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
                  : calMode === 'week'
                    ? `${formatDate(weekStart, { day: 'numeric', month: 'short' })} – ${formatDate(addDays(weekStart, 6), { day: 'numeric', month: 'short', year: 'numeric' })}`
                    : 'Agenda'}
              </div>
            </div>
            <div className="acal-switch">
              {['month', 'week', 'agenda'].map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`acal-switch-btn ${calMode === m ? 'active' : ''}`}
                  onClick={() => setCalMode(m)}
                >
                  {capitalize(m)}
                </button>
              ))}
            </div>
          </div>

          <div className="acal-legend">
            <div className="acal-legend-status">
              {['open', 'done', 'all'].map((s) => (
                <button
                  key={s}
                  type="button"
                  className={`acal-seg ${statusFilter === s ? 'active' : ''}`}
                  onClick={() => setStatusFilter(s)}
                >
                  {capitalize(s)}
                </button>
              ))}
            </div>
            <div className="acal-legend-group">
              {typeNames.map((t) => (
                <button
                  key={t}
                  type="button"
                  className={`acal-chip ${hiddenTypes.has(t) ? 'off' : ''}`}
                  style={{ '--hue': typeHue(t) }}
                  onClick={() =>
                    setHiddenTypes((prev) => {
                      const next = new Set(prev)
                      if (next.has(t)) next.delete(t)
                      else next.add(t)
                      return next
                    })
                  }
                >
                  <span className="acal-chip-sw" />
                  {t}
                </button>
              ))}
            </div>
            {employees.length > 0 && (
              <div className="acal-legend-group">
                {employees.map((e) => (
                  <button
                    key={e.id}
                    type="button"
                    className={`acal-chip person ${selectedEmpIds.has(e.id) ? 'on' : selectedEmpIds.size ? 'off' : ''}`}
                    style={{ '--ahue': hueOf(e.full_name) }}
                    onClick={() =>
                      setSelectedEmpIds((prev) => {
                        const next = new Set(prev)
                        if (next.has(e.id)) next.delete(e.id)
                        else next.add(e.id)
                        return next
                      })
                    }
                  >
                    <span className="acal-chip-av">{initialsOf(e.full_name)}</span>
                    {e.full_name}
                  </button>
                ))}
              </div>
            )}
          </div>

          {calMode === 'month' && (
            <div className="acal-body">
              <div className="acal-weekdays">
                {weekdays.map((w) => (
                  <div className="acal-weekday" key={w}>
                    {w}
                  </div>
                ))}
              </div>
              <div className="acal-grid">
                {Array.from({ length: 42 }, (_, idx) => {
                  const d = addDays(monthGridStart, idx)
                  const k = dateKey(d)
                  const items = byDate.get(k) || []
                  const isOther = d.getMonth() !== cursor.getMonth()
                  const isToday = k === todayKey
                  const isWeekend = (d.getDay() + 6) % 7 >= 5
                  return (
                    <div
                      key={k}
                      className={`acal-day ${isOther ? 'other-month' : ''} ${isToday ? 'today' : ''} ${isWeekend ? 'weekend' : ''}`}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => {
                        if (dragId) {
                          moveActivityDate(dragId, k)
                          setDragId(null)
                        }
                      }}
                    >
                      <div className="acal-daynum">
                        <span className="acal-daynum-v">{d.getDate()}</span>
                      </div>
                      <button
                        type="button"
                        className="acal-add"
                        title="New activity on this day"
                        onClick={() => setEditing({ due_date: k })}
                      >
                        +
                      </button>
                      <div className="acal-events">
                        {items.slice(0, 4).map((act) => {
                          const emp = empById.get(act.assigned_employee_id)
                          const overdue = !act.is_done && dateKey(act.due_date) < todayKey
                          const statusCls = act.is_done ? 'status-done' : overdue ? 'status-overdue' : 'status-open'
                          return (
                            <div
                              key={act.id}
                              draggable
                              onDragStart={() => setDragId(act.id)}
                              className={`acal-card ${statusCls}`}
                              style={{ '--hue': typeHue(act.activity_type) }}
                              onClick={() => setSelectedActivity(act)}
                            >
                              {act.time_period ? (
                                <span className="acal-card-time">{act.time_period.split('-')[0]}</span>
                              ) : (
                                <span className="acal-card-dot" />
                              )}
                              <span className="acal-card-title">{act.title}</span>
                              {emp && (
                                <span
                                  className="acal-card-avatar"
                                  style={{ '--ahue': hueOf(emp.full_name) }}
                                  title={emp.full_name}
                                >
                                  {initialsOf(emp.full_name)}
                                </span>
                              )}
                            </div>
                          )
                        })}
                        {items.length > 4 && (
                          <button
                            type="button"
                            className="acal-more"
                            onClick={() => {
                              setCursor(d)
                              setCalMode('week')
                            }}
                          >
                            +{items.length - 4} more
                          </button>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {calMode === 'week' && (
            <div className="acal-body">
              <div className="acal-week">
                {Array.from({ length: 7 }, (_, i) => {
                  const d = addDays(weekStart, i)
                  const k = dateKey(d)
                  const items = byDate.get(k) || []
                  return (
                    <div
                      key={k}
                      className={`acal-wcol ${k === todayKey ? 'today' : ''} ${i >= 5 ? 'weekend' : ''}`}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => {
                        if (dragId) {
                          moveActivityDate(dragId, k)
                          setDragId(null)
                        }
                      }}
                    >
                      <div className="acal-wcol-head">
                        <span className="acal-wcol-dow">{weekdays[i]}</span>
                        <span className="acal-wcol-date">{d.getDate()}</span>
                        <button
                          type="button"
                          className="acal-add"
                          title="New activity"
                          onClick={() => setEditing({ due_date: k })}
                        >
                          +
                        </button>
                      </div>
                      <div className="acal-wcol-body">
                        {items.map((act) => {
                          const emp = empById.get(act.assigned_employee_id)
                          const overdue = !act.is_done && dateKey(act.due_date) < todayKey
                          return (
                            <div
                              key={act.id}
                              draggable
                              onDragStart={() => setDragId(act.id)}
                              className={`acal-card block ${act.is_done ? 'status-done' : overdue ? 'status-overdue' : 'status-open'}`}
                              style={{ '--hue': typeHue(act.activity_type) }}
                              onClick={() => setSelectedActivity(act)}
                            >
                              {act.time_period && <span className="acal-card-time">{act.time_period}</span>}
                              <span className="acal-card-title">{act.title}</span>
                              {emp && (
                                <span className="acal-card-avatar" style={{ '--ahue': hueOf(emp.full_name) }}>
                                  {initialsOf(emp.full_name)}
                                </span>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {calMode === 'agenda' && (
            <div className="activities">
              {filtered.length === 0 ? (
                <EmptyState
                  title="No activities"
                  description="Add a call, meeting, or task."
                  actionLabel="New activity"
                  onAction={() => setEditing({ due_date: todayKey })}
                />
              ) : (
                filtered.map((act) => {
                  const emp = empById.get(act.assigned_employee_id)
                  const overdue = !act.is_done && dateKey(act.due_date) < todayKey
                  const status = act.is_done ? 'done' : overdue ? 'overdue' : 'upcoming'
                  return (
                    <div
                      key={act.id}
                      className={`act status-${status}`}
                      style={{ '--hue': typeHue(act.activity_type) }}
                    >
                      <div className="act-bar" />
                      <div className="act-main">
                        <div className="act-head">
                          <span className="act-type">{act.activity_type}</span>
                          <span className="act-due">
                            {formatDate(act.due_date)} · {formatRelativeDays(act.due_date)}
                            {act.time_period ? ` · ${act.time_period}` : ''}
                          </span>
                          <div className="act-actions" style={{ opacity: 1 }}>
                            {!act.is_done && (
                              <button
                                type="button"
                                className="act-btn act-done"
                                title="Mark done"
                                onClick={() => toggleDone(act, true)}
                              >
                                ✓
                              </button>
                            )}
                            <button
                              type="button"
                              className="act-btn act-edit"
                              title="Edit"
                              onClick={() => setEditing(act)}
                            >
                              ✎
                            </button>
                          </div>
                        </div>
                        <div className="act-title">{act.title}</div>
                        {act.description && (
                          <div
                            className="act-desc"
                            dangerouslySetInnerHTML={{ __html: sanitizeHtml(act.description) }}
                          />
                        )}
                        {emp && (
                          <div className="act-foot">
                            <span className="act-avatar" style={{ '--ahue': hueOf(emp.full_name) }}>
                              {initialsOf(emp.full_name)}
                            </span>
                            <span className="act-assigned">{emp.full_name}</span>
                          </div>
                        )}
                      </div>
                    </div>
                  )
                })
              )}
            </div>
          )}
        </div>
      ) : (
        <section className="panel records-panel">
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Type</th>
                  <th>Title</th>
                  <th>Related</th>
                  <th>Due date</th>
                  <th>Assignee</th>
                  <th>Status</th>
                  <th className="actions-heading">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((act) => (
                  <tr key={act.id} className={act.is_done ? 'row-archived' : ''}>
                    <td>
                      <span className="lsf-tag-pill">{act.activity_type}</span>
                    </td>
                    <td className="primary-cell">{act.title}</td>
                    <td>{act.related_name || '—'}</td>
                    <td>{formatDate(act.due_date)}</td>
                    <td>{empById.get(act.assigned_employee_id)?.full_name || 'Unassigned'}</td>
                    <td>{act.is_done ? 'Done' : 'Open'}</td>
                    <td className="actions-cell">
                      <button className="icon-button" type="button" onClick={() => setEditing(act)}>
                        <Pencil size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {selectedActivity && (
        <Modal title={selectedActivity.title} onClose={() => setSelectedActivity(null)}>
          <div className="form-stack">
            <div className="detail-meta-grid">
              <div>
                <span className="detail-label">Type</span>
                <strong>{selectedActivity.activity_type}</strong>
              </div>
              <div>
                <span className="detail-label">Due date</span>
                <strong>
                  {formatDate(selectedActivity.due_date)}{' '}
                  {selectedActivity.time_period ? `(${selectedActivity.time_period})` : ''}
                </strong>
              </div>
              <div>
                <span className="detail-label">Assignee</span>
                <strong>{empById.get(selectedActivity.assigned_employee_id)?.full_name || 'Unassigned'}</strong>
              </div>
              <div>
                <span className="detail-label">Related</span>
                <strong>{selectedActivity.related_name || '—'}</strong>
              </div>
            </div>
            {selectedActivity.description && (
              <div
                className="detail-rich"
                dangerouslySetInnerHTML={{ __html: sanitizeHtml(selectedActivity.description) }}
              />
            )}
            <div className="dialog-actions">
              <button
                type="button"
                className="button button-secondary"
                onClick={() => removeActivity(selectedActivity)}
              >
                Delete
              </button>
              <button
                type="button"
                className="button button-secondary"
                onClick={() => {
                  const target = selectedActivity
                  setSelectedActivity(null)
                  setEditing(target)
                }}
              >
                Edit
              </button>
              <button
                type="button"
                className="button button-primary"
                onClick={() => toggleDone(selectedActivity, !selectedActivity.is_done)}
              >
                {selectedActivity.is_done ? 'Reopen' : 'Mark as done'}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {editing && (
        <RecordDialog
          title={editing.id ? 'Edit activity' : 'New activity'}
          fields={activityFields}
          record={editing}
          busy={saving}
          error={error}
          onClose={() => setEditing(null)}
          onSave={handleSave}
        />
      )}
    </div>
  )
}
