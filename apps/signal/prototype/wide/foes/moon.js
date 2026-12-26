// By night, in the ink, black cloth before a black wall is lost: its edges catch the moon, and eyes stay as bright as by day. Two materials for everybody in this folder
import { THREE, M, scene } from '../scene.js'
const made = new Map(), swap = (s, a, b) => { if (!s.includes(a)) throw new Error('moon: ' + a); return s.replace(a, b) }
const like = (m, f, at = 0) => { const k = (m === M.glow ? 'glow' : 'gear') + at; if (!made.has(k)) made.set(k, new THREE.ShaderMaterial({ uniforms: { ...m.uniforms, uRim: { value: at } }, vertexShader: m.vertexShader, fragmentShader: f(m.fragmentShader), side: m.side })); return made.get(k) }
const END = 'gl_FragColor=vec4(air(z_,vW),1.);'
// dark paint only, and only where it turns away from you: a narrower edge on the giants, whose planes are wide
const edge = (s) => 'uniform float uRim;\n' + swap(s, END, 'if(uNight>0.&&field(vW)<.2){ float dk=smoothstep(.30,.16,dot(z_,vec3(.3,.59,.11))),tn=1.-abs(dot(normalize(vN),normalize(cameraPosition-vW))),up=.5+.5*normalize(vN).y; z_=mix(z_,vec3(.60,.64,1.02),uNight*dk*smoothstep(uRim,uRim+.06,tn+.16*up+wob*.6)); } ' + END)
const bright = (s) => swap(s, END, 'if(uNight>0.&&field(vW)<.2) z_=mix(z_,min(al,vec3(1.)),uNight); ' + END)
export const moonlit = (G, big) => G.traverse((o) => { if (o.material === M.gear) o.material = like(M.gear, edge, big ? 0.72 : 0.5); else if (o.material === M.glow) o.material = like(M.glow, bright) })
// before the first picture, so that the chip learns both with all the others and not when the first enemy comes
export const early = () => { const g = new THREE.BufferGeometry(); for (const k of ['position', 'normal']) g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(9), 3)); for (const k of ['gear', 'glow']) { const m = new THREE.Mesh(g, M[k]); m.visible = false; scene.add(m); moonlit(m) } }
