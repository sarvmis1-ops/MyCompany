import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowRightLeft, Eye, PackageCheck, Plus, X } from 'lucide-react'
import { supabase } from '../lib/supabase.js'
import { fetchTableRows } from '../lib/erpApi.js'
import { capitalize, dateKey, displayError, formatDate, formatMoney } from '../lib/format.js'
import { CenteredLoader, EmptyState, InlineMessage, LsfToolbar, Modal } from './UiKit.jsx'

const DOC_CONFIGS = {
  sales_orders: {
    title: 'Sales orders',
    singular: 'sales order',
    subtitle: 'Customer orders, fulfillment status, and invoicing',
    table: 'sales_orders',
    linesTable: 'sales_order_lines',
    lineFk: 'order_id',
    rpc: 'create_sales_order',
    dateField: 'order_date',
    dueField: 'delivery_date',
    dateLabel: 'Order date',
    dueLabel: 'Delivery date',
    partnerLabel: 'Customer',
    partnerFilter: ['customer', 'both'],
    statuses: ['draft', 'confirmed', 'shipped', 'invoiced', 'cancelled'],
    hasWarehouse: true,
  },
  sales_invoices: {
    title: 'Sales invoices',
    singular: 'sales invoice',
    subtitle: 'Customer billing documents with transactional PostgreSQL totals',
    table: 'sales_invoices',
    linesTable: 'sales_invoice_lines',
    lineFk: 'invoice_id',
    rpc: 'create_sales_invoice',
    dateField: 'issue_date',
    dueField: 'due_date',
    dateLabel: 'Issue date',
    dueLabel: 'Due date',
    partnerLabel: 'Customer',
    partnerFilter: ['customer', 'both'],
    statuses: ['draft', 'sent', 'paid', 'cancelled'],
    hasWarehouse: false,
  },
  purchase_orders: {
    title: 'Purchase orders',
    singular: 'purchase order',
    subtitle: 'Supplier procurement orders and warehouse receiving',
    table: 'purchase_orders',
    linesTable: 'purchase_order_lines',
    lineFk: 'order_id',
    rpc: 'create_purchase_order',
    dateField: 'order_date',
    dueField: 'expected_date',
    dateLabel: 'Order date',
    dueLabel: 'Expected date',
    partnerLabel: 'Supplier',
    partnerFilter: ['supplier', 'both'],
    statuses: ['draft', 'ordered', 'received', 'billed', 'cancelled'],
    hasWarehouse: true,
  },
  vendor_bills: {
    title: 'Vendor bills',
    singular: 'vendor bill',
    subtitle: 'Supplier invoices and accounts payable',
    table: 'vendor_bills',
    linesTable: 'vendor_bill_lines',
    lineFk: 'bill_id',
    rpc: 'create_vendor_bill',
    dateField: 'issue_date',
    dueField: 'due_date',
    dateLabel: 'Issue date',
    dueLabel: 'Due date',
    partnerLabel: 'Supplier',
    partnerFilter: ['supplier', 'both'],
    statuses: ['draft', 'approved', 'paid', 'cancelled'],
    hasWarehouse: false,
  },
}

