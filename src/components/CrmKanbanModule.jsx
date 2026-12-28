import { useCallback, useEffect, useMemo, useState } from 'react'
import { Calendar, Columns3, List, Pencil, Plus, ShoppingBag, Trash2 } from 'lucide-react'
import { supabase } from '../lib/supabase.js'
import { deleteTableRow, fetchTableRows, upsertTableRow } from '../lib/erpApi.js'
import {
  capitalize,
  dateKey,
  displayError,
  formatDate,
  formatMoney,
  formatRelativeDays,
  hueOf,
  initialsOf,
  sanitizeHtml,
} from '../lib/format.js'
import { CenteredLoader, EmptyState, InlineMessage, LsfToolbar, Modal, RecordDialog } from './UiKit.jsx'

const LEAD_STAGES = [
  { id: 'new', name: 'New' },
  { id: 'qualified', name: 'Qualified' },
  { id: 'proposal', name: 'Proposal' },
  { id: 'negotiation', name: 'Negotiation' },
  { id: 'won', name: 'Won' },
  { id: 'lost', name: 'Lost' },
]

const PRIO_TONE = {
  low: 'secondary',
  medium: 'info',
  high: 'warning',
  urgent: 'danger',
}

export function CrmKanbanModule({ organization, onOpenTab }) {
  const [todayKey] = useState(() => dateKey(new Date()))
  const [leads, setLeads] = useState([])
  const [partners, setPartners] = useState([])
  const [employees, setEmployees] = useState([])
  const [items, setItems] = useState([])
  const [viewMode, setViewMode] = useState('kanban')
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [editing, setEditing] = useState(null)
  const [saving, setSaving] = useState(false)
  const [selectedLead, setSelectedLead] = useState(null)
  const [dragLeadId, setDragLeadId] = useState(null)
  const [dragOverStage, setDragOverStage] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [leadRows, partnerRows, empRows, itemRows] = await Promise.all([
        fetchTableRows('leads', organization.id, 'sort_order', true),
        fetchTableRows('partners', organization.id, 'name', true),
        fetchTableRows('employees', organization.id, 'full_name', true),
        fetchTableRows('items', organization.id, 'name', true),
      ])
      setLeads(leadRows.filter((l) => l.is_active !== false))
      setPartners(partnerRows.filter((p) => p.is_active !== false))
      setEmployees(empRows.filter((e) => e.is_active !== false))
      setItems(itemRows.filter((i) => i.is_active !== false))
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

  const partnerById = useMemo(() => new Map(partners.map((p) => [p.id, p])), [partners])
  const empById = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees])

  const filteredLeads = useMemo(() => {
    const q = search.trim().toLocaleLowerCase()
    if (!q) return leads
    return leads.filter((l) => {
      const pName = partnerById.get(l.partner_id)?.name || l.customer_name || ''
      return (
        l.title.toLocaleLowerCase().includes(q) ||
        pName.toLocaleLowerCase().includes(q) ||
        (l.lead_type || '').toLocaleLowerCase().includes(q)
      )
    })
  }, [leads, search, partnerById])

  const handleSave = async (values) => {
    setSaving(true)
    setError('')
    try {
      const payload = { ...values }
      if (!payload.customer_name && payload.partner_id) {
        payload.customer_name = partnerById.get(payload.partner_id)?.name || null
      }
      await upsertTableRow('leads', organization.id, payload, editing?.id || null)
      setEditing(null)
      await load()
    } catch (err) {
      setError(displayError(err))
    } finally {
      setSaving(false)
    }
  }

  const moveStage = async (leadId, newStage) => {
    const lead = leads.find((l) => l.id === leadId)
    if (!lead || lead.stage === newStage) return
    setError('')
    try {
      await upsertTableRow('leads', organization.id, { stage: newStage }, leadId)
      await load()
    } catch (err) {
      setError(displayError(err))
    }
  }

  const reassignLead = async (lead, empId) => {
    setError('')
    try {
      await upsertTableRow('leads', organization.id, { assigned_employee_id: empId || null }, lead.id)
      setSelectedLead(null)
      await load()
    } catch (err) {
      setError(displayError(err))
    }
  }

  const removeLead = async (lead) => {
    if (!window.confirm(`Delete lead “${lead.title}”?`)) return
    setError('')
    try {
      await deleteTableRow('leads', organization.id, lead.id)
      setSelectedLead(null)
      await load()
    } catch (err) {
      setError(displayError(err))
    }
  }

  const convertToOrder = async (lead) => {
    const partnerId = lead.partner_id || partners.find((p) => p.kind !== 'supplier')?.id
    if (!partnerId) {
      setError('Assign a customer partner to this lead before converting to a sales order.')
      return
    }
    setError('')
    try {
      const firstItem = items[0]
      const { error: rpcError } = await supabase.rpc('create_sales_order', {
        p_organization_id: organization.id,
        p_partner_id: partnerId,
        p_warehouse_id: null,
        p_order_date: dateKey(new Date()),
        p_delivery_date: lead.expected_closing || null,
        p_currency_code: 'USD',
        p_notes: `Converted from CRM Lead: ${lead.title}`,
        p_lines: [
          {
            item_id: firstItem?.id || null,
            description: lead.title,
            quantity: 1,
            unit_price: Number(lead.expected_revenue || 0),
            tax_rate: 0,
          },
        ],
        p_lead_id: lead.id,
      })
      if (rpcError) throw rpcError
      await upsertTableRow('leads', organization.id, { stage: 'won', probability: 100 }, lead.id)
      setSelectedLead(null)
      setNotice(`Sales order created from "${lead.title}" and lead moved to Won.`)
      await load()
    } catch (err) {
      setError(displayError(err))
    }
  }

  const leadFields = [
    { name: 'title', label: 'Opportunity title', required: true },
    { name: 'lead_type', label: 'Type', defaultValue: 'Opportunity' },
    {
      name: 'partner_id',
      label: 'Customer partner',
      type: 'select',
      options: partners.filter((p) => p.kind !== 'supplier').map((p) => ({ value: p.id, label: p.name })),
    },
    { name: 'customer_name', label: 'Customer / Prospect name' },
    {
      name: 'stage',
      label: 'Stage',
      type: 'select',
      required: true,
      options: LEAD_STAGES.map((s) => ({ value: s.id, label: s.name })),
      defaultValue: 'new',
    },
    {
      name: 'priority',
      label: 'Priority',
      type: 'select',
      required: true,
      options: ['low', 'medium', 'high', 'urgent'],
      defaultValue: 'medium',
    },
    { name: 'expected_revenue', label: 'Expected revenue', type: 'number', min: 0, step: '0.01', defaultValue: 0 },
    { name: 'probability', label: 'Probability %', type: 'number', min: 0, max: 100, defaultValue: 25 },
    { name: 'expected_closing', label: 'Expected closing', type: 'date' },
    {
      name: 'assigned_employee_id',
      label: 'Salesperson',
      type: 'select',
      options: employees.map((e) => ({ value: e.id, label: e.full_name })),
    },
    { name: 'source', label: 'Source', placeholder: 'Inbound, Referral, Website' },
    { name: 'tags', label: 'Tags (comma-separated)', type: 'tags', placeholder: 'ERP, Priority' },
    { name: 'description', label: 'Notes / Description', type: 'textarea' },
  ]

  return (
    <div className="lsf-form">
      <div className="lsf-form-header">
        <div>
          <h1>CRM Leads</h1>
          <p className="lsf-subtitle">Pipeline stages, expected revenue, and opportunity tracking</p>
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
              className={`lsf-seg-btn ${viewMode === 'list' ? 'active' : ''}`}
              onClick={() => setViewMode('list')}
            >
              <List size={13} /> List
            </button>
          </div>
          <button
            type="button"
            className="button button-primary button-small"
            onClick={() => setEditing({ stage: 'new' })}
          >
            <Plus size={15} />
            New lead
          </button>
        </div>
      </div>

      {error && <InlineMessage tone="error" message={error} onClose={() => setError('')} />}
      {notice && (
        <InlineMessage
          tone="success"
          message={notice}
          onClose={() => setNotice('')}
        />
      )}

      <LsfToolbar
        countLabel={`${filteredLeads.length} ${filteredLeads.length === 1 ? 'opportunity' : 'opportunities'}`}
        search={search}
        onSearch={setSearch}
        placeholder="Filter leads or customers…"
        rightExtra={
          <button
            type="button"
            className="button button-secondary button-small"
            onClick={() => onOpenTab('sales_orders')}
          >
            <ShoppingBag size={14} /> Sales orders
          </button>
        }
      />

      {loading ? (
        <CenteredLoader label="Loading CRM pipeline" compact />
      ) : viewMode === 'kanban' ? (
        <div className="kanban lead-kanban">
          {LEAD_STAGES.map((stage) => {
            const stageLeads = filteredLeads.filter((l) => l.stage === stage.id)
            const totalRev = stageLeads.reduce((s, l) => s + Number(l.expected_revenue || 0), 0)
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
                  if (dragLeadId) {
                    moveStage(dragLeadId, stage.id)
                    setDragLeadId(null)
                  }
                }}
              >
                <div className="kanban-status-header">
                  <div className="kanban-status-name">{stage.name}</div>
                  <span className="kanban-status-count badge">{stageLeads.length}</span>
                  <button
                    type="button"
                    className="kanban-status-new"
                    title={`Add lead in ${stage.name}`}
                    onClick={() => setEditing({ stage: stage.id })}
                  >
                    +
                  </button>
                </div>

                <div className="kanban-status-total">
                  <span>{formatMoney(totalRev, 'USD', 0)}</span>
                </div>

                <div className="kanban-status-body">
                  {stageLeads.map((lead) => {
                    const partnerName = partnerById.get(lead.partner_id)?.name || lead.customer_name
                    const emp = empById.get(lead.assigned_employee_id)
                    const overdue =
                      lead.expected_closing &&
                      dateKey(lead.expected_closing) < todayKey &&
                      lead.stage !== 'won' &&
                      lead.stage !== 'lost'
                    const prioTone = PRIO_TONE[lead.priority] || 'secondary'
                    return (
                      <div
                        key={lead.id}
                        draggable
                        onDragStart={() => setDragLeadId(lead.id)}
                        onDragEnd={() => {
                          setDragLeadId(null)
                          setDragOverStage('')
                        }}
                        className={`kanban-card text-bg-${prioTone}`}
                        onClick={() => setSelectedLead(lead)}
                      >
                        <div className="kanban-card-header">
                          {lead.lead_type ? `${lead.lead_type} : ` : ''}
                          {lead.title}
                        </div>
                        <div className="kanban-card-body">
                          <div className="kanban-card-created">
                            <Calendar size={12} />
                            <span>{formatDate(dateKey(lead.created_at))}</span>
                          </div>
                          {partnerName && <div className="kanban-card-subtitle">{partnerName}</div>}
                          <div className="kanban-card-amount">
                            {formatMoney(lead.expected_revenue, 'USD', 0)}
                          </div>
                        </div>
                        {Array.isArray(lead.tags) && lead.tags.length > 0 && (
                          <div className="kanban-card-tags">
                            {lead.tags.map((tag) => (
                              <span key={tag} className="kanban-card-tag">
                                {tag}
                              </span>
                            ))}
                          </div>
                        )}
                        {emp && (
                          <div className="kanban-card-assigned">
                            <span
                              className="kanban-card-avatar"
                              style={{ '--ahue': hueOf(emp.full_name) }}
                            >
                              {initialsOf(emp.full_name)}
                            </span>
                            <span className="kanban-card-assigned-name">{emp.full_name}</span>
                          </div>
                        )}
                        {lead.expected_closing && (
                          <div className={`kanban-card-due ${overdue ? 'overdue' : ''}`}>
                            <Calendar size={12} />
                            <span>
                              {formatDate(lead.expected_closing)} · {formatRelativeDays(lead.expected_closing)}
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
      ) : filteredLeads.length === 0 ? (
        <EmptyState
          title="No leads found"
          description="Create your first CRM lead to track opportunities."
          actionLabel="New lead"
          onAction={() => setEditing({ stage: 'new' })}
        />
      ) : (
        <section className="panel records-panel">
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Opportunity</th>
                  <th>Customer</th>
                  <th>Stage</th>
                  <th>Priority</th>
                  <th>Salesperson</th>
                  <th>Expected closing</th>
                  <th className="align-right">Revenue</th>
                  <th className="actions-heading">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredLeads.map((lead) => (
                  <tr key={lead.id}>
                    <td className="primary-cell">{lead.title}</td>
                    <td>{partnerById.get(lead.partner_id)?.name || lead.customer_name || '—'}</td>
                    <td>
                      <select
                        className="status-select status-sent"
                        value={lead.stage}
                        onChange={(e) => moveStage(lead.id, e.target.value)}
                      >
                        {LEAD_STAGES.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>{capitalize(lead.priority)}</td>
                    <td>{empById.get(lead.assigned_employee_id)?.full_name || 'Unassigned'}</td>
                    <td>{lead.expected_closing ? formatDate(lead.expected_closing) : '—'}</td>
                    <td className="align-right">{formatMoney(lead.expected_revenue, 'USD', 0)}</td>
                    <td className="actions-cell">
                      <button className="icon-button" type="button" onClick={() => setEditing(lead)}>
                        <Pencil size={14} />
                      </button>
                      <button
                        className="icon-button danger-icon"
                        type="button"
                        onClick={() => removeLead(lead)}
                      >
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

      {selectedLead && (
        <Modal title={selectedLead.title} onClose={() => setSelectedLead(null)}>
          <div className="form-stack">
            <div className="detail-meta-grid">
              <div>
                <span className="detail-label">Stage</span>
                <strong>{capitalize(selectedLead.stage)}</strong>
              </div>
              <div>
                <span className="detail-label">Expected revenue</span>
                <strong>{formatMoney(selectedLead.expected_revenue, 'USD', 0)}</strong>
              </div>
              <div>
                <span className="detail-label">Customer</span>
                <strong>
                  {partnerById.get(selectedLead.partner_id)?.name || selectedLead.customer_name || '—'}
                </strong>
              </div>
              <div>
                <span className="detail-label">Closing date</span>
                <strong>{selectedLead.expected_closing ? formatDate(selectedLead.expected_closing) : '—'}</strong>
              </div>
            </div>

            {employees.length > 0 && (
              <div>
                <div className="detail-label" style={{ marginBottom: 6 }}>
                  Quick reassign
                </div>
                <div className="avatar-picker">
                  {employees.map((emp) => (
                    <button
                      key={emp.id}
                      type="button"
                      className={`avatar-pick-btn ${selectedLead.assigned_employee_id === emp.id ? 'current' : ''}`}
                      style={{ '--ahue': hueOf(emp.full_name) }}
                      title={emp.full_name}
                      onClick={() => reassignLead(selectedLead, emp.id)}
                    >
                      {initialsOf(emp.full_name)}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {selectedLead.description && (
              <div
                className="detail-rich"
                dangerouslySetInnerHTML={{ __html: sanitizeHtml(selectedLead.description) }}
              />
            )}

            <div className="dialog-actions">
              <button
                type="button"
                className="button button-secondary"
                onClick={() => removeLead(selectedLead)}
              >
                Delete
              </button>
              <button
                type="button"
                className="button button-secondary"
                onClick={() => {
                  const target = selectedLead
                  setSelectedLead(null)
                  setEditing(target)
                }}
              >
                Edit
              </button>
              <button
                type="button"
                className="button button-primary"
                onClick={() => convertToOrder(selectedLead)}
              >
                <ShoppingBag size={14} /> Convert to Sales Order
              </button>
            </div>
          </div>
        </Modal>
      )}

      {editing && (
        <RecordDialog
          title={editing.id ? 'Edit lead' : 'New lead'}
          fields={leadFields}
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
