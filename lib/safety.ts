/**
 * SWMS and JSEA (migration 057).
 *
 *   JSEA  quick pre-start for any job: site hazards, isolation, PPE, sign on
 *   SWMS  for high-risk construction work: high-risk work types, job steps
 *         with hazards, risk before, controls and risk after, PPE,
 *         emergency info, sign on
 *
 * Job steps come from a ready-made electrical library so nobody types
 * hazards out from scratch; every line can still be edited for the site.
 * The wording is a starting point the business must check for its own work.
 */
import { createClient } from '@/utils/supabase/client'

export type Risk = 'L' | 'M' | 'H' | 'E'
export const RISKS: { key: Risk; label: string; cls: string }[] = [
  { key: 'L', label: 'Low', cls: 'bg-green-100 text-green-800 border-green-300' },
  { key: 'M', label: 'Medium', cls: 'bg-yellow-100 text-yellow-800 border-yellow-300' },
  { key: 'H', label: 'High', cls: 'bg-orange-100 text-orange-800 border-orange-300' },
  { key: 'E', label: 'Extreme', cls: 'bg-red-100 text-red-800 border-red-300' },
]
export const riskOf = (r: Risk | undefined) => RISKS.find((x) => x.key === r) ?? RISKS[0]

export interface Hazard { hazard: string; before: Risk; controls: string; after: Risk; who?: string }
export interface Step { name: string; hazards: Hazard[] }
export interface SafetyData {
  site?: string
  task?: string
  principal?: string
  highRisk?: string[]
  steps?: Step[]
  ppe?: string[]
  checks?: Record<string, 'yes' | 'no' | 'na'>
  isolation?: { isolated?: boolean; locked?: boolean; tested?: boolean; tagged?: boolean }
  emergency?: { firstAider?: string; hospital?: string; assembly?: string; extinguisher?: string }
  notes?: string
}
export interface SafetyDoc {
  id: string
  tenant_id: string
  job_id: string | null
  kind: 'swms' | 'jsea'
  status: 'draft' | 'signed'
  title: string
  data: SafetyData
  doc_number: string | null
  public_token: string
  created_by: string | null
  completed_at: string | null
  created_at: string
  updated_at: string
}
export interface SignOn { id: string; doc_id: string; user_id: string | null; name: string; role: 'worker' | 'supervisor'; signature: string; signed_at: string }

/** Schedule 1 / Reg 291 high-risk construction work, worded plainly. */
export const HIGH_RISK_WORK = [
  'Work on or near energised electrical installations or services',
  'Risk of a person falling more than 2 metres',
  'Work likely to involve disturbing asbestos',
  'Work in or near a confined space',
  'Work in or near a trench or shaft deeper than 1.5 metres, or tunnelling',
  'Work on or near pressurised gas mains or piping',
  'Work on or near chemical, fuel or refrigerant lines',
  'Work in an area with movement of powered mobile plant',
  'Work on or next to a road or railway used by traffic',
  'Work on a telecommunications tower',
  'Demolition of load-bearing structure',
  'Structural alterations or repairs needing temporary support',
  'Work in an area with artificial extremes of temperature',
  'Work in or near water where there is a risk of drowning',
  'Work involving tilt-up or precast concrete',
  'Work involving explosives',
  'Work involving diving',
]

export const PPE = [
  'Safety boots', 'Long sleeves & pants', 'Safety glasses', 'Insulated gloves', 'Hearing protection',
  'Hard hat', 'Hi-vis', 'P2 dust mask', 'Arc flash rated clothing', 'Face shield', 'Fall arrest harness', 'Sun protection',
]

