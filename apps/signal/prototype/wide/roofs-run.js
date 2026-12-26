// Which gates of the red roofs are shut in this run, the way that is left, and what waits on it. Numbers only: the fight reads it too
import { RUN, die, deck, dealt } from './dice.js'
import { WAYS } from './roofs-ways.js'
const LOW = ['stair', 'bridge', 'quay', 'court', 'masks', 'bath'], HIGH = ['c6', 'c7', 'c8', 'c5']
export const shut = [] // the names of those closed in this run
const W = () => WAYS[RUN.town] ?? {}
dealt(() => { shut.length = 0; if (!RUN.n) return; const a = LOW[deck('gate', LOW.length)], b = HIGH[deck('gate above', HIGH.length)]; if (W()[a]) shut.push(a); if (die('two gates') < 0.6 && W()[b] && (!W()[a] || W()[a][1] <= W()[b][0])) shut.push(b) })
// ---- the way and where something stands on it: for the region as the fight knows it. Changes it in place, gives it back as drawn for number 0
const PLACE = [[60, 60, 268, ['blots', 'choir']], [84, 60, 266, ['thief', 'blots']], [92, 68.2, 301, ['thief', 'choir']], [119, 68.2, 298, ['stilts', 'blots', 'choir']], [120, 68.2, 268, ['stilts', 'carry']], [142, 71.5, 294, ['carry', 'thief']], [168, 77, 291, ['choir', 'stilts', 'blots']], [188, 82, 289, ['choir', 'blots']], [199, 87.3, 297, ['blots', 'choir', 'thief']], [228, 95, 300, ['stilts', 'thief']]]
const LAMP = [[96, 303.5, 0], [126, 303, 0.6], [160, 291, 2.6], [83, 262, 1], [110, 262, 0.3], [189, 281, 1.2], [203, 284, 2], [166, 297, 0.8]]
const MID = { stair: [82, 301], bridge: [141, 294], quay: [154, 297], court: [173, 281], masks: [187, 299], bath: [208, 293], c5: [225, 291], c6: [240, 290], c7: [258, 290], c8: [272, 290] } // where they lie
const some = (name, L, n) => L.map((q, i) => [die(name, i), q]).sort((a, b) => a[0] - b[0]).slice(0, n).map(([, q]) => q)
let drawn; export const reroute = (R) => { drawn ??= JSON.stringify([R.way, R.stations, R.lamps]); const [V, S, L] = JSON.parse(drawn); let way = V; for (const k of [...shut].reverse()) { const [a, b, P] = W()[k]; way = [...way.slice(0, a + 1), ...P, ...way.slice(b)] } if (RUN.n) way = way.flatMap((b, i) => { const a = way[i - 1], n = a ? Math.max(1, Math.ceil(Math.abs(b[1] - a[1]) / 7)) : 1; return Array.from({ length: n }, (_, k) => a ? a.map((v, q) => v + (b[q] - v) * (k + 1) / n) : b) }) // more than 12 m up between two corners is a lift to the fight's way
  R.way.splice(0, R.way.length, ...way); if (!RUN.n) { R.stations.splice(0, 99, ...S); R.lamps.splice(0, 99, ...L); return }
  const off = ([x, , z]) => Math.min(...way.slice(1).map((b, i) => { const a = way[i], u = b[0] - a[0], v = b[2] - a[2], l = u * u + v * v || 1, k = Math.max(0, Math.min(1, ((x - a[0]) * u + (z - a[2]) * v) / l)); return Math.hypot(x - a[0] - u * k, z - a[2] - v * k) }))
  const near = PLACE.filter((p) => off(p) < 8 && !shut.some((k) => Math.hypot(MID[k][0] - p[0], MID[k][1] - p[2]) < 11)), round = [], P = shut.flatMap((k) => { const Q = W()[k][2]; return Q.slice(1).map((b, i) => { const a = Q[i]; return [Math.hypot(b[0] - a[0], b[2] - a[2]), Math.abs(b[1] - a[1]), a.map((v, q) => (v + b[q]) / 2)] }) }).filter(([l, up, at]) => l > 9 && up < 1.2 && at[0] < 290).sort((a, b) => b[0] - a[0])
  for (const [, , at] of P) if (round.length < Math.max(1, 6 - near.length) && [...round, ...near].every((q) => Math.hypot(q[0] - at[0], q[2] - at[2]) > 16)) round.push([...at, [['blots', 'thief', 'choir'], ['stilts', 'blots']][round.length % 2]]) // on the longest level pieces of the way round
  R.stations.splice(0, 99, ...round, ...some('station', near, 6 - round.length)); R.lamps.splice(0, 99, ...some('lamp', LAMP, 3 + (die('lamps') < 0.5 ? 1 : 0))) }
// of the chests that were hidden by hand about half are there, never fewer than three
export const kept = (L) => (RUN.n ? some('chest', L, 3 + Math.floor(die('chests') * 3)) : L)
