// The giants, whatever their body, and the pieces they break into.
import {Array, Option, pipe} from 'effect'

import {Bones, Clay, bent, blankClay, clayProgram, layClay} from './clay.ts'
import {Coat, coatProgram} from './coat.ts'
import type {Worn} from './coat.ts'
import type {Drawn, Thing, Many} from './look.ts'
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

// A whole giant's clay, and that of its pieces: see coatProgram.
const WHOLE = `${bent(BONES)}
uniform vec3 pal[16];
vec3 dye(int part) {
	return pal[part];
}`
const BROKEN = `layout(location = 0) in vec3 a;
layout(location = 1) in vec4 n;
layout(location = 2) in uvec2 b;
uniform vec4 Q[${PIECES * 2}];
uniform float ember[${PIECES}];
uniform vec3 pal[16];
vec3 into(vec4 p) {
	vec4 at = Q[b.x * 2u], q = Q[b.x * 2u + 1u];
	p.xyz *= mix(1.0, at.w, p.w);
	return p.xyz + 2.0 * cross(q.xyz, cross(q.xyz, p.xyz) + q.w * p.xyz) + at.xyz * p.w;
}
vec3 dye(int part) {
	return part == INSIDE ? pal[0] * vec3(0.86, 0.78, 0.98) : pal[part];
}`

// One of a look's programs, and what it draws of a body.
type Brush = {readonly draw: (cast: Cast) => void; readonly program: Program}

// One kind of body on the chip, whole and in pieces.
class Cast {
	private readonly gl: WebGL2RenderingContext
	private readonly body: Body
	private readonly whole: Option.Option<Clay>
	private readonly pieces: Option.Option<{readonly layout: WebGLVertexArrayObject; readonly mesh: Mesh}>

	constructor(stage: Stage, body: Body) {
		this.gl = stage.gl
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

	draw(program: Program, line: number) {
		Option.map(this.whole, clay => {
			clay.draw(program, line)
		})
	}

	drawPieces(program: Program) {
		Option.map(this.pieces, pieces => {
			program.one('k', pieces.mesh.grain)
			this.gl.bindVertexArray(pieces.layout)
			this.gl.drawElements(this.gl.TRIANGLES, pieces.mesh.count, this.gl.UNSIGNED_SHORT, 0)
		})
	}

	// A look's coat on one of its shapes.
	coat(stage: Stage, name: (body: Body) => string, tufts: Many) {
		return Option.map(stage.mesh(this.body.figure, name(this.body)), mesh => ({
			cast: this,
			coat: new Coat(stage, mesh, tufts)
		}))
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

	private drawOne(brushes: readonly Brush[], giant: Giant, origin: number) {
		const size = giant.body.size * giant.size
		pipe(
			giant.frames,
			Array.zip(giant.body.rest),
			Array.forEach((bone, n) => {
				this.bones.set(n, times(bone[0], bone[1]))
			})
		)
		this.whole.set(0, [size, 0, 0, 0, size, 0, 0, 0, size, giant.x, giant.y + giant.rise(), origin - giant.s])
		for (const brush of brushes) {
			brush.program.use()
			brush.program.one('size', size)
			brush.program.one('who', giant.n)
			brush.program.fours('B', this.bones.rows)
			brush.program.fours('M', this.whole.rows)
			brush.program.threes('pal', giant.body.colours(giant.n))
			for (const cast of this.casts) if (cast.is(giant)) brush.draw(cast)
		}
	}

	private drawPieces(
		brushes: readonly Brush[],
		pieces: Pieces,
		origin: number,
		[eye, you]: readonly [eye: Vector, you: Vector]
	) {
		const size = pieces.giant.body.size * pieces.giant.size
		const whole = size * pieces.size()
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
		for (const brush of brushes) {
			brush.program.use()
			brush.program.one('size', size)
			brush.program.one('who', pieces.giant.n)
			brush.program.fours('Q', this.places)
			brush.program.threes('pal', pieces.giant.body.colours(pieces.giant.n))
			brush.program.ones('ember', this.hot)
			for (const cast of this.casts) if (cast.is(pieces.giant)) brush.draw(cast)
		}
	}

	// A look's coat, as one more program.
	private coat(skin: Skin, tufts: Many, on: Worn & {readonly shape: (body: Body) => string}) {
		const program = coatProgram(skin, tufts, on)
		const coats = pipe(
			this.casts,
			Array.map(cast => cast.coat(skin.stage, on.shape, tufts)),
			Array.getSomes
		)
		return {
			draw: cast => {
				for (const one of coats) if (one.cast === cast) one.coat.draw(program)
			},
			program
		} satisfies Brush
	}

	dress(skin: Skin) {
		const program = clayProgram(skin, 'GIANT', BONES)
		const rubble = skin.program(
			`${BROKEN}
uniform float k;
out vec3 v, nn, w;
flat out vec3 c;
flat out int part;
flat out float hot;
out float d;
void main() {
	v = a * k;
	nn = into(vec4(n.xyz, 0.0));
	w = into(vec4(v, 1.0));
	part = int(n.w * 127.0 + 0.5);
	c = dye(part);
	hot = ember[b.x];
	d = distance(w, eye.xyz);
	gl_Position = VP * vec4(w, 1.0);
}`,
			`in vec3 v, nn, w;
flat in vec3 c;
flat in int part;
flat in float hot;
in float d;
uniform float size, who;
out vec4 o;
void main() {
	o = vec4(seen(figure(Body(c, normalize(nn), v, w, d, hot, size, RUBBLE, part, int(who))), w, d), 1.0);
}`,
			{layout: layClay(skin.stage, blankClay(skin.stage), Option.none())}
		)
		const tufts = Option.toArray(skin.look.coat)
		const whole: readonly Brush[] = [
			{
				draw: cast => {
					cast.draw(program, skin.look.lines.giant)
				},
				program
			},
			...Array.map(tufts, one =>
				this.coat(skin, one, {big: 'size', clay: WHOLE, hot: 'glow', kind: 'GIANT', shape: body => body.shape})
			)
		]
		const broken: readonly Brush[] = [
			{
				draw: cast => {
					cast.drawPieces(rubble)
				},
				program: rubble
			},
			...Array.map(tufts, one =>
				this.coat(skin, one, {
					big: 'Q[b.x * 2u].w',
					clay: BROKEN,
					hot: 'ember[b.x]',
					kind: 'RUBBLE',
					shape: body => body.pieces
				})
			)
		]
		return {
			draw: (world, camera) => {
				const at: Vector = [world.mine.rider.x, world.mine.rider.y + 1.5, camera.origin - world.mine.rider.s]
				for (const brush of whole) {
					brush.program.use()
					// Whoever sees the heart glow is fast enough.
					brush.program.one('glow', world.mine.rider.heat)
				}
				for (const giant of world.sight) this.drawOne(whole, giant, camera.origin)
				for (const pieces of world.pieces) this.drawPieces(broken, pieces, camera.origin, [camera.eye, at])
			},
			isClear: false
		} satisfies Drawn
	}
}
