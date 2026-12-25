// Grass: every blade has its place. A small one is only seen from near, and grows and shrinks with the distance instead of popping.
import {Array, Number, Option} from 'effect'

import type {Drawn, Look, Thing} from './look.ts'
import type {Skin} from './skin.ts'
import type {InputOptions, Stage} from './stage.ts'

import type {Camera} from '#game/camera.ts'
import {Dice} from '#game/dice.ts'
import type {Ground} from '#land/ground.ts'
import {length, mix} from '#rig/space.ts'

// The most any look has.
const BLADES = 72_000

// The land under a plot is measured at its corners and between them.
const POINTS = [0, 0.5, 1]
// The numbers of a blade.
const PARTS = [0, 1, 2, 3]
// It stands in plots, so those out of sight are left out: so many across and along, and their size in metres.
const ACROSS = 6
const ALONG = 8
// A plot is as full as the nearest of so many steps says, none and all of it among them.
const FULL = 256
const STEPS = 257
// The grass repeats after so many metres.
const AGAIN = 64
const WIDE = 66 / ACROSS
const LONG = AGAIN / ALONG
// How far a place is outside a stretch that begins at `from`.
function outside(place: number, from: number, long: number) {
	return Number.max(0, Number.max(from - place, place - from - long))
}

// The ball around a plot at one place. It is measured once: the land there does not change under it.
class Ball {
	private at = -1
	private land = Option.none<Ground['stretches']>()
	middle = 0
	reach = 0

	measure(x: number, s: number, land: Ground) {
		if (this.at === s && Option.contains(this.land, land.stretches)) return
		this.at = s
		this.land = Option.some(land.stretches)
		const box = {high: -Infinity, low: Infinity}
		for (const across of POINTS) {
			for (const along of POINTS) {
				const y = land.height(x + across * WIDE, s + along * LONG)
				box.high = Number.max(box.high, y)
				box.low = Number.min(box.low, y)
			}
		}
		this.middle = (box.low + box.high) / 2

		this.reach = Math.hypot(WIDE / 2, LONG / 2, (box.high - box.low) / 2)
	}
}

// The blades of one plot, `from` on in the list, those one sees from farthest first.
class Plot {
	readonly from: number
	private readonly x: number
	private readonly s: number
	// How many blades it has, and how many it shows at every step.
	readonly full: number
	private readonly counts: Uint16Array
	// While you pass a plot it stands in two places.
	private readonly balls = [new Ball(), new Ball()] as const

	// `more`: how many blades each step adds. The later, the nearer one has to be.
	constructor(n: number, from: number, more: Uint16Array) {
		this.x = (n % ACROSS) * WIDE - WIDE * (ACROSS / 2)
		this.s = Math.floor(n / ACROSS) * LONG
		this.from = from
		const sum = {blades: 0}
		this.counts = more.map(blades => {
			sum.blades += blades
			return sum.blades
		})
		this.full = sum.blades
	}

	// How many one sees where the plot begins at `s`, counted like the eye.
	private shows(s: number, land: Ground, camera: Camera, look: Look) {
		const away = length(outside(camera.eye[0], this.x, WIDE), outside(-camera.eye[2], s, LONG))
		const far = look.grass.far * camera.reach
		if (away >= 64 * far) return 0
		const ball = this.balls[Math.abs(((s + camera.origin) / AGAIN) % 2) < 1 ? 0 : 1]
		ball.measure(this.x, s + camera.origin, land)
		// A blade leans out of it a little.
		const reach = ball.reach + 3 * Number.max(1, look.grass.tall)
		if (!camera.holds(this.x + WIDE / 2, ball.middle, -s - LONG / 2, reach)) return 0
		const seen = ((64 - away / far) / 47) ** (1 / 0.45)
		return this.counts[Math.ceil(Number.min(seen, look.blade.count / BLADES) * FULL)] ?? 0
	}

	count(land: Ground, camera: Camera, look: Look) {
		const from = -camera.eye[2] - 6
		const s = this.s + AGAIN * Math.ceil((from - this.s - LONG) / AGAIN)
		const here = this.shows(s, land, camera, look)
		return s < from ? Number.max(here, this.shows(s + AGAIN, land, camera, look)) : here
	}
}

export class Grass implements Thing {
	private readonly gl: WebGL2RenderingContext
	private readonly stage: Stage
	private readonly blades: WebGLBuffer
	private readonly inputs: readonly InputOptions[]
	private readonly plots: readonly Plot[]

	constructor(stage: Stage) {
		const dice = new Dice(77)
		const all = Array.range(0, Number.decrement(BLADES))
		const blades = new Uint16Array(BLADES * 4)
		const plots = new Uint8Array(BLADES)
		const counts = new Uint16Array(ACROSS * ALONG * STEPS)
		for (const n of all) {
			const x = dice.next()
			const s = dice.next()
			const size = n / BLADES
			const across = Math.floor((x - 0.5) * mix(ACROSS, 28 / WIDE, size) + ACROSS / 2)
			const plot = Math.floor(s * ALONG) * ACROSS + across
			blades[n * 4] = x * 65_535
			blades[Number.increment(n * 4)] = s * 65_535
			blades[n * 4 + 2] = size * 65_535
			blades[n * 4 + 3] = dice.next() * 65_535
			plots[n] = plot
			const step = plot * STEPS + Math.floor(size * FULL)
			counts[Number.increment(step)] = Number.increment(counts[Number.increment(step)] ?? 0)
		}
		const [, laid] = Array.mapAccum(Array.range(0, Number.decrement(ACROSS * ALONG)), 0, (from, n) => {
			const plot = new Plot(n, from, counts.subarray(n * STEPS, Number.increment(n) * STEPS))
			return [from + plot.full, plot]
		})
		this.plots = laid
		// Plot by plot, and in each the largest first.
		const next = Array.map(laid, plot => plot.from)
		const sorted = new Uint16Array(blades.length)
		for (const n of all) {
			const plot = plots[n] ?? 0
			const at = next[plot] ?? 0
			next[plot] = Number.increment(at)
			for (const part of PARTS) sorted[at * 4 + part] = blades[n * 4 + part] ?? 0
		}
		this.gl = stage.gl
		this.stage = stage
		this.inputs = [{at: 1, each: true, isUnit: true, size: 4, stride: 8, type: stage.gl.UNSIGNED_SHORT}]
		this.blades = stage.buffer(sorted)
	}

