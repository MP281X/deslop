// The signal box: halfway down the stairs, over the tracks, open to the whole hall. Eight plates in its floor are eight levers: whoever steps on one sounds a note, lifts an arm on the roof and lights a lamp.
// All eight alight at once, alone at a run or with friends, and the chest at its end is unlocked
import { Frame, beam, strut, rail, globe, sign, YEL, IRON, K2, BONE, RED, WOOD } from './station-kit.js'
import { FLOOR, GATE, DECK } from './station-land.js'
const X0 = 516.4, X1 = 525.8, Z0 = -152.9, Z1 = -143.7, Y = (GATE + DECK) / 2, H = 4.7, XM = (X0 + X1) / 2, ZM = (Z0 + Z1) / 2, W = X1 - X0, D = Z1 - Z0
const KEYS = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => [k < 4 ? 518.6 : 521.0, -145.3 - (k < 4 ? k : 7 - k) * 1.95]), KW = 2.1, KD = 1.6, LEVER = (k) => X0 + 1.0 + k * 1.06, KEEP = 9 // beats a lamp stays alight
const CHEST = [524.2, Y, ZM, -Math.PI / 2]
export function box(K) { const f = new Frame(K, XM, Y, ZM), a = W / 2, b = D / 2
  f.box('rwiron', 0, -0.3, 0, W, 0.6, D, { tint: IRON, bevel: 0.03 }).box('plain', 0, -0.12, 0, W + 0.24, 0.2, D + 0.24, { tint: BONE, bevel: 0.05, air: 1 }).box('plain', 0, -0.62, 0, W + 0.1, 0.16, D + 0.1, { tint: YEL, bevel: 0.03, air: 1 })
  // what it stands on: four legs beside the third track
  for (const x of [517.6, 525.2]) for (const z of [-1, 1]) { const q = x - XM, e = z * (b - 0.6), d = FLOOR - Y; f.tube('plain', [[q, d, e], [q, -0.5, e]], 0.26, { tint: IRON, n: 8 }).tube('plain', [[q, d + 0.3, e], [q, d + 2.3, e]], 0.31, { tint: YEL, n: 8, air: 1 }).box('plain', q, d + 0.2, e, 1.1, 0.4, 1.1, { tint: BONE, bevel: 0.06 }) }
  for (const y of [-9, -18]) { for (const z of [-1, 1]) beam(f, [517.6 - XM, y, z * (b - 0.6)], [525.2 - XM, y, z * (b - 0.6)], 0.34, 0.5, { under: YEL }); for (const x of [517.6, 525.2]) strut(f, [x - XM, y, -b + 0.6], [x - XM, y + 8, b - 0.6], 0.09) }
  // corners, a low wall with a sill all round, open towards the stairs; the roof
  for (const x of [-1, 1]) for (const z of [-1, 1]) f.box('plain', x * (a - 0.18), H / 2, z * (b - 0.18), 0.32, H, 0.32, { tint: YEL, bevel: 0.04 })
  for (const [x, z, w, d] of [[0, -b + 0.18, W - 0.6, 0.3], [0, b - 0.18, W - 0.6, 0.3], [a - 0.18, 0, 0.3, D - 0.6]]) f.box('rwbrick', x, 0.42, z, w, 0.84, d, { tint: [0.8, 0.74, 0.74], bevel: 0.03 }).box('plain', x, 0.9, z, w + 0.1, 0.13, d + 0.2, { tint: BONE, bevel: 0.03 })
  for (const s of [-1, 1]) rail(f, [-a + 0.15, 0, s * (b - 0.2)], [-a + 0.15, 0, s * 2.15], 1.0, 2)
  f.box('rwiron', 0, H + 0.12, 0, W + 1.0, 0.26, D + 1.0, { tint: IRON, bevel: 0.04 }).box('plain', 0, H - 0.12, 0, W + 0.5, 0.26, D + 0.5, { tint: K2, bevel: 0.03, air: 1 }).box('plain', 0, H + 0.28, 0, W + 1.16, 0.12, D + 1.16, { tint: YEL, bevel: 0.03, air: 1 })
  for (const z of [-1.6, 1.6]) globe(f, 1.2, H - 0.8, z, 0.26, { light: z > 0 ? 1 : 0 }); K.light(XM, Y + 3.2, ZM, '#ffc46a')
  for (let i = 0; i < 8; i++) f.box('plain', (i - 3.5) * W / 8, 0.012, 0, W / 8 - 0.05, 0.03, D - 0.5, { tint: WOOD.map((v) => v * (i % 3 ? 1.1 : 0.98)), bevel: 0.01, air: 1 })
  // the frames the plates lie in, the bed of the levers, a mast for each arm
  for (const [x, z] of KEYS) f.box('plain', x - XM, 0.02, z - ZM, KW + 0.16, 0.05, KD + 0.16, { tint: K2, bevel: 0.01, air: 1 })
  f.box('plain', 0, 1.06, -b + 0.2, W - 1.0, 0.22, 0.46, { tint: IRON, bevel: 0.03, air: 1 }).box('plain', 0, H - 0.6, -b + 0.18, W - 0.7, 0.72, 0.24, { tint: K2, bevel: 0.03, air: 1 })
  for (let k = 0; k < 8; k++) f.tube('plain', [[LEVER(k) - XM, H + 0.3, -b - 0.2], [LEVER(k) - XM, H + 1.9, -b - 0.2]], 0.05, { tint: BONE, n: 6, air: 1 })
  sign(f, 'arrow', a - 0.5, 3.4, 0, 0.9, { ry: -Math.PI / 2, rz: -Math.PI / 2 }); void RED; K.chests.push([...CHEST, 1]) }
