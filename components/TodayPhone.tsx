'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useAuthContext } from '@/context/AuthContext'
import { createJob, getJobs } from '@/lib/jobs'
import { getMyJobs } from '@/lib/field'
import { isOffice } from '@/lib/roles'
import { createClient } from '@/utils/supabase/client'
import type { Job } from '@/types/database'

// The phone home screen. Owners (and sole traders) and crew share it:
// a week strip, the next job with one big button, the rest of the day,
// and for owners only, unpaid invoices and Book a job.

const JOB_TYPES = ['Smoke alarms', 'Power points', 'Lights', 'Switchboard', 'Fault find', 'Quote visit']
const TIMES: { label: string; value: string | null }[] = [
  { label: '7:00', value: '07:00' },
  { label: '9:00', value: '09:00' },
  { label: '12:00', value: '12:00' },
  { label: '2:30', value: '14:30' },
  { label: 'Any', value: null },
]

function ymd(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
function dayOf(job: Job) {
  return job.due_date ? job.due_date.slice(0, 10) : null
}
function timeLabel(t: string | null | undefined) {
  if (!t) return ''
  const [h, m] = t.split(':').map(Number)
  const hh = h % 12 || 12
  return m ? `${hh}:${String(m).padStart(2, '0')}` : `${hh}:00`
}
function money(n: number) {
  return n.toLocaleString('en-AU', { style: 'currency', currency: 'AUD', maximumFractionDigits: 0 })
}

export default function TodayPhone() {
  const { currentTenant, session, userRole } = useAuthContext()
  const userId = session?.user?.id
  const owner = isOffice(userRole)
  const firstName = (session?.profile?.full_name || '').split(' ')[0]

  const [jobs, setJobs] = useState<Job[]>([])
  const [loading, setLoading] = useState(true)
  const [day, setDay] = useState(ymd(new Date()))
  const [unpaid, setUnpaid] = useState<{ count: number; total: number } | null>(null)
  const [booking, setBooking] = useState(false)
  const [toast, setToast] = useState<{ text: string; jobId: string } | null>(null)

  const load = useCallback(async () => {
    if (!currentTenant || !userId) return
    try {
      const list = owner ? await getJobs(currentTenant.id) : await getMyJobs(userId)
      setJobs(list.filter((j) => j.status === 'open' || j.status === 'in_progress'))
    } catch { /* keep what we had */ }
    setLoading(false)
    if (owner) {
      const { data } = await createClient()
        .from('job_invoices')
        .select('total_inc_gst, amount_paid, status')
        .eq('tenant_id', currentTenant.id)
        .in('status', ['sent', 'viewed', 'part_paid', 'overdue'])
      const rows = (data ?? []) as { total_inc_gst: number; amount_paid: number }[]
      setUnpaid({ count: rows.length, total: rows.reduce((s, r) => s + Number(r.total_inc_gst) - Number(r.amount_paid || 0), 0) })
    }
  }, [currentTenant, userId, owner])

  useEffect(() => { queueMicrotask(() => { load() }) }, [load])

  // Monday-to-Sunday of this week, with job counts.
  const week = useMemo(() => {
    const now = new Date()
    const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7))
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i)
      const key = ymd(d)
      return {
        key,
        dow: d.toLocaleDateString('en-AU', { weekday: 'short' }),
        num: d.getDate(),
        count: jobs.filter((j) => dayOf(j) === key).length,
      }
    })
  }, [jobs])

  const isTodayPicked = day === ymd(new Date())
  const dayJobs = jobs
    .filter((j) => dayOf(j) === day || (isTodayPicked && !j.due_date) || (isTodayPicked && dayOf(j)! < day))
    .sort((a, b) =>
      (a.status === 'in_progress' ? 0 : 1) - (b.status === 'in_progress' ? 0 : 1) ||
      (a.scheduled_start ?? '99').localeCompare(b.scheduled_start ?? '99'))
  const next = dayJobs[0]
  const rest = dayJobs.slice(1)
  const dateLine = new Date(day + 'T00:00').toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long' })

  return (
    <div className="-mx-4 -mt-4 min-h-[calc(100vh-4rem)] bg-[#F4F6F4] pb-28 text-slate-900">
      <div className="px-5 pt-5">
        <p className="text-sm font-semibold text-slate-500">{dateLine}</p>
        <h1 className="mt-0.5 text-[28px] font-extrabold tracking-tight">{isTodayPicked ? `Morning${firstName ? `, ${firstName}` : ''}` : 'Plan ahead'}</h1>
      </div>

      {/* Week strip */}
      <div className="grid grid-cols-7 gap-1.5 px-4 pt-4">
        {week.map((d) => {
          const on = d.key === day
          return (
            <button key={d.key} type="button" onClick={() => setDay(d.key)} aria-label={`${d.dow} ${d.num}, ${d.count} jobs`}
              className={`flex h-16 flex-col items-center justify-center gap-0.5 rounded-2xl border ${on ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white'}`}>
              <span className="text-[11px] font-semibold opacity-80">{d.dow}</span>
              <span className="text-[17px] font-extrabold">{d.num}</span>
              <span className={`text-[10px] font-bold ${on ? 'text-green-300' : 'text-[#15803D]'}`}>{d.count ? `${d.count} job${d.count === 1 ? '' : 's'}` : ''}</span>
            </button>
          )
        })}
      </div>

      {toast && (
        <div className="mx-4 mt-3.5 flex items-center gap-2.5 rounded-2xl bg-slate-900 px-3.5 py-3 text-white">
          <span className="flex-1 text-sm leading-snug">{toast.text}</span>
          <Link href={`/field/jobs/${toast.jobId}`} className="flex h-10 items-center rounded-xl bg-[#16A34A] px-3.5 text-sm font-bold">Open</Link>
          <button type="button" onClick={() => setToast(null)} aria-label="Dismiss" className="h-10 px-1 text-white/70">✕</button>
        </div>
      )}

      {loading ? (
        <div className="mx-4 mt-6 h-40 animate-pulse rounded-[22px] bg-white" />
      ) : !next ? (
        <div className="mx-4 mt-6 rounded-[22px] border border-dashed border-slate-300 bg-white p-6 text-center">
          <p className="text-lg font-bold">Nothing booked {isTodayPicked ? 'today' : 'this day'}</p>
          <p className="mt-1 text-sm text-slate-500">{owner ? 'Tap Book a job to add one.' : 'The office will send jobs here.'}</p>
        </div>
      ) : (
        <>
          <p className="mx-5 mb-2 mt-5 text-[13px] font-bold uppercase tracking-wider text-slate-500">{next.status === 'in_progress' ? 'On now' : 'Up next'}</p>
          <div className="mx-4 rounded-[22px] bg-white p-[18px] shadow-[0_1px_2px_rgba(16,24,20,0.06),0_8px_24px_rgba(16,24,20,0.06)]">
            <div className="flex items-baseline justify-between gap-2">
              <span className="truncate text-xl font-extrabold">{next.customer_name || next.title}</span>
              <span className="shrink-0 text-[15px] font-bold text-[#15803D]">{timeLabel(next.scheduled_start)}</span>
            </div>
            <p className="mt-0.5 truncate text-[15px] text-slate-700">
              {[next.customer_name ? next.title : null, next.customer_address?.split(',')[1]?.trim() || next.customer_address?.split(',')[0]].filter(Boolean).join(' · ')}
            </p>
            <Link href={`/field/jobs/${next.id}`} className="mt-3.5 flex h-[52px] items-center justify-center rounded-2xl bg-[#16A34A] text-[17px] font-bold text-white active:bg-[#15803D]">
              {next.status === 'in_progress' ? 'Back to job' : 'Open job'}
            </Link>
          </div>

          {rest.length > 0 && (
            <>
              <p className="mx-5 mb-2 mt-5 text-[13px] font-bold uppercase tracking-wider text-slate-500">Later</p>
              <div className="mx-4 overflow-hidden rounded-[18px] border border-slate-200 bg-white">
                {rest.map((j) => (
                  <Link key={j.id} href={`/field/jobs/${j.id}`} className="flex min-h-[60px] items-center gap-3 border-b border-slate-100 px-4 py-3 last:border-b-0 active:bg-slate-50">
                    <span className="w-12 shrink-0 text-[15px] font-bold text-[#15803D]">{timeLabel(j.scheduled_start) || '—'}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-base font-bold">{j.customer_name || j.title}</span>
                      <span className="block truncate text-sm text-slate-500">{j.customer_name ? j.title : j.customer_address}</span>
                    </span>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#9CA3AF" strokeWidth="2.2" strokeLinecap="round" aria-hidden><path d="M9 6l6 6-6 6" /></svg>
                  </Link>
                ))}
              </div>
            </>
          )}
        </>
      )}

      {owner && unpaid && unpaid.count > 0 && (
        <Link href="/dashboard/billing" className="mx-4 mt-4 flex items-center gap-3 rounded-[18px] border border-amber-200 bg-amber-50 px-4 py-3.5">
          <span className="flex-1">
            <span className="block text-[15px] font-bold">{unpaid.count} invoice{unpaid.count === 1 ? '' : 's'} waiting to be paid</span>
            <span className="block text-[13px] text-amber-800">{money(unpaid.total)} · tap to chase</span>
          </span>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#B45309" strokeWidth="2.2" strokeLinecap="round" aria-hidden><path d="M9 6l6 6-6 6" /></svg>
        </Link>
      )}

      {owner && (
        <div className="fixed inset-x-4 z-30 bottom-[calc(5rem+env(safe-area-inset-bottom))] md:bottom-6 md:left-auto md:right-6 md:w-80">
          <button type="button" onClick={() => setBooking(true)}
            className="flex h-[60px] w-full items-center justify-center gap-2.5 rounded-[20px] bg-slate-900 text-lg font-bold text-white shadow-[0_10px_24px_rgba(17,24,39,0.25)] active:bg-black">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" aria-hidden><path d="M12 5v14M5 12h14" /></svg>
            Book a job
          </button>
        </div>
      )}

      {booking && currentTenant && userId && (
        <BookJobSheet
          tenantId={currentTenant.id}
          userId={userId}
          recentCustomers={jobs}
          onClose={() => setBooking(false)}
          onBooked={(job, text) => {
            setBooking(false)
            setToast({ text, jobId: job.id })
            if (job.due_date) setDay(job.due_date.slice(0, 10))
            load()
          }}
        />
      )}
    </div>
  )
}

