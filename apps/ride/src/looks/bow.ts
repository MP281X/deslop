// The bow in the sky, see together/bow.ts: a band for each heart, as far away as the clouds.
import {Array, Number, Option} from 'effect'

import type {Drawn, Thing} from './look.ts'
import type {Skin} from './skin.ts'
import type {Stage} from './stage.ts'

import type {World} from '#game/world.ts'
import {SCARVES} from '#rig/colours.ts'
import {clamp} from '#rig/space.ts'
import type {Won} from '#room/contract.ts'
import {BOW, bandsOf, bowAt} from '#together/bow.ts'

const PIECES = 64
const BANDS = [0, 1, 2, 3]
// Seconds a band takes from one end to the other.
const DRAWN = 0.9

export class BowPicture implements Thing {
	private readonly gl: WebGL2RenderingContext
	private readonly layout: WebGLVertexArrayObject
	private readonly colours = new Float32Array(BANDS.length * 3)
	private readonly grown = new Float32Array(BANDS.length)
	// Which bow this is, how many bands it has, and how far it has gone: it opens, or falls apart.
	private first = -1
	private count = 0
	private gone = 0
	private isOpen = false
	private time = 0
	private won: readonly Won[] = []

	constructor(stage: Stage) {
		const corners = Array.flatMap(Array.range(1, PIECES), n => {
			const from = Number.decrement(n) / PIECES
			const to = n / PIECES
			return [from, -1, from, 1, to, 1, from, -1, to, 1, to, -1]
		})
		this.gl = stage.gl
		this.layout = stage.layout([[stage.buffer(new Float32Array(corners)), [{at: 0, size: 2}]]], Option.none())
	}

	// Says whether there is anything to see.
	private turn(world: World) {
		const dt = clamp(world.time - this.time, 0, 0.1)
		this.time = world.time
		const first = bowAt(world, world.mine.rider.s)
		if (first === this.first) this.gone = 0
		// You are past its last giant.
		else if (this.count === 0 || this.gone >= 1) this.begin(first)
		else this.gone += dt / (this.isOpen ? 1.5 : 1.2)
		if (this.won !== world.won) this.take(world)
		for (const n of BANDS) this.grown[n] = Number.min(1, (this.grown[n] ?? 0) + dt / DRAWN)
		return this.count > 0
	}

	private begin(first: number) {
		this.first = first
		this.count = 0
		this.gone = 0
		this.won = []
	}

	private take(world: World) {
		this.won = world.won
		const bands = bandsOf(world, this.first)
		this.isOpen = Array.some(bands, band => band.giant === this.first + 3)
		Array.forEach(bands, (band, n) => {
			// Half a second after its heart burst.
			if (n >= this.count) this.grown[n] = -0.5 / DRAWN
			this.colours.set(SCARVES[band.place] ?? [1, 1, 1], n * 3)
		})
		this.count = bands.length
	}

	dress(skin: Skin) {
		const program = skin.program(
			`layout(location = 0) in vec2 a;
uniform float open;
out vec2 u;
flat out int n;
void main() {
	n = gl_InstanceID;
	u = a;
	float r = mix(0.36, 2.2, open * open) - (float(n) + a.y * 0.56) * mix(0.036, 0.12, open), t = mix(3.17, -0.03, a.x);
	vec3 way = normalize(vec3(-0.10, 0.0, -1.0)), right = normalize(cross(way, vec3(0.0, 1.0, 0.0))), up = cross(right, way);
	vec4 g = VP * vec4(way * cos(r) + (right * cos(t) + up * sin(t)) * sin(r), 0.0);
	gl_Position = vec4(g.xy, g.w * 0.99985, g.w);
}`,
			`in vec2 u;
flat in int n;
uniform vec3 pal[4];
uniform float grown[4];
uniform float open, fall;
out vec4 o;
void main() {
	vec4 t = texture(paint, vec2(u.x * 3.0 + float(n) * 0.37, u.y * 0.11 + float(n) * 0.23));
	float r = t.r;
	if (abs(u.y) > 0.72 + r * 0.5 || u.x > grown[n] * 1.1 - r * 0.1 || r < fall * 1.1 - 0.05 || r < open * 0.7) discard;
	vec3 c = pal[n];
	c = mix(c, vec3(1.0, 0.96, 0.86), step(0.62, r) * 0.45);
	c = mix(c, c * vec3(0.72, 0.62, 0.78), step(r, 0.36) * 0.6);
	o = speck(Speck(vec3(0.0), c, vec3(0.0), vec3(0.0, 0.0, -1.0), 1.0, 1.0, r, 1.0, LINE));
}`,
			{isClear: skin.look.isClear, layout: this.layout}
		)
		return {
			draw: world => {
				if (!Array.contains(world.choice.several.together, BOW) || !this.turn(world)) return
				program.use()
				program.threes('pal', this.colours)
				program.ones('grown', this.grown)
				program.one('open', this.isOpen ? this.gone : 0)
				program.one('fall', this.isOpen ? 0 : this.gone)
				this.gl.bindVertexArray(this.layout)
				this.gl.drawArraysInstanced(this.gl.TRIANGLES, 0, PIECES * 6, this.count)
			},
			isClear: skin.look.isClear
		} satisfies Drawn
	}
}