/** JSEA site checks: answered Yes / No / N/A on site before work starts. */
export const SITE_CHECKS: { key: string; q: string; group: 'site' | 'electrical' | 'environment' }[] = [
  { key: 'briefed', q: 'Has the customer or site contact shown you the work area and any known hazards?', group: 'site' },
  { key: 'access', q: 'Is access safe (clear paths, stable ground, pets secured)?', group: 'site' },
  { key: 'public', q: 'Are the public or occupants kept clear of the work area?', group: 'site' },
  { key: 'weather', q: 'Is the weather OK for this work (no rain on outdoor electrical, heat managed)?', group: 'site' },
  { key: 'asbestos', q: 'Has the building been checked for asbestos (pre-1990 boards, backing panels)?', group: 'site' },
  { key: 'heights', q: 'Is the right ladder or platform on site and in good condition?', group: 'site' },
  { key: 'roof', q: 'If in the roof space: is it ventilated, and are walkways and lighting sorted?', group: 'site' },
  { key: 'overhead', q: 'Are overhead powerlines identified and approach distances kept?', group: 'electrical' },
  { key: 'underground', q: 'Have underground services been located (Before You Dig) where digging?', group: 'electrical' },
  { key: 'tester', q: 'Has the voltage tester been proven on a known live source before and after use?', group: 'electrical' },
  { key: 'rcd', q: 'Are power tools and leads tagged and run through an RCD?', group: 'electrical' },
  { key: 'firstaid', q: 'Is a first aid kit and fire extinguisher on site?', group: 'electrical' },
  { key: 'waste', q: 'Is there a plan for waste and offcuts (bins, no debris left)?', group: 'environment' },
  { key: 'spills', q: 'Are chemicals and refrigerants stored and handled to avoid spills?', group: 'environment' },
  { key: 'dust', q: 'Is dust and noise controlled for the occupants and neighbours?', group: 'environment' },
]

const h = (hazard: string, before: Risk, controls: string, after: Risk = 'L'): Hazard => ({ hazard, before, controls, after })

