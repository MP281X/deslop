// The way every person came, as a ribbon that hangs in the air where it was flown.
import {Array, Number, Option} from 'effect'

import type {Drawn, Thing} from './look.ts'
import type {Skin} from './skin.ts'
import type {Stage} from './stage.ts'

import {LONG, PLACES, SIZE} from '#game/wake.ts'
import type {World} from '#game/world.ts'
import {CLOTHES} from '#rig/colours.ts'
import {clamp} from '#rig/space.ts'

const EACH = Array.range(0, Number.decrement(PLACES))

export type RibbonsOptions = {
	// Writes `vec4 o`, how much light and how much it covers, from `u` (0 now, 1 longest ago), `x` (-1 to 1 across), `d` metres away and `who`.
	readonly dot: string
	// Metres to each side.
	readonly wide: number
}

export class Ribbons implements Thing {
	private readonly gl: WebGL2RenderingContext
	private readonly stage: Stage
	private readonly options: RibbonsOptions
	private readonly list = new Float32Array(CLOTHES.length * PLACES * SIZE)
	private readonly places: WebGLBuffer

	constructor(stage: Stage, options: RibbonsOptions) {
		this.gl = stage.gl
		this.stage = stage
		this.options = options
		this.places = stage.slate(this.list)
	}

	private write(world: World, origin: number) {
		for (const figure of world.figures) {
			for (const place of EACH) {
				const from = place * SIZE
				const to = figure.place * PLACES * SIZE + from
				this.list[to] = figure.past.places[from] ?? 0
				this.list[Number.increment(to)] = figure.past.places[Number.increment(from)] ?? 0
				this.list[to + 2] = origin - (figure.past.places[from + 2] ?? 0)
				// The computer's riders leave none.
				this.list[to + 3] = clamp((figure.clock - (figure.past.places[from + 3] ?? 0)) / LONG, 1 - figure.person, 1)
			}
		}
		this.stage.rewrite(this.places, this.list, this.list.length)
	}

	dress(skin: Skin) {
		// Each piece knows the places before and after its own two, so it bends without a gap.
		const layout = this.stage.layout(
			[
				[
					this.places,
					Array.map([0, 1, 2, 3], at => ({at, each: true, offset: at * SIZE * 4, size: SIZE, stride: SIZE * 4}))
				]
			],
			Option.none()
		)
		const program = skin.program(
			`layout(location = 0) in vec4 a;
layout(location = 1) in vec4 b;
layout(location = 2) in vec4 c;
layout(location = 3) in vec4 e;
out vec3 q;
flat out int who;
void main() {
	bool end = gl_VertexID > 1;
	vec4 at = end ? c : b;
	float x = float(gl_VertexID & 1) * 2.0 - 1.0, d = distance(at.xyz, eye.xyz);
	who = gl_InstanceID / ${PLACES};
	q = vec3(at.w, x, d);
	vec3 side = normalize(cross(end ? b.xyz - e.xyz : a.xyz - c.xyz, eye.xyz - at.xyz) + 1e-5);
	gl_Position = gl_InstanceID % ${PLACES} > ${PLACES - 4} || b.w >= 1.0 || b.xyz == c.xyz ? vec4(2.0, 2.0, 2.0, 1.0) : VP * vec4(at.xyz + side * x * max(${this.options.wide.toFixed(3)} * (1.0 - 0.6 * at.w), d * 1.3 / tm.w), 1.0);
}`,
			`in vec3 q;
flat in int who;
out vec4 o;
void main() {
	float u = q.x, x = q.y, d = q.z;
	${this.options.dot}
}`,
			{isClear: true, layout}
		)
		return {
			draw: (world, camera) => {
				this.write(world, camera.origin)
				program.use()
				this.gl.bindVertexArray(layout)
				this.gl.drawArraysInstanced(this.gl.TRIANGLE_STRIP, 0, 4, CLOTHES.length * PLACES - 3)
			},
			isClear: true
		} satisfies Drawn
	}
}
