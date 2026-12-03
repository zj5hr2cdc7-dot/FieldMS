'use client'

// Smoke alarm checklist, room by room, on site. Finishing it makes the
// customer's compliance certificate.

import { Suspense, useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { useAuthContext } from '@/context/AuthContext'
import { getJob } from '@/lib/jobs'
import { CHECK_LABELS, getSmokeCheck, saveSmokeCheck, type AlarmKind, type SmokeAlarm, type SmokeChecks } from '@/lib/smoke'
import type { Job } from '@/types/database'

const QUICK = ['Bedroom', 'Hallway', 'Living', 'Upstairs', 'Garage']
const thisYear = new Date().getFullYear()

function Tick({ on }: { on: boolean }) {
  return (
    <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 ${on ? 'border-[#16A34A] bg-[#16A34A]' : 'border-slate-300 bg-white'}`}>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
    </span>
  )
}

function SmokeChecklist() {
  const jobId = useSearchParams().get('job') ?? ''
  const router = useRouter()
  const { currentTenant, session } = useAuthContext()
  const [job, setJob] = useState<Job | null>(null)
  const [alarms, setAlarms] = useState<SmokeAlarm[]>([])
  const [checks, setChecks] = useState<Partial<SmokeChecks>>({})
  const [kind, setKind] = useState<AlarmKind>('wireless')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)

  useEffect(() => {
    if (!jobId) return
    let alive = true
    Promise.all([getJob(jobId), getSmokeCheck(jobId).catch(() => null)]).then(([j, c]) => {
      if (!alive) return
      setJob(j)
      if (c) {
        setAlarms(c.alarms ?? [])
        setChecks(c.checks ?? {})
        if (c.alarms?.[0]) setKind(c.alarms[0].kind)
      }
    }).finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [jobId])

  if (!jobId) return <p className="py-10 text-center text-slate-500">Open this from a job.</p>
  if (loading) return <p className="py-10 text-center text-slate-400">Loading…</p>

  const add = (base: string) => {
    const n = alarms.filter((a) => a.location.startsWith(base)).length
    const location = base === 'Bedroom' ? `Bedroom ${n + 1}` : n ? `${base} ${n + 1}` : base
    setAlarms([...alarms, { id: crypto.randomUUID(), location, kind, expiryYear: thisYear + 10, tested: false }])
  }
  const patch = (id: string, p: Partial<SmokeAlarm>) => setAlarms(alarms.map((a) => (a.id === id ? { ...a, ...p } : a)))
  const remove = (id: string) => setAlarms(alarms.filter((a) => a.id !== id))
  const setAllKind = (k: AlarmKind) => { setKind(k); setAlarms(alarms.map((a) => ({ ...a, kind: k }))) }

  const allTested = alarms.length > 0 && alarms.every((a) => a.tested)
  const allChecks = CHECK_LABELS.every((c) => checks[c.key])
  const ready = allTested && allChecks

  const save = async (complete: boolean) => {
    if (!currentTenant || !session?.user || !job) return
    if (complete && !ready) {
      setMsg(alarms.length === 0 ? 'Add the alarms first.' : !allTested ? 'Test every alarm and tick it.' : 'Tick every check below.')
      return
    }
    setBusy(true); setMsg(null)
    try {
      await saveSmokeCheck({ tenantId: currentTenant.id, jobId, userId: session.user.id, alarms, checks, complete })
      router.push(`/field/jobs/${jobId}`)
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Could not save. Try again.')
    } finally { setBusy(false) }
  }

  return (
    <div className="-mx-4 -mt-4 min-h-full bg-[#F4F6F4] pb-8 text-slate-900">
      <div className="flex items-center justify-between px-4 pb-1 pt-4">
        <button type="button" onClick={() => router.push(`/field/jobs/${jobId}`)} aria-label="Back to job"
          className="flex h-11 w-11 items-center justify-center rounded-full border border-slate-200 bg-white">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M15 18l-6-6 6-6" /></svg>
        </button>
        <span className="truncate px-2 text-[13px] font-semibold text-slate-600">{job?.customer_name || job?.title}</span>
        <span className="w-11" />
      </div>

      <div className="px-5 pt-2">
        <h1 className="text-[26px] font-extrabold leading-tight tracking-tight">Smoke alarms</h1>
        <p className="mt-1 text-sm text-slate-600">Add each alarm, test it, tick it. This makes the customer&apos;s certificate.</p>
      </div>

      {/* Type for all */}
      <div className="mx-4 mt-4 grid grid-cols-2 gap-2">
        {(['wireless', 'hardwired'] as AlarmKind[]).map((k) => (
          <button key={k} type="button" onClick={() => setAllKind(k)}
            className={`h-12 rounded-2xl border-[1.5px] text-[15px] font-bold ${kind === k ? 'border-[#16A34A] bg-green-50 text-green-800' : 'border-slate-200 bg-white'}`}>
            {k === 'wireless' ? 'Wireless 10 yr' : '240V hardwired'}
          </button>
        ))}
      </div>

      {/* Alarms */}
      <div className="mx-4 mt-3 overflow-hidden rounded-[22px] bg-white shadow-[0_1px_2px_rgba(16,24,20,0.06),0_8px_24px_rgba(16,24,20,0.06)]">
        {alarms.length === 0 && <p className="px-4 py-5 text-center text-sm text-slate-500">No alarms yet. Tap a room below.</p>}
        {alarms.map((a) => (
          <div key={a.id} className="flex items-center gap-3 border-b border-slate-100 px-3.5 py-3 last:border-b-0">
            <button type="button" onClick={() => patch(a.id, { tested: !a.tested })} aria-label={`${a.location} tested`}>
              <Tick on={a.tested} />
            </button>
            <span className="min-w-0 flex-1">
              <input value={a.location} onChange={(e) => patch(a.id, { location: e.target.value })} aria-label="Location"
                className="w-full border-0 bg-transparent p-0 text-base font-semibold outline-none" />
              <span className="flex items-center gap-1.5 text-xs text-slate-500">
                {a.kind === 'wireless' ? 'Wireless' : '240V'} · expires
                <select value={a.expiryYear} onChange={(e) => patch(a.id, { expiryYear: Number(e.target.value) })} aria-label="Expiry year"
                  className="rounded-md border border-slate-200 bg-white px-1 py-0.5 text-xs text-slate-700">
                  {Array.from({ length: 11 }, (_, i) => thisYear + i).map((y) => <option key={y} value={y}>{y}</option>)}
                </select>
              </span>
            </span>
            <button type="button" onClick={() => remove(a.id)} aria-label={`Remove ${a.location}`} className="h-10 w-10 text-slate-400">✕</button>
          </div>
        ))}
      </div>
      <div className="mx-4 mt-2.5 flex flex-wrap gap-2">
        {QUICK.map((q) => (
          <button key={q} type="button" onClick={() => add(q)} className="h-11 rounded-full border-[1.5px] border-slate-200 bg-white px-4 text-[15px] font-semibold">+ {q}</button>
        ))}
      </div>
      {alarms.length > 0 && (
        <p className="mx-5 mt-2 text-[13px] text-slate-500">{alarms.filter((a) => a.tested).length} of {alarms.length} tested. Tap the circle once each one sounds.</p>
      )}

      {/* Compliance checks */}
      <p className="px-5 pb-2 pt-5 text-sm font-bold text-slate-500">Before you sign it off</p>
      <div className="mx-4 overflow-hidden rounded-[18px] border border-slate-200 bg-white">
        {CHECK_LABELS.map((c) => (
          <button key={c.key} type="button" onClick={() => setChecks({ ...checks, [c.key]: !checks[c.key] })}
            className="flex min-h-[60px] w-full items-center gap-3 border-b border-slate-100 px-3.5 py-3 text-left last:border-b-0">
            <Tick on={Boolean(checks[c.key])} />
            <span className="min-w-0">
              <span className="block text-base font-semibold">{c.label}</span>
              <span className="block text-[13px] text-slate-500">{c.hint}</span>
            </span>
          </button>
        ))}
      </div>

      {msg && <p className="mx-4 mt-3 rounded-xl bg-amber-50 px-3 py-2.5 text-sm text-amber-900">{msg}</p>}

      <div className="px-4 pt-5">
        <button type="button" onClick={() => save(true)} disabled={busy}
          className={`h-14 w-full rounded-2xl text-lg font-bold ${ready ? 'bg-[#16A34A] text-white active:bg-[#15803D]' : 'bg-slate-200 text-slate-500'}`}>
          {busy ? 'Saving…' : 'All compliant, finish'}
        </button>
        <button type="button" onClick={() => save(false)} disabled={busy} className="mt-2 h-11 w-full text-sm font-semibold text-slate-500">Save and finish later</button>
      </div>
    </div>
  )
}

export default function SmokePage() {
  return (
    <Suspense fallback={<p className="py-10 text-center text-slate-400">Loading…</p>}>
      <SmokeChecklist />
    </Suspense>
  )
}
