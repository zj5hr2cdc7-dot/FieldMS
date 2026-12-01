/**
 * Server-only: emails FieldMS sends to its own customers (workspace owners),
 * as opposed to lib/reminders.ts, which sends on a business's behalf to
 * their customers.
 *
 *   Welcome      once, the first daily run after a workspace is created
 *                (workspaces older than 2 days never get one).
 *   Trial        7 days left, 2 days left, and the day after it ended,
 *                only while the workspace has no paid plan.
 *
 * Runs from the daily cron (/api/cron/reminders). reminder_log's unique key
 * (kind, entity_id, step) with entity_id = tenant id means each email goes
 * once per workspace, even if the cron runs twice.
 */
import { createAdminClient } from '@/utils/supabase/admin'
import { SITE_URL } from '@/lib/seo'
import { SUPPORT_EMAIL } from '@/lib/business'
import { PLAN_CARDS, GST_LABEL } from '@/lib/plans-public'
import { claim, ownerContacts, release, sender } from '@/lib/reminders'

type Admin = ReturnType<typeof createAdminClient>
const DAY = 86_400_000

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export interface LifecycleResult {
  welcome: number
  trial: number
  skipped: string[]
}

/** A plain, personal-looking email: no marketing template, one button. */
function layout(paragraphs: string[], button?: { label: string; href: string }, footer?: string): string {
  const body = paragraphs.map((p) => `<p style="margin:0 0 14px">${p}</p>`).join('')
  const btn = button
    ? `<p style="margin:20px 0"><a href="${esc(button.href)}" style="display:inline-block;background:#0F1E3D;color:#fff;text-decoration:none;font-weight:600;padding:11px 18px;border-radius:8px">${esc(button.label)}</a></p>`
    : ''
  const foot = footer ? `<p style="margin:24px 0 0;color:#64748B;font-size:13px">${footer}</p>` : ''
  return `<div style="font:15px/1.55 -apple-system,Segoe UI,Roboto,sans-serif;color:#0F172A;max-width:560px">${body}${btn}${foot}</div>`
}

const toText = (paragraphs: string[], button?: { label: string; href: string }) =>
  [...paragraphs.map((p) => p.replace(/<[^>]+>/g, '')), ...(button ? [`${button.label}: ${button.href}`] : [])].join('\n\n')

function welcomeEmail(firstName: string | null) {
  const bookUrl = process.env.SETUP_CALL_URL
  const hi = firstName ? `G'day ${esc(firstName)},` : "G'day,"
  const paras = [
    hi,
    "Thanks for giving FieldMS a go. I'm Jack. I built FieldMS here in Queensland so sparkies can get their evenings back from paperwork.",
    'Three things worth doing in your first week:',
    '1. Add the sample job from your dashboard and send its quote to yourself, so you see exactly what your customers get.<br>2. Add your logo and licence number under Settings, so your certificates and invoices look like yours.<br>3. Invite your crew. There is no per-user charge, so add everyone.',
    bookUrl
      ? `If you'd rather I set it up with you, <a href="${esc(bookUrl)}">book a free 15-minute setup call</a>. I'll bring your customers and price list across while we talk.`
      : "If you'd rather I set it up with you, just reply to this email and we'll find a time for a quick call.",
    'Any problem at all, reply here. It comes straight to me.',
    'Jack',
  ]
  const button = { label: 'Open FieldMS', href: `${SITE_URL}/dashboard` }
  return {
    subject: 'Welcome to FieldMS',
    html: layout(paras, button, `FieldMS · ${SUPPORT_EMAIL}`),
    text: toText(paras, button),
  }
}

function trialEmail(step: 7 | 2 | 0, businessName: string, endsAt: Date) {
  const plan = PLAN_CARDS[0]
  const endDate = endsAt.toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Australia/Brisbane' })
  const button = { label: 'Choose a plan', href: `${SITE_URL}/dashboard/plan` }
  const priceLine = `${plan.label} is $${plan.monthly} a month (${GST_LABEL}) for your whole crew, with no lock-in. Your card isn't charged until the trial ends.`
  const content: Record<typeof step, { subject: string; paras: string[] }> = {
    7: {
      subject: 'Your FieldMS trial has a week left',
      paras: [
        `Your free trial for ${esc(businessName)} ends on ${endDate}.`,
        'To keep everything running without a break, choose a plan before then. Your jobs, customers, quotes and certificates all stay exactly as they are.',
        priceLine,
        "Not sure yet? Reply and tell me what's missing. I'd rather fix it than lose you.",
        'Jack',
      ],
    },
    2: {
      subject: 'Your FieldMS trial ends in 2 days',
      paras: [
        `Your free trial for ${esc(businessName)} ends on ${endDate}. After that your crew can't open jobs until a plan is chosen.`,
        priceLine,
        'It takes about a minute.',
        'Jack',
      ],
    },
    0: {
      subject: 'Your FieldMS trial has ended',
      paras: [
        `Your free trial for ${esc(businessName)} has ended, so FieldMS is paused for your team.`,
        "Nothing has been deleted. Choose a plan and everything is back straight away, exactly where you left it.",
        priceLine.replace(" Your card isn't charged until the trial ends.", ''),
        "If FieldMS wasn't right for you, I'd really value a one-line reply saying why.",
        'Jack',
      ],
    },
  }
  const c = content[step]
  return { subject: c.subject, html: layout(c.paras, button, `FieldMS · ${SUPPORT_EMAIL}`), text: toText(c.paras, button) }
}

