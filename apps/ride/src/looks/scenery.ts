// Trees and floating stones, a new list every sixteen metres.
import {Array, HashMap, Number, Option, Tuple, pipe} from 'effect'

import {blankClay} from './clay.ts'
import type {Drawn, Look, Thing} from './look.ts'
import type {Skin} from './skin.ts'
import type {InputOptions, Mesh, Program, Stage} from './stage.ts'

import type {Camera} from '#game/camera.ts'
import type {Ground} from '#land/ground.ts'
import {WIDE} from '#land/land.ts'
import {colours} from '#rig/colours.ts'
import {hash, mix} from '#rig/space.ts'

const MOST = 90
// How large a middling one is.
const SIZE = 3.5
// Where the four colours of trees and isles begin in a land's paint, and how many numbers they are.
const PAINT = 30
const COLOURS = 12
// Everything that may stand beside the way or float above it.
const NAMES = ['tree0', 'tree1', 'tree2', 'pine', 'stone0', 'stone1', 'isle0', 'isle1']
// What each copy hands over: where and how large it is, then how it is turned and coloured.
const PLACES: readonly InputOptions[] = [
	{at: 4, each: true, size: 4, stride: 32},
	{at: 5, each: true, offset: 16, size: 4, stride: 32}
]
const COPIES = Array.range(0, Number.decrement(MOST))
const EIGHT = Array.range(0, 7)

// Its corners, and `places` where its copies stand.
function layKind(stage: Stage, corners: WebGLBuffer, places: WebGLBuffer, triangles = Option.none<WebGLBuffer>()) {
	return stage.layout(
		[
			[
				corners,
				[
					{at: 0, size: 4, stride: 16, type: stage.gl.SHORT},
					{at: 1, isUnit: true, offset: 8, size: 4, stride: 16, type: stage.gl.BYTE}
				]
			],
			[places, PLACES]
		],
		triangles
	)
}

// One kind of thing, and where all of its copies stand: x, y, s, size, turn, tint, whether it floats, and whether it is a soft cap.
class Kind {
	private readonly all = new Float32Array(MOST * 8)
	// Those one sees, the ones that share a list of triangles together.
	private readonly list = new Float32Array(MOST * 8)
	// Which list each copy is drawn with, -1 for out of sight.
	private readonly picks = new Int8Array(MOST)
	private readonly counts: Uint8Array
	private readonly steps: readonly number[]
	private isNew = false
	private readonly places: WebGLBuffer
	private readonly layout: WebGLVertexArrayObject
	private readonly mesh: Mesh
	private readonly stage: Stage
	private count = 0

	constructor(stage: Stage, mesh: Mesh) {
		this.stage = stage
		this.mesh = mesh
		this.steps = Array.range(0, Number.decrement(mesh.lists.lists.length))
		this.counts = new Uint8Array(this.steps.length)
		this.places = stage.slate(this.list)
		this.layout = layKind(stage, mesh.corners, this.places, Option.some(mesh.triangles))
	}

	clear() {
		this.count = 0
		this.isNew = true
	}

	put(numbers: readonly number[]) {
		if (this.count >= MOST) return
		this.all.set(numbers, this.count * 8)
		this.count += 1
	}

	private pick(camera: Camera, n: number) {
		const o = n * 8
		const size = this.all[o + 3] ?? 0
		const x = this.all[o] ?? 0
		const y = (this.all[Number.increment(o)] ?? 0) + this.mesh.lists.middle * size
		const z = -(this.all[o + 2] ?? 0)
		// They sway a little.
		const reach = Number.increment(this.mesh.lists.reach * size * 1.1)
		return camera.holds(x, y, z, reach)
			? this.mesh.lists.allowed(camera.rough / (size * camera.dots(x, y, z, reach)))
			: -1
	}

	// The copies drawn with one list, next to each other from `at` on. Says how many.
	private line(list: number, at: number) {
		const drawn = {count: 0}
		for (const copy of COPIES) {
			if (this.picks[copy] === list) {
				for (const n of EIGHT) this.list[(at + drawn.count) * 8 + n] = this.all[copy * 8 + n] ?? 0
				drawn.count += 1
			}
		}
		this.counts[list] = drawn.count
		return drawn.count
	}

