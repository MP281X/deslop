// What grows and what lies about: blades in the joints, leaves on trees, on the floor and in the air, smoke from the vents, wind.
import {Array, Number, Predicate, Struct, Tuple} from 'effect'

import {WORDS} from './words.ts'
import {WORLD_GLSL} from './world.ts'

import {HALF} from '#places/place.ts'
import type {Ground} from '#places/place.ts'
import type {Crown, Tuft, Vine} from '#places/town.ts'
import type {Vec3} from '#rules/math.ts'
import {Chance} from '#shape/chance.ts'

const NO_CROWN: Crown = [0, 0, 0, 0]
const NO_VINE: Vine = [0, 0, 0, 0]
// How one leaf flies, sways and is kicked up: the picture and its shadow share it.
// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- GLSL source: its figures are shader code, not interface text.
const LEAF_BODY = `
vec3 leaf(out vec3 n,out float by){
  bool fly=b.y>2.;
  vec4 A=a;
  if(b.y>.99&&a.y<.05){
    vec2 of=a.xz-uMe.xz;
    float od=length(of),up=smoothstep(1.15,.2,od)*uGo*step(abs(uMe.y),.7);
    A.xz+=of/max(od,.05)*up*.45+vec2(sin(uT*7.+b.w*30.),cos(uT*6.+b.w*20.))*up*.12;
    A.y+=up*(.12+.55*b.w)*(.6+.4*sin(uT*9.+b.w*40.));
  }
  by=fly?.2:b.y;
  if(fly){
    float T=uT*(.35+.25*b.w)+a.y;
    A.y=7.-mod(T,7.);
    A.x=mod(a.x+uT*.75+sin(T*2.+b.x)*.5+18.,36.)-18.;
    A.z+=cos(T*1.6+b.x)*.5;
  }
  float q=sqrt(max(0.,1.-by*by)),sp=fly?uT*(2.+b.w*2.):0.;
  n=normalize(vec3(cos(b.x+sp)*q,by+.25+(fly?sin(sp*1.3):0.),sin(b.x+sp)*q));
  vec3 s=normalize(cross(vec3(0.,1.,.01),n)),t=cross(n,s);
  float g=sin(uT*2.+a.x*2.+b.w*6.)*.25,c=cos(b.z+g),k=sin(b.z+g);
  return A.xyz+(s*(position.x*c-position.y*k)+t*(position.x*k+position.y*c)+n*position.z)*a.w;
}
`

// One blade: three bands that narrow to a tip.
const BLADE = {
	points: [
		-1, 0, 0, 1, 0, 0, -0.8, 0.4, 0, -0.8, 0.4, 0, 1, 0, 0, 0.8, 0.4, 0, -0.8, 0.4, 0, 0.8, 0.4, 0, -0.45, 0.75, 0,
		-0.45, 0.75, 0, 0.8, 0.4, 0, 0.45, 0.75, 0, -0.45, 0.75, 0, 0.45, 0.75, 0, 0, 1, 0
	],
	size: 3
}

// The rim of one leaf, its stalk first.
const LEAF_CORNERS: readonly Vec3[] = [
	[-1, 0, 0],
	[-0.3, 0.46, 0.1],
	[0.35, 0.34, 0.06],
	[1.15, 0, -0.1],
	[0.35, -0.34, 0.06],
	[-0.3, -0.46, 0.1]
]

// Two triangles over a square.
const SQUARE = {points: [-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1], size: 2}

const TAU = Math.PI * 2

const SCATTER_IN = `${WORLD_GLSL}
layout(location=0) in vec3 position;
layout(location=1) in vec4 a;
layout(location=2) in vec4 b;
out vec3 vW,vN;
out float vY,vR;
`

export const BLADE_VS = `${SCATTER_IN}
void main(){
  float y=position.y,g=sin(uT*1.6+a.x*.9+a.z*.7)*.5+sin(uT*3.3+a.x*2.+b.w*6.)*.2;
  vec3 p=a.xyz;
  p+=normalize(cross(vec3(0.,1.,0.),uEye-p))*position.x*max(b.z,.0011*length(uEye-p));
  vec2 l=vec2(cos(b.x),sin(b.x))*b.y+vec2(.5,.1)*g*.5,of=p.xz-uMe.xz;
  float od=length(of),by=smoothstep(.95,.15,od)*(.55+.45*uGo);
  l=mix(l,of/max(od,.05)*1.5,by);
  p.xz+=l*y*y*a.w;
  p.y+=y*a.w*(1.-.25*y*b.y)-by*y*a.w*.45;
  vW=p; vY=y; vR=b.w; vN=normalize(vec3(-l.x*.4,1.,-l.y*.4));
  gl_Position=uView*vec4(p,1.);
}`

// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- GLSL source: its figures are shader code, not interface text.
export const BLADE_FS = `${WORDS}
in vec3 vW,vN;
in float vY,vR;
out vec4 o;
const vec3 G0=vec3(.173,.275,.196),G1=vec3(.392,.533,.235),G2=vec3(.824,.800,.384);
void main(){
  float s=mix(sunAt(vW+vec3(0.,.05,0.)),.45,uRain),bl=N4(vW.xz*5.).r;
  vec3 c=mix(G0*.75,G0,smoothstep(0.,.25,vY));
  c=mix(c,G1*(.82+.4*bl),smoothstep(.15,.65,vY));
  c=mix(c,mix(G1*1.35,G2,.55),smoothstep(.55,1.,vY)*(.25+.75*s));
  if(vR>.965) c=mix(c,vec3(1.,.45,.16),smoothstep(.72,.76,vY));
  else if(vR>.94) c=mix(c,vec3(1.,.96,.86),smoothstep(.76,.80,vY));
  c*=mix(uShade*1.7,uSunC,s*.85+.15);
  c+=G2*uSunC*pow(max(dot(normalize(vW-uEye),uSun)*.5+.5,0.),4.)*vY*s*.5;
  if(uNight>0.) for(int i=0;i<3;i++){ vec3 d; float e=lamp(i,vW,vN,d); c+=(c+.04)*uLampC[i].rgb*e*uNight*3.; }
  field(vW);
  o=vec4(air(style(c,vW),vW),0.);
}`

export const LEAF_VS = `${SCATTER_IN}${LEAF_BODY}
void main(){ vW=leaf(vN,vY); vR=b.w; gl_Position=uView*vec4(vW,1.); }`

export const LEAF_SHADOW_VS = `${WORLD_GLSL}
layout(location=0) in vec3 position;
layout(location=1) in vec4 a;
layout(location=2) in vec4 b;
uniform mat4 uFrom;
${LEAF_BODY}
void main(){ vec3 n; float by; vec3 p=leaf(n,by); gl_Position=b.y>2.?vec4(2.,2.,2.,1.):uFrom*vec4(p,1.); }`

// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- GLSL source: its figures are shader code, not interface text.
export const LEAF_FS = `${WORDS}
in vec3 vW,vN;
in float vY,vR;
out vec4 o;
const vec3 L0=vec3(.478,.118,.094),L1=vec3(.910,.263,.110),L2=vec3(1.,.627,.290);
void main(){
  float k=dot(normalize(vN),uSun)*.6+vY*.35+(vR-.5)*.5,s=mix(sunAt(vW+vN*.25),.4,uRain),kf=max(fwidth(k),.02);
  vec3 c=mix(L0,L1,smoothstep(-.02-kf,-.02+kf,k));
  c=mix(c,L2,smoothstep(.42-kf,.42+kf,k)*smoothstep(.3,.5,s));
  c*=mix(uShade*1.45,uSunC,.30+.70*s);
  c+=L1*uSunC*pow(max(dot(normalize(vW-uEye),uSun)*.5+.5,0.),4.)*s*.45;
  if(uNight>0.) for(int i=0;i<3;i++){ vec3 d; float e=lamp(i,vW,normalize(vN),d); c+=(c+.03)*uLampC[i].rgb*e*uNight*3.5; }
  field(vW);
  o=vec4(air(style(c,vW),vW),0.);
}`

export const PUFF_VS = `${WORLD_GLSL}
layout(location=0) in vec2 position;
layout(location=1) in vec4 a;
out vec2 v;
out float k,j;
out vec3 vW;
void main(){
  k=fract(uT*.16+a.w); j=a.w*24.;
  vec3 p=a.xyz+vec3(sin(k*5.+j)*.12+k*k*.9,k*1.9,k*.15),f=normalize(uEye-p),s=normalize(cross(vec3(0.,1.,0.),f));
  p+=(s*position.x+cross(f,s)*position.y)*mix(.07,.42,sqrt(k));
  v=position; vW=p;
  gl_Position=uView*vec4(p,1.);
}`

