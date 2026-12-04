'use client'

import React, { createContext, useContext, useEffect, useRef, useState, ReactNode } from 'react'
import type { AuthSession, Tenant, UserRole } from '@/types/database'
import { createClient } from '@/utils/supabase/client'

interface AuthContextType {
  session: AuthSession | null
  loading: boolean
  currentTenant: Tenant | null
  tenants: Tenant[]
  userRole: UserRole | null
  switchTenant: (tenantId: string) => void
  refetchSession: () => Promise<void>
}

const AuthContext = createContext<AuthContextType | undefined>(undefined)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AuthSession | null>(null)
  const [tenants, setTenants] = useState<Tenant[]>([])
  const [loading, setLoading] = useState(true)
  const fetchInProgressRef = useRef(false)

  const fetchSession = async () => {
    if (fetchInProgressRef.current) return
    fetchInProgressRef.current = true

    try {
      const { loadSessionAndTenants } = await import('@/lib/auth')
      const { session: sess, tenants: userTenants } = await loadSessionAndTenants()
      setSession(sess)
      setTenants(userTenants)
    } catch (error) {
      console.error('Failed to fetch session:', error)
    } finally {
      setLoading(false)
      fetchInProgressRef.current = false
    }
  }

  useEffect(() => {
    fetchSession()

    const supabase = createClient()

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event: string) => {
      /*
       * NEVER await Supabase calls in here. This callback runs while the
       * auth library holds its sign-in lock; fetchSession() calls getSession()
       * and queries the database, which wait for that same lock. Awaiting
       * them deadlocked the whole app: after a token refresh (hourly, or on
       * returning to the tab) every save, page and tab hung on a spinner
       * until the page was reloaded. Measured live: lock held, zero requests
       * sent for 4+ minutes.
       *
       * So: only react to real sign-in changes (not the hourly refresh, which
       * changes nothing we show), and run the reload after the lock is
       * released, on the next tick.
       */
      if (event === 'INITIAL_SESSION' || event === 'TOKEN_REFRESHED') return
      setTimeout(() => {
        fetchSession().catch((error) => {
          console.error('Auth state sync failed:', error)
        })
      }, 0)
    })

    return () => {
      subscription.unsubscribe()
    }
  }, [])

  const switchTenant = (tenantId: string) => {
    const tenant = tenants.find((t) => t.id === tenantId)
    if (tenant && session) {
      setSession({
        ...session,
        tenant,
        role: session.role, // This should be fetched fresh in production
      })
    }
  }

  const value: AuthContextType = {
    session,
    loading,
    currentTenant: session?.tenant || null,
    tenants,
    userRole: session?.role || null,
    switchTenant,
    refetchSession: fetchSession,
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuthContext() {
  const context = useContext(AuthContext)
  if (!context) {
    throw new Error('useAuthContext must be used within AuthProvider')
  }
  return context
}
