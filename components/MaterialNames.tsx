'use client'

import Link from 'next/link'

/**
 * Office view of the material list and simple names (migration 043).
 *
 *  - Suggestions from the crew: approve as is, reword then approve, or
 *    reject. Approving updates the name for everyone straight away.
 *  - The list itself: set or change a simple name directly, fix a code or
 *    description, remove an item.
 *  - Items from recent supplier bills that are not on the list yet can be
 *    added in one tap, so the list builds itself from what you buy.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAuthContext } from '@/context/AuthContext'
import { isOffice } from '@/lib/roles'
import { createClient } from '@/utils/supabase/client'
import {
  addMaterial,
  createFolder,
  decideName,
  deleteFolder,
  listFolders,
  listPrices,
  renameFolder,
  setPrice,
  type MaterialPrice,
  setMaterialFolder,
  sortIntoCategories,
  type MaterialFolder,
  deleteMaterial,
  displayName,
  listMaterials,
  listPendingRequests,
  matches,
  setSimpleName,
  type NameRequest,
  type TenantMaterial,
} from '@/lib/materials'

function errText(e: unknown, fallback: string) {
  if (e instanceof Error) return e.message
  if (e && typeof e === 'object' && 'message' in e) return String((e as { message: unknown }).message)
  return fallback
}

/** Split "CLIPSAL 2025-WE Double GPO White" into a likely code and the rest. */
function splitCode(line: string): { code: string | null; description: string } {
  const m = line.trim().match(/^([A-Z0-9][A-Z0-9\-/.]{2,}(?:\s+[A-Z0-9][A-Z0-9\-/.]{1,})?)\s+(.{3,})$/)
  if (m && /\d/.test(m[1])) return { code: m[1], description: m[2] }
  return { code: null, description: line.trim() }
}

