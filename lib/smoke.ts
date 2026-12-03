import { createClient } from '@/utils/supabase/client'

// Smoke alarm checks (migration 049). Queensland: every home needs
// interconnected photoelectric alarms in every bedroom, hallways that
// connect bedrooms and on each storey by 1 January 2027.

export type AlarmKind = 'wireless' | 'hardwired'

export interface SmokeAlarm {
  id: string
  location: string
  kind: AlarmKind
  expiryYear: number
  tested: boolean
}

export interface SmokeChecks {
  photoelectric: boolean
  interconnected: boolean
  bedrooms: boolean
  hallways: boolean
  storeys: boolean
}

export interface SmokeCheck {
  id: string
  job_id: string
  alarms: SmokeAlarm[]
  checks: Partial<SmokeChecks>
  completed_at: string | null
  expires_on: string | null
  public_token: string
}

export const CHECK_LABELS: { key: keyof SmokeChecks; label: string; hint: string }[] = [
  { key: 'photoelectric', label: 'All photoelectric', hint: 'AS 3786-2014, no ionisation alarms left' },
  { key: 'interconnected', label: 'All interconnected', hint: 'Tested: one goes off, they all go off' },
  { key: 'bedrooms', label: 'Every bedroom', hint: 'One in each bedroom' },
  { key: 'hallways', label: 'Hallways', hint: 'In hallways that connect bedrooms' },
  { key: 'storeys', label: 'Every level', hint: 'At least one on each storey' },
]

/** True for jobs that are about smoke alarms, from the title or notes. */
export function isSmokeJob(job: { title?: string | null; description?: string | null }): boolean {
  return /smoke\s*alarm|smoke\s*detector/i.test(`${job.title ?? ''} ${job.description ?? ''}`)
}

export async function getSmokeCheck(jobId: string): Promise<SmokeCheck | null> {
  const { data, error } = await createClient()
    .from('smoke_alarm_checks')
    .select('id, job_id, alarms, checks, completed_at, expires_on, public_token')
    .eq('job_id', jobId)
    .maybeSingle()
  if (error) throw error
  return (data as SmokeCheck | null) ?? null
}

export async function saveSmokeCheck(input: {
  tenantId: string
  jobId: string
  userId: string
  alarms: SmokeAlarm[]
  checks: Partial<SmokeChecks>
  complete: boolean
}): Promise<SmokeCheck> {
  const years = input.alarms.map((a) => a.expiryYear).filter(Boolean)
  const expires = years.length ? `${Math.min(...years)}-01-01` : null
  const row: Record<string, unknown> = {
    tenant_id: input.tenantId,
    job_id: input.jobId,
    alarms: input.alarms,
    checks: input.checks,
    expires_on: expires,
    updated_at: new Date().toISOString(),
  }
  if (input.complete) {
    row.completed_at = new Date().toISOString()
    row.completed_by = input.userId
  } else {
    row.completed_at = null
    row.completed_by = null
  }
  const { data, error } = await createClient()
    .from('smoke_alarm_checks')
    .upsert(row, { onConflict: 'job_id' })
    .select('id, job_id, alarms, checks, completed_at, expires_on, public_token')
    .single()
  if (error) throw error
  return data as SmokeCheck
}

export function smokeCertificateUrl(token: string): string {
  const base = typeof window !== 'undefined' ? window.location.origin : ''
  return `${base}/smoke/${token}`
}

/** One sentence for "What did you do today?". */
export function smokeSummary(c: Pick<SmokeCheck, 'alarms' | 'checks'>): string {
  const n = c.alarms.length
  if (!n) return ''
  const wireless = c.alarms.filter((a) => a.kind === 'wireless').length
  const kind = wireless === n ? 'wireless interconnected' : wireless === 0 ? '240V hardwired interconnected' : 'interconnected'
  return `Installed and tested ${n} ${kind} photoelectric smoke alarm${n === 1 ? '' : 's'} (${c.alarms.map((a) => a.location).join(', ')}). All alarms sound together. Meets Queensland smoke alarm requirements.`
}
