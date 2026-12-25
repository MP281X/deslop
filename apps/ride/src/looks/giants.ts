// The giants, whatever their body, and the pieces they break into.
import {Array, Number, Option, pipe} from 'effect'

import {Bones, Clay, blankClay, clayProgram, layClay} from './clay.ts'
import type {Drawn, Look, Thing} from './look.ts'
import type {Skin} from './skin.ts'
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
	private readonly stage: Stage
	private readonly body: Body
	private readonly whole: Option.Option<Clay>
	private readonly pieces: Option.Option<{readonly layout: WebGLVertexArrayObject; readonly mesh: Mesh}>

	constructor(stage: Stage, body: Body) {
		this.stage = stage
		this.body = body
		this.whole = Option.map(stage.mesh(body.figure, body.shape), mesh => new Clay(stage, mesh))
		this.pieces = Option.map(stage.mesh(body.figure, body.pieces), mesh => ({
			layout: layClay(stage, mesh.corners, Option.some(mesh.triangles)),
			mesh
		}))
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

export class Giants implements Thing {
	private readonly casts: readonly Cast[]
	private readonly bones = new Bones(BONES)
	private readonly whole = new Bones(1)
	private readonly places = new Float32Array(PIECES * 8)
	private readonly hot = new Float32Array(PIECES)

	constructor(stage: Stage) {
		this.casts = Array.map(GIANTS, kind => new Cast(stage, kind.body))
	}

	private drawOne(program: Program, giant: Giant, origin: number, look: Look) {
		const size = giant.body.size * giant.size
		pipe(
			giant.frames,
			Array.zip(giant.body.rest),
			Array.forEach((bone, n) => {
				this.bones.set(n, times(bone[0], bone[1]))
			})
		)
		this.whole.set(0, [size, 0, 0, 0, size, 0, 0, 0, size, giant.x, giant.foot + giant.rise(), origin - giant.s])
		program.one('size', size)
		program.one('who', giant.n)
		program.fours('B', this.bones.rows)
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
		const whole = size * pieces.size()
		const line = sub(you, eye)
		const large = Number.max(1, pieces.giant.size)
		pipe(
			pieces.all,
			Array.take(PIECES),
			Array.forEach((piece, n) => {
				const z = origin - piece.s
				// How far it is from the line between the eye and you: what stands there makes itself small, so you never lose sight of yourself. The rubble of one larger than life does so from further off.
				const from = sub([piece.x, piece.y, z], eye)
				const away = sub(from, scale(line, clamp(dot(from, line) / dot(line, line), 0, 1)))
				const near = smooth(piece.big * 0.8 + 0.5, (piece.big * 1.5 + 5) * large, Math.hypot(...away))
				this.places.set([piece.x, piece.y, z, whole * near, ...piece.turned], n * 8)
				this.hot[n] = piece.hot
			})
		)
		program.use()
		program.one('size', size)
		program.one('who', pieces.giant.n)
		program.fours('Q', this.places)
		program.threes('pal', pieces.giant.body.colours(pieces.giant.n))
		program.ones('ember', this.hot)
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
	c = part == INSIDE ? pal[0] * vec3(0.86, 0.78, 0.98) : pal[part];
	hot = ember[b.x];
	d = distance(w, eye.xyz);
	gl_Position = VP * vec4(w, 1.0);
}`,
			`in vec3 v, nn, r, w;
flat in vec3 c;
flat in int part;
flat in float hot;
in float d;
uniform float size, who;
out vec4 o;
void main() {
	o = vec4(seen(figure(Body(c, normalize(nn), normalize(r), v, w, d, hot, size, RUBBLE, part, int(who))), w, d), 1.0);
}`,
			{layout: layClay(skin.stage, blankClay(skin.stage), Option.none())}
		)
		return {
			draw: (world, camera) => {
				const at: Vector = [world.mine.rider.x, world.mine.rider.y + 1.5, camera.origin - world.mine.rider.s]
				program.use()
				// Whoever sees the heart glow is fast enough.
				program.one('glow', world.mine.rider.heat)
				for (const giant of world.sight) this.drawOne(program, giant, camera.origin, skin.look)
				for (const pieces of world.pieces) {
					this.drawPieces(broken, pieces, camera.origin, skin.look, [camera.eye, at])
				}
			},
			isClear: false
		} satisfies Drawn
	}
}
