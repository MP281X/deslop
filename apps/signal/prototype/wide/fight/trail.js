// The fleeing one draws a long red cloth over the roofs, from where he was to where he is: whoever looks up knows where to go. It sinks and frays behind him
import { THREE, U, scene } from '../scene.js'
import { clamp, lerp, hyp } from './math.js'
const SEG = 26, KEEP = 3, W = 0.34
export class Trail {
  constructor() { const n = (SEG + 1) * 2 * KEEP, g = new THREE.BufferGeometry(), at = (k) => { const a = new THREE.BufferAttribute(new Float32Array(n * k), k); a.setUsage(THREE.DynamicDrawUsage); return a }; g.setAttribute('position', (this.p = at(3))); g.setAttribute('q', (this.q = at(3))); const I = []; for (let a = 0; a < KEEP; a++) for (let i = 0; i < SEG; i++) { const o = (a * (SEG + 1) + i) * 2; I.push(o, o + 1, o + 2, o + 1, o + 3, o + 2) } g.setIndex(I); this.g = g; this.arcs = []
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ side: THREE.DoubleSide, uniforms: U, vertexShader: 'precision highp float;attribute vec3 q;varying vec3 Q;varying vec3 P;void main(){ Q=q; P=position; gl_Position=projectionMatrix*viewMatrix*vec4(position,1.); }', fragmentShader: `precision highp float;uniform sampler2D uNoise;uniform vec3 uInkC;uniform float uNight;varying vec3 Q,P;
void main(){ float n=texture2D(uNoise,vec2(Q.x*3.1,Q.y*.6+Q.x)/16.).r; float px=max(fwidth(Q.y),.02),e=1.-abs(Q.y)-n*.16; if(n<Q.z*1.1-.05||e<0.) discard; vec3 N=normalize(cross(dFdx(P),dFdy(P))); vec3 c=mix(vec3(.93,.15,.05),vec3(.60,.06,.05),step(.1,sin(Q.x*2.3+n*5.)*.5+N.y*.3)); c*=mix(1.,.92,uNight); c=mix(uInkC,c,smoothstep(.14-px,.14+px,e)); gl_FragColor=vec4(c,1.); }` })); this.mesh.frustumCulled = false; this.mesh.visible = false; scene.add(this.mesh) }
  // a jump begins: { a, b, time, high }
  leaps(j) { this.arcs.push({ ...j, t: 0, long: hyp(j.b[0] - j.a[0], j.b[1] - j.a[1], j.b[2] - j.a[2]) }); if (this.arcs.length > KEEP) this.arcs.shift(); this.ends = 0 }
  // he fights now, or nobody flees: it frays and is gone
  stops() { this.ends ||= 0.001 }
  show(t, dt) { const L = this.arcs; if (!L.length) { this.mesh.visible = false; return } this.mesh.visible = true; if (this.ends) { this.ends += dt / 4; if (this.ends > 1.2) { L.length = 0; this.mesh.visible = false; return } } const { p, q } = this; let o = 0
    L.forEach((j, n) => { j.t += dt; const run = clamp(j.t / j.time), sag = clamp((j.t - j.time) / 1.6), s2 = sag * sag * (3 - 2 * sag), old = Math.max(this.ends ?? 0, L.length - n > 2 ? 0.45 : 0), X = j.b[0] - j.a[0], Z = j.b[2] - j.a[2], l = hyp(X, Z) || 1; j.old = lerp(j.old ?? 0, old, 1 - Math.exp(-3 * dt))
      for (let i = 0; i <= SEG; i++, o += 2) { const u = i / SEG * run, a = 4 * u * (1 - u), d = u * j.long, free = Math.min(1, a * 3), w = free * (0.5 * Math.sin(d * 0.7 - t * 3.1) + 0.25 * Math.sin(d * 1.9 - t * 5.3)), x = j.a[0] + X * u + -Z / l * w * 0.7, z = j.a[2] + Z * u + X / l * w * 0.7, y = lerp(j.a[1], j.b[1], u) + 0.35 + a * (j.high * lerp(1, 0.42, s2) + 0.5) + 0.35 * w, tw = 1.2 * Math.sin(d * 0.5 - t * 1.7) * free, e = W * (i === SEG && run < 1 ? 0.3 : 1), sx = -Z / l * Math.cos(tw) * e, sz = X / l * Math.cos(tw) * e, sy = (Math.sin(tw) + 0.5) * e
        p.setXYZ(o, x + sx, y + sy, z + sz); p.setXYZ(o + 1, x - sx, y - sy, z - sz); q.setXYZ(o, d + n * 7, 1, j.old); q.setXYZ(o + 1, d + n * 7, -1, j.old) } })
    this.g.setDrawRange(0, L.length * SEG * 6); p.needsUpdate = q.needsUpdate = true }
}
