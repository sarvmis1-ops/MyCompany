import { useCallback, useEffect, useMemo, useState } from 'react'
import { Banknote, CreditCard, Minus, Plus, Receipt, Search, ShoppingCart, Trash2 } from 'lucide-react'
import { supabase } from '../lib/supabase.js'
import { fetchTableRows } from '../lib/erpApi.js'
import { capitalize, displayError, formatDate, formatMoney } from '../lib/format.js'
import { CenteredLoader, InlineMessage } from './UiKit.jsx'

export function PosModule({ organization }) {
  const [items, setItems] = useState([])
  const [categories, setCategories] = useState([])
  const [partners, setPartners] = useState([])
  const [warehouses, setWarehouses] = useState([])
  const [sessions, setSessions] = useState([])
  const [recentOrders, setRecentOrders] = useState([])
  const [selectedCat, setSelectedCat] = useState('all')
  const [search, setSearch] = useState('')
  const [cart, setCart] = useState([])
  const [customerId, setCustomerId] = useState('')
  const [warehouseId, setWarehouseId] = useState('')
  const [discount, setDiscount] = useState('0')
  const [paymentMethod, setPaymentMethod] = useState('cash')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [itemRows, catRows, partnerRows, whRows, sessRows, orderRows] = await Promise.all([
        fetchTableRows('items', organization.id, 'name', true),
        fetchTableRows('categories', organization.id, 'name', true),
        fetchTableRows('partners', organization.id, 'name', true),
        fetchTableRows('warehouses', organization.id, 'name', true),
        fetchTableRows('pos_sessions', organization.id, 'opened_at', false),
        fetchTableRows('pos_orders', organization.id, 'created_at', false),
      ])
      const activeItems = itemRows.filter((i) => i.is_active !== false)
      const activeWh = whRows.filter((w) => w.is_active !== false)
      setItems(activeItems)
      setCategories(catRows.filter((c) => c.is_active !== false))
      setPartners(partnerRows.filter((p) => p.is_active !== false && p.kind !== 'supplier'))
      setWarehouses(activeWh)
      setSessions(sessRows)
      setRecentOrders(orderRows.slice(0, 8))
      setWarehouseId((cur) => cur || activeWh.find((w) => w.is_default)?.id || activeWh[0]?.id || '')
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

  const openSession = sessions.find((s) => s.status === 'open') || null

  const filteredItems = useMemo(() => {
    const q = search.trim().toLocaleLowerCase()
    return items.filter((item) => {
      if (selectedCat !== 'all' && item.category_id !== selectedCat) return false
      if (!q) return true
      return item.name.toLocaleLowerCase().includes(q) || item.sku.toLocaleLowerCase().includes(q)
    })
  }, [items, selectedCat, search])

  const addToCart = (item) => {
    setCart((cur) => {
      const existing = cur.find((c) => c.itemId === item.id)
      if (existing) {
        return cur.map((c) => (c.itemId === item.id ? { ...c, quantity: c.quantity + 1 } : c))
      }
      return [...cur, { itemId: item.id, name: item.name, sku: item.sku, unitPrice: Number(item.unit_price), quantity: 1 }]
    })
  }

  const updateQty = (itemId, delta) => {
    setCart((cur) =>
      cur
        .map((c) => (c.itemId === itemId ? { ...c, quantity: Math.max(0, c.quantity + delta) } : c))
        .filter((c) => c.quantity > 0),
    )
  }

  const subtotal = cart.reduce((s, c) => s + c.quantity * c.unitPrice, 0)
  const discPct = Math.min(100, Math.max(0, Number(discount || 0)))
  const total = subtotal * (1 - discPct / 100)

  const toggleRegister = async () => {
    setBusy(true)
    setError('')
    try {
      if (openSession) {
        const { error: updErr } = await supabase
          .from('pos_sessions')
          .update({ status: 'closed', closed_at: new Date().toISOString() })
          .eq('id', openSession.id)
          .eq('organization_id', organization.id)
        if (updErr) throw updErr
      } else {
        const { error: insErr } = await supabase.from('pos_sessions').insert({
          organization_id: organization.id,
          register_name: 'Main Register',
          opening_cash: 0,
        })
        if (insErr) throw insErr
      }
      await load()
    } catch (err) {
      setError(displayError(err))
    } finally {
      setBusy(false)
    }
  }

  const checkout = async () => {
    if (!cart.length) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const { error: rpcErr } = await supabase.rpc('complete_pos_sale', {
        p_organization_id: organization.id,
        p_session_id: openSession?.id || null,
        p_partner_id: customerId || null,
        p_warehouse_id: warehouseId || null,
        p_payment_method: paymentMethod,
        p_discount_percent: discPct,
        p_lines: cart.map((c) => ({
          item_id: c.itemId,
          item_name: c.name,
          quantity: c.quantity,
          unit_price: c.unitPrice,
        })),
      })
      if (rpcErr) throw rpcErr
      setCart([])
      setDiscount('0')
      setNotice('POS sale completed and warehouse inventory updated.')
      await load()
    } catch (err) {
      setError(displayError(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="lsf-form">
      <div className="lsf-form-header">
        <div>
          <h1>Retail Point of Sale (POS)</h1>
          <p className="lsf-subtitle">Fast cashier checkout with live catalog search and stock deduction</p>
        </div>
        <div className="lsf-header-actions">
          <span className={`status-pill ${openSession ? 'status-paid' : 'status-draft'}`}>
            {openSession ? 'Register Open' : 'Register Closed'}
          </span>
          <button type="button" className="button button-secondary button-small" disabled={busy} onClick={toggleRegister}>
            {openSession ? 'Close Register' : 'Open Register'}
          </button>
        </div>
      </div>

      {error && <InlineMessage tone="error" message={error} onClose={() => setError('')} />}
      {notice && <InlineMessage tone="success" message={notice} onClose={() => setNotice('')} />}

      {loading ? (
        <CenteredLoader label="Loading POS workstation" compact />
      ) : (
        <div className="pos-layout">
          <div className="pos-catalog panel">
            <div className="pos-catalog-top">
              <label className="search-field" style={{ width: '100%' }}>
                <Search size={15} />
                <input
                  placeholder="Scan SKU / barcode or search item…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </label>
              <div className="pos-cats">
                <button
                  type="button"
                  className={`acal-chip ${selectedCat === 'all' ? 'on' : ''}`}
                  onClick={() => setSelectedCat('all')}
                >
                  All items
                </button>
                {categories.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className={`acal-chip ${selectedCat === c.id ? 'on' : ''}`}
                    onClick={() => setSelectedCat(c.id)}
                  >
                    {c.name}
                  </button>
                ))}
              </div>
            </div>

            <div className="pos-grid">
              {filteredItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="pos-item-card"
                  onClick={() => addToCart(item)}
                >
                  <div className="pos-item-sku">{item.sku}</div>
                  <div className="pos-item-name">{item.name}</div>
                  <div className="pos-item-foot">
                    <strong>{formatMoney(item.unit_price)}</strong>
                    <span>{Number(item.stock_quantity || 0)} in stock</span>
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="pos-right">
            <div className="pos-cart panel">
              <div className="panel-heading">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <ShoppingCart size={16} />
                  <h2>Current Receipt</h2>
                </div>
                {cart.length > 0 && (
                  <button type="button" className="text-button" onClick={() => setCart([])}>
                    Clear
                  </button>
                )}
              </div>

              <div className="pos-cart-meta">
                <select className="organization-select" value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
                  <option value="">Walk-in Customer</option>
                  {partners.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <select className="organization-select" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
                  <option value="">No warehouse deduction</option>
                  {warehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.code} · {w.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="pos-cart-lines">
                {cart.length === 0 ? (
                  <div className="muted" style={{ textAlign: 'center', padding: '28px 12px' }}>
                    Tap items on the left to add them to the receipt.
                  </div>
                ) : (
                  cart.map((line) => (
                    <div key={line.itemId} className="pos-cart-line">
                      <div className="pos-cart-line-info">
                        <strong>{line.name}</strong>
                        <small>{formatMoney(line.unitPrice)} each</small>
                      </div>
                      <div className="pos-qty-ctrl">
                        <button type="button" className="icon-button" onClick={() => updateQty(line.itemId, -1)}>
                          <Minus size={13} />
                        </button>
                        <span>{line.quantity}</span>
                        <button type="button" className="icon-button" onClick={() => updateQty(line.itemId, 1)}>
                          <Plus size={13} />
                        </button>
                      </div>
                      <div className="pos-cart-line-total">{formatMoney(line.quantity * line.unitPrice)}</div>
                      <button type="button" className="icon-button danger-icon" onClick={() => updateQty(line.itemId, -line.quantity)}>
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))
                )}
              </div>

              <div className="pos-checkout">
                <div className="pos-summary-row">
                  <span>Subtotal</span>
                  <span>{formatMoney(subtotal)}</span>
                </div>
                <div className="pos-summary-row">
                  <span>Discount %</span>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    style={{ width: 70, padding: '3px 6px', borderRadius: 5, border: '1px solid var(--bs-border-color)' }}
                    value={discount}
                    onChange={(e) => setDiscount(e.target.value)}
                  />
                </div>
                <div className="pos-summary-row pos-total-row">
                  <strong>Total</strong>
                  <strong>{formatMoney(total)}</strong>
                </div>

                <div className="lsf-seg" style={{ width: '100%' }}>
                  {[
                    { id: 'cash', label: 'Cash', icon: Banknote },
                    { id: 'card', label: 'Card', icon: CreditCard },
                    { id: 'transfer', label: 'Transfer', icon: Receipt },
                  ].map((m) => {
                    const MIcon = m.icon
                    return (
                      <button
                        key={m.id}
                        type="button"
                        style={{ flex: 1, justifyContent: 'center' }}
                        className={`lsf-seg-btn ${paymentMethod === m.id ? 'active' : ''}`}
                        onClick={() => setPaymentMethod(m.id)}
                      >
                        <MIcon size={13} /> {m.label}
                      </button>
                    )
                  })}
                </div>

                <button
                  type="button"
                  className="button button-primary full-width"
                  disabled={busy || cart.length === 0}
                  onClick={checkout}
                >
                  Pay {formatMoney(total)}
                </button>
              </div>
            </div>

            {recentOrders.length > 0 && (
              <div className="panel">
                <div className="panel-heading">
                  <h2>Recent POS Receipts</h2>
                </div>
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Receipt</th>
                        <th>Method</th>
                        <th>Date</th>
                        <th className="align-right">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {recentOrders.map((o) => (
                        <tr key={o.id}>
                          <td className="primary-cell">{o.document_number}</td>
                          <td>{capitalize(o.payment_method)}</td>
                          <td>{formatDate(o.created_at)}</td>
                          <td className="align-right">{formatMoney(o.total)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
