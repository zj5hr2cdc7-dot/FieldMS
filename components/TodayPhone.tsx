'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useAuthContext } from '@/context/AuthContext'
import { createJob, updateJob } from '@/lib/jobs'
import type { JobRecurrence } from '@/types/database'
import { createRecurringOccurrences } from '@/lib/schedule'
import { getMyJobs } from '@/lib/field'
import { isOffice } from '@/lib/roles'
import { createClient } from '@/utils/supabase/client'
import { endEntry, getOpenEntries, startEntry, type TimeEntry } from '@/lib/time-tracking'
import type { Job } from '@/types/database'
import { displayName, listMaterials, type TenantMaterial } from '@/lib/materials'
import { QUOTE_PRESETS, findMaterial } from '@/lib/quote-presets'
import { setBookingGear, type GearDraft } from '@/lib/planned-gear'
import { withTimeout } from '@/lib/with-timeout'
import MicButton from '@/components/MicButton'

// The phone home screen. Owners (and sole traders) and crew share it:
// a week strip, the next job with one big button, the rest of the day,
// and for owners only, unpaid invoices and Book a job.

const JOB_TYPES = ['Smoke alarms', 'Power points', 'Lights', 'Switchboard', 'Fault find', 'Quote visit']
// Most jobs are booked as a window, not a set time.
type BookingRequest = {
  id: string
  name: string
  phone: string | null
  email: string | null
  address: string | null
  request: string
  preferred_date: string | null
  arrival_window: string | null
}
type Slot = 'morning' | 'afternoon' | 'any' | 'time'
const SLOTS: { key: Slot; label: string }[] = [
  { key: 'morning', label: 'Morning' },
  { key: 'afternoon', label: 'Afternoon' },
  { key: 'any', label: 'Anytime' },
  { key: 'time', label: 'Set time' },
]

