// The way through the folded city in this run, for the fight. Where the city hangs lower one falls down before that street and goes through under it; else as drawn. Changes it in place
import { dealt } from './dice.js'
import { FALL } from './folded-land.js'
import { FOLDED as R } from './fight/places.js'
const { start, way, stations } = structuredClone({ start: R.start, way: R.way, stations: R.stations })
dealt(() => { const { x, y, z } = FALL, on = FALL.on; R.start = on ? { ...start, x, z: z + 112, to: [x + 3, z + 31] } : start; R.way.splice(0, 99, ...(on ? [[x + 3, y, z + 30], [x + 4, y, z - 14], [x + 8, y, z - 25]] : []), ...way); R.stations.splice(0, 99, ...(on ? [[x + 3, y, z + 6, ['blots', 'choir', 'thief']]] : []), ...stations) })
