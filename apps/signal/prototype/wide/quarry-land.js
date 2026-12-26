// The ground of the white quarry: a rim that was sawn through, a balcony over the pit, a niche in the north wall for the great face. Every number of the way stands here
export const PI = Math.PI, POOL = 36
const cl = (v) => (v < 0 ? 0 : v > 1 ? 1 : v), ss = (a, b, x) => { const t = cl((x - a) / (b - a)); return t * t * (3 - 2 * t) }, { abs, min, max, hypot } = Math
// the cut: the middle of its mouth, where it ends, half its width, its floor, how high its walls stand. It aims from the end of the land's road at the great face, so one sees that from the first step. a: the way a frame looks whose -z runs through it
export const CUT = { x: -449.3, z0: -282, x1: -461, z1: -322, w: 4.6, y: 64, top: 86, l: 41.7, a: 0.2846 }
export const BALCONY = { x0: -479, x1: -441, z0: -340, z1: -321.5, y: 64 }
// the bridge lies over the gap; then the head of the ramp, and down along the wall to the ledge at 52
export const GAP = [-487.6, -479], RAMP = { x0: -498, x1: -541, y0: 64, y1: 52.2, z0: -333.2, z1: -321.8 }
export const FACE = { x: -522, z: -541, y: 33, w: 27, h: 80 }
// where the Mason works: level, 28 m all round
export const MASON = { x: -385, z: -268, R: 28, y: 64 }
// stairs from the ledge into the pool; the island; the swimming stone's way; the crane; the hill in the way; the gate in the crest: [x, z, height]; the kiln; heads that turn: [x, y, z]
export const STAIR = { x0: -575, x1: -543, y0: 52, y1: 37.2, z0: -350.6, z1: -344.2 }, ISLE = { x: -502, z: -404, w: 13, d: 10 }, FERRY = [[-532, -358.2], [-545, -462], [-452.6, -420]], CHUTE = { x: -531, w: 5, y0: 52, y1: 37.7, z0: -340.6, z1: -351.8 }
export const LIFT = { x: -417, z: -418, foot: 52, top: 97, x0: -439, z0: -420, y0: 37.2, x1: -396, z1: -411, y1: 74 }, HILL = [-408.6, 74, -380], GATE = [[-410.5, -349, 74], [-391, -311, 64.4]], KILN = { x: -487, z: -352, R: 3.4, top: 57 }, VENTS = [[-353, -264], [-371, -238.6], [-394, -235.5]], HEADS = [[-563, 60.4, -328.5], [-586, 55.9, -330.5]]
// a stone with a hat in the pool, right of the blocks one jumps on: two get onto its brim, one alone does not. [x, floor, z, yaw]
export const HAT = [-499, 40.0, -379, 0.75]
// the road from where the land's own ends
export const ROAD = [[-440, -250], [CUT.x, CUT.z0], [CUT.x1, CUT.z1]]
// how far beside the middle of the cut, + is east of it
export const beside = (x, z) => (x - CUT.x) * Math.cos(CUT.a) - (z - CUT.z0) * Math.sin(CUT.a)
// the paved way from the gate, under the Mason's arch and round to the land's road
export const PAVED = [[-392, -313], [-388.4, -292], [-385, -268], [-383.6, -256], [-388, -246.5], [-398, -242.5], [-412, -242.5], [-427, -245], [-440, -250]]
const seg = (x, z, [a, b], [c, d]) => { const u = c - a, v = d - b, t = cl(((x - a) * u + (z - b) * v) / (u * u + v * v)); return hypot(x - a - u * t, z - b - v * t) }
export const road = (x, z) => { let m = 99; for (let i = 0; i < ROAD.length - 1; i++) m = min(m, seg(x, z, ROAD[i], ROAD[i + 1])); return m }
export function cut(land) { const { N, s, H, road: P } = land; for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const x = i * s - 800, z = j * s - 800; if (x < -640 || x > -330 || z < -640 || z > -230) continue; const o = j * N + i; let h = H[o]
  // the rim, higher where it was cut
  if (z > -321) { const wob = Math.sin(x * 0.21) * 1.5 + Math.sin(z * 0.33 + x * 0.1) * 1.2, t = hypot(max(-505 - x, 0, x + 425), max(-319 - z, 0, z + 296)); h = max(h, CUT.top - 1.5 + wob - t * 1.25) }
  // the Mason's floor
  { const d = hypot(x - MASON.x, z - MASON.z); h += (MASON.y - h) * ss(MASON.R + 13, MASON.R, d) }
  // the round table of stone lies there, and its ring that sinks: the ground under them is dug out
  if (hypot(x - MASON.x, z - MASON.z) < MASON.R - 1.6) h = MASON.y - 1.1
  // the road and the cut
  { const d = road(x, z), in_ = z < CUT.z0 + 1; if (in_ ? abs(beside(x, z)) < 7.2 && z > -324 : d < 16) h = in_ ? CUT.y - 0.06 : h + (CUT.y - 0.06 - h) * ss(15, 5, d); if (d < 4.4) P[o] = 1 }
  for (let k = 1; k < PAVED.length; k++) if (seg(x, z, PAVED[k - 1], PAVED[k]) < 3.4) { P[o] = 1; break }
  // the ledge under balcony and ramp: level, up to the wall that was sawn there
  if (z > -341 && (x > -549 && x < -479 && z < -319 || x >= -479 && x < -442 && z < -323)) h = 51.95
  // the niche in the north wall: water to the foot of the face, stone behind it
  { const X = abs(x - FACE.x), Z = z - FACE.z; if (X < FACE.w + 5) { if (Z > -4 && Z < 40) h = 30; else if (Z <= -4 && Z > -60) h = max(h, 30 + (FACE.h + FACE.y - 32) * ss(-60, -30, Z)) } }
  // from the ledge at 74 through the crest and down
  { const [A, B] = GATE, u = B[0] - A[0], v = B[1] - A[1], t = ((x - A[0]) * u + (z - A[1]) * v) / (u * u + v * v), d = seg(x, z, A, B); if (d < 11 && t > -0.12) h += (A[2] + (B[2] - A[2]) * cl(t) - h) * ss(9.5, 6.5, d) }
  // the pool is no deeper than to the hips; the cliff makes room for the stairs
  if (x > STAIR.x0 - 6 && x < STAIR.x1 + 17 && z > -362 && z < -335) h = z < (x > STAIR.x1 + 8.5 ? CHUTE.z0 + 0.4 : STAIR.z1 - 1) ? 35.1 : 52
  if (h < 35.1 && hypot((x + 520) * 0.92, z + 430) < 140) h = 35.1
  H[o] = h } }
