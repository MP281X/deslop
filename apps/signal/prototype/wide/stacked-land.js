// Where everything of the stacked city lies, and the ground cut for it. North is -z. Everything else asks here
import { ss, lerp, hyp } from './land.js'
export const SQ = { x: 194, y: 35, z: -318, x0: 180.5, x1: 207.5, z0: -333, z1: -303 }, UPPER = 41.6
// the street above: three floors of it, the last is the court at the giant's foot
export const T1 = { x0: 188.4, x1: 197.0, z0: -366, z1: -338, y: UPPER }, T2 = { x0: 191.4, x1: 200.6, z0: -389, z1: -368.4, y: 43.4 }, T3 = { x0: 189, x1: 236, z0: -439, z1: -391.4, y: 45.2 }
// the two giants with the beam between them; its front edge is where she sits. Behind them the slab she fights on, and the low beam she comes down to
export const WEST = { x: 168, z: -448, y: 14 }, EAST = { x: 233, z: -448, y: T3.y - 0.3 }, BEAM = { x: 200.5, y: 165, z: -441.5, w: 96, h: 3.4, d: 10 }
export const STAGE = { x: 198, y: 68, z: -484, r: 20, half: 22 }, LOW = { x: 201, y: 65.8, z: -454.2, w: 50, d: 4.4 }
// for the fight: where she sits (y the top of the beam, z its edge), and the piece of the slab in front of her knees
// the other low beam behind the slab (NORTH), with the arm over the middle that her braid can be tied to
export const NORTH = { x: 198, y: 65.8, z: -513.8, w: 21, d: 4.4 }, HOOK = [198, 84, -484]
const SEATS = [{ x: STAGE.x, y: LOW.y, z: LOW.z - LOW.d / 2, yaw: Math.PI }, { x: NORTH.x, y: NORTH.y, z: NORTH.z + NORTH.d / 2, yaw: 0 }]
export const PLUMB = { seat: SEATS[0], seats: SEATS, hook: HOOK, stage: { y: STAGE.y, w: 26, d: 20, gap: 5.6 } }
export const DECK = 67, LIFT = { x: 228.6, z: -435.9, b: [224.3, -432.7] }
const rect = (L, x0, z0, x1, z1, y, soft) => { const { N, s, H } = L, S = soft + 2; for (let j = Math.max(0, Math.floor((z0 + 800 - S) / s)); j <= Math.min(N - 1, (z1 + 800 + S) / s); j++) for (let i = Math.max(0, Math.floor((x0 + 800 - S) / s)); i <= Math.min(N - 1, (x1 + 800 + S) / s); i++) { const X = i * s - 800, Z = j * s - 800, d = hyp(Math.max(x0 - X, 0, X - x1), Math.max(z0 - Z, 0, Z - z1)); H[j * N + i] = lerp(y, H[j * N + i], ss(0, soft, d)) } }
export const cut = (L) => { rect(L, 178, T3.z0 - 4, 242, T3.z1, T3.y - 0.12, 12); rect(L, 176, -390, 214, -370, T2.y - 0.12, 9); rect(L, 174, -366, 214, -337, UPPER - 0.12, 9); rect(L, 168, -334, 220, -296, SQ.y - 0.12, 9); rect(L, 187, -300, 197, -288, SQ.y - 0.05, 8); const { N, s, road, H } = L; for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { if (Math.hypot(i * s - 800 - 272, j * s - 800 + 431) < 11.6) H[j * N + i] = Math.max(H[j * N + i], 39.35) /* the round foot of the third tower is full: nobody ends up inside it */; if (town(i * s - 800, j * s - 800)) road[j * N + i] = 0 } }
export const town = (x, z) => x > 166 && x < 222 && z > -392 && z < -297 || x > 186 && x < 202 && z > -302 && z < -288 || x > 180 && x < 244 && z > -444 && z < -390 || hyp(x - WEST.x, z - WEST.z) < 16 || hyp(x - EAST.x, z - EAST.z) < 18
