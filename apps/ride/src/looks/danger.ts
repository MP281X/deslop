// The one language of every fight, drawn on the ground. Red and black: here a blow will land, in its true shape, and it fills up until it does. Bone white: he is open, and the ring closes as his moment runs out.
import {Array, MutableHashMap, Number, Option, Order, Predicate, Schema, pipe} from 'effect'

import {streamOf} from './model.ts'
import type {Painter} from './painter.ts'
import {WORLD_GLSL} from './world.ts'

import {SIDE} from '#places/place.ts'
import type {Danger} from '#rules/foe.ts'
import {damp, forRange, rng} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// Stones under one shape at most, and shapes at a time.
const STONES = 40
const MOST = 14
const FLOATS = 13
// Further up or down than this a blow on the ground does not reach.
const STEP = 1.2
// The two halves of a stone, each way -1 or 1 from its middle.
const HALVES = [
	[-1, -1],
	[-1, 1],
	[1, 1],
	[-1, -1],
	[1, 1],
	[1, -1]
] as const
const KINDS: Readonly<Record<Kind, number>> = {disc: 2, lane: 0, open: 3, wedge: 1}
const ROOM = MOST * STONES * HALVES.length * FLOATS

export type Kind = typeof Kind.Type
const Kind = Schema.Literals(['disc', 'lane', 'open', 'wedge'])

// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- GLSL source: its figures are shader code, not interface text.
export const DANGER_VS = `${WORLD_GLSL}
layout(location=0) in vec3 position;
layout(location=1) in vec2 p;
layout(location=2) in vec4 s;
layout(location=3) in vec4 q;
out vec2 P;
out vec4 S,Q;
out vec3 W;
void main(){
  P=p; W=position; S=s; Q=q;
  // A hair nearer to the eye, so that no stone cuts through it.
  vec3 e=uEye+(position-uEye)*(1.-.035/max(length(position-uEye),1.));
  gl_Position=uView*vec4(e,1.);
}`

export const DANGER_FS = `${WORLD_GLSL}
uniform sampler2D t_noise;
in vec2 P;
in vec4 S,Q;
in vec3 W;
out vec4 o;
float n(vec2 p){
  vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); i+=.5;
  return mix(mix(textureLod(t_noise,i/256.,0.).r,textureLod(t_noise,(i+vec2(1.,0.))/256.,0.).r,f.x),mix(textureLod(t_noise,(i+vec2(0.,1.))/256.,0.).r,textureLod(t_noise,(i+1.)/256.,0.).r,f.x),f.y);
}
void main(){
  float px=max(fwidth(P.x)+fwidth(P.y),.004)*.7;
  float r=length(P),an=atan(P.x,P.y),k=S.x,seed=Q.w,d,f;
  if(k<.5){
    vec2 e=abs(vec2(P.x,P.y-(S.z+S.w)*.5))-vec2(S.y,(S.w-S.z)*.5);
    d=length(max(e,0.))+min(max(e.x,e.y),0.);
    float tip=S.w-P.y-abs(P.x)*.55;
    d=max(d,-tip); f=clamp((P.y+abs(P.x)*.55-S.z)/(S.w-S.z),0.,1.);
  }else if(k<1.5){ d=max(r-S.w,(abs(an)-S.y)*r); f=r/S.w; }
  else{ d=r-S.w; f=r/S.w; }
  d+=(n(P*2.6+seed)-.5)*.13+(n(P*11.+seed)-.5)*.055;
  float fade=Q.z;
  vec3 bone=vec3(1.,.96,.86)*mix(1.,.86,uNight),red=vec3(1.,.17,.05),ink=vec3(.055,.035,.09);
  if(k>2.5){
    float lit=Q.x,b=.115+.06*n(vec2(an*9.,seed)),a=abs(d+b*1.2);
    float ray=step(.70,n(vec2(floor((an+3.1416)*7.)*3.7,seed)))*step(abs(fract((an+3.1416)*7.)-.5),.20)*step(0.,d)*step(d,.34*lit+.05);
    float in_=smoothstep(b+px,b,a),rim=smoothstep(b+.045+px,b+.045,a);
    vec4 c=vec4(mix(ink,bone,max(in_,ray)),max(rim,ray));
    if(n(P*9.+seed)>fade+.02||c.a<.02) discard;
    o=c; return;
  }
  if(d>.10+px) discard;
  float lw=.075+.03*n(vec2(an*5.+P.y,seed));
  float outer=smoothstep(.10+px,.10-px,d),line=smoothstep(px,-px,d),inner=smoothstep(-lw+px,-lw-px,d);
  vec2 hp=mat2(.76,.65,-.65,.76)*P;
  float th=.30+.22*(n(hp*vec2(.9,1.3)+seed)-.5),hat=abs(fract(hp.x*3.4+(n(P*1.7+seed)-.5)*.9)-.5)*2.,hw=fwidth(hp.x*3.4)*2.;
  float edge=Q.x+(n(P*5.+seed)-.5)*.09,full=smoothstep(-.012,.012,edge-f);
  vec4 body=vec4(ink,smoothstep(.20+hw,.20,hat)*.75);
  vec3 rc=mix(red,ink,smoothstep(th+hw,th,hat)*(1.-Q.y)*.92);
  body=mix(body,vec4(rc,.94),full);
  float front=smoothstep(.030,.012,abs(edge-f))*step(.02,Q.x)*(1.-Q.y);
  body=mix(body,vec4(bone,1.),front);
  vec4 c=mix(mix(vec4(bone,outer),vec4(ink,1.),line),body,inner);
  if(n(P*3.1+seed)*.7+n(P*12.+seed)*.3>fade*1.04+.02||c.a<.02) discard;
  o=c;
}`