// who runs at the cut, or along in it, is led a little to its middle: only running on the ground, only when one looks into it, never against a hand that wants elsewhere. (free(x, y, z): is there room)
export function mouth(m, dt, dir, st, free) { if (st < 0.4 || !m.ground || m.y > CUT.y + 3 || m.z > CUT.z0 + 34 || m.z < CUT.z1 - 4 || m.x < -480 || m.x > -425) return
  const c = Math.cos(CUT.a), s = Math.sin(CUT.a), a = (m.x - CUT.x) * c - (m.z - CUT.z0) * s, b = (m.x - CUT.x) * s + (m.z - CUT.z0) * c, e = Math.atan2(Math.sin(dir - PI - CUT.a), Math.cos(dir - PI - CUT.a)), A = abs(a), q = Math.sign(a); if (b > 32 || b < -CUT.l || abs(e) > 0.62 || A > 10.5) return
  // out: how fast one drifts away from the middle; that is taken back near the edge, and before the mouth a little more
  const out = max(0, hypot(m.vx, m.vz) * Math.sin(e) * -q), lim = b > 6 ? 2.6 + (b - 6) * 0.12 : 2.4, k = ss(lim - 1.4, lim + 0.6, A), v = k * (out + (b > 6 ? 2.6 : 0.5)) * ss(0.62, 0.42, abs(e)) * dt * -q, x = m.x + c * v, z = m.z - s * v; if (!free || free(x, m.y, z)) { m.x = x; m.z = z } }
