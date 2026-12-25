// The crown of whoever broke the last heart, see together/crown.ts. It flies from head to head, so everybody sees who took it from whom.
import {Array, Equal, Number, Option, pipe} from 'effect'

import type {Drawn, Thing} from './look.ts'
import type {Skin} from './skin.ts'
import type {Stage} from './stage.ts'

import type {World} from '#game/world.ts'
import {RIDER_BONES} from '#rig/poses.ts'
import {add, at, clamp, mix, scaled, smooth, sub, times} from '#rig/space.ts'
import type {Vector} from '#rig/space.ts'
import type {Place} from '#room/contract.ts'
import {CROWN, crowned} from '#together/crown.ts'

const TEETH = 7

// A corner so many teeth around, so high and so far out.
function corner(tooth: number, high: number, out: number) {
	const around = (tooth / TEETH) * 2 * Math.PI
	return [Math.sin(around) * out, high, Math.cos(around) * out]
}

export class CrownPicture implements Thing {
	private readonly gl: WebGL2RenderingContext
	private readonly layout: WebGLVertexArrayObject
	// Right, up, forwards and where it is.
	private readonly frame = new Float32Array(12)
	private place = Option.none<Place>()
	// Where it left from, seen from the new head, and how much of the way it has gone.
	private from: Vector = [0, 0, 0]
	private gone = 1
	private last: Vector = [0, 0, 0]
	private time = 0

	constructor(stage: Stage) {
		const corners = Array.flatMap(Array.range(0, Number.decrement(TEETH)), n => {
			const tip = corner(n + 0.5, 1, 1.22)
			const left = corner(n, 0, 1)
			const right = corner(Number.increment(n), 0, 1)
			return Array.flatten([
				[...left, ...right, ...tip],
				[...left, ...corner(n, 0.45, 1.09), ...tip],
				[...right, ...corner(Number.increment(n), 0.45, 1.09), ...tip]
			])
		})
		this.gl = stage.gl
		this.layout = stage.layout([[stage.buffer(new Float32Array(corners)), [{at: 0, size: 3}]]], Option.none())
	}

	// Says whether there is anything to see.
	private wear(world: World, origin: number) {
		const dt = clamp(world.time - this.time, 0, 0.1)
		this.time = world.time
		const place = Array.contains(world.choice.several.together, CROWN) ? crowned(world) : Option.none<Place>()
		const isNew = !Equal.equals(place, this.place)
		const isFirst = Option.isNone(this.place)
		this.place = place
		return pipe(
			place,
			Option.map(wearer => world.figure(wearer)),
			Option.exists(figure => {
				const bone = times(figure.matrix, figure.frames[RIDER_BONES.head] ?? figure.matrix)
				const over = at(bone, 0, 0.33, 0)
				if (isNew) {
					// The first one comes down from the sky.
					this.from = isFirst ? [0, 9, 0] : sub(this.last, over)
					// After the pieces have flown.
					this.gone = -0.7
				}
				this.gone = Number.min(1, this.gone + dt)
				const flies = Math.sin(clamp(this.gone, 0, 1) * Math.PI)
				const size = mix(0.23, 0.8, flies)
				this.last = add(over, this.from, 1 - smooth(0, 1, this.gone))
				this.frame.set(scaled(bone, size))
				this.frame.set([this.last[0], this.last[1] + flies * 2, this.last[2] + origin], 9)
				return this.gone < 1 || figure.near >= 1
			})
		)
	}

	dress(skin: Skin) {
		const program = skin.program(
			`layout(location = 0) in vec3 a;
uniform vec3 X[4];
out vec3 v;
void main() {
	v = a;
	gl_Position = VP * vec4(X[0] * a.x + X[1] * a.y + X[2] * a.z + X[3], 1.0);
}`,
			`in vec3 v;
out vec4 o;
void main() {
	float r = texture(paint, vec2(atan(v.x, v.z) * 0.5, v.y * 0.3)).r;
	vec3 c = mix(vec3(0.98, 0.66, 0.16), vec3(1.0, 0.93, 0.62), step(0.45, r + v.y * 0.25));
	if (!gl_FrontFacing) c = vec3(0.70, 0.36, 0.12);
	o = vec4(c, 1.0);
}`,
			{layout: this.layout}
		)
		return {
			draw: (world, camera) => {
				if (!this.wear(world, camera.origin)) return
				program.use()
				program.threes('X', this.frame)
				this.gl.bindVertexArray(this.layout)
				this.gl.drawArrays(this.gl.TRIANGLES, 0, TEETH * 9)
			},
			isClear: false
		} satisfies Drawn
	}
}
