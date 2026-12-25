// The regions, in the order they are built. Each file says what stands there; README.md says how
import street from './street.js'
import north from './north.js'
import station from './station.js'
import quarry from './quarry.js'
import stacked from './stacked.js'
import folded from './folded.js'
import roofs from './roofs.js'
import gardens from './gardens.js'
import west from './country-west.js'
import country from './country.js'
export const REGIONS = [street, north, station, quarry, stacked, folded, roofs, gardens, west, country]
// a painted sheet has a number too: the page and its painters count alike. Never the name of its function, the bundler may change that
export const SHEETS = new Map(); for (const g of REGIONS) for (const k in g.kinds ?? {}) { const f = g.kinds[k].sheet; if (typeof f !== 'string' && !SHEETS.has(f)) SHEETS.set(f, 'sheet' + SHEETS.size) }
// every kind of paint has a number. One draw holds all of a square: the fine sheets together, the great picture sheets (`big: 1`, 2048) together, floors with puddles and mirror (`floor: 1`) for themselves
const KINDS = ['wall', 'plain', 'glow', 'metal', 'tile', 'cloth', 'post', 'mural', 'bark', 'dark', 'pave'], BIG = new Set(['art', 'paper', 'fart', 'flit', 'fmap']), FLOOR = new Set(['pave', 'fan']); for (const g of REGIONS) for (const k in g.kinds ?? {}) { if (g.kinds[k].big) BIG.add(k); if (g.kinds[k].floor) FLOOR.add(k) }
export const NAMES = [...new Set([...KINDS, ...REGIONS.flatMap((g) => Object.keys(g.kinds ?? {}))])], numberOf = (k) => { const i = NAMES.indexOf(k); return i < 0 ? 1 : i }, groupOf = (k) => (FLOOR.has(k) ? 'pave' : BIG.has(k) ? 'big' : 'one')
