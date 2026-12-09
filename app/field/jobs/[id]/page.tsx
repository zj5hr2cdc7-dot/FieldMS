'use client'

import { use, useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useAuthContext } from '@/context/AuthContext'
import { getJob, updateJob } from '@/lib/jobs'
import { updateJobStatusOfflineAware } from '@/lib/offline-queue'
import { startEntry, endEntry, getOpenEntries, type TimeEntry } from '@/lib/time-tracking'
import { getPhotosForJob } from '@/lib/photos'
import { listUsed, type MaterialUsed } from '@/lib/materials'
import { addNote, confirmJobSheet, listNotes, saveWorkCompleted, type JobNote } from '@/lib/job-notes'
import type { Job } from '@/types/database'
import { isOffice, normaliseRole } from '@/lib/roles'
import { getSmokeCheck, isSmokeJob, smokeSummary, type SmokeCheck } from '@/lib/smoke'
import MicButton from '@/components/MicButton'
import { withTimeout } from '@/lib/with-timeout'
import { compareGear, listPlanned, type PlannedItem } from '@/lib/planned-gear'
import { pastJobsAt, type PastJob } from '@/lib/job-history'
import { listSafetyDocs, type SafetyDoc } from '@/lib/safety'
import { getTestSheetForJob } from '@/lib/testsheets'
import { createClient } from '@/utils/supabase/client'

// One job, start to finish, on a phone. The screen always shows the ONE
// thing to do next: Head off → On site → Wrap up → Done. Owners (and sole
// traders) get a Get paid step after Done; the crew never sees money.

type JobWithWork = Job & { work_completed?: string | null }
type Stage = 'head_off' | 'travelling' | 'on_site' | 'wrap_up' | 'done'

const GREEN = 'bg-[#16A34A] active:bg-[#15803D]'

function firstName(name: string | null | undefined) {
  return (name ?? '').trim().split(/\s+/)[0] || 'the customer'
}

function suburb(address: string | null) {
  if (!address) return ''
  const parts = address.split(',').map((p) => p.trim()).filter(Boolean)
  return (parts[1] ?? parts[0]).replace(/\b(QLD|NSW|VIC|SA|WA|TAS|NT|ACT)\b.*$/i, '').trim()
}