export const PUFF_FS = `${WORDS}
in vec2 v;
in float k,j;
in vec3 vW;
out vec4 o;
void main(){
  float d=length(v)+(N4(v*9.+j*13.+uT*1.5).r-.5)*.55+(N4(v*3.+j*7.).g-.5)*.4,cut=mix(.72,.10,smoothstep(.45,1.,k));
  float f=max(fwidth(d),.01),here=smoothstep(cut+f,cut-f,d),rim=smoothstep(cut-.13-f,cut-.13+f,d);
  vec3 c=mix(uC1,uC0,step(0.,v.y*.6+v.x*-.5+.15));
  field(vW);
  o=vec4(style(mix(c,uInkC,rim*.55),vW),here*mix(.78,.30,k));
}`

export const WIND_VS = `${WORLD_GLSL}
layout(location=0) in vec2 position;
layout(location=1) in vec4 a;
out vec2 v;
out float k;
void main(){
  float t=fract(uT*.10+a.x),x=mix(-17.,15.,t)+position.x*3.4;
  vec3 p=vec3(x,a.y+sin(x*.7+a.w*9.)*.35+position.y*.016*sin(position.x*3.14),a.z+cos(x*.4+a.w*5.)*.8);
  v=position; k=smoothstep(0.,.2,t)*smoothstep(1.,.8,t);
  gl_Position=uView*vec4(p,1.);
}`

export const WIND_FS = `${WORLD_GLSL}
in vec2 v;
in float k;
out vec4 o;
void main(){ o=vec4(uSunC*1.1,k*.55*sin(v.x*3.14)); }`

// One small shape, drawn many times.
export class Many {
	private readonly gl: WebGL2RenderingContext
	private readonly vao: WebGLVertexArrayObject
	private readonly buffers: readonly WebGLBuffer[]
	private readonly corners: number
	private readonly n: number
	private readonly spots: Float32Array<ArrayBuffer>
	private readonly loose: readonly (readonly [at: number, x: number, y: number, z: number])[]

	constructor(
		gl: WebGL2RenderingContext,
		shape: {readonly points: readonly number[]; readonly size: number},
		lists: readonly (readonly (readonly number[])[])[]
	) {
		this.gl = gl
		this.corners = shape.points.length / shape.size
		this.n = lists[0]?.length ?? 0
		this.spots = new Float32Array(Array.flatten(lists[0] ?? []))
		// What lies on the stones of the square; what flies has a second number of its own.
		this.loose = Array.flatMap(lists[0] ?? [], (spot, i) => {
			const [x = 0, y = 0, z = 0] = spot
			if (Math.abs(x) > HALF || Math.abs(z) > HALF || y > 0.1 || (lists[1]?.[i]?.[1] ?? 0) > 2) return []
			return [Tuple.make(Number.increment(i * 4), x, y, z)]
		})
		this.vao = gl.createVertexArray()
		gl.bindVertexArray(this.vao)
		function load(values: readonly number[], spot: number, size: number) {
			const buffer = gl.createBuffer()
			gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
			gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(values), gl.STATIC_DRAW)
			gl.enableVertexAttribArray(spot)
			gl.vertexAttribPointer(spot, size, gl.FLOAT, false, 0, 0)
			return buffer
		}
		this.buffers = [
			load(shape.points, 0, shape.size),
			...Array.map(lists, (list, i) => {
				const buffer = load(Array.flatten(list), Number.increment(i), 4)
				gl.vertexAttribDivisor(Number.increment(i), 1)
				return buffer
			})
		]
	}

	// The stones moved: what lies on them goes with them.
	follow(ground: Ground) {
		for (const one of this.loose) {
			this.spots[one[0]] = one[2] + ground.at(one[1], one[3])
		}
		if (Predicate.isUndefined(this.buffers[1])) return
		this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.buffers[1])
		this.gl.bufferSubData(this.gl.ARRAY_BUFFER, 0, this.spots)
	}

	draw() {
		if (this.n === 0) return
		this.gl.bindVertexArray(this.vao)
		this.gl.drawArraysInstanced(this.gl.TRIANGLES, 0, this.corners, this.n)
	}

	dispose() {
		this.gl.deleteVertexArray(this.vao)
		Array.forEach(this.buffers, buffer => {
			this.gl.deleteBuffer(buffer)
		})
	}
}

const LEAF = {points: Array.flatMap([0, 1, 5, 1, 2, 5, 2, 4, 5, 2, 3, 4], i => LEAF_CORNERS[i] ?? [0, 0, 0]), size: 3}

