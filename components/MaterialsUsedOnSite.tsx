'use client'

/**
 * On the Money page: what the crew recorded as used on this job (from the
 * field app), so the office can put it on the job sheet and price it.
 * Each line is added once; the price is filled in on the job sheet.
 */

import { useEffect, useState } from 'react'
import { listPrices, listUsed, type MaterialPrice, type MaterialUsed } from '@/lib/materials'

export interface UsedLine {
  key: string
  description: string
  quantity: number
  /** Your buy price ex GST from the material list, or 0 if none is set. */
  unitCost: number
}

export default function MaterialsUsedOnSite({
  tenantId,
  jobId,
  alreadyAdded,
  onAdd,
}: {
  tenantId: string
  jobId: string
  /** Descriptions already on the job sheet, so a line is not added twice. */
  alreadyAdded: string[]
  onAdd: (lines: UsedLine[]) => void
}) {
  const [rows, setRows] = useState<MaterialUsed[]>([])
  const [prices, setPrices] = useState<Map<string, MaterialPrice>>(new Map())

  useEffect(() => {
    let alive = true
    listUsed(jobId)
      .then((r) => {
        if (alive) setRows(r)
      })
      .catch(() => {
        if (alive) setRows([])
      })
    listPrices(tenantId)
      .then((p) => {
        if (alive) setPrices(p)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [jobId, tenantId])

  if (!rows.length) return null

  // Same item recorded by two people: one line with the combined count.
  const merged = new Map<string, UsedLine>()
  for (const r of rows) {
    const description = r.code ? `${r.label} (${r.code})` : r.label
    const key = r.material_id ?? description
    const prev = merged.get(key)
    const unitCost = r.material_id ? (prices.get(r.material_id)?.unit_cost ?? 0) : 0
    merged.set(key, { key, description, quantity: (prev?.quantity ?? 0) + r.quantity, unitCost })
  }
  const lines = [...merged.values()]
  const added = new Set(alreadyAdded.map((d) => d.toLowerCase()))
  const fresh = lines.filter((l) => !added.has(l.description.toLowerCase()))

  return (
    <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">Recorded on site by your crew</h3>
          <p className="text-xs text-slate-500">Add them to the job sheet. Items with a buy price on your material list come across priced; fill in the rest.</p>
        </div>
        {fresh.length > 0 && (
          <button type="button" onClick={() => onAdd(fresh)} className="btn btn-primary btn-sm">
            Add {fresh.length === lines.length ? 'all' : `${fresh.length} new`} to job sheet
          </button>
        )}
      </div>
      <ul className="mt-3 divide-y divide-blue-100 text-sm">
        {lines.map((l) => (
          <li key={l.key} className="flex items-center justify-between gap-3 py-1.5">
            <span className="min-w-0 truncate text-slate-700">{l.description}</span>
            <span className="shrink-0 tabular-nums text-slate-600">
              × {l.quantity}
              {added.has(l.description.toLowerCase()) && <span className="ml-2 text-xs text-green-700">on sheet</span>}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