function mins(fromIso: string | null | undefined) {
  if (!fromIso) return ''
  const m = Math.max(0, Math.round((Date.now() - new Date(fromIso).getTime()) / 60000))
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`
}

export default function FieldJobDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id: jobId } = use(params)
  const router = useRouter()
  const { currentTenant, session, userRole } = useAuthContext()
  const userId = session?.user?.id
  // office: owner or manager (job sheet counts as checked when they finish it).
  // owner: the only one who sends invoices.
  const office = isOffice(userRole)
  const owner = normaliseRole(userRole) === 'owner'

  const [job, setJob] = useState<JobWithWork | null>(null)
  const [open, setOpen] = useState<TimeEntry[]>([])
  const [notes, setNotes] = useState<JobNote[]>([])
  const [photos, setPhotos] = useState(0)
  const [used, setUsed] = useState<MaterialUsed[]>([])
  const [smoke, setSmoke] = useState<SmokeCheck | null>(null)
  const [planned, setPlanned] = useState<PlannedItem[]>([])
  const [safety, setSafety] = useState<SafetyDoc[]>([])
  const [testSheet, setTestSheet] = useState<{ status: string } | null>(null)
  const [formsDone, setFormsDone] = useState(0)
  const [past, setPast] = useState<PastJob[]>([])
  const [showPast, setShowPast] = useState(false)
  const [wrapping, setWrapping] = useState(false)
  const [work, setWork] = useState('')
  const [noteDraft, setNoteDraft] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    const j = (await getJob(jobId)) as JobWithWork | null
    setJob(j)
    if (j) setWork((w) => w || j.work_completed || '')
    if (userId) setOpen(await getOpenEntries(userId))
    setLoading(false)
    listNotes(jobId).then(setNotes).catch(() => setNotes([]))
    getPhotosForJob(jobId).then((p) => setPhotos(p.length)).catch(() => setPhotos(0))
    listUsed(jobId).then(setUsed).catch(() => setUsed([]))
    listPlanned(jobId).then(setPlanned).catch(() => setPlanned([]))
    if (currentTenant) listSafetyDocs(currentTenant.id, jobId).then(setSafety).catch(() => setSafety([]))
    getTestSheetForJob(jobId).then((t) => setTestSheet(t ? { status: t.status } : null)).catch(() => setTestSheet(null))
    createClient().from('form_submissions').select('id', { count: 'exact', head: true }).eq('job_id', jobId).in('status', ['completed', 'approved'])
      .then(({ count }) => setFormsDone(count ?? 0), () => setFormsDone(0))
    if (j && currentTenant) pastJobsAt(currentTenant.id, j.customer_address, jobId).then(setPast).catch(() => setPast([]))
    if (j && isSmokeJob(j)) getSmokeCheck(jobId).then(setSmoke).catch(() => setSmoke(null))
  }, [jobId, userId, currentTenant])

  useEffect(() => {
    let alive = true
    ;(async () => { try { await refresh() } catch { if (alive) setLoading(false) } })()
    return () => { alive = false }
  }, [refresh])

  if (loading) return <p className="py-10 text-center text-slate-400">Loading job…</p>
  if (!job) return <p className="py-10 text-center text-slate-400">Job not found.</p>

  const travel = open.find((e) => e.kind === 'travel' && e.job_id === jobId)
  const onJob = open.find((e) => e.kind !== 'travel' && e.job_id === jobId)
  const stage: Stage =
    job.status === 'completed' ? 'done'
      : job.status === 'in_progress' ? (wrapping ? 'wrap_up' : 'on_site')
        : travel ? 'travelling' : 'head_off'
  const stepIndex = stage === 'head_off' || stage === 'travelling' ? 0 : stage === 'on_site' ? 1 : stage === 'wrap_up' ? 2 : 3
  const mapsUrl = job.customer_address ? `https://maps.google.com/?q=${encodeURIComponent(job.customer_address)}` : null
  const who = job.customer_name || job.title
  const bookedFor = (() => {
    if (!job.due_date || job.status === 'completed') return ''
    const d = new Date(job.due_date.slice(0, 10) + 'T12:00:00')
    const days = Math.round((new Date(d.toDateString()).getTime() - new Date(new Date().toDateString()).getTime()) / 86400000)
    const day = days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : days === -1 ? 'Yesterday' : d.toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' })
    const win = job.arrival_window === 'morning' ? 'morning' : job.arrival_window === 'afternoon' ? 'afternoon' : job.scheduled_start ? (() => { const [h, m] = job.scheduled_start!.split(':').map(Number); return `${h % 12 || 12}:${String(m || 0).padStart(2, '0')}${h < 12 ? 'am' : 'pm'}` })() : ''
    return win ? `${day}, ${win}` : day
  })()
  const fname = firstName(job.customer_name)

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setMsg(null)
    try { await withTimeout(fn(), 20000) } catch (e) { setMsg(e instanceof Error ? e.message : 'Something went wrong. Try again.') } finally { setBusy(false) }
  }

  const onMyWay = () => run(async () => {
    if (!currentTenant || !userId) return
    await startEntry(currentTenant.id, userId, 'travel', jobId)
    // Texts (or emails) the customer that you're on the way, with a live
    // tracking link. Never blocks heading off if it fails.
    if (job.customer_phone || job.customer_email) {
      try {
        const res = await fetch(`/api/jobs/${jobId}/events`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ event_type: 'travel_started' }),
        })
        const out = await res.json().catch(() => null)
        const told = res.ok && out?.notification && Object.values(out.notification as Record<string, { status?: string }>).some((c) => c?.status === 'sent')
        setMsg(told ? `${fname} knows you're on the way.` : `Couldn't message ${fname}${out?.notificationMessage ? ` (${out.notificationMessage})` : ''}. Give them a call if you need to.`)
      } catch {
        setMsg(`No signal, so ${fname} wasn't told you're on the way.`)
      }
    }
    await refresh()
  })

  // When the business requires it, a signed JSEA or SWMS comes first.
  const needsSafety = Boolean(currentTenant?.jsea_required) && !safety.some((s) => s.status === 'signed')
  const startJob = () => run(async () => {
    if (needsSafety) { router.push(`/field/safety?job=${job.id}`); return }
    const { queued } = await updateJobStatusOfflineAware(job.id, 'in_progress')
    if (travel) await endEntry(travel.id)
    setJob({ ...job, status: 'in_progress' })
    if (queued) setMsg('No signal. Saved, and it will sync when you are back in range.')
    await refresh().catch(() => {})
  })

  const fillFromTicks = () => {
    const lines: string[] = []
    if (smoke?.completed_at) lines.push(smokeSummary(smoke))
    // The smoke summary already covers the alarms; list everything else.
    const rest = smoke?.completed_at ? used.filter((u) => !/smoke/i.test(u.label)) : used
    if (rest.length) lines.push('Supplied and installed ' + rest.map((u) => `${u.quantity} x ${u.label}`).join(', ') + '.')
    if (job.description) lines.push(job.description.split('\n')[0])
    setWork(lines.join(' ') || 'Completed works as requested.')
  }

  const complete = () => run(async () => {
    if (!work.trim()) { setMsg('Say what you did first. That is all that is needed.'); return }
    await saveWorkCompleted(job.id, work)
    const { queued } = await updateJobStatusOfflineAware(job.id, 'completed')
    // The owner or a manager finishing a job is the office: no check needed.
    if (office && userId && !queued) await confirmJobSheet(job.id, userId).catch(() => {})
    setJob({ ...job, status: 'completed', work_completed: work.trim() })
    setWrapping(false)
    if (queued) setMsg('No signal. Saved, and it will sync when you are back in range.')
  })

  const saveNote = () => run(async () => {
    if (!currentTenant || !userId || !noteDraft?.trim()) return
    await addNote(currentTenant.id, job.id, userId, noteDraft)
    setNoteDraft(null)
    setNotes(await listNotes(job.id))
  })

  const gearRows = compareGear(planned, used)
  const extras = gearRows.filter((r) => r.unplanned || r.extra > 0)
  const smokeTask = isSmokeJob(job) ? [{
    title: 'Smoke alarm checklist',
    hint: smoke?.completed_at ? `${smoke.alarms.length} alarms, all compliant. Certificate ready.` : smoke?.alarms?.length ? `${smoke.alarms.length} alarms added, not finished` : 'Room by room. Makes the certificate',
    done: Boolean(smoke?.completed_at),
    href: `/field/smoke?job=${job.id}`,
  }] : []
  const safetyDone = safety.some((s) => s.status === 'signed')
  const tasks = [
    {
      title: 'Safety (JSEA / SWMS)',
      hint: safetyDone ? `${safety.filter((s) => s.status === 'signed').map((s) => s.kind.toUpperCase()).join(' + ')} signed` : safety.length ? 'Started, not signed off yet' : 'Pre-start before you begin. 2 minutes',
      done: safetyDone,
      href: `/field/safety?job=${job.id}`,
    },
    ...smokeTask,
    { title: 'Photos', hint: photos ? `${photos} photo${photos === 1 ? '' : 's'}` : 'Before and after shots', done: photos > 0, href: `/field/photos?job=${job.id}` },
    { title: 'Materials used', hint: used.length ? used.map((u) => `${u.quantity} x ${u.label}`).join(', ') : 'Pick from your list, no codes', done: used.length > 0, href: `/field/materials?job=${job.id}` },
    {
      title: 'Test sheet & certificate',
      hint: testSheet?.status === 'completed' ? 'Done. The certificate goes with the invoice' : testSheet ? 'Started, not finished' : 'Circuit tests. Makes the electrical safety certificate',
      done: testSheet?.status === 'completed',
      href: `/dashboard/test-sheets?job=${job.id}`,
    },
    { title: 'Other forms', hint: formsDone ? `${formsDone} form${formsDone === 1 ? '' : 's'} done` : 'Job sheet and anything else', done: formsDone > 0, href: `/field/forms?job=${job.id}` },
  ]

  return (
    <div className="-mx-4 -mt-4 min-h-full bg-[#F4F6F4] pb-6 text-slate-900">
      <div className="flex items-center justify-between px-4 pb-1 pt-4">
        <button type="button" onClick={() => router.push(office ? '/dashboard' : '/field')} aria-label="Back"
          className="flex h-11 w-11 items-center justify-center rounded-full border border-slate-200 bg-white active:bg-slate-50">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M15 18l-6-6 6-6" /></svg>
        </button>
        <span className={`rounded-full px-2.5 py-1.5 text-xs font-bold ${stage === 'done' ? 'bg-[#16A34A] text-white' : stage === 'travelling' ? 'bg-sky-100 text-sky-800' : stage === 'head_off' ? 'bg-slate-100 text-slate-700' : 'bg-green-100 text-green-800'}`}>
          {{ head_off: 'To do', travelling: 'On the way', on_site: 'On site', wrap_up: 'Wrapping up', done: 'Done' }[stage]}
        </span>
      </div>

      <div className="px-5 pt-2">
        <h1 className="text-[26px] font-extrabold leading-tight tracking-tight">{who}</h1>
        {job.customer_name && <p className="mt-1 text-base text-slate-700">{job.title}</p>}
        {bookedFor && <p className="mt-0.5 text-sm font-semibold text-[#15803D]">{bookedFor}</p>}
        <div className="mt-3.5 grid grid-cols-2 gap-2">
          {mapsUrl ? (
            <a href={mapsUrl} target="_blank" rel="noreferrer" className="flex min-h-[52px] items-center gap-2 rounded-2xl border border-slate-200 bg-white px-3 py-2 active:bg-slate-50">
              <PinIcon />
              <span className="min-w-0"><span className="block truncate text-[13px] font-bold">{job.customer_address?.split(',')[0]}</span><span className="block truncate text-xs text-slate-500">{suburb(job.customer_address) || 'Directions'}</span></span>
            </a>
          ) : <span />}
          {job.customer_phone ? (
            <a href={`tel:${job.customer_phone}`} className="flex min-h-[52px] items-center gap-2 rounded-2xl border border-slate-200 bg-white px-3 py-2 active:bg-slate-50">
              <PhoneIcon />
              <span className="min-w-0"><span className="block truncate text-[13px] font-bold">{fname}</span><span className="block text-xs text-slate-500">Call</span></span>
            </a>
          ) : <span />}
        </div>
      </div>

      <div className={`grid gap-1.5 px-5 pt-5 ${owner ? 'grid-cols-4' : 'grid-cols-3'}`}>
        {(owner ? ['Head off', 'On site', 'Wrap up', 'Get paid'] : ['Head off', 'On site', 'Wrap up']).map((label, i) => (
          <div key={label} className="flex flex-col gap-1.5">
            <div className={`h-1.5 rounded-full ${i < stepIndex ? 'bg-[#16A34A]' : i === stepIndex ? 'bg-green-300' : 'bg-slate-200'}`} />
            <span className={`text-xs ${i === stepIndex ? 'font-bold text-slate-900' : i < stepIndex ? 'text-slate-900' : 'text-slate-400'}`}>{label}</span>
          </div>
        ))}
      </div>

      {msg && <p className="mx-4 mt-3 rounded-xl bg-amber-50 px-3 py-2.5 text-sm text-amber-900">{msg}</p>}

      <div className="mx-4 mt-4 rounded-[22px] bg-white p-[18px] shadow-[0_1px_2px_rgba(16,24,20,0.06),0_8px_24px_rgba(16,24,20,0.06)]">
        {stage === 'head_off' && (
          <>
            <Eyebrow>Next</Eyebrow>
            <p className="mt-1.5 text-xl font-bold">Heading to site?</p>
            <p className="mt-1 text-sm text-slate-600">Starts your travel time{job.customer_phone || job.customer_email ? ` and lets ${fname} know you're coming, with a live map` : ''}.</p>
            <BigButton onClick={onMyWay} busy={busy} className={GREEN}>I&apos;m on my way</BigButton>
            <button type="button" onClick={startJob} disabled={busy} className="mt-2 h-11 w-full text-[15px] font-semibold text-slate-700">{needsSafety ? 'Already here, do the pre-start' : 'Already here, start job'}</button>
          </>
        )}

        {stage === 'travelling' && (
          <>
            <Eyebrow>On the way · {mins(travel?.started_at)}</Eyebrow>
            <p className="mt-1.5 text-xl font-bold">Tap when you get there</p>
            <p className="mt-1 text-sm text-slate-600">Travel time stops and job time starts.</p>
            <BigButton onClick={startJob} busy={busy} className={GREEN}>{needsSafety ? 'I\'ve arrived, do the pre-start' : 'I\'ve arrived, start job'}</BigButton>
            {needsSafety && <p className="mt-2 text-center text-xs text-slate-500">Your business needs a signed JSEA before work starts.</p>}
          </>
        )}

        {stage === 'on_site' && (
          <>
            <div className="flex items-baseline justify-between">
              <Eyebrow>On site{onJob ? ` · ${mins(onJob.started_at)}` : ''}</Eyebrow>
              <span className="text-[13px] font-semibold text-slate-500">{tasks.filter((t) => t.done).length + (notes.length ? 1 : 0)} of {tasks.length + 1} done</span>
            </div>
            <p className="mb-3 mt-1.5 text-xl font-bold">Do the job, tick as you go</p>
            <div className="flex flex-col gap-2">
              {tasks.map((t) => (
                <Link key={t.title} href={t.href}
                  className={`flex min-h-14 items-center gap-3 rounded-2xl border px-3 py-2.5 active:opacity-80 ${t.done ? 'border-green-200 bg-green-50' : 'border-slate-200 bg-white'}`}>
                  <Tick on={t.done} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-base font-semibold">{t.title}</span>
                    <span className="block truncate text-[13px] text-slate-500">{t.hint}</span>
                  </span>
                </Link>
              ))}
              <button type="button" onClick={() => setNoteDraft('')}
                className={`flex min-h-14 items-center gap-3 rounded-2xl border px-3 py-2.5 text-left ${notes.length ? 'border-green-200 bg-green-50' : 'border-slate-200 bg-white'}`}>
                <Tick on={notes.length > 0} />
                <span className="min-w-0 flex-1">
                  <span className="block text-base font-semibold">Note for the office</span>
                  <span className="block truncate text-[13px] text-slate-500">{notes[0]?.body ?? 'Optional'}</span>
                </span>
              </button>
            </div>
            <BigButton onClick={() => setWrapping(true)} busy={false} className="bg-slate-900 active:bg-black">Wrap up job</BigButton>
          </>
        )}

        {stage === 'wrap_up' && (
          <>
            <Eyebrow>Wrap up</Eyebrow>
            <label htmlFor="work" className="mb-2 mt-1.5 block text-xl font-bold">What did you do today?</label>
            <textarea id="work" rows={4} value={work} onChange={(e) => setWork(e.target.value)}
              placeholder="e.g. Fitted off 12 GPOs and 18 downlights. Tested RCDs, all passed."
              className="w-full resize-none rounded-2xl border-[1.5px] border-slate-300 p-3 text-base leading-snug outline-none focus:border-[#16A34A]" />
            <div className="mt-2 flex flex-wrap items-center gap-3">
              <MicButton value={work} onChange={setWork} label="Say it" />
              <button type="button" onClick={fillFromTicks} className="py-1.5 text-sm font-semibold text-[#15803D]">Use what I ticked</button>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Link href={`/field/photos?job=${job.id}`} className="flex min-h-[52px] items-center justify-center rounded-2xl border border-slate-200 bg-white text-[15px] font-semibold">After photos</Link>
              <Link href={`/field/forms?job=${job.id}`} className="flex min-h-[52px] items-center justify-center rounded-2xl border border-slate-200 bg-white text-[15px] font-semibold">Customer sign</Link>
            </div>
            <BigButton onClick={complete} busy={busy} disabled={!work.trim()} className={work.trim() ? GREEN : 'bg-slate-200 !text-slate-400'}>Complete job</BigButton>
            <p className="mt-2 text-center text-[13px] text-slate-500">{work.trim() ? 'Photos and signature are optional.' : 'Say what you did first. That is all that is needed.'}</p>
            <button type="button" onClick={() => setWrapping(false)} className="mt-1 h-10 w-full text-sm font-semibold text-slate-500">Back to the job</button>
          </>
        )}

        {stage === 'done' && (
          <div className="flex flex-col items-center py-2 text-center">
            <span className="flex h-16 w-16 items-center justify-center rounded-full bg-green-100 text-[#15803D]">
              <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
            </span>
            <p className="mt-3 text-[22px] font-extrabold">Job done</p>
            <p className="mt-1 text-[15px] text-slate-600">{owner ? 'Your invoice is ready to send.' : office ? 'Job sheet confirmed. The owner sends the invoice.' : 'Sent to the office to check. Nice work.'}</p>
            {owner ? (
              <Link href={`/dashboard/finish/${job.id}`} className={`mt-4 flex h-14 w-full items-center justify-center rounded-2xl text-[17px] font-bold text-white ${GREEN}`}>Get paid</Link>
            ) : (
              <Link href={office ? '/dashboard' : '/field'} className={`mt-4 flex h-14 w-full items-center justify-center rounded-2xl text-[17px] font-bold text-white ${GREEN}`}>Back to today</Link>
            )}
            <button type="button" disabled={busy} onClick={() => run(async () => { await updateJob(job.id, { status: 'in_progress' }); await refresh() })}
              className="mt-2 h-10 text-sm font-semibold text-slate-500">Reopen job</button>
          </div>
        )}
      </div>

      <Link href={`/field/incident?job=${job.id}`} className="mx-4 mt-3.5 flex h-11 items-center justify-center rounded-2xl border border-slate-200 bg-white text-sm font-semibold text-slate-600">
        Report an incident or near miss
      </Link>

      {past.length > 0 && (
        <div className="mx-4 mt-3.5 overflow-hidden rounded-[18px] border border-slate-200 bg-white">
          <button type="button" onClick={() => setShowPast(!showPast)} className="flex w-full items-center gap-3 px-4 py-3.5 text-left">
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-bold text-slate-900">Been here before</span>
              <span className="block text-sm text-slate-500">{past.length} earlier job{past.length === 1 ? '' : 's'} at this address</span>
            </span>
            <span className="text-sm font-semibold text-[#15803D]">{showPast ? 'Hide' : 'Show'}</span>
          </button>
          {showPast && past.map((p) => (
            <Link key={p.id} href={`/field/jobs/${p.id}`} className="block border-t border-slate-100 px-4 py-3 active:bg-slate-50">
              <span className="block text-sm font-semibold text-slate-900">{p.title}</span>
              {p.done && <span className="block text-xs text-slate-500">{new Date(p.done).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })}</span>}
              {p.work_completed && <span className="mt-1 line-clamp-2 block text-sm text-slate-600">{p.work_completed}</span>}
            </Link>
          ))}
        </div>
      )}

      {gearRows.length > 0 && (
        <div className="mx-4 mt-3.5 overflow-hidden rounded-[18px] border border-slate-200 bg-white">
          <div className="flex items-baseline justify-between px-4 pb-1 pt-3.5">
            <p className="text-[13px] font-bold text-slate-500">Gear for this job</p>
            {extras.length > 0
              ? <span className="text-xs font-bold text-amber-700">{extras.length} extra{extras.length === 1 ? '' : 's'}</span>
              : <span className="text-xs text-slate-400">{planned.some((p) => p.source === 'quote') ? 'From the quote' : 'Planned'}</span>}
          </div>
          {gearRows.map((r) => (
            <div key={r.key} className="flex items-center gap-3 border-t border-slate-100 px-4 py-2.5">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-semibold">{r.label}</span>
                <span className="block text-xs text-slate-500">
                  {r.unplanned ? `Used ${r.used}, not on the quote` : `${r.planned} allowed${r.used ? ` · ${r.used} used` : ''}`}
                </span>
              </span>
              {r.unplanned ? (
                <span className="rounded-full bg-amber-100 px-2 py-1 text-xs font-bold text-amber-800">Extra</span>
              ) : r.extra > 0 ? (
                <span className="rounded-full bg-amber-100 px-2 py-1 text-xs font-bold text-amber-800">+{r.extra} extra</span>
              ) : r.used >= r.planned ? (
                <span className="rounded-full bg-green-100 px-2 py-1 text-xs font-bold text-green-800">Done</span>
              ) : null}
            </div>
          ))}
          {extras.length > 0 && (
            <p className="border-t border-amber-100 bg-amber-50 px-4 py-2.5 text-[13px] text-amber-900">Extras go to the office to check. Add a note saying why.</p>
          )}
        </div>
      )}

      {job.description && (
        <div className="mx-4 mt-3.5 rounded-[18px] border border-slate-200 bg-white p-4">
          <p className="text-[13px] font-bold text-slate-500">From the office</p>
          <p className="mt-1.5 whitespace-pre-wrap text-[15px] leading-relaxed text-slate-800">{job.description}</p>
        </div>
      )}

      {notes.length > 0 && (
        <div className="mx-4 mt-3 rounded-[18px] border border-slate-200 bg-white p-4">
          <p className="text-[13px] font-bold text-slate-500">Notes</p>
          {notes.map((n) => (
            <div key={n.id} className="mt-2">
              <p className="whitespace-pre-wrap text-[15px] text-slate-800">{n.body}</p>
              <p className="text-xs text-slate-400">{n.author_name ?? 'Someone'} · {new Date(n.created_at).toLocaleString('en-AU', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</p>
            </div>
          ))}
        </div>
      )}

      {noteDraft !== null && (
        <div className="fixed inset-0 z-50 flex items-end bg-black/40" onClick={() => !busy && setNoteDraft(null)}>
          <div className="w-full rounded-t-3xl bg-white p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]" onClick={(e) => e.stopPropagation()}>
            <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-slate-200" />
            <label htmlFor="note" className="mb-2 block text-lg font-bold">Note for the office</label>
            <textarea id="note" autoFocus rows={4} value={noteDraft} onChange={(e) => setNoteDraft(e.target.value)}
              placeholder="e.g. Customer wants a quote for outdoor lights."
              className="w-full rounded-2xl border border-slate-300 p-3 text-base outline-none focus:border-[#16A34A]" />
            <div className="mt-2"><MicButton value={noteDraft} onChange={setNoteDraft} label="Say it" /></div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setNoteDraft(null)} className="h-12 rounded-2xl border border-slate-300 font-semibold">Cancel</button>
              <button type="button" onClick={saveNote} disabled={busy || !noteDraft.trim()} className={`h-12 rounded-2xl font-bold text-white disabled:opacity-50 ${GREEN}`}>Save</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function Eyebrow({ children }: { children: React.ReactNode }) {
  return <p className="text-[13px] font-bold uppercase tracking-wider text-[#15803D]">{children}</p>
}

function BigButton({ children, onClick, busy, disabled, className }: {
  children: React.ReactNode; onClick: () => void; busy: boolean; disabled?: boolean; className: string
}) {
  return (
    <button type="button" onClick={onClick} disabled={busy || disabled}
      className={`mt-4 h-14 w-full rounded-2xl text-lg font-bold text-white disabled:opacity-60 ${className}`}>
      {busy ? '…' : children}
    </button>
  )
}

function Tick({ on }: { on: boolean }) {
  return (
    <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 ${on ? 'border-[#16A34A] bg-[#16A34A]' : 'border-slate-300 bg-white'}`}>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
    </span>
  )
}

function PinIcon() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#15803D" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0" aria-hidden><path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z" /><circle cx="12" cy="9.5" r="2.5" /></svg>
}

function PhoneIcon() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#15803D" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0" aria-hidden><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.9.6 2.8.7a2 2 0 0 1 1.7 2z" /></svg>
}
