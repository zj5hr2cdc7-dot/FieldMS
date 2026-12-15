import type { AuthSession, AuthUser, Tenant, TenantMember, Profile } from '@/types/database'
import { createClient } from '@/utils/supabase/client'
import { normaliseRole, type Role } from '@/lib/roles'

// Client-side auth functions
export async function getCurrentSessionClient(): Promise<AuthSession | null> {
  const supabase = createClient()

  const {
    data: { session },
  } = await supabase.auth.getSession()

  if (!session) return null

  const profile = await getProfile(session.user.id)
  if (!profile) return null

  const tenant = profile.default_tenant_id
    ? await getTenant(profile.default_tenant_id)
    : null

  const roleStr = tenant
    ? await getUserRoleInTenant(session.user.id, tenant.id)
    : null
  /*
   * normaliseRole, not a cast.
   *
   * Migration 024 moved the role model to owner | manager | technician, but
   * this line still asserted the OLD union (owner | admin | member). A cast
   * does not convert anything — it just tells TypeScript to stop checking —
   * so a member whose stored role is 'manager' arrived here typed as
   * something that cannot be 'manager', and every downstream role comparison
   * was reasoning about a value the type system had been told to ignore.
   *
   * normaliseRole maps the legacy values forward (admin -> manager,
   * member -> technician) and defaults unknown values to technician, which is
   * the least-privileged option and therefore the safe way to fail.
   */
  const role = roleStr ? normaliseRole(roleStr) : null

  return {
    user: session.user as unknown as AuthUser,
    profile,
    tenant,
    role,
  }
}

export async function signUpWithEmail(
  email: string,
  password: string,
  fullName: string,
  workspaceName?: string
) {
  const supabase = createClient()

  // workspace_name is read by the handle_new_user() trigger (migration 037),
  // which creates the workspace and owner membership in the SAME transaction
  // as the user. There is no second step for the browser to drop.
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: {
        full_name: fullName,
        ...(workspaceName?.trim() ? { workspace_name: workspaceName.trim() } : {}),
      },
    },
  })

  if (error) throw error
  return data
}

export async function signInWithEmail(email: string, password: string) {
  const supabase = createClient()

  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password,
  })

  if (error) throw error
  return data
}

export async function signOut() {
  const supabase = createClient()
  const { error } = await supabase.auth.signOut()
  if (error) throw error
}

export async function getProfile(userId: string): Promise<Profile | null> {
  const supabase = createClient()

  const { data, error } = await supabase
    .from('profiles')
    .select()
    .eq('id', userId)
    .single()

  if (error) {
    if (error.code === 'PGRST116') return null
    throw error
  }

  return data
}

export async function getTenant(tenantId: string): Promise<Tenant | null> {
  const supabase = createClient()

  const { data, error } = await supabase
    .from('tenants')
    .select()
    .eq('id', tenantId)
    .single()

  if (error) {
    if (error.code === 'PGRST116') return null
    throw error
  }

  return data
}

export async function updateTenant(tenantId: string, updates: Partial<Pick<Tenant, 'name' | 'google_reviews_url' | 'abn' | 'phone' | 'website' | 'review_request_enabled' | 'review_request_sms' | 'review_request_email' | 'default_labour_rate' | 'rate_calculator' | 'deposits_enabled' | 'deposit_default_percent' | 'booking_enabled' | 'jsea_required' | 'callout_fee' | 'bank_account_name' | 'bank_bsb' | 'bank_account_number' | 'payid'>>): Promise<Tenant> {
  const supabase = createClient()
  const { data, error } = await supabase
    .from('tenants')
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq('id', tenantId)
    .select()
    .single()
  if (error) throw error
  return data
}

export async function getUserTenants(userId: string): Promise<Tenant[]> {
  const supabase = createClient()

  const { data, error } = await supabase
    .from('tenant_members')
    .select('tenant_id')
    .eq('user_id', userId)

  if (error) throw error

  if (!data || data.length === 0) return []

  const tenantIds = data.map((m) => m.tenant_id)

  const { data: tenants, error: tenantsError } = await supabase
    .from('tenants')
    .select()
    .in('id', tenantIds)

  if (tenantsError) throw tenantsError

  return tenants || []
}

export async function getUserRoleInTenant(
  userId: string,
  tenantId: string
): Promise<string | null> {
  const supabase = createClient()

  const { data, error } = await supabase
    .from('tenant_members')
    .select('role')
    .eq('user_id', userId)
    .eq('tenant_id', tenantId)
    .single()

  if (error) {
    if (error.code === 'PGRST116') return null
    throw error
  }

  return data?.role || null
}

export async function createTenant(
  userId: string,
  name: string,
  slug: string
): Promise<Tenant> {
  const supabase = createClient()

  const { data, error } = await supabase.rpc('create_tenant_with_owner', {
    tenant_name: name,
    tenant_slug: slug,
    user_id: userId,
  })

  if (error) throw error

  // Fetch and return the created tenant
  return getTenant(data) as Promise<Tenant>
}

export async function getTenantMembers(
  tenantId: string
): Promise<(TenantMember & { profiles: Profile })[]> {
  const supabase = createClient()

  // Two-step query: tenant_members has no direct FK to profiles (it FK's auth.users)
  const { data: members, error } = await supabase
    .from('tenant_members')
    .select('*')
    .eq('tenant_id', tenantId)

  if (error) throw error
  if (!members?.length) return []

  const userIds = members.map((m) => m.user_id)
  const { data: profiles } = await supabase
    .from('profiles')
    .select('*')
    .in('id', userIds)

  return members.map((m) => ({
    ...m,
    profiles: (profiles?.find((p) => p.id === m.user_id) ?? null) as Profile,
  }))
}

