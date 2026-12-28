import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowDownLeft, ArrowUpRight, Boxes, Plus } from 'lucide-react'
import { supabase } from '../lib/supabase.js'
import { fetchTableRows } from '../lib/erpApi.js'
import { capitalize, dateKey, displayError, formatDate, formatMoney } from '../lib/format.js'
import { CenteredLoader, EmptyState, InlineMessage, LsfToolbar, Modal } from './UiKit.jsx'

export function InventoryModule({ mode, organization }) {
  const [balances, setBalances] = useState([])
  const [movements, setMovements] = useState([])
  const [warehouses, setWarehouses] = useState([])
  const [items, setItems] = useState([])
  const [warehouseFilter, setWarehouseFilter] = useState('all')
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [creating, setCreating] = useState(false)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [whRows, itemRows, balRes, moveRows] = await Promise.all([
        fetchTableRows('warehouses', organization.id, 'name', true),
        fetchTableRows('items', organization.id, 'name', true),
        supabase.from('stock_balances').select('*').eq('organization_id', organization.id),
        fetchTableRows('stock_movements', organization.id, 'movement_date', false),
      ])
      if (balRes.error) throw balRes.error
      setWarehouses(whRows.filter((w) => w.is_active !== false))
      setItems(itemRows.filter((i) => i.is_active !== false))
      setBalances(balRes.data || [])
      setMovements(moveRows)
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

  const whMap = useMemo(() => new Map(warehouses.map((w) => [w.id, w])), [warehouses])
  const itemMap = useMemo(() => new Map(items.map((i) => [i.id, i])), [items])

  const filteredBalances = useMemo(() => {
    const q = search.trim().toLocaleLowerCase()
    return balances.filter((b) => {
      if (warehouseFilter !== 'all' && b.warehouse_id !== warehouseFilter) return false
      if (!q) return true
      const item = itemMap.get(b.item_id)
      const wh = whMap.get(b.warehouse_id)
      return (
        (item?.name || '').toLocaleLowerCase().includes(q) ||
        (item?.sku || '').toLocaleLowerCase().includes(q) ||
        (wh?.name || '').toLocaleLowerCase().includes(q)
      )
    })
  }, [balances, warehouseFilter, search, itemMap, whMap])

  const filteredMovements = useMemo(() => {
    const q = search.trim().toLocaleLowerCase()
    return movements.filter((m) => {
      if (warehouseFilter !== 'all' && m.warehouse_id !== warehouseFilter) return false
      if (!q) return true
      const item = itemMap.get(m.item_id)
      return (
        (item?.name || '').toLocaleLowerCase().includes(q) ||
        (m.reference_number || '').toLocaleLowerCase().includes(q) ||
        (m.movement_type || '').toLocaleLowerCase().includes(q)
      )
    })
  }, [movements, warehouseFilter, search, itemMap])

  const recordMovement = async (payload) => {
    setSaving(true)
    setError('')
    try {
      const { error: rpcError } = await supabase.rpc('record_stock_movement', {
        p_organization_id: organization.id,
        p_warehouse_id: payload.warehouseId,
        p_item_id: payload.itemId,
        p_movement_type: payload.movementType,
        p_quantity: Number(payload.quantity),
        p_unit_cost: Number(payload.unitCost || 0),
        p_movement_date: payload.movementDate,
        p_reference_type: payload.referenceType || 'Manual',
        p_reference_number: payload.referenceNumber || null,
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

  const isBalances = mode === 'stock_balances'

  return (
    <div className="lsf-form">
      <div className="lsf-form-header">
        <div>
          <h1>{isBalances ? 'Stock balances' : 'Stock movements'}</h1>
          <p className="lsf-subtitle">
            {isBalances
              ? 'On-hand quantities and valuation per warehouse and SKU'
              : 'Receipts, shipments, and inventory adjustments ledger'}
          </p>
        </div>
        <button
          type="button"
          className="button button-primary button-small"
          onClick={() => setCreating(true)}
        >
          <Plus size={15} />
          Record stock movement
        </button>
      </div>

      {error && <InlineMessage tone="error" message={error} onClose={() => setError('')} />}

      <section className="panel records-panel">
        <LsfToolbar
          countLabel={
            loading
              ? 'Loading…'
              : isBalances
                ? `${filteredBalances.length} stock records`
                : `${filteredMovements.length} movements`
          }
          search={search}
          onSearch={setSearch}
          placeholder="Search SKU, item, or reference…"
          leftExtra={
            <select
              className="organization-select"
              aria-label="Filter by warehouse"
              value={warehouseFilter}
              onChange={(e) => setWarehouseFilter(e.target.value)}
            >
              <option value="all">All warehouses</option>
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.code} · {w.name}
                </option>
              ))}
            </select>
          }
        />

        {loading ? (
          <CenteredLoader label="Loading inventory" compact />
        ) : isBalances ? (
          filteredBalances.length === 0 ? (
            <EmptyState
              title="No warehouse stock balances yet"
              description="Record a stock receipt or load demo data to populate warehouse inventory."
              icon={Boxes}
              actionLabel="Record movement"
              onAction={() => setCreating(true)}
            />
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Warehouse</th>
                    <th>SKU</th>
                    <th>Item</th>
                    <th className="align-right">On hand</th>
                    <th className="align-right">Unit price</th>
                    <th className="align-right">Stock value</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredBalances.map((b) => {
                    const item = itemMap.get(b.item_id)
                    const wh = whMap.get(b.warehouse_id)
                    const val = Number(b.quantity || 0) * Number(item?.unit_price || 0)
                    return (
                      <tr key={`${b.warehouse_id}:${b.item_id}`}>
                        <td>{wh ? `${wh.code} · ${wh.name}` : '—'}</td>
                        <td className="primary-cell">{item?.sku || '—'}</td>
                        <td>{item?.name || 'Unknown item'}</td>
                        <td className="align-right">{Number(b.quantity || 0).toLocaleString()}</td>
                        <td className="align-right">{formatMoney(item?.unit_price || 0)}</td>
                        <td className="align-right">{formatMoney(val)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )
        ) : filteredMovements.length === 0 ? (
          <EmptyState
            title="No stock movements yet"
            description="Receipts, shipments, and adjustments appear here."
            icon={Boxes}
            actionLabel="Record movement"
            onAction={() => setCreating(true)}
          />
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Type</th>
                  <th>Warehouse</th>
                  <th>Item</th>
                  <th>Reference</th>
                  <th className="align-right">Qty</th>
                  <th className="align-right">Unit cost</th>
                </tr>
              </thead>
              <tbody>
                {filteredMovements.map((m) => {
                  const item = itemMap.get(m.item_id)
                  const wh = whMap.get(m.warehouse_id)
                  return (
                    <tr key={m.id}>
                      <td>{formatDate(m.movement_date)}</td>
                      <td>
                        <span className={`status-pill status-${m.movement_type === 'in' ? 'paid' : m.movement_type === 'out' ? 'cancelled' : 'sent'}`}>
                          {m.movement_type === 'in' ? <ArrowDownLeft size={11} /> : m.movement_type === 'out' ? <ArrowUpRight size={11} /> : null}{' '}
                          {capitalize(m.movement_type)}
                        </span>
                      </td>
                      <td>{wh?.name || '—'}</td>
                      <td className="primary-cell">{item ? `${item.sku} · ${item.name}` : '—'}</td>
                      <td>{[m.reference_type, m.reference_number].filter(Boolean).join(' ') || '—'}</td>
                      <td className="align-right">{Number(m.quantity).toLocaleString()}</td>
                      <td className="align-right">{formatMoney(m.unit_cost)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {creating && (
        <MovementDialog
          warehouses={warehouses}
          items={items}
          busy={saving}
          error={error}
          onClose={() => setCreating(false)}
          onSave={recordMovement}
        />
      )}
    </div>
  )
}

function MovementDialog({ warehouses, items, busy, error, onClose, onSave }) {
  const [warehouseId, setWarehouseId] = useState(warehouses.find((w) => w.is_default)?.id || warehouses[0]?.id || '')
  const [itemId, setItemId] = useState(items[0]?.id || '')
  const [movementType, setMovementType] = useState('in')
  const [quantity, setQuantity] = useState('1')
  const [unitCost, setUnitCost] = useState('0')
  const [movementDate, setMovementDate] = useState(() => dateKey(new Date()))
  const [referenceType, setReferenceType] = useState('Receipt')
  const [referenceNumber, setReferenceNumber] = useState('')
  const [notes, setNotes] = useState('')

  const submit = (e) => {
    e.preventDefault()
    onSave({
      warehouseId,
      itemId,
      movementType,
      quantity,
      unitCost,
      movementDate,
      referenceType,
      referenceNumber,
      notes,
    })
  }

  return (
    <Modal title="Record stock movement" onClose={onClose}>
      <form className="form-stack" onSubmit={submit}>
        {error && <InlineMessage tone="error" message={error} />}
        {(warehouses.length === 0 || items.length === 0) && (
          <InlineMessage tone="error" message="Add at least one active warehouse and one active item first." />
        )}
        <div className="form-grid">
          <label className="field">
            <span>
              Warehouse <b className="required-mark">*</b>
            </span>
            <select required value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
              <option value="">Select warehouse</option>
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.code} · {w.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>
              Item <b className="required-mark">*</b>
            </span>
            <select required value={itemId} onChange={(e) => setItemId(e.target.value)}>
              <option value="">Select item</option>
              {items.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.sku} · {i.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Movement type</span>
            <select value={movementType} onChange={(e) => setMovementType(e.target.value)}>
              <option value="in">Receipt (In)</option>
              <option value="out">Shipment (Out)</option>
              <option value="adjustment">Adjustment (+/-)</option>
            </select>
          </label>
          <label className="field">
            <span>Date</span>
            <input required type="date" value={movementDate} onChange={(e) => setMovementDate(e.target.value)} />
          </label>
          <label className="field">
            <span>Quantity</span>
            <input
              required
              type="number"
              step="0.001"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
            />
          </label>
          <label className="field">
            <span>Unit cost</span>
            <input
              type="number"
              min="0"
              step="0.01"
              value={unitCost}
              onChange={(e) => setUnitCost(e.target.value)}
            />
          </label>
          <label className="field">
            <span>Reference type</span>
            <input value={referenceType} onChange={(e) => setReferenceType(e.target.value)} />
          </label>
          <label className="field">
            <span>Reference #</span>
            <input value={referenceNumber} onChange={(e) => setReferenceNumber(e.target.value)} />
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
          <button
            type="submit"
            className="button button-primary"
            disabled={busy || warehouses.length === 0 || items.length === 0}
          >
            Save movement
          </button>
        </div>
      </form>
    </Modal>
  )
}
