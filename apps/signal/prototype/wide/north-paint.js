// The floor that keeps who struck what: every blow is a brush stroke in the colour of whoever struck it. Drawn on the chip into one picture (1024 across), counted beside it in squares of half a metre
import { THREE, U } from './kit.js'
import { STAGE } from './north-places.js'
import { quarter } from './north-tear.js'
const N = 1024, S = STAGE.w + 2, G = 92, Q = S / G, KIND = { cut: 0, splash: 1, fall: 2, fling: 3, smear: 4 }, { sin, cos, abs, hypot, atan2, floor, ceil, max, min } = Math
// where a stroke leaves colour, in its own measure (l across, f ahead, both -1..1): the same shapes as the brush below, without its hairs
const HOLDS = [(l, f) => { const R = hypot(l, f + 0.62), g = atan2(l, f + 0.62); return abs(R - 1.12) < 0.2 && g > -1 && g < 0.7 }, (l, f) => hypot(l, f) < 0.62, (l, f) => hypot(l, f) < 0.72, (l, f) => { const u = (f + 1) / 2; return u < 0.72 && abs(l) < 0.16 + 0.62 * u }, (l, f) => abs(l) < 0.86 && abs(f) < 1]
const WHERE = (() => { const w = new Int8Array(G * G); for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) { const X = (i + 0.5) * Q - S / 2, Z = (j + 0.5) * Q - S / 2; w[j * G + i] = max(abs(X), abs(Z)) > STAGE.w / 2 ? 9 : quarter(X, Z) } return w })()
export class Paint {
  constructor() {
    this.t = new THREE.WebGLRenderTarget(N, N, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, anisotropy: 8 }); this.scene = new THREE.Scene(); this.cam = new THREE.OrthographicCamera(-S / 2, S / 2, S / 2, -S / 2, 0, 2); this.cam.position.z = 1; this.wait = []; this.cells = new Uint8Array(G * G); this.who = [null]; this.clean = true; this.age = 0
    this.m = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, blending: THREE.NoBlending, uniforms: { uNoise: U.uNoise, uC: { value: new THREE.Color() }, uK: { value: new THREE.Vector4() } }, vertexShader: 'varying vec2 v;void main(){ v=position.xy; gl_Position=projectionMatrix*viewMatrix*modelMatrix*vec4(position,1.); }',
      // k: kind, chance, how far along, how dry. A cut is a brush pulled round in a bow, thick where it begins, torn into hairs where it ends; a splash is thrown on, away from the blow; a fling flies on from the blow in rays; a smear is somebody dragged through it
      fragmentShader: `precision highp float;uniform sampler2D uNoise;uniform vec3 uC;uniform vec4 uK;varying vec2 v;
float n4(vec2 p){ return texture2D(uNoise,p/256.).r; }
void main(){ float a=0.; vec2 o=vec2(uK.y*97.,uK.y*41.);
 if(uK.x<.5){ vec2 p=v-vec2(0.,-.62); float R=length(p),g=atan(p.x,p.y),u=(g+1.05)/2.1; float w=.23*smoothstep(0.,.12,u)*(1.-.55*u),hair=n4(vec2(R*150.,u*5.)+o),dry=smoothstep(.45,1.,u); float d=abs(R-1.12-.05*sin(u*5.+uK.y*9.))-w-(n4(vec2(u*30.,3.)+o)-.5)*.07; if(u>0.&&u<1.02&&d<0.&&hair>dry*.62) a=1.; vec2 q=fract(v*4.+o)-.5; if(length(q)<.11*n4(floor(v*4.+o)*17.)&&n4(floor(v*4.+o)*31.)>.70&&abs(R-1.15)<.5&&u>.3&&u<1.1) a=1.; }
 else if(uK.x>3.5){ float e=abs(v.x)+(n4(vec2(v.y*3.+uK.z*2.,uK.y*50.))-.5)*.16,h=n4(vec2(v.x*26.+uK.y*60.,(v.y+uK.z)*2.2)); if(e<.92&&h>.18+uK.w*.55) a=1.; }
 else if(uK.x>2.5){ float u=(v.y+1.)*.5,w=.12+.80*u,s=v.x/w,r=n4(vec2(s*13.+uK.y*80.,uK.y*33.)),l=.22+.95*r*(1.-.45*abs(s)); float th=.62-.55*u+.4*n4(vec2(s*50.,u*9.)+o); if(abs(s)<1.&&u<l&&th>.28) a=1.; vec2 c=vec2(s*5.,u*9.)+o,i=floor(c),q=fract(c)-.5; float h=n4(i*13.); if(abs(s)<1.05&&u>.35&&h>.62&&length(q)<(h-.55)*(1.5-u)) a=1.; }
 else { float R=length(v),g=atan(v.x,v.y); float rays=pow(n4(vec2(g*9.,uK.y*50.)),2.2)*.75+n4(vec2(g*3.,uK.y*70.))*.42; float lean=.22*max(0.,v.y); if(R<.30+rays*.62+lean*.4) a=1.; vec2 c=v*5.+o,i=floor(c),q=fract(c)-.5; float h=n4(i*13.); if(h>.60&&length(q)<(h-.55)*.75&&R<.97) a=1.; }
 if(a<.5) discard; gl_FragColor=vec4(uC,1.); }` })); this.m.frustumCulled = false; this.scene.add(this.m) }
  // size: half its width; long: half its length, if that is another; run, dry: for smears
  add(c, x, z, yaw = 0, size = 1.6, kind = 'cut', long = size, run = 0, dry = 0) { const X = x - STAGE.x, Z = z - STAGE.z, k = KIND[kind] ?? 1; if (max(abs(X), abs(Z)) > S / 2 + long) return; this.wait.push([c, X, Z, yaw, size, long, k, run, dry]); if (this.wait.length > 90) this.wait.shift(); this.age++
    const id = c.map((v) => v.toFixed(2)) + ''; let w = this.who.findIndex((q) => q?.id === id); if (w < 0) w = this.who.push({ id, c }) - 1; const s = sin(yaw), e = cos(yaw), R = max(size, long) * 1.1, on = HOLDS[k], at = (v) => (v + S / 2) / Q; for (let j = max(0, floor(at(Z - R))); j <= min(G - 1, ceil(at(Z + R))); j++) for (let i = max(0, floor(at(X - R))); i <= min(G - 1, ceil(at(X + R))); i++) { const a = (i + 0.5) * Q - S / 2 - X, b = (j + 0.5) * Q - S / 2 - Z; if (on((a * e - b * s) / size, (a * s + b * e) / long)) this.cells[j * G + i] = w } }
  // whose colour lies there
  at(x, z) { const i = floor((x - STAGE.x + S / 2) / Q), j = floor((z - STAGE.z + S / 2) / Q); return i < 0 || j < 0 || i >= G || j >= G ? null : this.who[this.cells[j * G + i]]?.c ?? null }
  // how much of the paper that is left is whose, 0..1, most first: [{ c, k }]. gone: the corners torn away
  share(gone = []) { const key = this.age + '/' + gone; if (this.key === key) return this.said; this.key = key; const n = this.who.map(() => 0); let all = 0; for (let i = 0; i < G * G; i++) { const q = WHERE[i]; if (q === 9 || q >= 0 && gone.includes(q)) continue; all++; n[this.cells[i]]++ } return (this.said = this.who.map((q, i) => q && { c: q.c, k: n[i] / all }).filter(Boolean).sort((a, b) => b.k - a.k)) }
  clear() { this.wait = []; this.cells.fill(0); this.who = [null]; this.clean = true; this.age++ }
  // all that waits, before the picture. The one who draws the land sets its own target before each pass
  draw(R) { if (!this.clean && !this.wait.length) return; const was = R.getRenderTarget(), c = R.getClearColor(new THREE.Color()), a = R.getClearAlpha(), auto = R.autoClear; R.autoClear = false; R.setRenderTarget(this.t); if (this.clean) { R.setClearColor(0, 0); R.clear(); this.clean = false }
    for (const [c, X, Z, yaw, size, long, kind, run, dry] of this.wait) { const u = this.m.material.uniforms; u.uC.value.setRGB(...c); u.uK.value.set(kind, kind === 4 ? 0.37 : Math.random(), run, dry); this.m.position.set(X, -Z, 0); this.m.rotation.z = yaw + Math.PI; this.m.scale.set(size, long, 1); this.m.updateMatrixWorld(); R.render(this.scene, this.cam) } this.wait = []; R.setRenderTarget(was); R.setClearColor(c, a); R.autoClear = auto }
}