type Cust = { name: string; phone: string | null; email: string | null; address: string | null }

function BookJobSheet({ tenantId, userId, recentCustomers, onClose, onBooked }: {
  tenantId: string
  userId: string
  recentCustomers: Job[]
  onClose: () => void
  onBooked: (job: Job, text: string) => void
}) {
  const [customers, setCustomers] = useState<Cust[]>([])
  const [cust, setCust] = useState<Cust | null>(null)
  const [newCust, setNewCust] = useState(false)
  const [nc, setNc] = useState({ name: '', phone: '', address: '' })
  const [type, setType] = useState<string | null>(null)
  const [other, setOther] = useState('')
  const [when, setWhen] = useState<string | null>(null)
  const [time, setTime] = useState<string | null | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  // Recent customers first (from jobs), topped up from the customer list.
  useEffect(() => {
    const seen = new Map<string, Cust>()
    for (const j of recentCustomers) {
      if (j.customer_name && !seen.has(j.customer_name.toLowerCase())) {
        seen.set(j.customer_name.toLowerCase(), { name: j.customer_name, phone: j.customer_phone, email: j.customer_email, address: j.customer_address })
      }
    }
    createClient().from('customers').select('name, phone, email, billing_address').eq('tenant_id', tenantId).eq('archived', false).order('updated_at', { ascending: false }).limit(12)
      .then(({ data }) => {
        for (const c of (data ?? []) as { name: string; phone: string | null; email: string | null; billing_address: string | null }[]) {
          if (!seen.has(c.name.toLowerCase())) seen.set(c.name.toLowerCase(), { name: c.name, phone: c.phone, email: c.email, address: c.billing_address })
        }
        setCustomers([...seen.values()].slice(0, 8))
      }, () => setCustomers([...seen.values()].slice(0, 8)))
  }, [recentCustomers, tenantId])

  const today = new Date()
  const days = [0, 1, 2].map((n) => {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + n)
    return { key: ymd(d), label: n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : d.toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric' }) }
  })
  const whoName = newCust ? nc.name.trim() : cust?.name
  const what = type === 'Other' ? other.trim() : type
  const ready = Boolean(whoName && what && when && time !== undefined)
  const whenLabel = days.find((d) => d.key === when)?.label ?? (when ? new Date(when + 'T00:00').toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' }) : '')

  const chip = (on: boolean) => `h-11 rounded-full border-[1.5px] px-3.5 text-[15px] font-semibold ${on ? 'border-[#16A34A] bg-green-50 text-green-800' : 'border-slate-200 bg-white text-slate-900'}`
  const box = (on: boolean) => `h-12 rounded-xl border-[1.5px] text-sm font-bold ${on ? 'border-[#16A34A] bg-green-50 text-green-800' : 'border-slate-200 bg-white text-slate-900'}`

  const book = async () => {
    if (!ready) return
    setBusy(true); setErr(null)
    try {
      const c: Cust = newCust ? { name: nc.name.trim(), phone: nc.phone.trim() || null, email: null, address: nc.address.trim() || null } : cust!
      const job = await createJob(tenantId, userId, {
        title: what!,
        assigned_to: userId,
        due_date: when!,
        scheduled_start: time ?? undefined,
        customer_name: c.name,
        customer_phone: c.phone ?? undefined,
        customer_email: c.email ?? undefined,
        customer_address: c.address ?? undefined,
      })
      onBooked(job, `Booked: ${what} for ${c.name.split(' ')[0]}, ${whenLabel.toLowerCase()}${time ? ` at ${timeLabel(time)}` : ''}.`)
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not book it. Try again.')
    } finally { setBusy(false) }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end bg-black/45" onClick={() => !busy && onClose()}>
      <div className="max-h-[92vh] w-full overflow-y-auto rounded-t-[28px] bg-white px-[18px] pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-2.5 md:mx-auto md:mb-6 md:max-w-md md:rounded-[28px]" onClick={(e) => e.stopPropagation()}>
        <div className="mx-auto mb-3 h-[5px] w-10 rounded-full bg-slate-200" />
        <div className="flex items-center justify-between">
          <h2 className="text-[22px] font-extrabold">Book a job</h2>
          <button type="button" onClick={onClose} className="h-11 px-1.5 text-[15px] font-semibold text-slate-500">Cancel</button>
        </div>

        <p className="mb-2 mt-3.5 text-sm font-bold text-slate-700">Who for?</p>
        <div className="flex flex-wrap gap-2">
          {customers.map((c) => (
            <button key={c.name} type="button" onClick={() => { setCust(c); setNewCust(false) }} className={chip(!newCust && cust?.name === c.name)}>{c.name}</button>
          ))}
          <button type="button" onClick={() => { setNewCust(true); setCust(null) }} className={chip(newCust)}>+ New customer</button>
        </div>
        {newCust && (
          <div className="mt-2.5 space-y-2">
            <input autoFocus value={nc.name} onChange={(e) => setNc({ ...nc, name: e.target.value })} placeholder="Name" autoComplete="name" className="h-12 w-full rounded-xl border border-slate-300 px-3 text-base outline-none focus:border-[#16A34A]" />
            <input value={nc.phone} onChange={(e) => setNc({ ...nc, phone: e.target.value })} placeholder="Mobile (optional)" type="tel" autoComplete="tel" className="h-12 w-full rounded-xl border border-slate-300 px-3 text-base outline-none focus:border-[#16A34A]" />
            <input value={nc.address} onChange={(e) => setNc({ ...nc, address: e.target.value })} placeholder="Site address (optional)" autoComplete="street-address" className="h-12 w-full rounded-xl border border-slate-300 px-3 text-base outline-none focus:border-[#16A34A]" />
          </div>
        )}

        <p className="mb-2 mt-[18px] text-sm font-bold text-slate-700">What&apos;s the job?</p>
        <div className="flex flex-wrap gap-2">
          {[...JOB_TYPES, 'Other'].map((t) => (
            <button key={t} type="button" onClick={() => setType(t)} className={chip(type === t)}>{t === 'Other' ? 'Something else' : t}</button>
          ))}
        </div>
        {type === 'Other' && (
          <input autoFocus value={other} onChange={(e) => setOther(e.target.value)} placeholder="e.g. Install outdoor lights" className="mt-2.5 h-12 w-full rounded-xl border border-slate-300 px-3 text-base outline-none focus:border-[#16A34A]" />
        )}

        <p className="mb-2 mt-[18px] text-sm font-bold text-slate-700">When?</p>
        <div className="grid grid-cols-4 gap-2">
          {days.map((d) => (
            <button key={d.key} type="button" onClick={() => setWhen(d.key)} className={box(when === d.key)}>{d.label}</button>
          ))}
          <label className={`${box(Boolean(when && !days.some((d) => d.key === when)))} relative flex items-center justify-center`}>
            Pick…
            <input type="date" min={ymd(today)} onChange={(e) => e.target.value && setWhen(e.target.value)} className="absolute inset-0 opacity-0" aria-label="Pick a date" />
          </label>
        </div>
        <div className="mt-2 grid grid-cols-5 gap-1.5">
          {TIMES.map((t) => (
            <button key={t.label} type="button" onClick={() => setTime(t.value)} className={`h-11 rounded-xl border-[1.5px] text-[13px] font-bold ${time === t.value ? 'border-[#16A34A] bg-green-50 text-green-800' : 'border-slate-200 bg-white'}`}>{t.label}</button>
          ))}
        </div>

        <div className="mt-[18px] rounded-xl bg-[#F4F6F4] px-3.5 py-3 text-sm leading-snug text-slate-700">
          {ready ? `${what} for ${whoName}, ${whenLabel.toLowerCase()}${time ? ` at ${timeLabel(time)}` : ', any time'}.` : 'Tap a customer, a job, a day and a time. That is it.'}
        </div>
        {err && <p className="mt-2 text-sm text-red-600">{err}</p>}

        <button type="button" onClick={book} disabled={!ready || busy}
          className={`mt-3.5 h-[58px] w-full rounded-[18px] text-lg font-bold ${ready ? 'bg-[#16A34A] text-white active:bg-[#15803D]' : 'bg-slate-200 text-slate-400'}`}>
          {busy ? 'Booking…' : 'Book it'}
        </button>
      </div>
    </div>
  )
}
