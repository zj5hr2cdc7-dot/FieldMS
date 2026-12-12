// Quick quote presets: the small jobs a sparky quotes every week, ready to
// price in a few taps. Labour comes from the business's hourly rate;
// materials are matched to the business's own material list (with their
// buy price plus markup). Anything that can't be matched shows "Add price"
// rather than a made-up number. Hours are starting points: tap to change.

import type { TenantMaterial } from '@/lib/materials'

export interface PresetMaterial {
  label: string
  /** Per unit of the preset (per alarm, per light...). */
  qty: number
  /** Words or codes to find it in the material list, best first. */
  find: string[]
}

export interface QuotePreset {
  key: string
  name: string
  /** What one "unit" is, for the counter: "alarm", "light". Empty = whole job. */
  unit: string
  defaultCount: number
  /** Labour hours per unit (or for the whole job when unit is ''). */
  hours: number
  /** Fixed labour on top, once per quote (setup, testing). */
  baseHours?: number
  materials: PresetMaterial[]
  /** Line on the quote, before the count is added. */
  describe: string
  /** Flat install price per unit, ex GST, instead of hours at the hourly rate. */
  installEach?: number
}

export const QUOTE_PRESETS: QuotePreset[] = [
  {
    key: 'smoke', name: 'Smoke alarms', unit: 'alarm', defaultCount: 4, hours: 0.5, baseHours: 0.5,
    describe: 'Supply and install interconnected photoelectric smoke alarms, test all, compliance certificate',
    materials: [{ label: 'Photoelectric smoke alarm, interconnected', qty: 1, find: ['R10RF', 'smoke alarm wireless', 'smoke alarm'] }],
  },
  {
    key: 'gpo', name: 'Power points', unit: 'point', defaultCount: 2, hours: 1,
    describe: 'Supply and install double power points off existing circuit, test',
    materials: [{ label: 'Double power point', qty: 1, find: ['3025-VW', 'double gpo', 'double internal powerpoint', 'powerpoint'] }],
  },
  {
    key: 'usb', name: 'USB power points', unit: 'point', defaultCount: 2, hours: 0.5,
    describe: 'Replace power points with USB-A/C double power points, test',
    materials: [{ label: 'Double power point with USB', qty: 1, find: ['3025USBAC', 'usb'] }],
  },
  {
    key: 'downlights', name: 'Downlights', unit: 'light', defaultCount: 6, hours: 0.4, baseHours: 0.5, installEach: 35,
    describe: 'Install LED downlight',
    materials: [{ label: 'LED downlight 90mm', qty: 1, find: ['PW8WOPALCCT', 'downlight'] }],
  },
  {
    key: 'fan', name: 'Ceiling fans', unit: 'fan', defaultCount: 1, hours: 1.5,
    describe: 'Install ceiling sweep fans with wall controller, test',
    materials: [
      { label: 'Ceiling fan', qty: 1, find: ['ceiling fan', 'sweep fan', 'fan'] },
      { label: 'Fan controller', qty: 1, find: ['fan controller', '40RSM'] },
    ],
  },
  {
    key: 'switches', name: 'Light switches', unit: 'switch', defaultCount: 3, hours: 0.3,
    describe: 'Replace light switches, test',
    materials: [{ label: 'Light switch', qty: 1, find: ['3041VA', '1 gang switch', 'switch'] }],
  },
  {
    key: 'exhaust', name: 'Exhaust fan', unit: 'fan', defaultCount: 1, hours: 1.5,
    describe: 'Install exhaust fan ducted to outside, test',
    materials: [{ label: 'External louvre', qty: 1, find: ['EPFL100', 'louvre'] }],
  },
  {
    key: 'isolator', name: 'Aircon isolator', unit: '', defaultCount: 1, hours: 1,
    describe: 'Supply and install outdoor isolator for air conditioner, test',
    materials: [{ label: 'Isolator 2 pole IP66', qty: 1, find: ['NL140L', 'isolator'] }],
  },
  {
    key: 'rcd', name: 'Safety switch test', unit: '', defaultCount: 1, hours: 1,
    describe: 'Test all safety switches (RCDs), record trip times, report',
    materials: [],
  },
  {
    key: 'fault', name: 'Fault finding', unit: 'hour', defaultCount: 1, hours: 1,
    describe: 'Call out and fault finding',
    materials: [],
  },
  {
    key: 'board', name: 'Switchboard upgrade', unit: '', defaultCount: 1, hours: 7,
    describe: 'Replace switchboard: new enclosure, main switch, RCBOs, test, label, certificate',
    materials: [{ label: 'Switchboard, main switch and RCBOs', qty: 1, find: ['switchboard', 'enclosure'] }],
  },
  {
    key: 'ev', name: 'EV charger', unit: '', defaultCount: 1, hours: 5,
    describe: 'Install EV charger on dedicated circuit with protection, test, commission',
    materials: [{ label: 'EV charger', qty: 1, find: ['ev charger', 'wallbox'] }],
  },
]

/** Best match in the material list for a preset material, or null. */
export function findMaterial(list: TenantMaterial[], find: string[]): TenantMaterial | null {
  for (const term of find) {
    const t = term.toLowerCase()
    const hit = list.find((m) =>
      (m.code ?? '').toLowerCase().startsWith(t) ||
      (m.simple_name ?? '').toLowerCase().includes(t) ||
      m.description.toLowerCase().includes(t))
    if (hit) return hit
  }
  return null
}
