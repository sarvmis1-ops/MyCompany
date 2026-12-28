import { useCallback, useEffect, useMemo, useState } from 'react'
import { CheckCircle2, Factory, Layers, Plus, X } from 'lucide-react'
import { supabase } from '../lib/supabase.js'
import { fetchTableRows } from '../lib/erpApi.js'
import { dateKey, displayError, formatDate } from '../lib/format.js'
import { CenteredLoader, EmptyState, InlineMessage, LsfToolbar, Modal, StatusPill } from './UiKit.jsx'

export function ManufacturingModule({ initialView = 'production_orders', organization }) {
  const [todayKey] = useState(() => dateKey(new Date()))
  const [view, setView] = useState(initialView)
  const [orders, setOrders] = useState([])
  const [boms, setBoms] = useState([])
  const [bomLines, setBomLines] = useState([])
  const [items, setItems] = useState([])
  const [warehouses, setWarehouses] = useState([])
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [creatingOrder, setCreatingOrder] = useState(false)
  const [creatingBom, setCreatingBom] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    setView(initialView)
  }, [initialView])

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [orderRows, bomRows, lineRows, itemRows, whRows] = await Promise.all([
        fetchTableRows('production_orders', organization.id, 'scheduled_date', false),
        fetchTableRows('boms', organization.id, 'name', true),
        supabase.from('bom_lines').select('*').eq('organization_id', organization.id),
        fetchTableRows('items', organization.id, 'name', true),
        fetchTableRows('warehouses', organization.id, 'name', true),
      ])
      if (lineRows.error) throw lineRows.error
      setOrders(orderRows)
      setBoms(bomRows.filter((b) => b.is_active !== false))
      setBomLines(lineRows.data || [])
      setItems(itemRows.filter((i) => i.is_active !== false))
      setWarehouses(whRows.filter((w) => w.is_active !== false))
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

  const itemMap = useMemo(() => new Map(items.map((i) => [i.id, i])), [items])
  const bomMap = useMemo(() => new Map(boms.map((b) => [b.id, b])), [boms])
  const whMap = useMemo(() => new Map(warehouses.map((w) => [w.id, w])), [warehouses])

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLocaleLowerCase()
    if (!q) return orders
    return orders.filter(
      (o) =>
        o.document_number.toLocaleLowerCase().includes(q) ||
        (itemMap.get(o.product_item_id)?.name || '').toLocaleLowerCase().includes(q),
    )
  }, [orders, search, itemMap])

  const filteredBoms = useMemo(() => {
    const q = search.trim().toLocaleLowerCase()
    if (!q) return boms
    return boms.filter(
      (b) => b.name.toLocaleLowerCase().includes(q) || b.code.toLocaleLowerCase().includes(q),
    )
  }, [boms, search])

  const completeOrder = async (order) => {
    setError('')
    setNotice('')
    try {
      const { error: rpcErr } = await supabase.rpc('complete_production_order', {
        p_order_id: order.id,
      })
      if (rpcErr) throw rpcErr
      setNotice(`Completed ${order.document_number} — raw materials consumed and finished goods added to stock.`)
      await load()
    } catch (err) {
      setError(displayError(err))
    }
  }

  return (
    <div className="lsf-form">
      <div className="lsf-form-header">
        <div>
          <h1>{view === 'boms' ? 'Bills of Materials (BOM)' : 'Production Orders'}</h1>
          <p className="lsf-subtitle">Manage manufacturing recipes, component consumption, and work orders</p>
        </div>
        <div className="lsf-header-actions">
          <div className="lsf-seg">
            <button
              type="button"
              className={`lsf-seg-btn ${view === 'production_orders' ? 'active' : ''}`}
              onClick={() => setView('production_orders')}
            >
              <Factory size={13} /> Production Orders
            </button>
            <button
              type="button"
              className={`lsf-seg-btn ${view === 'boms' ? 'active' : ''}`}
              onClick={() => setView('boms')}
            >
              <Layers size={13} /> BOMs
            </button>
          </div>
          <button
            type="button"
            className="button button-primary button-small"
            onClick={() => (view === 'boms' ? setCreatingBom(true) : setCreatingOrder(true))}
          >
            <Plus size={15} />
            {view === 'boms' ? 'New BOM' : 'New Production Order'}
          </button>
        </div>
      </div>

      {error && <InlineMessage tone="error" message={error} onClose={() => setError('')} />}
      {notice && <InlineMessage tone="success" message={notice} onClose={() => setNotice('')} />}

      <section className="panel records-panel">
        <LsfToolbar
          countLabel={view === 'boms' ? `${filteredBoms.length} BOMs` : `${filteredOrders.length} production orders`}
          search={search}
          onSearch={setSearch}
          onRefresh={load}
          placeholder="Search…"
        />

        {loading ? (
          <CenteredLoader label="Loading manufacturing" compact />
        ) : view === 'production_orders' ? (
          filteredOrders.length === 0 ? (
            <EmptyState
              title="No production orders yet"
              description="Create a BOM and schedule a production order to manufacture finished items."
              icon={Factory}
              actionLabel="New Production Order"
              onAction={() => setCreatingOrder(true)}
            />
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Document</th>
                    <th>Product</th>
                    <th>BOM</th>
                    <th>Warehouse</th>
                    <th>Scheduled</th>
                    <th className="align-right">Qty</th>
                    <th>Status</th>
                    <th className="actions-heading">Complete</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredOrders.map((o) => (
                    <tr key={o.id}>
                      <td className="primary-cell">{o.document_number}</td>
                      <td>{itemMap.get(o.product_item_id)?.name || 'Unknown'}</td>
                      <td>{bomMap.get(o.bom_id)?.name || 'Custom'}</td>
                      <td>{whMap.get(o.warehouse_id)?.name || 'Default'}</td>
                      <td>{formatDate(o.scheduled_date)}</td>
                      <td className="align-right">{Number(o.quantity).toLocaleString()}</td>
                      <td>
                        <StatusPill value={o.status} />
                      </td>
                      <td className="actions-cell">
                        {o.status !== 'completed' && o.status !== 'cancelled' && (
                          <button
                            type="button"
                            className="icon-button"
                            title="Complete order & update stock"
                            onClick={() => completeOrder(o)}
                          >
                            <CheckCircle2 size={15} />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : filteredBoms.length === 0 ? (
          <EmptyState
            title="No Bills of Materials yet"
            description="Define components required to produce finished goods."
            icon={Layers}
            actionLabel="New BOM"
            onAction={() => setCreatingBom(true)}
          />
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>BOM Name</th>
                  <th>Finished Product</th>
                  <th className="align-right">Output Qty</th>
                  <th>Components</th>
                </tr>
              </thead>
              <tbody>
                {filteredBoms.map((b) => {
                  const comps = bomLines
                    .filter((l) => l.bom_id === b.id)
                    .map((l) => `${itemMap.get(l.component_item_id)?.name || 'Item'} ×${l.quantity}`)
                  return (
                    <tr key={b.id}>
                      <td className="primary-cell">{b.code}</td>
                      <td>{b.name}</td>
                      <td>{itemMap.get(b.product_item_id)?.name || 'Unknown'}</td>
                      <td className="align-right">{Number(b.output_quantity).toLocaleString()}</td>
                      <td>{comps.length ? comps.join(', ') : '—'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {creatingOrder && (
        <ProductionOrderDialog
          todayKey={todayKey}
          boms={boms}
          items={items}
          warehouses={warehouses}
          busy={saving}
          error={error}
          onClose={() => setCreatingOrder(false)}
          onSave={async (payload) => {
            setSaving(true)
            setError('')
            try {
              const { error: rpcErr } = await supabase.rpc('create_production_order', {
                p_organization_id: organization.id,
                p_bom_id: payload.bomId || null,
                p_product_item_id: payload.productItemId,
                p_warehouse_id: payload.warehouseId || null,
                p_quantity: Number(payload.quantity),
                p_scheduled_date: payload.scheduledDate,
                p_notes: payload.notes || null,
              })
              if (rpcErr) throw rpcErr
              setCreatingOrder(false)
              await load()
            } catch (err) {
              setError(displayError(err))
            } finally {
              setSaving(false)
            }
          }}
        />
      )}

      {creatingBom && (
        <BomDialog
          items={items}
          busy={saving}
          error={error}
          onClose={() => setCreatingBom(false)}
          onSave={async (payload) => {
            setSaving(true)
            setError('')
            try {
              const { data: bom, error: bomErr } = await supabase
                .from('boms')
                .insert({
                  organization_id: organization.id,
                  code: payload.code.trim(),
                  name: payload.name.trim(),
                  product_item_id: payload.productItemId,
                  output_quantity: Number(payload.outputQuantity),
                })
                .select('id')
                .single()
              if (bomErr) throw bomErr
              if (payload.lines.length) {
                const { error: lineErr } = await supabase.from('bom_lines').insert(
                  payload.lines.map((l) => ({
                    organization_id: organization.id,
                    bom_id: bom.id,
                    component_item_id: l.componentItemId,
                    quantity: Number(l.quantity),
                  })),
                )
                if (lineErr) throw lineErr
              }
              setCreatingBom(false)
              await load()
            } catch (err) {
              setError(displayError(err))
            } finally {
              setSaving(false)
            }
          }}
        />
      )}
    </div>
  )
}

function ProductionOrderDialog({ todayKey, boms, items, warehouses, busy, error, onClose, onSave }) {
  const [bomId, setBomId] = useState(boms[0]?.id || '')
  const [productItemId, setProductItemId] = useState(boms[0]?.product_item_id || items[0]?.id || '')
  const [warehouseId, setWarehouseId] = useState(warehouses[0]?.id || '')
  const [quantity, setQuantity] = useState('1')
  const [scheduledDate, setScheduledDate] = useState(todayKey)
  const [notes, setNotes] = useState('')

  return (
    <Modal title="New production order" onClose={onClose}>
      <form
        className="form-stack"
        onSubmit={(e) => {
          e.preventDefault()
          onSave({ bomId, productItemId, warehouseId, quantity, scheduledDate, notes })
        }}
      >
        {error && <InlineMessage tone="error" message={error} />}
        <div className="form-grid">
          <label className="field">
            <span>Bill of Materials</span>
            <select
              value={bomId}
              onChange={(e) => {
                setBomId(e.target.value)
                const b = boms.find((entry) => entry.id === e.target.value)
                if (b) setProductItemId(b.product_item_id)
              }}
            >
              <option value="">— Manual / No BOM —</option>
              {boms.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.code} · {b.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Product to manufacture *</span>
            <select required value={productItemId} onChange={(e) => setProductItemId(e.target.value)}>
              <option value="">Select item</option>
              {items.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.sku} · {i.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Warehouse</span>
            <select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
              <option value="">Default warehouse</option>
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Quantity *</span>
            <input required type="number" min="0.001" step="0.001" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
          </label>
          <label className="field">
            <span>Scheduled date</span>
            <input required type="date" value={scheduledDate} onChange={(e) => setScheduledDate(e.target.value)} />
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
          <button type="submit" className="button button-primary" disabled={busy || !productItemId}>
            Create order
          </button>
        </div>
      </form>
    </Modal>
  )
}

function BomDialog({ items, busy, error, onClose, onSave }) {
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [productItemId, setProductItemId] = useState(items[0]?.id || '')
  const [outputQuantity, setOutputQuantity] = useState('1')
  const [lines, setLines] = useState([{ componentItemId: items[0]?.id || '', quantity: '1' }])

  return (
    <Modal title="New Bill of Materials" onClose={onClose} wide>
      <form
        className="form-stack"
        onSubmit={(e) => {
          e.preventDefault()
          onSave({ code, name, productItemId, outputQuantity, lines: lines.filter((l) => l.componentItemId) })
        }}
      >
        {error && <InlineMessage tone="error" message={error} />}
        <div className="form-grid">
          <label className="field">
            <span>BOM Code *</span>
            <input required placeholder="BOM-01" value={code} onChange={(e) => setCode(e.target.value)} />
          </label>
          <label className="field">
            <span>BOM Name *</span>
            <input required placeholder="Workstation Assembly" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="field">
            <span>Finished Item *</span>
            <select required value={productItemId} onChange={(e) => setProductItemId(e.target.value)}>
              <option value="">Select item</option>
              {items.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.sku} · {i.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Output Quantity</span>
            <input required type="number" min="0.001" step="0.001" value={outputQuantity} onChange={(e) => setOutputQuantity(e.target.value)} />
          </label>
        </div>

        <div className="invoice-lines-heading">
          <div>
            <h3>Component materials</h3>
          </div>
          <button
            type="button"
            className="button button-secondary button-small"
            onClick={() => setLines((cur) => [...cur, { componentItemId: items[0]?.id || '', quantity: '1' }])}
          >
            <Plus size={14} /> Add component
          </button>
        </div>

        <div className="invoice-lines">
          {lines.map((line, idx) => (
            <div className="invoice-line" style={{ gridTemplateColumns: '1fr 120px 30px' }} key={idx}>
              <label className="field">
                <span>Component item</span>
                <select
                  value={line.componentItemId}
                  onChange={(e) =>
                    setLines((cur) => cur.map((l, i) => (i === idx ? { ...l, componentItemId: e.target.value } : l)))
                  }
                >
                  <option value="">Select component</option>
                  {items.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.sku} · {i.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Qty</span>
                <input
                  type="number"
                  min="0.001"
                  step="0.001"
                  value={line.quantity}
                  onChange={(e) =>
                    setLines((cur) => cur.map((l, i) => (i === idx ? { ...l, quantity: e.target.value } : l)))
                  }
                />
              </label>
              <button
                type="button"
                className="icon-button danger-icon remove-line"
                disabled={lines.length === 1}
                onClick={() => setLines((cur) => cur.filter((_, i) => i !== idx))}
              >
                <X size={14} />
              </button>
            </div>
          ))}
        </div>

        <div className="dialog-actions">
          <button type="button" className="button button-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="button button-primary" disabled={busy || !productItemId}>
            Save BOM
          </button>
        </div>
      </form>
    </Modal>
  )
}
