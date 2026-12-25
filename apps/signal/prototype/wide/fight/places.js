import { dealt } from '../dice.js'
import { reroute } from '../roofs-run.js'
import { STACKED as T } from '../stacked-places.js'
import { GARDENS as G } from '../gardens-places.js'
import { QUARRY as Q } from '../quarry-places.js'
import { STATION as H } from '../station-places.js'
import { STAGE as SHEET, LAKE as N_, STEPS } from '../north-places.js'
// What a run needs to know of a region: where one falls to, the way up on foot corner by corner [x, floor y, z], and where something may wait, with what suits the room there. Numbers only
export const ROOFS = { name: 'roofs', boss: 'understudy',
  start: { x: -20, z: 268, yaw: 1.5, to: [60, 262] },
  way: [[60, 57.4, 218], [60, 60, 232], [60, 60, 258], [60, 60, 284], [64, 60, 300], [80, 62, 300], [92, 68.2, 300], [105, 68.2, 298], [118, 68.2, 298], [126, 68.2, 294], [134, 68.2, 294], [142, 71.5, 294], [149, 72.2, 294], [154.3, 72.2, 302], [154.3, 75.2, 295], [154.3, 77, 289], [160, 77, 285], [166, 77, 281], [172, 79.3, 281], [178, 82.3, 281], [180, 82, 286], [183, 82, 290], [188, 82, 296], [192, 87.3, 299], [199, 87.3, 296], [205, 88.8, 293], [211, 91.8, 293], [217, 93, 293], [224, 95.3, 290], [232, 98, 290], [248, 104, 290], [266, 110.3, 290], [280, 117.3, 290], [292, 123.3, 290], [304, 128, 290], [322, 128, 290]],
  stations: [[60, 60, 268, ['blots']], [92, 68.2, 301, ['thief', 'choir']], [119, 68.2, 298, ['stilts', 'blots', 'choir']], [142, 71.5, 294, ['carry', 'thief']], [168, 77, 291, ['choir', 'stilts', 'blots']], [199, 87.3, 297, ['blots', 'choir', 'thief']]],
  wood: [[309, 277, 335, 303], [127, 288, 147, 300]], // where steps sound of boards
  little: { kind: 'prompter', at: [[104, 68.2, 265], [200, 82, 235], [113, 66.1, 364], [35, 44, 205]] },
  chests: [[107, 304, 1.6]], lamps: [[96, 303.5, 0], [126, 303, 0.6], [160, 291, 2.6]],
}
dealt(() => reroute(ROOFS)) // two gates may be shut, other things wait
// the folded city: a corner with a fourth entry is reached through a door: [x, z] lies just behind it, straight on from the corner before
export const FOLDED = { name: 'folded', boss: 'doorman', little: { kind: 'latch', at: [[148, 40, 43], [142, 38.3, 64], [187, 35.1, 67], [58, 32.6, -113]] },
  start: { x: 112, z: 150, yaw: Math.PI, to: [112, 66] },
  way: [[112, 38, 73], [112.3, 38, 52], [112, 60, 21, [112.4, 46]], [112, 60, 8], [112, 55, -5], [112.6, 53, -11], [113, 50, -18], [113.4, 48, -24], [114, 46, -31], [117, 46, -36], [119.1, 46, -40], [181.4, 66, -32, [119.6, -46]], [181.4, 66, -55], [90, 98.6, -22, [181.4, -61]], [109, 98.6, -22], [80, 46, -49, [115, -22]], [90, 46, -55], [101.6, 46, -61.4], [124, 46, -76]],
  stations: [[112, 38, 60, ['blots', 'choir']], [112, 60, 14, ['stilts', 'choir', 'blots']], [116, 46, -37, ['thief', 'blots', 'carry']], [181.4, 66, -44, ['stilts', 'choir']], [101, 98.6, -22, ['blots', 'choir', 'thief']], [88, 46, -54, ['carry', 'blots']]],
  wood: [], chests: [], lamps: [],
}
// the drowned gardens. Most of it is waded through: what waits in the water stands tall or sings
const KINDS = [['blots', 'thief'], ['blots', 'choir'], ['stilts', 'choir'], ['stilts', 'carry'], ['choir', 'stilts'], ['stilts', 'choir']]
export const GARDENS = { ...G, name: 'gardens', boss: 'stray', little: { kind: 'heron', at: [[-207, 47.6, 268], [-318, 46, 247], [-246, 50.2, 289]] }, start: { x: -218, z: 328, yaw: -2.53, to: [-264, 262] }, stations: G.stations.map((s, i) => [...s, KINDS[i]]), chests: [], lamps: [] }
const UP = [['blots', 'thief'], ['choir', 'stilts'], ['carry', 'blots'], ['stilts', 'choir'], ['thief', 'blots'], ['choir', 'blots']]
export const CITY = { ...T, name: 'stacked', boss: 'plumb', little: { kind: 'ballast', at: [[195, 45.1, -425], [225, 45.1, -401], [147, 34.2, -323]] }, stations: T.stations.map((s, i) => [...s, UP[i]]), wood: [], chests: [], lamps: [] }
// the white quarry: over the bridge, down the sledge, through the pool, up the crane
const CUT = [['blots', 'thief'], ['stilts', 'choir'], ['blots', 'choir'], ['choir', 'stilts'], ['blots', 'carry'], ['thief', 'choir']]
export const QUARRY = { ...Q, name: 'quarry', boss: 'mason', little: { kind: 'cairn', at: [[-430, 52, -394], [-442, 52, -349], [-394, 62.9, -271], [-406, 52, -439]] }, way: [...Q.way, [Q.lure.x - 1, Q.lure.y, Q.lure.z - 9]], stations: Q.stations.map((s, i) => [...s, CUT[i]]), chests: [], lamps: [] }
// the great station: over the road, through the front hall, down the platforms
const HALL = [['blots', 'choir'], ['thief', 'stilts'], ['carry', 'blots'], ['choir', 'thief'], ['stilts', 'blots'], ['thief', 'choir']]
export const STATION = { ...H, name: 'station', boss: 'conductor', little: { kind: 'signal', at: [[510, 95.9, -69], [519, 95.9, -84], [465, 95.9, -90]] }, stations: H.stations.map((s, i) => [...s, HALL[i]]), wood: [], chests: [], lamps: [] }
export const REGIONS = [ROOFS, FOLDED, GARDENS, CITY, QUARRY, STATION]
// where a run ends. The way: from the red door over the plates of bone to the white sheet
export const NORTH = { name: 'north', start: { x: 150, z: -640, yaw: -1.6, to: [94, -656] }, way: [[94, N_.y, -661], ...STEPS.map(([x, z, , , up]) => [x, N_.y + up, z]), [-20, SHEET.y, -624], [-20, SHEET.y, SHEET.z]], stage: SHEET, stations: [], wood: [], chests: [], lamps: [] }