async function sendOnce(
  admin: Admin,
  send: NonNullable<ReturnType<typeof sender>>,
  opts: { tenantId: string; kind: 'welcome' | 'trial'; step: number; to: string; subject: string; html: string; text: string },
): Promise<boolean> {
  const claimed = await claim(admin, { tenant_id: opts.tenantId, kind: opts.kind, entity_id: opts.tenantId, step: opts.step, sent_to: opts.to })
  if (!claimed) return false
  try {
    await send({ fromName: 'Jack from FieldMS', to: opts.to, replyTo: SUPPORT_EMAIL, subject: opts.subject, html: opts.html, text: opts.text })
    return true
  } catch (err) {
    await release(admin, opts.kind, opts.tenantId, opts.step)
    throw err
  }
}

export async function runLifecycleEmails(now = new Date()): Promise<LifecycleResult> {
  const result: LifecycleResult = { welcome: 0, trial: 0, skipped: [] }
  const send = sender()
  if (!send) {
    result.skipped.push('RESEND_API_KEY not set: no lifecycle emails sent')
    return result
  }
  const admin = createAdminClient()

  // Workspaces created in the last 2 days (welcome: the cron is daily, so
  // this catches every new one without emailing older workspaces) or whose trial ends
  // within 7 days or ended within the last 3 (trial).
  const since = new Date(now.getTime() - 2 * DAY).toISOString()
  const trialFrom = new Date(now.getTime() - 3 * DAY).toISOString()
  const trialTo = new Date(now.getTime() + 7 * DAY).toISOString()

  const [{ data: fresh }, { data: ending }, { data: paid }] = await Promise.all([
    admin.from('tenants').select('id, name, created_at').gte('created_at', since),
    admin.from('tenants').select('id, name, trial_ends_at').gte('trial_ends_at', trialFrom).lte('trial_ends_at', trialTo),
    admin.from('tenant_subscriptions').select('tenant_id, status').in('status', ['active', 'trialing', 'past_due']),
  ])
  const hasPlan = new Set((paid ?? []).map((p) => p.tenant_id as string))
  const ids = [...new Set([...(fresh ?? []), ...(ending ?? [])].map((t) => t.id as string))]
  if (!ids.length) return result
  const owners = await ownerContacts(admin, ids)

  // First names for the welcome greeting.
  const { data: members } = await admin.from('tenant_members').select('tenant_id, user_id').in('tenant_id', ids).eq('role', 'owner')
  const userIds = [...new Set((members ?? []).map((m) => m.user_id as string))]
  const { data: profiles } = userIds.length
    ? await admin.from('profiles').select('id, email, full_name').in('id', userIds)
    : { data: [] as { id: string; email: string | null; full_name: string | null }[] }
  const firstNameByEmail = new Map(
    (profiles ?? []).filter((p) => p.email).map((p) => [p.email as string, (p.full_name ?? '').trim().split(/\s+/)[0] || null]),
  )

  for (const t of fresh ?? []) {
    for (const to of owners.get(t.id as string) ?? []) {
      try {
        const e = welcomeEmail(firstNameByEmail.get(to) ?? null)
        if (await sendOnce(admin, send, { tenantId: t.id as string, kind: 'welcome', step: 0, to, ...e })) result.welcome += 1
      } catch (err) {
        result.skipped.push(`welcome ${t.id}: ${err instanceof Error ? err.message : String(err)}`)
      }
      break // one welcome per workspace, to the first owner
    }
  }

  for (const t of ending ?? []) {
    const id = t.id as string
    if (hasPlan.has(id) || !t.trial_ends_at) continue
    const endsAt = new Date(t.trial_ends_at as string)
    const daysLeft = Math.ceil((endsAt.getTime() - now.getTime()) / DAY)
    const step: 7 | 2 | 0 | null = daysLeft <= 0 ? 0 : daysLeft <= 2 ? 2 : daysLeft <= 7 ? 7 : null
    if (step === null) continue
    // A later reminder makes the earlier ones pointless; claim them so they never go.
    if (step < 7) await claim(admin, { tenant_id: id, kind: 'trial', entity_id: id, step: 7, sent_to: 'superseded' }).catch(() => false)
    if (step < 2) await claim(admin, { tenant_id: id, kind: 'trial', entity_id: id, step: 2, sent_to: 'superseded' }).catch(() => false)
    const to = owners.get(id)?.[0]
    if (!to) continue
    try {
      const e = trialEmail(step, (t.name as string) || 'your business', endsAt)
      if (await sendOnce(admin, send, { tenantId: id, kind: 'trial', step, to, ...e })) result.trial += 1
    } catch (err) {
      result.skipped.push(`trial ${id}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  return result
}
