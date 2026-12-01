'use client'

/**
 * Getting started card on the dashboard.
 *
 * Tracks what a business has actually done, not which wizard screens they
 * clicked through: a skipped step stays on the list until the thing itself
 * exists. Each item links straight to where it is done. Once everything is
 * ticked it shows a "FieldMS Ready" badge that can be dismissed.
 *
 * Office staff only. Every check is a cheap count through RLS; any that
 * fails is treated as not done rather than hiding the card.
 */

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useAuthContext } from '@/context/AuthContext'
import { isOffice } from '@/lib/roles'
import { createClient } from '@/utils/supabase/client'
import { getOnboarding } from '@/lib/onboarding'
import { hasElectrical } from '@/lib/trades'

interface Item {
  key: string
  label: string
  hint: string
  href: string
  done: boolean
}

async function loadChecklist(tenantId: string): Promise<Item[]> {
  const supabase = createClient()
  const count = async (q: PromiseLike<{ count: number | null; error: unknown }>) => {
    try {
      const { count: n, error } = await q
      return error ? 0 : (n ?? 0)
    } catch {
      return 0
    }
  }

  const [onboarding, brandingRes, tenantRes, customers, quotesSent, members, jobs] = await Promise.all([
    getOnboarding(tenantId).catch(() => null),
    supabase.from('tenant_branding').select('logo_path, electrical_license').eq('tenant_id', tenantId).maybeSingle(),
    supabase.from('tenants').select('abn, phone').eq('id', tenantId).maybeSingle(),
    count(supabase.from('customers').select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId).eq('is_sample', false)),
    count(
      supabase
        .from('estimates')
        .select('id', { count: 'exact', head: true })
        .eq('business_id', tenantId)
        .eq('is_sample', false)
        .neq('status', 'draft'),
    ),
    count(supabase.from('tenant_members').select('user_id', { count: 'exact', head: true }).eq('tenant_id', tenantId)),
    count(supabase.from('jobs').select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId).eq('is_sample', false)),
  ])

  const branding = brandingRes.data as { logo_path: string | null; electrical_license: string | null } | null
  const tenant = tenantRes.data as { abn: string | null; phone: string | null } | null
  const trades = onboarding?.trades ?? []
  const electrical = !trades.length || hasElectrical(trades)

  return [
    {
      key: 'details',
      label: 'Business details',
      hint: 'ABN and phone, for your quotes and invoices',
      href: '/dashboard/onboarding',
      done: Boolean(tenant?.abn && tenant?.phone),
    },
    { key: 'logo', label: 'Your logo', hint: 'On every quote, invoice and certificate', href: '/dashboard/branding', done: Boolean(branding?.logo_path) },
    ...(electrical
      ? [{ key: 'licence', label: 'Licence number', hint: 'Printed on your certificates', href: '/dashboard/branding', done: Boolean(branding?.electrical_license) }]
      : []),
    { key: 'customers', label: 'Your customers', hint: 'Import from ServiceM8, Tradify, Xero or a spreadsheet', href: '/dashboard/customers/import', done: customers > 0 },
    { key: 'job', label: 'First real job', hint: 'Book one in, even a small one', href: '/dashboard/jobs?new=1', done: jobs > 0 },
    { key: 'quote', label: 'First quote sent', hint: 'Customers can approve it online', href: '/estimates/new', done: quotesSent > 0 },
    { key: 'crew', label: 'Invite your crew', hint: 'No per-user charge', href: '/dashboard/team', done: members > 1 },
  ]
}

export default function GettingStarted() {
  const { currentTenant, userRole } = useAuthContext()
  const [items, setItems] = useState<Item[] | null>(null)
  const [dismissed, setDismissed] = useState(false)
  const office = isOffice(userRole)

  useEffect(() => {
    if (!currentTenant || !office) return
    let active = true
    Promise.resolve().then(() => {
      if (active) setDismissed(window.localStorage.getItem(`fieldms-gs-dismissed-${currentTenant.id}`) === '1')
    })
    loadChecklist(currentTenant.id)
      .then((list) => {
        if (active) setItems(list)
      })
      .catch(() => {
        if (active) setItems(null)
      })
    return () => {
      active = false
    }
  }, [currentTenant, office])

  if (!currentTenant || !office || !items || dismissed) return null

  const dismiss = () => {
    window.localStorage.setItem(`fieldms-gs-dismissed-${currentTenant.id}`, '1')
    setDismissed(true)
  }

  const doneCount = items.filter((i) => i.done).length

  if (doneCount === items.length) {
    return (
      <div className="card mb-6 flex flex-col items-start justify-between gap-3 border-green-200 bg-green-50/60 p-5 sm:flex-row sm:items-center">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-brand text-lg text-white">✓</span>
          <div>
            <p className="text-sm font-bold text-slate-900">FieldMS Ready</p>
            <p className="text-sm text-slate-500">Your workspace is set up and working.</p>
          </div>
        </div>
        <button type="button" onClick={dismiss} className="btn btn-ghost btn-sm">
          Dismiss
        </button>
      </div>
    )
  }

  const next = items.find((i) => !i.done)

  return (
    <div className="card mb-6 p-5" data-tour="getting-started">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-sm font-bold text-slate-900">Get FieldMS working for you</p>
          <p className="mt-0.5 text-sm text-slate-500">
            {doneCount} of {items.length} done
            {next ? `. Next: ${next.label.toLowerCase()}.` : '.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => window.dispatchEvent(new Event('fieldms-start-tour'))}
            className="btn btn-secondary btn-sm"
          >
            Take the tour
          </button>
          <button type="button" onClick={dismiss} className="btn btn-ghost btn-sm">
            Hide
          </button>
        </div>
      </div>
      <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-slate-100">
        <div className="h-1.5 rounded-full bg-brand transition-all" style={{ width: `${Math.round((doneCount / items.length) * 100)}%` }} />
      </div>
      <ul className="mt-4 grid gap-2 sm:grid-cols-2">
        {items.map((i) => (
          <li key={i.key}>
            <Link
              href={i.href}
              className={`flex items-start gap-3 rounded-lg border px-3 py-2.5 text-sm transition-colors ${
                i.done ? 'border-green-100 bg-green-50/50 text-slate-500' : 'border-slate-200 hover:border-brand hover:bg-slate-50'
              }`}
            >
              <span
                className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                  i.done ? 'bg-green-600 text-white' : 'border border-slate-300 text-transparent'
                }`}
                aria-hidden="true"
              >
                ✓
              </span>
              <span>
                <span className={`block font-semibold ${i.done ? 'text-slate-500 line-through decoration-slate-300' : 'text-slate-900'}`}>
                  {i.label}
                </span>
                {!i.done && <span className="block text-xs text-slate-500">{i.hint}</span>}
              </span>
              <span className="sr-only">{i.done ? '(done)' : '(not done yet)'}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  )
}
