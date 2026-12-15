'use client'

/* ============================================================
   Get paid. The owner's last step on a job, built for a phone:
   the invoice is drafted from the job (labour + materials ticked on
   site, at your buy price plus your markup), you check it, then send
   it, take a card on the spot, or leave it for tonight.
   Owner/manager only; the crew never reaches this page.
   ============================================================ */

import { createClient } from '@/utils/supabase/client'
import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { useAuthContext } from '@/context/AuthContext'
import { isOffice, normaliseRole } from '@/lib/roles'
import { getJob, updateJob } from '@/lib/jobs'
import { addNote, confirmJobSheet, listNotes, type JobNote } from '@/lib/job-notes'
import { getPhotosForJob } from '@/lib/photos'
import { getSmokeCheck, smokeCertificateUrl, type SmokeCheck } from '@/lib/smoke'
import MicButton from '@/components/MicButton'
import { compareGear, listPlanned, type PlannedItem } from '@/lib/planned-gear'
import { getTestSheetForJob, certificateUrl } from '@/lib/testsheets'
import { createInvoice, getInvoices, invoiceShareUrl, updateInvoiceStatus, applyInvoicePayment } from '@/lib/job-billing'
import { listPrices, listUsed } from '@/lib/materials'
import type { Job, JobTestSheet } from '@/types/database'
import type { JobInvoice } from '@/types/billing'

type Line = { key: string; description: string; quantity: number; unitPrice: number; cost: number }

const money = (n: number) => n.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' })
const MARKUP_KEY = 'fieldms.materialMarkup'

function readMarkup(): number {
  try {
    const raw = localStorage.getItem(MARKUP_KEY)
    if (raw === null || raw.trim() === '') return 20
    const v = Number(raw)
    return Number.isFinite(v) && v >= 0 ? v : 20
  } catch { return 20 }
}

