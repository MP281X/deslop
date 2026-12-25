// The open country in the west, from the gardens to the quarry and to the edge of the red roofs: small places of one idea each, nothing to read, nobody to fight. Each stands in a file of its own; where, says country-west-land.js
import { seed } from './kit.js'
import { ground, town, sunny, SPOTS, STOPS } from './country-west-land.js'
import { early } from './country-west-kit.js'
import { pond } from './country-west-pond.js'
import { horns } from './country-west-horns.js'
import { wheel } from './country-west-wheel.js'
import { sheep } from './country-west-sheep.js'
import { pins } from './country-west-pins.js'
import { plate } from './country-west-plate.js'
import { warden } from './country-west-warden.js'
import { lamps } from './country-west-lamps.js'
import { leaves } from './country-west-leaves.js'
const PLACES = { pond, horns, wheel, lamps, sheep, pins, plate, warden, leaves }
export default {
  name: 'west', at: [-300, 60], reach: 400, town, ground, sunny,
  build(K) { const D = {}; let i = 0; for (const k in PLACES) { seed(701 + 13 * i++); D[k] = PLACES[k].build(K) } D.spots = SPOTS; D.stops = STOPS; return D },
  live(A, D) { for (const k in D.spots ?? {}) [SPOTS[k][0]].flat().forEach((p, i) => Object.assign(p, [D.spots[k][0]].flat()[i])); STOPS.splice(0, 99, ...(D.stops ?? [])); const { things } = A, W = (things.west = {}); for (const k in PLACES) try { W[k] = PLACES[k].live(A, D[k]) } catch (e) { console.error('west ' + k, e) } const old = things.step; things.step = (t) => { old?.(t); const m = globalThis.play?.move.me; if (m) early(); if (m) for (const k in W) W[k].step(t, m) } },
}
