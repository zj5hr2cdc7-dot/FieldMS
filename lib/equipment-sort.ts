/**
 * Sorts a price list into categories and sub-categories the way a sparky
 * thinks about it:
 *
 *   Wiring devices by range      Clipsal Iconic > Switches / Mechs / Cover plates / Powerpoints
 *   Everything else by kind      Lighting > Downlights, Fans & ventilation > Brilliant, Tools > Klein Tools
 *
 * Pure: returns [category, sub-category] for one item. Nothing is saved here.
 */

const has = (s: string, re: RegExp) => re.test(s)

/** The wiring-device range, e.g. "Clipsal Iconic", or null if not a wiring device. */
function deviceRange(d: string, brand: string): string | null {
  const device = has(d, /switch|powerpoint|power point|\bgpo\b|socket|cover plate|\bplate\b|\bmech\b|mechanism|dimmer|fan controller|plug base|blank|usb/)
  if (!device || has(d, /isolator|circuit breaker|rcbo|\bmcb\b|\brcd\b|ceiling .*fan|sweep fan|downlight/)) return null
  if (brand === 'clipsal') {
    if (has(d, /iconic/)) return 'Clipsal Iconic'
    if (has(d, /saturn/)) return 'Clipsal Saturn'
    if (has(d, /c2000|\bc20\d\d/)) return 'Clipsal C2000'
    if (has(d, /pro series/)) return 'Clipsal Pro Series'
    if (has(d, /classic|2000 series/)) return 'Clipsal Classic'
    return 'Clipsal'
  }
  if (brand === 'hpm') return has(d, /linea/) ? 'HPM Linea' : has(d, /excel/) ? 'HPM Excel' : 'HPM'
  if (brand === 'legrand') return has(d, /arteor/) ? 'Legrand Arteor' : has(d, /excel life/) ? 'Legrand Excel Life' : 'Legrand'
  return brand ? brand.charAt(0).toUpperCase() + brand.slice(1) : 'Switches & power'
}

function deviceType(d: string): string {
  if (has(d, /cover plate|\bplate\b|grid plate/) && !has(d, /powerpoint|power point|\bgpo\b/)) return 'Cover plates'
  if (has(d, /cover plate/) && has(d, /powerpoint|power point/)) return 'Powerpoint plates'
  if (has(d, /usb/) && has(d, /powerpoint|power point|\bgpo\b/)) return 'USB powerpoints'
  if (has(d, /powerpoint|power point|\bgpo\b|socket/)) return 'Powerpoints'
  if (has(d, /plug base|plug top|quick connect/)) return 'Plugs'
  if (has(d, /\bmech\b|mechanism/)) return 'Mechs'
  if (has(d, /dimmer/)) return 'Dimmers'
  if (has(d, /fan controller|fan speed/)) return 'Fan controllers'
  if (has(d, /rocker switch|switch mech|\bswitch\b/) && !has(d, /\bmech\b/)) return 'Switches'
  if (has(d, /\bmech\b|mechanism|usb/)) return 'Mechs'
  if (has(d, /blank/)) return 'Blanks'
  return 'Other'
}

function titleBrand(brand: string): string {
  if (!brand || !/^[a-z]/.test(brand)) return 'Other'
  if (brand === 'klein tools') return 'Klein Tools'
  if (['nhp', 'hpm', 'abb', 'led'].includes(brand)) return brand.toUpperCase()
  return brand.charAt(0).toUpperCase() + brand.slice(1)
}

export function sortItem(description: string | null, code?: string | null): [string, string] {
  const raw = (description ?? '').trim()
  const d = raw.toLowerCase()
  const words = d.split(/\s+/)
  const brand = words[0] === 'klein' ? 'klein tools' : words[0] ?? ''
  void code

  const range = deviceRange(d, brand)
  if (range) return [range, deviceType(d)]

  if (has(d, /smoke alarm|smoke detector/)) return ['Smoke alarms', titleBrand(brand)]
  if (has(d, /\btool\b|pliers|driver|bit set|crimp|punch down|bender|stripper|cutter|tester|multimeter|screwdriver/)) return ['Tools', titleBrand(brand)]
  if (has(d, /downlight/)) return ['Lighting', 'Downlights']
  if (has(d, /batten|oyster|panel light|led strip|floodlight|flood light|wall light|pendant|lamp\b|globe/)) return ['Lighting', has(d, /batten/) ? 'Battens' : has(d, /flood/) ? 'Floodlights' : 'Other lights']
  if (has(d, /ceiling .*fan|sweep fan/)) return ['Fans & ventilation', 'Ceiling fans']
  if (has(d, /exhaust|louvre|ventilat|duct/)) return ['Fans & ventilation', 'Exhaust & ducting']
  if (has(d, /isolator/)) return ['Switchgear', 'Isolators']
  if (has(d, /rcbo|\bmcb\b|circuit breaker|\brcd\b|safety switch/)) return ['Switchgear', 'Breakers & RCDs']
  if (has(d, /enclosure|switchboard|meter box|din rail/)) return ['Switchgear', 'Enclosures']
  if (has(d, /pair coil|line set/)) return ['Air con install', 'Pair coil']
  if (has(d, /aircon|air con|refrigerant|flare/)) return ['Air con install', titleBrand(brand)]
  if (has(d, /rj45|cat ?6|cat ?5|data|network|krone|keystone|patch/)) return ['Data & comms', titleBrand(brand)]
  if (has(d, /\btps\b|cable|conduit|\bwire\b|flex/)) return ['Cable & conduit', has(d, /conduit/) ? 'Conduit' : 'Cable']
  return ['Other', titleBrand(brand)]
}