export async function addTenantMember(
  tenantId: string,
  userId: string,
  role: 'admin' | 'member' = 'member'
) {
  const supabase = createClient()

  const { data, error } = await supabase
    .from('tenant_members')
    .insert({
      tenant_id: tenantId,
      user_id: userId,
      role,
    })
    .select()
    .single()

  if (error) throw error
  return data
}

/**
 * Change someone's role in a workspace.
 *
 * The signature used to be 'owner' | 'admin' | 'member' — the pre-024 roles.
 * Migration 024 added CHECK (role IN ('owner','manager','technician')), so
 * this function could only ever be called with values the database would
 * reject, and could not be called with the two roles that actually exist.
 * Same shape of bug as the invite flow: a function that cannot succeed.
 *
 * Takes Role from lib/roles.ts, which is the single definition, and
 * normalises so a legacy value from an old caller still lands somewhere valid.
 */
export async function updateTenantMemberRole(
  tenantId: string,
  userId: string,
  role: Role | string
) {
  const nextRole = normaliseRole(role)

  const supabase = createClient()

  const { data, error } = await supabase
    .from('tenant_members')
    .update({ role: nextRole })
    .eq('tenant_id', tenantId)
    .eq('user_id', userId)
    .select()
    .single()

  if (error) throw error
  return data
}

export async function removeTenantMember(tenantId: string, userId: string) {
  const supabase = createClient()

  const { error } = await supabase
    .from('tenant_members')
    .delete()
    .eq('tenant_id', tenantId)
    .eq('user_id', userId)

  if (error) throw error
}

export async function updateProfile(
  userId: string,
  updates: Partial<Profile>
) {
  const supabase = createClient()

  const { data, error } = await supabase
    .from('profiles')
    .update(updates)
    .eq('id', userId)
    .select()
    .single()

  if (error) throw error
  return data
}

/**
 * Email a password recovery link.
 *
 * The link lands on /reset-password, which exchanges the code for a short
 * lived session and lets the user set a new password. Supabase does not
 * reveal whether an address is registered, and neither should we, so the
 * caller should show the same confirmation either way.
 */
export async function sendPasswordReset(email: string): Promise<void> {
  const supabase = createClient()
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${window.location.origin}/reset-password`,
  })
  if (error) throw error
}

/** Set a new password for the user in the current (recovery) session. */
export async function updatePassword(password: string): Promise<void> {
  const supabase = createClient()
  const { error } = await supabase.auth.updateUser({ password })
  if (error) throw error
}

/**
 * Complete a recovery from a `token_hash` link.
 *
 * Unlike the PKCE `?code=` exchange this needs no verifier stored in the
 * browser, so the link still works if it is opened on a different device or
 * in a different browser to the one that requested it.
 */
export async function verifyRecoveryLink(tokenHash: string): Promise<void> {
  const supabase = createClient()
  const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: 'recovery' })
  if (error) throw error
}

/**
 * Complete a recovery from the six digit code in the email.
 *
 * This is the path that survives corporate mail scanners. Outlook and
 * Microsoft Defender Safe Links pre-fetch every URL in an incoming message
 * to check it, and because Supabase recovery links are single use, that
 * automated visit consumes the token before the human ever clicks. A typed
 * code cannot be consumed by a scanner.
 */
export async function verifyRecoveryCode(email: string, code: string): Promise<void> {
  const supabase = createClient()
  const { error } = await supabase.auth.verifyOtp({ email, token: code, type: 'recovery' })
  if (error) throw error
}

// describeAuthError now lives in lib/auth-errors.ts, which has no imports so
// it can be unit tested without a Supabase client. Re-exported so every
// existing `from '@/lib/auth'` import keeps working.
export { describeAuthError } from '@/lib/auth-errors'


/**
 * The signed-in session and the user's workspaces in ONE round trip after
 * getSession: the profile and every membership (with its workspace and role)
 * are fetched side by side. The old path asked for the profile, then the
 * workspace, then the role, then the memberships, then the workspaces, one
 * after another: five trips to the database before anything showed.
 * Falls back to that path if the joined query is refused.
 */
export async function loadSessionAndTenants(): Promise<{ session: AuthSession | null; tenants: Tenant[] }> {
  const supabase = createClient()
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) return { session: null, tenants: [] }
  const uid = session.user.id

  const [profileRes, memRes] = await Promise.all([
    supabase.from('profiles').select().eq('id', uid).maybeSingle(),
    supabase.from('tenant_members').select('role, tenant:tenants(*)').eq('user_id', uid),
  ])

  if (memRes.error) {
    const sess = await getCurrentSessionClient()
    return { session: sess, tenants: sess ? await getUserTenants(uid) : [] }
  }
  if (profileRes.error) throw profileRes.error
  const profile = profileRes.data as Profile | null
  if (!profile) return { session: null, tenants: [] }

  const memberships = (memRes.data ?? []) as unknown as { role: string; tenant: Tenant | null }[]
  const tenants = memberships.map((m) => m.tenant).filter((t): t is Tenant => Boolean(t))
  const mine = profile.default_tenant_id
    ? memberships.find((m) => m.tenant?.id === profile.default_tenant_id)
    : undefined
  const tenant = mine?.tenant ?? (profile.default_tenant_id ? await getTenant(profile.default_tenant_id) : null)
  const role = mine ? normaliseRole(mine.role) : tenant ? normaliseRole(await getUserRoleInTenant(uid, tenant.id)) : null

  return {
    session: { user: session.user as unknown as AuthUser, profile, tenant, role },
    tenants,
  }
}
