/**
 * Server-only: deposits on accepted quotes.
 *
 * When a customer accepts a quote that asks for a deposit, a deposit
 * invoice is raised on the job straight away (once), so the customer can
 * pay it by card from the quote page. The final invoice later takes off
 * whatever deposit was paid.
 */
import { createAdminClient } from '@/utils/supabase/admin'

type Admin = ReturnType<typeof createAdminClient>
const r2 = (n: number) => Math.round(n * 100) / 100

export interface DepositInvoice {
  token: string
  amount: number
  paid: boolean
}

/** The deposit invoice for a quote's job, if there is one. */
export async function findDeposit(admin: Admin, jobId: string | null): Promise<DepositInvoice | null> {
  if (!jobId) return null
  const { data } = await admin
    .from('job_invoices')
    .select('public_token, total_inc_gst, amount_paid, status')
    .eq('job_id', jobId)
    .eq('kind', 'deposit')
    .neq('status', 'void')
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle()
  if (!data) return null
  return {
    token: data.public_token as string,
    amount: Number(data.total_inc_gst),
    paid: data.status === 'paid' || Number(data.amount_paid) >= Number(data.total_inc_gst) - 0.009,
  }
}

/** Raises the deposit invoice for an accepted quote. Safe to call twice. */
export async function raiseDeposit(admin: Admin, estimate: { id: string; business_id: string; job_id: string | null; total: number | string; deposit_percent?: number | string | null }): Promise<DepositInvoice | null> {
  const pct = Number(estimate.deposit_percent) || 0
  if (pct <= 0 || !estimate.job_id) return null
  const { data: tenant } = await admin.from('tenants').select('deposits_enabled').eq('id', estimate.business_id).maybeSingle()
  if (!tenant?.deposits_enabled) return null
  const existing = await findDeposit(admin, estimate.job_id)
  if (existing) return existing

  const totalInc = r2((Number(estimate.total) * pct) / 100)
  if (totalInc < 1) return null
  const { data: job } = await admin.from('jobs').select('gst_rate').eq('id', estimate.job_id).maybeSingle()
  const rate = Number(job?.gst_rate ?? 10)
  const subtotal = r2(totalInc / (1 + rate / 100))
  const gst = r2(totalInc - subtotal)

  const { data: seq } = await admin.rpc('next_document_number', { p_tenant_id: estimate.business_id, p_prefix: 'INV' })
  const number = `INV-${new Date().getFullYear()}-${String(Number(seq) || 1).padStart(4, '0')}`

  const { data: inv, error } = await admin
    .from('job_invoices')
    .insert({
      tenant_id: estimate.business_id,
      job_id: estimate.job_id,
      invoice_number: number,
      kind: 'deposit',
      status: 'sent',
      subtotal_ex_gst: subtotal,
      gst_amount: gst,
      total_inc_gst: totalInc,
      discount: 0,
      notes: `Deposit (${pct}%) to secure your booking.`,
      due_date: new Date().toISOString().slice(0, 10),
      issued_at: new Date().toISOString(),
    })
    .select('id, public_token')
    .single()
  if (error || !inv) throw error ?? new Error('Could not raise the deposit')

  await admin.from('job_invoice_items').insert({
    invoice_id: inv.id,
    description: `Deposit (${pct}% of quoted total)`,
    quantity: 1,
    unit_price: subtotal,
    amount: subtotal,
    sort: 0,
  })
  return { token: inv.public_token as string, amount: totalInc, paid: false }
}
