export function capitalize(value = '') {
  if (!value) return ''
  return value.charAt(0).toUpperCase() + value.slice(1).replaceAll('_', ' ')
}

export function formatMoney(value, currency = 'USD', digits = 2) {
  const num = Number(value || 0)
  const formatted = new Intl.NumberFormat(undefined, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(Number.isFinite(num) ? num : 0)
  return currency ? `${currency} ${formatted}` : formatted
}

export function formatNumber(value, digits = 0) {
  const num = Number(value)
  if (!Number.isFinite(num)) return ''
  return new Intl.NumberFormat(undefined, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(num)
}

export function formatCompactNumber(value) {
  const num = Number(value)
  if (!Number.isFinite(num)) return ''
  if (Math.abs(num) >= 10000) {
    return new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(num)
  }
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(num)
}

export function dateKey(value) {
  if (!value) return ''
  if (typeof value === 'string' && value.length >= 10 && value.charAt(4) === '-') {
    return value.slice(0, 10)
  }
  const d = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(d.getTime())) return ''
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function parseDateKey(key) {
  if (!key) return new Date()
  const parts = String(key).slice(0, 10).split('-').map(Number)
  return new Date(parts[0], (parts[1] || 1) - 1, parts[2] || 1)
}

export function addDays(date, days) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days)
}

export function diffDays(a, b) {
  return Math.round((a.getTime() - b.getTime()) / 86400000)
}

export function startOfWeek(date) {
  return addDays(date, -((date.getDay() + 6) % 7))
}

export function formatDate(value, opts) {
  if (!value) return '—'
  const d = value instanceof Date ? value : parseDateKey(dateKey(value))
  if (Number.isNaN(d.getTime())) return '—'
  return new Intl.DateTimeFormat(undefined, opts || { year: 'numeric', month: 'short', day: 'numeric' }).format(d)
}

export function formatRelativeDays(targetDateKey) {
  if (!targetDateKey) return ''
  const today = parseDateKey(dateKey(new Date()))
  const target = parseDateKey(targetDateKey)
  const delta = diffDays(target, today)
  if (delta === 0) return 'Today'
  if (delta === 1) return 'Tomorrow'
  if (delta === -1) return 'Yesterday'
  return delta > 0 ? `In ${delta}d` : `${Math.abs(delta)}d overdue`
}

export function hueOf(str = '?') {
  let h = 0
  const text = String(str || '?')
  for (let i = 0; i < text.length; i++) {
    h = (h * 31 + text.charCodeAt(i)) % 360
  }
  return h
}

export function initialsOf(name = '') {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return '?'
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase()
}

export function sanitizeHtml(html) {
  const ALLOWED = {
    A: 1, B: 1, STRONG: 1, I: 1, EM: 1, U: 1, S: 1, P: 1, BR: 1,
    OL: 1, UL: 1, LI: 1, SPAN: 1, BLOCKQUOTE: 1, PRE: 1, CODE: 1,
    H1: 1, H2: 1, H3: 1, H4: 1,
  }
  const SAFE_HREF = /^(https?:|mailto:|tel:|#|\/)/i
  const tpl = document.createElement('template')
  tpl.innerHTML = String(html == null ? '' : html)

  const clean = (src, dst) => {
    for (const node of Array.from(src.childNodes)) {
      if (node.nodeType === 3) {
        dst.appendChild(document.createTextNode(node.nodeValue))
      } else if (node.nodeType === 1 && ALLOWED[node.tagName]) {
        const el = document.createElement(node.tagName)
        if (node.tagName === 'A') {
          const href = (node.getAttribute('href') || '').trim()
          if (SAFE_HREF.test(href)) {
            el.setAttribute('href', href)
            el.setAttribute('target', '_blank')
            el.setAttribute('rel', 'noopener noreferrer')
          }
        }
        clean(node, el)
        dst.appendChild(el)
      } else if (node.nodeType === 1) {
        clean(node, dst)
      }
    }
  }

  const out = document.createElement('div')
  clean(tpl.content, out)
  return out.innerHTML
}

export function displayError(error) {
  return error?.message || String(error || 'An unexpected error occurred.')
}

export function isMissingSchemaError(error) {
  const msg = String(error?.message || error || '').toLowerCase()
  return (
    error?.code === 'PGRST205' ||
    error?.code === '42P01' ||
    msg.includes('could not find the table') ||
    msg.includes('does not exist') ||
    msg.includes('schema cache')
  )
}