	// Most pictures show the same copies as the one before.
	private arrange(camera: Camera) {
		for (const n of COPIES) {
			const pick = n < this.count ? this.pick(camera, n) : -1
			this.isNew ||= pick !== this.picks[n]
			this.picks[n] = pick
		}
		if (!this.isNew) return
		this.isNew = false
		const drawn = {count: 0}
		for (const list of this.steps) drawn.count += this.line(list, drawn.count)
		this.stage.rewrite(this.places, this.list, drawn.count * 8)
	}

	draw(program: Program, camera: Camera, look: Look) {
		if (this.count === 0) return
		this.arrange(camera)
		program.one('k', this.mesh.grain)
		this.stage.gl.bindVertexArray(this.layout)
		const from = {copy: 0}
		for (const n of this.steps) {
			const count = this.counts[n] ?? 0
			if (count > 0) {
				this.stage.skip(this.places, PLACES, from.copy)
				this.stage.trace(this.mesh, this.mesh.lists.list(n), look, count)
				from.copy += count
			}
		}
	}
}

// A soft cap: its foot, its cushion, the seams in that and its heart.
const cushion = colours('#e8c9a0 #f2a03c #a83e6e #fff0c2 #e8c9a0 #f2a03c #a83e6e #fff0c2')

export class Scenery implements Thing {
	private readonly kinds: HashMap.HashMap<string, Kind>
	private readonly cushions: Option.Option<Kind>
	private placed = ''
	private laid = Option.none<Ground['stretches']>()
	private readonly palette = new Float32Array(COLOURS * 2)

	constructor(stage: Stage) {
		this.kinds = HashMap.fromIterable(
			Array.getSomes(
				Array.map(NAMES, name =>
					Option.map(stage.mesh('scenery', name), mesh => Tuple.make(name, new Kind(stage, mesh)))
				)
			)
		)
		this.cushions = Option.map(stage.mesh('scenery', 'cushion'), mesh => new Kind(stage, mesh))
	}

	private put(name: Option.Option<string>, numbers: readonly number[]) {
		pipe(
			name,
			Option.flatMap(known => HashMap.get(this.kinds, known)),
			Option.map(kind => {
				kind.put(numbers)
			})
		)
	}

	private plant(cell: number, side: number, far: number, land: Ground, origin: number) {
		const h = 31 + cell * 17 + side * 31 + far * 7
		const s = cell * 16 + hash(h + 2) * 16
		const grows = land.here(s).grows
		if (hash(h) < 1 - grows.close) return
		const near = far === 1 ? [38, 84] : [17, 36]
		const x = side * (mix(near[0] ?? 0, near[1] ?? 0, hash(Number.increment(h))) + land.wide(s) - WIDE)
		const y = land.height(x, s)
		if (y < land.water(s) + 0.5) return
		this.put(Array.get(grows.kinds, Math.floor(hash(h + 3) * grows.kinds.length)), [
			x,
			y - 0.2,
			s - origin,
			mix(2.5, 4.6, hash(h + 4)),
			hash(h + 5) * 6.28,
			hash(h + 6),
			0,
			0
		])
	}

	private hang(cell: number, land: Ground, origin: number) {
		if (hash(cell * 5 + 0.5) <= 1 - land.here(cell * 16).grows.floats) return
		const h = cell * 13 + 3
		const x = (hash(h) > 0.5 ? 1 : -1) * mix(20, 78, hash(Number.increment(h)))
		this.put(Option.some(hash(h + 2) < 0.5 ? 'isle0' : 'isle1'), [
			x,
			mix(38, 74, hash(h + 3)) + land.base(cell * 16),
			cell * 16 - origin,
			mix(3, 8.5, hash(h + 4) ** 2),
			hash(h + 5) * 6.28,
			hash(h + 6),
			1,
			0
		])
	}

