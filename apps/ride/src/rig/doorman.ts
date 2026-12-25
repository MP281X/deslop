// The Doorman skinned figure: one skinned mesh, one draw call, driven directly from the rules' bones so what you see is what you hit.
import {Array, Number, Option, Tuple} from 'effect'

import {
	DEPTH_FS,
	arcQuat,
	at,
	basisQuat,
	buildCoreRest,
	createRgba32fTexture,
	drawSkinnedColor,
	drawSkinnedShadow,
	eulerQuat,
	fillFloat64,
	forRange,
	mulq,
	nonZero,
	rotVec,
	turnVec,
	uploadRgba32fTexture
} from './figures.ts'
import type {SkinnedMeshGpu} from './figures.ts'

import {FIELD_GLSL, PEN_GLSL} from '#looks/shaders.ts'
import type {LookAssets} from '#looks/shaders.ts'
import type {Mat4, Program, Stage} from '#looks/stage.ts'
import {add, cross, dot, len, lerp, mix, mul, sub, unit} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import {HL, HW} from '#rules/pose.ts'
import type {BossBones} from '#rules/pose.ts'
import type {Doorman} from '#rules/sim.ts'

const BIG = 4.5 / 1.6
const DOORMAN_PARENT: readonly number[] = [
	-1, 0, 1, 2, 3, 2, 5, 6, 7, 2, 9, 10, 11, 0, 13, 14, 15, 0, 17, 18, 19, 8, 21, 12, 23, 23, 25, 26, 27, 2, 23, 2, 2
]
const DOORMAN_TOOL_REST: Vec3 = [3.2, 1.7, 0]
const TAIL_ANGLES = [0.3, 0.4, 0.47, 0.53, 0.6, 0.7] as const
const DOORMAN_SKIN_GLSL = `
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
layout(location=2) in float cr;
layout(location=3) in vec4 at;
layout(location=4) in vec4 bi;
layout(location=5) in vec4 bw;
layout(location=6) in float hull;
uniform highp sampler2D uBones;
uniform float uSize;
void skin(out vec3 P,out vec3 N){
  vec4 p=vec4(position*uSize,1.);
  P=vec3(0.); N=vec3(0.);
  for(int i=0;i<4;i++){
    float w=bw[i];
    if(w<=0.) continue;
    int b=int(bi[i]+.5);
    vec4 r0=texelFetch(uBones,ivec2(b*3,0),0);
    vec4 r1=texelFetch(uBones,ivec2(b*3+1,0),0);
    vec4 r2=texelFetch(uBones,ivec2(b*3+2,0),0);
    P+=w*vec3(dot(r0,p),dot(r1,p),dot(r2,p));
    N+=w*vec3(dot(cross(r1.xyz,r2.xyz),normal),dot(cross(r2.xyz,r0.xyz),normal),dot(cross(r0.xyz,r1.xyz),normal));
  }
  N=normalize(N);
}
`

const H = Math.SQRT1_2

export const DB = {
	armL: 6,
	armR: 10,
	back: 29,
	chest: 2,
	clavL: 5,
	clavR: 9,
	fing1: 21,
	fing2: 22,
	footL: 15,
	footR: 19,
	foreL: 7,
	foreR: 11,
	handL: 8,
	handR: 12,
	head: 4,
	hips: 0,
	lapL: 31,
	lapR: 32,
	leaf: 24,
	long1: 25,
	long2: 26,
	long3: 27,
	long4: 28,
	neck: 3,
	rope0: 30,
	shinL: 14,
	shinR: 18,
	spine: 1,
	thighL: 13,
	thighR: 17,
	toeL: 16,
	toeR: 20,
	tool: 23
} as const

export const DOORMAN_FIXED = 33

