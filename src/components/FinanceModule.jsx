import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowDownLeft, ArrowUpRight, CircleDollarSign, Plus } from 'lucide-react'
import { supabase } from '../lib/supabase.js'
import { exportRowsToCsv, fetchTableRows } from '../lib/erpApi.js'
import { capitalize, dateKey, displayError, formatDate, formatMoney } from '../lib/format.js'
import { CenteredLoader, EmptyState, InlineMessage, LsfToolbar, Modal, useSortedRows } from './UiKit.jsx'

export function FinanceModule({ organization }) {
  const [todayKey] = useState(() => dateKey(new Date()))
  const [payments, setPayments] = useState([])
  const [partners, setPartners] = useState([])
  const [invoices, setInvoices] = useState([])
  const [bills, setBills] = useState([])
  const [directionFilter, setDirectionFilter] = useState('all')
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [creating, setCreating] = useState(false)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [payRows, partnerRows, invRows, billRows] = await Promise.all([
        fetchTableRows('payments', organization.id, 'payment_date', false),
        fetchTableRows('partners', organization.id, 'name', true),
        fetchTableRows('sales_invoices', organization.id, 'issue_date', false),
        fetchTableRows('vendor_bills', organization.id, 'issue_date', false),
      ])
      setPayments(payRows)
      setPartners(partnerRows)
      setInvoices(invRows)
      setBills(billRows)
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

  const summary = useMemo(() => {
    const incoming = payments
      .filter((p) => p.direction === 'incoming')
      .reduce((s, p) => s + Number(p.amount || 0), 0)
    const outgoing = payments
      .filter((p) => p.direction === 'outgoing')
      .reduce((s, p) => s + Number(p.amount || 0), 0)
    const receivables = invoices
      .filter((i) => i.status === 'draft' || i.status === 'sent')
      .reduce((s, i) => s + Number(i.total || 0), 0)
    const payables = bills
      .filter((b) => b.status === 'draft' || b.status === 'approved')
      .reduce((s, b) => s + Number(b.total || 0), 0)
    return { incoming, outgoing, receivables, payables }
  }, [payments, invoices, bills])

  const filtered = useMemo(() => {
    const q = search.trim().toLocaleLowerCase()
    return payments.filter((p) => {
      if (directionFilter !== 'all' && p.direction !== directionFilter) return false
      if (!q) return true
      return (
        p.document_number.toLocaleLowerCase().includes(q) ||
        (partnerMap.get(p.partner_id) || '').toLocaleLowerCase().includes(q) ||
        (p.reference || '').toLocaleLowerCase().includes(q)
      )
    })
  }, [payments, directionFilter, search, partnerMap])

  const { sortedRows, sortKey, sortAsc, toggleSort } = useSortedRows(filtered)

  const recordPayment = async (payload) => {
    setSaving(true)
    setError('')
    try {
      const { error: rpcError } = await supabase.rpc('record_payment', {
        p_organization_id: organization.id,
        p_direction: payload.direction,
        p_partner_id: payload.partnerId,
        p_amount: Number(payload.amount),
        p_payment_date: payload.paymentDate,
        p_payment_method: payload.paymentMethod,
        p_currency_code: payload.currencyCode,
        p_invoice_id: payload.invoiceId || null,
        p_bill_id: payload.billId || null,
        p_reference: payload.reference || null,
        p_notes: payload.notes || null,
      })
      if (rpcError) throw rpcError
      setCreating(false)
      await load()
    } catch (err) {
      setError(displayError(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="lsf-form">
      <div className="lsf-form-header">
        <div>
          <h1>Finance &amp; Payments</h1>
          <p className="lsf-subtitle">Customer receipts, vendor payments, and receivables/payables balance</p>
        </div>
        <button type="button" className="button button-primary button-small" onClick={() => setCreating(true)}>
          <Plus size={15} />
          Record payment
        </button>
      </div>

      {error && <InlineMessage tone="error" message={error} onClose={() => setError('')} />}

      <div className="dkpi">
        <div className="dkpi-card" style={{ '--dkpi-accent': '#198754' }}>
          <div className="dkpi-head">
            <span className="dkpi-icon">
              <ArrowDownLeft size={15} />
            </span>
            <span className="dkpi-group">Cash In</span>
          </div>
          <div className="dkpi-caption">Total customer receipts</div>
          <div className="dkpi-value">{formatMoney(summary.incoming, 'USD', 2)}</div>
        </div>
        <div className="dkpi-card" style={{ '--dkpi-accent': '#dc3545' }}>
          <div className="dkpi-head">
            <span className="dkpi-icon">
              <ArrowUpRight size={15} />
            </span>
            <span className="dkpi-group">Cash Out</span>
          </div>
          <div className="dkpi-caption">Total vendor payments</div>
          <div className="dkpi-value">{formatMoney(summary.outgoing, 'USD', 2)}</div>
        </div>
        <div className="dkpi-card" style={{ '--dkpi-accent': '#2563eb' }}>
          <div className="dkpi-head">
            <span className="dkpi-icon">
              <CircleDollarSign size={15} />
            </span>
            <span className="dkpi-group">Receivables</span>
          </div>
          <div className="dkpi-caption">Unpaid sales invoices</div>
          <div className="dkpi-value">{formatMoney(summary.receivables, 'USD', 2)}</div>
        </div>
        <div className="dkpi-card" style={{ '--dkpi-accent': '#d97706' }}>
          <div className="dkpi-head">
            <span className="dkpi-icon">
              <CircleDollarSign size={15} />
            </span>
            <span className="dkpi-group">Payables</span>
          </div>
          <div className="dkpi-caption">Unpaid vendor bills</div>
          <div className="dkpi-value">{formatMoney(summary.payables, 'USD', 2)}</div>
        </div>
      </div>

      <section className="panel records-panel">
        <LsfToolbar
          countLabel={`${sortedRows.length} payments`}
          search={search}
          onSearch={setSearch}
          placeholder="Search payment, partner, or reference…"
          onRefresh={load}
          onExport={() =>
            exportRowsToCsv(
              'payments.csv',
              [
                { key: 'document_number', label: 'Document' },
                { key: 'direction', label: 'Direction' },
                { label: 'Partner', get: (r) => partnerMap.get(r.partner_id) || '' },
                { key: 'payment_date', label: 'Date' },
                { key: 'payment_method', label: 'Method' },
                { key: 'amount', label: 'Amount' },
              ],
              sortedRows,
            )
          }
          leftExtra={
            <div className="lsf-seg">
              {['all', 'incoming', 'outgoing'].map((d) => (
                <button
                  key={d}
                  type="button"
                  className={`lsf-seg-btn ${directionFilter === d ? 'active' : ''}`}
                  onClick={() => setDirectionFilter(d)}
                >
                  {capitalize(d)}
                </button>
              ))}
            </div>
          }
        />

        {loading ? (
          <CenteredLoader label="Loading payments" compact />
        ) : sortedRows.length === 0 ? (
          <EmptyState
            title="No payments recorded yet"
            description="Record customer receipts or vendor payments and automatically settle invoices or bills."
            actionLabel="Record payment"
            onAction={() => setCreating(true)}
          />
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th className="th-sort" onClick={() => toggleSort('document_number')}>
                    Document {sortKey === 'document_number' ? (sortAsc ? '▲' : '▼') : ''}
                  </th>
                  <th className="th-sort" onClick={() => toggleSort('direction')}>
                    Direction {sortKey === 'direction' ? (sortAsc ? '▲' : '▼') : ''}
                  </th>
                  <th>Partner</th>
                  <th className="th-sort" onClick={() => toggleSort('payment_date')}>
                    Date {sortKey === 'payment_date' ? (sortAsc ? '▲' : '▼') : ''}
                  </th>
                  <th>Method</th>
                  <th>Reference</th>
                  <th className="align-right th-sort" onClick={() => toggleSort('amount')}>
                    Amount {sortKey === 'amount' ? (sortAsc ? '▲' : '▼') : ''}
                  </th>
                </tr>
              </thead>
              <tbody>
                {sortedRows.map((p) => (
                  <tr key={p.id}>
                    <td className="primary-cell">{p.document_number}</td>
                    <td>
                      <span className={`status-pill status-${p.direction === 'incoming' ? 'paid' : 'cancelled'}`}>
                        {p.direction === 'incoming' ? 'Incoming' : 'Outgoing'}
                      </span>
                    </td>
                    <td>{partnerMap.get(p.partner_id) || 'Unknown'}</td>
                    <td>{formatDate(p.payment_date)}</td>
                    <td>{capitalize(p.payment_method)}</td>
                    <td>{p.reference || '—'}</td>
                    <td className="align-right">{formatMoney(p.amount, p.currency_code)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {creating && (
        <PaymentDialog
          todayKey={todayKey}
          partners={partners.filter((p) => p.is_active !== false)}
          invoices={invoices.filter((i) => i.status === 'draft' || i.status === 'sent')}
          bills={bills.filter((b) => b.status === 'draft' || b.status === 'approved')}
          busy={saving}
          error={error}
          onClose={() => setCreating(false)}
          onSave={recordPayment}
        />
      )}
    </div>
  )
}

function PaymentDialog({ todayKey, partners, invoices, bills, busy, error, onClose, onSave }) {
  const [direction, setDirection] = useState('incoming')
  const [partnerId, setPartnerId] = useState(partners[0]?.id || '')
  const [invoiceId, setInvoiceId] = useState('')
  const [billId, setBillId] = useState('')
  const [amount, setAmount] = useState('')
  const [paymentDate, setPaymentDate] = useState(todayKey)
  const [paymentMethod, setPaymentMethod] = useState('bank_transfer')
  const [currencyCode, setCurrencyCode] = useState('USD')
  const [reference, setReference] = useState('')
  const [notes, setNotes] = useState('')

  const handleDocPick = (docId) => {
    if (direction === 'incoming') {
      setInvoiceId(docId)
      const inv = invoices.find((i) => i.id === docId)
      if (inv) {
        setPartnerId(inv.partner_id)
        setAmount(String(inv.total))
        setCurrencyCode(inv.currency_code)
      }
    } else {
      setBillId(docId)
      const bill = bills.find((b) => b.id === docId)
      if (bill) {
        setPartnerId(bill.partner_id)
        setAmount(String(bill.total))
        setCurrencyCode(bill.currency_code)
      }
    }
  }

  return (
    <Modal title="Record payment" onClose={onClose}>
      <form
        className="form-stack"
        onSubmit={(e) => {
          e.preventDefault()
          onSave({
            direction,
            partnerId,
            invoiceId: direction === 'incoming' ? invoiceId : '',
            billId: direction === 'outgoing' ? billId : '',
            amount,
            paymentDate,
            paymentMethod,
            currencyCode,
            reference,
            notes,
          })
        }}
      >
        {error && <InlineMessage tone="error" message={error} />}
        <div className="form-grid">
          <label className="field">
            <span>Direction</span>
            <select
              value={direction}
              onChange={(e) => {
                setDirection(e.target.value)
                setInvoiceId('')
                setBillId('')
              }}
            >
              <option value="incoming">Incoming (Customer Receipt)</option>
              <option value="outgoing">Outgoing (Vendor Payment)</option>
            </select>
          </label>
          <label className="field">
            <span>{direction === 'incoming' ? 'Settle Sales Invoice' : 'Settle Vendor Bill'}</span>
            <select
              value={direction === 'incoming' ? invoiceId : billId}
              onChange={(e) => handleDocPick(e.target.value)}
            >
              <option value="">— Unlinked payment —</option>
              {(direction === 'incoming' ? invoices : bills).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.document_number} ({formatMoney(d.total, d.currency_code)})
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Partner *</span>
            <select required value={partnerId} onChange={(e) => setPartnerId(e.target.value)}>
              <option value="">Select partner</option>
              {partners.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Amount *</span>
            <input
              required
              type="number"
              min="0.01"
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </label>
          <label className="field">
            <span>Date</span>
            <input required type="date" value={paymentDate} onChange={(e) => setPaymentDate(e.target.value)} />
          </label>
          <label className="field">
            <span>Method</span>
            <select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}>
              <option value="bank_transfer">Bank transfer</option>
              <option value="card">Card</option>
              <option value="cash">Cash</option>
              <option value="check">Check</option>
            </select>
          </label>
          <label className="field">
            <span>Currency</span>
            <input maxLength="3" value={currencyCode} onChange={(e) => setCurrencyCode(e.target.value.toUpperCase())} />
          </label>
          <label className="field">
            <span>Reference</span>
            <input placeholder="TXN-12345" value={reference} onChange={(e) => setReference(e.target.value)} />
          </label>
          <label className="field field-span">
            <span>Notes</span>
            <textarea rows="2" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </label>
        </div>
        <div className="dialog-actions">
          <button type="button" className="button button-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="button button-primary" disabled={busy || !partnerId}>
            Save payment
          </button>
        </div>
      </form>
    </Modal>
  )
}
