// The strokes in the air, see game/strokes.ts.
import {Array, Number, Option} from 'effect'

import {GUSTS, Gusts} from './gusts.ts'
import type {Drawn, Thing} from './look.ts'
import type {Skin} from './skin.ts'
import type {Stage} from './stage.ts'
import {WISPS, Wisps} from './wisps.ts'

import {STROKES} from '#game/strokes.ts'
import type {Stroke} from '#game/strokes.ts'
import {clamp} from '#rig/space.ts'

const SIZE = 13

export class Air implements Thing {
	private readonly gl: WebGL2RenderingContext
	private readonly stage: Stage
	private readonly list = new Float32Array((STROKES + GUSTS + WISPS) * SIZE)
	private readonly places: WebGLBuffer
	private readonly gusts = new Gusts()
	private readonly wisps = new Wisps()

	constructor(stage: Stage) {
		this.gl = stage.gl
		this.stage = stage
		this.places = stage.slate(this.list)
	}

	private put(stroke: Stroke, origin: number, count: number) {
		const share = stroke.age / stroke.life
		if (!(share < 1)) return count
		const size = clamp((1 - share) * 3, 0, Number.min(1, share * 14 + 0.25))
		const [r, g, b] = stroke.colour
		this.list.set(
			[
				stroke.x,
				stroke.y,
				origin - stroke.s,
				stroke.wide * size,
				stroke.vx + 0.001,
				stroke.vy,
				-stroke.vs - 0.01,
				stroke.long * size,
				r,
				g,
				b,
				stroke.seed,
				stroke.made
			],
			count * SIZE
		)
		return Number.increment(count)
	}

	// Says how many there are.
	private write(lists: readonly (readonly Stroke[])[], origin: number) {
		const count = Array.reduce(lists, 0, (sum, strokes) =>
			Array.reduce(strokes, sum, (before, stroke) => this.put(stroke, origin, before))
		)
		if (count > 0) this.stage.rewrite(this.places, this.list, count * SIZE)
		return count
	}

	dress(skin: Skin) {
		const cut = skin.look.stroke
		const layout = this.stage.layout(
			[
				[this.stage.buffer(new Float32Array(cut.corners)), [{at: 0, size: 3}]],
				[
					this.places,
					Array.map([4, 4, 4, 1], (size, n) => ({
						at: Number.increment(n),
						each: true,
						offset: n * 16,
						size,
						stride: SIZE * 4
					}))
				]
			],
			Option.some(this.stage.triangles(new Uint16Array(cut.triangles)))
		)
		const program = skin.program(
			`layout(location = 0) in vec3 corner;
layout(location = 1) in vec4 a;
layout(location = 2) in vec4 by;
layout(location = 3) in vec4 c;
layout(location = 4) in float made;
out vec4 v;
void main() {
	float d = distance(a.xyz, eye.xyz);
	Speck s = Speck(corner, c.rgb, a.xyz, by.xyz, a.w, by.w, c.a, d, int(made));
	v = speck(s);
	if (v.a >= 1.0) v.rgb = haze(v.rgb, a.xyz, d);
	gl_Position = VP * vec4(fly(s), 1.0);
}`,
			`in mediump vec4 v;
out mediump vec4 o;
void main() {
	o = v;
}`,
			{isClear: skin.look.isClear, layout}
		)
		return {
			draw: (world, camera) => {
				this.gusts.blow(world, camera.eye, camera.origin)
				this.wisps.point(world, camera)
				const count = this.write([world.strokes.all, this.gusts.all, this.wisps.all], camera.origin)
				if (count === 0) return
				program.use()
				this.gl.bindVertexArray(layout)
				this.gl.drawElementsInstanced(this.gl.TRIANGLES, cut.triangles.length, this.gl.UNSIGNED_SHORT, 0, count)
			},
			isClear: skin.look.isClear
		} satisfies Drawn
	}
}
