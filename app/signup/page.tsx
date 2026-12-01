'use client'

/* ============================================================
   Create account — "Daylight" styling via the shared AuthShell.
   ============================================================ */

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import AuthShell, { AuthHeading, Eyebrow, Icon, check } from '@/components/AuthShell'
import { signUpWithEmail, describeAuthError } from '@/lib/auth'
import GoogleSignIn from '@/components/GoogleSignIn'

// "Accounting sync — connect Xero or MYOB" was here. Neither integration is
// built; the credentials are not even set. It was removed from the homepage in
// the claims audit and survived on this page, which is worse, because this is
// the screen someone reads immediately before signing up. See CLAIMS_AUDIT.md.
const HIGHLIGHTS: [string, string][] = [
  ['Fast estimate builder', 'Add services, prices and quantities in seconds.'],
  ['Compliance against the job', 'Test sheets and certificates filed with the work, not in a folder.'],
]

const TRUST = ['30-day free trial, no card needed', 'No lock-in contract', 'Built in Australia']

export default function SignupPage() {
  const router = useRouter()
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault()
    if (loading) return
    setError('')
    setLoading(true)

    try {
      // The workspace is created by the database alongside the user
      // (migration 037), so success here means the whole account exists.
      // It starts out named after the person (plenty of sparkies trade under
      // their own name); setup asks for the business name straight after,
      // prefilled with this, so nobody types it twice.
      const { user, session } = await signUpWithEmail(email, password, fullName, fullName.trim())

      if (!user) {
        throw new Error('Failed to create user')
      }

      // Signed straight in (email confirmation off): go to the app. Otherwise
      // they confirm first. Either way, leave the button disabled so a second
      // click cannot fire a second signup and get "already registered".
      router.replace(session ? '/dashboard' : `/verify-email?email=${encodeURIComponent(email.trim())}`)
      return
    } catch (err: unknown) {
      setError(describeAuthError(err, 'Signup failed'))
    }
    setLoading(false)
  }

  const aside = (
    <>
      <Eyebrow>Get started</Eyebrow>
      <AuthHeading lead="Create your FieldMS" accent="workspace" />
      <p className="mt-6 max-w-md text-lg leading-8 text-slate-600">
        Quoting, scheduling, invoicing and compliance in one platform. Free for 30 days, no card needed. Then one flat monthly price for your whole crew, no lock-in contract.
      </p>
      <ul className="mt-10 space-y-4">
        {HIGHLIGHTS.map(([title, body]) => (
          <li key={title} className="card p-5">
            <p className="text-sm font-bold text-slate-900">{title}</p>
            <p className="mt-1 text-sm leading-6 text-slate-500">{body}</p>
          </li>
        ))}
      </ul>
      <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-slate-500">
        {TRUST.map((t) => (
          <span key={t} className="inline-flex items-center gap-1.5">
            <Icon d={check} className="h-4 w-4 text-brand-dark" /> {t}
          </span>
        ))}
      </div>
    </>
  )

  return (
    <AuthShell nav={{ prompt: 'Already with us?', label: 'Log in', href: '/login', variant: 'outline' }} aside={aside}>
      <div className="card mx-auto w-full max-w-md p-8 shadow-xl sm:p-10">
        <h2 className="text-2xl font-black tracking-tight text-slate-900">Create your account</h2>
        <p className="mt-2 text-sm text-slate-500">Set up your workspace and get started.</p>

        {error && (
          <div className="mt-6 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            {error}
          </div>
        )}

        <GoogleSignIn label="Sign up with Google" />

        <form onSubmit={handleSignup} className="mt-8 space-y-5">
          <div>
            <label htmlFor="fullName" className="label">Full name</label>
            <input
              id="fullName"
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              autoComplete="name"
              placeholder="John Doe"
              required
              className="input"
            />
          </div>
          <div>
            <label htmlFor="email" className="label">Email</label>
            <input
              id="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              inputMode="email"
              placeholder="you@example.com"
              required
              className="input"
            />
          </div>
          <div>
            <label htmlFor="password" className="label">Password</label>
            <input
              id="password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
              placeholder="••••••••"
              required
              minLength={8}
              className="input"
            />
          </div>
          <button type="submit" disabled={loading} className="btn btn-primary btn-lg w-full">
            {loading ? 'Creating account…' : 'Create account'}
          </button>
        </form>

        <p className="mt-6 text-center text-sm text-slate-500">
          Already have an account?{' '}
          <Link href="/login" className="font-semibold text-brand-dark transition-colors hover:text-brand">
            Sign in
          </Link>
        </p>
      </div>
    </AuthShell>
  )
}