const DOORMAN_REST: readonly Vec3[] = [
	...buildCoreRest({
		ankle: 0.17,
		ankleZ: -0.04,
		chest: [0, 3.02, -0.01],
		fore: 1.14,
		hand: 2.5,
		head: [0, 4.22, 0.14],
		hipX: 0.17,
		hipY: 2.38,
		hips: [0, 2.42, 0],
		kneeY: 1.27,
		neck: [0, 3.62, 0],
		spine: [0, 2.72, 0],
		sw: 0.36,
		sy: 3.46,
		sz: -0.02,
		toe: 0.3,
		up: 1.12
	}),
	DOORMAN_TOOL_REST,
	[2.42, 1.7, 0.1],
	[3.35, 2, -0.05],
	[3.35, 2, 0.75],
	[3.35, 2, 1.6],
	[3.35, 2, 2.4],
	DOORMAN_TOOL_REST,
	DOORMAN_TOOL_REST,
	[0.185, 3, 0.15],
	[-0.185, 3, 0.15]
]

type ChainDef = {readonly P: readonly Vec3[]; readonly first: number}

const DOORMAN_CHAINS: readonly ChainDef[] = Array.map(TAIL_ANGLES, (a, idx) => {
	const s = Math.sin(a * 2 * Math.PI)
	const c = Math.cos(a * 2 * Math.PI)
	const l = 1.15 + 0.35 * Math.cos((a - 0.5) * 4 * Math.PI)
	return {
		P: Array.makeBy(5, i => {
			const t = i / 4
			return Tuple.make(s * (0.27 + 0.2 * t * l), 2.5 - l * t, c * (0.2 + 0.2 * t * l))
		}),
		first: DOORMAN_FIXED + idx * 4
	}
})

const DOORMAN_BONES = DOORMAN_FIXED + DOORMAN_CHAINS.length * 4
const TAIL_STARTS: readonly Vec3[] = Array.flatMap(DOORMAN_CHAINS, c => Array.take(c.P, Number.decrement(c.P.length)))

const DOORMAN_VS = `#version 300 es
precision highp float;
${DOORMAN_SKIN_GLSL}
uniform sampler2D uNoise;
uniform mat4 uViewProj,uProj;
uniform vec2 uRes;
uniform float uDpr;
const float uBig=4.5/1.6;
out vec3 vN,vW,vR;
out vec4 vA;
out float vC,vH;
void main(){
  vec3 P,N;
  skin(P,N);
  vW=P; vN=N; vR=position*uSize; vA=at; vC=cr; vH=hull;
  vec4 p=uViewProj*vec4(P,1.);
  if(hull>.5){
    if(at.w<.5){ gl_Position=vec4(2.,2.,2.,1.); return; }
    vec4 q=uViewProj*vec4(P+N*.02,1.);
    vec2 t=(q.xy/q.w-p.xy/p.w)*uRes;
    float l=length(t);
    t=l>1e-5?t/l:vec2(0.);
    float px=uProj[1][1]*uRes.y*.5/uDpr/max(p.w,.05);
    float s=texture(uNoise,vec2(vR.x*7.+vR.z*5.,vR.y*6.)*(2./uBig)/64.).r;
    float w=clamp(.0085*uBig*px,.75,4.2)*(.35+1.15*s);
    p.xy+=t*w*uDpr*2./uRes*p.w*.8;
    p.z+=.0003*p.w;
  }
  gl_Position=p;
}`

