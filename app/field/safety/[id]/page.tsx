'use client'

// One SWMS or JSEA, filled in on the phone. Laid out as numbered question
// cards with tap-to-answer buttons, like a site form. Saves as you go.
// Once finished it locks, but more workers can still sign on.

import { use, useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useAuthContext } from '@/context/AuthContext'
import SignaturePad from '@/components/SignaturePad'
import { isOffice } from '@/lib/roles'
import {
  HIGH_RISK_WORK, PPE, RISKS, SITE_CHECKS, STEP_LIBRARY,
  finishSafetyDoc, getSafetyDoc, riskOf, saveAsTemplate, saveSafetyData, signOn, whatsMissing,
  type Hazard, type Risk, type SafetyData, type SafetyDoc, type SignOn, type Step,
} from '@/lib/safety'

export default function SafetyDocPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const { session, userRole } = useAuthContext()
  const userId = session?.user?.id ?? null
  const myName = session?.profile?.full_name ?? ''
  const [doc, setDoc] = useState<SafetyDoc | null>(null)
  const [signons, setSignons] = useState<SignOn[]>([])
  const [loading, setLoading] = useState(true)
  const [saved, setSaved] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [picking, setPicking] = useState(false)
  const [openStep, setOpenStep] = useState<number | null>(null)
  const [signing, setSigning] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)

  const load = useCallback(async () => {
    const out = await getSafetyDoc(id)
    if (out) { setDoc(out.doc); setSignons(out.signons) }
    setLoading(false)
  }, [id])
  useEffect(() => { queueMicrotask(() => { load().catch(() => setLoading(false)) }) }, [load])

  // Save shortly after the last change (one save per burst of taps).
  const [dirty, setDirty] = useState(0)
  const docId = doc?.id
  const data = doc?.data
  useEffect(() => {
    if (!dirty || !docId || !data) return
    const t = setTimeout(() => {
      saveSafetyData(docId, data).then(() => setSaved('saved')).catch(() => setSaved('error'))
    }, 700)
    return () => clearTimeout(t)
  }, [dirty, docId, data])

  if (loading) return <p className="py-10 text-center text-slate-400">Loading…</p>
  if (!doc) return <p className="py-10 text-center text-slate-400">Not found.</p>

  const locked = doc.status === 'signed' && !isOffice(userRole)
  const d = doc.data
  const swms = doc.kind === 'swms'

  // Change the data and save it shortly after (one save per burst of taps).
  const update = (patch: Partial<SafetyData>) => {
    if (locked) return
    const next = { ...doc.data, ...patch }
    setDoc({ ...doc, data: next })
    setSaved('saving')
    setDirty((x) => x + 1)
  }
  const toggleIn = (list: string[] | undefined, v: string) => (list ?? []).includes(v) ? (list ?? []).filter((x) => x !== v) : [...(list ?? []), v]
  const steps = d.steps ?? []
  const setStep = (i: number, s: Step) => update({ steps: steps.map((x, j) => (j === i ? s : x)) })
  const setHazard = (i: number, k: number, patch: Partial<Hazard>) => setStep(i, { ...steps[i], hazards: steps[i].hazards.map((hz, j) => (j === k ? { ...hz, ...patch } : hz)) })

  const missing = whatsMissing(doc, signons)
  // Each section ticks itself off as soon as it's filled in.
  const ok = {
    job: Boolean(d.task?.trim() && d.site?.trim()),
    highRisk: (d.highRisk ?? []).length > 0,
    checks: SITE_CHECKS.every((c) => d.checks?.[c.key]),
    isolation: Boolean(d.isolation?.isolated && d.isolation?.locked && d.isolation?.tagged && d.isolation?.tested),
    steps: steps.length > 0 && steps.every((st) => st.hazards.length > 0 && st.hazards.every((hz) => hz.hazard.trim() && hz.controls.trim())),
    ppe: (d.ppe ?? []).length > 0,
    emergency: Boolean(d.emergency?.firstAider?.trim() && d.emergency?.hospital?.trim() && d.emergency?.assembly?.trim()),
    notes: Boolean(d.notes?.trim()),
    signon: signons.length > 0,
  }
  const sections = swms
    ? [ok.job, ok.highRisk, ok.steps, ok.ppe, ok.emergency, ok.signon]
    : [ok.job, ok.checks, ok.isolation, ok.ppe, ok.signon]
  const doneCount = sections.filter(Boolean).length
  const tickRow = (on: boolean, label: string, onClick: () => void) => (
    <button key={label} type="button" disabled={locked} onClick={onClick}
      className={`flex min-h-[52px] w-full items-center gap-3 rounded-xl border-[1.5px] px-3.5 py-2.5 text-left text-[15px] ${on ? 'border-[#16A34A] bg-green-50 font-semibold text-green-900' : 'border-slate-200 bg-white text-slate-800'}`}>
      <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border-2 ${on ? 'border-[#16A34A] bg-[#16A34A] text-white' : 'border-slate-300'}`}>
        {on && <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12l5 5L20 7" /></svg>}
      </span>
      <span className="min-w-0 flex-1">{label}</span>
    </button>
  )
  const riskPicker = (value: Risk, onPick: (r: Risk) => void) => (
    <div className="grid grid-cols-4 gap-1.5">
      {RISKS.map((r) => (
        <button key={r.key} type="button" disabled={locked} onClick={() => onPick(r.key)}
          className={`h-10 rounded-lg border-[1.5px] text-[13px] font-bold ${value === r.key ? r.cls : 'border-slate-200 bg-white text-slate-500'}`}>
          {r.label}
        </button>
      ))}
    </div>
  )
  const input = 'h-12 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-base outline-none focus:border-[#16A34A] disabled:bg-slate-50'

  const finish = async () => {
    if (missing.length) { setMsg(missing.join('. ') + '.'); return }
    try { await finishSafetyDoc(doc); await load(); setMsg(null) } catch { setMsg('Could not finish it. Try again.') }
  }

  return (
    <div className="-mx-4 -mt-4 min-h-full bg-[#F4F6F4] px-4 pb-52 pt-4">
      <div className="flex items-center justify-between gap-2">
        <Link href={doc.job_id ? `/field/safety?job=${doc.job_id}` : '/field/safety'} className="text-sm font-semibold text-[#15803D]">‹ Safety</Link>
        <span className="text-xs text-slate-400">{locked ? 'Signed and locked' : saved === 'saving' ? 'Saving…' : saved === 'saved' ? 'Saved' : saved === 'error' ? 'Not saved, check signal' : ''}</span>
      </div>
      <div className="mt-2 flex items-center gap-2">
        <span className={`rounded-md px-2 py-0.5 text-xs font-bold ${swms ? 'bg-orange-100 text-orange-800' : 'bg-green-100 text-green-800'}`}>{swms ? 'SWMS' : 'JSEA'}</span>
        {doc.doc_number && <span className="text-xs font-semibold text-slate-500">{doc.doc_number}</span>}
      </div>
      <h1 className="mt-1 text-[22px] font-extrabold leading-tight tracking-tight">{swms ? 'Safe Work Method Statement' : 'Job safety and environment pre-start'}</h1>

      <div className="sticky top-0 z-30 -mx-4 mt-3 bg-[#F4F6F4]/95 px-4 py-2 backdrop-blur">
        <div className="flex items-center justify-between text-xs font-semibold">
          <span className={doneCount === sections.length ? 'text-green-700' : 'text-slate-600'}>{doneCount} of {sections.length} done</span>
          <span className={saved === 'error' ? 'text-red-600' : 'text-slate-400'}>
            {locked ? 'Locked' : saved === 'saving' ? 'Saving…' : saved === 'saved' ? '✓ Saved' : saved === 'error' ? 'Not saved, check signal' : 'Saves as you go'}
          </span>
        </div>
        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-200">
          <div className="h-full rounded-full bg-[#16A34A] transition-all" style={{ width: `${(doneCount / sections.length) * 100}%` }} />
        </div>
      </div>

      <div className="mt-3 space-y-3">
        <Q num={1} done={ok.job} title="The job" hint="What's being done, and where.">
          <div className="space-y-2">
            <input disabled={locked} value={d.task ?? ''} onChange={(e) => update({ task: e.target.value })} placeholder="Task, e.g. Switchboard upgrade" className={input} />
            <input disabled={locked} value={d.site ?? ''} onChange={(e) => update({ site: e.target.value })} placeholder="Site address" className={input} />
            {swms && <input disabled={locked} value={d.principal ?? ''} onChange={(e) => update({ principal: e.target.value })} placeholder="Principal contractor / builder (if any)" className={input} />}
          </div>
        </Q>

        {swms && (
          <Q num={2} done={ok.highRisk} title="What high-risk work does this cover?" hint="Tick everything that applies.">
            <div className="space-y-1.5">
              {HIGH_RISK_WORK.slice(0, 8).map((w) => tickRow((d.highRisk ?? []).includes(w), w, () => update({ highRisk: toggleIn(d.highRisk, w) })))}
              <details className="pt-1">
                <summary className="cursor-pointer py-2 text-sm font-semibold text-[#15803D]">More types of high-risk work</summary>
                <div className="space-y-1.5">
                  {HIGH_RISK_WORK.slice(8).map((w) => tickRow((d.highRisk ?? []).includes(w), w, () => update({ highRisk: toggleIn(d.highRisk, w) })))}
                </div>
              </details>
            </div>
          </Q>
        )}

        {!swms && (
          <Q num={2} done={ok.checks} title="Site checks" hint="Answer each one before you start.">
            <div className="space-y-3">
              {SITE_CHECKS.map((c) => {
                const v = d.checks?.[c.key]
                return (
                  <div key={c.key} className={`rounded-xl border p-3 ${v === 'no' ? 'border-amber-300 bg-amber-50' : 'border-slate-200'}`}>
                    <p className="text-[15px] leading-snug">{c.q}</p>
                    <div className="mt-2 grid grid-cols-3 gap-1.5">
                      {(['yes', 'no', 'na'] as const).map((a) => (
                        <button key={a} type="button" disabled={locked} onClick={() => update({ checks: { ...(d.checks ?? {}), [c.key]: a } })}
                          className={`h-11 rounded-lg border-[1.5px] text-sm font-bold ${v === a ? (a === 'yes' ? 'border-[#16A34A] bg-[#16A34A] text-white' : a === 'no' ? 'border-amber-500 bg-amber-500 text-white' : 'border-slate-500 bg-slate-500 text-white') : 'border-slate-200 bg-white text-slate-600'}`}>
                          {a === 'na' ? 'N/A' : a === 'yes' ? 'Yes' : 'No'}
                        </button>
                      ))}
                    </div>
                    {v === 'no' && <p className="mt-2 text-xs font-semibold text-amber-900">Sort this out before starting, or add it as a hazard below.</p>}
                  </div>
                )
              })}
            </div>
          </Q>
        )}

        {!swms && (
          <Q num={3} done={ok.isolation} title="Isolation" hint="For any work on electrical circuits.">
            <div className="space-y-1.5">
              {([['isolated', 'Circuits isolated at the point of supply'], ['locked', 'Personal lock fitted'], ['tagged', 'Danger tag fitted'], ['tested', 'Tested dead with a proven tester']] as const).map(([k, label]) =>
                tickRow(Boolean(d.isolation?.[k]), label, () => update({ isolation: { ...(d.isolation ?? {}), [k]: !d.isolation?.[k] } })))}
            </div>
          </Q>
        )}

        <Q num={swms ? 3 : 4} done={ok.steps} optional={!swms} title={swms ? 'Job steps, hazards and controls' : 'Hazards for this job'} hint={swms ? 'Add the steps. Hazards and controls fill in. Change anything to suit the site.' : 'Optional. Add steps for anything risky on this job.'}>
          <div className="space-y-2">
            {steps.map((s, i) => {
              const worst = s.hazards.reduce<Risk>((w, hz) => ('LMHE'.indexOf(hz.after) > 'LMHE'.indexOf(w) ? hz.after : w), 'L')
              return (
                <div key={i} className="overflow-hidden rounded-xl border border-slate-200">
                  <button type="button" onClick={() => setOpenStep(openStep === i ? null : i)} className="flex min-h-[52px] w-full items-center gap-3 px-3.5 py-2.5 text-left">
                    <span className="text-sm font-bold text-slate-400">{i + 1}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[15px] font-semibold">{s.name}</span>
                      <span className="block text-xs text-slate-500">{s.hazards.length} hazard{s.hazards.length === 1 ? '' : 's'}</span>
                    </span>
                    <span className={`rounded-md border px-1.5 py-0.5 text-[11px] font-bold ${riskOf(worst).cls}`}>After: {riskOf(worst).label}</span>
                  </button>
                  {openStep === i && (
                    <div className="space-y-3 border-t border-slate-100 bg-slate-50 p-3">
                      {s.hazards.map((hz, k) => (
                        <div key={k} className="space-y-2 rounded-xl bg-white p-3 ring-1 ring-slate-200">
                          <label className="block text-xs font-bold uppercase tracking-wide text-slate-500">Hazard
                            <textarea disabled={locked} value={hz.hazard} rows={2} onChange={(e) => setHazard(i, k, { hazard: e.target.value })}
                              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-[15px] font-normal normal-case tracking-normal text-slate-900" />
                          </label>
                          <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Risk before controls</p>
                          {riskPicker(hz.before, (r) => setHazard(i, k, { before: r }))}
                          <label className="block text-xs font-bold uppercase tracking-wide text-slate-500">Controls
                            <textarea disabled={locked} value={hz.controls} rows={3} onChange={(e) => setHazard(i, k, { controls: e.target.value })}
                              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-[15px] font-normal normal-case tracking-normal text-slate-900" />
                          </label>
                          <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Risk after controls</p>
                          {riskPicker(hz.after, (r) => setHazard(i, k, { after: r }))}
                          {!locked && <button type="button" onClick={() => setStep(i, { ...s, hazards: s.hazards.filter((_, j) => j !== k) })} className="text-sm font-semibold text-slate-400">Remove hazard</button>}
                        </div>
                      ))}
                      {!locked && (
                        <div className="flex gap-2">
                          <button type="button" onClick={() => setStep(i, { ...s, hazards: [...s.hazards, { hazard: '', before: 'M', controls: '', after: 'L' }] })} className="h-11 flex-1 rounded-xl border border-slate-300 bg-white text-sm font-bold">+ Add a hazard</button>
                          <button type="button" onClick={() => { update({ steps: steps.filter((_, j) => j !== i) }); setOpenStep(null) }} className="h-11 rounded-xl px-3 text-sm font-semibold text-red-600">Remove step</button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
            {!locked && (
              <button type="button" onClick={() => setPicking(true)} className="flex h-12 w-full items-center justify-center rounded-xl border-[1.5px] border-dashed border-[#16A34A] text-[15px] font-bold text-[#15803D]">
                + Add job steps
              </button>
            )}
          </div>
        </Q>

        <Q num={swms ? 4 : 5} done={ok.ppe} title="PPE" hint="Tick what's needed on this job.">
          <div className="grid grid-cols-2 gap-1.5">
            {PPE.map((p) => (
              <button key={p} type="button" disabled={locked} onClick={() => update({ ppe: toggleIn(d.ppe, p) })}
                className={`min-h-[48px] rounded-xl border-[1.5px] px-2.5 text-left text-sm font-semibold ${(d.ppe ?? []).includes(p) ? 'border-[#16A34A] bg-green-50 text-green-900' : 'border-slate-200 bg-white text-slate-700'}`}>
                {(d.ppe ?? []).includes(p) ? '✓ ' : ''}{p}
              </button>
            ))}
          </div>
        </Q>

        {swms && (
          <Q num={5} done={ok.emergency} title="Emergency" hint="So everyone knows what to do if something goes wrong.">
            <div className="space-y-2">
              <input disabled={locked} value={d.emergency?.firstAider ?? ''} onChange={(e) => update({ emergency: { ...(d.emergency ?? {}), firstAider: e.target.value } })} placeholder="First aider on site" className={input} />
              <input disabled={locked} value={d.emergency?.hospital ?? ''} onChange={(e) => update({ emergency: { ...(d.emergency ?? {}), hospital: e.target.value } })} placeholder="Nearest hospital" className={input} />
              <input disabled={locked} value={d.emergency?.assembly ?? ''} onChange={(e) => update({ emergency: { ...(d.emergency ?? {}), assembly: e.target.value } })} placeholder="Assembly point" className={input} />
              <input disabled={locked} value={d.emergency?.extinguisher ?? ''} onChange={(e) => update({ emergency: { ...(d.emergency ?? {}), extinguisher: e.target.value } })} placeholder="Fire extinguisher and first aid kit location" className={input} />
              <p className="text-xs text-slate-500">Emergency: call 000.</p>
            </div>
          </Q>
        )}

        <Q num={6} done={ok.notes} optional title="Notes" hint="Anything else for this site.">
          <textarea disabled={locked} value={d.notes ?? ''} onChange={(e) => update({ notes: e.target.value })} rows={3}
            className="w-full rounded-xl border border-slate-300 px-3.5 py-3 text-base outline-none focus:border-[#16A34A]" />
        </Q>

        <Q num={7} done={ok.signon} title="Sign on" hint={`Everyone working on this job reads the ${swms ? 'SWMS' : 'JSEA'} and signs.`}>
          <div className="space-y-2">
            {signons.map((s) => (
              <div key={s.id} className="flex items-center gap-3 rounded-xl border border-slate-200 p-2.5">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={s.signature} alt={`Signature of ${s.name}`} className="h-12 w-24 rounded-md bg-slate-50 object-contain" />
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold">{s.name}</span>
                  <span className="block text-xs text-slate-500">{s.role === 'supervisor' ? 'Supervisor · ' : ''}{new Date(s.signed_at).toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</span>
                </span>
              </div>
            ))}
            <button type="button" onClick={() => setSigning(true)} className="h-12 w-full rounded-xl bg-slate-900 text-[15px] font-bold text-white">
              {signons.some((s) => s.user_id === userId) ? 'Sign on someone else' : 'Sign on'}
            </button>
          </div>
        </Q>
      </div>

      {doc.status === 'signed' ? (
        <div className="mt-4 rounded-[20px] bg-green-50 p-4 ring-1 ring-green-200">
          <p className="text-[15px] font-bold text-green-900">Signed off {doc.completed_at ? new Date(doc.completed_at).toLocaleDateString('en-AU') : ''}</p>
          <p className="text-sm text-green-800">Locked. Workers who arrive later can still sign on.</p>
          <a href={`/safety/${doc.public_token}`} target="_blank" rel="noreferrer" className="mt-3 flex h-12 items-center justify-center rounded-xl bg-white text-[15px] font-bold text-green-900 ring-1 ring-green-300">View, print or share</a>
          {isOffice(userRole) && (d.steps ?? []).length > 0 && (
            <button type="button" onClick={async () => {
              const name = window.prompt('Name this template, e.g. "Switchboard upgrade"', d.task ?? '')
              if (!name?.trim() || !userId) return
              try { await saveAsTemplate(doc, name, userId); setMsg('Saved. Start the next one from it on the Safety screen.') } catch { setMsg('Could not save the template.') }
            }} className="mt-2 h-11 w-full text-sm font-semibold text-green-900">Save as a template for next time</button>
          )}
          {msg && <p className="mt-1 text-center text-sm text-green-900">{msg}</p>}
        </div>
      ) : (
        <div className="fixed inset-x-0 bottom-[calc(3.9rem+env(safe-area-inset-bottom))] z-40 border-t border-slate-200 bg-white px-4 pb-3 pt-3 shadow-[0_-6px_16px_rgba(16,24,20,0.06)]">
          {msg && <p className="mb-2 text-sm text-amber-800">{msg}</p>}
          <button type="button" onClick={finish} className={`h-14 w-full rounded-2xl text-lg font-bold ${missing.length ? 'bg-slate-200 text-slate-500' : 'bg-[#16A34A] text-white'}`}>
            {missing.length ? `${missing.length} thing${missing.length === 1 ? '' : 's'} left` : 'Finish and lock'}
          </button>
        </div>
      )}

      {picking && (
        <StepPicker
          existing={steps.map((s) => s.name)}
          onAdd={(picked) => { update({ steps: [...steps, ...picked] }); setPicking(false) }}
          onClose={() => setPicking(false)}
        />
      )}
      {signing && (
        <SignOnSheet
          defaultName={signons.some((s) => s.user_id === userId) ? '' : myName}
          kind={swms ? 'SWMS' : 'JSEA'}
          onClose={() => setSigning(false)}
          onSign={async (name, role, sig, mine) => {
            await signOn(doc, { userId: mine ? userId : null, name, role, signature: sig })
            setSigning(false)
            await load()
          }}
        />
      )}
    </div>
  )
}

function Q({ num, title, hint, done, optional, children }: { num: number; title: string; hint?: string; done?: boolean; optional?: boolean; children: React.ReactNode }) {
  return (
    <section className={`rounded-[20px] bg-white p-4 shadow-[0_1px_2px_rgba(16,24,20,0.06),0_8px_24px_rgba(16,24,20,0.06)] transition-shadow ${done ? 'ring-2 ring-green-200' : ''}`}>
      <div className="mb-3 flex items-start gap-3">
        <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white transition-colors ${done ? 'bg-[#16A34A]' : 'bg-slate-900'}`}>
          {done
            ? <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" aria-label="Done"><path d="M5 12l5 5L20 7" /></svg>
            : num}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[17px] font-bold leading-tight">{title}</p>
          {hint && <p className="mt-0.5 text-sm text-slate-500">{hint}</p>}
        </div>
        {done ? <span className="shrink-0 text-xs font-bold text-green-700">Done</span> : optional ? <span className="shrink-0 text-xs text-slate-400">Optional</span> : null}
      </div>
      {children}
    </section>
  )
}

