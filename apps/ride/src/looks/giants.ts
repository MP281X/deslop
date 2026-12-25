// The giants in paint, whatever their body, and the pieces they break into.
import {Array, Option, Predicate, pipe} from 'effect'

import {Bones, Clay, clayProgram, layClay} from './clay.ts'
import {COMMON, TONES} from './paint.ts'
import type {Mesh, Program, Stage} from './stage.ts'

import type {Body, Giant} from '#giants/giant.ts'
import {GIANTS} from '#giants/list.ts'
import type {Pieces} from '#giants/pieces.ts'
import {clamp, dot, mix, scale, smooth, sub} from '#rig/space.ts'
import type {Vector} from '#rig/space.ts'

// The most bones a giant has, and the most pieces it breaks into.
const BONES = 24
const PIECES = 64

// Bytes of a figure that go to the chip in one picture.
const BYTES = 131_072

// One kind of body on the chip, whole and in pieces.
class Cast {
	private readonly stage: Stage
	private readonly body: Body
	private readonly program: Program
	private whole = Option.none<Clay>()
	private pieces = Option.none<{readonly layout: WebGLVertexArrayObject; readonly mesh: Mesh}>()

	constructor(stage: Stage, body: Body, program: Program) {
		this.stage = stage
		this.body = body
		this.program = program
	}

	is(giant: Giant) {
		return this.body === giant.body
	}

	// Its figure comes to the chip once it is on this phone. Says whether that ended now.
	fetch() {
		if (Option.isSome(this.pieces)) return false
		if (Option.isNone(this.whole)) {
			this.whole = Option.map(
				this.stage.mesh(this.body.figure, this.body.shape, BYTES),
				mesh => new Clay(this.stage, this.program, mesh, 0.024)
			)
			return false
		}
		this.pieces = Option.map(this.stage.mesh(this.body.figure, this.body.pieces, BYTES), mesh => ({
			layout: layClay(this.stage, mesh),
			mesh
		}))
		return Option.isSome(this.pieces)
	}

	draw() {
		Option.map(this.whole, clay => {
			clay.draw()
		})
	}

	drawPieces(program: Program) {
		Option.map(this.pieces, pieces => {
			program.one('k', pieces.mesh.grain)
			this.stage.gl.bindVertexArray(pieces.layout)
			this.stage.gl.drawElements(this.stage.gl.TRIANGLES, pieces.mesh.count, this.stage.gl.UNSIGNED_SHORT, 0)
		})
	}
}

// A giant's bones as the chip takes them, on the way from one twelfth of a second to the next.
class Moving {
	private readonly from = new Bones(BONES)
	private readonly to = new Bones(BONES)
	private readonly now = new Float32Array(BONES * 12)
	private frames = Option.none<Giant['frames']>()

	rows(giant: Giant) {
		if (!Option.contains(this.frames, giant.frames)) {
			this.frames = Option.some(giant.frames)
			this.from.lay(giant.before, giant.body.rest)
			this.to.lay(giant.frames, giant.body.rest)
		}
		if (giant.share >= 1) return this.to.rows
		this.now.forEach((_, n) => {
			this.now[n] = mix(this.from.rows[n] ?? 0, this.to.rows[n] ?? 0, giant.share)
		})
		return this.now
	}
}

export class Giants {
	private readonly program: Program
	private readonly broken: Program
	private readonly casts: readonly Cast[]
	// One for each giant in sight.
	private readonly moving = [new Moving(), new Moving(), new Moving(), new Moving()]
	private readonly whole = new Bones(1)
	private readonly places = new Float32Array(PIECES * 8)
	private readonly hot = new Float32Array(PIECES)

	constructor(stage: Stage) {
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
uniform float clear;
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
	o = vec4(mix(haze(q, d), q, clear), 1.0);
}`
		)
		this.casts = Array.map(GIANTS, kind => new Cast(stage, kind.body, this.program))
	}

	// `heat` lights the heart: whoever sees it glow is fast enough.
	draw(giants: readonly Giant[], origin: number, heat: number) {
		// Pieces are needed in the very picture somebody hits: the chip has drawn them once before, as large as nothing.
		pipe(
			this.casts,
			Array.findFirst(cast => cast.fetch()),
			Option.map(cast => {
				this.broken.use()
				this.places.set(new Float32Array(PIECES * 8))
				this.broken.fours('Q', this.places)
				cast.drawPieces(this.broken)
			})
		)
		this.program.use()
		this.program.one('glow', heat)
		for (const giant of giants) {
			const size = giant.body.size * giant.size
			this.whole.set(0, [size, 0, 0, 0, size, 0, 0, 0, size, giant.x, giant.y + giant.rise(), origin - giant.s])
			const moving = this.moving[giant.n % this.moving.length]
			if (Predicate.isNotUndefined(moving)) this.program.fours('B', moving.rows(giant))
			this.program.fours('M', this.whole.rows)
			this.program.threes('pal', giant.body.colours(giant.n))
			this.program.one('clear', 1 - giant.body.haze)
			this.program.one('open', giant.isTrial ? 1.9 : 0)
			for (const cast of this.casts) if (cast.is(giant)) cast.draw()
		}
	}

	drawPieces(pieces: Pieces, origin: number, eye: Vector, you: Vector) {
		const whole = pieces.giant.body.size * pieces.giant.size
		const line = sub(you, eye)
		pipe(
			pieces.all,
			Array.take(PIECES),
			Array.forEach((loose, n) => {
				const piece = Option.getOrUndefined(loose)
				if (Predicate.isUndefined(piece)) {
					// Still on the body.
					this.places[n * 8 + 3] = 0
					return
				}
				const z = origin - piece.s
				// How far it is from the line between the eye and you: what stands there makes itself small, so you never lose sight of yourself.
				const from = sub([piece.x, piece.y, z], eye)
				const away = sub(from, scale(line, clamp(dot(from, line) / dot(line, line), 0, 1)))
				const near = smooth(piece.big * 0.8 + 0.5, piece.big * 1.5 + 5, Math.hypot(...away))
				this.places.set([piece.x, piece.y, z, whole * near * piece.size(), ...piece.turned], n * 8)
				this.hot[n] = piece.hot
			})
		)
		this.broken.use()
		this.broken.fours('Q', this.places)
		this.broken.threes('pal', pieces.giant.body.colours(pieces.giant.n))
		this.broken.ones('ember', this.hot)
		this.broken.one('clear', 1 - pieces.giant.body.haze)
		for (const cast of this.casts) if (cast.is(pieces.giant)) cast.drawPieces(this.broken)
	}
}
