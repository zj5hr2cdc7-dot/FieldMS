'use client'

/**
 * Materials used on a job, from the field app.
 *
 * Search by simple name ("double power point") or code ("2025"), tap to
 * add, adjust the count. Anything without a simple name can be given one:
 * the owner or a manager sets it straight away, everyone else suggests it
 * and it shows once approved. No prices here; the office prices materials
 * when invoicing.
 */

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { compareGear, listPlanned, type PlannedItem } from '@/lib/planned-gear'
import { useSearchParams } from 'next/navigation'
import { useAuthContext } from '@/context/AuthContext'
import { isOffice } from '@/lib/roles'
import { getMyJobs } from '@/lib/field'
import {
  addMaterial,
  addUsed,
  displayName,
  listFolders,
  listMaterials,
  listPendingRequests,
  listUsed,
  matches,
  removeUsed,
  setSimpleName,
  setUsedQuantity,
  suggestName,
  type MaterialFolder,
  type MaterialUsed,
  type NameRequest,
  type TenantMaterial,
} from '@/lib/materials'
import type { Job } from '@/types/database'

function errText(e: unknown, fallback: string) {
  if (e instanceof Error) return e.message
  if (e && typeof e === 'object' && 'message' in e) return String((e as { message: unknown }).message)
  return fallback
}

