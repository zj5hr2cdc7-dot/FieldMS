'use client'

// Safety for one job: start a JSEA pre-start or a SWMS, and see the ones
// already done. Opened from the job's task list.

import { Suspense, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useAuthContext } from '@/context/AuthContext'
import { getJob } from '@/lib/jobs'
import { listSafetyDocs, listSafetyTemplates, startSafetyDoc, type SafetyData, type SafetyDoc, type SafetyTemplate } from '@/lib/safety'
import type { Job } from '@/types/database'

export default function SafetyPage() {
  return <Suspense fallback={<p className="py-10 text-center text-slate-400">Loading…</p>}><Safety /></Suspense>
}

function Safety() {
  const router = useRouter()
  const jobId = useSearchParams().get('job') ?? ''
  const { currentTenant, session } = useAuthContext()
  const userId = session?.user?.id
  const [job, setJob] = useState<Job | null>(null)
  const [docs, setDocs] = useState<SafetyDoc[] | null>(null)
  const [templates, setTemplates] = useState<SafetyTemplate[]>([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    if (!currentTenant) return
    if (jobId) getJob(jobId).then((j) => setJob(j as Job | null)).catch(() => {})
    listSafetyDocs(currentTenant.id, jobId || null).then(setDocs).catch(() => setDocs([]))
    listSafetyTemplates(currentTenant.id).then(setTemplates).catch(() => setTemplates([]))
  }, [currentTenant, jobId])

  const start = async (kind: 'swms' | 'jsea', from?: SafetyData) => {
    if (!currentTenant || !userId) return
    setBusy(true); setErr(null)
    try {
      const site = job?.customer_address ?? ''
      const task = job?.title ?? ''
      const doc = await startSafetyDoc({
        tenantId: currentTenant.id, userId, jobId: jobId || null, kind,
        title: `${kind === 'swms' ? 'SWMS' : 'JSEA'}: ${task || 'Job'}`,
        data: {
          ...(from ?? {}),
          site,
          task: task || from?.task || '',
          ...(kind === 'swms' ? { emergency: { hospital: '', firstAider: '', assembly: 'Front of the property', extinguisher: 'In the work vehicle' } } : {}),
        },
      })
      router.push(`/field/safety/${doc.id}`)
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not start it.'); setBusy(false) }
  }

  return (
    <div className="-mx-4 -mt-4 min-h-full bg-[#F4F6F4] px-4 pb-10 pt-4">
      <div className="flex items-center justify-between">
        <h1 className="text-[24px] font-extrabold tracking-tight">Safety</h1>
        {jobId && <Link href={`/field/jobs/${jobId}`} className="text-sm font-semibold text-[#15803D]">Back to job</Link>}
      </div>
      {job && <p className="mt-0.5 text-sm text-slate-500">{job.customer_name || job.title}{job.customer_address ? ` · ${job.customer_address.split(',')[0]}` : ''}</p>}
      {err && <p className="mt-3 rounded-xl bg-red-50 px-3 py-2.5 text-sm text-red-700">{err}</p>}

      <div className="mt-4 grid gap-3">
        <button type="button" disabled={busy} onClick={() => start('jsea')}
          className="flex items-center gap-3.5 rounded-[20px] bg-white p-4 text-left shadow-[0_1px_2px_rgba(16,24,20,0.06),0_8px_24px_rgba(16,24,20,0.06)] active:bg-slate-50 disabled:opacity-60">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-green-100 text-lg font-black text-green-800">J</span>
          <span className="min-w-0 flex-1">
            <span className="block text-[17px] font-bold">JSEA pre-start</span>
            <span className="block text-sm text-slate-500">Every job. Site checks, isolation, PPE, sign on. About 2 minutes.</span>
          </span>
          <span className="text-2xl font-bold text-[#16A34A]">+</span>
        </button>
        <button type="button" disabled={busy} onClick={() => start('swms')}
          className="flex items-center gap-3.5 rounded-[20px] bg-white p-4 text-left shadow-[0_1px_2px_rgba(16,24,20,0.06),0_8px_24px_rgba(16,24,20,0.06)] active:bg-slate-50 disabled:opacity-60">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-orange-100 text-lg font-black text-orange-800">S</span>
          <span className="min-w-0 flex-1">
            <span className="block text-[17px] font-bold">SWMS</span>
            <span className="block text-sm text-slate-500">High-risk work (live electrical, heights, roof spaces, asbestos). Steps, hazards, controls.</span>
          </span>
          <span className="text-2xl font-bold text-[#16A34A]">+</span>
        </button>
      </div>

      {templates.length > 0 && (
        <>
          <p className="px-1 pb-2 pt-5 text-sm font-bold text-slate-500">Start from a saved one</p>
          <div className="overflow-hidden rounded-[18px] border border-slate-200 bg-white">
            {templates.map((t) => (
              <button key={t.id} type="button" disabled={busy} onClick={() => start(t.kind, t.data)} className="flex min-h-[56px] w-full items-center gap-3 border-b border-slate-100 px-4 py-3 text-left last:border-b-0 active:bg-slate-50">
                <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-bold ${t.kind === 'swms' ? 'bg-orange-100 text-orange-800' : 'bg-green-100 text-green-800'}`}>{t.kind.toUpperCase()}</span>
                <span className="min-w-0 flex-1 truncate text-[15px] font-semibold">{t.name}</span>
                <span className="text-sm text-slate-400">{(t.data.steps ?? []).length} steps</span>
              </button>
            ))}
          </div>
        </>
      )}

      <div className="mt-3 grid grid-cols-2 gap-2">
        <Link href={`/field/incident${jobId ? `?job=${jobId}` : ''}`} className="flex h-12 items-center justify-center rounded-2xl border border-slate-200 bg-white text-sm font-bold">Report an incident</Link>
        <Link href="/field/register" className="flex h-12 items-center justify-center rounded-2xl border border-slate-200 bg-white text-sm font-bold">Tickets &amp; tools</Link>
      </div>

      <p className="px-1 pb-2 pt-6 text-sm font-bold text-slate-500">{jobId ? 'On this job' : 'Recent'}</p>
      <div className="overflow-hidden rounded-[18px] border border-slate-200 bg-white">
        {docs === null && <p className="px-4 py-4 text-sm text-slate-400">Loading…</p>}
        {docs?.length === 0 && <p className="px-4 py-4 text-sm text-slate-500">None yet. Start a JSEA before work begins.</p>}
        {docs?.map((d) => (
          <Link key={d.id} href={`/field/safety/${d.id}`} className="flex min-h-[60px] items-center gap-3 border-b border-slate-100 px-4 py-3 last:border-b-0 active:bg-slate-50">
            <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-bold ${d.kind === 'swms' ? 'bg-orange-100 text-orange-800' : 'bg-green-100 text-green-800'}`}>{d.kind.toUpperCase()}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15px] font-semibold">{d.data.task || d.title}</span>
              <span className="block text-xs text-slate-500">{d.doc_number ? `${d.doc_number} · ` : ''}{new Date(d.created_at).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })}</span>
            </span>
            <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${d.status === 'signed' ? 'bg-[#16A34A] text-white' : 'bg-amber-100 text-amber-800'}`}>{d.status === 'signed' ? 'Signed' : 'Draft'}</span>
          </Link>
        ))}
      </div>
    </div>
  )
}
