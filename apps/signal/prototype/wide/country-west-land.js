import { REGIONS } from './regions.js'
import { RUN, die } from './dice.js'
// Where the small places of the west stand. A place knows only its own middle, its height and which way it looks, so another run may put it elsewhere: the first spot of each list is today's land
export const SPOTS = {
  // a house that hangs in the air over a still pool: between the gardens and the quarry, west of the lake
  pond: [{ x: -541, z: -78, y: 34.2, a: 1.9 }],
  // horns that throw one up: between the gardens and the red roofs
  horns: [{ x: -72, z: 281, y: 47.2, a: 0.4 }],
  // a wheel that lifts one, a gutter that shoots one out over the water: on the lake's west shore. y is the water. Local +x is out over the lake
  wheel: [{ x: -481, z: 142, y: 20, a: 0 }],
  // clouds that graze, between the gardens and the south shore
  sheep: [{ x: -378, z: 288, y: 45.5, a: 0.8 }],
  // ninepins on the meadow below the quarry. Local +z is the way the stone rolls
  pins: [{ x: -382, z: -122, y: 40.4, a: 2.7 }],
  // a plate that floats on the lake. y is the water
  plate: [{ x: -176, z: 62, y: 20, a: 0.5 }],
  // a giant that counts, by the road up to the quarry. Local +z is where one comes from; to: where it throws one
  warden: [{ x: -450, z: -131, y: 36.8, a: 0, fall: 0, to: [-441, -250] }],
  // two lamps that see each other across the lake: on the south shore and on the north cape
  lamps: [[{ x: -455, z: 212, y: 38 }, { x: -335, z: -49, y: 44 }]],
}
// ---- another run, another spot: whoever builds looks for level ground in the same neighbourhood, by the run's own dice, and tells the page. Number 0 keeps today's. Wheel and lamps stay: they need this shore
// how far from today's spot; the ground that must be level: [half its width, from, to along local z]; how much that may differ in height
const ROAM = { pond: [70, [16, -16, 16], 5], horns: [75, [11, -11, 11], 4.5], sheep: [70, [9, -9, 9], 5], warden: [38, [8, -8, 40], 5.5], pins: [55, [7, -30, 31], 5] }
export const at = (name) => SPOTS[name][0]
const roam = (land) => { const other = REGIONS.filter((g) => g.town && g.name !== 'west' && g.name !== 'country'), taken = Object.keys(SPOTS).filter((k) => !ROAM[k]).flatMap((k) => [at(k)].flat().map((p) => [p.x, p.z, 26]))
  // the plate only needs deep water all round
  { const p = SPOTS.plate[0]; for (let i = 0; i < 40; i++) { const x = p.x + (die('plate x', i) - 0.5) * 110, z = p.z + (die('plate z', i) - 0.5) * 90; let deep = true; for (let k = 0; k < 24 && deep; k++) { const q = k % 2 ? 24 : 15; if (land.at(x + Math.cos(k * 0.262) * q, z + Math.sin(k * 0.262) * q) > 17.4) deep = false } if (deep && !other.some((g) => g.town(x, z)) && hypot(x + 262, z - 176) > 70) { p.x = x; p.z = z; p.a = die('plate a') * 6.28; break } } }
  for (const k in ROAM) { const [R, [w, a, b], lim] = ROAM[k], p = SPOTS[k][0], home = { ...p }; for (let i = 0; i < 160; i++) { const x = home.x + (die(k + ' x', i) - 0.5) * 2 * R, z = home.z + (die(k + ' z', i) - 0.5) * 2 * R, t = k === 'warden' ? home.a + (die(k + ' a', i) - 0.5) * 0.9 : die(k + ' a', i) * 6.283, c = Math.cos(t), s = Math.sin(t); let lo = 1e9, hi = -1e9, sum = 0, n = 0, ok = !taken.some(([X, Z, q]) => hypot(x - X, z - Z) < q + Math.max(w, b) + 14)
      for (let v = a; v <= b && ok; v += 3) for (let u = -w; u <= w; u += w / 2) { const X = x + c * u + s * v, Z = z - s * u + c * v, h = land.at(X, Z), o = Math.round((Z + 800) / land.s) * land.N + Math.round((X + 800) / land.s); if (h < 23 || Math.abs(h - home.y) > 13 || land.road[o] > 0.1 || land.brook?.[0]?.[o] < 7 || other.some((g) => g.town(X, Z))) { ok = false; break } lo = Math.min(lo, h); hi = Math.max(hi, h); sum += h; n++ }
      if (!ok || hi - lo > lim) continue; Object.assign(p, { x, z, a: t, y: sum / n }); break }
    // nothing found: today's spot, on the ground as it lies now
    if (p.x === home.x) p.y = land.at(p.x, p.z); taken.push([p.x, p.z, Math.max(w, b)]) } }