function MaterialsInner() {
  const params = useSearchParams()
  const { currentTenant, session, userRole } = useAuthContext()
  const userId = session?.user?.id
  const tenantId = currentTenant?.id
  const office = isOffice(userRole)

  const [jobs, setJobs] = useState<Job[]>([])
  const [jobId, setJobId] = useState(params.get('job') ?? '')
  const [materials, setMaterials] = useState<TenantMaterial[]>([])
  const [folders, setFolders] = useState<MaterialFolder[]>([])
  const [folder, setFolder] = useState<string>('all')
  const [used, setUsed] = useState<MaterialUsed[]>([])
  const [planned, setPlanned] = useState<PlannedItem[]>([])
  const [mine, setMine] = useState<NameRequest[]>([])
  const [query, setQuery] = useState('')
  const [naming, setNaming] = useState<{ id: string; value: string } | null>(null)
  const [adding, setAdding] = useState<{ code: string; description: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    if (userId) getMyJobs(userId).then(setJobs).catch(() => {})
  }, [userId])

  const reload = useCallback(async () => {
    if (!tenantId) return
    const [m, r, f] = await Promise.all([listMaterials(tenantId), listPendingRequests(tenantId), listFolders(tenantId).catch(() => [])])
    setMaterials(m)
    setFolders(f)
    setMine(r.filter((x) => x.requested_by === userId))
    setUsed(jobId ? await listUsed(jobId) : [])
    setPlanned(jobId ? await listPlanned(jobId).catch(() => []) : [])
  }, [tenantId, jobId, userId])

  useEffect(() => {
    reload().catch((e) => setError(errText(e, 'Could not load materials')))
  }, [reload])

  // Typing searches everything; otherwise browse the chosen folder.
  const results = useMemo(() => {
    if (query.trim()) return materials.filter((m) => matches(m, query)).slice(0, 40)
    // A category includes everything in its sub-categories.
    const inside = new Set([folder, ...folders.filter((f) => f.parent_id === folder).map((f) => f.id)])
    const inFolder = folder === 'all' ? materials : materials.filter((m) => (folder === 'none' ? !m.folder_id : inside.has(m.folder_id ?? '')))
    return inFolder.slice(0, 60)
  }, [materials, query, folder, folders])
  const pendingFor = (id: string) => mine.find((r) => r.material_id === id)
  const job = jobs.find((j) => j.id === jobId)

  const run = async (work: () => Promise<void>, ok?: string) => {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await work()
      await reload()
      if (ok) setNotice(ok)
    } catch (e) {
      setError(errText(e, 'Something went wrong. Try again.'))
    } finally {
      setBusy(false)
    }
  }

  // Quantity right on the item: Add turns into − 3 + on the same card.
  // Saves straight away, one item at a time, without locking the whole list.
  const [saving, setSaving] = useState<Set<string>>(new Set())
  const [typing, setTyping] = useState<{ id: string; value: string } | null>(null)
  const [justAdded, setJustAdded] = useState<string | null>(null)
  const myLine = (id: string) => used.find((u) => u.material_id === id && u.added_by === userId)
  const othersQty = (id: string) => used.filter((u) => u.material_id === id && u.added_by !== userId).reduce((t, u) => t + Number(u.quantity), 0)
  const setQty = async (m: TenantMaterial, next: number) => {
    if (!tenantId || !userId || !jobId) { setError('Choose a job first'); return }
    next = Math.max(0, Math.round(next * 100) / 100)
    const line = myLine(m.id)
    setError(null)
    setSaving((s) => new Set(s).add(m.id))
    try {
      if (line) {
        if (next <= 0) {
          setUsed((us) => us.filter((u) => u.id !== line.id))
          await removeUsed(line.id)
        } else {
          setUsed((us) => us.map((u) => (u.id === line.id ? { ...u, quantity: next } : u)))
          await setUsedQuantity(line.id, next)
        }
      } else if (next > 0) {
        await addUsed(tenantId, jobId, userId, m, next)
        setUsed(await listUsed(jobId))
      }
    } catch (e) {
      setError(errText(e, 'Could not save that. Try again.'))
      setUsed(await listUsed(jobId).catch(() => used))
    } finally {
      setSaving((s) => { const n = new Set(s); n.delete(m.id); return n })
    }
  }

  // Planned gear not used yet: one tap records the rest of it.
  const gearLeft = compareGear(planned, used).filter((r) => !r.unplanned && r.used < r.planned)
  const recordRest = (key: string) =>
    run(async () => {
      if (!tenantId || !userId || !jobId) throw new Error('Choose a job first')
      const row = gearLeft.find((r) => r.key === key)
      const p = planned.find((x) => (x.material_id ? `m:${x.material_id}` : '') === key)
      const m = p?.material_id ? materials.find((x) => x.id === p.material_id) : undefined
      if (!row || !m) throw new Error('Find it in the list below and tap it')
      await addUsed(tenantId, jobId, userId, m, row.planned - row.used)
    })

  const saveName = (m: TenantMaterial, value: string) =>
    run(
      async () => {
        if (!tenantId || !userId) return
        if (!value.trim()) throw new Error('Type a name first')
        if (office) await setSimpleName(m.id, value)
        else await suggestName(tenantId, userId, m.id, value)
        setNaming(null)
      },
      office ? 'Name saved. Everyone sees it now.' : 'Thanks. The boss will approve it, then everyone sees it.',
    )

  const createAndUse = () =>
    run(async () => {
      if (!tenantId || !userId || !adding) return
      if (!adding.description.trim()) throw new Error('Describe the item, e.g. "20A circuit breaker"')
      const m = await addMaterial(tenantId, userId, { code: adding.code, description: adding.description })
      if (jobId) await addUsed(tenantId, jobId, userId, m, 1)
      setAdding(null)
      setQuery('')
    }, 'Added.')

  if (!tenantId || !userId) return null

  return (
    <div className="space-y-5 pb-10">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-xl font-bold text-slate-900">Materials used</h1>
        {jobId && (
          <Link href={`/field/jobs/${jobId}`} className="text-sm font-semibold text-brand-dark">
            Back to job
          </Link>
        )}
      </div>

      <select
        value={jobId}
        onChange={(e) => setJobId(e.target.value)}
        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-3 text-base"
        aria-label="Job"
      >
        <option value="">Choose a job…</option>
        {jobs.map((j) => (
          <option key={j.id} value={j.id}>
            {j.title}
            {j.customer_name ? ` · ${j.customer_name}` : ''}
          </option>
        ))}
        {jobId && !job && <option value={jobId}>This job</option>}
      </select>

      {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {notice && <p className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}

      {jobId && gearLeft.length > 0 && (
        <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
          <h2 className="border-b border-slate-100 px-4 py-3 text-sm font-semibold text-slate-700">Allowed for on this job</h2>
          <ul className="divide-y divide-slate-100">
            {gearLeft.map((r) => (
              <li key={r.key} className="flex items-center gap-3 px-4 py-2.5">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-semibold text-slate-900">{r.label}</span>
                  <span className="block text-xs text-slate-500">{r.planned - r.used} of {r.planned} still to use</span>
                </span>
                {r.key.startsWith('m:') && (
                  <button type="button" disabled={busy} onClick={() => recordRest(r.key)}
                    className="h-10 shrink-0 rounded-xl bg-[#16A34A] px-3 text-sm font-bold text-white disabled:opacity-50">
                    Used {r.planned - r.used}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {jobId && (
        <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
          <h2 className="border-b border-slate-100 px-4 py-3 text-sm font-semibold text-slate-700">On this job</h2>
          {used.length === 0 ? (
            <p className="px-4 py-4 text-sm text-slate-500">Nothing yet. Search below and tap what you used.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {used.map((u) => {
                const mineLine = u.added_by === userId || office
                return (
                  <li key={u.id} className="flex items-center gap-3 px-4 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-base font-semibold text-slate-900">{u.label}</p>
                      {u.code && <p className="truncate text-xs text-slate-400">{u.code}</p>}
                    </div>
                    {mineLine ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={busy}
                          aria-label={`One less ${u.label}`}
                          onClick={() => run(() => (u.quantity <= 1 ? removeUsed(u.id) : setUsedQuantity(u.id, u.quantity - 1)))}
                          className="h-11 w-11 rounded-lg border border-slate-300 text-xl font-bold text-slate-700 active:bg-slate-100"
                        >
                          −
                        </button>
                        <span className="w-10 text-center text-base font-semibold tabular-nums">{u.quantity}</span>
                        <button
                          type="button"
                          disabled={busy}
                          aria-label={`One more ${u.label}`}
                          onClick={() => run(() => setUsedQuantity(u.id, u.quantity + 1))}
                          className="h-11 w-11 rounded-lg border border-slate-300 text-xl font-bold text-slate-700 active:bg-slate-100"
                        >
                          +
                        </button>
                      </div>
                    ) : (
                      <span className="text-base font-semibold tabular-nums text-slate-600">× {u.quantity}</span>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      )}

      <section className="space-y-3">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="What did you use? e.g. power point, 2025"
          className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-base outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
          enterKeyHint="search"
        />

        {folders.length > 0 && !query.trim() && (
          <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
            {[{ id: 'all', name: 'All' }, ...folders.filter((f) => !f.parent_id), { id: 'none', name: 'Other' }].map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFolder(f.id)}
                className={`shrink-0 rounded-full px-4 py-2 text-sm font-semibold ${
                  folder === f.id ? 'bg-brand text-white' : 'border border-slate-300 bg-white text-slate-700'
                }`}
              >
                {f.name}
              </button>
            ))}
          </div>
        )}

        <ul className="space-y-2">
          {results.map((m) => {
            const pending = pendingFor(m.id)
            const isNaming = naming?.id === m.id
            return (
              <li key={m.id} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
                <div className="flex items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-base font-semibold text-slate-900">{displayName(m)}</p>
                    <p className="truncate text-xs text-slate-400">
                      {[m.code, m.simple_name ? m.description : null].filter(Boolean).join(' · ') || 'No code'}
                    </p>
                    {othersQty(m.id) > 0 && <p className="mt-0.5 text-xs font-semibold text-slate-500">{othersQty(m.id)} added by others on this job</p>}
                  </div>
                  {(() => {
                    const line = myLine(m.id)
                    const qty = line ? Number(line.quantity) : 0
                    const wait = saving.has(m.id)
                    if (!line) {
                      return (
                        <button
                          type="button"
                          disabled={!jobId || wait}
                          onClick={() => { setJustAdded(m.id); setQty(m, 1) }}
                          className="h-12 shrink-0 rounded-xl bg-brand px-5 text-base font-bold text-white disabled:opacity-50"
                        >
                          {wait ? '…' : 'Add'}
                        </button>
                      )
                    }
                    return (
                      <div className="flex shrink-0 items-center gap-1 rounded-xl bg-green-50 p-1 ring-1 ring-green-200">
                        <span className="pl-1.5 pr-0.5 text-[11px] font-bold uppercase text-green-800">Qty</span>
                        <button type="button" aria-label={`One less ${displayName(m)}`} onClick={() => setQty(m, qty - 1)}
                          className="h-11 w-11 rounded-lg bg-white text-xl font-bold text-slate-700 shadow-sm active:bg-slate-100">−</button>
                        <input
                          autoFocus={justAdded === m.id}
                          inputMode="decimal"
                          aria-label={`How many ${displayName(m)}`}
                          value={typing?.id === m.id ? typing.value : String(qty)}
                          onFocus={(e) => { setTyping({ id: m.id, value: String(qty) }); e.currentTarget.select() }}
                          onChange={(e) => setTyping({ id: m.id, value: e.target.value })}
                          onBlur={() => { const v = Number(typing?.value); setTyping(null); setJustAdded(null); if (typing?.value !== '' && Number.isFinite(v) && v !== qty) setQty(m, v) }}
                          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
                          className="h-11 w-12 rounded-lg border-0 bg-transparent text-center text-lg font-extrabold tabular-nums text-green-900 outline-none focus:bg-white"
                        />
                        <button type="button" aria-label={`One more ${displayName(m)}`} onClick={() => setQty(m, qty + 1)}
                          className="h-11 w-11 rounded-lg bg-white text-xl font-bold text-slate-700 shadow-sm active:bg-slate-100">+</button>
                      </div>
                    )
                  })()}
                </div>

                {!isNaming && (
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                    {pending ? (
                      <span className="rounded-full bg-amber-50 px-2 py-0.5 font-medium text-amber-800">
                        You suggested “{pending.proposed_name}”, waiting for approval
                      </span>
                    ) : null}
                    {(!m.simple_name || office) && (
                      <button
                        type="button"
                        onClick={() => setNaming({ id: m.id, value: pending?.proposed_name ?? m.simple_name ?? '' })}
                        className="font-semibold text-brand-dark"
                      >
                        {m.simple_name ? 'Rename' : pending ? 'Change suggestion' : 'Give it a simple name'}
                      </button>
                    )}
                  </div>
                )}

                {isNaming && (
                  <form
                    className="mt-3 flex gap-2"
                    onSubmit={(e) => {
                      e.preventDefault()
                      saveName(m, naming.value)
                    }}
                  >
                    <input
                      autoFocus
                      value={naming.value}
                      onChange={(e) => setNaming({ id: m.id, value: e.target.value })}
                      placeholder="e.g. Double power point, white"
                      maxLength={80}
                      className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2.5 text-base"
                    />
                    <button type="submit" disabled={busy} className="rounded-lg bg-brand px-3 text-sm font-semibold text-white">
                      {office ? 'Save' : 'Suggest'}
                    </button>
                    <button type="button" onClick={() => setNaming(null)} className="rounded-lg px-2 text-sm text-slate-500">
                      Cancel
                    </button>
                  </form>
                )}
              </li>
            )
          })}
        </ul>

        {!adding && (
          <button
            type="button"
            onClick={() => setAdding({ code: /\d/.test(query) ? query.trim() : '', description: /\d/.test(query) ? '' : query.trim() })}
            className="w-full rounded-xl border border-dashed border-slate-300 bg-white py-3 text-sm font-semibold text-slate-700"
          >
            {query.trim() && results.length === 0 ? `Not on the list? Add “${query.trim()}”` : 'Add something not on the list'}
          </button>
        )}

        {adding && (
          <form
            className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
            onSubmit={(e) => {
              e.preventDefault()
              createAndUse()
            }}
          >
            <p className="text-sm font-semibold text-slate-800">New item</p>
            <input
              value={adding.description}
              onChange={(e) => setAdding({ ...adding, description: e.target.value })}
              placeholder="What is it? e.g. 20A circuit breaker"
              className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-base"
            />
            <input
              value={adding.code}
              onChange={(e) => setAdding({ ...adding, code: e.target.value })}
              placeholder="Product code, if you have it"
              className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-base"
            />
            <div className="flex gap-2">
              <button type="submit" disabled={busy} className="flex-1 rounded-lg bg-brand py-2.5 text-sm font-semibold text-white">
                {jobId ? 'Add to job' : 'Add to list'}
              </button>
              <button type="button" onClick={() => setAdding(null)} className="rounded-lg px-3 text-sm text-slate-500">
                Cancel
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  )
}

export default function FieldMaterialsPage() {
  return (
    <Suspense fallback={null}>
      <MaterialsInner />
    </Suspense>
  )
}
