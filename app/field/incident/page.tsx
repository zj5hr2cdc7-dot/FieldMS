'use client'

// Report an incident, near miss or hazard from site, in under a minute.
// The owner gets an email straight away.

import { Suspense, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { useAuthContext } from '@/context/AuthContext'
import MicButton from '@/components/MicButton'
import { reportIncident } from '@/lib/safety-register'

export default function IncidentPage() {
  return <Suspense fallback={null}><Report /></Suspense>
}

function Report() {
  const jobId = useSearchParams().get('job')
  const { currentTenant, session } = useAuthContext()
  const userId = session?.user?.id
  const [kind, setKind] = useState<'incident' | 'near_miss' | 'hazard'>('near_miss')
  const [what, setWhat] = useState('')
  const [where, setWhere] = useState('')
  const [injury, setInjury] = useState(false)
  const [who, setWho] = useState('')
  const [treatment, setTreatment] = useState('')
  const [action, setAction] = useState('')
  const [serious, setSerious] = useState(false)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const submit = async () => {
    if (!currentTenant || !userId) return
    if (!what.trim()) { setErr('Say what happened.'); return }
    setBusy(true); setErr(null)
    try {
      const id = await reportIncident({
        tenant_id: currentTenant.id, job_id: jobId, reported_by: userId, reporter_name: session?.profile?.full_name ?? null,
        kind, happened_at: new Date().toISOString(), location: where.trim() || null, what_happened: what.trim(),
        injury, injured_person: injury ? who.trim() || null : null, treatment: injury ? treatment.trim() || null : null,
        action_taken: action.trim() || null, notifiable: serious,
      })
      fetch('/api/incidents/notify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ incidentId: id }) }).catch(() => {})
      setDone(true)
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not send. Try again.') } finally { setBusy(false) }
  }

  const box = (on: boolean) => `min-h-[52px] rounded-xl border-[1.5px] px-2 text-[15px] font-bold ${on ? 'border-[#16A34A] bg-green-50 text-green-900' : 'border-slate-200 bg-white text-slate-700'}`
  const input = 'h-12 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-base outline-none focus:border-[#16A34A]'

  if (done) {
    return (
      <div className="-mx-4 -mt-4 min-h-full bg-[#F4F6F4] px-4 pt-10 text-center">
        <p className="text-2xl font-extrabold">Report sent</p>
        <p className="mt-2 text-slate-600">The boss has been told. Thanks for reporting it.</p>
        {serious && <p className="mx-auto mt-4 max-w-sm rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-800">If someone was seriously hurt or there was a dangerous electrical incident, call WHSQ on 1300 362 128 now and leave the site as it is.</p>}
        <Link href={jobId ? `/field/jobs/${jobId}` : '/field'} className="mx-auto mt-6 flex h-14 max-w-sm items-center justify-center rounded-2xl bg-[#16A34A] text-lg font-bold text-white">Done</Link>
      </div>
    )
  }

  return (
    <div className="-mx-4 -mt-4 min-h-full space-y-3 bg-[#F4F6F4] px-4 pb-10 pt-4">
      <div className="flex items-center justify-between">
        <h1 className="text-[24px] font-extrabold tracking-tight">Report it</h1>
        <Link href={jobId ? `/field/jobs/${jobId}` : '/field'} className="text-sm font-semibold text-slate-500">Cancel</Link>
      </div>
      <p className="text-sm text-slate-600">Anyone hurt? Call <a href="tel:000" className="font-bold text-red-700">000</a> first.</p>

      <div className="grid grid-cols-3 gap-2">
        <button type="button" onClick={() => setKind('near_miss')} className={box(kind === 'near_miss')}>Near miss</button>
        <button type="button" onClick={() => setKind('incident')} className={box(kind === 'incident')}>Incident</button>
        <button type="button" onClick={() => setKind('hazard')} className={box(kind === 'hazard')}>Hazard</button>
      </div>

      <div className="rounded-[20px] bg-white p-4 shadow-sm">
        <div className="flex items-center justify-between">
          <p className="text-[17px] font-bold">What happened?</p>
          <MicButton value={what} onChange={setWhat} />
        </div>
        <textarea value={what} onChange={(e) => setWhat(e.target.value)} rows={4} placeholder="e.g. Got a tingle off the switchboard cover. Found the active touching the cover."
          className="mt-2 w-full rounded-xl border border-slate-300 px-3.5 py-3 text-base outline-none focus:border-[#16A34A]" />
        <input value={where} onChange={(e) => setWhere(e.target.value)} placeholder="Where (e.g. laundry switchboard)" className={`${input} mt-2`} />
      </div>

      {kind !== 'hazard' && (
        <div className="rounded-[20px] bg-white p-4 shadow-sm">
          <p className="text-[17px] font-bold">Was anyone hurt?</p>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <button type="button" onClick={() => setInjury(false)} className={box(!injury)}>No</button>
            <button type="button" onClick={() => setInjury(true)} className={box(injury)}>Yes</button>
          </div>
          {injury && (
            <div className="mt-2 space-y-2">
              <input value={who} onChange={(e) => setWho(e.target.value)} placeholder="Who" className={input} />
              <input value={treatment} onChange={(e) => setTreatment(e.target.value)} placeholder="Treatment (first aid, doctor, hospital)" className={input} />
            </div>
          )}
        </div>
      )}

      <div className="rounded-[20px] bg-white p-4 shadow-sm">
        <p className="text-[17px] font-bold">What did you do about it?</p>
        <textarea value={action} onChange={(e) => setAction(e.target.value)} rows={2} placeholder="e.g. Isolated the board, put a danger tag on it, told the customer."
          className="mt-2 w-full rounded-xl border border-slate-300 px-3.5 py-3 text-base outline-none focus:border-[#16A34A]" />
      </div>

      <button type="button" onClick={() => setSerious(!serious)}
        className={`flex w-full items-start gap-3 rounded-[20px] border-[1.5px] p-4 text-left ${serious ? 'border-red-300 bg-red-50' : 'border-slate-200 bg-white'}`}>
        <span className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border-2 ${serious ? 'border-red-600 bg-red-600 text-white' : 'border-slate-300'}`}>{serious ? '✓' : ''}</span>
        <span className="text-[15px]"><b>Serious?</b> Someone taken to hospital, an electric shock, or a dangerous event like a fire or explosion. These may need reporting to the regulator straight away.</span>
      </button>

      {err && <p className="text-sm text-red-700">{err}</p>}
      <button type="button" disabled={busy} onClick={submit} className="h-14 w-full rounded-2xl bg-[#16A34A] text-lg font-bold text-white disabled:opacity-60">{busy ? 'Sending…' : 'Send report'}</button>
    </div>
  )
}