const DOORMAN_FS = `#version 300 es
precision highp float;
precision highp sampler2DShadow;
#define WHOLE 1
in vec3 vN,vW,vR;
in vec4 vA;
in float vC,vH;
uniform sampler2D uNoise;
uniform sampler2DShadow uNear,uFig;
uniform mat4 uNearM,uFigM;
uniform vec3 uSun,uCamPos;
uniform float uDpr,uLit,uOpen;
const float uBig=4.5/1.6;
out vec4 o;
${PEN_GLSL}
${FIELD_GLSL}
float sheet(sampler2DShadow m,vec3 q,float b){ return all(lessThan(abs(q-.5),vec3(.5)))?texture(m,vec3(q.xy,q.z-b)):1.; }
float sunAt(vec3 w){ return sheet(uNear,(uNearM*vec4(w,1.)).xyz*.5+.5,.0018)*sheet(uFig,(uFigM*vec4(w,1.)).xyz*.5+.5,.0012); }
void main(){
  float kind=floor(vA.x*255.+.5),occ=vA.y,seed=vA.z*7.;
  if(uOpen>.5&&(kind==1.||kind==16.||kind==19.||kind==13.||kind==20.)) kind=2.;
  if(kind==8.) kind=vR.x>2.3?(uLit>.5?8.:1.):(uOpen>.5?2.:1.);
  if(vH>.5){ o=vec4(.02,.02,.02,1.); return; }
  vec3 n=normalize(vN),V=normalize(uCamPos-vW);
  float nl=dot(n,uSun),fr=1.-abs(dot(n,V));
  vec3 R=vR/uBig;
  bool arm=abs(R.x)>.215&&R.y<1.12;
  float ax=arm?(abs(R.x)-R.y)*.7071:R.y;
  float ro=arm?R.z+(abs(R.x)+R.y)*.35:R.x+R.z*.8;
  vec2 along=vec2(ro,ax),wrap=vec2(ax,ro);
  float sh=sunAt(vW+n*.018*uBig);
  float br=N4(along*vec2(46.,9.)+seed*5.).r-.5;
  float b2=N4(along*vec2(13.,4.)+seed*3.).g-.5;
  float v=uOpen*.36+(nl*.62+.34)*mix(.50,1.,sh)-occ*.34-vC*.42;
  float aa=max(fwidth(v),.003);
  float line=smoothstep(.43,.43+max(fwidth(vC),.01)*1.5,vC+(N4(along*vec2(9.,21.)+seed).b-.5)*.20);
  if(kind==4.) line*=step(.62,vC);
  line*=1.-.75*smoothstep(.0035,.011,length(fwidth(vW))/uBig);
  v+=br*.055+b2*.10;
  float w=aa*.8,mid=smoothstep(.36-w,.36+w,v),lo=smoothstep(.17-w,.17+w,v);
  float ink=0.;
  vec3 c;
  if(kind==1.||kind==16.||kind==7.||kind==13.||kind==19.){
    float k=kind==7.?0.:kind==13.?.10:.04;
    c=vec3(mix(.022,.13+k*.5,smoothstep(.50-w,.50+w,v)));
    float up=smoothstep(.44,.80,v)*(1.-occ*.7);
    if(kind!=16.) ink=pen(kind==7.?along:wrap,kind==7.?5.5:5.,up*(kind==7.?.55:.66),seed);
    c=mix(c,vec3(kind==13.?.66:.72),ink*.9);
    c=mix(c,vec3(kind==13.?.60:.70),smoothstep(.74-w,.74+w,v)*(kind==7.?0.:.85));
    c=mix(c,vec3(.015),line*step(.4,v));
    float rim=smoothstep(.80-aa,.80+aa,fr+b2*.18)*step(0.,n.y+.4)*(1.-smoothstep(.3,.5,v));
    c=mix(c,vec3(.74),rim*(1.-line)*step(occ,.55));
  } else if(kind==14.) c=vec3(.02);
  else if(kind==15.) c=vec3(.93);
  else if(kind==5.) c=mix(vec3(.82),vec3(.80,.035,.02),uLit);
  else if(kind==8.){
    c=mix(vec3(.55,.015,.012),vec3(.82,.04,.025),smoothstep(.22-w,.22+w,v));
    c=mix(c,vec3(.02),max(line,1.-smoothstep(.04-w,.04+w,v)));
  } else {
    float top=kind==3.||kind==18.?.93:kind==20.?.60:kind==10.?.84:kind==4.?.88:kind==0.?.74:.90;
    float md=kind==3.||kind==18.?.70:kind==20.?.36:kind==10.?.60:kind==4.?.52:kind==0.?.52:.66;
    c=vec3(mix(md,top,mid));
    ink=pen(kind==4.||kind==0.?along:wrap,kind==3.?4.6:5.,(1.-smoothstep(.20,.46,v))*.80,seed);
    c=mix(c,vec3(.03),ink*.93);
    c=mix(vec3(.028),c,lo);
    c=mix(c,vec3(.02),line);
  }
  o=vec4(c,1.);
}`

const DOORMAN_DEPTH_VS = `#version 300 es
precision highp float;
${DOORMAN_SKIN_GLSL}
uniform mat4 uViewProj;
void main(){
  if(hull>.5||at.w<.5){ gl_Position=vec4(2.,2.,2.,1.); return; }
  vec3 P,N;
  skin(P,N);
  gl_Position=uViewProj*vec4(P,1.);
}`