const RIBBON = {
	points: Array.flatMap(Array.range(0, 19), i => {
		const a = i / 20
		const b = Number.increment(i) / 20
		return [a, -1, a, 1, b, -1, b, -1, a, 1, b, 1]
	}),
	size: 2
}

export function blades(gl: WebGL2RenderingContext, tufts: readonly Tuft[]) {
	const c = new Chance(5)
	const all = Array.flatMap(tufts, tuft =>
		Array.makeBy(tuft[5], () => {
			const t = c.r(0, TAU)
			const q = Math.sqrt(c.r())
			const x = tuft[0] + Math.cos(t) * tuft[3] * q
			const clump = 0.65 + 0.5 * Math.sin(x * 5.1 + tuft[2]) * Math.sin(Number.increment(x * 2.3))
			const tall = c.r(0.2, 0.58) * (1.15 - q * 0.4) * tuft[6] * clump * (c.r() < 0.06 ? 1.5 : 1)
			return {
				a: [x, tuft[1], tuft[2] + Math.sin(t) * tuft[4] * q, tall],
				b: [c.r(0, TAU), c.r(0.25, 1.1), c.r(0.011, 0.024), c.r()]
			}
		})
	)
	return new Many(gl, BLADE, [Array.map(all, Struct.get('a')), Array.map(all, Struct.get('b'))])
}

export type Litter = {
	readonly crowns: readonly Crown[]
	// Where leaves lie: a middle, half a width and depth, how many.
	readonly heaps: readonly (readonly [x: number, z: number, w: number, d: number, n: number])[]
	readonly vines: readonly Vine[]
}

export function leaves(gl: WebGL2RenderingContext, litter: Litter) {
	const c = new Chance(8)
	const crowns = Array.makeBy(5200, () => {
		const crown = litter.crowns[Math.floor(c.r() ** 1.35 * litter.crowns.length)] ?? NO_CROWN
		const t = c.r(0, TAU)
		const u = c.r(-0.8, 1)
		const q = Math.sqrt(1 - u * u)
		const k = crown[3] * c.r(0.72, 1.06)
		return {
			a: [crown[0] + Math.cos(t) * q * k, crown[1] + u * k * 0.8, crown[2] + Math.sin(t) * q * k, c.r(0.1, 0.21)],
			b: [t + c.r(-0.7, 0.7), u, c.r(0, TAU), c.r()]
		}
	})
	const vines = Array.makeBy(1300, () => {
		const vine = litter.vines[Math.floor(c.r() * litter.vines.length)] ?? NO_VINE
		const u = c.r()
		const k = c.r(0, TAU)
		return {
			a: [
				vine[0] + Math.cos(k) * 0.07,
				vine[1] - u * vine[3],
				vine[2] + Math.sin(k) * 0.07,
				c.r(0.05, 0.1) * (1.2 - u * 0.5)
			],
			b: [k, c.r(-0.2, 0.7), c.r(0, TAU), c.r()]
		}
	})
	const floor = Array.flatMap(litter.heaps, heap =>
		Array.makeBy(heap[4], () => {
			const t = c.r(0, TAU)
			const k = Math.sqrt(c.r())
			return {
				a: [
					heap[0] + Math.cos(t) * heap[2] * k,
					0.02 + c.r(0, 0.012),
					heap[1] + Math.sin(t) * heap[3] * k,
					c.r(0.05, 0.1)
				],
				b: [0, 1, c.r(0, TAU), c.r()]
			}
		})
	)
	const flying = Array.makeBy(420, () => ({
		a: [c.r(-18, 18), c.r(0, 7), c.r(-50, 16), c.r(0.05, 0.085)],
		b: [c.r(0, TAU), 5, c.r(0, TAU), c.r()]
	}))
	const all = [...crowns, ...vines, ...floor, ...flying]
	return new Many(gl, LEAF, [Array.map(all, Struct.get('a')), Array.map(all, Struct.get('b'))])
}

export function puffs(gl: WebGL2RenderingContext, vents: readonly Vec3[]) {
	return new Many(gl, SQUARE, [Array.flatMap(vents, vent => Array.makeBy(8, i => [...vent, i / 8]))])
}

export function wind(gl: WebGL2RenderingContext) {
	const c = new Chance(12)
	return new Many(gl, RIBBON, [Array.makeBy(7, i => [i / 7, c.r(1.4, 5), c.r(-26, 10), c.r()])])
}
