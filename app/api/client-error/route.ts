import { NextResponse } from 'next/server'
import { reportError } from '@/lib/alerts'

/**
 * POST /api/client-error: the browser reports a crash that blanked a page
 * (app/global-error.tsx). Public by necessity, so it only ever forwards a
 * short message and a path, and lib/alerts.ts caps how many emails go out.
 */
export async function POST(request: Request) {
  let body: { message?: unknown; path?: unknown; digest?: unknown } = {}
  try {
    body = await request.json()
  } catch {
    return new NextResponse(null, { status: 204 })
  }
  const message = typeof body.message === 'string' ? body.message.slice(0, 300) : 'Unknown error'
  const path = typeof body.path === 'string' ? body.path.split('?')[0].slice(0, 200) : 'unknown page'
  const digest = typeof body.digest === 'string' ? body.digest.slice(0, 40) : undefined

  const err = Object.assign(new Error(message), { name: 'BrowserError', digest })
  await reportError(err, { where: `Page crashed: ${path}` })
  return new NextResponse(null, { status: 204 })
}
