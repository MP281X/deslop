// What a blow leaves in the air and on the ground: ink that flies and stains, and quick drawn marks where blade meets something.
import {Array, Number, Schema} from 'effect'

import {stripOf} from './model.ts'
import type {Painter} from './painter.ts'
import {WORLD_GLSL} from './world.ts'

import {rng} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const NEVER = -99
// cut: torn star. heavy: bigger, with rays. shut: hard little strokes. back: a ring of rays, for a parry. dust: a broken ring on the ground. dull: one grey tick. up: arcs under the feet.
const KINDS: Readonly<Record<MarkKind, number>> = {back: 3, cut: 0, dull: 5, dust: 4, heavy: 1, shut: 2, up: 6}
const TAU = Math.PI * 2

// Thrown, they fall, and lie as a stain until they dry.
export const DROPS_VS = `${WORLD_GLSL}
layout(location=0) in vec2 position;
layout(location=1) in vec4 a;
layout(location=2) in vec4 b;
layout(location=3) in vec4 c;
out vec2 v;
out float q,s;
void main(){
  float t=uT-a.w,G=13.,k=c.x,h=max(a.y-c.y,0.),fall=(b.y+sqrt(b.y*b.y+2.*G*h))/G,life=k<.5?3.6:fall+1.6;
  v=position; q=k; s=b.x*9.+b.z*5.;
  if(a.w<-50.||t<0.||t>life){ gl_Position=vec4(2.,2.,2.,1.); return; }
  float u=min(t,fall),dry=smoothstep(life,life-.8,t);
  vec3 p=a.xyz+b.xyz*u-vec3(0.,.5*G*u*u,0.);
  if(t>fall){
    float R=b.w*2.2*dry*smoothstep(0.,.05,t-fall+.03);
    p.y=c.y+.016+fract(a.w*7.3+b.x)*.008;
    p.xz+=position*R*vec2(1.,.85);
  }else{
    vec3 g=b.xyz-vec3(0.,G*u,0.),C=normalize(uEye-p),w=normalize(g),x=normalize(cross(w,C));
    p+=x*position.x*b.w*.8+w*position.y*b.w*(1.+length(g)*.16);
  }
  gl_Position=uView*vec4(p,1.);
}`

export const DROPS_FS = `${WORLD_GLSL}
uniform sampler2D t_noise;
in vec2 v;
in float q,s;
out vec4 o;
void main(){
  float d=length(v)+(textureLod(t_noise,(v*3.+s*9.)/256.,0.).r-.5)*.5;
  if(d>.78) discard;
  vec3 c=q<.5?uInkC:vec3(.93,.16,.05);
  if(q<.5) c=mix(c,vec3(.55,.5,.66),step(length(v-vec2(-.25,.3)),.13));
  o=vec4(c,1.);
}`

export const MARKS_VS = `${WORLD_GLSL}
layout(location=0) in vec2 position;
layout(location=1) in vec4 a;
layout(location=2) in vec4 b;
out vec2 v;
out float t,k,s;
void main(){
  k=b.x; s=b.z; v=position;
  float life=k<.5?.13:k<1.5?.19:k<2.5?.13:k<3.5?.26:k<4.5?.34:k<5.5?.12:.24;
  t=(uT-a.w)/life;
  if(a.w<-50.||t<0.||t>1.){ gl_Position=vec4(2.,2.,2.,1.); return; }
  vec3 p=a.xyz;
  if((k>3.5&&k<4.5)||k>5.5) p+=vec3(position.x,0.,position.y)*b.y;
  else{
    vec3 C=normalize(uEye-p),x=normalize(cross(vec3(0.,1.,0.),C)),y=cross(C,x);
    float c=cos(b.w),q=sin(b.w);
    vec2 e=mat2(c,q,-q,c)*position;
    p+=(x*e.x+y*e.y)*b.y+C*.35;
  }
  gl_Position=uView*vec4(p,1.);
}`

export const MARKS_FS = `${WORLD_GLSL}
uniform sampler2D t_noise;
in vec2 v;
in float t,k,s;
out vec4 o;
float n1(float x){ return textureLod(t_noise,vec2(x*7.13+s*31.,s*17.+x)/256.,0.).r; }
void main(){
  float T=floor(t*4.)/4.,r=length(v),a=atan(v.y,v.x)/6.2832+.5,n;
  vec3 bone=vec3(1.,.96,.86),c=bone;
  if(k<1.5){
    n=k<.5?9.:13.;
    float i=floor(a*n),f=abs(fract(a*n)-.5)*2.,L=(.35+.65*n1(i+1.))*mix(.75,1.,T),slant=k<.5?mix(.55,1.,abs(v.x)):1.;
    float d=r/(L*slant)+f*.55,in_=T*.75*(.6+.4*n1(i+9.));
    if(d>1.||r<in_*L) discard;
    c=d>.80||r<in_*L+.05?uInkC:bone;
  }else if(k<2.5||(k>4.5&&k<5.5)){
    n=5.;
    float i=floor(a*n),f=abs(fract(a*n)-.5)*2.,r0=.25+T*.35;
    if(r<r0||r>r0+.3*n1(i+2.)+.12||f>.30) discard;
    c=k>4.5?vec3(.45,.42,.52):f>.18?uInkC:bone;
  }else if(k<3.5){
    n=22.;
    float i=floor(a*n),f=abs(fract(a*n)-.5)*2.,r0=mix(.10,.72,T),L=r0+.28*(.4+.6*n1(i+3.))*(1.-T*.5),w=.62*(1.-smoothstep(r0,L,r));
    if(r<r0||f>w){ if(abs(r-r0)>.028*(1.-T)+.012) discard; c=uInkC; }
    else c=f>w*.6?uInkC:bone;
  }else{
    float r0=mix(.30,.95,sqrt(t)),w=.10*(1.-t)+.012,q=abs(r-r0+(n1(floor(a*40.))-.5)*.05);
    if(q>w||n1(floor(a*17.)+40.)<.30+t*.45) discard;
    c=uInkC;
  }
  o=vec4(c,1.);
}`