export type Sign = Omit<Danger, 'k'> & {readonly k: Kind}
type Live = {fade: number; isSeen: boolean; readonly seed: number; sign: Sign}
export type Floor = (x: number, z: number) => number

// How far the shape goes: to the side, behind and ahead.
function reachOf(sign: Sign) {
	const edge = sign.k === 'open' ? 0.5 : 0.14
	const ahead = sign.long + edge
	if (sign.k === 'lane') return {ahead, behind: sign.from - edge, side: sign.wide + edge}
	if (sign.k === 'wedge') {
		return {
			ahead,
			behind: Number.min(0, Math.cos(sign.wide) * sign.long) - edge,
			side: (sign.wide < Math.PI / 2 ? Math.sin(sign.wide) * sign.long : sign.long) + edge
		}
	}
	return {ahead, behind: -ahead, side: ahead}
}

export class Dangers {
	private readonly live = MutableHashMap.empty<string, Live>()
	private readonly chance = rng(11)
	private readonly values = new Float32Array(ROOM)
	private readonly gl: WebGL2RenderingContext
	private readonly vao: WebGLVertexArrayObject
	private readonly buffer: WebGLBuffer
	private count = 0

	constructor(gl: WebGL2RenderingContext) {
		this.gl = gl
		const stream = streamOf(gl, ROOM / FLOATS, [3, 2, 4, 4])
		this.vao = stream.vao
		this.buffer = stream.buffer
	}

	// `key` says whose it is: a shape given again only moves on.
	put(key: string, sign: Sign) {
		const live = Option.getOrUndefined(MutableHashMap.get(this.live, key))
		if (Predicate.isUndefined(live)) {
			MutableHashMap.set(this.live, key, {fade: 0, isSeen: true, seed: this.chance() * 90, sign})
		} else {
			live.isSeen = true
			live.sign = sign
		}
	}

