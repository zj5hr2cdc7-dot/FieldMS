/**
 * Server-only: messages to the customer about a booked visit.
 *
 *   Booking confirmation  sent when the job is booked (if the owner leaves
 *                         the tick on).
 *   Day-before reminder   sent by the daily cron for jobs due tomorrow.
 *
 * Both go through notifications' deliverToCustomer, so texts count against
 * the plan's SMS allowance and fall back to email. They carry the
 * business's name, never FieldMS. reminder_log makes each one send once.
 */
import { createAdminClient } from '@/utils/supabase/admin'
import { deliverToCustomer, describeDelivery, anyDelivered, type DeliveryResult } from '@/lib/notifications'
import { claim, release } from '@/lib/reminders'

type Admin = ReturnType<typeof createAdminClient>
const TZ = 'Australia/Brisbane'

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export interface VisitJob {
  id: string
  tenant_id: string
  title: string
  due_date: string | null
  scheduled_start: string | null
  arrival_window?: string | null
  customer_name: string | null
  customer_phone: string | null
  customer_email: string | null
  customer_address: string | null
}

/** "in the morning" / "at 9:00am" / "" */
export function visitTime(job: Pick<VisitJob, 'scheduled_start' | 'arrival_window'>): string {
  if (job.arrival_window === 'morning') return 'in the morning'
  if (job.arrival_window === 'afternoon') return 'in the afternoon'
  if (job.scheduled_start) {
    const [h, m] = job.scheduled_start.split(':').map(Number)
    return `at ${h % 12 || 12}:${String(m || 0).padStart(2, '0')}${h < 12 ? 'am' : 'pm'}`
  }
  return ''
}

/** "Thursday 4 December, in the morning" / "Thursday 4 December at 9:00am". */
export function visitWhen(job: Pick<VisitJob, 'due_date' | 'scheduled_start' | 'arrival_window'>): string {
  if (!job.due_date) return 'soon'
  const day = new Date(job.due_date.slice(0, 10) + 'T12:00:00').toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long' })
  const t = visitTime(job)
  return t.startsWith('in ') ? `${day}, ${t}` : t ? `${day} ${t}` : day
}

async function businessFor(admin: Admin, tenantId: string) {
  const [{ data: tenant }, { data: branding }] = await Promise.all([
    admin.from('tenants').select('name, phone').eq('id', tenantId).single(),
    admin.from('tenant_branding').select('trading_name').eq('tenant_id', tenantId).maybeSingle(),
  ])
  return { name: branding?.trading_name || tenant?.name || 'Your electrician', phone: tenant?.phone ?? null }
}

function compose(kind: 'booking' | 'visit', job: VisitJob, business: { name: string; phone: string | null }) {
  const first = (job.customer_name ?? '').trim().split(/\s+/)[0]
  const hi = first ? `Hi ${first}, ` : 'Hi, '
  const when = visitWhen(job)
  const call = business.phone ? ` Need to change it? Call ${business.phone}.` : ''
  const lead = kind === 'booking'
    ? `you're booked in with ${business.name} for ${job.title}, ${when}.`
    : `just a reminder ${business.name} is coming tomorrow${visitTime(job) ? ' ' + visitTime(job) : ''} for ${job.title}.`
  const text = `${hi}${lead}${call}`
  const subject = kind === 'booking' ? `Booked: ${job.title}, ${when}` : `Reminder: ${business.name} is coming tomorrow`
  const html = `<p>${esc(hi + lead)}</p>${job.customer_address ? `<p>Where: ${esc(job.customer_address)}</p>` : ''}${business.phone ? `<p>Need to change it? Call ${esc(business.phone)}.</p>` : ''}`
  return { subject, text, html }
}