export default function GetPaidPage() {
  const { jobId } = useParams<{ jobId: string }>()
  const router = useRouter()
  const { currentTenant, session, userRole } = useAuthContext()
  const office = isOffice(userRole)
  const isOwner = normaliseRole(userRole) === 'owner'

  const [job, setJob] = useState<(Job & { work_completed?: string | null; customer_signoff_name?: string | null; customer_signature?: string | null; customer_signed_at?: string | null; labour_hours?: number | null; card_token?: string | null }) | null>(null)
  const [sheet, setSheet] = useState<JobTestSheet | null>(null)
  const [invoice, setInvoice] = useState<JobInvoice | null>(null)
  const [lines, setLines] = useState<Line[]>([])
  const [missed, setMissed] = useState<{ description: string; quantity: number; why: string }[] | null>(null)
  const [checking, setChecking] = useState(false)
  const [markup, setMarkup] = useState(20)
  const [attachCert, setAttachCert] = useState(true)
  const [editing, setEditing] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [done, setDone] = useState<null | 'sent' | 'paid'>(null)
  const [notes, setNotes] = useState<JobNote[]>([])
  const [photoCount, setPhotoCount] = useState(0)
  const [usedList, setUsedList] = useState<{ id: string; label: string; quantity: number; material_id?: string | null }[]>([])
  const [workDraft, setWorkDraft] = useState('')
  const [sendBack, setSendBack] = useState<string | null>(null)
  const [smoke, setSmoke] = useState<SmokeCheck | null>(null)
  const [planned, setPlanned] = useState<PlannedItem[]>([])
  const [depositsPaid, setDepositsPaid] = useState<{ number: string; paid: number }[]>([])

  const load = useCallback(async () => {
    if (!currentTenant) return
    const m = readMarkup()
    setMarkup(m)
    const [j, s, inv, used, prices] = await Promise.all([
      getJob(jobId),
      getTestSheetForJob(jobId).catch(() => null),
      getInvoices(jobId).catch(() => [] as JobInvoice[]),
      listUsed(jobId).catch(() => []),
      listPrices(currentTenant.id).catch(() => new Map()),
    ])
    setUsedList(used.map((u) => ({ id: u.id, label: u.label, quantity: u.quantity, material_id: u.material_id })))
    setWorkDraft((j as { work_completed?: string | null } | null)?.work_completed ?? '')
    listNotes(jobId).then(setNotes).catch(() => setNotes([]))
    getPhotosForJob(jobId).then((p) => setPhotoCount(p.length)).catch(() => setPhotoCount(0))
    getSmokeCheck(jobId).then(setSmoke).catch(() => setSmoke(null))
    listPlanned(jobId).then(setPlanned).catch(() => setPlanned([]))
    setJob(j as typeof job)
    setSheet(s)
    // A deposit taken when the quote was accepted is not the job's invoice.
    const live = inv.find((i) => i.kind !== 'deposit' && i.status !== 'void' && i.status !== 'draft') ?? null
    setDepositsPaid(inv.filter((i) => i.kind === 'deposit' && i.status !== 'void' && Number(i.amount_paid) > 0)
      .map((i) => ({ number: i.invoice_number ?? 'deposit', paid: Number(i.amount_paid) })))
    setInvoice(live)
    if (j && !live) {
      const rate = Number(currentTenant.default_labour_rate ?? 0)
      // Hours confirmed at Review and finish beat the booking estimate.
      const hours = Number((j as { labour_hours?: number | null }).labour_hours ?? 0) || Number(j.estimated_hours ?? 0) || 1
      const draft: Line[] = [{ key: 'labour', description: 'Labour', quantity: hours, unitPrice: rate, cost: 0 }]
      for (const u of used) {
        const buy = u.material_id ? Number(prices.get(u.material_id)?.unit_cost ?? 0) : 0
        draft.push({
          key: u.id,
          description: u.label,
          quantity: u.quantity,
          unitPrice: Math.round(buy * (1 + m / 100) * 100) / 100,
          cost: buy,
        })
      }
      // Call-out or quote fee set when the job was booked.
      const fee = Number((j as { callout_fee?: number | null }).callout_fee ?? 0)
      if (fee > 0) draft.push({ key: 'callout', description: 'Call-out fee', quantity: 1, unitPrice: fee, cost: 0 })
      // Extra work signed off on site (variations) not yet invoiced.
      const { data: vars } = await createClient().from('job_variations')
        .select('id, variation_number, description, total_ex_gst, status, approved_by_name, invoiced_at')
        .eq('job_id', jobId).is('invoiced_at', null).in('status', ['approved', 'pending']).order('variation_number')
      for (const v of vars ?? []) {
        draft.push({
          key: `var:${v.id}`,
          description: `Extra work: ${v.description}${v.approved_by_name ? ` (approved on site by ${v.approved_by_name})` : ''}`,
          quantity: 1,
          unitPrice: Number(v.total_ex_gst) || 0,
          cost: 0,
        })
      }
      setLines(draft)
    }
  }, [jobId, currentTenant])

  useEffect(() => {
    let alive = true
    load().catch(() => {}).finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [load])

  const gstRate = Number(job?.gst_rate ?? 10)
  const totals = useMemo(() => {
    const ex = lines.reduce((s, l) => s + l.quantity * l.unitPrice, 0)
    const gst = Math.round(ex * gstRate) / 100
    const cost = lines.reduce((s, l) => s + l.quantity * l.cost, 0)
    const deposit = depositsPaid.reduce((t, d) => t + d.paid, 0)
    return { ex, gst, inc: ex + gst, margin: ex - cost, deposit, due: Math.max(0, ex + gst - deposit) }
  }, [lines, gstRate, depositsPaid])

  if (!office) {
    return <p className="px-6 py-16 text-center text-slate-500">The office looks after this job from here.</p>
  }
  if (loading) return <p className="py-16 text-center text-slate-400">Loading…</p>
  if (!job) return <p className="py-16 text-center text-slate-500">Job not found.</p>

  const certReady = sheet?.status === 'completed'
  const certLink = sheet && certReady ? certificateUrl(sheet) : null
  const first = (job.customer_name ?? '').split(' ')[0] || 'the customer'
  const missingPrices = lines.some((l) => l.unitPrice <= 0)

  const checkMissed = async () => {
    if (!job) return
    setChecking(true); setMissed(null)
    try {
      const res = await fetch(`/api/jobs/${job.id}/invoice-check`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lines: lines.map((l) => ({ description: l.key === 'labour' ? 'Labour' : l.description, quantity: l.quantity })) }),
      })
      const out = await res.json().catch(() => null)
      setMissed(res.ok ? (out?.missed ?? []) : [])
    } catch { setMissed([]) } finally { setChecking(false) }
  }
  const addMissed = (m: { description: string; quantity: number }) => {
    const key = `added-${Date.now()}`
    setLines((ls) => [...ls, { key, description: m.description, quantity: m.quantity, unitPrice: 0, cost: 0 }])
    setMissed((ms) => (ms ?? []).filter((x) => x !== m))
    setEditing(key)
  }
  const setLine = (key: string, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)))
  const changeMarkup = (m: number) => {
    setMarkup(m)
    try { localStorage.setItem(MARKUP_KEY, String(m)) } catch { /* private mode */ }
    setLines((ls) => ls.map((l) => (l.key === 'labour' || l.key === 'callout' || l.key.startsWith('var:') ? l : { ...l, unitPrice: Math.round(l.cost * (1 + m / 100) * 100) / 100 })))
  }

  const issue = async (): Promise<JobInvoice> => {
    if (invoice) return invoice
    if (!currentTenant || !session?.user) throw new Error('Not signed in')
    const inv = await createInvoice({
      tenantId: currentTenant.id,
      jobId: job.id,
      userId: session.user.id,
      actorName: session.profile?.full_name ?? null,
      kind: 'final',
      items: lines.filter((l) => l.quantity > 0).map((l) => ({
        description: l.key === 'labour' ? `Labour (${l.quantity} h)` : l.description,
        quantity: l.key === 'labour' ? 1 : l.quantity,
        unitPrice: l.key === 'labour' ? Math.round(l.quantity * l.unitPrice * 100) / 100 : l.unitPrice,
      })).concat(depositsPaid.map((d) => ({
        description: `Less deposit paid (${d.number})`,
        quantity: 1,
        unitPrice: -Math.round((d.paid / (1 + gstRate / 100)) * 100) / 100,
      }))),
      gstRate,
      dueDate: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
      notes: job.work_completed ?? null,
    })
    await updateInvoiceStatus(inv, 'sent', session.profile?.full_name ?? null)
    // Variations on this invoice are charged now: never charge them twice.
    const varIds = lines.filter((l) => l.key.startsWith('var:') && l.quantity > 0).map((l) => l.key.slice(4))
    if (varIds.length) {
      await createClient().from('job_variations').update({ invoiced_at: new Date().toISOString(), status: 'completed' }).in('id', varIds).then(() => {}, () => {})
    }
    const fresh = (await getInvoices(job.id)).find((i) => i.id === inv.id) ?? inv
    setInvoice(fresh)
    return fresh
  }

  const send = async () => {
    setBusy(true); setMsg(null)
    try {
      const inv = await issue()
      const link = invoiceShareUrl(inv)
      const text = [
        `Hi ${first}, thanks for having us. Here's your invoice${link ? `: ${link}` : '.'}`,
        attachCert && certLink ? `Your electrical safety certificate: ${certLink}` : null,
        smoke?.completed_at ? `Your smoke alarm compliance certificate: ${smokeCertificateUrl(smoke.public_token)}` : null,
        job.card_token ? `Your job card: ${window.location.origin}/job-card/${job.card_token}` : null,
        currentTenant?.payid ? `Pay by PayID: ${currentTenant.payid} (reference ${inv.invoice_number ?? ''})` : null,
      ].filter(Boolean).join('\n\n')
      if (navigator.share) {
        try { await navigator.share({ title: `Invoice ${inv.invoice_number ?? ''}`.trim(), text }) } catch { /* cancelled */ }
      } else {
        await navigator.clipboard.writeText(text)
        setMsg('Copied. Paste it into a text or email to the customer.')
      }
      setDone('sent')
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Could not create the invoice. Try again.')
    } finally { setBusy(false) }
  }

  const takeCard = async () => {
    setBusy(true); setMsg(null)
    try {
      const inv = await issue()
      const link = invoiceShareUrl(inv)
      if (link) window.open(link, '_blank')
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Could not open the payment page.')
    } finally { setBusy(false) }
  }

  const markPaid = async () => {
    if (!invoice) return
    setBusy(true)
    try {
      await applyInvoicePayment(invoice, Math.max(0, invoice.total_inc_gst - invoice.amount_paid))
      setDone('paid')
    } finally { setBusy(false) }
  }

  const owing = invoice ? Math.max(0, invoice.total_inc_gst - invoice.amount_paid) : 0
  const needsCheck = job.status === 'completed' && !job.sheet_confirmed_at && !invoice
  const gearExtras = planned.length
    ? compareGear(planned, usedList.map((u) => ({ id: u.id, job_id: job.id, material_id: (u as { material_id?: string | null }).material_id ?? null, label: u.label, code: null, quantity: u.quantity, unit: 'each', added_by: null, created_at: '' })))
        .filter((r) => r.unplanned || r.extra > 0)
    : []

  const confirmSheet = async () => {
    if (!session?.user) return
    if (!workDraft.trim()) { setMsg('Add what was done before confirming. It goes on the invoice.'); return }
    setBusy(true); setMsg(null)
    try {
      await confirmJobSheet(job.id, session.user.id, workDraft)
      setJob({ ...job, sheet_confirmed_at: new Date().toISOString(), work_completed: workDraft.trim() })
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Could not confirm. Try again.')
    } finally { setBusy(false) }
  }

  const reopenForChanges = async () => {
    if (!currentTenant || !session?.user) return
    setBusy(true); setMsg(null)
    try {
      if (sendBack?.trim()) await addNote(currentTenant.id, job.id, session.user.id, `Office: ${sendBack.trim()}`)
      await updateJob(job.id, { status: 'in_progress' })
      router.push('/dashboard')
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Could not send it back.')
    } finally { setBusy(false) }
  }

  return (
    <div className="mx-auto min-h-screen max-w-lg bg-[#F4F6F4] pb-10 text-slate-900">
      <div className="flex items-center justify-between px-4 pb-1 pt-4">
        <button type="button" onClick={() => router.push(`/field/jobs/${job.id}`)} aria-label="Back to job"
          className="flex h-11 w-11 items-center justify-center rounded-full border border-slate-200 bg-white">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M15 18l-6-6 6-6" /></svg>
        </button>
        <span className="truncate px-2 text-[13px] font-semibold text-slate-600">{job.customer_name || job.title}</span>
        <span className="rounded-full bg-[#16A34A] px-2.5 py-1.5 text-xs font-bold text-white">{job.status === 'completed' ? 'Done' : 'On site'}</span>
      </div>

      <div className="grid grid-cols-4 gap-1.5 px-5 pt-3">
        {['Head off', 'On site', 'Wrap up', needsCheck ? 'Check' : 'Get paid'].map((l, i) => (
          <div key={l} className="flex flex-col gap-1.5">
            <div className={`h-1.5 rounded-full ${i < 3 || done || (invoice && owing === 0) ? 'bg-[#16A34A]' : 'bg-green-300'}`} />
            <span className={`text-xs ${i === 3 ? 'font-bold' : ''}`}>{l}</span>
          </div>
        ))}
      </div>

      {msg && <p className="mx-4 mt-3 rounded-xl bg-amber-50 px-3 py-2.5 text-sm text-amber-900">{msg}</p>}

      {needsCheck ? (
        <div className="mx-4 mt-4 rounded-[22px] bg-white p-[18px] shadow-[0_8px_24px_rgba(16,24,20,0.06)]">
          <p className="text-[13px] font-bold uppercase tracking-wider text-amber-700">Check the job sheet</p>
          <p className="mt-1.5 text-xl font-bold">Is this right?</p>
          <p className="mt-1 text-sm text-slate-600">Confirm it and the invoice can go out. Fix the wording here if you need to.</p>

          <label htmlFor="work" className="mt-4 block text-sm font-bold text-slate-700">Work completed</label>
          <textarea id="work" rows={4} value={workDraft} onChange={(e) => setWorkDraft(e.target.value)}
            className="mt-1.5 w-full resize-none rounded-2xl border-[1.5px] border-slate-300 p-3 text-base leading-snug outline-none focus:border-[#16A34A]" />
          <div className="mt-2"><MicButton value={workDraft} onChange={setWorkDraft} label="Say it" /></div>
          {smoke && (
            <a href={smoke.completed_at ? smokeCertificateUrl(smoke.public_token) : `/field/smoke?job=${job.id}`} target={smoke.completed_at ? '_blank' : undefined} rel="noreferrer"
              className={`mt-3 block rounded-2xl border px-3.5 py-3 text-[15px] font-semibold ${smoke.completed_at ? 'border-green-200 bg-green-50 text-green-800' : 'border-amber-200 bg-amber-50 text-amber-800'}`}>
              {smoke.completed_at ? `Smoke alarm certificate: ${smoke.alarms.length} alarms, compliant. View` : 'Smoke alarm checklist not finished'}
            </a>
          )}

          <div className="mt-3 overflow-hidden rounded-2xl border border-slate-200">
            <Link href={`/field/photos?job=${job.id}`} className="flex min-h-[52px] items-center gap-3 border-b border-slate-100 px-3.5 py-3">
              <span className="flex-1 text-[15px] font-semibold">Photos</span>
              <span className={`text-sm ${photoCount ? 'text-slate-500' : 'text-amber-600'}`}>{photoCount ? `${photoCount} photo${photoCount === 1 ? '' : 's'}` : 'None taken'}</span>
            </Link>
            <Link href={`/field/materials?job=${job.id}`} className="block border-b border-slate-100 px-3.5 py-3">
              <span className="block text-[15px] font-semibold">Materials used</span>
              <span className="mt-0.5 block text-sm text-slate-500">{usedList.length ? usedList.map((u) => `${u.quantity} × ${u.label}`).join(', ') : 'None recorded'}</span>
              {gearExtras.length > 0 && (
                <span className="mt-1.5 block rounded-xl bg-amber-50 px-2.5 py-2 text-[13px] text-amber-900">
                  <b>Extra to the quote:</b> {gearExtras.map((r) => r.unplanned ? `${r.used} × ${r.label}` : `${r.extra} more ${r.label}`).join(', ')}. Bill these as extras, or check why.
                </span>
              )}
            </Link>
            <div className="px-3.5 py-3">
              <span className="block text-[15px] font-semibold">Notes</span>
              {notes.length ? notes.map((n) => (
                <span key={n.id} className="mt-1 block text-sm text-slate-600">{n.body} <span className="text-slate-400">· {n.author_name ?? 'crew'}</span></span>
              )) : <span className="mt-0.5 block text-sm text-slate-500">No notes</span>}
            </div>
          </div>

          <button type="button" onClick={confirmSheet} disabled={busy}
            className="mt-4 h-14 w-full rounded-2xl bg-[#16A34A] text-lg font-bold text-white active:bg-[#15803D] disabled:opacity-60">
            {busy ? '…' : 'Looks right, confirm'}
          </button>
          {sendBack === null ? (
            <button type="button" onClick={() => setSendBack('')} className="mt-2 h-11 w-full text-sm font-semibold text-slate-500">Needs changes, send it back</button>
          ) : (
            <div className="mt-3">
              <textarea rows={2} value={sendBack} onChange={(e) => setSendBack(e.target.value)} placeholder="What needs fixing? e.g. add after photos"
                className="w-full resize-none rounded-2xl border border-slate-300 p-3 text-base outline-none focus:border-[#16A34A]" />
              <button type="button" onClick={reopenForChanges} disabled={busy} className="mt-2 h-12 w-full rounded-2xl border border-slate-300 bg-white text-[15px] font-bold">Send back to the job</button>
            </div>
          )}
        </div>
      ) : !isOwner ? (
        <div className="mx-4 mt-4 flex flex-col items-center rounded-[22px] bg-white px-[18px] py-6 text-center shadow-[0_8px_24px_rgba(16,24,20,0.06)]">
          <p className="text-[22px] font-extrabold">Job sheet confirmed</p>
          <p className="mt-1 text-[15px] text-slate-600">{invoice ? `Invoice ${invoice.invoice_number ?? ''} is with the customer.` : 'The owner sends the invoice from here.'}</p>
          <Link href="/dashboard" className="mt-4 flex h-14 w-full items-center justify-center rounded-2xl bg-slate-900 text-[17px] font-bold text-white">Back to today</Link>
        </div>
      ) : done || (invoice && owing === 0) ? (
        <div className="mx-4 mt-4 flex flex-col items-center rounded-[22px] bg-white px-[18px] py-6 text-center shadow-[0_8px_24px_rgba(16,24,20,0.06)]">
          <span className="flex h-16 w-16 items-center justify-center rounded-full bg-green-100 text-[#15803D]">
            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
          </span>
          <p className="mt-3 text-[22px] font-extrabold">{done === 'paid' || owing === 0 ? 'Paid' : 'Invoice sent'}</p>
          <p className="mt-1 text-[15px] text-slate-600">
            {done === 'paid' || owing === 0 ? 'Marked as paid. Nice work.' : `${first} can pay by card from the link.`}
          </p>
          <Link href="/dashboard" className="mt-4 flex h-14 w-full items-center justify-center rounded-2xl bg-slate-900 text-[17px] font-bold text-white">Back to today</Link>
          {done === 'sent' && invoice && owing > 0 && (
            <button type="button" onClick={markPaid} disabled={busy} className="mt-2 h-11 text-sm font-semibold text-slate-500">They paid me another way</button>
          )}
        </div>
      ) : invoice ? (
        <div className="mx-4 mt-4 rounded-[22px] bg-white p-[18px] shadow-[0_8px_24px_rgba(16,24,20,0.06)]">
          <p className="text-[13px] font-bold uppercase tracking-wider text-[#15803D]">Waiting to be paid</p>
          <p className="mt-1.5 text-xl font-bold">{money(owing)} owing</p>
          <p className="mt-1 text-sm text-slate-600">Invoice {invoice.invoice_number} · {invoice.status.replace('_', ' ')}</p>
          <button type="button" onClick={send} disabled={busy} className="mt-4 h-14 w-full rounded-2xl bg-[#16A34A] text-lg font-bold text-white">Send it again</button>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <button type="button" onClick={takeCard} disabled={busy} className="h-[50px] rounded-2xl border border-slate-200 bg-white text-[15px] font-bold">Take card now</button>
            <button type="button" onClick={markPaid} disabled={busy} className="h-[50px] rounded-2xl border border-slate-200 bg-white text-[15px] font-bold">Mark as paid</button>
          </div>
        </div>
      ) : (
        <div className="mx-4 mt-4 rounded-[22px] bg-white p-[18px] shadow-[0_8px_24px_rgba(16,24,20,0.06)]">
          <p className="text-[13px] font-bold uppercase tracking-wider text-[#15803D]">Get paid</p>
          <p className="mt-1.5 text-xl font-bold">Your invoice is ready</p>
          <p className="mt-1 text-sm text-slate-600">Built from the job. Tap a line to change it.</p>

          <div className="mt-3.5 overflow-hidden rounded-2xl border border-slate-200">
            {lines.map((l) => (
              <div key={l.key} className="border-b border-slate-100 last:border-b-0">
                <button type="button" onClick={() => setEditing(editing === l.key ? null : l.key)}
                  className="flex min-h-[52px] w-full items-center gap-2.5 bg-white px-3.5 py-3 text-left">
                  <span className="min-w-0 flex-1 text-[15px]">
                    {l.key === 'labour' ? `Labour · ${l.quantity} h` : `${l.quantity} × ${l.description}`}
                  </span>
                  <span className={`text-[15px] font-bold ${l.unitPrice <= 0 ? 'text-amber-600' : ''}`}>
                    {l.unitPrice <= 0 ? 'Add price' : money(l.quantity * l.unitPrice)}
                  </span>
                </button>
                {editing === l.key && (
                  <div className="grid grid-cols-2 gap-2 bg-slate-50 px-3.5 pb-3 pt-1">
                    <label className="text-xs font-semibold text-slate-500">
                      {l.key === 'labour' ? 'Hours' : 'Qty'}
                      <input inputMode="decimal" value={String(l.quantity)} onChange={(e) => setLine(l.key, { quantity: Number(e.target.value) || 0 })}
                        className="mt-1 h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-base text-slate-900" />
                    </label>
                    <label className="text-xs font-semibold text-slate-500">
                      {l.key === 'labour' ? 'Rate per hour (ex GST)' : 'Price each (ex GST)'}
                      <input inputMode="decimal" value={String(l.unitPrice)} onChange={(e) => setLine(l.key, { unitPrice: Number(e.target.value) || 0 })}
                        className="mt-1 h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-base text-slate-900" />
                    </label>
                  </div>
                )}
              </div>
            ))}
            <div className="flex items-center gap-2.5 bg-[#F9FAF9] px-3.5 py-3.5">
              <span className="flex-1 text-base font-bold">Total inc GST</span>
              <span className="text-xl font-extrabold">{money(totals.inc)}</span>
            </div>
            {totals.deposit > 0 && (
              <>
                <div className="flex items-center gap-2.5 bg-[#F9FAF9] px-3.5 pb-1 text-sm text-slate-600">
                  <span className="flex-1">Less deposit already paid</span>
                  <span>−{money(totals.deposit)}</span>
                </div>
                <div className="flex items-center gap-2.5 bg-[#F9FAF9] px-3.5 pb-3.5 pt-1">
                  <span className="flex-1 text-base font-bold">Left to pay</span>
                  <span className="text-xl font-extrabold">{money(totals.due)}</span>
                </div>
              </>
            )}
          </div>

          <div className="mt-2 flex items-center justify-between gap-2 px-0.5 text-[13px] text-slate-500">
            <span>Your margin: <b className="text-slate-700">{money(totals.margin)}</b>. Only you see this.</span>
            <label className="flex items-center gap-1">
              Markup
              <input inputMode="numeric" value={String(markup)} onChange={(e) => changeMarkup(Number(e.target.value) || 0)}
                className="h-9 w-12 rounded-lg border border-slate-300 bg-white text-center text-base text-slate-900" aria-label="Markup on materials, percent" />%
            </label>
          </div>
          <button type="button" onClick={checkMissed} disabled={checking}
            className="mt-3 flex h-12 w-full items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white text-[15px] font-bold text-slate-800 disabled:opacity-60">
            {checking ? 'Checking the job notes…' : 'Anything I forgot to charge?'}
          </button>
          {missed && (
            missed.length === 0 ? (
              <p className="mt-2 text-[13px] text-slate-500">Nothing missing that we could see in the notes.</p>
            ) : (
              <div className="mt-2 overflow-hidden rounded-2xl border border-amber-200 bg-amber-50">
                {missed.map((m, i) => (
                  <div key={i} className="flex items-center gap-3 border-b border-amber-100 px-3.5 py-3 last:border-b-0">
                    <span className="min-w-0 flex-1">
                      <span className="block text-[15px] font-semibold text-slate-900">{m.quantity} × {m.description}</span>
                      <span className="block text-xs text-amber-900">{m.why}</span>
                    </span>
                    <button type="button" onClick={() => addMissed(m)} className="h-10 rounded-xl bg-[#16A34A] px-3.5 text-sm font-bold text-white">Add</button>
                  </div>
                ))}
                <p className="px-3.5 py-2 text-[11px] text-amber-900/80">Suggested from your notes. Check before adding.</p>
              </div>
            )
          )}
          {missingPrices && (
            <p className="mt-2 text-[13px] text-amber-700">
              Some lines have no price. Tap them, or set your hourly rate in{' '}
              <Link href="/dashboard/business" className="font-semibold underline">Business details</Link>.
            </p>
          )}

          {certLink && (
            <button type="button" onClick={() => setAttachCert(!attachCert)}
              className={`mt-3 flex min-h-[52px] w-full items-center gap-3 rounded-2xl border px-3 py-2.5 text-left ${attachCert ? 'border-green-200 bg-green-50' : 'border-slate-200 bg-white'}`}>
              <span className={`flex h-[26px] w-[26px] items-center justify-center rounded-full border-2 ${attachCert ? 'border-[#16A34A] bg-[#16A34A]' : 'border-slate-300'}`}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
              </span>
              <span className="text-[15px] font-semibold">Attach safety certificate</span>
            </button>
          )}
          {smoke?.completed_at && (
            <a href={smokeCertificateUrl(smoke.public_token)} target="_blank" rel="noreferrer"
              className="mt-3 flex min-h-[52px] items-center gap-3 rounded-2xl border border-green-200 bg-green-50 px-3 py-2.5 text-[15px] font-semibold text-green-800">
              <span className="flex h-[26px] w-[26px] items-center justify-center rounded-full bg-[#16A34A] text-white">✓</span>
              Smoke alarm certificate goes with it ({smoke.alarms.length} alarms). View
            </a>
          )}
          {!certReady && !smoke && (
            <Link href={`/dashboard/test-sheets?job=${job.id}`} className="mt-3 block text-center text-sm font-semibold text-[#15803D]">
              {sheet ? 'Finish the test sheet and certificate' : 'Add a test sheet and certificate'}
            </Link>
          )}

          <button type="button" onClick={send} disabled={busy || totals.inc <= 0}
            className="mt-3.5 h-[58px] w-full rounded-[18px] bg-[#16A34A] text-lg font-bold text-white active:bg-[#15803D] disabled:opacity-50">
            {busy ? 'Working…' : `Send invoice to ${first}`}
          </button>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <button type="button" onClick={takeCard} disabled={busy || totals.inc <= 0} className="h-[50px] rounded-2xl border border-slate-200 bg-white text-[15px] font-bold disabled:opacity-50">Take card now</button>
            <Link href="/dashboard" className="flex h-[50px] items-center justify-center rounded-2xl border border-slate-200 bg-white text-[15px] font-bold text-slate-700">Do it tonight</Link>
          </div>
        </div>
      )}

      {job.work_completed && !needsCheck && (
        <div className="mx-4 mt-3.5 rounded-[18px] border border-slate-200 bg-white p-4">
          <p className="text-[13px] font-bold text-slate-500">Work completed (goes on the invoice)</p>
          <p className="mt-1.5 whitespace-pre-wrap text-[15px] leading-relaxed text-slate-800">{job.work_completed}</p>
        </div>
      )}

      {(job.customer_signature || job.labour_hours) && (
        <div className="mx-4 mt-3.5 rounded-[18px] border border-slate-200 bg-white p-4">
          <p className="text-[13px] font-bold text-slate-500">From site</p>
          {job.labour_hours ? <p className="mt-1.5 text-[15px] text-slate-800"><b>{Number(job.labour_hours)} hours</b> on site, confirmed by the tech</p> : null}
          {job.customer_signature && (
            <div className="mt-2 flex items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={job.customer_signature} alt={`Signature of ${job.customer_signoff_name ?? 'the customer'}`} className="h-14 w-32 rounded-lg border border-slate-200 bg-slate-50 object-contain" />
              <span className="text-[14px]"><span className="block font-semibold">Signed by {job.customer_signoff_name || 'the customer'}</span>
                <span className="block text-slate-500">{job.customer_signed_at ? new Date(job.customer_signed_at).toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : ''}</span></span>
            </div>
          )}
          {job.card_token && <a href={`/job-card/${job.card_token}`} target="_blank" rel="noreferrer" className="mt-2 inline-block text-sm font-semibold text-[#15803D]">View job card</a>}
        </div>
      )}
    </div>
  )
}
