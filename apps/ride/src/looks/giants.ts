// The giants, whatever their body, and the pieces they break into.
import {Array, Number, Option, Predicate, pipe} from 'effect'

import {Bones, Clay, blankClay, clayProgram, layClay} from './clay.ts'
import type {Drawn, Look, Thing} from './look.ts'
import type {Skin} from './skin.ts'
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
	private whole = Option.none<Clay>()
	private pieces = Option.none<{readonly layout: WebGLVertexArrayObject; readonly mesh: Mesh}>()

	constructor(stage: Stage, body: Body) {
		this.stage = stage
		this.body = body
	}

	// Its figure comes to the chip once it is on this phone. Says whether that ended now.
	fetch() {
		if (Option.isSome(this.pieces)) return false
		if (Option.isNone(this.whole)) {
			this.whole = Option.map(
				this.stage.mesh(this.body.figure, this.body.shape, BYTES),
				mesh => new Clay(this.stage, mesh)
			)
			return false
		}
		this.pieces = Option.map(this.stage.mesh(this.body.figure, this.body.pieces, BYTES), mesh => ({
			layout: layClay(this.stage, mesh.corners, Option.some(mesh.triangles)),
			mesh
		}))
		return Option.isSome(this.pieces)
	}

	is(giant: Giant) {
		return this.body === giant.body
	}

	draw(program: Program, look: Look) {
		Option.map(this.whole, clay => {
			clay.draw(program, look.lines.giant, look)
		})
	}

	drawPieces(program: Program, look: Look) {
		Option.map(this.pieces, pieces => {
			program.one('k', pieces.mesh.grain)
			this.stage.gl.bindVertexArray(pieces.layout)
			this.stage.trace(pieces.mesh, look)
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

export class Giants implements Thing {
	private readonly casts: readonly Cast[]
	// One for each giant in sight.
	private readonly moving = [new Moving(), new Moving(), new Moving(), new Moving()]
	private readonly whole = new Bones(1)
	private readonly places = new Float32Array(PIECES * 8)
	private readonly hot = new Float32Array(PIECES)

	constructor(stage: Stage) {
		this.casts = Array.map(GIANTS, kind => new Cast(stage, kind.body))
	}

	private drawOne(program: Program, giant: Giant, origin: number, look: Look) {
		const size = giant.body.size * giant.size
		this.whole.set(0, [size, 0, 0, 0, size, 0, 0, 0, size, giant.x, giant.foot + giant.rise(), origin - giant.s])
		program.one('size', size)
		program.one('who', giant.n)
		program.one('clear', 1 - giant.body.haze)
		program.one('open', 1.9 * Math.sqrt(giant.size))
		const moving = this.moving[giant.n % this.moving.length]
		if (Predicate.isNotUndefined(moving)) program.fours('B', moving.rows(giant))
		program.fours('M', this.whole.rows)
		program.threes('pal', giant.body.colours(giant.n))
		for (const cast of this.casts) if (cast.is(giant)) cast.draw(program, look)
	}

	private drawPieces(
		program: Program,
		pieces: Pieces,
		origin: number,
		look: Look,
		[eye, you]: readonly [eye: Vector, you: Vector]
	) {
		const size = pieces.giant.body.size * pieces.giant.size
		const line = sub(you, eye)
		const large = Number.max(1, pieces.giant.size)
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
				// How far it is from the line between the eye and you: what stands there makes itself small, so you never lose sight of yourself. The rubble of one larger than life does so from further off.
				const from = sub([piece.x, piece.y, z], eye)
				const away = sub(from, scale(line, clamp(dot(from, line) / dot(line, line), 0, 1)))
				const near = smooth(piece.big * 0.8 + 0.5, (piece.big * 1.5 + 5) * large, Math.hypot(...away))
				this.places.set([piece.x, piece.y, z, size * near * piece.size(), ...piece.turned], n * 8)
				this.hot[n] = piece.hot
			})
		)
		program.use()
		program.one('size', size)
		program.one('who', pieces.giant.n)
		program.fours('Q', this.places)
		program.threes('pal', pieces.giant.body.colours(pieces.giant.n))
		program.ones('ember', this.hot)
		program.one('clear', 1 - pieces.giant.body.haze)
		for (const cast of this.casts) if (cast.is(pieces.giant)) cast.drawPieces(program, look)
	}

	dress(skin: Skin) {
		const program = clayProgram(skin, 'GIANT', BONES)
		const broken = skin.program(
			`layout(location = 0) in vec3 a;
layout(location = 1) in vec4 n;
layout(location = 2) in uvec2 b;
uniform vec4 Q[${PIECES * 2}];
uniform float ember[${PIECES}];
uniform vec3 pal[16];
uniform float k;
out vec3 v, nn, r, w;
flat out vec3 c;
flat out int part;
flat out float hot;
out float d;
vec3 turn(vec4 q, vec3 p) {
	return p + 2.0 * cross(q.xyz, cross(q.xyz, p) + q.w * p);
}
void main() {
	vec4 p = Q[b.x * 2u], q = Q[b.x * 2u + 1u];
	v = a * k;
	r = n.xyz;
	nn = turn(q, n.xyz);
	w = turn(q, v * p.w) + p.xyz;
	part = int(n.w * 127.0 + 0.5);
	c = part == INSIDE ? mix(pal[0], pal[INSIDE], 0.55) : pal[part];
	hot = ember[b.x];
	d = distance(w, eye.xyz);
	gl_Position = VP * vec4(w, 1.0);
}`,
			`in vec3 v, nn, r, w;
flat in vec3 c;
flat in int part;
flat in float hot;
in float d;
uniform float size, who, clear;
out vec4 o;
void main() {
	vec4 q = figure(Body(c, normalize(nn), normalize(r), v, w, d, hot, size, RUBBLE, part, int(who)));
	o = vec4(mix(seen(q, w, d), q.rgb, clear), 1.0);
}`,
			{layout: layClay(skin.stage, blankClay(skin.stage), Option.none())}
		)
		return {
			draw: (world, camera) => {
				// Pieces are needed in the very picture somebody hits: the chip has drawn them once before, as large as nothing.
				pipe(
					this.casts,
					Array.findFirst(cast => cast.fetch()),
					Option.map(cast => {
						broken.use()
						broken.fours('Q', new Float32Array(PIECES * 8))
						cast.drawPieces(broken, skin.look)
					})
				)
				const at: Vector = [world.mine.rider.x, world.mine.rider.y + 1.5, camera.origin - world.mine.rider.s]
				program.use()
				// Whoever sees the heart glow is fast enough.
				program.one('glow', world.mine.rider.heat)
				program.threes('you', Float32Array.from(at))
				for (const giant of world.sight) this.drawOne(program, giant, camera.origin, skin.look)
				for (const pieces of world.pieces) {
					this.drawPieces(broken, pieces, camera.origin, skin.look, [camera.eye, at])
				}
			},
			isClear: false
		} satisfies Drawn
	}
}