export const POOLR = 15.6
const { hypot } = Math, ss = (a, b, x) => { let t = (x - a) / (b - a); t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t) }
const level = (land, { x, z, y }, R, soft, f) => { const { N, s, H } = land, Q = R + soft; for (let j = Math.ceil((z - Q + 800) / s); j <= (z + Q + 800) / s; j++) for (let i = Math.ceil((x - Q + 800) / s); i <= (x + Q + 800) / s; i++) { const d = hypot(i * s - 800 - x, j * s - 800 - z), o = j * N + i; if (d < Q) H[o] = y + (H[o] - y) * ss(R, Q, d); if (f && d < Q) f(o, d, i * s - 800 - x, j * s - 800 - z) } }
export const ground = (land) => { if (RUN.n) roam(land); stops(land); for (const p of STOPS) level(land, p, 5.2, 5); { const p = at('pond'); level(land, p, 19.5, 9, (o, d) => { if (d < 17.2) land.H[o] = p.y - 0.35 }) } level(land, at('horns'), 13.5, 9); for (const p of at('lamps')) level(land, p, 9, 9); { const p = at('sheep'); level(land, p, 6, 14) } strip(land, at('pins'), -31, 32, 8.5, 8, () => 0); { const p = at('warden'); strip(land, p, -9, 42, 9, 8, (z) => (z > 4 ? -(z - 4) * p.fall : 0)) } }
// level along local z from a to b, w to each side; h says how it falls
const strip = (land, { x, z, y, a: t }, a, b, w, soft, h) => { const { N, s, H } = land, c = Math.cos(t), S = Math.sin(t), Q = Math.max(-a, b) + w + soft; for (let j = Math.ceil((z - Q + 800) / s); j <= (z + Q + 800) / s; j++) for (let i = Math.ceil((x - Q + 800) / s); i <= (x + Q + 800) / s; i++) { const X = i * s - 800 - x, Z = j * s - 800 - z, u = c * X - S * Z, v = S * X + c * Z, d = hypot(Math.max(0, Math.abs(u) - w), Math.max(0, a - v, v - b)); if (d < soft) { const o = j * N + i, g = y + h(Math.max(a, Math.min(b, v))); H[o] = g + (H[o] - g) * ss(0, soft, d) } } }
// ---- the long ways between them: leaves that fling one on, from one soft bed to the next. Looked for in every run: level, on no road, and with nothing in the way of whoever flies
export const STOPS = [], RIDES = [] // STOPS: { x, z, y, to: [which] }; RIDES: from, to, only for measuring
const LINKS = [['gardens', 'mid'], ['mid', 'horns'], ['gardens', 'sheep'], ['sheep', 'shore'], ['cape', 'pins'], ['pins', 'gate'], ['horns', 'roofs'], ['isle', 'west'], ['west', 'pond'], ['pond', 'warden']], REACH = 128
const stops = (land) => { const S = (n) => at(n), L = at('lamps'), side = (p, q, d) => { const l = hypot(q.x - p.x, q.z - p.z) || 1; return { x: p.x + (q.x - p.x) / l * d, z: p.z + (q.z - p.z) / l * d } }, top = { x: -262, z: 268 }, roofs = { x: 12, z: 286 }, gate = { x: -432, z: -226 }
  const WANT = { gardens: [top, 22], mid: [{ x: (top.x + S('horns').x) / 2, z: (top.z + S('horns').z) / 2 }, 34], horns: [side(S('horns'), top, 22), 16], roofs: [side(roofs, S('horns'), 14), 18], sheep: [side(S('sheep'), top, 28), 14], shore: [side(L[0], S('sheep'), 17), 13], cape: [side(L[1], S('pins'), 17), 15], pins: [side(S('pins'), { x: (gate.x + L[1].x) / 2 + 30, z: (gate.z + L[1].z) / 2 }, 22), 18], gate: [gate, 16], west: [{ x: -494, z: 66 }, 26], pond: [side(S('pond'), { x: -494, z: 30 }, 27), 12], warden: [side({ x: S('warden').x + Math.sin(S('warden').a) * 40, z: S('warden').z + Math.cos(S('warden').a) * 40 }, S('pond'), 10), 16] }
  const done = {}, others = REGIONS.filter((g) => g.town && g.name !== 'west' && g.name !== 'country'), clear = (x, z) => { for (const k in HOME) for (const p of [at(k)].flat()) if (hypot(x - p.x, z - p.z) < HOME[k] + 6) return false; return !town(x, z) }
  const look = (k) => { const [w, R] = WANT[k]; let best = null; for (let i = 0; i < 260; i++) { const q = Math.sqrt(i / 260) * R * 1.5, a = i * 2.4, x = w.x + Math.cos(a) * q, z = w.z + Math.sin(a) * q; let lo = 1e9, hi = -1e9, sum = 0, ok = clear(x, z); for (let e = 0; e < 13 && ok; e++) { const X = x + (e ? Math.cos(e) * (e % 2 ? 5.4 : 3) : 0), Z = z + (e ? Math.sin(e) * (e % 2 ? 5.4 : 3) : 0), h = land.at(X, Z), o = Math.round((Z + 800) / land.s) * land.N + Math.round((X + 800) / land.s); if (h < 21.2 || land.road[o] > 0.1 || land.brook?.[0]?.[o] < 5 || others.some((g) => g.town(X, Z))) ok = false; lo = Math.min(lo, h); hi = Math.max(hi, h); sum += h } if (!ok) continue; const bad = Math.max(0, hi - lo - 1.5) * 9 + q; if (!best || bad < best.bad) best = { bad, x, z, y: sum / 13, k } } if (best) done[k] = best }
  for (const k in WANT) look(k)
  // a small island of its own west of the Stray's floor: from there on nobody need swim
  done.isle = { x: -457 + (die('isle x') - 0.5) * (RUN.n ? 14 : 0), z: 44 + (die('isle z') - 0.5) * (RUN.n ? 30 : 0), y: 20.9 }
  // too far for one throw: another bed half way
  const far = LINKS.flatMap(([a, b]) => { const A = done[a], B = done[b]; if (!A || !B || hypot(A.x - B.x, A.z - B.z) <= REACH) return [[a, b]]; const k = a + b; WANT[k] = [{ x: (A.x + B.x) / 2, z: (A.z + B.z) / 2 }, 30]; look(k); return done[k] ? [[a, k], [k, b]] : [] })
  STOPS.length = RIDES.length = 0; for (const k in done) { done[k].i = STOPS.length; STOPS.push({ x: done[k].x, z: done[k].z, y: done[k].y, to: [] }) } for (const [a, b] of far) { const A = done[a], B = done[b]; if (!A || !B || hypot(A.x - B.x, A.z - B.z) > REACH || hypot(A.x - B.x, A.z - B.z) < 26) continue; STOPS[A.i].to.push(B.i); STOPS[B.i].to.push(A.i); RIDES.push({ from: [A.x, A.z], to: [B.x, B.z], both: 1 }) } }