	// He is open: how much of his moment is left, 0 to 1.
	open(
		key: string,
		at: {readonly wide: number; readonly x: number; readonly y: number; readonly z: number},
		how: {readonly dt: number; readonly left: number}
	) {
		const long = at.wide + 1.7 * how.left
		this.put(key, {
			fill: how.left,
			from: 0,
			hot: false,
			k: 'open',
			long: pipe(
				this.live,
				MutableHashMap.get(key),
				Option.match({onNone: () => long + 0.5, onSome: last => damp(last.sign.long, long, 20, how.dt)})
			),
			wide: 0,
			x: at.x,
			y: at.y,
			yaw: 0,
			z: at.z
		})
	}

	// What is not given any more dries within a quarter of a second.
	step(dt: number, floor: Floor) {
		for (const entry of this.live) {
			const live = entry[1]
			live.fade = live.isSeen ? Number.min(1, live.fade + dt * 9) : live.fade - dt * 4.5
			live.isSeen = false
			if (live.fade <= 0) MutableHashMap.remove(this.live, entry[0])
		}
		this.count = 0
		for (const live of pipe(this.live, MutableHashMap.values, Array.fromIterable, Array.take(MOST))) {
			this.lay(live, floor)
		}
		if (this.count === 0) return
		this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.buffer)
		this.gl.bufferSubData(this.gl.ARRAY_BUFFER, 0, this.values, 0, this.count * FLOATS)
	}

	// Stone by stone, so that it ends where a stone ends and lies flat on each.
	private lay(live: Live, floor: Floor) {
		const reach = reachOf(live.sign)
		const c = Math.cos(live.sign.yaw)
		const s = Math.sin(live.sign.yaw)
		const far = Math.hypot(reach.side, Number.max(reach.ahead, -reach.behind))
		const half = SIDE / 2
		// From the middle of a stone to its corner.
		const wide = half * Math.SQRT2
		function first(at: number) {
			return Math.floor((at - far) / SIDE)
		}
		forRange(first(live.sign.x), Number.increment(Math.floor((live.sign.x + far) / SIDE)), 1, i => {
			forRange(first(live.sign.z), Number.increment(Math.floor((live.sign.z + far) / SIDE)), 1, j => {
				const X = i * SIDE + half
				const Z = j * SIDE + half
				const u = (X - live.sign.x) * c - (Z - live.sign.z) * s
				const v = (X - live.sign.x) * s + (Z - live.sign.z) * c
				if (Math.abs(u) > reach.side + wide || v < reach.behind - wide || v > reach.ahead + wide) return
				// Just inside, where the next stone does not count yet.
				const ys = Array.map(HALVES, k => floor(X + k[0] * half * 0.998, Z + k[1] * half * 0.998) - live.sign.y)
				if (Array.min(ys, Order.Number) > STEP || Array.max(ys, Order.Number) < -STEP) return
				Array.forEach(HALVES, (k, n) => {
					this.corner(live, [X + k[0] * half, live.sign.y + (ys[n] ?? 0) + 0.025, Z + k[1] * half])
				})
			})
		})
	}

	private corner(live: Live, at: Vec3) {
		if (this.count * FLOATS >= ROOM) return
		const c = Math.cos(live.sign.yaw)
		const s = Math.sin(live.sign.yaw)
		const x = at[0] - live.sign.x
		const z = at[2] - live.sign.z
		this.values.set(
			[
				...at,
				x * c - z * s,
				x * s + z * c,
				KINDS[live.sign.k],
				live.sign.wide,
				live.sign.from,
				live.sign.long,
				live.sign.fill,
				live.sign.hot ? 1 : 0,
				Number.min(1, live.fade),
				live.seed
			],
			this.count * FLOATS
		)
		this.count += 1
	}

	draw(painter: Painter) {
		if (this.count === 0) return
		painter.take('danger')
		this.gl.bindVertexArray(this.vao)
		this.gl.drawArrays(this.gl.TRIANGLES, 0, this.count)
	}

	dispose() {
		this.gl.deleteVertexArray(this.vao)
		this.gl.deleteBuffer(this.buffer)
	}
}