export type MarkKind = typeof MarkKind.Type
export const MarkKind = Schema.Literals(['back', 'cut', 'dull', 'dust', 'heavy', 'shut', 'up'])

// Squares that all move by themselves once they are thrown; the oldest makes room.
class Squares {
	private readonly gl: WebGL2RenderingContext
	private readonly vao: WebGLVertexArrayObject
	private readonly corners: WebGLBuffer
	private readonly buffer: WebGLBuffer
	private readonly values: Float32Array<ArrayBuffer>
	private readonly size: number
	private readonly most: number
	private next = 0
	private last = NEVER
	private isDirty = false

	constructor(gl: WebGL2RenderingContext, most: number, words: number) {
		this.gl = gl
		this.most = most
		this.size = words * 4
		this.values = Float32Array.from({length: most * this.size}, (_, i) => (i % this.size === 3 ? NEVER : 0))
		const strip = stripOf(gl, [-1, -1, 1, -1, -1, 1, 1, 1])
		this.vao = strip.vao
		this.corners = strip.buffer
		this.buffer = gl.createBuffer()
		gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
		gl.bufferData(gl.ARRAY_BUFFER, this.values, gl.DYNAMIC_DRAW)
		for (const word of Array.range(1, words)) {
			gl.enableVertexAttribArray(word)
			gl.vertexAttribPointer(word, 4, gl.FLOAT, false, this.size * 4, Number.decrement(word) * 16)
			gl.vertexAttribDivisor(word, 1)
		}
	}

	// The fourth number is when.
	put(values: readonly number[]) {
		this.values.set(values, this.next * this.size)
		this.next = Number.increment(this.next) % this.most
		this.last = values[3] ?? this.last
		this.isDirty = true
	}

	// A new fight begins at 0: nothing of the last one is left.
	clear() {
		for (const i of Array.range(0, Number.decrement(this.most))) this.values[i * this.size + 3] = NEVER
		this.last = NEVER
		this.isDirty = true
	}

	draw(now: number, lasts: number) {
		if (now - this.last > lasts) return
		this.gl.bindVertexArray(this.vao)
		if (this.isDirty) {
			this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.buffer)
			this.gl.bufferSubData(this.gl.ARRAY_BUFFER, 0, this.values)
			this.isDirty = false
		}
		this.gl.drawArraysInstanced(this.gl.TRIANGLE_STRIP, 0, 4, this.most)
	}

	dispose() {
		this.gl.deleteVertexArray(this.vao)
		this.gl.deleteBuffer(this.corners)
		this.gl.deleteBuffer(this.buffer)
	}
}

export type ThrowOptions = {
	readonly at: Vec3
	readonly floor: number
	readonly isRed?: boolean
	readonly n: number
	readonly power: number
	readonly size?: number
	readonly to?: readonly [number, number]
}

export class Splashes {
	private readonly drops: Squares
	private readonly marks: Squares
	private readonly chance = rng(5)
	private now = 0

	constructor(gl: WebGL2RenderingContext) {
		this.drops = new Squares(gl, 320, 3)
		this.marks = new Squares(gl, 40, 2)
	}

	get time() {
		return this.now
	}

	set time(now: number) {
		if (now < this.now) {
			this.drops.clear()
			this.marks.clear()
		}
		this.now = now
	}

	ink(how: ThrowOptions) {
		const chance = this.chance
		const to = how.to ?? [0, 0]
		// How much of the way it is thrown one drop takes, its own chance each time.
		function along() {
			return how.power * Number.increment(2.4 * chance())
		}
		for (const _ of Array.range(1, how.n)) {
			const a = chance() * TAU
			const out = how.power * (0.5 + 1.9 * chance())
			this.drops.put([
				how.at[0] + Math.cos(a) * 0.1,
				how.at[1],
				how.at[2] + Math.sin(a) * 0.1,
				this.now,
				Math.cos(a) * out + to[0] * along(),
				how.power * Number.increment(2.6 * chance()),
				Math.sin(a) * out + to[1] * along(),
				(0.03 + 0.08 * chance() ** 2) * (how.size ?? 1),
				how.isRed === true ? 2 : 0,
				how.floor,
				0,
				0
			])
		}
	}

	mark(kind: MarkKind, at: Vec3, size: number) {
		this.marks.put([...at, this.now, KINDS[kind], size, this.chance(), this.chance() * TAU])
	}

	draw(painter: Painter) {
		painter.take('drops')
		this.drops.draw(this.now, 6)
		painter.take('marks')
		this.marks.draw(this.now, 0.4)
	}

	dispose() {
		this.drops.dispose()
		this.marks.dispose()
	}
}
