// The sheet that says whose place is whose: cuts open painted colour, ink takes it back,
// and boss health advances three great rips across ground and sky. Combined once per change into uWho.
import {Array, Function, Number, Option, Order, Predicate, Schema, Tuple, pipe} from 'effect'

import {COLS, ROWS, SLICES, TILE} from './shaders.ts'
import type {Program, RenderTarget, Stage} from './stage.ts'

import type {Vec3} from '#rules/math.ts'

const MAX = 24
// Stratified sample count for ground/sky tear CDF.
const SAMPLE_COUNT = 6000
const ZERO4: readonly [number, number, number, number] = [0, 0, 0, 0]
const FLOOR_YS = [-5, 0, 0, 4.2] as const
const SKY_CURVE: readonly (readonly [number, number])[] = [
	[0, 0],
	[0.054, 0.01],
	[0.225, 0.27],
	[0.51, 0.69],
	[0.795, 0.93],
	[1, 1]
]

const QUAD_VS = `#version 300 es
precision highp float;
layout(location=0) in vec2 position;
void main(){ gl_Position=vec4(position,0.,1.); }`

// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- GLSL shader source
const TEAR_FS = `#version 300 es
precision highp float;
uniform vec4 uP,uE,uD,uInk;
uniform int uKind;
uniform float uCdf[32];
out vec4 o;
float ink(vec3 p){
  vec2 h=p.xz-uInk.xy;
  float r=length(h)+.01;
  float an=atan(h.y,h.x);
  float wob=sin(an*5.+1.)*3.+sin(an*11.+p.y*.10)*2.6+sin(an*23.+2.)*1.8+sin(an*47.)*1.2;
  return clamp((r-uInk.z+wob*(.4+r*.022)-uInk.w*max(p.y+2.,0.))/(1.+.045*r),-3.,2.4);
}
float one3(vec3 p,vec3 n,vec2 w,float s){
  float r=length(p)+.01;
  return s+abs(dot(p,n)+sin(p.y*.05+r*.09)*.03*r)/(3.+.7*r)+.16*(.5-.5*dot(p.xz,w)/r);
}
float order(vec3 p){
  return min(
    one3(p,normalize(vec3(.42,.16,.90)),vec2(.9,-.42),0.),
    min(
      one3(p,normalize(vec3(.96,-.14,.22)),vec2(.22,-.96),.14),
      one3(p,normalize(vec3(-.55,.10,.83)),vec2(-.83,-.55),.30)
    )
  );
}
float even(float v,int off){
  float x=clamp(v/1.2,0.,.999)*15.;
  int i=int(x);
  return mix(uCdf[off+i],uCdf[off+i+1],x-float(i));
}
float plan(vec3 p){
  float v=order(p),k=smoothstep(20.,34.,length(p));
  return mix(even(v,0),even(v,16),k);
}
float one(vec3 p){
  vec3 q=p-uP.xyz;
  if(uKind==1) return uE.w*(1.-smoothstep(0.,1.,length(q*vec3(1.,.7,1.))/max(uD.w,1e-4)));
  if(uKind==4) return ink(p);
  if(uKind==5) return plan(p);
  if(uKind==2) return max(ink(p),(length(q)-uD.w)/(1.+.045*length(q)));
  if(uKind==3) return (uD.w-length(q))/(1.+.045*length(q));
  vec3 v=p-uE.xyz,a=uP.xyz-uE.xyz;
  float l=max(length(a),1e-4);
  a/=l;
  float z=dot(v,a),k=l/max(z,.7);
  vec3 D=normalize(uD.xyz-a*dot(uD.xyz,a)+vec3(1e-6)),M=cross(a,D);
  vec3 s=(v-a*z)*k;
  float x=dot(s,D),y=dot(s,M);
  float e=clamp(1.-abs(x)/max(uD.w,1e-4),-1.,1.);
  float g=uE.w*sign(e)*sqrt(abs(e))-abs(y-.10*x*x/max(uD.w,1e-4));
  g=min(g,uD.w-abs(x));
  g-=max(k-1.,0.)*(.5+uE.w*.7);
  if(z<.3) g=-9.;
  vec2 oo=p.xz-uP.xz;
  float r=uE.w*1.5+uD.w*.16;
  g=max(g,(r-length(vec3(oo,abs(p.y-uP.y+1.6)*.75)))*.9);
  return min(g,2.4);
}
vec3 place(vec2 t,float i){
  vec2 h=clamp(t*2.-1.,-.992,.992);
  float y=min(i/${Number.decrement(SLICES).toFixed(1)},.985);
  return vec3(h.x*24./(1.-abs(h.x)),y*10./(1.-y)-6.,h.y*24./(1.-abs(h.y)));
}
void main(){
  vec2 f=gl_FragCoord.xy;
  vec2 c=floor(f/${TILE}.);
  float i=c.x+c.y*${COLS}.;
  vec2 t=(f-c*${TILE}.)/${TILE}.;
  o=vec4(one(place(t,i)),one(place(t,i+1.)),0.,0.);
}`

