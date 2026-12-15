'use client'

// Features: everything FieldMS can do for you automatically, each one a
// switch the owner turns on. Nothing here happens until it is switched on
// (booking texts aside, which were on from the start).

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useAuthContext } from '@/context/AuthContext'
import { updateTenant } from '@/lib/auth'
import { normaliseRole } from '@/lib/roles'
import { createClient } from '@/utils/supabase/client'

interface Reminders {
  weekly_summary: boolean
  quote_reminders: boolean
  invoice_reminders: boolean
  testing_digest: boolean
  visit_reminders: boolean
  rebook_reminders: boolean
}
const DEFAULTS: Reminders = { weekly_summary: false, quote_reminders: false, invoice_reminders: false, testing_digest: true, visit_reminders: true, rebook_reminders: false }

function Switch({ on, onClick, disabled, label }: { on: boolean; onClick: () => void; disabled?: boolean; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={onClick}
      className={`relative h-8 w-14 shrink-0 rounded-full transition-colors disabled:opacity-40 ${on ? 'bg-[#16A34A]' : 'bg-slate-300'}`}>
      <span className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-all ${on ? 'left-7' : 'left-1'}`} />
    </button>
  )
}

export default function FeaturesPage() {
  const { currentTenant, userRole, refetchSession } = useAuthContext()
  const isOwner = normaliseRole(userRole) === 'owner'
  const [rem, setRem] = useState<Reminders>(DEFAULTS)
  const [deposits, setDeposits] = useState(Boolean(currentTenant?.deposits_enabled))
  const [depositPct, setDepositPct] = useState(currentTenant?.deposit_default_percent || 20)
  const [reviews, setReviews] = useState(Boolean(currentTenant?.review_request_enabled))
  const [booking, setBooking] = useState(Boolean(currentTenant?.booking_enabled))
  const [jsea, setJsea] = useState(Boolean(currentTenant?.jsea_required))
  const [callout, setCallout] = useState(currentTenant?.callout_fee != null ? String(currentTenant.callout_fee) : '')
  const calloutOn = currentTenant?.callout_fee != null
  const [copied, setCopied] = useState(false)
  const bookingLink = currentTenant?.booking_token && typeof window !== 'undefined' ? `${window.location.origin}/book/${currentTenant.booking_token}` : ''
  const hasReviewLink = Boolean(currentTenant?.google_reviews_url)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!currentTenant) return
    let cancelled = false
    createClient().from('tenant_reminder_settings')
      .select('quote_reminders, invoice_reminders, testing_digest, visit_reminders, rebook_reminders, weekly_summary')
      .eq('tenant_id', currentTenant.id).maybeSingle()
      .then(({ data }) => { if (!cancelled && data) setRem({ ...DEFAULTS, ...(data as Partial<Reminders>) }) })
    return () => { cancelled = true }
  }, [currentTenant])

  if (!currentTenant) return null
  if (!isOwner) return <p className="px-6 py-16 text-center text-slate-500">Only the business owner can change these.</p>

  const flip = async (key: keyof Reminders) => {
    const next = { ...rem, [key]: !rem[key] }
    setRem(next); setError('')
    const { error: err } = await createClient().from('tenant_reminder_settings')
      .upsert({ tenant_id: currentTenant.id, ...next, updated_at: new Date().toISOString() }, { onConflict: 'tenant_id' })
    if (err) { setRem(rem); setError('Could not save. Try again.') }
  }
  const saveTenant = async (patch: Parameters<typeof updateTenant>[1], undo: () => void) => {
    setError('')
    try { await updateTenant(currentTenant.id, patch); await refetchSession() }
    catch { undo(); setError('Could not save. Try again.') }
  }

  const rows: { title: string; body: string; on: boolean; flip: () => void; disabled?: boolean; extra?: React.ReactNode }[] = [
    {
      title: 'Deposits on quotes',
      body: 'Customers pay a deposit by card when they accept a quote. It comes off the final invoice.',
      on: deposits,
      flip: () => { const v = !deposits; setDeposits(v); saveTenant({ deposits_enabled: v }, () => setDeposits(!v)) },
      extra: deposits && (
        <div className="mt-3">
          <p className="text-sm font-semibold text-slate-700">Usual deposit</p>
          <div className="mt-1.5 grid grid-cols-4 gap-2">
            {[10, 20, 30, 50].map((p) => (
              <button key={p} type="button"
                onClick={() => { const old = depositPct; setDepositPct(p); saveTenant({ deposit_default_percent: p }, () => setDepositPct(old)) }}
                className={`h-11 rounded-xl border-[1.5px] text-sm font-bold ${depositPct === p ? 'border-[#16A34A] bg-green-50 text-green-800' : 'border-slate-200 bg-white'}`}>
                {p}%
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-xs text-slate-500">You can change it or take it off on any quote. Needs card payments set up in <Link href="/dashboard/plan" className="font-semibold text-[#15803D]">Plan and card payments</Link>.</p>
        </div>
      ),
    },
    {
      title: 'Online booking page',
      body: 'A link customers use to ask for a job. Requests show on your home screen and you book them in.',
      on: booking,
      flip: () => { const v = !booking; setBooking(v); saveTenant({ booking_enabled: v }, () => setBooking(!v)) },
      extra: booking && bookingLink && (
        <div className="mt-3 rounded-xl bg-slate-50 p-3">
          <p className="break-all text-sm text-slate-700">{bookingLink}</p>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <button type="button" onClick={async () => {
              try {
                if (navigator.share) await navigator.share({ title: 'Book a job', url: bookingLink })
                else { await navigator.clipboard.writeText(bookingLink); setCopied(true) }
              } catch { /* closed the share sheet */ }
            }} className="h-11 rounded-xl bg-[#16A34A] text-sm font-bold text-white">Share link</button>
            <button type="button" onClick={async () => { try { await navigator.clipboard.writeText(bookingLink); setCopied(true) } catch {} }}
              className="h-11 rounded-xl border border-slate-200 bg-white text-sm font-bold">{copied ? 'Copied' : 'Copy'}</button>
          </div>
          <p className="mt-1.5 text-xs text-slate-500">Put it on your website, Google profile, Facebook page or email signature.</p>
        </div>
      ),
    },
    {
      title: 'Call-out or quote fee',
      body: 'Charge for the visit or the quote. It goes on the invoice, and comes off the quote if they go ahead. Fewer tyre-kickers.',
      on: calloutOn,
      flip: () => { if (calloutOn) { setCallout(''); saveTenant({ callout_fee: null }, () => {}) } else { setCallout('99'); saveTenant({ callout_fee: 99 }, () => {}) } },
      extra: calloutOn && (
        <label className="mt-3 block text-sm font-semibold text-slate-700">Your fee, ex GST
          <span className="relative mt-1 block">
            <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400">$</span>
            <input value={callout} inputMode="decimal" onChange={(e) => setCallout(e.target.value)}
              onBlur={() => { const v = Number(callout.replace(/[$,\s]/g, '')); if (Number.isFinite(v) && v >= 0) saveTenant({ callout_fee: Math.round(v * 100) / 100 }, () => {}) }}
              className="h-12 w-full rounded-xl border border-slate-300 bg-white pl-7 pr-3 text-base outline-none focus:border-[#16A34A]" />
          </span>
          <span className="mt-1 block text-xs font-normal text-slate-500">You can switch it off for any booking.</span>
        </label>
      ),
    },
    {
      title: 'Pre-start before every job',
      body: 'Crew must sign a JSEA (or SWMS) on the job before they can start work.',
      on: jsea,
      flip: () => { const v = !jsea; setJsea(v); saveTenant({ jsea_required: v }, () => setJsea(!v)) },
    },
    { title: 'Booking texts', body: 'Texts the customer when you book a job, and again the day before.', on: rem.visit_reminders, flip: () => flip('visit_reminders') },
    { title: 'Follow up quotes', body: 'Nudges the customer 3 and 7 days after a quote they have not answered.', on: rem.quote_reminders, flip: () => flip('quote_reminders') },
    { title: 'Chase unpaid invoices', body: 'Reminds the customer 7, 14 and 30 days after the due date. Stops when they pay.', on: rem.invoice_reminders, flip: () => flip('invoice_reminders') },
    {
      title: 'Ask for a Google review',
      body: 'After a job is paid, asks the customer for a review.',
      on: reviews && hasReviewLink,
      disabled: !hasReviewLink,
      flip: () => { const v = !reviews; setReviews(v); saveTenant({ review_request_enabled: v }, () => setReviews(!v)) },
      extra: !hasReviewLink && <p className="mt-2 text-xs text-amber-800">Add your Google review link first in <Link href="/dashboard/reviews" className="font-semibold underline">Reviews</Link>.</p>,
    },
    { title: 'Yearly smoke alarm reminder', body: 'Texts the customer 11 months after a smoke alarm check so they book the next one with you.', on: rem.rebook_reminders, flip: () => flip('rebook_reminders') },
    { title: 'Friday money summary', body: 'Every Friday: what you invoiced, what got paid, and who still owes. Texted to your business phone and emailed.', on: rem.weekly_summary, flip: () => flip('weekly_summary') },
    { title: 'Weekly testing-due list', body: 'Every Monday, emails you the test and tag items due in the next 30 days.', on: rem.testing_digest, flip: () => flip('testing_digest') },
  ]

  return (
    <div className="mx-auto max-w-lg px-4 pb-10 pt-5">
      <h1 className="text-[26px] font-extrabold tracking-tight text-slate-900">Features</h1>
      <p className="mt-1 text-sm text-slate-500">Turn on what you want FieldMS to do for you. Messages go out in your business name.</p>
      {error && <p className="mt-3 rounded-xl bg-red-50 px-3 py-2.5 text-sm text-red-700">{error}</p>}
      <div className="mt-4 overflow-hidden rounded-[22px] bg-white shadow-[0_1px_2px_rgba(16,24,20,0.06),0_8px_24px_rgba(16,24,20,0.06)]">
        {rows.map((r) => (
          <div key={r.title} className="border-b border-slate-100 px-4 py-4 last:border-b-0">
            <div className="flex items-center gap-3">
              <span className="min-w-0 flex-1">
                <span className="block text-base font-semibold text-slate-900">{r.title}</span>
                <span className="block text-sm text-slate-500">{r.body}</span>
              </span>
              <Switch on={r.on} onClick={r.flip} disabled={r.disabled} label={r.title} />
            </div>
            {r.extra}
          </div>
        ))}
      </div>
    </div>
  )
}
