// Behind the street, over the wall: the yard where the stacks lie that did not hold. Grass has grown over them, somebody hangs out washing between them and grows beans; in the arch of the one that broke open stands a chest
import { Stack, cube, side, arch, wedge, win, washing, weight, wist, bob, BONE, MAL, DEEP, PALE, ASH, RED } from './stacked-kit.js'
import { big, room, wins, tree } from './stacked-square.js'
import { UPPER } from './stacked-land.js'
export const yard = (K) => { const Y = UPPER - 0.12, at = (x, z, ry = 0, y = Y) => Stack.put(K, x, y, z, ry)
  // it fell to the east: foot, middle, top and the roof last, over the edge of the hill
  room(at(210.3, -343.6, 0.2), 0, -1.3, 0, 5, 4.6, 5, { t: BONE, c: MAL, rz: -0.16, rx: 0.06, f: big('snail'), b: big('fish'), r: wins(1, { on: 0 }), l: wins(1, { on: 0 }) })
  room(at(215.2, -346.0, 0.5, UPPER - 0.9), 0, -1.1, 0, 4.6, 4.2, 4.4, { t: MAL, c: BONE, rz: -0.62, f: big('bird'), b: big('jug'), l: wins(1, { on: 0 }) })
  wedge(at(219.4, -349.2, 0.7, 34.6), 0, 0, 0, 4.8, 3.0, 4.6, { t: RED, c: PALE, rz: -0.7 })
  // the one that broke open: an arch on its feet, a chest under it, its upper brick slid off behind
  { const g = at(209.4, -361.8, 0.12); arch(g, 0, -0.1, 0, 5.4, 4.0, 3.6, { t: ASH, c: DEEP, a: 2.6 }); cube(g, 0, -0.1, -2.2, 5.4, 4.0, 0.8, { t: ASH, c: DEEP }); room(g.at(0.5, 3.9, -0.4, 0.35), 0, 0, 0, 3.6, 3.0, 3.4, { t: BONE, c: DEEP, rz: 0.09, f: wins(1, { on: 1, h: 1.5 }), r: big('hand'), l: big('house') }); wist(g, [-2.4, 3.9, 1.95], [2.4, 3.9, 1.95], 8, 1.0); g.light(0, 2.2, 0.4, '#ffb560'); const [x, y, z] = g.p(0, 0.12, -0.7); K.chests.push([x, y, z, 0.12]); bob(g, -1.0, 3.2, 1.1, 0.5, 0.8, { light: 1 }) }
  // what still lives here: beans in rows, washing from brick to brick, a tree, the weight nobody could lift again
  for (let i = 0; i < 3; i++) at(208.6 + i * 1.7, -353.4, 0.1).box('hedge', 0, 0.16, 0, 0.7, 0.42, 4.6, { tint: [1.4, 1.5, 1.3], bevel: 0.08, air: 1 }).tuft(0, 0.36, 0, 0.3, 2.1, 150, 1.1)
  washing(at(0, 0, 0, 0), [209.6, Y + 3.0, -346.2], [208.0, Y + 3.4, -359.6], [['sheet', 1.9, 1.1], ['shirt', 0.9, 1.1], ['dots', 1.3, 0.85], ['trous', 0.75, 1.1], ['wave', 1.4, 0.95], ['check', 1.1, 0.9]], 0.4)
  tree(at(213.6, -357.2), 0, 0, 0, 1.3); weight(at(212.6, -350.0, 0.4), 0, -0.15, 0, 0.9, { rz: 0.5 }) }
void side; void win
