import { supabase } from './supabase.js'

export async function fetchMemberships(userId) {
  const { data, error } = await supabase
    .from('organization_memberships')
    .select('organization_id, role, organizations!inner(id, name)')
    .eq('user_id', userId)
    .order('created_at')
  if (error) throw error
  return (data || []).map((m) => ({
    id: m.organizations.id,
    name: m.organizations.name,
    role: m.role,
  }))
}

export async function checkExtendedSchemaReady(organizationId) {
  const { error } = await supabase
    .from('leads')
    .select('id', { count: 'exact', head: true })
    .eq('organization_id', organizationId)
  return !error
}

export async function checkFullErpSchemaReady(organizationId) {
  const { error } = await supabase
    .from('payments')
    .select('id', { count: 'exact', head: true })
    .eq('organization_id', organizationId)
  return !error
}

export async function fetchTableRows(table, organizationId, orderColumn = 'created_at', ascending = false) {
  const { data, error } = await supabase
    .from(table)
    .select('*')
    .eq('organization_id', organizationId)
    .order(orderColumn, { ascending })
  if (error) throw error
  return data || []
}

export async function upsertTableRow(table, organizationId, values, id = null) {
  const { error } = id
    ? await supabase.from(table).update(values).eq('id', id).eq('organization_id', organizationId)
    : await supabase.from(table).insert({ ...values, organization_id: organizationId })
  if (error) throw error
}

export async function deleteTableRow(table, organizationId, id) {
  const { error } = await supabase
    .from(table)
    .delete()
    .eq('id', id)
    .eq('organization_id', organizationId)
  if (error) throw error
}

export async function seedDemoWorkspace(organizationId) {
  const { error } = await supabase.rpc('seed_demo_workspace', {
    p_organization_id: organizationId,
  })
  if (error) throw error
}

export function exportRowsToCsv(filename, columns, rows) {
  const escape = (v) => {
    const s = v == null ? '' : String(v)
    return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s
  }
  const header = columns.map((c) => escape(c.label)).join(',')
  const body = rows.map((r) => columns.map((c) => escape(c.get ? c.get(r) : r[c.key])).join(',')).join('\n')
  const blob = new Blob([`${header}\n${body}`], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}
