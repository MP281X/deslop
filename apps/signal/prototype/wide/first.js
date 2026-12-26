// The first ten seconds. While the page loads the great mask draws itself (index.html, window.loads). As soon as the chip knows the hero he hangs under his umbrella before that drawing; the land comes out of the mist far below him,
// the drawing goes where the mask really stands, and one tap or one key lets him fall and fills the screen. Pushing him aside with a finger (left, right on a keyboard) spins him: he comes round in another colour, with another crest.
//   const first = new First({ F, R, eye, scene, world, Q, shot, passes, swap })   before the big shaders are sent to the chip
//   first.begins({ play, lens })                                                   when everything is there, before the first picture of the game
// Whoever comes and goes later: first-come.js, as play.first.joins() and play.first.leaves(friend)
import { THREE, U, sky } from './kit.js'
import { Comes } from './first-come.js'
const { sin, cos, atan2, tan, min, max, abs, round, PI } = Math, TAU = PI * 2, clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v), wrap = (a) => atan2(sin(a), cos(a)), ss = (v) => { v = clamp(v); return v * v * (3 - 2 * v) }, lerp = (a, b, k) => a + (b - a) * k
// how thick the cloud over a place is, as kit.js has it (cloud_): over .54 it throws a shadow
const cloud = (x, z, t) => { const d = U.uNoise.value.image.data, N = (u, v, c) => { u -= 0.5; v -= 0.5; const i = Math.floor(u), j = Math.floor(v), f = u - i, g = v - j, q = (a, b) => d[(((b & 255) << 8) + (a & 255)) * 4 + c] / 255; return lerp(lerp(q(i, j), q(i + 1, j), f), lerp(q(i, j + 1), q(i + 1, j + 1), f), g) }, X = x * 0.0045 + t * 0.010, Z = z * 0.00675 + t * 0.004; return N(X * 3, Z * 3, 0) * 0.62 + N(X * 9, Z * 9, 1) * 0.26 + N(X * 31, Z * 31, 2) * 0.12 }
const MASK = [-20, -742, 244], FOLD = 0.26, BACK = 0.85
// where friends hang: to the right, further back, higher
const SLOTS = [[1.25, 1.5, -0.55], [-1.75, 3.2, 0.75], [2.15, 5.0, 1.0], [-1.55, 6.2, -1.7], [0.75, 7.6, 2.6], [-3.1, 8.4, 2.3], [3.3, 9.0, -1.5]]
export class First {
  constructor(o) {
    const Q = o.Q; Object.assign(this, o); this.on = Q.get('run') !== '0' && Q.get('first') !== '0' && !['at', 'sky', 'boss', 'still', 'dev', 'ink', 'part', 'play'].some((k) => Q.has(k)); this.t = 0; this.k = 1; this.a = this.rest = this.seen = 0; this.thick = 1; this.spun = 0
    // a colour is given: on every device another, and the same again next time. Never red by chance: roofs, blows and the first boss are red
    const F = o.F; this.tone = F.tone ?? 0; if (!Q.has('tone')) try { const had = localStorage.tone; this.tone = had === undefined ? 1 + Math.floor(Math.random() * 7) : +had; if (this.taken().has(this.tone)) this.tone = this.next(1); this.wear(this.tone) } catch {} this.keeps()
    if (!this.on) return; F.hold('umbrella'); this.H = [60, 330, 330]; this.f = PI + 0.15; this.sunny = this.shine(this.H, this.f); this.last = performance.now(); this.taps()
    // only what he, the sky and the pen need, before everything else is asked of the chip
    const two = new THREE.BufferGeometry(); for (const n of ['position', 'normal']) two.setAttribute(n, new THREE.BufferAttribute(new Float32Array(9), 3)); const W = new THREE.Scene(); for (const m of o.passes) W.add(new THREE.Mesh(two, m)); this.drawing(); W.add(new THREE.Mesh(this.paper.geometry, this.paper.material))
    const none = () => {}, at = { x: 0, y: 0, z: 0 }; this.stub = { land: undefined, things: { lamps: [], spots: [], level: none }, trees: { step: none, shadow: new THREE.Scene() }, play: { at }, lens: { to: (c) => { this.cam(c, 0); c.updateMatrixWorld(); this.sheet(c) } }, me: at, ground: Object.assign(() => {}, { pre: new THREE.Scene() }), beings: { step: none }, many: { step: none }, winds: { step: none } }
    Promise.all([o.R.compileAsync(W, o.eye), o.R.compileAsync(o.scene, o.eye)]).then(() => { this.known = true; this.mine = new Set([...o.scene.children].filter((c) => c === sky || c === this.paper || [F.skin.mesh, F.stroke].includes(c))); requestAnimationFrame(this.early) })
  }
  // the strokes of index.html once more, as one sheet: red says how red, green when it is drawn
  drawing() {
    const D = window.drawn, k = 3.2, w = 240 * k, h = 330 * k, draw = (f) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d', { willReadFrequently: true }); g.setTransform(k, 0, 0, k, 20 * k, 20 * k); D?.M.forEach((s, i) => { g.beginPath(); D.ink(s, i).forEach(([x, y], j) => g[j ? 'lineTo' : 'moveTo'](x, y)); g.closePath(); f(g, s, i) }); return c }
    const c = draw((g) => g.fill()), when = draw((g, s, i) => { const [, A, B] = D.L[i], n = s.length, G = g.createLinearGradient(s[1], s[2], s[n - 2], s[n - 1]), C = (v) => `rgb(${i > 13 ? 255 : 0},${round(v / D.all() * 255)},0)`; G.addColorStop(0, C(A)); G.addColorStop(1, C(B)); g.fillStyle = g.strokeStyle = G; g.lineWidth = 3; g.stroke(); g.fill() }), I = c.getContext('2d').getImageData(0, 0, w, h), J = when.getContext('2d').getImageData(0, 0, w, h).data; for (let i = 0; i < J.length; i += 4) { I.data[i] = J[i]; I.data[i + 1] = J[i + 1]; I.data[i + 2] = I.data[i + 3]; I.data[i + 3] = 255 } c.getContext('2d').putImageData(I, 0, 0)
    const t = new THREE.CanvasTexture(c); t.minFilter = THREE.LinearMipmapLinearFilter; t.premultiplyAlpha = false; this.P = { t: { value: t }, p: { value: 0 }, gone: { value: 0 }, uInkC: U.uInkC }
    this.paper = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({ uniforms: this.P, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor, vertexShader: 'varying vec2 v;void main(){ v=uv; gl_Position=projectionMatrix*viewMatrix*modelMatrix*vec4(position,1.); }', fragmentShader: 'precision highp float;uniform sampler2D t;uniform float p,gone;uniform vec3 uInkC;varying vec2 v;void main(){ vec4 c=texture2D(t,v); if(c.b<.02||c.g>p) discard; gl_FragColor=vec4(mix(uInkC,vec3(.86,.13,.06),step(.5,c.r)),c.b*(1.-gone)); }' })); this.paper.frustumCulled = false; this.paper.renderOrder = 5; this.scene.add(this.paper) }
  // ---- before the land is there: he, the sky and the drawing, with everything else of the picture as in the game
  early = (now) => {
    if (!this.on || this.play) return; requestAnimationFrame(this.early); const dt = clamp((now - this.last) / 1000, 0.001, 0.05); this.last = now; if (!this.shown) { this.shown = true; const g = document.querySelector('#go'); this.fades = 0; g.style.transition = 'opacity .3s'; requestAnimationFrame(() => requestAnimationFrame(() => (g.style.opacity = 0))) }
    { const b = document.querySelector('button.ui[aria-label^="Show the controls"]'); if (b) b.style.visibility = 'hidden' } if (this.pose_) { Object.assign(this.F.now, this.pose_); for (const k in this.F.off) this.F.off[k] = 0 } this.t += dt; this.hero(dt); this.pose_ = { ...this.F.now }; Object.assign(this.stub.me, { x: this.H[0], y: this.H[1], z: this.H[2] })
    const C = this.scene.children, was = this.swap(this.stub), W = this.world, lvl = U.uLvl.value; U.uT0.value = this.sunny; this.scene.children = C.filter((c) => this.mine.has(c)); W.step = () => {}; U.uLvl.value = -999; try { this.shot() } finally { delete W.step; U.uLvl.value = lvl; this.scene.children = C; this.swap(was) } }
  // the last of these pictures lies over the page until the land below can be seen, and melts into it
  melts() { const a = this.R.domElement, c = (this.last_ = document.createElement('canvas')); this.early(performance.now()); c.width = a.width; c.height = a.height; c.getContext('2d').drawImage(a, 0, 0); c.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;transition:opacity .7s;z-index:1'; a.after(c) }
  // ---- everything is there
  begins({ play, lens }) {
    if (this.on && this.shown) this.melts(); this.play = play; play.first = this; this.F.water = (x, z) => play.water(x, z); new Comes(this, play); if (!this.on) return; this.hid = play.hands?.hidden ?? false; this.quiet(true); play.me.arm = 'umbrella'; this.base = U.uFogK.value
    const step = play.step; play.step = (dt, yaw, I) => { if (!this.on) { delete play.step; return step.call(play, dt, yaw, I) } this.waits(dt, I) }
    const to = lens.to; lens.to = (c) => { to.call(lens, c); const now = performance.now(), dt = clamp((now - this.last) / 1000, 0, 0.1); this.last = now; if (this.k > 0) this.view(c, dt); else { lens.to = to; this.ends() } } }
  quiet(on) { const P = this.play, H = P.hands, b = document.querySelector('button.ui[aria-label^="Show the controls"]'), v = on ? 'hidden' : ''; if (H) H.hidden = on || this.hid; if (b) b.style.visibility = v; P.fight.signs.box.style.visibility = v; if (P.fight.signs.far) P.fight.signs.far.style.visibility = v }
  // one step of waiting: nobody falls, nobody fights
  waits(dt, I) {
    const P = this.play, f = P.fight, m = P.me; P.t += dt; this.t += dt; if (P.hands?.device === 'pad' && (I.jump || I.hit || I.dodge || Math.hypot(I.mx, I.mz) > 0.6)) this.go(); f.draw(dt); this.quiet(true); if (f.run && !this.set) this.sets(); if (this.set) { this.set += dt; m.vx = m.vy = m.vz = 0; m.arm = 'umbrella' } else Object.assign(m, { x: this.H[0], y: this.H[1], z: this.H[2] }); Object.assign(P.at, { x: m.x, y: m.y, z: m.z, s: 'fall', ground: false }); P.keep(); this.hero(dt)
    if (this.set && f.forced.length < 1) { if (this.last_) { const c = this.last_; this.last_ = null; c.style.opacity = 0; setTimeout(() => c.remove(), 800) } this.seen = min(1, this.seen + dt / 1.6) } if (this.wants && this.seen > 0.35 && !this.fold) this.fold = 0.001; if (this.fold && (this.fold += dt) > FOLD) this.falls() }
  // the run knows where it begins: he hangs there, the great mask behind him to one side
  sets() { const P = this.play, m = P.me, F = this.F, H = [m.x, m.y, m.z]; F.shift((H[0] - this.H[0]) / F.k, (H[1] - this.H[1]) / F.k, (H[2] - this.H[2]) / F.k); this.yaw = m.yaw; const to = atan2(MASK[0] - H[0], MASK[1] - H[2]), f = to - (this.eye.aspect < 0.9 ? 0.125 : 0.24), was = this.f; this.H = H; this.f = f; this.b0 += wrap(f - was); this.set = 0.001; this.base = U.uFogK.value
    for (const q of P.fight.mates) { if (q.m.rival) continue; q.m.arm = 'umbrella'; q.F.hold('umbrella'); q.draw = (dt) => this.friend(q, dt) } this.sunny = this.shine(H, f); this.ground = P.things.land?.at(MASK[0], MASK[1]) ?? P.land.at(MASK[0], MASK[1]) }
  // clouds throw their shadows up here too: they are where they would be a little later, so that nobody shows his colour in the dark
  shine(H, f) { let b = 1, best = 0; for (let i = 0; i < 90 && b > 0.46; i++) { const v = max(...[0, 9, 20].flatMap((t) => [cloud(H[0], H[2], i * 4 + t), cloud(H[0] + sin(f) * 8, H[2] + cos(f) * 8, i * 4 + t)])); if (v < b) { b = v; best = i * 4 } } return best }
  // ---- how they hang
  b0 = 0
  hero(dt) {
    const F = this.F, t = this.t, u = this.fold ? this.fold / FOLD : 0, come = 1 - clamp(t / 0.42), y = 4.2 * come * come - 0.22 * sin(clamp((t - 0.42) / 0.5) * PI) + 0.05 * sin(t * 1.6) - 1.1 * u * u, face = this.f + PI - 0.45 + 0.10 * sin(t * 0.9); this.spins(dt); let yaw = face + this.a; if (this.fold) yaw += wrap((this.yaw ?? yaw) - yaw) * ss(u)
    F.floor = null; F.place(this.H[0] + 0.05 * sin(t * 1.1), this.H[1] + y, this.H[2], yaw); F.play('air', t, { vy: t < 0.36 || this.fold ? 2 : -6, v: 0, dt }); if (this.play) this.play.me.show = yaw; this.dy = y }
  friend(q, dt) { const i = this.play.fight.mates.indexOf(q), [u, w, h] = SLOTS[i % 7], wide = this.eye.aspect < 0.9 ? 1 : 1.55, f = this.f, t = (q.hang = (q.hang ?? -0.35 - 0.22 * i) + dt), c = 1 - clamp(t / 0.5), z = this.fold ? this.fold / FOLD : 0, y = 7 * c * c - 0.2 * sin(clamp((t - 0.5) / 0.5) * PI) + 0.07 * sin(t * 1.4 + i * 2) + h - 1.1 * z * z, m = q.m, x = -cos(f) * u * wide + sin(f) * w, zz = sin(f) * u * wide + cos(f) * w
    m.x = this.H[0] + x; m.y = this.H[1] + y; m.z = this.H[2] + zz; m.vx = m.vy = m.vz = 0; m.show = f + PI - 0.5 * Math.sign(u) + 0.15 * sin(t * 0.8 + i); if (this.fold) m.show += wrap(this.yaw - m.show) * ss(z); q.F.floor = null; q.F.place(m.x, m.y, m.z, m.show); q.F.play('air', max(0, t), { vy: t < 0.4 || this.fold ? 2 : -6, v: 0, dt }); q.F.skin.mesh.visible = t > -0.3 }
  // ---- his colour
  wear(i) { this.tone = i; this.F.color(i) }
  keeps() { try { localStorage.tone = this.tone; sessionStorage.cast = (sessionStorage.cast ?? '3').split(':')[0] + ':' + this.tone } catch {} }
  // the next one nobody here wears
  taken() { const had = new Set((this.play?.fight.mates ?? []).filter((q) => !q.m.rival).map((q) => q.F.tone)); if (!this.play) for (let i = 1; i <= min(7, +(this.Q.get('friends') ?? 0)); i++) had.add(i); return had }
  next(d) { const had = this.taken(); for (let i = 1; i < 8; i++) { const c = (this.tone + d * i + 64) % 8; if (!had.has(c)) return c } return this.tone }
  spins(dt) { if (!this.drag) { const d = this.rest - this.a, v = Math.sign(d) * max(abs(d) * 7, 2.2) * dt; this.a = abs(v) >= abs(d) ? this.rest : this.a + v } const n = round(this.a / TAU); while (n !== this.spun) { const d = Math.sign(n - this.spun); this.spun += d; this.wear(this.next(d)); this.keeps() } }
  // ---- the hand
  taps() {
    let p = null; const A = new AbortController(), o = { signal: A.signal, capture: true, passive: true }; this.off = () => A.abort(); const lets = () => this.on && !this.fold
    addEventListener('pointerdown', (e) => { if (lets() && !p && !e.target.closest?.('button')) p = { id: e.pointerId, x: e.clientX, y: e.clientY, a: this.a, far: 0 } }, o)
    addEventListener('pointermove', (e) => { if (!p || e.pointerId !== p.id || !lets()) return; const d = e.clientX - p.x; p.far = max(p.far, abs(d), abs(e.clientY - p.y)); if (p.far > 12) { this.drag = true; this.a = p.a - d * 0.014 } }, o)
    const up = (e) => { if (!p || e.pointerId !== p.id) return; const d = e.clientX - p.x, far = p.far, q = p; p = null; this.drag = false; if (!lets()) return; if (far <= 12 && e.type === 'pointerup') return this.go(); this.rest = round((abs(d) > 26 ? q.a - Math.sign(d) * TAU * max(1, round(abs(d) * 0.014 / TAU)) : q.a) / TAU) * TAU }
    addEventListener('pointerup', up, o); addEventListener('pointercancel', up, o)
    addEventListener('keydown', (e) => { if (!lets() || e.repeat || e.metaKey || e.ctrlKey || e.altKey || /^(F\d+|Escape|Tab|Shift|Meta|Control|Alt|Audio|Volume|Media)/.test(e.key) || e.target.closest?.('button')) return; const d = { ArrowLeft: 1, ArrowRight: -1, KeyA: 1, KeyD: -1 }[e.code]; if (d) this.rest = round(this.rest / TAU + d) * TAU; else this.go(e.code === 'Enter') }, o) }
  // he falls as soon as there is something to fall on; the screen is asked at once, a browser allows it only in this moment
  go(full) { if (this.wants) return; this.wants = true; this.off(); if (!full && !document.fullscreenElement) try { document.documentElement.requestFullscreen?.({ navigationUI: 'hide' })?.catch?.(() => {}) } catch {} }
  falls() {
    const P = this.play, m = P.me, M = P.move, L = P.fight.mates.filter((q) => !q.m.rival); this.on = false; this.quiet(false); m.y = this.H[1] + this.dy; m.vy = -9; m.vx = sin(m.yaw) * 5; m.vz = cos(m.yaw) * 5; m.arm = 'blade'; m.t = 0; P.fallen ??= new Set(); L.forEach((q, i) => { delete q.draw; const { x, y, z, show } = q.m; q.move.drop(x, y, z, m.yaw, M, i); q.m.show = show; q.m.arm = 'blade'; P.fallen.add(q) }); P.keep(); P.keep(); this.back = 0 }
  ends() { this.paper?.removeFromParent(); U.uFogK.value = this.base ?? U.uFogK.value }
  // ---- the lens: a little over his shoulders' height, so that he stands against the sky and his feet over the land
  cam(c, drift) {
    const slim = c.aspect < 0.9, fov = slim ? 47 : 36, D = slim ? 6.7 : 6.4, f = this.f + drift, p = -0.205, P = this.play && this.back !== undefined ? this.play.at : { x: this.H[0], y: this.H[1], z: this.H[2] }, x = P.x - sin(f) * D * cos(p), y = P.y + 1.42 - sin(p) * D, z = P.z - cos(f) * D * cos(p); c.position.set(x, y, z); c.lookAt(P.x, P.y + 1.42, P.z); c.fov = fov; return c }
  view(c, dt) {
    const w = { p: c.position.clone(), q: c.quaternion.clone(), f: c.fov }; if (this.back !== undefined) this.k = 1 - clamp((this.back += dt) / BACK); this.cam(c, 0.02 * sin(this.t * 0.35)); const k = ss(this.k); if (k < 1) { c.position.lerpVectors(w.p, c.position, k); c.quaternion.slerpQuaternions(w.q, c.quaternion, k); c.fov = lerp(w.f, c.fov, k) } c.updateMatrixWorld(); this.sheet(c)
    U.uT0.value += (this.sunny ?? 0) * k
    { const r = this.back === undefined ? this.seen : 1, g = 1 - ss(r); if (this.base) U.uFogK.value = this.base * (this.thick = 1 + 60 * g * g * g) } if (this.on) this.hint(dt) }
  // the drawing: before the lens where index.html had it, then where the mask stands, and gone
  sheet(c) {
    const D = window.drawn, m = this.paper; if (!D) { m.visible = false; return } const [X, Y, u] = D.at, W = innerWidth, h = innerHeight, d = 900, s = 2 * d * tan(c.fov * PI / 360) / h, q = m.quaternion.copy(c.quaternion), r = this.back === undefined ? ss(this.seen * 1.15) : 1, V = new THREE.Vector3((X - W / 2) * s, (h / 2 - Y - 5 * u) * s, -d).applyQuaternion(q).add(c.position)
    m.scale.set(240 * u * s, 330 * u * s, 1); if (r > 0 && this.ground !== undefined) { const T = new THREE.Vector3(MASK[0], this.ground + 84 - 5, MASK[1]), e = T.distanceTo(c.position), T2 = T.sub(c.position).multiplyScalar(d / e).add(c.position), z = MASK[2] / 260 * d / e; V.lerp(T2, r); m.scale.set(240 * lerp(u * s, z, r), 330 * lerp(u * s, z, r), 1) } m.position.copy(V); this.P.p.value = r > 0 ? 1.01 : D.p() * 1.004; this.P.gone.value = ss((this.seen - 0.6) / 0.4); m.visible = this.P.gone.value < 1 && this.back === undefined }
  // a thumb that taps, and the two ways to push him; only for whoever waits
  hint(dt) {
    const K = this.play?.hands?.ink; if (!K || this.seen < 1 || this.wants) return; const t = (this.h = (this.h ?? -0.9) + dt); if (t < 0) return; const x = K.w / 2, y = K.h - 74 - (this.play.hands.low ?? 0), p = (t % 1.7) / 1.7, e = ss((p - 0.10) / 0.14), out = ss((p - 0.62) / 0.3), col = '#' + this.F.loud.map((v) => round(clamp(v) * 255).toString(16).padStart(2, '0')).join('')
    if (this.play.hands.device === 'touch') { if (e > 0 && p < 0.9) K.put('ring', x, y, 18 + 26 * e, 18 + 26 * e, 0.6, 1 - out); if (p < 0.5) K.put('splash', x, y + 6 * (1 - e), p > 0.1 && p < 0.3 ? 21 : 15, p > 0.1 && p < 0.3 ? 21 : 15, 0.4, 1, 0, p > 0.1 && p < 0.3 ? '#d8210f' : undefined) } else K.key('mouse', x, y, 17, p > 0.08 && p < 0.28 ? 1 : 0, 2)
    const g = 6 * max(0, sin(t * 1.85)) , a = ss(t / 0.5); K.put('across', x + 82 + g, y, 21, 21, 0, a, 0, col); K.put('across', x - 82 - g, y, 21, 21, PI, a, 0, col) }
}
