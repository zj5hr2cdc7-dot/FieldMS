'use client'

import { use, useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useAuthContext } from '@/context/AuthContext'
import { getJob, updateJob } from '@/lib/jobs'
import { updateJobStatusOfflineAware } from '@/lib/offline-queue'
import { startEntry, endEntry, getOpenEntries, getEntriesInRange, startOfTodayIso, durationMinutes, type TimeEntry } from '@/lib/time-tracking'
import { getPhotosForJob } from '@/lib/photos'
import { listUsed, type MaterialUsed } from '@/lib/materials'
import { addNote, confirmJobSheet, listNotes, saveCheckout, type JobNote } from '@/lib/job-notes'
import type { Job } from '@/types/database'
import { isOffice, normaliseRole } from '@/lib/roles'
import { getSmokeCheck, isSmokeJob, smokeSummary, type SmokeCheck } from '@/lib/smoke'
import MicButton from '@/components/MicButton'
import SignaturePad from '@/components/SignaturePad'
import { PartsUsed, PhotosAndFiles, SectionHead, card as sectionCard, ClipIcon, type PhotosHandle } from '@/components/JobOnSite'
import { CameraIcon } from '@/components/FormPhotoField'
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
  const [today, setToday] = useState<TimeEntry[]>([])
  const [variations, setVariations] = useState<Extra[]>([])
  const [extraOpen, setExtraOpen] = useState(false)
  const photosRef = useRef<PhotosHandle>(null)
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
    if (userId) getEntriesInRange(userId, startOfTodayIso()).then((e) => setToday(e.filter((x) => x.job_id === jobId))).catch(() => setToday([]))
    setLoading(false)
    listNotes(jobId).then(setNotes).catch(() => setNotes([]))
    getPhotosForJob(jobId).then((p) => setPhotos(p.length)).catch(() => setPhotos(0))
    listUsed(jobId).then(setUsed).catch(() => setUsed([]))
    listPlanned(jobId).then(setPlanned).catch(() => setPlanned([]))
    fetch(`/api/jobs/${jobId}/variations`).then((r) => r.json()).then((o) => setVariations(o?.variations ?? [])).catch(() => setVariations([]))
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

  const complete = (c: { labourHours: number | null; signName: string; signature: string | null; emailCard: boolean }) => run(async () => {
    if (!work.trim()) { setMsg('Say what you did first. That is all that is needed.'); return }
    await saveCheckout(job.id, { work, labourHours: c.labourHours, signoffName: c.signName, signature: c.signature })
    const { queued } = await updateJobStatusOfflineAware(job.id, 'completed')
    // The owner or a manager finishing a job is the office: no check needed.
    if (office && userId && !queued) await confirmJobSheet(job.id, userId).catch(() => {})
    if (c.emailCard && job.customer_email && !queued) {
      fetch(`/api/jobs/${job.id}/job-card`, { method: 'POST' }).catch(() => {})
    }
    for (const e of open.filter((x) => x.job_id === job.id && x.kind === 'travel')) await endEntry(e.id).catch(() => {})
    setJob({ ...job, status: 'completed', work_completed: work.trim() })
    setWrapping(false)
    if (queued) setMsg('No signal. Saved, and it will sync when you are back in range.')
    else await refresh().catch(() => {})
  })

  // Planned gear (from the quote or booking) not recorded as used yet.
  const leftover = compareGear(planned, used).filter((r) => r.planned > r.used)
  const addRestOfPlan = () => run(async () => {
    if (!currentTenant || !userId) return
    const db = createClient()
    for (const r of leftover) {
      const p = planned.find((x) => (x.material_id ? `m:${x.material_id}` : '') === r.key || x.label === r.label)
      const { error } = await db.from('job_materials_used').insert({
        tenant_id: currentTenant.id, job_id: job.id, material_id: p?.material_id ?? null,
        label: r.label, quantity: r.planned - r.used, added_by: userId,
      })
      if (error) throw error
    }
    setUsed(await listUsed(job.id))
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

  // Checklists open their own form; photos and parts are filled in right here.
  const checklist = tasks.filter((t) => t.title !== 'Photos' && t.title !== 'Materials used')
  const siteItems = [photos > 0, used.length > 0, ...checklist.map((t) => t.done)]
  const siteDone = siteItems.filter(Boolean).length
  const siteTotal = siteItems.length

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
        {(job.customer_phone || job.customer_email) && (
          <div className="mt-2 flex gap-2">
            {job.customer_phone && <a href={`sms:${job.customer_phone.replace(/\s/g, '')}`} className="flex h-10 flex-1 items-center justify-center rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-700">Text {fname}</a>}
            {job.customer_email && <a href={`mailto:${job.customer_email}`} className="flex h-10 flex-1 items-center justify-center rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-700">Email</a>}
          </div>
        )}
        {job.description?.trim() && (
          <details className="group mt-3 rounded-[18px] border border-slate-200 bg-white p-4" open={job.description.length < 220}>
            <summary className="flex cursor-pointer list-none items-center justify-between">
              <span className="text-[13px] font-bold uppercase tracking-wider text-slate-500">Scope of work</span>
              <span className="text-sm font-semibold text-[#15803D] group-open:hidden">Show</span>
            </summary>
            <p className="mt-2 whitespace-pre-wrap text-[15px] leading-relaxed text-slate-800">{job.description}</p>
          </details>
        )}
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
              <span className="text-[13px] font-semibold text-slate-500">{siteDone} of {siteTotal} done</span>
            </div>
            <p className="mb-3 mt-1.5 text-xl font-bold">Fill it out as you go</p>
            <div className="grid grid-cols-5 gap-1.5">
              <QuickIcon label="Photo" onClick={() => photosRef.current?.takePhoto()} primary><CameraIcon /></QuickIcon>
              <QuickIcon label="File" onClick={() => photosRef.current?.attachFile()}><ClipIcon /></QuickIcon>
              <QuickIcon label="Parts" onClick={() => document.getElementById('parts')?.scrollIntoView({ behavior: 'smooth' })}><BoxIcon /></QuickIcon>
              <QuickIcon label="Note" onClick={() => setNoteDraft('')}><NoteIcon /></QuickIcon>
              <QuickIcon label="Extra" onClick={() => setExtraOpen(true)}><PlusIcon /></QuickIcon>
            </div>
          </>
        )}

        {stage === 'wrap_up' && (
          <>
            <Eyebrow>Finish job</Eyebrow>
            <p className="mt-1.5 text-xl font-bold">Nearly there</p>
            <BigButton onClick={() => setWrapping(true)} busy={false} className={GREEN}>Finish job</BigButton>
          </>
        )}

        {stage === 'done' && (
          <div className="flex flex-col items-center py-2 text-center">
            <span className="flex h-16 w-16 items-center justify-center rounded-full bg-green-100 text-[#15803D]">
              <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
            </span>
            <p className="mt-3 text-[22px] font-extrabold">Job done</p>
            <p className="mt-1 text-[15px] text-slate-600">{owner ? 'Your invoice is ready to send.' : office ? 'Job sheet confirmed. The owner sends the invoice.' : 'Sent to the office to check. Nice work.'}</p>
            <div className="mt-3 flex flex-wrap justify-center gap-1.5">
              {used.length > 0 && <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">{used.reduce((t, u) => t + Number(u.quantity), 0)} parts</span>}
              {photos > 0 && <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">{photos} photo{photos === 1 ? '' : 's'}</span>}
              {(job as Job & { labour_hours?: number | null }).labour_hours ? <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">{(job as Job & { labour_hours?: number | null }).labour_hours}h on site</span> : null}
              {(job as Job & { customer_signoff_name?: string | null }).customer_signoff_name && <span className="rounded-full bg-green-100 px-2.5 py-1 text-xs font-semibold text-green-800">Signed by {(job as Job & { customer_signoff_name?: string | null }).customer_signoff_name}</span>}
            </div>
            {owner ? (
              <Link href={`/dashboard/finish/${job.id}`} className={`mt-4 flex h-14 w-full items-center justify-center rounded-2xl text-[17px] font-bold text-white ${GREEN}`}>Get paid</Link>
            ) : (
              <Link href={office ? '/dashboard' : '/field'} className={`mt-4 flex h-14 w-full items-center justify-center rounded-2xl text-[17px] font-bold text-white ${GREEN}`}>Back to today</Link>
            )}
            {(job as Job & { card_token?: string | null }).card_token && (
              <a href={`/job-card/${(job as Job & { card_token?: string | null }).card_token}`} target="_blank" rel="noreferrer"
                className="mt-2 flex h-12 w-full items-center justify-center rounded-2xl border border-slate-200 bg-white text-[15px] font-bold text-slate-800">View job card</a>
            )}
            <button type="button" disabled={busy} onClick={() => run(async () => { await updateJob(job.id, { status: 'in_progress' }); await refresh() })}
              className="mt-2 h-10 text-sm font-semibold text-slate-500">Reopen job</button>
          </div>
        )}
      </div>

      {stage === 'on_site' && currentTenant && userId && (
        <div className="mx-4 mt-3.5 space-y-3">
          <PhotosAndFiles ref={photosRef} tenantId={currentTenant.id} jobId={job.id} userId={userId} office={office} onCount={setPhotos} />
          <PartsUsed tenantId={currentTenant.id} jobId={job.id} userId={userId} used={used} setUsed={setUsed}
            leftover={leftover.map((r) => ({ label: r.label, qty: r.planned - r.used }))} onAddPlanned={addRestOfPlan} busy={busy} />

          <section className={sectionCard}>
            <SectionHead title="Checklists" done={checklist.length > 0 && checklist.every((t) => t.done)} />
            <div className="space-y-1.5">
              {checklist.map((t) => (
                <Link key={t.title} href={t.href} className={`flex min-h-[56px] items-center gap-3 rounded-xl px-3 py-2 ${t.done ? 'bg-green-50' : 'bg-slate-50'}`}>
                  <Tick on={t.done} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] font-semibold">{t.title}</span>
                    <span className="block truncate text-xs text-slate-500">{t.hint}</span>
                  </span>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#9CA3AF" strokeWidth="2.2" strokeLinecap="round" aria-hidden><path d="M9 6l6 6-6 6" /></svg>
                </Link>
              ))}
            </div>
          </section>

          <section className={sectionCard}>
            <SectionHead title="Notes" done={notes.length > 0}
              right={<button type="button" onClick={() => setNoteDraft('')} className="text-sm font-semibold text-[#15803D]">+ Add</button>} />
            {notes.length === 0 ? (
              <button type="button" onClick={() => setNoteDraft('')} className="h-12 w-full rounded-xl bg-slate-50 text-left text-[15px] text-slate-500 px-3">Anything the office should know? Tap to type or say it</button>
            ) : notes.map((n) => (
              <div key={n.id} className="mt-2 first:mt-0">
                <p className="whitespace-pre-wrap text-[15px] text-slate-800">{n.body}</p>
                <p className="text-xs text-slate-400">{n.author_name ?? 'Someone'} · {new Date(n.created_at).toLocaleString('en-AU', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</p>
              </div>
            ))}
          </section>

          <section className={sectionCard}>
            <SectionHead title="Extra work" done={variations.length > 0}
              right={<button type="button" onClick={() => setExtraOpen(true)} className="text-sm font-semibold text-[#15803D]">{variations.length ? 'Open' : '+ Add'}</button>} />
            {variations.length === 0 ? (
              <button type="button" onClick={() => setExtraOpen(true)} className="h-12 w-full rounded-xl bg-slate-50 px-3 text-left text-[15px] text-slate-500">Customer wants more done? Get it signed first</button>
            ) : variations.map((x) => (
              <div key={x.id} className="mt-1.5 flex items-center gap-2 first:mt-0">
                <span className="min-w-0 flex-1 truncate text-[15px]">{x.description}</span>
                <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${x.customer_signature ? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-800'}`}>{x.customer_signature ? 'Signed' : 'Not signed'}</span>
              </div>
            ))}
          </section>

          <button type="button" onClick={() => setWrapping(true)} className={`h-16 w-full rounded-2xl text-xl font-extrabold text-white shadow-[0_8px_20px_rgba(22,163,74,0.3)] ${GREEN}`}>Finish job</button>
        </div>
      )}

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

      {stage !== 'on_site' && gearRows.length > 0 && (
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


      {stage !== 'on_site' && notes.length > 0 && (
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
        <div className="fixed inset-0 z-[60] flex items-end bg-black/40" onClick={() => !busy && setNoteDraft(null)}>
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
      {stage === 'wrap_up' && (
        <ReviewFinish
          job={job}
          work={work}
          setWork={setWork}
          fillFromTicks={fillFromTicks}
          used={used}
          leftover={leftover.map((r) => ({ label: r.label, qty: r.planned - r.used }))}
          onAddPlanned={addRestOfPlan}
          checks={tasks.filter((t) => t.title !== 'Materials used' && t.title !== 'Other forms')}
          photos={photos}
          travelMins={today.filter((e) => e.kind === 'travel').reduce((t, e) => t + durationMinutes(e), 0)}
          siteMins={today.filter((e) => e.kind !== 'travel').reduce((t, e) => t + durationMinutes(e), 0)}
          busy={busy}
          msg={msg}
          onBack={() => setWrapping(false)}
          onComplete={complete}
        />
      )}
      {extraOpen && (
        <ExtraWorkSheet jobId={job.id} office={office} extras={variations} customerName={job.customer_name ?? ''}
          onClose={() => setExtraOpen(false)}
          onSaved={async () => { const r = await fetch(`/api/jobs/${job.id}/variations`).then((x) => x.json()).catch(() => null); setVariations(r?.variations ?? variations) }} />
      )}
    </div>
  )
}

type Extra = { id: string; variation_number: number; description: string; total_ex_gst: number | null; priced: boolean; status: string; approved_by_name: string | null; customer_signature: string | null }

/** Extra work on site: describe it, price it (office only), customer signs. */
function ExtraWorkSheet({ jobId, office, extras, customerName, onClose, onSaved }: {
  jobId: string; office: boolean; extras: Extra[]; customerName: string; onClose: () => void; onSaved: () => Promise<void>
}) {
  const [adding, setAdding] = useState(extras.length === 0)
  const [desc, setDesc] = useState('')
  const [price, setPrice] = useState('')
  const [name, setName] = useState(customerName)
  const [sig, setSig] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const money = (n: number) => n.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' })
  const p = Number(price.replace(/[$,\s]/g, '')) || 0
  const save = async (signed: boolean) => {
    if (!desc.trim()) { setErr('Say what the extra work is.'); return }
    if (signed && (!sig || !name.trim())) { setErr('Get the customer to type their name and sign.'); return }
    setBusy(true); setErr(null)
    try {
      const r = await fetch(`/api/jobs/${jobId}/variations`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ description: desc, priceExGst: p, signName: signed ? name : null, signature: signed ? sig : null }) })
      const out = await r.json().catch(() => null)
      if (!r.ok) throw new Error(out?.error || 'Could not save it.')
      await onSaved()
      setDesc(''); setPrice(''); setSig(null); setAdding(false)
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not save it.') } finally { setBusy(false) }
  }
  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-[#F4F6F4] md:inset-y-6 md:left-1/2 md:w-[460px] md:-translate-x-1/2 md:overflow-hidden md:rounded-[28px] md:shadow-2xl">
      <div className="flex items-center justify-between bg-white px-4 pb-3 pt-[calc(0.75rem+env(safe-area-inset-top))] shadow-sm">
        <button type="button" onClick={onClose} className="h-11 text-base font-semibold text-slate-600">‹ Back</button>
        <h2 className="text-lg font-extrabold">Extra work</h2>
        <span className="w-12" />
      </div>
      <div className="flex-1 space-y-3 overflow-y-auto px-4 pb-6 pt-3">
        {extras.map((x) => (
          <div key={x.id} className="rounded-[18px] bg-white p-4 shadow-sm">
            <div className="flex items-start gap-3">
              <span className="min-w-0 flex-1 text-[15px] font-semibold">{x.description}</span>
              {office && x.total_ex_gst != null && <span className="text-[15px] font-bold">{x.total_ex_gst > 0 ? money(x.total_ex_gst) : 'No price'}</span>}
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {x.customer_signature
                ? <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs font-bold text-green-800">Signed by {x.approved_by_name || 'customer'}</span>
                : <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800">Not signed</span>}
              {!x.priced && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-600">{office ? 'Needs a price' : 'Office will price it'}</span>}
            </div>
          </div>
        ))}

        {adding ? (
          <div className="space-y-3 rounded-[20px] bg-white p-4 shadow-sm">
            <div className="flex items-center justify-between">
              <p className="text-[17px] font-bold">What extra work?</p>
              <MicButton value={desc} onChange={setDesc} label="Say it" />
            </div>
            <textarea value={desc} onChange={(e) => setDesc(e.target.value)} rows={3} placeholder="e.g. Add a double power point in the garage"
              className="w-full rounded-xl border border-slate-300 px-3.5 py-3 text-base outline-none focus:border-[#16A34A]" />
            {office ? (
              <label className="block text-sm font-semibold text-slate-700">Price, ex GST
                <span className="relative mt-1 block">
                  <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400">$</span>
                  <input value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" placeholder="e.g. 180" className="h-12 w-full rounded-xl border border-slate-300 pl-7 pr-3 text-base outline-none focus:border-[#16A34A]" />
                </span>
                {p > 0 && <span className="mt-1 block text-xs font-normal text-slate-500">{money(Math.round(p * 1.1 * 100) / 100)} inc GST. This is what the customer agrees to.</span>}
              </label>
            ) : (
              <p className="rounded-xl bg-slate-50 px-3 py-2.5 text-sm text-slate-600">The office prices this. Get the customer to sign that they want it done.</p>
            )}
            <div className="rounded-xl bg-slate-50 p-2 ring-1 ring-slate-200">
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Customer's name" className="mb-2 h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base" />
              <p className="px-1 pb-1 text-xs font-semibold text-slate-500">Customer signs to approve{office && p > 0 ? ` ${money(Math.round(p * 1.1 * 100) / 100)} inc GST` : ''}</p>
              <SignaturePad onChange={setSig} height={140} />
            </div>
            {err && <p className="text-sm text-red-700">{err}</p>}
            <button type="button" disabled={busy} onClick={() => save(true)} className="h-14 w-full rounded-2xl bg-[#16A34A] text-lg font-bold text-white disabled:opacity-60">{busy ? 'Saving…' : 'Customer approves'}</button>
            <button type="button" disabled={busy} onClick={() => save(false)} className="h-11 w-full text-sm font-semibold text-slate-500">Save without signing</button>
          </div>
        ) : (
          <button type="button" onClick={() => setAdding(true)} className="h-14 w-full rounded-2xl border-[1.5px] border-dashed border-[#16A34A] text-[16px] font-bold text-[#15803D]">+ Add extra work</button>
        )}
      </div>
    </div>
  )
}

function QuickIcon({ children, label, onClick, primary }: { children: React.ReactNode; label: string; onClick: () => void; primary?: boolean }) {
  return (
    <button type="button" onClick={onClick}
      className={`flex h-[68px] flex-col items-center justify-center gap-1 rounded-2xl text-[12px] font-bold ${primary ? 'bg-[#16A34A] text-white' : 'border border-slate-200 bg-white text-slate-800 active:bg-slate-50'}`}>
      {children}{label}
    </button>
  )
}
function BoxIcon() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M21 8l-9-5-9 5 9 5 9-5zM3 8v8l9 5 9-5V8M12 13v8" /></svg>
}
function NoteIcon() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M4 4h12l4 4v12H4z" /><path d="M8 12h8M8 16h5" /></svg>
}
function PlusIcon() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden><path d="M12 5v14M5 12h14" /></svg>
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

/**
 * Finish job: the end-of-job checkout. Everything about the visit on
 * one screen (what was done, gear, hours, the checklist) then the customer
 * signs on the phone and the job card can go to them by email.
 */
function ReviewFinish({ job, work, setWork, fillFromTicks, used, leftover, onAddPlanned, checks, photos, travelMins, siteMins, busy, msg, onBack, onComplete }: {
  job: Job & { customer_email?: string | null }
  work: string
  setWork: (v: string) => void
  fillFromTicks: () => void
  used: MaterialUsed[]
  leftover: { label: string; qty: number }[]
  onAddPlanned: () => void
  checks: { title: string; hint: string; done: boolean; href: string }[]
  photos: number
  travelMins: number
  siteMins: number
  busy: boolean
  msg: string | null
  onBack: () => void
  onComplete: (c: { labourHours: number | null; signName: string; signature: string | null; emailCard: boolean }) => void
}) {
  const startHours = siteMins >= 15 ? Math.max(0.25, Math.round((siteMins / 60) * 4) / 4) : Number(job.estimated_hours ?? 0) || 1
  const [hours, setHours] = useState(startHours)
  const [signName, setSignName] = useState(job.customer_name ?? '')
  const [signature, setSignature] = useState<string | null>(null)
  const [notHome, setNotHome] = useState(false)
  const [emailCard, setEmailCard] = useState(Boolean(job.customer_email))
  const fmt = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)}h ${m % 60}m`)
  const signedOk = notHome || Boolean(signature && signName.trim())
  const sections = [Boolean(work.trim()), used.length > 0, hours > 0, signedOk]
  const done = sections.filter(Boolean).length
  const ready = Boolean(work.trim())

  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-[#F4F6F4] md:inset-y-6 md:left-1/2 md:w-[460px] md:-translate-x-1/2 md:overflow-hidden md:rounded-[28px] md:shadow-2xl">
      <div className="bg-white px-4 pb-3 pt-[calc(0.75rem+env(safe-area-inset-top))] shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <button type="button" onClick={onBack} className="h-11 text-base font-semibold text-slate-600">‹ Back</button>
          <span className="text-sm font-semibold text-slate-500">{done} of {sections.length}</span>
        </div>
        <h2 className="text-[22px] font-extrabold leading-tight tracking-tight">Finish job</h2>
        <p className="truncate text-sm text-slate-500">{job.customer_name || job.title}{job.customer_address ? ` · ${job.customer_address.split(',')[0]}` : ''}</p>
        <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-slate-200">
          <div className="h-full rounded-full bg-[#16A34A] transition-all" style={{ width: `${(done / sections.length) * 100}%` }} />
        </div>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto px-4 pb-6 pt-3">
        <ReviewCard n={1} ok={Boolean(work.trim())} title="What did you do?">
          <textarea rows={4} value={work} onChange={(e) => setWork(e.target.value)}
            placeholder="e.g. Replaced 6 Bakelite switches and 8 power points with Iconic. Fitted 6 interconnected smoke alarms. Tested, all good."
            className="w-full resize-none rounded-xl border-[1.5px] border-slate-300 p-3 text-base leading-snug outline-none focus:border-[#16A34A]" />
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <MicButton value={work} onChange={setWork} label="Say it" />
            <button type="button" onClick={fillFromTicks} className="py-1.5 text-sm font-semibold text-[#15803D]">Write it from what I ticked</button>
          </div>
        </ReviewCard>

        <ReviewCard n={2} ok={used.length > 0} title="Materials used"
          right={<Link href={`/field/materials?job=${job.id}`} className="text-sm font-semibold text-[#15803D]">{used.length ? 'Edit' : 'Add'}</Link>}>
          {leftover.length > 0 && (
            <div className="mb-2 rounded-xl bg-sky-50 p-3 ring-1 ring-sky-200">
              <p className="text-sm font-semibold text-sky-900">Planned for this job, not added yet:</p>
              <p className="mt-0.5 text-sm text-sky-900">{leftover.map((l) => `${l.qty} × ${l.label}`).join(', ')}</p>
              <button type="button" disabled={busy} onClick={onAddPlanned} className="mt-2 h-11 w-full rounded-xl bg-sky-700 text-sm font-bold text-white disabled:opacity-60">Used all of it, add it</button>
            </div>
          )}
          {used.length === 0 ? (
            leftover.length ? null : <p className="rounded-xl bg-amber-50 px-3 py-2.5 text-sm text-amber-900">Nothing added. If you used parts, add them so they get charged.</p>
          ) : (
            <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
              {used.map((u) => (
                <div key={u.id} className="flex items-center gap-3 px-3 py-2.5">
                  <span className="w-10 text-right text-[15px] font-extrabold tabular-nums">{Number(u.quantity)}×</span>
                  <span className="min-w-0 flex-1 truncate text-[15px]">{u.label}</span>
                </div>
              ))}
            </div>
          )}
        </ReviewCard>

        <ReviewCard n={3} ok={hours > 0} title="Labour">
          <div className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2">
            <span className="text-[15px] font-semibold">Hours on site</span>
            <span className="flex items-center gap-1.5">
              <button type="button" onClick={() => setHours(Math.max(0, Math.round((hours - 0.25) * 4) / 4))} aria-label="Less time" className="h-10 w-10 rounded-full border border-slate-200 text-lg font-bold">−</button>
              <span className="w-16 text-center text-lg font-extrabold tabular-nums">{hours}h</span>
              <button type="button" onClick={() => setHours(Math.round((hours + 0.25) * 4) / 4)} aria-label="More time" className="h-10 w-10 rounded-full border border-slate-200 text-lg font-bold">+</button>
            </span>
          </div>
          <p className="mt-1.5 text-xs text-slate-500">
            {siteMins >= 15 ? `Clocked on site today: ${fmt(siteMins)}.` : 'Set how long you were on site.'}{travelMins > 0 ? ` Travel: ${fmt(travelMins)}.` : ''}
          </p>
        </ReviewCard>

        <section className="rounded-[20px] bg-white p-4 shadow-[0_1px_2px_rgba(16,24,20,0.06),0_8px_24px_rgba(16,24,20,0.06)]">
          <p className="mb-2 text-[17px] font-bold">Checklist</p>
          <div className="space-y-1.5">
            {[...checks, { title: 'Photos', hint: photos ? `${photos} photo${photos === 1 ? '' : 's'}` : 'Add before and after shots', done: photos > 0, href: `/field/photos?job=${job.id}` }]
              .filter((c, i, all) => all.findIndex((x) => x.title === c.title) === i)
              .map((c) => (
                <Link key={c.title} href={c.href} className={`flex min-h-[48px] items-center gap-3 rounded-xl px-3 py-2 ${c.done ? 'bg-green-50' : 'bg-slate-50'}`}>
                  <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${c.done ? 'bg-[#16A34A] text-white' : 'border-2 border-slate-300'}`}>
                    {c.done && <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12l5 5L20 7" /></svg>}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] font-semibold">{c.title}</span>
                    <span className="block truncate text-xs text-slate-500">{c.hint}</span>
                  </span>
                  {!c.done && <span className="text-xs font-semibold text-[#15803D]">Open</span>}
                </Link>
              ))}
          </div>
        </section>

        <ReviewCard n={4} ok={signedOk} title="Customer sign-off"
          right={<button type="button" onClick={() => { setNotHome(!notHome); setSignature(null) }} className="text-sm font-semibold text-slate-500">{notHome ? 'They\'re here' : 'Not home'}</button>}>
          {notHome ? (
            <p className="rounded-xl bg-slate-50 px-3 py-2.5 text-sm text-slate-600">No signature this time. The job card still goes to them by email.</p>
          ) : (
            <>
              <input value={signName} onChange={(e) => setSignName(e.target.value)} placeholder="Customer's name" autoComplete="off"
                className="h-12 w-full rounded-xl border border-slate-300 px-3.5 text-base outline-none focus:border-[#16A34A]" />
              <div className="mt-2 rounded-xl bg-slate-50 p-2 ring-1 ring-slate-200">
                <p className="px-1 pb-1 text-xs font-semibold text-slate-500">Hand them the phone to sign</p>
                <SignaturePad onChange={setSignature} height={150} />
              </div>
              <p className="mt-1.5 text-xs text-slate-500">By signing, the customer agrees the work above was done.</p>
            </>
          )}
        </ReviewCard>

        {job.customer_email && (
          <button type="button" onClick={() => setEmailCard(!emailCard)}
            className={`flex w-full items-center gap-3 rounded-[20px] border-[1.5px] p-4 text-left ${emailCard ? 'border-green-200 bg-green-50' : 'border-slate-200 bg-white'}`}>
            <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border-2 ${emailCard ? 'border-[#16A34A] bg-[#16A34A] text-white' : 'border-slate-300'}`}>{emailCard ? '✓' : ''}</span>
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-bold">Email the job card</span>
              <span className="block truncate text-xs text-slate-500">To {job.customer_email}. What was done and the parts used, no prices.</span>
            </span>
          </button>
        )}
      </div>

      <div className="border-t border-slate-200 bg-white px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3">
        {msg && <p className="mb-2 text-sm text-amber-800">{msg}</p>}
        <button type="button" disabled={busy || !ready}
          onClick={() => onComplete({ labourHours: hours || null, signName, signature: notHome ? null : signature, emailCard: emailCard && Boolean(job.customer_email) })}
          className={`h-14 w-full rounded-2xl text-lg font-bold ${ready ? 'bg-[#16A34A] text-white active:bg-[#15803D]' : 'bg-slate-200 text-slate-500'}`}>
          {busy ? 'Finishing…' : ready ? 'Complete job' : 'Say what you did first'}
        </button>
      </div>
    </div>
  )
}

function ReviewCard({ n, ok, title, right, children }: { n: number; ok: boolean; title: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className={`rounded-[20px] bg-white p-4 shadow-[0_1px_2px_rgba(16,24,20,0.06),0_8px_24px_rgba(16,24,20,0.06)] ${ok ? 'ring-2 ring-green-200' : ''}`}>
      <div className="mb-3 flex items-center gap-3">
        <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white ${ok ? 'bg-[#16A34A]' : 'bg-slate-900'}`}>
          {ok ? <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12l5 5L20 7" /></svg> : n}
        </span>
        <p className="min-w-0 flex-1 text-[17px] font-bold">{title}</p>
        {right}
      </div>
      {children}
    </section>
  )
}
