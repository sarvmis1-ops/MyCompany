import { useEffect, useMemo, useState } from 'react'
import { AlertCircle, CheckCircle2, Download, FileText, LoaderCircle, Plus, RefreshCw, Search, X } from 'lucide-react'
import { capitalize } from '../lib/format.js'

export function Modal({ title, children, onClose, wide = false, xwide = false }) {
  useEffect(() => {
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [onClose])

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section
        className={`modal-card ${wide ? 'modal-wide' : ''} ${xwide ? 'modal-xwide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="modal-header">
          <h2>{title}</h2>
          <button className="icon-button" type="button" aria-label="Close dialog" onClick={onClose}>
            <X size={18} />
          </button>
        </div>
        <div className="modal-content">{children}</div>
      </section>
    </div>
  )
}

export function InlineMessage({ tone = 'error', message, onClose }) {
  const Icon = tone === 'success' ? CheckCircle2 : AlertCircle
  return (
    <div className={`inline-message message-${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      <Icon size={17} />
      <span>{message}</span>
      {onClose && (
        <button type="button" className="icon-button" aria-label="Dismiss message" onClick={onClose}>
          <X size={15} />
        </button>
      )}
    </div>
  )
}

export function EmptyState({ title, description, actionLabel, onAction, icon: Icon = FileText }) {
  return (
    <div className="empty-state">
      <div className="empty-icon">
        <Icon size={22} />
      </div>
      <h3>{title}</h3>
      <p>{description}</p>
      {actionLabel && onAction && (
        <button className="button button-primary button-small" type="button" onClick={onAction}>
          <Plus size={15} />
          {actionLabel}
        </button>
      )}
    </div>
  )
}

export function StatusPill({ value }) {
  return <span className={`status-pill status-${value}`}>{capitalize(value)}</span>
}

export function CenteredLoader({ label, compact = false }) {
  return (
    <div className={`loading-state ${compact ? 'loading-compact' : ''}`}>
      <LoaderCircle className="spin" size={20} />
      <span>{label}</span>
    </div>
  )
}

export function LsfToolbar({
  countLabel,
  search,
  onSearch,
  placeholder = 'Filter…',
  leftExtra,
  rightExtra,
  onRefresh,
  onExport,
}) {
  return (
    <div className="records-toolbar">
      <div className="toolbar-left">
        <span className="record-count">{countLabel}</span>
        {leftExtra}
      </div>
      <div className="toolbar-right">
        {rightExtra}
        {onRefresh && (
          <button type="button" className="icon-button" title="Refresh records" onClick={onRefresh}>
            <RefreshCw size={14} />
          </button>
        )}
        {onExport && (
          <button type="button" className="icon-button" title="Export CSV" onClick={onExport}>
            <Download size={14} />
          </button>
        )}
        {onSearch && (
          <label className="search-field">
            <Search size={15} />
            <input
              aria-label={placeholder}
              placeholder={placeholder}
              value={search}
              onChange={(event) => onSearch(event.target.value)}
            />
          </label>
        )}
      </div>
    </div>
  )
}

export function useSortedRows(rows, defaultKey = '') {
  const [sortKey, setSortKey] = useState(defaultKey)
  const [sortAsc, setSortAsc] = useState(true)

  const toggleSort = (key) => {
    if (sortKey === key) {
      setSortAsc((a) => !a)
    } else {
      setSortKey(key)
      setSortAsc(true)
    }
  }

  const sortedRows = useMemo(() => {
    if (!sortKey) return rows
    return [...rows].sort((a, b) => {
      const av = a[sortKey]
      const bv = b[sortKey]
      if (av == null && bv == null) return 0
      if (av == null) return 1
      if (bv == null) return -1
      const an = Number(av)
      const bn = Number(bv)
      const cmp =
        Number.isFinite(an) && Number.isFinite(bn) && av !== '' && bv !== ''
          ? an - bn
          : String(av).localeCompare(String(bv))
      return sortAsc ? cmp : -cmp
    })
  }, [rows, sortKey, sortAsc])

  return { sortedRows, sortKey, sortAsc, toggleSort }
}

export function RecordDialog({ title, fields, record, busy, error, onClose, onSave }) {
  const [values, setValues] = useState(() =>
    Object.fromEntries(
      fields.map((field) => {
        const raw = record?.[field.name]
        if (field.type === 'tags') {
          return [field.name, Array.isArray(raw) ? raw.join(', ') : raw || '']
        }
        return [
          field.name,
          raw ?? field.defaultValue ?? (field.type === 'checkbox' ? false : ''),
        ]
      }),
    ),
  )

  const updateValue = (name, value) => setValues((current) => ({ ...current, [name]: value }))

  const submit = (event) => {
    event.preventDefault()
    const prepared = Object.fromEntries(
      fields.map((field) => {
        const value = values[field.name]
        if (field.type === 'number') return [field.name, value === '' ? 0 : Number(value)]
        if (field.type === 'tags') {
          const list = String(value || '')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
          return [field.name, list]
        }
        if (typeof value === 'string' && value.trim() === '') return [field.name, null]
        return [field.name, value]
      }),
    )
    onSave(prepared)
  }

  return (
    <Modal title={title} onClose={onClose}>
      <form className="form-stack" onSubmit={submit}>
        {error && <InlineMessage tone="error" message={error} />}
        <div className="form-grid">
          {fields.map((field) => (
            <label
              className={`field ${field.span || field.type === 'textarea' ? 'field-span' : ''} ${field.type === 'checkbox' ? 'field-checkbox' : ''}`}
              key={field.name}
            >
              {field.type === 'checkbox' ? (
                <>
                  <input
                    type="checkbox"
                    checked={Boolean(values[field.name])}
                    onChange={(event) => updateValue(field.name, event.target.checked)}
                  />
                  <span>{field.label}</span>
                </>
              ) : (
                <>
                  <span>
                    {field.label}
                    {field.required && <b className="required-mark"> *</b>}
                  </span>
                  {field.type === 'select' ? (
                    <select
                      required={field.required}
                      value={values[field.name] || ''}
                      onChange={(event) => updateValue(field.name, event.target.value)}
                    >
                      {!field.required && <option value="">— None —</option>}
                      {field.required && field.placeholderOption && (
                        <option value="">{field.placeholderOption}</option>
                      )}
                      {(field.options || []).map((option) => {
                        const optValue = typeof option === 'object' ? option.value : option
                        const optLabel = typeof option === 'object' ? option.label : capitalize(option)
                        return (
                          <option key={optValue} value={optValue}>
                            {optLabel}
                          </option>
                        )
                      })}
                    </select>
                  ) : field.type === 'textarea' ? (
                    <textarea
                      rows="3"
                      value={values[field.name] || ''}
                      onChange={(event) => updateValue(field.name, event.target.value)}
                    />
                  ) : (
                    <input
                      type={field.type || 'text'}
                      min={field.min}
                      max={field.max}
                      step={field.step}
                      placeholder={field.placeholder}
                      required={field.required}
                      value={values[field.name] ?? ''}
                      onChange={(event) => updateValue(field.name, event.target.value)}
                    />
                  )}
                </>
              )}
            </label>
          ))}
        </div>
        <div className="dialog-actions">
          <button className="button button-secondary" type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="button button-primary" type="submit" disabled={busy}>
            {busy ? <LoaderCircle className="spin" size={16} /> : null}
            {record ? 'Save changes' : 'Create'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