const MERGE_FS = `#version 300 es
precision highp float;
uniform highp sampler2D a,b;
uniform float k;
out vec4 o;
void main(){
  vec2 p=gl_FragCoord.xy/vec2(${TILE * COLS}.,${TILE * ROWS}.);
  o=vec4(max(texture(a,p).rg,(k-texture(b,p).rg)*7.),0.,0.);
}`

const SLOTS = Array.range(0, Number.decrement(MAX))

type BlendMode = typeof BlendMode.Type
const BlendMode = Schema.Literals(['max', 'min', 'none', 'sub'])

type TearItem = {
	dx: number
	dy: number
	dz: number
	ex: number
	ey: number
	ez: number
	k: number
	l: number
	life: number
	on: boolean
	px: number
	py: number
	pz: number
	r: number
	t: number
	w: number
	was: number
}

function clamp01(k: number) {
	return Number.clamp(k, {maximum: 1, minimum: 0})
}

function outEase(k: number) {
	return 1 - (1 - k) ** 3
}

function softEase(k: number) {
	return k * k * (3 - 2 * k)
}

function unitVec3(x: number, y: number, z: number) {
	const raw = Math.hypot(x, y, z)
	const l = raw === 0 ? 1 : raw
	return Tuple.make(x / l, y / l, z / l) satisfies Vec3
}

const PLAN_PLANES: readonly (readonly [Vec3, number, number, number])[] = [
	[unitVec3(0.42, 0.16, 0.9), 0.9, -0.42, 0],
	[unitVec3(0.96, -0.14, 0.22), 0.22, -0.96, 0.14],
	[unitVec3(-0.55, 0.1, 0.83), -0.83, -0.55, 0.3]
]

function orderAt(x: number, y: number, z: number) {
	const r = Math.hypot(x, y, z) + 0.01
	return Array.reduce(PLAN_PLANES, 9, (best, plane) =>
		Number.min(
			best,
			plane[3] +
				Math.abs(x * plane[0][0] + y * plane[0][1] + z * plane[0][2] + Math.sin(y * 0.05 + r * 0.09) * 0.03 * r) /
					(3 + 0.7 * r) +
				0.16 * (0.5 - (0.5 * (x * plane[1] + z * plane[2])) / r)
		)
	)
}

function lowerBound(arr: readonly number[], target: number, lo: number, hi: number): number {
	if (lo >= hi) return lo
	const mid = Math.floor((lo + hi) / 2)
	return (arr[mid] ?? 0) < target
		? lowerBound(arr, target, Number.increment(mid), hi)
		: lowerBound(arr, target, lo, mid)
}

function blendEquationOf(gl: WebGL2RenderingContext, blend: BlendMode) {
	if (blend === 'max') return gl.MAX
	return blend === 'min' ? gl.MIN : gl.FUNC_REVERSE_SUBTRACT
}

function blendForKind(kind: number) {
	if (kind === 1) return 'sub' as const
	return kind === 2 ? ('min' as const) : ('max' as const)
}

export class Tears {
	readonly hurt: RenderTarget
	readonly planTex: RenderTarget
	readonly who: RenderTarget

	private readonly stage: Stage
	private readonly tearProg: Program
	private readonly mergeProg: Program
	private readonly cdf = new Float32Array(32)
	private readonly list: readonly TearItem[]
	private readonly scratchP: [number, number, number, number] = [0, 0, 0, 0]
	private readonly scratchE: [number, number, number, number] = [0, 0, 0, 0]
	private readonly scratchD: [number, number, number, number] = [0, 0, 0, 0]
	private cursor = 0
	private dirty = true
	private atColour = -9
	private dry = 0
	private activeCount = 0

	constructor(stage: Stage) {
		this.stage = stage
		const w = TILE * COLS
		const h = TILE * ROWS
		this.hurt = stage.createColorTarget(w, h, {halfFloatRG: true, linear: true})
		this.planTex = stage.createColorTarget(w, h, {halfFloatRG: true, linear: true})
		this.who = stage.createColorTarget(w, h, {halfFloatRG: true, linear: true})
		this.tearProg = stage.program(QUAD_VS, TEAR_FS, 'tears')
		this.mergeProg = stage.program(QUAD_VS, MERGE_FS, 'tearsMerge')
		this.list = Array.makeBy(MAX, () => ({
			dx: 1,
			dy: 0,
			dz: 0,
			ex: 0,
			ey: 0,
			ez: 0,
			k: 0,
			l: 0,
			life: 1,
			on: false,
			px: 0,
			py: 0,
			pz: 0,
			r: 0,
			t: 0,
			w: 0,
			was: 0
		}))
		this.buildPlan()
		this.clear()
	}

