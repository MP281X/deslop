// The giants in paint, whatever their body, and the pieces they break into.
import {Array, Option, pipe} from 'effect'

import {Bones, Clay, clayProgram, layClay} from './clay.ts'
import {COMMON, TONES} from './paint.ts'
import type {Mesh, Program, Stage} from './stage.ts'

import type {Body, Giant} from '#giants/giant.ts'
import {GIANTS} from '#giants/list.ts'
import type {Pieces} from '#giants/pieces.ts'
import {clamp, dot, scale, smooth, sub, times} from '#rig/space.ts'
import type {Vector} from '#rig/space.ts'

// The most bones a giant has, and the most pieces it breaks into.
const BONES = 24
const PIECES = 64

// One kind of body on the chip, whole and in pieces.
class Cast {
	private readonly gl: WebGL2RenderingContext
	private readonly body: Body
	private readonly whole: Option.Option<Clay>
	private readonly pieces: Option.Option<{readonly layout: WebGLVertexArrayObject; readonly mesh: Mesh}>

	public constructor(stage: Stage, body: Body, program: Program) {
		this.gl = stage.gl
		this.body = body
		this.whole = Option.map(stage.mesh(body.figure, body.shape), mesh => new Clay(stage, program, mesh, 0.024))
		this.pieces = Option.map(stage.mesh(body.figure, body.pieces), mesh => ({layout: layClay(stage, mesh), mesh}))
	}

	public is(giant: Giant) {
		return this.body === giant.body
	}

	public draw() {
		Option.map(this.whole, clay => {
			clay.draw()
		})
	}

	public drawPieces(program: Program) {
		Option.map(this.pieces, pieces => {
			program.one('k', pieces.mesh.grain)
			this.gl.bindVertexArray(pieces.layout)
			this.gl.drawElements(this.gl.TRIANGLES, pieces.mesh.count, this.gl.UNSIGNED_SHORT, 0)
		})
	}
}

export class Giants {
	private readonly program: Program
	private readonly broken: Program
	private readonly casts: readonly Cast[]
	private readonly bones = new Bones(BONES)
	private readonly whole = new Bones(1)
	private readonly places = new Float32Array(PIECES * 8)
	private readonly hot = new Float32Array(PIECES)

	public constructor(stage: Stage) {
		this.program = clayProgram(stage, BONES, '0.42', '20.0')
		this.broken = stage.program(
			`${COMMON}
layout(location = 0) in vec3 a;
layout(location = 1) in vec4 n;
layout(location = 2) in uvec2 b;
uniform vec4 Q[${PIECES * 2}];
uniform float ember[${PIECES}];
uniform vec3 pal[16];
uniform float k;
out vec3 v, nn;
flat out vec3 c, inn;
flat out float hot;
out float d;
vec3 turn(vec4 q, vec3 p) {
	return p + 2.0 * cross(q.xyz, cross(q.xyz, p) + q.w * p);
}
void main() {
	vec4 p = Q[b.x * 2u], q = Q[b.x * 2u + 1u];
	v = a * k;
	nn = turn(q, n.xyz);
	vec3 o = turn(q, v * p.w) + p.xyz;
	c = pal[int(n.w * 127.0 + 0.5)];
	inn = pal[0] * vec3(0.86, 0.78, 0.98);
	hot = ember[b.x];
	d = distance(o, eye.xyz);
	gl_Position = VP * vec4(o, 1.0);
}`,
			`${COMMON}${TONES}
in vec3 v, nn;
flat in vec3 c, inn;
flat in float hot;
in float d;
out vec4 o;
void main() {
	float b = bristle(v, 0.62);
	vec3 q = tones(c, dot(normalize(nn), SUN) + b);
	if (c.r > 0.9 && c.g > 0.4 && c.g < 0.55) {
		q = tones(mix(inn, vec3(0.72, 0.17, 0.18), hot), dot(normalize(nn), SUN) * 0.7 + 0.2 + b);
		float e = b + hot * 0.09;
		q = mix(q, vec3(1.0, 0.38, 0.16), smoothstep(0.125, 0.14, e));
		q = mix(q, vec3(1.0, 0.82, 0.42), smoothstep(0.20, 0.215, e));
	}
	o = vec4(haze(q, d), 1.0);
}`
		)
		this.casts = Array.map(GIANTS, kind => new Cast(stage, kind.body, this.program))
	}

	// `heat` lights the heart: whoever sees it glow is fast enough.
	public draw(giants: readonly Giant[], origin: number, heat: number) {
		this.program.use()
		this.program.one('glow', heat)
		for (const giant of giants) {
			const size: number = giant.body.size
			pipe(
				giant.frames,
				Array.zip(giant.body.rest),
				Array.forEach((bone, n) => {
					this.bones.set(n, times(bone[0], bone[1]))
				})
			)
			this.whole.set(0, [size, 0, 0, 0, size, 0, 0, 0, size, giant.x, giant.y + giant.rise(), origin - giant.s])
			this.program.fours('B', this.bones.rows)
			this.program.fours('M', this.whole.rows)
			this.program.threes('pal', giant.body.colours(giant.n))
			for (const cast of this.casts) if (cast.is(giant)) cast.draw()
		}
	}

	public drawPieces(pieces: Pieces, origin: number, eye: Vector, you: Vector) {
		const whole = pieces.giant.body.size * pieces.size()
		const line = sub(you, eye)
		pipe(
			pieces.all,
			Array.take(PIECES),
			Array.forEach((piece, n) => {
				const z = origin - piece.s
				// How far it is from the line between the eye and you: what stands there makes itself small, so you never lose sight of yourself.
				const from = sub([piece.x, piece.y, z], eye)
				const away = sub(from, scale(line, clamp(dot(from, line) / dot(line, line), 0, 1)))
				const near = smooth(piece.big * 0.8 + 0.5, piece.big * 1.5 + 5, Math.hypot(...away))
				this.places.set([piece.x, piece.y, z, whole * near, ...piece.turned], n * 8)
				this.hot[n] = piece.hot
			})
		)
		this.broken.use()
		this.broken.fours('Q', this.places)
		this.broken.threes('pal', pieces.giant.body.colours(pieces.giant.n))
		this.broken.ones('ember', this.hot)
		for (const cast of this.casts) if (cast.is(pieces.giant)) cast.drawPieces(this.broken)
	}
}