function StepPicker({ existing, onAdd, onClose }: { existing: string[]; onAdd: (s: Step[]) => void; onClose: () => void }) {
  const [sel, setSel] = useState<string[]>([])
  const [custom, setCustom] = useState('')
  const add = () => {
    const picked: Step[] = STEP_LIBRARY.filter((s) => sel.includes(s.key)).map((s) => ({ name: s.name, hazards: s.hazards.map((h) => ({ ...h })) }))
    if (custom.trim()) picked.push({ name: custom.trim(), hazards: [{ hazard: '', before: 'M', controls: '', after: 'L' }] })
    onAdd(picked)
  }
  const count = sel.length + (custom.trim() ? 1 : 0)
  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-[#F2F3F5] md:inset-y-6 md:left-1/2 md:w-[460px] md:-translate-x-1/2 md:overflow-hidden md:rounded-[28px] md:shadow-2xl">
      <div className="flex items-center justify-between px-4 pb-2 pt-[calc(0.75rem+env(safe-area-inset-top))]">
        <button type="button" onClick={onClose} className="h-11 w-16 text-left text-base font-semibold text-slate-600">Cancel</button>
        <h2 className="text-lg font-extrabold">Add job steps</h2>
        <span className="w-16" />
      </div>
      <p className="px-5 text-sm text-slate-500">Tick the steps for this job. Each comes with its hazards and controls.</p>
      <div className="flex-1 overflow-y-auto px-4 pb-4 pt-3">
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
          {STEP_LIBRARY.map((s) => {
            const on = sel.includes(s.key)
            const have = existing.includes(s.name)
            return (
              <button key={s.key} type="button" onClick={() => setSel(on ? sel.filter((x) => x !== s.key) : [...sel, s.key])}
                className={`flex min-h-[56px] w-full items-center gap-3 border-b border-slate-100 px-3.5 py-2.5 text-left last:border-b-0 ${on ? 'bg-green-50' : ''}`}>
                <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border-2 ${on ? 'border-[#16A34A] bg-[#16A34A] text-white' : 'border-slate-300'}`}>{on ? '✓' : ''}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold">{s.name}</span>
                  <span className="block truncate text-xs text-slate-500">{have ? 'Already added · ' : ''}{s.hazards.map((h) => h.hazard).join(' · ')}</span>
                </span>
              </button>
            )
          })}
        </div>
        <input value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="Or type your own step"
          className="mt-3 h-12 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-base outline-none focus:border-[#16A34A]" />
      </div>
      <div className="border-t border-slate-200 bg-white px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3">
        <button type="button" disabled={!count} onClick={add} className="h-14 w-full rounded-2xl bg-[#16A34A] text-lg font-bold text-white disabled:bg-slate-200 disabled:text-slate-500">
          {count ? `Add ${count} step${count === 1 ? '' : 's'}` : 'Tick a step'}
        </button>
      </div>
    </div>
  )
}

function SignOnSheet({ defaultName, kind, onClose, onSign }: {
  defaultName: string
  kind: string
  onClose: () => void
  onSign: (name: string, role: 'worker' | 'supervisor', signature: string, mine: boolean) => Promise<void>
}) {
  const [name, setName] = useState(defaultName)
  const [role, setRole] = useState<'worker' | 'supervisor'>('worker')
  const [sig, setSig] = useState<string | null>(null)
  const [agree, setAgree] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const ready = name.trim() && sig && agree
  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-[#F2F3F5] md:inset-y-6 md:left-1/2 md:w-[460px] md:-translate-x-1/2 md:overflow-hidden md:rounded-[28px] md:shadow-2xl">
      <div className="flex items-center justify-between px-4 pb-2 pt-[calc(0.75rem+env(safe-area-inset-top))]">
        <button type="button" onClick={onClose} className="h-11 w-16 text-left text-base font-semibold text-slate-600">Cancel</button>
        <h2 className="text-lg font-extrabold">Sign on</h2>
        <span className="w-16" />
      </div>
      <div className="flex-1 space-y-3 overflow-y-auto px-4 pb-4 pt-2">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Full name" autoComplete="name"
          className="h-12 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-base outline-none focus:border-[#16A34A]" />
        <div className="grid grid-cols-2 gap-2">
          {(['worker', 'supervisor'] as const).map((r) => (
            <button key={r} type="button" onClick={() => setRole(r)}
              className={`h-11 rounded-xl border-[1.5px] text-sm font-bold ${role === r ? 'border-[#16A34A] bg-green-50 text-green-900' : 'border-slate-200 bg-white text-slate-700'}`}>
              {r === 'worker' ? 'Worker' : 'Supervisor'}
            </button>
          ))}
        </div>
        <div className="rounded-xl bg-white p-2 ring-1 ring-slate-200">
          <p className="px-1 pb-1 text-xs font-semibold text-slate-500">Sign with your finger</p>
          <SignaturePad onChange={setSig} height={170} />
        </div>
        <button type="button" onClick={() => setAgree(!agree)}
          className={`flex w-full items-start gap-3 rounded-xl border-[1.5px] p-3 text-left text-[15px] ${agree ? 'border-[#16A34A] bg-green-50' : 'border-slate-200 bg-white'}`}>
          <span className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border-2 ${agree ? 'border-[#16A34A] bg-[#16A34A] text-white' : 'border-slate-300'}`}>{agree ? '✓' : ''}</span>
          <span>I have read and understood this {kind}, and will follow it. I will stop work and tell my supervisor if anything changes.</span>
        </button>
        {err && <p className="text-sm text-red-700">{err}</p>}
      </div>
      <div className="border-t border-slate-200 bg-white px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3">
        <button type="button" disabled={!ready || busy}
          onClick={async () => { setBusy(true); setErr(null); try { await onSign(name, role, sig!, name.trim() === defaultName.trim() && Boolean(defaultName)) } catch (e) { setErr(e instanceof Error ? e.message : 'Could not save.'); setBusy(false) } }}
          className="h-14 w-full rounded-2xl bg-[#16A34A] text-lg font-bold text-white disabled:bg-slate-200 disabled:text-slate-500">
          {busy ? 'Saving…' : 'Sign on'}
        </button>
      </div>
    </div>
  )
}
