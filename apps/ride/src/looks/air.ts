// The strokes in the air, see game/strokes.ts.
import {Array, Number, Option} from 'effect'

import {Fours} from './fours.ts'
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
	private readonly list = new Fours(((STROKES + GUSTS + WISPS) * SIZE) / 4)
	private readonly places: WebGLBuffer
	private readonly gusts = new Gusts()
	private readonly wisps = new Wisps()

	constructor(stage: Stage) {
		this.gl = stage.gl
		this.stage = stage
		this.places = stage.slate(this.list.list)
	}

	private put(stroke: Stroke, origin: number, count: number) {
		const share = stroke.age / stroke.life
		if (!(share < 1)) return count
		const size = clamp((1 - share) * 3, 0, Number.min(1, share * 14 + 0.25))
		const [r, g, b] = stroke.colour
		const at = count * SIZE
		this.list.put(at, stroke.x, stroke.y, origin - stroke.s, stroke.wide * size)
		this.list.put(at + 4, stroke.vx + 0.001, stroke.vy, -stroke.vs - 0.01, stroke.long * size)
		this.list.put(at + 8, r, g, b, stroke.seed)
		this.list.list[at + 12] = stroke.made
		return Number.increment(count)
	}

	// Says how many there are.
	private write(strokes: readonly Stroke[], origin: number) {
		const drawn = {count: 0}
		for (const stroke of strokes) drawn.count = this.put(stroke, origin, drawn.count)
		for (const gust of this.gusts.all) drawn.count = this.put(gust, origin, drawn.count)
		for (const wisp of this.wisps.all) drawn.count = this.put(wisp, origin, drawn.count)
		if (drawn.count > 0) this.stage.rewrite(this.places, this.list.list, drawn.count * SIZE)
		return drawn.count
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
				const count = this.write(world.strokes.all, camera.origin)
				if (count === 0) return
				program.use()
				this.gl.bindVertexArray(layout)
				this.gl.drawElementsInstanced(this.gl.TRIANGLES, cut.triangles.length, this.gl.UNSIGNED_SHORT, 0, count)
			},
			isClear: skin.look.isClear
		} satisfies Drawn
	}
}