// ---- plates, levers, lamps and arms: one drawing, eight numbers. Who stands where is the same for all friends, so nobody has to tell anybody
export function signals({ THREE, U, COMMON, scene, things, own }) { const on = new Float32Array(8), at = new Float32Array(8).fill(-99), down = new Uint8Array(8), A = [], B = []; let done = -99
  KEYS.forEach(([x, z], k) => { A.push(x, Y + 0.09, z, k, LEVER(k), Y + 1.15, Z0 + 0.2, k, LEVER(k), Y + H - 0.6, Z0 + 0.18, k, LEVER(k), Y + H + 1.75, Z0 - 0.24, k); B.push(KW, 0.12, KD, 0, 0.1, 1.15, 0.1, 1, 0.56, 0.46, 0.4, 2, 0.98, 0.3, 0.06, 3) })
  const box = new THREE.BoxGeometry(1, 1, 1), g = new THREE.InstancedBufferGeometry(); g.index = box.index; for (const n of ['position', 'normal']) g.setAttribute(n, box.attributes[n]); g.setAttribute('a', new THREE.InstancedBufferAttribute(new Float32Array(A), 4)); g.setAttribute('b', new THREE.InstancedBufferAttribute(new Float32Array(B), 4)); g.instanceCount = 32
  const m = new THREE.Mesh(g, new THREE.ShaderMaterial({ uniforms: { ...U, uOn: { value: on } }, vertexShader: 'attribute vec4 a,b;uniform float uOn[8];varying vec3 vW,vN,vP;varying float vO,vT;void main(){ float o=uOn[int(a.w+.5)]; vec3 p=position,n=normal; vP=position; vO=o; vT=b.w; if(b.w>.5&&b.w<1.5) p.y+=.5; if(b.w>2.5) p.x+=.42; p*=b.xyz; float u=smoothstep(0.,.15,o); if(b.w<.5) p.y-=.07*u; else if(b.w<1.5){ float r=mix(-.45,.45,u),c=cos(r),s=sin(r); p.yz=mat2(c,s,-s,c)*p.yz; n.yz=mat2(c,s,-s,c)*n.yz; } else if(b.w>2.5){ float r=.85*u,c=cos(r),s=sin(r); p.xy=mat2(c,s,-s,c)*p.xy; n.xy=mat2(c,s,-s,c)*n.xy; } vW=a.xyz+p; vN=n; gl_Position=projectionMatrix*viewMatrix*vec4(vW,1.); }',
    fragmentShader: COMMON + 'varying vec3 vW,vN,vP;varying float vO,vT;void main(){ vec3 n=normalize(vN),Y=vec3(1.,.78,.30),al=vT<.5?vec3(1.,.96,.88):vT<1.5?(vP.y>.28?vec3(.9,.6,.06):vec3(.4,.36,.47)):vT<2.5?vec3(.24,.2,.26):(vP.x>.3&&vP.x<.42?vec3(.16,.14,.2):vec3(.9,.6,.06)); if(vT<.5&&max(abs(vP.x),abs(vP.z))>.44) al*=.72; vec3 c=lit(vW,n,al,.3,0.); float l=vO>0.?.55+.45*vO:0.; if(vT<.5) c=mix(c,Y*1.05,l*.8*step(max(abs(vP.x),abs(vP.z)),.40)); else if(vT>1.5&&vT<2.5) c=mix(c,Y*1.15,l); gl_FragColor=vec4(air(style(c,vW),vW),.8); }' }))
  put(m, scene, 'ssignals'); m.frustumCulled = true; g.boundingSphere = new THREE.Sphere(new THREE.Vector3(XM, Y + 3, ZM), 9)
  const say = (n, me, k = 1, wait = 0) => { const S = window.play?.fight?.sound, d = Math.hypot(me.x - XM, me.y - Y, me.z - ZM); if (S?.A && d < 60) S.play(n, k * (1 - d / 60) ** 2, 0, S.A.currentTime + wait) }
  each(things, (t) => { const p = window.play, me = p?.me; if (!me || Math.hypot(me.x - XM, me.z - ZM) > 120) return; const all = [me, ...(p.fight?.mates ?? []).map((q) => q.m)]; let n = 0
    for (let k = 0; k < 8; k++) { const [x, z] = KEYS[k], is = all.some((q) => Math.abs(q.x - x) < KW / 2 && Math.abs(q.z - z) < KD / 2 && Math.abs(q.y - Y) < 0.35); if (is && !down[k]) say('rw_key' + k, me); down[k] = is ? 1 : 0; if (is) at[k] = t; const u = Math.max(done + 16, at[k] + KEEP) - t; on[k] = u <= 0 ? 0 : Math.min(1, u / 2); if (u > 0) n++ }
    if (n < 8 || t - done < 17) return; done = t; say('rw_whistle', me); for (let k = 0; k < 8; k++) say('rw_key' + k, me, 0.8, 0.25 + k * 0.125); const S = p.fight?.finds?.S, c = S?.props.find((c) => c.kind === 'chest' && c.night && !c.open && Math.hypot(c.x - CHEST[0], c.z - CHEST[2]) < 1); if (c) { c.gone = true; S.props.push(new c.constructor(S, { x: c.x, y: c.y, z: c.z, yaw: c.yaw })) } // the dark chest becomes a red one
  })
  void own }
import { each, put } from './station-live.js'
