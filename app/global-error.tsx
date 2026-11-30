'use client'

import { useEffect } from 'react'

/**
 * Last-resort screen when the whole app fails to render. Instead of a blank
 * white page, the user gets a way back, and the owner gets an alert email.
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    try {
      void fetch('/api/client-error', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: error.message, digest: error.digest, path: window.location.pathname }),
        keepalive: true,
      })
    } catch {
      // Nothing more to do here.
    }
  }, [error])

  return (
    <html lang="en-AU">
      <body
        style={{
          margin: 0,
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontFamily: 'system-ui, -apple-system, sans-serif',
          background: '#F8FAFC',
          color: '#0F1E3D',
        }}
      >
        <div style={{ maxWidth: 420, padding: 24, textAlign: 'center' }}>
          <h1 style={{ fontSize: 22, margin: '0 0 8px' }}>Something went wrong</h1>
          <p style={{ margin: '0 0 20px', color: '#475569', lineHeight: 1.5 }}>
            FieldMS hit an error loading this page. We&apos;ve been told about it. Your data is safe.
          </p>
          <div style={{ display: 'flex', gap: 12, justifyContent: 'center' }}>
            <button
              onClick={() => reset()}
              style={{ padding: '10px 18px', borderRadius: 8, border: 0, background: '#0F1E3D', color: '#fff', fontWeight: 600, cursor: 'pointer' }}
            >
              Try again
            </button>
            <a
              href="/dashboard"
              style={{ padding: '10px 18px', borderRadius: 8, border: '1px solid #CBD5E1', color: '#0F1E3D', fontWeight: 600, textDecoration: 'none' }}
            >
              Go to dashboard
            </a>
          </div>
        </div>
      </body>
    </html>
  )
}
