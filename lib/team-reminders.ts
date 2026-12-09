/**
 * Server-only, run by the daily cron:
 *   - licences/tickets expiring within 30 days, and tools due for test and
 *     tag or calibration within 14 days: one email to the owner per item per
 *     due date
 *   - the Friday money summary (switch-on): what was invoiced and paid this
 *     week and who still owes, texted to the business phone and emailed
 */
import { createAdminClient } from '@/utils/supabase/admin'
import { claim, ownerContacts, release, sender } from '@/lib/reminders'
import { deliverToCustomer } from '@/lib/notifications'

const DAY = 86_400_000
const TZ = 'Australia/Brisbane'
const ymd = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: TZ })
const money = (n: number) => n.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' })
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')

export async function runExpiryReminders(now = new Date()): Promise<{ sent: number }> {
  const send = sender()
  if (!send) return { sent: 0 }
  const admin = createAdminClient()
  const today = ymd(now)
  const in30 = ymd(new Date(now.getTime() + 30 * DAY))
  const in14 = ymd(new Date(now.getTime() + 14 * DAY))
  const [{ data: tickets }, { data: tools }] = await Promise.all([
    admin.from('staff_tickets').select('id, tenant_id, person_name, kind, expires_on').not('expires_on', 'is', null).lte('expires_on', in30),
    admin.from('tool_register').select('id, tenant_id, name, test_due, calibration_due').or(`test_due.lte.${in14},calibration_due.lte.${in14}`),
  ])
  const items = new Map<string, { kind: 'ticket' | 'tool'; id: string; step: number; line: string }[]>()
  const push = (tenant: string, v: { kind: 'ticket' | 'tool'; id: string; step: number; line: string }) => items.set(tenant, [...(items.get(tenant) ?? []), v])
  const step = (date: string) => Number(date.replace(/-/g, ''))
  for (const t of tickets ?? []) {
    const past = (t.expires_on as string) < today
    push(t.tenant_id, { kind: 'ticket', id: t.id, step: step(t.expires_on as string), line: `${t.person_name}: ${t.kind} ${past ? 'expired' : 'expires'} ${t.expires_on}` })
  }
  for (const t of tools ?? []) {
    for (const [what, date] of [['test and tag', t.test_due], ['calibration', t.calibration_due]] as const) {
      if (date && date <= in14) push(t.tenant_id, { kind: 'tool', id: t.id, step: step(date) + (what === 'calibration' ? 1 : 0), line: `${t.name}: ${what} ${date < today ? 'overdue since' : 'due'} ${date}` })
    }
  }
  if (!items.size) return { sent: 0 }
  const contacts = await ownerContacts(admin, [...items.keys()])
  const site = process.env.NEXT_PUBLIC_SITE_URL || 'https://fieldms.com.au'
  let sent = 0
  for (const [tenant, list] of items) {
    const to = contacts.get(tenant)?.[0]
    if (!to) continue
    const fresh: typeof list = []
    for (const it of list) if (await claim(admin, { tenant_id: tenant, kind: it.kind, entity_id: it.id, step: it.step, sent_to: to })) fresh.push(it)
    if (!fresh.length) continue
    try {
      await send({
        fromName: 'FieldMS', to,
        subject: `${fresh.length} licence${fresh.length === 1 ? '' : 's'}, ticket${fresh.length === 1 ? '' : 's'} or tool${fresh.length === 1 ? '' : 's'} due soon`,
        text: `${fresh.map((f) => f.line).join('\n')}\n\nSafety register: ${site}/field/register`,
        html: `<ul>${fresh.map((f) => `<li>${esc(f.line)}</li>`).join('')}</ul><p><a href="${site}/field/register">Open the safety register</a></p>`,
      })
      sent++
    } catch {
      for (const it of fresh) await release(admin, it.kind, it.id, it.step)
    }
  }
  return { sent }
}

/** Fridays (Brisbane time): the week's money for owners who switched it on. */
export async function runWeeklySummary(now = new Date()): Promise<{ sent: number }> {
  const weekday = now.toLocaleDateString('en-AU', { timeZone: TZ, weekday: 'long' })
  if (weekday !== 'Friday') return { sent: 0 }
  const admin = createAdminClient()
  const { data: on } = await admin.from('tenant_reminder_settings').select('tenant_id').eq('weekly_summary', true)
  const ids = (on ?? []).map((r) => r.tenant_id as string)
  if (!ids.length) return { sent: 0 }
  const since = new Date(now.getTime() - 7 * DAY).toISOString()
  const week = Math.floor(now.getTime() / (7 * DAY))
  const contacts = await ownerContacts(admin, ids)
  let sent = 0
  for (const tenantId of ids) {
    const [{ data: tenant }, { data: issued }, { data: payments }, { data: owing }] = await Promise.all([
      admin.from('tenants').select('name, phone').eq('id', tenantId).single(),
      admin.from('job_invoices').select('total_inc_gst').eq('tenant_id', tenantId).neq('status', 'void').neq('status', 'draft').gte('issued_at', since),
      admin.from('job_payments').select('amount').eq('tenant_id', tenantId).gte('created_at', since),
      admin.from('job_invoices').select('total_inc_gst, amount_paid, job:jobs(customer_name)').eq('tenant_id', tenantId).in('status', ['sent', 'viewed', 'part_paid', 'overdue']),
    ])
    const invoiced = (issued ?? []).reduce((t, r) => t + Number(r.total_inc_gst), 0)
    const paid = (payments ?? []).reduce((t, r) => t + Number(r.amount), 0)
    const owed = (owing ?? []).map((r) => ({ who: ((Array.isArray(r.job) ? r.job[0] : r.job) as { customer_name?: string } | null)?.customer_name || 'A customer', amt: Number(r.total_inc_gst) - Number(r.amount_paid || 0) }))
      .filter((o) => o.amt > 0.5).sort((a, b) => b.amt - a.amt)
    const owedTotal = owed.reduce((t, o) => t + o.amt, 0)
    const text = `Your week: ${money(invoiced)} invoiced, ${money(paid)} paid. ${owed.length ? `${money(owedTotal)} still owed${owed.length ? ` (${owed.slice(0, 3).map((o) => `${o.who.split(' ')[0]} ${money(o.amt)}`).join(', ')}${owed.length > 3 ? ', …' : ''})` : ''}. Tap Money in FieldMS to chase.` : 'Nobody owes you. Nice work.'}`
    const email = contacts.get(tenantId)?.[0] ?? null
    if (!(await claim(admin, { tenant_id: tenantId, kind: 'weekly', entity_id: tenantId, step: week, sent_to: email ?? tenant?.phone ?? '' }))) continue
    try {
      await deliverToCustomer({ tenantId, businessName: 'FieldMS', customerPhone: tenant?.phone ?? null, customerEmail: email, subject: 'Your week in FieldMS', text, html: `<p>${esc(text)}</p>` })
      sent++
    } catch {
      await release(admin, 'weekly', tenantId, week)
    }
  }
  return { sent }
}
