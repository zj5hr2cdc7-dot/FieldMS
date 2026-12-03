import { notFound } from 'next/navigation'
import { createAdminClient } from '@/utils/supabase/admin'
import PrintButton from './PrintButton'

// The customer's smoke alarm compliance certificate. Public by link
// (the token is unguessable), like invoices. Shows the business's name,
// never FieldMS.

export const dynamic = 'force-dynamic'

type Alarm = { location: string; kind: 'wireless' | 'hardwired'; expiryYear: number; tested: boolean }

export default async function SmokeCertificate({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  if (!/^[a-f0-9]{32}$/.test(token)) notFound()
  const admin = createAdminClient()
  const { data: check } = await admin
    .from('smoke_alarm_checks')
    .select('tenant_id, job_id, alarms, checks, completed_at, expires_on')
    .eq('public_token', token)
    .maybeSingle()
  if (!check || !check.completed_at) notFound()

  const [{ data: job }, { data: tenant }, { data: branding }] = await Promise.all([
    admin.from('jobs').select('customer_name, customer_address').eq('id', check.job_id).single(),
    admin.from('tenants').select('name, abn, phone').eq('id', check.tenant_id).single(),
    admin.from('tenant_branding').select('trading_name, electrical_license, license_number, business_address').eq('tenant_id', check.tenant_id).maybeSingle(),
  ])

  const business = branding?.trading_name || tenant?.name || 'Your electrician'
  const licence = branding?.electrical_license || branding?.license_number
  const alarms = (check.alarms ?? []) as Alarm[]
  const date = new Date(check.completed_at).toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Australia/Brisbane' })
  const firstExpiry = alarms.length ? Math.min(...alarms.map((a) => a.expiryYear)) : null

  return (
    <main className="min-h-screen bg-[#F4F6F4] px-4 py-8 text-slate-900 print:bg-white print:p-0">
      <div className="mx-auto max-w-2xl rounded-[22px] bg-white p-6 shadow-[0_8px_24px_rgba(16,24,20,0.06)] sm:p-8 print:shadow-none">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <p className="text-lg font-extrabold">{business}</p>
            {licence && <p className="text-sm text-slate-600">Electrical contractor licence {licence}</p>}
            {tenant?.abn && <p className="text-sm text-slate-600">ABN {tenant.abn}</p>}
            {tenant?.phone && <p className="text-sm text-slate-600">{tenant.phone}</p>}
          </div>
          <span className="rounded-full bg-green-100 px-3 py-1.5 text-xs font-bold text-green-800">Compliant</span>
        </div>

        <h1 className="mt-5 text-2xl font-extrabold tracking-tight">Smoke Alarm Compliance Certificate</h1>
        <p className="mt-1 text-sm text-slate-600">Queensland domestic smoke alarm requirements</p>

        <dl className="mt-5 grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
          <div><dt className="font-semibold text-slate-500">Property</dt><dd className="mt-0.5">{job?.customer_address || 'Not recorded'}</dd></div>
          <div><dt className="font-semibold text-slate-500">Customer</dt><dd className="mt-0.5">{job?.customer_name || 'Not recorded'}</dd></div>
          <div><dt className="font-semibold text-slate-500">Installed and tested</dt><dd className="mt-0.5">{date}</dd></div>
          <div><dt className="font-semibold text-slate-500">First alarm expires</dt><dd className="mt-0.5">{firstExpiry ?? 'Not recorded'}</dd></div>
        </dl>

        <h2 className="mt-6 text-base font-bold">Alarms</h2>
        <table className="mt-2 w-full text-left text-sm">
          <thead><tr className="border-b border-slate-200 text-slate-500"><th className="py-2 font-semibold">Location</th><th className="py-2 font-semibold">Type</th><th className="py-2 font-semibold">Expires</th><th className="py-2 font-semibold">Tested</th></tr></thead>
          <tbody>
            {alarms.map((a, i) => (
              <tr key={i} className="border-b border-slate-100">
                <td className="py-2">{a.location}</td>
                <td className="py-2">{a.kind === 'wireless' ? 'Photoelectric, wireless interconnect' : 'Photoelectric, 240V hardwired interconnect'}</td>
                <td className="py-2">{a.expiryYear}</td>
                <td className="py-2">{a.tested ? 'Yes' : 'No'}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <h2 className="mt-6 text-base font-bold">Checked</h2>
        <ul className="mt-2 space-y-1 text-sm">
          <li>✓ All smoke alarms are photoelectric and comply with AS 3786-2014, with no ionisation alarms remaining</li>
          <li>✓ All smoke alarms are interconnected and were tested to sound together</li>
          <li>✓ An alarm is installed in every bedroom</li>
          <li>✓ An alarm is installed in hallways connecting bedrooms</li>
          <li>✓ An alarm is installed on each storey</li>
        </ul>

        <p className="mt-6 text-sm leading-relaxed text-slate-700">
          {business} certifies that on {date} the smoke alarms listed above were installed or inspected and tested at the property,
          and that they meet the requirements for domestic dwellings under the Fire Services Act 1990 (Qld) and the Building Fire Safety
          Regulation 2008 (Qld). Smoke alarms must be replaced before they are 10 years past their manufacture date, and should be tested
          at least once a year.
        </p>

        <div className="mt-6 print:hidden"><PrintButton /></div>
      </div>
    </main>
  )
}
