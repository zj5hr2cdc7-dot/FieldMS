'use client'

// Money on a phone: what to invoice, who owes you, what came in this
// month. Every row opens Get paid for that job.

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useAuthContext } from '@/context/AuthContext'
import { createClient } from '@/utils/supabase/client'

type JobRow = { id: string; title: string; customer_name: string | null; updated_at: string; sheet_confirmed_at: string | null }
type InvRow = { id: string; job_id: string; invoice_number: string | null; kind?: string; status: string; total_inc_gst: number; amount_paid: number; sent_at: string | null; issued_at: string | null; updated_at: string }

const money = (n: number) => n.toLocaleString('en-AU', { style: 'currency', currency: 'AUD', maximumFractionDigits: 0 })
const daysAgo = (iso: string | null) => {
  if (!iso) return ''
  const d = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000)
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`
}

export default function MoneyPhone() {
  const { currentTenant } = useAuthContext()
  const [jobs, setJobs] = useState<JobRow[]>([])
  const [invoices, setInvoices] = useState<InvRow[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!currentTenant) return
    const db = createClient()
    let alive = true
    Promise.all([
      db.from('jobs').select('id, title, customer_name, updated_at, sheet_confirmed_at').eq('tenant_id', currentTenant.id).eq('status', 'completed').order('updated_at', { ascending: false }).limit(100),
      db.from('job_invoices').select('id, job_id, invoice_number, kind, status, total_inc_gst, amount_paid, sent_at, issued_at, updated_at').eq('tenant_id', currentTenant.id).neq('status', 'void').order('created_at', { ascending: false }).limit(300),
    ]).then(([j, i]) => {
      if (!alive) return
      setJobs((j.data ?? []) as JobRow[])
      setInvoices(((i.data ?? []) as InvRow[]).map((r) => ({ ...r, total_inc_gst: Number(r.total_inc_gst), amount_paid: Number(r.amount_paid) })))
    }).finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [currentTenant])

  // A paid deposit doesn't mean the job has been invoiced.
  const invoicedJobs = new Set(invoices.filter((i) => i.status !== 'draft' && i.kind !== 'deposit').map((i) => i.job_id))
  const toCheck = jobs.filter((j) => !j.sheet_confirmed_at && !invoicedJobs.has(j.id))
  const toInvoice = jobs.filter((j) => j.sheet_confirmed_at && !invoicedJobs.has(j.id))
  const owing = invoices.filter((i) => ['sent', 'viewed', 'part_paid', 'overdue'].includes(i.status))
  const jobName = new Map(jobs.map((j) => [j.id, j.customer_name || j.title]))
  const owingTotal = owing.reduce((s, i) => s + i.total_inc_gst - i.amount_paid, 0)
  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime()
  const paidThisMonth = invoices
    .filter((i) => (i.status === 'paid' || i.status === 'part_paid') && new Date(i.updated_at).getTime() >= monthStart)
    .reduce((s, i) => s + i.amount_paid, 0)

  const Row = ({ href, title, sub, right, tone }: { href: string; title: string; sub: string; right: string; tone?: string }) => (
    <Link href={href} className="flex min-h-[64px] items-center gap-3 border-b border-slate-100 px-4 py-3 last:border-b-0 active:bg-slate-50">
      <span className="min-w-0 flex-1">
        <span className="block truncate text-base font-bold text-slate-900">{title}</span>
        <span className="block truncate text-sm text-slate-500">{sub}</span>
      </span>
      <span className={`shrink-0 text-[15px] font-bold ${tone ?? 'text-slate-900'}`}>{right}</span>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#9CA3AF" strokeWidth="2.2" strokeLinecap="round" aria-hidden><path d="M9 6l6 6-6 6" /></svg>
    </Link>
  )

  return (
    <div className="pb-6 pt-1 text-slate-900">
      <h1 className="px-1 text-[28px] font-extrabold tracking-tight">Money</h1>

      <div className="mt-3 grid grid-cols-2 gap-2">
        <div className="rounded-[18px] border border-amber-200 bg-amber-50 p-3.5">
          <p className="text-xs font-bold uppercase tracking-wider text-amber-800">Owed to you</p>
          <p className="mt-1 text-2xl font-extrabold">{loading ? '…' : money(owingTotal)}</p>
        </div>
        <div className="rounded-[18px] border border-green-200 bg-green-50 p-3.5">
          <p className="text-xs font-bold uppercase tracking-wider text-green-800">Paid this month</p>
          <p className="mt-1 text-2xl font-extrabold">{loading ? '…' : money(paidThisMonth)}</p>
        </div>
      </div>

      {toCheck.length > 0 && (
        <>
          <p className="mx-1 mb-2 mt-5 text-[13px] font-bold uppercase tracking-wider text-amber-700">Job sheets to check</p>
          <div className="overflow-hidden rounded-[18px] border border-amber-200 bg-white">
            {toCheck.slice(0, 20).map((j) => (
              <Row key={j.id} href={`/dashboard/finish/${j.id}`} title={j.customer_name || j.title} sub={`${j.customer_name ? j.title + ' · ' : ''}finished ${daysAgo(j.updated_at)}`} right="Check" tone="text-amber-700" />
            ))}
          </div>
        </>
      )}

      <p className="mx-1 mb-2 mt-5 text-[13px] font-bold uppercase tracking-wider text-slate-500">Ready to invoice</p>
      <div className="overflow-hidden rounded-[18px] border border-slate-200 bg-white">
        {loading ? <div className="h-16 animate-pulse bg-slate-50" /> : toInvoice.length === 0 ? (
          <p className="px-4 py-4 text-sm text-slate-500">Nothing waiting. Checked job sheets show up here.</p>
        ) : toInvoice.slice(0, 20).map((j) => (
          <Row key={j.id} href={`/dashboard/finish/${j.id}`} title={j.customer_name || j.title} sub={`${j.customer_name ? j.title + ' · ' : ''}done ${daysAgo(j.updated_at)}`} right="Invoice" tone="text-[#15803D]" />
        ))}
      </div>

      <p className="mx-1 mb-2 mt-5 text-[13px] font-bold uppercase tracking-wider text-slate-500">Waiting to be paid</p>
      <div className="overflow-hidden rounded-[18px] border border-slate-200 bg-white">
        {loading ? <div className="h-16 animate-pulse bg-slate-50" /> : owing.length === 0 ? (
          <p className="px-4 py-4 text-sm text-slate-500">Nobody owes you anything right now.</p>
        ) : owing.map((i) => (
          <Row key={i.id} href={`/dashboard/finish/${i.job_id}`} title={jobName.get(i.job_id) ?? i.invoice_number ?? 'Invoice'}
            sub={`${i.invoice_number ?? 'Invoice'} · sent ${daysAgo(i.sent_at ?? i.issued_at)}`}
            right={money(i.total_inc_gst - i.amount_paid)} tone={i.status === 'overdue' ? 'text-red-600' : undefined} />
        ))}
      </div>

      <Link href="/dashboard/billing?job=" className="mt-5 block text-center text-sm font-semibold text-slate-500">Open the full billing tools</Link>
    </div>
  )
}
