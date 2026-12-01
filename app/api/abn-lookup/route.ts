import { NextResponse } from 'next/server'
import { requireUser } from '@/lib/authz'
import { isValidAbn } from '@/lib/business'

export const runtime = 'nodejs'

/**
 * GET /api/abn-lookup?abn=… : the business's own details from the
 * Australian Business Register, so setup can fill in the legal name and GST
 * status instead of making a tradie type them.
 *
 * Uses the ABR's free JSON web service, which needs a GUID (ABR_GUID) from
 * https://abr.business.gov.au/Tools/WebServices. Without one this returns
 * { available: false } and the form simply stays manual.
 *
 * Signed-in users only, so the endpoint cannot be used as a free proxy.
 */

interface AbrResponse {
  Abn?: string
  AbnStatus?: string
  EntityName?: string
  EntityTypeName?: string
  BusinessName?: string[]
  Gst?: string | null
  AddressState?: string
  AddressPostcode?: string
  Message?: string
}

export async function GET(request: Request) {
  const auth = await requireUser()
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status })

  const guid = process.env.ABR_GUID
  if (!guid) return NextResponse.json({ available: false })

  const abn = new URL(request.url).searchParams.get('abn')?.replace(/\D/g, '') ?? ''
  if (!isValidAbn(abn)) return NextResponse.json({ available: true, found: false, error: 'Not a valid ABN' }, { status: 400 })

  try {
    const res = await fetch(
      `https://abr.business.gov.au/json/AbnDetails.aspx?abn=${abn}&callback=cb&guid=${encodeURIComponent(guid)}`,
      { signal: AbortSignal.timeout(6000), cache: 'no-store' },
    )
    const raw = await res.text()
    // The service answers JSONP: cb({...})
    const json = raw.slice(raw.indexOf('(') + 1, raw.lastIndexOf(')'))
    const d = JSON.parse(json) as AbrResponse
    if (!d.Abn || d.Message) return NextResponse.json({ available: true, found: false })

    // Trading names are what customers know a business by; the entity name
    // is often "SMITH, JOHN" for a sole trader, so prefer a business name.
    const tradingName = d.BusinessName?.find((n) => n.trim()) ?? null
    const entityName = d.EntityName?.trim() || null
    const prettyEntity =
      entityName && /^[A-Z' -]+, [A-Z' -]+$/.test(entityName)
        ? entityName
            .split(', ')
            .reverse()
            .join(' ')
            .toLowerCase()
            .replace(/\b\w/g, (c) => c.toUpperCase())
        : entityName

    return NextResponse.json({
      available: true,
      found: true,
      active: d.AbnStatus === 'Active',
      name: tradingName ?? prettyEntity,
      entityName,
      entityType: d.EntityTypeName ?? null,
      gstRegistered: Boolean(d.Gst),
      state: d.AddressState || null,
      postcode: d.AddressPostcode || null,
    })
  } catch {
    // The register being slow or down must never block setup.
    return NextResponse.json({ available: true, found: false, error: 'ABN lookup unavailable' })
  }
}