/** Ready-made electrical job steps. */
export const STEP_LIBRARY: { key: string; name: string; hazards: Hazard[] }[] = [
  { key: 'arrive', name: 'Arrive and set up on site', hazards: [
    h('Slips, trips and uneven ground', 'M', 'Walk the work area first. Keep leads and tools tidy. Good lighting.'),
    h('Manual handling of tools and materials', 'M', 'Use trolleys. Two-person lift over 20kg. Bend the knees.'),
    h('Occupants, children or pets in the work area', 'M', 'Agree the work area with the customer. Barricade or sign it. Pets secured.'),
  ] },
  { key: 'isolate', name: 'Isolate, lock out and tag', hazards: [
    h('Electric shock from circuits still live', 'E', 'Identify all supply points. Isolate, fit personal lock and danger tag at the point of isolation. Keep the key on you.', 'L'),
    h('Someone re-energises while work is under way', 'H', 'Personal lock and danger tag on every isolation point. Tell the occupants the power is off.', 'L'),
    h('Back-feed from solar, battery or generator', 'H', 'Follow the shutdown procedure on the inverter and battery. Isolate DC and AC. Test both.', 'L'),
  ] },
  { key: 'test-dead', name: 'Test for dead before touching', hazards: [
    h('Faulty tester shows dead on a live conductor', 'E', 'Prove the tester on a known live source, test, then prove it again. Test every conductor to earth and to each other.', 'L'),
    h('Shared neutrals or circuits from another board', 'H', 'Test all conductors at the work point. Check for borrowed neutrals before cutting.', 'L'),
  ] },
  { key: 'ladder', name: 'Work from a ladder or platform', hazards: [
    h('Fall from height', 'H', 'Platform ladder where possible. Ladder on firm level ground, rated 120kg+, three points of contact, no top two rungs.', 'L'),
    h('Dropped tools onto people below', 'M', 'Keep the area under clear. Tool belt or lanyard.', 'L'),
  ] },
  { key: 'roof', name: 'Work in the roof space', hazards: [
    h('Heat stress', 'H', 'Work early in the day. Limit time in the roof, take breaks, drink water. Ventilate where possible.', 'M'),
    h('Falling through the ceiling', 'H', 'Walk on joists or crawl boards only. Good lighting.', 'L'),
    h('Contact with live cables in the roof', 'H', 'Isolate circuits in the area where practicable. Treat all cables as live. Insulated gloves.', 'L'),
    h('Insulation fibres, dust or asbestos', 'M', 'P2 mask, long sleeves, gloves. Stop work if suspected asbestos is found.', 'L'),
    h('Sharp nails, roof fixings and vermin', 'M', 'Long sleeves, gloves, hard hat or bump cap.', 'L'),
  ] },
  { key: 'cut', name: 'Cut, drill or chase walls and ceilings', hazards: [
    h('Hitting hidden cables, gas or water pipes', 'H', 'Check plans. Use a cable and pipe detector. Isolate circuits in the area.', 'L'),
    h('Silica or asbestos dust', 'H', 'Confirm no asbestos. Use extraction or wet cutting. P2 mask.', 'L'),
    h('Noise and flying debris', 'M', 'Hearing protection and safety glasses.', 'L'),
  ] },
  { key: 'board', name: 'Switchboard work or upgrade', hazards: [
    h('Arc flash and shock from the supply side', 'E', 'Arrange a supply authority disconnection or work only on de-energised parts. Arc rated clothing and face shield when proving dead near live parts. Shrouding fitted.', 'M'),
    h('Asbestos in the old backing panel', 'H', 'Assume pre-1990 panels contain asbestos. Do not cut or drill. Licensed removal if needed.', 'L'),
    h('Wrong reconnection of circuits', 'M', 'Label every circuit before removal. Photos before work. Full test before re-energising.', 'L'),
  ] },
  { key: 'cable', name: 'Run cable and conduit', hazards: [
    h('Manual handling of cable drums', 'M', 'Use a drum stand. Two-person lift for heavy drums.', 'L'),
    h('Pulling cable near live circuits', 'H', 'Isolate nearby circuits. Do not use metal draw wires near live parts.', 'L'),
  ] },
  { key: 'trench', name: 'Dig trenches for underground cable', hazards: [
    h('Striking underground services', 'H', 'Before You Dig plans. Locate and pothole by hand near services.', 'L'),
    h('Trench collapse', 'H', 'Keep trenches under 1.5m or bench / shore them. Spoil set back from the edge.', 'L'),
    h('Members of the public falling in', 'M', 'Barricade and cover open trenches.', 'L'),
  ] },
  { key: 'fittings', name: 'Install fittings (lights, fans, power points)', hazards: [
    h('Contact with live parts', 'H', 'Isolate, lock out and test dead before terminating.', 'L'),
    h('Heavy fittings falling (fans, light fittings)', 'M', 'Fix to a secure support. Two people for heavy fans.', 'L'),
  ] },
  { key: 'smoke', name: 'Install or test smoke alarms', hazards: [
    h('Fall from ladder', 'M', 'Platform ladder, three points of contact.', 'L'),
    h('Contact with live 240V supply', 'H', 'Isolate the smoke alarm circuit and test dead before changing hardwired alarms.', 'L'),
  ] },
  { key: 'aircon', name: 'Air con installation', hazards: [
    h('Lifting heavy outdoor units', 'H', 'Two-person lift or mechanical aid. Clear path to the mounting point.', 'L'),
    h('Refrigerant leaks and burns', 'M', 'ARC licensed technician. Gloves and glasses. Leak test before charging.', 'L'),
    h('Work at height on walls or roofs', 'H', 'Edge protection or harness on roofs. Platform ladder on walls.', 'L'),
  ] },
  { key: 'solar', name: 'Solar PV installation', hazards: [
    h('Fall from the roof or through skylights', 'E', 'Edge protection or harness and anchor on roofs. Cover or barricade skylights. Never work alone on the roof.', 'L'),
    h('DC voltage from panels in daylight (cannot be switched off)', 'H', 'Treat DC as live at all times. Cover panels or work at low light where possible. Open DC isolators before disconnecting. Insulated tools.', 'L'),
    h('Manual handling of panels on the roof', 'M', 'Two people per panel. Use a panel lifter. Do not carry panels in high wind.', 'L'),
    h('Heat stress and sunburn on the roof', 'M', 'Start early, sun protection, shade breaks, plenty of water.', 'L'),
  ] },
  { key: 'battery', name: 'Battery system installation', hazards: [
    h('Arc flash and shock from the battery DC bus', 'H', 'Follow the maker\'s install steps. Battery breaker off before termination. Insulated tools and gloves. Remove jewellery.', 'L'),
    h('Heavy battery modules', 'H', 'Two-person lift or mechanical aid. Wall fixings rated for the weight.', 'L'),
    h('Fire from damaged cells', 'M', 'Inspect modules for damage before install. Keep clearances to AS/NZS 5139. Extinguisher on site.', 'L'),
  ] },
  { key: 'ev', name: 'EV charger installation', hazards: [
    h('Overloading the supply or main switchboard', 'M', 'Check maximum demand before install. Load management where needed.', 'L'),
    h('Contact with live parts at the board', 'H', 'Isolate, lock out, tag and test dead before connecting.', 'L'),
    h('Vehicles moving in the driveway or car park', 'M', 'Agree with the customer that no cars move. Cones or barrier around the work area.', 'L'),
  ] },
  { key: 'data', name: 'Data and comms cabling', hazards: [
    h('Running cable near live 240V cables', 'H', 'Keep segregation from power cables. Isolate circuits nearby when working in walls and ceilings.', 'L'),
    h('Eye injury from fibre offcuts and lasers', 'M', 'Safety glasses. Fibre offcuts into a marked container. Never look into a fibre end.', 'L'),
  ] },
  { key: 'commercial', name: 'Commercial fit-out (ceilings and risers)', hazards: [
    h('Work at height from scaffolds and EWPs', 'H', 'Scaffold tagged and inspected. EWP ticket, harness in boom lifts, spotter when moving.', 'L'),
    h('Other trades working around you', 'M', 'Site induction, sign in, follow the builder\'s traffic and exclusion zones.', 'L'),
    h('Live services in shared risers and boards', 'H', 'Builder\'s permit to work. Isolate, lock and tag every source. Test dead.', 'L'),
  ] },
  { key: 'overhead', name: 'Work near overhead powerlines', hazards: [
    h('Contact with overhead lines (ladders, poles, EWPs)', 'E', 'Keep the approach distances. Spotter when using ladders or plant near lines. Ask the network for a shutdown or tiger tails if needed.', 'L'),
  ] },
  { key: 'asbestos', name: 'If you find asbestos', hazards: [
    h('Breathing asbestos fibres', 'E', 'Stop work. Do not cut, drill or break it. Keep people away. Tell the owner. Licensed removalist before work resumes.', 'L'),
  ] },
  { key: 'test', name: 'Test and commission', hazards: [
    h('Shock during live testing', 'H', 'Only tests that must be live are done live, with insulated test leads and gloves. Second person present where needed.', 'L'),
    h('Re-energising with faults present', 'H', 'Insulation resistance, continuity and polarity tests before power on. RCD test after.', 'L'),
  ] },
  { key: 'leave', name: 'Clean up and leave site safe', hazards: [
    h('Leaving exposed live parts or open holes', 'H', 'Covers and blanks fitted. Final walk-through with the customer.', 'L'),
    h('Waste and offcuts left on site', 'L', 'Remove all waste. Recycle copper and packaging.', 'L'),
  ] },
]