/** Booking confirmation for one job. Sends at most once per job. */
export async function sendBookingConfirmation(jobId: string): Promise<{ sent: boolean; message: string; delivery?: DeliveryResult }> {
  const admin = createAdminClient()
  const { data: job } = await admin
    .from('jobs')
    .select('id, tenant_id, title, due_date, scheduled_start, arrival_window, customer_name, customer_phone, customer_email, customer_address')
    .eq('id', jobId)
    .single()
  if (!job) return { sent: false, message: 'Job not found' }
  if (!job.customer_phone && !job.customer_email) return { sent: false, message: 'No mobile or email for this customer' }

  const fresh = await claim(admin, { tenant_id: job.tenant_id, kind: 'booking', entity_id: job.id, step: 1, sent_to: job.customer_phone || job.customer_email })
  if (!fresh) return { sent: false, message: 'Confirmation already sent' }

  const business = await businessFor(admin, job.tenant_id)
  const msg = compose('booking', job as VisitJob, business)
  const delivery = await deliverToCustomer({
    tenantId: job.tenant_id,
    businessName: business.name,
    customerPhone: job.customer_phone,
    customerEmail: job.customer_email,
    ...msg,
  })
  if (!anyDelivered(delivery)) {
    await release(admin, 'booking', job.id, 1)
    return { sent: false, message: describeDelivery(delivery), delivery }
  }
  return { sent: true, message: describeDelivery(delivery), delivery }
}

/** Day-before reminders for every job due tomorrow (Brisbane time). */
export async function runVisitReminders(now = new Date()): Promise<{ sent: number; failed: number }> {
  const admin = createAdminClient()
  const tomorrow = new Date(now.getTime() + 86_400_000).toLocaleDateString('en-CA', { timeZone: TZ }) // YYYY-MM-DD

  const { data: jobs } = await admin
    .from('jobs')
    .select('id, tenant_id, title, due_date, scheduled_start, arrival_window, customer_name, customer_phone, customer_email, customer_address')
    .eq('status', 'open')
    .gte('due_date', tomorrow)
    .lt('due_date', tomorrow + 'T23:59:59.999')
  const list = ((jobs ?? []) as VisitJob[]).filter((j) => j.customer_phone || j.customer_email)
  if (!list.length) return { sent: 0, failed: 0 }

  const tenantIds = [...new Set(list.map((j) => j.tenant_id))]
  const { data: settings } = await admin.from('tenant_reminder_settings').select('tenant_id, visit_reminders').in('tenant_id', tenantIds)
  const off = new Set((settings ?? []).filter((s) => s.visit_reminders === false).map((s) => s.tenant_id))

  let sent = 0
  let failed = 0
  const businesses = new Map<string, { name: string; phone: string | null }>()
  for (const job of list) {
    if (off.has(job.tenant_id)) continue
    const fresh = await claim(admin, { tenant_id: job.tenant_id, kind: 'visit', entity_id: job.id, step: 1, sent_to: job.customer_phone || job.customer_email || '' })
    if (!fresh) continue
    if (!businesses.has(job.tenant_id)) businesses.set(job.tenant_id, await businessFor(admin, job.tenant_id))
    const business = businesses.get(job.tenant_id)!
    try {
      const delivery = await deliverToCustomer({
        tenantId: job.tenant_id,
        businessName: business.name,
        customerPhone: job.customer_phone,
        customerEmail: job.customer_email,
        ...compose('visit', job, business),
      })
      if (anyDelivered(delivery)) sent++
      else { failed++; await release(admin, 'visit', job.id, 1) }
    } catch {
      failed++
      await release(admin, 'visit', job.id, 1)
    }
  }
  return { sent, failed }
}

/** The owner unticked "send a confirmation": no confirmation, and no
 *  day-before reminder for this job either. */
export async function skipBookingMessages(jobId: string): Promise<void> {
  const admin = createAdminClient()
  const { data: job } = await admin.from('jobs').select('id, tenant_id').eq('id', jobId).single()
  if (!job) return
  for (const kind of ['booking', 'visit']) {
    await claim(admin, { tenant_id: job.tenant_id, kind, entity_id: job.id, step: 1, sent_to: 'skipped' })
  }
}