export function DocumentModule({ docType, organization, extendedReady, onOpenTab }) {
  const cfg = DOC_CONFIGS[docType]
  const [docs, setDocs] = useState([])
  const [partners, setPartners] = useState([])
  const [items, setItems] = useState([])
  const [warehouses, setWarehouses] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [creating, setCreating] = useState(false)
  const [saving, setSaving] = useState(false)
  const [search, setSearch] = useState('')
  const [viewing, setViewing] = useState(null)
  const [viewLines, setViewLines] = useState([])

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const promises = [
        fetchTableRows(cfg.table, organization.id, cfg.dateField, false),
        fetchTableRows('partners', organization.id, 'name', true),
        fetchTableRows('items', organization.id, 'name', true),
      ]
      if (cfg.hasWarehouse && extendedReady) {
        promises.push(fetchTableRows('warehouses', organization.id, 'name', true))
      }
      const [docRows, partnerRows, itemRows, whRows] = await Promise.all(promises)
      setDocs(docRows)
      setPartners(partnerRows)
      setItems(itemRows.filter((i) => i.is_active !== false))
      setWarehouses((whRows || []).filter((w) => w.is_active !== false))
    } catch (err) {
      setError(displayError(err))
    } finally {
      setLoading(false)
    }
  }, [cfg.table, cfg.dateField, cfg.hasWarehouse, organization.id, extendedReady])

  useEffect(() => {
    const timer = setTimeout(() => {
      void load()
    }, 0)
    return () => clearTimeout(timer)
  }, [load])

  const partnerById = useMemo(() => new Map(partners.map((p) => [p.id, p])), [partners])
  const eligiblePartners = useMemo(
    () => partners.filter((p) => p.is_active !== false && cfg.partnerFilter.includes(p.kind)),
    [partners, cfg.partnerFilter],
  )

  const filteredDocs = useMemo(() => {
    const q = search.trim().toLocaleLowerCase()
    if (!q) return docs
    return docs.filter((doc) => {
      const pName = partnerById.get(doc.partner_id)?.name || ''
      return (
        doc.document_number.toLocaleLowerCase().includes(q) ||
        doc.status.toLocaleLowerCase().includes(q) ||
        pName.toLocaleLowerCase().includes(q)
      )
    })
  }, [docs, search, partnerById])

  const createDocument = async (payload) => {
    setSaving(true)
    setError('')
    try {
      const linesJson = payload.lines.map((line) => ({
        item_id: line.itemId || null,
        description: line.description.trim(),
        quantity: Number(line.quantity),
        unit_price: Number(line.unitPrice),
        tax_rate: Number(line.taxRate || 0),
      }))

      let params
      if (docType === 'sales_invoices') {
        params = {
          p_organization_id: organization.id,
          p_partner_id: payload.partnerId,
          p_issue_date: payload.docDate,
          p_due_date: payload.dueDate || null,
          p_currency_code: payload.currencyCode.toUpperCase(),
          p_notes: payload.notes,
          p_lines: linesJson,
        }
      } else if (docType === 'vendor_bills') {
        params = {
          p_organization_id: organization.id,
          p_partner_id: payload.partnerId,
          p_issue_date: payload.docDate,
          p_due_date: payload.dueDate || null,
          p_currency_code: payload.currencyCode.toUpperCase(),
          p_notes: payload.notes,
          p_lines: linesJson,
        }
      } else if (docType === 'sales_orders') {
        params = {
          p_organization_id: organization.id,
          p_partner_id: payload.partnerId,
          p_warehouse_id: payload.warehouseId || null,
          p_order_date: payload.docDate,
          p_delivery_date: payload.dueDate || null,
          p_currency_code: payload.currencyCode.toUpperCase(),
          p_notes: payload.notes,
          p_lines: linesJson,
        }
      } else {
        params = {
          p_organization_id: organization.id,
          p_partner_id: payload.partnerId,
          p_warehouse_id: payload.warehouseId || null,
          p_order_date: payload.docDate,
          p_expected_date: payload.dueDate || null,
          p_currency_code: payload.currencyCode.toUpperCase(),
          p_notes: payload.notes,
          p_lines: linesJson,
        }
      }

      const { error: rpcError } = await supabase.rpc(cfg.rpc, params)
      if (rpcError) throw rpcError
      setCreating(false)
      await load()
    } catch (err) {
      setError(displayError(err))
    } finally {
      setSaving(false)
    }
  }

  const updateStatus = async (docId, status) => {
    setError('')
    try {
      const { error: updateErr } = await supabase
        .from(cfg.table)
        .update({ status })
        .eq('id', docId)
        .eq('organization_id', organization.id)
      if (updateErr) throw updateErr
      await load()
    } catch (err) {
      setError(displayError(err))
    }
  }

  const openDocumentDetail = async (doc) => {
    setViewing(doc)
    setViewLines([])
    try {
      const { data, error: linesErr } = await supabase
        .from(cfg.linesTable)
        .select('*')
        .eq('organization_id', organization.id)
        .eq(cfg.lineFk, doc.id)
        .order('line_number')
      if (linesErr) throw linesErr
      setViewLines(data || [])
    } catch (err) {
      setError(displayError(err))
    }
  }

  const convertSoToInvoice = async (order) => {
    setError('')
    try {
      const { error: rpcErr } = await supabase.rpc('convert_sales_order_to_invoice', {
        p_order_id: order.id,
      })
      if (rpcErr) throw rpcErr
      setViewing(null)
      setNotice(`Sales invoice created from ${order.document_number}.`)
      await load()
    } catch (err) {
      setError(displayError(err))
    }
  }

  const receivePoIntoStock = async (po) => {
    const whId = po.warehouse_id || warehouses[0]?.id
    if (!whId) {
      setError('Create a warehouse before receiving purchase orders into stock.')
      return
    }
    setError('')
    try {
      const { data: lines, error: linesErr } = await supabase
        .from('purchase_order_lines')
        .select('*')
        .eq('organization_id', organization.id)
        .eq('order_id', po.id)
      if (linesErr) throw linesErr

      const itemLines = (lines || []).filter((l) => l.item_id)
      if (itemLines.length === 0) {
        setError('This purchase order has no catalog item lines to receive into stock.')
        return
      }

      for (const line of itemLines) {
        const { error: moveErr } = await supabase.rpc('record_stock_movement', {
          p_organization_id: organization.id,
          p_warehouse_id: whId,
          p_item_id: line.item_id,
          p_movement_type: 'in',
          p_quantity: Number(line.quantity),
          p_unit_cost: Number(line.unit_price),
          p_movement_date: dateKey(new Date()),
          p_reference_type: 'PO Receipt',
          p_reference_number: po.document_number,
          p_notes: `Received from ${po.document_number}`,
        })
        if (moveErr) throw moveErr
      }

      await updateStatus(po.id, 'received')
      setViewing(null)
      setNotice(`Stock received for ${po.document_number} and inventory balances updated.`)
    } catch (err) {
      setError(displayError(err))
    }
  }

  return (
    <div className="lsf-form">
      <div className="lsf-form-header">
        <div>
          <h1>{cfg.title}</h1>
          <p className="lsf-subtitle">{cfg.subtitle}</p>
        </div>
        <button className="button button-primary button-small" type="button" onClick={() => setCreating(true)}>
          <Plus size={15} />
          New {cfg.singular}
        </button>
      </div>

      {error && <InlineMessage tone="error" message={error} onClose={() => setError('')} />}
      {notice && <InlineMessage tone="success" message={notice} onClose={() => setNotice('')} />}

      <section className="panel records-panel">
        <LsfToolbar
          countLabel={loading ? 'Loading…' : `${filteredDocs.length} ${filteredDocs.length === 1 ? 'document' : 'documents'}`}
          search={search}
          onSearch={setSearch}
          placeholder="Search document, partner, or status…"
        />

        {loading ? (
          <CenteredLoader label={`Loading ${cfg.title.toLocaleLowerCase()}`} compact />
        ) : filteredDocs.length === 0 ? (
          <EmptyState
            title={`No ${cfg.title.toLocaleLowerCase()} yet`}
            description={`Create your first ${cfg.singular}. Numbers and totals are calculated in PostgreSQL.`}
            actionLabel={`New ${cfg.singular}`}
            onAction={() => setCreating(true)}
          />
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Document</th>
                  <th>{cfg.partnerLabel}</th>
                  <th>{cfg.dateLabel}</th>
                  <th>{cfg.dueLabel}</th>
                  <th>Status</th>
                  <th className="align-right">Total</th>
                  <th className="actions-heading">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredDocs.map((doc) => (
                  <tr key={doc.id}>
                    <td className="primary-cell">{doc.document_number}</td>
                    <td>{partnerById.get(doc.partner_id)?.name || `Unknown ${cfg.partnerLabel.toLocaleLowerCase()}`}</td>
                    <td>{formatDate(doc[cfg.dateField])}</td>
                    <td>{doc[cfg.dueField] ? formatDate(doc[cfg.dueField]) : '—'}</td>
                    <td>
                      <select
                        className={`status-select status-${doc.status}`}
                        aria-label={`Status for ${doc.document_number}`}
                        value={doc.status}
                        onChange={(e) => updateStatus(doc.id, e.target.value)}
                      >
                        {cfg.statuses.map((s) => (
                          <option value={s} key={s}>
                            {capitalize(s)}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="align-right">{formatMoney(doc.total, doc.currency_code)}</td>
                    <td className="actions-cell">
                      <button
                        type="button"
                        className="icon-button"
                        title="View lines & actions"
                        onClick={() => openDocumentDetail(doc)}
                      >
                        <Eye size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {creating && (
        <DocumentDialog
          cfg={cfg}
          partners={eligiblePartners}
          items={items}
          warehouses={warehouses}
          busy={saving}
          error={error}
          onClose={() => setCreating(false)}
          onSave={createDocument}
        />
      )}

      {viewing && (
        <Modal title={`${viewing.document_number} — ${capitalize(cfg.singular)}`} onClose={() => setViewing(null)} wide>
          <div className="form-stack">
            <div className="detail-meta-grid">
              <div>
                <span className="detail-label">{cfg.partnerLabel}</span>
                <strong>{partnerById.get(viewing.partner_id)?.name || 'Unknown'}</strong>
              </div>
              <div>
                <span className="detail-label">Status</span>
                <strong>{capitalize(viewing.status)}</strong>
              </div>
              <div>
                <span className="detail-label">{cfg.dateLabel}</span>
                <strong>{formatDate(viewing[cfg.dateField])}</strong>
              </div>
              <div>
                <span className="detail-label">Total</span>
                <strong>{formatMoney(viewing.total, viewing.currency_code)}</strong>
              </div>
            </div>

            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Description</th>
                    <th className="align-right">Qty</th>
                    <th className="align-right">Unit price</th>
                    <th className="align-right">Tax %</th>
                    <th className="align-right">Subtotal</th>
                  </tr>
                </thead>
                <tbody>
                  {viewLines.map((l) => (
                    <tr key={l.id}>
                      <td>{l.line_number}</td>
                      <td className="primary-cell">{l.description}</td>
                      <td className="align-right">{Number(l.quantity).toLocaleString()}</td>
                      <td className="align-right">{formatMoney(l.unit_price, viewing.currency_code)}</td>
                      <td className="align-right">{Number(l.tax_rate)}%</td>
                      <td className="align-right">{formatMoney(l.line_subtotal, viewing.currency_code)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {viewing.notes && <p className="muted" style={{ margin: 0 }}>{viewing.notes}</p>}

            <div className="dialog-actions">
              {docType === 'sales_orders' && viewing.status !== 'invoiced' && viewing.status !== 'cancelled' && (
                <button
                  type="button"
                  className="button button-primary"
                  onClick={() => convertSoToInvoice(viewing)}
                >
                  <ArrowRightLeft size={14} /> Create Sales Invoice
                </button>
              )}
              {docType === 'purchase_orders' && viewing.status !== 'received' && viewing.status !== 'billed' && viewing.status !== 'cancelled' && (
                <button
                  type="button"
                  className="button button-primary"
                  onClick={() => receivePoIntoStock(viewing)}
                >
                  <PackageCheck size={14} /> Receive into Inventory
                </button>
              )}
              {docType === 'sales_orders' && viewing.status === 'invoiced' && (
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => {
                    setViewing(null)
                    onOpenTab('sales_invoices')
                  }}
                >
                  Open Sales Invoices
                </button>
              )}
              <button type="button" className="button button-secondary" onClick={() => setViewing(null)}>
                Close
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}

function DocumentDialog({ cfg, partners, items, warehouses, busy, error, onClose, onSave }) {
  const [partnerId, setPartnerId] = useState(partners[0]?.id || '')
  const [warehouseId, setWarehouseId] = useState(warehouses.find((w) => w.is_default)?.id || warehouses[0]?.id || '')
  const [docDate, setDocDate] = useState(() => dateKey(new Date()))
  const [dueDate, setDueDate] = useState('')
  const [currencyCode, setCurrencyCode] = useState('USD')
  const [notes, setNotes] = useState('')
  const [lines, setLines] = useState([
    { itemId: '', description: '', quantity: '1', unitPrice: '0', taxRate: '0' },
  ])
  const [validationError, setValidationError] = useState('')

  const updateLine = (index, key, value) =>
    setLines((current) =>
      current.map((line, lineIndex) => {
        if (lineIndex !== index) return line
        if (key === 'itemId') {
          const item = items.find((entry) => entry.id === value)
          return {
            ...line,
            itemId: value,
            description: item ? item.name : line.description,
            unitPrice: item ? String(item.unit_price) : line.unitPrice,
          }
        }
        return { ...line, [key]: value }
      }),
    )

  const estimatedTotal = lines.reduce((total, line) => {
    const base = Number(line.quantity || 0) * Number(line.unitPrice || 0)
    return total + base + (base * Number(line.taxRate || 0)) / 100
  }, 0)

  const submit = (event) => {
    event.preventDefault()
    setValidationError('')
    if (!partnerId) {
      setValidationError(`Add an active ${cfg.partnerLabel.toLocaleLowerCase()} partner first.`)
      return
    }
    if (
      lines.some(
        (l) =>
          !l.description.trim() ||
          Number(l.quantity) <= 0 ||
          Number(l.unitPrice) < 0 ||
          Number(l.taxRate) < 0 ||
          Number(l.taxRate) > 100,
      )
    ) {
      setValidationError('Every line needs a description, positive quantity, valid price, and tax 0–100.')
      return
    }
    onSave({ partnerId, warehouseId, docDate, dueDate, currencyCode, notes, lines })
  }

  return (
    <Modal title={`Create ${cfg.singular}`} onClose={onClose} wide>
      <form className="form-stack" onSubmit={submit}>
        {validationError && <InlineMessage tone="error" message={validationError} />}
        {error && <InlineMessage tone="error" message={error} />}
        {partners.length === 0 && (
          <InlineMessage
            tone="error"
            message={`There are no active ${cfg.partnerLabel.toLocaleLowerCase()} partners. Add one in Master Data → Partners.`}
          />
        )}
        <div className="form-grid">
          <label className="field">
            <span>
              {cfg.partnerLabel} <b className="required-mark">*</b>
            </span>
            <select required value={partnerId} onChange={(e) => setPartnerId(e.target.value)}>
              <option value="">Select {cfg.partnerLabel.toLocaleLowerCase()}</option>
              {partners.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Currency</span>
            <input
              required
              maxLength="3"
              pattern="[A-Za-z]{3}"
              value={currencyCode}
              onChange={(e) => setCurrencyCode(e.target.value.toUpperCase())}
            />
          </label>
          {cfg.hasWarehouse && (
            <label className="field">
              <span>Warehouse</span>
              <select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
                <option value="">— Optional —</option>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.code} · {w.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="field">
            <span>{cfg.dateLabel}</span>
            <input required type="date" value={docDate} onChange={(e) => setDocDate(e.target.value)} />
          </label>
          <label className="field">
            <span>{cfg.dueLabel}</span>
            <input type="date" min={docDate} value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </label>
        </div>

        <div className="invoice-lines-heading">
          <div>
            <h3>Document lines</h3>
            <p>Subtotal, tax, and document number are calculated by PostgreSQL.</p>
          </div>
          <button
            className="button button-secondary button-small"
            type="button"
            onClick={() =>
              setLines((cur) => [...cur, { itemId: '', description: '', quantity: '1', unitPrice: '0', taxRate: '0' }])
            }
          >
            <Plus size={15} />
            Add line
          </button>
        </div>

        <div className="invoice-lines">
          {lines.map((line, idx) => (
            <div className="invoice-line" key={idx}>
              <label className="field">
                <span>Item</span>
                <select value={line.itemId} onChange={(e) => updateLine(idx, 'itemId', e.target.value)}>
                  <option value="">Custom line</option>
                  {items.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.sku} · {item.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Description</span>
                <input
                  required
                  value={line.description}
                  onChange={(e) => updateLine(idx, 'description', e.target.value)}
                />
              </label>
              <label className="field">
                <span>Qty</span>
                <input
                  required
                  type="number"
                  min="0.001"
                  step="0.001"
                  value={line.quantity}
                  onChange={(e) => updateLine(idx, 'quantity', e.target.value)}
                />
              </label>
              <label className="field">
                <span>Price</span>
                <input
                  required
                  type="number"
                  min="0"
                  step="0.01"
                  value={line.unitPrice}
                  onChange={(e) => updateLine(idx, 'unitPrice', e.target.value)}
                />
              </label>
              <label className="field">
                <span>Tax %</span>
                <input
                  required
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  value={line.taxRate}
                  onChange={(e) => updateLine(idx, 'taxRate', e.target.value)}
                />
              </label>
              <button
                className="icon-button danger-icon remove-line"
                type="button"
                aria-label="Remove line"
                disabled={lines.length === 1}
                onClick={() => setLines((cur) => cur.filter((_, i) => i !== idx))}
              >
                <X size={15} />
              </button>
            </div>
          ))}
        </div>

        <label className="field">
          <span>Notes</span>
          <textarea rows="2" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>

        <div className="invoice-total">
          <span>Estimated total</span>
          <strong>{formatMoney(estimatedTotal, currencyCode)}</strong>
        </div>

        <div className="dialog-actions">
          <button className="button button-secondary" type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="button button-primary" type="submit" disabled={busy || partners.length === 0}>
            Create {cfg.singular}
          </button>
        </div>
      </form>
    </Modal>
  )
}
