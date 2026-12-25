// The great event of the folded city: it hangs lower. South of the yard a whole street hangs upside down over a street, roof over roof. Halfway between the two lies the fold: whoever jumps high enough from one roof falls up to the other, and back again.
// Up there everything is counted in a second place, far above the land, where the hanging street stands upright: play.js and the lens know nothing of it. Only the picture is turned: he, his ring and the lens are drawn where the street hangs, so that friends below see him walk over their heads
import { Fold, house, lampPost, tree, cube, BLUE, DEEP, PALE, BONE, WHITE, K2, PI } from './folded-kit.js'
import { sheet } from './folded-hand.js'
import { bigCrane, arrow, line } from './folded-yard.js'
import { bale, boat, cart, pots, hop, brolly } from './folded-things.js'
import { FALL } from './folded-land.js'
const hyp = Math.hypot, wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a)), { x: X0, y: G, z: Z0 } = FALL
// the fold, how far from it the hanging street, its size, and where the second place lies
const LIGHT = [0.86, 0.98, 1.22] // what hangs lies in its own shadow
export const MID = G + 10, L = 12, HALF = [17, 23], AT = 1200, WAIST = 0.9
const ROOF = { flap: 0, pleats: 1.0 }
// both streets: x from the middle, along, roof and size below, roof, size and how far from the fold above. Roof over roof; every second one above hangs higher, so that there is sky between them, and only from the near ones one jumps back
const ROWS = [[-13.4, -14, 'flap', 7.6, 'pleats', 7, 5.4], [-13.4, 0, 'pleats', 8.4, 'flap', 7.6, 2.4], [-13.4, 14, 'flap', 7, 'flap', 8.4, 6], [13.4, -14, 'pleats', 8.4, 'flap', 7, 2.4], [13.4, 0, 'flap', 7, 'flap', 8, 6.2], [13.4, 14, 'flap', 8, 'pleats', 7.2, 2.4]]
export const hang = (K) => { const n0 = K.casters.length, up = Fold.put(K, X0, G, Z0), down = Fold.put(K, X0, MID + L, Z0, 0, 0, PI)
  for (const [x, z, a, S, b, T, up_] of ROWS) { const s = Math.sign(x), o = { near: 1, over: 0.25, pipe: 0, deep: 2.5 }
    house(up.at(x, 0, z, -s * PI / 2), S, 7.6, 8 - ROOF[a], { ...o, roof: a, c: BLUE }); house(down.at(-x, 0, z, s * PI / 2), T, 7, L - up_ - ROOF[b], { ...o, roof: b, c: BLUE, rt: LIGHT, tint: WHITE, deep: 0.2 }); if (b === 'flap') cube(down.at(-x, L - up_, z), 0, 0.5, 0, 0.3) }
  // the street that hangs: paving, map on its back, things that do not fall
  sheet(down.at(0, 0, HALF[1]), HALF[0] * 2, HALF[1] * 2, { road: 5.2 }); for (const [x, z] of [[-5.6, -9], [5.6, -3.6], [-5.6, 7], [5.6, 17]]) lampPost(down, x, z, 4.8, x > 0 ? PI : 0); for (const [x, z, k] of [[6.2, -17.5, 1.2], [-6.4, 18, 1.3]]) tree(down, x, z, k, { tint: WHITE })
  { const c = down.at(0, 0, 3.5); c.tube('fpap', [[0, 0, 0], [0, 0.7, 0]], 2.2, { n: 12, tint: BONE }).tube('plain', [[0, 0.7, 0], [0, 0.74, 0]], 1.8, { n: 12, tint: BLUE }).tube('fpap', [[0, 0.7, 0], [0, 1.8, 0]], 0.36, { n: 8, tint: BONE }); bigCrane(c.at(0, 1.9, 0, 0.6), 1.3) }
  bale(down, 6.4, 5.6, { n: 3 }); cart(down, -5.4, -16.4, 0.5); pots(down, 7.6, 10.4, 4, -PI / 2); boat(down, 2.6, -8.4, 0.5); boat(down, -2.2, 12.6, 0.4, 1, BLUE); hop(down, -1.4, -13, 0.2); brolly(down, -6.6, 1.6, 0.7); line(down, [-9.4, 6.4, -7], [9.4, 6.4, -7.4], [['shirt', 0.9, 1.1], ['craneCloth', 1.9, 1.0], ['stripe', 1, 1], ['holeCloth', 1.7, 0.9]], 0.4)
  // below: lamps, a grate with warm wind for whoever does not want to climb, arrows that point up
  for (const [x, z] of [[-5.8, -7], [5.8, 7]]) lampPost(up, x, z, 4.4, x > 0 ? PI : 0); tree(up, 6.6, -21, 1.2, {}); pots(up, -8.6, 7, 3, PI / 2); boat(up, 1.8, 9.6, 0.4); for (const [x, z] of ROWS.filter((q, i) => i % 2 === 0)) { const s = Math.sign(x), w = up.at(x - s * 3.86, 2.6, z + 3.1, -s * PI / 2, PI / 2); arrow(w, 0, 0, 0.6, 0.9) }
  // on the back of the sheet, where one ends who falls past its edge
  { const y = MID + L + 1.32, t = Fold.put(K, X0, y, Z0); K.chests.push([X0 + 4, y, Z0 - 9, 0]); lampPost(t, -4, -18, 4, 0); cube(t, 4, 1.6, -11.4, 0.3); t.box('fpap', 4, 0.6, -11.4, 0.7, 1.2, 0.7, { tint: BONE, bevel: 0.03 }); for (let i = 0; i < 3; i++) arrow(t, 0, 0.02, -8 - i * 4.4, 1.1) }
  K.casters.length = n0; K.cast(X0, Z0, HALF[0] * 0.8, HALF[1] * 0.8, MID + L, 0) }
