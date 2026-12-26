// The great mask sends back whoever was beaten, as a shadow: the same figure cut out of ink, by day and by night, with a thin line of paper round it and eyes of bone. It comes out of the floor and goes in shreds
//   new FIGURES['shadow:plumb'](F) after `await ready('shadow:plumb')`, show() as ever; .fade 0 whole .. 1 gone
import { THREE, M } from '../scene.js'
const swap = (s, a, b) => { if (!s.includes(a)) throw new Error('shadow: ' + a); return s.replace(a, b) }, END = 'gl_FragColor=vec4(air(z_,vW),1.);'
const BONE = { value: new THREE.Color(0.95, 0.90, 0.80) } // the pen, turned round: white on black
const torn = 'uniform float uFade;\n', gone = 'if(uFade>0.&&smoothstep(.30,.70,N4(gl_FragCoord.xy/uDpr*.045).r)*.96+.02<uFade) discard; '
const ink = (s) => torn + swap(s, END, gone + 'float tn=1.-abs(dot(normalize(vN),normalize(cameraPosition-vW))); z_=mix(vec3(.032,.026,.055),vec3(1.,.96,.88)*(1.-.35*uNight),smoothstep(.80,.86,tn+wob*.5)); ' + END)
const eye = (s) => torn + swap(s, END, gone + 'z_=vec3(1.,.97,.9); ' + END)
export const shadowed = (G) => { const f = { value: 0 }, of = new Map(), as = (m, how) => { if (!of.has(m)) of.set(m, new THREE.ShaderMaterial({ uniforms: { ...m.uniforms, uFade: f }, vertexShader: m.vertexShader, fragmentShader: how(m.fragmentShader), side: m.side })); return of.get(m) }; G.traverse((o) => { const m = o.material; if (m === M.gear || m === M.plain || m === M.cloth) o.material = as(m, ink); else if (m === M.glow) o.material = as(m, eye); else if (m?.uniforms?.uInkC && m.uniforms.uRes) { if (!of.has(m)) { const q = m.clone(); q.uniforms = { ...m.uniforms, uInkC: BONE }; of.set(m, q) } o.material = of.get(m) } }); return f }
