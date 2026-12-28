import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  Columns3,
  GanttChart,
  List,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react'
import { deleteTableRow, fetchTableRows, upsertTableRow } from '../lib/erpApi.js'
import {
  addDays,
  capitalize,
  dateKey,
  diffDays,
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
import {
  CenteredLoader,
  EmptyState,
  InlineMessage,
  LsfToolbar,
  Modal,
  RecordDialog,
  StatusPill,
} from './UiKit.jsx'

const TASK_STAGES = [
  { id: 'backlog', name: 'Backlog' },
  { id: 'in_progress', name: 'In Progress' },
  { id: 'review', name: 'Review' },
  { id: 'done', name: 'Done' },
]

const PRIO_TONE = {
  low: 'secondary',
  medium: 'info',
  high: 'warning',
  urgent: 'danger',
}

export function ProjectsListModule({ organization }) {
  const [projects, setProjects] = useState([])
  const [partners, setPartners] = useState([])
  const [employees, setEmployees] = useState([])
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(null)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [projRows, partnerRows, empRows] = await Promise.all([
        fetchTableRows('projects', organization.id, 'created_at', false),
        fetchTableRows('partners', organization.id, 'name', true),
        fetchTableRows('employees', organization.id, 'full_name', true),
      ])
      setProjects(projRows.filter((p) => p.is_active !== false))
      setPartners(partnerRows.filter((p) => p.is_active !== false))
      setEmployees(empRows.filter((e) => e.is_active !== false))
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

  const partnerMap = useMemo(() => new Map(partners.map((p) => [p.id, p.name])), [partners])
  const empMap = useMemo(() => new Map(employees.map((e) => [e.id, e.full_name])), [employees])

  const filtered = useMemo(() => {
    const q = search.trim().toLocaleLowerCase()
    if (!q) return projects
    return projects.filter(
      (p) =>
        p.name.toLocaleLowerCase().includes(q) ||
        (p.code || '').toLocaleLowerCase().includes(q) ||
        (partnerMap.get(p.partner_id) || '').toLocaleLowerCase().includes(q),
    )
  }, [projects, search, partnerMap])

  const handleSave = async (values) => {
    setSaving(true)
    setError('')
    try {
      await upsertTableRow('projects', organization.id, values, editing?.id || null)
      setEditing(null)
      await load()
    } catch (err) {
      setError(displayError(err))
    } finally {
      setSaving(false)
    }
  }

  const fields = [
    { name: 'code', label: 'Code', placeholder: 'PRJ-01' },
    { name: 'name', label: 'Project name', required: true },
    {
      name: 'partner_id',
      label: 'Customer',
      type: 'select',
      options: partners.filter((p) => p.kind !== 'supplier').map((p) => ({ value: p.id, label: p.name })),
    },
    {
      name: 'manager_employee_id',
      label: 'Project manager',
      type: 'select',
      options: employees.map((e) => ({ value: e.id, label: e.full_name })),
    },
    {
      name: 'status',
      label: 'Status',
      type: 'select',
      required: true,
      options: ['planned', 'active', 'on_hold', 'completed', 'cancelled'],
      defaultValue: 'active',
    },
    { name: 'budget', label: 'Budget', type: 'number', min: 0, step: '0.01', defaultValue: 0 },
    { name: 'start_date', label: 'Start date', type: 'date' },
    { name: 'end_date', label: 'End date', type: 'date' },
    { name: 'description', label: 'Description', type: 'textarea' },
  ]

  return (
    <div className="lsf-form">
      <div className="lsf-form-header">
        <div>
          <h1>Projects</h1>
          <p className="lsf-subtitle">Client engagements, timelines, and project budgets</p>
        </div>
        <button type="button" className="button button-primary button-small" onClick={() => setEditing({})}>
          <Plus size={15} />
          New project
        </button>
      </div>

      {error && <InlineMessage tone="error" message={error} onClose={() => setError('')} />}

      <section className="panel records-panel">
        <LsfToolbar
          countLabel={`${filtered.length} ${filtered.length === 1 ? 'project' : 'projects'}`}
          search={search}
          onSearch={setSearch}
          placeholder="Search projects…"
        />

        {loading ? (
          <CenteredLoader label="Loading projects" compact />
        ) : filtered.length === 0 ? (
          <EmptyState
            title="No projects yet"
            description="Create a project to organize tasks, time entries, and shifts."
            actionLabel="New project"
            onAction={() => setEditing({})}
          />
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Project</th>
                  <th>Customer</th>
                  <th>Manager</th>
                  <th>Status</th>
                  <th>Dates</th>
                  <th className="align-right">Budget</th>
                  <th className="actions-heading">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((p) => (
                  <tr key={p.id}>
                    <td>{p.code || '—'}</td>
                    <td className="primary-cell">{p.name}</td>
                    <td>{partnerMap.get(p.partner_id) || '—'}</td>
                    <td>{empMap.get(p.manager_employee_id) || '—'}</td>
                    <td>
                      <StatusPill value={p.status} />
                    </td>
                    <td>
                      {p.start_date ? formatDate(p.start_date) : '—'}
                      {p.end_date ? ` → ${formatDate(p.end_date)}` : ''}
                    </td>
                    <td className="align-right">{formatMoney(p.budget)}</td>
                    <td className="actions-cell">
                      <button className="icon-button" type="button" onClick={() => setEditing(p)}>
                        <Pencil size={14} />
                      </button>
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
          title={editing.id ? 'Edit project' : 'New project'}
          fields={fields}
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

export function TasksModule({ organization }) {
  const [todayKey] = useState(() => dateKey(new Date()))
  const [nextWeekKey] = useState(() => dateKey(addDays(new Date(), 7)))
  const [tasks, setTasks] = useState([])
  const [projects, setProjects] = useState([])
  const [employees, setEmployees] = useState([])
  const [timeEntries, setTimeEntries] = useState([])
  const [viewMode, setViewMode] = useState('kanban')
  const [ganttScale, setGanttScale] = useState('day')
  const [projectFilter, setProjectFilter] = useState('all')
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(null)
  const [saving, setSaving] = useState(false)
  const [selectedTask, setSelectedTask] = useState(null)
  const [dragTaskId, setDragTaskId] = useState(null)
  const [dragOverStage, setDragOverStage] = useState('')
  const ganttScrollRef = useRef(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [taskRows, projRows, empRows, timeRows] = await Promise.all([
        fetchTableRows('tasks', organization.id, 'sort_order', true),
        fetchTableRows('projects', organization.id, 'name', true),
        fetchTableRows('employees', organization.id, 'full_name', true),
        fetchTableRows('time_entries', organization.id, 'work_date', false),
      ])
      setTasks(taskRows.filter((t) => t.is_active !== false))
      setProjects(projRows.filter((p) => p.is_active !== false))
      setEmployees(empRows.filter((e) => e.is_active !== false))
      setTimeEntries(timeRows)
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

  const projectMap = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects])
  const empMap = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees])
  const hoursByTask = useMemo(() => {
    const map = new Map()
    timeEntries.forEach((entry) => {
      if (!entry.task_id) return
      map.set(entry.task_id, (map.get(entry.task_id) || 0) + Number(entry.hours || 0))
    })
    return map
  }, [timeEntries])

  const filteredTasks = useMemo(() => {
    const q = search.trim().toLocaleLowerCase()
    return tasks.filter((t) => {
      if (projectFilter !== 'all' && t.project_id !== projectFilter) return false
      if (!q) return true
      const pName = projectMap.get(t.project_id)?.name || ''
      return t.title.toLocaleLowerCase().includes(q) || pName.toLocaleLowerCase().includes(q)
    })
  }, [tasks, projectFilter, search, projectMap])

  const handleSave = async (values) => {
    setSaving(true)
    setError('')
    try {
      await upsertTableRow('tasks', organization.id, values, editing?.id || null)
      setEditing(null)
      await load()
    } catch (err) {
      setError(displayError(err))
    } finally {
      setSaving(false)
    }
  }

  const updateTaskField = async (taskId, patch) => {
    setError('')
    try {
      await upsertTableRow('tasks', organization.id, patch, taskId)
      if (selectedTask?.id === taskId) {
        setSelectedTask((cur) => (cur ? { ...cur, ...patch } : null))
      }
      await load()
    } catch (err) {
      setError(displayError(err))
    }
  }

  const removeTask = async (task) => {
    if (!window.confirm(`Delete task “${task.title}”?`)) return
    setError('')
    try {
      await deleteTableRow('tasks', organization.id, task.id)
      setSelectedTask(null)
      await load()
    } catch (err) {
      setError(displayError(err))
    }
  }

  const taskFields = [
    { name: 'title', label: 'Task title', required: true },
    { name: 'task_type', label: 'Type', defaultValue: 'Task', placeholder: 'Task, Milestone, Bug, QA' },
    {
      name: 'project_id',
      label: 'Project',
      type: 'select',
      options: projects.map((p) => ({ value: p.id, label: p.name })),
    },
    {
      name: 'stage',
      label: 'Stage',
      type: 'select',
      required: true,
      options: TASK_STAGES.map((s) => ({ value: s.id, label: s.name })),
      defaultValue: 'backlog',
    },
    {
      name: 'priority',
      label: 'Priority',
      type: 'select',
      required: true,
      options: ['low', 'medium', 'high', 'urgent'],
      defaultValue: 'medium',
    },
    {
      name: 'assigned_employee_id',
      label: 'Assignee',
      type: 'select',
      options: employees.map((e) => ({ value: e.id, label: e.full_name })),
    },
    { name: 'start_date', label: 'Start date', type: 'date', required: true, defaultValue: todayKey },
    {
      name: 'deadline',
      label: 'Deadline',
      type: 'date',
      required: true,
      defaultValue: nextWeekKey,
    },
    { name: 'progress', label: 'Progress %', type: 'number', min: 0, max: 100, defaultValue: 0 },
    { name: 'estimated_hours', label: 'Estimated hours', type: 'number', min: 0, step: '0.5', defaultValue: 0 },
    {
      name: 'depends_on_id',
      label: 'Depends on task',
      type: 'select',
      options: tasks.filter((t) => t.id !== editing?.id).map((t) => ({ value: t.id, label: t.title })),
    },
    { name: 'tags', label: 'Tags (comma-separated)', type: 'tags' },
    { name: 'description', label: 'Description', type: 'textarea' },
  ]

  // Gantt geometry
  const ganttData = useMemo(() => {
    const dayW = ganttScale === 'day' ? 34 : ganttScale === 'week' ? 12 : 5
    const today = parseDateKey(todayKey)
    let min = addDays(today, -3)
    let max = addDays(today, 14)
    filteredTasks.forEach((t) => {
      const s = parseDateKey(dateKey(t.start_date))
      const d = parseDateKey(dateKey(t.deadline))
      if (s < min) min = s
      if (d > max) max = d
    })
    const rangeStart = addDays(min, -2)
    const rangeEnd = addDays(max, 5)
    const totalDays = Math.max(14, diffDays(rangeEnd, rangeStart) + 1)
    const todayIdx = diffDays(today, rangeStart)
    const rows = filteredTasks.map((t, idx) => {
      const s = parseDateKey(dateKey(t.start_date))
      const d = parseDateKey(dateKey(t.deadline))
      const startIdx = Math.max(0, diffDays(s, rangeStart))
      const span = Math.max(1, diffDays(d, s) + 1)
      return { task: t, idx, startIdx, span }
    })
    return { dayW, rangeStart, totalDays, todayIdx, rows }
  }, [filteredTasks, ganttScale, todayKey])

  const scrollToToday = () => {
    const el = ganttScrollRef.current
    if (!el) return
    el.scrollLeft = Math.max(0, ganttData.todayIdx * ganttData.dayW - 220)
  }

  return (
    <div className="lsf-form">
      <div className="lsf-form-header">
        <div>
          <h1>Tasks</h1>
          <p className="lsf-subtitle">Kanban board, Gantt timeline with dependencies, and task list</p>
        </div>
        <div className="lsf-header-actions">
          <div className="lsf-seg">
            <button
              type="button"
              className={`lsf-seg-btn ${viewMode === 'kanban' ? 'active' : ''}`}
              onClick={() => setViewMode('kanban')}
            >
              <Columns3 size={13} /> Kanban
            </button>
            <button
              type="button"
              className={`lsf-seg-btn ${viewMode === 'gantt' ? 'active' : ''}`}
              onClick={() => setViewMode('gantt')}
            >
              <GanttChart size={13} /> Gantt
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
            onClick={() => setEditing({ stage: 'backlog', start_date: todayKey, deadline: dateKey(addDays(new Date(), 7)) })}
          >
            <Plus size={15} />
            New task
          </button>
        </div>
      </div>

      {error && <InlineMessage tone="error" message={error} onClose={() => setError('')} />}

      <LsfToolbar
        countLabel={`${filteredTasks.length} ${filteredTasks.length === 1 ? 'task' : 'tasks'}`}
        search={search}
        onSearch={setSearch}
        placeholder="Filter tasks or projects…"
        leftExtra={
          <select
            className="organization-select"
            aria-label="Filter by project"
            value={projectFilter}
            onChange={(e) => setProjectFilter(e.target.value)}
          >
            <option value="all">All projects</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        }
      />

      {loading ? (
        <CenteredLoader label="Loading tasks" compact />
      ) : viewMode === 'kanban' ? (
        <div className="kanban task-kanban">
          {TASK_STAGES.map((stage) => {
            const stageTasks = filteredTasks.filter((t) => t.stage === stage.id)
            return (
              <div
                key={stage.id}
                className={`kanban-status ${dragOverStage === stage.id ? 'kanban-drop-active' : ''}`}
                onDragOver={(e) => {
                  e.preventDefault()
                  setDragOverStage(stage.id)
                }}
                onDragLeave={() => setDragOverStage('')}
                onDrop={(e) => {
                  e.preventDefault()
                  setDragOverStage('')
                  if (dragTaskId) {
                    const patch = { stage: stage.id }
                    if (stage.id === 'done') patch.progress = 100
                    updateTaskField(dragTaskId, patch)
                    setDragTaskId(null)
                  }
                }}
              >
                <div className="kanban-status-header">
                  <div className="kanban-status-name">{stage.name}</div>
                  <span className="kanban-status-count badge">{stageTasks.length}</span>
                  <button
                    type="button"
                    className="kanban-status-new"
                    title={`Add task in ${stage.name}`}
                    onClick={() =>
                      setEditing({
                        stage: stage.id,
                        start_date: todayKey,
                        deadline: dateKey(addDays(new Date(), 7)),
                      })
                    }
                  >
                    +
                  </button>
                </div>

                <div className="kanban-status-body">
                  {stageTasks.map((task) => {
                    const proj = projectMap.get(task.project_id)
                    const emp = empMap.get(task.assigned_employee_id)
                    const logged = hoursByTask.get(task.id) || 0
                    const overdue = task.deadline && dateKey(task.deadline) < todayKey && task.stage !== 'done'
                    return (
                      <div
                        key={task.id}
                        draggable
                        onDragStart={() => setDragTaskId(task.id)}
                        onDragEnd={() => {
                          setDragTaskId(null)
                          setDragOverStage('')
                        }}
                        className={`kanban-card text-bg-${PRIO_TONE[task.priority] || 'secondary'}`}
                        onClick={() => setSelectedTask(task)}
                      >
                        <div className="kanban-card-header">
                          {task.task_type || 'Task'}
                          {proj ? ` : ${proj.name}` : ''}
                        </div>
                        <div className="kanban-card-body">
                          <div className="kanban-card-created">
                            <Calendar size={12} />
                            <span>{formatDate(task.start_date)}</span>
                          </div>
                          <div className="kanban-card-text">{task.title}</div>
                          <div className="tg-card-meta">
                            <span>{task.progress}%</span>
                            {logged > 0 && <span> · {logged}h logged</span>}
                          </div>
                        </div>
                        {Array.isArray(task.tags) && task.tags.length > 0 && (
                          <div className="kanban-card-tags">
                            {task.tags.map((tag) => (
                              <span key={tag} className="kanban-card-tag">
                                {tag}
                              </span>
                            ))}
                          </div>
                        )}
                        {emp && (
                          <div className="kanban-card-assigned">
                            <span className="kanban-card-avatar" style={{ '--ahue': hueOf(emp.full_name) }}>
                              {initialsOf(emp.full_name)}
                            </span>
                            <span className="kanban-card-assigned-name">{emp.full_name}</span>
                          </div>
                        )}
                        {task.deadline && (
                          <div className={`kanban-card-due ${overdue ? 'overdue' : ''}`}>
                            <Calendar size={12} />
                            <span>
                              {formatDate(task.deadline)} · {formatRelativeDays(task.deadline)}
                            </span>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
      ) : viewMode === 'gantt' ? (
        <div className="tgantt">
          <div className="tg-toolbar">
            <button type="button" className="tg-today-btn" onClick={scrollToToday}>
              <Calendar size={13} /> Today
            </button>
            <div className="tg-scale">
              {['day', 'week', 'month'].map((s) => (
                <button
                  key={s}
                  type="button"
                  className={`tg-scale-btn ${ganttScale === s ? 'active' : ''}`}
                  onClick={() => setGanttScale(s)}
                >
                  {capitalize(s)}
                </button>
              ))}
            </div>
          </div>

          <div className="tg-scroll" ref={ganttScrollRef}>
            <div
              className={`tg-grid tg-scale-${ganttScale}`}
              style={{
                gridTemplateColumns: `240px repeat(${ganttData.totalDays}, ${ganttData.dayW}px)`,
                gridTemplateRows: `26px 40px${ganttData.rows.length ? ` repeat(${ganttData.rows.length}, 36px)` : ''}`,
              }}
            >
              <div className="tg-corner" style={{ gridColumn: '1', gridRow: '1 / 3' }}>
                Tasks
              </div>

              {(() => {
                const groups = []
                let start = 0
                for (let i = 1; i <= ganttData.totalDays; i++) {
                  const prev = addDays(ganttData.rangeStart, i - 1)
                  const cur = addDays(ganttData.rangeStart, i)
                  if (i === ganttData.totalDays || cur.getMonth() !== prev.getMonth() || cur.getFullYear() !== prev.getFullYear()) {
                    groups.push({
                      start,
                      span: i - start,
                      label: prev.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }),
                    })
                    start = i
                  }
                }
                return groups.map((g) => (
                  <div
                    key={`${g.label}-${g.start}`}
                    className="tg-month"
                    style={{ gridColumn: `${2 + g.start} / span ${g.span}`, gridRow: '1' }}
                  >
                    <span>{g.label}</span>
                  </div>
                ))
              })()}

              {Array.from({ length: ganttData.totalDays }, (_, i) => {
                const d = addDays(ganttData.rangeStart, i)
                const dow = d.getDay()
                const isWeekend = ganttScale === 'day' && (dow === 0 || dow === 6)
                const isToday = i === ganttData.todayIdx
                const showLabel = ganttScale === 'day' || d.getDay() === 1 || d.getDate() === 1
                return (
                  <div
                    key={`h-${i}`}
                    className={`tg-day ${isWeekend ? 'weekend' : ''} ${isToday ? 'today' : ''}`}
                    style={{ gridColumn: String(2 + i), gridRow: '2' }}
                  >
                    {ganttScale === 'day' ? (
                      <>
                        <div className="tg-daynum">{d.getDate()}</div>
                        <div className="tg-dow">{d.toLocaleDateString(undefined, { weekday: 'short' })}</div>
                      </>
                    ) : showLabel ? (
                      <div className="tg-daynum" style={{ fontSize: 10 }}>
                        {d.getDate()}
                      </div>
                    ) : null}
                  </div>
                )
              })}

              {ganttData.rows.length > 0 && (
                <svg
                  className="tg-links"
                  width={ganttData.totalDays * ganttData.dayW}
                  height={ganttData.rows.length * 36}
                  style={{ gridColumn: '2 / -1', gridRow: '3 / -1' }}
                >
                  <defs>
                    <marker id="tg-arrow" viewBox="0 0 6 6" refX="5" refY="3" markerWidth="6" markerHeight="6" orient="auto">
                      <path d="M0 0 L6 3 L0 6 Z" />
                    </marker>
                  </defs>
                  {ganttData.rows.map((child) => {
                    if (!child.task.depends_on_id) return null
                    const parent = ganttData.rows.find((r) => r.task.id === child.task.depends_on_id)
                    if (!parent || parent.idx === child.idx) return null
                    const x1 = (parent.startIdx + parent.span) * ganttData.dayW
                    const y1 = parent.idx * 36 + 18
                    const x2 = child.startIdx * ganttData.dayW
                    const y2 = child.idx * 36 + 18
                    const gap = 8
                    const pathD =
                      x2 - x1 >= 2 * gap
                        ? `M${x1} ${y1} H${x2 - gap} V${y2} H${x2}`
                        : `M${x1} ${y1} H${x1 + gap} V${child.idx > parent.idx ? child.idx * 36 : (child.idx + 1) * 36} H${x2 - gap} V${y2} H${x2}`
                    return <path key={child.task.id} d={pathD} markerEnd="url(#tg-arrow)" />
                  })}
                </svg>
              )}

              {ganttData.rows.map((row) => {
                const gridRow = 3 + row.idx
                const pct = Math.max(0, Math.min(100, row.task.progress || 0))
                return (
                  <div key={row.task.id} style={{ display: 'contents' }}>
                    <div
                      className={`tg-name ${selectedTask?.id === row.task.id ? 'current' : ''}`}
                      style={{ gridColumn: '1', gridRow: String(gridRow) }}
                      onClick={() => setSelectedTask(row.task)}
                    >
                      <span className="tg-name-text" title={row.task.title}>
                        {row.task.title}
                      </span>
                      {pct > 0 && <span className={`tg-name-pct ${pct >= 100 ? 'full' : ''}`}>{pct}%</span>}
                    </div>
                    <div
                      className="tg-rowbg"
                      style={{ gridColumn: '2 / -1', gridRow: String(gridRow) }}
                    />
                    <div
                      className={`tg-bar ${selectedTask?.id === row.task.id ? 'current' : ''}`}
                      style={{
                        gridColumn: `${2 + row.startIdx} / span ${row.span}`,
                        gridRow: String(gridRow),
                      }}
                      onClick={() => setSelectedTask(row.task)}
                    >
                      <div className="tg-bar-fill" style={{ width: `${pct}%` }} />
                      <span className="tg-bar-label">{row.task.title}</span>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      ) : (
        <section className="panel records-panel">
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Task</th>
                  <th>Project</th>
                  <th>Stage</th>
                  <th>Priority</th>
                  <th>Assignee</th>
                  <th>Dates</th>
                  <th>Progress</th>
                  <th className="actions-heading">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredTasks.map((t) => (
                  <tr key={t.id}>
                    <td className="primary-cell">{t.title}</td>
                    <td>{projectMap.get(t.project_id)?.name || '—'}</td>
                    <td>
                      <select
                        className="status-select status-sent"
                        value={t.stage}
                        onChange={(e) => updateTaskField(t.id, { stage: e.target.value })}
                      >
                        {TASK_STAGES.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>{capitalize(t.priority)}</td>
                    <td>{empMap.get(t.assigned_employee_id)?.full_name || 'Unassigned'}</td>
                    <td>
                      {formatDate(t.start_date)} → {formatDate(t.deadline)}
                    </td>
                    <td>{t.progress}%</td>
                    <td className="actions-cell">
                      <button className="icon-button" type="button" onClick={() => setEditing(t)}>
                        <Pencil size={14} />
                      </button>
                      <button className="icon-button danger-icon" type="button" onClick={() => removeTask(t)}>
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {selectedTask && (
        <Modal title={selectedTask.title} onClose={() => setSelectedTask(null)}>
          <div className="form-stack">
            <div className="detail-meta-grid">
              <div>
                <span className="detail-label">Project</span>
                <strong>{projectMap.get(selectedTask.project_id)?.name || '—'}</strong>
              </div>
              <div>
                <span className="detail-label">Stage</span>
                <strong>{TASK_STAGES.find((s) => s.id === selectedTask.stage)?.name || selectedTask.stage}</strong>
              </div>
              <div>
                <span className="detail-label">Start</span>
                <strong>{formatDate(selectedTask.start_date)}</strong>
              </div>
              <div>
                <span className="detail-label">Deadline</span>
                <strong>{formatDate(selectedTask.deadline)}</strong>
              </div>
            </div>

            <div className="tg-pop-progress">
              <div className="tg-pop-progress-label">
                <span>Progress</span>
                <span className="tg-pop-progress-val">{selectedTask.progress}%</span>
              </div>
              <input
                type="range"
                min="0"
                max="100"
                step="5"
                value={selectedTask.progress}
                onChange={(e) => {
                  const val = Number(e.target.value)
                  updateTaskField(selectedTask.id, {
                    progress: val,
                    stage: val === 100 ? 'done' : selectedTask.stage,
                  })
                }}
              />
            </div>

            {selectedTask.description && (
              <div
                className="detail-rich"
                dangerouslySetInnerHTML={{ __html: sanitizeHtml(selectedTask.description) }}
              />
            )}

            <div className="dialog-actions">
              <button type="button" className="button button-secondary" onClick={() => removeTask(selectedTask)}>
                Delete
              </button>
              <button
                type="button"
                className="button button-primary"
                onClick={() => {
                  const t = selectedTask
                  setSelectedTask(null)
                  setEditing(t)
                }}
              >
                Edit task
              </button>
            </div>
          </div>
        </Modal>
      )}

      {editing && (
        <RecordDialog
          title={editing.id ? 'Edit task' : 'New task'}
          fields={taskFields}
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

export function TimeEntriesModule({ organization }) {
  const [todayKey] = useState(() => dateKey(new Date()))
  const [entries, setEntries] = useState([])
  const [projects, setProjects] = useState([])
  const [tasks, setTasks] = useState([])
  const [employees, setEmployees] = useState([])
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(null)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [entryRows, projRows, taskRows, empRows] = await Promise.all([
        fetchTableRows('time_entries', organization.id, 'work_date', false),
        fetchTableRows('projects', organization.id, 'name', true),
        fetchTableRows('tasks', organization.id, 'title', true),
        fetchTableRows('employees', organization.id, 'full_name', true),
      ])
      setEntries(entryRows)
      setProjects(projRows)
      setTasks(taskRows)
      setEmployees(empRows.filter((e) => e.is_active !== false))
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

  const projMap = useMemo(() => new Map(projects.map((p) => [p.id, p.name])), [projects])
  const taskMap = useMemo(() => new Map(tasks.map((t) => [t.id, t.title])), [tasks])
  const empMap = useMemo(() => new Map(employees.map((e) => [e.id, e.full_name])), [employees])

  const filtered = useMemo(() => {
    const q = search.trim().toLocaleLowerCase()
    if (!q) return entries
    return entries.filter(
      (e) =>
        (empMap.get(e.employee_id) || '').toLocaleLowerCase().includes(q) ||
        (projMap.get(e.project_id) || '').toLocaleLowerCase().includes(q) ||
        (e.notes || '').toLocaleLowerCase().includes(q),
    )
  }, [entries, search, empMap, projMap])

  const totalHours = useMemo(() => filtered.reduce((s, e) => s + Number(e.hours || 0), 0), [filtered])

  const handleSave = async (values) => {
    setSaving(true)
    setError('')
    try {
      await upsertTableRow('time_entries', organization.id, values, editing?.id || null)
      setEditing(null)
      await load()
    } catch (err) {
      setError(displayError(err))
    } finally {
      setSaving(false)
    }
  }

  const fields = [
    {
      name: 'employee_id',
      label: 'Employee',
      type: 'select',
      required: true,
      placeholderOption: 'Select employee',
      options: employees.map((e) => ({ value: e.id, label: e.full_name })),
    },
    {
      name: 'project_id',
      label: 'Project',
      type: 'select',
      options: projects.map((p) => ({ value: p.id, label: p.name })),
    },
    {
      name: 'task_id',
      label: 'Task',
      type: 'select',
      options: tasks.map((t) => ({ value: t.id, label: t.title })),
    },
    { name: 'work_date', label: 'Date', type: 'date', required: true, defaultValue: todayKey },
    { name: 'hours', label: 'Hours', type: 'number', min: 0.25, max: 24, step: '0.25', required: true, defaultValue: 1 },
    { name: 'is_billable', label: 'Billable', type: 'checkbox', defaultValue: true },
    { name: 'notes', label: 'Notes', type: 'textarea' },
  ]

  return (
    <div className="lsf-form">
      <div className="lsf-form-header">
        <div>
          <h1>Time entries</h1>
          <p className="lsf-subtitle">Timesheets logged across projects and tasks</p>
        </div>
        <button
          type="button"
          className="button button-primary button-small"
          onClick={() => setEditing({ employee_id: employees[0]?.id || '', work_date: dateKey(new Date()), hours: 1, is_billable: true })}
        >
          <Plus size={15} />
          Log time
        </button>
      </div>

      {error && <InlineMessage tone="error" message={error} onClose={() => setError('')} />}

      <section className="panel records-panel">
        <LsfToolbar
          countLabel={`${filtered.length} entries · ${totalHours.toLocaleString()} hours total`}
          search={search}
          onSearch={setSearch}
          placeholder="Search employee, project, or notes…"
        />

        {loading ? (
          <CenteredLoader label="Loading time entries" compact />
        ) : filtered.length === 0 ? (
          <EmptyState
            title="No time entries yet"
            description="Log hours worked by employees on projects and tasks."
            icon={Clock}
            actionLabel="Log time"
            onAction={() => setEditing({ work_date: dateKey(new Date()), hours: 1, is_billable: true })}
          />
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Employee</th>
                  <th>Project</th>
                  <th>Task</th>
                  <th>Billable</th>
                  <th>Notes</th>
                  <th className="align-right">Hours</th>
                  <th className="actions-heading">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((entry) => (
                  <tr key={entry.id}>
                    <td>{formatDate(entry.work_date)}</td>
                    <td className="primary-cell">{empMap.get(entry.employee_id) || '—'}</td>
                    <td>{projMap.get(entry.project_id) || '—'}</td>
                    <td>{taskMap.get(entry.task_id) || '—'}</td>
                    <td>{entry.is_billable ? 'Yes' : 'No'}</td>
                    <td>{entry.notes || '—'}</td>
                    <td className="align-right">{Number(entry.hours).toLocaleString()}h</td>
                    <td className="actions-cell">
                      <button className="icon-button" type="button" onClick={() => setEditing(entry)}>
                        <Pencil size={14} />
                      </button>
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
          title={editing.id ? 'Edit time entry' : 'Log time'}
          fields={fields}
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

export function ShiftScheduleModule({ organization }) {
  const [todayKey] = useState(() => dateKey(new Date()))
  const [shifts, setShifts] = useState([])
  const [templates, setTemplates] = useState([])
  const [employees, setEmployees] = useState([])
  const [projects, setProjects] = useState([])
  const [weekStart, setWeekStart] = useState(() => startOfWeek(new Date()))
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [dragItem, setDragItem] = useState(null)
  const [selectedShift, setSelectedShift] = useState(null)
  const [addingTemplate, setAddingTemplate] = useState(false)
  const [newTplLabel, setNewTplLabel] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [shiftRows, tplRows, empRows, projRows] = await Promise.all([
        fetchTableRows('shifts', organization.id, 'shift_date', true),
        fetchTableRows('shift_templates', organization.id, 'label', true),
        fetchTableRows('employees', organization.id, 'full_name', true),
        fetchTableRows('projects', organization.id, 'name', true),
      ])
      setShifts(shiftRows)
      setTemplates(tplRows.filter((t) => t.is_active !== false))
      setEmployees(empRows.filter((e) => e.is_active !== false))
      setProjects(projRows)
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

  const projectMap = useMemo(() => new Map(projects.map((p) => [p.id, p.name])), [projects])
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)), [weekStart])

  const handleDropOnCell = async (empId, dk) => {
    if (!dragItem) return
    setError('')
    try {
      if (dragItem.type === 'template') {
        await upsertTableRow('shifts', organization.id, {
          employee_id: empId === '0' ? null : empId,
          shift_date: dk,
          time_interval: dragItem.label,
        })
      } else if (dragItem.type === 'shift') {
        await upsertTableRow(
          'shifts',
          organization.id,
          { employee_id: empId === '0' ? null : empId, shift_date: dk },
          dragItem.shift.id,
        )
      }
      setDragItem(null)
      await load()
    } catch (err) {
      setError(displayError(err))
    }
  }

  const addTemplate = async (e) => {
    e.preventDefault()
    if (!newTplLabel.trim()) return
    setError('')
    try {
      await upsertTableRow('shift_templates', organization.id, { label: newTplLabel.trim() })
      setNewTplLabel('')
      setAddingTemplate(false)
      await load()
    } catch (err) {
      setError(displayError(err))
    }
  }

  const rows = [{ id: '0', full_name: 'Unassigned', unassigned: true }, ...employees]

  return (
    <div className="lsf-form">
      <div className="lsf-form-header">
        <div>
          <h1>Shift schedule</h1>
          <p className="lsf-subtitle">Drag shift templates onto employee cells or move existing shifts</p>
        </div>
        <div className="lsf-header-actions">
          <div className="acal-nav">
            <button type="button" className="acal-btn" onClick={() => setWeekStart((w) => addDays(w, -7))}>
              <ChevronLeft size={14} />
            </button>
            <button type="button" className="acal-btn acal-today" onClick={() => setWeekStart(startOfWeek(new Date()))}>
              Today
            </button>
            <button type="button" className="acal-btn" onClick={() => setWeekStart((w) => addDays(w, 7))}>
              <ChevronRight size={14} />
            </button>
          </div>
          <button type="button" className="button button-secondary button-small" onClick={() => setAddingTemplate(true)}>
            <Plus size={14} /> Template
          </button>
        </div>
      </div>

      {error && <InlineMessage tone="error" message={error} onClose={() => setError('')} />}

      {loading ? (
        <CenteredLoader label="Loading shift schedule" compact />
      ) : (
        <div className="shsched">
          <div className="shsched-palette">
            <div className="shsched-palette-title">
              <Clock size={13} />
              <span>Shift templates</span>
            </div>
            <div className="shsched-palette-list">
              {(templates.length ? templates : [{ id: 'def1', label: '09:00-17:00' }, { id: 'def2', label: '08:00-16:00' }]).map(
                (tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    draggable
                    onDragStart={() => setDragItem({ type: 'template', label: tpl.label })}
                    onDragEnd={() => setDragItem(null)}
                    className="shsched-tpl"
                  >
                    <span>⋮⋮ {tpl.label}</span>
                  </button>
                ),
              )}
            </div>
          </div>

          <div className="shsched-scroll">
            <div
              className="shsched-grid"
              style={{ gridTemplateColumns: `240px repeat(${days.length}, minmax(0, 1fr))` }}
            >
              <div className="shsched-corner">Employee</div>
              {days.map((d) => {
                const dk = dateKey(d)
                const dow = d.getDay()
                return (
                  <div
                    key={dk}
                    className={`shsched-daycol ${dow === 0 || dow === 6 ? 'weekend' : ''} ${dk === todayKey ? 'today' : ''}`}
                  >
                    <div className="shsched-daynum">{d.getDate()}</div>
                    <div className="shsched-dow">{d.toLocaleDateString(undefined, { weekday: 'short' })}</div>
                  </div>
                )
              })}

              {rows.map((emp) => (
                <div key={emp.id} style={{ display: 'contents' }}>
                  <div className={`shsched-emp ${emp.unassigned ? 'unassigned' : ''}`}>
                    <span
                      className={`shsched-emp-avatar ${emp.unassigned ? 'none' : ''}`}
                      style={emp.unassigned ? undefined : { '--ahue': hueOf(emp.full_name) }}
                    >
                      {emp.unassigned ? '—' : initialsOf(emp.full_name)}
                    </span>
                    <span className="shsched-emp-name">{emp.full_name}</span>
                  </div>
                  {days.map((d) => {
                    const dk = dateKey(d)
                    const dow = d.getDay()
                    const cellShifts = shifts.filter(
                      (s) => dateKey(s.shift_date) === dk && (s.employee_id || '0') === emp.id,
                    )
                    return (
                      <div
                        key={`${emp.id}:${dk}`}
                        className={`shsched-cell ${dow === 0 || dow === 6 ? 'weekend' : ''} ${dk === todayKey ? 'today' : ''}`}
                        onDragOver={(e) => {
                          if (dragItem) e.preventDefault()
                        }}
                        onDrop={(e) => {
                          e.preventDefault()
                          handleDropOnCell(emp.id, dk)
                        }}
                      >
                        {cellShifts.map((shift) => (
                          <button
                            key={shift.id}
                            type="button"
                            draggable
                            onDragStart={() => setDragItem({ type: 'shift', shift })}
                            onDragEnd={() => setDragItem(null)}
                            className="shsched-shift"
                            onClick={() => setSelectedShift(shift)}
                          >
                            <Clock size={11} />
                            <span className="shsched-shift-time">{shift.time_interval}</span>
                          </button>
                        ))}
                      </div>
                    )
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {selectedShift && (
        <Modal title={`Shift · ${selectedShift.time_interval}`} onClose={() => setSelectedShift(null)}>
          <div className="form-stack">
            <div className="detail-meta-grid">
              <div>
                <span className="detail-label">Date</span>
                <strong>{formatDate(selectedShift.shift_date)}</strong>
              </div>
              <div>
                <span className="detail-label">Employee</span>
                <strong>
                  {employees.find((e) => e.id === selectedShift.employee_id)?.full_name || 'Unassigned'}
                </strong>
              </div>
              <div>
                <span className="detail-label">Project</span>
                <strong>{projectMap.get(selectedShift.project_id) || '—'}</strong>
              </div>
              <div>
                <span className="detail-label">Note</span>
                <strong>{selectedShift.note || '—'}</strong>
              </div>
            </div>
            <div className="dialog-actions">
              <button
                type="button"
                className="button button-secondary"
                onClick={async () => {
                  await deleteTableRow('shifts', organization.id, selectedShift.id)
                  setSelectedShift(null)
                  await load()
                }}
              >
                Delete shift
              </button>
              <button type="button" className="button button-primary" onClick={() => setSelectedShift(null)}>
                Close
              </button>
            </div>
          </div>
        </Modal>
      )}

      {addingTemplate && (
        <Modal title="New shift template" onClose={() => setAddingTemplate(false)}>
          <form className="form-stack" onSubmit={addTemplate}>
            <label className="field">
              <span>Time interval</span>
              <input
                required
                placeholder="10:00-18:00"
                value={newTplLabel}
                onChange={(e) => setNewTplLabel(e.target.value)}
              />
            </label>
            <div className="dialog-actions">
              <button type="button" className="button button-secondary" onClick={() => setAddingTemplate(false)}>
                Cancel
              </button>
              <button type="submit" className="button button-primary">
                Add template
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  )
}