// ── Data ─────────────────────────────────────────────────────────

export async function listSafetyDocs(tenantId: string, jobId?: string | null): Promise<SafetyDoc[]> {
  let q = createClient().from('safety_docs').select('*').eq('tenant_id', tenantId).order('created_at', { ascending: false }).limit(100)
  if (jobId) q = q.eq('job_id', jobId)
  const { data, error } = await q
  if (error) throw error
  return (data ?? []) as SafetyDoc[]
}

export async function getSafetyDoc(id: string): Promise<{ doc: SafetyDoc; signons: SignOn[] } | null> {
  const supabase = createClient()
  const [{ data: doc }, { data: signons }] = await Promise.all([
    supabase.from('safety_docs').select('*').eq('id', id).maybeSingle(),
    supabase.from('safety_signons').select('*').eq('doc_id', id).order('signed_at'),
  ])
  if (!doc) return null
  return { doc: doc as SafetyDoc, signons: (signons ?? []) as SignOn[] }
}

export async function startSafetyDoc(input: { tenantId: string; userId: string; jobId: string | null; kind: 'swms' | 'jsea'; title: string; data: SafetyData }): Promise<SafetyDoc> {
  const { data, error } = await createClient().from('safety_docs').insert({
    tenant_id: input.tenantId, job_id: input.jobId, kind: input.kind, title: input.title, data: input.data, created_by: input.userId,
  }).select('*').single()
  if (error) throw error
  return data as SafetyDoc
}

