/**
 * Licences & tickets, the tool and tester register, and incident reports
 * (migration 058). Client-side; row-level security decides who sees what.
 */
import { createClient } from '@/utils/supabase/client'

export const TICKET_KINDS = [
  'Electrical licence', 'Electrical contractor licence', 'White card', 'First aid', 'CPR', 'EWP (yellow card)',
  'Working at heights', 'Confined space', 'Asbestos awareness', 'Driver licence', 'ARC refrigerant licence', 'Test and tag', 'Other',
]

export interface Ticket { id: string; tenant_id: string; user_id: string | null; person_name: string; kind: string; number: string | null; expires_on: string | null }
export interface Tool { id: string; tenant_id: string; name: string; kind: 'tool' | 'lead' | 'ladder' | 'tester' | 'other'; serial: string | null; held_by: string | null; test_due: string | null; calibration_due: string | null; notes: string | null }
export interface Incident {
  id: string; tenant_id: string; job_id: string | null; reported_by: string | null; reporter_name: string | null
  kind: 'incident' | 'near_miss' | 'hazard'; happened_at: string; location: string | null; what_happened: string
  injury: boolean; injured_person: string | null; treatment: string | null; action_taken: string | null; notifiable: boolean
  status: 'open' | 'closed'; follow_up: string | null; closed_at: string | null; created_at: string
}

/** Days until a date (negative = past). */
export function daysUntil(date: string | null): number | null {
  if (!date) return null
  const today = new Date(); today.setHours(0, 0, 0, 0)
  return Math.round((new Date(date + 'T00:00:00').getTime() - today.getTime()) / 86_400_000)
}
export function dueLabel(date: string | null): { text: string; cls: string } {
  const d = daysUntil(date)
  if (d === null) return { text: 'No expiry', cls: 'bg-slate-100 text-slate-600' }
  if (d < 0) return { text: `Expired ${-d}d ago`, cls: 'bg-red-100 text-red-800' }
  if (d <= 30) return { text: d === 0 ? 'Due today' : `Due in ${d}d`, cls: 'bg-amber-100 text-amber-800' }
  return { text: new Date(date + 'T00:00:00').toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' }), cls: 'bg-green-100 text-green-800' }
}

const db = () => createClient()

export async function listTickets(tenantId: string): Promise<Ticket[]> {
  const { data, error } = await db().from('staff_tickets').select('*').eq('tenant_id', tenantId).order('expires_on', { ascending: true, nullsFirst: false })
  if (error) throw error
  return (data ?? []) as Ticket[]
}
export async function saveTicket(t: Partial<Ticket> & { tenant_id: string; person_name: string; kind: string }, userId: string): Promise<void> {
  const row = { tenant_id: t.tenant_id, user_id: t.user_id ?? null, person_name: t.person_name.trim(), kind: t.kind, number: t.number?.trim() || null, expires_on: t.expires_on || null }
  const { error } = t.id ? await db().from('staff_tickets').update(row).eq('id', t.id) : await db().from('staff_tickets').insert({ ...row, created_by: userId })
  if (error) throw error
}
export async function removeTicket(id: string): Promise<void> {
  const { error } = await db().from('staff_tickets').delete().eq('id', id)
  if (error) throw error
}

export async function listTools(tenantId: string): Promise<Tool[]> {
  const { data, error } = await db().from('tool_register').select('*').eq('tenant_id', tenantId).order('name')
  if (error) throw error
  return (data ?? []) as Tool[]
}
export async function saveTool(t: Partial<Tool> & { tenant_id: string; name: string }): Promise<void> {
  const row = { tenant_id: t.tenant_id, name: t.name.trim(), kind: t.kind ?? 'tool', serial: t.serial?.trim() || null, held_by: t.held_by?.trim() || null, test_due: t.test_due || null, calibration_due: t.calibration_due || null, notes: t.notes?.trim() || null }
  const { error } = t.id ? await db().from('tool_register').update(row).eq('id', t.id) : await db().from('tool_register').insert(row)
  if (error) throw error
}
export async function removeTool(id: string): Promise<void> {
  const { error } = await db().from('tool_register').delete().eq('id', id)
  if (error) throw error
}

export async function listIncidents(tenantId: string): Promise<Incident[]> {
  const { data, error } = await db().from('incidents').select('*').eq('tenant_id', tenantId).order('created_at', { ascending: false }).limit(200)
  if (error) throw error
  return (data ?? []) as Incident[]
}
export async function reportIncident(input: Omit<Incident, 'id' | 'status' | 'follow_up' | 'closed_at' | 'created_at'>): Promise<string> {
  const { data, error } = await db().from('incidents').insert(input).select('id').single()
  if (error) throw error
  return data.id as string
}
export async function closeIncident(id: string, followUp: string): Promise<void> {
  const { error } = await db().from('incidents').update({ status: 'closed', follow_up: followUp.trim() || null, closed_at: new Date().toISOString() }).eq('id', id)
  if (error) throw error
}