function ymd(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
function toMin(t: string) {
  const [h, m] = t.split(':').map(Number)
  return h * 60 + (m || 0)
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
/** What shows in the time column: "9:00", "AM", "PM" or "". */
function slotLabel(job: Pick<Job, 'scheduled_start' | 'arrival_window'>) {
  if (job.arrival_window === 'morning') return 'AM'
  if (job.arrival_window === 'afternoon') return 'PM'
  return timeLabel(job.scheduled_start)
}
/** Sort key within a day: set times first by time, then mornings, afternoons, anytime. */
function slotSort(job: Pick<Job, 'scheduled_start' | 'arrival_window'>) {
  if (job.scheduled_start) return job.scheduled_start
  if (job.arrival_window === 'morning') return '11:59'
  if (job.arrival_window === 'afternoon') return '17:59'
  return '99'
}
function money(n: number) {
  return n.toLocaleString('en-AU', { style: 'currency', currency: 'AUD', maximumFractionDigits: 0 })
}

export default function TodayPhone() {
  const { currentTenant, session, userRole } = useAuthContext()
  const userId = session?.user?.id
  const owner = isOffice(userRole)
  const rawFirst = (session?.profile?.full_name || '').trim().split(' ')[0]
  const firstName = rawFirst ? rawFirst[0].toUpperCase() + rawFirst.slice(1) : ''

  const [jobs, setJobs] = useState<Job[]>([])
  const [loading, setLoading] = useState(true)
  const [day, setDay] = useState(ymd(new Date()))
  const [unpaid, setUnpaid] = useState<{ count: number; total: number } | null>(null)
  const [toCheck, setToCheck] = useState<{ id: string; name: string }[]>([])
  const [booking, setBooking] = useState(false)
  const [requests, setRequests] = useState<BookingRequest[]>([])
  const [fromRequest, setFromRequest] = useState<BookingRequest | null>(null)
  const [showRequests, setShowRequests] = useState(false)
  const [toast, setToast] = useState<{ text: string; jobId: string } | null>(null)
  const [shift, setShift] = useState<TimeEntry | null>(null)
  const [late, setLate] = useState(false)
  const [bookIn, setBookIn] = useState<Job | null>(null)
  const [accepted, setAccepted] = useState<Set<string>>(new Set())
  const [lateBusy, setLateBusy] = useState(false)

  const load = useCallback(async () => {
    if (!currentTenant || !userId) return
    try {
      // Only the jobs still to do: a busy business has thousands of old ones.
      const list = owner
        ? (((await createClient().from('jobs').select('*').eq('tenant_id', currentTenant.id).in('status', ['open', 'in_progress']).order('due_date', { ascending: true, nullsFirst: false }).limit(300)).data ?? []) as Job[])
        : await getMyJobs(userId)
      setJobs(list.filter((j) => j.status === 'open' || j.status === 'in_progress'))
    } catch { /* keep what we had */ }
    setLoading(false)
    if (!owner) getOpenEntries(userId).then((o) => setShift(o.find((e) => e.kind === 'shift') ?? null)).catch(() => {})
    if (owner) {
      createClient().from('estimates').select('job_id').eq('business_id', currentTenant.id).not('approved_at', 'is', null).not('job_id', 'is', null).order('approved_at', { ascending: false }).limit(50)
        .then(({ data: e }) => setAccepted(new Set((e ?? []).map((x) => x.job_id as string))), () => {})
      createClient().from('booking_requests').select('*').eq('tenant_id', currentTenant.id).eq('status', 'new').order('created_at', { ascending: false }).limit(20)
        .then(({ data: r }) => setRequests((r ?? []) as BookingRequest[]), () => {})
      createClient().from('jobs').select('id, title, customer_name').eq('tenant_id', currentTenant.id).eq('status', 'completed').is('sheet_confirmed_at', null).order('updated_at', { ascending: false }).limit(20)
        .then(({ data: c }) => setToCheck(((c ?? []) as { id: string; title: string; customer_name: string | null }[]).map((r) => ({ id: r.id, name: r.customer_name || r.title }))), () => {})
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
  // For the owner, jobs with no day yet wait in "To book in" instead of today.
  const unbooked = owner ? jobs.filter((j) => !j.due_date && j.status === 'open') : []
  const dayJobs = jobs
    .filter((j) => dayOf(j) === day || (isTodayPicked && !j.due_date && !owner) || (isTodayPicked && dayOf(j)! < day))
    .sort((a, b) =>
      (a.status === 'in_progress' ? 0 : 1) - (b.status === 'in_progress' ? 0 : 1) ||
      slotSort(a).localeCompare(slotSort(b)))
  const next = dayJobs[0]
  const rest = dayJobs.slice(1)
  const dateLine = new Date(day + 'T00:00').toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long' })

  return (
    <div className="-mx-4 -mt-4 min-h-[calc(100vh-4rem)] bg-[#F4F6F4] pb-28 text-slate-900">
      <div className="flex items-end justify-between gap-3 px-5 pt-5">
        <div>
          <p className="text-sm font-semibold text-slate-500">{dateLine}</p>
          <h1 className="mt-0.5 text-[28px] font-extrabold tracking-tight">{isTodayPicked ? `Morning${firstName ? `, ${firstName}` : ''}` : 'Plan ahead'}</h1>
        </div>
        {!owner && currentTenant && userId && (
          <button type="button"
            onClick={async () => {
              if (shift) { await endEntry(shift.id); setShift(null) }
              else setShift(await startEntry(currentTenant.id, userId, 'shift'))
            }}
            className={`h-11 shrink-0 rounded-full px-4 text-sm font-bold ${shift ? 'bg-green-100 text-green-800' : 'bg-slate-900 text-white'}`}>
            {shift ? 'Clocked on' : 'Clock on'}
          </button>
        )}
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
          {(() => {
            // Today's run: every stop left today, in booking order, in Google Maps.
            const stops = dayJobs.filter((j) => j.customer_address?.trim()).map((j) => j.customer_address!.trim())
            if (!isTodayPicked || stops.length < 2) return null
            const enc = encodeURIComponent
            const url = `https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=${enc(stops[stops.length - 1])}${stops.length > 1 ? `&waypoints=${stops.slice(0, -1).map(enc).join('%7C')}` : ''}`
            return (
              <a href={url} target="_blank" rel="noreferrer"
                className="mx-4 mt-4 flex items-center gap-3 rounded-[18px] border border-slate-200 bg-white px-4 py-3 active:bg-slate-50">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-green-100 text-[#15803D]">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><circle cx="6" cy="19" r="2" /><circle cx="18" cy="5" r="2" /><path d="M8 19h8.5a3.5 3.5 0 0 0 0-7h-9a3.5 3.5 0 0 1 0-7H16" /></svg>
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-bold">Today&apos;s run</span>
                  <span className="block truncate text-[13px] text-slate-500">{stops.length} stops in Maps · {stops.map((s) => s.split(',')[1]?.trim() || s.split(',')[0]).join(' → ')}</span>
                </span>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#9CA3AF" strokeWidth="2.2" strokeLinecap="round" aria-hidden><path d="M9 6l6 6-6 6" /></svg>
              </a>
            )
          })()}
          <p className="mx-5 mb-2 mt-5 text-[13px] font-bold uppercase tracking-wider text-slate-500">{next.status === 'in_progress' ? 'On now' : 'Up next'}</p>
          <div className="mx-4 rounded-[22px] bg-white p-[18px] shadow-[0_1px_2px_rgba(16,24,20,0.06),0_8px_24px_rgba(16,24,20,0.06)]">
            <div className="flex items-baseline justify-between gap-2">
              <span className="truncate text-xl font-extrabold">{next.customer_name || next.title}</span>
              <span className="shrink-0 text-[15px] font-bold text-[#15803D]">{slotLabel(next)}</span>
            </div>
            <p className="mt-0.5 truncate text-[15px] text-slate-700">
              {[next.customer_name ? next.title : null, next.customer_address?.split(',')[1]?.trim() || next.customer_address?.split(',')[0]].filter(Boolean).join(' · ')}
            </p>
            <Link href={`/field/jobs/${next.id}`} className="mt-3.5 flex h-[52px] items-center justify-center rounded-2xl bg-[#16A34A] text-[17px] font-bold text-white active:bg-[#15803D]">
              {next.status === 'in_progress' ? 'Back to job' : 'Open job'}
            </Link>
            {isTodayPicked && (() => {
              const waiting = dayJobs.filter((j) => j.status === 'open' && (j.customer_phone || j.customer_email))
              if (!waiting.length) return null
              return !late ? (
                <button type="button" onClick={() => setLate(true)} className="mt-2 h-11 w-full text-[15px] font-semibold text-slate-600">Running late?</button>
              ) : (
                <div className="mt-3 rounded-2xl bg-slate-50 p-3">
                  <p className="text-sm font-semibold text-slate-800">Text {waiting.length === 1 ? (waiting[0].customer_name?.split(' ')[0] || 'your next customer') : `your ${waiting.length} customers still waiting today`} that you&apos;re running about:</p>
                  <div className="mt-2 grid grid-cols-4 gap-1.5">
                    {[15, 30, 45, 60].map((m) => (
                      <button key={m} type="button" disabled={lateBusy}
                        onClick={async () => {
                          if (!currentTenant) return
                          setLateBusy(true)
                          try {
                            const r = await fetch('/api/jobs/running-late', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tenantId: currentTenant.id, minutes: m, jobIds: waiting.map((j) => j.id) }) })
                            const out = await r.json().catch(() => null)
                            setToast({ text: out?.sent ? `Told ${out.sent} customer${out.sent === 1 ? '' : 's'} you're about ${m === 60 ? 'an hour' : `${m} min`} late.` : 'Could not send the texts. Give them a call.', jobId: next.id })
                          } catch { setToast({ text: 'No signal, so nobody was told. Give them a call.', jobId: next.id }) }
                          setLateBusy(false); setLate(false)
                        }}
                        className="h-11 rounded-xl border-[1.5px] border-slate-200 bg-white text-sm font-bold active:bg-slate-100">
                        {m === 60 ? '1 hr' : `${m} min`}
                      </button>
                    ))}
                  </div>
                  <button type="button" onClick={() => setLate(false)} className="mt-1.5 h-9 w-full text-sm text-slate-500">Cancel</button>
                </div>
              )
            })()}
          </div>

          {rest.length > 0 && (
            <>
              <p className="mx-5 mb-2 mt-5 text-[13px] font-bold uppercase tracking-wider text-slate-500">Later</p>
              <div className="mx-4 overflow-hidden rounded-[18px] border border-slate-200 bg-white">
                {rest.map((j) => (
                  <Link key={j.id} href={`/field/jobs/${j.id}`} className="flex min-h-[60px] items-center gap-3 border-b border-slate-100 px-4 py-3 last:border-b-0 active:bg-slate-50">
                    <span className="w-12 shrink-0 text-[15px] font-bold text-[#15803D]">{slotLabel(j) || '—'}</span>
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

      {owner && unbooked.length > 0 && (
        <div className="mx-4 mt-4 overflow-hidden rounded-[18px] border border-violet-200 bg-violet-50">
          <p className="px-4 pb-1 pt-3.5 text-[15px] font-bold">{unbooked.length} job{unbooked.length === 1 ? '' : 's'} to book in</p>
          {unbooked.slice(0, 5).map((j) => (
            <div key={j.id} className="flex items-center gap-3 border-t border-violet-200 bg-white px-4 py-3">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-bold">{j.customer_name || j.title}</span>
                <span className="block truncate text-[13px] text-slate-500">{accepted.has(j.id) ? 'Quote accepted · ' : ''}{j.customer_name ? j.title : j.customer_address}</span>
              </span>
              <button type="button" onClick={() => setBookIn(j)} className="h-10 shrink-0 rounded-xl bg-[#16A34A] px-3.5 text-sm font-bold text-white">Pick a day</button>
            </div>
          ))}
        </div>
      )}

      {owner && requests.length > 0 && (
        <div className="mx-4 mt-4 overflow-hidden rounded-[18px] border border-green-200 bg-green-50">
          <button type="button" onClick={() => setShowRequests(!showRequests)} className="flex w-full items-center gap-3 px-4 py-3.5 text-left">
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-bold">{requests.length} booking request{requests.length === 1 ? '' : 's'}</span>
              <span className="block truncate text-[13px] text-green-800">{requests.map((r) => r.name).slice(0, 3).join(', ')} · from your booking page</span>
            </span>
            <span className="text-sm font-semibold text-[#15803D]">{showRequests ? 'Hide' : 'Show'}</span>
          </button>
          {showRequests && requests.map((r) => (
            <div key={r.id} className="border-t border-green-200 bg-white px-4 py-3">
              <p className="text-[15px] font-bold text-slate-900">{r.name}</p>
              <p className="text-sm text-slate-700">{r.request}</p>
              <p className="mt-0.5 text-xs text-slate-500">
                {r.preferred_date ? new Date(r.preferred_date + 'T12:00:00').toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' }) : 'Any day'}
                {r.arrival_window ? `, ${r.arrival_window}` : ''}{r.address ? ` · ${r.address}` : ''}{r.phone ? ` · ${r.phone}` : ''}
              </p>
              <div className="mt-2.5 grid grid-cols-[1.6fr_1fr] gap-2">
                <button type="button" onClick={() => { setFromRequest(r); setBooking(true) }} className="h-11 rounded-xl bg-[#16A34A] text-sm font-bold text-white">Book it in</button>
                <button type="button" onClick={async () => {
                  await createClient().from('booking_requests').update({ status: 'declined' }).eq('id', r.id)
                  setRequests((rs) => rs.filter((x) => x.id !== r.id))
                }} className="h-11 rounded-xl border border-slate-200 bg-white text-sm font-bold text-slate-700">Decline</button>
              </div>
              {r.phone && <a href={`tel:${r.phone.replace(/\s/g, '')}`} className="mt-2 block text-center text-sm font-semibold text-[#15803D]">Call {r.name.split(' ')[0]}</a>}
            </div>
          ))}
        </div>
      )}

      {owner && toCheck.length > 0 && (
        <Link href={toCheck.length === 1 ? `/dashboard/finish/${toCheck[0].id}` : '/dashboard/billing'} className="mx-4 mt-4 flex items-center gap-3 rounded-[18px] border border-sky-200 bg-sky-50 px-4 py-3.5">
          <span className="flex-1">
            <span className="block text-[15px] font-bold">{toCheck.length} job sheet{toCheck.length === 1 ? '' : 's'} to check</span>
            <span className="block truncate text-[13px] text-sky-800">{toCheck.map((t) => t.name).slice(0, 3).join(', ')} · finished by your crew</span>
          </span>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#0369A1" strokeWidth="2.2" strokeLinecap="round" aria-hidden><path d="M9 6l6 6-6 6" /></svg>
        </Link>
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
        <div className="fixed left-1/2 z-[45] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 bottom-[calc(5.25rem+env(safe-area-inset-bottom))]">
          <div className="grid grid-cols-[1fr_1.6fr] gap-2">
            <Link href="/dashboard/quotes/quick"
              className="flex h-[60px] items-center justify-center rounded-[20px] border border-slate-200 bg-white text-lg font-bold text-slate-900 shadow-[0_10px_24px_rgba(17,24,39,0.12)] active:bg-slate-50">
              Quote
            </Link>
            <button type="button" onClick={() => setBooking(true)}
              className="flex h-[60px] w-full items-center justify-center gap-2.5 rounded-[20px] bg-slate-900 text-lg font-bold text-white shadow-[0_10px_24px_rgba(17,24,39,0.25)] active:bg-black">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" aria-hidden><path d="M12 5v14M5 12h14" /></svg>
              Book a job
            </button>
          </div>
        </div>
      )}

      {bookIn && (
        <BookInSheet job={bookIn} onClose={() => setBookIn(null)}
          onDone={(text, dayKey) => { setBookIn(null); setToast({ text, jobId: bookIn.id }); setDay(dayKey); load() }} />
      )}

      {booking && currentTenant && userId && (
        <BookJobSheet
          tenantId={currentTenant.id}
          userId={userId}
          recentCustomers={jobs}
          prefill={fromRequest}
          calloutFee={currentTenant.callout_fee ?? null}
          onClose={() => { setBooking(false); setFromRequest(null) }}
          onBooked={(job, text) => {
            if (fromRequest) {
              createClient().from('booking_requests').update({ status: 'booked', job_id: job.id }).eq('id', fromRequest.id).then(() => {}, () => {})
              setRequests((rs) => rs.filter((x) => x.id !== fromRequest.id))
              setFromRequest(null)
            }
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

const REPEATS: { key: JobRecurrence; label: string }[] = [
  { key: 'none', label: 'No' },
  { key: 'monthly', label: 'Monthly' },
  { key: 'quarterly', label: 'Every 3 months' },
  { key: 'six_monthly', label: 'Every 6 months' },
  { key: 'yearly', label: 'Yearly' },
]

/** How far ahead repeat visits are booked: a year of monthly ones, two years otherwise. */
function repeatUntil(start: string, r: JobRecurrence): string {
  const d = new Date(start.slice(0, 10) + 'T12:00:00')
  d.setFullYear(d.getFullYear() + (r === 'monthly' || r === 'weekly' || r === 'fortnightly' ? 1 : 2))
  return d.toISOString().slice(0, 10)
}

// Book a job: a full-screen form laid out top to bottom like a job card
// (customer, job, address, when, contact, notes). Only the customer, the
// job and the day are needed; everything else can be skipped.
function BookJobSheet({ tenantId, userId, recentCustomers, prefill, calloutFee, onClose, onBooked }: {
  tenantId: string
  userId: string
  recentCustomers: Job[]
  prefill?: BookingRequest | null
  calloutFee?: number | null
  onClose: () => void
  onBooked: (job: Job, text: string) => void
}) {
  const [known, setKnown] = useState<Cust[]>([])
  const [name, setName] = useState(prefill?.name ?? '')
  const [picked, setPicked] = useState<Cust | null>(null)
  const [title, setTitle] = useState(prefill ? prefill.request.split(/[.\n]/)[0].slice(0, 60) : '')
  const [address, setAddress] = useState(prefill?.address ?? '')
  const [contact, setContact] = useState({ person: '', mobile: prefill?.phone ?? '', email: prefill?.email ?? '' })
  const [notes, setNotes] = useState(prefill ? `Booked online: ${prefill.request}` : '')
  const [when, setWhen] = useState<string | null>(prefill?.preferred_date ?? null)
  const [slot, setSlot] = useState<Slot>(prefill?.arrival_window === 'morning' || prefill?.arrival_window === 'afternoon' ? prefill.arrival_window : 'any')
  const [time, setTime] = useState('08:00')
  const [confirm, setConfirm] = useState(true)
  const [repeat, setRepeat] = useState<JobRecurrence>('none')
  const [spoken, setSpoken] = useState('')
  const [chargeCallout, setChargeCallout] = useState(calloutFee != null)
  const [parsing, setParsing] = useState(false)
  const [nameFocus, setNameFocus] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [gear, setGear] = useState<GearDraft[]>([])
  const [catalogue, setCatalogue] = useState<TenantMaterial[]>([])
  const [gearSearch, setGearSearch] = useState<string | null>(null)

  useEffect(() => { listMaterials(tenantId).then(setCatalogue).catch(() => setCatalogue([])) }, [tenantId])

  const addGear = (item: GearDraft) => setGear((g) => {
    const i = g.findIndex((x) => (item.material_id ? x.material_id === item.material_id : x.label === item.label))
    return i >= 0 ? g.map((x, j) => (j === i ? { ...x, quantity: x.quantity + item.quantity } : x)) : [...g, item]
  })
  const addPresetGear = (key: string) => {
    const p = QUOTE_PRESETS.find((x) => x.key === key)
    if (!p) return
    if (!title.trim()) setTitle(p.name)
    for (const m of p.materials) {
      const hit = findMaterial(catalogue, m.find)
      addGear({ material_id: hit?.id ?? null, label: hit ? displayName(hit) : m.label, quantity: m.qty * (p.unit ? p.defaultCount : 1) })
    }
  }
  const gearMatches = gearSearch?.trim()
    ? catalogue.filter((m) => `${m.code ?? ''} ${m.description} ${m.simple_name ?? ''}`.toLowerCase().includes(gearSearch.trim().toLowerCase())).slice(0, 6)
    : []

  // Customers you've worked for: recent jobs first, then the customer list.
  useEffect(() => {
    const seen = new Map<string, Cust>()
    for (const j of recentCustomers) {
      if (j.customer_name && !seen.has(j.customer_name.toLowerCase())) {
        seen.set(j.customer_name.toLowerCase(), { name: j.customer_name, phone: j.customer_phone, email: j.customer_email, address: j.customer_address })
      }
    }
    createClient().from('customers').select('name, phone, email, billing_address').eq('tenant_id', tenantId).eq('archived', false).order('updated_at', { ascending: false }).limit(200)
      .then(({ data }) => {
        for (const c of (data ?? []) as { name: string; phone: string | null; email: string | null; billing_address: string | null }[]) {
          if (!seen.has(c.name.toLowerCase())) seen.set(c.name.toLowerCase(), { name: c.name, phone: c.phone, email: c.email, address: c.billing_address })
        }
        setKnown([...seen.values()])
      }, () => setKnown([...seen.values()]))
  }, [recentCustomers, tenantId])

  const q = name.trim().toLowerCase()
  const matches = (q ? known.filter((c) => c.name.toLowerCase().includes(q)) : known).slice(0, 5)
  const showMatches = nameFocus && !picked && matches.length > 0

  const pick = (c: Cust) => {
    setPicked(c)
    setName(c.name)
    setAddress(c.address ?? '')
    setContact({ person: '', mobile: c.phone ?? '', email: c.email ?? '' })
    setNameFocus(false)
  }

  const today = new Date()
  const days = [0, 1, 2].map((n) => {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + n)
    return { key: ymd(d), label: n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : d.toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric' }) }
  })
  const whenLabel = days.find((d) => d.key === when)?.label ?? (when ? new Date(when + 'T00:00').toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' }) : '')
  const ready = Boolean(name.trim() && title.trim() && when)
  const slotText = slot === 'morning' ? 'in the morning' : slot === 'afternoon' ? 'in the afternoon' : slot === 'time' ? `at ${timeLabel(time)}` : ''
  const canConfirm = Boolean(contact.mobile.trim() || contact.email.trim())

  // What's already booked that day, and whether the new one lands on top of it.
  const sameDay = when ? recentCustomers.filter((j) => dayOf(j) === when) : []
  const clashes = sameDay.filter((j) =>
    (slot === 'time' && j.scheduled_start && Math.abs(toMin(j.scheduled_start) - toMin(time)) < 90) ||
    (slot === 'morning' && (j.arrival_window === 'morning' || (j.scheduled_start && toMin(j.scheduled_start) < 720))) ||
    (slot === 'afternoon' && (j.arrival_window === 'afternoon' || (j.scheduled_start && toMin(j.scheduled_start) >= 720))))

  const fillFromVoice = async () => {
    setParsing(true); setErr(null)
    try {
      const r = await fetch('/api/jobs/parse-booking', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tenantId, text: spoken }) })
      const out = await r.json().catch(() => null)
      if (!r.ok) throw new Error(out?.error || 'Could not read that.')
      const f = (out?.fields ?? {}) as Record<string, string>
      if (f.customer_name) { setName(f.customer_name); setPicked(null) }
      if (f.job) setTitle(f.job)
      if (f.address) setAddress(f.address)
      if (f.phone || f.email) setContact((c) => ({ ...c, mobile: f.phone || c.mobile, email: f.email || c.email }))
      if (f.notes) setNotes((n) => (n ? `${n}\n${f.notes}` : f.notes))
      if (f.date) setWhen(f.date)
      if (f.slot === 'morning' || f.slot === 'afternoon' || f.slot === 'any') setSlot(f.slot)
      if (f.time) { setSlot('time'); setTime(f.time) }
      setSpoken('')
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not read that.') } finally { setParsing(false) }
  }

  const book = async () => {
    if (!ready) { setErr('Add the customer, the job and the day.'); return }
    setBusy(true); setErr(null)
    try {
      const desc = [notes.trim(), contact.person.trim() ? `Contact on site: ${contact.person.trim()}` : ''].filter(Boolean).join('\n')
      const job = await withTimeout(createJob(tenantId, userId, {
        title: title.trim(),
        description: desc || undefined,
        assigned_to: userId,
        due_date: when!,
        scheduled_start: slot === 'time' ? time : undefined,
        arrival_window: slot === 'morning' || slot === 'afternoon' ? slot : null,
        customer_name: name.trim(),
        customer_phone: contact.mobile.trim() || undefined,
        customer_email: contact.email.trim() || undefined,
        customer_address: address.trim() || undefined,
        ...(repeat !== 'none' ? { recurrence: repeat, recurrence_until: repeatUntil(when!, repeat) } : {}),
      }))
      let repeats = 0
      if (repeat !== 'none') repeats = await createRecurringOccurrences(job, null).catch(() => 0)
      if (gear.length) await setBookingGear(tenantId, job.id, userId, gear).catch(() => {})
      if (calloutFee != null && chargeCallout) await createClient().from('jobs').update({ callout_fee: calloutFee }).eq('id', job.id).then(() => {}, () => {})
      const first = name.trim().split(' ')[0]
      let note = ''
      if (canConfirm && !confirm) {
        fetch(`/api/jobs/${job.id}/confirm`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ send: false }) }).catch(() => {})
      }
      if (confirm && canConfirm) {
        try {
          const res = await fetch(`/api/jobs/${job.id}/confirm`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ send: true }) })
          const out = await res.json().catch(() => null)
          note = out?.sent ? ` ${first} has a confirmation.` : ` Confirmation not sent${out?.message ? `: ${out.message}` : ''}.`
        } catch { note = ' No signal, so no confirmation went.' }
      }
      const rep = repeats > 0 ? ` Repeats ${REPEATS.find((r) => r.key === repeat)?.label.toLowerCase()}, ${repeats} more booked.` : ''
      onBooked(job, `Booked: ${title.trim()} for ${first}, ${whenLabel.toLowerCase()}${slotText ? ` ${slotText}` : ''}.${note}${rep}`)
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not book it. Try again.')
    } finally { setBusy(false) }
  }

  const section = 'px-5 pb-2 pt-5 text-sm font-bold text-slate-500'
  const row = 'block w-full border-0 bg-white px-5 py-4 text-[17px] text-slate-900 outline-none placeholder:text-slate-400'
  const chip = (on: boolean) => `h-10 shrink-0 rounded-full border-[1.5px] px-3.5 text-[15px] font-semibold ${on ? 'border-[#16A34A] bg-green-50 text-green-800' : 'border-slate-200 bg-white text-slate-700'}`
  const box = (on: boolean) => `h-12 rounded-xl border-[1.5px] text-sm font-bold ${on ? 'border-[#16A34A] bg-green-50 text-green-800' : 'border-slate-200 bg-white text-slate-900'}`

  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-[#F2F3F5] md:inset-y-6 md:left-1/2 md:w-[430px] md:-translate-x-1/2 md:overflow-hidden md:rounded-[28px] md:shadow-2xl">
      {/* Top bar */}
      <div className="flex items-center justify-between gap-2 px-4 pb-3 pt-[calc(0.75rem+env(safe-area-inset-top))]">
        <button type="button" onClick={onClose} aria-label="Close" className="flex h-11 w-11 items-center justify-center rounded-full border border-slate-200 bg-white">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden><path d="M18 6 6 18M6 6l12 12" /></svg>
        </button>
        <h2 className="text-lg font-extrabold">New job</h2>
        <button type="button" onClick={book} disabled={busy}
          className={`h-11 rounded-full px-5 text-base font-bold ${ready ? 'bg-[#16A34A] text-white' : 'bg-slate-200 text-slate-400'}`}>
          {busy ? '…' : 'Save'}
        </button>
      </div>

      <div className="flex-1 overflow-y-auto pb-[calc(2rem+env(safe-area-inset-bottom))]">
        {/* Say it: fills the form from one sentence */}
        <div className="mx-4 mb-1 rounded-2xl border border-slate-200 bg-white p-3">
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 text-sm text-slate-600">{spoken ? <span className="text-slate-900">{spoken}</span> : 'Say it: "Sarah Jones, 12 Beach Rd Burleigh, Tuesday morning, two downlights, 0412 345 678"'}</span>
            <MicButton value={spoken} onChange={setSpoken} label="Say it" />
          </div>
          {spoken.trim() && (
            <button type="button" disabled={parsing} onClick={fillFromVoice} className="mt-2 h-11 w-full rounded-xl bg-slate-900 text-sm font-bold text-white disabled:opacity-60">
              {parsing ? 'Filling it in…' : 'Fill in the form'}
            </button>
          )}
        </div>

        {/* Customer */}
        <p className={section}>Customer</p>
        <div className="relative border-y border-slate-200">
          <input value={name} onChange={(e) => { setName(e.target.value); setPicked(null) }}
            onFocus={() => setNameFocus(true)} onBlur={() => setTimeout(() => setNameFocus(false), 150)}
            placeholder="Customer or business name" autoComplete="off" className={row} />
          {showMatches && (
            <div className="border-t border-slate-100 bg-white">
              {matches.map((c) => (
                <button key={c.name} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(c)}
                  className="flex w-full items-center gap-3 border-b border-slate-100 px-5 py-3 text-left last:border-b-0 active:bg-slate-50">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-green-100 text-sm font-bold text-green-800">{c.name[0]?.toUpperCase()}</span>
                  <span className="min-w-0">
                    <span className="block truncate text-base font-semibold">{c.name}</span>
                    {c.address && <span className="block truncate text-sm text-slate-500">{c.address}</span>}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
        {picked && <p className="px-5 pt-1.5 text-xs text-[#15803D]">Existing customer. Address and contact filled in.</p>}

        {/* Job */}
        <p className={section}>Job</p>
        <div className="border-y border-slate-200 bg-white">
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="What's the job?" className={row} />
          <div className="flex gap-2 overflow-x-auto px-5 pb-3.5 [scrollbar-width:none]">
            {JOB_TYPES.map((t) => (
              <button key={t} type="button" onClick={() => setTitle(t)} className={chip(title === t)}>{t}</button>
            ))}
          </div>
        </div>

        {/* Gear */}
        <p className={section}>Gear for the job <span className="font-normal">(optional)</span></p>
        <div className="border-y border-slate-200 bg-white">
          <div className="flex gap-2 overflow-x-auto px-5 pb-1 pt-3.5 [scrollbar-width:none]">
            {QUOTE_PRESETS.filter((p) => p.materials.length).map((p) => (
              <button key={p.key} type="button" onClick={() => addPresetGear(p.key)} className={chip(false)}>+ {p.name}</button>
            ))}
          </div>
          {gear.map((g, i) => (
            <div key={`${g.material_id ?? g.label}-${i}`} className="flex items-center gap-2 border-t border-slate-100 px-5 py-2.5">
              <span className="min-w-0 flex-1 truncate text-[15px]">{g.label}</span>
              <button type="button" aria-label="One less" onClick={() => setGear(gear.map((x, j) => (j === i ? { ...x, quantity: Math.max(1, x.quantity - 1) } : x)))} className="h-9 w-9 rounded-full border border-slate-200 font-bold">−</button>
              <span className="w-8 text-center text-[15px] font-bold">{g.quantity}</span>
              <button type="button" aria-label="One more" onClick={() => setGear(gear.map((x, j) => (j === i ? { ...x, quantity: x.quantity + 1 } : x)))} className="h-9 w-9 rounded-full border border-slate-200 font-bold">+</button>
              <button type="button" aria-label={`Remove ${g.label}`} onClick={() => setGear(gear.filter((_, j) => j !== i))} className="h-9 w-8 text-slate-400">✕</button>
            </div>
          ))}
          {gearSearch === null ? (
            <button type="button" onClick={() => setGearSearch('')} className="w-full border-t border-slate-100 px-5 py-3.5 text-left text-[15px] font-semibold text-[#15803D]">+ Add from your material list</button>
          ) : (
            <div className="border-t border-slate-100">
              <input autoFocus value={gearSearch} onChange={(e) => setGearSearch(e.target.value)} placeholder="Search: GPO, downlight, 3025…" className={row} />
              {gearMatches.map((m) => (
                <button key={m.id} type="button" onClick={() => { addGear({ material_id: m.id, label: displayName(m), quantity: 1 }); setGearSearch(null) }}
                  className="flex w-full items-center gap-2 border-t border-slate-100 px-5 py-3 text-left active:bg-slate-50">
                  <span className="min-w-0 flex-1 truncate text-[15px]">{displayName(m)}</span>
                  {m.code && <span className="text-xs text-slate-400">{m.code}</span>}
                </button>
              ))}
            </div>
          )}
        </div>
        <p className="px-5 pt-1.5 text-xs text-slate-500">Shows on the job so the crew know what&apos;s allowed for. No prices.</p>

        {/* Address */}
        <p className={section}>Job address</p>
        <div className="border-y border-slate-200">
          <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Street, suburb" autoComplete="street-address" className={row} />
        </div>

        {/* When */}
        <p className={section}>When</p>
        <div className="space-y-2 border-y border-slate-200 bg-white px-5 py-3.5">
          <div className="grid grid-cols-4 gap-2">
            {days.map((d) => (
              <button key={d.key} type="button" onClick={() => setWhen(d.key)} className={box(when === d.key)}>{d.label}</button>
            ))}
            <label className={`${box(Boolean(when && !days.some((d) => d.key === when)))} relative flex items-center justify-center`}>
              {when && !days.some((d) => d.key === when) ? whenLabel : 'Pick…'}
              <input type="date" min={ymd(today)} onChange={(e) => e.target.value && setWhen(e.target.value)} className="absolute inset-0 opacity-0" aria-label="Pick a date" />
            </label>
          </div>
          <div className="grid grid-cols-4 gap-1.5">
            {SLOTS.map((t) => (
              <button key={t.key} type="button" onClick={() => setSlot(t.key)} className={`h-11 rounded-xl border-[1.5px] text-[13px] font-bold ${slot === t.key ? 'border-[#16A34A] bg-green-50 text-green-800' : 'border-slate-200 bg-white'}`}>{t.label}</button>
            ))}
          </div>
          {slot === 'time' && (
            <input type="time" value={time} step={900} onChange={(e) => e.target.value && setTime(e.target.value)} aria-label="Start time"
              className="h-12 w-full rounded-xl border border-slate-300 bg-white px-3 text-[17px] outline-none focus:border-[#16A34A]" />
          )}
          <div>
            <p className="pb-1.5 pt-1 text-[13px] font-bold text-slate-500">Repeat</p>
            <div className="flex gap-1.5 overflow-x-auto">
              {REPEATS.map((r) => (
                <button key={r.key} type="button" onClick={() => setRepeat(r.key)} className={chip(repeat === r.key)}>{r.label}</button>
              ))}
            </div>
          </div>
          {sameDay.length > 0 && (
            <div className={`rounded-xl px-3 py-2.5 text-[13px] ${clashes.length ? 'bg-amber-50 text-amber-900' : 'bg-slate-50 text-slate-600'}`}>
              <p className="font-bold">{clashes.length ? 'Heads up, you are already booked then:' : `Already on ${whenLabel.toLowerCase()}:`}</p>
              {sameDay.slice(0, 4).map((j) => (
                <p key={j.id} className="truncate">{slotLabel(j) || 'Anytime'} · {j.customer_name || j.title}</p>
              ))}
            </div>
          )}
        </div>

        {/* Contact */}
        <p className={section}>Contact details</p>
        <div className="divide-y divide-slate-100 border-y border-slate-200 bg-white">
          {([
            ['person', 'Contact on site', 'text', 'name'],
            ['mobile', 'Mobile', 'tel', 'tel'],
            ['email', 'Email', 'email', 'email'],
          ] as const).map(([k, label, type, ac]) => (
            <label key={k} className="flex items-center gap-3 px-5">
              <span className="w-28 shrink-0 text-[15px] font-semibold text-[#15803D]">{label}</span>
              <input type={type} autoComplete={ac} value={contact[k]} onChange={(e) => setContact({ ...contact, [k]: e.target.value })}
                className="min-w-0 flex-1 border-0 bg-transparent py-4 text-[17px] text-slate-900 outline-none" />
            </label>
          ))}
        </div>
        <p className="px-5 pt-1.5 text-xs text-slate-500">Skip anything you don&apos;t need.</p>
        {calloutFee != null && (
          <button type="button" onClick={() => setChargeCallout(!chargeCallout)}
            className={`mx-4 mt-3 flex min-h-[52px] w-[calc(100%-2rem)] items-center gap-3 rounded-2xl border px-3 py-2.5 text-left ${chargeCallout ? 'border-green-200 bg-green-50' : 'border-slate-200 bg-white'}`}>
            <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border-2 ${chargeCallout ? 'border-[#16A34A] bg-[#16A34A] text-white' : 'border-slate-300'}`}>{chargeCallout ? '✓' : ''}</span>
            <span className="text-[15px]"><b>Call-out fee</b> ${calloutFee} + GST <span className="text-slate-500">· goes on the invoice</span></span>
          </button>
        )}
        {canConfirm && (
          <button type="button" onClick={() => setConfirm(!confirm)}
            className={`mx-4 mt-3 flex min-h-[52px] w-[calc(100%-2rem)] items-center gap-3 rounded-2xl border px-3 py-2.5 text-left ${confirm ? 'border-green-200 bg-green-50' : 'border-slate-200 bg-white'}`}>
            <span className={`flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-full border-2 ${confirm ? 'border-[#16A34A] bg-[#16A34A]' : 'border-slate-300 bg-white'}`}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
            </span>
            <span className="min-w-0">
              <span className="block text-[15px] font-semibold">Send {name.trim().split(' ')[0] || 'them'} a confirmation</span>
              <span className="block text-xs text-slate-500">Now, and a reminder the day before. By text from your plan&apos;s texts, or email.</span>
            </span>
          </button>
        )}

        {/* Notes */}
        <p className={section}>Notes for the job</p>
        <div className="border-y border-slate-200">
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={4}
            placeholder="Gate code, parking, what they asked for…" className={`${row} resize-none`} />
        </div>

        {err && <p className="mx-5 mt-3 rounded-xl bg-red-50 px-3 py-2.5 text-sm text-red-700">{err}</p>}

        <div className="px-4 pt-5">
          <button type="button" onClick={book} disabled={busy}
            className={`h-[58px] w-full rounded-[18px] text-lg font-bold ${ready ? 'bg-[#16A34A] text-white active:bg-[#15803D]' : 'bg-slate-200 text-slate-400'}`}>
            {busy ? 'Booking…' : 'Book it'}
          </button>
          <p className="mt-2 text-center text-[13px] text-slate-500">
            {ready ? `${title.trim()} for ${name.trim()}, ${whenLabel.toLowerCase()}${slotText ? ` ${slotText}` : ''}.` : 'Only the customer, the job and the day are needed.'}
          </p>
        </div>
      </div>
    </div>
  )
}

/** Give an undated job (often an accepted quote) a day and a time, and tell the customer. */
function BookInSheet({ job, onClose, onDone }: { job: Job; onClose: () => void; onDone: (text: string, day: string) => void }) {
  const days = useMemo(() => {
    const out: { key: string; label: string }[] = []
    const d = new Date()
    for (let i = 0; out.length < 8 && i < 14; i++) {
      const x = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i)
      if (x.getDay() === 0) continue
      out.push({ key: ymd(x), label: i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : x.toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric' }) })
    }
    return out
  }, [])
  const [when, setWhen] = useState<string | null>(null)
  const [slot, setSlot] = useState<Slot>('morning')
  const [time, setTime] = useState('08:00')
  const [tell, setTell] = useState(Boolean(job.customer_phone || job.customer_email))
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const first = (job.customer_name ?? '').split(' ')[0] || 'the customer'
  const save = async () => {
    if (!when) { setErr('Pick a day.'); return }
    setBusy(true); setErr(null)
    try {
      await updateJob(job.id, {
        due_date: when,
        scheduled_start: slot === 'time' ? time : null,
        arrival_window: slot === 'morning' || slot === 'afternoon' ? slot : null,
      })
      let note = ''
      if (tell) {
        const r = await fetch(`/api/jobs/${job.id}/confirm`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ send: true }) }).catch(() => null)
        const out = r ? await r.json().catch(() => null) : null
        note = out?.sent ? ` ${first} has a confirmation.` : ' Confirmation not sent.'
      }
      onDone(`Booked in: ${job.customer_name || job.title}, ${days.find((d) => d.key === when)?.label.toLowerCase() ?? when}.${note}`, when)
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not book it in.'); setBusy(false) }
  }
  return (
    <div className="fixed inset-0 z-[60] flex items-end bg-black/30 md:items-center md:justify-center" onClick={onClose}>
      <div className="w-full rounded-t-[26px] bg-white p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] md:max-w-md md:rounded-[26px]" onClick={(e) => e.stopPropagation()}>
        <p className="text-lg font-extrabold">Book in {job.customer_name || job.title}</p>
        <p className="text-sm text-slate-500">{job.customer_name ? job.title : job.customer_address}</p>
        <div className="mt-4 grid grid-cols-4 gap-1.5">
          {days.map((d) => (
            <button key={d.key} type="button" onClick={() => setWhen(d.key)}
              className={`h-12 rounded-xl border-[1.5px] text-[13px] font-bold ${when === d.key ? 'border-[#16A34A] bg-green-50 text-green-800' : 'border-slate-200 bg-white'}`}>{d.label}</button>
          ))}
        </div>
        <div className="mt-2 grid grid-cols-4 gap-1.5">
          {SLOTS.map((t) => (
            <button key={t.key} type="button" onClick={() => setSlot(t.key)}
              className={`h-11 rounded-xl border-[1.5px] text-[13px] font-bold ${slot === t.key ? 'border-[#16A34A] bg-green-50 text-green-800' : 'border-slate-200 bg-white'}`}>{t.label}</button>
          ))}
        </div>
        {slot === 'time' && <input type="time" value={time} step={900} onChange={(e) => e.target.value && setTime(e.target.value)} className="mt-2 h-12 w-full rounded-xl border border-slate-300 px-3 text-[17px]" />}
        {(job.customer_phone || job.customer_email) && (
          <button type="button" onClick={() => setTell(!tell)} className={`mt-3 flex min-h-[48px] w-full items-center gap-3 rounded-xl border px-3 text-left text-[15px] ${tell ? 'border-green-200 bg-green-50' : 'border-slate-200'}`}>
            <span className={`flex h-6 w-6 items-center justify-center rounded-md border-2 ${tell ? 'border-[#16A34A] bg-[#16A34A] text-white' : 'border-slate-300'}`}>{tell ? '✓' : ''}</span>
            Send {first} a booking confirmation
          </button>
        )}
        {err && <p className="mt-2 text-sm text-red-700">{err}</p>}
        <button type="button" disabled={busy} onClick={save} className="mt-4 h-14 w-full rounded-2xl bg-[#16A34A] text-lg font-bold text-white disabled:opacity-60">{busy ? 'Booking…' : 'Book it in'}</button>
      </div>
    </div>
  )
}