function doormanRestLen(i: number, k: number) {
	const a = DOORMAN_REST[i] ?? [0, 0, 0]
	const b = DOORMAN_REST[k] ?? [0, 0, 0]
	return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
}

function scaledAxis(c: number, scale: number) {
	if (c === 0) return Tuple.make(scale, 0, 0)
	if (c === 1) return Tuple.make(0, scale, 0)
	return Tuple.make(0, 0, scale)
}

export class DoormanPrograms {
	readonly color: Program
	readonly depth: Program

	constructor(stage: Stage) {
		this.color = stage.program(DOORMAN_VS, DOORMAN_FS, 'doormanColor')
		this.depth = stage.program(DOORMAN_DEPTH_VS, DEPTH_FS, 'doormanDepth')
	}

	dispose() {
		this.color.dispose()
		this.depth.dispose()
	}
}

type TailState = {
	readonly L: readonly number[]
	readonly c: ChainDef
	readonly p: Float64Array
	readonly q: Float64Array
}

type LimbSpec = {
	readonly a: Vec3
	readonly b: Vec3
	readonly bd: Vec3
	readonly bp: Vec3
	readonly pole: Vec3
	readonly restLen: number
}

export class DoormanFigure {
	readonly n = DOORMAN_BONES
	readonly P = new Float64Array(DOORMAN_BONES * 3)
	readonly Q = new Float64Array(DOORMAN_BONES * 4)
	readonly boneTexels = new Float32Array(DOORMAN_BONES * 12)
	readonly boneTex: WebGLTexture

	chest: Vec3 = [0, 2.5, 0]
	tip: Vec3 = [0, 3, 0]
	lit = 0
	openVal = 0

	private readonly gl: WebGL2RenderingContext
	private readonly along: Vec3[] = Array.makeBy(DOORMAN_BONES, () => Tuple.make(0, 1, 0))
	private readonly st = fillFloat64(new Float64Array(DOORMAN_BONES), 1)
	private readonly wide: readonly [number, number, number] = [HW / 0.96, HL / 1.66, 1]
	private readonly tails: readonly TailState[]
	private readonly q4 = new Float64Array(4)
	private readonly t3: [number, number, number] = [0, 0, 0]
	private armActive = false
	private laps = 0
	private cold = true
	private floorY = 0

