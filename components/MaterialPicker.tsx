'use client'

/**
 * Find a material and add it. Used when quoting and on the job sheet.
 *
 * Deliberately plain. This used to show five columns, including Source and
 * Confidence, which are pricing-engine internals: a sparky picking a GPO on
 * a phone does not need to know whether the number came from a trade account
 * or a market median, and a row of grey "LOW" badges on every line just made
 * the real information harder to find. Name, price, Add.
 *
 * The provenance is still carried on the item that gets added
 * (PickedMaterial.sourceLabel), so nothing downstream lost information. It is
 * shown on hover rather than given a column.
 *
 * The old copy said "live pricing" and "always current". Neither is true:
 * there is no live wholesaler feed, prices come from whatever was last
 * imported. CLAUDE.md bans the claim.
 */

import { useCallback, useEffect, useState } from 'react'
import { searchProducts, resolvePrices } from '@/lib/pricing/client'
import type { MasterProduct, ResolvedPrice } from '@/types/pricing'

export interface PickedMaterial {
  masterProductId: string
  name: string
  unitPrice: number
  sourceLabel: string
  /**
   * How many. Decimals are allowed because cable is bought by the metre, and
   * job_billing_items.quantity is NUMERIC(12,3).
   */
  quantity: number
}

export default function MaterialPicker({
  tenantId,
  onAdd,
  title = 'Add materials',
}: {
  tenantId: string
  onAdd: (material: PickedMaterial) => void
  title?: string
  /** Accepted so existing callers keep compiling; no longer rendered. */
  subtitle?: string
}) {
  const [search, setSearch] = useState('')
  // Quantity per row, keyed by product id. Held as the raw string so the box
  // can be empty while being retyped instead of snapping back to 1.
  const [qty, setQty] = useState<Record<string, string>>({})
  const [products, setProducts] = useState<MasterProduct[]>([])
  const [resolved, setResolved] = useState<Map<string, ResolvedPrice>>(new Map())
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (query: string) => {
    setLoading(true)
    setError(null)
    try {
      const rows = await searchProducts(query, 25)
      setProducts(rows)
      if (rows.length) {
        const { prices } = await resolvePrices(tenantId, rows.map((r) => r.id))
        setResolved(new Map(prices.map((p) => [p.masterProductId, p])))
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load materials.')
    } finally {
      setLoading(false)
    }
  }, [tenantId])

  useEffect(() => {
    const t = window.setTimeout(() => load(search), 350)
    return () => window.clearTimeout(t)
  }, [search, load])

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="text-base font-semibold text-slate-900">{title}</h2>
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search GPO, RCBO, cable"
          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-brand sm:w-64"
        />
      </div>

      {error && <p className="mt-3 text-sm text-red-600">{error}</p>}

      <div className="mt-3">
        {loading ? (
          <p className="py-8 text-center text-sm text-slate-400">Loading…</p>
        ) : products.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-400">
            {search.trim()
              ? 'Nothing matches that.'
              : 'No materials yet. Import a supplier price list under Materials.'}
          </p>
        ) : (
          // A list, not a table. Two values per row survive a phone screen
          // without the horizontal scroll a five column table needed.
          <ul className="divide-y divide-slate-100">
            {products.map((p) => {
              const r = resolved.get(p.id)
              const price = r?.price ?? null
              const raw = qty[p.id] ?? '1'
              const n = Number(raw)
              const valid = raw.trim() !== '' && Number.isFinite(n) && n > 0
              const add = () => {
                if (price === null || !valid) return
                onAdd({
                  masterProductId: p.id,
                  name: p.name,
                  unitPrice: price,
                  sourceLabel: r?.sourceLabel ?? 'Unknown source',
                  quantity: n,
                })
                // Back to 1 so the next one does not silently inherit a 12.
                setQty((q) => ({ ...q, [p.id]: '1' }))
              }
              return (
                <li key={p.id} className="flex items-center gap-2 py-2">
                  <span
                    className="min-w-0 flex-1 truncate text-sm text-slate-900"
                    title={r?.sourceLabel ? `Price from ${r.sourceLabel}` : undefined}
                  >
                    {p.name}
                  </span>
                  <span className="shrink-0 text-sm font-semibold tabular-nums text-slate-900">
                    {price === null ? '—' : `$${price.toFixed(2)}`}
                  </span>
                  <input
                    type="number"
                    inputMode="decimal"
                    min={0}
                    // Decimals allowed: cable is bought by the metre.
                    step="any"
                    value={raw}
                    onChange={(e) => setQty((q) => ({ ...q, [p.id]: e.target.value }))}
                    onFocus={(e) => e.currentTarget.select()}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        add()
                      }
                    }}
                    aria-label={`Quantity of ${p.name}`}
                    aria-invalid={!valid}
                    className={`w-16 shrink-0 rounded-lg border bg-white px-2 py-2.5 text-center text-sm tabular-nums outline-none focus:border-brand ${
                      valid ? 'border-slate-300' : 'border-red-400'
                    }`}
                  />
                  <button
                    type="button"
                    disabled={price === null || !valid}
                    onClick={add}
                    // 44px tall: this gets tapped one handed on site.
                    className="shrink-0 rounded-lg bg-brand px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-dark disabled:opacity-40"
                  >
                    Add
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>

      <p className="mt-2 text-xs text-slate-400">Prices ex GST, from your imported price lists.</p>
    </div>
  )
}
