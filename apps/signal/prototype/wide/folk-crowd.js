// Many small figures in two draws: all of a region hang in one shape and one set of pen strokes, and every part finds its place in the list of the land's moving things (live.js, Movers), which grows by theirs
import { THREE, U, MM } from './kit.js'
import { M, scene } from './scene.js'
let mat
// the hero's paper, but neither his ink nor his colour
const paper = () => mat ??= new THREE.ShaderMaterial({ uniforms: { ...M.gear.uniforms, uIn: { value: new THREE.Vector3(0, 0, 1) }, uLoud: { value: new THREE.Color(1, 0.29, 0.10) } }, vertexShader: M.gear.vertexShader, fragmentShader: M.gear.fragmentShader })
// room for n more in the list; the first of them
export const room = (beings, n) => { const from = beings.D.length / 16, D = new Float32Array((from + n) * 16); D.set(beings.D); beings.D = D; for (const tx of beings.texs ?? [beings.tex]) tx.dispose(); const mk = () => new THREE.DataTexture(D, 4, from + n, THREE.RGBAFormat, THREE.FloatType); beings.texs = [mk(), mk()]; beings.ti = 0; beings.tex = U.tBn.value = beings.texs[0]; beings.tex.needsUpdate = true; beings.dirty = true; return from }
// the numbers lie on the chip once they are drawn; the page lets go of them
const lets = (a) => { a.onUpload(() => { a.array = null }); return a }, SAME = MM.includes('attribute float bn,bo;')
const crowds = new Set()
// the chip has lost everything: whoever is near is made again
export const anew = () => { for (const c of crowds) if (c.made) c.gone() }
export class Crowd {
  // list: for each figure its rows [a part of the forge, its number in the list, the number of its shadow or 0]. pen: the hero's
  // Nothing is made before somebody comes near, and all of it goes when nobody was there for a while
  constructor(list, pen) { crowds.add(this); if (!mat) { /* so that the chip learns their paper while the page loads */ const g = new THREE.BufferGeometry(); for (const k of ['position', 'normal']) g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(9), 3)); const m = new THREE.Mesh(g, paper()); m.visible = false; scene.add(m) } this.list = list; this.pen0 = pen; this.away = 0 }
  // whoever is there many times is one shape, drawn once for each (their parts follow each other in the same order)
  make() { const sorts = [], one = []; this.made = []; for (const L of this.list) { const s = SAME && sorts.find(([A]) => A.length === L.length && A.every(([d, n, q], i) => d === L[i][0] && !q === !L[i][2] && n - A[0][1] === L[i][1] - L[0][1])); if (s) s.push(L); else sorts.push([L]) } const dark = (L) => L[0][2] || L[0][1]
    for (const S of sorts) if (S.length > 5) this.shapes(S[0], S.map((L) => L[0][1] - S[0][0][1]), S.map((L) => dark(L) - dark(S[0]))); else one.push(...S.flat()); if (one.length) this.shapes(one); this.lines(this.list.flat()) }
  shapes(list, more, dark) { let n = 0, a = 0, twin = false; for (const [d] of list) n += d.e.length; const P = new Float32Array(n * 3), N = new Float32Array(n * 3), T = new Float32Array(n * 3), Q = new Float32Array(n * 2), E = new Float32Array(n), S = new Float32Array(n).fill(0.35), B = new Float32Array(n), W = new Float32Array(n); for (const [d, bone, q] of list) { const e = a + d.e.length; P.set(d.p, a * 3); N.set(d.n, a * 3); T.set(d.t, a * 3); Q.set(d.u, a * 2); E.set(d.e, a); B.fill(bone, a, e); W.fill(q || bone, a, e); twin ||= !!q; a = e }
    const A = Object.fromEntries([['position', P, 3], ['normal', N, 3], ['uv', Q, 2], ['tint', T, 3], ['edge', E, 1], ['sd', S, 1]].map(([k, v, c]) => [k, lets(new THREE.BufferAttribute(v, c))])), shape = (B, more) => { const g = more ? new THREE.InstancedBufferGeometry() : new THREE.BufferGeometry(); for (const k in A) g.setAttribute(k, A[k]); g.setAttribute('bn', lets(new THREE.BufferAttribute(B, 1))); if (more) { g.setAttribute('bo', new THREE.InstancedBufferAttribute(new Float32Array(more), 1)); g.instanceCount = more.length } g.boundingSphere = new THREE.Sphere(); const m = new THREE.Mesh(g, paper()); m.frustumCulled = false; scene.add(m); return m }
    const m = shape(B, more); m.layers.enable(2); m.layers.enable(3); this.made.push([m, 0]); if (twin) { const d = shape(W, dark); d.layers.set(1); this.made.push([d, 1]) } else m.layers.enable(1) }
  lines(list) { let l = 0, b = 0; for (const [d] of list) l += d.l.length; const I = new Float32Array(l * 15); for (const [d, bone] of list) for (const q of d.l) { I.set(q, b * 15); I[b * 15 + 13] *= 1.25; I[b * 15 + 14] = bone; b++ }
    const e = new THREE.InstancedBufferGeometry(), v = [], x = [], K = 5; for (let i = 0; i <= K; i++) { v.push(i / K, -1, 0, i / K, 1, 0); if (i) x.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2, i * 2 - 1, i * 2 + 1) } e.setAttribute('position', new THREE.BufferAttribute(new Float32Array(v), 3)); e.setIndex(x); const f = lets(new THREE.InstancedInterleavedBuffer(I, 15)); for (const [k, c, o] of [['A', 3, 0], ['B', 3, 3], ['n1', 3, 6], ['n2', 3, 9], ['c', 2, 12], ['bn', 1, 14]]) e.setAttribute(k, new THREE.InterleavedBufferAttribute(f, c, o)); e.instanceCount = l; e.boundingSphere = new THREE.Sphere(); const w = new THREE.Mesh(e, this.pen0); w.frustumCulled = false; w.renderOrder = 5; w.layers.enable(3); scene.add(w); this.made.push([w, 1]) }
  gone() { for (const [m] of this.made ?? []) { scene.remove(m); m.geometry.dispose() } this.made = null }
  // near: with the pen, and with a shadow
  show(on, near = on) { if (on) { this.away = 0; if (!this.made) this.make() } else if (!this.made || ++this.away > 2400) { if (this.made) this.gone(); return } for (const [m, close] of this.made) m.visible = on && (near || !close) }
}