	constructor(stage: Stage) {
		this.gl = stage.gl
		this.tails = Array.map(DOORMAN_CHAINS, c => ({
			L: Array.makeBy(Number.decrement(c.P.length), i => {
				const a = c.P[i] ?? [0, 0, 0]
				const b = c.P[Number.increment(i)] ?? a
				return Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])
			}),
			c,
			p: new Float64Array(c.P.length * 3),
			q: new Float64Array(c.P.length * 3)
		}))
		this.boneTex = createRgba32fTexture(stage, this.n * 3, 1, this.boneTexels)
	}

	private setBone(i: number, p: Vec3, X: Vec3, Y: Vec3, Z: Vec3) {
		this.P[i * 3] = p[0]
		this.P[Number.increment(i * 3)] = p[1]
		this.P[i * 3 + 2] = p[2]
		basisQuat(this.Q, i * 4, X, Y, Z)
	}

	private limb2(i: number, spec: LimbSpec) {
		const y = unit(sub(spec.b, spec.a))
		const rawZ = sub(spec.pole, mul(y, dot(spec.pole, y)))
		const z: Vec3 = len(rawZ) < 1e-4 ? [0, 0, 1] : unit(rawZ)
		const x = cross(y, z)
		const bx = cross(spec.bd, spec.bp)
		const c0: Vec3 = [
			x[0] * bx[0] + y[0] * spec.bd[0] + z[0] * spec.bp[0],
			x[1] * bx[0] + y[1] * spec.bd[0] + z[1] * spec.bp[0],
			x[2] * bx[0] + y[2] * spec.bd[0] + z[2] * spec.bp[0]
		]
		const c1: Vec3 = [
			x[0] * bx[1] + y[0] * spec.bd[1] + z[0] * spec.bp[1],
			x[1] * bx[1] + y[1] * spec.bd[1] + z[1] * spec.bp[1],
			x[2] * bx[1] + y[2] * spec.bd[1] + z[2] * spec.bp[1]
		]
		const c2: Vec3 = [
			x[0] * bx[2] + y[0] * spec.bd[2] + z[0] * spec.bp[2],
			x[1] * bx[2] + y[1] * spec.bd[2] + z[1] * spec.bp[2],
			x[2] * bx[2] + y[2] * spec.bd[2] + z[2] * spec.bp[2]
		]
		this.setBone(i, spec.a, c0, c1, c2)
		this.along[i] = spec.bd
		this.st[i] = len(sub(spec.b, spec.a)) / nonZero(spec.restLen)
	}

	private kid(i: number) {
		const p = at(DOORMAN_PARENT, i)
		const a = DOORMAN_REST[i] ?? [0, 0, 0]
		const b = DOORMAN_REST[p] ?? [0, 0, 0]
		const v = rotVec(this.Q, p * 4, a[0] - b[0], a[1] - b[1], a[2] - b[2])
		this.P[i * 3] = at(this.P, p * 3) + v[0]
		this.P[Number.increment(i * 3)] = at(this.P, Number.increment(p * 3)) + v[1]
		this.P[i * 3 + 2] = at(this.P, p * 3 + 2) + v[2]
		forRange(0, 4, 1, j => {
			this.Q[i * 4 + j] = at(this.Q, p * 4 + j)
		})
	}

	private updateTorso(B: BossBones) {
		const X = mul(B.sr, -1)
		const uh = unit(mix(B.u, B.up, 0.55))
		const xh = unit(mix(mul(B.r, -1), X, 0.4))
		const zh = unit(cross(xh, uh))
		this.setBone(DB.hips, B.hip, cross(uh, zh), uh, zh)
		const Zc = unit(cross(X, B.up))
		const Xc = cross(B.up, Zc)
		const hipRestY = DOORMAN_REST[DB.hips]?.[1] ?? 2.42
		const S = len(sub(B.neck, B.hip)) / nonZero((DOORMAN_REST[DB.neck]?.[1] ?? 3.62) - hipRestY)
		for (const i of [DB.spine, DB.chest] as const) {
			const dy = (DOORMAN_REST[i]?.[1] ?? 2.72) - hipRestY
			this.setBone(i, add(B.hip, B.up, dy * S), Xc, B.up, Zc)
			this.st[i] = S
		}
		const hx = unit(cross(B.hd, B.look))
		const hz = unit(cross(hx, B.hd))
		this.setBone(DB.neck, B.neck, Xc, B.up, Zc)
		this.setBone(DB.head, add(B.hc, B.hd, -0.3), hx, B.hd, hz)
		return {Xc, Zc}
	}

	private updateLimbs(B: BossBones, Xc: Vec3, Zc: Vec3) {
		for (const side of [
			[-1, DB.armL],
			[1, DB.armR]
		] as const) {
			const s = side[0]
			const i = side[1]
			const arm = B.arms[s < 0 ? 0 : 1]
			const bd: Vec3 = [H * (s < 0 ? 1 : -1), -H, 0]
			const pole = sub(arm[1], mix(arm[0], arm[2], 0.5))
			this.setBone(Number.decrement(i), add(add(B.neck, B.sr, s * 0.08), B.up, -0.16), Xc, B.up, Zc)
			this.limb2(i, {a: arm[0], b: arm[1], bd, bp: [0, 0, -1], pole, restLen: doormanRestLen(i, Number.increment(i))})
			this.limb2(Number.increment(i), {
				a: arm[1],
				b: arm[2],
				bd,
				bp: [0, 0, -1],
				pole,
				restLen: doormanRestLen(Number.increment(i), i + 2)
			})
			forRange(0, 4, 1, j => {
				this.Q[(i + 2) * 4 + j] = at(this.Q, Number.increment(i) * 4 + j)
			})
			this.P[(i + 2) * 3] = arm[2][0]
			this.P[Number.increment((i + 2) * 3)] = arm[2][1]
			this.P[(i + 2) * 3 + 2] = arm[2][2]
		}
		for (const side of [
			[0, DB.thighL],
			[1, DB.thighR]
		] as const) {
			const i = side[1]
			const leg = B.legs[side[0]]
			const pole = add(sub(leg[1], mix(leg[0], leg[2], 0.5)), B.f, 0.05)
			this.limb2(i, {
				a: leg[0],
				b: leg[1],
				bd: [0, -1, 0],
				bp: [0, 0, 1],
				pole,
				restLen: doormanRestLen(i, Number.increment(i))
			})
			this.limb2(Number.increment(i), {
				a: leg[1],
				b: leg[2],
				bd: [0, -1, 0],
				bp: [0, 0, 1],
				pole,
				restLen: doormanRestLen(Number.increment(i), i + 2)
			})
			this.setBone(i + 2, leg[2], mul(B.r, -1), B.u, B.f)
			this.kid(i + 3)
		}
		this.kid(DB.fing1)
		this.kid(DB.fing2)
	}

	private updateDoorAndLongArm(boss: Doorman, B: BossBones) {
		const W = cross(B.door.A, B.face)
		this.setBone(DB.tool, B.door.c, W, B.door.A, B.face)
		const op = boss.leaf * (boss.open > 0 ? 1 : 0.42)
		const oRest = DOORMAN_REST[DB.leaf] ?? [2.42, 1.7, 0.1]
		const qRest = DOORMAN_REST[DB.tool] ?? DOORMAN_TOOL_REST
		const g = -op * 2.1
		this.setBone(
			DB.leaf,
			add(
				add(add(B.door.c, W, (oRest[0] - qRest[0]) * this.wide[0]), B.door.A, oRest[1] - qRest[1]),
				B.face,
				oRest[2] - qRest[2]
			),
			add(mul(W, Math.cos(g)), B.face, -Math.sin(g)),
			B.door.A,
			add(mul(W, Math.sin(g)), B.face, Math.cos(g))
		)
		this.armActive = Option.isSome(B.long)
		forRange(0, 4, 1, k => {
			const i = DB.long1 + k
			Option.match(B.long, {
				onNone: () => {
					this.setBone(i, B.door.c, W, B.door.A, B.face)
					this.st[i] = 0.001
				},
				onSome: longPts => {
					const a = longPts[k * 2] ?? B.door.c
					const e = longPts[k * 2 + 2] ?? a
					const d = unit(sub(e, a))
					const x = unit(cross([0, 1, 0], d))
					this.setBone(i, a, x, cross(d, x), d)
					this.along[i] = [0, 0, 1]
					this.st[i] = len(sub(e, a)) / (k < 3 ? doormanRestLen(i, Number.increment(i)) : 1.1)
				}
			})
		})
	}

	private updateLapels(boss: Doorman, dt: number, time: number) {
		const open = boss.open > 0 || boss.s === 'dead' || boss.s === 'turn'
		this.openVal = open ? 1 : 0
		this.lit = boss.lit
		this.laps = lerp(this.laps, this.openVal, dt > 0 ? 1 - Math.exp(-13 * dt) : 1)
		for (const pair of [
			[DB.lapL, 1],
			[DB.lapR, -1]
		] as const) {
			const b = pair[0]
			const s = pair[1]
			const a = DOORMAN_REST[b] ?? [0, 3, 0.15]
			const ch = DOORMAN_REST[DB.chest] ?? [0, 3.02, -0.01]
			turnVec(this.t3, this.Q, DB.chest * 4, a[0] - ch[0], a[1] - ch[1], a[2] - ch[2])
			forRange(0, 3, 1, j => {
				this.P[b * 3 + j] = at(this.P, DB.chest * 3 + j) + at(this.t3, j)
			})
			eulerQuat(this.q4, 0, 0, s * this.laps * (2.2 + 0.05 * Math.sin(time * 5 + s)), 0)
			mulq(this.Q, b * 4, this.Q, DB.chest * 4, this.q4, 0)
		}
	}

	update(boss: Doorman, B: BossBones, dt: number, time: number) {
		this.floorY = boss.base + boss.y
		const torso = this.updateTorso(B)
		this.updateLimbs(B, torso.Xc, torso.Zc)
		this.updateDoorAndLongArm(boss, B)
		this.updateLapels(boss, dt, time)
		this.updateTails(dt)
		this.write()
		this.chest = B.chest
		const defaultTip = add(B.door.c, B.door.A, HL)
		const isArmBlow =
			Option.contains(boss.k, 'jab') || Option.contains(boss.k, 'arm') || Option.contains(boss.k, 'hook')
		this.tip = isArmBlow
			? Option.match(B.long, {onNone: () => defaultTip, onSome: pts => pts[8] ?? defaultTip})
			: defaultTip
	}

	private resetTailChain(S: TailState, hipRest: Vec3) {
		const tail = S
		forRange(0, tail.c.P.length, 1, i => {
			const a = tail.c.P[i] ?? hipRest
			turnVec(this.t3, this.Q, DB.hips * 4, a[0] - hipRest[0], a[1] - hipRest[1], a[2] - hipRest[2])
			forRange(0, 3, 1, j => {
				const v = at(this.P, j) + at(this.t3, j)
				tail.p[i * 3 + j] = v
				tail.q[i * 3 + j] = v
			})
		})
	}

	private stepTailNode(S: TailState, hipRest: Vec3, i: number, dr: number, h: number) {
		const tail = S
		const I = i * 3
		const a = tail.c.P[i] ?? hipRest
		const b = tail.c.P[Number.decrement(i)] ?? hipRest
		turnVec(this.t3, this.Q, DB.hips * 4, a[0] - b[0], a[1] - b[1], a[2] - b[2])
		const e = this.t3[1]
		const l0 = Math.hypot(this.t3[0], this.t3[1], this.t3[2])
		const low = -0.25 * l0
		if (e > low) {
			const fac = Math.sqrt((l0 * l0 - low * low) / Number.max(1e-6, l0 * l0 - e * e))
			this.t3[0] *= fac
			this.t3[2] *= fac
			this.t3[1] = low
		}
		const st = 16 * (1 - (Number.decrement(i) / tail.c.P.length) * 0.55)
		forRange(0, 3, 1, j => {
			const pv = at(tail.p, I + j)
			const qv = at(tail.q, I + j, pv)
			const want = at(tail.p, I - 3 + j) + at(this.t3, j)
			tail.q[I + j] = pv
			tail.p[I + j] = pv + (pv - qv) * dr + ((want - pv) * st + (j === 1 ? -7 * BIG : 0)) * h * h * 2.2
		})
		const X = at(tail.p, I) - at(tail.p, I - 3)
		const Y = at(tail.p, Number.increment(I)) - at(tail.p, I - 2)
		const Z = at(tail.p, I + 2) - at(tail.p, Number.decrement(I))
		const l = at(tail.L, Number.decrement(i), 0.3) / nonZero(Math.hypot(X, Y, Z))
		tail.p[I] = at(tail.p, I - 3) + X * l
		tail.p[Number.increment(I)] = Number.max(this.floorY + 0.02, at(tail.p, I - 2) + Y * l)
		tail.p[I + 2] = at(tail.p, Number.decrement(I)) + Z * l
	}

	private stepTailChain(S: TailState, hipRest: Vec3, steps: number, h: number) {
		const tail = S
		const a0 = tail.c.P[0] ?? hipRest
		turnVec(this.t3, this.Q, DB.hips * 4, a0[0] - hipRest[0], a0[1] - hipRest[1], a0[2] - hipRest[2])
		const ox = at(this.P, 0) + this.t3[0]
		const oy = at(this.P, 1) + this.t3[1]
		const oz = at(this.P, 2) + this.t3[2]
		if (this.cold || Math.hypot(ox - at(tail.p, 0), oy - at(tail.p, 1), oz - at(tail.p, 2)) > 1.5 * BIG) {
			this.resetTailChain(tail, hipRest)
		}
		const sx = at(tail.p, 0, ox)
		const sy = at(tail.p, 1, oy)
		const sz = at(tail.p, 2, oz)
		const dr = Math.exp(-7 * h)
		forRange(1, Number.increment(steps), 1, s => {
			const u = s / steps
			tail.p[0] = lerp(sx, ox, u)
			tail.p[1] = lerp(sy, oy, u)
			tail.p[2] = lerp(sz, oz, u)
			forRange(1, tail.c.P.length, 1, i => {
				this.stepTailNode(tail, hipRest, i, dr, h)
			})
		})
	}

	private orientTailChain(S: TailState, hipRest: Vec3) {
		forRange(0, Number.decrement(S.c.P.length), 1, i => {
			const b = S.c.first + i
			const I = i * 3
			const pa = S.c.P[i] ?? hipRest
			const pb = S.c.P[Number.increment(i)] ?? pa
			turnVec(this.t3, this.Q, DB.hips * 4, pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2])
			arcQuat(this.q4, this.t3, [
				at(S.p, I + 3) - at(S.p, I),
				at(S.p, I + 4) - at(S.p, Number.increment(I)),
				at(S.p, I + 5) - at(S.p, I + 2)
			])
			mulq(this.Q, b * 4, this.q4, 0, this.Q, DB.hips * 4)
			this.P[b * 3] = at(S.p, I)
			this.P[Number.increment(b * 3)] = at(S.p, Number.increment(I))
			this.P[b * 3 + 2] = at(S.p, I + 2)
		})
	}

	private updateTails(dt: number) {
		const steps = Number.max(1, Math.ceil(dt / 0.012))
		const h = dt / steps
		const hipRest = DOORMAN_REST[DB.hips] ?? [0, 2.42, 0]
		if (dt > 0 || this.cold) {
			for (const S of this.tails) this.stepTailChain(S, hipRest, steps, h)
		}
		for (const S of this.tails) this.orientTailChain(S, hipRest)
		this.cold = false
	}

	private boneAxisColumn(i: number, c: number) {
		if (i === DB.tool || i === DB.leaf) {
			const v = scaledAxis(c, at(this.wide, c, 1))
			return rotVec(this.Q, i * 4, v[0], v[1], v[2])
		}
		if (Number.between(i, {maximum: DB.long4, minimum: DB.long1}) && !this.armActive) {
			const v = scaledAxis(c, 0.001)
			return rotVec(this.Q, i * 4, v[0], v[1], v[2])
		}
		const base = scaledAxis(c, 1)
		const s = i < DOORMAN_FIXED ? at(this.st, i, 1) : 1
		return Option.match(i < DOORMAN_FIXED ? Option.fromUndefinedOr(this.along[i]) : Option.none<Vec3>(), {
			onNone: () => rotVec(this.Q, i * 4, base[0], base[1], base[2]),
			onSome: axis => {
				if (s === 1) return rotVec(this.Q, i * 4, base[0], base[1], base[2])
				const k = Number.decrement(s) * at(axis, c)
				return rotVec(this.Q, i * 4, base[0] + k * axis[0], base[1] + k * axis[1], base[2] + k * axis[2])
			}
		})
	}

	private write() {
		forRange(0, this.n, 1, i => {
			const r = i < DOORMAN_FIXED ? (DOORMAN_REST[i] ?? [0, 0, 0]) : (TAIL_STARTS[i - DOORMAN_FIXED] ?? [0, 0, 0])
			const o = i * 12
			const col0 = this.boneAxisColumn(i, 0)
			const col1 = this.boneAxisColumn(i, 1)
			const col2 = this.boneAxisColumn(i, 2)
			forRange(0, 3, 1, j => {
				const c0 = at(col0, j)
				const c1 = at(col1, j)
				const c2 = at(col2, j)
				this.boneTexels[o + j * 4] = c0
				this.boneTexels[Number.increment(o + j * 4)] = c1
				this.boneTexels[o + j * 4 + 2] = c2
				this.boneTexels[o + j * 4 + 3] = at(this.P, i * 3 + j) - c0 * r[0] - c1 * r[1] - c2 * r[2]
			})
		})
		uploadRgba32fTexture(this.gl, this.boneTex, this.n * 3, 1, this.boneTexels)
	}

	drawColor(stage: Stage, progs: DoormanPrograms, mesh: SkinnedMeshGpu, assets: LookAssets) {
		drawSkinnedColor(stage, progs.color, mesh, assets, this.boneTex, () => {
			progs.color.u1f('uLit', this.lit)
			progs.color.u1f('uOpen', this.openVal)
		})
	}

	drawShadow(stage: Stage, progs: DoormanPrograms, mesh: SkinnedMeshGpu, lightViewProj: Mat4) {
		drawSkinnedShadow(stage, progs.depth, mesh, this.boneTex, lightViewProj)
	}

	dispose() {
		this.gl.deleteTexture(this.boneTex)
	}
}