	private fillCdf(offset: number, samples: readonly number[], options: {readonly isSky: boolean}) {
		for (const i of Array.range(0, 15)) {
			const frac = lowerBound(samples, (i / 15) * 1.2, 0, samples.length) / samples.length
			if (options.isSky) {
				const pair = pipe(
					SKY_CURVE,
					Array.window(2),
					Array.findFirst(seg => frac <= seg[1][0]),
					Option.getOrElse(() => Tuple.make(SKY_CURVE[4] ?? Tuple.make(0.795, 0.93), SKY_CURVE[5] ?? Tuple.make(1, 1)))
				)
				const a = pair[0]
				const b = pair[1]
				this.cdf[offset + i] = a[1] + (b[1] - a[1]) * Number.min(1, (frac - a[0]) / (b[0] - a[0]))
			} else {
				this.cdf[offset + i] = frac
			}
		}
	}

	private buildPlan() {
		const sampleIndices = Array.range(0, Number.decrement(SAMPLE_COUNT))
		const floorSamples = pipe(
			sampleIndices,
			Array.map(i => {
				const a = (i * 0.754877666) % 1
				const b = (i * 0.569840291) % 1
				return orderAt(a * 31 - 15.5, FLOOR_YS[i % 4] ?? 0, b * 31 - 15.5)
			}),
			Array.sort(Order.Number)
		)
		const skySamples = pipe(
			sampleIndices,
			Array.map(i => {
				const a = (i * 0.754877666) % 1
				const b = (i * 0.569840291) % 1
				const y = 0.12 + 0.88 * a
				const q = Math.sqrt(1 - y * y)
				const l = 60 + 150 * y
				return orderAt(Math.cos(b * 6.2832) * q * l, y * l, Math.sin(b * 6.2832) * q * l)
			}),
			Array.sort(Order.Number)
		)
		this.fillCdf(0, floorSamples, {isSky: false})
		this.fillCdf(16, skySamples, {isSky: true})
		this.renderTear(5, this.planTex, 'none', ZERO4, ZERO4, ZERO4)
	}

	private renderTear(
		kind: number,
		target: RenderTarget,
		blend: BlendMode,
		p: readonly [number, number, number, number],
		e: readonly [number, number, number, number],
		d: readonly [number, number, number, number]
	) {
		this.stage.bindTarget(target)
		this.stage.gl.disable(this.stage.gl.DEPTH_TEST)
		this.stage.gl.disable(this.stage.gl.CULL_FACE)
		if (blend === 'none') {
			this.stage.gl.disable(this.stage.gl.BLEND)
		} else {
			this.stage.gl.enable(this.stage.gl.BLEND)
			this.stage.gl.blendFunc(this.stage.gl.ONE, this.stage.gl.ONE)
			this.stage.gl.blendEquation(blendEquationOf(this.stage.gl, blend))
		}
		this.tearProg.use()
		this.tearProg.u1i('uKind', kind)
		this.tearProg.u4f('uP', p[0], p[1], p[2], p[3])
		this.tearProg.u4f('uE', e[0], e[1], e[2], e[3])
		this.tearProg.u4f('uD', d[0], d[1], d[2], d[3])
		this.tearProg.u4f('uInk', 0, 0, 25, 6)
		this.tearProg.u1fv('uCdf', this.cdf)
		this.stage.drawQuad()
		this.stage.gl.blendEquation(this.stage.gl.FUNC_ADD)
		this.stage.gl.disable(this.stage.gl.BLEND)
		this.stage.bindScreen()
		this.dirty = true
	}

	clear() {
		this.renderTear(4, this.hurt, 'none', ZERO4, ZERO4, ZERO4)
		for (const item of this.list) item.on = false
	}

	both(colour: number) {
		if (!this.dirty && Math.abs(colour - this.atColour) < 0.0012) return
		this.atColour = colour
		this.stage.bindTarget(this.who)
		this.stage.gl.disable(this.stage.gl.DEPTH_TEST)
		this.stage.gl.disable(this.stage.gl.CULL_FACE)
		this.stage.gl.disable(this.stage.gl.BLEND)
		this.mergeProg.use()
		this.mergeProg.uTex('a', 0, this.hurt.texture)
		this.mergeProg.uTex('b', 1, this.planTex.texture)
		this.mergeProg.u1f('k', colour)
		this.stage.drawQuad()
		this.stage.bindScreen()
		this.dirty = false
	}