void [PALE, K2]
// ---- numbers only, also for node
const over = (x, z) => Math.abs(x - X0) < HALF[0] && Math.abs(z - Z0) < HALF[1]
export const aloft = (m) => m.y > AT / 2
// the same spot in the other place: a half turn round the line that runs north through the fold
export const across = (x, y, z) => [2 * X0 - x, AT + MID - y, z]
// everything solid between the two streets once more, turned, in the second place
export const twice = (things) => { const d = AT + MID, e = 2 * X0; for (const b of [...things.boxes]) { if (b.x1 < X0 - 24 || b.x0 > X0 + 24 || b.z1 < Z0 - 30 || b.z0 > Z0 + 30 || b.hi < G - 1 || b.hi > AT / 2) continue; const c = { ...b, x0: e - b.x1, x1: e - b.x0, lo: d - b.hi, hi: d - b.lo }; if (b.tri) c.tri = b.tri.map((t) => t.map(([x, y, z]) => [e - x, d - y, z])); else { const m = b.m, n = [...m]; for (let k = 0; k < 3; k++) { n[k] = -m[k]; n[4 + k] = -m[4 + k]; n[12 + k] = m[k] * e + m[4 + k] * d + m[12 + k] } c.m = n } things.keep(c) } }
// after each step: did they cross the fold, or fall past the hanging street's edge. True when they are in the other place now
export const fold = (m, solid) => { if (!'air fall glide dive roll run'.includes(m.s) || m.ground) return false; const c = m.y + WAIST, on = aloft(m), go = on ? c > AT || c < AT - L - 4.6 : over(m.x, m.z) && c > MID && c < MID + L - 0.5; if (!go) return false; const q = across(m.x, m.y + 2 * WAIST, m.z); if (!solid.free(...q)) return false; [m.x, m.y, m.z] = q; m.vx = -m.vx; m.vy = -m.vy; m.yaw = wrap(-m.yaw); if (m.show !== undefined) m.show = wrap(-m.show); return true }
// ---- on the page
export function fall(A) { const { THREE, U, scene, things } = A, TURN = 0.3, ROLL = 0.6, ease = (u) => (u >= 1 ? 1 : u * u * (3 - 2 * u)); twice(things); const still = matchMedia('(prefers-reduced-motion: reduce)').matches
  const base = new THREE.Matrix4().makeRotationZ(PI).setPosition(2 * X0, AT + MID, 0), q0 = new THREE.Quaternion().setFromRotationMatrix(base), T1 = new THREE.Matrix4(), T2 = new THREE.Matrix4(), kids = new Map()
  // whoever is up there hangs under a frame that turns them; right after the crossing it still turns on
  const show = (F, m, since) => { const on = aloft(m), past = since < TURN; let f = kids.get(F); if (!on && !past) { if (f?.on) { f.on = false; for (const o of f.list) scene.add(o) } return } if (!f) { f = { G: new THREE.Object3D(), on: false }; f.G.matrixAutoUpdate = false; scene.add(f.G); kids.set(F, f) } if (!f.on) { f.on = true; f.list = [F.skin.mesh, F.stroke]; for (const o of f.list) f.G.add(o) }
    const M = f.G.matrix; if (on) M.copy(base); else M.identity(); if (past) { const a = PI * (1 - ease(since / TURN)), h = m.show ?? m.yaw; /* round the line his shoulders make */ T1.makeTranslation(m.x, m.y + WAIST, m.z).multiply(T2.makeRotationAxis(new THREE.Vector3(Math.sin(h), 0, Math.cos(h)), a)).multiply(T2.makeTranslation(-m.x, -m.y - WAIST, -m.z)); M.multiply(T1) }
    // the ring is counted in the land's own places
    if (on && F.ring?.meshes[0].visible) { const a = F.ring.p.array; for (let i = 0; i < a.length; i += 3) { a[i] = 2 * X0 - a[i]; a[i + 1] = AT + MID - a[i + 1] } } }
  const me = { x: 0, y: 0, z: 0 }; let P = null, roll = 9
  const install = (play) => { P = play; const lens = play.lens, step = play.step, ls = lens.step, to = lens.to, M = play.move, put = (f) => { const a = play.at; if (!aloft(play.me)) return f(); const t = [a.x, a.y, a.z];[a.x, a.y, a.z] = [me.x, me.y, me.z]; try { return f() } finally { [a.x, a.y, a.z] = t } }
    play.step = (dt, yaw, I) => { const a = play.at; const was = aloft(play.me); if (was) [a.x, a.y, a.z] = [me.x, me.y, me.z]; step.call(play, dt, yaw, I); roll += dt; const m = play.me; if (fold(m, play.solid)) { play.keep(); play.keep(); [a.x, a.y, a.z] = [m.x, m.y, m.z]; a.vx = m.vx; a.vy = m.vy; a.yaw = m.yaw; M.cuts = (M.cuts ?? 0) + 1; roll = 0; turned(lens); play.cutYaw = undefined; play.F.last = null }
      for (const f of play.fight.mates ?? []) { const q = f.m; if (f.move && !f.net && fold(q, play.solid)) { f.since = 0; f.F.last = null } f.since = (f.since ?? 9) + dt; show(f.F, q, f.since) } show(play.F, m, roll); if (aloft(m)) { Object.assign(me, { x: a.x, y: a.y, z: a.z });[a.x, a.y, a.z] = across(a.x, a.y, a.z); U.uMe.value.set(a.x, a.y, a.z) } }
    lens.step = (dt) => put(() => ls.call(lens, dt)); lens.to = (c) => { const R = still ? 0.12 : ROLL; put(() => to.call(lens, c)); if (aloft(play.me)) { c.position.applyMatrix4(base); c.quaternion.premultiply(q0) } if (roll < R) c.rotateZ(PI * (1 - ease(roll / R))); c.updateMatrixWorld() } }
  // the lens goes along: its place, its way, its speed
  const turned = (l) => { [l.x, l.y, l.z] = across(l.x, l.y, l.z); [l.fx, l.fy, l.fz] = across(l.fx, l.fy, l.fz); l.yaw = wrap(-l.yaw); l.pitch = -l.pitch; for (const k of ['ox', 'nx']) if (l[k]) l[k] = -l[k]; const V = l.V; for (const k of ['fx', 'fy', 'pitch', 'follow']) if (V?.[k]) V[k] = -V[k]; if (l.follow) l.follow = -l.follow; if (l.lag) l.lag = -l.lag; l.out = null; l.look1 = l.look2 = 0 }
  const o = A.own([X0, G, Z0], {}, () => { const p = window.play; if (!P && p?.lens && !p.first?.on) install(p) }); o.far = 1 }