export async function saveSafetyData(id: string, data: SafetyData, title?: string): Promise<void> {
  const patch: Record<string, unknown> = { data, updated_at: new Date().toISOString() }
  if (title !== undefined) patch.title = title
  const { error } = await createClient().from('safety_docs').update(patch).eq('id', id)
  if (error) throw error
}

export async function signOn(doc: SafetyDoc, input: { userId: string | null; name: string; role: 'worker' | 'supervisor'; signature: string }): Promise<void> {
  const { error } = await createClient().from('safety_signons').insert({
    doc_id: doc.id, tenant_id: doc.tenant_id, user_id: input.userId, name: input.name.trim().slice(0, 80), role: input.role, signature: input.signature,
  })
  if (error) throw error
}

/** Locks the content and gives it a document number. */
export async function finishSafetyDoc(doc: SafetyDoc): Promise<void> {
  const supabase = createClient()
  const prefix = doc.kind === 'swms' ? 'SWMS' : 'JSEA'
  const { data: seq } = await supabase.rpc('next_document_number', { p_tenant_id: doc.tenant_id, p_prefix: prefix })
  const { error } = await supabase.from('safety_docs').update({
    status: 'signed',
    completed_at: new Date().toISOString(),
    doc_number: doc.doc_number ?? `${prefix}-${String(Number(seq) || 1).padStart(4, '0')}`,
    updated_at: new Date().toISOString(),
  }).eq('id', doc.id)
  if (error) throw error
}

/** What still needs doing before it can be signed off. */
export function whatsMissing(doc: SafetyDoc, signons: SignOn[]): string[] {
  const d = doc.data
  const miss: string[] = []
  if (doc.kind === 'swms') {
    if (!d.highRisk?.length) miss.push('Tick the high-risk work this covers')
    if (!d.steps?.length) miss.push('Add the job steps')
  } else {
    const unanswered = SITE_CHECKS.filter((c) => !d.checks?.[c.key]).length
    if (unanswered) miss.push(`Answer ${unanswered} site check${unanswered === 1 ? '' : 's'}`)
  }
  if (!d.ppe?.length) miss.push('Tick the PPE')
  if (!signons.length) miss.push('At least one person signs on')
  return miss
}

// ── Templates (migration 059) ───────────────────────────────────

export interface SafetyTemplate { id: string; tenant_id: string; kind: 'swms' | 'jsea'; name: string; data: SafetyData; created_at: string }

export async function listSafetyTemplates(tenantId: string): Promise<SafetyTemplate[]> {
  const { data, error } = await createClient().from('safety_templates').select('*').eq('tenant_id', tenantId).order('name')
  if (error) return []
  return (data ?? []) as SafetyTemplate[]
}

/** Saves the reusable parts of a document: not the site, notes or checks. */
export async function saveAsTemplate(doc: SafetyDoc, name: string, userId: string): Promise<void> {
  const d = doc.data
  const keep: SafetyData = { task: d.task, highRisk: d.highRisk, steps: d.steps, ppe: d.ppe }
  const { error } = await createClient().from('safety_templates').insert({ tenant_id: doc.tenant_id, kind: doc.kind, name: name.trim().slice(0, 80), data: keep, created_by: userId })
  if (error) throw error
}

export async function removeSafetyTemplate(id: string): Promise<void> {
  const { error } = await createClient().from('safety_templates').delete().eq('id', id)
  if (error) throw error
}