	// The soft caps lie where the ride says.
	private lay(s: number, land: Ground, origin: number) {
		Option.map(this.cushions, cushions => {
			cushions.clear()
			for (const things of land.sight(s)) {
				for (const cap of things.caps) {
					const size = cap.r * 0.95
					cushions.put([cap.x, cap.y - 0.95 * size, cap.s - origin, size, cap.s, 0.5, 0, 1])
				}
			}
		})
	}

	// `land` is what stands on the ground now: with another land the trees stand elsewhere.
	private place(s: number, land: Ground, origin: number) {
		const cell = Math.floor(s / 16)
		const placed = `${cell} ${origin}`
		if (this.placed === placed && Option.contains(this.laid, land.stretches)) return
		this.placed = placed
		this.laid = Option.some(land.stretches)
		for (const kind of HashMap.values(this.kinds)) kind.clear()
		for (const next of Array.range(cell - 3, cell + 33)) {
			for (const side of [-1, 1]) for (const far of [0, 1]) this.plant(next, side, far, land, origin)
			this.hang(next, land, origin)
		}
		this.lay(s, land, origin)
	}

	dress(skin: Skin) {
		const places = skin.stage.buffer(new Float32Array(8))
		const program = skin.program(
			`layout(location = 0) in vec4 a;
layout(location = 1) in vec4 n;
layout(location = 4) in vec4 at;
layout(location = 5) in vec4 how;
uniform float k;
uniform vec3 pal[8];
out vec3 v, nn, r, c, w;
out float d;
flat out int part;
flat out float soft;
void main() {
	float s = sin(how.x), q = cos(how.x);
	vec3 p = a.xyz * k * at.w;
	p.xz = mat2(q, s, -s, q) * p.xz;
	p.y += how.z * sin(tm.y * 0.5 + how.y * 9.0);
	p.x += (1.0 - how.z) * sin(tm.y * 1.3 + at.z) * 0.018 * p.y * max(0.0, p.y - 1.0);
	nn = n.xyz;
	r = nn;
	nn.xz = mat2(q, s, -s, q) * nn.xz;
	// What stands between the eye and you ducks, so you never lose sight of yourself.
	vec2 e = vec2(eye.x, -eye.z), you = org.yz - e, from = at.xz - e;
	float off = length(from - you * clamp(dot(from, you) / dot(you, you), 0.0, 1.0)) / at.w;
	if (how.z < 0.5 && eye.y - at.y < 3.0 * at.w) p *= smoothstep(0.6, 1.5, off);
	w = p + vec3(at.xy, -at.z);
	v = a.xyz * k;
	part = int(n.w * 127.0 + 0.5);
	soft = how.w;
	c = pal[part + (at.z < rim.x ? 0 : 4)] * mix(0.90, 1.10, how.y);
	d = distance(w, eye.xyz);
	gl_Position = VP * vec4(w, 1.0);
}`,
			`in vec3 v, nn, r, c, w;
in float d;
flat in int part;
flat in float soft;
out vec4 o;
void main() {
	o = vec4(seen(figure(Body(c, normalize(nn), normalize(r), v, w, d, soft, ${SIZE.toFixed(1)}, TREE, part, 0)), w, d), 1.0);
}`,
			{layout: layKind(skin.stage, blankClay(skin.stage), places)}
		)
		return {
			draw: (world, camera) => {
				this.place(world.mine.rider.s, world.land, camera.origin)
				const view = world.land.view(world.mine.rider.s)
				this.palette.set(view.behind.paint.subarray(PAINT, PAINT + COLOURS))
				this.palette.set(view.ahead.paint.subarray(PAINT, PAINT + COLOURS), COLOURS)
				program.use()
				program.threes('pal', this.palette)
				for (const kind of HashMap.values(this.kinds)) kind.draw(program, camera, skin.look)
				program.threes('pal', cushion)
				Option.map(this.cushions, cushions => {
					cushions.draw(program, camera, skin.look)
				})
			},
			isClear: false
		} satisfies Drawn
	}
}
