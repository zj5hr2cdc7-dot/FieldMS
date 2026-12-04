/**
 * Server-only: yearly smoke alarm check reminders (switch-on feature).
 *
 * 11 months after a smoke alarm check was completed, the customer gets one
 * text (or email) from the business saying the next yearly check is due and
 * to call to book. reminder_log makes it send once per check.
 */
import { createAdminClient } from '@/utils/supabase/admin'
import { deliverToCustomer, anyDelivered } from '@/lib/notifications'
import { claim, release } from '@/lib/reminders'

const DAY = 86_400_000

export async function runRebookReminders(now = new Date()): Promise<{ sent: number; failed: number }> {
  const admin = createAdminClient()
  const { data: settings } = await admin.from('tenant_reminder_settings').select('tenant_id').eq('rebook_reminders', true)
  const tenantIds = (settings ?? []).map((s) => s.tenant_id as string)
  if (!tenantIds.length) return { sent: 0, failed: 0 }

  // Checks finished 335–365 days ago (a 30-day window so a missed cron day
  // still catches them).
  const from = new Date(now.getTime() - 365 * DAY).toISOString()
  const to = new Date(now.getTime() - 335 * DAY).toISOString()
  const { data: checks } = await admin
    .from('smoke_alarm_checks')
    .select('id, tenant_id, completed_at, job:jobs(customer_name, customer_phone, customer_email, customer_address)')
    .in('tenant_id', tenantIds)
    .not('completed_at', 'is', null)
    .gte('completed_at', from)
    .lte('completed_at', to)

  let sent = 0
  let failed = 0
  const businesses = new Map<string, { name: string; phone: string | null }>()
  for (const c of checks ?? []) {
    const job = (Array.isArray(c.job) ? c.job[0] : c.job) as { customer_name: string | null; customer_phone: string | null; customer_email: string | null; customer_address: string | null } | null
    if (!job || (!job.customer_phone && !job.customer_email)) continue
    const fresh = await claim(admin, { tenant_id: c.tenant_id, kind: 'rebook', entity_id: c.id, step: 1, sent_to: job.customer_phone || job.customer_email || '' })
    if (!fresh) continue
    if (!businesses.has(c.tenant_id)) {
      const [{ data: t }, { data: b }] = await Promise.all([
        admin.from('tenants').select('name, phone').eq('id', c.tenant_id).single(),
        admin.from('tenant_branding').select('trading_name').eq('tenant_id', c.tenant_id).maybeSingle(),
      ])
      businesses.set(c.tenant_id, { name: b?.trading_name || t?.name || 'Your electrician', phone: t?.phone ?? null })
    }
    const biz = businesses.get(c.tenant_id)!
    const first = (job.customer_name ?? '').trim().split(/\s+/)[0]
    const where = job.customer_address ? ` at ${job.customer_address}` : ''
    const call = biz.phone ? ` Call ${biz.phone} to book.` : ' Reply to book a time.'
    const text = `Hi${first ? ' ' + first : ''}, it's nearly a year since ${biz.name} checked the smoke alarms${where}. Your yearly check is due soon.${call}`
    try {
      const delivery = await deliverToCustomer({
        tenantId: c.tenant_id,
        businessName: biz.name,
        customerPhone: job.customer_phone,
        customerEmail: job.customer_email,
        subject: 'Your yearly smoke alarm check is due',
        text,
        html: `<p>${text.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</p>`,
      })
      if (anyDelivered(delivery)) sent++
      else { failed++; await release(admin, 'rebook', c.id, 1) }
    } catch {
      failed++
      await release(admin, 'rebook', c.id, 1)
    }
  }
  return { sent, failed }
}
