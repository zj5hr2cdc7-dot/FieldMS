'use client'

/** Today screen, office only: "3 material names to approve". Hidden at zero. */

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useAuthContext } from '@/context/AuthContext'
import { isOffice } from '@/lib/roles'
import { countPendingRequests } from '@/lib/materials'

export default function NameSuggestionsBanner() {
  const { currentTenant, userRole } = useAuthContext()
  const [count, setCount] = useState(0)
  const office = isOffice(userRole)

  useEffect(() => {
    if (!currentTenant || !office) return
    let alive = true
    countPendingRequests(currentTenant.id).then((n) => {
      if (alive) setCount(n)
    })
    return () => {
      alive = false
    }
  }, [currentTenant, office])

  if (!office || count === 0) return null
  return (
    <Link
      href="/dashboard/materials"
      className="flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 hover:bg-amber-100"
    >
      <span>
        Your crew suggested {count} simple material name{count === 1 ? '' : 's'}. Approve them so everyone can use them.
      </span>
      <span className="shrink-0 font-semibold">Review →</span>
    </Link>
  )
}