	private next() {
		const freeSlot = pipe(
			SLOTS,
			Array.findFirst(offset => {
				const candidate = this.list[(this.cursor + offset) % MAX]
				return Predicate.isNotUndefined(candidate) && !candidate.on
			}),
			Option.getOrElse(Function.constant(0))
		)
		const idx = (this.cursor + freeSlot) % MAX
		this.cursor = Number.increment(idx) % MAX
		const chosen = this.list[idx] ?? this.list[0]
		if (Predicate.isUndefined(chosen)) throw new RangeError('Empty tears pool')
		chosen.on = true
		chosen.t = 0
		chosen.was = 0
		return chosen
	}

	cut(
		p: Vec3,
		eye: {readonly x: number; readonly y: number; readonly z: number},
		dir: Vec3,
		length: number,
		width: number,
		life = 1.1
	) {
		const o = this.next()
		o.k = 0
		o.px = p[0]
		o.py = p[1]
		o.pz = p[2]
		o.ex = eye.x
		o.ey = eye.y
		o.ez = eye.z
		o.dx = dir[0]
		o.dy = dir[1]
		o.dz = dir[2]
		o.l = length
		o.w = width
		o.life = life
	}

	ink(x: number, y: number, z: number, much: number, r: number, life = 1.2) {
		const o = this.next()
		o.k = 1
		o.px = x
		o.py = y
		o.pz = z
		o.w = much
		o.r = r
		o.life = life
	}

	flood(x: number, z: number, life = 1.5) {
		const o = this.next()
		o.k = 2
		o.px = x
		o.py = 0
		o.pz = z
		o.life = life
	}

	all(p: Vec3, life = 2.6) {
		const o = this.next()
		o.k = 3
		o.px = p[0]
		o.py = p[1]
		o.pz = p[2]
		o.life = life
	}

	private stepTear(index: number, dt: number) {
		const o = this.list[index]
		if (Predicate.isUndefined(o) || !o.on) return
		o.t += dt
		const k = clamp01(o.t / o.life)
		this.scratchP[0] = o.px
		this.scratchP[1] = o.py
		this.scratchP[2] = o.pz
		this.scratchP[3] = 0
		this.scratchE[0] = o.ex
		this.scratchE[1] = o.ey
		this.scratchE[2] = o.ez
		this.scratchD[0] = o.dx
		this.scratchD[1] = o.dy
		this.scratchD[2] = o.dz
		if (o.k === 0) {
			this.scratchD[3] = o.l * (0.25 * outEase(clamp01(k * 4)) + 0.75 * softEase(k))
			this.scratchE[3] = o.w * (0.22 * outEase(clamp01(k * 5)) + 0.78 * softEase(k))
		} else if (o.k === 1) {
			const s = softEase(k)
			this.scratchE[3] = o.w * (s - o.was)
			o.was = s
			this.scratchD[3] = o.r
		} else if (o.k === 2) {
			this.scratchE[3] = 0
			this.scratchD[3] = 0.5 + 34 * k * k + 1400 * k ** 7
		} else {
			this.scratchE[3] = 0
			this.scratchD[3] = 0.4 + 2.2 * outEase(clamp01(k * 4)) + 16 * softEase(clamp01(k * 1.5)) + 1400 * k ** 5
		}
		this.renderTear(o.k, this.hurt, blendForKind(o.k), this.scratchP, this.scratchE, this.scratchD)
		this.activeCount = Number.increment(this.activeCount)
		if (k >= 1) o.on = false
	}

	step(dt: number) {
		if (dt <= 0) return 0
		this.dry += dt
		if (this.dry > 0.12) {
			const amt = 0.022 * this.dry
			this.dry = 0
			this.scratchE[0] = 0
			this.scratchE[1] = 0
			this.scratchE[2] = 0
			this.scratchE[3] = amt
			this.scratchD[0] = 0
			this.scratchD[1] = 0
			this.scratchD[2] = 0
			this.scratchD[3] = 1e7
			this.renderTear(1, this.hurt, 'sub', ZERO4, this.scratchE, this.scratchD)
		}
		this.activeCount = 0
		for (const idx of SLOTS) this.stepTear(idx, dt)
		return this.activeCount
	}

	dispose() {
		for (const rt of [this.hurt, this.planTex, this.who]) {
			this.stage.gl.deleteTexture(rt.texture)
			this.stage.gl.deleteFramebuffer(rt.fbo)
		}
		this.tearProg.dispose()
		this.mergeProg.dispose()
	}
}
