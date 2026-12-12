import { NextResponse } from 'next/server'
import { createAdminClient } from '@/utils/supabase/admin'
import { requireJobAccess } from '@/lib/authz'
import { deliverToCustomer, anyDelivered } from '@/lib/notifications'

export const runtime = 'nodejs'

/**
 * POST → emails the customer a job card: what was done, the parts used and
 * who signed it off. No prices (the invoice comes from the owner).
 */
export async function POST(_req: Request, { params }: { params: Promise<{ jobId: string }> }) {
  const { jobId } = await params
  const authz = await requireJobAccess(jobId)
  if (!authz.ok) return NextResponse.json({ error: authz.error }, { status: authz.status })
  const admin = createAdminClient()
  const { data: job } = await admin.from('jobs')
    .select('tenant_id, title, customer_name, customer_email, customer_address, work_completed, customer_signoff_name, customer_signed_at, updated_at, card_token')
    .eq('id', jobId).single()
  if (!job?.customer_email) return NextResponse.json({ sent: false, message: 'No customer email on this job' })
  const [{ data: used }, { data: tenant }, { data: branding }] = await Promise.all([
    admin.from('job_materials_used').select('label, quantity').eq('job_id', jobId),
    admin.from('tenants').select('name, phone, abn').eq('id', job.tenant_id).single(),
    admin.from('tenant_branding').select('trading_name, electrical_license, license_number').eq('tenant_id', job.tenant_id).maybeSingle(),
  ])
  const business = branding?.trading_name || tenant?.name || 'Your electrician'
  const licence = branding?.electrical_license || branding?.license_number
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const date = new Date(job.customer_signed_at ?? job.updated_at ?? Date.now()).toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Australia/Brisbane' })
  const first = (job.customer_name ?? '').trim().split(/\s+/)[0]
  const parts = (used ?? []).map((u) => `${Number(u.quantity)} × ${u.label}`)
  const text = [
    `Hi${first ? ' ' + first : ''}, here's your job card from ${business}.`,
    `Job: ${job.title}`, job.customer_address ? `Address: ${job.customer_address}` : '', `Date: ${date}`,
    job.work_completed ? `\nWork completed:\n${job.work_completed}` : '',
    parts.length ? `\nParts used:\n${parts.join('\n')}` : '',
    job.customer_signoff_name ? `\nSigned off by ${job.customer_signoff_name}.` : '',
    job.card_token ? `\nView or print it: ${(process.env.NEXT_PUBLIC_SITE_URL || 'https://fieldms.com.au')}/job-card/${job.card_token}` : '',
    `\nThanks, ${business}${tenant?.phone ? ` · ${tenant.phone}` : ''}`,
  ].filter(Boolean).join('\n')
  const html = `
    <div style="font-family:-apple-system,Segoe UI,Arial,sans-serif;max-width:560px;color:#0f172a">
      <p style="font-size:18px;font-weight:800;margin:0">${esc(business)}</p>
      <p style="color:#64748b;font-size:13px;margin:2px 0 16px">${[tenant?.abn ? `ABN ${tenant.abn}` : '', licence ? `Licence ${licence}` : '', tenant?.phone ?? ''].filter(Boolean).map(esc).join(' · ')}</p>
      <p style="font-size:16px;font-weight:700;margin:0 0 8px">Job card</p>
      <p style="margin:0">${esc(job.title)}</p>
      ${job.customer_address ? `<p style="margin:0;color:#475569">${esc(job.customer_address)}</p>` : ''}
      <p style="margin:0 0 14px;color:#475569">${esc(date)}</p>
      ${job.work_completed ? `<p style="font-weight:700;margin:12px 0 4px">Work completed</p><p style="white-space:pre-wrap;margin:0">${esc(job.work_completed)}</p>` : ''}
      ${parts.length ? `<p style="font-weight:700;margin:14px 0 4px">Parts used</p><ul style="margin:0;padding-left:18px">${parts.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}
      ${job.customer_signoff_name ? `<p style="margin:14px 0 0;color:#166534">Signed off by ${esc(job.customer_signoff_name)}.</p>` : ''}
      ${job.card_token ? `<p style="margin:14px 0 0"><a href="${process.env.NEXT_PUBLIC_SITE_URL || 'https://fieldms.com.au'}/job-card/${job.card_token}">View or print your job card</a></p>` : ''}
      <p style="margin:18px 0 0;color:#64748b;font-size:13px">Thanks for choosing ${esc(business)}.</p>
    </div>`
  try {
    const out = await deliverToCustomer({ tenantId: job.tenant_id, businessName: business, customerPhone: null, customerEmail: job.customer_email, subject: `Job card: ${job.title}`, text, html })
    return NextResponse.json({ sent: anyDelivered(out) })
  } catch (err) {
    return NextResponse.json({ sent: false, message: err instanceof Error ? err.message : 'Could not send' }, { status: 500 })
  }
}