	dress(skin: Skin) {
		const cut = skin.look.blade
		const layout = this.stage.layout(
			[
				[this.stage.buffer(new Float32Array(cut.corners)), [{at: 0, size: 2}]],
				[this.blades, this.inputs]
			],
			Option.some(this.stage.triangles(new Uint16Array(cut.triangles)))
		)
		const program = skin.program(
			`layout(location = 0) in vec2 a;
layout(location = 1) in vec4 b;
out vec3 c;
void main() {
	float s2 = fract(b.w * 7.31), s3 = fract(b.w * 53.7), far = mix(64.0, 17.0, pow(b.z, 0.45)) * FAR * eye.w, x = (b.x - 0.5) * mix(66.0, 28.0, b.z), s = b.y * 64.0;
	s += 64.0 * floor((-eye.z - 6.0 - s) / 64.0 + 1.0);
	vec2 p = vec2(x, s);
	float d = distance(vec2(p.x, -p.y), eye.xz);
	float grow = (1.0 - smoothstep(far * 0.66, far, d));
	if (grow <= 0.0) {
		gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
		return;
	}
	int o = whose(p);
	vec4 at = land(p);
	vec3 e = vein(p);
	float y = at.x;
	// Beside the picture: no blade reaches so far.
	vec4 g = VP * vec4(p.x, y, -p.y, 1.0);
	if (fract(b.w * 91.3) > tone[o + 1].w || at.w > 0.5 || y < e.z || abs(g.x) > g.w + 4.0 * (1.0 + length(vec3(VP[0].x, VP[1].x, VP[2].x)))) {
		gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
		return;
	}
	vec4 l = lay(p, at);
	// On the bright band it is short, and beside it not so high that it hides the band.
	float aside = abs(e.x) + s2 - 0.5, lit = e.y * (1.0 - smoothstep(2.0, 3.2, aside)), low = e.y * (1.0 - smoothstep(3.0, 4.0, aside));
	grow *= (1.0 - low * 0.72) * (1.0 - e.y * (1.0 - low) * 0.5 * (1.0 - smoothstep(4.0, 8.0, aside))) * tone[o].w;
	// grass grows as high as the line of sight allows: under the eye, and between the eye and your board
	float sight = max(0.0, eye.y - y), high = mix(max(0.0, sight - 0.6), 9.0, smoothstep(1.2, 3.2, d));
	// On a steep side it would stand right before the eye.
	float open = max(1.0 - rim.z, max(smoothstep(1.5, 2.5, sight), smoothstep(4.0, 11.0, d)));
	grow *= mix(0.4, 1.0, open);
	high = min(high, mix(0.3, 9.0, open));
	{
		vec2 e = vec2(eye.x, -eye.z), m = org.yz - e, q = p - e;
		float u = clamp(dot(q, m) / dot(m, m), 0.0, 1.25);
		high = min(high, mix(max(0.26, (1.0 - u) * sight * 0.4), 9.0, smoothstep(1.8, 3.8, length(q - m * u))));
	}
	float wind = sin(p.x * 0.35 + p.y * TURN * 10.0 + tm.y * 2.6) * 0.45 + sin(tm.y * 4.3 + b.w * 40.0) * 0.16;
	vec2 push = vec2(0.0);
	float shade = 0.0;
	for (int i = 0; i < 4; i++) {
		vec2 q = p - riders[i].xz;
		float r = length(q);
		float up = riders[i].y;
		if (up < 1.6) push += q / max(r, 0.2) * (1.0 - smoothstep(0.3, 2.2, r)) * (1.6 - up);
		shade = max(shade, 1.0 - smoothstep(riders[i].w * 0.8, riders[i].w, length(q * vec2(1.0, 0.7))));
	}
	Blade it = Blade(a, p, push, vec3(p.x, y, -p.y), l, vec4(b.z, fract(b.w * 13.7), s2, s3), d, grow, high, shade, wind, lit, o);
	vec3 w = stand(it);
	c = haze(blade(it), w, d);
	gl_Position = VP * vec4(w, 1.0);
}`,
			`in mediump vec3 c;
out mediump vec4 o;
void main() {
	o = vec4(c, 1.0);
}`,
			{layout}
		)
		return {
			draw: (world, camera) => {
				program.use()
				this.gl.bindVertexArray(layout)
				for (const plot of this.plots) {
					const count = plot.count(world.land, camera, skin.look)
					if (count > 0) {
						this.stage.skip(this.blades, this.inputs, plot.from)
						this.gl.drawElementsInstanced(this.gl.TRIANGLES, cut.triangles.length, this.gl.UNSIGNED_SHORT, 0, count)
					}
				}
			},
			isClear: false
		} satisfies Drawn
	}
}
