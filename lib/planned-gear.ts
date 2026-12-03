import { createClient } from '@/utils/supabase/client'
import type { MaterialUsed } from '@/lib/materials'

// Planned gear on a job (migration 050): from the accepted quote, or added
// when the job was booked. Labels and quantities only; no prices, so the
// crew can see it. Compared with what was used on site to spot extras.

export interface PlannedItem {
  id: string
  job_id: string
  material_id: string | null
  label: string
  quantity: number
  source: 'quote' | 'booking'
}

export interface GearDraft {
  material_id: string | null
  label: string
  quantity: number
}

export async function listPlanned(jobId: string): Promise<PlannedItem[]> {
  const { data, error } = await createClient()
    .from('job_planned_items')
    .select('id, job_id, material_id, label, quantity, source')
    .eq('job_id', jobId)
    .order('created_at')
  if (error) throw error
  return ((data ?? []) as PlannedItem[]).map((p) => ({ ...p, quantity: Number(p.quantity) }))
}

/** Office only: the gear added when booking (the quote's own lines stay). */
export async function setBookingGear(tenantId: string, jobId: string, userId: string, items: GearDraft[]): Promise<void> {
  const db = createClient()
  const { error: delErr } = await db.from('job_planned_items').delete().eq('job_id', jobId).eq('source', 'booking')
  if (delErr) throw delErr
  const rows = items.filter((i) => i.quantity > 0 && i.label.trim()).map((i) => ({
    tenant_id: tenantId, job_id: jobId, material_id: i.material_id, label: i.label.trim(), quantity: i.quantity, source: 'booking', created_by: userId,
  }))
  if (!rows.length) return
  const { error } = await db.from('job_planned_items').insert(rows)
  if (error) throw error
}

export interface GearRow {
  key: string
  label: string
  planned: number
  used: number
  /** used - planned when positive, or the whole used amount for unplanned gear. */
  extra: number
  unplanned: boolean
}

const norm = (s: string) => s.toLowerCase().replace(/\s*\([^)]*\)\s*$/, '').replace(/[^a-z0-9]+/g, ' ').trim()

/** Line up planned gear with what was used: same material, else same name. */
export function compareGear(planned: PlannedItem[], used: MaterialUsed[]): GearRow[] {
  const rows = new Map<string, GearRow>()
  const keyOf = (materialId: string | null, label: string) => (materialId ? `m:${materialId}` : `l:${norm(label)}`)
  for (const p of planned) {
    const k = keyOf(p.material_id, p.label)
    const r = rows.get(k) ?? { key: k, label: p.label, planned: 0, used: 0, extra: 0, unplanned: false }
    r.planned += p.quantity
    rows.set(k, r)
  }
  for (const u of used) {
    let k = keyOf(u.material_id, u.label)
    // A quote line without a material link can still match by name.
    if (!rows.has(k) && u.material_id) {
      const byName = `l:${norm(u.label)}`
      if (rows.has(byName)) k = byName
    }
    const r = rows.get(k) ?? { key: k, label: u.label, planned: 0, used: 0, extra: 0, unplanned: true }
    r.used += u.quantity
    rows.set(k, r)
  }
  for (const r of rows.values()) {
    r.unplanned = r.planned === 0
    r.extra = Math.max(0, r.used - r.planned)
  }
  return [...rows.values()]
}
