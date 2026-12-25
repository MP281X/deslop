// Trees and floating stones, a new list every sixteen metres.
import {Array, Number, Option, pipe} from 'effect'

import {COMMON, GROUND, TONES} from './paint.ts'
import type {Mesh, Program, Stage} from './stage.ts'

import type {Ground} from '#land/ground.ts'
import {hash, mix} from '#rig/space.ts'

const MOST = 64
const PALETTE = new Float32Array([0.5, 0.28, 0.19, 0.36, 0.61, 0.2, 0.63, 0.4, 0.29, 0.45, 0.69, 0.22])

// One kind of thing, and where all of its copies stand: x, y, s, size, turn, tint, and whether it floats.
class Kind {
	private readonly list = new Float32Array(MOST * 8)
	private readonly places: WebGLBuffer
	private readonly layout: WebGLVertexArrayObject
	private readonly mesh: Mesh
	private readonly gl: WebGL2RenderingContext
	private readonly stage: Stage
	private count = 0

	public constructor(stage: Stage, mesh: Mesh) {
		this.gl = stage.gl
		this.stage = stage
		this.mesh = mesh
		this.places = stage.slate(this.list)
		this.layout = stage.layout(
			[
				[
					mesh.corners,
					[
						{at: 0, size: 4, stride: 16, type: stage.gl.SHORT},
						{at: 1, isUnit: true, offset: 8, size: 4, stride: 16, type: stage.gl.BYTE}
					]
				],
				[
					this.places,
					[
						{at: 4, each: true, size: 4, stride: 32},
						{at: 5, each: true, offset: 16, size: 4, stride: 32}
					]
				]
			],
			Option.some(mesh.triangles)
		)
	}

	public clear() {
		this.count = 0
	}

	public put(numbers: readonly number[]) {
		if (this.count >= MOST) return
		this.list.set(numbers, this.count * 8)
		this.count += 1
	}

	public send() {
		if (this.count > 0) this.stage.rewrite(this.places, this.list, this.count * 8)
	}

	public draw(program: Program) {
		if (this.count === 0) return
		program.one('k', this.mesh.grain)
		this.gl.bindVertexArray(this.layout)
		this.gl.drawElementsInstanced(this.gl.TRIANGLES, this.mesh.count, this.gl.UNSIGNED_SHORT, 0, this.count)
	}
}

function kindsOf(stage: Stage, names: readonly string[]) {
	return pipe(
		names,
		Array.map(name => stage.mesh('scenery', name)),
		Array.getSomes,
		Array.map(mesh => new Kind(stage, mesh))
	)
}

export class Scenery {
	private readonly program: Program
	private readonly trees: readonly Kind[]
	private readonly stones: readonly Kind[]
	private placed = ''

	public constructor(stage: Stage) {
		this.trees = kindsOf(stage, ['tree0', 'tree1', 'tree2'])
		this.stones = kindsOf(stage, ['isle0', 'isle1'])
		this.program = stage.program(
			`${COMMON}${GROUND}
layout(location = 0) in vec4 a;
layout(location = 1) in vec4 n;
layout(location = 4) in vec4 at;
layout(location = 5) in vec4 how;
uniform float k;
uniform vec3 pal[4];
out vec3 v, nn, c;
out float d;
void main() {
	float s = sin(how.x), q = cos(how.x);
	vec3 p = a.xyz * k * at.w;
	p.xz = mat2(q, s, -s, q) * p.xz;
	p.y += how.z * sin(tm.y * 0.5 + how.y * 9.0);
	p.x += (1.0 - how.z) * sin(tm.y * 1.3 + at.z) * 0.018 * p.y * max(0.0, p.y - 1.0);
	nn = n.xyz;
	nn.xz = mat2(q, s, -s, q) * nn.xz;
	vec3 w = p + vec3(at.xy, -at.z);
	v = a.xyz * k;
	c = pal[int(n.w * 127.0 + 0.5)] * mix(0.90, 1.10, how.y);
	d = distance(w, eye.xyz);
	gl_Position = VP * vec4(w, 1.0);
}`,
			`${COMMON}${TONES}
in vec3 v, nn, c;
in float d;
out vec4 o;
void main() {
	o = vec4(haze(tones(c, dot(normalize(nn), SUN) + bristle(v, 0.62)), d), 1.0);
}`
		)
	}

	private plant(cell: number, side: number, far: number, land: Ground, origin: number) {
		const h = 31 + cell * 17 + side * 31 + far * 7
		if (hash(h) < 0.42) return
		const x = side * (far === 1 ? mix(38, 84, hash(Number.increment(h))) : mix(17, 36, hash(Number.increment(h))))
		const s = cell * 16 + hash(h + 2) * 16
		const kind = this.trees[Math.floor(hash(h + 3) * 3)]
		kind?.put([
			x,
			land.height(x, s) - 0.2,
			s - origin,
			mix(2.5, 4.6, hash(h + 4)),
			hash(h + 5) * 6.28,
			hash(h + 6),
			0,
			0
		])
	}

	private hang(cell: number, origin: number) {
		if (hash(cell * 5 + 0.5) <= 0.6) return
		const h = cell * 13 + 3
		const x = (hash(h) > 0.5 ? 1 : -1) * mix(20, 78, hash(Number.increment(h)))
		const kind = this.stones[Math.floor(hash(h + 2) * 2)]
		kind?.put([
			x,
			mix(38, 74, hash(h + 3)),
			cell * 16 - origin,
			mix(3, 8.5, hash(h + 4) ** 2),
			hash(h + 5) * 6.28,
			hash(h + 6),
			1,
			0
		])
	}

	// `land` is what stands on the ground now: with another land the trees stand elsewhere.
	public place(s: number, land: Ground, origin: number) {
		const cell = Math.floor(s / 16)
		const placed = `${cell} ${origin} ${land.name()}`
		if (this.placed === placed) return
		this.placed = placed
		const kinds = [...this.trees, ...this.stones]
		for (const kind of kinds) kind.clear()
		for (const next of Array.range(cell - 3, cell + 33)) {
			for (const side of [-1, 1]) for (const far of [0, 1]) this.plant(next, side, far, land, origin)
			this.hang(next, origin)
		}
		for (const kind of kinds) kind.send()
	}

	public draw() {
		this.program.use()
		this.program.threes('pal', PALETTE)
		for (const kind of this.trees) kind.draw(this.program)
		for (const kind of this.stones) kind.draw(this.program)
	}
}