// how one flies from one bed to the next: how fast up and along, how high at most
export const throwOf = (A, B, G = 23) => { const d = hypot(B.x - A.x, B.z - A.z), top = Math.max(A.y, B.y) + 7 + d * 0.13, up = Math.sqrt(2 * G * (top - A.y)), T = up / G + Math.sqrt(2 * (top - B.y) / G); return { up, v: d / T, T, top } }
const HOME = { pond: 18.6, horns: 11.5, lamps: 8, wheel: 3, sheep: 22, plate: 12 }
export const town = (x, z) => { for (const p of STOPS) if (hypot(x - p.x, z - p.z) < 8.5) return true; for (const k in HOME) for (const p of [at(k)].flat()) if (hypot(x - p.x, z - p.z) < HOME[k]) return true; for (const [k, a, b, w] of [['pins', -30, 31, 7], ['warden', -9, 41, 8]]) { const p = at(k), X = x - p.x, Z = z - p.z, c = Math.cos(p.a), s = Math.sin(p.a), u = c * X - s * Z, v = s * X + c * Z; if (Math.abs(u) < w && v > a && v < b) return true } return false }
// no cloud ever stands over them: where one plays, and where one looks at it from
const SUN = { pond: 44, horns: 30, sheep: 52, pins: 34, warden: 40, wheel: 30, lamps: 22 }
export const sunny = (x, z) => { for (const k in SUN) for (const p of [at(k)].flat()) { const d = hypot(x - p.x, z - p.z); if (d < SUN[k] + 7 && d < SUN[k] + 4 * Math.sin(x * 0.21 + z * 0.13) + 3 * Math.sin(z * 0.37 - x * 0.09)) return 1 } return 0 }