export default function MaterialNames() {
  const { currentTenant, session, userRole } = useAuthContext()
  const tenantId = currentTenant?.id
  const userId = session?.user?.id
  const office = isOffice(userRole)

  const [materials, setMaterials] = useState<TenantMaterial[]>([])
  const [folders, setFolders] = useState<MaterialFolder[]>([])
  const [prices, setPrices] = useState<Map<string, MaterialPrice>>(new Map())
  const [folderFilter, setFolderFilter] = useState<string>('all')
  const [catFilter, setCatFilter] = useState<string | null>(null)
  const [newFolder, setNewFolder] = useState('')
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)
  const [requests, setRequests] = useState<NameRequest[]>([])
  const [people, setPeople] = useState<Map<string, string>>(new Map())
  const [billLines, setBillLines] = useState<string[]>([])
  const [edits, setEdits] = useState<Record<string, string>>({})
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const reload = useCallback(async () => {
    if (!tenantId) return
    const supabase = createClient()
    const [m, r, bills, f] = await Promise.all([
      listMaterials(tenantId),
      listPendingRequests(tenantId),
      supabase.from('supplier_invoices').select('lines').eq('tenant_id', tenantId).order('received_at', { ascending: false }).limit(30),
      listFolders(tenantId),
    ])
    setMaterials(m)
    setFolders(f)
    setPrices(await listPrices(tenantId))
    setRequests(r)
    const ids = [...new Set(r.map((x) => x.requested_by))]
    if (ids.length) {
      const { data } = await supabase.from('profiles').select('id, full_name, email').in('id', ids)
      setPeople(new Map((data ?? []).map((p) => [p.id as string, ((p.full_name as string) || (p.email as string) || 'A crew member').split(' ')[0]])))
    }
    const known = new Set(m.map((x) => x.description.toLowerCase()))
    const lines = new Set<string>()
    for (const b of (bills.data ?? []) as { lines: { description?: string }[] | null }[]) {
      for (const l of b.lines ?? []) {
        const d = l.description?.trim()
        if (d && !known.has(splitCode(d).description.toLowerCase())) lines.add(d)
      }
    }
    setBillLines([...lines].slice(0, 15))
  }, [tenantId])

  useEffect(() => {
    reload().catch((e) => setError(errText(e, 'Could not load materials')))
  }, [reload])

  const byId = useMemo(() => new Map(materials.map((m) => [m.id, m])), [materials])
  const shown = useMemo(
    () =>
      materials
        .filter((m) => {
          if (folderFilter === 'none') return !m.folder_id
          if (folderFilter !== 'all') return m.folder_id === folderFilter
          if (catFilter) return m.folder_id === catFilter || folders.find((f) => f.id === m.folder_id)?.parent_id === catFilter
          return true
        })
        .filter((m) => matches(m, query))
        .slice(0, 150),
    [materials, query, folderFilter, catFilter, folders],
  )
  const countIn = (id: string | null) => materials.filter((m) => (id ? m.folder_id === id : !m.folder_id)).length
  const selFolder = folderFilter !== 'all' && folderFilter !== 'none' ? folderFilter : catFilter
  const topFolders = folders.filter((f) => !f.parent_id)
  const subsOf = (id: string) => folders.filter((f) => f.parent_id === id)
  const countCat = (id: string) => countIn(id) + subsOf(id).reduce((s, f) => s + countIn(f.id), 0)
  const folderLabel = (f: MaterialFolder) => (f.parent_id ? `${folders.find((x) => x.id === f.parent_id)?.name ?? ''} › ${f.name}` : f.name)

  const run = async (work: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try {
      await work()
      await reload()
    } catch (e) {
      setError(errText(e, 'Something went wrong. Try again.'))
    } finally {
      setBusy(false)
    }
  }

  if (!tenantId || !userId || !office) return null
  const named = materials.filter((m) => m.simple_name).length

  return (
    <div className="space-y-6">
      {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      {requests.length > 0 && (
        <section className="rounded-xl border border-amber-200 bg-amber-50/50 p-5">
          <h2 className="text-base font-semibold text-slate-900">
            {requests.length} name suggestion{requests.length === 1 ? '' : 's'} to approve
          </h2>
          <p className="mt-0.5 text-sm text-slate-500">Approve, reword, or reject. Approved names show for everyone straight away.</p>
          <ul className="mt-4 space-y-3">
            {requests.map((r) => {
              const m = byId.get(r.material_id)
              const value = edits[r.id] ?? r.proposed_name
              return (
                <li key={r.id} className="rounded-lg border border-slate-200 bg-white p-3">
                  <p className="text-xs text-slate-500">
                    {people.get(r.requested_by) ?? 'A crew member'} suggests a name for{' '}
                    <span className="font-medium text-slate-700">{m ? [m.code, m.description].filter(Boolean).join(' · ') : 'an item'}</span>
                    {m?.simple_name ? ` (currently “${m.simple_name}”)` : ''}
                  </p>
                  <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                    <input
                      value={value}
                      onChange={(e) => setEdits({ ...edits, [r.id]: e.target.value })}
                      maxLength={80}
                      className="input flex-1"
                      aria-label="Simple name"
                    />
                    <div className="flex gap-2">
                      <button type="button" disabled={busy} onClick={() => run(() => decideName(r.id, true, value))} className="btn btn-primary">
                        Approve
                      </button>
                      <button type="button" disabled={busy} onClick={() => run(() => decideName(r.id, false))} className="btn btn-ghost">
                        Reject
                      </button>
                    </div>
                  </div>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {office && (
        <Link href="/dashboard/equipment-packs" className="flex items-center gap-3 rounded-xl border border-green-200 bg-green-50 px-4 py-3">
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-bold text-slate-900">Equipment packs</span>
            <span className="block text-xs text-green-800">Add a ready-made list, sorted by range and type, in one tap.</span>
          </span>
          <span className="text-sm font-semibold text-[#15803D]">Browse ›</span>
        </Link>
      )}

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Your material list</h2>
            <p className="mt-0.5 text-sm text-slate-500">
              Give items a simple name and put them in folders so your crew finds them on site without codes. Buy prices are only visible to you and managers.{' '}
              {materials.length > 0 && `${named} of ${materials.length} named.`}
            </p>
          </div>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search name or code"
            className="input sm:w-64"
          />
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          {[
            { id: 'all', label: `All (${materials.length})` },
            ...topFolders.map((f) => ({ id: f.id, label: `${f.name} (${countCat(f.id)})` })),
            ...(folders.length ? [{ id: 'none', label: `Not sorted (${countIn(null)})` }] : []),
          ].map((chip) => {
            const on = chip.id === 'none' ? folderFilter === 'none' : chip.id === 'all' ? folderFilter === 'all' && !catFilter : catFilter === chip.id
            return (
              <button
                key={chip.id}
                type="button"
                onClick={() => {
                  if (chip.id === 'all' || chip.id === 'none') { setCatFilter(null); setFolderFilter(chip.id) }
                  else { setCatFilter(chip.id); setFolderFilter('all') }
                }}
                className={`rounded-full px-3 py-1 text-xs font-semibold ${on ? 'bg-brand text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
              >
                {chip.label}
              </button>
            )
          })}
          {office && materials.length > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (!window.confirm('Sort every item into categories and sub-categories (e.g. Clipsal Iconic › Switches)? You can move anything afterwards.')) return
                run(async () => { await sortIntoCategories(tenantId); setCatFilter(null); setFolderFilter('all') })
              }}
              className="btn btn-secondary btn-sm"
            >
              Sort into categories
            </button>
          )}
          <form
            className="flex items-center gap-1"
            onSubmit={(e) => {
              e.preventDefault()
              if (!newFolder.trim()) return
              run(async () => {
                const f = await createFolder(tenantId, newFolder, catFilter)
                setNewFolder('')
                if (catFilter) setFolderFilter(f.id)
                else { setCatFilter(f.id); setFolderFilter('all') }
              })
            }}
          >
            <input
              value={newFolder}
              onChange={(e) => setNewFolder(e.target.value)}
              placeholder={catFilter ? 'New sub-category, e.g. Switches' : 'New category, e.g. Clipsal Iconic'}
              maxLength={60}
              className="input w-44 py-1 text-xs"
              aria-label="New folder name"
            />
            {newFolder.trim() && (
              <button type="submit" disabled={busy} className="btn btn-secondary btn-sm">
                {catFilter ? 'Add sub-category' : 'Add category'}
              </button>
            )}
          </form>
        </div>

        {catFilter && (
          <div className="mt-2 flex flex-wrap items-center gap-2 border-l-2 border-slate-200 pl-3">
            {[{ id: 'all', label: `All in ${folders.find((f) => f.id === catFilter)?.name ?? ''}` }, ...subsOf(catFilter).map((f) => ({ id: f.id, label: `${f.name} (${countIn(f.id)})` }))].map((chip) => (
              <button key={chip.id} type="button" onClick={() => setFolderFilter(chip.id)}
                className={`rounded-full px-3 py-1 text-xs font-semibold ${folderFilter === chip.id ? 'bg-slate-800 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}>
                {chip.label}
              </button>
            ))}
          </div>
        )}

        {selFolder && (
          <div className="mt-2 flex items-center gap-2 text-xs">
            {renaming?.id === selFolder ? (
              <form
                className="flex items-center gap-1"
                onSubmit={(e) => {
                  e.preventDefault()
                  run(async () => {
                    await renameFolder(renaming.id, renaming.name)
                    setRenaming(null)
                  })
                }}
              >
                <input
                  autoFocus
                  value={renaming.name}
                  onChange={(e) => setRenaming({ id: renaming.id, name: e.target.value })}
                  maxLength={60}
                  className="input w-44 py-1 text-xs"
                  aria-label="Folder name"
                />
                <button type="submit" disabled={busy} className="btn btn-primary btn-sm">
                  Save
                </button>
                <button type="button" onClick={() => setRenaming(null)} className="btn btn-ghost btn-sm">
                  Cancel
                </button>
              </form>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setRenaming({ id: selFolder, name: folders.find((f) => f.id === selFolder)?.name ?? '' })}
                  className="font-semibold text-brand-dark"
                >
                  Rename
                </button>
                <span className="text-slate-300">·</span>
                <button
                  type="button"
                  onClick={() => {
                    const f = folders.find((x) => x.id === selFolder)
                    if (f && window.confirm(`Delete the folder “${f.name}”? Its items stay on your list, just not sorted.`))
                      run(async () => {
                        await deleteFolder(f.id)
                        if (f.parent_id) setFolderFilter('all')
                        else { setCatFilter(null); setFolderFilter('all') }
                      })
                  }}
                  className="font-semibold text-slate-400 hover:text-red-600"
                >
                  Delete
                </button>
              </>
            )}
          </div>
        )}

        {materials.length === 0 ? (
          <p className="mt-4 text-sm text-slate-500">
            Nothing yet. Your crew adds items from the field app as they use them, or add lines from your supplier bills below.
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="min-w-full text-left text-sm">
              <thead className="text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="py-2 pr-3">Simple name</th>
                  <th className="py-2 pr-3">Code</th>
                  <th className="py-2 pr-3">Description</th>
                  {folders.length > 0 && <th className="py-2 pr-3">Folder</th>}
                  <th className="py-2 pr-3 whitespace-nowrap">Buy price (ex GST)</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {shown.map((m) => {
                  const key = `m-${m.id}`
                  const value = edits[key] ?? m.simple_name ?? ''
                  const changed = value.trim() !== (m.simple_name ?? '')
                  return (
                    <tr key={m.id}>
                      <td className="py-2 pr-3">
                        <form
                          className="flex gap-2"
                          onSubmit={(e) => {
                            e.preventDefault()
                            run(async () => {
                              await setSimpleName(m.id, value)
                              setEdits((x) => {
                                const next = { ...x }
                                delete next[key]
                                return next
                              })
                            })
                          }}
                        >
                          <input
                            value={value}
                            onChange={(e) => setEdits({ ...edits, [key]: e.target.value })}
                            placeholder="Add a simple name"
                            maxLength={80}
                            className="input min-w-[200px] py-1.5"
                            aria-label={`Simple name for ${displayName(m)}`}
                          />
                          {changed && (
                            <button type="submit" disabled={busy} className="btn btn-primary btn-sm">
                              Save
                            </button>
                          )}
                        </form>
                      </td>
                      <td className="whitespace-nowrap py-2 pr-3 font-mono text-xs text-slate-600">{m.code ?? '—'}</td>
                      <td className="py-2 pr-3 text-slate-600">{m.description}</td>
                      {folders.length > 0 && (
                        <td className="py-2 pr-3">
                          <select
                            value={m.folder_id ?? ''}
                            disabled={busy}
                            onChange={(e) => run(() => setMaterialFolder(m.id, e.target.value || null))}
                            className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
                            aria-label={`Folder for ${displayName(m)}`}
                          >
                            <option value="">Not sorted</option>
                            {topFolders.map((t) => (
                              <optgroup key={t.id} label={t.name}>
                                <option value={t.id}>{t.name} (general)</option>
                                {subsOf(t.id).map((f) => (
                                  <option key={f.id} value={f.id}>{folderLabel(f)}</option>
                                ))}
                              </optgroup>
                            ))}
                          </select>
                        </td>
                      )}
                      <td className="py-2 pr-3">
                        {(() => {
                          const pk = `p-${m.id}`
                          const cur = prices.get(m.id)
                          const val = edits[pk] ?? (cur ? cur.unit_cost.toFixed(2) : '')
                          const dirty = val !== (cur ? cur.unit_cost.toFixed(2) : '')
                          return (
                            <form
                              className="flex items-center gap-1"
                              onSubmit={(e) => {
                                e.preventDefault()
                                const n = val.trim() === '' ? null : Number(val.replace(/[$,\s]/g, ''))
                                if (n !== null && (!Number.isFinite(n) || n < 0)) {
                                  setError('Enter a price like 7.73')
                                  return
                                }
                                run(async () => {
                                  await setPrice(tenantId, m.id, n, cur?.supplier ?? null)
                                  setEdits((x) => {
                                    const next = { ...x }
                                    delete next[pk]
                                    return next
                                  })
                                })
                              }}
                            >
                              <span className="text-slate-400">$</span>
                              <input
                                value={val}
                                onChange={(e) => setEdits({ ...edits, [pk]: e.target.value })}
                                inputMode="decimal"
                                placeholder="0.00"
                                className="input w-20 py-1.5 text-right tabular-nums"
                                aria-label={`Buy price for ${displayName(m)}`}
                              />
                              <span className="text-xs text-slate-400">/{m.unit}</span>
                              {dirty && (
                                <button type="submit" disabled={busy} className="btn btn-primary btn-sm">
                                  Save
                                </button>
                              )}
                              {!dirty && cur?.supplier && (
                                <span className="whitespace-nowrap text-[11px] text-slate-400" title={`Price from ${cur.supplier}, ${cur.price_date}`}>
                                  {cur.supplier}
                                </span>
                              )}
                            </form>
                          )
                        })()}
                      </td>
                      <td className="py-2 text-right">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            if (window.confirm(`Remove “${displayName(m)}” from your list? Jobs it was used on keep their record.`)) run(() => deleteMaterial(m.id))
                          }}
                          className="text-xs font-semibold text-slate-400 hover:text-red-600"
                        >
                          Remove
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {billLines.length > 0 && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900">From your recent supplier bills</h2>
          <p className="mt-0.5 text-sm text-slate-500">Items you&apos;ve bought that aren&apos;t on your list yet. Add them, then give them a simple name.</p>
          <ul className="mt-3 divide-y divide-slate-100">
            {billLines.map((line) => (
              <li key={line} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="min-w-0 truncate text-slate-700">{line}</span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => run(async () => void (await addMaterial(tenantId, userId, splitCode(line))))}
                  className="btn btn-secondary btn-sm shrink-0"
                >
                  Add
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
